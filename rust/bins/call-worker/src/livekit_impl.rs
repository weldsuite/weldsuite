//! The real `LiveKit` side of [`crate::media`]: `livekit` 0.14.

use std::{collections::HashMap, sync::Arc};

use futures_util::StreamExt;
use livekit::{
    ParticipantKind, Room, RoomEvent, RoomOptions,
    id::ParticipantIdentity,
    options::TrackPublishOptions,
    participant::RemoteParticipant,
    track::{LocalAudioTrack, LocalTrack, RemoteAudioTrack, RemoteTrack, TrackSource},
    webrtc::{
        audio_frame::AudioFrame,
        audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
        audio_stream::native::NativeAudioStream,
    },
};
use tokio::sync::mpsc;

use crate::{
    audio::{FRAME_SAMPLES, OUTPUT_RATE},
    listen::INPUT_RATE,
    media::{BoxFuture, Joined, MediaEvent, RoomConnector, RoomHandle},
};

/// Identity prefix of the members' browser participants (server: `member_identity`).
const MEMBER_PREFIX: &str = "member-";
/// The SIP participant's attribute that says how far its call is, and its
/// value once the call is picked up.
const CALL_STATUS: &str = "sip.callStatus";
const CALL_ACTIVE: &str = "active";
/// How much audio the source buffers before it blocks the pusher.
const SOURCE_QUEUE_MS: u32 = 100;

/// What happened in the room before the worker came in.
fn already(present: &HashMap<ParticipantIdentity, RemoteParticipant>) -> Vec<MediaEvent> {
    let mut events = Vec::new();
    let caller = present.values().find(|p| p.kind() == ParticipantKind::Sip);
    match caller {
        None => events.push(MediaEvent::CallerLeft),
        Some(p) if p.attributes().get(CALL_STATUS).map(String::as_str) == Some(CALL_ACTIVE) => {
            events.push(MediaEvent::PickedUp);
        }
        Some(_) => {}
    }
    if present
        .keys()
        .any(|id| id.as_str().starts_with(MEMBER_PREFIX))
    {
        events.push(MediaEvent::MemberJoined);
    }
    events
}

pub(crate) struct LiveKitConnector;

impl RoomConnector for LiveKitConnector {
    fn connect(&self, url: String, token: String) -> BoxFuture<'static, Result<Joined, String>> {
        Box::pin(async move {
            let mut options = RoomOptions::default();
            options.auto_subscribe = true;
            let (room, mut events) = Room::connect(&url, &token, options)
                .await
                .map_err(|e| e.to_string())?;
            let room = Arc::new(room);

            let source = NativeAudioSource::new(
                AudioSourceOptions::default(),
                OUTPUT_RATE,
                1,
                SOURCE_QUEUE_MS,
            );
            let track = LocalAudioTrack::create_audio_track(
                "weldcall",
                RtcAudioSource::Native(source.clone()),
            );
            let publish = TrackPublishOptions {
                source: TrackSource::Microphone,
                ..TrackPublishOptions::default()
            };
            if let Err(e) = room
                .local_participant()
                .publish_track(LocalTrack::Audio(track), publish)
                .await
            {
                let _ = room.close().await;
                return Err(format!("publishing the audio track failed: {e}"));
            }

            let (tx, rx) = mpsc::unbounded_channel();
            // Members or the caller may be in the room already.
            let present = room.remote_participants();
            for event in already(&present) {
                let _ = tx.send(event);
            }

            tokio::spawn(async move {
                while let Some(event) = events.recv().await {
                    let translated = match event {
                        RoomEvent::SipDTMFReceived {
                            code,
                            digit,
                            participant,
                        } => {
                            let from_caller =
                                participant.is_none_or(|p| p.kind() == ParticipantKind::Sip);
                            from_caller
                                .then(|| MediaEvent::Dtmf(digit_of(code, digit)))
                                .filter(|e| matches!(e, MediaEvent::Dtmf(d) if !d.is_empty()))
                        }
                        RoomEvent::ParticipantAttributesChanged {
                            participant,
                            changed_attributes,
                        } if participant.kind() == ParticipantKind::Sip
                            && changed_attributes.get(CALL_STATUS).map(String::as_str)
                                == Some(CALL_ACTIVE) =>
                        {
                            Some(MediaEvent::PickedUp)
                        }
                        RoomEvent::ParticipantDisconnected(p)
                            if p.kind() == ParticipantKind::Sip =>
                        {
                            Some(MediaEvent::CallerLeft)
                        }
                        RoomEvent::ParticipantConnected(p)
                            if p.identity().as_str().starts_with(MEMBER_PREFIX) =>
                        {
                            Some(MediaEvent::MemberJoined)
                        }
                        RoomEvent::TrackSubscribed {
                            track: RemoteTrack::Audio(track),
                            participant,
                            ..
                        } if participant.kind() == ParticipantKind::Sip => {
                            hear(&track, tx.clone());
                            None
                        }
                        RoomEvent::Disconnected { .. } => Some(MediaEvent::Disconnected),
                        _ => None,
                    };
                    if let Some(event) = translated {
                        let last = event == MediaEvent::Disconnected;
                        if tx.send(event).is_err() || last {
                            break;
                        }
                    }
                }
            });

            let handle: Box<dyn RoomHandle> = Box::new(LiveKitRoom { room, source });
            Ok((handle, rx))
        })
    }
}

/// Passes the caller's audio on, frame by frame, until the track or the
/// session ends. The session drops it unless it is listening.
fn hear(track: &RemoteAudioTrack, tx: mpsc::UnboundedSender<MediaEvent>) {
    let mut frames = NativeAudioStream::new(
        track.rtc_track(),
        i32::try_from(INPUT_RATE).unwrap_or(16_000),
        1,
    );
    tokio::spawn(async move {
        while let Some(frame) = frames.next().await {
            if tx.send(MediaEvent::Audio(frame.data.into_owned())).is_err() {
                break;
            }
        }
    });
}

struct LiveKitRoom {
    room: Arc<Room>,
    source: NativeAudioSource,
}

impl RoomHandle for LiveKitRoom {
    fn push_frame<'a>(&'a self, samples: &'a [i16]) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let frame = AudioFrame {
                data: samples.into(),
                sample_rate: OUTPUT_RATE,
                num_channels: 1,
                samples_per_channel: u32::try_from(FRAME_SAMPLES).unwrap_or(480),
            };
            self.source
                .capture_frame(&frame)
                .await
                .map_err(|e| e.to_string())
        })
    }

    fn close(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let _ = self.room.close().await;
        })
    }
}

/// The key of a DTMF event: the SDK's digit when it has one, else the RFC 4733
/// event code (0-9, 10 is `*`, 11 is `#`, 12-15 are A-D).
fn digit_of(code: u32, digit: Option<String>) -> String {
    if let Some(d) = digit.filter(|d| !d.is_empty()) {
        return d;
    }
    match code {
        0..=9 => code.to_string(),
        10 => "*".into(),
        11 => "#".into(),
        12 => "A".into(),
        13 => "B".into(),
        14 => "C".into(),
        15 => "D".into(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::digit_of;

    #[test]
    fn digit_comes_from_the_sdk_or_the_event_code() {
        assert_eq!(digit_of(0, Some("5".into())), "5");
        assert_eq!(digit_of(3, None), "3");
        assert_eq!(digit_of(10, Some(String::new())), "*");
        assert_eq!(digit_of(11, None), "#");
        assert_eq!(digit_of(15, None), "D");
        assert_eq!(digit_of(99, None), "");
    }
}
