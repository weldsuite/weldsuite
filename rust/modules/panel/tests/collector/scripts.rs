//! `GET /s.js`, `/rec.js` and `/v.js`: the browser SDK and its plugins,
//! cached for an hour with an entity tag.

use axum::body::Body;
use http::{Request, StatusCode};
use weldsuite_panel::Bundles;

use crate::common::fresh;
use crate::harness::{Options, collector, collector_with};

fn get(path: &str, if_none_match: Option<&str>) -> Request<Body> {
    let mut request = Request::builder().uri(path);
    if let Some(tag) = if_none_match {
        request = request.header("if-none-match", tag);
    }
    request.body(Body::empty()).expect("request")
}

#[tokio::test]
async fn the_bundles_are_served_with_an_entity_tag() {
    let dir = std::env::temp_dir().join(fresh("panel-bundles-"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let file = |name: &str, text: &str| {
        let path = dir.join(name);
        std::fs::write(&path, text).expect("bundle");
        path.to_string_lossy().into_owned()
    };
    let bundles = Bundles::load(
        &file("panel.global.js", "/* sdk */"),
        &file("panel-recorder.global.js", "/* recorder */"),
        &file("panel-vitals.global.js", "/* vitals */"),
    );
    let collector = collector_with(Options {
        bundles,
        ..Options::default()
    });

    for (path, text) in [
        ("/s.js", "/* sdk */"),
        ("/rec.js", "/* recorder */"),
        ("/v.js", "/* vitals */"),
    ] {
        for prefix in ["/public/panel", ""] {
            let answered = collector.send(get(&format!("{prefix}{path}"), None)).await;
            assert_eq!(answered.status, StatusCode::OK, "{prefix}{path}");
            assert_eq!(answered.body, text);
            assert_eq!(
                answered.headers["content-type"],
                "application/javascript; charset=utf-8"
            );
            assert_eq!(answered.headers["cache-control"], "public, max-age=3600");
            let etag = answered.headers["etag"].to_str().expect("etag").to_owned();
            assert!(etag.starts_with('"') && etag.len() == 34, "{etag}");

            let again = collector
                .send(get(&format!("{prefix}{path}"), Some(&format!("W/{etag}"))))
                .await;
            assert_eq!(again.status, StatusCode::NOT_MODIFIED);
            assert_eq!(again.headers["etag"], etag.as_str());
        }
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[tokio::test]
async fn a_bundle_that_is_not_installed_is_404() {
    let collector = collector();
    let answered = collector.send(get("/public/panel/s.js", None)).await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
    assert_eq!(answered.body["error"]["code"], "not_found");
    assert_eq!(
        answered.body["error"]["message"],
        "The WeldPanel SDK bundle is not installed on this server"
    );
}

#[tokio::test]
async fn an_unknown_collector_path_is_hono_s_404() {
    let collector = collector();
    let answered = collector.send(get("/public/panel/nope", None)).await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
    assert_eq!(answered.body, "404 Not Found");
    // A known path with another method is the same 404.
    let answered = collector.send(get("/public/panel/e", None)).await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
    assert_eq!(answered.body, "404 Not Found");
}
