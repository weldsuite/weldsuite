//! The wire contract with the server (`rust/modules/call`): the requests it
//! sends and the events this worker reports. Duplicated here on purpose (the
//! worker depends on no weldsuite crate) and pinned by the JSON fixtures in
//! `rust/modules/call/tests/fixtures/call-worker`, which both sides parse.
//! JSON is camelCase.

use serde::{Deserialize, Serialize};

/// `PUT /v1/rooms/{room}`.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JoinRequest {
    pub(crate) url: String,
    /// The hidden worker token the server minted. Never logged.
    pub(crate) token: String,
    pub(crate) call_id: String,
    pub(crate) workspace_id: String,
}

impl std::fmt::Debug for JoinRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("JoinRequest")
            .field("call_id", &self.call_id)
            .field("workspace_id", &self.workspace_id)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JoinResponse {
    pub(crate) room: String,
    pub(crate) worker_id: String,
    /// Where to send every later command for this room (not the Service).
    pub(crate) worker_url: String,
    /// `joining` or `joined`.
    pub(crate) state: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ToneName {
    Ringback,
    Beep,
}

/// What to play: a generated tone, recorded audio the worker fetches, or audio
/// that comes with the command (a WAV in base64: a reply that is spoken once).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Source {
    Tone { name: ToneName },
    Audio { url: String },
    Inline { wav: String },
}

/// `POST /v1/rooms/{room}/play`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlayRequest {
    pub(crate) command_id: String,
    pub(crate) source: Source,
    #[serde(default, rename = "loop")]
    pub(crate) looping: bool,
    #[serde(default)]
    pub(crate) interrupt_on_digit: bool,
}

/// `POST /v1/rooms/{room}/gather`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GatherRequest {
    pub(crate) command_id: String,
    #[serde(default)]
    pub(crate) prompt: Option<Source>,
    /// Digits that count as an answer; empty means every key.
    #[serde(default)]
    pub(crate) valid_digits: String,
    #[serde(default = "one")]
    pub(crate) max_digits: u32,
    pub(crate) timeout_ms: u64,
    #[serde(default = "one")]
    pub(crate) tries: u32,
}

/// `POST /v1/rooms/{room}/converse`: speak, then hear what the caller says.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConverseRequest {
    pub(crate) command_id: String,
    #[serde(default)]
    pub(crate) prompt: Option<Source>,
    /// Silence that ends what the caller is saying.
    pub(crate) end_silence_ms: u32,
    /// The longest the caller is listened to.
    pub(crate) max_utterance_ms: u32,
    /// How long to wait for the caller to begin once the prompt is over.
    pub(crate) no_speech_ms: u32,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoomInfo {
    pub(crate) room: String,
    pub(crate) call_id: String,
    pub(crate) workspace_id: String,
}

/// `GET /v1/rooms`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoomsResponse {
    pub(crate) rooms: Vec<RoomInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GatherReason {
    Valid,
    Timeout,
    Invalid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum UtteranceReason {
    Speech,
    Silence,
}

/// Why the worker left a room.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LeftReason {
    /// The room connection ended (the server closed it, or the network).
    Disconnected,
    /// The caller's SIP participant left.
    SipLeft,
    /// A member joined the call; the worker's job is done.
    MemberJoined,
    /// `DELETE /v1/rooms/{room}`.
    Requested,
    /// The worker is shutting down.
    Shutdown,
}

/// The body of an event, tagged by `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum EventBody {
    Joined,
    PlayEnded {
        command_id: String,
    },
    GatherDone {
        command_id: String,
        /// `null` unless the reason is `valid`.
        digits: Option<String>,
        reason: GatherReason,
    },
    /// A `converse` is over.
    Utterance {
        command_id: String,
        reason: UtteranceReason,
        /// What the caller said, a 16 kHz mono 16-bit WAV in base64; `null`
        /// when they said nothing.
        audio: Option<String>,
        duration_ms: u64,
        /// The caller spoke before the prompt was over.
        interrupted: bool,
    },
    Left {
        reason: LeftReason,
    },
    Error {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        command_id: Option<String>,
        message: String,
    },
}

/// `POST {CALL_SERVER_URL}/internal/call-worker/events`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Event {
    pub(crate) room: String,
    /// Counts up per room, from 1. A repeat is a retry.
    pub(crate) seq: u64,
    pub(crate) worker_id: String,
    pub(crate) worker_url: String,
    #[serde(flatten)]
    pub(crate) body: EventBody,
}

/// `POST {CALL_SERVER_URL}/internal/call-worker/resume`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResumeRequest {
    pub(crate) worker_id: String,
    pub(crate) worker_url: String,
    pub(crate) rooms: Vec<String>,
}

/// Who this worker is and where its own address is: stamped on every answer
/// and event so the server can talk to the replica that holds a room.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkerIdentity {
    pub(crate) worker_id: String,
    pub(crate) worker_url: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct ErrorBody {
    pub(crate) error: ErrorDetail,
}

#[derive(Debug, Serialize)]
pub(crate) struct ErrorDetail {
    pub(crate) code: &'static str,
    pub(crate) message: String,
}

impl ErrorBody {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            error: ErrorDetail {
                code,
                message: message.into(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn fixture_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../modules/call/tests/fixtures/call-worker")
    }

    fn read(name: &str) -> String {
        std::fs::read_to_string(fixture_dir().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    /// The JSON value of a fixture, to compare a re-serialised event with.
    fn value(name: &str) -> serde_json::Value {
        serde_json::from_str(&read(name)).expect("fixture is JSON")
    }

    #[test]
    fn join_request_parses() {
        let join: JoinRequest = serde_json::from_str(&read("join.json")).expect("join");
        assert_eq!(join.url, "wss://livekit.example.test");
        assert_eq!(join.call_id, "vcall_01HXTEST0001");
        assert_eq!(join.workspace_id, "ws_01HXTEST0001");
        // The token is not in the Debug output.
        assert!(!format!("{join:?}").contains("worker-token"));
    }

    #[test]
    fn play_requests_parse() {
        let ring: PlayRequest =
            serde_json::from_str(&read("play-tone-ringback.json")).expect("ringback");
        assert_eq!(
            ring.source,
            Source::Tone {
                name: ToneName::Ringback
            }
        );
        assert!(ring.looping && !ring.interrupt_on_digit);
        let beep: PlayRequest = serde_json::from_str(&read("play-tone-beep.json")).expect("beep");
        assert_eq!(
            beep.source,
            Source::Tone {
                name: ToneName::Beep
            }
        );
        assert!(!beep.looping);
        let audio: PlayRequest = serde_json::from_str(&read("play-audio.json")).expect("audio");
        assert!(matches!(audio.source, Source::Audio { .. }));
        assert!(audio.interrupt_on_digit);
        assert_eq!(audio.command_id, "cmd_03");
    }

    #[test]
    fn gather_requests_parse() {
        let g: GatherRequest = serde_json::from_str(&read("gather.json")).expect("gather");
        assert_eq!(
            (g.valid_digits.as_str(), g.max_digits, g.timeout_ms, g.tries),
            ("123", 1, 8000, 2)
        );
        assert!(matches!(g.prompt, Some(Source::Audio { .. })));
        let silent: GatherRequest =
            serde_json::from_str(&read("gather-silent.json")).expect("silent");
        assert!(silent.prompt.is_none());
        assert_eq!(silent.max_digits, 4);
    }

    #[test]
    fn converse_requests_parse() {
        let c: ConverseRequest = serde_json::from_str(&read("converse.json")).expect("converse");
        assert!(matches!(c.prompt, Some(Source::Inline { .. })));
        assert_eq!(
            (c.end_silence_ms, c.max_utterance_ms, c.no_speech_ms),
            (700, 25_000, 8_000)
        );
        let silent: ConverseRequest =
            serde_json::from_str(&read("converse-silent.json")).expect("silent");
        assert!(silent.prompt.is_none());
    }

    #[test]
    fn defaults_fill_the_optional_fields() {
        let g: GatherRequest =
            serde_json::from_str(r#"{"commandId":"c","timeoutMs":1000}"#).expect("minimal gather");
        assert_eq!((g.max_digits, g.tries, g.valid_digits.as_str()), (1, 1, ""));
        let p: PlayRequest =
            serde_json::from_str(r#"{"commandId":"c","source":{"kind":"tone","name":"beep"}}"#)
                .expect("minimal play");
        assert!(!p.looping && !p.interrupt_on_digit);
    }

    #[test]
    fn stop_body_is_empty_object() {
        let v = value("stop.json");
        assert!(v.as_object().is_some_and(serde_json::Map::is_empty));
    }

    #[test]
    fn responses_round_trip() {
        let join: JoinResponse =
            serde_json::from_str(&read("join-response.json")).expect("join response");
        assert_eq!(
            serde_json::to_value(&join).expect("ser"),
            value("join-response.json")
        );
        let rooms: RoomsResponse =
            serde_json::from_str(&read("rooms-response.json")).expect("rooms");
        assert_eq!(rooms.rooms.len(), 1);
        assert_eq!(
            serde_json::to_value(&rooms).expect("ser"),
            value("rooms-response.json")
        );
    }

    #[test]
    fn events_round_trip_to_the_fixture_bytes() {
        for name in [
            "event-joined.json",
            "event-play-ended.json",
            "event-gather-done-valid.json",
            "event-gather-done-timeout.json",
            "event-gather-done-invalid.json",
            "event-utterance-speech.json",
            "event-utterance-silence.json",
            "event-left.json",
            "event-error.json",
        ] {
            let event: Event =
                serde_json::from_str(&read(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(
                serde_json::to_value(&event).expect("ser"),
                value(name),
                "{name}"
            );
        }
    }

    #[test]
    fn event_shapes() {
        let e: Event = serde_json::from_str(&read("event-gather-done-valid.json")).expect("event");
        assert_eq!(
            e.body,
            EventBody::GatherDone {
                command_id: "cmd_04".into(),
                digits: Some("2".into()),
                reason: GatherReason::Valid
            }
        );
        let e: Event = serde_json::from_str(&read("event-left.json")).expect("event");
        assert_eq!(
            e.body,
            EventBody::Left {
                reason: LeftReason::SipLeft
            }
        );
        assert_eq!(e.seq, 6);
        let e: Event = serde_json::from_str(&read("event-error.json")).expect("event");
        assert!(matches!(
            e.body,
            EventBody::Error {
                command_id: Some(_),
                ..
            }
        ));
    }

    #[test]
    fn resume_round_trips() {
        for name in ["resume.json", "resume-with-rooms.json"] {
            let r: ResumeRequest = serde_json::from_str(&read(name)).expect("resume");
            assert_eq!(serde_json::to_value(&r).expect("ser"), value(name));
        }
    }

    /// A new fixture without a test here fails: the contract stays covered.
    #[test]
    fn every_fixture_is_covered() {
        let known = [
            "README.md",
            "join.json",
            "join-response.json",
            "play-tone-ringback.json",
            "play-tone-beep.json",
            "play-audio.json",
            "gather.json",
            "gather-silent.json",
            "converse.json",
            "converse-silent.json",
            "event-utterance-speech.json",
            "event-utterance-silence.json",
            "stop.json",
            "rooms-response.json",
            "event-joined.json",
            "event-play-ended.json",
            "event-gather-done-valid.json",
            "event-gather-done-timeout.json",
            "event-gather-done-invalid.json",
            "event-left.json",
            "event-error.json",
            "resume.json",
            "resume-with-rooms.json",
        ];
        for entry in std::fs::read_dir(fixture_dir()).expect("fixture dir") {
            let name = entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .into_owned();
            assert!(
                known.contains(&name.as_str()),
                "fixture {name} has no test in protocol.rs"
            );
        }
    }
}
