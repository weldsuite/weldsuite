//! Letting a device in.
//!
//! 1. The WeldVPN program asks (`POST /enrol/device`, public) and gets a
//!    secret device code and a short user code. It opens the platform's
//!    `/weldvpn/connect` page with the user code.
//! 2. There a signed-in person confirms it: as their own device
//!    (`POST /enrolments/:code/approve`), or as the gateway of an office
//!    (`POST /offices/:id/gateways`, `vpn:manage`).
//! 3. The program, which has been asking (`POST /enrol/token`, public), gets a
//!    key that lets one device in, once.
//!
//! The waiting device lives in the cache for ten minutes. The key is in it
//! from the moment it is confirmed until the program collects it.

use std::time::Duration;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::VPN_DEVICE_APPROVED;
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Data, generate_id};

use crate::{Caller, Outcome, Refusal, VpnState, validate};

/// How long a device waits for its owner.
const WAIT_SECONDS: i64 = 600;

/// How often the program asks whether it was confirmed.
const POLL_SECONDS: i64 = 2;

/// No I, O, 0 or 1: easy to read aloud and type.
const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// A device that asked to join.
#[derive(Debug, Serialize, Deserialize)]
struct Waiting {
    device_code: String,
    user_code: String,
    /// What the program calls the computer.
    name: String,
    /// Unix seconds.
    ends_at: i64,
    /// What it is handed; `None` until someone confirms it.
    admitted: Option<Value>,
}

fn device_key(device_code: &str) -> String {
    format!("vpn-enrol:device:{device_code}")
}

fn user_key(user_code: &str) -> String {
    format!("vpn-enrol:user:{user_code}")
}

/// A typed code: upper case, letters and digits only.
fn normalize(code: &str) -> String {
    code.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn random<const N: usize>() -> Result<[u8; N], Refusal> {
    let mut bytes = [0u8; N];
    aws_lc_rs::rand::fill(&mut bytes).map_err(|_| {
        tracing::error!("vpn: no random numbers");
        Refusal::from(ApiError::internal())
    })?;
    Ok(bytes)
}

/// Keeps `waiting` for what is left of its ten minutes.
async fn keep(state: &VpnState, waiting: &Waiting) -> Result<(), Refusal> {
    let left = waiting.ends_at - OffsetDateTime::now_utc().unix_timestamp();
    let ttl = Some(Duration::from_secs(u64::try_from(left).unwrap_or(0).max(1)));
    let text = serde_json::to_string(waiting).map_err(|error| {
        tracing::error!(%error, "vpn: a waiting device doesn't serialize");
        ApiError::internal()
    })?;
    state
        .cache
        .put_boxed(&device_key(&waiting.device_code), &text, ttl)
        .await?;
    state
        .cache
        .put_boxed(&user_key(&waiting.user_code), &waiting.device_code, ttl)
        .await?;
    Ok(())
}

async fn by_device_code(state: &VpnState, code: &str) -> Result<Option<Waiting>, Refusal> {
    let text = state.cache.get_boxed(&device_key(code)).await?;
    Ok(text.and_then(|text| serde_json::from_str(&text).ok()))
}

/// The device behind a code someone typed, while it still waits.
async fn by_user_code(state: &VpnState, code: &str) -> Result<Waiting, Refusal> {
    let device_code = state.cache.get_boxed(&user_key(&normalize(code))).await?;
    let waiting = match device_code {
        Some(device_code) => by_device_code(state, &device_code).await?,
        None => None,
    };
    waiting
        .filter(|waiting| waiting.admitted.is_none())
        .ok_or_else(|| {
            ApiError::not_found("Code", None)
                .with_message("This code has expired or was already used")
                .into()
        })
}

// ── The program's side, public ─────────────────────────────────────────────

pub(crate) async fn ask(State(state): State<VpnState>, headers: HeaderMap, body: Bytes) -> Outcome {
    let name = validate(&headers, &body, |issues, fields| {
        issues
            .text_with(
                fields,
                "name",
                Presence::Required,
                Text::trimmed(Some(1), Some(100)),
            )
            .into_option()
    })?;
    let user_code: String = random::<8>()?
        .iter()
        .map(|byte| char::from(ALPHABET[usize::from(*byte) % ALPHABET.len()]))
        .collect();
    let waiting = Waiting {
        device_code: hex::encode(random::<32>()?),
        user_code,
        name,
        ends_at: OffsetDateTime::now_utc().unix_timestamp() + WAIT_SECONDS,
        admitted: None,
    };
    keep(&state, &waiting).await?;
    let shown = format!("{}-{}", &waiting.user_code[..4], &waiting.user_code[4..]);
    let page = format!("{}/weldvpn/connect", state.app_url);
    Ok(Data(json!({
        "deviceCode": waiting.device_code,
        "userCode": shown,
        "verificationUri": page,
        "verificationUriComplete": format!("{page}?code={shown}"),
        "expiresIn": WAIT_SECONDS,
        "interval": POLL_SECONDS,
    }))
    .into_response())
}

pub(crate) async fn poll(
    State(state): State<VpnState>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let code = validate(&headers, &body, |issues, fields| {
        issues.string(fields, "deviceCode", true, Some(1), Some(100))
    })?;
    let Some(waiting) = by_device_code(&state, &code).await? else {
        return Err(ApiError::bad_request("This code has expired. Start again.").into());
    };
    let Some(mut admitted) = waiting.admitted else {
        return Ok(Data(json!({ "status": "pending", "interval": POLL_SECONDS })).into_response());
    };
    // Gone before the key is handed over: it is given once.
    state
        .cache
        .delete_boxed(&device_key(&waiting.device_code))
        .await?;
    state
        .cache
        .delete_boxed(&user_key(&waiting.user_code))
        .await?;
    admitted["status"] = json!("complete");
    Ok(Data(admitted).into_response())
}

/// The keys the control server checks WeldSuite's tokens with, as it reads
/// them: no envelope.
pub(crate) async fn jwks(State(state): State<VpnState>) -> Response {
    Json(state.control.jwks().clone()).into_response()
}

// ── The person's side ──────────────────────────────────────────────────────

/// What the confirmation page shows of a waiting device.
pub(crate) async fn waiting(
    State(state): State<VpnState>,
    _caller: Caller,
    Path(code): Path<String>,
) -> Outcome {
    let waiting = by_user_code(&state, &code).await?;
    Ok(Data(json!({ "name": waiting.name })).into_response())
}

/// Hands `key` to the device and tells the workspace.
async fn admit(
    state: &VpnState,
    caller: &Caller,
    mut waiting: Waiting,
    key: String,
    office: Option<(&str, Value)>,
) -> Outcome {
    let (office_id, office) = office.unzip();
    waiting.admitted = Some(json!({
        "setupKey": key,
        "serverUrl": state.control.public_url(),
        "name": waiting.name,
        "office": office,
    }));
    keep(state, &waiting).await?;
    let id = generate_id("vpd");
    let data = json!({ "id": id, "officeId": office_id });
    caller.publish(state, VPN_DEVICE_APPROVED, &id, &data);
    Ok(Data(json!({ "name": waiting.name })).into_response())
}

pub(crate) async fn approve(
    State(state): State<VpnState>,
    caller: Caller,
    Path(code): Path<String>,
) -> Outcome {
    let waiting = by_user_code(&state, &code).await?;
    let key = caller
        .vpn(&state)
        .admit_device(&caller.user_id, &waiting.name)
        .await?;
    admit(&state, &caller, waiting, key, None).await
}

pub(crate) async fn approve_gateway(
    State(state): State<VpnState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let code = validate(&headers, &body, |issues, fields| {
        issues.string(fields, "code", true, Some(1), Some(20))
    })?;
    let waiting = by_user_code(&state, &code).await?;
    let (office, key) = caller.vpn(&state).admit_gateway(&id, &waiting.name).await?;
    // What the gateway translates between its two ranges.
    let ranges = json!({
        "name": office.name,
        "addresses": office.lan.to_string(),
        "secondAddresses": office.alias.to_string(),
    });
    admit(&state, &caller, waiting, key, Some((&office.id, ranges))).await
}
