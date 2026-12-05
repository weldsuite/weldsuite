//! `GET/PUT/DELETE /api/presentations/:id/publication` (ADR SLIDES-005).
//!
//! A publication is a tenant row (`presentation_publications`) plus, for a
//! public link, a master registry row (`presentation_links`) the portal
//! resolves without opening a tenant database. The room writes the audience
//! snapshot (`refreshPublication`); the link's token is derived from the
//! server secret and the row id, so the url can be printed again while the
//! registry keeps only its hash.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderValue;
use http::header::CACHE_CONTROL;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveModelTrait, ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_catalogs::entity_events::PRESENTATION_UPDATED;
use weldsuite_catalogs::permission_keys::PRESENTATIONS_SHARE;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::{ApiError, Data, NoContent, generate_id};
use weldsuite_ports::FileStores;
use weldsuite_ports::files::PutOptions;
use weldsuite_schema::tenant::presentation_publications as publications;
use weldsuite_slides_domain::{hash_password, publication_hash, publication_token};

use crate::links::{self, NewLink};
use crate::present::{Settings, load_settings, object_body};
use crate::records::DeckRecord;
use crate::routes::{VIEW_ONLY, find_deck};
use crate::{Caller, Refusal, SlidesState, answer};

/// The key the room writes the audience snapshot to by default, next to the
/// deck's checkpoint.
pub(crate) fn default_snapshot_key(deck: &DeckRecord, workspace: &str) -> String {
    let key = deck.snapshot_key_in(workspace);
    let head = key.rfind('/').map_or("", |slash| &key[..=slash]);
    format!("{head}published/audience.json")
}

/// Where the title of a published deck is kept (the snapshot has none).
pub(crate) fn info_key(snapshot_key: &str) -> String {
    let head = snapshot_key
        .rfind('/')
        .map_or("", |slash| &snapshot_key[..=slash]);
    format!("{head}info.json")
}

/// Writes the title sidecar of a deck's publication.
pub(crate) async fn write_info(
    state: &SlidesState,
    caller: &Caller,
    snapshot_key: &str,
    title: &str,
) -> Result<(), Refusal> {
    let files = caller.files(state)?;
    let body = json!({ "title": title }).to_string().into_bytes();
    files
        .private
        .put_boxed(
            &info_key(snapshot_key),
            body,
            &PutOptions::content_type("application/json"),
        )
        .await
        .map_err(|error| {
            tracing::error!(%error, "[slides-api] writing a publication's title failed");
            Refusal::from(ApiError::internal())
        })?;
    Ok(())
}

async fn row_of(db: &PgPool, presentation_id: &str) -> Result<Option<publications::Model>, DbErr> {
    publications::Entity::find()
        .filter(publications::Column::PresentationId.eq(presentation_id))
        .one(&orm(db))
        .await
}

/// A publication as `Publication` in the API client.
fn to_json(
    state: &SlidesState,
    workspace: &str,
    row: &publications::Model,
    has_password: bool,
) -> Value {
    let public = row.access == "public";
    let token = state
        .present
        .token_secret
        .as_deref()
        .filter(|_| public)
        .map(|secret| publication_token(secret, workspace, &row.id));
    let portal = state.present.portal();
    let (url, embed) = match (&token, portal) {
        (Some(token), Some(portal)) => (
            format!("{portal}/p/{token}"),
            Some(format!("{portal}/embed/{token}")),
        ),
        _ => (format!("/weldslides/view/{}", row.presentation_id), None),
    };
    json!({
        "presentationId": row.presentation_id,
        "access": row.access,
        "updateAutomatically": row.update_automatically,
        "hasPassword": has_password,
        "expiresAt": row.expires_at.map(iso_timestamp),
        "url": url,
        "embedUrl": embed,
        "createdAt": iso_timestamp(row.created_at.assume_utc()),
        "updatedAt": iso_timestamp(row.updated_at.assume_utc()),
    })
}

/// The registry row's password flag of a public publication.
async fn has_password(
    state: &SlidesState,
    caller: &Caller,
    row: &publications::Model,
) -> Result<bool, Refusal> {
    let (Some(master), Some(secret)) =
        (caller.master(state), state.present.token_secret.as_deref())
    else {
        return Ok(false);
    };
    if row.access != "public" {
        return Ok(false);
    }
    let token = publication_token(secret, &caller.workspace_id, &row.id);
    Ok(links::find(&master, &publication_hash(&token))
        .await?
        .is_some_and(|link| link.password_hash.is_some()))
}

/// `GET /:id/publication`: the publication, or null.
pub(crate) async fn get(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, _) = find_deck(&caller, &id).await?;
            let Some(row) = row_of(&caller.db, &deck.id).await? else {
                return Ok(Data(Value::Null).into_response());
            };
            let password = has_password(&state, &caller, &row).await?;
            Ok(Data(to_json(&state, &caller.workspace_id, &row, password)).into_response())
        }
        .await,
    )
}

/// How the body changes the publication.
#[allow(clippy::option_option, reason = "absent keeps, null clears")]
struct Input {
    access: String,
    update_automatically: bool,
    /// `Some(None)` removes the password, absent keeps it.
    password: Option<Option<String>>,
    expires_at: Option<Option<OffsetDateTime>>,
}

fn read_input(body: &[u8]) -> Result<Input, Refusal> {
    let fields = object_body(body)?;
    let access = match fields.get("access").and_then(Value::as_str) {
        Some(access @ ("workspace" | "public")) => access.to_owned(),
        _ => return Err(ApiError::bad_request("access must be workspace or public").into()),
    };
    let update_automatically = match fields.get("updateAutomatically") {
        None => true,
        Some(value) => value
            .as_bool()
            .ok_or_else(|| ApiError::bad_request("updateAutomatically must be true or false"))?,
    };
    let password = match fields.get("password") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(text)) if (4..=200).contains(&text.chars().count()) => {
            Some(Some(text.clone()))
        }
        Some(_) => {
            return Err(ApiError::bad_request("password must be 4 to 200 characters").into());
        }
    };
    let expires_at = match fields.get("expiresAt") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(text)) => Some(Some(
            OffsetDateTime::parse(text, &Rfc3339)
                .map_err(|_| ApiError::bad_request("expiresAt must be an ISO 8601 time"))?,
        )),
        Some(_) => return Err(ApiError::bad_request("expiresAt must be an ISO 8601 time").into()),
    };
    Ok(Input {
        access,
        update_automatically,
        password,
        expires_at,
    })
}

/// A deck the caller may publish: shares it, edits it, workspace not frozen.
pub(crate) async fn shareable(caller: &Caller, id: &str) -> Result<DeckRecord, Refusal> {
    let (deck, role) = find_deck(caller, id).await?;
    if !caller.can(PRESENTATIONS_SHARE) {
        return Err(Refusal::forbidden(
            "You do not have permission to share presentations",
        ));
    }
    if !caller.may_edit(role) {
        return Err(Refusal::forbidden(VIEW_ONLY));
    }
    Ok(deck)
}

/// `PUT /:id/publication`: publish, or change how.
#[allow(
    clippy::too_many_lines,
    reason = "validate, write, refresh, publish, in order"
)]
pub(crate) async fn put(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    answer(
        async {
            let deck = shareable(&caller, &id).await?;
            let input = read_input(&body)?;
            let settings: Settings = load_settings(&caller.db).await?;
            let public = input.access == "public";
            if public && !settings.allow_public_links {
                return Err(Refusal::forbidden(
                    "Public links are turned off for this workspace",
                ));
            }
            let secret = if public {
                Some(state.present.secret()?.to_owned())
            } else {
                None
            };
            let master = if public {
                Some(
                    caller
                        .master(&state)
                        .ok_or_else(|| ApiError::unavailable("Presenting is not configured"))?,
                )
            } else {
                caller.master(&state)
            };
            let snapshot_key = default_snapshot_key(&deck, &caller.workspace_id);
            let existing = row_of(&caller.db, &deck.id).await?;
            let expires = match input.expires_at {
                Some(value) if public => value,
                None if public => existing.as_ref().and_then(|row| row.expires_at),
                _ => None,
            };
            let row = match existing {
                Some(row) => {
                    let mut change = publications::ActiveModel {
                        id: Set(row.id.clone()),
                        access: Set(input.access.clone()),
                        update_automatically: Set(input.update_automatically),
                        snapshot_key: Set(Some(
                            row.snapshot_key.clone().unwrap_or(snapshot_key.clone()),
                        )),
                        expires_at: Set(expires),
                        updated_at: Set(utc_now()),
                        ..Default::default()
                    };
                    if !public {
                        change.expires_at = Set(None);
                    }
                    change.update(&orm(&caller.db)).await?
                }
                None => {
                    publications::Entity::insert(publications::ActiveModel {
                        id: Set(generate_id("ppb")),
                        presentation_id: Set(deck.id.clone()),
                        access: Set(input.access.clone()),
                        update_automatically: Set(input.update_automatically),
                        snapshot_key: Set(Some(snapshot_key.clone())),
                        expires_at: Set(expires),
                        created_by_id: Set(Some(caller.user_id.clone())),
                        ..Default::default()
                    })
                    .exec_with_returning(&orm(&caller.db))
                    .await?
                }
            };
            let key = row.snapshot_key.clone().unwrap_or(snapshot_key);
            write_info(&state, &caller, &key, &deck.name).await?;
            // The room writes the audience snapshot from the row just stored.
            let refreshed = caller
                .room(
                    &state,
                    &crate::records::room_name(&caller.workspace_id, &deck.id),
                    "refreshPublication",
                    json!([deck.room_meta(&caller.workspace_id)]),
                )
                .await?;
            if refreshed.is_null() {
                return Err(ApiError::conflict("The presentation could not be published").into());
            }
            let mut password_set = false;
            if let (Some(master), Some(secret)) = (&master, &secret) {
                let token = publication_token(secret, &caller.workspace_id, &row.id);
                let hash = publication_hash(&token);
                let kept = links::find(master, &hash)
                    .await?
                    .and_then(|link| link.password_hash);
                let password_hash = match input.password {
                    Some(Some(password)) => Some(hash_password(
                        secret,
                        &weldsuite_kit::portal::tokens::random_token(8),
                        &password,
                    )),
                    Some(None) => None,
                    None => kept,
                };
                password_set = password_hash.is_some();
                links::upsert(
                    master,
                    NewLink {
                        kind: "publication",
                        token_hash: hash,
                        workspace_id: &caller.workspace_id,
                        presentation_id: &deck.id,
                        show_id: None,
                        snapshot_key: Some(key),
                        access: "public",
                        password_hash,
                        expires_at: expires,
                    },
                )
                .await?;
            } else if let Some(master) = &master {
                // Shared in the workspace only: no public link remains.
                links::revoke_for_deck(master, &caller.workspace_id, &deck.id, Some("publication"))
                    .await?;
            }
            caller.publish(&state, PRESENTATION_UPDATED, &deck.id, &deck.event_data());
            Ok(Data(to_json(&state, &caller.workspace_id, &row, password_set)).into_response())
        }
        .await,
    )
}

/// `DELETE /:id/publication`: stops sharing at once.
pub(crate) async fn remove(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let deck = shareable(&caller, &id).await?;
            unpublish(&state, &caller, &deck).await?;
            Ok(NoContent.into_response())
        }
        .await,
    )
}

/// Deletes the publication and revokes its public link. Also used when a deck
/// goes to the trash.
pub(crate) async fn unpublish(
    state: &SlidesState,
    caller: &Caller,
    deck: &DeckRecord,
) -> Result<(), Refusal> {
    if let Some(master) = caller.master(state) {
        links::revoke_for_deck(&master, &caller.workspace_id, &deck.id, Some("publication"))
            .await?;
    }
    let deleted = publications::Entity::delete_many()
        .filter(publications::Column::PresentationId.eq(deck.id.as_str()))
        .exec(&orm(&caller.db))
        .await?;
    if deleted.rows_affected > 0 {
        caller.publish(state, PRESENTATION_UPDATED, &deck.id, &deck.event_data());
    }
    Ok(())
}

/// Public publications become workspace ones (the policy turned public links
/// off).
pub(crate) async fn demote_public(db: &PgPool) -> Result<(), DbErr> {
    publications::Entity::update_many()
        .col_expr(publications::Column::Access, Expr::value("workspace"))
        .filter(publications::Column::Access.eq("public"))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Rewrites the title next to a deck's publication after a rename (best
/// effort: the viewer shows the old title until the next publish otherwise).
pub(crate) async fn refresh_title(state: &SlidesState, caller: &Caller, deck: &DeckRecord) {
    let Ok(Some(row)) = row_of(&caller.db, &deck.id).await else {
        return;
    };
    if let Some(key) = &row.snapshot_key
        && write_info(state, caller, key, &deck.name).await.is_err()
    {
        tracing::warn!("[slides-api] rewriting a publication's title failed");
    }
}

/// The publication a workspace member may view: the deck has one, it has not
/// expired, and it keeps its snapshot. The caller's Drive role is not
/// checked: sharing in the workspace is the point (ADR SLIDES-005).
async fn live_publication(
    state: &SlidesState,
    caller: &Caller,
    id: &str,
) -> Result<(String, FileStores), Refusal> {
    let Some(row) = row_of(&caller.db, id).await? else {
        return Err(Refusal::not_found("Presentation", id));
    };
    if row
        .expires_at
        .is_some_and(|at| at <= OffsetDateTime::now_utc())
    {
        return Err(Refusal::not_found("Presentation", id));
    }
    let key = if let Some(key) = row.snapshot_key {
        key
    } else {
        let Some(deck) = crate::records::get_deck(&caller.db, id).await? else {
            return Err(Refusal::not_found("Presentation", id));
        };
        default_snapshot_key(&deck, &caller.workspace_id)
    };
    Ok((key, caller.files(state)?))
}

/// `GET /:id/publication/deck`: the audience snapshot with the title, for a
/// member who may not open the deck in WeldDrive.
pub(crate) async fn deck(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (key, files) = live_publication(&state, &caller, &id).await?;
            let Some(object) = files.private.get_boxed(&key).await.map_err(|error| {
                tracing::error!(%error, "[slides-api] reading an audience snapshot failed");
                ApiError::internal()
            })?
            else {
                return Err(Refusal::not_found("Presentation", &id));
            };
            let mut body: Value = serde_json::from_slice(&object.bytes).map_err(|error| {
                tracing::error!(%error, "[slides-api] an audience snapshot is not JSON");
                ApiError::internal()
            })?;
            let title = files
                .private
                .get_boxed(&info_key(&key))
                .await
                .ok()
                .flatten()
                .and_then(|info| serde_json::from_slice::<Value>(&info.bytes).ok())
                .and_then(|info| info["title"].as_str().map(str::to_owned));
            if let (Some(title), Some(fields)) = (title, body.as_object_mut()) {
                fields.insert("title".to_owned(), Value::String(title));
            }
            let mut response = Data(body).into_response();
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
            Ok(response)
        }
        .await,
    )
}

/// `GET /:id/publication/media/:file_id`: a file the published snapshot lists.
pub(crate) async fn media(
    State(state): State<SlidesState>,
    caller: Caller,
    Path((id, file_id)): Path<(String, String)>,
) -> Response {
    answer(
        async {
            let (key, files) = live_publication(&state, &caller, &id).await?;
            let listed = files
                .private
                .get_boxed(&key)
                .await
                .ok()
                .flatten()
                .and_then(|object| String::from_utf8(object.bytes).ok())
                .is_some_and(|text| crate::public::snapshot_lists(&text, &file_id));
            if !listed {
                return Err(Refusal::not_found("File", &file_id));
            }
            Ok(crate::public::media_bytes(&files, &caller.db, &file_id).await)
        }
        .await,
    )
}
