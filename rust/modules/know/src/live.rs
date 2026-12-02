//! Live editing (ADR KNOW-005): `POST /pages/:id/session` admits the caller
//! to the page's room in collab-rooms and answers its ticket, which the
//! platform opens `/api/knowledge/connect?ticket=…` with (the server proxies
//! that socket to the room). The routes that replace a page's content or
//! change its lock tell the room ([`reset`], [`rejoin`]).

use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys::KNOWLEDGE_UPDATE;
use weldsuite_kit::{ApiError, Data};
use weldsuite_know_domain::live::{color_for, member_profile, rejoin_room, reset_room, room_name};
use weldsuite_ports::collab::{CollabError, KNOW_ROOM};

use crate::pages::load_page;
use crate::{Caller, KnowState, Refusal};

// ── POST /pages/:id/session ────────────────────────────────────────────────

/// A ticket for the page's room, and what the caller may do there: edit when
/// they could save the page (the update permission, the editor role in its
/// teamspace, the page not locked, the workspace not read-only), else watch.
pub(crate) async fn session(
    State(state): State<KnowState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some(collab) = state.collab.as_ref() else {
            return Err(ApiError::unavailable("Live editing is not configured").into());
        };
        let (page, access) = load_page(&caller.db, &id, &caller.user_id).await?;
        let can_edit = !caller.read_only
            && caller.can(KNOWLEDGE_UPDATE)
            && access.can_write
            && page["isLocked"] != true;
        let (name, picture) =
            member_profile(&caller.db, caller.master.as_ref(), &caller.user_id).await?;
        let color = color_for(&caller.user_id);
        let admission = json!({
            "workspaceId": caller.workspace_id,
            "pageId": id,
            "userId": caller.user_id,
            "name": name.as_deref().unwrap_or("Unknown"),
            "picture": picture,
            "color": color,
            "canEdit": can_edit,
        });
        let room = room_name(&caller.workspace_id, &id);
        let ticket = collab
            .call(KNOW_ROOM, &room, "admit", json!([admission]))
            .await
            .map_err(|error| -> Refusal {
                match error {
                    CollabError::Threw(message) => {
                        tracing::error!(%message, page_id = %id, "[know] the room refused an admission");
                        ApiError::internal().into()
                    }
                    CollabError::Unavailable(error) => {
                        tracing::error!(%error, page_id = %id, "[know] collab-rooms unreachable");
                        ApiError::unavailable("Live editing is unavailable").into()
                    }
                }
            })?;
        let Value::String(ticket) = ticket else {
            tracing::error!(page_id = %id, "[know] the room answered an admission without a ticket");
            return Err(ApiError::internal().into());
        };
        Ok::<_, Refusal>(
            Data(json!({ "ticket": ticket, "canEdit": can_edit, "color": color })).into_response(),
        )
    }
    .await;
    match result {
        Ok(response) => response,
        Err(refusal) => refusal.respond("Failed to open a live session"),
    }
}

/// The page's content was replaced from outside the editor: everyone on it
/// starts over from the stored content.
pub(crate) async fn reset(state: &KnowState, caller: &Caller, page_id: &str) {
    reset_room(state.collab.as_ref(), &caller.workspace_id, page_id).await;
}

/// Who may edit the page changed: everyone on it comes back with a new ticket.
pub(crate) async fn rejoin(state: &KnowState, caller: &Caller, page_id: &str) {
    rejoin_room(state.collab.as_ref(), &caller.workspace_id, page_id).await;
}
