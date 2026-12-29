//! `/api/recurring-invoices` (`routes/recurring-invoices/index.ts`,
//! `services/accounting-recurring.ts`): recurring schedules, paused and
//! resumed, and the next invoice generated from the template. The period is
//! claimed first (`nextIssueDate` moves only if it still holds what was
//! read), so two runs never bill the same period twice; the invoice gets the
//! same tax calculation as a manual one, and `autoFinalize` schedules post it
//! straight away (a failure leaves it a draft with `finalizeError`).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_books_domain::address::normalize_postal_address;
use weldsuite_books_domain::dates::days_in_month;
use weldsuite_books_domain::entity_context::{
    SequenceType, next_entity_number, resolve_entity_base_currency, resolve_entity_id,
};
use weldsuite_books_domain::guards::{AuditInput, change, write_accounting_audit};
use weldsuite_books_domain::http::{
    BooksState, Caller, Refusal, Reply, created, no_content, now, ok, reply, validate,
    validate_value,
};
use weldsuite_books_domain::js;
use weldsuite_books_domain::sales_tax::document_tax::{
    DocumentContext, DocumentKind, IssueDate, Runtime,
};
use weldsuite_books_domain::tables::{INVOICE_ITEMS, INVOICES, RECURRING_INVOICES};
use weldsuite_books_domain::tax::{DocumentTaxItem, SupplyArgs, TaxArgs, resolve_gst_supply};
use weldsuite_catalogs::entity_events::{
    RECURRING_INVOICE_CREATED, RECURRING_INVOICE_DELETED, RECURRING_INVOICE_UPDATED,
};
use weldsuite_db::{OrmConn, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_kit::validation::{Issues, Number, Presence};
use weldsuite_legal_entities::{EntityRecordGuard, EntityTable};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{parties, recurring_invoices};

use crate::body::{br_document_fiscal, br_line_fiscal, cfop, ncm, read_currency};
use crate::errors::SalesError;
use crate::finalize::{FinalizeOptions, finalize_invoice};
use crate::invoices::write::runtime;
use crate::invoices::{millis_timestamp, now_stamped, row_json, timestamp_of};
use crate::persist::{
    Drafted, calculate_draft_tax, engine_unavailable_warning, invoice_tax_columns,
    item_tax_columns, text,
};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

pub(crate) fn router<S, Q>(state: BooksState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route("/", get(list).route_layer(need("invoices:read")))
        .route("/", post(create).route_layer(need("invoices:create")))
        .route("/{id}", get(detail).route_layer(need("invoices:read")))
        .route(
            "/{id}",
            axum::routing::put(update)
                .patch(update)
                .route_layer(need("invoices:update")),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(need("invoices:delete")),
        )
        .route(
            "/{id}/pause",
            patch(pause).route_layer(need("invoices:update")),
        )
        .route(
            "/{id}/resume",
            patch(resume).route_layer(need("invoices:update")),
        )
        .route(
            "/{id}/generate",
            post(generate).route_layer(need("invoices:create")),
        )
        // A record of an entity the request may not touch answers 404
        // (per-entity access; books-api `guardEntityRecords`).
        .route_layer(
            EntityRecordGuard::table(EntityTable::new("recurring_invoices"), "Recurring invoice")
                .layer(),
        )
        .with_state(state)
}

const FREQUENCIES: &[&str] = &[
    "weekly",
    "biweekly",
    "monthly",
    "quarterly",
    "biannually",
    "yearly",
];

fn put(out: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value {
        out.insert(key.to_owned(), value);
    }
}

/// `templateAddressSchema` at `shipFromAddress` (nullish).
fn template_address(issues: &mut Issues, body: &Map<String, Value>) -> Option<Value> {
    match issues.nested(
        body,
        "shipFromAddress",
        Presence::Nullish,
        |issues, fields| {
            let mut out = Map::new();
            for key in [
                "line1",
                "line2",
                "city",
                "state",
                "postalCode",
                "country",
                "county",
            ] {
                let value = issues
                    .text(fields, key, Presence::Optional, None, None)
                    .into_option();
                put(&mut out, key, value.map(Value::String));
            }
            Value::Object(out)
        },
    ) {
        weldsuite_kit::validation::Field::Set(value) => Some(value),
        weldsuite_kit::validation::Field::Null => Some(Value::Null),
        weldsuite_kit::validation::Field::Absent => None,
    }
}

/// `recurringTemplateSchema`: the parsed template (Zod's output object).
#[allow(
    clippy::too_many_lines,
    reason = "recurringTemplateSchema field by field"
)]
pub(crate) fn read_template(issues: &mut Issues, body: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    let items =
        issues.list(
            body,
            "items",
            Presence::Optional,
            None,
            None,
            |issues, item| {
                let fields = issues.object(item)?;
                let mut line = Map::new();
                let nullish_id = |issues: &mut Issues, key: &str, max: Option<usize>| match issues
                    .text(fields, key, Presence::Nullish, None, max)
                {
                    weldsuite_kit::validation::Field::Set(v) => Some(Value::String(v)),
                    weldsuite_kit::validation::Field::Null => Some(Value::Null),
                    weldsuite_kit::validation::Field::Absent => None,
                };
                let description = issues
                    .text(fields, "description", Presence::Required, None, None)
                    .into_option();
                put(&mut line, "description", description.map(Value::String));
                let quantity = issues
                    .number(fields, "quantity", Presence::Required, Number::default())
                    .into_option();
                put(&mut line, "quantity", quantity.map(js::number_value));
                let price = issues
                    .number(fields, "unitPrice", Presence::Required, Number::default())
                    .into_option();
                put(&mut line, "unitPrice", price.map(js::number_value));
                let unit = issues
                    .text(fields, "unit", Presence::Optional, None, None)
                    .into_option();
                put(&mut line, "unit", unit.map(Value::String));
                let tax_rate_id = nullish_id(issues, "taxRateId", None);
                put(&mut line, "taxRateId", tax_rate_id);
                let account_id = nullish_id(issues, "accountId", None);
                put(&mut line, "accountId", account_id);
                let product_id = nullish_id(issues, "productId", Some(30));
                put(&mut line, "productId", product_id);
                let tax_code = nullish_id(issues, "taxCode", Some(30));
                put(&mut line, "taxCode", tax_code);
                let tax_use = issues.choice(
                    fields,
                    "taxUse",
                    Presence::Nullish,
                    &["business", "personal"],
                );
                put(&mut line, "taxUse", field_json(tax_use.map_string()));
                let included = issues
                    .boolean(fields, "taxIncluded", Presence::Optional)
                    .into_option();
                put(&mut line, "taxIncluded", included.map(Value::Bool));
                let hsn = issues.pattern(
                    fields,
                    "hsnSac",
                    Presence::Nullish,
                    None,
                    None,
                    |t| {
                        t.is_empty()
                            || ((4..=8).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_digit()))
                    },
                    "Invalid",
                );
                put(&mut line, "hsnSac", field_json(hsn.map_string()));
                let ncm = ncm(issues, fields);
                put(&mut line, "ncm", field_json(ncm.map_string()));
                let cfop = cfop(issues, fields);
                put(&mut line, "cfop", field_json(cfop.map_string()));
                let fiscal = br_line_fiscal(issues, fields);
                put(&mut line, "fiscalData", field_json(fiscal));
                let class_id = nullish_id(issues, "classId", Some(30));
                put(&mut line, "classId", class_id);
                let location_id = nullish_id(issues, "locationId", Some(30));
                put(&mut line, "locationId", location_id);
                Some(Value::Object(line))
            },
        );
    put(&mut out, "items", items.into_option().map(Value::Array));
    put(&mut out, "shipFromAddress", template_address(issues, body));
    for key in ["notes", "internalNotes"] {
        let value = issues
            .text(body, key, Presence::Optional, None, None)
            .into_option();
        put(&mut out, key, value.map(Value::String));
    }
    let terms = issues
        .number(
            body,
            "paymentTermsDays",
            Presence::Optional,
            Number::default(),
        )
        .into_option();
    put(&mut out, "paymentTermsDays", terms.map(js::number_value));
    for key in ["revenueAccountId", "reference"] {
        let value = issues
            .text(body, key, Presence::Optional, None, None)
            .into_option();
        put(&mut out, key, value.map(Value::String));
    }
    put(
        &mut out,
        "currency",
        read_currency(issues, body).map(Value::String),
    );
    put(
        &mut out,
        "fiscalData",
        field_json(br_document_fiscal(issues, body)),
    );
    Value::Object(out)
}

trait MapString {
    fn map_string(self) -> weldsuite_kit::validation::Field<Value>;
}

impl MapString for weldsuite_kit::validation::Field<String> {
    fn map_string(self) -> weldsuite_kit::validation::Field<Value> {
        match self {
            weldsuite_kit::validation::Field::Set(v) => {
                weldsuite_kit::validation::Field::Set(Value::String(v))
            }
            weldsuite_kit::validation::Field::Null => weldsuite_kit::validation::Field::Null,
            weldsuite_kit::validation::Field::Absent => weldsuite_kit::validation::Field::Absent,
        }
    }
}

fn field_json(field: weldsuite_kit::validation::Field<Value>) -> Option<Value> {
    match field {
        weldsuite_kit::validation::Field::Set(v) => Some(v),
        weldsuite_kit::validation::Field::Null => Some(Value::Null),
        weldsuite_kit::validation::Field::Absent => None,
    }
}

/// `createRecurringSchema` (`partial` for an update), as Zod outputs it.
fn read_recurring(
    issues: &mut Issues,
    body: &Map<String, Value>,
    partial: bool,
) -> Map<String, Value> {
    let required = if partial {
        Presence::Optional
    } else {
        Presence::Required
    };
    let mut out = Map::new();
    let name = issues.text(body, "name", Presence::Nullish, None, Some(255));
    put(&mut out, "name", field_json(name.map_string()));
    let contact = issues
        .text(body, "contactId", required, Some(1), None)
        .into_option();
    put(&mut out, "contactId", contact.map(Value::String));
    let frequency = issues
        .choice(body, "frequency", required, FREQUENCIES)
        .into_option();
    put(&mut out, "frequency", frequency.map(Value::String));
    let day = issues
        .number(
            body,
            "dayOfMonth",
            Presence::Optional,
            Number {
                min: Some(1.0),
                max: Some(31.0),
                ..Number::default()
            },
        )
        .into_option();
    put(&mut out, "dayOfMonth", day.map(js::number_value));
    let next = issues
        .text(body, "nextIssueDate", required, None, None)
        .into_option();
    put(&mut out, "nextIssueDate", next.map(Value::String));
    let end = issues.text(body, "endDate", Presence::Nullish, None, None);
    put(&mut out, "endDate", field_json(end.map_string()));
    for key in ["autoSend", "autoFinalize"] {
        let flag = issues.boolean(body, key, Presence::Optional).into_option();
        put(&mut out, key, flag.map(Value::Bool));
    }
    let template = issues
        .nested(body, "templateData", Presence::Optional, read_template)
        .into_option();
    put(&mut out, "templateData", template);
    out
}

async fn load(db: &weldsuite_db::PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    recurring_invoices::Entity::find_by_id(id.to_owned())
        .filter(recurring_invoices::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

async fn audit(
    caller: &Caller,
    entity_id: Option<&str>,
    id: &str,
    action: &str,
    changes: Option<Map<String, Value>>,
) {
    write_accounting_audit(
        caller,
        &caller.db,
        AuditInput {
            accounting_entity_id: entity_id,
            entity_type: "recurring_invoice",
            entity_id: id,
            action,
            changes,
        },
    )
    .await;
}

async fn list(caller: Caller) -> Response {
    reply(
        async {
            let Some(entity_id) = resolve_entity_id(&caller).await? else {
                return Err(Refusal::bad_request("No accounting entity resolved"));
            };
            let rows: Vec<Value> = recurring_invoices::Entity::find()
                .filter(recurring_invoices::Column::DeletedAt.is_null())
                .filter(recurring_invoices::Column::EntityId.eq(entity_id))
                .order_by_desc(recurring_invoices::Column::CreatedAt)
                .all(&orm(&caller.db))
                .await?
                .into_iter()
                .map(row_json)
                .collect::<Result<_, _>>()?;
            Ok(ok(Value::Array(rows)))
        }
        .await,
        "Failed to fetch recurring invoices",
    )
}

async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    reply(
        async {
            match load(&caller.db, &id).await? {
                Some(row) => Ok(ok(row)),
                None => Err(Refusal::not_found("Recurring invoice", &id)),
            }
        }
        .await,
        "Failed to fetch recurring invoice",
    )
}

fn js_date(text: &str) -> Result<String, Refusal> {
    js::js_date(text).ok_or_else(|| Refusal::Internal("Invalid time value".to_owned()))
}

/// `dayOf(value)`: the calendar day (UTC) of a date, `YYYY-MM-DD`, or `None`
/// for none or an invalid one.
fn day_of(value: Option<&str>) -> Option<String> {
    let iso = js::js_date(value.filter(|v| !v.is_empty())?)?;
    iso.get(..10).map(str::to_owned)
}

/// `recurringDatesError(nextIssueDate, endDate)`: an end date before the next
/// issue date would end the schedule before its first invoice.
fn recurring_dates_error(next_issue_date: Option<&str>, end_date: Option<&str>) -> Option<Refusal> {
    let (Some(next), Some(end)) = (day_of(next_issue_date), day_of(end_date)) else {
        return None;
    };
    (end < next)
        .then(|| Refusal::bad_request("The end date can not be before the next issue date."))
}

/// `autoSend` mails the invoice, which must be finalized first: it is only
/// allowed with `autoFinalize` (the flags as they stand after the change).
fn auto_send_refusal(auto_send: bool, auto_finalize: bool) -> Option<Refusal> {
    (auto_send && !auto_finalize).then(|| {
        Refusal::bad_request(
            "Send each invoice automatically needs Finalize each invoice automatically.",
        )
    })
}

/// A flag of a body, else of the stored schedule, else off.
fn flag_after(data: &Map<String, Value>, rec: Option<&Value>, key: &str) -> bool {
    data.get(key)
        .and_then(Value::as_bool)
        .or_else(|| rec.and_then(|r| r[key].as_bool()))
        .unwrap_or(false)
}

/// A body's text field, when it is a non-empty string (`data.x || fallback`).
fn filled<'a>(data: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    data.get(key)
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty())
}

async fn create(
    caller: Caller,
    State(state): State<BooksState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, b| {
        read_recurring(issues, b, false)
    }) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to create recurring invoice"),
    };
    reply(
        async {
            let Some(entity_id) = resolve_entity_id(&caller).await? else {
                return Err(Refusal::bad_request("No accounting entity resolved"));
            };
            if let Some(refusal) =
                recurring_dates_error(filled(&data, "nextIssueDate"), filled(&data, "endDate"))
            {
                return Err(refusal);
            }
            if let Some(refusal) = auto_send_refusal(
                flag_after(&data, None, "autoSend"),
                flag_after(&data, None, "autoFinalize"),
            ) {
                return Err(refusal);
            }
            let at = now();
            let id = generate_id("ri");
            let mut row = Map::new();
            row.insert("id".into(), json!(id));
            row.insert("entityId".into(), json!(entity_id));
            for (key, value) in &data {
                row.insert(key.clone(), value.clone());
            }
            row.insert(
                "nextIssueDate".into(),
                json!(js_date(data["nextIssueDate"].as_str().unwrap_or_default())?),
            );
            let end = match data
                .get("endDate")
                .and_then(Value::as_str)
                .filter(|e| !e.is_empty())
            {
                Some(end) => json!(js_date(end)?),
                None => Value::Null,
            };
            row.insert("endDate".into(), end);
            row.insert("status".into(), json!("active"));
            row.insert("generatedCount".into(), json!(0));
            row.insert("createdBy".into(), json!(caller.user_id));
            row.insert("createdAt".into(), json!(at));
            row.insert("updatedAt".into(), json!(at));
            RECURRING_INVOICES
                .insert_raw(&caller.db, RECURRING_INVOICES.values(&row))
                .await?;
            audit(&caller, Some(&entity_id), &id, "created", None).await;
            caller.publish(
                &state,
                RECURRING_INVOICE_CREATED,
                &id,
                Value::Object(row.clone()),
            );
            Ok(created(Value::Object(row)))
        }
        .await,
        "Failed to create recurring invoice",
    )
}

async fn update(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, b| read_recurring(issues, b, true)) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to update recurring invoice"),
    };
    reply(
        async {
            let db = &caller.db;
            let Some(rec) = load(db, &id).await? else {
                return Err(Refusal::not_found("Recurring invoice", &id));
            };
            // The dates after the change: a new end date or next issue date
            // is checked against the other.
            if let Some(refusal) = recurring_dates_error(
                filled(&data, "nextIssueDate").or_else(|| text(&rec, "nextIssueDate")),
                // `null` takes the end date off.
                if data.contains_key("endDate") {
                    filled(&data, "endDate")
                } else {
                    text(&rec, "endDate")
                },
            ) {
                return Err(refusal);
            }
            // Only a change of either flag is checked: a schedule saved with
            // `autoSend` alone can still be edited otherwise.
            if (data.contains_key("autoSend") || data.contains_key("autoFinalize"))
                && let Some(refusal) = auto_send_refusal(
                    flag_after(&data, Some(&rec), "autoSend"),
                    flag_after(&data, Some(&rec), "autoFinalize"),
                )
            {
                return Err(refusal);
            }
            let mut update = data.clone();
            update.insert("updatedAt".into(), json!(now()));
            if let Some(next) = data
                .get("nextIssueDate")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
            {
                update.insert("nextIssueDate".into(), json!(js_date(next)?));
                // Another date is on its own day of the month.
                if !data.contains_key("dayOfMonth")
                    && day_of(Some(next)) != day_of(text(&rec, "nextIssueDate"))
                {
                    update.insert("dayOfMonth".into(), Value::Null);
                }
            }
            if let Some(end) = data
                .get("endDate")
                .and_then(Value::as_str)
                .filter(|e| !e.is_empty())
            {
                update.insert("endDate".into(), json!(js_date(end)?));
            } else if data.contains_key("endDate") {
                update.insert("endDate".into(), Value::Null);
            }
            RECURRING_INVOICES
                .patch_raw(db, &id, RECURRING_INVOICES.values(&update), false)
                .await?;
            let changes: Map<String, Value> = update
                .iter()
                .filter(|(k, _)| k.as_str() != "updatedAt")
                .map(|(k, v)| {
                    (
                        k.clone(),
                        change(rec.get(k).cloned().unwrap_or(Value::Null), v.clone()),
                    )
                })
                .collect();
            audit(
                &caller,
                rec["entityId"].as_str(),
                &id,
                "updated",
                Some(changes),
            )
            .await;
            let mut merged = rec.as_object().cloned().unwrap_or_default();
            merged.extend(update);
            caller.publish(
                &state,
                RECURRING_INVOICE_UPDATED,
                &id,
                Value::Object(merged.clone()),
            );
            Ok(ok(Value::Object(merged)))
        }
        .await,
        "Failed to update recurring invoice",
    )
}

async fn remove(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        async {
            let db = &caller.db;
            let Some(rec) = load(db, &id).await? else {
                return Err(Refusal::not_found("Recurring invoice", &id));
            };
            let at = utc_now();
            recurring_invoices::Entity::update_many()
                .col_expr(recurring_invoices::Column::DeletedAt, Expr::value(at))
                .col_expr(recurring_invoices::Column::UpdatedAt, Expr::value(at))
                .filter(recurring_invoices::Column::Id.eq(id.as_str()))
                .exec(&orm(db))
                .await?;
            audit(&caller, rec["entityId"].as_str(), &id, "deleted", None).await;
            caller.publish(&state, RECURRING_INVOICE_DELETED, &id, json!({ "id": id }));
            Ok(no_content())
        }
        .await,
        "Failed to delete recurring invoice",
    )
}

async fn set_status(
    caller: &Caller,
    state: &BooksState,
    id: &str,
    status: &str,
    action: &str,
) -> Reply {
    let db = &caller.db;
    let Some(rec) = load(db, id).await? else {
        return Err(Refusal::not_found("Recurring invoice", id));
    };
    recurring_invoices::Entity::update_many()
        .col_expr(recurring_invoices::Column::Status, Expr::value(status))
        .col_expr(
            recurring_invoices::Column::UpdatedAt,
            Expr::value(utc_now()),
        )
        .filter(recurring_invoices::Column::Id.eq(id))
        .exec(&orm(db))
        .await?;
    let mut changes = Map::new();
    changes.insert(
        "status".into(),
        change(rec["status"].clone(), json!(status)),
    );
    audit(caller, rec["entityId"].as_str(), id, action, Some(changes)).await;
    caller.publish(
        state,
        RECURRING_INVOICE_UPDATED,
        id,
        json!({ "id": id, "status": status }),
    );
    Ok(ok(json!({ "status": status })))
}

async fn pause(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        set_status(&caller, &state, &id, "paused", "paused").await,
        "Failed to pause recurring invoice",
    )
}

async fn resume(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        set_status(&caller, &state, &id, "active", "resumed").await,
        "Failed to resume recurring invoice",
    )
}

// ── POST /:id/generate ──────────────────────────────────────────────────────

/// The day of the month a schedule is on. `day_of_month` holds it where a
/// short month moved the date forward: a date on the last day of its month
/// stands for the later day stored. Any other date is its own day.
fn schedule_day(from_ms: i64, day_of_month: Option<i64>) -> i64 {
    let (y, m, d) = js::civil_from_days(from_ms.div_euclid(DAY_MS));
    day_of_month
        .filter(|day| *day > d && d == days_in_month(y, m))
        .unwrap_or(d)
}

/// `nextScheduleDate(from, frequency)` in the Workers' local time (UTC), for
/// a schedule on the `day` of the month ([`schedule_day`]).
fn next_schedule_date(from_ms: i64, frequency: &str, day: i64) -> i64 {
    let days = from_ms.div_euclid(DAY_MS);
    let time = from_ms.rem_euclid(DAY_MS);
    let (y, m, _) = js::civil_from_days(days);
    let add_months = |months: i64| {
        // The day is clamped to the last day of the target month: 31 Jan plus
        // a month is 28/29 Feb, not 3 Mar, and the month after is 31 Mar.
        let total = y * 12 + (m - 1) + months;
        let (ny, nm) = (total.div_euclid(12), total.rem_euclid(12) + 1);
        js::days_from_civil(ny, nm, day.min(days_in_month(ny, nm)))
    };
    let new_days = match frequency {
        "weekly" => days + 7,
        "biweekly" => days + 14,
        "monthly" => add_months(1),
        "quarterly" => add_months(3),
        "biannually" => add_months(6),
        "yearly" => add_months(12),
        _ => days,
    };
    new_days * DAY_MS + time
}

/// `GeneratedRecurringInvoice`.
pub(crate) struct Generated {
    pub invoice_id: String,
    pub invoice_number: String,
    pub next_issue_date: String,
    pub status: &'static str,
    pub journal_entry_id: Option<String>,
    pub finalize_error: Option<String>,
    /// Why `autoSend` did not mail the invoice (it stays finalized, unsent).
    pub send_error: Option<SendFailure>,
}

/// Why `autoSend` did not mail the invoice a run made. Its text is in the
/// reader's language ([`SendFailure::message`], `books.recurring.send.*` in
/// `server-books.ts`): the caller's for "Generate now", the workspace's for
/// the daily run's notice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SendFailure {
    /// The schedule does not finalize its invoices: the invoice is a draft.
    AutoFinalizeOff,
    /// Finalizing failed (its message): the invoice is a draft.
    FinalizeFailed(String),
    /// The invoice is not finalized (a template without lines): a draft.
    NotFinalized,
    /// The contact has no e-mail address.
    NoAddress,
    /// The contact's e-mail address is not valid.
    InvalidAddress,
    /// E-mail is not set up on this server.
    MailNotSetUp,
    /// The public document link is not set up.
    LinkNotSetUp,
    /// The mail server refused the e-mail.
    MailRefused,
    /// The mail went out, but the invoice could not be marked sent (why).
    NotMarkedSent(String),
    /// Anything else, with its message as the logs have it.
    Failed(String),
}

impl SendFailure {
    /// Whether the invoice stayed a draft, so no mail was tried.
    pub fn is_draft(&self) -> bool {
        matches!(
            self,
            Self::AutoFinalizeOff | Self::FinalizeFailed(_) | Self::NotFinalized
        )
    }

    /// The reason, in `locale`.
    pub fn message(&self, locale: weldsuite_i18n::Locale) -> String {
        let (key, error) = match self {
            Self::AutoFinalizeOff => ("autoFinalizeOff", None),
            Self::FinalizeFailed(error) => ("finalizeFailed", Some(error)),
            Self::NotFinalized => ("notFinalized", None),
            Self::NoAddress => ("noAddress", None),
            Self::InvalidAddress => ("invalidAddress", None),
            Self::MailNotSetUp => ("mailNotSetUp", None),
            Self::LinkNotSetUp => ("linkNotSetUp", None),
            Self::MailRefused => ("mailRefused", None),
            Self::NotMarkedSent(error) => ("notMarkedSent", Some(error)),
            Self::Failed(error) => ("failed", Some(error)),
        };
        weldsuite_i18n::tf(
            locale,
            &format!("books.recurring.send.{key}"),
            &[("error", error.map_or("", String::as_str))],
        )
    }
}

async fn generate(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        generate_route(&caller, &state, &id).await,
        "Failed to generate recurring invoice",
    )
}

async fn generate_route(caller: &Caller, state: &BooksState, id: &str) -> Reply {
    let db = &caller.db;
    let Some(rec) = load(db, id).await? else {
        return Err(Refusal::not_found("Recurring invoice", id));
    };
    if text(&rec, "status") != Some("active") {
        return Err(Refusal::bad_request("Recurring invoice is not active"));
    }
    let resolved = resolve_entity_id(caller).await?;
    if let Some(resolved) = resolved
        && text(&rec, "entityId").is_some_and(|e| !e.is_empty() && e != resolved)
    {
        return Err(Refusal::bad_request(
            "Recurring invoice belongs to a different accounting entity",
        ));
    }
    // The send failure reads in the caller's language.
    let locale = caller
        .header("accept-language")
        .and_then(weldsuite_i18n::Locale::from_accept_language)
        .unwrap_or_default();
    let generated = match generate_recurring_invoice(caller, state, &rec).await {
        Ok(mut generated) => {
            send_if_auto(caller, state, &rec, &mut generated).await;
            Ok(generated)
        }
        Err(error) => Err(error),
    };
    let generated = match generated {
        Ok(generated) => generated,
        Err(GenerateError::AlreadyGenerated) => {
            return Err(Refusal::conflict(
                "This period was already generated — reload the schedule to see its next issue date.",
            ));
        }
        Err(GenerateError::Sales(error)) => return Err(error.into()),
    };
    let count = rec["generatedCount"].as_i64().unwrap_or(0) + 1;
    let mut changes = Map::new();
    changes.insert(
        "lastGeneratedInvoiceId".into(),
        change(
            rec["lastGeneratedInvoiceId"].clone(),
            json!(generated.invoice_id),
        ),
    );
    changes.insert(
        "generatedCount".into(),
        change(rec["generatedCount"].clone(), json!(count)),
    );
    changes.insert(
        "status".into(),
        change(rec["status"].clone(), json!(generated.status)),
    );
    audit(
        caller,
        rec["entityId"].as_str(),
        id,
        "generated",
        Some(changes),
    )
    .await;
    caller.publish(
        state,
        RECURRING_INVOICE_UPDATED,
        id,
        json!({
            "id": id,
            "invoiceId": generated.invoice_id,
            "invoiceNumber": generated.invoice_number,
            "nextIssueDate": generated.next_issue_date,
            "status": generated.status,
            "generatedCount": count,
        }),
    );
    Ok(created(json!({
        "invoiceId": generated.invoice_id,
        "invoiceNumber": generated.invoice_number,
        "nextIssueDate": generated.next_issue_date,
        "status": generated.status,
        "journalEntryId": generated.journal_entry_id,
        "finalizeError": generated.finalize_error,
        "sendError": generated.send_error.as_ref().map(|failure| failure.message(locale)),
    })))
}

pub(crate) enum GenerateError {
    /// `RecurringAlreadyGeneratedError`.
    AlreadyGenerated,
    Sales(SalesError),
}

impl<E: Into<SalesError>> From<E> for GenerateError {
    fn from(error: E) -> Self {
        Self::Sales(error.into())
    }
}

/// `generateRecurringInvoice(db, rec, opts)` for a request.
pub(crate) async fn generate_recurring_invoice(
    caller: &Caller,
    state: &BooksState,
    rec: &Value,
) -> Result<Generated, GenerateError> {
    generate_on(&caller.db, caller.user(), &runtime(caller, state), rec).await
}

/// One period of a recurring invoice on a tenant database, as `user` (the
/// request's, or `None`: the system, as the daily books sweep runs it).
async fn generate_on(
    db: &weldsuite_db::PgPool,
    user: Option<&str>,
    rt: &Runtime,
    rec: &Value,
) -> Result<Generated, GenerateError> {
    if text(rec, "status") != Some("active") {
        return Err(SalesError::posting("Recurring invoice is not active").into());
    }
    let (at, stamp) = now_stamped();
    let at_ms = js::millis_of(&at).unwrap_or(0);
    let entity_id = text(rec, "entityId").unwrap_or_default().to_owned();
    let current_next = text(rec, "nextIssueDate").unwrap_or_default().to_owned();

    // A next issue date past the end date leaves no period to invoice,
    // "Generate now" included: the schedule is completed (as it is after its
    // last period) and nothing is made.
    if let (Some(end_day), Some(next_day)) =
        (day_of(text(rec, "endDate")), day_of(Some(&current_next)))
        && next_day > end_day
    {
        recurring_invoices::Entity::update_many()
            .col_expr(recurring_invoices::Column::Status, Expr::value("completed"))
            .col_expr(recurring_invoices::Column::UpdatedAt, Expr::value(stamp))
            .filter(recurring_invoices::Column::Id.eq(text(rec, "id").unwrap_or_default()))
            .filter(recurring_invoices::Column::Status.eq("active"))
            .exec(&orm(db))
            .await
            .map_err(SalesError::from)?;
        return Err(
            SalesError::posting(format!("This recurring invoice ended on {end_day}.")).into(),
        );
    }

    let current_ms = js::millis_of(&current_next).unwrap_or(0);
    // A period is due once its date is today or past: it is consumed. "Generate
    // now" on a schedule whose next date is still ahead makes an extra invoice
    // and leaves the schedule alone. Either way the invoice is dated today: a
    // schedule resumed after a pause must not back-date into closed periods.
    let period_due = current_ms.div_euclid(DAY_MS) <= at_ms.div_euclid(DAY_MS);
    let day = schedule_day(current_ms, rec["dayOfMonth"].as_i64());
    let next_ms = if period_due {
        next_schedule_date(current_ms, text(rec, "frequency").unwrap_or_default(), day)
    } else {
        current_ms
    };
    let next_iso = js::iso_from_millis(next_ms).unwrap_or_default();
    let ended = period_due
        && text(rec, "endDate")
            .and_then(js::millis_of)
            .is_some_and(|end| next_ms > end);
    let status: &'static str = if ended { "completed" } else { "active" };
    let issue_at = at.clone();

    if period_due {
        // claimPeriod: only the run that still sees the old nextIssueDate wins.
        let claimed = claim_period(db, rec, next_ms, day, status, stamp, &current_next).await?;
        if !claimed {
            return Err(GenerateError::AlreadyGenerated);
        }
    }
    let period = Period {
        entity_id,
        at,
        stamp,
        issue_at,
        issue_ms: at_ms,
        next_iso,
        status,
    };
    let made = make_invoice(db, user, rt, rec, period).await;
    if made.is_err() && period_due {
        // No invoice was made: the period is due again, so the next run (or
        // the next click) makes it. Left claimed, it would be skipped.
        if let Err(error) = release_period(db, rec, next_ms, &current_next).await {
            tracing::error!(
                recurring = text(rec, "id").unwrap_or_default(),
                error = %error.message(),
                "recurring invoice: the period of a failed run stayed claimed"
            );
        }
    }
    Ok(made?)
}

/// What [`make_invoice`] reads of the run.
struct Period {
    entity_id: String,
    at: String,
    stamp: time::PrimitiveDateTime,
    issue_at: String,
    issue_ms: i64,
    next_iso: String,
    status: &'static str,
}

/// The invoice of a claimed period, finalized when the schedule says so. An
/// error means that no invoice was stored.
#[allow(
    clippy::too_many_lines,
    reason = "the service's steps in its order: template, tax, rows, finalize"
)]
async fn make_invoice(
    db: &weldsuite_db::PgPool,
    user: Option<&str>,
    rt: &Runtime,
    rec: &Value,
    period: Period,
) -> Result<Generated, SalesError> {
    let Period {
        entity_id,
        at,
        stamp,
        issue_at,
        issue_ms,
        next_iso,
        status,
    } = period;

    let raw = rec
        .get("templateData")
        .filter(|t| !t.is_null())
        .cloned()
        .unwrap_or_else(|| json!({}));
    let template = validate_value(&raw, read_template).unwrap_or_else(|_| json!({}));
    let currency = match template["currency"].as_str().filter(|c| !c.is_empty()) {
        Some(c) => c.to_owned(),
        None => resolve_entity_base_currency(db, &entity_id)
            .await
            .map_err(SalesError::from)?,
    };
    let items: Vec<Value> = template["items"].as_array().cloned().unwrap_or_default();
    let terms = template["paymentTermsDays"]
        .as_f64()
        .filter(|t| *t != 0.0 && !t.is_nan())
        .unwrap_or(30.0);
    let contact_id = text(rec, "contactId").unwrap_or_default().to_owned();
    let contact: Option<(Option<String>, Option<Value>, Option<Value>)> =
        parties::Entity::find_by_id(contact_id.clone())
            .select_only()
            .column(parties::Column::DisplayName)
            .column(parties::Column::BillingAddress)
            .column(parties::Column::ShippingAddress)
            .filter(parties::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(db))
            .await
            .map_err(SalesError::from)?;
    let (display_name, billing_raw, shipping_raw) = contact.unwrap_or((None, None, None));
    // The address the invoice is stored with: the contact's, as a new invoice does.
    let contact_email = weldsuite_books_domain::contacts::document_contact_fields(
        db,
        Some(&contact_id),
        None,
        None,
    )
    .await
    .map_err(SalesError::from)?
    .email;
    let billing = normalize_postal_address(billing_raw.as_ref());
    let shipping = normalize_postal_address(shipping_raw.as_ref());
    let tax_address = shipping.clone().or_else(|| billing.clone());

    let invoice_number = next_entity_number(db, &entity_id, SequenceType::Invoice)
        .await
        .map_err(SalesError::from)?
        .formatted;
    let invoice_id = generate_id("inv");
    let item_ids: Vec<String> = items.iter().map(|_| generate_id("ili")).collect();
    let number_text = |value: &Value, fallback: f64| {
        let n = value
            .as_f64()
            .filter(|n| *n != 0.0 && !n.is_nan())
            .unwrap_or(fallback);
        js::number_text(n)
    };
    let lines: Vec<DocumentTaxItem> = items
        .iter()
        .enumerate()
        .map(|(idx, item)| DocumentTaxItem {
            id: Some(item_ids[idx].clone()),
            description: item["description"].as_str().map(str::to_owned),
            quantity: Some(number_text(&item["quantity"], 1.0)),
            unit_price: number_text(&item["unitPrice"], 0.0),
            discount_percent: Some("0".into()),
            tax_rate_id: item["taxRateId"].as_str().map(str::to_owned),
            #[allow(clippy::cast_precision_loss)]
            sort_order: Some(idx as f64),
            product_id: item["productId"].as_str().map(str::to_owned),
            tax_code: item["taxCode"].as_str().map(str::to_owned),
            tax_use: item["taxUse"].as_str().map(str::to_owned),
            tax_included: Some(item["taxIncluded"].as_bool().unwrap_or(false)),
            // Only WeldSuite's own plan billing writes it: `read_template`
            // drops it from a customer's schedule.
            charged_tax: item["chargedTax"].as_str().map(str::to_owned),
            ncm: item["ncm"].as_str().map(str::to_owned),
            cfop: item["cfop"].as_str().map(str::to_owned),
            fiscal_data: item.get("fiscalData").filter(|f| !f.is_null()).cloned(),
            ..DocumentTaxItem::default()
        })
        .collect();
    let ship_from = normalize_postal_address(template.get("shipFromAddress"));
    let gst = resolve_gst_supply(
        db,
        SupplyArgs {
            entity_id: &entity_id,
            contact_id: Some(&contact_id),
            place_of_supply: None,
            shipping_address: shipping.as_ref(),
            billing_address: billing.as_ref(),
        },
    )
    .await
    .map_err(SalesError::from)?;
    let doc = DocumentContext {
        kind: DocumentKind::Invoice,
        document_id: Some(invoice_id.clone()),
        document_number: Some(invoice_number.clone()),
        contact_id: Some(contact_id.clone()),
        issue_date: IssueDate::Instant(issue_at.clone()),
        currency: Some(currency.clone()),
        billing_address: billing.clone(),
        shipping_address: shipping.clone(),
        delivery_address: None,
        ship_from_address: ship_from.clone(),
        marketplace_facilitated: None,
        fiscal_data: template.get("fiscalData").filter(|f| !f.is_null()).cloned(),
        original_invoice_id: None,
    };
    let country = tax_address
        .as_ref()
        .and_then(|a| a["country"].as_str().map(str::to_owned));
    let province = tax_address
        .as_ref()
        .and_then(|a| a["state"].as_str().map(str::to_owned));
    let mut args = TaxArgs::new(
        &entity_id,
        weldsuite_books_domain::tax::Direction::Sales,
        &lines,
    );
    args.buyer_country = country.as_deref();
    args.billing_province = province.as_deref();
    let mut args = args.with_gst(gst.as_ref());
    args.document = Some(&doc);
    args.runtime = Some(rt);
    let drafted: Drafted = calculate_draft_tax(db, &args)
        .await
        .map_err(SalesError::from)?;
    let totals = &drafted.calc;
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    let due = js::iso_from_millis(issue_ms + (terms * DAY_MS as f64) as i64).unwrap_or_default();

    let or_null = |value: &Value| match value.as_str().filter(|v| !v.is_empty()) {
        Some(v) => json!(v),
        None => Value::Null,
    };
    let mut invoice = Map::new();
    invoice.insert("id".into(), json!(invoice_id));
    invoice.insert("entityId".into(), json!(entity_id));
    invoice.insert("invoiceNumber".into(), json!(invoice_number));
    invoice.insert("type".into(), json!("standard"));
    invoice.insert("status".into(), json!("draft"));
    invoice.insert("contactId".into(), json!(contact_id));
    invoice.insert(
        "contactName".into(),
        json!(display_name.filter(|n| !n.is_empty())),
    );
    invoice.insert("contactEmail".into(), json!(contact_email));
    invoice.insert("issueDate".into(), json!(issue_at));
    invoice.insert("dueDate".into(), json!(due));
    invoice.insert("currency".into(), json!(currency));
    invoice.extend(invoice_tax_columns(totals));
    if let Some(message) = &drafted.failure {
        invoice.insert(
            "taxWarnings".into(),
            json!([engine_unavailable_warning(message)]),
        );
    }
    invoice.insert("shipFromAddress".into(), json!(ship_from));
    invoice.insert(
        "placeOfSupply".into(),
        json!(gst.as_ref().and_then(|g| g.place_of_supply.clone())),
    );
    invoice.insert(
        "fiscalData".into(),
        template.get("fiscalData").cloned().unwrap_or(Value::Null),
    );
    invoice.insert("amountPaid".into(), json!("0"));
    invoice.insert("balanceDue".into(), json!(totals.balance_due));
    invoice.insert("paymentTermsDays".into(), js::number_value(terms));
    invoice.insert("reference".into(), or_null(&template["reference"]));
    invoice.insert("notes".into(), or_null(&template["notes"]));
    invoice.insert("internalNotes".into(), or_null(&template["internalNotes"]));
    invoice.insert("billingAddress".into(), json!(billing));
    invoice.insert("shippingAddress".into(), json!(shipping));
    invoice.insert(
        "revenueAccountId".into(),
        or_null(&template["revenueAccountId"]),
    );
    invoice.insert("recurringInvoiceId".into(), rec["id"].clone());
    invoice.insert("createdBy".into(), json!(user));
    invoice.insert("createdAt".into(), json!(at));
    invoice.insert("updatedAt".into(), json!(at));

    let rows: Vec<Map<String, Value>> = items
        .iter()
        .enumerate()
        .map(|(idx, item)| {
            let mut row = Map::new();
            row.insert("id".into(), json!(item_ids[idx]));
            row.insert("entityId".into(), json!(entity_id));
            row.insert("invoiceId".into(), json!(invoice_id));
            row.insert("description".into(), item["description"].clone());
            row.insert("quantity".into(), json!(lines[idx].quantity));
            row.insert("unitPrice".into(), json!(lines[idx].unit_price));
            row.insert("unit".into(), or_null(&item["unit"]));
            row.insert("discountPercent".into(), json!("0"));
            row.extend(item_tax_columns(totals, idx));
            let account = item["accountId"]
                .as_str()
                .filter(|a| !a.is_empty())
                .or_else(|| {
                    template["revenueAccountId"]
                        .as_str()
                        .filter(|a| !a.is_empty())
                });
            row.insert("accountId".into(), json!(account));
            row.insert("productId".into(), or_null(&item["productId"]));
            #[allow(clippy::cast_possible_wrap)]
            row.insert("sortOrder".into(), json!(idx as i64));
            row.insert("taxCode".into(), or_null(&item["taxCode"]));
            row.insert("hsnSac".into(), or_null(&item["hsnSac"]));
            row.insert("ncm".into(), or_null(&item["ncm"]));
            row.insert("cfop".into(), or_null(&item["cfop"]));
            row.insert(
                "fiscalData".into(),
                item.get("fiscalData").cloned().unwrap_or(Value::Null),
            );
            row.insert("taxUse".into(), or_null(&item["taxUse"]));
            row.insert(
                "taxIncluded".into(),
                json!(item["taxIncluded"].as_bool().unwrap_or(false)),
            );
            row.insert("classId".into(), or_null(&item["classId"]));
            row.insert("locationId".into(), or_null(&item["locationId"]));
            row.insert("createdAt".into(), json!(at));
            row.insert("updatedAt".into(), json!(at));
            row
        })
        .collect();
    let count = rec["generatedCount"].as_i64().unwrap_or(0) + 1;
    let mut tx = db.begin().await.map_err(SalesError::from)?;
    INVOICES
        .insert_raw(&mut *tx, INVOICES.values(&invoice))
        .await
        .map_err(SalesError::from)?;
    for row in &rows {
        INVOICE_ITEMS
            .insert_raw(&mut *tx, INVOICE_ITEMS.values(row))
            .await
            .map_err(SalesError::from)?;
    }
    recurring_invoices::Entity::update_many()
        // An `int8` the column takes as Postgres casts it, as bound before.
        .col_expr(
            recurring_invoices::Column::GeneratedCount,
            Expr::value(count),
        )
        .col_expr(
            recurring_invoices::Column::LastGeneratedAt,
            Expr::value(stamp),
        )
        .col_expr(
            recurring_invoices::Column::LastGeneratedInvoiceId,
            Expr::value(invoice_id.as_str()),
        )
        .col_expr(recurring_invoices::Column::UpdatedAt, Expr::value(stamp))
        .filter(recurring_invoices::Column::Id.eq(text(rec, "id").unwrap_or_default()))
        .exec(&OrmConn::new(&mut tx))
        .await
        .map_err(SalesError::from)?;
    tx.commit().await.map_err(SalesError::from)?;

    // autoFinalizeGenerated
    let (journal_entry_id, finalize_error) = if !rec["autoFinalize"].as_bool().unwrap_or(false) {
        (None, None)
    } else if let Some(message) = &drafted.failure {
        (
            None,
            Some(format!(
                "The sales tax engine could not calculate tax ({message}); the invoice was left as a draft."
            )),
        )
    } else if rows.is_empty() {
        (None, None)
    } else {
        match finalize_invoice(
            db,
            &invoice_id,
            FinalizeOptions {
                user_id: user.map(str::to_owned),
                // Sent only once the mail went out (`send_if_auto`).
                mark_sent: false,
                runtime: rt,
                http: rt.http.as_ref(),
            },
        )
        .await
        {
            Ok(finalized) => (finalized.journal_entry_id, None),
            Err(error) => (None, Some(error.message())),
        }
    };
    Ok(Generated {
        invoice_id,
        invoice_number,
        next_issue_date: next_iso,
        status,
        journal_entry_id,
        finalize_error,
        send_error: None,
    })
}

/// What `autoSend` does with the invoice a run just made.
#[derive(Debug, PartialEq, Eq)]
enum AutoSend {
    /// The schedule does not send.
    Off,
    /// It must, but the invoice cannot go (the reason).
    Blocked(SendFailure),
    Send,
}

fn auto_send_plan(
    rec: &Value,
    finalize_error: Option<&str>,
    journal_entry_id: Option<&str>,
) -> AutoSend {
    if !rec["autoSend"].as_bool().unwrap_or(false) {
        return AutoSend::Off;
    }
    if !rec["autoFinalize"].as_bool().unwrap_or(false) {
        return AutoSend::Blocked(SendFailure::AutoFinalizeOff);
    }
    if let Some(error) = finalize_error {
        return AutoSend::Blocked(SendFailure::FinalizeFailed(error.to_owned()));
    }
    if journal_entry_id.is_none() {
        return AutoSend::Blocked(SendFailure::NotFinalized);
    }
    AutoSend::Send
}

/// `autoSend`: mail the invoice a run made, after its transaction and its
/// finalizing are done. A failure is the run's `send_error`; the invoice
/// stays as it is (finalized, not sent).
pub(crate) async fn send_if_auto(
    caller: &Caller,
    state: &BooksState,
    rec: &Value,
    generated: &mut Generated,
) {
    generated.send_error = match auto_send_plan(
        rec,
        generated.finalize_error.as_deref(),
        generated.journal_entry_id.as_deref(),
    ) {
        AutoSend::Off => None,
        AutoSend::Blocked(reason) => Some(reason),
        AutoSend::Send => {
            crate::delivery::send_generated_invoice(caller, state, &generated.invoice_id)
                .await
                .err()
        }
    };
}

/// `claimPeriod`: moves `nextIssueDate` on (with the schedule's new status)
/// only while it still holds `current_next`, the date this run read.
/// Whether this run won the period.
async fn claim_period(
    db: &weldsuite_db::PgPool,
    rec: &Value,
    next_ms: i64,
    day: i64,
    status: &str,
    stamp: time::PrimitiveDateTime,
    current_next: &str,
) -> Result<bool, SalesError> {
    let invalid = || SalesError::from(Refusal::Internal("Invalid time value".to_owned()));
    // A day some months don't have: kept, so the date returns to it.
    let day_of_month = i32::try_from(day).ok().filter(|day| *day > 28).map_or_else(
        || recurring_invoices::Column::DayOfMonth.into_expr(),
        Expr::value,
    );
    let next = millis_timestamp(next_ms).ok_or_else(invalid)?;
    let current = timestamp_of(current_next).ok_or_else(invalid)?;
    let claimed = recurring_invoices::Entity::update_many()
        .col_expr(recurring_invoices::Column::NextIssueDate, Expr::value(next))
        .col_expr(recurring_invoices::Column::DayOfMonth, day_of_month)
        .col_expr(recurring_invoices::Column::Status, Expr::value(status))
        .col_expr(recurring_invoices::Column::UpdatedAt, Expr::value(stamp))
        .filter(recurring_invoices::Column::Id.eq(text(rec, "id").unwrap_or_default()))
        .filter(recurring_invoices::Column::NextIssueDate.eq(current))
        .exec(&orm(db))
        .await?;
    Ok(claimed.rows_affected > 0)
}

/// Gives a claimed period back after a run that made no invoice, while the
/// schedule still stands where [`claim_period`] put it.
async fn release_period(
    db: &weldsuite_db::PgPool,
    rec: &Value,
    next_ms: i64,
    current_next: &str,
) -> Result<(), SalesError> {
    let invalid = || SalesError::from(Refusal::Internal("Invalid time value".to_owned()));
    let next = millis_timestamp(next_ms).ok_or_else(invalid)?;
    let current = timestamp_of(current_next).ok_or_else(invalid)?;
    // Paused by someone in the meantime: it stays paused.
    let status = Expr::case(recurring_invoices::Column::Status.eq("completed"), "active")
        .finally(recurring_invoices::Column::Status.into_expr());
    recurring_invoices::Entity::update_many()
        .col_expr(
            recurring_invoices::Column::NextIssueDate,
            Expr::value(current),
        )
        .col_expr(recurring_invoices::Column::Status, status.into())
        .filter(recurring_invoices::Column::Id.eq(text(rec, "id").unwrap_or_default()))
        .filter(recurring_invoices::Column::NextIssueDate.eq(next))
        // An invoice that was stored after all counted up.
        .filter(sea_orm::ExprTrait::eq(
            Expr::from(Func::coalesce([
                recurring_invoices::Column::GeneratedCount.into_expr(),
                Expr::val(0),
            ])),
            rec["generatedCount"].as_i64().unwrap_or(0),
        ))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// What [`generate_recurring_invoice_as_system`] made: the invoice number,
/// and why it stayed a draft when finalizing failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemGenerated {
    pub invoice_id: String,
    pub invoice_number: String,
    pub finalize_error: Option<String>,
    /// Why `autoSend` did not mail the invoice.
    pub send_error: Option<SendFailure>,
}

/// Why [`generate_recurring_invoice_as_system`] made nothing.
#[derive(Debug)]
pub enum SystemGenerateError {
    /// `RecurringAlreadyGeneratedError`: another run claimed this period.
    AlreadyGenerated,
    /// Anything else, with its message.
    Failed(String),
}

/// `generateRecurringInvoice(db, rec, { userId: null, now, tax })`: the
/// daily books sweep's run of a due recurring invoice (a `recurring_invoices`
/// row as Drizzle returns it) on a tenant database, as the system. The route
/// (`POST /:id/generate`) runs the same steps as its caller.
pub async fn generate_recurring_invoice_as_system(
    db: &weldsuite_db::PgPool,
    runtime: &Runtime,
    rec: &Value,
) -> Result<SystemGenerated, SystemGenerateError> {
    system_result(generate_on(db, None, runtime, rec).await)
}

/// [`generate_recurring_invoice_as_system`], then the schedule's `autoSend`:
/// the invoice is mailed to its contact (after the generation committed) and
/// marked sent only once the mail went out; why it was not is `send_error`.
/// `caller` is the system caller of the sweep's workspace.
pub async fn generate_and_send_recurring_invoice_as_system(
    caller: &Caller,
    state: &BooksState,
    runtime: &Runtime,
    rec: &Value,
) -> Result<SystemGenerated, SystemGenerateError> {
    match generate_on(&caller.db, None, runtime, rec).await {
        Ok(mut generated) => {
            send_if_auto(caller, state, rec, &mut generated).await;
            system_result(Ok(generated))
        }
        Err(error) => system_result(Err(error)),
    }
}

fn system_result(
    result: Result<Generated, GenerateError>,
) -> Result<SystemGenerated, SystemGenerateError> {
    match result {
        Ok(generated) => Ok(SystemGenerated {
            invoice_id: generated.invoice_id,
            invoice_number: generated.invoice_number,
            finalize_error: generated.finalize_error,
            send_error: generated.send_error,
        }),
        Err(GenerateError::AlreadyGenerated) => Err(SystemGenerateError::AlreadyGenerated),
        Err(GenerateError::Sales(error)) => Err(SystemGenerateError::Failed(error.message())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(y: i64, m: i64, d: i64) -> i64 {
        js::days_from_civil(y, m, d) * DAY_MS
    }

    #[test]
    fn month_end_clamps_to_the_last_day_of_the_month() {
        // 31 Jan monthly is 28 Feb (29 in a leap year), never 3 Mar.
        assert_eq!(
            next_schedule_date(ms(2026, 1, 31), "monthly", 31),
            ms(2026, 2, 28)
        );
        assert_eq!(
            next_schedule_date(ms(2028, 1, 31), "monthly", 31),
            ms(2028, 2, 29)
        );
        assert_eq!(
            next_schedule_date(ms(2026, 11, 30), "quarterly", 30),
            ms(2027, 2, 28)
        );
        assert_eq!(
            next_schedule_date(ms(2028, 2, 29), "yearly", 29),
            ms(2029, 2, 28)
        );
        assert_eq!(
            next_schedule_date(ms(2026, 8, 31), "biannually", 31),
            ms(2027, 2, 28)
        );
    }

    #[test]
    fn a_schedule_on_the_31st_returns_to_the_31st() {
        let mut at = ms(2026, 1, 31);
        let mut day = None;
        let mut dates = Vec::new();
        for _ in 0..4 {
            let on = schedule_day(at, day);
            day = Some(on);
            at = next_schedule_date(at, "monthly", on);
            dates.push(at);
        }
        assert_eq!(
            dates,
            [
                ms(2026, 2, 28),
                ms(2026, 3, 31),
                ms(2026, 4, 30),
                ms(2026, 5, 31)
            ]
        );
        // A date that is not the end of its month is its own day.
        assert_eq!(schedule_day(ms(2026, 3, 28), Some(31)), 28);
        assert_eq!(schedule_day(ms(2026, 3, 31), Some(15)), 31);
        assert_eq!(schedule_day(ms(2026, 2, 28), None), 28);
    }

    #[test]
    fn an_end_date_before_the_next_issue_date_is_refused() {
        assert!(recurring_dates_error(Some("2026-12-01"), Some("2026-11-01")).is_some());
        assert!(recurring_dates_error(Some("2026-12-01"), Some("2026-12-01")).is_none());
        assert!(recurring_dates_error(Some("2026-12-01T00:00:00.000Z"), None).is_none());
        assert!(recurring_dates_error(Some("2026-12-01"), Some("")).is_none());
        assert_eq!(
            day_of(Some("2026-11-01T00:00:00.000Z")).as_deref(),
            Some("2026-11-01")
        );
    }

    #[test]
    fn an_edit_can_take_the_name_and_the_end_date_off() {
        let read = |body: &Value| {
            let mut issues = Issues::default();
            let out = read_recurring(&mut issues, body.as_object().expect("object"), true);
            assert!(issues.is_empty());
            out
        };
        let emptied = read(&json!({ "name": null, "endDate": null }));
        assert_eq!(emptied.get("name"), Some(&Value::Null));
        assert_eq!(emptied.get("endDate"), Some(&Value::Null));
        // Left out: what is stored stays.
        let other = read(&json!({ "frequency": "monthly" }));
        assert!(!other.contains_key("name") && !other.contains_key("endDate"));
    }

    #[test]
    fn auto_send_needs_auto_finalize() {
        assert!(auto_send_refusal(true, false).is_some());
        assert!(auto_send_refusal(true, true).is_none());
        assert!(auto_send_refusal(false, false).is_none());
        let rec = json!({ "autoSend": true, "autoFinalize": false });
        let none = Map::new();
        assert!(!flag_after(&none, Some(&rec), "autoFinalize"));
        let mut turn_on = Map::new();
        turn_on.insert("autoFinalize".into(), json!(true));
        assert!(flag_after(&turn_on, Some(&rec), "autoFinalize"));
        assert!(flag_after(&none, Some(&rec), "autoSend"));
    }

    #[test]
    fn the_invoice_is_only_sent_when_it_was_finalized() {
        let on = json!({ "autoSend": true, "autoFinalize": true });
        assert_eq!(auto_send_plan(&json!({}), None, None), AutoSend::Off);
        assert_eq!(auto_send_plan(&on, None, Some("je_1")), AutoSend::Send);
        // Never marked sent without a mail, never finalized for it.
        assert_eq!(
            auto_send_plan(&on, None, None),
            AutoSend::Blocked(SendFailure::NotFinalized)
        );
        assert_eq!(
            auto_send_plan(&on, Some("tax engine down"), None),
            AutoSend::Blocked(SendFailure::FinalizeFailed("tax engine down".into()))
        );
        let alone = json!({ "autoSend": true, "autoFinalize": false });
        assert_eq!(
            auto_send_plan(&alone, None, Some("je_1")),
            AutoSend::Blocked(SendFailure::AutoFinalizeOff)
        );
    }

    #[test]
    fn a_send_failure_reads_in_the_readers_language() {
        let en = weldsuite_i18n::Locale::EN;
        let nl = weldsuite_i18n::Locale::parse("nl").expect("nl");
        assert_eq!(
            SendFailure::NoAddress.message(en),
            "Cannot send: the contact has no e-mail address."
        );
        assert_ne!(
            SendFailure::NoAddress.message(nl),
            SendFailure::NoAddress.message(en)
        );
        let failed = SendFailure::Failed("connection reset".into()).message(nl);
        assert!(failed.ends_with("connection reset"), "{failed}");
        assert!(!failed.contains("{error}"), "{failed}");
        // A draft never had a mail tried; anything after finalizing did.
        assert!(SendFailure::NotFinalized.is_draft() && SendFailure::AutoFinalizeOff.is_draft());
        assert!(!SendFailure::MailRefused.is_draft() && !SendFailure::NoAddress.is_draft());
    }

    #[test]
    fn other_dates_step_by_the_frequency() {
        assert_eq!(
            next_schedule_date(ms(2026, 1, 15), "monthly", 15),
            ms(2026, 2, 15)
        );
        assert_eq!(
            next_schedule_date(ms(2026, 12, 15), "monthly", 15),
            ms(2027, 1, 15)
        );
        assert_eq!(
            next_schedule_date(ms(2026, 1, 15), "weekly", 15),
            ms(2026, 1, 22)
        );
        assert_eq!(
            next_schedule_date(ms(2026, 1, 15), "biweekly", 15),
            ms(2026, 1, 29)
        );
    }
}
