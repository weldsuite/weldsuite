//! GitHub App auth (`@weldsuite/connect-domain/github/app-auth`): the app
//! JWT (RS256, `iss` = the App id, nine minutes) and installation tokens,
//! cached while they have more than five minutes left. Every call goes
//! through the outbound HTTP port.
//!
//! One implementation for every module that acts as the WeldSuite GitHub
//! App: WeldConnect (connect-api, the `github.*` workflow actions) and
//! WeldMerge (merge-api), as the TypeScript workers share the package.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock, PoisonError};

use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde_json::{Value, json};
use weldsuite_ports::{HttpRequest, OutboundHttp};

/// The GitHub App's id and private key (PEM, PKCS#1 or PKCS#8, or a bare
/// base64 body).
#[derive(Clone)]
pub struct AppCredentials {
    pub app_id: String,
    pub private_key: String,
}

impl std::fmt::Debug for AppCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppCredentials")
            .field("app_id", &self.app_id)
            .finish_non_exhaustive()
    }
}

fn now_secs() -> i64 {
    time::OffsetDateTime::now_utc().unix_timestamp()
}

/// The key, whatever armor it was stored with.
fn encoding_key(pem: &str) -> Result<EncodingKey, String> {
    let body: String = pem
        .lines()
        .filter(|line| !line.trim_start().starts_with("-----"))
        .flat_map(str::chars)
        .filter(|c| !c.is_whitespace())
        .collect();
    let wrap = |label: &str| {
        let lines: Vec<String> = body
            .as_bytes()
            .chunks(64)
            .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
            .collect();
        format!(
            "-----BEGIN {label}-----\n{}\n-----END {label}-----\n",
            lines.join("\n")
        )
    };
    EncodingKey::from_rsa_pem(wrap("PRIVATE KEY").as_bytes())
        .or_else(|pkcs8| {
            EncodingKey::from_rsa_pem(wrap("RSA PRIVATE KEY").as_bytes()).map_err(|pkcs1| {
                format!(
                    "Failed to import GitHub App private key (tried PKCS#8 and PKCS#1→PKCS#8). pkcs8: {pkcs8}; pkcs1: {pkcs1}"
                )
            })
        })
}

/// `mintGithubAppJwt(appId, privateKeyPem)`.
///
/// # Errors
///
/// The key does not import, or the token does not sign.
pub fn app_jwt(creds: &AppCredentials) -> Result<String, String> {
    let key = encoding_key(&creds.private_key)?;
    let now = now_secs();
    let claims = json!({ "iat": now - 60, "exp": now + 540, "iss": creds.app_id });
    jsonwebtoken::encode(&Header::new(Algorithm::RS256), &claims, &key)
        .map_err(|error| error.to_string())
}

/// Tokens by App and installation: the token and when it expires (seconds).
type TokenCache = Mutex<HashMap<(String, i64), (String, i64)>>;

fn token_cache() -> &'static TokenCache {
    static CACHE: OnceLock<TokenCache> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// `Date.parse(text)` in whole milliseconds, for an ISO time GitHub sends.
fn parse_ms(text: &str) -> Option<i64> {
    let iso = weldsuite_db::js_timestamp(text)?;
    let at =
        time::OffsetDateTime::parse(&iso, &time::format_description::well_known::Rfc3339).ok()?;
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).ok()
}

/// `getGithubInstallationToken(appId, privateKey, installationId)`. `cache`
/// off reads and writes no cached token (conformance runs, which start each
/// test file empty on the TypeScript side).
///
/// # Errors
///
/// The key does not import, the id is not a positive safe integer, GitHub
/// cannot be reached or refuses the exchange; the text is the worker's error.
pub async fn installation_token(
    http: &OutboundHttp,
    creds: &AppCredentials,
    installation_id: i64,
    cache: bool,
) -> Result<String, String> {
    installation_token_as(http, creds, installation_id, cache, "WeldSuite-WeldConnect").await
}

/// [`installation_token`] sent as `agent` (connect-api's own
/// `services/github/auth.ts` says `WeldSuite-Core-API`).
///
/// # Errors
///
/// As [`installation_token`].
pub async fn installation_token_as(
    http: &OutboundHttp,
    creds: &AppCredentials,
    installation_id: i64,
    cache: bool,
    agent: &str,
) -> Result<String, String> {
    let key = (creds.app_id.clone(), installation_id);
    if cache {
        let cached = token_cache()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&key)
            .cloned();
        if let Some((token, expires_at)) = cached
            && expires_at - now_secs() > 300
        {
            return Ok(token);
        }
    }
    let jwt = app_jwt(creds)?;
    if installation_id <= 0 || installation_id > 9_007_199_254_740_991 {
        return Err(format!("Invalid GitHub installation id: {installation_id}"));
    }
    let response = http
        .send(
            HttpRequest::empty(
                "POST",
                format!("https://api.github.com/app/installations/{installation_id}/access_tokens"),
            )
            .header("Authorization", format!("Bearer {jwt}"))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", agent),
        )
        .await
        .map_err(|error| error.to_string())?;
    if !response.ok() {
        return Err(format!(
            "GitHub installation token exchange failed ({}): {}",
            response.status,
            response.text()
        ));
    }
    let body: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    let token = body["token"].as_str().unwrap_or_default().to_owned();
    if cache {
        let expires_at = body["expires_at"]
            .as_str()
            .and_then(parse_ms)
            .map_or(0, |ms| ms / 1000);
        token_cache()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(key, (token.clone(), expires_at));
    }
    Ok(token)
}

/// A token cut down to some repositories and permissions
/// ([`scoped_installation_token`]).
#[derive(Clone, PartialEq, Eq)]
pub struct ScopedToken {
    pub token: String,
    /// GitHub's `expires_at` (an hour after the mint), as it sent it.
    pub expires_at: Option<String>,
}

impl std::fmt::Debug for ScopedToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ScopedToken")
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

/// An installation token limited to `repository_ids` and `permissions`
/// (`POST /app/installations/{id}/access_tokens` with
/// `{"repository_ids": …, "permissions": …}`), for a caller that hands the
/// token to something less trusted than the server, or just wants the least
/// it needs (WeldMerge's snapshot download: one repository, `contents: read`).
///
/// Never reads or writes the process's token cache: that holds the full
/// installation token under `(app id, installation id)`, and a cut-down token
/// must not be served to a caller that expects the full one, nor the other
/// way round. Each call mints a token.
///
/// # Errors
///
/// The key does not import, the id is not a positive safe integer, GitHub
/// cannot be reached or refuses the exchange; the text is the worker's error.
pub async fn scoped_installation_token(
    http: &OutboundHttp,
    creds: &AppCredentials,
    installation_id: i64,
    repository_ids: &[i64],
    permissions: &Value,
    agent: &str,
) -> Result<ScopedToken, String> {
    let jwt = app_jwt(creds)?;
    if installation_id <= 0 || installation_id > 9_007_199_254_740_991 {
        return Err(format!("Invalid GitHub installation id: {installation_id}"));
    }
    let response = http
        .send(
            HttpRequest::json(
                "POST",
                format!("https://api.github.com/app/installations/{installation_id}/access_tokens"),
                &json!({ "repository_ids": repository_ids, "permissions": permissions }),
            )
            .header("Authorization", format!("Bearer {jwt}"))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", agent),
        )
        .await
        .map_err(|error| error.to_string())?;
    if !response.ok() {
        return Err(format!(
            "GitHub installation token exchange failed ({}): {}",
            response.status,
            response.text()
        ));
    }
    let body: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    let token = body["token"].as_str().unwrap_or_default().to_owned();
    if token.is_empty() {
        return Err("GitHub installation token exchange returned no token".to_owned());
    }
    Ok(ScopedToken {
        token,
        expires_at: body["expires_at"].as_str().map(str::to_owned),
    })
}

/// `GithubInstallationMeta`: an installation's account and App slug.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallationMeta {
    pub id: Value,
    pub app_slug: String,
    /// `User` or `Organization`.
    pub account_type: &'static str,
    pub account_login: String,
    pub repository_selection: String,
}

/// `fetchGithubInstallationMeta(appId, privateKey, installationId)`: the
/// installation's account and App slug, read with the App JWT. Shared by
/// every install flow that records an installation (WeldConnect's callback
/// and WeldMerge's setup route).
///
/// # Errors
///
/// The key does not import, the id is not a positive safe integer, GitHub
/// cannot be reached or refuses; the text is the worker's error.
pub async fn fetch_installation_meta(
    http: &OutboundHttp,
    creds: &AppCredentials,
    installation_id: i64,
) -> Result<InstallationMeta, String> {
    let jwt = app_jwt(creds)?;
    if installation_id <= 0 || installation_id > 9_007_199_254_740_991 {
        return Err(format!("Invalid GitHub installation id: {installation_id}"));
    }
    let response = http
        .send(
            HttpRequest::empty(
                "GET",
                format!("https://api.github.com/app/installations/{installation_id}"),
            )
            .header("Authorization", format!("Bearer {jwt}"))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "WeldSuite-WeldConnect"),
        )
        .await
        .map_err(|error| error.to_string())?;
    if !response.ok() {
        return Err(format!(
            "Failed to fetch installation metadata ({}): {}",
            response.status,
            response.text()
        ));
    }
    let data: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let account = &data["account"];
    Ok(InstallationMeta {
        id: data["id"].clone(),
        app_slug: text(&data["app_slug"]),
        account_type: if account["type"] == "Organization" {
            "Organization"
        } else {
            "User"
        },
        account_login: text(&account["login"]),
        repository_selection: text(&data["repository_selection"]),
    })
}

/// The permissions an installation has granted the App
/// (`GET /app/installations/{id}`, read with the App JWT): the `permissions`
/// object, e.g. `{"checks": "write", "contents": "read"}`. An installation
/// that hasn't approved a permission the App added later lacks it.
///
/// # Errors
///
/// The key does not import, the id is not a positive safe integer, GitHub
/// cannot be reached or refuses; the text is the worker's error.
pub async fn fetch_installation_permissions(
    http: &OutboundHttp,
    creds: &AppCredentials,
    installation_id: i64,
) -> Result<Value, String> {
    let jwt = app_jwt(creds)?;
    if installation_id <= 0 || installation_id > 9_007_199_254_740_991 {
        return Err(format!("Invalid GitHub installation id: {installation_id}"));
    }
    let response = http
        .send(
            HttpRequest::empty(
                "GET",
                format!("https://api.github.com/app/installations/{installation_id}"),
            )
            .header("Authorization", format!("Bearer {jwt}"))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "WeldSuite-WeldMerge"),
        )
        .await
        .map_err(|error| error.to_string())?;
    if !response.ok() {
        return Err(format!(
            "Failed to fetch installation permissions ({}): {}",
            response.status,
            response.text()
        ));
    }
    let data: Value = serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
    Ok(data["permissions"].clone())
}

/// GitHub's REST headers with a bearer token (connect-api's
/// `services/github/auth.ts`).
pub fn github_get(url: String, token: &str, agent: &str) -> HttpRequest {
    HttpRequest::empty("GET", url)
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", agent)
}

/// `listAvailableRepos(installationToken)`: every repository the
/// installation can reach, 100 a page.
///
/// # Errors
///
/// GitHub cannot be reached, refuses or answers something that is not
/// JSON; the text is the worker's error.
pub async fn list_available_repos(http: &OutboundHttp, token: &str) -> Result<Vec<Value>, String> {
    let mut repos = Vec::new();
    let mut page = 1;
    loop {
        let response = http
            .send(github_get(
                format!(
                    "https://api.github.com/installation/repositories?per_page=100&page={page}"
                ),
                token,
                "WeldSuite-Core-API",
            ))
            .await
            .map_err(|error| error.to_string())?;
        if !response.ok() {
            return Err(format!(
                "Failed to list installation repositories ({}): {}",
                response.status,
                response.text()
            ));
        }
        let data: Value =
            serde_json::from_slice(&response.body).map_err(|error| error.to_string())?;
        let page_repos = data["repositories"].as_array().cloned().unwrap_or_default();
        for r in &page_repos {
            repos.push(json!({
                "id": r["id"],
                "fullName": r["full_name"],
                "defaultBranch": r["default_branch"],
                "private": r["private"],
            }));
        }
        let total = data["total_count"].as_f64().unwrap_or(f64::NAN);
        #[allow(clippy::cast_precision_loss)]
        if repos.len() as f64 >= total || page_repos.len() < 100 {
            break;
        }
        page += 1;
    }
    Ok(repos)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn github_times_read_as_milliseconds() {
        assert_eq!(parse_ms("1970-01-01T00:00:01Z"), Some(1000));
        assert_eq!(parse_ms("not a date"), None);
    }

    #[test]
    fn a_key_that_is_not_one_refuses_to_sign() {
        let creds = AppCredentials {
            app_id: "1".to_owned(),
            private_key: "test-key".to_owned(),
        };
        assert!(
            app_jwt(&creds)
                .unwrap_err()
                .starts_with("Failed to import GitHub App private key")
        );
    }
}
