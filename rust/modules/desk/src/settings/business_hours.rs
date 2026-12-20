//! `/api/helpdesk-settings/business-hours`: the helpdesk's business hours,
//! kept in `helpdesk_settings.general.businessHours` (the rest of `general`
//! is left as it is). They are the calendar an SLA policy on "Helpdesk
//! business hours" counts on (`weldsuite_desk_domain::sla`). GET answers
//! `null` until hours are saved, which the engine reads as around the clock;
//! PUT replaces the whole setting. Permissions `settings:read|update`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_db::{orm, utc_now};
use weldsuite_desk_domain::business_hours::{
    self, WEEKDAYS, is_calendar_date, is_known_timezone, parse_time,
};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::helpdesk_settings;

use crate::{Caller, DeskState, Refusal, validate};

const MAX_HOLIDAYS: usize = 366;
const MAX_NAME: usize = 100;

pub(super) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<DeskState>
where
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route(
            "/business-hours",
            get(read).route_layer(need("settings:read")),
        )
        .route(
            "/business-hours",
            put(save).route_layer(need("settings:update")),
        )
}

async fn read(caller: Caller) -> Response {
    match business_hours::read(&caller.db).await {
        Ok(hours) => Data(hours).into_response(),
        Err(error) => Refusal::from(error).respond("Failed to fetch the business hours"),
    }
}

/// One weekday: `{ isOpen }`, and when open `{ openTime, closeTime }` as
/// `HH:MM`, closing after opening (`24:00` closes at midnight).
fn day_schema(issues: &mut Issues, day: &Map<String, Value>) -> Value {
    let open = issues.boolean(day, "isOpen", Presence::Required);
    if open.into_option() != Some(true) {
        return json!({ "isOpen": false });
    }
    let mut times = [None, None];
    for (slot, key) in times.iter_mut().zip(["openTime", "closeTime"]) {
        let Some(text) = issues
            .text_with(
                day,
                key,
                Presence::Required,
                Text::trimmed(Some(1), Some(5)),
            )
            .into_option()
        else {
            continue;
        };
        match parse_time(&text) {
            Some(minutes) => *slot = Some((text, minutes)),
            None => issues.custom(key, "Use a time as HH:MM"),
        }
    }
    let [Some((open_time, open)), Some((close_time, close))] = times else {
        return json!({ "isOpen": true });
    };
    if close <= open {
        issues.custom("closeTime", "Closing time must be after opening time");
    }
    if open >= 24 * 60 {
        issues.custom("openTime", "Opening time must be before midnight");
    }
    json!({ "isOpen": true, "openTime": open_time, "closeTime": close_time })
}

/// `{ timezone, monday..sunday, holidays }`: the shape the SLA calendar
/// reads. A weekday left out is closed; at least one must be open, or the
/// engine would count around the clock after all.
fn hours_schema(issues: &mut Issues, body: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    if let Some(zone) = issues
        .text_with(
            body,
            "timezone",
            Presence::Required,
            Text::trimmed(Some(1), Some(64)),
        )
        .into_option()
    {
        if !is_known_timezone(&zone) {
            issues.custom("timezone", "Unknown time zone");
        }
        out.insert("timezone".to_owned(), Value::String(zone));
    }
    let mut any_open = false;
    for key in WEEKDAYS {
        let day = issues
            .nested(body, key, Presence::Optional, day_schema)
            .into_option()
            .unwrap_or_else(|| json!({ "isOpen": false }));
        any_open |= day["isOpen"] == Value::Bool(true);
        out.insert(key.to_owned(), day);
    }
    let holidays = issues
        .list(
            body,
            "holidays",
            Presence::Optional,
            None,
            Some(MAX_HOLIDAYS),
            |issues, item| {
                let fields = issues.object(item)?;
                let date = issues
                    .text_with(
                        fields,
                        "date",
                        Presence::Required,
                        Text::trimmed(Some(1), Some(10)),
                    )
                    .into_option();
                if let Some(date) = &date
                    && !is_calendar_date(date)
                {
                    issues.custom("date", "Use a date as YYYY-MM-DD");
                }
                let name = issues
                    .text_with(
                        fields,
                        "name",
                        Presence::Optional,
                        Text::trimmed(None, Some(MAX_NAME)),
                    )
                    .into_option()
                    .unwrap_or_default();
                let recurring = issues
                    .boolean(fields, "isRecurring", Presence::Optional)
                    .into_option()
                    .unwrap_or(false);
                Some(json!({ "date": date?, "name": name, "isRecurring": recurring }))
            },
        )
        .into_option()
        .unwrap_or_default();
    out.insert("holidays".to_owned(), Value::Array(holidays));
    if !any_open {
        issues.custom_root("Open at least one day of the week");
    }
    Value::Object(out)
}

async fn save(
    State(state): State<DeskState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let hours = match validate(&headers, &body, hours_schema) {
        Ok(hours) => hours,
        Err(refusal) => return refusal.respond("Failed to update the business hours"),
    };
    match write(&caller, &hours).await {
        Ok(id) => {
            caller.publish(
                &state,
                ev::HELPDESK_SETTINGS_UPDATED,
                &id,
                &json!({ "general": { "businessHours": hours } }),
            );
            Data(hours).into_response()
        }
        Err(error) => Refusal::from(error).respond("Failed to update the business hours"),
    }
}

/// Put the hours into the live settings row's `general` (merged), or a new
/// row with only them; the row's id.
async fn write(caller: &Caller, hours: &Value) -> Result<String, DbErr> {
    let db = orm(&caller.db);
    let existing: Option<(String, Option<Value>)> = helpdesk_settings::Entity::find()
        .select_only()
        .column(helpdesk_settings::Column::Id)
        .column(helpdesk_settings::Column::General)
        .filter(helpdesk_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    let now = utc_now();
    let Some((id, general)) = existing else {
        let id = generate_id("hds");
        helpdesk_settings::Entity::insert(helpdesk_settings::ActiveModel {
            id: Set(id.clone()),
            general: Set(Some(json!({ "businessHours": hours }))),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(&db)
        .await?;
        return Ok(id);
    };
    let mut general = match general {
        Some(Value::Object(fields)) => fields,
        _ => Map::new(),
    };
    general.insert("businessHours".to_owned(), hours.clone());
    helpdesk_settings::Entity::update_many()
        .col_expr(
            helpdesk_settings::Column::General,
            Expr::value(Value::Object(general)),
        )
        .col_expr(helpdesk_settings::Column::UpdatedAt, Expr::value(now))
        .filter(helpdesk_settings::Column::Id.eq(&id))
        .exec(&db)
        .await?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use http::header::CONTENT_TYPE;
    use weldsuite_desk_domain::sla_calendar::to_calendar;

    fn check(body: &Value) -> Result<Value, ()> {
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, "application/json".parse().expect("header"));
        validate(&headers, &Bytes::from(body.to_string()), hours_schema).map_err(|_| ())
    }

    fn office() -> Value {
        let day = json!({ "isOpen": true, "openTime": "09:00", "closeTime": "17:00" });
        json!({
            "timezone": "Europe/Amsterdam",
            "monday": day, "tuesday": day, "wednesday": day, "thursday": day, "friday": day,
            "saturday": { "isOpen": false },
            "holidays": [{ "date": "2026-12-25", "name": " Christmas ", "isRecurring": true }],
        })
    }

    #[test]
    fn saves_the_shape_the_sla_calendar_reads() {
        let saved = check(&office()).expect("valid");
        assert_eq!(saved["sunday"], json!({ "isOpen": false }));
        assert_eq!(saved["holidays"][0]["name"], "Christmas");
        assert!(to_calendar(&saved).is_some());
    }

    #[test]
    fn refuses_hours_the_engine_would_read_differently() {
        let mut body = office();
        body["timezone"] = json!("Mars/Olympus");
        assert!(check(&body).is_err());

        let mut body = office();
        body["tuesday"]["closeTime"] = json!("08:00");
        assert!(check(&body).is_err());

        let mut body = office();
        body["monday"]["openTime"] = json!("9:00");
        assert!(check(&body).is_err());

        let mut body = office();
        body["holidays"] = json!([{ "date": "2026-02-30", "name": "Nope" }]);
        assert!(check(&body).is_err());

        // Nothing open would leave the engine on 24x7 without saying so.
        let closed = json!({ "timezone": "UTC" });
        assert!(check(&closed).is_err());
    }
}
