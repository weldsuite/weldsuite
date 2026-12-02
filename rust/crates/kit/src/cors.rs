//! CORS for the API.
//!
//! One origin list for every API module and every environment. An unlisted
//! origin gets no `Access-Control-Allow-Origin` at all, never a fallback host.
//!
//! Only exact, company-controlled origins belong here. Never add a wildcard or
//! a suffix match: hostnames such as `{slug}.welddesk.org` are chosen by
//! tenants.
//!
//! One difference from Hono: a preflight answers 200 instead of 204. Browsers
//! accept both.

use std::time::Duration;

use http::{HeaderName, HeaderValue, Method};
use tower_http::cors::{AllowOrigin, CorsLayer};

/// The first-party origins, from `FIRST_PARTY_ORIGINS` in `cors.ts` through
/// the catalog export.
pub use weldsuite_catalogs::FIRST_PARTY_ORIGINS;

/// Preflight results are cached for a day: with one API host per module a
/// page talks to several origins, and each pays its own preflights.
pub const CORS_MAX_AGE_SECONDS: u64 = 86_400;

const ALLOW_HEADERS: [&str; 12] = [
    "content-type",
    "authorization",
    "x-request-id",
    // Test-only seams, gated by environment and token where they are read.
    // Allowing the names only lets a browser-driven E2E send them.
    "x-test-token",
    "x-test-flags",
    "x-accounting-entity-id",
    // Current legal entity; the accounting header stays for old clients.
    "x-legal-entity-id",
    "x-weld-app",
    // Partner portal: which partner the caller acts for, and retry-safe
    // credit grants.
    "x-partner-id",
    "idempotency-key",
    // WeldPass: which client revealed a password (`extension`), kept in the
    // vault's audit trail.
    "x-weldpass-client",
    // Membership mode (`OIDC_WORKSPACE_SOURCE=header`, Kubernetes editions
    // only): the request's workspace. Global never reads it.
    "x-weld-workspace",
];

const EXPOSE_HEADERS: [&str; 4] = [
    "x-request-id",
    "x-partner-warnings",
    // A client reads it off a 503 WORKSPACE_MOVING to know how long to wait.
    "retry-after",
    // The file name of a download fetched with the session token.
    "content-disposition",
];

/// The `Access-Control-Allow-Origin` value for a request `Origin`: the origin
/// itself when it is first-party, else nothing.
pub fn resolve_cors_origin(origin: Option<&str>) -> Option<&str> {
    origin.filter(|origin| FIRST_PARTY_ORIGINS.contains(origin))
}

/// The CORS layer for an API router.
pub fn api_cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin: &HeaderValue, _| {
            origin
                .to_str()
                .is_ok_and(|origin| FIRST_PARTY_ORIGINS.contains(&origin))
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(ALLOW_HEADERS.map(HeaderName::from_static))
        .expose_headers(EXPOSE_HEADERS.map(HeaderName::from_static))
        .allow_credentials(true)
        .max_age(Duration::from_secs(CORS_MAX_AGE_SECONDS))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::body::Body;
    use axum::routing::get;
    use tower::ServiceExt;

    #[test]
    fn only_first_party_origins_are_echoed() {
        assert_eq!(
            resolve_cors_origin(Some("https://app.weldsuite.org")),
            Some("https://app.weldsuite.org")
        );
        assert_eq!(
            resolve_cors_origin(Some("https://app.weldsuite.eu")),
            Some("https://app.weldsuite.eu")
        );
        assert_eq!(resolve_cors_origin(Some("https://evil.example")), None);
        assert_eq!(resolve_cors_origin(Some("https://acme.welddesk.org")), None);
        assert_eq!(resolve_cors_origin(None), None);
    }

    async fn preflight(origin: &str) -> http::Response<Body> {
        let app = Router::new()
            .route("/api/x", get(|| async { "ok" }))
            .layer(api_cors());
        let request = http::Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/x")
            .header("Origin", origin)
            .header("Access-Control-Request-Method", "POST")
            .header("Access-Control-Request-Headers", "content-type,x-weld-app")
            .body(Body::empty())
            .expect("request");
        app.oneshot(request).await.expect("response")
    }

    #[tokio::test]
    async fn preflight_from_a_first_party_origin_is_allowed() {
        let response = preflight("https://app-test.weldsuite.org").await;
        let headers = response.headers();
        assert_eq!(
            headers["access-control-allow-origin"],
            "https://app-test.weldsuite.org"
        );
        assert_eq!(headers["access-control-allow-credentials"], "true");
        assert_eq!(headers["access-control-max-age"], "86400");
        let methods = headers["access-control-allow-methods"]
            .to_str()
            .expect("ascii");
        for method in ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] {
            assert!(methods.contains(method), "{methods}");
        }
        let allowed = headers["access-control-allow-headers"]
            .to_str()
            .expect("ascii");
        assert!(allowed.contains("x-weld-app"), "{allowed}");
        assert!(allowed.contains("x-weldpass-client"), "{allowed}");
    }

    #[tokio::test]
    async fn preflight_from_another_origin_gets_no_allow_origin() {
        let response = preflight("https://acme.welddesk.org").await;
        assert!(
            response
                .headers()
                .get("access-control-allow-origin")
                .is_none()
        );
    }
}
