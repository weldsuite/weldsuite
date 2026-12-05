//! A WeldSlides show room (`/ws/show/:showId`, ADR EVT-017): presenters move
//! through the REST routes and the server publishes to the room; the sockets
//! only listen. What the slides module keeps in the cache (the show live
//! state) is what a socket needs on connecting, so the gateway never opens a
//! database for it.

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use weldsuite_ports::DynCache;
use weldsuite_slides_domain::{SHOW_TTL_SECONDS, ShowLive, peak_key, show_key};

use crate::gateway::Gateway;
use crate::room::{Room, RoomConn};

/// The cache and the secret that sign audience tokens, set once the server
/// has them.
pub(crate) struct ShowGate {
    pub(crate) cache: Arc<dyn DynCache>,
    pub(crate) secret: String,
}

impl Gateway {
    /// Lets the gateway serve show rooms: the cache the slides module keeps
    /// live state in and `PRESENT_TOKEN_SECRET`.
    pub fn set_show_gate(&self, cache: Arc<dyn DynCache>, secret: String) {
        let _ = self.show.set(ShowGate { cache, secret });
    }
}

/// The live state of a show, while it is live.
pub(crate) async fn live(gate: &ShowGate, show_id: &str) -> Option<ShowLive> {
    let text = gate.cache.get_boxed(&show_key(show_id)).await.ok()??;
    serde_json::from_str(&text).ok()
}

fn audience_key(show_id: &str) -> String {
    format!("present:aud:{show_id}")
}

/// A socket joined: it gets the position and each poll state, and the room
/// hears the new audience count.
pub(crate) async fn joined(
    gateway: &Arc<Gateway>,
    room: &Arc<Room>,
    show_id: &str,
    conn: &RoomConn,
) {
    let Some(gate) = gateway.show.get() else {
        return;
    };
    if let Some(live) = live(gate, show_id).await {
        for event in live.events() {
            conn.out.text(event.to_string());
        }
    }
    if conn.role == "audience" {
        count(gateway, gate, room, show_id, 1).await;
    }
}

/// A socket left.
pub(crate) async fn left(gateway: &Arc<Gateway>, room: &Arc<Room>, show_id: &str, conn: &RoomConn) {
    if conn.role != "audience" {
        return;
    }
    if let Some(gate) = gateway.show.get() {
        count(gateway, gate, room, show_id, -1).await;
    }
}

async fn count(gateway: &Arc<Gateway>, gate: &ShowGate, room: &Arc<Room>, show_id: &str, by: i64) {
    let ttl = Some(Duration::from_secs(SHOW_TTL_SECONDS));
    let Ok(audience) = gate
        .cache
        .increment_boxed(&audience_key(show_id), by, ttl)
        .await
    else {
        return;
    };
    let audience = audience.max(0);
    let key = peak_key(show_id);
    let peak: i64 = gate
        .cache
        .get_boxed(&key)
        .await
        .ok()
        .flatten()
        .and_then(|text| text.parse().ok())
        .unwrap_or(0);
    if audience > peak {
        let _ = gate.cache.put_boxed(&key, &audience.to_string(), ttl).await;
    }
    let message = json!({ "type": "audience", "count": audience }).to_string();
    crate::socket::peer(gateway, room, None, &message).await;
}
