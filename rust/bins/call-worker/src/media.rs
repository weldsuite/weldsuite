//! The seam between the session logic and `LiveKit`: everything that touches
//! the SDK is behind these traits, so the session is tested without a server
//! (and without libwebrtc doing anything).

use std::{future::Future, pin::Pin};

use tokio::sync::mpsc;

pub(crate) type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What happened in the room that the session cares about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum MediaEvent {
    /// The caller pressed a key (`0`-`9`, `*`, `#`, `A`-`D`).
    Dtmf(String),
    /// 10 ms of the caller, mono at [`crate::listen::INPUT_RATE`].
    Audio(Vec<i16>),
    /// The caller's call is picked up: from here they hear the room.
    PickedUp,
    /// The caller's SIP participant is gone.
    CallerLeft,
    /// A member (identity `member-*`) joined the room.
    MemberJoined,
    /// The connection to the room ended.
    Disconnected,
}

/// A joined room: where audio goes, and how to leave.
pub(crate) trait RoomHandle: Send + Sync {
    /// Pushes one 10 ms mono frame at the output rate.
    fn push_frame<'a>(&'a self, samples: &'a [i16]) -> BoxFuture<'a, Result<(), String>>;
    /// Leaves the room.
    fn close(&self) -> BoxFuture<'_, ()>;
}

pub(crate) type Joined = (Box<dyn RoomHandle>, mpsc::UnboundedReceiver<MediaEvent>);

pub(crate) trait RoomConnector: Send + Sync {
    /// Connects, publishes the audio track and subscribes to the caller
    /// (which is what answers the inbound call).
    fn connect(&self, url: String, token: String) -> BoxFuture<'static, Result<Joined, String>>;
}

/// Fetches recorded audio from the server (`source.url`).
pub(crate) trait AudioFetcher: Send + Sync {
    fn fetch<'a>(&'a self, url: &'a str) -> BoxFuture<'a, Result<Vec<u8>, String>>;
}
