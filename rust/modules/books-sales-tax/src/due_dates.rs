//! `/api/accounting-due-dates`: the dates coming up in one legal entity, for
//! the "Important dates" overview on the home page (TASK-10). Nothing is
//! stored: the answer is read from the books on request.
//!
//! `GET /?days=` (1 to 90, 30 when left out): what is due from today through
//! that many days ahead, soonest first, and what is already late:
//!
//! - `invoice`: open sales invoices by due date, the soonest
//!   [`MAX_INVOICES`]. Late ones are one figure, `overdueInvoices`, so a pile
//!   of them never hides the dates that are still coming.
//! - `vat_return`: Dutch VAT returns that are not filed. The books hold no
//!   filing frequency, so it is read from the entity's last return: the
//!   periods after it are listed too, with no `id`, before anyone calculated
//!   them. An entity that never calculated a return has none.
//! - `oss_return`: the quarterly One-Stop Shop return of an entity registered
//!   for it, until it is marked as filed.
//! - `eu_kor_return`: the quarterly turnover statement of an entity in the
//!   small-business scheme in other EU countries, likewise.
//! - `tax`: a US entity's tax calendar, what is not done yet.
//!
//! A kind is only included when the caller may read what it lists.

use std::sync::Arc;

use axum::Router;
use axum::extract::{RawQuery, State};
use axum::response::Response;
use axum::routing::get;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{PrimitiveDateTime, Time};
use weldsuite_books_domain::dates::{add_days, add_months, end_of_month, is_iso_date};
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::eu_kor::EuKorSettings;
use weldsuite_books_domain::guards::is_kor_active;
use weldsuite_books_domain::http::{BooksState, Caller, Query, Refusal, Reply, ok, reply};
use weldsuite_books_domain::js::{js_date_millis, parse_int};
use weldsuite_books_domain::jurisdictions;
use weldsuite_books_domain::oss::{self, Quarter};
use weldsuite_books_domain::process_queries::{aggregate, in_base, open_invoices};
use weldsuite_db::{PgPool, orm};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{entities, invoices, vat_returns};

use crate::calendar::entity_calendar;
use crate::common::{text, today_in};
use crate::returns::common::{parse_day, row_json, rows_json};

const DEFAULT_DAYS: i64 = 30;
const MAX_DAYS: i64 = 90;
/// The most upcoming invoices listed.
const MAX_INVOICES: u64 = 100;
/// A period nobody calculated, and a US deadline nobody marked done, stays
/// listed this long after its day: it may have been filed outside WeldBooks,
/// so it is not kept forever.
const MISSED_DAYS: i64 = 31;

pub(crate) fn router<S, Q>(state: BooksState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    // The kinds check their own permissions, so the route only resolves the member.
    Router::new()
        .route("/", get(due_dates).route_layer(gate.resolve()))
        .with_state(state)
}

async fn due_dates(
    caller: Caller,
    State(state): State<BooksState>,
    RawQuery(raw): RawQuery,
) -> Response {
    let q = Query::parse(raw.as_deref());
    reply(
        build(&caller, &state, &q).await,
        "Failed to fetch the due dates",
    )
}

async fn build(caller: &Caller, state: &BooksState, q: &Query) -> Reply {
    let days = match q.get("days").filter(|d| !d.is_empty()) {
        Some(raw) => parse_int(raw),
        None => Some(DEFAULT_DAYS),
    };
    let Some(days) = days.filter(|d| (1..=MAX_DAYS).contains(d)) else {
        return Err(Refusal::bad_request("days must be between 1 and 90"));
    };
    let Some(entity_id) = resolve_entity_id(caller).await? else {
        // WeldBooks isn't set up yet: nothing is due.
        let today = today_in(caller, state, None);
        return Ok(ok(json!({
            "until": add_days(&today, days),
            "today": today,
            "overdueInvoices": null,
            "items": [],
        })));
    };
    let entity = entities::Entity::find_by_id(entity_id.clone())
        .filter(entities::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?
        .map(row_json)
        .transpose()?;
    let Some(entity) = entity else {
        return Err(Refusal::not_found("Accounting entity", &entity_id));
    };
    let today = today_in(caller, state, text(&entity, "timezone"));
    let until = add_days(&today, days).unwrap_or_else(|| today.clone());

    let mut items = Vec::new();
    let mut overdue = Value::Null;
    if caller.can("invoices:read") {
        overdue = overdue_invoices(&caller.db, &entity, &today).await?;
        items.extend(upcoming_invoices(&caller.db, &entity_id, &today, &until).await?);
    }
    if caller.can("reports:read") {
        items.extend(vat_items(&caller.db, &entity, &today, &until).await?);
        items.extend(eu_kor_items(&entity, &today, &until)?);
        items.extend(oss_items(&caller.db, &entity, &today, &until).await?);
    }
    if caller.can("taxes:read") {
        items.extend(tax_items(&caller.db, &entity, &today, &until).await?);
    }
    // Stable: what is due on one day keeps the order it was read in.
    items.sort_by(|a, b| text(a, "dueDate").cmp(&text(b, "dueDate")));
    Ok(ok(json!({
        "today": today,
        "until": until,
        "overdueInvoices": overdue,
        "items": items,
    })))
}

/// One date, as the list returns it: `title` and `reference` are data (a
/// customer, a number), the rest is for the client to word.
fn item(kind: &str, due: &str, today: &str, more: Value) -> Value {
    let mut out = json!({
        "kind": kind,
        "id": null,
        "title": null,
        "reference": null,
        "amount": null,
        "currency": null,
        "periodType": null,
        "periodStart": null,
        "periodEnd": null,
        "dueDate": due,
        "overdue": due < today,
    });
    if let (Some(out), Value::Object(more)) = (out.as_object_mut(), more) {
        out.extend(more);
    }
    out
}

/// The day of a row's timestamp.
fn day_of<'a>(row: &'a Value, key: &str) -> Option<&'a str> {
    text(row, key)
        .and_then(|at| at.get(..10))
        .filter(|day| is_iso_date(day))
}

/// Midnight of a day, as the timestamp columns hold it.
fn midnight(day: &str) -> Result<PrimitiveDateTime, DbErr> {
    Ok(PrimitiveDateTime::new(parse_day(day)?, Time::MIDNIGHT))
}

/// How many open invoices are past their due date, what they add up to in the
/// entity's currency and the oldest due date; `null` when there are none.
async fn overdue_invoices(db: &PgPool, entity: &Value, today: &str) -> Result<Value, DbErr> {
    use invoices::Column as C;
    let base = text(entity, "baseCurrency").unwrap_or_default();
    let late = invoices::Entity::find().filter(
        open_invoices(text(entity, "id").unwrap_or_default()).add(C::DueDate.lt(midnight(today)?)),
    );
    let db = orm(db);
    let oldest = late
        .clone()
        .select_only()
        .expr_as(Func::min(Expr::col(C::DueDate)), "oldest")
        .into_tuple::<Option<PrimitiveDateTime>>()
        .one(&db)
        .await?
        .flatten();
    let Some(oldest) = oldest else {
        return Ok(Value::Null);
    };
    let amount = in_base("invoices", "invoices.balance_due", base);
    let tally = aggregate(&db, late, Some(amount), None).await?;
    Ok(json!({
        "count": tally.count,
        "amount": tally.amount.map(|a| a.with_scale(2).to_plain_string()),
        "currency": base,
        "oldestDueDate": oldest.date().to_string(),
    }))
}

async fn upcoming_invoices(
    db: &PgPool,
    entity_id: &str,
    today: &str,
    until: &str,
) -> Result<Vec<Value>, DbErr> {
    use invoices::Column as C;
    let after = add_days(until, 1).unwrap_or_else(|| until.to_owned());
    let rows = invoices::Entity::find()
        .filter(
            open_invoices(entity_id)
                .add(C::DueDate.gte(midnight(today)?))
                .add(C::DueDate.lt(midnight(&after)?)),
        )
        .order_by_asc(C::DueDate)
        .order_by_asc(C::Id)
        .limit(MAX_INVOICES)
        .all(&orm(db))
        .await?;
    Ok(rows_json(rows)?
        .iter()
        .filter_map(|row| {
            Some(item(
                "invoice",
                day_of(row, "dueDate")?,
                today,
                json!({
                    "id": row["id"],
                    "title": row["contactName"],
                    "reference": row["invoiceNumber"],
                    "amount": row["balanceDue"],
                    "currency": row["currency"],
                }),
            ))
        })
        .collect())
}

/// The months of a `periodType`.
fn period_months(period_type: &str) -> Option<i64> {
    match period_type {
        "monthly" => Some(1),
        "quarterly" => Some(3),
        "yearly" => Some(12),
        _ => None,
    }
}

/// The last day to file and pay the Dutch VAT return of a period: the last
/// day of the month after a month or quarter, 31 March after a year. The
/// Belastingdienst does not move it for a weekend.
fn nl_vat_deadline(period_type: &str, period_end: &str) -> Option<String> {
    let after = if period_type == "yearly" { 3 } else { 1 };
    end_of_month(&add_months(period_end, after)?)
}

async fn vat_items(
    db: &PgPool,
    entity: &Value,
    today: &str,
    until: &str,
) -> Result<Vec<Value>, DbErr> {
    use vat_returns::Column as C;
    let code = text(entity, "jurisdictionCode");
    if !jurisdictions::features(code)["vatReturn"]
        .as_bool()
        .unwrap_or(false)
    {
        return Ok(Vec::new());
    }
    // No return is due for a period under the small-business scheme (KOR).
    let exempt = |start: &str| {
        js_date_millis(start).is_some_and(|at| {
            is_kor_active(
                code.unwrap_or_default(),
                entity.get("jurisdictionSettings"),
                at,
            )
        })
    };
    let mine = vat_returns::Entity::find()
        .filter(C::EntityId.eq(text(entity, "id").unwrap_or_default()))
        .filter(C::DeletedAt.is_null());
    let open = rows_json(
        mine.clone()
            .filter(C::Status.is_not_in(["filed", "submitted", "accepted"]))
            .order_by_asc(C::PeriodEnd)
            .order_by_asc(C::Id)
            .all(&orm(db))
            .await?,
    )?;
    let last = mine
        .filter(C::CorrectionOfId.is_null())
        .order_by_desc(C::PeriodEnd)
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()?;

    let mut out = Vec::new();
    for row in &open {
        let (Some(start), Some(end)) = (day_of(row, "periodStart"), day_of(row, "periodEnd"))
        else {
            continue;
        };
        let period_type = text(row, "periodType").unwrap_or_default();
        // A correction (suppletie) carries its own deadline.
        let due = day_of(row, "suppletieDeadline")
            .map(str::to_owned)
            .or_else(|| nl_vat_deadline(period_type, end));
        let Some(due) = due.filter(|due| due.as_str() <= until && !exempt(start)) else {
            continue;
        };
        out.push(item(
            "vat_return",
            &due,
            today,
            json!({
                "id": row["id"],
                "title": row["periodLabel"],
                "periodType": period_type,
                "periodStart": start,
                "periodEnd": end,
            }),
        ));
    }
    let earliest = add_days(today, -MISSED_DAYS).unwrap_or_default();
    if let Some(last) = &last
        && let Some(end) = day_of(last, "periodEnd")
    {
        let period_type = text(last, "periodType").unwrap_or_default();
        for (start, end, due) in following_periods(period_type, end, until) {
            if due >= earliest && !exempt(&start) {
                out.push(item(
                    "vat_return",
                    &due,
                    today,
                    json!({
                        "periodType": period_type,
                        "periodStart": start,
                        "periodEnd": end,
                    }),
                ));
            }
        }
    }
    Ok(out)
}

/// The One-Stop Shop returns due through `until`, and those of the last
/// [`MISSED_DAYS`] days: one for every quarter with a registration, also when
/// there is nothing to declare, until it is marked as filed.
async fn oss_items(
    db: &PgPool,
    entity: &Value,
    today: &str,
    until: &str,
) -> Result<Vec<Value>, DbErr> {
    let Some(entity_id) = text(entity, "id") else {
        return Ok(Vec::new());
    };
    let filed = oss::filed_quarters(entity.get("jurisdictionSettings"));
    let mut out = Vec::new();
    for quarter in quarters_due(today, until)? {
        if !filed.contains(&quarter.key())
            && oss::registered_in(&orm(db), entity_id, quarter).await?
        {
            out.push(quarter_item("oss_return", quarter, today));
        }
    }
    Ok(out)
}

/// The turnover statements of the small-business scheme in other EU countries
/// (EU-KOR), as [`oss_items`].
fn eu_kor_items(entity: &Value, today: &str, until: &str) -> Result<Vec<Value>, DbErr> {
    if text(entity, "jurisdictionCode") != Some("NL") {
        return Ok(Vec::new());
    }
    let scheme = EuKorSettings::of(entity.get("jurisdictionSettings"));
    Ok(quarters_due(today, until)?
        .into_iter()
        .filter(|q| scheme.runs_in(&q.start(), &q.end()) && !scheme.filed.contains(&q.key()))
        .map(|quarter| quarter_item("eu_kor_return", quarter, today))
        .collect())
}

/// The quarters whose return is due through `until`, or was in the last
/// [`MISSED_DAYS`] days.
fn quarters_due(today: &str, until: &str) -> Result<Vec<Quarter>, DbErr> {
    let earliest = add_days(today, -MISSED_DAYS).unwrap_or_default();
    // A return is due in the month after its quarter, so none of an earlier quarter can still be listed.
    let from = add_months(today, -6).unwrap_or_else(|| today.to_owned());
    let mut quarter = Quarter::of(parse_day(&from)?);
    let mut out = Vec::new();
    while quarter.due().as_str() <= until {
        if quarter.due() >= earliest {
            out.push(quarter);
        }
        quarter = quarter.next();
    }
    Ok(out)
}

fn quarter_item(kind: &str, quarter: Quarter, today: &str) -> Value {
    item(
        kind,
        &quarter.due(),
        today,
        json!({
            "periodType": "quarterly",
            "periodStart": quarter.start(),
            "periodEnd": quarter.end(),
        }),
    )
}

/// The periods after `last_end` whose deadline is by `until`: first day, last
/// day and deadline of each.
fn following_periods(
    period_type: &str,
    last_end: &str,
    until: &str,
) -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    let Some(months) = period_months(period_type) else {
        return out;
    };
    let mut next = add_days(last_end, 1);
    while let Some(start) = next {
        let end = add_months(&start, months).and_then(|after| add_days(&after, -1));
        let due = end
            .as_deref()
            .and_then(|end| nl_vat_deadline(period_type, end));
        let (Some(end), Some(due)) = (end, due) else {
            break;
        };
        if due.as_str() > until {
            break;
        }
        next = add_days(&end, 1);
        out.push((start, end, due));
    }
    out
}

/// What a US entity's tax calendar still asks for through `until`, and what
/// it missed in the last [`MISSED_DAYS`] days.
async fn tax_items(
    db: &PgPool,
    entity: &Value,
    today: &str,
    until: &str,
) -> Result<Vec<Value>, DbErr> {
    if text(entity, "jurisdictionCode") != Some("US") {
        return Ok(Vec::new());
    }
    let year = |day: &str| day.get(..4).and_then(|y| y.parse::<i64>().ok());
    let earliest = add_days(today, -MISSED_DAYS).unwrap_or_default();
    let (Some(first), Some(last)) = (year(&earliest), year(until)) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for year in first..=last {
        let calendar = entity_calendar(db, entity, year, today).await?;
        for deadline in calendar["items"].as_array().into_iter().flatten() {
            let Some(due) = text(deadline, "dueDate") else {
                continue;
            };
            if due > until
                || due < earliest.as_str()
                || deadline["completed"] == json!(true)
                || deadline["informational"] == json!(true)
            {
                continue;
            }
            out.push(item(
                "tax",
                due,
                today,
                json!({
                    "id": deadline["key"],
                    "title": deadline["title"],
                    "reference": deadline["form"],
                }),
            ));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dutch_returns_are_due_at_the_end_of_the_next_month() {
        let due = |kind: &str, end: &str| nl_vat_deadline(kind, end).unwrap_or_default();
        assert_eq!(due("quarterly", "2026-12-31"), "2027-01-31");
        assert_eq!(due("quarterly", "2027-03-31"), "2027-04-30");
        assert_eq!(due("monthly", "2027-01-31"), "2027-02-28");
        assert_eq!(due("monthly", "2028-01-31"), "2028-02-29");
        assert_eq!(due("yearly", "2026-12-31"), "2027-03-31");
    }

    #[test]
    fn the_next_periods_follow_the_last_return() {
        let ends = |kind: &str, last: &str, until: &str| -> Vec<String> {
            following_periods(kind, last, until)
                .into_iter()
                .map(|(start, end, due)| format!("{start}..{end} {due}"))
                .collect()
        };
        assert_eq!(
            ends("quarterly", "2026-06-30", "2027-01-31"),
            [
                "2026-07-01..2026-09-30 2026-10-31",
                "2026-10-01..2026-12-31 2027-01-31"
            ]
        );
        assert_eq!(
            ends("quarterly", "2026-09-30", "2027-01-30"),
            Vec::<String>::new()
        );
        assert_eq!(
            ends("monthly", "2027-01-31", "2027-04-01"),
            ["2027-02-01..2027-02-28 2027-03-31"]
        );
        assert_eq!(
            ends("yearly", "2025-12-31", "2027-03-31"),
            ["2026-01-01..2026-12-31 2027-03-31"]
        );
        assert_eq!(
            ends("other", "2025-12-31", "2027-03-31"),
            Vec::<String>::new()
        );
    }
}

/// The query on the real tenant schema (built from the journaled migrations by
/// `scripts/rust-test-db.ts`), at a fixed day: 27 December 2026. Runs when
/// `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]
mod db_tests {
    use std::collections::HashMap;

    use weldsuite_events::{EntityEventPublisher, TaskTracker};
    use weldsuite_kit::generate_id;
    use weldsuite_permissions::{Permissions, ResolvedPermissions};

    use super::*;

    const ALL: [&str; 3] = ["invoices:read", "reports:read", "taxes:read"];

    fn pool() -> Option<PgPool> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        Some(weldsuite_db::master_pool(&url, 2).expect("tenant pool"))
    }

    async fn entity(db: &PgPool, jurisdiction: &str, settings: Value) -> String {
        let id = generate_id("ent");
        sqlx::query(
            "insert into entities (id, name, jurisdiction_code, base_currency, timezone, is_active, \
               jurisdiction_settings) \
             values ($1, 'Due dates test', $2, 'EUR', 'Europe/Amsterdam', true, $3)",
        )
        .bind(&id)
        .bind(jurisdiction)
        .bind(settings)
        .execute(db)
        .await
        .expect("entity");
        id
    }

    async fn invoice(db: &PgPool, entity: &str, number: &str, status: &str, due: &str) {
        let party = generate_id("acn");
        sqlx::query(
            "insert into parties (id, kind, display_name, role) values ($1, 'company', 'Acme', 'customer')",
        )
        .bind(&party)
        .execute(db)
        .await
        .expect("party");
        sqlx::query(
            "insert into invoices (id, entity_id, invoice_number, type, status, contact_id, contact_name, \
               issue_date, due_date, currency, total, amount_paid, balance_due) \
             values ($1, $2, $3, 'invoice', $4, $5, 'Acme', '2026-10-01', $6::text::timestamp, 'EUR', 121, 21, 100)",
        )
        .bind(generate_id("inv"))
        .bind(entity)
        .bind(number)
        .bind(status)
        .bind(party)
        .bind(due)
        .execute(db)
        .await
        .expect("invoice");
    }

    async fn vat_return(db: &PgPool, entity: &str, status: &str, start: &str, end: &str) {
        sqlx::query(
            "insert into vat_returns (id, entity_id, period_type, period_start, period_end, status) \
             values ($1, $2, 'quarterly', $3::text::timestamp, $4::text::timestamp, $5)",
        )
        .bind(generate_id("vat"))
        .bind(entity)
        .bind(start)
        .bind(end)
        .bind(status)
        .execute(db)
        .await
        .expect("vat return");
    }

    /// The answer at noon on 27 December 2026.
    async fn dates(db: &PgPool, entity: &str, keys: &[&str], query: &str) -> Result<Value, u16> {
        let mut caller =
            Caller::in_process(db.clone(), "ws_test", "ws_test", "user_due", entity, None);
        caller.permissions = Permissions::new(
            ResolvedPermissions {
                permissions: keys.iter().map(|k| (*k).to_owned()).collect(),
                ..ResolvedPermissions::default()
            },
            None,
            false,
            "user_due".to_owned(),
        );
        let mut state = BooksState::new(EntityEventPublisher::new(None, TaskTracker::new()));
        state.env = Arc::new(HashMap::from([(
            "CONFORMANCE_NOW".to_owned(),
            "2026-12-27T12:00:00Z".to_owned(),
        )]));
        let answer = build(&caller, &state, &Query::parse(Some(query))).await;
        let response = reply(answer, "failed");
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        if status != 200 {
            return Err(status);
        }
        let body: Value = serde_json::from_slice(&bytes).expect("json");
        Ok(body["data"].clone())
    }

    /// The items as `kind what dueDate`, with `late` after an overdue one.
    fn lines(data: &Value) -> Vec<String> {
        data["items"]
            .as_array()
            .expect("items")
            .iter()
            .map(|i| {
                let what = text(i, "reference").or(text(i, "periodEnd")).unwrap_or("-");
                let late = if i["overdue"] == json!(true) {
                    " late"
                } else {
                    ""
                };
                format!(
                    "{} {what} {}{late}",
                    text(i, "kind").unwrap_or("-"),
                    text(i, "dueDate").unwrap_or("-"),
                )
            })
            .collect()
    }

    #[tokio::test]
    async fn lists_what_is_coming_up_and_sums_what_is_late() {
        let Some(db) = pool() else { return };
        let nl = entity(&db, "NL", json!({})).await;
        let other = entity(&db, "NL", json!({})).await;
        invoice(&db, &nl, "LATE-1", "sent", "2026-11-01").await;
        invoice(&db, &nl, "LATE-2", "partial", "2026-12-26").await;
        invoice(&db, &nl, "TODAY", "sent", "2026-12-27").await;
        invoice(&db, &nl, "LAST", "sent", "2027-01-26").await;
        invoice(&db, &nl, "TOO-FAR", "sent", "2027-01-27").await;
        invoice(&db, &nl, "DRAFT", "draft", "2027-01-05").await;
        invoice(&db, &nl, "PAID", "paid", "2027-01-05").await;
        invoice(&db, &other, "OTHER", "sent", "2027-01-05").await;
        vat_return(&db, &nl, "accepted", "2026-07-01", "2026-09-30").await;
        vat_return(&db, &other, "calculated", "2026-07-01", "2026-09-30").await;

        let data = dates(&db, &nl, &ALL, "").await.expect("answer");
        assert_eq!(data["today"], "2026-12-27");
        assert_eq!(data["until"], "2027-01-26");
        assert_eq!(
            lines(&data),
            ["invoice TODAY 2026-12-27", "invoice LAST 2027-01-26"]
        );
        assert_eq!(data["items"][0]["title"], "Acme");
        assert_eq!(data["items"][0]["amount"], "100.00");
        assert_eq!(
            data["overdueInvoices"],
            json!({ "count": 2, "amount": "200.00", "currency": "EUR", "oldestDueDate": "2026-11-01" })
        );

        // The fourth quarter nobody calculated yet is due on 31 January.
        let data = dates(&db, &nl, &ALL, "days=40").await.expect("answer");
        assert_eq!(
            lines(&data),
            [
                "invoice TODAY 2026-12-27",
                "invoice LAST 2027-01-26",
                "invoice TOO-FAR 2027-01-27",
                "vat_return 2026-12-31 2027-01-31"
            ]
        );
        assert_eq!(data["items"][3]["id"], Value::Null);
        assert_eq!(data["items"][3]["periodStart"], "2026-10-01");

        // A calculated return that was never filed is late.
        let data = dates(&db, &other, &ALL, "days=40").await.expect("answer");
        assert_eq!(
            lines(&data),
            [
                "vat_return 2026-09-30 2026-10-31 late",
                "invoice OTHER 2027-01-05",
                "vat_return 2026-12-31 2027-01-31"
            ]
        );
        assert!(data["items"][0]["id"].is_string());
        assert_eq!(data["overdueInvoices"], Value::Null);
    }

    #[tokio::test]
    async fn leaves_out_what_the_caller_may_not_read() {
        let Some(db) = pool() else { return };
        let nl = entity(&db, "NL", json!({})).await;
        invoice(&db, &nl, "LATE", "sent", "2026-11-01").await;
        invoice(&db, &nl, "SOON", "sent", "2027-01-05").await;
        vat_return(&db, &nl, "filed", "2026-07-01", "2026-09-30").await;
        let of = async |keys: &[&str]| dates(&db, &nl, keys, "days=40").await.expect("answer");
        assert_eq!(
            lines(&of(&["reports:read"]).await),
            ["vat_return 2026-12-31 2027-01-31"]
        );
        assert_eq!(of(&["reports:read"]).await["overdueInvoices"], Value::Null);
        assert_eq!(
            lines(&of(&["invoices:read"]).await),
            ["invoice SOON 2027-01-05"]
        );
        assert_eq!(lines(&of(&[]).await), Vec::<String>::new());
        for bad in ["days=0", "days=91", "days=x"] {
            assert_eq!(dates(&db, &nl, &ALL, bad).await, Err(400), "{bad}");
        }
    }

    #[tokio::test]
    async fn an_oss_return_is_due_each_quarter_until_it_is_marked_as_filed() {
        let Some(db) = pool() else { return };
        let registered = async |settings: Value, from: &str| {
            let id = entity(&db, "NL", settings).await;
            sqlx::query(
                "insert into legal_entity_registrations (id, entity_id, type, number, valid_from) \
                 values ($1, $2, 'oss', 'NL123456789B01', $3::text::date)",
            )
            .bind(generate_id("reg"))
            .bind(&id)
            .bind(from)
            .execute(&db)
            .await
            .expect("registration");
            id
        };
        let answer = async |id: &str| lines(&dates(&db, id, &ALL, "days=40").await.expect("ok"));
        let open = registered(json!({}), "2026-01-01").await;
        // The third quarter's was due on 31 October: too long ago to keep.
        assert_eq!(answer(&open).await, ["oss_return 2026-12-31 2027-01-31"]);
        let filed = registered(json!({ "oss": { "filed": ["2026-Q4"] } }), "2026-01-01").await;
        assert_eq!(answer(&filed).await, Vec::<String>::new());
        let later = registered(json!({}), "2027-01-01").await;
        assert_eq!(answer(&later).await, Vec::<String>::new());
        let hidden = dates(&db, &open, &["invoices:read"], "days=40").await;
        assert_eq!(hidden.expect("answer")["items"], json!([]));
    }

    #[tokio::test]
    async fn an_eu_kor_statement_is_due_each_quarter_too() {
        let Some(db) = pool() else { return };
        let answer = async |code: &str, settings: Value| {
            let id = entity(&db, code, json!({ "euKor": settings })).await;
            lines(&dates(&db, &id, &ALL, "days=40").await.expect("ok"))
        };
        let countries = json!([{ "country": "DE", "limit": 25000 }]);
        let from = |start: &str| json!({ "startDate": start, "countries": countries });
        assert_eq!(
            answer("NL", from("2026-11-15")).await,
            ["eu_kor_return 2026-12-31 2027-01-31"]
        );
        assert_eq!(answer("NL", from("2027-01-01")).await, Vec::<String>::new());
        assert_eq!(answer("BE", from("2026-01-01")).await, Vec::<String>::new());
        let mut filed = from("2026-01-01");
        filed["filed"] = json!(["2026-Q4"]);
        assert_eq!(answer("NL", filed).await, Vec::<String>::new());
    }

    #[tokio::test]
    async fn returns_follow_the_country_and_the_small_business_scheme() {
        let Some(db) = pool() else { return };
        let kor = entity(&db, "NL", json!({ "kor": { "enabled": true } })).await;
        vat_return(&db, &kor, "filed", "2026-07-01", "2026-09-30").await;
        let from_january = entity(
            &db,
            "NL",
            json!({ "kor": { "enabled": true, "startDate": "2027-01-01" } }),
        )
        .await;
        vat_return(&db, &from_january, "filed", "2026-07-01", "2026-09-30").await;
        let unknown = entity(&db, "NL", json!({})).await;
        let answer = async |id: &str| lines(&dates(&db, id, &ALL, "days=90").await.expect("ok"));
        assert_eq!(answer(&kor).await, Vec::<String>::new());
        // The last quarter before the scheme starts is still due.
        assert_eq!(
            answer(&from_january).await,
            ["vat_return 2026-12-31 2027-01-31"]
        );
        assert_eq!(answer(&unknown).await, Vec::<String>::new());

        // A US entity has its tax calendar instead, next year's part included.
        let us = entity(&db, "US", json!({})).await;
        let data = dates(&db, &us, &ALL, "days=90").await.expect("answer");
        let items = data["items"].as_array().expect("items");
        assert!(items.iter().all(|i| i["kind"] == "tax"));
        assert!(
            items
                .iter()
                .all(|i| text(i, "dueDate") >= Some("2026-11-26"))
        );
        assert!(
            items
                .iter()
                .any(|i| text(i, "dueDate") >= Some("2027-01-01"))
        );
        let hidden = dates(&db, &us, &["reports:read"], "days=90").await;
        assert_eq!(hidden.expect("answer")["items"], json!([]));
    }
}
