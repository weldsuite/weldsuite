//! The call worker: the process that sits in an inbound call's room and plays
//! audio into it, reads the caller's keypresses and hears what they say (ADR CALL-011, TASK-400).
//! The server decides everything (routes, queues, voicemail); the worker is a
//! media actuator it commands over internal HTTP, and that reports back
//! (`play_ended`, `gather_done`, `utterance`, `left`) to the server's
//! `/internal/call-worker/events`.
//!
//! The worker is a separate binary outside the Cargo workspace
//! (`rust/bins/call-worker`), so these wire types are written twice and
//! pinned by the shared JSON fixtures in
//! `rust/modules/call/tests/fixtures/call-worker`: both sides parse every
//! file there. All JSON is camelCase.
//!
//! The adapter is `HttpCallWorker` in `weldsuite-video-rooms`; [`FakeCallWorker`]
//! records the commands for tests. Errors are [`VideoError`], as for
//! [`crate::call_rooms::DynCallRooms`].

use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::BoxFuture;
pub use crate::video_rooms::VideoError;

/// `PUT /v1/rooms/{room}`: join a room (idempotent). The server mints the
/// token, a worker identity (`worker-{call}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequest {
    /// The media server URL the worker connects to.
    pub url: String,
    pub token: String,
    pub call_id: String,
    pub workspace_id: String,
}

/// The state a join answers with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JoinState {
    Joining,
    Joined,
}

/// The answer to a join: 200 whether the worker is new to the room or was
/// already in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinResponse {
    pub room: String,
    pub state: JoinState,
    /// The replica that took the room.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_id: Option<String>,
    /// The replica's own address: every later command for the room goes
    /// there, not through the Service URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_url: Option<String>,
}

/// A tone the worker generates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tone {
    /// 425 Hz, 1 s on and 4 s off (as `desk_phone_audio.rs`).
    Ringback,
    /// 1 kHz for 400 ms.
    Beep,
}

/// What a `play` or a gather prompt plays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AudioSource {
    Tone {
        name: Tone,
    },
    /// A 16 kHz mono 16-bit WAV the worker fetches from `url` with the same
    /// bearer secret (a short-lived internal URL; the worker holds no
    /// storage credentials).
    Audio {
        url: String,
    },
    /// A mono 16-bit WAV in base64, sent along: a reply that is spoken once.
    Inline {
        wav: String,
    },
}

/// `POST /v1/rooms/{room}/play`: replaces whatever the room is playing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayRequest {
    pub command_id: String,
    pub source: AudioSource,
    #[serde(rename = "loop")]
    pub looped: bool,
    /// A digit from the caller ends the audio.
    pub interrupt_on_digit: bool,
}

/// `POST /v1/rooms/{room}/gather`: play a prompt (a digit interrupts it) and
/// collect digits. Replaces whatever the room is doing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatherRequest {
    pub command_id: String,
    /// `None` gathers in silence.
    pub prompt: Option<AudioSource>,
    pub valid_digits: String,
    pub max_digits: u32,
    /// Silence allowed after the prompt ends, per try.
    pub timeout_ms: u32,
    pub tries: u32,
}

/// `POST /v1/rooms/{room}/converse`: play a prompt (the caller interrupts it
/// by speaking) and hear one utterance. Replaces whatever the room is doing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConverseRequest {
    pub command_id: String,
    /// `None` listens at once.
    pub prompt: Option<AudioSource>,
    /// Silence that ends what the caller is saying.
    pub end_silence_ms: u32,
    /// The longest the caller is listened to.
    pub max_utterance_ms: u32,
    /// How long the caller may take to begin after the prompt.
    pub no_speech_ms: u32,
}

/// A room the worker holds (`GET /v1/rooms`, and the resume request).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerRoom {
    pub room: String,
    pub call_id: String,
    pub workspace_id: String,
}

/// `GET /v1/rooms`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomsResponse {
    pub rooms: Vec<WorkerRoom>,
}

/// Why a gather ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GatherReason {
    Valid,
    Timeout,
    Invalid,
}

/// How a converse ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UtteranceReason {
    Speech,
    Silence,
}

/// Why the worker is no longer in a room.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LeftReason {
    Disconnected,
    SipLeft,
    MemberJoined,
    Requested,
    Shutdown,
}

/// What a worker event says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkerEventKind {
    /// In the room, and the caller's call is picked up: they hear the worker.
    Joined,
    /// A non-looping `play` finished.
    #[serde(rename_all = "camelCase")]
    PlayEnded {
        command_id: String,
    },
    /// A `gather` finished; `digits` is `None` unless the reason is `valid`.
    #[serde(rename_all = "camelCase")]
    GatherDone {
        command_id: String,
        digits: Option<String>,
        reason: GatherReason,
    },
    /// A `converse` finished.
    #[serde(rename_all = "camelCase")]
    Utterance {
        command_id: String,
        reason: UtteranceReason,
        /// What the caller said, a 16 kHz mono 16-bit WAV in base64; `None`
        /// when they said nothing.
        audio: Option<String>,
        duration_ms: u64,
        /// The caller spoke before the prompt was over.
        interrupted: bool,
    },
    Left {
        reason: LeftReason,
    },
    /// A command failed; the room stays joined.
    #[serde(rename_all = "camelCase")]
    Error {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        command_id: Option<String>,
        message: String,
    },
}

/// `POST /internal/call-worker/events`, worker to server. `seq` counts up per
/// room from 1; a repeat of the same `seq` is a retry, so the server treats
/// an event as idempotent on `(room, seq)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerEvent {
    pub room: String,
    pub seq: u64,
    /// The replica that sent it; `seq` restarts at 1 per worker process, so
    /// dedupe on `(workerId, room, seq)`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_url: Option<String>,
    #[serde(flatten)]
    pub kind: WorkerEventKind,
}

/// `POST /internal/call-worker/resume`: sent once when a worker starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeRequest {
    pub worker_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_url: Option<String>,
    /// The rooms it holds (empty after a restart).
    pub rooms: Vec<String>,
}

/// The call worker, as the server drives it.
pub trait DynCallWorker: Send + Sync {
    /// Join `room` through the worker Service URL (any replica). Idempotent:
    /// a worker already in the room answers `Ok`. The answer names the
    /// replica (`worker_url`), which every later command for the room goes to
    /// (`worker_url` arguments below).
    fn join<'a>(
        &'a self,
        room: &'a str,
        request: &'a JoinRequest,
    ) -> BoxFuture<'a, Result<JoinResponse, VideoError>>;

    /// Play audio into `room`.
    fn play<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a PlayRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// Play a prompt and collect digits.
    fn gather<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a GatherRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// Play a prompt and hear what the caller says.
    fn converse<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a ConverseRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// Stop the audio, stay in the room.
    fn stop<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// Leave the room. A room the worker is not in is left.
    fn leave<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>>;

    /// The rooms the replica at `worker_url` is in.
    fn rooms<'a>(
        &'a self,
        worker_url: &'a str,
    ) -> BoxFuture<'a, Result<Vec<WorkerRoom>, VideoError>>;
}

/// The replica address [`FakeCallWorker`] answers a join with.
pub const FAKE_WORKER_URL: &str = "http://fake-call-worker.test:8090";

/// A command [`FakeCallWorker`] was given. Commands after the join carry the
/// replica address they were sent to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkerCommand {
    Join {
        room: String,
        request: JoinRequest,
    },
    Play {
        worker_url: String,
        room: String,
        request: PlayRequest,
    },
    Gather {
        worker_url: String,
        room: String,
        request: GatherRequest,
    },
    Converse {
        worker_url: String,
        room: String,
        request: ConverseRequest,
    },
    Stop {
        worker_url: String,
        room: String,
    },
    Leave {
        worker_url: String,
        room: String,
    },
}

/// A worker for tests: records every command, answers `Ok` (a join with
/// [`FAKE_WORKER_URL`]), and holds the rooms it was told to join.
#[derive(Debug, Default)]
pub struct FakeCallWorker {
    commands: Mutex<Vec<WorkerCommand>>,
    fail: bool,
}

impl FakeCallWorker {
    pub fn new() -> Self {
        Self::default()
    }

    /// A worker that records each command and then refuses it.
    pub fn failing() -> Self {
        Self {
            commands: Mutex::default(),
            fail: true,
        }
    }

    /// Every command received so far, in order.
    pub fn commands(&self) -> Vec<WorkerCommand> {
        self.lock().clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<WorkerCommand>> {
        self.commands
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn record(&self, command: WorkerCommand) -> Result<(), VideoError> {
        self.lock().push(command);
        if self.fail {
            Err(VideoError::new(Some(503), "the call worker is down"))
        } else {
            Ok(())
        }
    }
}

impl DynCallWorker for FakeCallWorker {
    fn join<'a>(
        &'a self,
        room: &'a str,
        request: &'a JoinRequest,
    ) -> BoxFuture<'a, Result<JoinResponse, VideoError>> {
        let result = self
            .record(WorkerCommand::Join {
                room: room.to_owned(),
                request: request.clone(),
            })
            .map(|()| JoinResponse {
                room: room.to_owned(),
                state: JoinState::Joining,
                worker_id: Some("fake-call-worker".to_owned()),
                worker_url: Some(FAKE_WORKER_URL.to_owned()),
            });
        Box::pin(std::future::ready(result))
    }

    fn play<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a PlayRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let result = self.record(WorkerCommand::Play {
            worker_url: worker_url.to_owned(),
            room: room.to_owned(),
            request: request.clone(),
        });
        Box::pin(std::future::ready(result))
    }

    fn gather<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a GatherRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let result = self.record(WorkerCommand::Gather {
            worker_url: worker_url.to_owned(),
            room: room.to_owned(),
            request: request.clone(),
        });
        Box::pin(std::future::ready(result))
    }

    fn converse<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a ConverseRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let result = self.record(WorkerCommand::Converse {
            worker_url: worker_url.to_owned(),
            room: room.to_owned(),
            request: request.clone(),
        });
        Box::pin(std::future::ready(result))
    }

    fn stop<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let result = self.record(WorkerCommand::Stop {
            worker_url: worker_url.to_owned(),
            room: room.to_owned(),
        });
        Box::pin(std::future::ready(result))
    }

    fn leave<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        let result = self.record(WorkerCommand::Leave {
            worker_url: worker_url.to_owned(),
            room: room.to_owned(),
        });
        Box::pin(std::future::ready(result))
    }

    fn rooms<'a>(
        &'a self,
        _worker_url: &'a str,
    ) -> BoxFuture<'a, Result<Vec<WorkerRoom>, VideoError>> {
        let rooms = self
            .lock()
            .iter()
            .filter_map(|command| match command {
                WorkerCommand::Join { room, request } => Some(WorkerRoom {
                    room: room.clone(),
                    call_id: request.call_id.clone(),
                    workspace_id: request.workspace_id.clone(),
                }),
                _ => None,
            })
            .collect();
        Box::pin(std::future::ready(Ok(rooms)))
    }
}

#[cfg(test)]
mod tests {
    use serde::de::DeserializeOwned;
    use serde_json::Value;

    use super::*;

    macro_rules! fixture {
        ($name:literal) => {
            include_str!(concat!(
                "../../../modules/call/tests/fixtures/call-worker/",
                $name
            ))
        };
    }

    /// The fixture parses into `T` and `T` serialises back to the same JSON.
    fn round_trips<T: Serialize + DeserializeOwned>(fixture: &str) -> T {
        let expected: Value = serde_json::from_str(fixture).expect("a JSON fixture");
        let parsed: T = serde_json::from_str(fixture).expect("the fixture parses");
        assert_eq!(serde_json::to_value(&parsed).expect("serialises"), expected);
        parsed
    }

    #[test]
    fn requests_serialise_to_the_fixtures() {
        let join: JoinRequest = round_trips(fixture!("join.json"));
        assert_eq!(join.call_id, "vcall_01HXTEST0001");
        let _: JoinResponse = round_trips(fixture!("join-response.json"));

        let ringback: PlayRequest = round_trips(fixture!("play-tone-ringback.json"));
        assert_eq!(
            ringback.source,
            AudioSource::Tone {
                name: Tone::Ringback
            }
        );
        assert!(ringback.looped);
        let beep: PlayRequest = round_trips(fixture!("play-tone-beep.json"));
        assert_eq!(beep.source, AudioSource::Tone { name: Tone::Beep });
        let audio: PlayRequest = round_trips(fixture!("play-audio.json"));
        assert!(matches!(audio.source, AudioSource::Audio { .. }));
        assert!(audio.interrupt_on_digit);

        let gather: GatherRequest = round_trips(fixture!("gather.json"));
        assert_eq!((gather.max_digits, gather.tries), (1, 2));
        assert!(gather.prompt.is_some());
        let silent: GatherRequest = round_trips(fixture!("gather-silent.json"));
        assert_eq!(silent.prompt, None);

        let converse: ConverseRequest = round_trips(fixture!("converse.json"));
        assert!(matches!(converse.prompt, Some(AudioSource::Inline { .. })));
        assert_eq!(
            (converse.end_silence_ms, converse.no_speech_ms),
            (700, 8000)
        );
        let silent: ConverseRequest = round_trips(fixture!("converse-silent.json"));
        assert_eq!(silent.prompt, None);

        let rooms: RoomsResponse = round_trips(fixture!("rooms-response.json"));
        assert_eq!(rooms.rooms.len(), 1);
    }

    #[test]
    fn stop_is_an_empty_object() {
        let fixture: Value = serde_json::from_str(fixture!("stop.json")).expect("json");
        assert_eq!(fixture, serde_json::json!({}));
    }

    #[test]
    fn events_serialise_to_the_fixtures() {
        let joined: WorkerEvent = round_trips(fixture!("event-joined.json"));
        assert_eq!(joined.kind, WorkerEventKind::Joined);
        assert_eq!(joined.seq, 1);
        let ended: WorkerEvent = round_trips(fixture!("event-play-ended.json"));
        assert_eq!(
            ended.kind,
            WorkerEventKind::PlayEnded {
                command_id: "cmd_02".to_owned()
            }
        );
        let valid: WorkerEvent = round_trips(fixture!("event-gather-done-valid.json"));
        assert_eq!(
            valid.kind,
            WorkerEventKind::GatherDone {
                command_id: "cmd_04".to_owned(),
                digits: Some("2".to_owned()),
                reason: GatherReason::Valid,
            }
        );
        for (name, reason) in [
            (
                fixture!("event-gather-done-timeout.json"),
                GatherReason::Timeout,
            ),
            (
                fixture!("event-gather-done-invalid.json"),
                GatherReason::Invalid,
            ),
        ] {
            let event: WorkerEvent = round_trips(name);
            assert!(matches!(
                event.kind,
                WorkerEventKind::GatherDone { digits: None, reason: r, .. } if r == reason
            ));
        }
        let spoken: WorkerEvent = round_trips(fixture!("event-utterance-speech.json"));
        assert!(matches!(
            spoken.kind,
            WorkerEventKind::Utterance {
                reason: UtteranceReason::Speech,
                audio: Some(_),
                interrupted: true,
                ..
            }
        ));
        let silent: WorkerEvent = round_trips(fixture!("event-utterance-silence.json"));
        assert!(matches!(
            silent.kind,
            WorkerEventKind::Utterance {
                reason: UtteranceReason::Silence,
                audio: None,
                ..
            }
        ));
        let left: WorkerEvent = round_trips(fixture!("event-left.json"));
        assert_eq!(
            left.kind,
            WorkerEventKind::Left {
                reason: LeftReason::SipLeft
            }
        );
        let error: WorkerEvent = round_trips(fixture!("event-error.json"));
        assert!(matches!(
            error.kind,
            WorkerEventKind::Error {
                command_id: Some(_),
                ..
            }
        ));
        let resume: ResumeRequest = round_trips(fixture!("resume.json"));
        assert_eq!(resume.rooms, Vec::<String>::new());
        let held: ResumeRequest = round_trips(fixture!("resume-with-rooms.json"));
        assert_eq!(held.rooms, vec!["in-31201234567-abc123".to_owned()]);
    }

    #[test]
    fn an_error_event_without_a_command_omits_it() {
        let event = WorkerEvent {
            room: "in-x".to_owned(),
            seq: 2,
            worker_id: None,
            worker_url: None,
            kind: WorkerEventKind::Error {
                command_id: None,
                message: "boom".to_owned(),
            },
        };
        assert_eq!(
            serde_json::to_value(&event).expect("json"),
            serde_json::json!({ "room": "in-x", "type": "error", "message": "boom", "seq": 2 })
        );
    }

    #[tokio::test]
    async fn the_fake_records_commands_in_order() {
        let worker = FakeCallWorker::new();
        let join: JoinRequest = serde_json::from_str(fixture!("join.json")).expect("join");
        worker.join("in-a", &join).await.expect("joined");
        worker.stop(FAKE_WORKER_URL, "in-a").await.expect("stopped");
        worker.leave(FAKE_WORKER_URL, "in-a").await.expect("left");
        assert_eq!(worker.commands().len(), 3);
        assert_eq!(worker.rooms(FAKE_WORKER_URL).await.expect("rooms").len(), 1);
        let down = FakeCallWorker::failing();
        assert!(down.stop(FAKE_WORKER_URL, "in-a").await.is_err());
        assert_eq!(down.commands().len(), 1);
    }
}
