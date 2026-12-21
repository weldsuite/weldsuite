//! A self-hosted `LiveKit` server: rooms through its `RoomService` Twirp API
//! (`POST {api}/twirp/livekit.RoomService/<Method>`, JSON), participants as
//! access tokens (HS256 JWTs signed with the API secret) that the client
//! connects to `LIVEKIT_URL` with.
//!
//! How the port maps onto `LiveKit`:
//! - a room is created on the server with a random name (`ws-<hex>`); a
//!   participant connecting to a room that was emptied and closed opens it
//!   again, so a DM's long-lived room id keeps working;
//! - adding a participant mints a token and calls nothing: the participant id
//!   is the token's identity, `<customParticipantId>~<nonce>`, unique per
//!   token, so one person in two tabs is two participants as in `RealtimeKit`;
//!   the custom id is also in the token's attributes and metadata;
//! - tokens cannot be revoked: removing a participant disconnects them, and a
//!   token only works for `LIVEKIT_TOKEN_TTL_SECONDS` after it was minted;
//! - listing participants lists the connected ones (`ListParticipants`),
//!   created at the moment they joined;
//! - a missing room or participant (`not_found`) is an empty room, and
//!   removing what is not there succeeds.

use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_ports::call_rooms::{
    CallParticipant, CallRecording, CallRoomInfo, DynCallRooms, NewCallRoom, ParticipantRecording,
    SipDial, SipParticipant,
};
use weldsuite_ports::video_rooms::{
    DynVideoRooms, JoinToken, NewParticipant, RoomParticipant, VideoError,
};
use weldsuite_ports::{BoxFuture, HttpRequest, OutboundHttp};

use crate::random_hex;

/// The server and its API key pair.
#[derive(Debug, Clone)]
pub struct LiveKitConfig {
    /// The server API base (`https://…`).
    pub api_url: String,
    pub api_key: String,
    pub api_secret: String,
    /// How long a join token can be used to connect.
    pub token_ttl: Duration,
}

impl LiveKitConfig {
    /// `LIVEKIT_URL` (or `LIVEKIT_API_URL`), `LIVEKIT_API_KEY`,
    /// `LIVEKIT_API_SECRET`, `LIVEKIT_TOKEN_TTL_SECONDS`; `None` without the
    /// URL or the key pair.
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Option<Self> {
        let value = |name: &str| get(name).filter(|value| !value.is_empty());
        let api_url = value("LIVEKIT_API_URL")
            .or_else(|| value("LIVEKIT_URL"))
            .map(|url| api_base(&url))?;
        let ttl = value("LIVEKIT_TOKEN_TTL_SECONDS")
            .and_then(|seconds| seconds.parse::<u64>().ok())
            .filter(|seconds| *seconds > 0)
            .unwrap_or(600);
        Some(Self {
            api_url,
            api_key: value("LIVEKIT_API_KEY")?,
            api_secret: value("LIVEKIT_API_SECRET")?,
            token_ttl: Duration::from_secs(ttl),
        })
    }
}

/// The API base for a server URL: `wss://` becomes `https://`, `ws://` `http://`.
fn api_base(url: &str) -> String {
    let url = url.trim_end_matches('/');
    if let Some(rest) = url.strip_prefix("wss://") {
        format!("https://{rest}")
    } else if let Some(rest) = url.strip_prefix("ws://") {
        format!("http://{rest}")
    } else {
        url.to_owned()
    }
}

/// The `LiveKit` adapter.
pub struct LiveKit {
    config: LiveKitConfig,
    http: OutboundHttp,
}

/// `video` grants of a `LiveKit` access token.
#[allow(clippy::struct_excessive_bools)]
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct VideoGrant<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    room: Option<&'a str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_join: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_create: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_list: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_admin: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_record: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_publish: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_subscribe: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_publish_data: Option<bool>,
}

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    sub: &'a str,
    nbf: i64,
    exp: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    jti: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    metadata: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attributes: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sip: Option<SipGrant>,
    video: VideoGrant<'a>,
}

/// The `sip` grant of a `LiveKit` access token: `call` lets the holder dial
/// out (`CreateSIPParticipant`).
#[derive(Serialize)]
struct SipGrant {
    call: bool,
}

/// What a server token may do beyond administering rooms.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Extra {
    /// Nothing more (`RoomService`).
    None,
    /// Dial out: the `sip.call` grant (`SIP/CreateSIPParticipant`).
    SipCall,
    /// Record: the `roomRecord` grant (`Egress`).
    Record,
}

/// A Twirp error answer.
struct TwirpError {
    status: u16,
    code: String,
    message: String,
    /// The SIP status the call ended with (`meta.sip_status_code`,
    /// `meta.sip_status`), when the server says.
    sip_status: Option<String>,
}

impl TwirpError {
    fn not_found(&self) -> bool {
        self.code == "not_found" || self.status == 404
    }

    fn into_video(self, what: &str) -> VideoError {
        let sip = self
            .sip_status
            .map(|status| format!(" (SIP {status})"))
            .unwrap_or_default();
        VideoError::new(
            Some(self.status),
            format!(
                "Failed to {what}: {} {}:{}{sip}",
                self.status, self.code, self.message
            ),
        )
    }
}

/// The SIP status in a Twirp error's `meta`, as `<code> <text>`.
fn sip_status_of(answer: &Value) -> Option<String> {
    let meta = &answer["meta"];
    let code = meta["sip_status_code"].as_str().filter(|c| !c.is_empty());
    let text = meta["sip_status"].as_str().filter(|t| !t.is_empty());
    match (code, text) {
        (Some(code), Some(text)) => Some(format!("{code} {text}")),
        (Some(only), None) | (None, Some(only)) => Some(only.to_owned()),
        (None, None) => None,
    }
}

/// A protobuf `Duration` as protobuf JSON writes it.
fn duration_json(seconds: u32) -> String {
    format!("{seconds}s")
}

impl LiveKit {
    pub fn new(config: LiveKitConfig, http: OutboundHttp) -> Self {
        Self { config, http }
    }

    fn sign(&self, claims: &Claims<'_>) -> Result<String, VideoError> {
        jsonwebtoken::encode(
            &jsonwebtoken::Header::new(jsonwebtoken::Algorithm::HS256),
            claims,
            &jsonwebtoken::EncodingKey::from_secret(self.config.api_secret.as_bytes()),
        )
        .map_err(|error| VideoError::new(None, format!("Failed to sign a LiveKit token: {error}")))
    }

    /// A short-lived server token for one room's administration.
    fn admin_token(&self, room: Option<&str>, extra: Extra) -> Result<String, VideoError> {
        let now = OffsetDateTime::now_utc().unix_timestamp();
        self.sign(&Claims {
            iss: &self.config.api_key,
            sub: "weldsuite",
            nbf: now,
            exp: now + 600,
            jti: None,
            name: None,
            metadata: None,
            attributes: None,
            sip: (extra == Extra::SipCall).then_some(SipGrant { call: true }),
            video: VideoGrant {
                room,
                room_create: true,
                room_list: true,
                room_admin: true,
                room_record: extra == Extra::Record,
                ..VideoGrant::default()
            },
        })
    }

    /// One `RoomService` call.
    async fn twirp(
        &self,
        method: &str,
        room: Option<&str>,
        body: &Value,
    ) -> Result<Value, TwirpError> {
        self.twirp_service("RoomService", method, room, Extra::None, body)
            .await
    }

    /// One call of a `livekit.<service>` Twirp service, with a token that
    /// also grants `extra`.
    async fn twirp_service(
        &self,
        service: &str,
        method: &str,
        room: Option<&str>,
        extra: Extra,
        body: &Value,
    ) -> Result<Value, TwirpError> {
        let token = self.admin_token(room, extra).map_err(|error| TwirpError {
            status: 0,
            code: "internal".to_owned(),
            message: error.message,
            sip_status: None,
        })?;
        let request = HttpRequest::json(
            "POST",
            format!("{}/twirp/livekit.{service}/{method}", self.config.api_url),
            body,
        )
        .header("authorization", format!("Bearer {token}"));
        let response = self.http.send(request).await.map_err(|error| TwirpError {
            status: 0,
            code: "unavailable".to_owned(),
            message: error.to_string(),
            sip_status: None,
        })?;
        let answer = response.json();
        if response.ok() {
            return Ok(answer);
        }
        Err(TwirpError {
            status: response.status,
            code: answer["code"].as_str().unwrap_or("unknown").to_owned(),
            message: answer["msg"]
                .as_str()
                .map_or_else(|| response.text(), str::to_owned),
            sip_status: sip_status_of(&answer),
        })
    }

    /// The room's connected participants (`ParticipantInfo`), none when the
    /// room does not exist.
    async fn connected(&self, room: &str) -> Result<Vec<Value>, VideoError> {
        match self
            .twirp("ListParticipants", Some(room), &json!({ "room": room }))
            .await
        {
            Ok(answer) => Ok(answer["participants"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(is_connected_person)
                .collect()),
            Err(error) if error.not_found() => Ok(Vec::new()),
            Err(error) => Err(error.into_video("list LiveKit participants")),
        }
    }

    async fn remove(&self, room: &str, identity: &str) -> Result<(), VideoError> {
        match self
            .twirp(
                "RemoveParticipant",
                Some(room),
                &json!({ "room": room, "identity": identity }),
            )
            .await
        {
            Ok(_) => Ok(()),
            Err(error) if error.not_found() => Ok(()),
            Err(error) => Err(error.into_video("remove LiveKit participant")),
        }
    }
}

/// The participant attribute that keeps a guest in the waiting room. The
/// `LiveKit` client in `@weldsuite/weldmeet-ui` (`providers/livekit`) lists such
/// a participant as waitlisted; a host admits them by clearing it and
/// granting publish and subscribe (`UpdateParticipant`), or rejects them by
/// removing them.
pub const WAITING_ATTRIBUTE: &str = "weldsuite.waiting";

/// What a `RealtimeKit` preset means for a `LiveKit` token.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    /// The meeting's host (`HOST_PRESET`): `roomAdmin` on the room, so their
    /// client can admit and reject waiting guests, mute and remove people
    /// itself, as `RealtimeKit`'s host preset allows.
    Host,
    /// A guest who waits to be let in (`GUEST_WAITING_PRESET`): connected,
    /// seen by the host, but sends and receives nothing until admitted.
    Waiting,
    /// Everyone else (members and admitted guests).
    Participant,
}

impl Role {
    fn of(preset: Option<&str>) -> Self {
        match preset {
            // Either variant, with or without live captions, is the same role.
            Some(crate::HOST_PRESET | crate::HOST_CAPTIONS_PRESET) => Self::Host,
            Some(crate::GUEST_WAITING_PRESET | crate::GUEST_WAITING_CAPTIONS_PRESET) => {
                Self::Waiting
            }
            _ => Self::Participant,
        }
    }
}

/// A participant still connected (state not `DISCONNECTED`), who is a person
/// rather than a recorder (kind `EGRESS`). Protobuf JSON writes enums as
/// names or numbers.
fn is_connected_person(participant: &Value) -> bool {
    let disconnected = match &participant["state"] {
        Value::String(state) => state == "DISCONNECTED",
        Value::Number(state) => state.as_u64() == Some(3),
        _ => false,
    };
    let egress = match &participant["kind"] {
        Value::String(kind) => kind == "EGRESS",
        Value::Number(kind) => kind.as_u64() == Some(2),
        _ => false,
    };
    !disconnected && !egress
}

/// The custom id a participant was given: its attribute, else the identity
/// up to the nonce.
fn custom_id_of(participant: &Value) -> String {
    participant["attributes"]["customParticipantId"]
        .as_str()
        .map_or_else(
            || {
                let identity = participant["identity"].as_str().unwrap_or_default();
                identity
                    .rsplit_once('~')
                    .map_or(identity, |(custom, _)| custom)
                    .to_owned()
            },
            str::to_owned,
        )
}

/// `joined_at` (seconds, an int64 that protobuf JSON may quote) as ISO.
fn joined_at(participant: &Value) -> String {
    let seconds = match &participant["joined_at"] {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse::<i64>().ok(),
        _ => None,
    };
    seconds
        .and_then(|s| OffsetDateTime::from_unix_timestamp(s).ok())
        .and_then(|at| at.format(&Rfc3339).ok())
        .unwrap_or_default()
}

impl DynVideoRooms for LiveKit {
    fn create_room<'a>(&'a self, title: &'a str) -> BoxFuture<'a, Result<String, VideoError>> {
        Box::pin(async move {
            let name = format!("ws-{}", random_hex(12));
            let body = json!({
                "name": name,
                "empty_timeout": 300,
                "departure_timeout": 20,
                "metadata": json!({ "title": title }).to_string(),
            });
            self.twirp("CreateRoom", None, &body)
                .await
                .map_err(|error| error.into_video("create LiveKit room"))?;
            Ok(name)
        })
    }

    fn add_participant<'a>(
        &'a self,
        room_id: &'a str,
        participant: &'a NewParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        Box::pin(async move {
            let identity = format!("{}~{}", participant.custom_participant_id, random_hex(6));
            let now = OffsetDateTime::now_utc().unix_timestamp();
            let ttl = i64::try_from(self.config.token_ttl.as_secs()).unwrap_or(600);
            let mut metadata = json!({ "customParticipantId": participant.custom_participant_id });
            if let Some(picture) = participant.picture.as_deref().filter(|p| !p.is_empty()) {
                metadata["picture"] = Value::from(picture);
            }
            let role = Role::of(participant.preset_name.as_deref());
            let mut attributes =
                json!({ "customParticipantId": participant.custom_participant_id });
            if role == Role::Waiting {
                attributes[WAITING_ATTRIBUTE] = Value::from("true");
            }
            let admitted = role != Role::Waiting;
            let token = self.sign(&Claims {
                iss: &self.config.api_key,
                sub: &identity,
                nbf: now,
                exp: now + ttl,
                jti: Some(&identity),
                name: Some(&participant.name),
                metadata: Some(metadata.to_string()),
                attributes: Some(attributes),
                sip: None,
                video: VideoGrant {
                    room: Some(room_id),
                    room_join: true,
                    room_admin: role == Role::Host,
                    can_publish: Some(admitted),
                    can_subscribe: Some(admitted),
                    can_publish_data: Some(admitted),
                    ..VideoGrant::default()
                },
            })?;
            Ok(JoinToken {
                participant_id: identity,
                token,
            })
        })
    }

    fn remove_participant<'a>(
        &'a self,
        room_id: &'a str,
        participant_id: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(self.remove(room_id, participant_id))
    }

    fn list_participants<'a>(
        &'a self,
        room_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<RoomParticipant>, VideoError>> {
        Box::pin(async move {
            Ok(self
                .connected(room_id)
                .await?
                .iter()
                .map(|p| RoomParticipant {
                    id: p["identity"].as_str().unwrap_or_default().to_owned(),
                    custom_participant_id: custom_id_of(p),
                    created_at: joined_at(p),
                })
                .collect())
        })
    }

    fn live_participant_count<'a>(
        &'a self,
        room_id: &'a str,
    ) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async move {
            let connected = self.connected(room_id).await?;
            Ok(u32::try_from(connected.len()).unwrap_or(u32::MAX))
        })
    }

    /// `GetParticipant`: waiting while its [`WAITING_ATTRIBUTE`] is `true`
    /// (a host's admit clears it), or while it is not connected at all.
    fn waiting<'a>(
        &'a self,
        room_id: &'a str,
        participant_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<bool>, VideoError>> {
        Box::pin(async move {
            match self
                .twirp(
                    "GetParticipant",
                    Some(room_id),
                    &json!({ "room": room_id, "identity": participant_id }),
                )
                .await
            {
                Ok(participant) => Ok(Some(
                    !is_connected_person(&participant)
                        || participant["attributes"][WAITING_ATTRIBUTE].as_str() == Some("true"),
                )),
                Err(error) if error.not_found() => Ok(Some(true)),
                Err(error) => Err(error.into_video("get LiveKit participant")),
            }
        })
    }

    fn kick_participants<'a>(
        &'a self,
        room_id: &'a str,
        participant_ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            for id in participant_ids {
                self.remove(room_id, id).await?;
            }
            Ok(())
        })
    }

    fn kick_all<'a>(&'a self, room_id: &'a str) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async move {
            let connected = self.connected(room_id).await?;
            let mut kicked = 0_u32;
            for participant in &connected {
                if let Some(identity) = participant["identity"].as_str() {
                    self.remove(room_id, identity).await?;
                    kicked += 1;
                }
            }
            Ok(kicked)
        })
    }

    fn end_room<'a>(&'a self, room_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            match self
                .twirp("DeleteRoom", Some(room_id), &json!({ "room": room_id }))
                .await
            {
                Ok(_) => Ok(()),
                Err(error) if error.not_found() => Ok(()),
                Err(error) => Err(error.into_video("delete LiveKit room")),
            }
        })
    }
}

/// A call room: phone calls run as `LiveKit` rooms, the browser and the
/// dialled number as its two participants (`weldsuite_ports::call_rooms`).
impl DynCallRooms for LiveKit {
    fn create_call_room<'a>(
        &'a self,
        room: &'a NewCallRoom,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            let mut body = json!({
                "name": room.name,
                "empty_timeout": room.empty_timeout_secs,
                "departure_timeout": room.departure_timeout_secs,
                "max_participants": room.max_participants,
            });
            if let Some(metadata) = &room.metadata {
                body["metadata"] = Value::from(metadata.as_str());
            }
            self.twirp("CreateRoom", None, &body)
                .await
                .map(|_| ())
                .map_err(|error| error.into_video("create LiveKit call room"))
        })
    }

    fn join_token<'a>(
        &'a self,
        room: &'a str,
        participant: &'a CallParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        Box::pin(async move {
            let now = OffsetDateTime::now_utc().unix_timestamp();
            let ttl = i64::try_from(self.config.token_ttl.as_secs()).unwrap_or(600);
            let token = self.sign(&Claims {
                iss: &self.config.api_key,
                sub: &participant.identity,
                nbf: now,
                exp: now + ttl,
                jti: Some(&participant.identity),
                name: Some(&participant.name),
                metadata: None,
                attributes: None,
                sip: None,
                video: VideoGrant {
                    room: Some(room),
                    room_join: true,
                    can_publish: Some(true),
                    can_subscribe: Some(true),
                    // DTMF digits travel as data messages. The call worker
                    // (hidden) never publishes data.
                    can_publish_data: Some(!participant.hidden),
                    hidden: participant.hidden,
                    ..VideoGrant::default()
                },
            })?;
            Ok(JoinToken {
                participant_id: participant.identity.clone(),
                token,
            })
        })
    }

    fn dial<'a>(&'a self, dial: &'a SipDial) -> BoxFuture<'a, Result<SipParticipant, VideoError>> {
        Box::pin(async move {
            let mut body = json!({
                "sip_trunk_id": dial.trunk_id,
                "sip_call_to": dial.to,
                "sip_number": dial.from,
                "room_name": dial.room,
                "participant_identity": dial.identity,
                "participant_name": dial.name,
                "participant_attributes": dial.attributes,
                "ringing_timeout": duration_json(dial.ringing_timeout_secs),
                "max_call_duration": duration_json(dial.max_duration_secs),
            });
            if dial.dialtone {
                // Ringback into the room while the number rings. The newer
                // servers name it `play_ringtone`; an unknown field is ignored.
                body["dialtone"] = Value::from("SIP_DIALTONE_AUTO");
                body["play_ringtone"] = Value::from(true);
            }
            let answer = self
                .twirp_service(
                    "SIP",
                    "CreateSIPParticipant",
                    Some(&dial.room),
                    Extra::SipCall,
                    &body,
                )
                .await
                .map_err(|error| error.into_video("dial a phone number through LiveKit SIP"))?;
            let text = |snake: &str, camel: &str| {
                answer[snake]
                    .as_str()
                    .or_else(|| answer[camel].as_str())
                    .unwrap_or_default()
                    .to_owned()
            };
            Ok(SipParticipant {
                participant_id: text("participant_id", "participantId"),
                identity: text("participant_identity", "participantIdentity"),
                room: text("room_name", "roomName"),
                sip_call_id: text("sip_call_id", "sipCallId"),
            })
        })
    }

    fn delete_room<'a>(&'a self, room: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        DynVideoRooms::end_room(self, room)
    }

    /// A room composite egress with audio only: with no layout and no page
    /// to render, Egress mixes the tracks itself (its SDK pipeline, no
    /// Chrome), into one MP3 in the bucket its own config names. The
    /// deprecated `StartRoomCompositeEgress` rather than `StartEgress`,
    /// which needs `livekit-server` 1.13.5 or later.
    fn record<'a>(
        &'a self,
        recording: &'a CallRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        Box::pin(async move {
            let body = json!({
                "room_name": recording.room,
                "audio_only": true,
                "file_outputs": [{
                    "file_type": "MP3",
                    "filepath": recording.key,
                }],
            });
            let answer = self
                .twirp_service(
                    "Egress",
                    "StartRoomCompositeEgress",
                    Some(&recording.room),
                    Extra::Record,
                    &body,
                )
                .await
                .map_err(|error| error.into_video("start a LiveKit Egress recording"))?;
            answer["egress_id"]
                .as_str()
                .or_else(|| answer["egressId"].as_str())
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| {
                    VideoError::new(None, "LiveKit Egress returned no egress id".to_owned())
                })
        })
    }

    fn set_room_metadata<'a>(
        &'a self,
        room: &'a str,
        metadata: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            self.twirp(
                "UpdateRoomMetadata",
                Some(room),
                &json!({ "room": room, "metadata": metadata }),
            )
            .await
            .map(|_| ())
            .map_err(|error| error.into_video("update LiveKit room metadata"))
        })
    }

    /// `ListRooms` has only an exact-name filter, so the prefix is applied
    /// here to the server's answer.
    fn list_call_rooms<'a>(
        &'a self,
        prefix: &'a str,
    ) -> BoxFuture<'a, Result<Vec<CallRoomInfo>, VideoError>> {
        Box::pin(async move {
            let answer = self
                .twirp("ListRooms", None, &json!({}))
                .await
                .map_err(|error| error.into_video("list LiveKit rooms"))?;
            Ok(answer["rooms"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .filter_map(|room| {
                    let name = room["name"]
                        .as_str()
                        .filter(|name| name.starts_with(prefix))?;
                    Some(CallRoomInfo {
                        name: name.to_owned(),
                        metadata: room["metadata"].as_str().unwrap_or_default().to_owned(),
                    })
                })
                .collect())
        })
    }

    /// A participant egress, audio only: the participant's microphone track
    /// (a SIP caller has no camera), one MP3.
    fn record_participant<'a>(
        &'a self,
        recording: &'a ParticipantRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        Box::pin(async move {
            let body = json!({
                "room_name": recording.room,
                "identity": recording.identity,
                "file_outputs": [{
                    "file_type": "MP3",
                    "filepath": recording.key,
                }],
            });
            let answer = self
                .twirp_service(
                    "Egress",
                    "StartParticipantEgress",
                    Some(&recording.room),
                    Extra::Record,
                    &body,
                )
                .await
                .map_err(|error| error.into_video("start a LiveKit participant recording"))?;
            answer["egress_id"]
                .as_str()
                .or_else(|| answer["egressId"].as_str())
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| {
                    VideoError::new(None, "LiveKit Egress returned no egress id".to_owned())
                })
        })
    }

    /// `StopEgress`. An egress that is gone (`not_found`) or already over
    /// (`failed_precondition`) is stopped.
    fn stop_recording<'a>(&'a self, egress_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            let stopped = self
                .twirp_service(
                    "Egress",
                    "StopEgress",
                    None,
                    Extra::Record,
                    &json!({ "egress_id": egress_id }),
                )
                .await;
            match stopped {
                Ok(_) => Ok(()),
                Err(error) if error.not_found() || error.code == "failed_precondition" => Ok(()),
                Err(error) => Err(error.into_video("stop a LiveKit Egress recording")),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use jsonwebtoken::{Algorithm, DecodingKey, Validation};

    use super::*;
    use crate::tests::{Fake, json as answer};

    const SECRET: &str = "a-long-enough-secret-for-hs256-signing";

    fn livekit(fake: &std::sync::Arc<Fake>) -> LiveKit {
        LiveKit::new(
            LiveKitConfig {
                api_url: api_base("wss://lk.example.com/"),
                api_key: "APIkey".to_owned(),
                api_secret: SECRET.to_owned(),
                token_ttl: Duration::from_secs(600),
            },
            OutboundHttp(fake.clone()),
        )
    }

    fn decode(token: &str) -> Value {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_required_spec_claims(&["exp", "nbf", "iss", "sub"]);
        jsonwebtoken::decode::<Value>(
            token,
            &DecodingKey::from_secret(SECRET.as_bytes()),
            &validation,
        )
        .expect("a valid token")
        .claims
    }

    #[tokio::test]
    async fn mints_a_join_token_without_calling_the_server() {
        let fake = Fake::new(|_| answer(200, &json!({})));
        let lk = livekit(&fake);
        let joined = lk
            .add_participant(
                "ws-room",
                &NewParticipant {
                    name: "Ann".to_owned(),
                    custom_participant_id: "user_1".to_owned(),
                    preset_name: None,
                    picture: Some("https://img/ann.png".to_owned()),
                },
            )
            .await
            .expect("a token");
        assert_eq!(fake.requests().len(), 0);
        let claims = decode(&joined.token);
        assert_eq!(claims["iss"], "APIkey");
        assert_eq!(claims["sub"], joined.participant_id);
        assert_eq!(claims["name"], "Ann");
        assert_eq!(claims["attributes"]["customParticipantId"], "user_1");
        assert_eq!(
            claims["video"],
            json!({ "room": "ws-room", "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true })
        );
        let metadata: Value =
            serde_json::from_str(claims["metadata"].as_str().expect("metadata")).expect("json");
        assert_eq!(metadata["picture"], "https://img/ann.png");
        let lifetime = claims["exp"].as_i64().expect("exp") - claims["nbf"].as_i64().expect("nbf");
        assert_eq!(lifetime, 600);
    }

    /// The host can administer the room from their client; a waiting guest
    /// connects with nothing to send or receive until a host admits them.
    #[tokio::test]
    async fn grants_follow_the_preset() {
        let fake = Fake::new(|_| answer(200, &json!({})));
        let lk = livekit(&fake);
        let token = |preset: &'static str| {
            let lk = &lk;
            async move {
                let joined = lk
                    .add_participant(
                        "ws-room",
                        &NewParticipant {
                            name: "Ann".to_owned(),
                            custom_participant_id: "user_1".to_owned(),
                            preset_name: Some(preset.to_owned()),
                            picture: None,
                        },
                    )
                    .await
                    .expect("a token");
                decode(&joined.token)
            }
        };

        let host = token(crate::HOST_PRESET).await;
        assert_eq!(
            host["video"],
            json!({ "room": "ws-room", "roomJoin": true, "roomAdmin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true })
        );
        assert!(host["attributes"].get(WAITING_ATTRIBUTE).is_none());

        let waiting = token(crate::GUEST_WAITING_PRESET).await;
        assert_eq!(
            waiting["video"],
            json!({ "room": "ws-room", "roomJoin": true, "canPublish": false, "canSubscribe": false, "canPublishData": false })
        );
        assert_eq!(waiting["attributes"][WAITING_ATTRIBUTE], "true");
        assert_eq!(waiting["attributes"]["customParticipantId"], "user_1");

        // The live-captions variant of a preset is the same role.
        assert_eq!(
            token(crate::HOST_CAPTIONS_PRESET).await["video"],
            host["video"]
        );
        assert_eq!(
            token(crate::GUEST_WAITING_CAPTIONS_PRESET).await["video"],
            waiting["video"]
        );

        for preset in [
            crate::MEMBER_PRESET,
            crate::GUEST_PRESET,
            crate::MEMBER_CAPTIONS_PRESET,
            crate::GUEST_CAPTIONS_PRESET,
        ] {
            let claims = token(preset).await;
            assert_eq!(
                claims["video"],
                json!({ "room": "ws-room", "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true })
            );
        }
    }

    #[tokio::test]
    async fn creates_and_closes_rooms_through_the_room_service() {
        let fake = Fake::new(|request| {
            if request.url.ends_with("/DeleteRoom") {
                answer(
                    404,
                    &json!({ "code": "not_found", "msg": "room not found" }),
                )
            } else {
                answer(200, &json!({ "name": "x" }))
            }
        });
        let lk = livekit(&fake);
        let room = lk.create_room("Ann's voice call").await.expect("created");
        assert!(room.starts_with("ws-"));
        lk.end_room(&room).await.expect("a missing room is closed");

        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.RoomService/CreateRoom"
        );
        let body: Value =
            serde_json::from_slice(sent[0].body.as_deref().expect("body")).expect("json");
        assert_eq!(body["name"], room);
        assert_eq!(
            body["metadata"],
            json!({ "title": "Ann's voice call" }).to_string()
        );
        assert_eq!(
            sent[1].url,
            "https://lk.example.com/twirp/livekit.RoomService/DeleteRoom"
        );
        let bearer = sent[1]
            .headers
            .iter()
            .find(|(name, _)| name == "authorization")
            .map(|(_, value)| value.trim_start_matches("Bearer ").to_owned())
            .expect("authorization");
        let claims = decode(&bearer);
        assert_eq!(claims["video"]["roomAdmin"], true);
        assert_eq!(claims["video"]["room"], room);
    }

    #[tokio::test]
    async fn counts_and_kicks_connected_people() {
        let fake = Fake::new(|request| {
            if request.url.ends_with("/ListParticipants") {
                answer(
                    200,
                    &json!({ "participants": [
                        { "identity": "user_1~aa", "state": "ACTIVE", "joined_at": "1767225600", "attributes": { "customParticipantId": "user_1" } },
                        { "identity": "user_2~bb", "state": 2, "joined_at": 1_767_225_660 },
                        { "identity": "gone~cc", "state": "DISCONNECTED" },
                        { "identity": "recorder", "state": "ACTIVE", "kind": "EGRESS" }
                    ] }),
                )
            } else {
                answer(200, &json!({}))
            }
        });
        let lk = livekit(&fake);
        assert_eq!(lk.live_participant_count("r").await, Ok(2));
        let listed = lk.list_participants("r").await.expect("listed");
        assert_eq!(listed[0].custom_participant_id, "user_1");
        assert_eq!(listed[0].created_at, "2026-01-01T00:00:00Z");
        assert_eq!(listed[1].custom_participant_id, "user_2");
        assert_eq!(lk.kick_all("r").await, Ok(2));
        let removed: Vec<Value> = fake
            .requests()
            .iter()
            .filter(|r| r.url.ends_with("/RemoveParticipant"))
            .map(|r| serde_json::from_slice(r.body.as_deref().expect("body")).expect("json"))
            .collect();
        assert_eq!(
            removed,
            vec![
                json!({ "room": "r", "identity": "user_1~aa" }),
                json!({ "room": "r", "identity": "user_2~bb" })
            ]
        );
    }

    #[tokio::test]
    async fn a_missing_room_is_empty_and_other_failures_are_errors() {
        let fake = Fake::new(|_| {
            answer(
                404,
                &json!({ "code": "not_found", "msg": "requested room does not exist" }),
            )
        });
        assert_eq!(livekit(&fake).live_participant_count("r").await, Ok(0));
        let down = Fake::new(|_| answer(503, &json!({ "code": "unavailable", "msg": "down" })));
        let error = livekit(&down)
            .live_participant_count("r")
            .await
            .expect_err("unknown");
        assert_eq!(error.status, Some(503));
    }

    #[tokio::test]
    async fn a_guest_waits_until_a_host_clears_the_flag() {
        let still = Fake::new(|_| {
            answer(
                200,
                &json!({ "identity": "guest:a@x.io~ab", "state": "ACTIVE",
                         "attributes": { "weldsuite.waiting": "true" } }),
            )
        });
        assert_eq!(
            livekit(&still).waiting("r", "guest:a@x.io~ab").await,
            Ok(Some(true))
        );
        let asked = still.requests();
        assert!(asked[0].url.ends_with("/GetParticipant"));
        assert_eq!(
            body_of(&asked[0]),
            json!({ "room": "r", "identity": "guest:a@x.io~ab" })
        );

        let admitted = Fake::new(|_| {
            answer(
                200,
                &json!({ "identity": "g", "state": "ACTIVE",
                         "attributes": { "weldsuite.waiting": "", "customParticipantId": "g" } }),
            )
        });
        assert_eq!(livekit(&admitted).waiting("r", "g").await, Ok(Some(false)));

        let gone = Fake::new(|_| {
            answer(
                404,
                &json!({ "code": "not_found", "msg": "participant does not exist" }),
            )
        });
        assert_eq!(livekit(&gone).waiting("r", "g").await, Ok(Some(true)));

        let left = Fake::new(|_| answer(200, &json!({ "identity": "g", "state": "DISCONNECTED" })));
        assert_eq!(livekit(&left).waiting("r", "g").await, Ok(Some(true)));

        let down = Fake::new(|_| answer(503, &json!({ "code": "unavailable", "msg": "down" })));
        assert!(livekit(&down).waiting("r", "g").await.is_err());
    }

    fn body_of(request: &HttpRequest) -> Value {
        serde_json::from_slice(request.body.as_deref().expect("body")).expect("json")
    }

    fn bearer_of(request: &HttpRequest) -> String {
        request
            .headers
            .iter()
            .find(|(name, _)| name == "authorization")
            .map(|(_, value)| value.trim_start_matches("Bearer ").to_owned())
            .expect("authorization")
    }

    #[tokio::test]
    async fn creates_a_call_room() {
        let fake = Fake::new(|_| answer(200, &json!({ "name": "call-ws_1-vcall_1" })));
        let lk = livekit(&fake);
        lk.create_call_room(&NewCallRoom {
            name: "call-ws_1-vcall_1".to_owned(),
            metadata: Some("{\"callId\":\"vcall_1\"}".to_owned()),
            empty_timeout_secs: 120,
            departure_timeout_secs: 10,
            max_participants: 2,
        })
        .await
        .expect("created");
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.RoomService/CreateRoom"
        );
        assert_eq!(
            body_of(&sent[0]),
            json!({
                "name": "call-ws_1-vcall_1",
                "empty_timeout": 120,
                "departure_timeout": 10,
                "max_participants": 2,
                "metadata": "{\"callId\":\"vcall_1\"}",
            })
        );
    }

    #[tokio::test]
    async fn mints_a_call_token_for_one_room() {
        let fake = Fake::new(|_| answer(200, &json!({})));
        let lk = livekit(&fake);
        let joined = lk
            .join_token(
                "call-ws_1-vcall_1",
                &CallParticipant {
                    identity: "member-user_1~ab".to_owned(),
                    name: "Ann".to_owned(),
                    hidden: false,
                },
            )
            .await
            .expect("a token");
        assert_eq!(fake.requests().len(), 0);
        assert_eq!(joined.participant_id, "member-user_1~ab");
        let claims = decode(&joined.token);
        assert_eq!(claims["sub"], "member-user_1~ab");
        assert_eq!(claims["name"], "Ann");
        assert!(claims.get("sip").is_none());
        assert_eq!(
            claims["video"],
            json!({ "room": "call-ws_1-vcall_1", "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true })
        );
    }

    #[tokio::test]
    async fn dials_a_number_into_a_room_over_the_sip_service() {
        let fake = Fake::new(|_| {
            answer(
                200,
                &json!({
                    "participant_id": "PA_x",
                    "participant_identity": "sip-vcall_1",
                    "room_name": "call-ws_1-vcall_1",
                    "sip_call_id": "SCL_y",
                }),
            )
        });
        let lk = livekit(&fake);
        let dial = SipDial {
            trunk_id: "ST_trunk".to_owned(),
            to: "+31612345678".to_owned(),
            from: "+31201234567".to_owned(),
            room: "call-ws_1-vcall_1".to_owned(),
            identity: "sip-vcall_1".to_owned(),
            name: "+31612345678".to_owned(),
            attributes: [("weldsuite.callId".to_owned(), "vcall_1".to_owned())].into(),
            ringing_timeout_secs: 45,
            max_duration_secs: 14_400,
            dialtone: true,
        };
        let placed = lk.dial(&dial).await.expect("placed");
        assert_eq!(
            placed,
            SipParticipant {
                participant_id: "PA_x".to_owned(),
                identity: "sip-vcall_1".to_owned(),
                room: "call-ws_1-vcall_1".to_owned(),
                sip_call_id: "SCL_y".to_owned(),
            }
        );
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.SIP/CreateSIPParticipant"
        );
        let body = body_of(&sent[0]);
        assert_eq!(body["sip_trunk_id"], "ST_trunk");
        assert_eq!(body["sip_call_to"], "+31612345678");
        assert_eq!(body["sip_number"], "+31201234567");
        assert_eq!(body["room_name"], "call-ws_1-vcall_1");
        assert_eq!(body["participant_identity"], "sip-vcall_1");
        assert_eq!(
            body["participant_attributes"],
            json!({ "weldsuite.callId": "vcall_1" })
        );
        assert_eq!(body["ringing_timeout"], "45s");
        assert_eq!(body["max_call_duration"], "14400s");
        assert_eq!(body["dialtone"], "SIP_DIALTONE_AUTO");
        assert!(body.get("wait_until_answered").is_none());
        let claims = decode(&bearer_of(&sent[0]));
        assert_eq!(claims["sip"], json!({ "call": true }));
    }

    #[tokio::test]
    async fn a_refused_dial_names_the_sip_status() {
        let fake = Fake::new(|_| {
            answer(
                500,
                &json!({
                    "code": "unknown",
                    "msg": "call failed",
                    "meta": { "sip_status_code": "486", "sip_status": "Busy Here" },
                }),
            )
        });
        let error = livekit(&fake)
            .dial(&SipDial {
                trunk_id: "ST".to_owned(),
                to: "+31612345678".to_owned(),
                from: "+31201234567".to_owned(),
                room: "r".to_owned(),
                identity: "sip-r".to_owned(),
                name: "x".to_owned(),
                attributes: std::collections::BTreeMap::new(),
                ringing_timeout_secs: 45,
                max_duration_secs: 60,
                dialtone: false,
            })
            .await
            .expect_err("refused");
        assert_eq!(error.status, Some(500));
        assert!(error.message.contains("SIP 486 Busy Here"), "{error}");
        assert!(body_of(&fake.requests()[0]).get("dialtone").is_none());
    }

    #[tokio::test]
    async fn deleting_a_call_room_tolerates_a_missing_one() {
        let fake = Fake::new(|_| {
            answer(
                404,
                &json!({ "code": "not_found", "msg": "room not found" }),
            )
        });
        livekit(&fake)
            .delete_room("call-ws_1-vcall_1")
            .await
            .expect("closed");
        assert!(fake.requests()[0].url.ends_with("/DeleteRoom"));
    }

    #[tokio::test]
    async fn records_a_call_room_as_one_mp3() {
        let fake = Fake::new(|_| {
            answer(
                200,
                &json!({ "egress_id": "EG_x", "room_name": "call-ws_1-vcall_1", "status": "EGRESS_STARTING" }),
            )
        });
        let id = livekit(&fake)
            .record(&CallRecording {
                room: "call-ws_1-vcall_1".to_owned(),
                key: "workspaces/ws_1/call-recordings/vcall_1.mp3".to_owned(),
            })
            .await
            .expect("started");
        assert_eq!(id, "EG_x");
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.Egress/StartRoomCompositeEgress"
        );
        assert_eq!(
            body_of(&sent[0]),
            json!({
                "room_name": "call-ws_1-vcall_1",
                "audio_only": true,
                "file_outputs": [{
                    "file_type": "MP3",
                    "filepath": "workspaces/ws_1/call-recordings/vcall_1.mp3",
                }],
            })
        );
        let claims = decode(&bearer_of(&sent[0]));
        assert_eq!(claims["video"]["roomRecord"], true);
        assert_eq!(claims["video"]["room"], "call-ws_1-vcall_1");
        assert!(claims.get("sip").is_none());
    }

    #[tokio::test]
    async fn a_refused_recording_is_an_error() {
        let fake = Fake::new(|_| {
            answer(
                503,
                &json!({ "code": "unavailable", "msg": "no response from servers" }),
            )
        });
        let error = livekit(&fake)
            .record(&CallRecording {
                room: "r".to_owned(),
                key: "k.mp3".to_owned(),
            })
            .await
            .expect_err("refused");
        assert_eq!(error.status, Some(503));
        assert!(
            error.message.contains("no response from servers"),
            "{error}"
        );

        let empty = Fake::new(|_| answer(200, &json!({})));
        assert!(
            livekit(&empty)
                .record(&CallRecording {
                    room: "r".to_owned(),
                    key: "k.mp3".to_owned(),
                })
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn the_worker_token_is_hidden_and_publishes_no_data() {
        let fake = Fake::new(|_| answer(200, &json!({})));
        let joined = livekit(&fake)
            .join_token(
                "in-31201234567-abc",
                &CallParticipant {
                    identity: "worker-vcall_1".to_owned(),
                    name: "Call worker".to_owned(),
                    hidden: true,
                },
            )
            .await
            .expect("a token");
        assert_eq!(fake.requests().len(), 0);
        let claims = decode(&joined.token);
        assert_eq!(claims["sub"], "worker-vcall_1");
        assert_eq!(
            claims["video"],
            json!({ "room": "in-31201234567-abc", "roomJoin": true, "hidden": true, "canPublish": true, "canSubscribe": true, "canPublishData": false })
        );
    }

    #[tokio::test]
    async fn sets_a_rooms_metadata() {
        let fake = Fake::new(|_| answer(200, &json!({ "name": "in-x", "metadata": "m" })));
        livekit(&fake)
            .set_room_metadata("in-x", "{\"workspaceId\":\"ws_1\",\"callId\":\"vcall_1\"}")
            .await
            .expect("updated");
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.RoomService/UpdateRoomMetadata"
        );
        assert_eq!(
            body_of(&sent[0]),
            json!({ "room": "in-x", "metadata": "{\"workspaceId\":\"ws_1\",\"callId\":\"vcall_1\"}" })
        );
        let claims = decode(&bearer_of(&sent[0]));
        assert_eq!(claims["video"]["room"], "in-x");
        assert_eq!(claims["video"]["roomAdmin"], true);

        let gone = Fake::new(|_| {
            answer(
                404,
                &json!({ "code": "not_found", "msg": "room does not exist" }),
            )
        });
        let error = livekit(&gone)
            .set_room_metadata("in-x", "{}")
            .await
            .expect_err("no such room");
        assert_eq!(error.status, Some(404));
    }

    #[tokio::test]
    async fn lists_the_call_rooms_with_a_prefix() {
        let fake = Fake::new(|_| {
            answer(
                200,
                &json!({ "rooms": [
                    { "name": "in-31201234567-a", "metadata": "{\"callId\":\"vcall_1\"}" },
                    { "name": "call-ws_1-vcall_2", "metadata": "{}" },
                    { "name": "in-31201234567-b" },
                ] }),
            )
        });
        let rooms = livekit(&fake).list_call_rooms("in-").await.expect("rooms");
        assert_eq!(
            rooms,
            vec![
                CallRoomInfo {
                    name: "in-31201234567-a".to_owned(),
                    metadata: "{\"callId\":\"vcall_1\"}".to_owned(),
                },
                CallRoomInfo {
                    name: "in-31201234567-b".to_owned(),
                    metadata: String::new(),
                },
            ]
        );
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.RoomService/ListRooms"
        );
        assert_eq!(body_of(&sent[0]), json!({}));
        let down = Fake::new(|_| answer(503, &json!({ "code": "unavailable", "msg": "down" })));
        assert!(livekit(&down).list_call_rooms("in-").await.is_err());
    }

    #[tokio::test]
    async fn records_one_participant_as_an_mp3() {
        let fake = Fake::new(|_| {
            answer(
                200,
                &json!({ "egress_id": "EG_p", "status": "EGRESS_STARTING" }),
            )
        });
        let id = livekit(&fake)
            .record_participant(&ParticipantRecording {
                room: "in-x".to_owned(),
                identity: "sip_+31612345678".to_owned(),
                key: "workspaces/ws_1/call-recordings/vcall_1.mp3".to_owned(),
            })
            .await
            .expect("started");
        assert_eq!(id, "EG_p");
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.Egress/StartParticipantEgress"
        );
        assert_eq!(
            body_of(&sent[0]),
            json!({
                "room_name": "in-x",
                "identity": "sip_+31612345678",
                "file_outputs": [{
                    "file_type": "MP3",
                    "filepath": "workspaces/ws_1/call-recordings/vcall_1.mp3",
                }],
            })
        );
        let claims = decode(&bearer_of(&sent[0]));
        assert_eq!(claims["video"]["roomRecord"], true);
        assert_eq!(claims["video"]["room"], "in-x");

        let refused =
            Fake::new(|_| answer(503, &json!({ "code": "unavailable", "msg": "no egress" })));
        let recording = ParticipantRecording {
            room: "r".to_owned(),
            identity: "i".to_owned(),
            key: "k.mp3".to_owned(),
        };
        assert!(
            livekit(&refused)
                .record_participant(&recording)
                .await
                .is_err()
        );
        let empty = Fake::new(|_| answer(200, &json!({})));
        assert!(
            livekit(&empty)
                .record_participant(&recording)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn stops_a_recording_and_tolerates_one_that_is_over() {
        let fake = Fake::new(|_| answer(200, &json!({ "egress_id": "EG_p" })));
        livekit(&fake)
            .stop_recording("EG_p")
            .await
            .expect("stopped");
        let sent = fake.requests();
        assert_eq!(
            sent[0].url,
            "https://lk.example.com/twirp/livekit.Egress/StopEgress"
        );
        assert_eq!(body_of(&sent[0]), json!({ "egress_id": "EG_p" }));
        assert_eq!(decode(&bearer_of(&sent[0]))["video"]["roomRecord"], true);

        for code in ["not_found", "failed_precondition"] {
            let over = Fake::new(move |_| answer(400, &json!({ "code": code, "msg": "over" })));
            livekit(&over)
                .stop_recording("EG_p")
                .await
                .expect("stopped");
        }
        let down = Fake::new(|_| answer(503, &json!({ "code": "unavailable", "msg": "down" })));
        assert!(livekit(&down).stop_recording("EG_p").await.is_err());
    }

    /// A room service token cannot record or dial.
    #[tokio::test]
    async fn room_service_tokens_grant_no_recording() {
        let fake = Fake::new(|_| answer(200, &json!({})));
        livekit(&fake)
            .delete_room("call-ws_1-vcall_1")
            .await
            .expect("closed");
        let claims = decode(&bearer_of(&fake.requests()[0]));
        assert!(claims["video"].get("roomRecord").is_none());
        assert!(claims.get("sip").is_none());
    }

    #[test]
    fn reads_its_env() {
        let env = |name: &str| match name {
            "LIVEKIT_URL" => Some("wss://lk.example.com".to_owned()),
            "LIVEKIT_API_KEY" => Some("k".to_owned()),
            "LIVEKIT_API_SECRET" => Some("s".to_owned()),
            "LIVEKIT_TOKEN_TTL_SECONDS" => Some("120".to_owned()),
            _ => None,
        };
        let config = LiveKitConfig::from_env(env).expect("configured");
        assert_eq!(config.api_url, "https://lk.example.com");
        assert_eq!(config.token_ttl, Duration::from_secs(120));
        assert!(LiveKitConfig::from_env(|_| None).is_none());
    }
}
