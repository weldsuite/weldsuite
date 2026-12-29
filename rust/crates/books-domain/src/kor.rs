//! The Dutch small-business scheme (kleineondernemersregeling, KOR; art. 25
//! Wet OB): an entity's `jurisdictionSettings.kor`, and its turnover of a
//! calendar year against the limit.
//!
//! `{ enabled, startDate, endDate, turnoverLimit }`. `endDate` is the first
//! day VAT is charged again: the invoice that takes the turnover over the
//! limit is already a normal one, so its day is the end date.
//!
//! What counts (Belastingdienst, "Voorwaarden voor deelname aan de
//! kleineondernemersregeling"): what was invoiced without VAT, supplies at 0%
//! (exports, supplies to other EU countries) included; not what is taxed in
//! another country, so services reverse charged to an EU business and sales
//! under the One-Stop Shop stay out.

use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, ExprTrait, QueryFilter,
    QueryOrder, QuerySelect, Select,
};
use serde_json::{Map, Value, json};
use time::{PrimitiveDateTime, Time};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{entities, invoices};

use crate::dates::is_iso_date;
use crate::js;
use crate::process_queries::in_base;

/// The key in `jurisdiction_settings`.
pub const KEY: &str = "kor";

/// The turnover limit per calendar year (euros), by the year it took effect.
/// An entity can store its own (`turnoverLimit`), so a change of the law does
/// not have to wait for a release.
const LIMITS: [(i64, f64); 1] = [(2020, 20_000.0)];

/// From this share of the limit on, the turnover is "close".
const NEAR: f64 = 0.8;

/// The legal limit of `year`.
pub fn default_limit(year: i64) -> f64 {
    LIMITS
        .iter()
        .rev()
        .find(|(from, _)| *from <= year)
        .unwrap_or(&LIMITS[0])
        .1
}

/// The entity's `kor` settings.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct KorSettings {
    pub enabled: bool,
    /// The first day without VAT (`YYYY-MM-DD`).
    pub start_date: Option<String>,
    /// The first day with VAT again.
    pub end_date: Option<String>,
    /// The entity's own limit, when it stores one.
    pub turnover_limit: Option<f64>,
}

impl KorSettings {
    /// Read them from an entity's `jurisdictionSettings`.
    pub fn of(settings: Option<&Value>) -> Self {
        let Some(kor) = settings.and_then(|s| s.get(KEY)) else {
            return Self::default();
        };
        let day = |key: &str| {
            kor.get(key)
                .and_then(Value::as_str)
                .filter(|d| !d.is_empty())
                .map(str::to_owned)
        };
        Self {
            enabled: js::truthy(kor.get("enabled")),
            start_date: day("startDate"),
            end_date: day("endDate"),
            turnover_limit: kor
                .get("turnoverLimit")
                .and_then(Value::as_f64)
                .filter(|l| *l > 0.0),
        }
    }

    /// Whether no VAT is charged at `at` (milliseconds).
    pub fn active_at(&self, at: i64) -> bool {
        let millis = |day: &Option<String>| day.as_deref().and_then(js::js_date_millis);
        self.enabled
            && millis(&self.start_date).is_none_or(|start| start <= at)
            && millis(&self.end_date).is_none_or(|end| at < end)
    }

    /// The limit of `year`: the entity's own, else the legal one.
    pub fn limit(&self, year: i64) -> f64 {
        self.turnover_limit.unwrap_or_else(|| default_limit(year))
    }

    pub fn to_json(&self) -> Value {
        json!({
            "enabled": self.enabled,
            "startDate": self.start_date,
            "endDate": self.end_date,
            "turnoverLimit": self.turnover_limit,
        })
    }
}

/// Whether the entity is in the scheme on `day` (`YYYY-MM-DD`).
///
/// # Errors
///
/// The database's.
pub async fn active_on(
    db: &impl ConnectionTrait,
    entity_id: &str,
    day: &str,
) -> Result<bool, DbErr> {
    let entity: Option<(String, Option<Value>)> = entities::Entity::find()
        .select_only()
        .column(entities::Column::JurisdictionCode)
        .column(entities::Column::JurisdictionSettings)
        .filter(entities::Column::Id.eq(entity_id))
        .filter(entities::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    Ok(entity.is_some_and(|(code, settings)| {
        js::js_date_millis(day)
            .is_some_and(|at| crate::guards::is_kor_active(&code, settings.as_ref(), at))
    }))
}

/// `jurisdictionSettings` with `kor` changed as `patch` says; what it does
/// not name stays.
///
/// # Errors
///
/// The message of the 400.
pub fn merged(settings: Option<&Value>, patch: &Map<String, Value>) -> Result<Value, &'static str> {
    let mut kor = KorSettings::of(settings);
    if let Some(enabled) = patch.get("enabled") {
        kor.enabled = enabled.as_bool().ok_or("enabled must be true or false")?;
    }
    for (key, slot) in [
        ("startDate", &mut kor.start_date),
        ("endDate", &mut kor.end_date),
    ] {
        match patch.get(key) {
            None => {}
            Some(Value::Null) => *slot = None,
            Some(Value::String(day)) if is_iso_date(day) => *slot = Some(day.clone()),
            Some(_) => return Err("The start and end date must be dates (YYYY-MM-DD)"),
        }
    }
    match patch.get("turnoverLimit") {
        None => {}
        Some(Value::Null) => kor.turnover_limit = None,
        Some(limit) => {
            let limit = limit.as_f64().filter(|l| *l > 0.0 && l.is_finite());
            kor.turnover_limit = Some(limit.ok_or("The turnover limit must be more than 0")?);
        }
    }
    if kor.enabled && kor.start_date.is_none() {
        return Err("Enter the date the KOR starts");
    }
    if let (Some(start), Some(end)) = (&kor.start_date, &kor.end_date)
        && end < start
    {
        return Err("The KOR can't end before it starts");
    }
    let mut all = settings
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    all.insert(KEY.to_owned(), kor.to_json());
    Ok(Value::Object(all))
}

/// The booked invoices and credit notes of a calendar year, without `except`.
pub(crate) fn booked_in(
    entity_id: &str,
    year: i64,
    except: Option<&str>,
) -> Result<Condition, DbErr> {
    use invoices::Column as C;
    let first = |year: i64| {
        i32::try_from(year)
            .ok()
            .and_then(|y| time::Date::from_calendar_date(y, time::Month::January, 1).ok())
            .map(|day| PrimitiveDateTime::new(day, Time::MIDNIGHT))
            .ok_or_else(|| DbErr::Custom(format!("no such year: {year}")))
    };
    let mut booked = Condition::all()
        .add(C::EntityId.eq(entity_id))
        .add(C::DeletedAt.is_null())
        .add(C::JournalEntryId.is_not_null())
        .add(C::Type.ne("proforma"))
        .add(C::Status.is_not_in(["draft", "cancelled", "void"]))
        .add(C::IssueDate.gte(first(year)?))
        .add(C::IssueDate.lt(first(year + 1)?));
    if let Some(id) = except {
        booked = booked.add(C::Id.ne(id));
    }
    Ok(booked)
}

/// What an invoice adds to the turnover, in its own currency: its lines
/// without VAT, less a credit note's.
pub(crate) const COUNTED: &str = "(SELECT COALESCE(SUM(i.line_total), 0) FROM invoice_items i \
     LEFT JOIN tax_rates r ON r.id = i.tax_rate_id \
     WHERE i.invoice_id = invoices.id AND i.deleted_at IS NULL \
     AND COALESCE(r.tax_category_code, '-') <> 'eu_b2b_service' \
     AND COALESCE(i.tax_rate_id, '-') NOT LIKE 'oss:%') \
     * (CASE WHEN invoices.type = 'credit_note' THEN -1 ELSE 1 END)";

/// The entity's turnover of `year` that counts for the KOR, in `base`
/// currency, from its booked invoices.
///
/// # Errors
///
/// The database's.
pub async fn turnover(
    db: &PgPool,
    entity_id: &str,
    base: &str,
    year: i64,
    except: Option<&str>,
) -> Result<f64, DbErr> {
    let rows = invoices::Entity::find().filter(booked_in(entity_id, year, except)?);
    let tally = crate::process_queries::aggregate(
        &orm(db),
        rows,
        Some(in_base("invoices", COUNTED, base)),
        None,
    )
    .await?;
    Ok(js::round_money(js::numeric_text(
        tally.amount.map(|a| a.to_string()).as_deref(),
    )))
}

/// What one invoice adds to the turnover, in `base` currency, booked or not.
///
/// # Errors
///
/// The database's.
pub async fn invoice_turnover(db: &PgPool, id: &str, base: &str) -> Result<f64, DbErr> {
    let row = invoices::Entity::find().filter(invoices::Column::Id.eq(id));
    let tally = crate::process_queries::aggregate(
        &orm(db),
        row,
        Some(in_base("invoices", COUNTED, base)),
        None,
    )
    .await?;
    Ok(js::round_money(js::numeric_text(
        tally.amount.map(|a| a.to_string()).as_deref(),
    )))
}

/// The invoice that took the turnover of `rows` over `limit`: `counted` is
/// what each one adds.
pub(crate) async fn crossing(
    db: &PgPool,
    rows: Select<invoices::Entity>,
    counted: Expr,
    limit: f64,
) -> Result<Value, DbErr> {
    use invoices::Column as C;
    let rows: Vec<(String, Option<String>, PrimitiveDateTime, Option<String>)> = rows
        .select_only()
        .columns([C::Id, C::InvoiceNumber, C::IssueDate])
        .expr_as(Expr::expr(counted).cast_as("text"), "counted")
        .order_by_asc(C::IssueDate)
        .order_by_asc(C::CreatedAt)
        .order_by_asc(C::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut sum = 0.0;
    for (id, number, issued, counted) in rows {
        sum = js::round_money(sum + js::numeric_text(counted.as_deref()));
        if sum > limit {
            return Ok(json!({
                "invoiceId": id,
                "invoiceNumber": number,
                "issueDate": issued.date().to_string(),
            }));
        }
    }
    Ok(Value::Null)
}

/// Where the entity stands on `day`: the settings, the year's turnover and
/// limit, and `level` (`ok`, `near`, `over`). `except` leaves an invoice out.
///
/// # Errors
///
/// The database's.
pub async fn status(
    db: &PgPool,
    entity: &Value,
    day: &str,
    except: Option<&str>,
) -> Result<Value, DbErr> {
    let text = |key: &str| entity.get(key).and_then(Value::as_str).unwrap_or_default();
    let settings = KorSettings::of(entity.get("jurisdictionSettings"));
    let year: i64 = day.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0);
    let limit = settings.limit(year);
    let turnover = turnover(db, text("id"), text("baseCurrency"), year, except).await?;
    let level = if turnover > limit {
        "over"
    } else if turnover >= limit * NEAR {
        "near"
    } else {
        "ok"
    };
    let crossed = if level == "over" && settings.enabled {
        crossing(
            db,
            invoices::Entity::find().filter(booked_in(text("id"), year, None)?),
            in_base("invoices", COUNTED, text("baseCurrency")),
            limit,
        )
        .await?
    } else {
        Value::Null
    };
    let mut out = settings.to_json();
    out["entityId"] = json!(text("id"));
    out["available"] = json!(text("jurisdictionCode") == "NL");
    out["active"] = json!(
        text("jurisdictionCode") == "NL"
            && js::js_date_millis(day).is_some_and(|at| settings.active_at(at))
    );
    out["year"] = json!(year);
    out["turnover"] = js::number_value(turnover);
    out["limit"] = js::number_value(limit);
    out["defaultLimit"] = js::number_value(default_limit(year));
    out["level"] = json!(level);
    out["crossedBy"] = crossed;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(day: &str) -> i64 {
        js::js_date_millis(day).expect("day")
    }

    #[test]
    fn it_runs_from_the_start_date_until_the_end_date() {
        let kor = KorSettings::of(Some(&json!({
            "kor": { "enabled": true, "startDate": "2026-04-01", "endDate": "2026-10-15" }
        })));
        assert!(!kor.active_at(at("2026-03-31")));
        assert!(kor.active_at(at("2026-04-01")));
        assert!(kor.active_at(at("2026-10-14")));
        // The invoice that ends it is issued on the end date, with VAT.
        assert!(!kor.active_at(at("2026-10-15")));
        // As stored before there was an end date.
        let old = |v: Value| KorSettings::of(Some(&json!({ "kor": v })));
        assert!(old(json!({ "enabled": true })).active_at(at("2026-01-01")));
        assert!(!old(json!({ "enabled": false })).active_at(at("2026-01-01")));
        assert!(!KorSettings::of(None).active_at(at("2026-01-01")));
    }

    #[test]
    fn the_limit_is_the_entitys_own_or_the_legal_one() {
        assert_eq!(KorSettings::default().limit(2026).to_string(), "20000");
        let own = KorSettings::of(Some(&json!({ "kor": { "turnoverLimit": 25000 } })));
        assert_eq!(own.limit(2027).to_string(), "25000");
    }

    #[test]
    fn a_change_keeps_the_rest_and_is_checked() {
        let stored =
            json!({ "reminders": 1, "kor": { "enabled": true, "startDate": "2026-01-01" } });
        let change = |patch: Value| merged(Some(&stored), patch.as_object().expect("object"));
        let ended = change(json!({ "endDate": "2026-11-02" })).expect("ended");
        assert_eq!(ended["reminders"], 1);
        assert_eq!(ended["kor"]["enabled"], true);
        assert_eq!(ended["kor"]["startDate"], "2026-01-01");
        assert_eq!(ended["kor"]["endDate"], "2026-11-02");
        assert!(change(json!({ "endDate": "2025-12-31" })).is_err());
        assert!(change(json!({ "startDate": null })).is_err());
        assert!(change(json!({ "startDate": "soon" })).is_err());
        assert!(change(json!({ "turnoverLimit": 0 })).is_err());
        assert!(change(json!({ "enabled": "yes" })).is_err());
    }
}
