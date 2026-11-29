//! `POST /e`: a browser batch. Consent decides the visitor id (the SDK's
//! anonymous id, or the cookieless hash of the day's salt), the wire limits
//! and the per-IP rate limits answer before anything is looked up, and what
//! is accepted is written in the background: one message per row on
//! `panel.events.v1.<workspace>`, the day's count, the install check's stamp
//! and the live view.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_panel::{CacheRateLimiter, Limit, RateLimiter};
use weldsuite_ports::{Cache, DynCache, MemoryCache};

use crate::harness::{
    EVENTS_SUBJECT, Options, Project, SALT, batch, browser, collector, collector_with, event,
    post_events,
};

/// Today, as the usage counter keys it.
fn today() -> String {
    let now = time::OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}",
        now.year(),
        u8::from(now.month()),
        now.day()
    )
}

#[tokio::test]
async fn a_consented_batch_is_written_to_the_workspace_subject() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;

    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT, "{}", answered.body);
    assert_eq!(answered.body, Value::Null);

    let messages = collector.messages(EVENTS_SUBJECT).await;
    assert_eq!(messages.len(), 1);
    let message = &messages[0];
    assert_eq!(
        message.subject,
        format!("panel.events.v1.{}", project.workspace_id)
    );
    // The stream drops a row sent again inside its window by this id.
    assert_eq!(message.id, format!("{}:evt-00000001", project.id));
    let row = message.payload_json().expect("row");
    assert_eq!(row["workspace_id"], project.workspace_id.as_str());
    assert_eq!(row["project_id"], project.id.as_str());
    assert_eq!(row["event_id"], "evt-00000001");
    assert_eq!(row["name"], "$pageview");
    assert_eq!(row["anon_id"], "a-visitor-1");
    assert_eq!(row["distinct_id"], "a-visitor-1");
    assert_eq!(row["session_id"], "s-session-1");
    assert_eq!(row["cookieless"], false);
    assert_eq!(row["path"], "/pricing");
    // The address is never stored.
    assert!(!row.to_string().contains("203.0.113.7"), "{row}");

    // No cookieless id was needed, so no salt was asked for.
    assert!(collector.salt.calls.lock().expect("calls").is_empty());
    // Counted for the workspace's day, stamped for the install check, live.
    assert_eq!(
        *collector.usage.events.lock().expect("usage"),
        vec![(project.workspace_id.clone(), today(), 1)]
    );
    assert!(
        collector
            .cache
            .get(&format!("panel:seen:{}", project.id))
            .await
            .expect("cache read")
            .is_some()
    );
    let touches = collector.project_state.calls_of("touch_live");
    assert_eq!(touches.len(), 1, "{touches:?}");
    assert_eq!(touches[0].0, project.id);
    assert_eq!(touches[0].1[0]["sessionId"], "s-session-1");
}

#[tokio::test]
async fn without_consent_the_visitor_is_a_daily_cookieless_hash() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let without_consent = |id: &str| {
        batch(
            &project.token,
            false,
            &[event(id, &json!({ "user_id": "u-ann" }))],
        )
    };

    for id in ["1", "2"] {
        let answered = collector
            .send(post_events("/public/panel/e", &without_consent(id)))
            .await;
        assert_eq!(answered.status, StatusCode::NO_CONTENT);
    }
    // Another visitor (another address).
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("text/plain"),
            without_consent("3").to_string().into_bytes(),
            Some("https://example.com"),
            "198.51.100.9",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);

    let rows = collector.rows().await;
    assert_eq!(rows.len(), 3);
    for row in &rows {
        assert_eq!(row["cookieless"], true, "{row}");
        // Neither the SDK's ids nor the user id are kept without consent.
        assert_ne!(row["distinct_id"], "a-visitor-1");
        assert_eq!(row["user_id"], Value::Null);
        assert_eq!(row["session_id"], Value::Null);
        assert_eq!(row["distinct_id"], row["anon_id"]);
    }
    // Stable for one visitor within the day, different for another.
    assert_eq!(rows[0]["distinct_id"], rows[1]["distinct_id"]);
    assert_ne!(rows[0]["distinct_id"], rows[2]["distinct_id"]);
    assert!(!rows[0]["distinct_id"].to_string().contains(SALT));
    assert_eq!(collector.salt.calls.lock().expect("calls").len(), 3);
    // Profiles are never touched from a batch without consent.
    assert!(collector.project_state.calls_of("identify").is_empty());
}

#[tokio::test]
async fn without_the_salt_cookieless_events_are_left_out() {
    let collector = collector();
    collector.salt.failing.store(true, Ordering::Relaxed);
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, false, &[event("1", &json!({}))]),
        ))
        .await;
    // Accepted (the SDK must not retry), but an id without the day's salt
    // would be stable across days: the row is not written.
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert!(collector.rows().await.is_empty());
    assert!(collector.usage.events.lock().expect("usage").is_empty());
}

#[tokio::test]
async fn a_consented_identify_links_the_visitor_and_applies_profile_operations() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let mut body = batch(
        &project.token,
        true,
        &[event(
            "1",
            &json!({ "name": "$identify", "user_id": "u-ann" }),
        )],
    );
    body["people"] = json!([
        { "op": "set", "user_id": "u-ann", "ts": crate::harness::iso_now(0), "props": { "$email": "ann@example.com" } }
    ]);
    let answered = collector.send(post_events("/public/panel/e", &body)).await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT, "{}", answered.body);
    collector.settle().await;

    let identifies = collector.project_state.calls_of("identify");
    assert_eq!(identifies.len(), 1, "{identifies:?}");
    assert_eq!(identifies[0].1["anonId"], "a-visitor-1");
    assert_eq!(identifies[0].1["userId"], "u-ann");
    assert_eq!(
        identifies[0].1["workspaceId"],
        project.workspace_id.as_str()
    );
    let ops = collector.project_state.calls_of("apply_people_ops");
    assert_eq!(ops.len(), 1, "{ops:?}");
    assert_eq!(ops[0].1["ops"][0]["op"], "set");
    assert_eq!(ops[0].1["ops"][0]["props"]["$email"], "ann@example.com");
}

#[tokio::test]
async fn the_wire_limits_answer_before_anything_is_looked_up() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let good = batch(&project.token, true, &[event("1", &json!({}))]);

    // Only text/plain (the beacon) and JSON.
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("application/xml"),
            good.to_string().into_bytes(),
            Some("https://example.com"),
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
    assert_eq!(answered.body["error"]["code"], "unsupported_media_type");

    // At most 64 KiB, whatever Content-Length says.
    let mut huge = good.clone();
    huge["events"][0]["props"] = json!({ "blob": "x".repeat(70 * 1024) });
    let answered = collector.send(post_events("/public/panel/e", &huge)).await;
    assert_eq!(answered.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(answered.body["error"]["code"], "payload_too_large");
    let mut declared = browser(
        "POST",
        "/public/panel/e",
        Some("text/plain"),
        good.to_string().into_bytes(),
        Some("https://example.com"),
        "203.0.113.7",
    );
    declared
        .headers_mut()
        .insert("content-length", http::HeaderValue::from_static("1000000"));
    let answered = collector.send(declared).await;
    assert_eq!(answered.status, StatusCode::PAYLOAD_TOO_LARGE);

    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("text/plain"),
            b"{not json".to_vec(),
            Some("https://example.com"),
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
    assert_eq!(answered.body["error"]["code"], "invalid_body");

    // The envelope is strict.
    for broken in [
        json!({ "sent_at": crate::harness::iso_now(0), "lib": "web", "lib_version": "1", "consent": true, "events": [event("1", &json!({}))] }),
        json!({ "token": project.token, "sent_at": "yesterday", "lib": "web", "lib_version": "1", "consent": true, "events": [event("1", &json!({}))] }),
        json!({ "token": project.token, "sent_at": crate::harness::iso_now(0), "lib": "cobol", "lib_version": "1", "consent": true, "events": [event("1", &json!({}))] }),
        json!({ "token": project.token, "sent_at": crate::harness::iso_now(0), "lib": "web", "lib_version": "1", "consent": "yes", "events": [event("1", &json!({}))] }),
        batch(&project.token, true, &[]),
        batch(
            &project.token,
            true,
            &(0..101)
                .map(|n| event(&n.to_string(), &json!({})))
                .collect::<Vec<_>>(),
        ),
        // Every event invalid: the batch is.
        batch(
            &project.token,
            true,
            &[event("1", &json!({ "url": "not a url" }))],
        ),
    ] {
        let answered = collector
            .send(post_events("/public/panel/e", &broken))
            .await;
        assert_eq!(answered.status, StatusCode::BAD_REQUEST, "{broken}");
        assert_eq!(answered.body["error"]["code"], "invalid_batch", "{broken}");
        assert!(answered.body["error"]["message"].is_string());
    }
    assert!(collector.rows().await.is_empty());
}

#[tokio::test]
async fn an_event_this_version_does_not_understand_costs_only_that_event() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(
                &project.token,
                true,
                &[
                    event("1", &json!({})),
                    event("2", &json!({ "name": "not a valid name!" })),
                    event("3", &json!({ "name": "Signed up" })),
                ],
            ),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    let names: Vec<Value> = collector
        .rows()
        .await
        .into_iter()
        .map(|row| row["name"].clone())
        .collect();
    assert_eq!(names, vec![json!("$pageview"), json!("Signed up")]);
}

#[tokio::test]
async fn the_token_and_the_origin_decide_whose_batch_it_is() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;

    let unknown = batch(&crate::harness::token(), true, &[event("1", &json!({}))]);
    let answered = collector
        .send(post_events("/public/panel/e", &unknown))
        .await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
    assert_eq!(answered.body["error"]["code"], "unknown_project");

    let good = batch(&project.token, true, &[event("1", &json!({}))]);
    for origin in [Some("https://evil.example.net"), None] {
        let answered = collector
            .send(browser(
                "POST",
                "/public/panel/e",
                Some("text/plain"),
                good.to_string().into_bytes(),
                origin,
                "203.0.113.7",
            ))
            .await;
        assert_eq!(answered.status, StatusCode::FORBIDDEN, "{origin:?}");
        assert_eq!(answered.body["error"]["code"], "origin_not_allowed");
    }
    // A subdomain of an allowed domain is allowed.
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("text/plain"),
            good.to_string().into_bytes(),
            Some("https://shop.example.com"),
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);

    // A project without allowed domains takes any origin.
    let mut open = Project::new();
    open.allowed_domains = Vec::new();
    collector.put_project(&open).await;
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("text/plain"),
            batch(&open.token, true, &[event("1", &json!({}))])
                .to_string()
                .into_bytes(),
            None,
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert_eq!(collector.rows().await.len(), 2);
}

#[tokio::test]
async fn what_we_choose_not_to_count_is_accepted_and_dropped() {
    let collector = collector();
    let mut paused = Project::new();
    paused.status = "paused".to_owned();
    let mut filtered = Project::new();
    filtered.settings = json!({ "ipFilters": ["203.0.113.0/24"] });
    let blocked = Project::new();
    let replay_blocked = Project::new();
    for project in [&paused, &filtered, &blocked, &replay_blocked] {
        collector.put_project(project).await;
    }
    collector
        .set_quota(&blocked.workspace_id, "events_blocked")
        .await;
    collector
        .set_quota(&replay_blocked.workspace_id, "replay_blocked")
        .await;

    for project in [&paused, &filtered, &blocked] {
        let answered = collector
            .send(post_events(
                "/public/panel/e",
                &batch(&project.token, true, &[event("1", &json!({}))]),
            ))
            .await;
        assert_eq!(answered.status, StatusCode::NO_CONTENT);
    }
    // A bot.
    let mut bot = post_events(
        "/public/panel/e",
        &batch(&replay_blocked.token, true, &[event("1", &json!({}))]),
    );
    bot.headers_mut().insert(
        "user-agent",
        http::HeaderValue::from_static("Googlebot/2.1 (+http://www.google.com/bot.html)"),
    );
    assert_eq!(collector.send(bot).await.status, StatusCode::NO_CONTENT);
    assert!(collector.rows().await.is_empty());

    // Only recordings are blocked: events still count.
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&replay_blocked.token, true, &[event("2", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    let rows = collector.rows().await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["project_id"], replay_blocked.id.as_str());
}

#[tokio::test]
async fn over_the_rate_limit_is_429_before_the_body_is_read() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    collector.limiter.refuse(Limit::Events);

    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(answered.body["error"]["code"], "rate_limited");
    assert_eq!(answered.headers["retry-after"], "10");
    // Even a body that isn't a batch is refused by the limit first.
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/e",
            Some("application/xml"),
            b"<nope/>".to_vec(),
            None,
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(collector.rows().await.is_empty());

    // The limiter counts on a short hash, never the address.
    for (limit, key) in collector.limiter.asked() {
        assert_eq!(limit, Limit::Events);
        assert_eq!(key.len(), 16);
        assert!(!key.contains("203"), "{key}");
    }
}

#[tokio::test]
async fn behind_a_proxy_the_connecting_address_has_its_own_ceiling() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    // A site's own proxy forwards the visitor (first hop); the ingress
    // appends the proxy's address (the hop it trusts).
    let mut request = post_events(
        "/public/panel/e",
        &batch(&project.token, true, &[event("1", &json!({}))]),
    );
    request.headers_mut().insert(
        "x-forwarded-for",
        http::HeaderValue::from_static("198.51.100.1, 192.0.2.50"),
    );
    assert_eq!(collector.send(request).await.status, StatusCode::NO_CONTENT);
    let asked: Vec<Limit> = collector
        .limiter
        .asked()
        .into_iter()
        .map(|(limit, _)| limit)
        .collect();
    assert_eq!(asked, vec![Limit::Events, Limit::EventsProxy]);

    collector.limiter.refuse(Limit::EventsProxy);
    let mut request = post_events(
        "/public/panel/e",
        &batch(&project.token, true, &[event("2", &json!({}))]),
    );
    request.headers_mut().insert(
        "x-forwarded-for",
        http::HeaderValue::from_static("198.51.100.2, 192.0.2.50"),
    );
    assert_eq!(
        collector.send(request).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn a_failing_limiter_lets_the_batch_through() {
    let collector = collector();
    collector.limiter.failing.store(true, Ordering::Relaxed);
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert_eq!(collector.rows().await.len(), 1);
}

#[tokio::test]
async fn the_cache_backed_limiter_counts_per_address_and_minute() {
    let cache = Arc::new(MemoryCache::default());
    let limiter: Arc<dyn RateLimiter> = Arc::new(CacheRateLimiter::new(
        Arc::clone(&cache) as Arc<dyn DynCache>
    ));
    let collector = collector_with(Options {
        limits: Some(limiter),
        cache: Some(Arc::clone(&cache)),
        ..Options::default()
    });
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    let counters: Vec<(String, String)> = cache
        .snapshot()
        .into_iter()
        .filter(|(key, _)| key.starts_with("panel:rate:"))
        .collect();
    assert_eq!(counters.len(), 1, "{counters:?}");
    assert!(counters[0].0.starts_with("panel:rate:EVENTS_RATE_LIMIT:"));
    assert!(!counters[0].0.contains("203.0.113.7"));
    assert_eq!(counters[0].1, "1");
}

#[tokio::test]
async fn without_the_events_stream_nothing_is_counted() {
    let collector = collector_with(Options {
        sink: false,
        ..Options::default()
    });
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    collector.settle().await;
    assert!(collector.usage.events.lock().expect("usage").is_empty());
}

#[tokio::test]
async fn the_root_of_every_host_collects_too() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(post_events(
            "/e",
            &batch(&project.token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert_eq!(collector.rows().await.len(), 1);
}

#[tokio::test]
async fn a_project_created_through_the_routes_collects_at_once() {
    let Some((db, master)) = crate::common::databases() else {
        return;
    };
    let collector = collector_with(Options {
        master: Some(master.clone()),
        ..Options::default()
    });
    let routes = crate::common::panel(db)
        .master(master)
        .cache(Arc::clone(&collector.cache))
        .build();
    let (project_id, token) = routes.website(&crate::common::fresh("Site ")).await;

    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&token, true, &[event("1", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT, "{}", answered.body);
    let messages = collector.messages(EVENTS_SUBJECT).await;
    assert_eq!(messages.len(), 1);
    assert_eq!(
        messages[0].subject,
        format!("panel.events.v1.{}", routes.workspace_id)
    );
    assert_eq!(
        messages[0].payload_json().expect("row")["project_id"],
        project_id.as_str()
    );

    // Paused through the routes: the collector drops the next batch.
    let (status, _) = routes
        .patch(
            &format!("/panel/projects/{project_id}/settings"),
            &json!({ "status": "paused" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    collector.bus.clear();
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&token, true, &[event("2", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    assert!(collector.rows().await.is_empty());

    // Deleted: the token is unknown at once.
    let (status, _) = routes
        .delete(&format!("/panel/projects/{project_id}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let answered = collector
        .send(post_events(
            "/public/panel/e",
            &batch(&token, true, &[event("3", &json!({}))]),
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
}
