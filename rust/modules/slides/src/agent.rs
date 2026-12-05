//! What WeldAgent tools do with presentations, in process.
//!
//! | `op` | |
//! |---|---|
//! | `find` | presentations the person can open (by name) |
//! | `create` | a new presentation from a deck spec |
//! | `read` | a presentation as an outline or its text |
//! | `add` | add the slides of a deck spec |
//! | `update` | rename |
//!
//! Every call acts for the person the agent works for: they see and change
//! only what their WeldDrive access allows, with the `presentations:*`
//! permissions they hold now. Writes go through the room of the deck, so
//! everyone with it open sees them arrive. `Err` is the message the tool
//! shows the model.

use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{FILE_UPDATED, PRESENTATION_UPDATED};
use weldsuite_core_domain::drive_access::{load_drive_access_for_user, visible_files};
use weldsuite_core_domain::files::{Change, FileUpdate, UpdatedFile, update_file};
use weldsuite_db::{PgPool, ReadOnlyReason, TenantPermissionQueries, read_only_message};
use weldsuite_events::{EventContext, EventSource};
use weldsuite_permissions::{Permissions, resolve_effective_permissions};

use crate::records::{self, ListDecks, default_brand_kit, room_name};
use crate::routes::{
    VIEW_ONLY, engine_checkpoint, find_deck, live_json, live_snapshot, save_new_deck,
};
use crate::{Caller, Refusal, SlidesState, now};

/// Who an agent call acts for, and where.
#[derive(Debug, Clone, Copy)]
pub struct AgentScope<'a> {
    pub db: &'a PgPool,
    pub user_id: &'a str,
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    /// Why the workspace may only be read, when it may. Writes are refused
    /// with the gate's message; reads pass.
    pub read_only: Option<ReadOnlyReason>,
}

fn message(refusal: &Refusal) -> String {
    match refusal {
        Refusal::Response(response) => match response.status() {
            http::StatusCode::NOT_FOUND => "Presentation not found".to_owned(),
            http::StatusCode::FORBIDDEN => "Forbidden".to_owned(),
            _ => "The request was refused".to_owned(),
        },
        Refusal::Database(_) => "Internal server error".to_owned(),
    }
}

fn url_of(id: &str) -> String {
    format!("/weldslides/{id}")
}

async fn caller_for(scope: &AgentScope<'_>, state: &SlidesState) -> Result<Caller, String> {
    let queries = TenantPermissionQueries::new(scope.db.clone());
    let resolved = resolve_effective_permissions(&queries, scope.user_id)
        .await
        .map_err(|error| {
            tracing::error!(%error, "[slides/agent] resolving permissions failed");
            "Internal server error".to_owned()
        })?;
    Ok(Caller {
        db: scope.db.clone(),
        user_id: scope.user_id.to_owned(),
        permissions: Permissions::new(resolved, None, false, scope.user_id.to_owned()),
        events: EventContext::new(
            scope.workspace_id.to_owned(),
            scope.user_id.to_owned(),
            EventSource::Api,
        ),
        read_only: false,
        workspace_id: scope.workspace_id.to_owned(),
        files: None,
        collab: None,
        master: state.master.clone(),
    })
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

/// A tool call on presentations, for the person the agent works for.
///
/// # Errors
///
/// The message for the model: no permission, an unknown or unreadable
/// presentation, a deck spec the engine refused, a change the room refused.
#[allow(clippy::too_many_lines)] // the five operations
pub async fn agent_call(
    state: &SlidesState,
    scope: &AgentScope<'_>,
    op: &str,
    id: Option<&str>,
    input: &Value,
) -> Result<Value, String> {
    let caller = caller_for(scope, state).await?;
    let need = |key: &str| {
        if caller.can(key) {
            Ok(())
        } else {
            Err("Forbidden".to_owned())
        }
    };
    let writable = || -> Result<(), String> {
        if let Some(reason) = scope.read_only {
            return Err(read_only_message(Some(reason)).to_owned());
        }
        Ok(())
    };
    let id_arg = || id.ok_or_else(|| "A presentation id is required".to_owned());
    match op {
        "find" => {
            need("presentations:read")?;
            let access = load_drive_access_for_user(&caller.db, Some(&caller.user_id))
                .await
                .map_err(|e| e.to_string())?;
            let params = ListDecks {
                visible: visible_files(&access),
                search: input["query"]
                    .as_str()
                    .filter(|query| !query.is_empty())
                    .map(|query| format!("%{}%", escape_like(query))),
                templates: false,
                limit: input["limit"].as_i64().unwrap_or(20).clamp(1, 100),
                offset: 0,
            };
            let (rows, total) = records::list_decks(&caller.db, &params)
                .await
                .map_err(|e| e.to_string())?;
            let decks: Vec<Value> = rows
                .iter()
                .map(|deck| {
                    json!({
                        "id": deck.id, "name": deck.name, "updatedAt": deck.updated_at,
                        "revision": deck.revision, "url": url_of(&deck.id),
                    })
                })
                .collect();
            Ok(json!({ "presentations": decks, "total": total }))
        }
        "create" => {
            need("presentations:create")?;
            writable()?;
            let spec = input["spec"].to_string();
            let mut options = serde_json::Map::new();
            if let Some(kit) = default_brand_kit(&caller.db)
                .await
                .map_err(|e| e.to_string())?
            {
                options.insert("brandKit".into(), kit);
            }
            let made = caller
                .engine(
                    state,
                    "fromSpec",
                    json!([
                        spec,
                        if options.is_empty() {
                            Value::Null
                        } else {
                            Value::Object(options)
                        }
                    ]),
                )
                .await
                .map_err(|r| message(&r))?;
            if made["ok"] != json!(true) {
                return Err("The deck spec is not valid".to_owned());
            }
            let checkpoint = engine_checkpoint(&made).map_err(|r| message(&r))?;
            let name = input["name"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .or_else(|| made["title"].as_str().map(str::to_owned))
                .unwrap_or_else(|| "Untitled presentation".to_owned());
            let name: String = name.chars().take(255).collect();
            let deck = save_new_deck(state, &caller, name, None, checkpoint)
                .await
                .map_err(|r| message(&r))?;
            Ok(
                json!({ "id": deck.id, "name": deck.name, "slides": made["slides"], "url": url_of(&deck.id) }),
            )
        }
        "read" => {
            need("presentations:read")?;
            let (deck, _) = find_deck(&caller, id_arg()?)
                .await
                .map_err(|r| message(&r))?;
            let live = live_snapshot(state, &caller, &deck)
                .await
                .map_err(|r| message(&r))?;
            let method = if input["format"].as_str() == Some("text") {
                "text"
            } else {
                "outline"
            };
            let read = caller
                .engine(state, method, json!([live_json(&live)]))
                .await
                .map_err(|r| message(&r))?;
            Ok(json!({
                "id": deck.id, "name": deck.name, "revision": live["revision"],
                "url": url_of(&deck.id), method: read,
            }))
        }
        "add" => {
            need("presentations:update")?;
            writable()?;
            let (deck, role) = find_deck(&caller, id_arg()?)
                .await
                .map_err(|r| message(&r))?;
            if !caller.may_edit(role) {
                return Err(VIEW_ONLY.to_owned());
            }
            let live = live_snapshot(state, &caller, &deck)
                .await
                .map_err(|r| message(&r))?;
            let placed = caller
                .engine(
                    state,
                    "specOps",
                    json!([live_json(&live), input["spec"].to_string(), input["after"]]),
                )
                .await
                .map_err(|r| message(&r))?;
            if placed["ok"] != json!(true) {
                return Err("The deck spec is not valid".to_owned());
            }
            let written = caller
                .room(
                    state,
                    &room_name(&caller.workspace_id, &deck.id),
                    "applyOps",
                    json!([
                        deck.room_meta(&caller.workspace_id),
                        placed["op"],
                        caller.user_id
                    ]),
                )
                .await
                .map_err(|r| message(&r))?;
            if written["committed"] != json!(true) {
                return Err(written["refused"]
                    .as_str()
                    .unwrap_or("The presentation changed, try again")
                    .to_owned());
            }
            caller.publish(state, PRESENTATION_UPDATED, &deck.id, &deck.event_data());
            Ok(
                json!({ "id": deck.id, "revision": written["revision"], "slides": placed["slides"] }),
            )
        }
        "update" => {
            need("presentations:update")?;
            writable()?;
            let (deck, role) = find_deck(&caller, id_arg()?)
                .await
                .map_err(|r| message(&r))?;
            if !caller.may_edit(role) {
                return Err(VIEW_ONLY.to_owned());
            }
            let Some(name) = input["name"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty() && name.chars().count() <= 255)
            else {
                return Err("name must be 1 to 255 characters".to_owned());
            };
            match update_file(
                &caller.db,
                &deck.file_id,
                &FileUpdate {
                    file_name: Change::Set(name.to_owned()),
                    ..FileUpdate::default()
                },
                &now(),
            )
            .await
            .map_err(|e| e.to_string())?
            {
                UpdatedFile::Updated { .. } => {}
                UpdatedFile::NameConflict => {
                    return Err("A file with this name already exists in this folder".to_owned());
                }
                UpdatedFile::NotFound => return Err("Presentation not found".to_owned()),
            }
            crate::publications::refresh_title(
                state,
                &caller,
                &records::DeckRecord {
                    name: name.to_owned(),
                    ..deck.clone()
                },
            )
            .await;
            caller.publish(
                state,
                FILE_UPDATED,
                &deck.file_id,
                &json!({ "id": deck.file_id, "name": name, "fileType": "presentation" }),
            );
            Ok(json!({ "id": deck.id, "name": name, "url": url_of(&deck.id) }))
        }
        other => Err(format!("Unknown presentations operation: {other}")),
    }
}
