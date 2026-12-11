//! WeldDrive's public file links: a link anyone can open without signing in,
//! with an optional password, expiry date and download switch, and the
//! workspace's switch that allows them (Settings → Apps → WeldDrive).
//!
//! Members, behind the session, on a file they own or edit
//! (`/api/files/:id/public-link`):
//!
//!   GET    → `{ allowed, linkable, configured, link }`: the link, or `null`
//!   PUT    → `{ password?, expiresAt?, allowDownload? }`: creates the link or
//!            changes it; `password: null` removes the password
//!   DELETE → turns the link off (204)
//!
//! `/api/drive/settings`: `GET` (`files:read`) and `PUT` (`settings:manage`)
//! `{ allowPublicLinks }`. Turning public links off deletes every link.
//!
//! Visitors, no session (`/public/drive/links/:token`): the token is the
//! credential, and the access token the password gives (`?access=` or a
//! bearer header) the second one.
//!
//!   GET          → `{ needsPassword, allowDownload, expiresAt, file? }`;
//!                  `file` only without a password or once it was given
//!   POST /unlock → `{ password }` → `{ access, expiresAt }`
//!   GET /content → the file; `?download=1` as an attachment. With
//!                  downloads off, only an image, PDF, video or audio,
//!                  which the page shows itself
//!
//! Anything wrong (a malformed or unknown token, a deleted link or file, a
//! suspended workspace, public links turned off) is the same 404; an expired
//! link is a 410 `LINK_EXPIRED`, so the page can say so. Requests are
//! limited per address, and answers are never cached.
//!
//! A token is `<link id>.<MAC>`: HMAC-SHA256 under `STORAGE_SIGNING_KEY` of
//! the workspace and the link, so the Share dialog can show it again while
//! nothing secret is stored. The master `drive_link_registry` maps the id to
//! the workspace. A new signing key changes every link's address. The
//! password is PBKDF2-HMAC-SHA256, which needs no key.

use std::num::NonZeroU32;
use std::sync::Arc;
use std::time::Duration;

use aws_lc_rs::{constant_time, digest, hmac, pbkdf2};
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use http::header::{
    ACCEPT_RANGES, AUTHORIZATION, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH,
    CONTENT_RANGE, CONTENT_TYPE, RANGE,
};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_catalogs::entity_events::{
    DRIVE_SETTINGS_UPDATED, FILE_LINK_CREATED, FILE_LINK_DELETED, FILE_LINK_UPDATED,
};
use weldsuite_core_domain::files as files_db;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::client_ip::forwarded_client_ip;
use weldsuite_kit::validation::json_body;
use weldsuite_kit::{ApiError, Data, NoContent, generate_id};
use weldsuite_ports::{BoxFuture, ByteRange, DynCache, FileStores, PortError, RangedObject};
use weldsuite_schema::master::drive_link_registry as registry;
use weldsuite_schema::tenant::{drive_links as links, system_settings};

use crate::files::{open_file, resolve_stored_content};
use crate::{
    Caller, CoreFilesState, Fail, answer, encode_uri_component, is_workspace_object_key,
    query_param,
};

/// The id prefix of a link (`dlk_…`).
const LINK_PREFIX: &str = "dlk";
/// Bytes of the MAC a token carries (128 bits).
const MAC_BYTES: usize = 16;
/// PBKDF2-HMAC-SHA256 rounds for a new password (OWASP's 2023 advice).
const PBKDF2_ROUNDS: u32 = 600_000;
/// More than this in a stored hash is refused, not computed.
const MAX_PBKDF2_ROUNDS: u32 = 10_000_000;
/// How long an access token from the password lasts.
const ACCESS_SECONDS: i64 = 12 * 60 * 60;
const MIN_PASSWORD: usize = 6;
const MAX_PASSWORD: usize = 128;
/// A visitor's views of one link are counted once per this many seconds.
const VIEW_WINDOW_SECONDS: u64 = 30 * 60;
/// Their downloads of one link, once per this many.
const DOWNLOAD_WINDOW_SECONDS: u64 = 60;

/// `system_settings.key` of WeldDrive's settings.
const SETTINGS_KEY: &str = "welddrive.settings";

const NOT_CONFIGURED: &str = "Public links are not configured";
const TURNED_OFF: &str = "Public links are turned off for this workspace";
const NOT_LINKABLE: &str = "Only a file uploaded to WeldDrive can get a public link";

// ── Settings ───────────────────────────────────────────────────────────────

/// Settings → Apps → WeldDrive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct DriveSettings {
    pub(crate) allow_public_links: bool,
}

impl Default for DriveSettings {
    fn default() -> Self {
        Self {
            allow_public_links: true,
        }
    }
}

/// The workspace's settings, the defaults where none are stored.
pub(crate) async fn load_settings(db: &PgPool) -> Result<DriveSettings, DbErr> {
    let row = system_settings::Entity::find()
        .filter(system_settings::Column::Key.eq(SETTINGS_KEY))
        .one(&orm(db))
        .await?;
    Ok(row
        .and_then(|row| row.value)
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default())
}

async fn save_settings(db: &PgPool, settings: DriveSettings, user_id: &str) -> Result<(), DbErr> {
    use system_settings::Column;
    let value = serde_json::to_value(settings).unwrap_or(Value::Null);
    system_settings::Entity::insert(system_settings::ActiveModel {
        id: Set(generate_id("set")),
        key: Set(SETTINGS_KEY.to_owned()),
        category: Set("welddrive".to_owned()),
        value: Set(Some(value)),
        data_type: Set(Some("json".to_owned())),
        updated_by: Set(Some(user_id.to_owned())),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(Column::Key)
            .update_columns([Column::Value, Column::UpdatedBy])
            .value(Column::UpdatedAt, Expr::current_timestamp())
            .to_owned(),
    )
    .exec_without_returning(&orm(db))
    .await?;
    Ok(())
}

/// `GET /api/drive/settings`: any member, the Share dialog reads it.
pub(crate) async fn settings(caller: Caller) -> Response {
    answer(
        async {
            let settings = load_settings(&caller.db).await?;
            Ok(Data(settings).into_response())
        }
        .await,
        "Failed to load WeldDrive settings",
    )
}

/// `PUT /api/drive/settings`: `{ allowPublicLinks? }`. Turning public links
/// off deletes every link at once, here and in the registry.
pub(crate) async fn update_settings(
    State(state): State<CoreFilesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let patch = object_body(&headers, &body)?;
            let mut settings = load_settings(&caller.db).await?;
            let was_allowed = settings.allow_public_links;
            if let Some(value) = patch.get("allowPublicLinks") {
                settings.allow_public_links = value.as_bool().ok_or_else(|| {
                    ApiError::bad_request("allowPublicLinks must be true or false")
                })?;
            }
            let user_id = caller.user_id.clone().unwrap_or_default();
            save_settings(&caller.db, settings, &user_id).await?;
            if was_allowed && !settings.allow_public_links {
                if let Some(master) = caller.master(&state) {
                    registry::Entity::delete_many()
                        .filter(registry::Column::WorkspaceId.eq(&caller.workspace_id))
                        .exec(&orm(&master))
                        .await?;
                }
                let removed = links::Entity::delete_many()
                    .exec_with_returning(&orm(&caller.db))
                    .await?;
                for link in &removed {
                    caller.publish(&state, FILE_LINK_DELETED, &link.id, &event_data(link));
                }
            }
            caller.publish(
                &state,
                DRIVE_SETTINGS_UPDATED,
                &caller.workspace_id,
                &json!({ "allowPublicLinks": settings.allow_public_links }),
            );
            Ok(Data(settings).into_response())
        }
        .await,
        "Failed to update WeldDrive settings",
    )
}

// ── Tokens and passwords ───────────────────────────────────────────────────

fn mac(secret: &str, message: &str) -> hmac::Tag {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    hmac::sign(&key, message.as_bytes())
}

fn token_message(workspace_id: &str, link_id: &str) -> String {
    format!("ws-drive-link:v1:{workspace_id}:{link_id}")
}

/// The link's token: its id and a MAC of the workspace and the id.
pub(crate) fn link_token(secret: &str, workspace_id: &str, link_id: &str) -> String {
    let tag = mac(secret, &token_message(workspace_id, link_id));
    format!(
        "{link_id}.{}",
        URL_SAFE_NO_PAD.encode(&tag.as_ref()[..MAC_BYTES])
    )
}

/// The link id a well-formed token names, and its MAC. `None` for anything
/// else.
fn parse_token(token: &str) -> Option<(&str, Vec<u8>)> {
    let (id, mac) = token.split_once('.')?;
    let well_formed_id = id.len() <= 30
        && id
            .strip_prefix(LINK_PREFIX)
            .and_then(|rest| rest.strip_prefix('_'))
            .is_some_and(|rest| {
                !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric())
            });
    if !well_formed_id {
        return None;
    }
    let mac = URL_SAFE_NO_PAD.decode(mac).ok()?;
    (mac.len() == MAC_BYTES).then_some((id, mac))
}

/// The token's MAC is the one this key gives the workspace and the link.
fn token_matches(secret: &str, workspace_id: &str, link_id: &str, given: &[u8]) -> bool {
    let tag = mac(secret, &token_message(workspace_id, link_id));
    constant_time::verify_slices_are_equal(&tag.as_ref()[..MAC_BYTES], given).is_ok()
}

fn rounds(count: u32) -> NonZeroU32 {
    NonZeroU32::new(count).unwrap_or(NonZeroU32::MIN)
}

/// The stored form of a password: `pbkdf2-sha256$<rounds>$<salt>$<hash>`.
pub(crate) fn hash_password(password: &str) -> String {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).expect("the operating system has a random source");
    let mut hash = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        rounds(PBKDF2_ROUNDS),
        &salt,
        password.as_bytes(),
        &mut hash,
    );
    format!(
        "pbkdf2-sha256${PBKDF2_ROUNDS}${}${}",
        URL_SAFE_NO_PAD.encode(salt),
        URL_SAFE_NO_PAD.encode(hash)
    )
}

/// `password` matches the stored hash.
pub(crate) fn check_password(stored: &str, password: &str) -> bool {
    let mut parts = stored.split('$');
    let (Some("pbkdf2-sha256"), Some(count), Some(salt), Some(hash), None) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return false;
    };
    let Some(count) = count
        .parse::<u32>()
        .ok()
        .filter(|count| (1..=MAX_PBKDF2_ROUNDS).contains(count))
    else {
        return false;
    };
    let (Ok(salt), Ok(hash)) = (URL_SAFE_NO_PAD.decode(salt), URL_SAFE_NO_PAD.decode(hash)) else {
        return false;
    };
    pbkdf2::verify(
        pbkdf2::PBKDF2_HMAC_SHA256,
        rounds(count),
        &salt,
        password.as_bytes(),
        &hash,
    )
    .is_ok()
}

/// PBKDF2 off the async workers: it takes a good part of a second on purpose.
async fn hash_password_off_thread(password: String) -> Result<String, Fail> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|error| {
            tracing::error!(%error, "drive links: hashing a password failed");
            ApiError::internal().into()
        })
}

async fn check_password_off_thread(stored: String, password: String) -> bool {
    tokio::task::spawn_blocking(move || check_password(&stored, &password))
        .await
        .unwrap_or(false)
}

/// A short fingerprint of the stored password hash: a new password (a new
/// salt) ends every access token the old one gave.
fn password_fingerprint(password_hash: &str) -> String {
    hex::encode(&digest::digest(&digest::SHA256, password_hash.as_bytes()).as_ref()[..8])
}

fn access_message(link_id: &str, password_hash: &str, expires: i64) -> String {
    format!(
        "ws-drive-link-access:v1:{link_id}:{}:{expires}",
        password_fingerprint(password_hash)
    )
}

/// What a visitor gets for the right password: `<expiry>.<MAC>`.
pub(crate) fn access_token(
    secret: &str,
    link_id: &str,
    password_hash: &str,
    expires: i64,
) -> String {
    let tag = mac(secret, &access_message(link_id, password_hash, expires));
    format!("{expires}.{}", URL_SAFE_NO_PAD.encode(tag.as_ref()))
}

/// The access token opens this link with its current password at `now`.
pub(crate) fn access_opens(
    secret: &str,
    token: &str,
    link_id: &str,
    password_hash: &str,
    now: i64,
) -> bool {
    let Some((expires, given)) = token.split_once('.') else {
        return false;
    };
    let Ok(expires) = expires.parse::<i64>() else {
        return false;
    };
    if expires <= now || expires > now + ACCESS_SECONDS + 60 {
        return false;
    }
    let Ok(given) = URL_SAFE_NO_PAD.decode(given) else {
        return false;
    };
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    hmac::verify(
        &key,
        access_message(link_id, password_hash, expires).as_bytes(),
        &given,
    )
    .is_ok()
}

fn now_seconds() -> i64 {
    OffsetDateTime::now_utc().unix_timestamp()
}

// ── Links ──────────────────────────────────────────────────────────────────

/// Only a file someone uploaded to Drive gets a public link: not a record's
/// file (its module decides who opens it), not an app's document (WeldDocs,
/// WeldSheets, WeldBoard, WeldSlides), and not a row without stored bytes.
pub(crate) fn linkable(row: &Value) -> bool {
    let metadata = &row["metadata"];
    row["entityType"].as_str().is_none_or(str::is_empty)
        && metadata["welddoc"] != Value::Bool(true)
        && [
            "weldsheetId",
            "weldDocId",
            "weldBoardId",
            "weldPresentationId",
        ]
        .iter()
        .all(|key| metadata[*key].is_null())
        && files_db::storage_key(row).is_some()
}

fn expired(link: &links::Model, now: OffsetDateTime) -> bool {
    link.expires_at.is_some_and(|at| at <= now)
}

fn iso(at: OffsetDateTime) -> String {
    iso_timestamp(at)
}

/// What the Share dialog shows of a link. `token` is `null` without the
/// signing key.
fn link_dto(link: &links::Model, token: Option<&str>) -> Value {
    json!({
        "id": link.id,
        "fileId": link.file_id,
        "token": token,
        "hasPassword": link.password_hash.is_some(),
        "allowDownload": link.allow_download,
        "expiresAt": link.expires_at.map(iso),
        "expired": expired(link, OffsetDateTime::now_utc()),
        "viewCount": link.view_count,
        "downloadCount": link.download_count,
        "lastViewedAt": link.last_viewed_at.map(iso),
        "createdById": link.created_by_id,
        "createdAt": iso(link.created_at),
        "updatedAt": iso(link.updated_at),
    })
}

/// What an event says about a link: never its token or password.
fn event_data(link: &links::Model) -> Value {
    json!({
        "id": link.id,
        "fileId": link.file_id,
        "hasPassword": link.password_hash.is_some(),
        "allowDownload": link.allow_download,
        "expiresAt": link.expires_at.map(iso),
    })
}

async fn file_link(db: &PgPool, file_id: &str) -> Result<Option<links::Model>, DbErr> {
    links::Entity::find()
        .filter(links::Column::FileId.eq(file_id))
        .one(&orm(db))
        .await
}

/// The registry row a visitor's token is looked up by; safe to repeat.
async fn register(master: &PgPool, workspace_id: &str, link: &links::Model) -> Result<(), DbErr> {
    registry::Entity::insert(registry::ActiveModel {
        link_id: Set(link.id.clone()),
        workspace_id: Set(workspace_id.to_owned()),
        file_id: Set(link.file_id.clone()),
        created_at: Set(OffsetDateTime::now_utc()),
    })
    .on_conflict(
        OnConflict::column(registry::Column::LinkId)
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(&orm(master))
    .await?;
    Ok(())
}

/// Forgets the registry rows of purged files. File ids are generated and
/// unique across workspaces. A failure is logged: the tenant row went with
/// the file, so the link is dead either way.
pub(crate) async fn forget_purged_links(master: Option<&PgPool>, file_ids: &[String]) {
    let Some(master) = master else {
        return;
    };
    if file_ids.is_empty() {
        return;
    }
    let deleted = registry::Entity::delete_many()
        .filter(registry::Column::FileId.is_in(file_ids.iter().map(String::as_str)))
        .exec(&orm(master))
        .await;
    if let Err(error) = deleted {
        tracing::warn!(%error, "drive: forgetting the public links of purged files failed");
    }
}

/// `GET /api/files/:id/public-link`: the file's owner or an editor.
pub(crate) async fn get_link(
    State(state): State<CoreFilesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let opened = open_file(&caller, &id, true).await?;
            let settings = load_settings(&caller.db).await?;
            let key = caller.link_key(&state);
            let link = file_link(&caller.db, &id).await?.map(|link| {
                let token = key
                    .as_deref()
                    .map(|key| link_token(key, &caller.workspace_id, &link.id));
                link_dto(&link, token.as_deref())
            });
            Ok(Data(json!({
                "allowed": settings.allow_public_links,
                "linkable": linkable(&opened.row),
                "configured": key.is_some() && caller.master(&state).is_some(),
                "link": link,
            }))
            .into_response())
        }
        .await,
        "Failed to load the public link",
    )
}

/// What a `PUT` sends: absent fields stay as they are.
#[derive(Debug, Default, PartialEq, Eq)]
#[allow(clippy::option_option)] // left out, `null`, or a value, as the body says
struct LinkInput {
    /// `Some(None)`: remove the password.
    password: Option<Option<String>>,
    /// `Some(None)`: never expire.
    expires_at: Option<Option<OffsetDateTime>>,
    allow_download: Option<bool>,
}

/// The body's fields, read as every route reads JSON ([`json_body`]: a body
/// that isn't JSON is an empty object, so it changes nothing).
fn object_body(headers: &HeaderMap, body: &[u8]) -> Result<Map<String, Value>, Fail> {
    match json_body(content_type(headers), body) {
        Ok(Value::Object(fields)) => Ok(fields),
        _ => Err(ApiError::bad_request("Send a JSON object").into()),
    }
}

fn content_type(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
}

fn read_input(fields: &Map<String, Value>, now: OffsetDateTime) -> Result<LinkInput, Fail> {
    let mut input = LinkInput::default();
    match fields.get("password") {
        None => {}
        Some(Value::Null) => input.password = Some(None),
        Some(Value::String(password)) if password.is_empty() => input.password = Some(None),
        Some(Value::String(password)) => {
            let length = password.chars().count();
            if !(MIN_PASSWORD..=MAX_PASSWORD).contains(&length) {
                return Err(ApiError::bad_request(format!(
                    "password must be {MIN_PASSWORD} to {MAX_PASSWORD} characters"
                ))
                .into());
            }
            input.password = Some(Some(password.clone()));
        }
        Some(_) => return Err(ApiError::bad_request("password must be text or null").into()),
    }
    match fields.get("expiresAt") {
        None => {}
        Some(Value::Null) => input.expires_at = Some(None),
        Some(Value::String(at)) => {
            let at = OffsetDateTime::parse(at, &Rfc3339)
                .map_err(|_| ApiError::bad_request("expiresAt must be an ISO date and time"))?;
            if at <= now {
                return Err(ApiError::bad_request("expiresAt must be in the future").into());
            }
            input.expires_at = Some(Some(at));
        }
        Some(_) => {
            return Err(ApiError::bad_request("expiresAt must be a date or null").into());
        }
    }
    if let Some(value) = fields.get("allowDownload") {
        input.allow_download = Some(
            value
                .as_bool()
                .ok_or_else(|| ApiError::bad_request("allowDownload must be true or false"))?,
        );
    }
    Ok(input)
}

fn refusal(status: StatusCode, code: &'static str, message: &str) -> Fail {
    ApiError::new(status, code, message).into()
}

/// `PUT /api/files/:id/public-link`: creates the file's link, or changes it.
pub(crate) async fn put_link(
    State(state): State<CoreFilesState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let opened = open_file(&caller, &id, true).await?;
            if !linkable(&opened.row) {
                return Err(refusal(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "NOT_LINKABLE",
                    NOT_LINKABLE,
                ));
            }
            if !load_settings(&caller.db).await?.allow_public_links {
                return Err(refusal(
                    StatusCode::FORBIDDEN,
                    "PUBLIC_LINKS_OFF",
                    TURNED_OFF,
                ));
            }
            let (Some(key), Some(master)) = (caller.link_key(&state), caller.master(&state)) else {
                return Err(ApiError::unavailable(NOT_CONFIGURED).into());
            };
            let now = OffsetDateTime::now_utc();
            let input = read_input(&object_body(&headers, &body)?, now)?;
            let password_hash = match input.password.clone() {
                Some(Some(password)) => Some(Some(hash_password_off_thread(password).await?)),
                Some(None) => Some(None),
                None => None,
            };
            let existing = file_link(&caller.db, &id).await?;
            let created = existing.is_none();
            let link = if let Some(link) = existing {
                let mut update = links::ActiveModel {
                    id: Set(link.id.clone()),
                    updated_at: Set(now),
                    ..Default::default()
                };
                if let Some(hash) = password_hash {
                    update.password_hash = Set(hash);
                }
                if let Some(at) = input.expires_at {
                    update.expires_at = Set(at);
                }
                if let Some(allow) = input.allow_download {
                    update.allow_download = Set(allow);
                }
                links::Entity::update(update).exec(&orm(&caller.db)).await?
            } else {
                let link = links::Model {
                    id: generate_id(LINK_PREFIX),
                    file_id: id.clone(),
                    password_hash: password_hash.flatten(),
                    allow_download: input.allow_download.unwrap_or(true),
                    expires_at: input.expires_at.flatten(),
                    view_count: 0,
                    download_count: 0,
                    last_viewed_at: None,
                    created_by_id: caller.user_id.clone(),
                    created_at: now,
                    updated_at: now,
                };
                links::Entity::insert(links::ActiveModel {
                    id: Set(link.id.clone()),
                    file_id: Set(link.file_id.clone()),
                    password_hash: Set(link.password_hash.clone()),
                    allow_download: Set(link.allow_download),
                    expires_at: Set(link.expires_at),
                    view_count: Set(0),
                    download_count: Set(0),
                    last_viewed_at: Set(None),
                    created_by_id: Set(link.created_by_id.clone()),
                    created_at: Set(now),
                    updated_at: Set(now),
                })
                .exec_without_returning(&orm(&caller.db))
                .await?;
                link
            };
            // Every save registers the link again: a link whose registry row
            // was lost heals on its next change.
            register(&master, &caller.workspace_id, &link).await?;
            let event = if created {
                FILE_LINK_CREATED
            } else {
                FILE_LINK_UPDATED
            };
            caller.publish(&state, event, &link.id, &event_data(&link));
            let token = link_token(&key, &caller.workspace_id, &link.id);
            Ok(Data(link_dto(&link, Some(&token))).into_response())
        }
        .await,
        "Failed to save the public link",
    )
}

/// `DELETE /api/files/:id/public-link`: the link stops working at once.
/// Safe to repeat.
pub(crate) async fn delete_link(
    State(state): State<CoreFilesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            open_file(&caller, &id, true).await?;
            let Some(link) = file_link(&caller.db, &id).await? else {
                return Ok(NoContent.into_response());
            };
            if let Some(master) = caller.master(&state) {
                registry::Entity::delete_by_id(link.id.clone())
                    .exec(&orm(&master))
                    .await?;
            }
            links::Entity::delete_by_id(link.id.clone())
                .exec(&orm(&caller.db))
                .await?;
            caller.publish(&state, FILE_LINK_DELETED, &link.id, &event_data(&link));
            Ok(NoContent.into_response())
        }
        .await,
        "Failed to turn off the public link",
    )
}

// ── Visitors ───────────────────────────────────────────────────────────────

/// A workspace a visitor's link opens.
#[derive(Clone)]
pub struct LinkWorkspace {
    pub db: PgPool,
    /// Storage keys of older workspaces start with it instead of the id.
    pub clerk_org_id: Option<String>,
    pub suspended: bool,
}

/// Opens a workspace by `workspaces.id`; `None` when there is no such
/// workspace.
pub type LinkWorkspaces =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<Option<LinkWorkspace>, String>> + Send + Sync>;

/// What the visitors' routes need beyond the files state.
#[derive(Clone)]
pub struct PublicLinksState {
    pub files: CoreFilesState,
    pub workspaces: LinkWorkspaces,
    /// `TRUSTED_PROXIES`: where the caller's address is in `X-Forwarded-For`.
    pub trusted_proxies: usize,
}

/// `/public/drive`, behind no session.
pub fn public_links_router<S>(state: PublicLinksState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/links/{token}", get(visit))
        .route("/links/{token}/unlock", post(unlock))
        .route("/links/{token}/content", get(content))
        .with_state(state)
}

fn failure(status: StatusCode, code: &'static str, message: &str) -> Response {
    quiet(ApiError::new(status, code, message).into_response())
}

fn gone() -> Response {
    failure(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "This link does not exist",
    )
}

fn internal(error: &dyn std::fmt::Display, what: &str) -> Response {
    tracing::error!(%error, "drive links: {what}");
    quiet(ApiError::internal().into_response())
}

/// Never cached, never indexed, and the token never leaves in a `Referer`.
fn quiet(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    headers.insert(
        "x-robots-tag",
        HeaderValue::from_static("noindex, nofollow"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    response
}

/// The 429 once `key` used up `max` requests in its window. Without the
/// cache, or when it fails, the request goes on.
async fn limited(
    cache: Option<&Arc<dyn DynCache>>,
    key: &str,
    max: i64,
    window_seconds: u64,
) -> Option<Response> {
    let cache = cache?;
    let now = u64::try_from(now_seconds()).unwrap_or(0);
    let counter = format!("drive-link:rl:{key}:{}", now / window_seconds);
    match cache
        .increment_boxed(&counter, 1, Some(Duration::from_secs(window_seconds * 2)))
        .await
    {
        Ok(count) if count > max => {
            let mut response = failure(
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMITED",
                "Too many requests",
            );
            let wait = window_seconds - now % window_seconds;
            if let Ok(value) = HeaderValue::from_str(&wait.to_string()) {
                response.headers_mut().insert("retry-after", value);
            }
            Some(response)
        }
        Ok(_) => None,
        Err(error) => {
            tracing::warn!(%error, "drive links: a rate limit failed");
            None
        }
    }
}

/// The first time in its window `key` is seen (and always without the
/// cache): whether this view or download counts.
async fn first_in_window(
    cache: Option<&Arc<dyn DynCache>>,
    key: &str,
    window_seconds: u64,
) -> bool {
    let Some(cache) = cache else {
        return true;
    };
    let now = u64::try_from(now_seconds()).unwrap_or(0);
    cache
        .increment_boxed(
            &format!("drive-link:seen:{key}:{}", now / window_seconds),
            1,
            Some(Duration::from_secs(window_seconds * 2)),
        )
        .await
        .map_or(true, |count| count == 1)
}

/// The per-address limit of one route.
async fn address_limit(
    state: &PublicLinksState,
    headers: &HeaderMap,
    route: &str,
    max: i64,
) -> Option<Response> {
    let address = forwarded_client_ip(headers, state.trusted_proxies);
    limited(
        state.files.storage.cache.as_ref(),
        &format!("{route}:ip:{}", address.as_deref().unwrap_or("unknown")),
        max,
        60,
    )
    .await
}

/// A link a visitor may open, its file and where it lives.
struct Opened {
    link: links::Model,
    file: Value,
    db: PgPool,
    workspace_id: String,
    clerk_org_id: Option<String>,
    secret: String,
}

impl Opened {
    /// The password was given (or there is none).
    fn unlocked(&self, headers: &HeaderMap, query: Option<&str>) -> bool {
        let Some(stored) = &self.link.password_hash else {
            return true;
        };
        let bearer = headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .map(str::trim)
            .map(str::to_owned);
        bearer
            .or_else(|| query_param(query, "access"))
            .is_some_and(|token| {
                access_opens(&self.secret, &token, &self.link.id, stored, now_seconds())
            })
    }

    /// The file's storage key, when it is this workspace's.
    fn key(&self) -> Option<&str> {
        let key = files_db::storage_key(&self.file)?;
        let ours = is_workspace_object_key(key, &self.workspace_id)
            || self
                .clerk_org_id
                .as_deref()
                .is_some_and(|org| is_workspace_object_key(key, org));
        ours.then_some(key)
    }

    /// Counts a view or a download, once per window and address.
    async fn count(&self, state: &PublicLinksState, headers: &HeaderMap, download: bool) {
        // Here only: its `is_null` would shadow `serde_json::Value`'s elsewhere.
        use sea_orm::ExprTrait;

        let address = forwarded_client_ip(headers, state.trusted_proxies);
        let (what, window) = if download {
            ("download", DOWNLOAD_WINDOW_SECONDS)
        } else {
            ("view", VIEW_WINDOW_SECONDS)
        };
        let key = format!(
            "{what}:{}:{}",
            self.link.id,
            address.as_deref().unwrap_or("unknown")
        );
        if !first_in_window(state.files.storage.cache.as_ref(), &key, window).await {
            return;
        }
        let mut update = links::Entity::update_many().filter(links::Column::Id.eq(&self.link.id));
        update = if download {
            update.col_expr(
                links::Column::DownloadCount,
                Expr::col(links::Column::DownloadCount).add(1),
            )
        } else {
            update
                .col_expr(
                    links::Column::ViewCount,
                    Expr::col(links::Column::ViewCount).add(1),
                )
                .col_expr(
                    links::Column::LastViewedAt,
                    Expr::value(OffsetDateTime::now_utc()),
                )
        };
        if let Err(error) = update.exec(&orm(&self.db)).await {
            tracing::warn!(%error, "drive links: counting a {what} failed");
        }
    }
}

/// The link behind `token`, or the response that says why not.
#[allow(clippy::result_large_err, reason = "the Err is the response to send")]
async fn open_link(state: &PublicLinksState, token: &str) -> Result<Opened, Response> {
    let Some((link_id, given)) = parse_token(token) else {
        return Err(gone());
    };
    let (Some(secret), Some(master)) = (
        state.files.storage.signing_key.as_deref(),
        state.files.master.as_ref(),
    ) else {
        return Err(quiet(ApiError::unavailable(NOT_CONFIGURED).into_response()));
    };
    let entry = registry::Entity::find_by_id(link_id.to_owned())
        .one(&orm(master))
        .await
        .map_err(|error| internal(&error, "reading the registry failed"))?
        .ok_or_else(gone)?;
    if !token_matches(secret, &entry.workspace_id, link_id, &given) {
        return Err(gone());
    }
    let workspace = (state.workspaces)(entry.workspace_id.clone())
        .await
        .map_err(|error| internal(&error, "opening a workspace failed"))?
        .filter(|workspace| !workspace.suspended)
        .ok_or_else(gone)?;
    let db = workspace.db;
    let allowed = load_settings(&db)
        .await
        .map_err(|error| internal(&error, "reading the settings failed"))?
        .allow_public_links;
    if !allowed {
        return Err(gone());
    }
    let link = links::Entity::find_by_id(link_id.to_owned())
        .one(&orm(&db))
        .await
        .map_err(|error| internal(&error, "reading a link failed"))?
        .filter(|link| link.file_id == entry.file_id)
        .ok_or_else(gone)?;
    if expired(&link, OffsetDateTime::now_utc()) {
        return Err(failure(
            StatusCode::GONE,
            "LINK_EXPIRED",
            "This link has expired",
        ));
    }
    let file = files_db::live_file(&db, &link.file_id)
        .await
        .map_err(|error| internal(&error, "reading a file failed"))?
        .filter(linkable)
        .ok_or_else(gone)?;
    Ok(Opened {
        link,
        file,
        db,
        workspace_id: entry.workspace_id,
        clerk_org_id: workspace.clerk_org_id,
        secret: secret.to_owned(),
    })
}

/// `GET /links/:token`.
async fn visit(
    State(state): State<PublicLinksState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = address_limit(&state, &headers, "visit", 120).await {
        return response;
    }
    let opened = match open_link(&state, &token).await {
        Ok(opened) => opened,
        Err(response) => return response,
    };
    let link = &opened.link;
    let needs_password = link.password_hash.is_some();
    let mut body = json!({
        "needsPassword": needs_password,
        "allowDownload": link.allow_download,
        "expiresAt": link.expires_at.map(iso),
        "file": null,
    });
    if opened.unlocked(&headers, query.as_deref()) {
        let file = &opened.file;
        body["file"] = json!({
            "name": file["fileName"],
            "mimeType": file["mimeType"],
            "fileType": file["fileType"],
            "size": file["fileSize"],
            "updatedAt": file["updatedAt"],
        });
        opened.count(&state, &headers, false).await;
    }
    quiet(Data(body).into_response())
}

/// `POST /links/:token/unlock`: `{ password }`.
async fn unlock(
    State(state): State<PublicLinksState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    body: Bytes,
) -> Response {
    // Guessing passwords: a handful a minute per address, and a ceiling per
    // link and hour whoever tries.
    if let Some(response) = address_limit(&state, &headers, "unlock", 10).await {
        return response;
    }
    let opened = match open_link(&state, &token).await {
        Ok(opened) => opened,
        Err(response) => return response,
    };
    if let Some(response) = limited(
        state.files.storage.cache.as_ref(),
        &format!("unlock:link:{}", opened.link.id),
        50,
        60 * 60,
    )
    .await
    {
        return response;
    }
    let Some(stored) = opened.link.password_hash.clone() else {
        return failure(
            StatusCode::BAD_REQUEST,
            "NO_PASSWORD",
            "This link has no password",
        );
    };
    let password = object_body(&headers, &body)
        .ok()
        .and_then(|fields| fields.get("password")?.as_str().map(str::to_owned))
        .filter(|password| password.chars().count() <= MAX_PASSWORD)
        .unwrap_or_default();
    if !check_password_off_thread(stored.clone(), password).await {
        return failure(
            StatusCode::FORBIDDEN,
            "WRONG_PASSWORD",
            "That password is not right",
        );
    }
    let expires = now_seconds() + ACCESS_SECONDS;
    let access = access_token(&opened.secret, &opened.link.id, &stored, expires);
    let expires_at = OffsetDateTime::from_unix_timestamp(expires)
        .map(iso)
        .unwrap_or_default();
    quiet(Data(json!({ "access": access, "expiresAt": expires_at })).into_response())
}

fn header(value: &str) -> HeaderValue {
    HeaderValue::from_str(value).unwrap_or_else(|_| HeaderValue::from_static(""))
}

/// Whether a visitor's page shows this type itself (`previewKind` on the
/// page): images, PDFs, video and audio.
fn previewable(content_type: &str) -> bool {
    let base = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    base == "application/pdf"
        || ["image/", "video/", "audio/"]
            .iter()
            .any(|family| base.starts_with(family))
}

/// The file's bytes, or the part a `Range` header asks for (a video or audio
/// player seeks with those, and Safari plays nothing without them), from the
/// private store first, then the public one, as
/// [`weldsuite_ports::get_stored`]. A range the object can't satisfy is
/// served whole.
async fn read_stored(
    stores: &FileStores,
    key: &str,
    range: Option<ByteRange>,
) -> Result<Option<RangedObject>, PortError> {
    let public = stores.public.as_deref();
    let Some(range) = range else {
        let object = weldsuite_ports::get_stored(&*stores.private, public, key).await?;
        return Ok(object.map(|object| RangedObject {
            info: object.info,
            bytes: object.bytes,
            range: None,
        }));
    };
    if let Some(object) = stores.private.get_range_boxed(key, range).await? {
        return Ok(Some(object));
    }
    match public {
        Some(public) => public.get_range_boxed(key, range).await,
        None => Ok(None),
    }
}

/// The status and `Content-Range` for what [`read_stored`] served: `206` for
/// a part, `200` for the whole object.
fn served_status(object: &RangedObject) -> (StatusCode, Option<String>) {
    match object.range {
        Some((offset, served)) if served > 0 => (
            StatusCode::PARTIAL_CONTENT,
            Some(format!(
                "bytes {offset}-{}/{}",
                offset + served - 1,
                object.info.size
            )),
        ),
        _ => (StatusCode::OK, None),
    }
}

/// `GET /links/:token/content`: inline for a preview, `?download=1` as an
/// attachment. A link that allows no downloads serves neither the
/// attachment nor a type the page cannot show. Answers a `Range` header with
/// `206` and only that part.
async fn content(
    State(state): State<PublicLinksState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = address_limit(&state, &headers, "content", 120).await {
        return response;
    }
    let opened = match open_link(&state, &token).await {
        Ok(opened) => opened,
        Err(response) => return response,
    };
    if !opened.unlocked(&headers, query.as_deref()) {
        return failure(
            StatusCode::UNAUTHORIZED,
            "PASSWORD_REQUIRED",
            "This link needs its password",
        );
    }
    let download = query_param(query.as_deref(), "download").as_deref() == Some("1");
    if download && !opened.link.allow_download {
        return failure(
            StatusCode::FORBIDDEN,
            "DOWNLOAD_DISABLED",
            "Downloads are turned off for this link",
        );
    }
    let (Some(stores), Some(key)) = (state.files.files.as_ref(), opened.key()) else {
        return gone();
    };
    let range = headers
        .get(RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(ByteRange::parse);
    let object = match read_stored(stores, key, range).await {
        Ok(Some(object)) => object,
        Ok(None) => return gone(),
        Err(error) => return internal(&error, "reading a file's content failed"),
    };
    let file = &opened.file;
    let declared = file["mimeType"]
        .as_str()
        .filter(|mime| !mime.is_empty())
        .or(object
            .info
            .content_type
            .as_deref()
            .filter(|mime| !mime.is_empty()))
        .unwrap_or("application/octet-stream");
    let (content_type, attachment) = resolve_stored_content(declared);
    // With downloads off, only what the page shows: anything else would be a download.
    if !opened.link.allow_download && (attachment || !previewable(&content_type)) {
        return failure(
            StatusCode::FORBIDDEN,
            "DOWNLOAD_DISABLED",
            "Downloads are turned off for this link",
        );
    }
    // A download counts once, at its first byte, not for every part.
    if download && object.range.is_none_or(|(offset, _)| offset == 0) {
        opened.count(&state, &headers, true).await;
    }
    let (status, content_range) = served_status(&object);
    let size = object.bytes.len();
    let mut response = (status, object.bytes).into_response();
    let response_headers = response.headers_mut();
    response_headers.insert(CONTENT_TYPE, header(&content_type));
    response_headers.insert(CONTENT_LENGTH, HeaderValue::from(size));
    response_headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Some(content_range) = content_range {
        response_headers.insert(CONTENT_RANGE, header(&content_range));
    }
    response_headers.insert(
        http::header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if download || attachment {
        let name = file["fileName"]
            .as_str()
            .filter(|name| !name.is_empty())
            .unwrap_or("file")
            .replace(['"', '\r', '\n'], "");
        let disposition = format!(
            "attachment; filename=\"{}\"; filename*=UTF-8''{}",
            name.replace(|c: char| !c.is_ascii() || c.is_ascii_control(), "_"),
            encode_uri_component(&name)
        );
        response_headers.insert(CONTENT_DISPOSITION, header(&disposition));
    } else {
        response_headers.insert(CONTENT_DISPOSITION, HeaderValue::from_static("inline"));
    }
    quiet(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "a signing key for tests";

    #[test]
    fn a_token_names_its_link_and_proves_it() {
        let token = link_token(SECRET, "ws_1", "dlk_mabc123def456");
        let (id, mac) = parse_token(&token).expect("a token");
        assert_eq!(id, "dlk_mabc123def456");
        assert!(token_matches(SECRET, "ws_1", id, &mac));
        // Another workspace, another key or another link: no.
        assert!(!token_matches(SECRET, "ws_2", id, &mac));
        assert!(!token_matches("another key", "ws_1", id, &mac));
        assert!(!token_matches(SECRET, "ws_1", "dlk_other", &mac));
        // The same input, the same token: the dialog shows it again.
        assert_eq!(token, link_token(SECRET, "ws_1", "dlk_mabc123def456"));
    }

    #[test]
    fn malformed_tokens_are_refused() {
        let good = link_token(SECRET, "ws_1", "dlk_abc");
        let mac = good.split_once('.').expect("a dot").1;
        for token in [
            "",
            "dlk_abc",
            "dlk_abc.",
            &format!("fil_abc.{mac}"),
            &format!("dlk_.{mac}"),
            &format!("dlk_a-b.{mac}"),
            &format!("dlk_abc.{mac}x"),
            &format!("dlk_{}.{mac}", "a".repeat(40)),
            "dlk_abc.!!!!",
        ] {
            assert!(parse_token(token).is_none(), "{token}");
        }
        assert!(parse_token(&good).is_some());
    }

    #[test]
    fn passwords_hash_and_check() {
        // A random password, as the salt is made: none written in the code.
        let mut random = [0u8; 18];
        getrandom::fill(&mut random).expect("the operating system has a random source");
        let password = URL_SAFE_NO_PAD.encode(random);
        let stored = hash_password(&password);
        assert!(stored.starts_with("pbkdf2-sha256$600000$"));
        assert!(check_password(&stored, &password));
        assert!(!check_password(&stored, &password[..password.len() - 1]));
        assert!(!check_password(&stored, &password[..0]));
        // A fresh salt each time.
        assert_ne!(stored, hash_password(&password));
        // Not ours, or tampered with: never a match, never a panic.
        for broken in [
            String::new(),
            "pbkdf2-sha256$0$AA$AA".to_owned(),
            "pbkdf2-sha256$99999999999$AA$AA".to_owned(),
            format!("{stored}$extra"),
        ] {
            assert!(!check_password(&broken, &password), "{broken}");
        }
    }

    #[test]
    fn access_tokens_open_one_link_with_one_password_for_a_while() {
        let now = 1_800_000_000;
        let token = access_token(SECRET, "dlk_a", "hash-1", now + ACCESS_SECONDS);
        assert!(access_opens(SECRET, &token, "dlk_a", "hash-1", now));
        assert!(!access_opens(SECRET, &token, "dlk_b", "hash-1", now));
        // A new password ends it.
        assert!(!access_opens(SECRET, &token, "dlk_a", "hash-2", now));
        // So does time.
        assert!(!access_opens(
            SECRET,
            &token,
            "dlk_a",
            "hash-1",
            now + ACCESS_SECONDS
        ));
        assert!(!access_opens("another key", &token, "dlk_a", "hash-1", now));
        // An expiry far beyond what we hand out is not ours.
        let far = access_token(SECRET, "dlk_a", "hash-1", now + 10 * ACCESS_SECONDS);
        assert!(!access_opens(SECRET, &far, "dlk_a", "hash-1", now));
        assert!(!access_opens(SECRET, "garbage", "dlk_a", "hash-1", now));
    }

    #[test]
    fn only_drive_uploads_are_linkable() {
        let upload = json!({ "fileKey": "workspaces/ws_1/drive/a.pdf", "metadata": null });
        assert!(linkable(&upload));
        let record = json!({ "fileKey": "k", "entityType": "task", "metadata": null });
        assert!(!linkable(&record));
        for marker in [
            json!({ "welddoc": true }),
            json!({ "weldsheetId": "sh_1" }),
            json!({ "weldDocId": "doc_1" }),
            json!({ "weldBoardId": "wb_1" }),
            json!({ "weldPresentationId": "pr_1" }),
        ] {
            let document = json!({ "fileKey": "k", "metadata": marker });
            assert!(!linkable(&document), "{document}");
        }
        assert!(!linkable(&json!({ "fileKey": "", "storagePath": "" })));
    }

    #[test]
    fn only_what_the_page_shows_is_previewable() {
        for shown in [
            "image/png",
            "application/pdf",
            "video/mp4",
            "audio/mpeg",
            "Image/JPEG; q=1",
        ] {
            assert!(previewable(shown), "{shown}");
        }
        for hidden in [
            "application/zip",
            "text/plain",
            "application/octet-stream",
            "",
        ] {
            assert!(!previewable(hidden), "{hidden}");
        }
    }

    #[test]
    fn link_input_reads_what_is_sent() {
        let now = OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("a time");
        let read = |body: Value| read_input(body.as_object().expect("an object"), now);
        assert_eq!(read(json!({})).ok(), Some(LinkInput::default()));
        let Ok(input) = read(json!({
            "password": "secret1",
            "expiresAt": "2027-01-15T10:00:00.000Z",
            "allowDownload": false,
        })) else {
            panic!("a valid body");
        };
        assert_eq!(input.password, Some(Some("secret1".to_owned())));
        assert!(input.expires_at.is_some_and(|at| at.is_some()));
        assert_eq!(input.allow_download, Some(false));
        let Ok(cleared) = read(json!({ "password": null, "expiresAt": null })) else {
            panic!("a valid body");
        };
        assert_eq!(cleared.password, Some(None));
        assert_eq!(cleared.expires_at, Some(None));
        assert_eq!(
            read(json!({ "password": "" })).ok().map(|i| i.password),
            Some(Some(None))
        );
        for bad in [
            json!({ "password": "short" }),
            json!({ "password": "x".repeat(129) }),
            json!({ "password": 123_456 }),
            json!({ "expiresAt": "tomorrow" }),
            json!({ "expiresAt": "2020-01-01T00:00:00Z" }),
            json!({ "allowDownload": "yes" }),
        ] {
            assert!(read(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn settings_default_to_allowing_links() {
        assert!(DriveSettings::default().allow_public_links);
        let stored: DriveSettings = serde_json::from_value(json!({})).expect("settings");
        assert!(stored.allow_public_links);
        let off: DriveSettings =
            serde_json::from_value(json!({ "allowPublicLinks": false })).expect("settings");
        assert!(!off.allow_public_links);
    }

    #[tokio::test]
    async fn content_serves_the_part_a_player_asks_for() {
        use weldsuite_ports::{FileStore, MemoryFileStore, PutOptions};
        let key = "workspaces/ws_1/clip.mp4";
        // In the public store only, as files from before the private bucket.
        let public = MemoryFileStore::default();
        public
            .put(key, b"0123456789".to_vec(), &PutOptions::default())
            .await
            .expect("put");
        let stores = FileStores {
            private: Arc::new(MemoryFileStore::default()),
            public: Some(Arc::new(public)),
        };
        let read =
            |range: Option<&str>| read_stored(&stores, key, range.and_then(ByteRange::parse));

        let whole = read(None).await.expect("read").expect("stored");
        assert_eq!(whole.bytes, b"0123456789");
        assert_eq!(served_status(&whole), (StatusCode::OK, None));

        let part = read(Some("bytes=2-5"))
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(part.bytes, b"2345");
        assert_eq!(
            served_status(&part),
            (StatusCode::PARTIAL_CONTENT, Some("bytes 2-5/10".to_owned()))
        );

        let tail = read(Some("bytes=-3")).await.expect("read").expect("stored");
        assert_eq!(tail.bytes, b"789");
        assert_eq!(served_status(&tail).1.as_deref(), Some("bytes 7-9/10"));

        // A range past the end is served whole.
        let beyond = read(Some("bytes=20-"))
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(beyond.bytes.len(), 10);
        assert_eq!(served_status(&beyond).0, StatusCode::OK);

        let missing = read_stored(
            &stores,
            "workspaces/ws_1/none.mp4",
            ByteRange::parse("bytes=0-1"),
        )
        .await
        .expect("read");
        assert!(missing.is_none());
    }
}
