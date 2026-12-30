//! Microsoft 365's calendar (Outlook) as a sync adapter: the events of the
//! person's default calendar over Microsoft Graph.
//!
//! Every sync reads the whole window (thirty days back, a year ahead) from
//! `calendarView`, which gives each occurrence of a series as an event of its
//! own with all its fields. Graph's change tracking (`calendarView/delta`)
//! would read less, but keeps the window it started with and doesn't promise
//! the fields of an occurrence. An event that no longer shows up is looked up
//! by its id before anything is removed ([`find`]): it may only have moved
//! out of the window.

use serde_json::{Map, Value, json};
use weldsuite_core_domain::js::Js;
use weldsuite_msgraph as graph;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

use super::adapters::{ExternalEntity, FetchError, Page, form, json_of, send};
use super::mapper::truthy;
use super::{Record, iso_of_millis, now_iso, now_millis};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const DAYS_BACK: i64 = 30;
const DAYS_AHEAD: i64 = 365;
const PAGE_SIZE: &str = "250";
/// What [`map_event`] reads.
const FIELDS: &str = "id,subject,body,location,start,end,isAllDay,isCancelled,showAs,attendees,\
                      organizer,onlineMeeting,onlineMeetingUrl,originalStartTimeZone,\
                      seriesMasterId,type";

/// The start of the window a sync reads, in milliseconds.
pub(crate) fn window_start() -> i64 {
    now_millis() - DAYS_BACK * DAY_MS
}

/// The end of the window a sync reads, in milliseconds.
pub(crate) fn window_end() -> i64 {
    now_millis() + DAYS_AHEAD * DAY_MS
}

fn get(url: String, token: &str) -> HttpRequest {
    HttpRequest::empty("GET", url)
        .header("Authorization", format!("Bearer {token}"))
        .header(
            "Prefer",
            format!("{}, {}", graph::IMMUTABLE_IDS, graph::TEXT_BODIES),
        )
}

/// One page of the window; `cursor` is the address Graph gave for it.
pub(super) async fn fetch(
    http: Option<&OutboundHttp>,
    token: &str,
    cursor: Option<&str>,
) -> Result<Page, FetchError> {
    let url = match cursor {
        // The token goes with the request: only to Graph.
        Some(next) if graph::is_graph_url(next) => next.to_owned(),
        Some(_) => return Err("Unexpected next page from Microsoft".to_owned().into()),
        None => {
            let (from, to) = (iso_of_millis(window_start()), iso_of_millis(window_end()));
            let query = form(&[
                ("startDateTime", &from),
                ("endDateTime", &to),
                ("$top", PAGE_SIZE),
                ("$select", FIELDS),
            ]);
            let query = String::from_utf8(query).unwrap_or_default();
            format!("{}/me/calendarView?{query}", graph::API_BASE)
        }
    };
    let response = send(http, get(url, token)).await?;
    if !response.ok() {
        return Err(failure(&response).into());
    }
    let page = json_of(&response)?;
    let entities = match page.get("value") {
        Some(Js::Array(items)) => items.iter().filter_map(entity).collect(),
        _ => Vec::new(),
    };
    let next_cursor = page
        .get("@odata.nextLink")
        .map(Js::to_value)
        .and_then(|next| next.as_str().map(str::to_owned))
        .filter(|next| !next.is_empty());
    Ok(Page {
        entities,
        has_more: next_cursor.is_some(),
        next_cursor,
        sync_token: None,
    })
}

/// One event by its id; `None` when it is gone.
pub(super) async fn find(
    http: Option<&OutboundHttp>,
    token: &str,
    id: &str,
) -> Result<Option<ExternalEntity>, String> {
    let url = format!(
        "{}/me/events/{}?$select={FIELDS}",
        graph::API_BASE,
        graph::path_segment(id)
    );
    let response = send(http, get(url, token)).await?;
    if matches!(response.status, 404 | 410) {
        return Ok(None);
    }
    if !response.ok() {
        return Err(failure(&response));
    }
    entity(&json_of(&response)?)
        .map(Some)
        .ok_or_else(|| "Microsoft answered without an event".to_owned())
}

fn failure(response: &HttpResponse) -> String {
    let code = serde_json::from_slice::<Value>(&response.body)
        .ok()
        .and_then(|body| body["error"]["code"].as_str().map(str::to_owned))
        .unwrap_or_default();
    format!("Microsoft Calendar API error: {} {code}", response.status)
}

fn entity(event: &Js) -> Option<ExternalEntity> {
    let value = event.to_value();
    let id = value["id"].as_str().filter(|id| !id.is_empty())?.to_owned();
    let mut fields = value.as_object().cloned().unwrap_or_default();
    // Changes with every touch, such as a reminder that went off.
    fields.remove("@odata.etag");
    Some(ExternalEntity {
        id,
        data: map_event(&value),
        updated_at: now_iso(),
        raw: Js::from_jsonb(&Value::Object(fields)),
        deleted: false,
    })
}

/// A time of an event, which Graph gives in UTC without saying so in the
/// text (`2026-10-05T08:00:00.0000000`).
fn utc(time: &Value) -> Option<Value> {
    let seconds = time["dateTime"].as_str()?.get(..19)?;
    Some(json!(format!("{seconds}Z")))
}

fn filled(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// The event as `calendar_events` properties.
pub(crate) fn map_event(event: &Value) -> Record {
    let mut record = Record::default();
    let mut put = |key: &str, value: Value| {
        record.values.insert(key.to_owned(), value);
    };
    let text = |value: &Value| filled(value).map_or(Value::Null, |text| json!(text));
    put(
        "title",
        json!(filled(&event["subject"]).unwrap_or("(No title)")),
    );
    put(
        "description",
        filled(&event["body"]["content"])
            .map_or(Value::Null, |body| json!(body.replace("\r\n", "\n"))),
    );
    put("location", text(&event["location"]["displayName"]));
    let status = if event["isCancelled"] == json!(true) {
        "cancelled"
    } else if event["showAs"] == json!("tentative") {
        "tentative"
    } else {
        "confirmed"
    };
    put("status", json!(status));
    let link = filled(&event["onlineMeeting"]["joinUrl"]).or(filled(&event["onlineMeetingUrl"]));
    put("meetingUrl", link.map_or(Value::Null, |link| json!(link)));
    put("allDay", json!(event["isAllDay"] == json!(true)));
    if let Some(zone) = filled(&event["originalStartTimeZone"]).and_then(graph::iana_zone) {
        put("timezone", json!(zone));
    }
    if let Some(series) = filled(&event["seriesMasterId"]) {
        put("recurrenceId", json!(series));
    }
    // An event of WeldCalendar's own goes to Outlook without its guests, so
    // that Outlook doesn't invite them a second time: it comes back without
    // them, and they stay as they are.
    if let Some(guests) = event["attendees"]
        .as_array()
        .filter(|list| !list.is_empty())
    {
        put("attendees", attendees(guests, &event["organizer"]));
    }
    for (property, time) in [("startTime", &event["start"]), ("endTime", &event["end"])] {
        if let Some(at) = utc(time) {
            record.set_date(property, Some(&at));
        }
    }
    record
}

fn attendees(guests: &[Value], organizer: &Value) -> Value {
    let person = |who: &Value| {
        let mut out = Map::new();
        out.insert("email".to_owned(), who["emailAddress"]["address"].clone());
        let name = who["emailAddress"].get("name");
        if truthy(name) {
            out.insert("name".to_owned(), name.cloned().unwrap_or_default());
        }
        out
    };
    let organizer = organizer["emailAddress"]["address"].as_str();
    guests
        .iter()
        .map(|guest| {
            let mut out = person(guest);
            let status = match guest["status"]["response"].as_str() {
                Some("accepted" | "organizer") => "accepted",
                Some("declined") => "declined",
                Some("tentativelyAccepted") => "tentative",
                _ => "needsAction",
            };
            out.insert("status".to_owned(), json!(status));
            let address = guest["emailAddress"]["address"].as_str();
            if address
                .zip(organizer)
                .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b))
            {
                out.insert("role".to_owned(), json!("organizer"));
            }
            Value::Object(out)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_map_to_calendar_rows() {
        let record = map_event(&json!({
            "id": "e1",
            "subject": "Demo",
            "body": { "contentType": "text", "content": "One\r\nTwo\r\n" },
            "location": { "displayName": "" },
            "start": { "dateTime": "2026-10-05T08:00:00.0000000", "timeZone": "UTC" },
            "end": { "dateTime": "2026-10-05T09:30:00.0000000", "timeZone": "UTC" },
            "isAllDay": false, "isCancelled": false, "showAs": "busy",
            "originalStartTimeZone": "W. Europe Standard Time",
            "seriesMasterId": "m1",
            "onlineMeeting": { "joinUrl": "https://teams.microsoft.com/l/meetup-join/1" },
            "organizer": { "emailAddress": { "address": "Ada@x.eu" } },
            "attendees": [
                { "emailAddress": { "address": "ada@x.eu", "name": "Ada" }, "status": { "response": "organizer" } },
                { "emailAddress": { "address": "bob@x.eu" }, "status": { "response": "none" } },
            ],
        }));
        assert_eq!(
            Value::Object(record.values),
            json!({
                "title": "Demo", "description": "One\nTwo", "location": null,
                "status": "confirmed", "allDay": false, "timezone": "Europe/Berlin",
                "meetingUrl": "https://teams.microsoft.com/l/meetup-join/1",
                "recurrenceId": "m1",
                "startTime": "2026-10-05T08:00:00.000Z", "endTime": "2026-10-05T09:30:00.000Z",
                "attendees": [
                    { "email": "ada@x.eu", "name": "Ada", "status": "accepted", "role": "organizer" },
                    { "email": "bob@x.eu", "status": "needsAction" },
                ],
            })
        );
        assert_eq!(record.dates, vec!["startTime", "endTime"]);
    }

    #[test]
    fn a_bare_event_leaves_guests_and_zone_alone() {
        let record = map_event(&json!({
            "id": "e2", "subject": null, "isAllDay": true, "isCancelled": true, "attendees": [],
            "originalStartTimeZone": "tzone://Microsoft/Custom",
            "start": { "dateTime": "2026-10-05T00:00:00.0000000", "timeZone": "UTC" },
        }));
        assert_eq!(record.values["title"], json!("(No title)"));
        assert_eq!(record.values["status"], json!("cancelled"));
        assert_eq!(record.values["allDay"], json!(true));
        for key in ["attendees", "timezone", "recurrenceId"] {
            assert!(!record.values.contains_key(key), "{key}");
        }
    }
}
