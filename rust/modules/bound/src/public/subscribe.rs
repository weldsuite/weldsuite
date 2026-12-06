//! `POST /public/bound/subscribe`: the signup endpoint a form on any site
//! calls with a publishable key. Always double opt-in. It answers 202
//! `pending` whether the address was new, already subscribed or suppressed,
//! so it cannot be used to find out who is on a list.
//!
//! CORS is per key: the key's `allowed_origins`, or any origin when it has
//! none. The browser's preflight carries no key, so it is answered for every
//! origin; the POST itself is checked against the key.

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    ACCESS_CONTROL_MAX_AGE, ORIGIN, VARY,
};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_bound_domain::consent::{self, Actor, Evidence, Source};
use weldsuite_bound_domain::signup::{self, SignupError, SignupInput};
use weldsuite_catalogs::entity_events::BOUND_SUBSCRIPTION_SUBSCRIBED;
use weldsuite_db::orm;
use weldsuite_events::publish_entity_event;
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_schema::master::bound_publishable_keys as key_rows;

use super::{client_ip, hv, limited, open_tenant, system_context, user_agent};
use crate::keys::normalize_origin;
use crate::{BoundState, Refusal, validate};

const MAX_BODY: usize = 16 * 1024;
const PER_IP_PER_MINUTE: i64 = 10;
const PER_WORKSPACE_PER_MINUTE: i64 = 300;

/// What the form sends.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct SubscribeBody {
    pub(super) key: String,
    pub(super) email: String,
    pub(super) first_name: Option<String>,
    pub(super) last_name: Option<String>,
    pub(super) topic_ids: Vec<String>,
    pub(super) consent_text: Option<String>,
    /// The honeypot: a person leaves it empty, a bot fills it.
    pub(super) website: Option<String>,
}

pub(super) fn read_body(
    issues: &mut Issues,
    fields: &serde_json::Map<String, Value>,
) -> SubscribeBody {
    let optional = |issues: &mut Issues, key: &str, max: usize| {
        issues
            .text_with(
                fields,
                key,
                Presence::Nullish,
                Text::trimmed(None, Some(max)),
            )
            .into_option()
            .filter(|text| !text.is_empty())
    };
    SubscribeBody {
        key: issues
            .text(fields, "key", Presence::Required, Some(1), Some(64))
            .into_option()
            .unwrap_or_default(),
        email: issues
            .text_with(
                fields,
                "email",
                Presence::Required,
                Text::trimmed(Some(3), Some(320)),
            )
            .into_option()
            .unwrap_or_default(),
        first_name: optional(issues, "firstName", 100),
        last_name: optional(issues, "lastName", 100),
        topic_ids: issues
            .list(
                fields,
                "topicIds",
                Presence::Nullish,
                None,
                Some(50),
                |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(30))),
            )
            .into_option()
            .unwrap_or_default(),
        consent_text: optional(issues, "consentText", 2000),
        website: issues
            .text_with(
                fields,
                "website",
                Presence::Nullish,
                Text::length(None, Some(2000)),
            )
            .into_option(),
    }
}

/// A filled honeypot field means a bot.
pub(super) fn is_honeypot(website: Option<&str>) -> bool {
    website.is_some_and(|text| !text.trim().is_empty())
}

/// Whether `origin` may use a key with these allowed origins. A key without
/// any allows every origin (and server-side calls without an `Origin`).
pub(super) fn origin_allowed(allowed: Option<&Value>, origin: Option<&str>) -> bool {
    let list: Vec<&str> = allowed
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    if list.is_empty() {
        return true;
    }
    let Some(origin) = origin.and_then(normalize_origin) else {
        return false;
    };
    list.iter()
        .any(|allowed| normalize_origin(allowed).as_deref() == Some(origin.as_str()))
}

/// The topics a signup is for: the form's, each of which the key must carry;
/// none asked for means all of the key's.
pub(super) fn topics_for(key_topics: &Value, requested: &[String]) -> Option<Vec<String>> {
    let allowed: Vec<String> = key_topics
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if requested.is_empty() {
        return (!allowed.is_empty()).then_some(allowed);
    }
    requested
        .iter()
        .all(|topic| allowed.contains(topic))
        .then(|| requested.to_vec())
}

/// `Access-Control-Allow-Origin` for a response: the origin itself, `*` when
/// the key has no origin list.
fn with_cors(mut response: Response, origin: Option<&str>, any: bool) -> Response {
    let value = if any {
        Some(HeaderValue::from_static("*"))
    } else {
        origin.map(hv)
    };
    if let Some(value) = value {
        response
            .headers_mut()
            .insert(ACCESS_CONTROL_ALLOW_ORIGIN, value);
    }
    response
        .headers_mut()
        .insert(VARY, HeaderValue::from_static("Origin"));
    response
}

/// `OPTIONS /subscribe`: the preflight. No key to check yet, so any origin
/// may ask; the POST is checked against its key.
pub(super) async fn preflight(headers: HeaderMap) -> Response {
    let origin = headers.get(ORIGIN).and_then(|v| v.to_str().ok());
    let response = (
        StatusCode::NO_CONTENT,
        [
            (
                ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("POST, OPTIONS"),
            ),
            (
                ACCESS_CONTROL_ALLOW_HEADERS,
                HeaderValue::from_static("content-type"),
            ),
            (ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("600")),
        ],
    )
        .into_response();
    with_cors(response, origin, false)
}

fn pending() -> Response {
    (
        StatusCode::ACCEPTED,
        Json(json!({ "data": { "status": "pending" } })),
    )
        .into_response()
}

pub(super) async fn subscribe(
    State(state): State<BoundState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let origin = headers
        .get(ORIGIN)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    match run(&state, &headers, &body, origin.as_deref()).await {
        Ok((response, any)) => with_cors(response, origin.as_deref(), any),
        // Before the key is known, answer the asking origin so the page can
        // read the error.
        Err(refusal) => with_cors(refusal.respond(), origin.as_deref(), false),
    }
}

async fn run(
    state: &BoundState,
    headers: &HeaderMap,
    body: &Bytes,
    origin: Option<&str>,
) -> Result<(Response, bool), Refusal> {
    if body.len() > MAX_BODY {
        return Err(ApiError::bad_request("The request is too large").into());
    }
    let ip = client_ip(headers, state.trusted_proxies);
    if let Some(refused) = limited(
        state,
        &format!("subscribe:ip:{}", ip.as_deref().unwrap_or("unknown")),
        PER_IP_PER_MINUTE,
        60,
    )
    .await
    {
        return Ok((refused, false));
    }
    let input = validate(headers, body, read_body)?;
    // A bot filled the hidden field: look like success, do nothing.
    if is_honeypot(input.website.as_deref()) {
        return Ok((pending(), false));
    }
    let master = state.master.as_ref().ok_or_else(|| {
        Refusal::from(ApiError::unavailable(
            "Signups are not available on this server",
        ))
    })?;
    let key = key_rows::Entity::find()
        .filter(key_rows::Column::Key.eq(&input.key))
        .filter(key_rows::Column::RevokedAt.is_null())
        .one(&orm(master))
        .await?
        .ok_or_else(super::missing)?;
    let any_origin = key
        .allowed_origins
        .as_ref()
        .and_then(Value::as_array)
        .is_none_or(Vec::is_empty);
    if !origin_allowed(key.allowed_origins.as_ref(), origin) {
        return Err(ApiError::forbidden()
            .with_message("This form is not allowed on this site")
            .into());
    }
    if let Some(refused) = limited(
        state,
        &format!("subscribe:ws:{}", key.workspace_id),
        PER_WORKSPACE_PER_MINUTE,
        60,
    )
    .await
    {
        return Ok((refused, any_origin));
    }
    let topics = topics_for(&key.topic_ids, &input.topic_ids).ok_or_else(|| {
        Refusal::from(ApiError::bad_request(
            "This form cannot subscribe to those topics",
        ))
    })?;
    let tenant = open_tenant(state, &key.workspace_id).await?;
    if tenant.read_only_reason().is_some() {
        return Err(ApiError::unavailable("Signups are not available right now").into());
    }
    let evidence = Evidence {
        source: Source::Form,
        source_id: Some(key.id.clone()),
        consent_text: input.consent_text.clone(),
        ip,
        user_agent: user_agent(headers),
        actor: Actor::Contact,
        note: None,
    };
    let result = signup::signup(
        &tenant.db,
        &state.env,
        &tenant.workspace_id,
        SignupInput {
            email: &input.email,
            first_name: input.first_name.as_deref(),
            last_name: input.last_name.as_deref(),
            topic_ids: &topics,
            double_opt_in: true,
            evidence: &evidence,
        },
    )
    .await;
    match result {
        Ok(result) => {
            let context = system_context(&tenant);
            for row in &result.subscribed {
                publish_entity_event(
                    &state.events,
                    &context,
                    BOUND_SUBSCRIPTION_SUBSCRIBED,
                    &row.id,
                    &consent::subscription_event_data(row),
                );
            }
        }
        Err(SignupError::Invalid(message)) => {
            return Err(ApiError::bad_request(message).into());
        }
        Err(SignupError::Db(error)) => return Err(Refusal::Database(error)),
    }
    Ok((pending(), any_origin))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn a_key_without_origins_allows_any() {
        assert!(origin_allowed(None, Some("https://a.example")));
        assert!(origin_allowed(None, None));
        assert!(origin_allowed(Some(&json!([])), Some("https://a.example")));
        assert!(origin_allowed(Some(&Value::Null), None));
    }

    #[test]
    fn a_key_with_origins_allows_only_those() {
        let allowed = json!(["https://shop.example", "http://localhost:3000"]);
        assert!(origin_allowed(Some(&allowed), Some("https://shop.example")));
        assert!(origin_allowed(Some(&allowed), Some("https://SHOP.example")));
        assert!(origin_allowed(
            Some(&allowed),
            Some("http://localhost:3000")
        ));
        assert!(!origin_allowed(
            Some(&allowed),
            Some("https://evil.example")
        ));
        assert!(!origin_allowed(
            Some(&allowed),
            Some("https://shop.example.evil.example")
        ));
        assert!(!origin_allowed(Some(&allowed), Some("http://shop.example")));
        assert!(!origin_allowed(Some(&allowed), None));
    }

    #[test]
    fn the_honeypot_must_stay_empty() {
        assert!(!is_honeypot(None));
        assert!(!is_honeypot(Some("")));
        assert!(!is_honeypot(Some("   ")));
        assert!(is_honeypot(Some("https://spam.example")));
    }

    #[test]
    fn topics_must_be_the_keys() {
        let key = json!(["btop_a", "btop_b"]);
        assert_eq!(
            topics_for(&key, &[]),
            Some(vec!["btop_a".to_owned(), "btop_b".to_owned()])
        );
        assert_eq!(
            topics_for(&key, &["btop_b".to_owned()]),
            Some(vec!["btop_b".to_owned()])
        );
        assert_eq!(topics_for(&key, &["btop_c".to_owned()]), None);
        assert_eq!(topics_for(&json!([]), &[]), None);
    }

    #[test]
    fn the_body_is_read_and_checked() {
        let read = |value: Value| {
            let mut issues = Issues::default();
            let object = value.as_object().unwrap().clone();
            let body = read_body(&mut issues, &object);
            (body, issues.finish().is_ok())
        };
        let (body, ok) = read(json!({
            "key": "bpk_x", "email": " Jane@Example.com ", "firstName": "Jane",
            "topicIds": ["btop_a"], "consentText": "I agree", "website": ""
        }));
        assert!(ok);
        assert_eq!(body.email, "Jane@Example.com");
        assert_eq!(body.first_name.as_deref(), Some("Jane"));
        assert_eq!(body.topic_ids, vec!["btop_a"]);
        assert!(!is_honeypot(body.website.as_deref()));
        assert!(!read(json!({"email": "a@b.co"})).1);
        assert!(!read(json!({"key": "k"})).1);
    }
}
