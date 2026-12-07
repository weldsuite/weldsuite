//! What the DIDWW routes share (ADR CALL-012): the gate that answers 503
//! when the carrier isn't configured, how a carrier failure reads to the
//! caller, token prices (VAT-free euro cents are tokens, 1 token = 1 cent)
//! with the pro rata first charge, and the number as the API shows it.

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::{Date, Month, PrimitiveDateTime, Time};
use weldsuite_db::{PgPool, orm};
use weldsuite_didww::{Didww, DidwwError, Problem};
use weldsuite_kit::ApiError;
use weldsuite_schema::tenant::voip_phone_numbers as numbers;

use crate::numbers::{PriceRow, apply_markup, major_to_cents, normalize_type};
use crate::{CallState, internal, registry};

/// `voip_phone_numbers.provider` of a number bought at DIDWW.
pub(crate) const PROVIDER: &str = "didww";

/// 503 `TELEPHONY_UNAVAILABLE`: the carrier isn't configured on this server.
pub(crate) fn unavailable() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "TELEPHONY_UNAVAILABLE",
        "Phone numbers are not available on this server",
    )
}

/// The route layer of every route that talks to the carrier. Layered inside
/// the route's permission check, so a caller without the permission is
/// refused by that first.
pub(crate) async fn gate(State(state): State<CallState>, request: Request, next: Next) -> Response {
    if state.didww.is_none() {
        return unavailable().into_response();
    }
    next.run(request).await
}

/// The carrier's client; the gate already refused a server without one.
pub(crate) fn client(state: &CallState) -> Result<Didww, Box<Response>> {
    state
        .didww
        .clone()
        .ok_or_else(|| Box::new(unavailable().into_response()))
}

/// What the caller is told when the carrier failed. A refusal that names
/// what is wrong with the input (a 4xx with problems) is passed on as 422
/// `REGISTRATION_INVALID`, anything else is a 502 `UPSTREAM_ERROR`.
pub(crate) fn failed(error: &DidwwError, what: &str) -> Response {
    tracing::error!(%error, "[call] {what}");
    match error {
        DidwwError::Api { status, .. } if matches!(*status, 400 | 422) => {
            let problems = error.problems();
            if problems.is_empty() {
                return ApiError::bad_gateway().into_response();
            }
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "REGISTRATION_INVALID",
                "The details were not accepted",
            )
            .with_details(json!({ "problems": problems_json(&problems) }))
            .into_response()
        }
        _ => ApiError::bad_gateway().into_response(),
    }
}

pub(crate) fn problems_json(problems: &[Problem]) -> Vec<Value> {
    problems
        .iter()
        .map(|problem| json!({ "field": problem.field, "message": problem.message }))
        .collect()
}

/// `{ error: { code: 'REGISTRATION_INCOMPLETE', details: { problems } } }`.
pub(crate) fn registration_incomplete(problems: &[Problem]) -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "REGISTRATION_INCOMPLETE",
        "The registration is not complete",
    )
    .with_details(json!({ "problems": problems_json(problems) }))
    .into_response()
}

/// A 500 with the route's message, after logging what went wrong.
pub(crate) fn internal_failure(error: &dyn std::fmt::Display, message: &str) -> Response {
    internal(error, message)
}

// ── prices ──────────────────────────────────────────────────────────────────

/// What a number costs the customer, in tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Tokens {
    pub(crate) monthly: i64,
    /// The setup fee the price list charges on top (0 when it has none).
    pub(crate) setup: i64,
}

/// The price list row of a country and type: only an active EUR row counts
/// (`price_list` lists active rows), and a group without one isn't offered.
fn price_row<'a>(rows: &'a [PriceRow], country: &str, number_type: &str) -> Option<&'a PriceRow> {
    let kind = normalize_type(number_type);
    rows.iter().find(|row| {
        row.country_code.trim().eq_ignore_ascii_case(country)
            && normalize_type(&row.number_type) == kind
            && row.currency.eq_ignore_ascii_case("EUR")
    })
}

/// The customer price in tokens: the row's price with its markup, in cents.
pub(crate) fn tokens_for(rows: &[PriceRow], country: &str, number_type: &str) -> Option<Tokens> {
    let row = price_row(rows, country, number_type)?;
    // A price of nothing stays nothing: the markup is on a price, not on zero.
    let sell = |price: &str| {
        if major_to_cents(price) == 0 {
            return 0;
        }
        let marked = apply_markup(price, Some(&row.markup)).unwrap_or_else(|| price.to_owned());
        major_to_cents(&marked)
    };
    let monthly = sell(&row.monthly_price);
    (monthly > 0).then(|| Tokens {
        monthly,
        setup: sell(&row.setup_fee),
    })
}

/// The first month of a number bought on `now` (UTC): `ceil(monthly ×
/// remaining days including today / days in the month)`.
pub(crate) fn pro_rata(monthly: i64, now: PrimitiveDateTime) -> i64 {
    let date = now.date();
    let days = i64::from(date.month().length(date.year()));
    let remaining = days - i64::from(date.day()) + 1;
    (monthly * remaining + days - 1) / days
}

/// The first day of the month after `from`'s, midnight UTC: what `paid_until`
/// reads for a number paid up to the end of `from`'s month.
pub(crate) fn next_month(from: PrimitiveDateTime) -> PrimitiveDateTime {
    let date = from.date();
    let (year, month) = match date.month() {
        Month::December => (date.year() + 1, Month::January),
        other => (date.year(), other.next()),
    };
    // The first of a month always exists; the fallback never runs.
    let first = Date::from_calendar_date(year, month, 1).unwrap_or(date);
    PrimitiveDateTime::new(first, Time::MIDNIGHT)
}

/// `YYYY-MM` of a moment: the month in a charge's idempotency key.
pub(crate) fn year_month(at: PrimitiveDateTime) -> String {
    format!("{:04}-{:02}", at.year(), u8::from(at.month()))
}

// ── the number ──────────────────────────────────────────────────────────────

/// A number as the API shows it: the entity, plus what the registry holds
/// about its billing.
pub(crate) fn number_json(
    model: &numbers::Model,
    billing: Option<registry::Billing>,
) -> Result<Value, serde_json::Error> {
    let mut value = serde_json::to_value(model)?;
    let (price, until, paused) = billing.unwrap_or_default();
    if let Some(object) = value.as_object_mut() {
        object.insert("monthlyPriceTokens".to_owned(), json!(price));
        object.insert("paidUntil".to_owned(), iso_json(until));
        object.insert("pausedAt".to_owned(), iso_json(paused));
    }
    Ok(value)
}

/// A timestamp as the API writes one (`2026-12-06T10:00:00.000Z`).
pub(crate) fn iso_json(at: Option<PrimitiveDateTime>) -> Value {
    at.map_or(Value::Null, |at| {
        json!(format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
            at.year(),
            u8::from(at.month()),
            at.day(),
            at.hour(),
            at.minute(),
            at.second(),
            at.millisecond()
        ))
    })
}

/// A moment the carrier wrote (RFC 3339) as a UTC timestamp.
pub(crate) fn parse_moment(text: &str) -> Option<PrimitiveDateTime> {
    let at = time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339)
        .ok()?
        .to_offset(time::UtcOffset::UTC);
    Some(PrimitiveDateTime::new(at.date(), at.time()))
}

/// A live number of the workspace by id.
pub(crate) async fn find_number(db: &PgPool, id: &str) -> Result<Option<numbers::Model>, DbErr> {
    numbers::Entity::find()
        .filter(numbers::Column::Id.eq(id))
        .filter(numbers::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
}

/// A number as the API shows it, read fresh with its billing.
pub(crate) async fn read_number(
    state: &CallState,
    caller: &crate::Caller,
    id: &str,
) -> Result<Option<Value>, String> {
    let Some(model) = find_number(&caller.db, id)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Ok(None);
    };
    let billing = match caller.master(state) {
        Some(master) => {
            registry::billing_of(&master, &caller.org(), std::slice::from_ref(&model.id))
                .await
                .map_err(|error| error.to_string())?
                .remove(&model.id)
        }
        None => None,
    };
    number_json(&model, billing)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numbers::Markup;

    fn at(year: i32, month: Month, day: u8, hour: u8) -> PrimitiveDateTime {
        PrimitiveDateTime::new(
            Date::from_calendar_date(year, month, day).expect("date"),
            Time::from_hms(hour, 0, 0).expect("time"),
        )
    }

    fn row(country: &str, kind: &str, monthly: &str, setup: &str, currency: &str) -> PriceRow {
        PriceRow {
            country_code: country.to_owned(),
            number_type: kind.to_owned(),
            monthly_price: monthly.to_owned(),
            setup_fee: setup.to_owned(),
            currency: currency.to_owned(),
            stripe_price_id: None,
            markup: Markup {
                amount: Some(50),
                percent: None,
            },
        }
    }

    #[test]
    fn the_first_month_is_pro_rata_by_the_days_left_including_today() {
        // 30 days in November: on the 1st all of it, on the 30th one day.
        assert_eq!(pro_rata(300, at(2026, Month::November, 1, 9)), 300);
        assert_eq!(pro_rata(300, at(2026, Month::November, 30, 23)), 10);
        // Rounds up: 7 days of 31 at 250 tokens is 56.45.
        assert_eq!(pro_rata(250, at(2026, Month::December, 25, 0)), 57);
        // Never more than the month, never nothing for a priced number.
        assert_eq!(pro_rata(1, at(2026, Month::December, 31, 0)), 1);
    }

    #[test]
    fn a_leap_february_has_29_days() {
        assert_eq!(pro_rata(290, at(2028, Month::February, 29, 0)), 10);
    }

    #[test]
    fn paid_until_is_the_first_of_the_next_month() {
        assert_eq!(
            next_month(at(2026, Month::December, 6, 14)),
            at(2027, Month::January, 1, 0)
        );
        assert_eq!(
            next_month(at(2026, Month::March, 31, 23)),
            at(2026, Month::April, 1, 0)
        );
    }

    #[test]
    fn the_charge_key_names_the_month() {
        assert_eq!(year_month(at(2026, Month::March, 9, 0)), "2026-03");
    }

    #[test]
    fn prices_are_the_row_with_its_markup_in_cents() {
        let rows = vec![
            row("NL", "local", "1.00", "0.00", "EUR"),
            row("DE", "toll-free", "2.00", "1.00", "EUR"),
            row("FR", "local", "1.00", "0.00", "USD"),
        ];
        // 1.00 + 0.50 markup.
        assert_eq!(
            tokens_for(&rows, "NL", "local"),
            Some(Tokens {
                monthly: 150,
                setup: 0
            })
        );
        // Types compare as the price list writes them.
        assert_eq!(
            tokens_for(&rows, "de", "toll_free"),
            Some(Tokens {
                monthly: 250,
                setup: 150
            })
        );
        // Not EUR, or no row: not offered.
        assert_eq!(tokens_for(&rows, "FR", "local"), None);
        assert_eq!(tokens_for(&rows, "NL", "mobile"), None);
    }
}
