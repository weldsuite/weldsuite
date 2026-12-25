//! Bot checks behind one port (`services/bot-check.ts`, ADR FORMS-005):
//! Cloudflare Turnstile on Global, ALTCHA (self-hosted proof of work, no
//! third party) on Kubernetes, or none.
//!
//! ALTCHA itself is `weldsuite_core_domain::altcha`.

use serde_json::Value;
use weldsuite_core_domain::altcha;
use weldsuite_ports::HttpRequest;

use crate::common::{Env, FormsResult, Svc};

pub(crate) const ALTCHA_MAX_NUMBER: u32 = 50_000;
const TURNSTILE_VERIFY_URL: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/// `botCheckProvider(env)`: `turnstile`, `altcha` or `none` (the default).
pub(crate) fn provider(env: &Env) -> &'static str {
    match env
        .get("BOT_CHECK_PROVIDER")
        .unwrap_or_else(|| "none".to_owned())
        .to_lowercase()
        .as_str()
    {
        "turnstile" => "turnstile",
        "altcha" => "altcha",
        _ => "none",
    }
}

/// `createAltchaChallenge(env, now)`: `None` without `ALTCHA_HMAC_KEY`.
pub(crate) fn create_altcha_challenge(env: &Env, now_ms: i64) -> Option<altcha::Challenge> {
    let key = env.non_empty("ALTCHA_HMAC_KEY")?;
    Some(altcha::create(&key, ALTCHA_MAX_NUMBER, now_ms))
}

/// `verifyAltcha(env, token, now)`.
pub(crate) async fn verify_altcha(svc: &Svc, token: &str, now_ms: i64) -> FormsResult<bool> {
    let Some(key) = svc.env.non_empty("ALTCHA_HMAC_KEY") else {
        return Ok(false);
    };
    Ok(altcha::verify(svc.cache.as_ref(), "forms", &key, token, now_ms).await?)
}

/// `verifyTurnstile(env, token, ip)`: Cloudflare's siteverify.
pub(crate) async fn verify_turnstile(svc: &Svc, token: &str, ip: Option<&str>) -> bool {
    let Some(secret) = svc.env.non_empty("TURNSTILE_SECRET_KEY") else {
        return false;
    };
    let Some(http) = svc.http.as_ref() else {
        tracing::error!("forms: no outbound HTTP for Turnstile's siteverify");
        return false;
    };
    // Built in a block: the serializer holds a `&dyn Fn`, which is not `Send`.
    let body = {
        let mut body = form_urlencoded::Serializer::new(String::new());
        body.append_pair("secret", &secret);
        body.append_pair("response", token);
        if let Some(ip) = ip {
            body.append_pair("remoteip", ip);
        }
        body.finish()
    };
    let request = HttpRequest {
        method: "POST".to_owned(),
        url: TURNSTILE_VERIFY_URL.to_owned(),
        headers: vec![(
            "content-type".to_owned(),
            "application/x-www-form-urlencoded;charset=UTF-8".to_owned(),
        )],
        body: Some(body.into_bytes()),
    };
    match http.send(request).await {
        Ok(response) if response.ok() => response.json()["success"] == Value::Bool(true),
        Ok(_) => false,
        Err(error) => {
            tracing::error!(%error, "forms: turnstile verification failed");
            false
        }
    }
}

/// `passesBotCheck(env, token, ip)`: always true for `none`.
pub(crate) async fn passes(
    svc: &Svc,
    token: Option<&str>,
    ip: Option<&str>,
    now_ms: i64,
) -> FormsResult<bool> {
    let provider = provider(&svc.env);
    if provider == "none" {
        return Ok(true);
    }
    let Some(token) = token.filter(|token| !token.is_empty()) else {
        return Ok(false);
    };
    if provider == "turnstile" {
        Ok(verify_turnstile(svc, token, ip).await)
    } else {
        verify_altcha(svc, token, now_ms).await
    }
}
