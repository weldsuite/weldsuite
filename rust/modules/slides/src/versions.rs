//! Version history: saved copies of a deck, each a snapshot next to its
//! checkpoint. The room holds the live deck, so it writes the snapshots and
//! runs restores.

use std::io::Read;

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::header::CACHE_CONTROL;
use http::{HeaderMap, HeaderValue};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    PRESENTATION_UPDATED, PRESENTATION_VERSION_CREATED, PRESENTATION_VERSION_UPDATED,
};
use weldsuite_core_domain::plan_history::{History, PlanHistory};
use weldsuite_kit::validation::{Number, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, List, Pagination, generate_id};
use weldsuite_schema::tenant::presentation_versions;

use crate::records::{
    self, DeckRecord, NewVersion, get_version, room_name, to_version, version_event_data,
    version_key_for,
};
use crate::routes::{editable_deck, find_deck};
use crate::{Caller, Refusal, SlidesState, answer, validate, validate_query};

const DEFAULT_LIMIT: i64 = 50;

/// `{ name: z.string().trim().min(1).max(255) }`.
fn version_name(headers: &HeaderMap, body: &Bytes) -> Result<String, Refusal> {
    validate(headers, body, |issues, body| {
        issues
            .text_with(
                body,
                "name",
                Presence::Required,
                Text::trimmed(Some(1), Some(255)),
            )
            .into_option()
            .unwrap_or_default()
    })
}

/// A number the room answered with, as the integer column takes it.
fn room_int(answer: &Value, key: &str) -> Result<i32, Refusal> {
    answer[key]
        .as_i64()
        .and_then(|number| i32::try_from(number).ok())
        .ok_or_else(|| {
            tracing::error!(key, "[slides-api] the room answered without a number");
            ApiError::internal().into()
        })
}

// ── GET / ───────────────────────────────────────────────────────────────────

pub(crate) async fn list(
    caller: Caller,
    history: PlanHistory,
    Path(id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Response {
    answer(
        async {
            let (limit, cursor) = validate_query(raw.as_deref(), |issues, query| {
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
                let cursor = issues.text(query, "cursor", Presence::Optional, Some(1), Some(255));
                (limit.into_option(), cursor.into_option())
            })?;
            let (deck, _) = find_deck(&caller, &id).await?;
            let limit = limit.unwrap_or(DEFAULT_LIMIT);
            let shown = history.shown(History::Versions, presentation_versions::Column::CreatedAt);
            let total = records::count_versions(&caller.db, &deck.id, shown.clone()).await?;
            let after = match cursor.as_deref() {
                Some(after) => match get_version(&caller.db, &deck.id, after).await? {
                    Some(last) => Some(last),
                    // An unknown cursor is an empty page.
                    None => return Ok(page(&[], total, false)),
                },
                None => None,
            };
            let mut rows =
                records::list_versions(&caller.db, &deck.id, limit, after.as_ref(), shown).await?;
            let has_more = i64::try_from(rows.len()).unwrap_or(i64::MAX) > limit;
            rows.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
            Ok(page(&rows, total, has_more))
        }
        .await,
    )
}

fn page(
    rows: &[weldsuite_schema::tenant::presentation_versions::Model],
    total: i64,
    has_more: bool,
) -> Response {
    let cursor = if has_more {
        rows.last().map(|row| row.id.clone())
    } else {
        None
    };
    List::new(
        rows.iter().map(to_version).collect(),
        Pagination::new(u64::try_from(total).unwrap_or(0), has_more, cursor),
    )
    .into_response()
}

// ── POST / ──────────────────────────────────────────────────────────────────

pub(crate) async fn create(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let name = version_name(&headers, &body)?;
            let deck = editable_deck(&caller, &id).await?;
            let workspace = &caller.workspace_id;
            let version_id = generate_id("prsv");
            let snapshot_key = version_key_for(&deck.snapshot_key_in(workspace), &version_id);
            let saved = caller
                .room(
                    &state,
                    &room_name(workspace, &deck.id),
                    "saveVersion",
                    json!([deck.room_meta(workspace), snapshot_key]),
                )
                .await?;
            let row = records::insert_version(
                &caller.db,
                &NewVersion {
                    id: &version_id,
                    presentation_id: &deck.id,
                    revision: room_int(&saved, "revision")?,
                    name: Some(&name),
                    snapshot_key: &snapshot_key,
                    size: room_int(&saved, "size")?,
                    created_by_id: &caller.user_id,
                },
                weldsuite_db::utc_now(),
            )
            .await?;
            caller.publish(
                &state,
                PRESENTATION_VERSION_CREATED,
                &version_id,
                &version_event_data(&row),
            );
            Ok(Created(to_version(&row)).into_response())
        }
        .await,
    )
}

// ── PATCH /:versionId ───────────────────────────────────────────────────────

pub(crate) async fn rename(
    State(state): State<SlidesState>,
    caller: Caller,
    Path((id, version_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let name = version_name(&headers, &body)?;
            let deck = editable_deck(&caller, &id).await?;
            let Some(previous) = get_version(&caller.db, &deck.id, &version_id).await? else {
                return Err(Refusal::not_found("Version", &version_id));
            };
            let Some(row) =
                records::rename_version(&caller.db, &deck.id, &version_id, &name).await?
            else {
                return Err(Refusal::not_found("Version", &version_id));
            };
            let mut changes = Map::new();
            changes.insert(
                "name".into(),
                json!({ "old": previous.name, "new": row.name }),
            );
            caller.publish_changes(
                &state,
                PRESENTATION_VERSION_UPDATED,
                &version_id,
                &version_event_data(&row),
                changes,
            );
            Ok(Data(to_version(&row)).into_response())
        }
        .await,
    )
}

// ── GET /:versionId/snapshot ────────────────────────────────────────────────

/// A stored snapshot: gzipped JSON `{ revision, presentation }`.
fn read_snapshot(bytes: &[u8]) -> Option<Value> {
    let mut text = String::new();
    flate2::read::GzDecoder::new(bytes)
        .read_to_string(&mut text)
        .ok()?;
    serde_json::from_str(&text).ok()
}

pub(crate) async fn snapshot(
    State(state): State<SlidesState>,
    caller: Caller,
    Path((id, version_id)): Path<(String, String)>,
) -> Response {
    answer(
        async {
            let (deck, _) = find_deck(&caller, &id).await?;
            let Some(version) = get_version(&caller.db, &deck.id, &version_id).await? else {
                return Err(Refusal::not_found("Version", &version_id));
            };
            let files = caller.files(&state)?;
            let object = files
                .private
                .get_boxed(&version.snapshot_key)
                .await
                .map_err(|error| {
                    tracing::error!(%error, "[slides-api] reading a version failed");
                    Refusal::from(ApiError::internal())
                })?;
            let Some(object) = object else {
                return Err(Refusal::not_found("Version", &version_id));
            };
            let stored = read_snapshot(&object.bytes).ok_or_else(|| {
                tracing::error!(
                    key = version.snapshot_key,
                    "[slides-api] a version's snapshot does not read"
                );
                Refusal::from(ApiError::internal())
            })?;
            let mut response = Data(json!({
                "revision": stored["revision"],
                "snapshot": stored["presentation"],
            }))
            .into_response();
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
            Ok(response)
        }
        .await,
    )
}

// ── POST /:versionId/restore ────────────────────────────────────────────────

pub(crate) async fn restore(
    State(state): State<SlidesState>,
    caller: Caller,
    Path((id, version_id)): Path<(String, String)>,
) -> Response {
    answer(
        async {
            let deck = editable_deck(&caller, &id).await?;
            let Some(version) = get_version(&caller.db, &deck.id, &version_id).await? else {
                return Err(Refusal::not_found("Version", &version_id));
            };
            let workspace = &caller.workspace_id;
            let auto_version_id = generate_id("prsv");
            let outcome = caller
                .room(
                    &state,
                    &room_name(workspace, &deck.id),
                    "restoreVersion",
                    json!([{
                        "presentation": deck.room_meta(workspace),
                        "versionId": version_id,
                        "versionKey": version.snapshot_key,
                        "autoVersionId": auto_version_id,
                        "userId": caller.user_id,
                    }]),
                )
                .await?;
            if outcome["ok"] != Value::Bool(true) {
                return Err(Refusal::not_found("Version", &version_id));
            }
            let Some(auto_version) = get_version(&caller.db, &deck.id, &auto_version_id).await?
            else {
                tracing::error!(
                    auto_version_id,
                    "[slides-api] the automatic version is missing after a restore"
                );
                return Err(ApiError::internal().into());
            };
            let updated: DeckRecord = records::get_deck(&caller.db, &deck.id)
                .await?
                .unwrap_or(deck);
            caller.publish(
                &state,
                PRESENTATION_VERSION_CREATED,
                &auto_version_id,
                &version_event_data(&auto_version),
            );
            let mut data = updated.event_data();
            data["revision"] = outcome["revision"].clone();
            data["updatedById"] = json!(caller.user_id);
            let mut changes = Map::new();
            changes.insert(
                "revision".into(),
                json!({ "old": auto_version.revision, "new": outcome["revision"] }),
            );
            caller.publish_changes(&state, PRESENTATION_UPDATED, &updated.id, &data, changes);
            Ok(Data(json!({
                "revision": outcome["revision"],
                "autoVersion": to_version(&auto_version),
            }))
            .into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use flate2::Compression;
    use flate2::write::GzEncoder;

    use super::*;

    #[test]
    fn a_stored_version_reads_as_the_room_wrote_it() {
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        gz.write_all(br#"{"revision":4,"presentation":{"version":1,"slides":[]}}"#)
            .expect("write");
        let bytes = gz.finish().expect("finish");
        let stored = read_snapshot(&bytes).expect("reads");
        assert_eq!(stored["revision"], 4);
        assert_eq!(stored["presentation"]["version"], 1);
        assert!(read_snapshot(b"not gzip").is_none());
    }

    #[test]
    fn the_room_numbers_fit_the_columns() {
        let saved = json!({ "revision": 7, "size": 1024 });
        assert!(matches!(room_int(&saved, "revision"), Ok(7)));
        assert!(room_int(&saved, "missing").is_err());
        assert!(room_int(&json!({ "size": 5_000_000_000_i64 }), "size").is_err());
    }
}
