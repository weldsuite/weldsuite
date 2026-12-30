//! `/public/booking/*`: what the booking portal (`book.<domain>`) calls for a
//! guest who opens a booking page's link without a WeldSuite account. No
//! session and no member: the workspace's slug and the page's slug name what
//! is booked, and the manage token in the confirmation mail is the credential
//! for seeing, cancelling and rescheduling a booking (the same model as
//! `/public/meet`).
//!
//! - `GET /pages/{workspace}/{pageSlug}`: the page, as the booking form needs it.
//! - `GET /pages/{workspace}/{pageSlug}/slots?date=YYYY-MM-DD[&booking=<id>]`: a
//!   day's slots (page zone). With the booking's bearer token the booking being
//!   moved does not block its own slots.
//! - `POST /pages/{workspace}/{pageSlug}/bookings`: book a slot.
//! - `GET /bookings/{workspace}/{bookingId}`, `POST …/cancel`, `POST …/reschedule`:
//!   bearer manage token.
//!
//! `{workspace}` is the workspace's slug, or its id or its identity provider's
//! organization id (the platform links with whichever it has). Requests are
//! counted per caller address in fixed windows; every answer is never cached,
//! never indexed and carries no referrer.
//!
//! The manage token is `base64url(HMAC-SHA256(key, "{workspaceId}:{bookingId}"))`
//! with the key derived from the server secret, so it is stored nowhere and
//! rotating the secret invalidates the links already mailed. A booking can be
//! cancelled and moved until it starts.
//!
//! Two bookers cannot take the same slot: the booking runs in one transaction
//! behind an advisory lock on the page's host and re-checks the slot there.
//! The lock is the host's, not the page's: a slot is free when the host is,
//! across all their calendars, so two pages of one host must not pass the
//! check at the same time. The event, the
//! booking and (for a video page without a link of its own) the WeldMeet
//! meeting are written together. The entity events are the guest's own
//! (`guest:<email>`). A new, moved or cancelled booking also goes to the
//! Google calendars the page's host connected (`google.rs`).

#![allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]

use std::collections::HashMap;
use std::sync::Arc;

use aws_lc_rs::hmac;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use http::header::{ACCEPT_LANGUAGE, AUTHORIZATION, CACHE_CONTROL, REFERRER_POLICY};
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use sqlx::PgConnection;
use weldsuite_catalogs::entity_events::{
    CALENDAR_BOOKING_CANCELLED, CALENDAR_BOOKING_CREATED, CALENDAR_BOOKING_UPDATED,
    CALENDAR_CREATED, CALENDAR_EVENT_CANCELLED, CALENDAR_EVENT_CREATED, CALENDAR_EVENT_UPDATED,
    MEETING_CREATED,
};
use weldsuite_db::{OrmConn, PgPool, atomically_with, orm};
use weldsuite_emails::{EmailBrand, EmailLocale};
use weldsuite_events::{EntityEvent, EventContext, EventSource};
use weldsuite_kit::client_ip::forwarded_client_ip;
use weldsuite_kit::portal::rate_limit::{
    CacheRateLimitCounters, RateLimitCounters, RateLimitOutcome, consume_rate_limit,
};
use weldsuite_kit::portal::signin::Namespace;
use weldsuite_kit::portal::workspace::{PortalSlugEntry, resolve_slug};
use weldsuite_kit::validation::{Format, json_body};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_ports::DynCache;
use weldsuite_schema::master::{users, workspaces};
use weldsuite_schema::tenant::{
    calendar_booking_pages as pages, calendar_bookings as bookings, calendar_events as events,
    calendars, meetings, workspace_members, workspace_settings,
};

use crate::access::row_json;
use crate::booking_mail::{self, BookingMail, Delivery, Kind, Person};
use crate::events::timestamp_at;
use crate::google::{self, PushAction, WELDMEET_LOCATION};
use crate::js::{iso, millis_of, now_ms, parse_date, valid_zone};
use crate::mail::{MailContext, encode_component, platform_url};
use crate::slots::{self, Exclude};
use crate::{CalendarState, now, publish_all_as, query_param, text};

/// What the token key is derived from the server secret with.
const KEY_LABEL: &str = "weldsuite-booking-manage-token:v1";
/// The server secret every install has (the Helm chart generates it).
const SECRET_NAME: &str = "INTERNAL_API_SECRET";
/// The cache keys of the workspace lookup by slug.
const NAMESPACE: Namespace = Namespace("booking");
/// The limits per caller address count per minute.
const WINDOW_SECONDS: u64 = 60;
const INFO_LIMIT: u32 = 120;
const SLOTS_LIMIT: u32 = 120;
const CREATE_LIMIT: u32 = 10;
const VIEW_LIMIT: u32 = 30;
const MANAGE_LIMIT: u32 = 10;
/// The most guests a booking takes.
const MAX_GUESTS: usize = 10;
/// Bookings one page takes, and mails one address is sent, in an hour,
/// whoever asks.
const PAGE_BOOKINGS_PER_HOUR: u32 = 60;
const MAILS_PER_ADDRESS_PER_HOUR: u32 = 10;
const HOUR_SECONDS: u64 = 60 * 60;
/// The longest an answer or a note is kept.
const MAX_TEXT: usize = 2000;

pub(crate) fn routes() -> Router<CalendarState> {
    Router::new()
        .route("/pages/{workspace}/{page_slug}", get(page_info))
        .route("/pages/{workspace}/{page_slug}/slots", get(page_slots))
        .route("/pages/{workspace}/{page_slug}/bookings", post(create))
        .route("/bookings/{workspace}/{booking_id}", get(view))
        .route("/bookings/{workspace}/{booking_id}/cancel", post(cancel))
        .route(
            "/bookings/{workspace}/{booking_id}/reschedule",
            post(reschedule),
        )
        .layer(axum::middleware::map_response(harden))
}

/// Never cached, never indexed, no referrer.
async fn harden(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        HeaderName::from_static("x-robots-tag"),
        HeaderValue::from_static("noindex"),
    );
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    response
}

// ── answers ────────────────────────────────────────────────────────────────

fn not_found() -> Response {
    ApiError::not_found("Booking", None).into_response()
}

fn invalid_token() -> Response {
    ApiError::new(
        StatusCode::UNAUTHORIZED,
        "INVALID_TOKEN",
        "This link is no longer valid.",
    )
    .into_response()
}

fn invalid_details() -> Response {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "VALIDATION_ERROR",
        "Please check your details and try again.",
    )
    .into_response()
}

/// A booker's JSON body as `T`, read the way the kit reads every route's
/// body: into an untyped JSON tree first, so the raw bytes never go through
/// typed deserialization, then `T` from that tree. A body that isn't JSON,
/// or isn't a `T`, is details to check.
fn read_body<T: DeserializeOwned>(body: &[u8]) -> Result<T, Response> {
    let tree = json_body(Some("application/json"), body).map_err(|_| invalid_details())?;
    serde_json::from_value(tree).map_err(|_| invalid_details())
}

fn invalid_answers() -> Response {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "VALIDATION_ERROR",
        "Please answer all required questions and try again.",
    )
    .into_response()
}

fn slot_taken() -> Response {
    ApiError::new(
        StatusCode::CONFLICT,
        "SLOT_TAKEN",
        "This time slot is no longer available. Please choose another time.",
    )
    .into_response()
}

fn booking_cancelled() -> Response {
    ApiError::new(
        StatusCode::CONFLICT,
        "BOOKING_CANCELLED",
        "This booking has been cancelled.",
    )
    .into_response()
}

fn booking_started() -> Response {
    ApiError::new(
        StatusCode::GONE,
        "BOOKING_STARTED",
        "This booking has already started.",
    )
    .into_response()
}

fn rate_limited() -> Response {
    ApiError::new(
        StatusCode::TOO_MANY_REQUESTS,
        "RATE_LIMITED",
        "Too many requests. Try again in a minute.",
    )
    .with_retry_after(60)
    .into_response()
}

fn not_configured() -> Response {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "UNAVAILABLE",
        "Booking is not available right now.",
    )
    .into_response()
}

fn failed(error: &dyn std::fmt::Display, what: &str) -> Response {
    tracing::error!(%error, "[calendar-booking] {what}");
    ApiError::internal().into_response()
}

/// A refusal of the shared helpers as the response: its own, or a 500.
fn refusal(refusal: crate::Refusal, what: &str) -> Response {
    match refusal {
        crate::Refusal::Response(response) => *response,
        crate::Refusal::Database(error) => failed(&error, what),
        crate::Refusal::Internal(error) => failed(&error, what),
    }
}

// ── limits ─────────────────────────────────────────────────────────────────

/// The 429 when this caller address has used up `max` hits on `route` this
/// minute. A counter that can't be reached lets the request through.
async fn limit(
    state: &CalendarState,
    headers: &HeaderMap,
    route: &str,
    max: u32,
) -> Result<(), Response> {
    let Some(cache) = state.cache.clone() else {
        return Ok(());
    };
    let ip = forwarded_client_ip(headers, state.trusted_proxies);
    let counters: Arc<dyn RateLimitCounters> = Arc::new(CacheRateLimitCounters::new(cache));
    match consume_rate_limit(
        Some(&counters),
        "booking",
        &format!("{route}:ip:{}", ip.as_deref().unwrap_or("unknown")),
        max,
        WINDOW_SECONDS,
    )
    .await
    {
        RateLimitOutcome::Limited => Err(rate_limited()),
        RateLimitOutcome::Allowed | RateLimitOutcome::Unavailable => Ok(()),
    }
}

/// The 429 when `key` has used up `max` hits this hour. A counter that can't
/// be reached lets the request through.
async fn hourly_limit(
    cache: Option<&Arc<dyn DynCache>>,
    key: &str,
    max: u32,
) -> Result<(), Response> {
    let Some(cache) = cache else {
        return Ok(());
    };
    let counters: Arc<dyn RateLimitCounters> =
        Arc::new(CacheRateLimitCounters::new(Arc::clone(cache)));
    match consume_rate_limit(Some(&counters), "booking", key, max, HOUR_SECONDS).await {
        RateLimitOutcome::Limited => Err(rate_limited()),
        RateLimitOutcome::Allowed | RateLimitOutcome::Unavailable => Ok(()),
    }
}

/// Counts one mail to each address of a booking, each once.
async fn mail_limit(
    cache: Option<&Arc<dyn DynCache>>,
    booker: &str,
    guests: &[Person],
) -> Result<(), Response> {
    let mut addresses: Vec<String> = std::iter::once(booker)
        .chain(guests.iter().map(|guest| guest.email.as_str()))
        .map(|email| email.trim().to_lowercase())
        .filter(|email| !email.is_empty())
        .collect();
    addresses.sort_unstable();
    addresses.dedup();
    for address in addresses {
        hourly_limit(cache, &format!("to:{address}"), MAILS_PER_ADDRESS_PER_HOUR).await?;
    }
    Ok(())
}

// ── the manage token ───────────────────────────────────────────────────────

/// The token key: `HMAC(secret, label)`, so the server secret itself never
/// signs a token and no other use of it can mint one.
fn token_key(secret: &str) -> hmac::Key {
    let base = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let derived = hmac::sign(&base, KEY_LABEL.as_bytes());
    hmac::Key::new(hmac::HMAC_SHA256, derived.as_ref())
}

/// The token of a booking: bound to the workspace and the booking.
fn sign(secret: &str, workspace_id: &str, booking_id: &str) -> String {
    let tag = hmac::sign(
        &token_key(secret),
        format!("{workspace_id}:{booking_id}").as_bytes(),
    );
    URL_SAFE_NO_PAD.encode(tag.as_ref())
}

/// Whether `token` is the booking's token; the comparison is constant time.
fn verify(secret: &str, workspace_id: &str, booking_id: &str, token: &str) -> bool {
    let Ok(signature) = URL_SAFE_NO_PAD.decode(token) else {
        return false;
    };
    hmac::verify(
        &token_key(secret),
        format!("{workspace_id}:{booking_id}").as_bytes(),
        &signature,
    )
    .is_ok()
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|token| !token.is_empty())
}

/// The server secret, or the 503: without it no token can be issued or read.
fn secret(state: &CalendarState) -> Result<String, Response> {
    state
        .env
        .get(SECRET_NAME)
        .map(|secret| secret.trim().to_owned())
        .filter(|secret| !secret.is_empty())
        .ok_or_else(|| {
            tracing::error!("[calendar-booking] {SECRET_NAME} is not set: public booking is off");
            not_configured()
        })
}

/// An env value of the state, when it is set.
fn env(state: &CalendarState, name: &str) -> Option<String> {
    state
        .env
        .get(name)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

// ── the workspace ──────────────────────────────────────────────────────────

/// The workspace a booking link names, with its tenant database.
struct Workspace {
    id: String,
    clerk_org_id: Option<String>,
    name: String,
    /// What the link calls it: the slug, or the id the platform linked with.
    reference: String,
    db: PgPool,
}

/// How a link names the workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Reference {
    /// `ws_…`, or `org_…` (the identity provider's organization id).
    Id(String),
    /// A workspace slug, lowercase.
    Slug(String),
}

/// Whether the link's first segment is an id or a slug; `None` when it is
/// neither (malformed): the same 404 as an unknown workspace.
fn classify(reference: &str) -> Option<Reference> {
    let reference = reference.trim();
    if reference.is_empty() || reference.len() > 255 || reference.chars().any(char::is_whitespace) {
        return None;
    }
    if reference.starts_with("ws_") || reference.starts_with("org_") {
        return Some(Reference::Id(reference.to_owned()));
    }
    weldsuite_kit::portal::slug::normalize_portal_slug(Some(reference)).map(Reference::Slug)
}

/// A workspace by id or slug, active and not deleted, from the master
/// database: `(id, clerk org id, name)`.
async fn lookup(
    master: &PgPool,
    column: workspaces::Column,
    value: &str,
) -> Result<Option<(String, Option<String>, String)>, DbErr> {
    workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::ClerkOrgId,
            workspaces::Column::Name,
        ])
        .filter(column.eq(value))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::IsActive.eq(true))
        .into_tuple()
        .one(&orm(master))
        .await
}

/// The workspace of a link and its tenant database. Unknown, deleted and
/// inactive workspaces are the same 404; nothing is provisioned.
async fn open_workspace(state: &CalendarState, reference: &str) -> Result<Workspace, Response> {
    let Some(reference) = classify(reference) else {
        return Err(not_found());
    };
    let Some(master) = state.master.clone() else {
        return Err(failed(&"no master database", "workspace lookup"));
    };
    let (shown, id, clerk_org_id, name) = match reference {
        Reference::Id(reference) => {
            let found = match lookup(&master, workspaces::Column::Id, &reference).await {
                Ok(Some(found)) => Some(found),
                Ok(None) => lookup(&master, workspaces::Column::ClerkOrgId, &reference)
                    .await
                    .map_err(|error| failed(&error, "workspace lookup"))?,
                Err(error) => return Err(failed(&error, "workspace lookup")),
            };
            let Some((id, clerk_org_id, name)) = found else {
                return Err(not_found());
            };
            (reference, id, clerk_org_id, name)
        }
        Reference::Slug(slug) => {
            let found = resolve_slug(&state.cache.clone(), NAMESPACE, &slug, |slug| async move {
                let row = lookup(&master, workspaces::Column::Slug, &slug)
                    .await
                    .map_err(|error| error.to_string())?;
                // The cache entry wants an org id; a workspace without one
                // (signed up after the identity provider change) uses its id.
                Ok(row.map(|(id, clerk_org_id, name)| PortalSlugEntry {
                    clerk_org_id: clerk_org_id.unwrap_or_else(|| id.clone()),
                    workspace_id: id,
                    name,
                }))
            })
            .await
            .map_err(|error| failed(&error, "workspace lookup"))?;
            let Some((slug, entry)) = found else {
                return Err(not_found());
            };
            let clerk_org_id = Some(entry.clerk_org_id).filter(|org| *org != entry.workspace_id);
            (slug, entry.workspace_id, clerk_org_id, entry.name)
        }
    };
    let Some(tenants) = &state.tenants else {
        return Err(failed(&"no tenant databases", "tenant database"));
    };
    let db = tenants(id.clone())
        .await
        .map_err(|error| failed(&error, "tenant database"))?;
    Ok(Workspace {
        id,
        clerk_org_id,
        name,
        reference: shown,
        db,
    })
}

// ── the page, its host and the workspace's brand ───────────────────────────

/// A page's slug: the oldest active page with it (slugs are not unique).
async fn find_page(db: &PgPool, slug: &str) -> Result<Option<Value>, DbErr> {
    let slug = slug.trim();
    if slug.is_empty() || slug.len() > 100 || slug.chars().any(char::is_whitespace) {
        return Ok(None);
    }
    pages::Entity::find()
        .filter(pages::Column::Slug.eq(slug))
        .filter(pages::Column::IsActive.eq(true))
        .filter(pages::Column::DeletedAt.is_null())
        .order_by_asc(pages::Column::CreatedAt)
        .order_by_asc(pages::Column::Id)
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

/// A page by id, whatever its state: a booking outlives its page's switch.
async fn page_by_id(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    pages::Entity::find_by_id(id)
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

async fn page_or_404(db: &PgPool, slug: &str) -> Result<Value, Response> {
    find_page(db, slug)
        .await
        .map_err(|error| failed(&error, "booking page lookup"))?
        .ok_or_else(not_found)
}

/// The member who owns a page.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Host {
    name: Option<String>,
    email: Option<String>,
}

async fn host_of(db: &PgPool, owner_id: &str) -> Host {
    let row: Result<Option<(Option<String>, Option<String>)>, _> =
        workspace_members::Entity::find()
            .select_only()
            .columns([
                workspace_members::Column::Name,
                workspace_members::Column::Email,
            ])
            .filter(workspace_members::Column::UserId.eq(owner_id))
            .into_tuple()
            .one(&orm(db))
            .await;
    let clean = |value: Option<String>| {
        value
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    match row {
        Ok(Some((name, email))) => Host {
            name: clean(name),
            email: clean(email),
        },
        Ok(None) => Host::default(),
        Err(error) => {
            tracing::warn!(%error, "[calendar-booking] host lookup failed");
            Host::default()
        }
    }
}

/// What the workspace has set for its look and its language.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Look {
    logo_url: Option<String>,
    accent_color: Option<String>,
    language: Option<String>,
}

async fn look_of(db: &PgPool) -> Look {
    type Row = (
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let row: Result<Option<Row>, _> = workspace_settings::Entity::find()
        .select_only()
        .columns([
            workspace_settings::Column::LogoUrl,
            workspace_settings::Column::PrimaryColor,
            workspace_settings::Column::AccentColor,
            workspace_settings::Column::Language,
        ])
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await;
    let clean = |value: Option<String>| {
        value
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    match row {
        Ok(Some((logo, primary, accent, language))) => Look {
            logo_url: clean(logo),
            accent_color: clean(primary).or_else(|| clean(accent)),
            language: clean(language),
        },
        Ok(None) => Look::default(),
        Err(error) => {
            tracing::warn!(%error, "[calendar-booking] workspace settings lookup failed");
            Look::default()
        }
    }
}

/// A question of the booking form.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Question {
    id: String,
    label: String,
    kind: String,
    required: bool,
    options: Option<Vec<String>>,
}

/// The page's questions; anything malformed is ignored.
fn parse_questions(raw: &Value) -> Vec<Question> {
    raw.as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            Some(Question {
                id: item["id"].as_str()?.to_owned(),
                label: item["label"].as_str()?.to_owned(),
                kind: item["type"].as_str()?.to_owned(),
                required: item["required"].as_bool()?,
                options: match &item["options"] {
                    Value::Array(options) => Some(
                        options
                            .iter()
                            .map(|option| option.as_str().map(str::to_owned))
                            .collect::<Option<Vec<_>>>()?,
                    ),
                    Value::Null => None,
                    _ => return None,
                },
            })
        })
        .collect()
}

fn questions_json(questions: &[Question]) -> Value {
    Value::Array(
        questions
            .iter()
            .map(|question| {
                let mut out = json!({
                    "id": question.id,
                    "label": question.label,
                    "type": question.kind,
                    "required": question.required,
                });
                if let Some(options) = &question.options {
                    out["options"] = json!(options);
                }
                out
            })
            .collect(),
    )
}

/// Only the answers to questions the page really has, each at most
/// [`MAX_TEXT`] characters; a required question without one, or a select
/// answer that is not an option, is refused.
fn resolve_answers(
    questions: &[Question],
    submitted: &HashMap<String, String>,
) -> Result<Option<Map<String, Value>>, ()> {
    let mut answers = Map::new();
    for question in questions {
        let value: String = submitted
            .get(&question.id)
            .map(|value| value.trim().chars().take(MAX_TEXT).collect())
            .unwrap_or_default();
        if question.required && value.is_empty() {
            return Err(());
        }
        if question.kind == "select"
            && !value.is_empty()
            && !question
                .options
                .as_ref()
                .is_some_and(|options| options.contains(&value))
        {
            return Err(());
        }
        if !value.is_empty() {
            answers.insert(question.id.clone(), Value::String(value));
        }
    }
    Ok((!answers.is_empty()).then_some(answers))
}

/// "Label: answer" lines for the event's description.
fn answer_lines(questions: &[Question], answers: Option<&Map<String, Value>>) -> Vec<String> {
    let Some(answers) = answers else {
        return Vec::new();
    };
    questions
        .iter()
        .filter_map(|question| {
            answers
                .get(&question.id)
                .and_then(Value::as_str)
                .map(|answer| format!("{}: {answer}", question.label))
        })
        .collect()
}

// ── GET /pages/{workspace}/{pageSlug} ──────────────────────────────────────

/// The page as the form needs it: never its owner, its owner's address or its
/// daily cap.
fn page_json(page: &Value) -> Value {
    let overrides = match &page["dateOverrides"] {
        Value::Array(list) => Value::Array(list.clone()),
        _ => json!([]),
    };
    let availability = match &page["availability"] {
        Value::Object(map) => Value::Object(map.clone()),
        _ => json!({}),
    };
    let location_value = Some(text(page, "locationValue").trim())
        .filter(|value| !value.is_empty())
        .map_or(Value::Null, |value| json!(value));
    json!({
        "id": page["id"],
        "name": page["name"],
        "slug": page["slug"],
        "description": page["description"],
        "duration": page["duration"],
        "color": page["color"],
        "locationType": page["locationType"],
        "locationValue": location_value,
        "availability": availability,
        "dateOverrides": overrides,
        "questions": questions_json(&parse_questions(&page["questions"])),
        "minNotice": page["minNotice"],
        "maxAdvance": page["maxAdvance"],
        "confirmationMessage": page["confirmationMessage"],
        "timezone": page["timezone"],
    })
}

fn workspace_json(workspace: &Workspace, look: &Look) -> Value {
    json!({
        "slug": workspace.reference,
        "name": workspace.name,
        "logoUrl": look.logo_url,
    })
}

fn host_json(host: &Host, workspace: &Workspace) -> Value {
    json!({ "name": host.name.clone().unwrap_or_else(|| workspace.name.clone()) })
}

async fn page_info(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, page_slug)): Path<(String, String)>,
) -> Response {
    async {
        limit(&state, &headers, "info", INFO_LIMIT).await?;
        let workspace = open_workspace(&state, &workspace).await?;
        let page = page_or_404(&workspace.db, &page_slug).await?;
        let host = host_of(&workspace.db, text(&page, "ownerId")).await;
        let look = look_of(&workspace.db).await;
        Ok(Data(json!({
            "workspace": workspace_json(&workspace, &look),
            "host": host_json(&host, &workspace),
            "page": page_json(&page),
        }))
        .into_response())
    }
    .await
    .unwrap_or_else(|response| response)
}

// ── GET /pages/{workspace}/{pageSlug}/slots ────────────────────────────────

/// `YYYY-MM-DD`, a real calendar date.
fn is_calendar_date(date: &str) -> bool {
    date.len() == 10
        && date.bytes().enumerate().all(|(at, byte)| {
            if at == 4 || at == 7 {
                byte == b'-'
            } else {
                byte.is_ascii_digit()
            }
        })
        && parse_date(&format!("{date}T00:00:00Z")).is_some_and(|at| iso(at)[..10] == *date)
}

async fn page_slots(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, page_slug)): Path<(String, String)>,
    RawQuery(query): RawQuery,
) -> Response {
    async {
        limit(&state, &headers, "slots", SLOTS_LIMIT).await?;
        let date = query_param(query.as_deref(), "date")
            .filter(|date| is_calendar_date(date))
            .ok_or_else(invalid_details)?;
        let workspace = open_workspace(&state, &workspace).await?;
        let (page, exclude) =
            match moving_booking(&state, &workspace, &headers, query.as_deref()).await {
                Some((booking_id, booking)) => (
                    moving_page(&workspace.db, &booking).await?,
                    Exclude {
                        event_id: booking["calendarEventId"].as_str().map(str::to_owned),
                        booking_id: Some(booking_id),
                    },
                ),
                None => (
                    page_or_404(&workspace.db, &page_slug).await?,
                    Exclude::default(),
                ),
            };
        let slots =
            match slots::slots_on(&orm(&workspace.db), &page, &date, now_ms(), &exclude).await {
                Ok(slots) => slots,
                // A page with availability the rules cannot read offers nothing.
                Err(error) => {
                    tracing::error!(
                        "[calendar-booking] slots of page {} on {date} failed: {}",
                        text(&page, "id"),
                        match &error {
                            crate::Refusal::Database(error) => error.to_string(),
                            crate::Refusal::Internal(error) => error.clone(),
                            crate::Refusal::Response(_) => "refused".to_owned(),
                        }
                    );
                    Vec::new()
                }
            };
        Ok(Data(slots).into_response())
    }
    .await
    .unwrap_or_else(|response| response)
}

/// The booking a reschedule is picking a new time for: named by `?booking=`
/// and opened by the bearer token. None without one, or when the token does
/// not open it; the page's slots are then those of a new booking.
async fn moving_booking(
    state: &CalendarState,
    workspace: &Workspace,
    headers: &HeaderMap,
    query: Option<&str>,
) -> Option<(String, Value)> {
    let booking_id = query_param(query, "booking")?;
    let token = bearer(headers)?;
    let secret = secret(state).ok()?;
    if !verify(&secret, &workspace.id, &booking_id, token) {
        return None;
    }
    let booking = booking_row(&workspace.db, &booking_id).await.ok()??;
    Some((booking_id, booking))
}

/// The page of a booking being moved: its own, not the one the address
/// names (slugs are not unique, and a page can be renamed), so the times
/// offered are the ones the reschedule checks. A page that takes no more
/// bookings offers none.
async fn moving_page(db: &PgPool, booking: &Value) -> Result<Value, Response> {
    page_by_id(db, text(booking, "bookingPageId"))
        .await
        .map_err(|error| failed(&error, "booking page lookup"))?
        .filter(bookable)
        .ok_or_else(not_found)
}

// ── bookings ───────────────────────────────────────────────────────────────

async fn booking_row(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    bookings::Entity::find()
        .filter(bookings::Column::Id.eq(id))
        .filter(bookings::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

async fn event_row(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    events::Entity::find()
        .filter(events::Column::Id.eq(id))
        .filter(events::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

/// The guest-of-the-portal's context for entity events: `guest:<email>`.
fn guest_context(workspace_id: &str, email: &str) -> EventContext {
    EventContext::new(
        workspace_id,
        format!("guest:{}", email.trim().to_lowercase()),
        EventSource::Api,
    )
}

/// The first calendar of the page's owner (their default, else any), made
/// when they have none.
async fn owner_calendar(db: &PgPool, owner_id: &str) -> Result<(String, bool), DbErr> {
    let existing: Option<String> = calendars::Entity::find()
        .select_only()
        .column(calendars::Column::Id)
        .filter(calendars::Column::OwnerId.eq(owner_id))
        .filter(calendars::Column::DeletedAt.is_null())
        .order_by_desc(calendars::Column::IsDefault)
        .order_by_asc(calendars::Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    if let Some(id) = existing {
        return Ok((id, false));
    }
    let (calendar, created) = crate::access::ensure_default(db, owner_id).await?;
    Ok((text(&calendar, "id").to_owned(), created))
}

/// Serialises the bookings of one host, through any of their pages, for the
/// length of the transaction, so two people booking overlapping times at once
/// cannot both pass the check. The slot check reads the host's busy times
/// across all their calendars, so a lock per page would let two pages of the
/// same host double-book them.
async fn lock_host(conn: &OrmConn<'_>, owner_id: &str) -> Result<(), DbErr> {
    let mut lock = Query::select();
    lock.expr(
        Func::cust("pg_advisory_xact_lock")
            .arg(Func::cust("hashtext").arg(format!("calendar-booking-host:{owner_id}"))),
    );
    conn.execute(&lock).await.map(|_| ())
}

/// The page still takes bookings: switched on and not deleted. A booking of
/// a page that does not can still be opened and cancelled, not moved.
fn bookable(page: &Value) -> bool {
    page["deletedAt"].is_null() && page["isActive"].as_bool() != Some(false)
}

/// `wm-abc-def-ghi` from nine random bytes.
fn join_code(random: &[u8; 9]) -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz";
    let segment = |bytes: &[u8]| {
        bytes
            .iter()
            .map(|byte| char::from(ALPHABET[usize::from(*byte) % ALPHABET.len()]))
            .collect::<String>()
    };
    format!(
        "wm-{}-{}-{}",
        segment(&random[..3]),
        segment(&random[3..6]),
        segment(&random[6..])
    )
}

fn new_join_code() -> Option<String> {
    let mut bytes = [0_u8; 9];
    aws_lc_rs::rand::fill(&mut bytes).ok()?;
    Some(join_code(&bytes))
}

/// The meeting's join link: the meeting portal's `/{workspace}/{code}` when
/// the install runs one, else the platform's own join page, where people join
/// after signing in.
fn join_url(portal: Option<&str>, platform: &str, workspace_id: &str, join_code: &str) -> String {
    let workspace = encode_component(workspace_id);
    let code = encode_component(join_code);
    match portal {
        Some(portal) => format!("{}/{workspace}/{code}", portal.trim_end_matches('/')),
        None => format!(
            "{}/w/{workspace}/weldmeet/join/{code}",
            platform.trim_end_matches('/')
        ),
    }
}

/// The portal link of a booking's manage action.
fn manage_url(
    portal: &str,
    workspace: &str,
    page_slug: &str,
    booking_id: &str,
    token: &str,
    action: &str,
) -> String {
    format!(
        "{}/{}/{}?booking={}&token={}&action={action}",
        portal.trim_end_matches('/'),
        encode_component(workspace),
        encode_component(page_slug),
        encode_component(booking_id),
        encode_component(token),
    )
}

/// The attendees of the booking's WeldMeet meeting: the host, the booker and
/// the guests, each address once.
fn meeting_attendees(
    owner_id: &str,
    host: &Host,
    avatar: Option<&str>,
    workspace_name: &str,
    booker: &Person,
    guests: &[Person],
) -> Value {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    let mut host_entry = json!({
        "userId": owner_id,
        "email": host.email.clone().unwrap_or_default(),
        "name": host.name.clone().unwrap_or_else(|| workspace_name.to_owned()),
        "status": "accepted",
        "role": "organizer",
    });
    if let Some(avatar) = avatar {
        host_entry["avatar"] = json!(avatar);
    }
    if let Some(email) = &host.email {
        seen.push(email.to_lowercase());
    }
    out.push(host_entry);
    for (person, status) in
        std::iter::once((booker, "accepted")).chain(guests.iter().map(|guest| (guest, "pending")))
    {
        let key = person.email.trim().to_lowercase();
        if key.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(json!({
            "userId": "",
            "email": person.email,
            "name": person.name.clone().unwrap_or_else(|| person.email.clone()),
            "status": status,
            "role": "attendee",
        }));
    }
    Value::Array(out)
}

/// The host's picture, from the master database.
async fn host_avatar(state: &CalendarState, owner_id: &str) -> Option<String> {
    let master = state.master.as_ref()?;
    match users::Entity::find()
        .select_only()
        .column(users::Column::ImageUrl)
        .filter(users::Column::Id.eq(owner_id))
        .into_tuple::<Option<String>>()
        .one(&orm(master))
        .await
    {
        Ok(found) => found.flatten().filter(|url| !url.is_empty()),
        Err(error) => {
            tracing::warn!(%error, "[calendar-booking] host picture lookup failed");
            None
        }
    }
}

/// A zone the mail can show times in: an IANA name, else none.
fn iana_zone(zone: Option<&str>) -> Option<String> {
    valid_zone(zone).filter(|zone| jiff::tz::TimeZone::get(zone).is_ok())
}

/// A booking page's zone as a valid zone name.
fn page_zone(page: &Value) -> String {
    Some(text(page, "timezone"))
        .filter(|zone| !zone.is_empty())
        .unwrap_or("UTC")
        .to_owned()
}

// ── the request bodies ─────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GuestBody {
    email: String,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateBody {
    booker_name: String,
    booker_email: String,
    start_time: String,
    end_time: String,
    #[serde(default)]
    answers: Option<HashMap<String, String>>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    guests: Option<Vec<GuestBody>>,
    #[serde(default)]
    timezone: Option<String>,
    #[serde(default)]
    locale: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RescheduleBody {
    start_time: String,
    end_time: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CancelBody {
    #[serde(default)]
    reason: Option<String>,
}

/// What a booking request says, checked.
#[derive(Debug, Clone, PartialEq, Eq)]
struct CreateInput {
    booker: Person,
    start: i64,
    end: i64,
    answers: HashMap<String, String>,
    notes: Option<String>,
    guests: Vec<Person>,
    timezone: Option<String>,
    locale: Option<String>,
}

fn email_ok(email: &str) -> bool {
    !email.is_empty() && email.chars().count() <= 255 && Format::Email.accepts(email)
}

/// An ISO instant with an offset, as milliseconds.
fn instant(text: &str) -> Option<i64> {
    let text = text.trim();
    if !Format::DatetimeOffset.accepts(text) {
        return None;
    }
    parse_date(text)
}

/// The time span of a request: a valid start and an end after it.
fn span(start: &str, end: &str) -> Option<(i64, i64)> {
    let (start, end) = (instant(start)?, instant(end)?);
    (end > start).then_some((start, end))
}

fn parse_create(body: &Bytes) -> Result<CreateInput, Response> {
    let body: CreateBody = read_body(body)?;
    let name = body.booker_name.trim().to_owned();
    let email = body.booker_email.trim().to_owned();
    let notes = body
        .notes
        .map(|notes| notes.trim().to_owned())
        .filter(|notes| !notes.is_empty());
    let guests = body.guests.unwrap_or_default();
    let (start, end) = span(&body.start_time, &body.end_time).ok_or_else(invalid_details)?;
    if name.is_empty()
        || name.chars().count() > 255
        || !email_ok(&email)
        || notes
            .as_ref()
            .is_some_and(|notes| notes.chars().count() > MAX_TEXT)
        || guests.len() > MAX_GUESTS
    {
        return Err(invalid_details());
    }
    let mut people = Vec::new();
    for guest in guests {
        let email = guest.email.trim().to_owned();
        let name = guest
            .name
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
        if !email_ok(&email) || name.as_ref().is_some_and(|n| n.chars().count() > 255) {
            return Err(invalid_details());
        }
        people.push(Person { email, name });
    }
    Ok(CreateInput {
        booker: Person {
            email,
            name: Some(name),
        },
        start,
        end,
        answers: body.answers.unwrap_or_default(),
        notes,
        guests: people,
        timezone: iana_zone(body.timezone.as_deref()),
        locale: body
            .locale
            .map(|locale| locale.trim().to_owned())
            .filter(|locale| !locale.is_empty() && locale.len() <= 35),
    })
}

// ── POST /pages/{workspace}/{pageSlug}/bookings ────────────────────────────

/// What the transaction of a new booking writes.
#[derive(Debug, Clone)]
struct NewBooking {
    page: Value,
    page_id: String,
    calendar_id: String,
    owner_id: String,
    event_id: String,
    booking_id: String,
    title: String,
    description: String,
    start: i64,
    end: i64,
    page_zone: String,
    booker_zone: String,
    booker: Person,
    guests: Vec<Person>,
    answers: Option<Map<String, Value>>,
    notes: Option<String>,
    event_location: Option<String>,
    is_virtual: bool,
    meeting_url: Option<String>,
    meeting: Option<NewMeeting>,
    now_ms: i64,
}

#[derive(Debug, Clone)]
struct NewMeeting {
    id: String,
    join_code: String,
    attendees: Value,
}

/// How the writes of a booking went.
enum Written {
    /// Someone else took the slot first.
    Taken,
    Done,
}

fn attendee_json(person: &Person, status: &str, role: &str) -> Value {
    json!({
        "email": person.email,
        "name": person.name,
        "status": status,
        "role": role,
    })
}

fn people_json(people: &[Person]) -> Value {
    Value::Array(
        people
            .iter()
            .map(|person| json!({ "email": person.email, "name": person.name }))
            .collect(),
    )
}

/// The event, the booking and the meeting, behind the host's lock and a
/// re-check of the slot, in the one transaction.
async fn write_new(conn: &mut PgConnection, plan: NewBooking) -> Result<Written, crate::Refusal> {
    let conn = OrmConn::new(conn);
    lock_host(&conn, text(&plan.page, "ownerId")).await?;
    if !slots::slot_is_available(
        &conn,
        &plan.page,
        plan.start,
        plan.end,
        &Exclude::default(),
        plan.now_ms,
    )
    .await?
    {
        return Ok(Written::Taken);
    }
    let stamp = now();
    let attendees: Vec<Value> =
        std::iter::once(attendee_json(&plan.booker, "accepted", "attendee"))
            .chain(
                plan.guests
                    .iter()
                    .map(|guest| attendee_json(guest, "invited", "guest")),
            )
            .collect();
    events::Entity::insert(events::ActiveModel {
        id: Set(plan.event_id.clone()),
        calendar_id: Set(plan.calendar_id.clone()),
        title: Set(plan.title.clone()),
        description: Set(Some(plan.description.clone())),
        type_: Set("meeting".to_owned()),
        start_time: Set(timestamp_at(plan.start)),
        end_time: Set(Some(timestamp_at(plan.end))),
        all_day: Set(Some(false)),
        timezone: Set(Some(plan.page_zone.clone())),
        location: Set(plan.event_location.clone()),
        is_virtual: Set(Some(plan.is_virtual)),
        meeting_url: Set(plan.meeting_url.clone()),
        status: Set("confirmed".to_owned()),
        priority: Set(Some("normal".to_owned())),
        organizer_id: Set(plan.owner_id.clone()),
        attendees: Set(Some(Value::Array(attendees))),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    })
    .exec_without_returning(&conn)
    .await?;
    bookings::Entity::insert(bookings::ActiveModel {
        id: Set(plan.booking_id.clone()),
        booking_page_id: Set(plan.page_id.clone()),
        calendar_event_id: Set(Some(plan.event_id.clone())),
        booker_name: Set(plan.booker.name.clone().unwrap_or_default()),
        booker_email: Set(plan.booker.email.clone()),
        start_time: Set(timestamp_at(plan.start)),
        end_time: Set(timestamp_at(plan.end)),
        status: Set("confirmed".to_owned()),
        answers: Set(plan.answers.clone().map(Value::Object)),
        notes: Set(plan.notes.clone()),
        guests: Set((!plan.guests.is_empty()).then(|| people_json(&plan.guests))),
        timezone: Set(Some(plan.booker_zone.clone())),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    })
    .exec_without_returning(&conn)
    .await?;
    if let Some(meeting) = &plan.meeting {
        meetings::Entity::insert(meetings::ActiveModel {
            id: Set(meeting.id.clone()),
            title: Set(plan.title.clone()),
            calendar_event_id: Set(Some(plan.event_id.clone())),
            organizer_id: Set(plan.owner_id.clone()),
            attendees: Set(Some(meeting.attendees.clone())),
            meeting_type: Set("video".to_owned()),
            status: Set("scheduled".to_owned()),
            access_type: Set("anyone_with_link".to_owned()),
            waiting_room: Set(Some(true)),
            allow_recording: Set(Some(false)),
            join_code: Set(Some(meeting.join_code.clone())),
            scheduled_start: Set(Some(timestamp_at(plan.start))),
            scheduled_end: Set(Some(timestamp_at(plan.end))),
            created_at: Set(stamp),
            updated_at: Set(stamp),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await?;
    }
    Ok(Written::Done)
}

/// What the mails of one booking are written from, besides the booking.
struct Context<'a> {
    state: &'a CalendarState,
    workspace: &'a Workspace,
    page: &'a Value,
    look: &'a Look,
    host: &'a Host,
}

/// The facts of one booking the mails are written from.
struct Facts {
    booking_id: String,
    event_id: String,
    booker: Person,
    guests: Vec<Person>,
    start: i64,
    end: i64,
    zone: String,
    locale: Option<String>,
    meeting_url: Option<String>,
    description: Option<String>,
    token: Option<String>,
}

/// What every mail about a booking is written from.
fn mail_of(context: &Context<'_>, facts: Facts) -> BookingMail {
    let Context {
        state,
        workspace,
        page,
        look,
        host,
    } = context;
    let links = env(state, "BOOKING_PORTAL_URL")
        .zip(facts.token.as_deref())
        .map(|(portal, token)| {
            let link = |action: &str| {
                manage_url(
                    &portal,
                    &workspace.reference,
                    text(page, "slug"),
                    &facts.booking_id,
                    token,
                    action,
                )
            };
            (link("reschedule"), link("cancel"))
        });
    BookingMail {
        brand: EmailBrand::Workspace {
            name: workspace.name.clone(),
            logo_url: look.logo_url.clone(),
            accent_color: look.accent_color.clone(),
        },
        locale: EmailLocale::resolve([facts.locale.as_deref(), look.language.as_deref()]),
        workspace_name: workspace.name.clone(),
        page_name: text(page, "name").to_owned(),
        host_name: host.name.clone(),
        host_email: host.email.clone(),
        event_id: facts.event_id,
        booker: facts.booker,
        guests: facts.guests,
        start: facts.start,
        end: facts.end,
        zone: facts.zone,
        location_type: page["locationType"].as_str().map(str::to_owned),
        location_value: page["locationValue"]
            .as_str()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned),
        meeting_url: facts.meeting_url,
        confirmation_message: page["confirmationMessage"]
            .as_str()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned),
        description: facts.description,
        links,
    }
}

/// The mail context of a workspace: its tenant database, its org id.
fn mail_context(state: &CalendarState, workspace: &Workspace) -> MailContext {
    MailContext::public(
        state,
        workspace.db.clone(),
        workspace
            .clerk_org_id
            .clone()
            .unwrap_or_else(|| workspace.id.clone()),
    )
}

/// The booking's people, from its row.
fn people_of(value: &Value) -> Vec<Person> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|guest| {
            Some(Person {
                email: guest["email"].as_str()?.to_owned(),
                name: guest["name"].as_str().map(str::to_owned),
            })
        })
        .collect()
}

/// The event's description: who booked, what they answered and noted.
fn describe(
    booker: &Person,
    questions: &[Question],
    answers: Option<&Map<String, Value>>,
    notes: Option<&str>,
) -> String {
    let mut lines = vec![format!(
        "Booked by {} ({})",
        booker.name.as_deref().unwrap_or_default(),
        booker.email
    )];
    lines.extend(answer_lines(questions, answers));
    if let Some(notes) = notes {
        lines.push(format!("Notes: {notes}"));
    }
    lines.join("\n")
}

fn booking_event(id: &str, page: &Value, email: &str, status: &str) -> Value {
    json!({
        "id": id,
        "bookingPageId": page["id"],
        "bookerEmail": email,
        "status": status,
    })
}

async fn create(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, page_slug)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    create_booking(&state, &headers, &workspace, &page_slug, &body)
        .await
        .unwrap_or_else(|response| response)
}

#[allow(clippy::too_many_lines)] // one request: check, write, tell, answer
async fn create_booking(
    state: &CalendarState,
    headers: &HeaderMap,
    workspace: &str,
    page_slug: &str,
    body: &Bytes,
) -> Result<Response, Response> {
    limit(state, headers, "create", CREATE_LIMIT).await?;
    // Before anything is written: a booking whose link cannot be signed
    // could never be managed.
    let secret = secret(state)?;
    let input = parse_create(body)?;
    let workspace = open_workspace(state, workspace).await?;
    let page = page_or_404(&workspace.db, page_slug).await?;
    let questions = parse_questions(&page["questions"]);
    let answers = resolve_answers(&questions, &input.answers).map_err(|()| invalid_answers())?;

    let page_id = text(&page, "id").to_owned();
    let owner_id = text(&page, "ownerId").to_owned();
    hourly_limit(
        state.cache.as_ref(),
        &format!("create:page:{}:{page_id}", workspace.id),
        PAGE_BOOKINGS_PER_HOUR,
    )
    .await?;
    mail_limit(state.cache.as_ref(), &input.booker.email, &input.guests).await?;
    let host = host_of(&workspace.db, &owner_id).await;
    let look = look_of(&workspace.db).await;
    let (calendar_id, calendar_created) = owner_calendar(&workspace.db, &owner_id)
        .await
        .map_err(|error| failed(&error, "owner calendar"))?;

    // Where it happens.
    let location_type = page["locationType"].as_str().unwrap_or_default().to_owned();
    let typed = Some(text(&page, "locationValue").trim())
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let video = location_type == "video";
    let own_meeting = video && typed.is_none();
    let event_id = generate_id("evt");
    let booking_id = generate_id("bkg");
    let meeting = if own_meeting {
        let join_code = new_join_code().ok_or_else(|| failed(&"no random bytes", "join code"))?;
        Some(NewMeeting {
            id: generate_id("mtg"),
            attendees: meeting_attendees(
                &owner_id,
                &host,
                host_avatar(state, &owner_id).await.as_deref(),
                &workspace.name,
                &input.booker,
                &input.guests,
            ),
            join_code,
        })
    } else {
        None
    };
    let meeting_url = match (&meeting, &typed) {
        (Some(meeting), _) => {
            let portal = env(state, "MEETING_PORTAL_URL");
            if portal.is_none() {
                tracing::warn!(
                    "[calendar-booking] MEETING_PORTAL_URL is not set: the join link of a booked meeting is the platform's"
                );
            }
            let platform = env(state, "PLATFORM_URL")
                .unwrap_or_else(|| platform_url(env(state, "ENVIRONMENT").as_deref()).to_owned());
            Some(join_url(
                portal.as_deref(),
                &platform,
                &workspace.id,
                &meeting.join_code,
            ))
        }
        (None, Some(value)) if video => Some(value.clone()),
        _ => None,
    };
    let event_location = if own_meeting {
        Some(WELDMEET_LOCATION.to_owned())
    } else {
        typed.clone()
    };
    let booker_zone = input.timezone.clone().unwrap_or_else(|| page_zone(&page));
    let title = format!(
        "{} with {}",
        text(&page, "name"),
        input.booker.name.as_deref().unwrap_or_default()
    );
    let description = describe(
        &input.booker,
        &questions,
        answers.as_ref(),
        input.notes.as_deref(),
    );

    let plan = NewBooking {
        page: page.clone(),
        page_id,
        calendar_id: calendar_id.clone(),
        owner_id: owner_id.clone(),
        event_id: event_id.clone(),
        booking_id: booking_id.clone(),
        title: title.clone(),
        description: description.clone(),
        start: input.start,
        end: input.end,
        page_zone: page_zone(&page),
        booker_zone: booker_zone.clone(),
        booker: input.booker.clone(),
        guests: input.guests.clone(),
        answers: answers.clone(),
        notes: input.notes.clone(),
        event_location,
        is_virtual: video,
        meeting_url: meeting_url.clone(),
        meeting: meeting.clone(),
        now_ms: now_ms(),
    };
    let written = atomically_with(&workspace.db, move |conn| {
        Box::pin(async move { write_new(conn, plan).await })
    })
    .await
    .map_err(|error| refusal(error, "booking write"))?;
    if matches!(written, Written::Taken) {
        return Err(slot_taken());
    }

    // The entity events, as the guest.
    let actor = guest_context(&workspace.id, &input.booker.email);
    let mut published = Vec::new();
    if calendar_created {
        published.push(EntityEvent::new(
            CALENDAR_CREATED,
            calendar_id.clone(),
            json!({ "id": calendar_id, "ownerId": owner_id }),
        ));
    }
    published.push(EntityEvent::new(
        CALENDAR_EVENT_CREATED,
        event_id.clone(),
        json!({
            "id": event_id,
            "title": title,
            "calendarId": calendar_id,
            "startAt": iso(input.start),
            "endAt": iso(input.end),
        }),
    ));
    published.push(EntityEvent::new(
        CALENDAR_BOOKING_CREATED,
        booking_id.clone(),
        booking_event(&booking_id, &page, &input.booker.email, "confirmed"),
    ));
    if let Some(meeting) = &meeting {
        published.push(EntityEvent::new(
            MEETING_CREATED,
            meeting.id.clone(),
            json!({
                "id": meeting.id,
                "title": title,
                "status": "scheduled",
                "hostId": owner_id,
            }),
        ));
    }
    publish_all_as(state, &actor, published);
    crate::crm::auto_add_booker(
        state,
        &workspace.db,
        &workspace.id,
        &input.booker,
        &owner_id,
    )
    .await;
    google::queue_booking_push(state, &workspace.db, &event_id, PushAction::Created);

    let token = sign(&secret, &workspace.id, &booking_id);
    let context = Context {
        state,
        workspace: &workspace,
        page: &page,
        look: &look,
        host: &host,
    };
    let mail = mail_of(
        &context,
        Facts {
            booking_id: booking_id.clone(),
            event_id,
            booker: input.booker,
            guests: input.guests,
            start: input.start,
            end: input.end,
            zone: booker_zone,
            locale: input.locale,
            meeting_url: meeting_url.clone(),
            description: Some(description),
            token: Some(token.clone()),
        },
    );
    let delivery = booking_mail::send(
        &mail_context(state, &workspace),
        &workspace.id,
        &mail,
        Kind::Confirmed,
    )
    .await;
    Ok(Created(json!({
        "bookingId": booking_id,
        "manageToken": token,
        "meetingUrl": meeting_url,
        "emailDelivery": delivery.as_str(),
    }))
    .into_response())
}

// ── the booker's own booking ───────────────────────────────────────────────

/// A booking the caller may manage: its row, its event's row, its page.
struct Managed {
    booking: Value,
    event: Option<Value>,
    page: Value,
}

/// The workspace, and the booking its bearer token opens. A wrong or missing
/// token is the same 401 whether or not the booking exists.
async fn open_booking(
    state: &CalendarState,
    headers: &HeaderMap,
    workspace: &str,
    booking_id: &str,
) -> Result<(Workspace, Managed), Response> {
    let secret = secret(state)?;
    let workspace = open_workspace(state, workspace).await?;
    let token = bearer(headers).ok_or_else(invalid_token)?;
    if !verify(&secret, &workspace.id, booking_id, token) {
        return Err(invalid_token());
    }
    let booking = booking_row(&workspace.db, booking_id)
        .await
        .map_err(|error| failed(&error, "booking lookup"))?
        .ok_or_else(not_found)?;
    let page = page_by_id(&workspace.db, text(&booking, "bookingPageId"))
        .await
        .map_err(|error| failed(&error, "booking page lookup"))?
        .ok_or_else(not_found)?;
    let event = match booking["calendarEventId"].as_str() {
        Some(id) => event_row(&workspace.db, id)
            .await
            .map_err(|error| failed(&error, "event lookup"))?,
        None => None,
    };
    Ok((
        workspace,
        Managed {
            booking,
            event,
            page,
        },
    ))
}

fn start_of(booking: &Value) -> i64 {
    millis_of(&booking["startTime"]).unwrap_or_default()
}

fn end_of(booking: &Value) -> i64 {
    millis_of(&booking["endTime"]).unwrap_or_default()
}

async fn view(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, booking_id)): Path<(String, String)>,
) -> Response {
    async {
        limit(&state, &headers, "view", VIEW_LIMIT).await?;
        let (workspace, managed) = open_booking(&state, &headers, &workspace, &booking_id).await?;
        let host = host_of(&workspace.db, text(&managed.page, "ownerId")).await;
        let look = look_of(&workspace.db).await;
        let booking = &managed.booking;
        let meeting_url = managed
            .event
            .as_ref()
            .and_then(|event| event["meetingUrl"].as_str())
            .filter(|url| !url.is_empty())
            .map_or(Value::Null, |url| json!(url));
        // The booking's own page, whatever it is called now or whether it is
        // still on: the link in the email keeps working.
        let mut page = page_json(&managed.page);
        page["bookable"] = json!(bookable(&managed.page));
        Ok(Data(json!({
            "booking": {
                "id": booking["id"],
                "status": booking["status"],
                "startTime": iso(start_of(booking)),
                "endTime": iso(end_of(booking)),
                "bookerName": booking["bookerName"],
                "guests": match &booking["guests"] {
                    Value::Array(list) => Value::Array(list.clone()),
                    _ => json!([]),
                },
                "timezone": booking["timezone"],
                "meetingUrl": meeting_url,
            },
            "page": page,
            "workspace": workspace_json(&workspace, &look),
            "host": host_json(&host, &workspace),
        }))
        .into_response())
    }
    .await
    .unwrap_or_else(|response| response)
}

/// The first language tag of the request's `Accept-Language` (`nl-BE` of
/// `nl-BE,nl;q=0.8`): the language the booker reads the portal in, which the
/// portal passes on. Cancel and reschedule mail goes out in it.
fn request_language(headers: &HeaderMap) -> Option<String> {
    let header = headers.get(ACCEPT_LANGUAGE)?.to_str().ok()?;
    let tag = header.split(',').next()?.split(';').next()?.trim();
    (!tag.is_empty() && tag != "*" && tag.len() <= 35).then(|| tag.to_owned())
}

/// The mail facts of an existing booking, in the request's language when it
/// names one.
fn facts_of(
    managed: &Managed,
    token: &str,
    booking_id: &str,
    (start, end): (i64, i64),
    headers: &HeaderMap,
) -> Facts {
    let booking = &managed.booking;
    let zone = iana_zone(booking["timezone"].as_str()).unwrap_or_else(|| page_zone(&managed.page));
    Facts {
        booking_id: booking_id.to_owned(),
        event_id: text(booking, "calendarEventId").to_owned(),
        booker: Person {
            email: text(booking, "bookerEmail").to_owned(),
            name: booking["bookerName"].as_str().map(str::to_owned),
        },
        guests: people_of(&booking["guests"]),
        start,
        end,
        zone,
        locale: request_language(headers),
        meeting_url: managed
            .event
            .as_ref()
            .and_then(|event| event["meetingUrl"].as_str())
            .filter(|url| !url.is_empty())
            .map(str::to_owned),
        description: managed
            .event
            .as_ref()
            .and_then(|event| event["description"].as_str())
            .map(str::to_owned),
        token: Some(token.to_owned()),
    }
}

/// Cancelled, or already past its start.
fn guard_state(managed: &Managed, cancelled_ok: bool) -> Result<(), Response> {
    if text(&managed.booking, "status") == "cancelled" && !cancelled_ok {
        return Err(booking_cancelled());
    }
    if start_of(&managed.booking) <= now_ms() {
        return Err(booking_started());
    }
    Ok(())
}

async fn cancel(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, booking_id)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    async {
        limit(&state, &headers, "cancel", MANAGE_LIMIT).await?;
        let (workspace, managed) = open_booking(&state, &headers, &workspace, &booking_id).await?;
        let body: CancelBody = if body.iter().all(u8::is_ascii_whitespace) {
            CancelBody::default()
        } else {
            read_body(&body)?
        };
        let reason = body
            .reason
            .map(|reason| reason.trim().to_owned())
            .filter(|reason| !reason.is_empty());
        if reason
            .as_ref()
            .is_some_and(|reason| reason.chars().count() > MAX_TEXT)
        {
            return Err(invalid_details());
        }
        let done = || {
            Data(json!({ "status": "cancelled", "emailDelivery": Delivery::Sent.as_str() }))
                .into_response()
        };
        // Cancelling twice is not an error, and sends nothing again.
        if text(&managed.booking, "status") == "cancelled" {
            return Ok(done());
        }
        guard_state(&managed, false)?;
        let was_open = cancel_rows(&workspace.db, &managed, reason).await?;
        if !was_open {
            return Ok(done());
        }
        let email = text(&managed.booking, "bookerEmail").to_owned();
        let actor = guest_context(&workspace.id, &email);
        let mut published = vec![EntityEvent::new(
            CALENDAR_BOOKING_CANCELLED,
            booking_id.clone(),
            booking_event(&booking_id, &managed.page, &email, "cancelled"),
        )];
        if let Some(event) = &managed.event {
            published.push(EntityEvent::new(
                CALENDAR_EVENT_CANCELLED,
                text(event, "id").to_owned(),
                json!({ "id": event["id"], "title": event["title"], "calendarId": event["calendarId"] }),
            ));
            publish_all_as(&state, &actor, published);
            google::queue_booking_push(
                &state,
                &workspace.db,
                text(event, "id"),
                PushAction::Deleted,
            );
            match crate::meetings::cancel_for_event(&workspace.db, text(event, "id")).await {
                Ok(changes) => crate::meetings::publish_changes_as(&state, &actor, &changes),
                Err(error) => tracing::error!(%error, "[calendar-booking] cancelling the meeting failed"),
            }
        } else {
            publish_all_as(&state, &actor, published);
        }
        let host = host_of(&workspace.db, text(&managed.page, "ownerId")).await;
        let look = look_of(&workspace.db).await;
        let context = Context {
            state: &state,
            workspace: &workspace,
            page: &managed.page,
            look: &look,
            host: &host,
        };
        let token = bearer(&headers).unwrap_or_default();
        let mail = mail_of(
            &context,
            facts_of(
                &managed,
                token,
                &booking_id,
                (start_of(&managed.booking), end_of(&managed.booking)),
                &headers,
            ),
        );
        let delivery = booking_mail::send(
            &mail_context(&state, &workspace),
            &workspace.id,
            &mail,
            Kind::Cancelled,
        )
        .await;
        Ok(Data(json!({ "status": "cancelled", "emailDelivery": delivery.as_str() })).into_response())
    }
    .await
    .unwrap_or_else(|response| response)
}

/// Mark the booking and its event cancelled, together; whether this call
/// was the one that did (a second caller at the same moment finds it done).
async fn cancel_rows(
    db: &PgPool,
    managed: &Managed,
    reason: Option<String>,
) -> Result<bool, Response> {
    let booking_id = text(&managed.booking, "id").to_owned();
    let event_id = managed
        .event
        .as_ref()
        .map(|event| text(event, "id").to_owned());
    atomically_with(db, move |conn| {
        Box::pin(async move {
            let conn = OrmConn::new(conn);
            let stamp = now();
            let result = bookings::Entity::update_many()
                .col_expr(bookings::Column::Status, Expr::value("cancelled"))
                .col_expr(bookings::Column::CancelledAt, Expr::value(stamp))
                .col_expr(bookings::Column::CancelReason, Expr::value(reason))
                .col_expr(bookings::Column::UpdatedAt, Expr::value(stamp))
                .filter(bookings::Column::Id.eq(booking_id.as_str()))
                .filter(bookings::Column::Status.ne("cancelled"))
                .exec(&conn)
                .await?;
            if result.rows_affected == 0 {
                return Ok::<_, crate::Refusal>(false);
            }
            if let Some(event_id) = event_id {
                events::Entity::update_many()
                    .col_expr(events::Column::Status, Expr::value("cancelled"))
                    .col_expr(events::Column::UpdatedAt, Expr::value(stamp))
                    .filter(events::Column::Id.eq(event_id.as_str()))
                    .exec(&conn)
                    .await?;
            }
            Ok(true)
        })
    })
    .await
    .map_err(|error| refusal(error, "cancelling the booking"))
}

#[allow(clippy::too_many_lines)] // one request: check, move, tell, answer
async fn reschedule(
    State(state): State<CalendarState>,
    headers: HeaderMap,
    Path((workspace, booking_id)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    async {
        limit(&state, &headers, "reschedule", MANAGE_LIMIT).await?;
        let (workspace, managed) = open_booking(&state, &headers, &workspace, &booking_id).await?;
        let body: RescheduleBody = read_body(&body)?;
        let (start, end) = span(&body.start_time, &body.end_time).ok_or_else(invalid_details)?;
        guard_state(&managed, false)?;
        // A page that is off or gone takes no more bookings.
        if !bookable(&managed.page) {
            return Err(not_found());
        }
        let Some(event) = managed.event.clone() else {
            return Err(not_found());
        };
        mail_limit(
            state.cache.as_ref(),
            text(&managed.booking, "bookerEmail"),
            &people_of(&managed.booking["guests"]),
        )
        .await?;
        let plan = Move {
            page: managed.page.clone(),
            booking_id: booking_id.clone(),
            event_id: text(&event, "id").to_owned(),
            start,
            end,
            now_ms: now_ms(),
        };
        let moved = atomically_with(&workspace.db, move |conn| {
            Box::pin(async move { write_move(conn, plan).await })
        })
        .await
        .map_err(|error| refusal(error, "moving the booking"))?;
        if !moved {
            return Err(slot_taken());
        }

        let email = text(&managed.booking, "bookerEmail").to_owned();
        let actor = guest_context(&workspace.id, &email);
        let after = event_row(&workspace.db, text(&event, "id"))
            .await
            .map_err(|error| failed(&error, "event lookup"))?
            .unwrap_or_else(|| event.clone());
        publish_all_as(
            &state,
            &actor,
            vec![
                EntityEvent::new(
                    CALENDAR_EVENT_UPDATED,
                    text(&event, "id").to_owned(),
                    json!({
                        "id": event["id"],
                        "title": event["title"],
                        "calendarId": event["calendarId"],
                        "startAt": iso(start),
                        "endAt": iso(end),
                    }),
                ),
                EntityEvent::new(
                    CALENDAR_BOOKING_UPDATED,
                    booking_id.clone(),
                    booking_event(&booking_id, &managed.page, &email, "confirmed"),
                ),
            ],
        );
        google::queue_booking_push(
            &state,
            &workspace.db,
            text(&event, "id"),
            PushAction::Updated,
        );
        match crate::meetings::sync_from_event(&workspace.db, &event, &after).await {
            Ok(changes) => crate::meetings::publish_changes_as(&state, &actor, &changes),
            Err(error) => tracing::error!(%error, "[calendar-booking] syncing the meeting failed"),
        }

        let host = host_of(&workspace.db, text(&managed.page, "ownerId")).await;
        let look = look_of(&workspace.db).await;
        let context = Context {
            state: &state,
            workspace: &workspace,
            page: &managed.page,
            look: &look,
            host: &host,
        };
        let token = bearer(&headers).unwrap_or_default().to_owned();
        let mail = mail_of(
            &context,
            facts_of(&managed, &token, &booking_id, (start, end), &headers),
        );
        let meeting_url = mail.meeting_url.clone();
        let delivery = booking_mail::send(
            &mail_context(&state, &workspace),
            &workspace.id,
            &mail,
            Kind::Rescheduled,
        )
        .await;
        Ok(Created(json!({
            "bookingId": booking_id,
            "manageToken": token,
            "meetingUrl": meeting_url,
            "emailDelivery": delivery.as_str(),
        }))
        .into_response())
    }
    .await
    .unwrap_or_else(|response| response)
}

/// What the transaction of a reschedule writes.
#[derive(Debug, Clone)]
struct Move {
    page: Value,
    booking_id: String,
    event_id: String,
    start: i64,
    end: i64,
    now_ms: i64,
}

/// Move the booking and its event, behind the host's lock; `false` when the
/// new slot is not free (the booking's own old slot does not count).
async fn write_move(conn: &mut PgConnection, plan: Move) -> Result<bool, crate::Refusal> {
    let conn = OrmConn::new(conn);
    lock_host(&conn, text(&plan.page, "ownerId")).await?;
    let exclude = Exclude {
        event_id: Some(plan.event_id.clone()),
        booking_id: Some(plan.booking_id.clone()),
    };
    if !slots::slot_is_available(
        &conn,
        &plan.page,
        plan.start,
        plan.end,
        &exclude,
        plan.now_ms,
    )
    .await?
    {
        return Ok(false);
    }
    let stamp = now();
    events::Entity::update_many()
        .col_expr(
            events::Column::StartTime,
            Expr::value(timestamp_at(plan.start)),
        )
        .col_expr(events::Column::EndTime, Expr::value(timestamp_at(plan.end)))
        .col_expr(events::Column::UpdatedAt, Expr::value(stamp))
        .filter(events::Column::Id.eq(plan.event_id.as_str()))
        .exec(&conn)
        .await?;
    bookings::Entity::update_many()
        .col_expr(
            bookings::Column::StartTime,
            Expr::value(timestamp_at(plan.start)),
        )
        .col_expr(
            bookings::Column::EndTime,
            Expr::value(timestamp_at(plan.end)),
        )
        .col_expr(bookings::Column::UpdatedAt, Expr::value(stamp))
        .filter(bookings::Column::Id.eq(plan.booking_id.as_str()))
        .exec(&conn)
        .await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Outcome;

    fn q(id: &str, kind: &str, required: bool, options: Option<&[&str]>) -> Question {
        Question {
            id: id.to_owned(),
            label: format!("Label {id}"),
            kind: kind.to_owned(),
            required,
            options: options.map(|o| o.iter().map(|s| (*s).to_owned()).collect()),
        }
    }

    #[test]
    fn a_token_opens_its_own_booking_only() {
        let token = sign("secret", "ws_1", "bkg_1");
        assert!(verify("secret", "ws_1", "bkg_1", &token));
        assert!(!verify("secret", "ws_1", "bkg_2", &token), "other booking");
        assert!(
            !verify("secret", "ws_2", "bkg_1", &token),
            "other workspace"
        );
        assert!(!verify("other", "ws_1", "bkg_1", &token), "other secret");
        let mut tampered = token.clone();
        tampered.replace_range(..1, if token.starts_with('A') { "B" } else { "A" });
        assert!(!verify("secret", "ws_1", "bkg_1", &tampered), "tampered");
        assert!(!verify("secret", "ws_1", "bkg_1", ""), "empty");
        assert!(
            !verify("secret", "ws_1", "bkg_1", "not base64 !!"),
            "garbage"
        );
        assert!(!token.contains(['+', '/', '=']), "url safe, unpadded");
    }

    #[test]
    fn a_page_that_is_off_or_deleted_takes_no_more_bookings() {
        assert!(bookable(&json!({ "isActive": true, "deletedAt": null })));
        assert!(bookable(&json!({})), "no switch is on");
        assert!(!bookable(&json!({ "isActive": false, "deletedAt": null })));
        assert!(!bookable(
            &json!({ "isActive": true, "deletedAt": "2026-12-20T10:00:00Z" })
        ));
    }

    #[test]
    fn cancel_and_reschedule_mail_follow_the_portal_language() {
        let with = |value: &'static str| {
            let mut headers = HeaderMap::new();
            headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static(value));
            request_language(&headers)
        };
        assert_eq!(with("nl-BE,nl;q=0.8,en;q=0.5").as_deref(), Some("nl-BE"));
        assert_eq!(with("fr;q=0.9").as_deref(), Some("fr"));
        assert_eq!(with("*"), None);
        assert_eq!(with(" "), None);
        assert_eq!(request_language(&HeaderMap::new()), None);
    }

    #[test]
    fn a_bearer_header_is_read() {
        let mut headers = HeaderMap::new();
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer abc"));
        assert_eq!(bearer(&headers), Some("abc"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert_eq!(bearer(&headers), None);
    }

    #[test]
    fn links_name_an_id_or_a_slug() {
        assert_eq!(
            classify("acme-1"),
            Some(Reference::Slug("acme-1".to_owned()))
        );
        assert_eq!(classify("ACME"), Some(Reference::Slug("acme".to_owned())));
        assert_eq!(classify("ws_abc"), Some(Reference::Id("ws_abc".to_owned())));
        assert_eq!(
            classify("org_abc"),
            Some(Reference::Id("org_abc".to_owned()))
        );
        assert_eq!(classify(""), None);
        assert_eq!(classify("a b"), None);
        assert_eq!(classify("../x"), None);
    }

    #[tokio::test]
    async fn one_address_is_mailed_a_limited_number_of_times_an_hour() {
        let cache: Arc<dyn DynCache> = Arc::new(weldsuite_ports::MemoryCache::new());
        let guests = [Person {
            email: "Guest@x.test".to_owned(),
            name: None,
        }];
        for booker in 0..MAILS_PER_ADDRESS_PER_HOUR {
            let booker = format!("booker{booker}@x.test");
            assert!(mail_limit(Some(&cache), &booker, &guests).await.is_ok());
        }
        assert!(
            mail_limit(Some(&cache), "other@x.test", &guests)
                .await
                .is_err()
        );
        assert!(mail_limit(Some(&cache), "other@x.test", &[]).await.is_ok());
    }

    #[test]
    fn answers_keep_only_the_pages_questions() {
        let questions = vec![
            q("a", "text", true, None),
            q("b", "select", false, Some(&["x", "y"])),
            q("c", "text", false, None),
        ];
        let sent = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect::<HashMap<_, _>>()
        };
        let ok = resolve_answers(
            &questions,
            &sent(&[("a", " hi "), ("b", "x"), ("zzz", "ignored")]),
        )
        .expect("valid")
        .expect("some answers");
        assert_eq!(ok.len(), 2);
        assert_eq!(ok["a"], "hi");
        assert_eq!(ok["b"], "x");
        assert!(
            resolve_answers(&questions, &sent(&[("b", "x")])).is_err(),
            "required"
        );
        assert!(
            resolve_answers(&questions, &sent(&[("a", "  ")])).is_err(),
            "blank required"
        );
        assert!(
            resolve_answers(&questions, &sent(&[("a", "1"), ("b", "z")])).is_err(),
            "option"
        );
        let long = "x".repeat(MAX_TEXT + 50);
        let capped = resolve_answers(&questions, &sent(&[("a", &long)]))
            .expect("ok")
            .expect("some");
        assert_eq!(
            capped["a"].as_str().map(|s| s.chars().count()),
            Some(MAX_TEXT)
        );
        assert_eq!(
            resolve_answers(&[q("c", "text", false, None)], &HashMap::new()),
            Ok(None)
        );
        let lines = answer_lines(&questions, Some(&ok));
        assert_eq!(lines, ["Label a: hi", "Label b: x"]);
    }

    #[test]
    fn the_join_code_and_link_have_the_meeting_portals_shape() {
        assert_eq!(join_code(&[0, 1, 2, 3, 4, 5, 6, 7, 8]), "wm-abc-def-ghi");
        let code = new_join_code().expect("random");
        let parts: Vec<&str> = code.split('-').collect();
        assert_eq!(parts.len(), 4);
        assert_eq!(parts[0], "wm");
        assert!(
            parts[1..]
                .iter()
                .all(|p| p.len() == 3 && p.bytes().all(|b| b.is_ascii_lowercase()))
        );
        assert_eq!(
            join_url(
                Some("https://meet.test/"),
                "https://app.test",
                "ws_1",
                "wm-abc-def-ghi"
            ),
            "https://meet.test/ws_1/wm-abc-def-ghi"
        );
        assert_eq!(
            join_url(None, "https://app.test/", "ws_1", "wm-abc-def-ghi"),
            "https://app.test/w/ws_1/weldmeet/join/wm-abc-def-ghi"
        );
    }

    #[test]
    fn manage_links_carry_the_booking_and_token() {
        assert_eq!(
            manage_url(
                "https://book.test/",
                "acme",
                "intro call",
                "bkg_1",
                "tok",
                "cancel"
            ),
            "https://book.test/acme/intro%20call?booking=bkg_1&token=tok&action=cancel"
        );
    }

    #[test]
    fn a_request_is_checked() {
        let body = |value: Value| Bytes::from(value.to_string());
        let good = json!({
            "bookerName": " Lisa ",
            "bookerEmail": "lisa@example.com",
            "startTime": "2030-03-05T09:00:00.000Z",
            "endTime": "2030-03-05T09:30:00.000Z",
            "guests": [{ "email": "bob@example.com", "name": "Bob" }],
            "timezone": "Europe/Amsterdam",
            "notes": " hi ",
        });
        let input = parse_create(&body(good.clone())).expect("valid");
        assert_eq!(input.booker.name.as_deref(), Some("Lisa"));
        assert_eq!(input.end - input.start, 30 * 60_000);
        assert_eq!(input.timezone.as_deref(), Some("Europe/Amsterdam"));
        assert_eq!(input.notes.as_deref(), Some("hi"));
        let bad = |key: &str, value: Value| {
            let mut body_value = good.clone();
            body_value[key] = value;
            parse_create(&body(body_value)).is_err()
        };
        assert!(bad("bookerName", json!("  ")));
        assert!(bad("bookerEmail", json!("nope")));
        assert!(bad("startTime", json!("tomorrow")));
        assert!(
            bad("endTime", json!("2030-03-05T08:00:00.000Z")),
            "end before start"
        );
        assert!(bad("notes", json!("x".repeat(MAX_TEXT + 1))));
        assert!(bad(
            "guests",
            json!(
                (0..=MAX_GUESTS)
                    .map(|i| json!({"email": format!("g{i}@example.com")}))
                    .collect::<Vec<_>>()
            )
        ));
        assert!(bad("guests", json!([{ "email": "nope" }])));
        assert!(parse_create(&Bytes::from_static(b"{")).is_err());
        // An invalid zone is ignored, not an error.
        let mut odd = good;
        odd["timezone"] = json!("Mars/Base");
        assert_eq!(parse_create(&body(odd)).expect("valid").timezone, None);
    }

    #[test]
    fn a_body_is_read_as_a_tree_then_as_the_request() {
        let moved: RescheduleBody =
            read_body(br#"{"startTime":"2030-03-05T09:30:00Z","endTime":"2030-03-05T10:00:00Z"}"#)
                .expect("a request");
        assert_eq!(moved.start_time, "2030-03-05T09:30:00Z");
        let cancel: CancelBody = read_body(br#"{"reason":"Ill"}"#).expect("a request");
        assert_eq!(cancel.reason.as_deref(), Some("Ill"));
        for bad in [
            &b""[..],
            b"{",
            b"not json",
            br#"{"startTime":"2030-03-05T09:30:00Z"}"#,
        ] {
            let refused = read_body::<RescheduleBody>(bad).expect_err("refused");
            assert_eq!(refused.status(), StatusCode::BAD_REQUEST, "{bad:?}");
        }
    }

    #[test]
    fn dates_are_real_calendar_days() {
        assert!(is_calendar_date("2030-02-28"));
        assert!(is_calendar_date("2028-02-29"));
        assert!(!is_calendar_date("2030-02-30"));
        assert!(!is_calendar_date("2030-2-3"));
        assert!(!is_calendar_date("20300203"));
        assert!(!is_calendar_date("2030-13-01"));
    }

    #[test]
    fn the_page_never_shows_its_owner_or_cap() {
        let page = json!({
            "id": "bkp_1", "name": "Intro", "slug": "intro", "ownerId": "user_1",
            "maxBookingsPerDay": 3, "locationType": "video", "locationValue": " ",
            "availability": null, "dateOverrides": null, "questions": [
                { "id": "a", "label": "Why", "type": "text", "required": true }
            ],
            "minNotice": 60, "maxAdvance": 30, "duration": 30, "timezone": "Europe/Amsterdam",
            "color": null, "description": null, "confirmationMessage": null,
        });
        let shown = page_json(&page);
        assert!(shown.get("ownerId").is_none() && shown.get("maxBookingsPerDay").is_none());
        assert_eq!(shown["locationValue"], Value::Null);
        assert_eq!(shown["availability"], json!({}));
        assert_eq!(shown["dateOverrides"], json!([]));
        assert_eq!(shown["questions"][0]["id"], "a");
    }

    #[test]
    fn the_meeting_has_the_host_the_booker_and_each_guest_once() {
        let host = Host {
            name: Some("Mark".to_owned()),
            email: Some("mark@acme.test".to_owned()),
        };
        let person = |email: &str| Person {
            email: email.to_owned(),
            name: None,
        };
        let attendees = meeting_attendees(
            "user_1",
            &host,
            Some("https://img.test/m.png"),
            "Acme",
            &person("lisa@x.test"),
            &[
                person("LISA@x.test"),
                person("mark@acme.test"),
                person("bob@x.test"),
            ],
        );
        let list = attendees.as_array().expect("list");
        assert_eq!(list.len(), 3);
        assert_eq!(list[0]["role"], "organizer");
        assert_eq!(list[0]["avatar"], "https://img.test/m.png");
        assert_eq!(list[1]["status"], "accepted");
        assert_eq!(list[2]["email"], "bob@x.test");
        assert_eq!(list[2]["status"], "pending");
    }

    /// The slot rules a booking relies on, against a real tenant database:
    /// the booking being moved does not block its own slot, a time off the
    /// page's grid or on top of another event is refused. Runs when
    /// `WELDSUITE_TEST_TENANT_URL` is set.
    #[tokio::test]
    #[allow(clippy::disallowed_methods, reason = "fixtures are SQL")]
    async fn slot_rules_hold_on_a_real_tenant() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 2).expect("tenant pool");
        sqlx::raw_sql(
            r"
delete from calendar_events where calendar_id = 'cal_bookpub';
delete from calendars where id = 'cal_bookpub';
insert into calendars (id, name, owner_id, is_default, is_active)
    values ('cal_bookpub', 'Bookings', 'user_bookpub', true, true);
insert into calendar_events (id, title, type, start_time, end_time, status, calendar_id, organizer_id)
    values ('evt_bookpub', 'Busy', 'meeting', '2030-03-05 09:00:00', '2030-03-05 09:30:00',
            'confirmed', 'cal_bookpub', 'user_bookpub');
",
        )
        .execute(&db)
        .await
        .expect("fixtures");
        let page = json!({
            "id": "bkp_bookpub", "ownerId": "user_bookpub", "duration": 30,
            "timezone": "Europe/Amsterdam", "minNotice": 0, "bufferBefore": 0, "bufferAfter": 0,
            "availability": { "tuesday": [{ "start": "09:00", "end": "12:00" }] },
            "dateOverrides": [],
        });
        let at = |text: &str| parse_date(text).expect("date");
        let now = at("2030-03-01T00:00:00Z");
        let conn = orm(&db);
        let busy = (at("2030-03-05T09:00:00Z"), at("2030-03-05T09:30:00Z"));
        let free = (at("2030-03-05T09:30:00Z"), at("2030-03-05T10:00:00Z"));
        let off_grid = (at("2030-03-05T09:40:00Z"), at("2030-03-05T10:10:00Z"));
        let none = Exclude::default();
        let own = Exclude {
            event_id: Some("evt_bookpub".to_owned()),
            booking_id: None,
        };
        let ok = |result: Outcome<bool>| result.ok().expect("rules ran");
        assert!(!ok(slots::slot_is_available(
            &conn, &page, busy.0, busy.1, &none, now
        )
        .await));
        assert!(ok(slots::slot_is_available(
            &conn, &page, busy.0, busy.1, &own, now
        )
        .await));
        assert!(ok(slots::slot_is_available(
            &conn, &page, free.0, free.1, &none, now
        )
        .await));
        assert!(!ok(slots::slot_is_available(
            &conn, &page, off_grid.0, off_grid.1, &none, now
        )
        .await));
        let day = slots::slots_on(&conn, &page, "2030-03-05", now, &none)
            .await
            .ok()
            .expect("slots");
        // 09:00-12:00 in Amsterdam is 08:00-11:00 UTC in March: six slots,
        // the third of which is the busy event.
        assert_eq!(day.len(), 6);
        assert_eq!(day[0]["start"], iso(at("2030-03-05T08:00:00Z")));
        let available = |start: i64| {
            day.iter()
                .find(|slot| slot["start"] == iso(start))
                .map(|slot| slot["available"].clone())
        };
        assert_eq!(available(busy.0), Some(json!(false)));
        assert_eq!(available(free.0), Some(json!(true)));
        assert_eq!(available(at("2030-03-05T08:00:00Z")), Some(json!(true)));
        // A day with no window offers nothing.
        let empty = slots::slots_on(&conn, &page, "2030-03-06", now, &none)
            .await
            .ok()
            .expect("slots");
        assert_eq!(empty.len(), 0);
        sqlx::raw_sql(
            "delete from calendar_events where calendar_id = 'cal_bookpub'; delete from calendars where id = 'cal_bookpub';",
        )
        .execute(&db)
        .await
        .expect("cleanup");
    }

    /// A booking puts the booker in WeldCRM, owned by the host, and not the
    /// guests they bring. Runs when `WELDSUITE_TEST_MASTER_URL` and
    /// `WELDSUITE_TEST_TENANT_URL` are set.
    #[tokio::test]
    #[allow(clippy::disallowed_methods, reason = "fixtures are SQL")]
    async fn a_booking_adds_the_booker_to_the_crm() {
        let (Ok(master), Ok(tenant)) = (
            std::env::var("WELDSUITE_TEST_MASTER_URL"),
            std::env::var("WELDSUITE_TEST_TENANT_URL"),
        ) else {
            eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&master, 2).expect("master pool");
        let db = weldsuite_db::master_pool(&tenant, 4).expect("tenant pool");
        let clean = r"
delete from calendar_bookings where booking_page_id = 'bkp_bookcrm';
delete from calendar_booking_pages where id = 'bkp_bookcrm';
delete from calendar_events where organizer_id = 'user_bookcrm' or calendar_id = 'cal_bookcrm';
delete from calendars where id = 'cal_bookcrm';
delete from parties where person_id in (select id from people where email like '%@bookcrm.test');
delete from people where email like '%@bookcrm.test';
delete from workspace_members where id = 'wm_bookcrm';
";
        sqlx::raw_sql(clean).execute(&db).await.expect("clean");
        sqlx::raw_sql(
            r#"
insert into calendars (id, name, owner_id, is_default, is_active)
    values ('cal_bookcrm', 'Bookings', 'user_bookcrm', true, true);
insert into workspace_members (id, user_id, email)
    values ('wm_bookcrm', 'user_bookcrm', 'host@bookcrm-ours.test');
insert into calendar_booking_pages
    (id, name, slug, owner_id, duration, availability, timezone, location_type, location_value)
    values ('bkp_bookcrm', 'Intro', 'intro-bookcrm', 'user_bookcrm', 30,
        '{"monday":[{"start":"00:00","end":"23:30"}],"tuesday":[{"start":"00:00","end":"23:30"}],"wednesday":[{"start":"00:00","end":"23:30"}],"thursday":[{"start":"00:00","end":"23:30"}],"friday":[{"start":"00:00","end":"23:30"}],"saturday":[{"start":"00:00","end":"23:30"}],"sunday":[{"start":"00:00","end":"23:30"}]}',
        'UTC', 'phone', '+31 20 000 0000');
"#,
        )
        .execute(&db)
        .await
        .expect("fixtures");
        sqlx::raw_sql(
            "insert into workspaces (id, name, slug) values ('ws_bookcrm', 'Book', 'ws-bookcrm') \
             on conflict do nothing",
        )
        .execute(&master)
        .await
        .expect("workspace");

        let tenant_db = db.clone();
        let state = CalendarState {
            events: weldsuite_events::EntityEventPublisher::new(
                None,
                weldsuite_events::TaskTracker::new(),
            ),
            google: None,
            master: Some(master.clone()),
            env: std::sync::Arc::new(HashMap::from([(
                SECRET_NAME.to_owned(),
                "a-booking-secret".to_owned(),
            )])),
            outbound: weldsuite_mail_domain::outbound::OutboundBindings::default(),
            cache: None,
            tenants: Some(std::sync::Arc::new(move |_| {
                let db = tenant_db.clone();
                Box::pin(async move { Ok(db) })
            })),
            trusted_proxies: 0,
        };
        // Tomorrow at noon, on the page's grid.
        let day = 86_400_000;
        let start = (now_ms() / day + 1) * day + day / 2;
        let body = json!({
            "bookerName": "Jan Jansen", "bookerEmail": "jan@bookcrm.test",
            "startTime": iso(start), "endTime": iso(start + 30 * 60_000),
            "guests": [{ "email": "guest@bookcrm.test" }],
        });
        let answer = create_booking(
            &state,
            &HeaderMap::new(),
            "ws_bookcrm",
            "intro-bookcrm",
            &Bytes::from(body.to_string()),
        )
        .await
        .unwrap_or_else(|refused| refused);
        assert_eq!(answer.status(), http::StatusCode::CREATED);
        let added: Vec<(String, bool, Option<String>, Option<String>)> = sqlx::query_as(
            "select email, in_crm, source, owner_id from people where email like '%@bookcrm.test'",
        )
        .fetch_all(&db)
        .await
        .expect("people");
        assert_eq!(
            added,
            vec![(
                "jan@bookcrm.test".to_owned(),
                true,
                Some("weldcalendar".to_owned()),
                Some("user_bookcrm".to_owned()),
            )]
        );
        sqlx::raw_sql(clean).execute(&db).await.expect("clean");
        sqlx::raw_sql("delete from workspaces where id = 'ws_bookcrm'")
            .execute(&master)
            .await
            .expect("clean");
    }
}
