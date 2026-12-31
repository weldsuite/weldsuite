//! What Microsoft Graph wants of a pushed event (`microsoft_calendar`
//! connections): the person's default Outlook calendar.
//!
//! The guests of an event stay out of it. Outlook mails an invitation to
//! every attendee of an event it gets, and `WeldCalendar` has already sent
//! its own.

use serde_json::{Map, Value, json};
use weldsuite_msgraph as graph;

use super::{
    HttpRequest, HttpResponse, Ordered, PushAction, PushContext, TIME_FIELDS, Target, access_token,
    all_day_span, checksum, clock, delete_mapped, field, instant, mapping_of, pushed_location,
    saved_event, send, upsert_mapping,
};
use crate::js::{time_zone, truthy};
use crate::text;

fn event_url(external_id: &str) -> String {
    format!(
        "{}/me/events/{}",
        graph::API_BASE,
        graph::path_segment(external_id)
    )
}

/// One change to the connection's Outlook calendar; `Err` is logged per
/// connection.
pub(super) async fn push_to_connection(
    context: &PushContext,
    connection: &Value,
    event_id: &str,
    action: PushAction,
    data: &Ordered,
) -> Result<(), String> {
    let Some(token) = access_token(context, Target::Outlook, connection).await? else {
        return Ok(());
    };
    let authorization = ("Authorization".to_owned(), format!("Bearer {token}"));
    let connection_id = text(connection, "id");
    let mapping = mapping_of(context, connection_id, event_id).await?;

    // Outlook keeps no cancelled event of one's own: it is deleted.
    let over = action == PushAction::Deleted || field(data, "status") == json!("cancelled");
    if over {
        return match &mapping {
            Some(mapping) => {
                let url = event_url(text(mapping, "externalEntityId"));
                delete_mapped(context, mapping, url, authorization).await
            }
            None => Ok(()),
        };
    }

    let known = mapping
        .as_ref()
        .map(|mapping| text(mapping, "externalEntityId"))
        .filter(|id| !id.is_empty());
    if let Some(external_id) = known.filter(|_| action == PushAction::Updated) {
        let Some(body) = changes(context, event_id, data).await? else {
            return Ok(());
        };
        let url = event_url(external_id);
        let response = write(context, "PATCH", url, &authorization, &body).await?;
        // Gone from Outlook, as after a cancellation here that was undone:
        // made anew below.
        if !matches!(response.status, 404 | 410) {
            let external = accepted(&response, event_id)?;
            let sum = checksum(&data.stringify());
            return upsert_mapping(
                context,
                connection_id,
                event_id,
                mapping.as_ref(),
                &external,
                &sum,
            )
            .await;
        }
    }

    // A new event goes whole, also when the change is an update of one
    // Outlook doesn't have yet (made before its organizer connected).
    let Some(event) = saved_event(context, event_id).await? else {
        return Ok(());
    };
    let mut body = event_body(&event)?;
    let location = pushed_location(
        context,
        Target::Outlook,
        event_id,
        PushAction::Created,
        &event,
    )
    .await?;
    if let Some(location) = location {
        body.insert("location".to_owned(), json!({ "displayName": location }));
    }
    let url = format!("{}/me/events", graph::API_BASE);
    let response = write(context, "POST", url, &authorization, &Value::Object(body)).await?;
    let external = accepted(&response, event_id)?;
    let sum = checksum(&event.stringify());
    upsert_mapping(
        context,
        connection_id,
        event_id,
        mapping.as_ref(),
        &external,
        &sum,
    )
    .await
}

/// The body of an update; `None` when nothing Outlook shows has changed. A
/// change of the times or the repetition goes with all of them, read from the
/// saved event: Graph wants a series to start on the day its event does.
async fn changes(
    context: &PushContext,
    event_id: &str,
    data: &Ordered,
) -> Result<Option<Value>, String> {
    let when = |key: &str| key == "recurrenceRule" || TIME_FIELDS.contains(&key);
    let mut change = Ordered::default();
    for (key, value) in data.0.iter().filter(|(key, _)| !when(key)) {
        change.plain(key, value.to_value());
    }
    let retimed = data.0.iter().any(|(key, _)| when(key));
    if retimed {
        let Some(saved) = saved_event(context, event_id).await? else {
            return Ok(None);
        };
        for key in TIME_FIELDS.iter().chain(&["recurrenceRule"]) {
            change.plain(key, field(&saved, key));
        }
    }
    let mut body = event_body(&change)?;
    if data.get("recurrenceRule").is_some() && !body.contains_key("recurrence") {
        body.insert("recurrence".to_owned(), Value::Null);
    }
    let location = pushed_location(
        context,
        Target::Outlook,
        event_id,
        PushAction::Updated,
        data,
    )
    .await?;
    if let Some(location) = location {
        body.insert("location".to_owned(), json!({ "displayName": location }));
    }
    Ok((!body.is_empty()).then_some(Value::Object(body)))
}

async fn write(
    context: &PushContext,
    method: &str,
    url: String,
    authorization: &(String, String),
    body: &Value,
) -> Result<HttpResponse, String> {
    send(
        context,
        HttpRequest {
            method: method.to_owned(),
            url,
            headers: vec![
                authorization.clone(),
                ("Content-Type".to_owned(), "application/json".to_owned()),
                // The pull reads events under the same kind of id.
                ("Prefer".to_owned(), graph::IMMUTABLE_IDS.to_owned()),
            ],
            body: Some(body.to_string().into_bytes()),
        },
    )
    .await
}

/// The id Graph answered with.
fn accepted(response: &HttpResponse, event_id: &str) -> Result<Value, String> {
    if !(200..300).contains(&response.status) {
        return Err(format!(
            "Outlook refused event {event_id}: {}: {}",
            response.status,
            String::from_utf8_lossy(&response.body)
        ));
    }
    let event: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    Ok(event["id"].clone())
}

/// The event as Graph wants it, without its location ([`pushed_location`]).
fn event_body(data: &Ordered) -> Result<Map<String, Value>, String> {
    let mut out = Map::new();
    if let Value::String(title) = field(data, "title") {
        out.insert("subject".to_owned(), json!(title));
    }
    // What was cleared goes too, or the next pull would bring it back.
    if data.get("description").is_some() {
        let description = field(data, "description");
        out.insert(
            "body".to_owned(),
            json!({
                "contentType": "text",
                "content": description.as_str().unwrap_or_default(),
            }),
        );
    }
    if data.get("status").is_some() {
        let tentative = field(data, "status") == json!("tentative");
        let show_as = if tentative { "tentative" } else { "busy" };
        out.insert("showAs".to_owned(), json!(show_as));
    }
    let start = field(data, "startTime");
    if !truthy(&start) {
        return Ok(out);
    }
    let start = instant(start.as_str().unwrap_or_default())?;
    let end = field(data, "endTime");
    let end = truthy(&end)
        .then(|| instant(end.as_str().unwrap_or_default()))
        .transpose()?;
    // A zone Exchange has no name for goes as UTC.
    let zone = field(data, "timezone");
    let (zone, zone_name) = zone
        .as_str()
        .and_then(|name| Some((time_zone(name)?, graph::windows_zone(name)?)))
        .unwrap_or((jiff::tz::TimeZone::UTC, "UTC"));
    let all_day = field(data, "allDay") == Value::Bool(true);
    let (from, to) = if all_day {
        let own = field(data, "timezone");
        let (first, after) = all_day_span(start, end, own.as_str())?;
        let midnight = jiff::civil::Time::midnight();
        (first.to_datetime(midnight), after.to_datetime(midnight))
    } else {
        (clock(start, &zone)?, clock(end.unwrap_or(start), &zone)?)
    };
    let time = |at: jiff::civil::DateTime| {
        json!({
            "dateTime": at.strftime("%Y-%m-%dT%H:%M:%S").to_string(),
            "timeZone": zone_name,
        })
    };
    out.insert("isAllDay".to_owned(), json!(all_day));
    out.insert("start".to_owned(), time(from));
    out.insert("end".to_owned(), time(to));
    if let Some(rule) = field(data, "recurrenceRule")
        .as_str()
        .filter(|r| !r.is_empty())
    {
        if let Some(recurrence) = graph::recurrence(rule, from.date()) {
            out.insert("recurrence".to_owned(), recurrence);
        } else {
            tracing::warn!("[OutboundCalSync] Outlook can't repeat an event by {rule}");
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(fields: &Value) -> Value {
        let mut data = Ordered::default();
        for (key, value) in fields.as_object().expect("fields") {
            data.plain(key, value.clone());
        }
        Value::Object(event_body(&data).expect("body"))
    }

    #[test]
    fn times_go_on_the_events_own_clock() {
        assert_eq!(
            body(&json!({
                "title": "Demo", "description": "One\nTwo", "status": "confirmed",
                "startTime": "2026-07-01T08:00:00.000Z", "endTime": "2026-07-01T09:00:00.000Z",
                "timezone": "Europe/Amsterdam", "allDay": false,
                "attendees": [{ "email": "bob@x.eu" }],
                "recurrenceRule": "RRULE:FREQ=WEEKLY;COUNT=3",
            })),
            json!({
                "subject": "Demo",
                "body": { "contentType": "text", "content": "One\nTwo" },
                "showAs": "busy",
                "isAllDay": false,
                "start": { "dateTime": "2026-07-01T10:00:00", "timeZone": "W. Europe Standard Time" },
                "end": { "dateTime": "2026-07-01T11:00:00", "timeZone": "W. Europe Standard Time" },
                "recurrence": {
                    "pattern": {
                        "type": "weekly", "interval": 1, "daysOfWeek": ["wednesday"],
                        "firstDayOfWeek": "monday",
                    },
                    "range": {
                        "type": "numbered", "startDate": "2026-07-01", "numberOfOccurrences": 3,
                    },
                },
            })
        );
    }

    #[test]
    fn cleared_values_go_too() {
        assert_eq!(
            body(&json!({ "description": null, "status": "confirmed" })),
            json!({ "body": { "contentType": "text", "content": "" }, "showAs": "busy" })
        );
        assert_eq!(
            body(&json!({ "title": "Demo" })),
            json!({ "subject": "Demo" })
        );
    }

    #[test]
    fn all_day_events_end_at_the_next_midnight() {
        let sent = body(&json!({
            "startTime": "2026-06-30T22:00:00.000Z", "endTime": "2026-07-01T21:59:59.999Z",
            "timezone": "Europe/Amsterdam", "allDay": true,
        }));
        assert_eq!(sent["isAllDay"], json!(true));
        assert_eq!(sent["start"]["dateTime"], json!("2026-07-01T00:00:00"));
        assert_eq!(sent["end"]["dateTime"], json!("2026-07-02T00:00:00"));
    }

    #[test]
    fn an_unknown_zone_goes_as_utc() {
        let sent = body(&json!({
            "startTime": "2026-07-01T08:00:00.000Z", "timezone": "Antarctica/Troll",
        }));
        assert_eq!(
            sent["start"],
            json!({ "dateTime": "2026-07-01T08:00:00", "timeZone": "UTC" })
        );
        assert_eq!(sent["end"], sent["start"]);
    }

    /// Graph: an id for a new event, 404 for a change of `gone`.
    #[derive(Default)]
    struct Graph(std::sync::Mutex<Vec<(String, String, Value)>>);

    impl super::super::GoogleHttp for Graph {
        fn send(
            &self,
            request: HttpRequest,
        ) -> weldsuite_ports::BoxFuture<'_, Result<HttpResponse, String>> {
            Box::pin(async move {
                let path = request.url.replace(graph::API_BASE, "");
                let body = request.body.map_or(Value::Null, |body| {
                    serde_json::from_slice(&body).unwrap_or_default()
                });
                let status = if request.method == "PATCH" && path.ends_with("/gone") {
                    404
                } else {
                    200
                };
                self.0
                    .lock()
                    .expect("requests")
                    .push((request.method, path, body));
                Ok(HttpResponse {
                    status,
                    body: br#"{"id":"new/1"}"#.to_vec(),
                })
            })
        }
    }

    /// Runs when `WELDSUITE_TEST_TENANT_URL` is set, on rows of its own.
    #[tokio::test]
    #[allow(
        clippy::disallowed_methods,
        reason = "test fixtures are written in SQL"
    )]
    async fn changes_reach_outlook() {
        const CLEAN: [&str; 2] = [
            "delete from integration_entity_mappings where connection_id = 'intc_push_outlook'",
            "delete from calendar_events where id = 'evt_push_outlook'",
        ];
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 1).expect("tenant database");
        let run = async |sql: &'static str| {
            sqlx::query(sql).execute(&db).await.expect("fixture");
        };
        for sql in CLEAN {
            run(sql).await;
        }
        run(
            "insert into calendar_events (id, title, type, start_time, end_time, status, \
               calendar_id, organizer_id, meeting_url, timezone) \
             values ('evt_push_outlook', 'Demo', 'event', '2030-03-01 10:00:00', \
               '2030-03-01 11:00:00', 'confirmed', 'cal_x', 'user_x', \
               'https://meet.weldsuite.eu/ws_1/a', 'Europe/Amsterdam')",
        )
        .await;
        let outlook = std::sync::Arc::new(Graph::default());
        let context = PushContext {
            db: db.clone(),
            http: Some(outlook.clone()),
            google: super::super::OAuthClient::default(),
            microsoft: super::super::OAuthClient::default(),
        };
        let connection =
            json!({ "id": "intc_push_outlook", "oauthTokens": { "accessToken": "token" } });
        let push = async |action: PushAction, key: &str, value: Value| {
            let mut data = Ordered::default();
            data.plain(key, value);
            push_to_connection(&context, &connection, "evt_push_outlook", action, &data)
                .await
                .expect("pushed");
        };

        // Not in Outlook yet: the update makes the whole event.
        push(PushAction::Updated, "title", json!("Demo")).await;
        push(PushAction::Updated, "title", json!("Demo 2")).await;
        // Guests stay out of Outlook: nothing to send.
        push(
            PushAction::Updated,
            "attendees",
            json!([{ "email": "bob@x.eu" }]),
        )
        .await;
        push(
            PushAction::Updated,
            "endTime",
            json!("2030-03-01T11:00:00.000Z"),
        )
        .await;
        run(
            "update integration_entity_mappings set external_entity_id = 'gone' \
             where connection_id = 'intc_push_outlook'",
        )
        .await;
        push(PushAction::Updated, "title", json!("Demo 3")).await;
        push(PushAction::Updated, "status", json!("cancelled")).await;
        for sql in CLEAN {
            run(sql).await;
        }

        let requests = outlook.0.lock().expect("requests").clone();
        let lines: Vec<String> = requests
            .iter()
            .map(|(method, path, _)| format!("{method} {path}"))
            .collect();
        assert_eq!(
            lines,
            [
                "POST /me/events",
                "PATCH /me/events/new%2F1",
                "PATCH /me/events/new%2F1",
                "PATCH /me/events/gone",
                "POST /me/events",
                "DELETE /me/events/new%2F1",
            ]
        );
        assert_eq!(
            requests[0].2["location"],
            json!({ "displayName": "https://meet.weldsuite.eu/ws_1/a" })
        );
        assert_eq!(requests[1].2, json!({ "subject": "Demo 2" }));
        assert_eq!(
            requests[2].2["start"],
            json!({ "dateTime": "2030-03-01T11:00:00", "timeZone": "W. Europe Standard Time" })
        );
    }
}
