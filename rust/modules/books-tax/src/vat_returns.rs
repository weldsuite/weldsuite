//! `/api/vat-returns` (`routes/vat-returns/index.ts`): the Dutch
//! BTW-aangifte (calculated → reviewed → filed → accepted / rejected), its
//! suppletie, its SBR/XBRL message, the VAT returns customers of other
//! countries copy into their tax office's site
//! ([`crate::country_returns`]: calculated → reviewed → filed, nothing is
//! sent), and India's GST worksheet
//! (`GET /gst-worksheet`, computed on demand, nothing stored).
//!
//! Filing goes through Digipoort when the install has a connection
//! ([`crate::digipoort`]: `submitted`, then `accepted` or `rejected`);
//! without one it is the worker's simulated submission ([`crate::filing`]).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use time::PrimitiveDateTime;
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::guards::{AuditInput, change, is_kor_active, write_accounting_audit};
use weldsuite_books_domain::http::{
    BooksState, Caller, Refusal, Reply, created, no_content, now, now_ms, ok, reply, validate,
};
use weldsuite_books_domain::js;
use weldsuite_books_domain::jurisdictions::features;
use weldsuite_catalogs::entity_events::{
    VAT_RETURN_CREATED, VAT_RETURN_DELETED, VAT_RETURN_UPDATED,
};
use weldsuite_db::{OrmConn, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_kit::validation::{Issues, Number, Presence, Text};
use weldsuite_legal_entities::{EntityRecordGuard, EntityTable};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::country_returns::{self, Boxes, Correction, form_of};
use crate::digipoort::{
    Filing, deliver, is_delivery, record_refusal, refresh, status_body, watch_statuses,
};
use crate::filing::{
    FILED_STATUSES, Submission, file_period, filing_status, is_unfiled, iso_day, load_period_lines,
    overlapping_period, parse_period, submit_filing,
};
use crate::message::{Message, check_filing_day, downloadable};
use crate::nl::{self, Rubrieken, VatXmlInput, compute_rubrieken};
use crate::orm_bridge::{day_of, now_and_stamp, timestamp_of_iso, to_json, to_json_rows};
use crate::return_boxes::ReturnBoxes;
use weldsuite_schema::tenant::{entities, vat_returns};

pub(crate) fn router<S, Q>(state: BooksState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route("/", get(list).route_layer(need("reports:read")))
        .route(
            "/gst-worksheet",
            get(crate::gst::worksheet).route_layer(need("reports:read")),
        )
        // The quarterly One-Stop Shop return, calculated on request.
        .route(
            "/oss",
            get(crate::oss::read).route_layer(need("reports:read")),
        )
        .route(
            "/oss/mark-filed",
            post(crate::oss::mark_filed).route_layer(need("reports:update")),
        )
        // The quarterly turnover statement of the EU-KOR, likewise.
        .route(
            "/eu-kor",
            get(crate::eu_kor::read).route_layer(need("reports:read")),
        )
        .route(
            "/eu-kor/mark-filed",
            post(crate::eu_kor::mark_filed).route_layer(need("reports:update")),
        )
        // Booked webshop VAT that is missing from the return.
        .route(
            "/order-vat",
            get(crate::order_vat::read).route_layer(need("reports:read")),
        )
        .route(
            "/order-vat",
            post(crate::order_vat::add).route_layer(need("reports:update")),
        )
        .route("/{id}", get(detail).route_layer(need("reports:read")))
        .route(
            "/calculate",
            post(calculate).route_layer(need("reports:create")),
        )
        .route(
            "/{id}",
            axum::routing::patch(update).route_layer(need("reports:update")),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(need("reports:delete")),
        )
        .route("/{id}/file", post(file).route_layer(need("reports:update")))
        .route(
            "/{id}/mark-filed",
            post(mark_filed).route_layer(need("reports:update")),
        )
        .route(
            "/{id}/suppletie",
            post(suppletie).route_layer(need("reports:create")),
        )
        .route(
            "/{id}/filing-status",
            get(status).route_layer(need("reports:read")),
        )
        .route("/{id}/xml", get(xml).route_layer(need("reports:read")))
        // Rust only (edition feature `books-questions`): the Check step's warnings.
        .route(
            "/{id}/checks",
            get(crate::vat_checks::checks).route_layer(need("reports:read")),
        )
        // A record of an entity the request may not touch answers 404
        // (per-entity access; books-api `guardEntityRecords`).
        .route_layer(
            EntityRecordGuard::table(EntityTable::new("vat_returns"), "VAT return").layer(),
        )
        .with_state(state)
}

/// The suppletie states what was filed before, so something must have been.
const NOTHING_TO_CORRECT: &str = "No filed VAT return of this period was found, so there is nothing to correct. File the regular VAT return instead.";

/// The phone number is a mandatory part of the aangifte message.
const PHONE_REQUIRED: &str = "A telephone number is required in the BTW-aangifte message. Add it to the entity contact details first.";

const BY_HAND: &str = "WeldBooks does not send this VAT return and has no file of it. Copy the amounts into the tax office's own site and mark the return as filed.";

/// A live return, as Drizzle returns it.
async fn find(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    vat_returns::Entity::find()
        .filter(vat_returns::Column::Id.eq(id))
        .filter(vat_returns::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(to_json)
        .transpose()
}

/// The entity row as Drizzle returns it; `live` adds `deleted_at is null`.
pub(crate) async fn entity_row(db: &PgPool, id: &str, live: bool) -> Result<Option<Value>, DbErr> {
    let mut find = entities::Entity::find().filter(entities::Column::Id.eq(id));
    if live {
        find = find.filter(entities::Column::DeletedAt.is_null());
    }
    find.one(&orm(db)).await?.map(to_json).transpose()
}

fn text<'a>(row: &'a Value, key: &str) -> Option<&'a str> {
    row.get(key).and_then(Value::as_str)
}

/// `entityRow.taxIdentifiers?.vatNumber`, when truthy.
pub(crate) fn btw_number(entity: &Value) -> Option<String> {
    entity
        .get("taxIdentifiers")
        .and_then(|t| t.get("vatNumber"))
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

/// `entityRow.legalName || entityRow.name`.
pub(crate) fn company_name(entity: &Value) -> String {
    text(entity, "legalName")
        .filter(|n| !n.is_empty())
        .or_else(|| text(entity, "name"))
        .unwrap_or_default()
        .to_owned()
}

/// `entityRow.contact?.phone || ''`.
pub(crate) fn phone(entity: &Value) -> String {
    entity
        .get("contact")
        .and_then(|c| c.get("phone"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// `getJurisdictionFeatures(code)[feature]`.
pub(crate) fn has_feature(code: Option<&str>, feature: &str) -> bool {
    features(code)[feature].as_bool().unwrap_or(false)
}

/// The country of the entity a stored return is of.
async fn country_of(db: &PgPool, ret: &Value) -> Result<Option<String>, DbErr> {
    let entity = entity_row(db, text(ret, "entityId").unwrap_or_default(), false).await?;
    Ok(entity.and_then(|e| text(&e, "jurisdictionCode").map(str::to_owned)))
}

/// A return customers copy by hand has no message to send or download.
async fn refuse_by_hand(db: &PgPool, ret: &Value) -> Result<(), Refusal> {
    if form_of(country_of(db, ret).await?.as_deref()).is_some() {
        return Err(Refusal::bad_request(BY_HAND));
    }
    Ok(())
}

/// The return of a period, from its ledger lines.
async fn calculate_boxes(
    db: &PgPool,
    country: Option<&str>,
    entity_id: &str,
    start: &str,
    end: &str,
) -> Result<ReturnBoxes, DbErr> {
    let (start, end) = (iso_day(start), iso_day(end));
    if let Some(form) = form_of(country) {
        let lines = country_returns::load(db, entity_id, &start, &end).await?;
        return Ok(ReturnBoxes::Country(Boxes::calculate(form, &lines)));
    }
    let lines = load_period_lines(db, entity_id, &start, &end).await?;
    let lines: Vec<_> = lines.into_iter().map(|l| l.line).collect();
    Ok(ReturnBoxes::Dutch(compute_rubrieken(&lines)))
}

/// What the Belastingdienst holds for the period: the boxes of the newest
/// filed return, the regular one or a suppletie of it (each suppletie states
/// the whole period anew). `except` leaves out the suppletie being filed.
async fn filed_boxes(
    db: &PgPool,
    country: Option<&str>,
    entity_id: &str,
    start: &str,
    end: &str,
    except: Option<&str>,
) -> Result<Option<ReturnBoxes>, DbErr> {
    let mut find = vat_returns::Entity::find()
        .filter(vat_returns::Column::EntityId.eq(entity_id))
        .filter(vat_returns::Column::PeriodStart.eq(timestamp_of_iso(start)?))
        .filter(vat_returns::Column::PeriodEnd.eq(timestamp_of_iso(end)?))
        .filter(vat_returns::Column::Status.is_in(FILED_STATUSES))
        .filter(vat_returns::Column::DeletedAt.is_null());
    if let Some(id) = except {
        find = find.filter(vat_returns::Column::Id.ne(id));
    }
    let row = find
        .order_by_desc(vat_returns::Column::CreatedAt)
        .one(&orm(db))
        .await?;
    Ok(row.and_then(|row| ReturnBoxes::read(country, row.rubrieken.as_ref())))
}

/// For a suppletie: the total already filed for its period, `None` when no
/// filed return is left.
async fn total_filed_before(db: &PgPool, ret: &Value) -> Result<Option<f64>, DbErr> {
    // Only a Dutch return has a suppletie.
    let filed = filed_boxes(
        db,
        Some("NL"),
        text(ret, "entityId").unwrap_or_default(),
        text(ret, "periodStart").unwrap_or_default(),
        text(ret, "periodEnd").unwrap_or_default(),
        text(ret, "id"),
    )
    .await?;
    Ok(filed.and_then(|filed| match filed {
        ReturnBoxes::Dutch(rubrieken) => Some(nl::declared_total(&rubrieken)),
        ReturnBoxes::Country(_) => None,
    }))
}

/// The start of a message's reference.
fn reference_kind(filing: Filing) -> &'static str {
    if filing == Filing::Suppletie {
        "SUP"
    } else {
        "OB"
    }
}

/// The XBRL of a stored return; `corrects_total` makes it a suppletie.
fn vat_xml(
    ret: &Value,
    entity: &Value,
    message: &Message,
    rubrieken: &Rubrieken,
    corrects_total: Option<f64>,
) -> String {
    let name = company_name(entity);
    nl::generate_vat_xml(&VatXmlInput {
        header: message.header(),
        contact_name: &name,
        contact_phone: &phone(entity),
        period_start: text(ret, "periodStart").unwrap_or_default(),
        period_end: text(ret, "periodEnd").unwrap_or_default(),
        rubrieken,
        corrects_total,
    })
}

// ── GET / ───────────────────────────────────────────────────────────────────

async fn list(caller: Caller) -> Response {
    reply(list_returns(&caller).await, "Failed to fetch VAT returns")
}

async fn list_returns(caller: &Caller) -> Reply {
    let Some(entity_id) = resolve_entity_id(caller).await? else {
        return Err(Refusal::bad_request("No accounting entity resolved"));
    };
    let entity = entity_row(&caller.db, &entity_id, false).await?;
    let country = entity.as_ref().and_then(|e| text(e, "jurisdictionCode"));
    let rows = vat_returns::Entity::find()
        .filter(vat_returns::Column::DeletedAt.is_null())
        .filter(vat_returns::Column::EntityId.eq(&entity_id))
        .order_by_desc(vat_returns::Column::PeriodStart)
        .all(&orm(&caller.db))
        .await
        .and_then(to_json_rows)?;
    Ok(ok(Value::Array(
        rows.into_iter()
            .map(|row| ReturnBoxes::normalized(country, row))
            .collect(),
    )))
}

// ── GET /:id ────────────────────────────────────────────────────────────────

async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    reply(
        async {
            let Some(ret) = find(&caller.db, &id).await? else {
                return Err(Refusal::not_found("VAT return", &id));
            };
            let country = country_of(&caller.db, &ret).await?;
            Ok(ok(ReturnBoxes::normalized(country.as_deref(), ret)))
        }
        .await,
        "Failed to fetch VAT return",
    )
}

// ── POST /calculate ─────────────────────────────────────────────────────────

/// The calculate body (`periodType`, `periodStart`, `periodEnd`, `periodLabel`).
pub(crate) struct PeriodBody {
    pub period_type: String,
    pub period_start: String,
    pub period_end: String,
    pub period_label: Option<String>,
}

pub(crate) fn read_period(issues: &mut Issues, body: &Map<String, Value>) -> PeriodBody {
    let period_type = issues
        .choice(
            body,
            "periodType",
            Presence::Required,
            &["monthly", "quarterly", "yearly"],
        )
        .into_option();
    let period_start = issues.text(body, "periodStart", Presence::Required, None, None);
    let period_end = issues.text(body, "periodEnd", Presence::Required, None, None);
    let period_label = issues.text(body, "periodLabel", Presence::Optional, None, None);
    PeriodBody {
        period_type: period_type.unwrap_or_default(),
        period_start: period_start.into_option().unwrap_or_default(),
        period_end: period_end.into_option().unwrap_or_default(),
        period_label: period_label.into_option(),
    }
}

async fn calculate(
    caller: Caller,
    State(state): State<BooksState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, read_period) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to calculate VAT return"),
    };
    reply(
        calculate_return(&caller, &state, data).await,
        "Failed to calculate VAT return",
    )
}

async fn calculate_return(caller: &Caller, state: &BooksState, data: PeriodBody) -> Reply {
    let db = &caller.db;
    let Some(entity_id) = resolve_entity_id(caller).await? else {
        return Err(Refusal::bad_request("No accounting entity resolved"));
    };
    let Some(entity) = entity_row(db, &entity_id, true).await? else {
        return Err(Refusal::not_found("Entity", &entity_id));
    };
    let code = text(&entity, "jurisdictionCode");
    let form = form_of(code);
    if form.is_none() && !has_feature(code, "vatReturn") {
        return Err(Refusal::bad_request(
            "WeldBooks makes no VAT return for this entity's jurisdiction. Use the tax return for its own jurisdiction.",
        ));
    }
    if let Some(form) = form
        && !form.periods.contains(&data.period_type.as_str())
    {
        return Err(Refusal::bad_request(format!(
            "A VAT return in {} is {}.",
            form.country,
            form.periods.join(" or ")
        )));
    }
    // `resolveNewPeriod`: one whole month, quarter or year, and no overlap
    // with another return of the entity; recalculating the same period is fine.
    let (start, end) = parse_period(&data.period_start, &data.period_end, &data.period_type)
        .map_err(Refusal::bad_request)?;
    let (start_at, end_at) = (timestamp_of_iso(&start)?, timestamp_of_iso(&end)?);
    // A period is without a return when the KOR covers all of it.
    let kor = |day: &str| {
        is_kor_active(
            code.unwrap_or_default(),
            entity.get("jurisdictionSettings"),
            js::js_date_millis(day).unwrap_or_else(now_ms),
        )
    };
    if kor(&start) && kor(&end) {
        return Err(Refusal::bad_request(
            "This entity uses the kleineondernemersregeling (KOR) — no BTW-aangifte is due while KOR is active. Disable KOR in the entity settings if the exemption no longer applies.",
        ));
    }
    let periods: Vec<(PrimitiveDateTime, PrimitiveDateTime)> = vat_returns::Entity::find()
        .select_only()
        .column(vat_returns::Column::PeriodStart)
        .column(vat_returns::Column::PeriodEnd)
        .filter(vat_returns::Column::EntityId.eq(&entity_id))
        .filter(vat_returns::Column::PeriodStart.lte(end_at))
        .filter(vat_returns::Column::PeriodEnd.gte(start_at))
        .filter(vat_returns::Column::CorrectionOfId.is_null())
        .filter(vat_returns::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let periods: Vec<(String, String)> = periods
        .into_iter()
        .map(|(from, to)| (day_of(from), day_of(to)))
        .collect();
    if let Some(clash) = overlapping_period(&periods, &start, &end) {
        return Err(Refusal::bad_request(if form.is_some() {
            format!("This period overlaps the VAT return of {clash}.")
        } else {
            format!("This period overlaps the BTW-aangifte of {clash}.")
        }));
    }

    let existing = vat_returns::Entity::find()
        .filter(vat_returns::Column::EntityId.eq(&entity_id))
        .filter(vat_returns::Column::PeriodStart.eq(start_at))
        .filter(vat_returns::Column::PeriodEnd.eq(end_at))
        .filter(vat_returns::Column::CorrectionOfId.is_null())
        .filter(vat_returns::Column::DeletedAt.is_null())
        .order_by_desc(vat_returns::Column::CreatedAt)
        .one(&orm(db))
        .await
        .and_then(|row| row.map(to_json).transpose())?;
    if let Some(existing) = &existing
        && !is_unfiled(text(existing, "status").unwrap_or_default())
    {
        return Err(Refusal::bad_request(if form.is_some() {
            "The VAT return of this period has already been filed. Use \"Check for corrections\" on it to see what changed since."
        } else {
            "The BTW-aangifte of this period has already been filed. Use \"Check for corrections\" on it to file a suppletie."
        }));
    }

    // What the user filled in (KOR reduction, estimates, corrections) belongs
    // to the return: keep it.
    let before = existing
        .as_ref()
        .and_then(|e| ReturnBoxes::read(code, e.get("rubrieken")));
    let rubrieken = calculate_boxes(db, code, &entity_id, &start, &end)
        .await?
        .keeping_manual_of(before);

    let stamp = utc_now();
    let label = data.period_label.filter(|l| !l.is_empty());
    let id = match &existing {
        Some(existing) => {
            let id = text(existing, "id").unwrap_or_default().to_owned();
            let label = label
                .as_deref()
                .or_else(|| text(existing, "periodLabel"))
                .map(str::to_owned);
            vat_returns::Entity::update_many()
                .col_expr(
                    vat_returns::Column::PeriodType,
                    Expr::value(data.period_type.clone()),
                )
                .col_expr(vat_returns::Column::PeriodLabel, Expr::value(label))
                .col_expr(vat_returns::Column::Status, Expr::value("calculated"))
                .col_expr(
                    vat_returns::Column::Rubrieken,
                    Expr::value(rubrieken.to_value()),
                )
                .col_expr(
                    vat_returns::Column::XmlContent,
                    Expr::value(Option::<String>::None),
                )
                .col_expr(
                    vat_returns::Column::RejectedAt,
                    Expr::value(Option::<PrimitiveDateTime>::None),
                )
                .col_expr(
                    vat_returns::Column::RejectionReason,
                    Expr::value(Option::<String>::None),
                )
                .col_expr(vat_returns::Column::UpdatedAt, Expr::value(stamp))
                .filter(vat_returns::Column::Id.eq(&id))
                .exec(&orm(db))
                .await?;
            id
        }
        None => {
            let id = generate_id("vat");
            vat_returns::Entity::insert(vat_returns::ActiveModel {
                id: Set(id.clone()),
                entity_id: Set(entity_id.clone()),
                period_type: Set(data.period_type.clone()),
                period_start: Set(start_at),
                period_end: Set(end_at),
                period_label: Set(label.clone()),
                status: Set("calculated".to_owned()),
                rubrieken: Set(Some(rubrieken.to_value())),
                created_at: Set(stamp),
                updated_at: Set(stamp),
                ..Default::default()
            })
            .exec_without_returning(&orm(db))
            .await?;
            id
        }
    };

    let recalculated = existing.is_some();
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: Some(&entity_id),
            entity_type: "vat_return",
            entity_id: &id,
            action: if recalculated {
                "recalculated"
            } else {
                "calculated"
            },
            changes: None,
        },
    )
    .await;
    caller.publish(
        state,
        if recalculated {
            VAT_RETURN_UPDATED
        } else {
            VAT_RETURN_CREATED
        },
        &id,
        json!({ "id": id, "rubrieken": rubrieken.to_value() }),
    );
    let body = json!({ "id": id, "rubrieken": rubrieken.to_value(), "recalculated": recalculated });
    Ok(if recalculated {
        ok(body)
    } else {
        created(body)
    })
}

// ── PATCH /:id ──────────────────────────────────────────────────────────────

struct PatchBody {
    rubrieken: Option<Map<String, Value>>,
    notes: Option<String>,
}

/// `z.object({ rubrieken: z.record(z.number()).optional(), notes: z.string().optional() })`.
fn read_patch(issues: &mut Issues, body: &Map<String, Value>) -> PatchBody {
    let rubrieken = issues
        .nested(body, "rubrieken", Presence::Optional, |issues, fields| {
            for key in fields.keys() {
                issues.number(fields, key, Presence::Required, Number::default());
            }
            fields.clone()
        })
        .into_option();
    let notes = issues
        .text(body, "notes", Presence::Optional, None, None)
        .into_option();
    PatchBody { rubrieken, notes }
}

async fn update(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, read_patch) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to update VAT return"),
    };
    reply(
        update_return(&caller, &state, &id, data).await,
        "Failed to update VAT return",
    )
}

async fn update_return(caller: &Caller, state: &BooksState, id: &str, data: PatchBody) -> Reply {
    let db = &caller.db;
    let Some(ret) = find(db, id).await? else {
        return Err(Refusal::not_found("VAT return", id));
    };
    if !is_unfiled(text(&ret, "status").unwrap_or_default()) {
        return Err(Refusal::bad_request(
            "Filed VAT returns are immutable — file a correction (suppletie) instead",
        ));
    }
    let country = country_of(db, &ret).await?;
    let (now, stamp) = now_and_stamp();
    let mut update = Map::new();
    update.insert("status".into(), json!("reviewed"));
    update.insert("updatedAt".into(), json!(now));
    let mut new_rubrieken: Option<Value> = None;
    if let Some(adjust) = &data.rubrieken {
        let empty = json!({});
        let stored = ret.get("rubrieken").filter(|v| !v.is_null());
        let boxes = ReturnBoxes::read(country.as_deref(), stored.or(Some(&empty)));
        let value = boxes.map_or(Value::Null, |boxes| boxes.adjusted(adjust).to_value());
        update.insert("rubrieken".into(), value.clone());
        new_rubrieken = Some(value);
    }
    if let Some(notes) = &data.notes {
        update.insert("notes".into(), json!(notes));
    }
    let mut review = vat_returns::Entity::update_many()
        .col_expr(vat_returns::Column::Status, Expr::value("reviewed"))
        .col_expr(vat_returns::Column::UpdatedAt, Expr::value(stamp));
    if let Some(value) = &new_rubrieken {
        review = review.col_expr(vat_returns::Column::Rubrieken, Expr::value(value.clone()));
    }
    if let Some(notes) = &data.notes {
        review = review.col_expr(vat_returns::Column::Notes, Expr::value(notes.clone()));
    }
    review
        .filter(vat_returns::Column::Id.eq(id))
        .exec(&orm(db))
        .await?;

    let changes = new_rubrieken.as_ref().map(|value| {
        let mut changes = Map::new();
        changes.insert(
            "rubrieken".into(),
            change(
                ret.get("rubrieken").cloned().unwrap_or(Value::Null),
                value.clone(),
            ),
        );
        changes
    });
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: text(&ret, "entityId"),
            entity_type: "vat_return",
            entity_id: id,
            action: "reviewed",
            changes,
        },
    )
    .await;
    let mut merged = ret.as_object().cloned().unwrap_or_default();
    merged.extend(update);
    let merged = Value::Object(merged);
    caller.publish(state, VAT_RETURN_UPDATED, id, merged.clone());
    Ok(ok(ReturnBoxes::normalized(country.as_deref(), merged)))
}

// ── POST /:id/file ──────────────────────────────────────────────────────────

async fn file(caller: Caller, State(state): State<BooksState>, Path(id): Path<String>) -> Response {
    reply(
        file_return(&caller, &state, &id).await,
        "Failed to file VAT return",
    )
}

async fn file_return(caller: &Caller, state: &BooksState, id: &str) -> Reply {
    let db = &caller.db;
    let Some(ret) = find(db, id).await? else {
        return Err(Refusal::not_found("VAT return", id));
    };
    refuse_by_hand(db, &ret).await?;
    let Some(rubrieken) = nl::normalize(ret.get("rubrieken")) else {
        return Err(Refusal::bad_request(
            "VAT return has no calculated rubrieken",
        ));
    };
    let status = text(&ret, "status").unwrap_or_default().to_owned();
    if !is_unfiled(&status) {
        return Err(Refusal::bad_request("VAT return has already been filed"));
    }
    let entity_id = text(&ret, "entityId").unwrap_or_default().to_owned();
    let Some(entity) = entity_row(db, &entity_id, true).await? else {
        return Err(Refusal::not_found("Entity", &entity_id));
    };
    let filing = Filing::of_return(&ret);
    let message = Message::of(caller, state, &entity, reference_kind(filing))?;
    if phone(&entity).is_empty() {
        return Err(Refusal::bad_request(PHONE_REQUIRED));
    }
    let corrects_total = if filing == Filing::Suppletie {
        let Some(total) = total_filed_before(db, &ret).await? else {
            return Err(Refusal::bad_request(NOTHING_TO_CORRECT));
        };
        Some(total)
    } else {
        None
    };
    let xml = vat_xml(&ret, &entity, &message, &rubrieken, corrects_total);
    let kept_xml = message.kept(&xml);
    // With the install's Digipoort connection the message is delivered and
    // the return waits for the Belastingdienst (`submitted`); without one it
    // is the worker's simulated submission, recorded as filed.
    let (filed_status, submission) = match &state.digipoort {
        Some(digipoort) => {
            message.check_delivery(text(&ret, "periodStart").unwrap_or_default())?;
            check_filing_day(
                filing == Filing::Suppletie,
                &iso_day(text(&ret, "periodEnd").unwrap_or_default()),
                message.today(),
            )
            .map_err(Refusal::bad_request)?;
            let at = time::OffsetDateTime::now_utc();
            match deliver(
                digipoort,
                filing,
                &message.number,
                &message.reference,
                &xml,
                at,
            )
            .await
            {
                Ok(delivered) => (
                    "submitted",
                    Submission {
                        kenmerk: delivered.kenmerk,
                        stored: delivered.stored,
                    },
                ),
                Err(refused) => {
                    record_refusal(db, filing, id, &refused.stored, &kept_xml).await?;
                    return Err(refused.refusal(filing));
                }
            }
        }
        None => (
            "filed",
            submit_filing(&message.shown_number(), &kept_xml, filing.berichtsoort()),
        ),
    };

    let stamp = utc_now();
    let mut tx = db.begin().await?;
    vat_returns::Entity::update_many()
        .col_expr(vat_returns::Column::Status, Expr::value(filed_status))
        .col_expr(
            vat_returns::Column::Rubrieken,
            Expr::value(rubrieken.to_value()),
        )
        .col_expr(vat_returns::Column::XmlContent, Expr::value(kept_xml))
        .col_expr(
            vat_returns::Column::FilingReference,
            Expr::value(Some(submission.kenmerk.clone()).filter(|k| !k.is_empty())),
        )
        .col_expr(
            vat_returns::Column::DigipoortResponse,
            Expr::value(submission.stored.clone()),
        )
        .col_expr(vat_returns::Column::FiledAt, Expr::value(stamp))
        .col_expr(
            vat_returns::Column::FiledBy,
            Expr::value(caller.user().map(str::to_owned)),
        )
        // Filing again after a rejection clears it.
        .col_expr(
            vat_returns::Column::RejectedAt,
            Expr::value(Option::<PrimitiveDateTime>::None),
        )
        .col_expr(
            vat_returns::Column::RejectionReason,
            Expr::value(Option::<String>::None),
        )
        .col_expr(vat_returns::Column::UpdatedAt, Expr::value(stamp))
        .filter(vat_returns::Column::Id.eq(id))
        .exec(&OrmConn::new(&mut tx))
        .await?;
    // A suppletie corrects an already-stamped period; only regular returns stamp rows.
    if text(&ret, "correctionOfId").is_none() {
        file_period(
            &mut tx,
            &entity_id,
            &iso_day(text(&ret, "periodStart").unwrap_or_default()),
            &iso_day(text(&ret, "periodEnd").unwrap_or_default()),
            id,
            text(&entity, "taxLockDate"),
        )
        .await?;
    }
    tx.commit().await?;

    let mut changes = Map::new();
    changes.insert("status".into(), change(json!(status), json!(filed_status)));
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: Some(&entity_id),
            entity_type: "vat_return",
            entity_id: id,
            action: filed_status,
            changes: Some(changes),
        },
    )
    .await;
    caller.publish(
        state,
        VAT_RETURN_UPDATED,
        id,
        json!({ "id": id, "status": filed_status }),
    );
    if filed_status == "submitted" {
        watch_statuses(caller, state).await;
    }
    let success = submission.stored.get("success") == Some(&Value::Bool(true));
    let simulated = submission.stored.get("simulated") == Some(&Value::Bool(true));
    // A simulated submission (no Digipoort link here) is recorded as filed but nothing was sent.
    let message = if !success {
        "Filing failed".to_owned()
    } else if simulated {
        format!(
            "The {} was recorded as filed; the Digipoort submission was simulated and nothing was sent",
            filing.label()
        )
    } else {
        format!("The {} was submitted to Digipoort", filing.label())
    };
    Ok(ok(json!({
        "id": id,
        "status": filed_status,
        "kenmerk": submission.kenmerk,
        "digipoortSuccess": success,
        "simulated": simulated,
        "message": message,
    })))
}

// ── POST /:id/mark-filed ────────────────────────────────────────────────────

/// `markFiledSchema`: the reference the tax authority gave, and the day it was filed.
fn read_mark_filed(
    issues: &mut Issues,
    body: &Map<String, Value>,
) -> (Option<String>, Option<String>) {
    let reference = issues.text_with(
        body,
        "filingReference",
        Presence::Optional,
        Text::trimmed(None, Some(255)),
    );
    let raw = body
        .get("filedAt")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let day = issues.pattern(
        body,
        "filedAt",
        Presence::Optional,
        None,
        None,
        |text| {
            let b = text.as_bytes();
            b.len() == 10
                && b.iter().enumerate().all(|(i, c)| {
                    if i == 4 || i == 7 {
                        *c == b'-'
                    } else {
                        c.is_ascii_digit()
                    }
                })
        },
        "filedAt must be YYYY-MM-DD",
    );
    let filed_at = match (day.into_option(), raw) {
        (Some(text), _) => {
            let iso = js::js_date(&text);
            if iso.is_none() {
                issues.custom("filedAt", "filedAt is not a date");
            }
            iso
        }
        // zod runs the refine on a string that failed the regex too, so a
        // value like "31-05-2026" reports both issues.
        (None, Some(text)) => {
            if js::js_date(&text).is_none() {
                issues.custom("filedAt", "filedAt is not a date");
            }
            None
        }
        (None, None) => None,
    };
    (reference.into_option(), filed_at)
}

/// Record a return as filed without Digipoort (filed in the tax authority's
/// own portal, or an edition without the Digipoort link). The same filed
/// update and period stamp as `/file`.
async fn mark_filed(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, read_mark_filed) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to mark VAT return as filed"),
    };
    reply(
        mark_filed_return(&caller, &state, &id, data).await,
        "Failed to mark VAT return as filed",
    )
}

async fn mark_filed_return(
    caller: &Caller,
    state: &BooksState,
    id: &str,
    (reference, filed_at): (Option<String>, Option<String>),
) -> Reply {
    let db = &caller.db;
    let Some(ret) = find(db, id).await? else {
        return Err(Refusal::not_found("VAT return", id));
    };
    let country = country_of(db, &ret).await?;
    let Some(rubrieken) = ReturnBoxes::read(country.as_deref(), ret.get("rubrieken")) else {
        return Err(Refusal::bad_request(
            "VAT return has no calculated rubrieken",
        ));
    };
    let status = text(&ret, "status").unwrap_or_default().to_owned();
    if !is_unfiled(&status) {
        return Err(Refusal::bad_request("VAT return has already been filed"));
    }
    let entity_id = text(&ret, "entityId").unwrap_or_default().to_owned();
    let Some(entity) = entity_row(db, &entity_id, true).await? else {
        return Err(Refusal::not_found("Entity", &entity_id));
    };

    let reference = reference.filter(|r| !r.is_empty());
    let (now, stamp) = now_and_stamp();
    let filed_at = filed_at.unwrap_or(now);
    let filed_stamp = timestamp_of_iso(&filed_at)?;
    let mut tx = db.begin().await?;
    vat_returns::Entity::update_many()
        .col_expr(vat_returns::Column::Status, Expr::value("filed"))
        .col_expr(
            vat_returns::Column::Rubrieken,
            Expr::value(rubrieken.to_value()),
        )
        .col_expr(
            vat_returns::Column::FilingReference,
            Expr::value(reference.clone()),
        )
        .col_expr(vat_returns::Column::FiledAt, Expr::value(filed_stamp))
        .col_expr(
            vat_returns::Column::FiledBy,
            Expr::value(caller.user().map(str::to_owned)),
        )
        .col_expr(vat_returns::Column::UpdatedAt, Expr::value(stamp))
        .filter(vat_returns::Column::Id.eq(id))
        .exec(&OrmConn::new(&mut tx))
        .await?;
    // A suppletie corrects an already-stamped period; only regular returns stamp rows.
    if text(&ret, "correctionOfId").is_none() {
        file_period(
            &mut tx,
            &entity_id,
            &iso_day(text(&ret, "periodStart").unwrap_or_default()),
            &iso_day(text(&ret, "periodEnd").unwrap_or_default()),
            id,
            text(&entity, "taxLockDate"),
        )
        .await?;
    }
    tx.commit().await?;

    let mut changes = Map::new();
    changes.insert("status".into(), change(json!(status), json!("filed")));
    changes.insert(
        "filingReference".into(),
        change(
            ret.get("filingReference").cloned().unwrap_or(Value::Null),
            json!(reference),
        ),
    );
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: Some(&entity_id),
            entity_type: "vat_return",
            entity_id: id,
            action: "filed",
            changes: Some(changes),
        },
    )
    .await;
    caller.publish(
        state,
        VAT_RETURN_UPDATED,
        id,
        json!({ "id": id, "status": "filed" }),
    );
    Ok(ok(json!({
        "id": id,
        "status": "filed",
        "filingReference": reference,
        "filedAt": filed_at,
    })))
}

// ── POST /:id/suppletie ─────────────────────────────────────────────────────

async fn suppletie(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        create_suppletie(&caller, &state, &id).await,
        "Failed to create suppletie",
    )
}

async fn create_suppletie(caller: &Caller, state: &BooksState, id: &str) -> Reply {
    let db = &caller.db;
    let Some(original) = find(db, id).await? else {
        return Err(Refusal::not_found("VAT return", id));
    };
    if is_unfiled(text(&original, "status").unwrap_or_default()) {
        return Err(Refusal::bad_request(
            "Suppletie only applies to filed returns — unfiled returns can simply be recalculated",
        ));
    }
    if original.get("rubrieken").is_none_or(Value::is_null) {
        return Err(Refusal::bad_request("Original return has no rubrieken"));
    }
    let entity_id = text(&original, "entityId").unwrap_or_default().to_owned();
    let start = text(&original, "periodStart")
        .unwrap_or_default()
        .to_owned();
    let end = text(&original, "periodEnd").unwrap_or_default().to_owned();
    let country = country_of(db, &original).await?;
    let country = country.as_deref();
    // An earlier suppletie of the period already corrected the original.
    let filed = match filed_boxes(db, country, &entity_id, &start, &end, None).await? {
        Some(filed) => Some(filed),
        None => ReturnBoxes::read(country, original.get("rubrieken")),
    };
    let filed_balance = filed.as_ref().map_or(0.0, ReturnBoxes::balance);
    let recalculated = calculate_boxes(db, country, &entity_id, &start, &end).await?;
    let form = form_of(country);
    let recalculated = if form.is_some() {
        // A correction of a still earlier period is no change in this one.
        recalculated.keeping_manual_of(filed.clone())
    } else {
        recalculated
    };
    let net_diff = js::math_round((recalculated.balance() - filed_balance) * 100.0) / 100.0;

    // A return that is filed once more is wrong when any box is, also when what
    // there is to pay stays the same: an EU purchase is due and deducted.
    let new_return = form.is_some_and(|form| form.correction == Correction::NewReturn);
    let boxes_changed = new_return && filed.as_ref() != Some(&recalculated);
    if net_diff == 0.0 && !boxes_changed {
        return Ok(ok(json!({
            "correctionRequired": false,
            "netDiff": 0,
            "message": if form.is_some() {
                "The ledger matches the filed return, so there is nothing to correct."
            } else {
                "The ledger matches the filed return — no suppletie needed."
            },
        })));
    }
    let diff_text = js::to_fixed(net_diff, 2);
    if form.is_some() && !new_return {
        return Ok(ok(json!({
            "correctionRequired": false,
            "foldIntoNextReturn": true,
            "netDiff": js::number_value(net_diff),
            "recalculated": recalculated.to_value(),
            "message": format!("The VAT of this period changed by €{diff_text} since it was filed. Add it as a correction to the next VAT return."),
        })));
    }
    if form.is_none() && net_diff.abs() <= 1000.0 {
        return Ok(ok(json!({
            "correctionRequired": false,
            "foldIntoNextReturn": true,
            "netDiff": js::number_value(net_diff),
            "recalculated": recalculated.to_value(),
            "message": format!("Net correction of €{diff_text} is within the €1,000 threshold — it may be folded into the next regular BTW-aangifte instead of a separate suppletie."),
        })));
    }

    let now_millis = now_ms();
    let now = js::iso_from_millis(now_millis).unwrap_or_else(now);
    // Only the Dutch suppletie has a last day.
    let deadline = if form.is_none() {
        js::iso_from_millis(now_millis + 8 * 7 * 24 * 3600 * 1000)
    } else {
        None
    };
    let suppletie_id = generate_id("vat");
    let label = text(&original, "periodLabel").filter(|l| !l.is_empty());
    let texts = CorrectionTexts::of(
        label,
        label.unwrap_or(id),
        &diff_text,
        deadline.as_deref().map(iso_day).as_deref(),
    );
    let stamp = timestamp_of_iso(&now)?;
    vat_returns::Entity::insert(vat_returns::ActiveModel {
        id: Set(suppletie_id.clone()),
        entity_id: Set(entity_id.clone()),
        period_type: Set(text(&original, "periodType").unwrap_or_default().to_owned()),
        period_start: Set(timestamp_of_iso(&start)?),
        period_end: Set(timestamp_of_iso(&end)?),
        period_label: Set(Some(texts.label)),
        status: Set("calculated".to_owned()),
        rubrieken: Set(Some(recalculated.to_value())),
        correction_of_id: Set(Some(id.to_owned())),
        suppletie_deadline: Set(deadline.as_deref().map(timestamp_of_iso).transpose()?),
        notes: Set(Some(texts.notes)),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;

    let mut changes = Map::new();
    changes.insert(
        "netDiff".into(),
        change(json!(0), js::number_value(net_diff)),
    );
    changes.insert("correctionOfId".into(), change(Value::Null, json!(id)));
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: Some(&entity_id),
            entity_type: "vat_return",
            entity_id: &suppletie_id,
            action: "suppletie_created",
            changes: Some(changes),
        },
    )
    .await;
    caller.publish(
        state,
        VAT_RETURN_CREATED,
        &suppletie_id,
        json!({ "id": suppletie_id, "correctionOfId": id, "netDiff": js::number_value(net_diff) }),
    );
    let mut answer = json!({
        "correctionRequired": true,
        "id": suppletie_id,
        "netDiff": js::number_value(net_diff),
        "recalculated": recalculated.to_value(),
        "message": texts.message,
    });
    if let Some(deadline) = deadline {
        answer["suppletieDeadline"] = json!(deadline);
    }
    Ok(created(answer))
}

/// What a correction that is a return of its own is called and says.
struct CorrectionTexts {
    label: String,
    notes: String,
    message: String,
}

impl CorrectionTexts {
    /// `of` is the return it corrects; with a last day to file it is the
    /// Dutch suppletie.
    fn of(period: Option<&str>, of: &str, diff: &str, last_day: Option<&str>) -> Self {
        let named = |word: &str| {
            period.map_or_else(
                || format!("{}{}", word[..1].to_uppercase(), &word[1..]),
                |period| format!("{period} ({word})"),
            )
        };
        match last_day {
            Some(day) => Self {
                label: named("suppletie"),
                notes: format!(
                    "Suppletie of {of}: net difference €{diff} vs the filed return. Must be filed by {day} (8 weeks after discovery)."
                ),
                message: format!(
                    "Suppletie created — net correction €{diff} exceeds the €1,000 threshold. File it via Digipoort before {day}."
                ),
            },
            None => Self {
                label: named("correction"),
                notes: format!("Correction of {of}: €{diff} difference with the filed return."),
                message: if diff == "0.00" {
                    "The amounts of this period changed since it was filed, but the VAT to pay did not. WeldBooks made a corrected return with all amounts of the period: file it as a correction.".to_owned()
                } else {
                    format!(
                        "The VAT of this period changed by €{diff} since it was filed. WeldBooks made a corrected return with all amounts of the period: file it as a correction."
                    )
                },
            },
        }
    }
}

// ── GET /:id/filing-status ──────────────────────────────────────────────────

async fn status(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        async {
            let Some(ret) = find(&caller.db, &id).await? else {
                return Err(Refusal::not_found("VAT return", &id));
            };
            let Some(reference) = text(&ret, "filingReference").filter(|r| !r.is_empty()) else {
                return Err(Refusal::bad_request("VAT return has not been filed yet"));
            };
            // A real delivery: read Digipoort's statuses and store them.
            if let (Some(digipoort), true) =
                (&state.digipoort, is_delivery(ret.get("digipoortResponse")))
            {
                let at = time::OffsetDateTime::now_utc();
                let record = ret.get("digipoortResponse").cloned().unwrap_or(Value::Null);
                let read = refresh(
                    &caller.db,
                    digipoort,
                    Filing::of_return(&ret),
                    &id,
                    reference,
                    &record,
                    at,
                )
                .await
                .map_err(|e| Refusal::Internal(e.to_string()))?;
                if let Ok(refreshed) = &read
                    && let Some(settled) = refreshed.settled
                {
                    caller.publish(
                        &state,
                        VAT_RETURN_UPDATED,
                        &id,
                        json!({ "id": id, "status": settled }),
                    );
                }
                return Ok(ok(status_body(&id, reference, &read, at)));
            }
            // The simulated status is `submitted`: nothing to persist.
            let mut body = Map::new();
            body.insert("id".into(), json!(id));
            body.insert("kenmerk".into(), json!(reference));
            if let Value::Object(result) = filing_status() {
                body.extend(result);
            }
            Ok(ok(Value::Object(body)))
        }
        .await,
        "Failed to check filing status",
    )
}

// ── GET /:id/xml ────────────────────────────────────────────────────────────

async fn xml(caller: Caller, State(state): State<BooksState>, Path(id): Path<String>) -> Response {
    reply(download(&caller, &state, &id).await, "Failed to get XML")
}

async fn download(caller: &Caller, state: &BooksState, id: &str) -> Reply {
    let db = &caller.db;
    let Some(ret) = find(db, id).await? else {
        return Err(Refusal::not_found("VAT return", id));
    };
    refuse_by_hand(db, &ret).await?;
    let entity = entity_row(db, text(&ret, "entityId").unwrap_or_default(), true).await?;
    let filing = Filing::of_return(&ret);
    let xml = match text(&ret, "xmlContent").filter(|x| !x.is_empty()) {
        Some(xml) => xml.to_owned(),
        None => {
            let Some(rubrieken) = nl::normalize(ret.get("rubrieken")) else {
                return Err(Refusal::bad_request(
                    "VAT return has no calculated rubrieken",
                ));
            };
            let Some(entity) = &entity else {
                return Err(Refusal::bad_request(
                    "VAT/BTW number is not configured on this entity",
                ));
            };
            let message = Message::of(caller, state, entity, reference_kind(filing))?;
            let corrects_total = if filing == Filing::Suppletie {
                Some(total_filed_before(db, &ret).await?.unwrap_or_default())
            } else {
                None
            };
            vat_xml(&ret, entity, &message, &rubrieken, corrects_total)
        }
    };
    let xml = downloadable(caller, state, entity.as_ref(), xml).await?;
    let label = text(&ret, "periodLabel")
        .filter(|l| !l.is_empty())
        .unwrap_or(id);
    Ok(xml_response(xml, &format!("btw-aangifte-{label}.xml")))
}

/// `new Response(xml, { headers: { Content-Type, Content-Disposition } })`.
pub(crate) fn xml_response(xml: String, filename: &str) -> Response {
    let mut response = (StatusCode::OK, xml).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/xml"),
    );
    if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    response
}

// ── DELETE /:id ─────────────────────────────────────────────────────────────

async fn remove(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        async {
            let db = &caller.db;
            let Some(ret) = find(db, &id).await? else {
                return Err(Refusal::not_found("VAT return", &id));
            };
            let status = text(&ret, "status").unwrap_or_default().to_owned();
            if !is_unfiled(&status) {
                return Err(Refusal::bad_request(
                    "A filed VAT return can not be deleted — correct it with a suppletie instead",
                ));
            }
            let stamp = utc_now();
            vat_returns::Entity::update_many()
                .col_expr(vat_returns::Column::DeletedAt, Expr::value(stamp))
                .col_expr(vat_returns::Column::UpdatedAt, Expr::value(stamp))
                .filter(vat_returns::Column::Id.eq(&id))
                .filter(vat_returns::Column::Status.ne("filed"))
                .exec(&orm(db))
                .await?;
            let mut changes = Map::new();
            changes.insert("status".into(), change(json!(status), json!("deleted")));
            write_accounting_audit(
                &caller,
                db,
                AuditInput {
                    accounting_entity_id: text(&ret, "entityId"),
                    entity_type: "vat_return",
                    entity_id: &id,
                    action: "deleted",
                    changes: Some(changes),
                },
            )
            .await;
            caller.publish(&state, VAT_RETURN_DELETED, &id, json!({ "id": id }));
            Ok(no_content())
        }
        .await,
        "Failed to delete VAT return",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_books_domain::http::validate_value;

    fn read(body: &Value) -> Result<(Option<String>, Option<String>), Refusal> {
        validate_value(body, read_mark_filed)
    }

    #[test]
    fn mark_filed_reads_a_reference_and_a_day() {
        assert_eq!(read(&json!({})).ok(), Some((None, None)));
        let (reference, day) =
            read(&json!({ "filingReference": " MB-1 ", "filedAt": "2026-06-02" })).expect("valid");
        assert_eq!(reference.as_deref(), Some("MB-1"));
        assert_eq!(day.as_deref(), Some("2026-06-02T00:00:00.000Z"));
    }

    #[test]
    fn mark_filed_refuses_a_day_in_another_shape() {
        assert!(read(&json!({ "filedAt": "31-05-2026" })).is_err());
        assert!(read(&json!({ "filedAt": "2026-13-45" })).is_err());
        assert!(read(&json!({ "filingReference": "x".repeat(256) })).is_err());
    }
}

#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL"
)]
mod filing_tests {
    use weldsuite_events::{EntityEventPublisher, TaskTracker};
    use weldsuite_permissions::{Permissions, ResolvedPermissions};
    use weldsuite_ports::{DynEventBus, RecordingEventBus};

    use super::*;

    const NUMBER: &str = "123456782B01";

    async fn body(response: Response) -> String {
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    /// A return of the first quarter of 2026 with this much VAT due.
    async fn insert_return(
        db: &PgPool,
        entity: &str,
        status: &str,
        corrects: Option<&str>,
        vat: f64,
        day: u32,
    ) -> String {
        let id = generate_id("vat");
        let mut boxes = Rubrieken::default();
        boxes.set("r1aBtw", vat);
        boxes.set("r5a", vat);
        boxes.set("r5g", vat);
        sqlx::query(
            "insert into vat_returns (id, entity_id, period_type, period_start, period_end, \
               status, rubrieken, correction_of_id, created_at) \
             values ($1, $2, 'quarterly', '2026-01-01', '2026-03-31', $3, $4, $5, \
               '2026-05-01'::timestamp + make_interval(days => $6))",
        )
        .bind(&id)
        .bind(entity)
        .bind(status)
        .bind(boxes.to_value())
        .bind(corrects)
        .bind(i32::try_from(day).unwrap())
        .execute(db)
        .await
        .unwrap();
        id
    }

    #[tokio::test]
    async fn a_second_suppletie_corrects_the_first_and_hides_the_owners_number() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 2).unwrap();
        let mut state = BooksState::new(EntityEventPublisher::new(
            Some(Arc::new(RecordingEventBus::new()) as Arc<dyn DynEventBus>),
            TaskTracker::new(),
        ));
        state.keyring = weldsuite_db::Keyring {
            v1: Some("11".repeat(32)),
            v2: None,
        };
        let entity = generate_id("ent");
        sqlx::query(
            "insert into entities (id, name, jurisdiction_code, base_currency, is_active, \
               contact, ssn_encrypted, ssn_last4) \
             values ($1, 'Sole trader', 'NL', 'EUR', true, '{\"phone\": \"0201234567\"}'::jsonb, \
               $2, 'B01')",
        )
        .bind(&entity)
        .bind(weldsuite_db::encrypt_field(NUMBER, &state.keyring).unwrap())
        .execute(&db)
        .await
        .unwrap();
        sqlx::query("insert into accounting_entity_settings (entity_id) values ($1)")
            .bind(&entity)
            .execute(&db)
            .await
            .unwrap();
        let mut caller =
            Caller::in_process(db.clone(), "ws_vat", "ws_vat", "user_vat", &entity, None);

        let original = insert_return(&db, &entity, "accepted", None, 1000.0, 0).await;
        insert_return(&db, &entity, "accepted", Some(&original), 3000.0, 1).await;
        // Refused by the Belastingdienst, so never declared.
        insert_return(&db, &entity, "rejected", Some(&original), 9000.0, 2).await;
        let second = insert_return(&db, &entity, "calculated", Some(&original), 2500.0, 3).await;

        assert!(file_return(&caller, &state, &second).await.is_ok());
        let kept: String = sqlx::query_scalar("select xml_content from vat_returns where id = $1")
            .bind(&second)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(kept.contains("bd-rpt-ob-suppletie-2026.xsd"));
        for (element, value) in [
            ("ValueAddedTaxAmountTotalOld", "3000"),
            ("ValueAddedTaxAmountTotalNew", "2500"),
            ("ValueAddedTaxToBePaidAdditionalToBePaidBack", "-500"),
        ] {
            assert!(
                kept.contains(&format!(">{value}</bd-i:{element}>")),
                "{element}"
            );
        }
        assert!(!kept.contains(NUMBER), "the stored copy masks the number");
        let detail = to_json(find(&db, &second).await.unwrap()).unwrap();
        assert!(!detail.to_string().contains(NUMBER));

        // A download shows the number only with the permission, and logs it.
        let xml = body(download(&caller, &state, &second).await.unwrap()).await;
        assert!(xml.contains("*********B01") && !xml.contains(NUMBER));
        caller.permissions = Permissions::new(
            ResolvedPermissions {
                permissions: vec!["tax_ids:reveal".to_owned()],
                ..ResolvedPermissions::default()
            },
            None,
            false,
            "user_vat".to_owned(),
        );
        let xml = body(download(&caller, &state, &second).await.unwrap()).await;
        assert!(xml.contains(NUMBER) && !xml.contains("*********"));
        let reveals: i64 =
            sqlx::query_scalar("select count(*) from tax_id_reveals where entity_id = $1")
                .bind(&entity)
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(reveals, 1);
    }
}
