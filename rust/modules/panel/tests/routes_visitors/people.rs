//! `/api/panel/people`: the list (and a cohort's people), the WeldCRM card
//! (`/by-email`), a profile with its activity, and GDPR erasure.

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_db::PgPool;

use crate::canned::{Canned, chunk_key, chunk_row, event_row, session_row, visitor_events};
use crate::common::{
    ALL, TestApp, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel, person,
    read,
};

fn everything_but(missing: &[&str]) -> Vec<&'static str> {
    ALL.iter()
        .copied()
        .filter(|p| !missing.contains(p))
        .collect()
}

/// The erasure ledger rows of a project: `(erased id, applied)`.
async fn ledger(master: &PgPool, project_id: &str) -> Vec<(String, bool)> {
    sqlx::query_as(
        "select erased_id, applied_at is not null from panel_erasure_ledger \
         where project_id = $1 order by erased_id",
    )
    .bind(project_id)
    .fetch_all(master)
    .await
    .expect("ledger rows")
}

async fn favorites(db: &PgPool, project_id: &str) -> Vec<String> {
    sqlx::query_scalar("select session_id from panel_session_favorites where project_id = $1")
        .bind(project_id)
        .fetch_all(db)
        .await
        .expect("favourites")
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    let cases: [(&str, &str, Vec<&str>); 4] = [
        (
            "GET",
            "/panel/people?projectId=pnp_1",
            vec![keys::PANEL_PEOPLE_READ],
        ),
        // The WeldCRM card opens for either permission, so only without both.
        (
            "GET",
            "/panel/people/by-email?email=ada@example.com",
            vec![keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ],
        ),
        (
            "GET",
            "/panel/people/u-1?projectId=pnp_1",
            vec![keys::PANEL_PEOPLE_READ],
        ),
        (
            "DELETE",
            "/panel/people/u-1?projectId=pnp_1",
            vec![keys::PANEL_PEOPLE_DELETE],
        ),
    ];
    for (method, path, missing) in cases {
        let app = panel(lazy_pool())
            .permissions(&everything_but(&missing))
            .build();
        let (status, body) = app.call(method, path, None).await;
        assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
        let published = app.events().await;
        assert!(published.is_empty(), "{published:?}");
    }

    // Either permission passes the card's gate (and reaches the validation).
    for permission in [keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ] {
        let app = panel(lazy_pool()).permissions(&[permission]).build();
        let (status, body) = app.get("/panel/people/by-email").await;
        assert_invalid(status, &body, &["email"]);
    }
}

#[tokio::test]
async fn queries_are_validated_before_anything_is_read() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.get("/panel/people").await;
    assert_invalid(status, &body, &["projectId"]);
    for (query, field) in [
        ("limit=0", "limit"),
        ("limit=101", "limit"),
        ("limit=1.5", "limit"),
        ("limit=many", "limit"),
    ] {
        let (status, body) = app
            .get(&format!("/panel/people?projectId=pnp_1&{query}"))
            .await;
        assert_invalid(status, &body, &[field]);
    }
    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId=pnp_1&search={}",
            "a".repeat(201)
        ))
        .await;
    assert_invalid(status, &body, &["search"]);

    let (status, body) = app.get("/panel/people/by-email?email=ab").await;
    assert_invalid(status, &body, &["email"]);

    let (status, body) = app.get("/panel/people/u-1").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app.delete("/panel/people/u-1").await;
    assert_invalid(status, &body, &["projectId"]);

    // A person id is at most 255 characters.
    let long = "x".repeat(256);
    let (status, body) = app
        .get(&format!("/panel/people/{long}?projectId=pnp_1"))
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    let (status, body) = app
        .delete(&format!("/panel/people/{long}?projectId=pnp_1"))
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    let published = app.events().await;
    assert!(published.is_empty(), "{published:?}");
}

#[tokio::test]
async fn people_are_listed_and_searched_from_the_project_state() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("People ")).await;
    app.project_state.with(|data| {
        data.people = vec![
            person("u-ada", Some("ada@example.com"), &["a-1"]),
            person("u-bob", Some("bob@example.com"), &["a-2", "a-3"]),
        ];
    });

    let (status, body) = app
        .get(&format!("/panel/people?projectId={project_id}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"].as_array().expect("people").len(), 2);
    assert_eq!(
        body["data"][1],
        json!({
            "userId": "u-bob", "email": "bob@example.com", "name": null, "properties": {},
            "anonIds": ["a-2", "a-3"], "firstSeen": "2026-11-01T10:00:00.000Z", "lastSeen": "2026-11-27T10:00:00.000Z"
        })
    );
    assert_eq!(
        body["pagination"],
        json!({ "totalCount": 2, "hasMore": false, "cursor": null })
    );
    let asked = app.project_state.calls_of("list_people");
    assert_eq!(asked[0].0, project_id);
    assert_eq!(asked[0].1, json!({ "cursor": null, "limit": 50 }));

    // The search is trimmed before the state sees it; the limit is coerced.
    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId={project_id}&search=%20ada%20&limit=10&cursor=c1"
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["userId"], "u-ada");
    assert_eq!(body["data"].as_array().expect("people").len(), 1);
    let asked = app.project_state.calls_of("list_people");
    assert_eq!(
        asked[1].1,
        json!({ "search": "ada", "cursor": "c1", "limit": 10 })
    );
}

#[tokio::test]
async fn a_cohorts_people_come_from_the_engine() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Cohort ")).await;
    let (status, cohort) = app
        .post(
            "/panel/cohorts",
            &json!({
                "projectId": project_id,
                "name": fresh("Pro "),
                "filter": { "conditions": [{ "type": "person_property", "key": "plan", "operator": "eq", "value": "pro" }] }
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{cohort}");
    let cohort_id = cohort["data"]["id"].as_str().expect("id").to_owned();
    app.project_state.with(|data| {
        data.people = vec![
            person("u-ada", Some("ada@example.com"), &[]),
            person("u-bob", Some("bob@example.com"), &[]),
        ];
    });
    Canned {
        cohort: vec![
            json!({ "person": "u-bob", "last_seen": "2026-11-27 10:00:00" }),
            json!({ "person": "u-ada", "last_seen": "2026-11-26 10:00:00" }),
            json!({ "person": "u-gone", "last_seen": "2026-11-25 10:00:00" }),
        ],
        ..Canned::default()
    }
    .install(&app);

    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId={project_id}&cohortId={cohort_id}&limit=1"
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Most recently seen first; an id without a profile is left out.
    assert_eq!(body["data"][0]["userId"], "u-bob");
    assert_eq!(
        body["pagination"],
        json!({ "totalCount": 2, "hasMore": true, "cursor": "o1" })
    );
    let statement = app
        .engine
        .queries()
        .into_iter()
        .find(|q| q.name == "people.cohort")
        .expect("the cohort statement");
    assert!(statement.sql.contains(&project_id), "{}", statement.sql);

    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId={project_id}&cohortId={cohort_id}&limit=1&cursor=o1"
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["userId"], "u-ada");
    assert_eq!(body["pagination"]["hasMore"], false);

    // A cohort page is an offset, and reaches 500 people at most.
    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId={project_id}&cohortId={cohort_id}&cursor=50"
        ))
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    let (status, body) = app
        .get(&format!(
            "/panel/people?projectId={project_id}&cohortId={cohort_id}&cursor=o490&limit=20"
        ))
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    assert_eq!(body["error"]["message"], "Narrow the search to see further");
}

#[tokio::test]
async fn the_list_answers_404_503_and_502() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (status, body) = app.get("/panel/people?projectId=pnp_does_not_exist").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let (project_id, _) = app.website(&fresh("People ")).await;
    let stateless = panel(db).like(&app).without_project_state().build();
    let (status, body) = stateless
        .get(&format!("/panel/people?projectId={project_id}"))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    assert_eq!(body["error"]["message"], "People are not configured here");

    app.project_state
        .failing
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let (status, body) = app
        .get(&format!("/panel/people?projectId={project_id}"))
        .await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "UPSTREAM_ERROR");
}

/// A project with one person (`u-ada`, anonymous ids `a-1` and `a-2`) and
/// their activity and one recording in the engine.
async fn profile_app(app: &TestApp) -> (String, String) {
    let (project_id, _) = app.website(&fresh("Profile ")).await;
    let session_id = fresh("s-");
    app.project_state.with(|data| {
        data.people = vec![person("u-ada", Some("ada@example.com"), &["a-1", "a-2"])];
    });
    Canned {
        sessions: vec![session_row(&session_id, "u-ada", Some("u-ada"))],
        session_chunks: vec![json!({ "session_id": session_id, "chunks": 2 })],
        events: vec![
            event_row("evt-2", "Signed up", "2026-11-27 10:04:00", &session_id),
            event_row("evt-1", "$pageview", "2026-11-27 10:00:00", &session_id),
        ],
        count: Some(42),
        ..Canned::default()
    }
    .install(app);
    (project_id, session_id)
}

#[tokio::test]
async fn a_profile_carries_its_activity_and_recordings() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project_id, session_id) = profile_app(&app).await;

    // By an anonymous id: the person it is linked to.
    let profile = read(&app, &format!("/panel/people/a-2?projectId={project_id}")).await;
    assert_eq!(profile["projectId"], project_id.as_str());
    assert_eq!(profile["person"]["userId"], "u-ada");
    assert_eq!(profile["eventCount90d"], 42);
    let events = profile["recentEvents"].as_array().expect("events");
    assert_eq!(events.len(), 2);
    assert_eq!(events[0]["eventId"], "evt-2");
    assert_eq!(events[0]["name"], "Signed up");
    assert_eq!(events[0]["ts"], "2026-11-27T10:04:00.000Z");
    assert_eq!(events[0]["properties"], json!({ "plan": "pro" }));
    let sessions = profile["sessions"].as_array().expect("sessions");
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["sessionId"], session_id.as_str());
    assert_eq!(sessions[0]["hasRecording"], true);
    assert_eq!(sessions[0]["chunkCount"], 2);
    assert_eq!(sessions[0]["favorite"], false);
    // The activity is the person's, by their user id.
    let feed = app
        .engine
        .queries()
        .into_iter()
        .find(|q| q.name == "activity.events")
        .expect("the activity statement");
    assert!(feed.sql.contains("'u-ada'"), "{}", feed.sql);

    // Without `panel_recordings:read`: the activity, no recordings.
    let viewer = panel(db)
        .like(&app)
        .permissions(&[keys::PANEL_PEOPLE_READ])
        .build();
    let before = app.engine.query_count();
    let profile = read(
        &viewer,
        &format!("/panel/people/u-ada?projectId={project_id}"),
    )
    .await;
    assert_eq!(profile["sessions"], json!([]));
    assert_eq!(profile["recentEvents"].as_array().map(Vec::len), Some(2));
    let later: Vec<String> = app.engine.queries()[before..]
        .iter()
        .map(|q| q.name.clone())
        .collect();
    assert!(!later.contains(&"sessions.list".to_owned()), "{later:?}");

    // Unknown person, unknown project.
    let (status, body) = app
        .get(&format!("/panel/people/u-nobody?projectId={project_id}"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .get("/panel/people/u-ada?projectId=pnp_does_not_exist")
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_profile_answers_503_without_the_state_or_the_engine_and_502_when_it_fails() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project_id, _) = profile_app(&app).await;
    let path = format!("/panel/people/u-ada?projectId={project_id}");

    let stateless = panel(db.clone()).like(&app).without_project_state().build();
    let (status, body) = stateless.get(&path).await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    let engineless = panel(db).like(&app).without_engine().build();
    let (status, body) = engineless.get(&path).await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );

    app.engine.push_failure("the store is down");
    let (status, body) = app.get(&path).await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "UPSTREAM_ERROR");
    assert_eq!(
        body["error"]["message"],
        "The analytics store did not answer"
    );
}

#[tokio::test]
async fn the_crm_card_finds_people_by_email_in_every_project() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (_, session_id) = profile_app(&app).await;

    let card = read(&app, "/panel/people/by-email?email=%20Ada@Example.com%20").await;
    let people = card["people"].as_array().expect("people");
    // Every project the state is asked about answers this person here.
    assert!(!people.is_empty(), "{card}");
    for found in people {
        assert_eq!(found["person"]["email"], "ada@example.com");
        assert!(found["projectId"].is_string());
        assert!(found["projectName"].is_string());
        assert_eq!(found["recentEvents"].as_array().map(Vec::len), Some(2));
        assert_eq!(found["sessions"][0]["sessionId"], session_id.as_str());
    }
    // Trimmed and lower-cased before the state matches it.
    let asked = app.project_state.calls_of("find_by_email");
    assert!(asked.iter().all(|(_, email)| email == "ada@example.com"));
    assert_eq!(asked.len(), people.len());

    // `people:read` alone (the CRM card): profiles and events, no recordings.
    let crm = panel(db.clone())
        .like(&app)
        .permissions(&[keys::PEOPLE_READ])
        .build();
    let card = read(&crm, "/panel/people/by-email?email=ada@example.com").await;
    assert!(
        card["people"]
            .as_array()
            .expect("people")
            .iter()
            .all(|found| found["sessions"] == json!([])),
        "{card}"
    );

    // A failing engine leaves a card's activity empty instead of failing it.
    app.engine
        .answer_with(|_| Err("the store is down".to_owned()));
    let card = read(&app, "/panel/people/by-email?email=ada@example.com").await;
    assert!(
        card["people"]
            .as_array()
            .expect("people")
            .iter()
            .all(|found| found["recentEvents"] == json!([]) && found["sessions"] == json!([])),
        "{card}"
    );

    let stateless = panel(db).like(&app).without_project_state().build();
    let (status, body) = stateless
        .get("/panel/people/by-email?email=ada@example.com")
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
}

#[tokio::test]
async fn erasing_a_person_forgets_them_deletes_their_recordings_and_queues_the_rewrite() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master.clone()).build();
    let (project_id, session_id) = profile_app(&app).await;
    let key = chunk_key(&app.workspace_id, &project_id, &session_id, 0);
    let mut canned = Canned {
        sessions: vec![session_row(&session_id, "u-ada", Some("u-ada"))],
        session_chunks: vec![json!({ "session_id": session_id, "chunks": 1 })],
        manifest: vec![chunk_row(&key, 0)],
        ..Canned::default()
    };
    canned.clone().install(&app);
    weldsuite_ports::FileStore::put(
        &*app.replays,
        &key,
        b"\x1f\x8bchunk".to_vec(),
        &weldsuite_ports::PutOptions::content_type("application/gzip"),
    )
    .await
    .expect("a chunk");
    // A favourite keeps a copy of its chunks under `keep/`.
    let (status, body) = app
        .put(
            &format!("/panel/sessions/{session_id}/favorite"),
            &json!({ "projectId": project_id }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let keep = format!("keep/{}", key.split_once('/').expect("a tier").1);
    assert!(app.replays.keys().contains(&keep));

    canned.erasure_sessions = vec![json!({ "session_id": session_id })];
    canned.erasure_chunks = vec![
        json!({ "r2_key": key }),
        // A key of another workspace is never touched.
        json!({ "r2_key": chunk_key("ws_other", &project_id, &session_id, 1) }),
    ];
    canned.install(&app);

    let (status, body) = app
        .delete(&format!("/panel/people/a-1?projectId={project_id}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["data"],
        json!({ "userId": "u-ada", "erasedIdCount": 3, "recordingChunksDeleted": 1 })
    );
    // 1. The profile is gone and its ids are excluded from every query.
    let erased = app.project_state.calls_of("erase");
    assert_eq!(
        erased[0].1,
        json!({ "workspaceId": app.workspace_id, "projectId": project_id, "userIdOrAnonId": "a-1" })
    );
    let (status, _) = app
        .get(&format!("/panel/people/u-ada?projectId={project_id}"))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // 2-3. The recording, its keep copy and the favourite are gone.
    let left = app.replays.keys();
    assert!(!left.contains(&key) && !left.contains(&keep), "{left:?}");
    let kept = favorites(&db, &project_id).await;
    assert!(kept.is_empty(), "{kept:?}");
    // The sessions are looked up without the exclusion, by every id.
    let lookup = app
        .engine
        .queries()
        .into_iter()
        .find(|q| q.name == "erasure.sessions")
        .expect("the session lookup");
    for id in ["'a-1'", "'u-ada'", "'a-2'"] {
        assert!(lookup.sql.contains(id), "{id}: {}", lookup.sql);
    }
    // 4. The table rewrite is queued in the master ledger.
    assert_eq!(
        ledger(&master, &project_id).await,
        vec![
            ("a-1".to_owned(), false),
            ("a-2".to_owned(), false),
            ("u-ada".to_owned(), false),
        ]
    );
    // Visitor data never goes on the entity bus.
    let published = visitor_events(&app).await;
    assert!(published.is_empty(), "{published:?}");

    // Erasing again (someone unknown by now) still queues the id.
    let (status, body) = app
        .delete(&format!("/panel/people/a-1?projectId={project_id}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["userId"], Value::Null);
}

#[tokio::test]
async fn an_erasure_the_bucket_could_not_finish_is_502_and_still_queued() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master.clone()).build();
    let (project_id, _) = profile_app(&app).await;
    app.engine.push_failure("the store is down");

    let (status, body) = app
        .delete(&format!("/panel/people/u-ada?projectId={project_id}"))
        .await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "ERASURE_INCOMPLETE");
    assert_eq!(body["error"]["details"]["userId"], "u-ada");
    assert_eq!(body["error"]["details"]["erasedIdCount"], 3);
    // The profile is erased all the same, and the rewrite queued.
    let mut forgotten = false;
    app.project_state
        .with(|data| forgotten = data.people.is_empty());
    assert!(forgotten, "the profile is erased");
    assert_eq!(ledger(&master, &project_id).await.len(), 3);

    // Without the project state nothing is erased: 503.
    let stateless = panel(db).like(&app).without_project_state().build();
    let (status, body) = stateless
        .delete(&format!("/panel/people/u-ada?projectId={project_id}"))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    let (status, body) = app
        .delete("/panel/people/u-ada?projectId=pnp_does_not_exist")
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
