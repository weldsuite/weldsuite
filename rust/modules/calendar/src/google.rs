//! Google Calendar outbound sync (`lib/integrations/sync/outbound-calendar-sync.ts`
//! and the push half of `adapters/google-calendar.ts`): after every event
//! change, each active `google_calendar` connection of the workspace gets the
//! create, update or delete, and the event ↔ Google id mapping is kept in
//! `integration_entity_mappings`. Best effort throughout: nothing here fails
//! the request.
//!
//! Google is a third-party API outside the EU: the HTTP goes through the
//! [`GoogleHttp`] port, which conformance mode routes into the test's
//! `fetch` stub.
//!
//! Outlook (`microsoft_calendar` connections) goes the same way, with what
//! Microsoft wants of an event in [`outlook`].

use std::sync::Arc;

use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Query};
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_ports::BoxFuture;
use weldsuite_schema::tenant::{
    calendar_events, integration_connections as connections,
    integration_entity_mappings as mappings,
};

use crate::access::row_json;
use crate::js::{Ordered, OrderedValue, iso, now_ms, parse_date, time_zone, truthy};
use crate::{CalendarState, Caller, now, text};

mod outlook;

const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const CALENDAR_API_BASE: &str = "https://www.googleapis.com/calendar/v3";

/// One HTTP request to Google.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

/// Google's answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Sends a request; `Err` is a connection-level failure (`fetch` throwing).
pub trait GoogleHttp: Send + Sync {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, String>>;
}

/// The transport a request uses in place of the app's (conformance mode).
#[derive(Clone)]
pub struct CalendarHttp(pub Arc<dyn GoogleHttp>);

impl std::fmt::Debug for CalendarHttp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CalendarHttp")
    }
}

/// [`GoogleHttp`] over reqwest.
#[derive(Debug, Clone, Default)]
pub struct ReqwestGoogle {
    client: reqwest::Client,
}

impl GoogleHttp for ReqwestGoogle {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, String>> {
        Box::pin(async move {
            let method = reqwest::Method::from_bytes(request.method.as_bytes())
                .map_err(|error| error.to_string())?;
            let mut outgoing = self.client.request(method, &request.url);
            for (name, value) in &request.headers {
                outgoing = outgoing.header(name.as_str(), value.as_str());
            }
            if let Some(body) = request.body {
                outgoing = outgoing.body(body);
            }
            let response = outgoing.send().await.map_err(|error| error.to_string())?;
            let status = response.status().as_u16();
            let body = response
                .bytes()
                .await
                .map_err(|error| error.to_string())?
                .to_vec();
            Ok(HttpResponse { status, body })
        })
    }
}

/// What happened to the event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PushAction {
    Created,
    Updated,
    Deleted,
}

/// A calendar provider events are pushed to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Target {
    Google,
    Outlook,
}

impl Target {
    /// Its `integration_connections.provider`.
    fn provider(self) -> &'static str {
        match self {
            Self::Google => "google_calendar",
            Self::Outlook => "microsoft_calendar",
        }
    }

    fn service(self) -> weldsuite_outside_eu::ServiceId {
        match self {
            Self::Google => weldsuite_outside_eu::ServiceId::Google,
            Self::Outlook => weldsuite_outside_eu::ServiceId::Microsoft,
        }
    }

    /// A video link the provider made itself, which its event already
    /// carries.
    fn is_own_link(self, url: &str) -> bool {
        match self {
            Self::Google => is_google_meet(url),
            Self::Outlook => weldsuite_msgraph::is_teams_link(url),
        }
    }
}

/// The install's OAuth client at a provider.
#[derive(Clone, Default)]
struct OAuthClient {
    id: Option<String>,
    secret: Option<String>,
}

/// What a push needs outside the request.
#[derive(Clone)]
struct PushContext {
    db: PgPool,
    http: Option<Arc<dyn GoogleHttp>>,
    google: OAuthClient,
    microsoft: OAuthClient,
}

impl PushContext {
    fn of(state: &CalendarState, caller: &Caller) -> Self {
        Self {
            db: caller.db.clone(),
            http: caller.google(state),
            google: OAuthClient {
                id: caller.env(state, "GOOGLE_CALENDAR_CLIENT_ID"),
                secret: caller.env(state, "GOOGLE_CALENDAR_CLIENT_SECRET"),
            },
            microsoft: OAuthClient {
                id: caller.env(state, "MICROSOFT_CLIENT_ID"),
                secret: caller.env(state, "MICROSOFT_CLIENT_SECRET"),
            },
        }
    }

    /// For a guest of the booking portal, who is no [`Caller`].
    fn of_public(state: &CalendarState, db: &PgPool) -> Self {
        Self {
            db: db.clone(),
            http: state.google.clone(),
            google: OAuthClient {
                id: state.env.get("GOOGLE_CALENDAR_CLIENT_ID").cloned(),
                secret: state.env.get("GOOGLE_CALENDAR_CLIENT_SECRET").cloned(),
            },
            microsoft: OAuthClient {
                id: state.env.get("MICROSOFT_CLIENT_ID").cloned(),
                secret: state.env.get("MICROSOFT_CLIENT_SECRET").cloned(),
            },
        }
    }
}

/// `c.executionCtx.waitUntil(pushCalendarEventToGoogle(db, id, action, data, env))`.
pub(crate) fn queue_push(
    state: &CalendarState,
    caller: &Caller,
    event_id: &str,
    action: PushAction,
    data: Ordered,
) {
    let context = PushContext::of(state, caller);
    let event_id = event_id.to_owned();
    state.events.tracker().spawn(async move {
        push_event(&context, &event_id, action, &data).await;
    });
}

/// [`queue_push`] for the event of a public booking, whose organizer is the
/// page's host. What is sent is the event as saved: all of a new one, the
/// times of a moved one.
pub(crate) fn queue_booking_push(
    state: &CalendarState,
    db: &PgPool,
    event_id: &str,
    action: PushAction,
) {
    let context = PushContext::of_public(state, db);
    let event_id = event_id.to_owned();
    state.events.tracker().spawn(async move {
        push_booking(&context, &event_id, action).await;
    });
}

async fn push_booking(context: &PushContext, event_id: &str, action: PushAction) {
    let data = if action == PushAction::Deleted {
        let mut data = Ordered::default();
        data.plain("id", json!(event_id));
        data
    } else {
        let mut data = match saved_event(context, event_id).await {
            Ok(Some(data)) => data,
            // Cancelled in the meantime.
            Ok(None) => return,
            Err(error) => {
                tracing::error!(error, "[OutboundCalSync] Failed to read event {event_id}");
                return;
            }
        };
        if action == PushAction::Updated {
            data.0.retain(|(key, _)| {
                matches!(key.as_str(), "id" | "startTime" | "endTime" | "timezone")
            });
        }
        data
    };
    push_event(context, event_id, action, &data).await;
}

/// Every deleted event of a calendar, one after the other (`pushDeletesToGoogle`).
pub(crate) fn queue_deletes(state: &CalendarState, caller: &Caller, event_ids: Vec<String>) {
    let context = PushContext::of(state, caller);
    state.events.tracker().spawn(async move {
        for id in event_ids {
            let mut data = Ordered::default();
            data.plain("id", Value::String(id.clone()));
            push_event(&context, &id, PushAction::Deleted, &data).await;
        }
    });
}

/// `pushCalendarEventToGoogle`: the active connections the event's organizer
/// made, each on its own. A colleague's Google calendar gets no one else's
/// event.
///
/// Colleagues may still have a copy from when every connection was pushed to:
/// it goes when the event is deleted or cancelled. Not sooner, as their sync
/// would take the missing copy for a deletion of the event itself.
async fn push_event(context: &PushContext, event_id: &str, action: PushAction, data: &Ordered) {
    for target in [Target::Google, Target::Outlook] {
        push_to_target(context, target, event_id, action, data).await;
    }
}

async fn push_to_target(
    context: &PushContext,
    target: Target,
    event_id: &str,
    action: PushAction,
    data: &Ordered,
) {
    // ADR OPS-026: nothing goes to a provider while the workspace has it off.
    if !weldsuite_outside_eu::allowed(
        &context.db,
        target.service(),
        &format!("calendar {} push {event_id}", target.provider()),
    )
    .await
    {
        return;
    }
    let connections: Result<Vec<Value>, DbErr> = async {
        connections::Entity::find()
            .filter(connections::Column::Provider.eq(target.provider()))
            .filter(connections::Column::Status.eq("active"))
            .filter(connections::Column::DeletedAt.is_null())
            .all(&orm(&context.db))
            .await?
            .into_iter()
            .map(row_json)
            .collect()
    }
    .await;
    let connections = match connections {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(%error, "[OutboundCalSync] Failed to push event {event_id}");
            return;
        }
    };
    if connections.is_empty() {
        return;
    }
    let organizer = match organizer_of(context, event_id).await {
        Ok(organizer) => organizer,
        Err(error) => {
            tracing::error!(%error, "[OutboundCalSync] Failed to push event {event_id}");
            return;
        }
    };
    let over = action == PushAction::Deleted || field(data, "status").as_str() == Some("cancelled");
    for connection in connections {
        let own = organizer
            .as_deref()
            .is_some_and(|organizer| organizer == text(&connection, "connectedBy"));
        let action = match (own, over) {
            (true, _) => action,
            (false, true) => PushAction::Deleted,
            (false, false) => continue,
        };
        let pushed = match target {
            Target::Google => {
                push_to_connection(context, &connection, event_id, action, data).await
            }
            Target::Outlook => {
                outlook::push_to_connection(context, &connection, event_id, action, data).await
            }
        };
        if let Err(error) = pushed {
            tracing::error!(
                error,
                "[OutboundCalSync] Error for connection {}",
                text(&connection, "id")
            );
        }
    }
}

/// Whose event it is, deleted or not.
async fn organizer_of(context: &PushContext, event_id: &str) -> Result<Option<String>, DbErr> {
    let organizer: Option<String> = calendar_events::Entity::find_by_id(event_id.to_owned())
        .select_only()
        .column(calendar_events::Column::OrganizerId)
        .into_tuple()
        .one(&orm(&context.db))
        .await?;
    Ok(organizer.filter(|id| !id.is_empty()))
}

async fn send(context: &PushContext, request: HttpRequest) -> Result<HttpResponse, String> {
    let Some(http) = &context.http else {
        return Err("no outbound HTTP transport".to_owned());
    };
    http.send(request).await
}

fn db_error(error: &DbErr) -> String {
    error.to_string()
}

/// A usable access token, refreshed and stored when expired
/// (`resolveAccessToken`); `None` when the connection can't be used.
async fn access_token(
    context: &PushContext,
    target: Target,
    connection: &Value,
) -> Result<Option<String>, String> {
    let (client, token_url, label) = match target {
        Target::Google => (&context.google, TOKEN_URL, "Google"),
        Target::Outlook => (
            &context.microsoft,
            weldsuite_msgraph::TOKEN_URL,
            "Microsoft",
        ),
    };
    let tokens = &connection["oauthTokens"];
    let Some(access) = tokens["accessToken"].as_str().filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    let expired = tokens["expiresAt"]
        .as_str()
        .filter(|e| !e.is_empty())
        .and_then(parse_date)
        .is_some_and(|at| at < now_ms());
    if !expired {
        return Ok(Some(access.to_owned()));
    }
    let refresh = tokens["refreshToken"].as_str().filter(|t| !t.is_empty());
    let (Some(refresh), Some(client_id), Some(secret)) = (
        refresh,
        client.id.as_deref().filter(|c| !c.is_empty()),
        client.secret.as_deref().filter(|s| !s.is_empty()),
    ) else {
        return Ok(None);
    };
    let body: String = form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("client_secret", secret)
        .append_pair("refresh_token", refresh)
        .append_pair("grant_type", "refresh_token")
        .finish();
    let response = send(
        context,
        HttpRequest {
            method: "POST".to_owned(),
            url: token_url.to_owned(),
            headers: vec![(
                "Content-Type".to_owned(),
                "application/x-www-form-urlencoded".to_owned(),
            )],
            body: Some(body.into_bytes()),
        },
    )
    .await?;
    if !(200..300).contains(&response.status) {
        return Err(format!(
            "{label} token refresh failed: {} {}",
            response.status,
            String::from_utf8_lossy(&response.body)
        ));
    }
    let data: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    let mut tokens = Map::new();
    if !data["access_token"].is_null() {
        tokens.insert("accessToken".to_owned(), data["access_token"].clone());
    }
    // Microsoft gives a new refresh token with every use; Google keeps its own.
    let refresh = data["refresh_token"]
        .as_str()
        .filter(|t| target == Target::Outlook && !t.is_empty())
        .unwrap_or(refresh);
    tokens.insert("refreshToken".to_owned(), json!(refresh));
    if let Some(seconds) = data["expires_in"].as_f64().filter(|s| *s != 0.0) {
        #[allow(clippy::cast_possible_truncation)]
        let at = now_ms() + (seconds * 1000.0) as i64;
        tokens.insert("expiresAt".to_owned(), Value::String(iso(at)));
    }
    let token_type = data["token_type"]
        .as_str()
        .filter(|t| !t.is_empty())
        .unwrap_or("Bearer");
    tokens.insert("tokenType".to_owned(), json!(token_type));
    connections::Entity::update_many()
        .col_expr(
            connections::Column::OauthTokens,
            Expr::value(Value::Object(tokens)),
        )
        .col_expr(connections::Column::UpdatedAt, Expr::value(now()))
        .filter(connections::Column::Id.eq(text(connection, "id")))
        .exec(&orm(&context.db))
        .await
        .map_err(|e| db_error(&e))?;
    Ok(data["access_token"].as_str().map(str::to_owned))
}

/// The connection's mapping of an event to the provider's.
async fn mapping_of(
    context: &PushContext,
    connection_id: &str,
    event_id: &str,
) -> Result<Option<Value>, String> {
    mappings::Entity::find()
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::InternalEntityType.eq("calendar_event"))
        .filter(mappings::Column::InternalEntityId.eq(event_id))
        .one(&orm(&context.db))
        .await
        .and_then(|row| row.map(row_json).transpose())
        .map_err(|e| db_error(&e))
}

/// `pushToConnection`: `Err` is what TypeScript throws (logged per connection).
async fn push_to_connection(
    context: &PushContext,
    connection: &Value,
    event_id: &str,
    action: PushAction,
    data: &Ordered,
) -> Result<(), String> {
    let Some(token) = access_token(context, Target::Google, connection).await? else {
        return Ok(());
    };
    let connection_id = text(connection, "id");
    let mapping = mapping_of(context, connection_id, event_id).await?;
    let authorization = ("Authorization".to_owned(), format!("Bearer {token}"));

    if action == PushAction::Deleted {
        return match &mapping {
            Some(mapping) => {
                let url = format!(
                    "{CALENDAR_API_BASE}/calendars/primary/events/{}",
                    text(mapping, "externalEntityId")
                );
                delete_mapped(context, mapping, url, authorization).await
            }
            None => Ok(()),
        };
    }

    // An update carries only what changed, which makes no event of its own:
    // one Google doesn't have yet (made before its organizer connected) goes
    // whole.
    let whole;
    let (action, data) = if mapping.is_none() && action == PushAction::Updated {
        let Some(saved) = saved_event(context, event_id).await? else {
            return Ok(());
        };
        whole = saved;
        (PushAction::Created, &whole)
    } else {
        (action, data)
    };

    let external_id = mapping
        .as_ref()
        .map(|m| text(m, "externalEntityId").to_owned());
    let mut body = match with_saved_times(context, event_id, action, data).await? {
        Some(complete) => map_to_google(&complete)?,
        None => map_to_google(data)?,
    };
    if action == PushAction::Updated && data.get("allDay").is_some() {
        clear_other_time(&mut body);
    }
    if let Some(location) = pushed_location(context, Target::Google, event_id, action, data).await?
    {
        body["location"] = Value::String(location);
    }
    let (method, url) = match &external_id {
        Some(id) if !id.is_empty() => (
            "PATCH",
            format!("{CALENDAR_API_BASE}/calendars/primary/events/{id}"),
        ),
        _ => (
            "POST",
            format!("{CALENDAR_API_BASE}/calendars/primary/events"),
        ),
    };
    let response = send(
        context,
        HttpRequest {
            method: method.to_owned(),
            url,
            headers: vec![
                authorization,
                ("Content-Type".to_owned(), "application/json".to_owned()),
            ],
            body: Some(body.to_string().into_bytes()),
        },
    )
    .await?;
    if !(200..300).contains(&response.status) {
        let error = format!(
            "{}: {}",
            response.status,
            String::from_utf8_lossy(&response.body)
        );
        tracing::error!("[OutboundCalSync] Push failed for event {event_id}: {error}");
        // A read-only token: ask for a reconnect.
        if error.starts_with("403") {
            mark_write_access_denied(context, connection_id).await?;
        }
        return Ok(());
    }
    let result: Value =
        serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    let checksum = checksum(&data.stringify());
    upsert_mapping(
        context,
        connection_id,
        event_id,
        mapping.as_ref(),
        &result["id"],
        &checksum,
    )
    .await
}

/// Delete the provider's event of a mapping, at `url`; one that is gone
/// already is fine.
async fn delete_mapped(
    context: &PushContext,
    mapping: &Value,
    url: String,
    authorization: (String, String),
) -> Result<(), String> {
    let response = send(
        context,
        HttpRequest {
            method: "DELETE".to_owned(),
            url,
            headers: vec![authorization],
            body: None,
        },
    )
    .await?;
    let ok = (200..300).contains(&response.status) || matches!(response.status, 404 | 410);
    if ok {
        mappings::Entity::update_many()
            .col_expr(mappings::Column::UpdatedAt, Expr::value(now()))
            .filter(mappings::Column::Id.eq(text(mapping, "id")))
            .exec(&orm(&context.db))
            .await
            .map_err(|e| db_error(&e))?;
    }
    Ok(())
}

/// The saved event as a new Google event is made from it; `None` when it is
/// gone or cancelled.
async fn saved_event(context: &PushContext, event_id: &str) -> Result<Option<Ordered>, String> {
    let row = calendar_events::Entity::find_by_id(event_id.to_owned())
        .filter(calendar_events::Column::DeletedAt.is_null())
        .filter(calendar_events::Column::Status.ne("cancelled"))
        .one(&orm(&context.db))
        .await
        .and_then(|row| row.map(row_json).transpose())
        .map_err(|e| db_error(&e))?;
    Ok(row.map(|row| event_data(&row)))
}

/// What a push reads of an event's row.
fn event_data(row: &Value) -> Ordered {
    let mut data = Ordered::default();
    for key in [
        "id",
        "title",
        "description",
        "startTime",
        "endTime",
        "allDay",
        "timezone",
        "location",
        "meetingUrl",
        "status",
        "attendees",
        "recurrenceRule",
    ] {
        data.plain(key, row[key].clone());
    }
    data
}

/// SHA-256 of `JSON.stringify(data)`, in hex (`computeChecksum`).
fn checksum(json: &str) -> String {
    hex::encode(aws_lc_rs::digest::digest(
        &aws_lc_rs::digest::SHA256,
        json.as_bytes(),
    ))
}

async fn mark_write_access_denied(
    context: &PushContext,
    connection_id: &str,
) -> Result<(), String> {
    let now = now();
    connections::Entity::update_many()
        .col_expr(connections::Column::Status, Expr::value("error"))
        .col_expr(
            connections::Column::LastError,
            Expr::value("Write access denied. Please reconnect Google Calendar."),
        )
        .col_expr(connections::Column::LastErrorAt, Expr::value(now))
        .col_expr(connections::Column::UpdatedAt, Expr::value(now))
        .filter(connections::Column::Id.eq(connection_id))
        .exec(&orm(&context.db))
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

async fn upsert_mapping(
    context: &PushContext,
    connection_id: &str,
    event_id: &str,
    mapping: Option<&Value>,
    external_id: &Value,
    checksum: &str,
) -> Result<(), String> {
    let now = now();
    let external = external_id.as_str();
    let db = orm(&context.db);
    if let Some(mapping) = mapping {
        // `externalEntityId: result.id ?? mapping.externalEntityId`.
        let mut update = mappings::Entity::update_many();
        if let Some(external) = external {
            update = update.col_expr(
                mappings::Column::ExternalEntityId,
                Expr::value(external.to_owned()),
            );
        }
        update
            .col_expr(
                mappings::Column::SyncChecksum,
                Expr::value(checksum.to_owned()),
            )
            .col_expr(mappings::Column::LastSyncedAt, Expr::value(now))
            .col_expr(mappings::Column::UpdatedAt, Expr::value(now))
            .filter(mappings::Column::Id.eq(text(mapping, "id")))
            .exec(&db)
            .await
            .map_err(|e| db_error(&e))?;
        return Ok(());
    }
    // A plain insert, `externalEntityId` as Google answered it: without an
    // `id` the not-null column refuses the row, as it did in TypeScript.
    let mut insert = Query::insert();
    insert
        .into_table(mappings::Entity)
        .columns([
            mappings::Column::Id,
            mappings::Column::ConnectionId,
            mappings::Column::ExternalEntityType,
            mappings::Column::ExternalEntityId,
            mappings::Column::InternalEntityType,
            mappings::Column::InternalEntityId,
            mappings::Column::SyncChecksum,
            mappings::Column::LastSyncedAt,
        ])
        .values([
            Expr::value(generate_id("iem")),
            Expr::value(connection_id.to_owned()),
            Expr::value("calendar_event"),
            Expr::value(external.map(str::to_owned)),
            Expr::value("calendar_event"),
            Expr::value(event_id.to_owned()),
            Expr::value(checksum.to_owned()),
            Expr::value(now),
        ])
        .map_err(|e| e.to_string())?;
    db.execute(&insert).await.map_err(|e| db_error(&e))?;
    Ok(())
}

/// What says when an event is.
const TIME_FIELDS: [&str; 4] = ["startTime", "endTime", "allDay", "timezone"];

/// An update that touches the event's times, with all of them read from the
/// saved event: moving an all-day event sends its new times only, and without
/// `allDay` and the zone Google would get it as an event with a time of day.
/// `None` when there is nothing to add.
async fn with_saved_times(
    context: &PushContext,
    event_id: &str,
    action: PushAction,
    data: &Ordered,
) -> Result<Option<Ordered>, String> {
    if action != PushAction::Updated || TIME_FIELDS.iter().all(|key| data.get(key).is_none()) {
        return Ok(None);
    }
    let Some(saved) = saved_event(context, event_id).await? else {
        return Ok(None);
    };
    let mut complete = Ordered::default();
    for (key, value) in &data.0 {
        if !TIME_FIELDS.contains(&key.as_str()) {
            complete.plain(key, value.to_value());
        }
    }
    for key in TIME_FIELDS {
        complete.plain(key, field(&saved, key));
    }
    Ok(Some(complete))
}

/// Google merges a change into the event it has, and refuses a start or end
/// with both a date and a time: when an event may have changed between the
/// two, the one it no longer has is cleared.
fn clear_other_time(body: &mut Value) {
    for key in ["start", "end"] {
        let Some(at) = body.get_mut(key).and_then(Value::as_object_mut) else {
            continue;
        };
        if at.contains_key("date") {
            at.insert("dateTime".to_owned(), Value::Null);
            at.insert("timeZone".to_owned(), Value::Null);
        } else {
            at.insert("date".to_owned(), Value::Null);
        }
    }
}

fn instant(value: &str) -> Result<i64, String> {
    parse_date(value).ok_or_else(|| "RangeError: Invalid time value".to_owned())
}

/// A Google start/end with a time of day: the instant and the zone
/// (`toGoogleTime`). `Err` for an Invalid Date (`toISOString` throws).
fn google_time(value: &str, zone: Option<&str>) -> Result<Value, String> {
    let mut out = json!({ "dateTime": iso(instant(value)?) });
    if let Some(zone) = zone.filter(|z| !z.is_empty()) {
        out["timeZone"] = json!(zone);
    }
    Ok(out)
}

/// The wall clock `zone` shows at an instant.
fn clock(at: i64, zone: &TimeZone) -> Result<jiff::civil::DateTime, String> {
    let at = jiff::Timestamp::from_millisecond(at).map_err(|error| error.to_string())?;
    Ok(at.to_zoned(zone.clone()).datetime())
}

fn is_midnight(at: jiff::civil::DateTime) -> bool {
    at.time() == jiff::civil::Time::midnight()
}

/// An all-day event's first day, and the day after its last one, as Google
/// counts its end.
///
/// The event is stored as the midnight it starts at and the last moment of its
/// last day, on the clock of its own zone. One that came from Google, or from
/// an app that counts in UTC, has UTC midnights instead, and the day after the
/// last one as its end.
fn all_day_span(
    start: i64,
    end: Option<i64>,
    zone: Option<&str>,
) -> Result<(jiff::civil::Date, jiff::civil::Date), String> {
    let own = zone.and_then(time_zone).unwrap_or(TimeZone::UTC);
    let zone = if !is_midnight(clock(start, &own)?) && is_midnight(clock(start, &TimeZone::UTC)?) {
        TimeZone::UTC
    } else {
        own
    };
    let day_after = |date: jiff::civil::Date| {
        date.tomorrow()
            .map_err(|error: jiff::Error| error.to_string())
    };
    let first = clock(start, &zone)?.date();
    let after = match end {
        Some(end) => {
            let end = clock(end, &zone)?;
            if is_midnight(end) {
                end.date()
            } else {
                day_after(end.date())?
            }
        }
        None => first,
    };
    Ok((first, after.max(day_after(first)?)))
}

fn field(data: &Ordered, key: &str) -> Value {
    data.get(key).map_or(Value::Null, OrderedValue::to_value)
}

/// A link Google made itself, which its event already carries.
fn is_google_meet(url: &str) -> bool {
    let url = url.trim().to_ascii_lowercase();
    ["https://meet.google.com/", "https://hangouts.google.com/"]
        .iter()
        .any(|prefix| url.starts_with(prefix))
}

/// The location of an event with a `WeldMeet` meeting of its own: the name of
/// the app, not a place.
pub(crate) const WELDMEET_LOCATION: &str = "WeldMeet";

/// The location a provider shows for an event: the place, else the video
/// link. Google's and Microsoft's APIs take no conference link that isn't
/// their own, so without this the event there has no way to join. The pull (`WeldConnect`'s
/// `crm/engine.rs`, `keep_own_link`) knows the link when it comes back.
fn shown_location(
    target: Target,
    location: Option<&str>,
    meeting_url: Option<&str>,
) -> Option<String> {
    let filled = |value: Option<&str>| {
        value
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    };
    let link = filled(meeting_url).filter(|url| !target.is_own_link(url));
    match filled(location) {
        Some(place) if place != WELDMEET_LOCATION => Some(place),
        place => link.or(place),
    }
}

/// The location to push, when the change touches it or the video link: read
/// from the saved event, as an update carries only the fields that changed.
/// Empty clears it in Google.
async fn pushed_location(
    context: &PushContext,
    target: Target,
    event_id: &str,
    action: PushAction,
    data: &Ordered,
) -> Result<Option<String>, String> {
    if data.get("location").is_none() && data.get("meetingUrl").is_none() {
        return Ok(None);
    }
    let row: Option<(Option<String>, Option<String>)> =
        calendar_events::Entity::find_by_id(event_id.to_owned())
            .select_only()
            .columns([
                calendar_events::Column::Location,
                calendar_events::Column::MeetingUrl,
            ])
            .into_tuple()
            .one(&orm(&context.db))
            .await
            .map_err(|e| db_error(&e))?;
    let Some((location, meeting_url)) = row else {
        return Ok(None);
    };
    let location = shown_location(target, location.as_deref(), meeting_url.as_deref());
    Ok(match action {
        PushAction::Created => location,
        _ => Some(location.unwrap_or_default()),
    })
}

/// The event as Google's API wants it (`mapToGoogle`).
fn map_to_google(data: &Ordered) -> Result<Value, String> {
    let mut out = Map::new();
    for (from, to) in [
        ("title", "summary"),
        ("description", "description"),
        ("location", "location"),
        ("status", "status"),
    ] {
        let value = field(data, from);
        if !value.is_null() {
            out.insert(to.to_owned(), value);
        }
    }
    let all_day = field(data, "allDay") == Value::Bool(true);
    let zone = field(data, "timezone");
    let zone = zone.as_str();
    let start = field(data, "startTime");
    let end = field(data, "endTime");
    if all_day && truthy(&start) {
        let end = truthy(&end)
            .then(|| instant(end.as_str().unwrap_or_default()))
            .transpose()?;
        let (first, after) = all_day_span(instant(start.as_str().unwrap_or_default())?, end, zone)?;
        out.insert("start".to_owned(), json!({ "date": first.to_string() }));
        out.insert("end".to_owned(), json!({ "date": after.to_string() }));
    } else {
        for (key, at) in [("start", start), ("end", end)] {
            if truthy(&at) {
                out.insert(
                    key.to_owned(),
                    google_time(at.as_str().unwrap_or_default(), zone)?,
                );
            }
        }
    }
    if let Value::Array(attendees) = field(data, "attendees") {
        let mapped: Vec<Value> = attendees
            .iter()
            .map(|a| {
                let mut item = Map::new();
                item.insert("email".to_owned(), a["email"].clone());
                if let Some(name) = a.get("name").filter(|n| !n.is_null()) {
                    item.insert("displayName".to_owned(), name.clone());
                }
                // Google refuses the whole event for any other status, such as
                // the `invited` of a booking's guests.
                let status = a["status"]
                    .as_str()
                    .filter(|s| matches!(*s, "accepted" | "declined" | "tentative"))
                    .unwrap_or("needsAction");
                item.insert("responseStatus".to_owned(), json!(status));
                Value::Object(item)
            })
            .collect();
        out.insert("attendees".to_owned(), Value::Array(mapped));
    }
    let rule = field(data, "recurrenceRule");
    if truthy(&rule) {
        out.insert("recurrence".to_owned(), json!([rule]));
    }
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    /// Google, answering every request with one event id and keeping the
    /// bodies it got.
    #[derive(Default)]
    struct Google(Mutex<Vec<Value>>);

    impl GoogleHttp for Google {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, String>> {
            Box::pin(async move {
                let body = serde_json::from_slice(&request.body.unwrap_or_default())
                    .map_err(|error| error.to_string())?;
                self.0.lock().expect("bodies").push(body);
                Ok(HttpResponse {
                    status: 200,
                    body: br#"{"id":"gev_push_link"}"#.to_vec(),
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
    async fn a_push_carries_the_video_link() {
        const LINK: &str = "https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi";
        const CLEAN: [&str; 2] = [
            "delete from integration_entity_mappings where connection_id = 'intc_push_link'",
            "delete from calendar_events where id = 'evt_push_link'",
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
            "insert into calendar_events (id, title, type, start_time, status, calendar_id, \
               organizer_id, meeting_url) \
             values ('evt_push_link', 'Demo', 'event', '2030-03-01 10:00:00', 'confirmed', \
               'cal_push_link', 'user_push_link', \
               'https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi')",
        )
        .await;

        let google = Arc::new(Google::default());
        let context = PushContext {
            db: db.clone(),
            http: Some(google.clone()),
            google: OAuthClient::default(),
            microsoft: OAuthClient::default(),
        };
        let connection =
            json!({ "id": "intc_push_link", "oauthTokens": { "accessToken": "token" } });
        let push = async |action: PushAction, key: &str, value: Value| {
            let mut data = Ordered::default();
            data.plain(key, value);
            push_to_connection(&context, &connection, "evt_push_link", action, &data)
                .await
                .expect("pushed");
        };

        push(PushAction::Created, "meetingUrl", json!(LINK)).await;
        // A change of something else leaves Google's location alone.
        push(PushAction::Updated, "title", json!("Demo 2")).await;
        run("update calendar_events set location = 'Room 1' where id = 'evt_push_link'").await;
        push(PushAction::Updated, "location", json!("Room 1")).await;
        // Without the place the link is back, though the change doesn't name it.
        run("update calendar_events set location = '' where id = 'evt_push_link'").await;
        push(PushAction::Updated, "location", json!("")).await;
        run("update calendar_events set meeting_url = null where id = 'evt_push_link'").await;
        push(PushAction::Updated, "meetingUrl", json!("")).await;
        for sql in CLEAN {
            run(sql).await;
        }

        assert_eq!(
            *google.0.lock().expect("bodies"),
            vec![
                json!({ "location": LINK }),
                json!({ "summary": "Demo 2" }),
                json!({ "location": "Room 1" }),
                json!({ "location": LINK }),
                json!({ "location": "" }),
            ]
        );
    }

    /// Google, keeping every request it got.
    #[derive(Default)]
    struct Requests(Mutex<Vec<(String, String, String, Value)>>);

    impl GoogleHttp for Requests {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, String>> {
            Box::pin(async move {
                let token = request
                    .headers
                    .iter()
                    .find(|(name, _)| name == "Authorization")
                    .map(|(_, value)| value.clone())
                    .unwrap_or_default();
                let path = request
                    .url
                    .strip_prefix(CALENDAR_API_BASE)
                    .unwrap_or(&request.url)
                    .to_owned();
                let body = request.body.map_or(Value::Null, |body| {
                    serde_json::from_slice(&body).unwrap_or_default()
                });
                self.0
                    .lock()
                    .expect("requests")
                    .push((request.method, path, token, body));
                Ok(HttpResponse {
                    status: 200,
                    body: br#"{"id":"gev_booking"}"#.to_vec(),
                })
            })
        }
    }

    /// Runs when `WELDSUITE_TEST_TENANT_URL` is set, on rows of its own.
    #[tokio::test]
    #[allow(clippy::too_many_lines)] // one event's life, step by step
    #[allow(
        clippy::disallowed_methods,
        reason = "test fixtures are written in SQL"
    )]
    async fn an_event_reaches_only_its_organizers_google_calendar() {
        const LINK: &str = "https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi";
        const CLEAN: &str = "
delete from integration_entity_mappings where connection_id in ('intc_bkg_host', 'intc_bkg_other');
delete from integration_connections where id in ('intc_bkg_host', 'intc_bkg_other');
delete from calendar_events where id = 'evt_bkg_push';";
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 1).expect("tenant database");
        let run = async |sql: &'static str| {
            sqlx::raw_sql(sql).execute(&db).await.expect("fixture");
        };
        run(CLEAN).await;
        run(r#"
insert into integration_connections (id, provider, status, direction, oauth_tokens, connected_by)
    values ('intc_bkg_host', 'google_calendar', 'active', 'bidirectional',
            '{"accessToken":"host"}', 'user_bkg_host'),
           ('intc_bkg_other', 'google_calendar', 'active', 'bidirectional',
            '{"accessToken":"other"}', 'user_bkg_other');
insert into calendar_events (id, title, description, type, start_time, end_time, timezone, status,
        calendar_id, organizer_id, location, meeting_url, attendees)
    values ('evt_bkg_push', 'Intro with Ann', 'Booked by Ann', 'meeting', '2030-03-01 10:00:00',
            '2030-03-01 10:30:00', 'Europe/Amsterdam', 'confirmed', 'cal_bkg_push',
            'user_bkg_host', 'WeldMeet', 'https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi',
            '[{"email":"ann@x.test","name":"Ann","status":"accepted","role":"attendee"},
              {"email":"bo@x.test","name":null,"status":"invited","role":"guest"}]');"#)
        .await;

        let google = Arc::new(Requests::default());
        let context = PushContext {
            db: db.clone(),
            http: Some(google.clone()),
            google: OAuthClient::default(),
            microsoft: OAuthClient::default(),
        };
        let event = "evt_bkg_push";
        push_booking(&context, event, PushAction::Created).await;
        run(
            "update calendar_events set start_time = '2030-03-02 11:00:00', \
             end_time = '2030-03-02 11:30:00' where id = 'evt_bkg_push'",
        )
        .await;
        push_booking(&context, event, PushAction::Updated).await;
        // Booked before the host connected Google: moving it makes it whole.
        run("delete from integration_entity_mappings where connection_id = 'intc_bkg_host'").await;
        push_booking(&context, event, PushAction::Updated).await;
        run("update calendar_events set status = 'cancelled' where id = 'evt_bkg_push'").await;
        push_booking(&context, event, PushAction::Deleted).await;
        // A push that comes after the cancellation makes nothing.
        run("delete from integration_entity_mappings where connection_id = 'intc_bkg_host'").await;
        push_booking(&context, event, PushAction::Created).await;
        push_booking(&context, event, PushAction::Deleted).await;
        // A member's own event: its organizer's Google only, and a copy a
        // colleague has from before goes with the event, not on a change.
        run(
            "update calendar_events set status = 'confirmed' where id = 'evt_bkg_push'; \
             insert into integration_entity_mappings (id, connection_id, external_entity_type, \
               external_entity_id, internal_entity_type, internal_entity_id) \
             values ('iem_bkg_other', 'intc_bkg_other', 'calendar_event', 'gev_copy', \
               'calendar_event', 'evt_bkg_push')",
        )
        .await;
        for (key, value) in [("title", "Moved"), ("status", "cancelled")] {
            let mut data = Ordered::default();
            data.plain("id", json!(event));
            data.plain(key, json!(value));
            push_event(&context, event, PushAction::Updated, &data).await;
        }
        run(CLEAN).await;

        let time = |at: &str| json!({ "dateTime": at, "timeZone": "Europe/Amsterdam" });
        let whole = |start: &str, end: &str| {
            json!({
                "summary": "Intro with Ann",
                "description": "Booked by Ann",
                "location": LINK,
                "status": "confirmed",
                "start": time(start),
                "end": time(end),
                "attendees": [
                    { "email": "ann@x.test", "displayName": "Ann", "responseStatus": "accepted" },
                    { "email": "bo@x.test", "responseStatus": "needsAction" },
                ],
            })
        };
        let events = "/calendars/primary/events";
        let one = "/calendars/primary/events/gev_booking";
        let sent = |method: &str, path: &str, body: Value| {
            (
                method.to_owned(),
                path.to_owned(),
                "Bearer host".to_owned(),
                body,
            )
        };
        let (start, end) = ("2030-03-02T11:00:00.000Z", "2030-03-02T11:30:00.000Z");
        assert_eq!(
            *google.0.lock().expect("requests"),
            vec![
                sent(
                    "POST",
                    events,
                    whole("2030-03-01T10:00:00.000Z", "2030-03-01T10:30:00.000Z")
                ),
                sent(
                    "PATCH",
                    one,
                    json!({ "start": time(start), "end": time(end) })
                ),
                sent("POST", events, whole(start, end)),
                sent("DELETE", one, Value::Null),
                sent("POST", events, whole(start, end)),
                sent("PATCH", one, json!({ "status": "cancelled" })),
                (
                    "DELETE".to_owned(),
                    "/calendars/primary/events/gev_copy".to_owned(),
                    "Bearer other".to_owned(),
                    Value::Null,
                ),
            ]
        );
    }

    #[test]
    fn google_shows_the_video_link_where_there_is_no_place() {
        let link = "https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi";
        assert_eq!(
            shown_location(Target::Google, None, Some(link)).as_deref(),
            Some(link)
        );
        assert_eq!(
            shown_location(Target::Google, Some(" "), Some(link)).as_deref(),
            Some(link)
        );
        assert_eq!(
            shown_location(Target::Google, Some("Room 1"), Some(link)).as_deref(),
            Some("Room 1")
        );
        // A booking's own meeting: the app's name is no place to go to.
        assert_eq!(
            shown_location(Target::Google, Some(WELDMEET_LOCATION), Some(link)).as_deref(),
            Some(link)
        );
        // Google's own link is on its event already.
        assert_eq!(
            shown_location(
                Target::Google,
                None,
                Some("https://meet.google.com/abc-defg-hij")
            ),
            None
        );
        assert_eq!(shown_location(Target::Google, None, None), None);
    }

    #[test]
    fn events_map_to_google_like_the_adapter() {
        let mut data = Ordered::default();
        data.plain("id", json!("evt_1"));
        data.plain("title", json!("Planning"));
        data.plain("startTime", json!("2030-03-01T10:00:00.000Z"));
        data.plain("endTime", json!(""));
        data.plain("timezone", json!("Europe/Amsterdam"));
        data.plain("attendees", json!([{ "email": "a@x.test" }]));
        let google = map_to_google(&data).expect("maps");
        assert_eq!(
            google,
            json!({
                "summary": "Planning",
                "start": { "dateTime": "2030-03-01T10:00:00.000Z", "timeZone": "Europe/Amsterdam" },
                "attendees": [{ "email": "a@x.test", "responseStatus": "needsAction" }],
            })
        );
        assert_eq!(checksum("{}").len(), 64);
    }

    #[test]
    fn an_all_day_event_keeps_its_dates_in_google() {
        let dates = |start: &str, end: Value, zone: Value| {
            let mut data = Ordered::default();
            data.plain("allDay", json!(true));
            data.plain("startTime", json!(start));
            data.plain("endTime", end);
            data.plain("timezone", zone);
            let google = map_to_google(&data).expect("maps");
            let day = |key: &str| google[key]["date"].as_str().unwrap_or_default().to_owned();
            (day("start"), day("end"))
        };
        let days = |first: &str, after: &str| (first.to_owned(), after.to_owned());
        let amsterdam = json!("Europe/Amsterdam");
        // One day, in winter and in summer time.
        assert_eq!(
            dates(
                "2030-02-28T23:00:00.000Z",
                json!("2030-03-01T22:59:59.999Z"),
                amsterdam.clone()
            ),
            days("2030-03-01", "2030-03-02")
        );
        assert_eq!(
            dates(
                "2030-06-30T22:00:00.000Z",
                json!("2030-07-03T21:59:59.999Z"),
                amsterdam.clone()
            ),
            days("2030-07-01", "2030-07-04")
        );
        // West of UTC.
        assert_eq!(
            dates(
                "2030-03-01T05:00:00.000Z",
                json!("2030-03-02T04:59:59.999Z"),
                json!("America/New_York")
            ),
            days("2030-03-01", "2030-03-02")
        );
        // As the pull stores what Google has: it goes back the same.
        assert_eq!(
            dates(
                "2030-03-01T00:00:00.000Z",
                json!("2030-03-03T00:00:00.000Z"),
                amsterdam.clone()
            ),
            days("2030-03-01", "2030-03-03")
        );
        assert_eq!(
            dates("2030-03-01T00:00:00.000Z", Value::Null, Value::Null),
            days("2030-03-01", "2030-03-02")
        );
        assert_eq!(
            dates("2030-02-28T23:00:00.000Z", Value::Null, amsterdam),
            days("2030-03-01", "2030-03-02")
        );
    }

    #[test]
    fn a_change_between_all_day_and_timed_clears_the_other() {
        let mut body = json!({
            "start": { "date": "2030-03-01" },
            "end": { "dateTime": "2030-03-01T10:00:00.000Z", "timeZone": "UTC" },
        });
        clear_other_time(&mut body);
        assert_eq!(
            body,
            json!({
                "start": { "date": "2030-03-01", "dateTime": null, "timeZone": null },
                "end": { "dateTime": "2030-03-01T10:00:00.000Z", "timeZone": "UTC", "date": null },
            })
        );
    }

    /// Runs when `WELDSUITE_TEST_TENANT_URL` is set, on rows of its own.
    #[tokio::test]
    #[allow(
        clippy::disallowed_methods,
        reason = "test fixtures are written in SQL"
    )]
    async fn a_moved_all_day_event_stays_all_day_in_google() {
        const CLEAN: &str = "
delete from integration_entity_mappings where connection_id = 'intc_push_day';
delete from calendar_events where id = 'evt_push_day';";
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 1).expect("tenant database");
        let run = async |sql: &'static str| {
            sqlx::raw_sql(sql).execute(&db).await.expect("fixture");
        };
        run(CLEAN).await;
        run("
insert into calendar_events (id, title, type, start_time, end_time, all_day, timezone, status,
        calendar_id, organizer_id)
    values ('evt_push_day', 'Holiday', 'event', '2030-02-28 23:00:00',
            '2030-03-01 22:59:59.999', true, 'Europe/Amsterdam', 'confirmed', 'cal_push_day',
            'user_push_day');
insert into integration_entity_mappings (id, connection_id, external_entity_type,
        external_entity_id, internal_entity_type, internal_entity_id)
    values ('iem_push_day', 'intc_push_day', 'calendar_event', 'gev_day', 'calendar_event',
            'evt_push_day');")
        .await;
        let google = Arc::new(Google::default());
        let context = PushContext {
            db: db.clone(),
            http: Some(google.clone()),
            google: OAuthClient::default(),
            microsoft: OAuthClient::default(),
        };
        let connection =
            json!({ "id": "intc_push_day", "oauthTokens": { "accessToken": "token" } });
        let mut moved = Ordered::default();
        moved.plain("startTime", json!("2030-02-28T23:00:00.000Z"));
        push_to_connection(
            &context,
            &connection,
            "evt_push_day",
            PushAction::Updated,
            &moved,
        )
        .await
        .expect("pushed");
        run(CLEAN).await;
        assert_eq!(
            *google.0.lock().expect("bodies"),
            vec![json!({ "start": { "date": "2030-03-01" }, "end": { "date": "2030-03-02" } })]
        );
    }
}
