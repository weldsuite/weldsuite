//! Live editing (ADR KNOW-005). A page that is open has a Yjs room in the
//! collab-rooms service (`KnowRoom`, `packages/domains/know`): the room holds
//! the document while people are on the page and relays each edit as it is
//! made. `knowledge_pages.content_json` stays the stored copy: the editors
//! save it, and it seeds a room that has no document yet.
//!
//! A route that replaces a page's stored content from outside the editor (a
//! version restore, the public API) resets the room, so the next editor seeds
//! it from the new content instead of someone saving the old document over
//! it. A route that changes who may edit (the lock) has everyone on the page
//! come back with a new ticket. Both are best effort: without the service
//! there is no room to tell, and one that can't be reached is logged.

use std::sync::Arc;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::CollabRooms;
use weldsuite_ports::collab::KNOW_ROOM;
use weldsuite_schema::tenant::workspace_members as people;

/// The room of a page: `<workspaces.id>:<page id>`.
#[must_use]
pub fn room_name(workspace_id: &str, page_id: &str) -> String {
    format!("{workspace_id}:{page_id}")
}

/// The same colour for a person on every page, and the same one WeldBoard
/// gives them (`colorFor`).
#[must_use]
pub fn color_for(user_id: &str) -> &'static str {
    const PALETTE: [&str; 10] = [
        "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#65a30d",
        "#4f46e5", "#ca8a04",
    ];
    let hash = user_id.encode_utf16().fold(0u32, |hash, unit| {
        hash.wrapping_mul(31).wrapping_add(u32::from(unit))
    });
    PALETTE[(hash % 10) as usize]
}

/// A member's display name (their name, else their email) and account
/// picture, as the others on the page see them.
///
/// # Errors
///
/// The query failed.
pub async fn member_profile(
    db: &PgPool,
    master: Option<&PgPool>,
    user_id: &str,
) -> Result<(Option<String>, Option<String>), sea_orm::DbErr> {
    let row: Option<(Option<String>, Option<String>)> = people::Entity::find()
        .select_only()
        .columns([people::Column::Name, people::Column::Email])
        .filter(people::Column::UserId.eq(user_id))
        .filter(people::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let (name, email) = row.unwrap_or_default();
    let name = name
        .filter(|name| !name.is_empty())
        .or(email.filter(|email| !email.is_empty()));
    let picture = weldsuite_db::load_account_picture(master, user_id).await;
    Ok((name, picture))
}

/// The page's stored content was replaced: everyone on it starts over from
/// the new content.
pub async fn reset_room(collab: Option<&Arc<dyn CollabRooms>>, workspace_id: &str, page_id: &str) {
    tell(collab, workspace_id, page_id, "reset").await;
}

/// Who may edit the page changed: everyone on it comes back with a new
/// ticket, which says what they may do now.
pub async fn rejoin_room(collab: Option<&Arc<dyn CollabRooms>>, workspace_id: &str, page_id: &str) {
    tell(collab, workspace_id, page_id, "rejoin").await;
}

async fn tell(
    collab: Option<&Arc<dyn CollabRooms>>,
    workspace_id: &str,
    page_id: &str,
    method: &'static str,
) {
    let Some(collab) = collab else {
        return;
    };
    let room = room_name(workspace_id, page_id);
    if let Err(error) = collab.call(KNOW_ROOM, &room, method, json!([])).await {
        tracing::warn!(%error, page_id, method, "[know] the page's live room was not told");
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use serde_json::Value;
    use weldsuite_ports::collab::CollabError;
    use weldsuite_ports::{BoxFuture, PortError};

    use super::*;

    #[test]
    fn colours_match_weldboards() {
        // What WeldBoard's `color_for` gives (rust/modules/board/src/lib.rs).
        for (user, colour) in [
            ("", "#2563eb"),
            ("a", "#65a30d"),
            ("user_alice", "#4f46e5"),
            ("user_bob", "#dc2626"),
        ] {
            assert_eq!(color_for(user), colour, "{user}");
        }
    }

    #[derive(Default)]
    struct Rooms {
        calls: Mutex<Vec<(String, String, String)>>,
        down: bool,
    }

    impl CollabRooms for Rooms {
        fn call<'a>(
            &'a self,
            binding: &'a str,
            name: &'a str,
            method: &'a str,
            _args: Value,
        ) -> BoxFuture<'a, Result<Value, CollabError>> {
            self.calls
                .lock()
                .expect("calls")
                .push((binding.into(), name.into(), method.into()));
            let down = self.down;
            Box::pin(async move {
                if down {
                    Err(CollabError::Unavailable(PortError::backend("down")))
                } else {
                    Ok(Value::Null)
                }
            })
        }
    }

    fn block_on<F: Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime")
            .block_on(future)
    }

    #[test]
    fn resets_and_rejoins_the_pages_room() {
        let rooms = Arc::new(Rooms::default());
        let collab: Arc<dyn CollabRooms> = rooms.clone();
        block_on(reset_room(Some(&collab), "ws_1", "kpg_1"));
        block_on(rejoin_room(Some(&collab), "ws_1", "kpg_1"));
        assert_eq!(
            *rooms.calls.lock().expect("calls"),
            vec![
                ("KNOW_ROOM".into(), "ws_1:kpg_1".into(), "reset".into()),
                ("KNOW_ROOM".into(), "ws_1:kpg_1".into(), "rejoin".into()),
            ]
        );
    }

    #[test]
    fn a_room_it_cannot_reach_is_not_the_routes_failure() {
        let collab: Arc<dyn CollabRooms> = Arc::new(Rooms {
            down: true,
            ..Rooms::default()
        });
        block_on(reset_room(Some(&collab), "ws_1", "kpg_1"));
        block_on(reset_room(None, "ws_1", "kpg_1"));
    }
}
