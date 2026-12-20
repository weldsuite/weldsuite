//! Recorded greetings, menu prompts and voicemail prompts of the numbers on
//! the media server (TASK-400, ADR CALL-013). Nothing in the stack turns
//! text into speech, so a number's greeting is a clip the workspace
//! records or uploads in WeldDesk's route editor; the call worker plays it
//! into the caller's room.
//!
//! - `POST /api/desk/phone/audio?numberId=&slot=greeting|menu|voicemail`
//!   takes the clip as a raw `audio/wav` body (the browser has already
//!   normalised it to PCM, mono, 16 kHz, 16 bit), checks the WAV's own
//!   header and length, and stores it in the private bucket at
//!   `workspaces/<workspace id>/call-audio/<phone number id>/<slot>-<random8>.wav`.
//!   A new key per upload, never an overwrite: the worker caches the decoded
//!   audio by URL, so a key's bytes never change. The route save
//!   (`desk_phone::upsert_route`) keeps the keys in the route's options and
//!   deletes the ones it stopped referencing ([`delete_unreferenced`]);
//!   uploads that were never saved are for the bucket's lifecycle rule (no
//!   sweep: no tenant fan-out).
//! - `POST /api/desk/phone/audio/access { key }` hands out a link for an hour
//!   (as call recordings do, `call_recordings::mint`) to play a clip in the
//!   editor, which `GET /public/call-audio/:token` streams.
//! - `GET /internal/call-worker/audio/{key}`, behind the worker's bearer
//!   secret, is where the worker fetches a clip. The path is stable per key
//!   ([`worker_audio_url`]).

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::header::AUTHORIZATION;
use http::{HeaderMap, HeaderValue, StatusCode, header};
use serde_json::{Value, json};
use weldsuite_kit::validation::{Presence, query_values};
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::{DynFileStore, PutOptions};

use crate::calls::query_param;
use crate::didww_support::{self, PROVIDER};
use crate::{CallState, Caller, call_recordings, internal, validate};

/// Where a clip's link points.
pub(crate) const PUBLIC_PATH: &str = "/public/call-audio";

/// The worker's route, whose stable path per key the worker caches by.
pub(crate) const WORKER_PATH: &str = "/internal/call-worker/audio";

/// The cache prefix of a clip's links.
const GRANT_PREFIX: &str = "call-audio-token";

/// What the browser sends: PCM, mono, 16 kHz, 16 bit.
const SAMPLE_RATE: u32 = 16_000;
const BYTES_PER_SECOND: usize = 32_000;

/// The most a clip's body carries: the menu's 90 s, with its header.
const MENU_MAX_BYTES: usize = 2_900_000;
/// The most a greeting's or a voicemail prompt's 60 s carry, with the header.
const SHORT_MAX_BYTES: usize = 2_000_000;

/// How often a key that is taken (two uploads at once) is drawn again.
const KEY_ATTEMPTS: usize = 3;

/// Which of a number's clips this is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Slot {
    Greeting,
    Menu,
    Voicemail,
}

impl Slot {
    fn parse(text: &str) -> Option<Self> {
        match text {
            "greeting" => Some(Self::Greeting),
            "menu" => Some(Self::Menu),
            "voicemail" => Some(Self::Voicemail),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Greeting => "greeting",
            Self::Menu => "menu",
            Self::Voicemail => "voicemail",
        }
    }

    /// The longest clip, in seconds.
    fn max_seconds(self) -> usize {
        match self {
            Self::Menu => 90,
            Self::Greeting | Self::Voicemail => 60,
        }
    }

    /// The most bytes a body of this slot may have.
    fn max_bytes(self) -> usize {
        match self {
            Self::Menu => MENU_MAX_BYTES,
            Self::Greeting | Self::Voicemail => SHORT_MAX_BYTES,
        }
    }
}

const SLOTS: [&str; 3] = ["greeting", "menu", "voicemail"];

/// The clip's format as its WAV header states it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Wav {
    pub(crate) duration_ms: u64,
}

fn u16_at(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

/// The WAV in `bytes` when it is what the worker plays: RIFF/WAVE with a
/// `fmt ` chunk of PCM, one channel, 16 000 Hz, 16 bit, and a non-empty
/// `data` chunk that is all there. `None` for anything else; no file name or
/// MIME type is trusted.
pub(crate) fn parse_wav(bytes: &[u8]) -> Option<Wav> {
    if bytes.get(0..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let mut at = 12;
    let mut fmt_ok = false;
    while at + 8 <= bytes.len() {
        let id = bytes.get(at..at + 4)?;
        let size = usize::try_from(u32_at(bytes, at + 4)?).ok()?;
        let body = at + 8;
        if id == b"fmt " {
            if size < 16 {
                return None;
            }
            let format = u16_at(bytes, body)?;
            let channels = u16_at(bytes, body + 2)?;
            let rate = u32_at(bytes, body + 4)?;
            let byte_rate = u32_at(bytes, body + 8)?;
            let align = u16_at(bytes, body + 12)?;
            let bits = u16_at(bytes, body + 14)?;
            fmt_ok = format == 1
                && channels == 1
                && rate == SAMPLE_RATE
                && bits == 16
                && align == 2
                && usize::try_from(byte_rate).ok()? == BYTES_PER_SECOND;
            if !fmt_ok {
                return None;
            }
        } else if id == b"data" {
            if !fmt_ok || size == 0 || size & 1 != 0 || body.checked_add(size)? > bytes.len() {
                return None;
            }
            return Some(Wav {
                duration_ms: u64::try_from(size / (BYTES_PER_SECOND / 1000)).ok()?,
            });
        }
        // Chunks are padded to an even length.
        at = body.checked_add(size)?.checked_add(size & 1)?;
    }
    None
}

/// A path part of a key: an id, or the random part of a file name.
fn is_part(part: &str, extra: &[u8]) -> bool {
    !part.is_empty()
        && part.len() <= 64
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || extra.contains(&byte))
}

/// The key prefix of a number's clips.
pub(crate) fn number_prefix(workspace_id: &str, number_id: &str) -> String {
    format!("workspaces/{workspace_id}/call-audio/{number_id}/")
}

/// `<slot>-<random8>.wav`.
fn is_clip_name(name: &str) -> bool {
    let Some(rest) = name.strip_suffix(".wav") else {
        return false;
    };
    let Some((slot, random)) = rest.split_once('-') else {
        return false;
    };
    SLOTS.contains(&slot)
        && random.len() == 8
        && random
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

/// The `(workspace id, phone number id)` a clip's key names; `None` for any
/// other key.
pub(crate) fn key_owner(key: &str) -> Option<(&str, &str)> {
    let rest = key.strip_prefix("workspaces/")?;
    let (workspace, rest) = rest.split_once('/')?;
    let (number, name) = rest.strip_prefix("call-audio/")?.split_once('/')?;
    (is_part(workspace, b"_") && is_part(number, b"_") && is_clip_name(name))
        .then_some((workspace, number))
}

/// Whether `key` is a clip of this phone number of this workspace.
pub(crate) fn is_clip_of_number(key: &str, workspace_id: &str, number_id: &str) -> bool {
    key_owner(key) == Some((workspace_id, number_id))
}

/// Whether `key` is a clip of this workspace.
fn is_clip_of_workspace(key: &str, workspace_id: &str) -> bool {
    key_owner(key).is_some_and(|(workspace, _)| workspace == workspace_id)
}

/// The clips a route's (normalised) `options` point at: the greeting, the
/// voicemail prompt and the menu's prompt.
pub(crate) fn clip_keys(options: Option<&Value>) -> Vec<String> {
    let Some(options) = options else {
        return Vec::new();
    };
    [
        &options["greetingAudioKey"],
        &options["voicemailAudioKey"],
        &options["menu"]["promptAudioKey"],
    ]
    .into_iter()
    .filter_map(Value::as_str)
    .filter(|key| !key.is_empty())
    .map(str::to_owned)
    .collect()
}

/// The URL the call worker fetches a clip from: the server's own internal
/// address (`CALL_SERVER_URL`, the Service the worker reports to as well)
/// and a stable path per key. `None` without that address.
#[allow(
    dead_code,
    reason = "the inbound call flow (the next slice) plays recorded greetings through it"
)]
pub(crate) fn worker_audio_url(state: &CallState, key: &str) -> Option<String> {
    audio_url(state.server_url.as_deref(), key)
}

#[allow(dead_code, reason = "used by `worker_audio_url`")]
fn audio_url(base: Option<&str>, key: &str) -> Option<String> {
    let base = base?.trim_end_matches('/');
    (!base.is_empty()).then(|| format!("{base}{WORKER_PATH}/{key}"))
}

fn audio_invalid() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "AUDIO_INVALID",
        "The audio is not a valid recording. Use a WAV file with one channel at 16 kHz.",
    )
    .into_response()
}

fn audio_too_long() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "AUDIO_TOO_LONG",
        "The recording is too long. A greeting or voicemail prompt may last 60 seconds, a menu prompt 90.",
    )
    .into_response()
}

/// Uploads up to this size reach the handler (the menu's limit with room for
/// a header the handler then judges itself).
pub(crate) fn upload_limit() -> DefaultBodyLimit {
    DefaultBodyLimit::max(3 * 1024 * 1024)
}

fn storage_missing() -> Response {
    ApiError::unavailable("Recording storage is not configured").into_response()
}

/// `POST /api/desk/phone/audio?numberId=&slot=`: a clip of a number's, stored
/// under a new key. `{ data: { key, durationMs } }`.
pub(crate) async fn upload(
    State(state): State<CallState>,
    caller: Caller,
    RawQuery(query): RawQuery,
    body: Bytes,
) -> Response {
    let query = query_values(query.as_deref());
    let Some(number_id) = query_param(&query, "numberId").filter(|id| !id.is_empty()) else {
        return ApiError::bad_request("numberId is required").into_response();
    };
    let Some(slot) = query_param(&query, "slot").as_deref().and_then(Slot::parse) else {
        return ApiError::bad_request("slot must be greeting, menu or voicemail").into_response();
    };
    let Some(store) = state.recordings.clone() else {
        return storage_missing();
    };
    let number = match didww_support::find_number(&caller.db, &number_id).await {
        Ok(Some(number)) => number,
        Ok(None) => return ApiError::not_found("Phone number", Some(&number_id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    };
    if number.provider != PROVIDER {
        return ApiError::bad_request("Recorded audio is only used by carrier numbers")
            .into_response();
    }
    let Some(wav) = parse_wav(&body) else {
        return audio_invalid();
    };
    let seconds = u64::try_from(slot.max_seconds()).unwrap_or(u64::MAX);
    if wav.duration_ms > seconds * 1000 || body.len() > slot.max_bytes() {
        return audio_too_long();
    }
    let options = PutOptions {
        create_only: true,
        ..PutOptions::content_type("audio/wav")
    };
    for _ in 0..KEY_ATTEMPTS {
        let random = weldsuite_kit::random_string(8, "abcdefghijklmnopqrstuvwxyz0123456789");
        let key = format!(
            "{}{}-{random}.wav",
            number_prefix(&caller.workspace_id, &number.id),
            slot.name()
        );
        match store.put_boxed(&key, body.to_vec(), &options).await {
            // Written.
            Ok(Some(_)) => {
                return Data(json!({ "key": key, "durationMs": wav.duration_ms })).into_response();
            }
            // The key was taken: draw again.
            Ok(None) => {}
            Err(error) => return internal(&error, "Failed to store the recording"),
        }
    }
    internal(&"no free audio key", "Failed to store the recording")
}

/// `POST /api/desk/phone/audio/access { key }`: a link that plays a clip of
/// this workspace for an hour. `{ data: { url } }`.
pub(crate) async fn access(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let key = match validate(&headers, &body, |issues, fields| {
        issues
            .text(fields, "key", Presence::Required, Some(1), Some(512))
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(key) => key,
        Err(response) => return *response,
    };
    if !is_clip_of_workspace(&key, &caller.workspace_id) {
        return ApiError::not_found("Recording", None).into_response();
    }
    let (Some(_), Some(cache)) = (&state.recordings, caller.cache(&state)) else {
        return storage_missing();
    };
    let grant = json!({ "workspaceId": caller.workspace_id, "key": key });
    match call_recordings::mint(&cache, GRANT_PREFIX, PUBLIC_PATH, &headers, &grant).await {
        Ok((url, _)) => Data(json!({ "url": url })).into_response(),
        Err(error) => internal(&error, "Failed to create recording access"),
    }
}

/// `GET /public/call-audio/:token`: the clip a link names, with HTTP Range.
/// Unknown, expired and malformed tokens all answer the same 404.
pub(crate) async fn stream(
    State(state): State<CallState>,
    Path(token): Path<String>,
    RawQuery(query): RawQuery,
    request_headers: HeaderMap,
) -> Response {
    if !call_recordings::valid_token(&token) {
        return call_recordings::not_found();
    }
    let Some(store) = state.recordings.clone() else {
        return storage_missing();
    };
    let grant = match call_recordings::read_grant(&state, GRANT_PREFIX, &token).await {
        Ok(Some(grant)) => grant,
        Ok(None) => return call_recordings::not_found(),
        Err(error) => return internal(&error, "Failed to read recording"),
    };
    let text = |name: &str| grant[name].as_str().unwrap_or_default().to_owned();
    let (workspace_id, key) = (text("workspaceId"), text("key"));
    if !is_clip_of_workspace(&key, &workspace_id) {
        return call_recordings::not_found();
    }
    let media = call_recordings::Media {
        content_type: "audio/wav",
        filename: key.rsplit('/').next().unwrap_or("greeting.wav").to_owned(),
    };
    call_recordings::serve(&store, &key, &media, query.as_deref(), &request_headers).await
}

/// `GET /internal/call-worker/audio/{key}`: a clip for the call worker,
/// behind the bearer secret it shares with the server. A key never changes
/// its bytes, so the answer is cacheable for good.
pub(crate) async fn worker_fetch(
    State(state): State<CallState>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> Response {
    let Some(secret) = state.worker_secret.as_deref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let presented = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    if !presented.is_some_and(|token| internal::same(token, secret)) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if key_owner(&key).is_none() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(store) = state.recordings.clone() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match store.get_boxed(&key).await {
        Ok(Some(object)) => {
            let mut response = Body::from(object.bytes).into_response();
            let headers = response.headers_mut();
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("audio/wav"));
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=31536000, immutable"),
            );
            response
        }
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(error) => {
            tracing::error!(%error, "[call-audio] reading a clip for the worker failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// The clips of a number that `old` options pointed at and `new` no longer
/// do, deleted from the bucket; the failure is only logged (the bucket's
/// lifecycle rule is the backstop).
pub(crate) async fn delete_unreferenced(
    store: &dyn DynFileStore,
    workspace_id: &str,
    number_id: &str,
    old: Option<&Value>,
    new: Option<&Value>,
) {
    let kept = clip_keys(new);
    for key in clip_keys(old) {
        if kept.contains(&key) || !is_clip_of_number(&key, workspace_id, number_id) {
            continue;
        }
        if let Err(error) = store.delete_boxed(&key).await {
            tracing::warn!(%error, key, "[call-audio] deleting a clip the route stopped using failed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A WAV with `samples` 16-bit samples after a header of the given format.
    fn wav(format: u16, channels: u16, rate: u32, bits: u16, samples: usize) -> Vec<u8> {
        let data = samples * usize::from(bits / 8);
        let align = channels * (bits / 8);
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&u32::try_from(36 + data).expect("fits").to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16_u32.to_le_bytes());
        out.extend_from_slice(&format.to_le_bytes());
        out.extend_from_slice(&channels.to_le_bytes());
        out.extend_from_slice(&rate.to_le_bytes());
        out.extend_from_slice(&(rate * u32::from(align)).to_le_bytes());
        out.extend_from_slice(&align.to_le_bytes());
        out.extend_from_slice(&bits.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&u32::try_from(data).expect("fits").to_le_bytes());
        out.extend(std::iter::repeat_n(0_u8, data));
        out
    }

    #[test]
    fn reads_a_mono_16k_wav() {
        let bytes = wav(1, 1, 16_000, 16, 16_000);
        assert_eq!(parse_wav(&bytes), Some(Wav { duration_ms: 1000 }));
        assert_eq!(
            parse_wav(&wav(1, 1, 16_000, 16, 8_000)),
            Some(Wav { duration_ms: 500 })
        );
        assert_eq!(
            parse_wav(&wav(1, 1, 16_000, 16, 60 * 16_000)),
            Some(Wav {
                duration_ms: 60_000
            })
        );
    }

    #[test]
    fn refuses_what_the_worker_does_not_play() {
        // Stereo, another rate, 8 bit, float, not a WAV at all.
        assert_eq!(parse_wav(&wav(1, 2, 16_000, 16, 100)), None);
        assert_eq!(parse_wav(&wav(1, 1, 44_100, 16, 100)), None);
        assert_eq!(parse_wav(&wav(1, 1, 16_000, 8, 100)), None);
        assert_eq!(parse_wav(&wav(3, 1, 16_000, 16, 100)), None);
        assert_eq!(parse_wav(&wav(1, 1, 16_000, 16, 0)), None);
        assert_eq!(parse_wav(b"ID3\x03\0\0"), None);
        assert_eq!(parse_wav(b""), None);
        // A data chunk that claims more than the body carries.
        let mut cut = wav(1, 1, 16_000, 16, 1000);
        cut.truncate(cut.len() - 10);
        assert_eq!(parse_wav(&cut), None);
        // RIFF but not WAVE.
        let mut other = wav(1, 1, 16_000, 16, 100);
        other[8..12].copy_from_slice(b"AVI ");
        assert_eq!(parse_wav(&other), None);
    }

    #[test]
    fn skips_chunks_before_the_data() {
        let plain = wav(1, 1, 16_000, 16, 160);
        // A LIST chunk (odd length, so padded) between `fmt ` and `data`.
        let mut with_list = plain[..36].to_vec();
        with_list.extend_from_slice(b"LIST");
        with_list.extend_from_slice(&3_u32.to_le_bytes());
        with_list.extend_from_slice(&[1, 2, 3, 0]);
        with_list.extend_from_slice(&plain[36..]);
        assert_eq!(parse_wav(&with_list), Some(Wav { duration_ms: 10 }));
        // `data` before `fmt ` has no format to judge by.
        let mut backwards = plain[..12].to_vec();
        backwards.extend_from_slice(&plain[36..]);
        backwards.extend_from_slice(&plain[12..36]);
        assert_eq!(parse_wav(&backwards), None);
    }

    #[test]
    fn a_menu_prompt_may_be_longer_than_a_greeting() {
        assert_eq!(Slot::parse("menu"), Some(Slot::Menu));
        assert_eq!(Slot::parse("ringback"), None);
        assert_eq!(Slot::Menu.max_seconds(), 90);
        assert_eq!(Slot::Greeting.max_seconds(), 60);
        // 90 s of audio fits the menu's body limit, 60 s the others'.
        assert!(90 * BYTES_PER_SECOND + 44 <= Slot::Menu.max_bytes());
        assert!(60 * BYTES_PER_SECOND + 44 <= Slot::Voicemail.max_bytes());
        assert!(63 * BYTES_PER_SECOND > Slot::Greeting.max_bytes());
    }

    #[test]
    fn keys_name_their_workspace_and_number() {
        let key = "workspaces/ws_1/call-audio/vpn_9/greeting-ab12cd34.wav";
        assert_eq!(key_owner(key), Some(("ws_1", "vpn_9")));
        assert!(is_clip_of_number(key, "ws_1", "vpn_9"));
        assert!(!is_clip_of_number(key, "ws_2", "vpn_9"));
        assert!(!is_clip_of_number(key, "ws_1", "vpn_8"));
        assert!(is_clip_of_workspace(key, "ws_1"));
        assert!(!is_clip_of_workspace(key, "ws_2"));
        for bad in [
            "workspaces/ws_1/call-audio/vpn_9/greeting-ab12cd34.mp3",
            "workspaces/ws_1/call-audio/vpn_9/other-ab12cd34.wav",
            "workspaces/ws_1/call-audio/vpn_9/greeting-AB12CD34.wav",
            "workspaces/ws_1/call-audio/vpn_9/greeting-ab12cd3.wav",
            "workspaces/ws_1/call-audio/vpn_9/../greeting-ab12cd34.wav",
            "workspaces/ws_1/call-audio/vpn_9/sub/greeting-ab12cd34.wav",
            "workspaces/ws_1/call-audio//greeting-ab12cd34.wav",
            "workspaces/ws_1/call-recordings/vcall_1.mp3",
            "workspaces/../call-audio/vpn_9/greeting-ab12cd34.wav",
            "workspaces/ws 1/call-audio/vpn_9/greeting-ab12cd34.wav",
            "call-audio/vpn_9/greeting-ab12cd34.wav",
            "",
        ] {
            assert_eq!(key_owner(bad), None, "{bad}");
        }
        assert!(number_prefix("ws_1", "vpn_9").starts_with("workspaces/ws_1/call-audio/vpn_9/"));
    }

    #[test]
    fn clips_are_found_in_a_routes_options() {
        let options = json!({
            "greetingAudioKey": "a",
            "voicemailAudioKey": "b",
            "menu": { "promptAudioKey": "c", "choices": [] },
        });
        assert_eq!(clip_keys(Some(&options)), ["a", "b", "c"]);
        assert_eq!(
            clip_keys(Some(&json!({ "greeting": "hi", "menu": {} }))),
            Vec::<String>::new()
        );
        assert_eq!(clip_keys(None), Vec::<String>::new());
    }

    #[test]
    fn the_worker_url_is_stable_per_key() {
        let key = "workspaces/ws_1/call-audio/vpn_9/greeting-ab12cd34.wav";
        assert_eq!(
            audio_url(Some("http://weldsuite.ns.svc:8080/"), key).as_deref(),
            Some(
                "http://weldsuite.ns.svc:8080/internal/call-worker/audio/workspaces/ws_1/call-audio/vpn_9/greeting-ab12cd34.wav"
            )
        );
        assert_eq!(audio_url(None, key), None);
        assert_eq!(audio_url(Some(""), key), None);
    }
}
