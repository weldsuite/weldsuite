//! The collector answers CORS for any site itself (the server mounts it
//! outside its first-party CORS): the request's `Origin` echoed (`*`
//! without one), never with credentials, and a preflight is 204. The public
//! share routes (`/public/panel/share/*`) are mounted beside the collector,
//! so they are outside the server's CORS too and must answer it themselves:
//! the share page calls them from the SPA's origin, which is not the API's
//! where the two are served apart (local development, a separate API host).

use axum::body::Body;
use http::{Request, StatusCode};
use sha2::{Digest, Sha256};
use weldsuite_ports::Cache;

use crate::common::Answered;
use crate::harness::{Project, collector};

const SITE: &str = "https://shop.example.com";

fn request(method: &str, path: &str, origin: Option<&str>) -> Request<Body> {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-forwarded-for", "203.0.113.7");
    if let Some(origin) = origin {
        request = request.header("origin", origin);
    }
    if method == "OPTIONS" {
        request = request
            .header("access-control-request-method", "POST")
            .header("access-control-request-headers", "content-type");
    }
    request.body(Body::empty()).expect("request")
}

#[track_caller]
fn assert_echoes(answered: &Answered, origin: &str) {
    assert_eq!(
        answered
            .headers
            .get("access-control-allow-origin")
            .map(|value| value.to_str().expect("ascii")),
        Some(origin),
        "{:?}",
        answered.headers
    );
    assert_eq!(answered.headers["vary"], "Origin");
    assert!(
        answered
            .headers
            .get("access-control-allow-credentials")
            .is_none(),
        "never with credentials"
    );
}

#[track_caller]
fn assert_preflight(answered: &Answered) {
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert_echoes(answered, SITE);
    assert_eq!(
        answered.headers["access-control-allow-methods"],
        "GET, POST, OPTIONS"
    );
    assert_eq!(
        answered.headers["access-control-allow-headers"],
        "Content-Type"
    );
    assert_eq!(answered.headers["access-control-max-age"], "86400");
}

#[tokio::test]
async fn the_collector_echoes_any_origin() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    for prefix in ["/public/panel", ""] {
        let path = format!("{prefix}/c/{}", project.token);
        let answered = collector.send(request("GET", &path, Some(SITE))).await;
        assert_eq!(answered.status, StatusCode::OK);
        assert_echoes(&answered, SITE);

        let answered = collector.send(request("GET", &path, None)).await;
        assert_eq!(answered.headers["access-control-allow-origin"], "*");
        assert!(answered.headers.get("vary").is_none());

        // Refusals too, so the SDK can read them.
        let answered = collector
            .send(request(
                "GET",
                &format!("{prefix}/c/{}", crate::harness::token()),
                Some(SITE),
            ))
            .await;
        assert_eq!(answered.status, StatusCode::NOT_FOUND);
        assert_echoes(&answered, SITE);
    }
    collector.limiter.refuse(weldsuite_panel::Limit::Events);
    let answered = collector
        .send(request("POST", "/public/panel/e", Some(SITE)))
        .await;
    assert_eq!(answered.status, StatusCode::TOO_MANY_REQUESTS);
    assert_echoes(&answered, SITE);
}

#[tokio::test]
async fn a_preflight_to_the_collector_is_204() {
    let collector = collector();
    for path in [
        "/public/panel/e",
        "/e",
        "/public/panel/v1/track",
        "/r",
        "/snap",
    ] {
        let answered = collector.send(request("OPTIONS", path, Some(SITE))).await;
        assert_preflight(&answered);
    }
}

#[tokio::test]
async fn the_public_share_routes_answer_cors_themselves() {
    let collector = collector();
    // An unknown link is a 404 the page shows; the browser only lets it
    // read the answer with the CORS headers.
    let answered = collector
        .send(request(
            "GET",
            "/public/panel/share/not-a-token",
            Some(SITE),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND, "{}", answered.body);
    assert_echoes(&answered, SITE);
    // Still never cached, never indexed.
    assert_eq!(answered.headers["cache-control"], "no-store");

    // The results call posts JSON: the browser asks first.
    let answered = collector
        .send(request(
            "OPTIONS",
            "/public/panel/share/not-a-token/results",
            Some(SITE),
        ))
        .await;
    assert_preflight(&answered);
    let answered = collector
        .send(request(
            "OPTIONS",
            "/public/panel/share/not-a-token",
            Some(SITE),
        ))
        .await;
    assert_preflight(&answered);
}

#[tokio::test]
async fn a_rate_limited_share_request_carries_cors_too() {
    let collector = collector();
    // The address's counter for this minute (and the next, should it turn)
    // is already at the limit.
    let key = hex::encode(&Sha256::digest(b"203.0.113.7")[..8]);
    let minute = time::OffsetDateTime::now_utc()
        .unix_timestamp()
        .div_euclid(60);
    for minute in [minute, minute + 1] {
        collector
            .cache
            .put(&format!("panel:share-rl:{key}:{minute}"), "300", None)
            .await
            .expect("cache write");
    }
    let answered = collector
        .send(request(
            "GET",
            "/public/panel/share/not-a-token",
            Some(SITE),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(answered.body["error"]["code"], "RATE_LIMITED");
    assert_echoes(&answered, SITE);
}
