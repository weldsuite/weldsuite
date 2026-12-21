//! Call media: the engine behind a phone call (ADR CALL-011). A call is a
//! room; the member's browser joins it with a token the server mints, and the
//! server dials the phone number into the same room over a SIP trunk. Adapter:
//! `LiveKit` in `weldsuite-video-rooms` (its `SIP`, `RoomService` and `Egress`
//! Twirp APIs), reaching the carrier through an outbound trunk; `Egress`
//! records a call's audio into the private bucket.
//!
//! Errors are [`VideoError`], as for [`crate::video_rooms::DynVideoRooms`].

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::BoxFuture;
pub use crate::video_rooms::{JoinToken, VideoError};

/// A call room to create.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewCallRoom {
    pub name: String,
    /// Free text the server keeps on the room (the call's ids as JSON).
    pub metadata: Option<String>,
    /// Seconds the room stays open while nobody has joined.
    pub empty_timeout_secs: u32,
    /// Seconds the room stays open after the last participant left.
    pub departure_timeout_secs: u32,
    /// The browser and the phone leg.
    pub max_participants: u32,
}

/// The member who joins the room from the browser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallParticipant {
    /// The participant's identity in the room, unique per token.
    pub identity: String,
    pub name: String,
    /// A hidden participant: not listed to the others and not announced to
    /// them. The call worker joins an inbound call's room this way.
    pub hidden: bool,
}

/// A phone number to dial into a room (`CreateSIPParticipant`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SipDial {
    /// The outbound trunk to the carrier.
    pub trunk_id: String,
    /// The number called, E.164.
    pub to: String,
    /// The caller id, E.164 (the trunk's `numbers` may be `*`).
    pub from: String,
    pub room: String,
    /// The phone leg's identity in the room.
    pub identity: String,
    pub name: String,
    pub attributes: BTreeMap<String, String>,
    /// Seconds the callee may ring.
    pub ringing_timeout_secs: u32,
    /// Seconds after which the call is ended.
    pub max_duration_secs: u32,
    /// Play a ringback tone into the room while dialling.
    pub dialtone: bool,
}

/// The phone leg `CreateSIPParticipant` made (`SIPParticipantInfo`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SipParticipant {
    pub participant_id: String,
    pub identity: String,
    pub room: String,
    /// The SIP call's id (`sip.callID`).
    pub sip_call_id: String,
}

/// A call's audio to record (ADR CALL-012): every participant of the room,
/// mixed into one MP3 that the recorder writes to `key` in its bucket, the
/// server's private one (`LiveKit` Egress, `StartRoomCompositeEgress`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallRecording {
    pub room: String,
    /// The object key the recording is written to.
    pub key: String,
}

/// One participant's audio to record (`StartParticipantEgress`): an inbound
/// call's voicemail is the caller's side only. Audio-only MP3 written to `key`
/// in the private bucket, like [`CallRecording`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParticipantRecording {
    pub room: String,
    /// The participant whose audio is recorded.
    pub identity: String,
    /// The object key the recording is written to.
    pub key: String,
}

/// A live call room, as `ListRooms` reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallRoomInfo {
    pub name: String,
    /// The room's metadata as written by [`DynCallRooms::set_room_metadata`];
    /// empty when none was set.
    pub metadata: String,
}

/// The call media provider.
pub trait DynCallRooms: Send + Sync {
    /// Create a call room.
    fn create_call_room<'a>(
        &'a self,
        room: &'a NewCallRoom,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// A token one participant joins `room` with: publish and subscribe audio.
    fn join_token<'a>(
        &'a self,
        room: &'a str,
        participant: &'a CallParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>>;

    /// Dial a phone number into a room. Returns once the call is placed, not
    /// once it is answered.
    fn dial<'a>(&'a self, dial: &'a SipDial) -> BoxFuture<'a, Result<SipParticipant, VideoError>>;

    /// Close the room, which hangs up the phone leg. A room that is gone is
    /// closed.
    fn delete_room<'a>(&'a self, room: &'a str) -> BoxFuture<'a, Result<(), VideoError>>;

    /// Start recording a room's audio. Returns the recording's id (the
    /// egress id); the recording stops by itself when the room closes, and
    /// the media server's webhook says when the file is written.
    fn record<'a>(
        &'a self,
        recording: &'a CallRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>>;

    /// Replace a room's metadata (`UpdateRoomMetadata`). An inbound call's
    /// room is named by the dispatch rule, so the server writes the
    /// workspace and call ids here to find them again from a webhook.
    fn set_room_metadata<'a>(
        &'a self,
        room: &'a str,
        metadata: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let _ = (room, metadata);
        unsupported("set a room's metadata")
    }

    /// The live rooms whose name starts with `prefix`, with their metadata
    /// (`ListRooms`).
    fn list_call_rooms<'a>(
        &'a self,
        prefix: &'a str,
    ) -> BoxFuture<'a, Result<Vec<CallRoomInfo>, VideoError>> {
        let _ = prefix;
        unsupported("list call rooms")
    }

    /// Start recording one participant's audio. Returns the egress id.
    fn record_participant<'a>(
        &'a self,
        recording: &'a ParticipantRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        let _ = recording;
        unsupported("record a participant")
    }

    /// Stop a recording (`StopEgress`). The file is finalised and the
    /// media server's `egress_ended` webhook says when it is written. An
    /// egress that already ended is stopped.
    fn stop_recording<'a>(&'a self, egress_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        let _ = egress_id;
        unsupported("stop a recording")
    }
}

/// The answer of a provider that does not implement a method.
fn unsupported<'a, T: Send + 'a>(what: &str) -> BoxFuture<'a, Result<T, VideoError>> {
    let error = VideoError::new(None, format!("This call media provider cannot {what}"));
    Box::pin(std::future::ready(Err(error)))
}

/// What the call module needs to run calls through [`DynCallRooms`]; present
/// only when the media server and the carrier trunk are both configured.
#[derive(Clone)]
pub struct CallMedia {
    pub rooms: Arc<dyn DynCallRooms>,
    /// The server URL browsers connect to (`LIVEKIT_URL`).
    pub client_url: String,
    /// The outbound trunk to the carrier (`LIVEKIT_SIP_OUTBOUND_TRUNK_ID`).
    pub trunk_id: String,
    /// Whether calls can be recorded: the recorder (`LiveKit` Egress) runs
    /// and writes into the server's private bucket (`LIVEKIT_EGRESS_ENABLED`).
    pub records: bool,
    /// Inbound calls on carrier numbers; `None` until ops created the
    /// inbound trunk and dispatch rule.
    pub inbound: Option<InboundConfig>,
}

/// The `LiveKit` SIP objects ops created for inbound calls (`lk sip inbound
/// create`, `lk sip dispatch create`; ADR CALL-011). The server never creates
/// them; it only starts a call for a SIP participant that came in through
/// exactly this trunk and rule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InboundConfig {
    /// `LIVEKIT_SIP_INBOUND_TRUNK_ID`.
    pub trunk_id: String,
    /// `LIVEKIT_SIP_DISPATCH_RULE_ID`.
    pub rule_id: String,
}

impl std::fmt::Debug for CallMedia {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CallMedia")
            .field("client_url", &self.client_url)
            .field("trunk_id", &self.trunk_id)
            .field("records", &self.records)
            .field("inbound", &self.inbound)
            .finish_non_exhaustive()
    }
}
