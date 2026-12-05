//! `/api/credits` (`app-api/src/routes/credits`): the prepaid credits wallet,
//! in the master database, scoped by `workspaces.id`.
//!
//! The answers keep api-worker's `{ success, data }` envelope, and its
//! errors are `{ error, message }` (not the API's `{ error: { code } }`).
//! The reads take no permission (the session and the workspace are enough);
//! nothing here writes the balance: grants come from billing-worker only,
//! consumption from the workers that run the metered service. The one write
//! is `getOrCreateWorkspaceCredits`'s first-read row (`@weldsuite/credits`).
//!
//! `POST /checkout` (`billing:manage`) starts a Stripe Checkout for a credit
//! package through billing-worker. Billing is Global-only: here the
//! permission, the partner-managed refusal, the body and the org are checked
//! as the workers do, and the call itself answers as the workers do when
//! billing-worker cannot be reached. With Mollie configured (the EU
//! edition's top-up, `crate::topup`) it pays through Mollie instead, and the
//! return URLs may also be on the install's own origin (`PUBLIC_APP_URL`).
//! `GET /checkout/:id` (Rust only) tells the return page how a Mollie
//! checkout ended. `GET` and `PUT /auto-top-up` (`billing:manage`, Rust
//! only) read and set the wallet's auto top-up (ADR BILL-018), which plan
//! billing's renewal job runs.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, JoinType, PaginatorTrait,
    QueryFilter, QueryOrder, QuerySelect, SelectExt,
};
use serde_json::{Map, Value, json};
use time::{Date, Duration, Month, OffsetDateTime, PrimitiveDateTime, Time};
use weldsuite_catalogs::entity_events::CREDIT_AUTO_TOP_UP_UPDATED;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Format, Issues, Number, Presence, Text};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::{
    billing_accounts, credit_packages, credit_transactions, partners, plans, workspace_credits,
    workspaces,
};

use crate::topup::{Buyer, CheckoutInput, MAX_TOP_UP, MIN_TOP_UP};
use crate::{Caller, CorePlatformState, PlatformError, answer, validate, validate_query};

/// `LOW_BALANCE_THRESHOLD` (`@weldsuite/credits`).
const LOW_BALANCE_THRESHOLD: i64 = 100;

/// What the workers answer when billing-worker cannot be reached: the
/// `fetch` failure's message (`TypeError: fetch failed`), as a 500.
const BILLING_UNREACHABLE: &str = "fetch failed";

/// The platform origins a checkout may return to (`PLATFORM_CHECKOUT_ORIGINS`
/// in `@weldsuite/app-api-client/schemas/credits`).
const PLATFORM_CHECKOUT_ORIGINS: [&str; 8] = [
    "https://app.weldsuite.eu",
    "https://app.test.weldsuite.eu",
    "https://app.weldsuite.org",
    "https://app-test.weldsuite.org",
    "https://app-preview.weldsuite.org",
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:5173",
];

const CHECKOUT_URL_MESSAGE: &str =
    "URL must use an allowed platform origin (app.weldsuite.eu or local Vite ports)";

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CorePlatformState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/balance", get(balance))
        .route("/transactions", get(transactions))
        .route("/check", post(check))
        .route("/packages", get(packages))
        .route("/rates", get(rates))
        .route("/usage", get(usage))
        .route("/subscription", get(subscription))
        .route(
            "/checkout",
            post(checkout).route_layer(gate.require(["billing:manage"])),
        )
        .route(
            "/checkout/{id}",
            get(checkout_status).route_layer(gate.require(["billing:manage"])),
        )
        .route(
            "/auto-top-up",
            get(auto_top_up)
                .put(update_auto_top_up)
                .route_layer(gate.require(["billing:manage"])),
        )
}

// ── the envelope ────────────────────────────────────────────────────────────

/// `c.json({ success: true, data, ...extra })`.
fn ok(data: Value) -> Response {
    let mut body = Map::new();
    body.insert("success".to_owned(), Value::Bool(true));
    body.insert("data".to_owned(), data);
    Json(Value::Object(body)).into_response()
}

/// `c.json({ error, message }, status)`: api-worker's error shape.
fn refuse(status: StatusCode, error: &str, message: &str) -> Response {
    (status, Json(json!({ "error": error, "message": message }))).into_response()
}

/// The 403 without a workspace.
fn org_required() -> Response {
    refuse(
        StatusCode::FORBIDDEN,
        "org_required",
        "Organization context required",
    )
}

/// A failed read: logged, a 500 with the route's message.
fn failed(message: &str, error: &dyn std::fmt::Display) -> Response {
    tracing::error!(%error, "credits: {message}");
    refuse(StatusCode::INTERNAL_SERVER_ERROR, "internal_error", message)
}

/// A JavaScript number as `JSON.stringify` writes it (`20`, not `20.0`).
fn js_number(number: f64) -> Value {
    #[allow(clippy::cast_possible_truncation)]
    if number.is_finite() && number.fract() == 0.0 && number.abs() < 9.0e15 {
        json!(number as i64)
    } else if number.is_finite() {
        json!(number)
    } else {
        Value::Null
    }
}

/// `String(number)` for a finite JavaScript number.
fn js_number_text(number: f64) -> String {
    js_number(number).to_string()
}

/// `Math.round`: halves go up.
fn js_round(number: f64) -> f64 {
    let floor = number.floor();
    if number - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// A number column of a wallet row (`|| 0` reads null as 0).
fn int(row: &Value, key: &str) -> i64 {
    row.get(key).and_then(Value::as_i64).unwrap_or(0)
}

// ── the wallet row ──────────────────────────────────────────────────────────

/// The wallet row of `workspace_id`, as `to_jsonb` through `js_row` read it.
async fn wallet_row(master: &PgPool, workspace_id: &str) -> Result<Option<Value>, DbErr> {
    let row = workspace_credits::Entity::find()
        .filter(workspace_credits::Column::WorkspaceId.eq(workspace_id))
        .one(&orm(master))
        .await?;
    Ok(row.map(|row| serde_json::to_value(row).unwrap_or(Value::Null)))
}

/// `getOrCreateWorkspaceCredits(masterDb, workspaceId)`: the wallet row,
/// created empty on the first read. Under live wallet rules an unpaid plan's
/// tokens for the month are granted first (ADR BILL-018,
/// `weldsuite_core_domain::credits::open_wallet`).
async fn wallet(master: &PgPool, workspace_id: &str) -> Result<Value, DbErr> {
    weldsuite_core_domain::credits::open_wallet(master, workspace_id).await?;
    Ok(wallet_row(master, workspace_id).await?.unwrap_or_else(|| {
        json!({
            "workspaceId": workspace_id, "currentBalance": 0, "planCredits": 0,
            "subscribedCredits": 0, "monthlyAllocation": 0, "rolledOverCredits": 0,
            "rolloverCap": null, "periodStart": null, "periodEnd": null,
            "lastResetAt": null, "planTokens": 0,
        })
    }))
}

/// The milliseconds since the epoch of a wallet row's timestamp
/// (`2026-10-01T00:00:00.000Z`).
fn epoch_millis(iso: &str) -> Option<i128> {
    let part = |range: std::ops::Range<usize>| iso.get(range)?.parse::<u16>().ok();
    if iso.len() != 24 || !iso.ends_with('Z') {
        return None;
    }
    let date = Date::from_calendar_date(
        i32::from(part(0..4)?),
        Month::try_from(u8::try_from(part(5..7)?).ok()?).ok()?,
        u8::try_from(part(8..10)?).ok()?,
    )
    .ok()?;
    let time = Time::from_hms_milli(
        u8::try_from(part(11..13)?).ok()?,
        u8::try_from(part(14..16)?).ok()?,
        u8::try_from(part(17..19)?).ok()?,
        part(20..23)?,
    )
    .ok()?;
    Some(
        PrimitiveDateTime::new(date, time)
            .assume_utc()
            .unix_timestamp_nanos()
            / 1_000_000,
    )
}

/// `Math.max(0, Math.ceil((periodEnd - now) / day))`.
fn days_remaining(period_end: Option<&str>) -> Value {
    let Some(end) = period_end.and_then(epoch_millis) else {
        return Value::Null;
    };
    let now = OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
    #[allow(clippy::cast_precision_loss)]
    let days = ((end - now) as f64 / 86_400_000.0).ceil();
    js_number(days.max(0.0))
}

/// The workspace of the request, or `None` (the 403).
fn workspace_of(caller: &Caller) -> Option<&str> {
    Some(caller.workspace_id.as_str()).filter(|id| !id.is_empty())
}

// ── GET /balance ────────────────────────────────────────────────────────────

async fn balance(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    let credits = match wallet(&caller.master(&state), workspace).await {
        Ok(credits) => credits,
        Err(error) => return failed("Failed to fetch balance", &error),
    };
    let current = int(&credits, "currentBalance");
    let monthly = int(&credits, "monthlyAllocation");
    let rolled = int(&credits, "rolledOverCredits");
    let usage = if monthly > 0 {
        #[allow(clippy::cast_precision_loss)]
        let used = (monthly - current + rolled) as f64 / monthly as f64 * 100.0;
        js_round(used)
    } else {
        0.0
    };
    ok(json!({
        "currentBalance": credits["currentBalance"],
        "planCredits": int(&credits, "planCredits"),
        // ADR BILL-018: the plan tokens left this period (spent first,
        // expire at the next grant) and the bought tokens (never expire).
        "planTokens": int(&credits, "planTokens"),
        "boughtTokens": current - int(&credits, "planTokens"),
        "subscribedCredits": int(&credits, "subscribedCredits"),
        "monthlyAllocation": credits["monthlyAllocation"],
        "rolledOverCredits": credits["rolledOverCredits"],
        "periodStart": credits["periodStart"],
        "periodEnd": credits["periodEnd"],
        "daysRemaining": days_remaining(credits["periodEnd"].as_str()),
        "usagePercentage": js_number(usage.clamp(0.0, 100.0)),
        "isLow": current < LOW_BALANCE_THRESHOLD,
        "isExhausted": current <= 0,
    }))
}

// ── GET /transactions ───────────────────────────────────────────────────────

struct TransactionsQuery {
    page: f64,
    page_size: f64,
    kind: Option<String>,
    service_type: Option<String>,
    from: Option<String>,
    to: Option<String>,
}

fn read_transactions_query(issues: &mut Issues, values: &Map<String, Value>) -> TransactionsQuery {
    let coerce = |min: Option<f64>, max: Option<f64>| Number {
        coerce: true,
        min,
        max,
        ..Number::default()
    };
    let page = issues.number(values, "page", Presence::Optional, coerce(Some(1.0), None));
    let page_size = issues.number(
        values,
        "pageSize",
        Presence::Optional,
        coerce(Some(1.0), Some(100.0)),
    );
    let mut text = |key: &str| {
        issues
            .text(values, key, Presence::Optional, None, None)
            .into_option()
            // `if (type)`: an empty filter is no filter.
            .filter(|value| !value.is_empty())
    };
    let kind = text("type");
    let service_type = text("serviceType");
    let from = text("from");
    let to = text("to");
    TransactionsQuery {
        page: page.into_option().unwrap_or(1.0),
        page_size: page_size.into_option().unwrap_or(20.0),
        kind,
        service_type,
        from,
        to,
    }
}

/// `new Date(text)` for the ISO forms (`2026-10-01`, `2026-10`,
/// `2026-10-01T10:00:00.000Z`, `…+02:00`) as `toISOString()`, days past the
/// month's end rolling over as JavaScript's do. A time without an offset is
/// UTC (the Workers runtime's zone). `None` for anything else.
fn js_date(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let digits = |range: std::ops::Range<usize>| -> Option<u32> {
        let part = text.get(range)?;
        if part.bytes().all(|b| b.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    let year = i32::try_from(digits(0..4)?).ok()?;
    let mut at = 4;
    let mut month = 1;
    let mut day = 1;
    if bytes.get(at) == Some(&b'-') {
        month = digits(at + 1..at + 3)?;
        at += 3;
        if bytes.get(at) == Some(&b'-') {
            day = digits(at + 1..at + 3)?;
            at += 3;
        }
    }
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut millis: i64 = 0;
    if at < bytes.len() {
        if bytes[at] != b'T' || at != 10 {
            return None;
        }
        let hour = digits(11..13)?;
        if bytes.get(13) != Some(&b':') {
            return None;
        }
        let minute = digits(14..16)?;
        at = 16;
        let mut second = 0;
        let mut fraction = 0;
        if bytes.get(at) == Some(&b':') {
            second = digits(at + 1..at + 3)?;
            at += 3;
            if bytes.get(at) == Some(&b'.') {
                let end = text[at + 1..]
                    .find(|c: char| !c.is_ascii_digit())
                    .map_or(text.len(), |n| at + 1 + n);
                if end == at + 1 {
                    return None;
                }
                let ms: String = text[at + 1..end]
                    .chars()
                    .chain("00".chars())
                    .take(3)
                    .collect();
                fraction = ms.parse::<u32>().ok()?;
                at = end;
            }
        }
        if minute > 59 || second > 59 || hour > 24 || (hour == 24 && minute + second + fraction > 0)
        {
            return None;
        }
        let offset = match &text[at..] {
            "" | "Z" => 0,
            zone => {
                let sign = match zone.as_bytes()[0] {
                    b'+' => 1,
                    b'-' => -1,
                    _ => return None,
                };
                let rest = zone[1..].replace(':', "");
                if rest.len() != 4 || zone[1..].len() > 5 {
                    return None;
                }
                let hours = digits_of(&rest[..2])?;
                let minutes = digits_of(&rest[2..])?;
                if hours > 23 || minutes > 59 {
                    return None;
                }
                sign * i64::from(hours * 60 + minutes)
            }
        };
        millis =
            i64::from(((hour * 60 + minute) * 60 + second) * 1000 + fraction) - offset * 60_000;
    }
    let first =
        Date::from_calendar_date(year, Month::try_from(u8::try_from(month).ok()?).ok()?, 1).ok()?;
    let at = PrimitiveDateTime::new(first, Time::MIDNIGHT).assume_utc()
        + Duration::days(i64::from(day) - 1)
        + Duration::milliseconds(millis);
    Some(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        at.year(),
        u8::from(at.month()),
        at.day(),
        at.hour(),
        at.minute(),
        at.second(),
        at.millisecond()
    ))
}

fn digits_of(text: &str) -> Option<u32> {
    if text.bytes().all(|b| b.is_ascii_digit()) {
        text.parse().ok()
    } else {
        None
    }
}

/// A whole number `limit`/`offset` Postgres takes; the workers' query fails
/// on anything else.
#[allow(clippy::cast_possible_truncation)]
fn bigint(number: f64) -> Option<i64> {
    (number.is_finite() && number.fract() == 0.0 && number.abs() < 9.0e15).then_some(number as i64)
}

async fn transactions(
    State(state): State<CorePlatformState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    const FAILED: &str = "Failed to fetch transactions";
    let query = match validate_query(query.as_deref(), read_transactions_query) {
        Ok(query) => query,
        Err(error) => return error.respond(),
    };
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    let master = orm(&caller.master(&state));
    let (from, to) = match (
        query.from.as_deref().map(js_date),
        query.to.as_deref().map(js_date),
    ) {
        (Some(None), _) | (_, Some(None)) => return failed(FAILED, &"Invalid time value"),
        (from, to) => (from.flatten(), to.flatten()),
    };
    let filter = transaction_filter(workspace, &query, from, to);
    let count = credit_transactions::Entity::find()
        .filter(filter.clone())
        .count(&master)
        .await;
    let total = match count {
        #[allow(clippy::cast_precision_loss)]
        Ok(count) => count as f64,
        Err(error) => return failed(FAILED, &error),
    };
    let total_pages = (total / query.page_size).ceil();
    let offset = (query.page - 1.0) * query.page_size;
    let whole = |number: f64| bigint(number).and_then(|n| u64::try_from(n).ok());
    let (Some(limit), Some(offset)) = (whole(query.page_size), whole(offset)) else {
        return failed(FAILED, &"limit or offset is not a whole number");
    };
    // The entity writes `amount_paid` as its text, as the old
    // `|| jsonb_build_object('amount_paid', t.amount_paid::text)` did.
    let rows = credit_transactions::Entity::find()
        .filter(filter)
        .order_by_desc(credit_transactions::Column::CreatedAt)
        .limit(limit)
        .offset(offset)
        .all(&master)
        .await;
    let rows = match rows {
        Ok(rows) => rows
            .into_iter()
            .map(|row| serde_json::to_value(row).unwrap_or(Value::Null))
            .collect::<Vec<_>>(),
        Err(error) => return failed(FAILED, &error),
    };
    Json(json!({
        "success": true,
        "data": rows,
        "pagination": {
            "page": js_number(query.page),
            "pageSize": js_number(query.page_size),
            "totalCount": js_number(total),
            "totalPages": js_number(total_pages),
            "hasMore": query.page < total_pages,
        },
    }))
    .into_response()
}

/// The transactions' filters: the workspace, then `type`, `serviceType`,
/// `from` and `to` when given (`$n::timestamptz`: Postgres reads the ISO
/// text as before).
fn transaction_filter(
    workspace: &str,
    query: &TransactionsQuery,
    from: Option<String>,
    to: Option<String>,
) -> Condition {
    use credit_transactions::Column as T;
    let at = |text: String| sea_orm::ExprTrait::cast_as(Expr::value(text), "timestamptz");
    let mut filter = Condition::all().add(T::WorkspaceId.eq(workspace));
    if let Some(kind) = &query.kind {
        filter = filter.add(T::Type.eq(kind));
    }
    if let Some(service_type) = &query.service_type {
        filter = filter.add(T::ServiceType.eq(service_type));
    }
    if let Some(from) = from {
        filter = filter.add(sea_orm::ExprTrait::gte(Expr::col(T::CreatedAt), at(from)));
    }
    if let Some(to) = to {
        filter = filter.add(sea_orm::ExprTrait::lte(Expr::col(T::CreatedAt), at(to)));
    }
    filter
}

// ── POST /check ─────────────────────────────────────────────────────────────

async fn check(
    State(state): State<CorePlatformState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let amount = match validate(&headers, &body, |issues, body| {
        let rules = Number {
            min: Some(1.0),
            ..Number::default()
        };
        issues
            .number(body, "amount", Presence::Required, rules)
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(amount) => amount,
        Err(error) => return error.respond(),
    };
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    let credits = match wallet(&caller.master(&state), workspace).await {
        Ok(credits) => credits,
        Err(error) => return failed("Failed to check availability", &error),
    };
    #[allow(clippy::cast_precision_loss)]
    let current = int(&credits, "currentBalance") as f64;
    let available = current >= amount;
    let shortfall = if available { 0.0 } else { amount - current };
    let mut data = json!({
        "available": available,
        "currentBalance": credits["currentBalance"],
        "required": js_number(amount),
        "shortfall": js_number(shortfall),
    });
    if !available {
        data["message"] = Value::String(format!(
            "Insufficient credits. You need {} more credits.",
            js_number_text(shortfall)
        ));
    }
    ok(data)
}

// ── GET /packages ───────────────────────────────────────────────────────────

type PackageRow = (
    String,
    String,
    Option<String>,
    i32,
    String,
    String,
    Option<String>,
    Option<i32>,
);

async fn packages(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    use credit_packages::Column as P;
    // `price::text`: the numeric as Postgres writes it.
    let price = sea_orm::ExprTrait::cast_as(Expr::col(P::Price), "text");
    let rows: Result<Vec<PackageRow>, DbErr> = credit_packages::Entity::find()
        .select_only()
        .columns([P::Id, P::Name, P::Description, P::Credits])
        .expr_as(price, "price")
        .columns([P::Currency, P::StripePriceId, P::IsPopular])
        .filter(P::IsActive.eq(1))
        .order_by_asc(P::SortOrder)
        .into_tuple()
        .all(&orm(&caller.master(&state)))
        .await;
    let rows = match rows {
        Ok(rows) => rows,
        Err(error) => return failed("Failed to fetch packages", &error),
    };
    let data: Vec<Value> = rows
        .into_iter()
        .map(
            |(id, name, description, credits, price, currency, stripe_price_id, popular)| {
                json!({
                    "id": id,
                    "name": name,
                    "description": description,
                    "credits": credits,
                    // `Number(p.price)`.
                    "price": js_number(price.parse::<f64>().unwrap_or(f64::NAN)),
                    "currency": currency,
                    "stripePriceId": stripe_price_id,
                    "isPopular": popular == Some(1),
                })
            },
        )
        .collect();
    ok(Value::Array(data))
}

// ── GET /rates ──────────────────────────────────────────────────────────────

/// `DEFAULT_CREDIT_RATES`.
fn default_rates() -> Map<String, Value> {
    json!({
        "aiTokens": 1,
        "parcelLabel": 10,
        "meetingBotMinute": 2,
        "callTranscriptionMinute": 2,
        "voipCallMinute": 3,
        "transcriptionProvider": "assemblyai",
        "hunterEmailFinder": 2,
        "hunterEmailVerifier": 1,
        "hunterDomainSearch": 5,
    })
    .as_object()
    .cloned()
    .unwrap_or_default()
}

/// The plan's `features.creditRates` over the defaults; `Err` falls back to
/// the defaults as the workers' `catch` does.
async fn plan_rates(master: &PgPool, workspace: &str) -> Result<Map<String, Value>, DbErr> {
    let mut rates = default_rates();
    let db = orm(master);
    let plan: Option<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::PlanId)
        .filter(workspaces::Column::Id.eq(workspace))
        .into_tuple()
        .one(&db)
        .await?;
    let Some(plan) = plan.flatten().filter(|id| !id.is_empty()) else {
        return Ok(rates);
    };
    let features: Option<Option<Value>> = plans::Entity::find()
        .select_only()
        .column(plans::Column::Features)
        .filter(plans::Column::Id.eq(&plan))
        .into_tuple()
        .one(&db)
        .await?;
    let features = features.flatten().unwrap_or(Value::Null);
    match features.get("creditRates") {
        Some(Value::Object(custom)) => {
            for (key, value) in custom {
                rates.insert(key.clone(), value.clone());
            }
        }
        // `{ ...array }` spreads the items by index.
        Some(Value::Array(items)) => {
            for (index, value) in items.iter().enumerate() {
                rates.insert(index.to_string(), value.clone());
            }
        }
        _ => {}
    }
    Ok(rates)
}

async fn rates(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    match plan_rates(&caller.master(&state), workspace).await {
        Ok(rates) => ok(Value::Object(rates)),
        Err(error) => {
            tracing::error!(%error, "credits: rates failed");
            ok(Value::Object(default_rates()))
        }
    }
}

// ── GET /usage ──────────────────────────────────────────────────────────────

/// A service's consumption this period: service, credits, transactions.
type UsageRow = (Option<String>, Option<i32>, Option<i32>);

async fn usage(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch usage";
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    let master = caller.master(&state);
    let credits = match wallet(&master, workspace).await {
        Ok(credits) => credits,
        Err(error) => return failed(FAILED, &error),
    };
    let rows = usage_rows(&master, workspace, credits["periodStart"].as_str()).await;
    let rows = match rows {
        Ok(rows) => rows,
        Err(error) => return failed(FAILED, &error),
    };
    let mut by_service = Map::new();
    let mut consumed: i64 = 0;
    for (service, total, count) in rows {
        let Some(service) = service.filter(|s| !s.is_empty()) else {
            continue;
        };
        let total = i64::from(total.unwrap_or(0));
        by_service.insert(
            service,
            json!({ "credits": total, "count": count.unwrap_or(0) }),
        );
        consumed += total;
    }
    ok(json!({
        "periodStart": credits["periodStart"],
        "periodEnd": credits["periodEnd"],
        "totalAllocated": int(&credits, "monthlyAllocation") + int(&credits, "rolledOverCredits"),
        "totalConsumed": consumed,
        "totalRemaining": credits["currentBalance"],
        "byService": by_service,
    }))
}

/// This period's consumption by service: `select service_type,
/// sum(abs(amount))::int, count(*)::int … group by service_type`, from the
/// wallet's `periodStart` (`$n::timestamptz`, as Postgres reads the text).
async fn usage_rows(
    master: &PgPool,
    workspace: &str,
    since: Option<&str>,
) -> Result<Vec<UsageRow>, DbErr> {
    use credit_transactions::Column as T;
    let since = sea_orm::ExprTrait::cast_as(Expr::value(since.map(str::to_owned)), "timestamptz");
    let total = sea_orm::ExprTrait::cast_as(
        Expr::from(Func::sum(Func::abs(Expr::col(T::Amount)))),
        "int",
    );
    let count = sea_orm::ExprTrait::cast_as(Expr::from(Func::count(Expr::col(Asterisk))), "int");
    credit_transactions::Entity::find()
        .select_only()
        .column(T::ServiceType)
        .expr_as(total, "total")
        .expr_as(count, "count")
        .filter(T::WorkspaceId.eq(workspace))
        .filter(T::Type.eq("consumption"))
        .filter(sea_orm::ExprTrait::gte(Expr::col(T::CreatedAt), since))
        .group_by(T::ServiceType)
        .into_tuple()
        .all(&orm(master))
        .await
}

// ── GET /subscription ───────────────────────────────────────────────────────

async fn subscription(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    let Some(workspace) = workspace_of(&caller) else {
        return org_required();
    };
    let credits = match wallet(&caller.master(&state), workspace).await {
        Ok(credits) => credits,
        Err(error) => return failed("Failed to fetch subscription credits", &error),
    };
    let mut data = json!({
        "planCredits": int(&credits, "planCredits"),
        "subscribedCredits": int(&credits, "subscribedCredits"),
        "totalMonthly": credits["monthlyAllocation"],
    });
    // A field the row lacks is `undefined`, left out of the JSON.
    for (to, from) in [
        ("stripeItemId", "stripeCreditsItemId"),
        ("stripePriceId", "stripeCreditsPriceId"),
    ] {
        if let Some(value) = credits.get(from) {
            data[to] = value.clone();
        }
    }
    ok(data)
}

// ── POST /checkout ──────────────────────────────────────────────────────────

/// `isAllowedPlatformCheckoutUrl`: an absolute URL on a platform origin, or
/// on `own_origin`, the install's own platform (Kubernetes editions).
fn allowed_checkout_url(text: &str, own_origin: Option<&str>) -> bool {
    let Ok(url) = url::Url::parse(text) else {
        return false;
    };
    let origin = url.origin().ascii_serialization();
    if own_origin.is_some_and(|own| own == origin && matches!(url.scheme(), "http" | "https")) {
        return true;
    }
    match url.scheme() {
        "http" if !matches!(url.host_str(), Some("localhost" | "127.0.0.1")) => return false,
        "http" | "https" => {}
        _ => return false,
    }
    PLATFORM_CHECKOUT_ORIGINS.contains(&origin.as_str())
}

/// The origin of a URL setting (`PUBLIC_APP_URL`), as `URL.origin` writes it.
fn origin_of(url: &str) -> Option<String> {
    url::Url::parse(url.trim())
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"))
        .map(|url| url.origin().ascii_serialization())
}

/// `creditTopupCheckoutSchema`: `amount`, the credits to buy (a whole number
/// from 1,000 to 1,000,000, ADR BILL-016), and the two return URLs, each a URL
/// (`.url()`) on a platform origin (`.refine`, settled after the rest).
fn read_checkout(
    issues: &mut Issues,
    body: &Map<String, Value>,
    own_origin: Option<&str>,
) -> CheckoutInput {
    #[allow(clippy::cast_precision_loss, reason = "both bounds are far below 2^53")]
    let range = Number {
        min: Some(MIN_TOP_UP as f64),
        max: Some(MAX_TOP_UP as f64),
        ..Number::default()
    };
    let amount = issues.whole_number(body, "amount", Presence::Required, range);
    let url = Text {
        format: Some(Format::Url),
        ..Text::default()
    };
    let mut urls = ["successUrl", "cancelUrl"].map(|key| {
        issues
            .text_with(body, key, Presence::Optional, url)
            .into_option()
    });
    for (key, value) in ["successUrl", "cancelUrl"].into_iter().zip(urls.iter_mut()) {
        if let Some(Value::String(text)) = body.get(key)
            && !allowed_checkout_url(text, own_origin)
        {
            issues.custom(key, CHECKOUT_URL_MESSAGE);
            *value = None;
        }
    }
    let [success_url, cancel_url] = urls;
    CheckoutInput {
        amount: amount.into_option().unwrap_or_default(),
        success_url,
        cancel_url,
    }
}

/// `partnerPublicInfo`: what a member may see of the partner billing their
/// workspace.
#[derive(Debug, FromQueryResult, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PartnerPublicInfo {
    id: String,
    name: String,
    logo_url: Option<String>,
    website_url: Option<String>,
    support_email: Option<String>,
    support_url: Option<String>,
}

/// `getManagedContext(...).partner`: the partner billing a partner-managed
/// workspace, as `partnerPublicInfo`.
async fn managing_partner(master: &PgPool, org_ref: &str) -> Result<Option<Value>, DbErr> {
    use partners::Column as P;
    let partner = workspaces::Entity::belongs_to(partners::Entity)
        .from(workspaces::Column::PartnerId)
        .to(P::Id);
    let partner: Option<PartnerPublicInfo> = workspaces::Entity::find()
        .select_only()
        .column_as(P::Id, "id")
        .column_as(P::Name, "name")
        .column_as(P::LogoUrl, "logo_url")
        .column_as(P::WebsiteUrl, "website_url")
        .column_as(P::SupportEmail, "support_email")
        .column_as(P::SupportUrl, "support_url")
        .join(JoinType::InnerJoin, partner.into())
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(org_ref))
                .add(workspaces::Column::ClerkOrgId.eq(org_ref)),
        )
        .filter(workspaces::Column::BillingMode.eq("partner"))
        .into_model()
        .one(&orm(master))
        .await?;
    partner
        .map(|partner| {
            serde_json::to_value(partner).map_err(|error| DbErr::Json(error.to_string()))
        })
        .transpose()
}

async fn checkout(
    State(state): State<CorePlatformState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let org = caller.org_id.clone().filter(|org| !org.is_empty());
            // `blockPartnerManaged()`: a partner workspace's credits come from
            // its licence and its partner, not Stripe.
            if let Some(org) = &org
                && let Some(partner) = managing_partner(&caller.master(&state), org)
                    .await
                    .map_err(PlatformError::from)?
            {
                let name = partner["name"].as_str().unwrap_or_default().to_owned();
                return Err(ApiError::new(
                    StatusCode::FORBIDDEN,
                    "PARTNER_MANAGED",
                    format!(
                        "This workspace is billed by {name}. Contact them to change your subscription."
                    ),
                )
                .with_details(json!({ "partner": partner }))
                .into());
            }
            let own_origin = caller
                .env_value("PUBLIC_APP_URL")
                .or_else(|| caller.env_value("PUBLIC_URL"))
                .and_then(|url| origin_of(&url));
            let input = validate(&headers, &body, |issues, body| {
                read_checkout(issues, body, own_origin.as_deref())
            })?;
            if org.is_none() {
                return Err(ApiError::org_required().into());
            }
            // The Kubernetes editions' top-up: a Mollie payment.
            if let Some(top_up) = &state.top_up {
                let buyer = Buyer {
                    workspace_id: &caller.workspace_id,
                    user_id: &caller.user_id,
                };
                let url = top_up.start(caller.outbound(), buyer, &input).await?;
                // `success(c, { url })`, the envelope of `/api/billing/checkout`.
                return Ok(Json(json!({ "data": { "url": url } })).into_response());
            }
            // billing-worker (Stripe Checkout) is Global-only: answer as the
            // workers do when it cannot be reached.
            tracing::warn!("credits: no billing-worker on this edition, checkout refused");
            Err(PlatformError::Response(Box::new(
                ApiError::internal()
                    .with_message(BILLING_UNREACHABLE)
                    .into_response(),
            )))
        }
        .await,
    )
}

// ── GET /checkout/:id ───────────────────────────────────────────────────────

/// How a Mollie checkout of this workspace ended, for the page Mollie sends
/// the customer back to (`{ data: { id, status, credits } }`). Rust only:
/// Global's Stripe Checkout returns to a success or a cancel URL instead.
/// Without Mollie no checkout exists, so every id is a 404.
async fn checkout_status(
    State(state): State<CorePlatformState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let Some(top_up) = &state.top_up else {
                return Err(ApiError::not_found("Credit checkout", None).into());
            };
            let data = top_up
                .status(
                    &caller.master(&state),
                    caller.outbound(),
                    &caller.workspace_id,
                    &id,
                )
                .await?;
            Ok(Json(json!({ "data": data })).into_response())
        }
        .await,
    )
}

// ── auto top-up (ADR BILL-018) ──────────────────────────────────────────────

/// The balance an auto top-up may be set to start under
/// (`AUTO_TOP_UP_THRESHOLD_MIN` and `_MAX` in
/// `@weldsuite/app-api-client/schemas/credits`).
const AUTO_TOP_UP_THRESHOLD_MIN: i64 = 1;
const AUTO_TOP_UP_THRESHOLD_MAX: i64 = 1_000_000;

/// `PUT /auto-top-up`'s body.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AutoTopUpInput {
    enabled: bool,
    /// Top up when the balance drops below this many credits.
    threshold: i64,
    /// The credits each auto top-up buys: a top-up's range.
    amount: i64,
}

/// `autoTopUpUpdateSchema`: a strict object of `enabled`, `threshold` (a
/// whole number from 1 to 1,000,000) and `amount` (a top-up's range).
fn read_auto_top_up(issues: &mut Issues, body: &Map<String, Value>) -> AutoTopUpInput {
    #[allow(clippy::cast_precision_loss, reason = "every bound is far below 2^53")]
    let (threshold_range, amount_range) = (
        Number {
            min: Some(AUTO_TOP_UP_THRESHOLD_MIN as f64),
            max: Some(AUTO_TOP_UP_THRESHOLD_MAX as f64),
            ..Number::default()
        },
        Number {
            min: Some(MIN_TOP_UP as f64),
            max: Some(MAX_TOP_UP as f64),
            ..Number::default()
        },
    );
    let enabled = issues.boolean(body, "enabled", Presence::Required);
    let threshold = issues.whole_number(body, "threshold", Presence::Required, threshold_range);
    let amount = issues.whole_number(body, "amount", Presence::Required, amount_range);
    let unknown: Vec<&str> = body
        .keys()
        .map(String::as_str)
        .filter(|key| !matches!(*key, "enabled" | "threshold" | "amount"))
        .collect();
    if !unknown.is_empty() {
        let listed = unknown
            .iter()
            .map(|key| format!("'{key}'"))
            .collect::<Vec<_>>()
            .join(", ");
        issues.issue_here(json!({
            "code": "unrecognized_keys",
            "keys": unknown,
            "message": format!("Unrecognized key(s) in object: {listed}"),
        }));
    }
    AutoTopUpInput {
        enabled: enabled.into_option().unwrap_or_default(),
        threshold: threshold.into_option().unwrap_or_default(),
        amount: amount.into_option().unwrap_or_default(),
    }
}

/// Whether plans are billed through Mollie on this install: auto top-up
/// charges the plan's mandate.
fn auto_top_up_available(state: &CorePlatformState) -> bool {
    state.top_up.as_ref().is_some_and(|top_up| top_up.billed())
}

/// A Mollie customer with a mandate: what auto top-up charges.
async fn has_payment_method(master: &PgPool, workspace_id: &str) -> Result<bool, DbErr> {
    billing_accounts::Entity::find()
        .filter(billing_accounts::Column::WorkspaceId.eq(workspace_id))
        .filter(billing_accounts::Column::CustomerId.is_not_null())
        .filter(billing_accounts::Column::MandateId.is_not_null())
        .exists(&orm(master))
        .await
}

/// `{ available, paymentMethod, enabled, threshold, amount, lastTopUpAt,
/// failedAt }`, the wallet opened first as the balance read opens it.
async fn auto_top_up_view(
    state: &CorePlatformState,
    master: &PgPool,
    workspace_id: &str,
) -> Result<Value, DbErr> {
    weldsuite_core_domain::credits::open_wallet(master, workspace_id).await?;
    let wallet = workspace_credits::Entity::find()
        .filter(workspace_credits::Column::WorkspaceId.eq(workspace_id))
        .one(&orm(master))
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("workspace_credits".to_owned()))?;
    Ok(json!({
        "available": auto_top_up_available(state),
        "paymentMethod": has_payment_method(master, workspace_id).await?,
        "enabled": wallet.auto_top_up_enabled,
        "threshold": wallet.auto_top_up_threshold,
        "amount": wallet.auto_top_up_amount,
        "lastTopUpAt": wallet.auto_top_up_at.map(iso_timestamp),
        "failedAt": wallet.auto_top_up_failed_at.map(iso_timestamp),
    }))
}

/// `GET /auto-top-up` (`billing:manage`): the wallet's auto top-up.
async fn auto_top_up(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let data = auto_top_up_view(&state, &master, &caller.workspace_id).await?;
            Ok(Json(json!({ "data": data })).into_response())
        }
        .await,
    )
}

/// `PUT /auto-top-up` (`billing:manage`): auto top-up on or off, its
/// threshold and its amount. Turning it on needs plan billing through Mollie
/// and a payment method to charge, and clears the failure that turned it
/// off. The renewal job does the topping up (`weldsuite-core-billing`).
async fn update_auto_top_up(
    State(state): State<CorePlatformState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, read_auto_top_up)?;
            let master = caller.master(&state);
            let workspace_id = caller.workspace_id.as_str();
            if input.enabled {
                if !auto_top_up_available(&state) {
                    return Err(ApiError::new(
                        StatusCode::BAD_REQUEST,
                        "AUTO_TOP_UP_UNAVAILABLE",
                        "Auto top-up isn't available on this install.",
                    )
                    .into());
                }
                if let Some(partner) = managing_partner(&master, workspace_id).await? {
                    let name = partner["name"].as_str().unwrap_or_default().to_owned();
                    return Err(ApiError::new(
                        StatusCode::FORBIDDEN,
                        "PARTNER_MANAGED",
                        format!(
                            "This workspace is billed by {name}. Contact them to change your subscription."
                        ),
                    )
                    .with_details(json!({ "partner": partner }))
                    .into());
                }
                if !has_payment_method(&master, workspace_id).await? {
                    return Err(ApiError::new(
                        StatusCode::BAD_REQUEST,
                        "PAYMENT_METHOD_REQUIRED",
                        "Add a payment method on the billing page to turn on auto top-up.",
                    )
                    .into());
                }
            }
            weldsuite_core_domain::credits::open_wallet(&master, workspace_id).await?;
            let mut update = workspace_credits::Entity::update_many()
                .col_expr(
                    workspace_credits::Column::AutoTopUpEnabled,
                    Expr::value(input.enabled),
                )
                .col_expr(
                    workspace_credits::Column::AutoTopUpThreshold,
                    Expr::value(i32::try_from(input.threshold).unwrap_or(i32::MAX)),
                )
                .col_expr(
                    workspace_credits::Column::AutoTopUpAmount,
                    Expr::value(i32::try_from(input.amount).unwrap_or(i32::MAX)),
                )
                .col_expr(
                    workspace_credits::Column::UpdatedAt,
                    Expr::current_timestamp(),
                )
                .filter(workspace_credits::Column::WorkspaceId.eq(workspace_id));
            if input.enabled {
                update = update.col_expr(
                    workspace_credits::Column::AutoTopUpFailedAt,
                    Expr::value(Option::<OffsetDateTime>::None),
                );
            }
            update.exec(&orm(&master)).await?;
            caller.publish(
                &state,
                CREDIT_AUTO_TOP_UP_UPDATED,
                workspace_id,
                &json!({
                    "enabled": input.enabled,
                    "threshold": input.threshold,
                    "amount": input.amount,
                }),
            );
            let data = auto_top_up_view(&state, &master, workspace_id).await?;
            Ok(Json(json!({ "data": data })).into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_top_up_bodies_read_like_zod() {
        let read = |body: Value| {
            let mut issues = Issues::default();
            let input = read_auto_top_up(&mut issues, body.as_object().expect("an object"));
            (input, issues.issues_since(0).to_vec())
        };
        let (input, issues) = read(json!({ "enabled": true, "threshold": 1000, "amount": 5000 }));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(
            input,
            AutoTopUpInput {
                enabled: true,
                threshold: 1000,
                amount: 5000
            }
        );
        // A threshold from 1 to a million; an amount in a top-up's range.
        let (_, issues) = read(json!({ "enabled": false, "threshold": 0, "amount": 999 }));
        let paths: Vec<&Value> = issues.iter().map(|issue| &issue["path"]).collect();
        assert_eq!(paths, [&json!(["threshold"]), &json!(["amount"])]);
        let (_, issues) = read(json!({ "enabled": true, "threshold": 1.5, "amount": 1_000_001 }));
        assert_eq!(issues.len(), 2, "{issues:?}");
        let (input, issues) = read(json!({ "enabled": true, "threshold": 1, "amount": 1_000_000 }));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!((input.threshold, input.amount), (1, 1_000_000));
        // Strict: a wrong type, a key it doesn't know, a key left out.
        let (_, issues) =
            read(json!({ "enabled": "yes", "threshold": 10, "amount": 1000, "extra": 1 }));
        let codes: Vec<&str> = issues
            .iter()
            .filter_map(|issue| issue["code"].as_str())
            .collect();
        assert_eq!(codes, ["invalid_type", "unrecognized_keys"]);
        let (_, issues) = read(json!({ "threshold": 10, "amount": 1000 }));
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(issues[0]["path"], json!(["enabled"]));
    }

    #[test]
    fn rounding_and_numbers_read_as_javascript_does() {
        assert!((js_round(2.5) - 3.0).abs() < f64::EPSILON);
        assert!((js_round(-2.5) + 2.0).abs() < f64::EPSILON);
        assert!(js_round(0.499_999_999_999_999_94).abs() < f64::EPSILON);
        assert_eq!(js_number(20.0), json!(20));
        assert_eq!(js_number(19.99), json!(19.99));
        assert_eq!(js_number_text(1.5), "1.5");
        assert_eq!(epoch_millis("1970-01-02T00:00:00.001Z"), Some(86_400_001));
    }

    #[test]
    fn dates_parse_like_new_date() {
        assert_eq!(
            js_date("2026-02-30").as_deref(),
            Some("2026-03-02T00:00:00.000Z")
        );
        assert_eq!(
            js_date("2026-01").as_deref(),
            Some("2026-01-01T00:00:00.000Z")
        );
        assert_eq!(js_date("2026").as_deref(), Some("2026-01-01T00:00:00.000Z"));
        assert_eq!(
            js_date("2026-01-01T10:00:00.1234Z").as_deref(),
            Some("2026-01-01T10:00:00.123Z")
        );
        assert_eq!(
            js_date("2026-01-01T10:00:00+01:00").as_deref(),
            Some("2026-01-01T09:00:00.000Z")
        );
        assert_eq!(
            js_date("2026-01-01T10:00:00+0100").as_deref(),
            Some("2026-01-01T09:00:00.000Z")
        );
        assert_eq!(
            js_date("2026-01-01T24:00:00Z").as_deref(),
            Some("2026-01-02T00:00:00.000Z")
        );
        assert_eq!(js_date("garbage"), None);
        assert_eq!(js_date(""), None);
        assert_eq!(js_date("2026-13-01"), None);
    }

    #[test]
    fn checkout_urls_stay_on_platform_origins() {
        assert!(allowed_checkout_url(
            "https://app.weldsuite.org/settings/billing?credits=success",
            None
        ));
        assert!(allowed_checkout_url("http://localhost:5173/x", None));
        assert!(!allowed_checkout_url("https://evil.example/x", None));
        assert!(!allowed_checkout_url("http://app.weldsuite.org/x", None));
        assert!(!allowed_checkout_url("nope", None));
        // The hosted EU install's platform, on test too.
        assert!(allowed_checkout_url("https://app.weldsuite.eu/x", None));
        assert!(allowed_checkout_url(
            "https://app.test.weldsuite.eu/x",
            None
        ));
        // A self-hosted install's own platform, and only on that install.
        let own = origin_of("https://weldsuite.example.com/").expect("origin");
        assert_eq!(own, "https://weldsuite.example.com");
        assert!(allowed_checkout_url(
            "https://weldsuite.example.com/w/acme/settings/billing?credits=success",
            Some(&own)
        ));
        assert!(!allowed_checkout_url(
            "https://weldsuite.example.com/x",
            None
        ));
        assert!(!allowed_checkout_url("https://evil.example/x", Some(&own)));
        assert_eq!(origin_of("javascript:alert(1)"), None);
    }

    #[test]
    fn checkout_bodies_read_the_amount_and_return_urls() {
        let body = json!({
            "amount": 5000,
            "successUrl": "https://app.weldsuite.eu/settings/billing?credits=success",
            "cancelUrl": "https://app.weldsuite.eu/settings/billing?credits=cancelled",
        });
        let mut issues = Issues::default();
        let input = read_checkout(
            &mut issues,
            body.as_object().expect("an object"),
            Some("https://app.weldsuite.eu"),
        );
        assert!(issues.finish().is_ok());
        assert_eq!(input.amount, 5000);
        assert_eq!(
            input.success_url.as_deref(),
            Some("https://app.weldsuite.eu/settings/billing?credits=success")
        );
        assert_eq!(
            input.cancel_url.as_deref(),
            Some("https://app.weldsuite.eu/settings/billing?credits=cancelled")
        );
    }

    #[test]
    fn checkout_bodies_read_like_zod() {
        // Zod 3.25: the refinements' issues come after every field's checks.
        let body = json!({ "amount": "5000", "successUrl": "nope", "cancelUrl": "nope2" });
        let mut issues = Issues::default();
        read_checkout(&mut issues, body.as_object().expect("an object"), None);
        let Err(invalid) = issues.finish() else {
            panic!("expected issues");
        };
        let response = invalid.flatten();
        assert_eq!(
            response["fieldErrors"]["successUrl"],
            json!(["Invalid url", CHECKOUT_URL_MESSAGE])
        );
        assert_eq!(
            response["fieldErrors"]["amount"],
            json!(["Expected number, received string"])
        );
    }

    #[test]
    fn checkout_amounts_are_whole_credits_from_a_thousand_to_a_million() {
        let read = |amount: Value| {
            let body = json!({ "amount": amount });
            let mut issues = Issues::default();
            let input = read_checkout(&mut issues, body.as_object().expect("an object"), None);
            issues
                .finish()
                .map(|()| input.amount)
                .map_err(|invalid| invalid.flatten()["fieldErrors"]["amount"].clone())
        };
        assert_eq!(read(json!(1000)), Ok(1000));
        assert_eq!(read(json!(1_000_000)), Ok(1_000_000));
        assert_eq!(read(json!(12_345)), Ok(12_345));
        assert_eq!(
            read(json!(999)),
            Err(json!(["Number must be greater than or equal to 1000"]))
        );
        assert_eq!(
            read(json!(1_000_001)),
            Err(json!(["Number must be less than or equal to 1000000"]))
        );
        assert_eq!(
            read(json!(1000.5)),
            Err(json!(["Expected integer, received float"]))
        );
        assert_eq!(
            read(Value::Null),
            Err(json!(["Expected number, received null"]))
        );
        // A package of the old dialog is no amount.
        let body = json!({ "packageId": "pkg_small" });
        let mut issues = Issues::default();
        read_checkout(&mut issues, body.as_object().expect("an object"), None);
        assert!(issues.finish().is_err());
    }
}
