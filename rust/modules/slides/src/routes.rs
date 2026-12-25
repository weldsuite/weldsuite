//! Presentation routes: list, create (blank, from a snapshot, from another
//! deck), detail, rename and move, trash, session, snapshot, thumbnail and
//! render.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::header::{CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    FILE_CREATED, FILE_DELETED, FILE_MOVED, FILE_UPDATED, PRESENTATION_CREATED,
    PRESENTATION_DELETED, PRESENTATION_UPDATED,
};
use weldsuite_core_domain::drive_access::{
    DriveRole, can_edit, container_role, file_role, load_drive_access_for_user, visible_files,
};
use weldsuite_core_domain::drive_trash::mark_drive_trash_due;
use weldsuite_core_domain::files::{
    Change, FileUpdate, NewFile, UpdatedFile, create_file, soft_delete_file, update_file,
};
use weldsuite_db::utc_timestamp;
use weldsuite_events::iso_timestamp;
use weldsuite_kit::validation::{Number, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination, generate_id};
use weldsuite_ports::collab::value_bytes;
use weldsuite_ports::files::PutOptions;

use crate::records::{
    self, DeckChange, DeckRecord, ListDecks, WELDSLIDES_MIME_TYPE, default_brand_kit,
    member_profile, room_name, snapshot_key_for,
};
use crate::{Caller, Refusal, SlidesState, answer, color_for, now, validate, validate_query};

pub(crate) const VIEW_ONLY: &str = "You can view this presentation but not change it";
const DEFAULT_LIMIT: i64 = 50;
const DEFAULT_NAME: &str = "Untitled presentation";
/// `PRESENTATION_SNAPSHOT_MAX_BYTES`.
const SNAPSHOT_MAX_BYTES: f64 = 32.0 * 1024.0 * 1024.0;
/// Room for the JSON envelope around the largest snapshot.
const BODY_SLACK: f64 = 64.0 * 1024.0;
const TOO_LARGE: &str = "The presentation is too large to create";
/// `TEMPLATE_CATEGORIES`.
const TEMPLATE_CATEGORIES: [&str; 6] = [
    "business",
    "education",
    "marketing",
    "pitch",
    "report",
    "personal",
];
/// The width a thumbnail drawn on the fly has.
const THUMBNAIL_WIDTH: u32 = 640;

/// The deck with the caller's role on it, or the 404.
pub(crate) async fn find_deck(
    caller: &Caller,
    id: &str,
) -> Result<(DeckRecord, DriveRole), Refusal> {
    let Some(deck) = records::get_deck(&caller.db, id).await? else {
        return Err(Refusal::not_found("Presentation", id));
    };
    let access = load_drive_access_for_user(&caller.db, Some(&caller.user_id)).await?;
    match file_role(&access, &deck.file) {
        Some(role) => Ok((deck, role)),
        None => Err(Refusal::not_found("Presentation", id)),
    }
}

/// The deck, if the caller may change it.
pub(crate) async fn editable_deck(caller: &Caller, id: &str) -> Result<DeckRecord, Refusal> {
    let (deck, role) = find_deck(caller, id).await?;
    if !caller.may_edit(role) {
        return Err(Refusal::forbidden(VIEW_ONLY));
    }
    Ok(deck)
}

/// A folder the caller may add to (`None` for My Drive), or the refusal.
pub(crate) async fn editable_folder(
    caller: &Caller,
    folder_id: Option<&str>,
) -> Result<Option<String>, Refusal> {
    let Some(folder_id) = folder_id.filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let access = load_drive_access_for_user(&caller.db, Some(&caller.user_id)).await?;
    match container_role(&access, Some(folder_id)) {
        None => Err(Refusal::not_found("Folder", folder_id)),
        Some(role) if !can_edit(Some(role)) => Err(Refusal::forbidden(
            "You can view this folder but not add to it",
        )),
        Some(_) => Ok(Some(folder_id.to_owned())),
    }
}

fn escape_like(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// The deck's live content as the room hands it over (`room.snapshot(meta)`):
/// `{ revision, json }`.
pub(crate) async fn live_snapshot(
    state: &SlidesState,
    caller: &Caller,
    deck: &DeckRecord,
) -> Result<Value, Refusal> {
    caller
        .room(
            state,
            &room_name(&caller.workspace_id, &deck.id),
            "snapshot",
            json!([deck.room_meta(&caller.workspace_id)]),
        )
        .await
}

/// The snapshot JSON text of a [`live_snapshot`].
pub(crate) fn live_json(live: &Value) -> String {
    live["json"].as_str().unwrap_or("null").to_owned()
}

/// The gzipped checkpoint an engine function made.
pub(crate) fn engine_checkpoint(made: &Value) -> Result<Vec<u8>, Refusal> {
    value_bytes(&made["checkpoint"]).ok_or_else(|| {
        tracing::error!("[slides-api] the engine answered without a checkpoint");
        ApiError::internal().into()
    })
}

/// An SVG answered to a signed-in fetch of the viewer.
fn svg_response(svg: String, cache: &'static str) -> Response {
    let mut response = (StatusCode::OK, svg).into_response();
    let headers = response.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("image/svg+xml; charset=utf-8"),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(cache));
    // A deck's text is the author's: opened as a page, the SVG may draw but
    // never script or load anything but images.
    headers.insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static(
            "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:",
        ),
    );
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    response
}

// ── GET / ───────────────────────────────────────────────────────────────────

struct ListQuery {
    search: Option<String>,
    templates: bool,
    limit: Option<i64>,
    cursor: Option<String>,
}

pub(crate) async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    answer(
        async {
            let query = validate_query(raw.as_deref(), |issues, query| {
                let search = issues.text_with(
                    query,
                    "search",
                    Presence::Optional,
                    Text::trimmed(None, Some(255)),
                );
                let templates =
                    issues.choice(query, "templates", Presence::Optional, &["true", "false"]);
                let limit = issues.whole_number(
                    query,
                    "limit",
                    Presence::Optional,
                    Number {
                        coerce: true,
                        min: Some(1.0),
                        max: Some(200.0),
                        ..Number::default()
                    },
                );
                let cursor = issues.pattern(
                    query,
                    "cursor",
                    Presence::Optional,
                    None,
                    None,
                    |text| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()),
                    "Invalid",
                );
                ListQuery {
                    search: search.into_option(),
                    templates: templates.into_option().as_deref() == Some("true"),
                    limit: limit.into_option(),
                    cursor: cursor.into_option(),
                }
            })?;
            let access = load_drive_access_for_user(&caller.db, Some(&caller.user_id)).await?;
            let offset = query
                .cursor
                .as_deref()
                .map_or(0, |c| c.parse::<i64>().unwrap_or(i64::MAX));
            let params = ListDecks {
                visible: visible_files(&access),
                search: query
                    .search
                    .filter(|s| !s.is_empty())
                    .map(|s| format!("%{}%", escape_like(&s))),
                templates: query.templates,
                limit: query.limit.unwrap_or(DEFAULT_LIMIT),
                offset,
            };
            let (rows, total) = records::list_decks(&caller.db, &params).await?;
            let ids: Vec<String> = rows.iter().map(|deck| deck.id.clone()).collect();
            let published = records::publication_access(&caller.db, &ids).await?;
            let may_edit = caller.may_update();
            let next = offset + i64::try_from(rows.len()).unwrap_or(0);
            let data = rows
                .iter()
                .map(|deck| {
                    deck.summary(
                        file_role(&access, &deck.file).unwrap_or(DriveRole::Viewer),
                        may_edit,
                        published.get(&deck.id).map(String::as_str),
                    )
                })
                .collect();
            let has_more = next < total;
            Ok(List::new(
                data,
                Pagination::new(
                    u64::try_from(total).unwrap_or(0),
                    has_more,
                    has_more.then(|| next.to_string()),
                ),
            )
            .into_response())
        }
        .await,
    )
}

// ── POST / ──────────────────────────────────────────────────────────────────

/// `z.custom` of a deck snapshot: an object with an integer `version`.
fn is_snapshot_like(value: &Value) -> bool {
    value
        .get("version")
        .and_then(Value::as_f64)
        .is_some_and(|version| version.fract() == 0.0 && version.is_finite())
}

struct CreateInput {
    name: Option<String>,
    folder_id: Option<String>,
    has_snapshot: bool,
    from_id: Option<String>,
    width: Option<f64>,
    height: Option<f64>,
}

fn slide_size() -> Number {
    Number {
        min: Some(72.0),
        max: Some(4000.0),
        ..Number::default()
    }
}

#[allow(
    clippy::too_many_lines,
    reason = "the three ways to make a deck, each whole"
)]
pub(crate) async fn create(
    State(state): State<SlidesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, |issues, body| {
                let name = issues.text_with(
                    body,
                    "name",
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(255)),
                );
                let folder_id = issues.text(body, "folderId", Presence::Nullish, None, None);
                let snapshot = body.get("snapshot");
                if snapshot.is_some_and(|value| !is_snapshot_like(value)) {
                    // `z.custom` reports its issue as fatal.
                    issues.push_issue(
                        "snapshot",
                        json!({ "code": "custom", "fatal": true, "message": "Expected a presentation snapshot" }),
                    );
                }
                let from_id = issues.text(
                    body,
                    "fromPresentationId",
                    Presence::Optional,
                    Some(1),
                    Some(255),
                );
                let width = issues.number(body, "width", Presence::Optional, slide_size());
                let height = issues.number(body, "height", Presence::Optional, slide_size());
                if snapshot.is_some() && body.get("fromPresentationId").is_some() {
                    issues.custom_root("Send a snapshot or a presentation to copy, not both");
                }
                CreateInput {
                    name: name.into_option(),
                    folder_id: folder_id.into_option(),
                    has_snapshot: snapshot.is_some(),
                    from_id: from_id.into_option(),
                    width: width.into_option(),
                    height: height.into_option(),
                }
            })?;
            let length = headers
                .get(CONTENT_LENGTH)
                .and_then(|value| value.to_str().ok())
                .map_or(f64::NAN, weldsuite_kit::validation::js_number);
            if length > SNAPSHOT_MAX_BYTES + BODY_SLACK {
                return Err(too_large());
            }
            let folder = editable_folder(&caller, input.folder_id.as_deref()).await?;
            let mut default_name = DEFAULT_NAME.to_owned();
            let made = if let Some(from_id) = &input.from_id {
                // A copy of a deck the caller can open (a template).
                let (source, _) = find_deck(&caller, from_id).await?;
                if !source.is_template {
                    default_name = format!("Copy of {}", source.name)
                        .chars()
                        .take(255)
                        .collect();
                }
                let live = live_snapshot(&state, &caller, &source).await?;
                caller
                    .engine(&state, "copyPresentation", json!([live_json(&live)]))
                    .await?
            } else if input.has_snapshot {
                // As the text the client sent: the engine keeps the snapshot's key order.
                let sent = raw_field(&body, "snapshot").unwrap_or_default();
                caller
                    .engine(&state, "newPresentation", json!([sent, null]))
                    .await?
            } else {
                let mut options = Map::new();
                if let Some(width) = input.width {
                    options.insert("width".into(), json!(width));
                }
                if let Some(height) = input.height {
                    options.insert("height".into(), json!(height));
                }
                // A new deck starts from the workspace's brand.
                if let Some(kit) = default_brand_kit(&caller.db).await? {
                    options.insert("brandKit".into(), kit);
                }
                let options = if options.is_empty() {
                    Value::Null
                } else {
                    Value::Object(options)
                };
                caller
                    .engine(&state, "newPresentation", json!([null, options]))
                    .await?
            };
            if made["ok"] != Value::Bool(true) {
                return Err(match made["reason"].as_str() {
                    Some("too_large") => too_large(),
                    _ => ApiError::bad_request("The snapshot is not a presentation")
                        .with_details(json!({ "reason": "invalid_snapshot" }))
                        .into(),
                });
            }
            let checkpoint = engine_checkpoint(&made)?;
            let name = input.name.unwrap_or(default_name);
            let created = save_new_deck(&state, &caller, name, folder, checkpoint).await?;
            Ok(Created(created.summary(DriveRole::Owner, caller.may_update(), None)).into_response())
        }
        .await,
    )
}

/// Stores a new deck from its first checkpoint: the checkpoint first, so a
/// room never opens a deck without one, then its drive file and row, and
/// reports both.
pub(crate) async fn save_new_deck(
    state: &SlidesState,
    caller: &Caller,
    name: String,
    folder: Option<String>,
    checkpoint: Vec<u8>,
) -> Result<DeckRecord, Refusal> {
    let deck_id = generate_id("prs");
    let key = snapshot_key_for(&caller.workspace_id, &deck_id);
    let size = i64::try_from(checkpoint.len()).unwrap_or(i64::MAX);
    let files = caller.files(state)?;
    let options = PutOptions::content_type("application/gzip").with_metadata("revision", "0");
    files
        .private
        .put_boxed(&key, checkpoint, &options)
        .await
        .map_err(|error| {
            tracing::error!(%error, "[slides-api] writing a checkpoint failed");
            Refusal::from(ApiError::internal())
        })?;
    let at = OffsetDateTime::now_utc();
    let stamp = iso_timestamp(at);
    let file = create_file(
        &caller.db,
        &NewFile {
            file_name: name.clone(),
            original_name: Some(name),
            mime_type: WELDSLIDES_MIME_TYPE.to_owned(),
            file_size: size,
            file_type: Some("presentation".to_owned()),
            storage_path: key.clone(),
            file_key: Some(key.clone()),
            bucket: Some("private".to_owned()),
            folder_id: folder,
            metadata: Some(json!({ "weldPresentationId": deck_id })),
            uploaded_by_id: caller.user_id.clone(),
            ..NewFile::default()
        },
        &stamp,
    )
    .await?;
    let file_id = file["id"].as_str().unwrap_or_default().to_owned();
    records::insert_deck(
        &caller.db,
        &deck_id,
        &file_id,
        &key,
        &caller.user_id,
        utc_timestamp(at),
    )
    .await?;
    let Some(created) = records::get_deck(&caller.db, &deck_id).await? else {
        tracing::error!(deck_id, "[slides-api] a presentation vanished after insert");
        return Err(ApiError::internal().into());
    };
    caller.publish(
        state,
        FILE_CREATED,
        &created.file_id,
        &json!({
            "id": created.file_id,
            "name": created.name,
            "folderId": created.folder_id,
            "fileType": "presentation",
            "fileSize": size,
        }),
    );
    caller.publish(
        state,
        PRESENTATION_CREATED,
        &created.id,
        &created.event_data(),
    );
    Ok(created)
}

/// A top-level field of a JSON body as the text it was sent as.
fn raw_field(body: &[u8], key: &str) -> Option<String> {
    let fields: std::collections::HashMap<String, Box<serde_json::value::RawValue>> =
        serde_json::from_slice(body).ok()?;
    fields.get(key).map(|raw| raw.get().to_owned())
}

fn too_large() -> Refusal {
    ApiError::bad_request(TOO_LARGE)
        .with_details(json!({ "reason": "too_large" }))
        .into()
}

// ── GET /:id ────────────────────────────────────────────────────────────────

pub(crate) async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    answer(
        async {
            let (deck, role) = find_deck(&caller, &id).await?;
            let published =
                records::publication_access(&caller.db, std::slice::from_ref(&deck.id)).await?;
            Ok(Data(deck.summary(
                role,
                caller.may_update(),
                published.get(&deck.id).map(String::as_str),
            ))
            .into_response())
        }
        .await,
    )
}

// ── PATCH /:id ──────────────────────────────────────────────────────────────

#[allow(clippy::option_option, reason = "absent keeps, null clears")]
struct UpdateInput {
    name: Option<String>,
    folder_id: weldsuite_kit::validation::Field<String>,
    is_template: Option<bool>,
    /// `Some(None)` is an explicit null.
    category: Option<Option<String>>,
}

#[allow(
    clippy::too_many_lines,
    reason = "validate, write, refresh, publish, in order"
)]
pub(crate) async fn update(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, |issues, body| {
                let name = issues.text_with(
                    body,
                    "name",
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(255)),
                );
                let folder_id = issues.text(body, "folderId", Presence::Nullish, None, None);
                let is_template = issues.boolean(body, "isTemplate", Presence::Optional);
                let category = issues.choice(
                    body,
                    "templateCategory",
                    Presence::Nullish,
                    &TEMPLATE_CATEGORIES,
                );
                // `refine`: something besides `undefined` was sent.
                if !["name", "folderId", "isTemplate", "templateCategory"]
                    .iter()
                    .any(|key| body.contains_key(*key))
                {
                    issues.custom_root("Send something to change");
                }
                UpdateInput {
                    name: name.into_option(),
                    folder_id,
                    is_template: is_template.into_option(),
                    category: match category {
                        weldsuite_kit::validation::Field::Absent => None,
                        weldsuite_kit::validation::Field::Null => Some(None),
                        weldsuite_kit::validation::Field::Set(category) => Some(Some(category)),
                    },
                }
            })?;
            let (deck, role) = find_deck(&caller, &id).await?;
            if !can_edit(Some(role)) {
                return Err(Refusal::forbidden(VIEW_ONLY));
            }
            // Moving out of a folder is an edit of the deck; moving into one needs a say in that folder.
            let target = if input.folder_id.is_absent() {
                Change::Keep
            } else {
                Change::Set(
                    editable_folder(&caller, input.folder_id.as_set().map(String::as_str)).await?,
                )
            };
            let file_update = FileUpdate {
                file_name: input.name.clone().map_or(Change::Keep, Change::Set),
                folder_id: target,
                ..FileUpdate::default()
            };
            if input.name.is_some() || !input.folder_id.is_absent() {
                match update_file(&caller.db, &deck.file_id, &file_update, &now()).await? {
                    UpdatedFile::Updated { .. } => {}
                    UpdatedFile::NameConflict => {
                        return Err(ApiError::conflict(
                            "A file with this name already exists in this folder",
                        )
                        .into());
                    }
                    UpdatedFile::NotFound => {
                        return Err(Refusal::not_found("Presentation", &deck.id));
                    }
                }
            }
            // Un-templating a deck drops its category unless one is sent with it.
            let category = match (&input.category, input.is_template) {
                (Some(category), _) => Some(category.clone()),
                (None, Some(false)) => Some(None),
                (None, _) => None,
            };
            let change = DeckChange {
                is_template: input.is_template,
                template_category: category,
            };
            if !change.is_empty() {
                records::update_deck(
                    &caller.db,
                    &deck.id,
                    &change,
                    &caller.user_id,
                    weldsuite_db::utc_now(),
                )
                .await?;
            }
            let Some(updated) = records::get_deck(&caller.db, &deck.id).await? else {
                return Err(Refusal::not_found("Presentation", &deck.id));
            };
            let renamed = updated.name != deck.name;
            if renamed {
                crate::publications::refresh_title(&state, &caller, &updated).await;
            }
            let moved = updated.folder_id != deck.folder_id;
            let file_data = json!({
                "id": updated.file_id,
                "name": updated.name,
                "folderId": updated.folder_id,
                "fileType": "presentation",
            });
            let mut changes = Map::new();
            if renamed {
                changes.insert(
                    "name".into(),
                    json!({ "old": deck.name, "new": updated.name }),
                );
            }
            if updated.is_template != deck.is_template {
                changes.insert(
                    "isTemplate".into(),
                    json!({ "old": deck.is_template, "new": updated.is_template }),
                );
            }
            if updated.template_category != deck.template_category {
                changes.insert(
                    "templateCategory".into(),
                    json!({ "old": deck.template_category, "new": updated.template_category }),
                );
            }
            if renamed {
                let mut name_change = Map::new();
                name_change.insert(
                    "name".into(),
                    json!({ "old": deck.name, "new": updated.name }),
                );
                caller.publish_changes(
                    &state,
                    FILE_UPDATED,
                    &updated.file_id,
                    &file_data,
                    name_change,
                );
            }
            if moved {
                caller.publish(&state, FILE_MOVED, &updated.file_id, &file_data);
            }
            if changes.is_empty() {
                caller.publish(
                    &state,
                    PRESENTATION_UPDATED,
                    &updated.id,
                    &updated.event_data(),
                );
            } else {
                caller.publish_changes(
                    &state,
                    PRESENTATION_UPDATED,
                    &updated.id,
                    &updated.event_data(),
                    changes,
                );
            }
            let published =
                records::publication_access(&caller.db, std::slice::from_ref(&updated.id)).await?;
            Ok(
                Data(updated.summary(role, true, published.get(&updated.id).map(String::as_str)))
                    .into_response(),
            )
        }
        .await,
    )
}

// ── DELETE /:id ─────────────────────────────────────────────────────────────

pub(crate) async fn remove(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, role) = find_deck(&caller, &id).await?;
            if !can_edit(Some(role)) {
                return Err(Refusal::forbidden(VIEW_ONLY));
            }
            if soft_delete_file(&caller.db, &deck.file_id, &now())
                .await?
                .is_none()
            {
                return Err(Refusal::not_found("Presentation", &deck.id));
            }
            mark_drive_trash_due(
                caller.master(&state).as_ref(),
                &caller.workspace_id,
                OffsetDateTime::now_utc(),
            )
            .await;
            caller.publish(
                &state,
                FILE_DELETED,
                &deck.file_id,
                &json!({
                    "id": deck.file_id,
                    "name": deck.name,
                    "folderId": deck.folder_id,
                    "fileType": "presentation",
                }),
            );
            // A trashed deck stops being shown and shared at once.
            crate::shows::end_for_deck(&state, &caller, &deck.id).await?;
            crate::publications::unpublish(&state, &caller, &deck).await?;
            caller.publish(&state, PRESENTATION_DELETED, &deck.id, &deck.event_data());
            Ok(NoContent.into_response())
        }
        .await,
    )
}

// ── POST /:id/session ───────────────────────────────────────────────────────

pub(crate) async fn session(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, role) = find_deck(&caller, &id).await?;
            let mode = caller.session_mode(role);
            let master = caller.master(&state);
            let (name, picture) =
                member_profile(&caller.db, master.as_ref(), &caller.user_id).await?;
            let color = color_for(&caller.user_id);
            let mut admission = deck.room_meta(&caller.workspace_id);
            if let Value::Object(fields) = &mut admission {
                fields.insert("userId".into(), json!(caller.user_id));
                fields.insert("name".into(), json!(name.as_deref().unwrap_or("Unknown")));
                fields.insert("picture".into(), json!(picture));
                fields.insert("color".into(), json!(color));
                fields.insert("canEdit".into(), json!(mode == "edit"));
                fields.insert("canComment".into(), json!(mode == "comment"));
            }
            let ticket = caller
                .room(
                    &state,
                    &room_name(&caller.workspace_id, &deck.id),
                    "admit",
                    json!([admission]),
                )
                .await?;
            Ok(Data(json!({
                "ticket": ticket,
                "canEdit": mode == "edit",
                "mode": mode,
                "color": color,
            }))
            .into_response())
        }
        .await,
    )
}

// ── GET /:id/snapshot ───────────────────────────────────────────────────────

pub(crate) async fn snapshot(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, _) = find_deck(&caller, &id).await?;
            let live = live_snapshot(&state, &caller, &deck).await?;
            // The room hands over JSON text; spliced in rather than parsed and re-encoded.
            let body = format!(
                r#"{{"data":{{"revision":{},"snapshot":{}}}}}"#,
                live["revision"],
                live["json"].as_str().unwrap_or("null")
            );
            let mut response = (StatusCode::OK, body).into_response();
            let headers = response.headers_mut();
            headers.insert(
                CONTENT_TYPE,
                HeaderValue::from_static("application/json; charset=utf-8"),
            );
            headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
            Ok(response)
        }
        .await,
    )
}

// ── GET /:id/thumbnail ──────────────────────────────────────────────────────

/// The first shown slide as SVG: the one the room drew at its last
/// checkpoint, else the engine's drawing of the live deck.
pub(crate) async fn thumbnail(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, _) = find_deck(&caller, &id).await?;
            if let Some(key) = &deck.thumbnail_key {
                let files = caller.files(&state)?;
                let object = files.private.get_boxed(key).await.map_err(|error| {
                    tracing::error!(%error, "[slides-api] reading a thumbnail failed");
                    Refusal::from(ApiError::internal())
                })?;
                if let Some(object) = object {
                    let svg = String::from_utf8_lossy(&object.bytes).into_owned();
                    return Ok(svg_response(svg, "private, max-age=60"));
                }
            }
            let live = live_snapshot(&state, &caller, &deck).await?;
            let drawn = caller
                .engine(
                    &state,
                    "render",
                    json!([live_json(&live), null, THUMBNAIL_WIDTH]),
                )
                .await?;
            match drawn["svg"].as_str() {
                Some(svg) => Ok(svg_response(svg.to_owned(), "private, max-age=60")),
                None => Err(Refusal::not_found("Thumbnail", &deck.id)),
            }
        }
        .await,
    )
}

// ── GET /:id/render ─────────────────────────────────────────────────────────

/// A slide of the live deck as SVG: `slide` is its id or its index among the
/// shown slides (the first by default), `width` the drawing's width.
pub(crate) async fn render(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Response {
    answer(
        async {
            let (slide, width) = validate_query(raw.as_deref(), |issues, query| {
                let slide = issues.text_with(
                    query,
                    "slide",
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(64)),
                );
                let width = issues.whole_number(
                    query,
                    "width",
                    Presence::Optional,
                    Number {
                        coerce: true,
                        int: true,
                        min: Some(64.0),
                        max: Some(4096.0),
                    },
                );
                (slide.into_option(), width.into_option())
            })?;
            let (deck, _) = find_deck(&caller, &id).await?;
            let live = live_snapshot(&state, &caller, &deck).await?;
            let drawn = caller
                .engine(
                    &state,
                    "render",
                    json!([live_json(&live), slide_arg(slide.as_deref()), width]),
                )
                .await?;
            match drawn["svg"].as_str() {
                Some(svg) => Ok(svg_response(svg.to_owned(), "private, no-store")),
                None => Err(Refusal::not_found(
                    "Slide",
                    slide.as_deref().unwrap_or("first"),
                )),
            }
        }
        .await,
    )
}

/// The engine's `slide` argument: an index when the text is a number, else
/// the slide's id, `null` for the first.
fn slide_arg(slide: Option<&str>) -> Value {
    match slide {
        None => Value::Null,
        Some(text) if text.bytes().all(|b| b.is_ascii_digit()) => text
            .parse::<u32>()
            .map_or_else(|_| json!(text), |index| json!(index)),
        Some(text) => json!(text),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_render_slide_is_an_index_or_an_id() {
        assert_eq!(slide_arg(None), Value::Null);
        assert_eq!(slide_arg(Some("0")), json!(0));
        assert_eq!(slide_arg(Some("12")), json!(12));
        assert_eq!(slide_arg(Some("sld_abc")), json!("sld_abc"));
        // Too big for an index: it can only be an id.
        assert_eq!(slide_arg(Some("99999999999999")), json!("99999999999999"));
    }

    #[test]
    fn a_snapshot_needs_an_integer_version() {
        assert!(is_snapshot_like(&json!({ "version": 1 })));
        assert!(!is_snapshot_like(&json!({ "version": 1.5 })));
        assert!(!is_snapshot_like(&json!({ "version": "1" })));
        assert!(!is_snapshot_like(&json!([1])));
        assert!(!is_snapshot_like(&json!({})));
    }

    #[test]
    fn search_text_is_escaped_for_like() {
        assert_eq!(escape_like("50%_off\\"), "50\\%\\_off\\\\");
    }

    #[test]
    fn the_snapshot_is_read_as_sent() {
        let body = br#"{"name":"x","snapshot":{"b":1,"version":2,"a":[ 1 ]}}"#;
        assert_eq!(
            raw_field(body, "snapshot").as_deref(),
            Some(r#"{"b":1,"version":2,"a":[ 1 ]}"#)
        );
        assert_eq!(raw_field(body, "missing"), None);
    }

    #[test]
    fn an_svg_answer_cannot_script() {
        let response = svg_response("<svg/>".to_owned(), "private, no-store");
        let headers = response.headers();
        assert_eq!(headers[CONTENT_TYPE], "image/svg+xml; charset=utf-8");
        assert_eq!(headers["x-content-type-options"], "nosniff");
        assert!(
            headers["content-security-policy"]
                .to_str()
                .expect("ascii")
                .starts_with("default-src 'none'")
        );
    }
}
