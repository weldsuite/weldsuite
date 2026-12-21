//! Adapters for the [`DynVideoRooms`] port.
//!
//! - [`RealtimeKit`]: Cloudflare `RealtimeKit`'s REST API, request for request
//!   what `@weldsuite/cloudflare-realtime` (the official `cloudflare` SDK)
//!   sends: the Global edition's provider, and the one conformance builds
//!   use, so the calls reach the test's `fetch` stub through the outbound
//!   bridge and are compared with the Hono app's.
//! - [`LiveKit`]: a self-hosted `LiveKit` server (Kubernetes editions): its
//!   `RoomService` Twirp API, and participant access tokens signed with the
//!   API secret.
//!
//! [`from_env`] picks one from the environment:
//!
//! | Variable | |
//! |---|---|
//! | `VIDEO_PROVIDER` | `livekit` or `realtimekit`; default `livekit` when `LIVEKIT_URL` is set, else `realtimekit` |
//! | `LIVEKIT_URL` | the server clients connect to (`wss://…`) |
//! | `LIVEKIT_API_URL` | the server API, when it is not `LIVEKIT_URL` with `https://` |
//! | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | the API key pair |
//! | `LIVEKIT_TOKEN_TTL_SECONDS` | how long a join token can be used to connect (default 600) |
//! | `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` | the `LiveKit` outbound trunk to the carrier phone calls dial through ([`call_media`]) |
//! | `LIVEKIT_SIP_INBOUND_TRUNK_ID`, `LIVEKIT_SIP_DISPATCH_RULE_ID` | the inbound trunk and dispatch rule ops created for inbound calls; both, or inbound is off ([`call_media`]) |
//! | `CALL_WORKER_URL`, `CALL_WORKER_SECRET` | the call worker's internal API and the bearer secret both sides share ([`HttpCallWorker`]) |
//! | `LIVEKIT_EGRESS_ENABLED` | `true` when `LiveKit` Egress runs and writes into the private bucket, so calls can be recorded ([`call_media`]) |
//! | `CF_ACCOUNT_ID`, `CF_REALTIME_APP_ID`, `CF_REALTIME_APP_SECRET` | `RealtimeKit` |
//!
//! [`configured`] says whether the chosen provider has what it needs; the
//! server hides WeldMeet when it hasn't.

mod call_worker;
mod livekit;
mod livekit_webhook;
mod realtimekit;

use std::fmt::Write as _;
use std::sync::Arc;

pub use call_worker::{CallWorkerConfig, HttpCallWorker};
pub use livekit::{LiveKit, LiveKitConfig, WAITING_ATTRIBUTE};
pub use livekit_webhook::{WebhookRejected, verify_livekit_webhook};
pub use realtimekit::{
    GUEST_CAPTIONS_PRESET, GUEST_PRESET, GUEST_WAITING_CAPTIONS_PRESET, GUEST_WAITING_PRESET,
    HOST_CAPTIONS_PRESET, HOST_PRESET, MEMBER_CAPTIONS_PRESET, MEMBER_PRESET, RealtimeKit,
    RealtimeKitConfig, guest_preset, member_preset,
};
use weldsuite_ports::OutboundHttp;
pub use weldsuite_ports::call_rooms::{
    CallMedia, CallParticipant, CallRecording, CallRoomInfo, DynCallRooms, InboundConfig,
    NewCallRoom, ParticipantRecording, SipDial, SipParticipant,
};
pub use weldsuite_ports::video_rooms::{
    DynVideoRooms, JoinToken, NewParticipant, RoomOptions, RoomParticipant, UnconfiguredVideoRooms,
    VideoError, VideoRoomsProvider, WebhookRegistration, WebhookUpserted,
};

/// The provider the environment configures, sending through `http`.
/// `LiveKit` without its key pair is unconfigured: every call fails.
pub fn from_env(
    get: impl Fn(&str) -> Option<String>,
    http: OutboundHttp,
) -> Arc<dyn DynVideoRooms> {
    if !selects_livekit(&get) {
        return Arc::new(RealtimeKit::new(RealtimeKitConfig::from_env(&get), http));
    }
    match LiveKitConfig::from_env(&get) {
        Some(config) => Arc::new(LiveKit::new(config, http)),
        None => Arc::new(UnconfiguredVideoRooms(
            "LiveKit is not configured (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)"
                .to_owned(),
        )),
    }
}

/// The media server phone calls run on (ADR CALL-005): `LiveKit` with its key
/// pair and `LIVEKIT_SIP_OUTBOUND_TRUNK_ID`, the outbound trunk to the carrier
/// that ops created with `lk sip outbound create`. `None` unless both are
/// there: without the trunk no number can be dialled. Phone calls use `LiveKit`
/// whatever `VIDEO_PROVIDER` picks for meetings; `LIVEKIT_URL` is what browsers
/// connect to.
pub fn call_media(get: impl Fn(&str) -> Option<String>, http: OutboundHttp) -> Option<CallMedia> {
    let value = |name: &str| {
        get(name)
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    let trunk_id = value("LIVEKIT_SIP_OUTBOUND_TRUNK_ID")?;
    let client_url = value("LIVEKIT_URL")?.trim_end_matches('/').to_owned();
    let config = LiveKitConfig::from_env(&get)?;
    let records = egress_enabled(&get);
    // Both ids, or inbound stays off: a trunk without its rule (or the other
    // way round) cannot start a call.
    let inbound = match (
        value("LIVEKIT_SIP_INBOUND_TRUNK_ID"),
        value("LIVEKIT_SIP_DISPATCH_RULE_ID"),
    ) {
        (Some(trunk_id), Some(rule_id)) => Some(InboundConfig { trunk_id, rule_id }),
        _ => None,
    };
    Some(CallMedia {
        rooms: Arc::new(LiveKit::new(config, http)),
        client_url,
        trunk_id,
        records,
        inbound,
    })
}

/// Whether phone calls run on `LiveKit` here and inbound calls can start:
/// [`call_media`]'s settings and both of the inbound trunk's ids, without
/// building the client.
pub fn takes_inbound_calls(get: impl Fn(&str) -> Option<String>) -> bool {
    let set = |name: &str| get(name).is_some_and(|value| !value.trim().is_empty());
    set("LIVEKIT_SIP_OUTBOUND_TRUNK_ID")
        && set("LIVEKIT_URL")
        && LiveKitConfig::from_env(&get).is_some()
        && set("LIVEKIT_SIP_INBOUND_TRUNK_ID")
        && set("LIVEKIT_SIP_DISPATCH_RULE_ID")
}

/// `LIVEKIT_EGRESS_ENABLED`: the `LiveKit` server has an Egress recorder.
fn egress_enabled(get: &impl Fn(&str) -> Option<String>) -> bool {
    get("LIVEKIT_EGRESS_ENABLED").is_some_and(|on| {
        matches!(
            on.trim().to_ascii_lowercase().as_str(),
            "true" | "1" | "yes"
        )
    })
}

/// Whether phone calls run on `LiveKit` here and its recorder is switched on
/// ([`call_media`] with `records`), without building the client.
pub fn records_calls(get: impl Fn(&str) -> Option<String>) -> bool {
    let set = |name: &str| get(name).is_some_and(|value| !value.trim().is_empty());
    set("LIVEKIT_SIP_OUTBOUND_TRUNK_ID")
        && set("LIVEKIT_URL")
        && LiveKitConfig::from_env(&get).is_some()
        && egress_enabled(&get)
}

/// Whether the environment picks `LiveKit` (see the table above).
fn selects_livekit(get: &impl Fn(&str) -> Option<String>) -> bool {
    let value = |name: &str| get(name).filter(|value| !value.is_empty());
    match value("VIDEO_PROVIDER")
        .map(|p| p.to_ascii_lowercase())
        .as_deref()
    {
        Some("livekit") => true,
        Some(_) => false,
        None => value("LIVEKIT_URL").is_some(),
    }
}

/// Which client the frontends join rooms with, for `/config.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClientSettings {
    /// `livekit` or `realtimekit`.
    pub provider: ClientProvider,
    /// The server clients connect to (`LIVEKIT_URL`); `LiveKit` only.
    pub url: Option<String>,
}

/// The video provider a client joins with.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ClientProvider {
    /// Cloudflare `RealtimeKit` (Global's, and the default).
    #[default]
    RealtimeKit,
    /// A self-hosted `LiveKit` server.
    LiveKit,
}

impl ClientProvider {
    /// The name `/config.json` uses (`videoProvider`).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RealtimeKit => "realtimekit",
            Self::LiveKit => "livekit",
        }
    }
}

/// The provider [`from_env`] picks, as the frontends need it: which client
/// joins rooms, and where a `LiveKit` client connects. Holds nothing secret.
pub fn client_settings(get: impl Fn(&str) -> Option<String>) -> ClientSettings {
    if !selects_livekit(&get) {
        return ClientSettings::default();
    }
    ClientSettings {
        provider: ClientProvider::LiveKit,
        url: get("LIVEKIT_URL")
            .map(|url| url.trim().trim_end_matches('/').to_owned())
            .filter(|url| !url.is_empty()),
    }
}

/// Whether the provider [`from_env`] picks can hold a meeting: `LiveKit` with
/// its URL and key pair, or `RealtimeKit` with its account and app. Without
/// one, an install has no video (a self-hosted install that runs no
/// `LiveKit`), and the platform hides WeldMeet.
pub fn configured(get: impl Fn(&str) -> Option<String>) -> bool {
    let value = |name: &str| get(name).filter(|value| !value.trim().is_empty());
    if selects_livekit(&get) {
        value("LIVEKIT_URL").is_some()
            && value("LIVEKIT_API_KEY").is_some()
            && value("LIVEKIT_API_SECRET").is_some()
    } else {
        [
            "CF_ACCOUNT_ID",
            "CF_REALTIME_APP_ID",
            "CF_REALTIME_APP_SECRET",
        ]
        .iter()
        .all(|name| value(name).is_some())
    }
}

/// Random lowercase hex, `bytes` bytes of it.
fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0_u8; bytes];
    getrandom::fill(&mut buffer).expect("the operating system has a random source");
    buffer.iter().fold(String::new(), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

/// A query value as the SDK writes it (`encodeURIComponent`).
fn encode_query_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        let keep = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            );
        if keep {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// A path segment as the SDK's `encodeURIPath` writes it: RFC 3986 `pchar`s
/// kept, everything else percent-encoded.
fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        let keep = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'.'
                    | b'_'
                    | b'~'
                    | b'!'
                    | b'$'
                    | b'&'
                    | b'\''
                    | b'('
                    | b')'
                    | b'*'
                    | b'+'
                    | b','
                    | b';'
                    | b'='
                    | b':'
                    | b'@'
            );
        if keep {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use weldsuite_ports::{BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, PortError};

    use super::*;

    /// Answers every request from a closure and keeps what was sent.
    pub(crate) struct Fake {
        pub(crate) sent: Mutex<Vec<HttpRequest>>,
        answer: Box<dyn Fn(&HttpRequest) -> HttpResponse + Send + Sync>,
    }

    impl Fake {
        pub(crate) fn new(
            answer: impl Fn(&HttpRequest) -> HttpResponse + Send + Sync + 'static,
        ) -> Arc<Self> {
            Arc::new(Self {
                sent: Mutex::new(Vec::new()),
                answer: Box::new(answer),
            })
        }

        pub(crate) fn requests(&self) -> Vec<HttpRequest> {
            self.sent
                .lock()
                .map(|sent| sent.clone())
                .unwrap_or_default()
        }
    }

    impl DynOutboundHttp for Fake {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            let answer = (self.answer)(&request);
            if let Ok(mut sent) = self.sent.lock() {
                sent.push(request);
            }
            Box::pin(async move { Ok(answer) })
        }
    }

    pub(crate) fn json(status: u16, body: &serde_json::Value) -> HttpResponse {
        HttpResponse {
            status,
            body: body.to_string().into_bytes(),
            ..HttpResponse::default()
        }
    }

    #[test]
    fn call_media_needs_livekit_and_the_trunk() {
        let fake = Fake::new(|_| json(200, &serde_json::json!({})));
        let env = |trunk: bool| {
            move |name: &str| match name {
                "LIVEKIT_URL" => Some("wss://lk.example.com/".to_owned()),
                "LIVEKIT_API_KEY" => Some("k".to_owned()),
                "LIVEKIT_API_SECRET" => Some("s".to_owned()),
                "LIVEKIT_SIP_OUTBOUND_TRUNK_ID" if trunk => Some(" ST_1 ".to_owned()),
                _ => None,
            }
        };
        let media = call_media(env(true), OutboundHttp(fake.clone())).expect("configured");
        assert_eq!(media.client_url, "wss://lk.example.com");
        assert_eq!(media.trunk_id, "ST_1");
        assert!(!media.records);
        assert!(call_media(env(false), OutboundHttp(fake.clone())).is_none());
        assert!(call_media(|_| None, OutboundHttp(fake)).is_none());
    }

    #[test]
    fn call_media_records_once_egress_is_switched_on() {
        let fake = Fake::new(|_| json(200, &serde_json::json!({})));
        let env = |egress: &'static str| {
            move |name: &str| match name {
                "LIVEKIT_URL" => Some("wss://lk.example.com".to_owned()),
                "LIVEKIT_API_KEY" => Some("k".to_owned()),
                "LIVEKIT_API_SECRET" => Some("s".to_owned()),
                "LIVEKIT_SIP_OUTBOUND_TRUNK_ID" => Some("ST_1".to_owned()),
                "LIVEKIT_EGRESS_ENABLED" => Some(egress.to_owned()),
                _ => None,
            }
        };
        let records = |value| {
            call_media(env(value), OutboundHttp(fake.clone()))
                .expect("configured")
                .records
        };
        assert!(records("true"));
        assert!(records(" 1 "));
        assert!(!records("false"));
        assert!(!records(""));
        assert!(records_calls(env("yes")));
        assert!(!records_calls(env("no")));
        assert!(
            !records_calls(|name: &str| (name != "LIVEKIT_SIP_OUTBOUND_TRUNK_ID")
                .then(|| env("true")(name))
                .flatten()),
            "no trunk, no calls to record"
        );
    }

    #[test]
    fn call_media_reads_the_inbound_ids_only_as_a_pair() {
        let fake = Fake::new(|_| json(200, &serde_json::json!({})));
        let env = |trunk: Option<&'static str>, rule: Option<&'static str>| {
            move |name: &str| match name {
                "LIVEKIT_URL" => Some("wss://lk.example.com".to_owned()),
                "LIVEKIT_API_KEY" => Some("k".to_owned()),
                "LIVEKIT_API_SECRET" => Some("s".to_owned()),
                "LIVEKIT_SIP_OUTBOUND_TRUNK_ID" => Some("ST_out".to_owned()),
                "LIVEKIT_SIP_INBOUND_TRUNK_ID" => trunk.map(str::to_owned),
                "LIVEKIT_SIP_DISPATCH_RULE_ID" => rule.map(str::to_owned),
                _ => None,
            }
        };
        let inbound = |trunk, rule| {
            call_media(env(trunk, rule), OutboundHttp(fake.clone()))
                .expect("configured")
                .inbound
        };
        assert_eq!(
            inbound(Some(" ST_in "), Some("SDR_1")),
            Some(InboundConfig {
                trunk_id: "ST_in".to_owned(),
                rule_id: "SDR_1".to_owned(),
            })
        );
        assert_eq!(inbound(Some("ST_in"), None), None);
        assert_eq!(inbound(None, Some("SDR_1")), None);
        assert_eq!(inbound(Some(" "), Some("SDR_1")), None);
    }

    #[test]
    fn encodes_like_encode_uri_path() {
        assert_eq!(
            encode_component("abc-_.!~*'()$&+,;=:@"),
            "abc-_.!~*'()$&+,;=:@"
        );
        assert_eq!(encode_component("a b/c?d"), "a%20b%2Fc%3Fd");
        assert_eq!(encode_component("é"), "%C3%A9");
    }

    #[tokio::test]
    async fn picks_the_provider_from_the_env() {
        let fake = Fake::new(|_| json(200, &serde_json::json!({ "data": { "id": "m1" } })));
        let http = OutboundHttp(fake.clone());
        let env = |pairs: &[(&str, &str)]| {
            let map: HashMap<String, String> = pairs
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect();
            move |name: &str| map.get(name).cloned()
        };

        // RealtimeKit by default.
        let rooms = from_env(
            env(&[
                ("CF_ACCOUNT_ID", "acc"),
                ("CF_REALTIME_APP_ID", "app"),
                ("CF_REALTIME_APP_SECRET", "secret"),
            ]),
            http.clone(),
        );
        assert_eq!(rooms.create_room("t").await.as_deref(), Ok("m1"));
        assert!(
            fake.requests()[0]
                .url
                .contains("/realtime/kit/app/meetings")
        );

        // LiveKit once its URL is set; without the key pair, unconfigured.
        let rooms = from_env(
            env(&[("LIVEKIT_URL", "wss://lk.example.com")]),
            http.clone(),
        );
        assert!(rooms.create_room("t").await.is_err());
        let rooms = from_env(
            env(&[
                ("LIVEKIT_URL", "wss://lk.example.com"),
                ("LIVEKIT_API_KEY", "key"),
                (
                    "LIVEKIT_API_SECRET",
                    "a-long-enough-secret-for-hs256-signing",
                ),
            ]),
            http,
        );
        let token = rooms
            .add_participant(
                "room",
                &NewParticipant {
                    name: "Ann".to_owned(),
                    custom_participant_id: "user_1".to_owned(),
                    preset_name: None,
                    picture: None,
                },
            )
            .await
            .expect("a token");
        assert!(token.participant_id.starts_with("user_1~"));
    }

    #[test]
    fn tells_the_clients_which_provider_and_server() {
        let env = |pairs: &'static [(&'static str, &'static str)]| {
            move |name: &str| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| (*value).to_owned())
            }
        };
        assert_eq!(client_settings(env(&[])), ClientSettings::default());
        assert_eq!(ClientSettings::default().provider.as_str(), "realtimekit");
        let livekit = client_settings(env(&[("LIVEKIT_URL", "wss://lk.example.com/")]));
        assert_eq!(livekit.provider.as_str(), "livekit");
        assert_eq!(livekit.url.as_deref(), Some("wss://lk.example.com"));
        // An explicit provider wins over the URL being set.
        let forced = client_settings(env(&[
            ("VIDEO_PROVIDER", "RealtimeKit"),
            ("LIVEKIT_URL", "wss://lk.example.com"),
        ]));
        assert_eq!(forced, ClientSettings::default());
        // LiveKit without a URL: the clients know the provider, not where to go.
        let no_url = client_settings(env(&[("VIDEO_PROVIDER", "livekit")]));
        assert_eq!(no_url.provider, ClientProvider::LiveKit);
        assert_eq!(no_url.url, None);
    }

    #[test]
    fn video_is_configured_only_with_the_chosen_providers_credentials() {
        let env = |pairs: &'static [(&'static str, &'static str)]| {
            move |name: &str| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| (*value).to_owned())
            }
        };
        assert!(!configured(env(&[])), "nothing set");
        assert!(!configured(env(&[("LIVEKIT_URL", "wss://lk.example.com")])));
        assert!(configured(env(&[
            ("LIVEKIT_URL", "wss://lk.example.com"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
        ])));
        assert!(!configured(env(&[
            ("CF_ACCOUNT_ID", "acc"),
            ("CF_REALTIME_APP_ID", "app")
        ])));
        assert!(configured(env(&[
            ("CF_ACCOUNT_ID", "acc"),
            ("CF_REALTIME_APP_ID", "app"),
            ("CF_REALTIME_APP_SECRET", "secret"),
        ])));
        // RealtimeKit chosen explicitly needs its own credentials, not LiveKit's.
        assert!(!configured(env(&[
            ("VIDEO_PROVIDER", "realtimekit"),
            ("LIVEKIT_URL", "wss://lk.example.com"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
        ])));
    }
}
