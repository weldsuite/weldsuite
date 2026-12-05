//! WeldSlides logic more than one crate needs: the live state of a show, the
//! HS256 tokens of audiences and viewers, join codes and the meeting
//! membership check. The slides module mints and reads them, the realtime
//! gateway verifies them for `/ws/show/:id`; module crates never depend on
//! each other, so they meet here.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

/// How long the live state of a show lives after its last move (12 hours).
pub const SHOW_TTL_SECONDS: u64 = 12 * 60 * 60;

/// The cache key of a show's live state.
#[must_use]
pub fn show_key(show_id: &str) -> String {
    format!("present:show:{show_id}")
}

/// The cache key of the live audience sockets of a show's room (kept by the
/// realtime gateway, read for the audience limit).
#[must_use]
pub fn audience_key(show_id: &str) -> String {
    format!("present:aud:{show_id}")
}

/// The cache key of the peak audience seen in a show's room.
#[must_use]
pub fn peak_key(show_id: &str) -> String {
    format!("present:peak:{show_id}")
}

/// The registry hash of a show's join code (`presentation_links.token_hash`).
#[must_use]
pub fn join_code_hash(code: &str) -> String {
    sha256_hex(&format!("present-show:{code}"))
}

/// The registry hash of a publication's token.
#[must_use]
pub fn publication_hash(token: &str) -> String {
    sha256_hex(&format!("present-publication:{token}"))
}

/// SHA-256 as lowercase hex.
#[must_use]
pub fn sha256_hex(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}

/// The state of one poll of a show.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PollState {
    pub poll_id: String,
    pub open: bool,
    pub show_results: bool,
}

/// What the room and the public routes need to know about a live show, kept
/// in the cache so a viewer's request never opens a tenant database.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowLive {
    pub show_id: String,
    pub workspace_id: String,
    pub presentation_id: String,
    pub kind: String,
    pub title: String,
    pub width: f64,
    pub height: f64,
    /// `{ slideId, step }`.
    pub position: Option<Value>,
    pub polls: Vec<PollState>,
    /// The poll manifest (`ShowPoll[]`), to validate votes against.
    pub manifest: Value,
    /// The files the deck uses, the only ones a viewer may fetch.
    pub media: Vec<String>,
    /// 0 is no limit.
    pub audience_limit: u32,
    /// The key of the audience snapshot in the private bucket.
    pub snapshot_key: String,
}

impl ShowLive {
    /// The events a viewer gets on connecting: the position, then one per
    /// poll.
    #[must_use]
    pub fn events(&self) -> Vec<Value> {
        let mut events = Vec::with_capacity(self.polls.len() + 1);
        if let Some(position) = &self.position {
            events.push(serde_json::json!({ "type": "position", "position": position }));
        }
        for poll in &self.polls {
            events.push(serde_json::json!({ "type": "poll", "state": poll }));
        }
        events
    }
}

/// What a signed token says.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Claims {
    /// `show` (audience), `member` (a meeting participant) or `viewer` (a
    /// published deck, after its password).
    pub kind: String,
    /// Who: a random id for an audience, the user for a member.
    pub sub: String,
    /// The workspace.
    pub ws: String,
    /// The show, or the publication link.
    pub id: String,
    /// Expiry, seconds since the epoch.
    pub exp: i64,
}

fn mac(secret: &str) -> Hmac<Sha256> {
    <Hmac<Sha256> as KeyInit>::new_from_slice(secret.as_bytes())
        .unwrap_or_else(|_| unreachable!("HMAC accepts any key length"))
}

/// `claims` as `<payload>.<signature>`, HS256.
#[must_use]
pub fn sign(secret: &str, claims: &Claims) -> String {
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).unwrap_or_default());
    let mut mac = mac(secret);
    mac.update(payload.as_bytes());
    format!(
        "{payload}.{}",
        URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    )
}

/// The claims of a token this secret signed that has not expired at `now`.
#[must_use]
pub fn verify(secret: &str, token: &str, now: i64) -> Option<Claims> {
    let (payload, signature) = token.split_once('.')?;
    let signature = URL_SAFE_NO_PAD.decode(signature).ok()?;
    let mut mac = mac(secret);
    mac.update(payload.as_bytes());
    mac.verify_slice(&signature).ok()?;
    let claims: Claims = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
    (claims.exp > now).then_some(claims)
}

/// A salted, keyed hash of a password (`<salt>$<digest>`).
#[must_use]
pub fn hash_password(secret: &str, salt: &str, password: &str) -> String {
    format!("{salt}${}", password_digest(secret, salt, password))
}

fn password_digest(secret: &str, salt: &str, password: &str) -> String {
    let mut mac = mac(secret);
    mac.update(format!("password:{salt}:{password}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// The password matches the stored hash.
#[must_use]
pub fn check_password(secret: &str, stored: &str, password: &str) -> bool {
    let Some((salt, digest)) = stored.split_once('$') else {
        return false;
    };
    let ours = password_digest(secret, salt, password);
    ours.len() == digest.len()
        && ours
            .bytes()
            .zip(digest.bytes())
            .fold(0u8, |diff, (a, b)| diff | (a ^ b))
            == 0
}

/// The publication token of a link: derived from the secret, so `GET
/// publication` can print the url again while the registry keeps only its hash.
#[must_use]
pub fn publication_token(secret: &str, workspace_id: &str, publication_id: &str) -> String {
    let mut mac = mac(secret);
    mac.update(format!("pub:{workspace_id}:{publication_id}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// The user is a participant of the meeting session, and it has not ended.
///
/// # Errors
///
/// When the query fails.
pub async fn is_participant(
    db: &weldsuite_db::PgPool,
    session_id: &str,
    user_id: &str,
) -> Result<bool, sea_orm::DbErr> {
    use sea_orm::EntityTrait;
    use weldsuite_schema::tenant::meeting_sessions;
    let Some(session) = meeting_sessions::Entity::find_by_id(session_id)
        .one(&weldsuite_db::orm(db))
        .await?
    else {
        return Ok(false);
    };
    if session.status == "ended" {
        return Ok(false);
    }
    let listed = session
        .participants
        .as_ref()
        .and_then(Value::as_array)
        .is_some_and(|all| {
            all.iter().any(|entry| {
                entry["userId"].as_str() == Some(user_id)
                    && entry.get("leftAt").is_none_or(Value::is_null)
            })
        });
    Ok(session.started_by == user_id || listed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claims(exp: i64) -> Claims {
        Claims {
            kind: "show".into(),
            sub: "a".into(),
            ws: "ws_1".into(),
            id: "psh_1".into(),
            exp,
        }
    }

    #[test]
    fn tokens_verify_until_they_expire() {
        let token = sign("secret", &claims(100));
        assert_eq!(verify("secret", &token, 50), Some(claims(100)));
        assert_eq!(verify("secret", &token, 100), None);
        assert_eq!(verify("other", &token, 50), None);
        assert_eq!(verify("secret", "garbage", 50), None);
    }

    #[test]
    fn a_forged_payload_is_refused() {
        let token = sign("secret", &claims(100));
        let (_, signature) = token.split_once('.').expect("two parts");
        let forged = sign("secret", &claims(9999));
        let (forged_payload, _) = forged.split_once('.').expect("two parts");
        assert_eq!(
            verify("secret", &format!("{forged_payload}.{signature}"), 50),
            None
        );
    }

    #[test]
    fn passwords_check_against_their_hash() {
        let stored = hash_password("secret", "salt", "hunter2");
        assert!(check_password("secret", &stored, "hunter2"));
        assert!(!check_password("secret", &stored, "hunter3"));
        assert!(!check_password("other", &stored, "hunter2"));
        assert!(!check_password("secret", "nodollar", "hunter2"));
    }

    #[test]
    fn a_viewer_gets_the_position_then_each_poll() {
        let live = ShowLive {
            show_id: "psh_1".into(),
            workspace_id: "ws_1".into(),
            presentation_id: "prs_1".into(),
            kind: "audience".into(),
            title: "t".into(),
            width: 960.0,
            height: 540.0,
            position: Some(serde_json::json!({ "slideId": "s1", "step": 0 })),
            polls: vec![PollState {
                poll_id: "p1".into(),
                open: true,
                show_results: false,
            }],
            manifest: Value::Null,
            media: vec![],
            audience_limit: 0,
            snapshot_key: String::new(),
        };
        let events = live.events();
        assert_eq!(events[0]["type"], "position");
        assert_eq!(events[1]["type"], "poll");
        assert_eq!(events[1]["state"]["pollId"], "p1");
    }

    #[test]
    fn the_publication_token_is_stable() {
        assert_eq!(
            publication_token("s", "ws_1", "psp_1"),
            publication_token("s", "ws_1", "psp_1")
        );
        assert_ne!(
            publication_token("s", "ws_1", "psp_1"),
            publication_token("s", "ws_1", "psp_2")
        );
    }
}
