//! API error messages in the caller's language.
//!
//! Handlers write `ApiError::bad_request("Slug is already taken")` in
//! English. [`localize_errors`] sits around the router and, for a request
//! whose `Accept-Language` names another supported language, rewrites
//! `error.message` of a JSON error response using the language's catalog
//! (`rust/catalogs/i18n/errors.<locale>.json`), keyed by the English message
//! as a gettext msgid. `code` and `details` are never touched, so clients
//! keep branching on the code.
//!
//! A message with values in it (`format!("Slug '{slug}' is taken")`) is a
//! pattern in the catalog (`Slug '{0}' is taken`): the response's text is
//! matched against it and the captured values go into the translation, each
//! one translated too when it is a msgid itself (the entity of
//! `ApiError::not_found("Ad account", id)`). A message the catalog does not
//! know is left in English.
//!
//! `scripts/rust-i18n.ts` extracts the msgids from the Rust sources and
//! fails CI when one has no translation.

use std::collections::HashMap;
use std::sync::LazyLock;

use axum::body::{Body, HttpBody as _, to_bytes};
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::Response;
use http::header::{ACCEPT_LANGUAGE, CONTENT_LENGTH, CONTENT_TYPE, VARY};
use http::{HeaderValue, StatusCode};
use serde_json::Value;

use crate::{ERRORS, Locale};

/// The largest error body that is looked at; a bigger one is passed through.
const MAX_BODY: usize = 256 * 1024;

/// Paths whose error messages are localized: the platform's API and the
/// public pages' endpoints. The public API (`/v1`), MCP and the storefront
/// API are called by programs and keep English.
const LOCALIZED_PREFIXES: [&str; 2] = ["/api/", "/public/"];

/// One catalog entry that carries values: literal parts around `{n}` holes.
struct Pattern {
    /// The text before the first hole, between holes, and after the last.
    literals: Vec<String>,
    /// Which capture goes where in the translation: `{0}`, `{1}`, ...
    translation: String,
    /// Length of all literals: the longer, the more specific.
    weight: usize,
}

struct Catalog {
    exact: HashMap<String, String>,
    patterns: Vec<Pattern>,
}

fn is_hole(text: &str) -> Option<usize> {
    let inner = text.strip_prefix('{')?.strip_suffix('}')?;
    (!inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit())).then_some(inner.len())
}

/// `Slug '{0}' is {1}` as its literals: `Slug '`, `' is ` and an empty
/// one. `None` when it has no `{n}` hole.
fn split_pattern(msgid: &str) -> Option<Vec<String>> {
    let mut literals = vec![String::new()];
    let mut holes = 0;
    let mut rest = msgid;
    while let Some(open) = rest.find('{') {
        let tail = &rest[open..];
        let Some(close) = tail.find('}') else { break };
        if is_hole(&tail[..=close]).is_some() {
            literals.last_mut()?.push_str(&rest[..open]);
            literals.push(String::new());
            holes += 1;
            rest = &tail[close + 1..];
        } else {
            literals.last_mut()?.push_str(&rest[..=open]);
            rest = &rest[open + 1..];
        }
    }
    literals.last_mut()?.push_str(rest);
    (holes > 0).then_some(literals)
}

fn build(raw: &HashMap<String, String>) -> Catalog {
    let mut exact = HashMap::new();
    let mut patterns = Vec::new();
    for (msgid, translation) in raw {
        if translation.is_empty() {
            continue;
        }
        match split_pattern(msgid) {
            Some(literals) => {
                let weight = literals.iter().map(String::len).sum();
                patterns.push(Pattern {
                    literals,
                    translation: translation.clone(),
                    weight,
                });
            }
            None => {
                exact.insert(msgid.clone(), translation.clone());
            }
        }
    }
    // The most specific first; the text breaks ties so the order is stable.
    patterns.sort_by(|a, b| {
        b.weight
            .cmp(&a.weight)
            .then_with(|| a.literals.cmp(&b.literals))
    });
    Catalog { exact, patterns }
}

static CATALOGS: LazyLock<HashMap<&'static str, Catalog>> = LazyLock::new(|| {
    ERRORS
        .iter()
        .map(|(locale, raw)| (*locale, build(raw)))
        .collect()
});

impl Pattern {
    /// The values `message` carries, when it is this pattern's text.
    fn capture<'m>(&self, message: &'m str) -> Option<Vec<&'m str>> {
        let first = self.literals.first()?;
        let last = self.literals.last()?;
        if message.len() < first.len() + last.len() {
            return None;
        }
        let rest = message.strip_prefix(first.as_str())?;
        let body_end = rest.len().checked_sub(last.len())?;
        if !rest.ends_with(last.as_str()) {
            return None;
        }
        // Work inside the part between the first and the last literal.
        let mut middle = &rest[..body_end];
        let inner = &self.literals[1..self.literals.len() - 1];
        let mut captures = Vec::with_capacity(inner.len() + 1);
        for literal in inner {
            if literal.is_empty() {
                return None;
            }
            // A value is at least one character: look for the literal after it.
            let skip = middle.chars().next()?.len_utf8();
            let at = middle[skip..].find(literal.as_str())? + skip;
            captures.push(&middle[..at]);
            middle = &middle[at + literal.len()..];
        }
        if middle.is_empty() {
            return None;
        }
        captures.push(middle);
        Some(captures)
    }
}

impl Catalog {
    fn translate(&self, message: &str) -> Option<String> {
        if let Some(text) = self.exact.get(message) {
            return Some(text.clone());
        }
        for pattern in &self.patterns {
            let Some(captures) = pattern.capture(message) else {
                continue;
            };
            let translated: Vec<&str> = captures
                .iter()
                .map(|value| self.exact.get(*value).map_or(*value, String::as_str))
                .collect();
            let mut out = String::with_capacity(pattern.translation.len() + message.len());
            let mut rest = pattern.translation.as_str();
            while let Some(open) = rest.find('{') {
                out.push_str(&rest[..open]);
                let tail = &rest[open..];
                let hole = tail.find('}').map(|close| &tail[..=close]);
                if let Some(h) = hole.filter(|h| is_hole(h).is_some()) {
                    let index: usize = h[1..h.len() - 1].parse().ok()?;
                    out.push_str(translated.get(index)?);
                    rest = &tail[h.len()..];
                } else {
                    out.push('{');
                    rest = &tail[1..];
                }
            }
            out.push_str(rest);
            return Some(out);
        }
        None
    }
}

/// `message` in `locale`, or `None` when the language has no translation of
/// it (and for English, which is the source).
#[must_use]
pub fn translate(locale: Locale, message: &str) -> Option<String> {
    if locale.is_default() {
        return None;
    }
    CATALOGS.get(locale.as_str())?.translate(message)
}

/// Middleware: `axum::middleware::from_fn(localize_errors)`.
///
/// Rewrites `error.message` of an error response (status 400 and up, JSON
/// body `{ "error": { "message": ".." } }`) for a request on a localized path
/// whose `Accept-Language` prefers a supported language other than English.
/// Everything else passes through untouched, body and all.
pub async fn localize_errors(request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let localized = LOCALIZED_PREFIXES
        .iter()
        .any(|prefix| path.starts_with(prefix));
    let locale = request
        .headers()
        .get(ACCEPT_LANGUAGE)
        .filter(|_| localized)
        .and_then(|value| value.to_str().ok())
        .and_then(Locale::from_accept_language)
        .filter(|locale| !locale.is_default());
    let response = next.run(request).await;
    if !localized || response.status().as_u16() < StatusCode::BAD_REQUEST.as_u16() {
        return response;
    }
    let mut response = match locale {
        Some(locale) => localize_response(locale, response).await,
        None => response,
    };
    // English or not, the message depends on the header: no cache may hand
    // one language's error to a request for another.
    response
        .headers_mut()
        .append(VARY, HeaderValue::from_static("accept-language"));
    response
}

async fn localize_response(locale: Locale, response: Response) -> Response {
    let is_json = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("application/json"));
    // An error that may not fit in `MAX_BODY` (large `details`, or a body
    // of unknown length) passes through untouched, in English: reading it
    // would cut it off.
    let fits = response
        .body()
        .size_hint()
        .upper()
        .and_then(|upper| usize::try_from(upper).ok())
        .is_some_and(|upper| upper <= MAX_BODY);
    if !is_json || !fits {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_BODY).await else {
        // A broken body: it is gone, so say so rather than claim its length.
        parts.headers.remove(CONTENT_LENGTH);
        return Response::from_parts(parts, Body::empty());
    };
    let translated = serde_json::from_slice::<Value>(&bytes)
        .ok()
        .and_then(|mut json| {
            let message = json.get("error")?.get("message")?.as_str()?;
            let text = translate(locale, message)?;
            *json.get_mut("error")?.get_mut("message")? = Value::String(text);
            serde_json::to_vec(&json).ok()
        });
    match translated {
        Some(body) => {
            parts.headers.remove(CONTENT_LENGTH);
            Response::from_parts(parts, Body::from(body))
        }
        None => Response::from_parts(parts, Body::from(bytes)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog(entries: &[(&str, &str)]) -> Catalog {
        build(
            &entries
                .iter()
                .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
                .collect(),
        )
    }

    #[test]
    fn exact_messages_translate() {
        let catalog = catalog(&[("Forbidden", "Geen toegang")]);
        assert_eq!(
            catalog.translate("Forbidden").as_deref(),
            Some("Geen toegang")
        );
        assert_eq!(catalog.translate("Unknown"), None);
    }

    #[test]
    fn patterns_carry_their_values() {
        let catalog = catalog(&[
            ("Slug '{0}' is already taken", "Slug '{0}' is al in gebruik"),
            ("{0} not found", "{0} niet gevonden"),
            (
                "{0} with ID '{1}' not found",
                "{0} met ID '{1}' niet gevonden",
            ),
            ("Ad account", "Advertentieaccount"),
        ]);
        assert_eq!(
            catalog.translate("Slug 'acme' is already taken").as_deref(),
            Some("Slug 'acme' is al in gebruik")
        );
        // The entity is a msgid too; the id is not.
        assert_eq!(
            catalog
                .translate("Ad account with ID 'ad_1' not found")
                .as_deref(),
            Some("Advertentieaccount met ID 'ad_1' niet gevonden")
        );
        assert_eq!(
            catalog.translate("Ad account not found").as_deref(),
            Some("Advertentieaccount niet gevonden")
        );
        assert_eq!(catalog.translate("Something else").as_deref(), None);
    }

    #[test]
    fn translations_may_reorder_values() {
        let catalog = catalog(&[("{0} of {1}", "{1} van {0}")]);
        assert_eq!(catalog.translate("3 of 5").as_deref(), Some("5 van 3"));
    }

    #[test]
    fn a_value_is_never_empty() {
        let catalog = catalog(&[("{0} not found", "{0} niet gevonden")]);
        assert_eq!(
            catalog.translate("x not found"),
            Some("x niet gevonden".to_owned())
        );
        // Nothing where {0} goes: not this pattern, the message stays English.
        assert_eq!(catalog.translate(" not found"), None);
        assert_eq!(catalog.translate("not found"), None);
    }

    #[test]
    fn the_more_specific_pattern_wins() {
        let catalog = catalog(&[
            ("{0} not found", "{0} niet gevonden"),
            (
                "{0} with ID '{1}' not found",
                "{0} met ID '{1}' niet gevonden",
            ),
        ]);
        assert_eq!(
            catalog.translate("Deal with ID 'd1' not found").as_deref(),
            Some("Deal met ID 'd1' niet gevonden")
        );
    }

    #[test]
    fn braces_that_are_not_holes_stay_literal() {
        assert_eq!(
            split_pattern("Use {braces} or {0}"),
            Some(vec!["Use {braces} or ".to_owned(), String::new()])
        );
        assert_eq!(split_pattern("No holes"), None);
    }

    /// The layer on a router: what the platform sees.
    mod layer {
        use axum::Router;
        use axum::body::Body;
        use axum::response::Response;
        use axum::routing::get;
        use http::{Request, StatusCode};
        use http_body_util::BodyExt;
        use serde_json::{Value, json};
        use tower::ServiceExt;

        use super::super::localize_errors;

        fn json_response(status: StatusCode, body: &Value) -> Response {
            Response::builder()
                .status(status)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .expect("a valid response")
        }

        fn app() -> Router {
            let missing = || async {
                json_response(
                    StatusCode::NOT_FOUND,
                    &json!({ "error": { "code": "NOT_FOUND", "message": "Not found" } }),
                )
            };
            let large = || async {
                let details = "x".repeat(super::super::MAX_BODY);
                let body = json!({
                    "error": { "code": "VALIDATION_ERROR", "message": "Not found", "details": details }
                })
                .to_string();
                let mut response = json_response(StatusCode::UNPROCESSABLE_ENTITY, &json!(null));
                response
                    .headers_mut()
                    .insert("content-length", body.len().into());
                *response.body_mut() = Body::from(body);
                response
            };
            Router::new()
                .route("/api/thing", get(missing))
                .route("/api/large", get(large))
                .route("/v1/thing", get(missing))
                .route(
                    "/api/ok",
                    get(|| async {
                        json_response(StatusCode::OK, &json!({ "data": "Not found" }))
                    }),
                )
                .layer(axum::middleware::from_fn(localize_errors))
        }

        /// Status, `Vary` and body of a GET with an optional `Accept-Language`.
        async fn get_json(
            path: &str,
            language: Option<&str>,
        ) -> (StatusCode, Option<String>, Value) {
            let mut request = Request::builder().uri(path);
            if let Some(language) = language {
                request = request.header("accept-language", language);
            }
            let response = app()
                .oneshot(request.body(Body::empty()).expect("a valid request"))
                .await
                .expect("the router answers");
            let status = response.status();
            let vary = response
                .headers()
                .get("vary")
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            let bytes = response
                .into_body()
                .collect()
                .await
                .expect("a body")
                .to_bytes();
            (status, vary, serde_json::from_slice(&bytes).expect("JSON"))
        }

        #[tokio::test]
        async fn an_api_error_is_answered_in_the_requested_language() {
            let (status, vary, body) =
                get_json("/api/thing", Some("nl-BE,nl;q=0.9,en;q=0.5")).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            assert_eq!(body["error"]["message"], json!("Niet gevonden"));
            assert_eq!(body["error"]["code"], json!("NOT_FOUND"));
            assert_eq!(vary.as_deref(), Some("accept-language"));
        }

        #[tokio::test]
        async fn english_and_unsupported_languages_keep_the_message() {
            for language in [None, Some("en"), Some("xx")] {
                let (_, vary, body) = get_json("/api/thing", language).await;
                assert_eq!(body["error"]["message"], json!("Not found"), "{language:?}");
                assert_eq!(vary.as_deref(), Some("accept-language"), "{language:?}");
            }
        }

        #[tokio::test]
        async fn an_error_too_large_to_read_passes_through_whole() {
            let response = app()
                .oneshot(
                    Request::builder()
                        .uri("/api/large")
                        .header("accept-language", "nl")
                        .body(Body::empty())
                        .expect("a valid request"),
                )
                .await
                .expect("the router answers");
            let length = response
                .headers()
                .get("content-length")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<usize>().ok());
            let bytes = response
                .into_body()
                .collect()
                .await
                .expect("a body")
                .to_bytes();
            assert_eq!(length, Some(bytes.len()));
            let body: Value = serde_json::from_slice(&bytes).expect("JSON");
            assert_eq!(body["error"]["message"], json!("Not found"));
        }

        #[tokio::test]
        async fn the_public_api_and_successes_are_untouched() {
            let (_, vary, body) = get_json("/v1/thing", Some("nl")).await;
            assert_eq!(body["error"]["message"], json!("Not found"));
            assert_eq!(vary, None);

            let (status, vary, body) = get_json("/api/ok", Some("nl")).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(body, json!({ "data": "Not found" }));
            assert_eq!(vary, None);
        }
    }
}
