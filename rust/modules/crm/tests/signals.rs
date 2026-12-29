//! The WeldCRM Inbox (`/api/crm-signals`, ADR CRM-010): from an entity event
//! to a signal ([`sources::apply`]), and what a member sees and does with it
//! through the CRM router.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set
//! and returns early otherwise. The database is shared: every record gets a
//! fresh id and nothing is truncated; the tests take turns, since one
//! switches a kind off for the whole workspace.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use tokio::sync::{Mutex, MutexGuard};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    COMPANIES_READ, COMPANIES_SCOPE_ALL, COMPANIES_UPDATE, CONVERSATIONS_READ, INVOICES_READ,
    OPPORTUNITIES_READ, OPPORTUNITIES_SCOPE_ALL, PANEL_PEOPLE_READ, PEOPLE_READ, PEOPLE_SCOPE_ALL,
    PEOPLE_UPDATE, REACH_INBOX_READ, SETTINGS_MANAGE, SIGN_ENVELOPES_MANAGE, SIGN_ENVELOPES_READ,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_crm_domain::signals::rules::{self, Record, Rule, Trigger};
use weldsuite_crm_domain::signals::usage::{self, Found, Moved};
use weldsuite_crm_domain::signals::{Action, Kind, Settings, sources, store};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

/// Everything the Inbox can show, and changing people.
const SALES: &[&str] = &[
    COMPANIES_READ,
    COMPANIES_SCOPE_ALL,
    PEOPLE_READ,
    PEOPLE_SCOPE_ALL,
    PEOPLE_UPDATE,
    INVOICES_READ,
    SIGN_ENVELOPES_READ,
    SIGN_ENVELOPES_MANAGE,
    REACH_INBOX_READ,
    CONVERSATIONS_READ,
];

/// An empty list, and an event that changed no signal.
const NOTHING: [Value; 0] = [];
const NO_CHANGE: [store::Change; 0] = [];

fn app(db: &PgPool, user: &str, permissions: &[&str]) -> Router {
    let state = CrmState {
        services: CrmServices {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
        lookup: weldsuite_crm::CompanyLookup::default(),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let (db, user) = (db.clone(), user.to_owned());
    let api: Router = weldsuite_crm::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_crm_signals".to_owned()),
                    session_id: "sess_crm_signals".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_crm_signals".to_owned(),
                    clerk_org_id: Some("org_crm_signals".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

/// The signals `app` lists for `person`, walking every page.
async fn listed(app: &Router, query: &str, person: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut cursor = String::new();
    loop {
        let uri = format!("/api/crm-signals?limit=2&{query}{cursor}");
        let (status, body) = send(app, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        out.extend(body["data"].as_array().expect("rows").iter().cloned());
        let Some(next) = body["pagination"]["cursor"].as_str() else {
            break;
        };
        cursor = format!("&cursor={}", next.replace('=', "%3D").replace('+', "%2B"));
    }
    let mut ids: Vec<&str> = out.iter().filter_map(|row| row["id"].as_str()).collect();
    ids.sort_unstable();
    let all = ids.len();
    ids.dedup();
    assert_eq!(all, ids.len(), "a signal is on one page only");
    out.retain(|row| row["person"]["id"] == person);
    out
}

async fn tenant() -> Option<(MutexGuard<'static, ()>, PgPool)> {
    static TURN: Mutex<()> = Mutex::const_new(());
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    let turn = TURN.lock().await;
    Some((turn, master_pool(&url, 2).expect("tenant pool")))
}

/// A fresh id: ids are varchar(30), so `prefix` is at most 13 characters.
fn fresh(prefix: &str) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = OffsetDateTime::now_utc().unix_timestamp_nanos()
        + i128::from(NEXT.fetch_add(1, Ordering::Relaxed)) * 1_000_000_000;
    format!("{prefix}_{nanos:x}")
}

async fn run(db: &PgPool, sql: &str, values: &[&str]) {
    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql.to_owned()));
    for value in values {
        query = query.bind((*value).to_owned());
    }
    query.execute(db).await.expect("fixture");
}

/// A person `owner` keeps in the CRM, with the company they work at.
struct Customer {
    person: String,
    company: String,
    email: String,
}

async fn customer(db: &PgPool, owner: &str) -> Customer {
    let person = fresh("per");
    let company = fresh("com");
    let email = format!("{person}@example.com");
    run(
        db,
        "insert into companies (id, display_name, name, owner_id) values ($1, 'Acme', 'Acme', $2)",
        &[&company, owner],
    )
    .await;
    run(
        db,
        "insert into people (id, display_name, first_name, email, owner_id, in_crm, direct_phone) \
         values ($1, 'Jo Smit', 'Jo', $2, $3, true, '+31201234567')",
        &[&person, &email, owner],
    )
    .await;
    run(
        db,
        "insert into person_companies (id, person_id, company_id, is_primary) values ($1, $2, $3, true)",
        &[&fresh("pc"), &person, &company],
    )
    .await;
    Customer {
        person,
        company,
        email,
    }
}

/// An unpaid invoice to them, ten days past its due date.
async fn invoice(db: &PgPool, to: &Customer) -> String {
    let (party, id) = (fresh("par"), fresh("inv"));
    run(
        db,
        "insert into parties (id, company_id, person_id) values ($1, $2, $3)",
        &[&party, &to.company, &to.person],
    )
    .await;
    run(
        db,
        "insert into invoices (id, entity_id, contact_id, invoice_number, status, currency, \
         balance_due, total, issue_date, due_date) values ($1, 'ent', $2, '2026-041', 'overdue', \
         'EUR', 1210, 1210, now() - interval '40 days', now() - interval '10 days')",
        &[&id, &party],
    )
    .await;
    id
}

async fn event(db: &PgPool, name: &str, id: &str) -> Vec<store::Change> {
    sources::apply(db, name, id, OffsetDateTime::now_utc())
        .await
        .expect("applied")
}

#[tokio::test]
async fn an_overdue_invoice_is_one_signal_until_it_is_paid() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let id = invoice(&db, &who).await;

    let raised = event(&db, "invoice:overdue", &id).await;
    assert_eq!(raised.len(), 1);
    assert!(raised[0].created);
    assert_eq!(raised[0].event_data()["companyId"], who.company.as_str());
    assert_eq!(
        event(&db, "invoice:overdue", &id).await,
        NO_CHANGE,
        "the same event again changes nothing"
    );

    let app = app(&db, &owner, SALES);
    let rows = listed(&app, "kind=invoice_overdue", &who.person).await;
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row["suggestedAction"], "email");
    assert_eq!(row["company"]["name"], "Acme");
    assert_eq!(row["person"]["email"], who.email.as_str());
    assert_eq!(row["source"]["details"]["number"], "2026-041");
    assert_eq!(row["source"]["details"]["currency"], "EUR");
    assert_eq!(row["canAct"], true);

    // Paid, but the event isn't handled yet: it is gone from the list already.
    run(
        &db,
        "update invoices set status = 'paid', balance_due = 0 where id = $1",
        &[&id],
    )
    .await;
    assert_eq!(listed(&app, "", &who.person).await, NOTHING);
    let closed = event(&db, "payment:created", "pay_1").await;
    assert!(
        closed
            .iter()
            .any(|change| change.row.id == raised[0].row.id)
    );
    assert_eq!(raised[0].row.id, row["id"].as_str().unwrap_or_default());
}

#[tokio::test]
async fn a_member_sees_only_what_they_may_open() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let id = invoice(&db, &who).await;
    event(&db, "invoice:overdue", &id).await;

    // Someone else's customer, without `people:scope:all`.
    let other = app(&db, &fresh("user"), &[PEOPLE_READ, INVOICES_READ]);
    assert_eq!(listed(&other, "", &who.person).await, NOTHING);
    // Their own, but they may not read invoices.
    let no_books = app(&db, &owner, &[PEOPLE_READ, PEOPLE_UPDATE]);
    assert_eq!(listed(&no_books, "", &who.person).await, NOTHING);
    let uri = {
        let own = app(&db, &owner, &[PEOPLE_READ, INVOICES_READ]);
        let rows = listed(&own, "owner=me", &who.person).await;
        assert_eq!(rows.len(), 1);
        // Without `companies:read` the company stays out of it.
        assert_eq!(rows[0]["company"], Value::Null);
        assert_eq!(rows[0]["canAct"], false);
        format!(
            "/api/crm-signals/{}/dismiss",
            rows[0]["id"].as_str().expect("id")
        )
    };
    // Reading is not handling, and what they can't see isn't there.
    let reader = app(&db, &owner, &[PEOPLE_READ, INVOICES_READ]);
    assert_eq!(
        send(&reader, "POST", &uri, None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&no_books, "POST", &uri, None).await.0,
        StatusCode::NOT_FOUND
    );
    let stranger = app(&db, &owner, &[INVOICES_READ]);
    assert_eq!(
        send(&stranger, "GET", "/api/crm-signals", None).await.0,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn a_signal_is_snoozed_dismissed_and_put_back() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let id = invoice(&db, &who).await;
    let signal = event(&db, "invoice:overdue", &id).await[0].row.id.clone();
    let app = app(&db, &owner, SALES);
    let to = |step: &str| format!("/api/crm-signals/{signal}/{step}");
    let at = |days: i64| {
        let until = OffsetDateTime::now_utc() + Duration::days(days);
        json!({ "until": weldsuite_events::iso_timestamp(until) })
    };

    for days in [-1, 91] {
        let (status, _) = send(&app, "POST", &to("snooze"), Some(at(days))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, body) = send(&app, "POST", &to("snooze"), Some(at(40))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(listed(&app, "view=open", &who.person).await, NOTHING);
    assert_eq!(listed(&app, "view=snoozed", &who.person).await.len(), 1);
    // It is still there when it comes back, after its first 30 days.
    let later = OffsetDateTime::now_utc() + Duration::days(41);
    store::sweep(&db, later - Duration::days(1))
        .await
        .expect("swept");
    assert_eq!(listed(&app, "view=snoozed", &who.person).await.len(), 1);

    let (status, body) = send(&app, "POST", &to("act"), Some(json!({ "action": "email" }))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "acted");
    assert_eq!(body["data"]["action"], "email");
    assert_eq!(body["data"]["handledBy"], owner.as_str());
    let (status, _) = send(&app, "POST", &to("dismiss"), None).await;
    assert_eq!(status, StatusCode::CONFLICT, "a colleague was first");
    let bad = send(&app, "POST", &to("act"), Some(json!({ "action": "fax" }))).await;
    assert_eq!(bad.0, StatusCode::BAD_REQUEST);
    assert_eq!(listed(&app, "view=done", &who.person).await.len(), 1);

    // Handled: the same thing stays quiet for a while, then may come back.
    assert_eq!(event(&db, "invoice:overdue", &id).await, NO_CHANGE);
    let (status, _) = send(&app, "POST", &to("reopen"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed(&app, "", &who.person).await.len(), 1);
    send(&app, "POST", &to("dismiss"), None).await;
    let after = OffsetDateTime::now_utc() + Duration::days(31);
    let again = sources::apply(&db, "invoice:overdue", &id, after)
        .await
        .expect("applied");
    assert!(again[0].created);
    let (status, _) = send(&app, "POST", &to("reopen"), None).await;
    assert_eq!(status, StatusCode::CONFLICT, "a newer one is open");
}

#[tokio::test]
async fn signing_replies_and_support_raise_and_close() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let seller = app(&db, &owner, SALES);

    // A declined signature request, sent by a colleague.
    let envelope = fresh("env");
    run(
        &db,
        "insert into sign_envelopes (id, title, sender_user_id, status) values ($1, 'Contract', 'user_x', 'declined')",
        &[&envelope],
    )
    .await;
    run(
        &db,
        "insert into sign_recipients (id, envelope_id, email, status) values ($1, $2, upper($3), 'declined')",
        &[&fresh("rec"), &envelope, &who.email],
    )
    .await;
    event(&db, "sign_envelope:declined", &envelope).await;
    let rows = listed(&seller, "kind=sign_stalled", &who.person).await;
    assert_eq!(rows[0]["facts"], json!({ "outcome": "declined" }));
    assert_eq!(rows[0]["source"]["details"]["title"], "Contract");
    let without_manage: Vec<&str> = SALES
        .iter()
        .copied()
        .filter(|key| *key != SIGN_ENVELOPES_MANAGE)
        .collect();
    let colleague = app(&db, &owner, &without_manage);
    assert_eq!(
        listed(&colleague, "kind=sign_stalled", &who.person).await,
        NOTHING,
        "a request someone else sent is theirs"
    );

    // Two replies: only the latest asks for an answer.
    let mut replies = Vec::new();
    for label in ["interested", "meeting_request"] {
        let id = fresh("msg");
        run(
            &db,
            "insert into reach_messages (id, direction, mailbox_id, message_id_header, from_email, to_email, label, subject) \
             values ($1, 'in', 'mb', $1, $2, 'us@example.com', $3, 'Re: hello')",
            &[&id, &who.email, label],
        )
        .await;
        event(&db, "reach_reply:classified", &id).await;
        replies.push(id);
    }
    let rows = listed(&seller, "kind=reply_interested", &who.person).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["source"]["id"], replies[1].as_str());
    run(
        &db,
        "update reach_messages set handled_at = now() where id = $1",
        &[&replies[1]],
    )
    .await;
    assert_eq!(
        listed(&seller, "kind=reply_interested", &who.person).await,
        NOTHING,
        "answered in WeldReach"
    );

    // A conversation that is late and rated 1.
    let conversation = fresh("conv");
    run(
        &db,
        "insert into desk_conversations (id, conversation_number, state, email, sla_status, rating, rated_at) \
         select $1, coalesce(max(conversation_number), 0) + 1, 'open', $2, 'breached', 1, now() \
         from desk_conversations",
        &[&conversation, &who.email],
    )
    .await;
    event(&db, "desk_conversation:sla_breached", &conversation).await;
    let rows = listed(&seller, "", &who.person).await;
    let kinds: Vec<&str> = rows.iter().filter_map(|row| row["kind"].as_str()).collect();
    assert!(kinds.contains(&"support_late") && kinds.contains(&"support_unhappy"));
    run(
        &db,
        "update desk_conversations set state = 'closed', rating = 5 where id = $1",
        &[&conversation],
    )
    .await;
    let closed = event(&db, "desk_conversation:state_changed", &conversation).await;
    assert_eq!(closed.len(), 2);

    // The request is signed after all, and the person is deleted.
    let signed = event(&db, "sign_envelope:completed", &envelope).await;
    assert_eq!(signed.len(), 1);
    event(&db, "person:deleted", &who.person).await;
    let left: i64 = sqlx::query_scalar("select count(*) from crm_signals where person_id = $1")
        .bind(&who.person)
        .fetch_one(&db)
        .await
        .expect("count");
    assert_eq!(left, 0);
}

#[tokio::test]
async fn an_old_rating_is_not_news() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let who = customer(&db, &fresh("user")).await;
    let conversation = fresh("conv");
    run(
        &db,
        "insert into desk_conversations (id, conversation_number, state, email, rating, rated_at) \
         select $1, coalesce(max(conversation_number), 0) + 1, 'open', $2, 1, now() - interval '20 days' \
         from desk_conversations",
        &[&conversation, &who.email],
    )
    .await;
    assert_eq!(
        event(&db, "desk_conversation:updated", &conversation).await,
        NO_CHANGE
    );
    run(
        &db,
        "update desk_conversations set rated_at = now() where id = $1",
        &[&conversation],
    )
    .await;
    assert_eq!(
        event(&db, "desk_conversation:updated", &conversation)
            .await
            .len(),
        1
    );
}

#[tokio::test]
async fn a_kind_that_is_off_is_not_raised_or_shown() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let first = invoice(&db, &who).await;
    event(&db, "invoice:overdue", &first).await;
    let mut may = SALES.to_vec();
    may.push(SETTINGS_MANAGE);
    let admin = app(&db, &owner, &may);
    let switch = |on: bool| Some(json!({ "signals": { "kinds": { "invoice_overdue": on } } }));

    let (status, body) = send(&admin, "PUT", "/api/crm-settings", switch(false)).await;
    let shown = listed(&admin, "", &who.person).await;
    let second = invoice(&db, &who).await;
    let raised = event(&db, "invoice:overdue", &second).await;
    // On again before anything can fail: the settings are everyone's.
    let (_, after) = send(&admin, "PUT", "/api/crm-settings", switch(true)).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["signals"]["kinds"]["invoice_overdue"], false);
    assert_eq!(body["data"]["signals"]["kinds"]["support_late"], true);
    assert_eq!(shown, NOTHING);
    assert_eq!(raised, NO_CHANGE);
    assert_eq!(after["data"]["signals"]["kinds"]["invoice_overdue"], true);
    assert_eq!(listed(&admin, "", &who.person).await.len(), 1);
}

/// One check of `project` that found these changes, in percent.
async fn check(
    db: &PgPool,
    project: &str,
    settings: &Settings,
    moved: &[(usage::Customer, i64)],
) -> Vec<store::Change> {
    let found = Found {
        moved: moved
            .iter()
            .map(|(customer, percent)| Moved {
                customer: customer.clone(),
                percent: *percent,
            })
            .collect(),
        complete: true,
    };
    usage::record(db, project, settings, found, OffsetDateTime::now_utc())
        .await
        .expect("recorded")
}

/// Every open usage signal `app` lists.
async fn usage_rows(app: &Router) -> Vec<Value> {
    let mut rows = Vec::new();
    for kind in ["usage_up", "usage_down"] {
        let uri = format!("/api/crm-signals?limit=100&kind={kind}");
        let (status, body) = send(app, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        rows.extend(body["data"].as_array().expect("rows").iter().cloned());
    }
    rows
}

#[tokio::test]
async fn usage_is_one_signal_per_customer_and_closes_when_it_is_back() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let other = customer(&db, &owner).await;
    let project = fresh("pnp");
    run(
        &db,
        "insert into panel_projects (id, name, token, settings, created_by_user_id) values ($1, 'Shop', $1, '{}', 'user_x')",
        &[&project],
    )
    .await;
    let settings = Settings::from_stored(None);
    let company = usage::Customer::Company(who.company.clone());
    let person = usage::Customer::Person(who.person.clone());
    let second = usage::Customer::Company(other.company.clone());

    // People are off until an admin turns them on.
    let raised = check(
        &db,
        &project,
        &settings,
        &[
            (company.clone(), 60),
            (company.clone(), 40),
            (second.clone(), -50),
            (person.clone(), 80),
        ],
    )
    .await;
    assert_eq!(raised.len(), 2);
    let of = |rows: &[Value], id: &str| -> Vec<Value> {
        rows.iter()
            .filter(|row| row["company"]["id"] == id)
            .cloned()
            .collect()
    };
    let mut may = SALES.to_vec();
    may.push(PANEL_PEOPLE_READ);
    let seller = app(&db, &owner, &may);
    let up = of(&usage_rows(&seller).await, &who.company);
    assert_eq!(up.len(), 1, "{up:?}");
    assert_eq!(up[0]["facts"], json!({ "change": 60 }));
    assert_eq!(up[0]["source"]["details"]["title"], "Shop");
    let others = usage_rows(&app(&db, &owner, SALES)).await;
    assert_eq!(others, NOTHING, "usage needs WeldPanel's people");

    // The next day: one goes from up to down, the other is back.
    check(&db, &project, &settings, &[(company, -30)]).await;
    let left = usage_rows(&seller).await;
    let now = of(&left, &who.company);
    assert_eq!(now.len(), 1, "{now:?}");
    assert_eq!(now[0]["kind"], "usage_down");
    assert_eq!(of(&left, &other.company), NOTHING);
}

#[tokio::test]
async fn usage_of_a_person_never_says_less_and_stops_when_they_object() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let project = fresh("pnp");
    run(
        &db,
        "insert into panel_projects (id, name, token, settings, created_by_user_id) values ($1, 'Shop', $1, '{}', 'user_x')",
        &[&project],
    )
    .await;
    let settings = Settings::from_stored(Some(&json!({ "usagePeople": true })));
    assert!(settings.shows(Kind::UsageUp));
    let person = usage::Customer::Person(who.person.clone());
    let less = check(&db, &project, &settings, &[(person.clone(), -90)]).await;
    assert_eq!(less, NO_CHANGE);
    let raised = check(&db, &project, &settings, &[(person.clone(), 90)]).await;
    let id = raised[0].row.id.clone();
    assert_eq!(raised[0].row.company_id, None);

    let mut may = SALES.to_vec();
    may.push(PANEL_PEOPLE_READ);
    let seller = app(&db, &owner, &may);
    let mute = format!("/api/crm-signals/{id}/mute");
    let (status, _) = send(&app(&db, &owner, SALES), "POST", &mute, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, body) = send(&seller, "POST", &mute, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "muted");
    let again = check(&db, &project, &settings, &[(person.clone(), 95)]).await;
    assert_eq!(again, NO_CHANGE);
    // Their erasure keeps the objection, and the sweep does too.
    usage::forget_person(&db, &project, &who.person)
        .await
        .expect("forgotten");
    store::sweep(&db, OffsetDateTime::now_utc() + Duration::days(400))
        .await
        .expect("swept");
    assert_eq!(
        check(&db, &project, &settings, &[(person.clone(), 95)]).await,
        NO_CHANGE
    );

    // Undone: the signal is back, and an erasure takes it.
    let (status, body) = send(
        &seller,
        "POST",
        &format!("/api/crm-signals/{id}/reopen"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    usage::forget_person(&db, &project, &who.person)
        .await
        .expect("forgotten");
    let (status, _) = send(&seller, "POST", &mute, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Only a usage signal can be turned off.
    let bill = invoice(&db, &who).await;
    let bill = event(&db, "invoice:overdue", &bill).await[0].row.id.clone();
    let (status, _) = send(
        &seller,
        "POST",
        &format!("/api/crm-signals/{bill}/mute"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_sweep_expires_and_forgets() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let who = customer(&db, &fresh("user")).await;
    let id = invoice(&db, &who).await;
    let signal = event(&db, "invoice:overdue", &id).await[0].row.clone();
    let state = || async {
        sqlx::query_scalar::<_, String>("select status from crm_signals where id = $1")
            .bind(&signal.id)
            .fetch_optional(&db)
            .await
            .expect("status")
    };
    let swept = store::sweep(&db, OffsetDateTime::now_utc())
        .await
        .expect("swept");
    assert!(swept.next.is_some_and(|next| next <= signal.expires_at));
    assert_eq!(state().await.as_deref(), Some("open"));
    store::sweep(&db, signal.expires_at).await.expect("swept");
    assert_eq!(state().await.as_deref(), Some("expired"));
    store::sweep(&db, signal.expires_at + Duration::days(91))
        .await
        .expect("swept");
    assert_eq!(state().await, None);
}

// ── Rules a workspace writes itself (ADR CRM-012) ────────────────────────────

/// Changes the settings and sees deals, next to what [`SALES`] may.
const ADMIN: &[&str] = &[
    COMPANIES_READ,
    COMPANIES_SCOPE_ALL,
    PEOPLE_READ,
    PEOPLE_SCOPE_ALL,
    PEOPLE_UPDATE,
    INVOICES_READ,
    OPPORTUNITIES_READ,
    OPPORTUNITIES_SCOPE_ALL,
    SETTINGS_MANAGE,
];

const RULES: &str = "/api/crm-signals/rules";

/// Saves a rule and returns its id. Its own pipeline, status or field keeps
/// the shared database's other records out of it.
async fn add_rule(app: &Router, rule: Value) -> String {
    let (status, body) = send(app, "POST", RULES, Some(rule)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["data"]["id"].as_str().expect("id").to_owned()
}

async fn delete_rule(app: &Router, id: &str) {
    let (status, body) = send(app, "DELETE", &format!("{RULES}/{id}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
}

/// The open signals of one rule.
async fn of_rule(app: &Router, rule: &str) -> Vec<Value> {
    let uri = format!("/api/crm-signals?rule={rule}&limit=100");
    let (status, body) = send(app, "GET", &uri, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["data"].as_array().expect("rows").clone()
}

/// An open deal of theirs, made `days` ago.
async fn deal(db: &PgPool, of: &Customer, owner: &str, pipeline: &str, days: &str) -> String {
    let id = fresh("opp");
    run(
        db,
        "insert into crm_opportunities (id, name, customer_id, primary_person_id, amount, stage, \
         status, pipeline, owner_id, created_at) \
         values ($1, 'New website', $2, $3, 5000, 'proposal', 'open', $4, $5, \
         now() - ($6 || ' days')::interval)",
        &[&id, &of.company, &of.person, pipeline, owner, days],
    )
    .await;
    id
}

#[tokio::test]
async fn a_rule_finds_the_deals_that_stand_still_until_they_move() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let pipeline = fresh("pip");
    let stuck = deal(&db, &who, &owner, &pipeline, "20").await;
    let moved = deal(&db, &who, &owner, &pipeline, "20").await;
    deal(&db, &who, &owner, &pipeline, "3").await;
    run(
        &db,
        "insert into audit_logs (id, entity_type, entity_id, action, description, created_at) \
         values ($1, 'opportunity', $2, 'stage_changed', '', now() - interval '2 days')",
        &[&fresh("aud"), &moved],
    )
    .await;

    let admin = app(&db, &owner, ADMIN);
    let rule = json!({
        "name": "Deal stands still", "trigger": "deal_stuck", "days": 14, "action": "call",
        "pipelineId": pipeline, "subject": "not for a call",
    });
    let preview = send(
        &admin,
        "POST",
        &format!("{RULES}/preview"),
        Some(rule.clone()),
    )
    .await;
    assert_eq!(preview.1["data"]["matches"], 1);
    let id = add_rule(&admin, rule).await;

    // Found as soon as the rule is saved, and once.
    let rows = of_rule(&admin, &id).await;
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row["kind"], "rule");
    assert_eq!(row["source"]["id"], stuck.as_str());
    assert_eq!(row["source"]["details"]["title"], "New website");
    assert_eq!(row["rule"]["name"], "Deal stands still");
    assert_eq!(row["rule"]["subject"], Value::Null);
    assert_eq!(row["suggestedAction"], "call");
    assert_eq!(row["person"]["id"], who.person.as_str());
    assert_eq!(row["company"]["id"], who.company.as_str());
    assert_eq!(row["facts"]["days"], 14);
    let now = OffsetDateTime::now_utc();
    let again = rules::check(&db, now).await.expect("checked");
    assert_eq!(again, Some(Vec::new()));

    // A member who may not read deals doesn't see it, nor someone else's.
    let no_deals = app(&db, &owner, SALES);
    assert_eq!(of_rule(&no_deals, &id).await, NOTHING);
    let own_only = [SALES, &[OPPORTUNITIES_READ]].concat();
    assert_eq!(
        of_rule(&app(&db, &fresh("user"), &own_only), &id).await,
        NOTHING
    );
    assert_eq!(of_rule(&app(&db, &owner, &own_only), &id).await.len(), 1);

    // It moves: the event closes the signal.
    run(
        &db,
        "insert into audit_logs (id, entity_type, entity_id, action, description) \
         values ($1, 'opportunity', $2, 'stage_changed', '')",
        &[&fresh("aud"), &stuck],
    )
    .await;
    let closed = event(&db, "opportunity:stage_changed", &stuck).await;
    assert_eq!(closed.len(), 1);
    assert_eq!(closed[0].row.status, "closed");
    assert_eq!(of_rule(&admin, &id).await, NOTHING);
    delete_rule(&admin, &id).await;
}

/// Seven customers of ninety days old, and what was said with each of them.
async fn quiet_customers(db: &PgPool, owner: &str, status: &str) -> Vec<Customer> {
    let mut who = Vec::new();
    for _ in 0..7 {
        let one = customer(db, owner).await;
        run(
            db,
            "update companies set status = $2, email = $1 || '@company.test', \
             created_at = now() - interval '90 days' where id = $1",
            &[&one.company, status],
        )
        .await;
        run(
            db,
            "update people set created_at = now() - interval '90 days' where id = $1",
            &[&one.person],
        )
        .await;
        who.push(one);
    }
    run(
        db,
        "insert into mail_accounts (id, name, email) \
         values ('acc_rules', 'Me', 'me@workspace.test') on conflict (id) do nothing",
        &[],
    )
    .await;
    let mail = "insert into mail_messages (id, account_id, message_id, \"from\", \"to\", is_read, \
         has_attachments, sent_date, is_draft) values ($1, 'acc_rules', $1, \
         jsonb_build_object('email', $2::text), \
         jsonb_build_array(jsonb_build_object('email', upper($3::text))), true, false, \
         now() - ($4 || ' days')::interval, $5::boolean)";
    let me = "me@workspace.test";
    // 0: nothing. 1: we wrote. 2: they wrote. 3: long ago. 4: only a draft.
    let to = |i: usize| who[i].email.as_str();
    run(db, mail, &[&fresh("msg"), me, to(1), "5", "false"]).await;
    run(db, mail, &[&fresh("msg"), to(2), me, "5", "false"]).await;
    run(db, mail, &[&fresh("msg"), me, to(3), "45", "false"]).await;
    run(db, mail, &[&fresh("msg"), me, to(4), "5", "true"]).await;
    // 5: a call on the company. 6: a mail to the company's own address.
    run(
        db,
        "insert into crm_activities (id, type, subject, customer_id, assigned_to_id, status) \
         values ($1, 'call', 'Call', $2, 'me', 'completed')",
        &[&fresh("act"), &who[5].company],
    )
    .await;
    let general = format!("{}@company.test", who[6].company);
    run(db, mail, &[&fresh("msg"), me, &general, "5", "false"]).await;
    who
}

#[tokio::test]
async fn a_rule_finds_the_customers_nobody_was_in_touch_with() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let status = fresh("st");
    let who = quiet_customers(&db, &owner, &status).await;
    let admin = app(&db, &owner, ADMIN);
    let id = add_rule(
        &admin,
        json!({ "name": "Quiet", "trigger": "no_contact", "days": 30, "action": "email",
                "companyStatus": status, "subject": "Hello", "body": "How are you?" }),
    )
    .await;
    let mut found: Vec<String> = of_rule(&admin, &id)
        .await
        .iter()
        .map(|row| row["company"]["id"].as_str().unwrap_or_default().to_owned())
        .collect();
    found.sort_unstable();
    let mut quiet = [0, 3, 4].map(|i| who[i].company.clone());
    quiet.sort_unstable();
    assert_eq!(found, quiet);

    // Dismissed stays quiet; a contact closes the next one.
    let rows = of_rule(&admin, &id).await;
    let uri = |row: &Value, step: &str| {
        format!(
            "/api/crm-signals/{}/{step}",
            row["id"].as_str().expect("id")
        )
    };
    let dismissed = send(&admin, "POST", &uri(&rows[0], "dismiss"), None).await;
    assert_eq!(dismissed.0, StatusCode::FORBIDDEN, "no companies:update");
    let editor = app(&db, &owner, &[ADMIN, &[COMPANIES_UPDATE]].concat());
    let dismissed = send(&editor, "POST", &uri(&rows[0], "dismiss"), None).await;
    assert_eq!(dismissed.0, StatusCode::OK);
    let now = OffsetDateTime::now_utc();
    rules::check(&db, now).await.expect("checked");
    assert_eq!(of_rule(&admin, &id).await.len(), 2);
    let next = rows[1]["company"]["id"].as_str().expect("company");
    run(
        &db,
        "insert into crm_activities (id, type, subject, customer_id, assigned_to_id, status) \
         values ($1, 'meeting', 'Demo', $2, 'me', 'planned')",
        &[&fresh("act"), next],
    )
    .await;
    let changes = rules::check(&db, now)
        .await
        .expect("checked")
        .expect("a rule");
    assert_eq!(changes.len(), 1);
    assert_eq!(of_rule(&admin, &id).await.len(), 1);

    // For people it looks at the person, whoever they work for.
    let people = Rule {
        id: "try".to_owned(),
        name: "People".to_owned(),
        enabled: true,
        trigger: Trigger::NoContact,
        days: 30,
        record: Record::Person,
        field_id: None,
        company_status: None,
        pipeline_id: None,
        min_amount: None,
        action: Action::Task,
        subject: None,
        body: None,
    };
    assert!(rules::count(&db, &people, now).await.expect("counted") >= 4);
    delete_rule(&admin, &id).await;
}

#[tokio::test]
async fn a_rule_follows_deals_and_quotes_by_their_dates() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let who = customer(&db, &owner).await;
    let pipeline = fresh("pip");
    let dated = |status: &'static str, column: &'static str, days: &'static str| {
        let (db, who, owner, pipeline) = (&db, &who, &owner, &pipeline);
        async move {
            let id = deal(db, who, owner, pipeline, "100").await;
            let sql = format!(
                "update crm_opportunities set status = $2, \
                 {column} = now() + ($3 || ' days')::interval where id = $1"
            );
            run(db, &sql, &[&id, status, days]).await;
            id
        }
    };
    let soon = dated("open", "close_date", "5").await;
    let late = dated("open", "close_date", "-10").await;
    let won = dated("won", "actual_close_date", "-31").await;
    dated("won", "actual_close_date", "-60").await;
    dated("lost", "close_date", "-10").await;

    let admin = app(&db, &owner, ADMIN);
    for (trigger, days, expected) in [
        ("deal_closing", 7, &soon),
        ("deal_overdue", 7, &late),
        ("deal_won", 30, &won),
    ] {
        let rule = json!({ "name": trigger, "trigger": trigger, "days": days, "action": "task",
                           "pipelineId": pipeline, "minAmount": 5000 });
        let id = add_rule(&admin, rule).await;
        let rows = of_rule(&admin, &id).await;
        assert_eq!(rows.len(), 1, "{trigger}");
        assert_eq!(rows[0]["source"]["id"], expected.as_str(), "{trigger}");
        delete_rule(&admin, &id).await;
        assert_eq!(of_rule(&admin, &id).await, NOTHING);
    }

    // Only these quotes are worth a billion.
    let quote = |status: &'static str, sent: &'static str, valid: &'static str| {
        let (db, who) = (&db, &who);
        async move {
            let id = fresh("quo");
            run(
                db,
                "insert into crm_quotes (id, quote_number, name, customer_id, counterparty_id, \
                 line_items, subtotal, total, valid_from, valid_until, status, sent_at) values \
                 ($1, 'Q-1', 'Website', 'par_none', $2, '[]', 1000000000, 1000000000, now(), \
                 now() + ($3 || ' days')::interval, $4, now() - ($5 || ' days')::interval)",
                &[&id, &who.company, valid, status, sent],
            )
            .await;
            id
        }
    };
    let waiting = quote("sent", "9", "20").await;
    let expiring = quote("viewed", "2", "3").await;
    quote("accepted", "9", "3").await;
    quote("sent", "9", "-3").await;
    for (trigger, days, expected) in [
        ("quote_waiting", 7, &waiting),
        ("quote_expiring", 5, &expiring),
    ] {
        let rule = json!({ "name": trigger, "trigger": trigger, "days": days, "action": "email",
                           "minAmount": 1_000_000_000 });
        let id = add_rule(&admin, rule).await;
        let rows = of_rule(&admin, &id).await;
        assert_eq!(rows.len(), 1, "{trigger}");
        assert_eq!(rows[0]["source"]["id"], expected.as_str(), "{trigger}");
        assert_eq!(rows[0]["source"]["details"]["number"], "Q-1");
        assert_eq!(rows[0]["company"]["id"], who.company.as_str());
        run(
            &db,
            "update crm_quotes set status = 'accepted' where id = $1",
            &[expected],
        )
        .await;
        assert_eq!(event(&db, "quote:accepted", expected).await.len(), 1);
        delete_rule(&admin, &id).await;
    }
}

#[tokio::test]
async fn a_rule_watches_a_date_the_workspace_keeps() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let field = fresh("cfd");
    run(
        &db,
        "insert into custom_field_definitions (id, entity_type, name, slug, field_type) \
         values ($1, 'company', 'Contract ends', $1, 'date')",
        &[&field],
    )
    .await;
    let mut companies = Vec::new();
    for days in ["45", "90", "-5"] {
        let who = customer(&db, &owner).await;
        run(
            &db,
            "insert into custom_field_values (id, field_id, entity_type, entity_id, value_date) \
             values ($1, $2, 'company', $3, now() + ($4 || ' days')::interval)",
            &[&fresh("cfv"), &field, &who.company, days],
        )
        .await;
        companies.push(who.company);
    }
    let admin = app(&db, &owner, ADMIN);
    let rule = |field: &str, enabled: bool| {
        json!({ "name": "Contract ends", "trigger": "date_near", "days": 60, "action": "task",
                "fieldId": field, "enabled": enabled })
    };
    let (status, body) = send(&admin, "POST", RULES, Some(rule("cfd_none", true))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let id = add_rule(&admin, rule(&field, true)).await;
    let rows = of_rule(&admin, &id).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["company"]["id"], companies[0].as_str());
    assert_eq!(rows[0]["source"]["details"]["field"], "Contract ends");
    assert!(rows[0]["source"]["details"]["dueDate"].is_string());

    // Switched off, even after its field is gone, its signals leave the Inbox.
    run(
        &db,
        "update custom_field_definitions set deleted_at = now() where id = $1",
        &[&field],
    )
    .await;
    let uri = format!("{RULES}/{id}");
    let (status, body) = send(&admin, "PUT", &uri, Some(rule(&field, false))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["enabled"], false);
    assert_eq!(of_rule(&admin, &id).await, NOTHING);
    delete_rule(&admin, &id).await;
}

#[tokio::test]
async fn only_an_admin_changes_rules_and_the_other_settings_keep_them() {
    let Some((_turn, db)) = tenant().await else {
        return;
    };
    let owner = fresh("user");
    let admin = app(&db, &owner, ADMIN);
    let member = app(&db, &owner, SALES);
    let rule = json!({ "name": "Late", "trigger": "deal_overdue", "days": 1, "action": "call",
                       "pipelineId": fresh("pip") });
    let (status, _) = send(&member, "POST", RULES, Some(rule.clone())).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for wrong in [
        json!({ "days": 0 }),
        json!({ "days": 366 }),
        json!({ "action": "open" }),
        json!({ "trigger": "full_moon" }),
        json!({ "name": "  " }),
    ] {
        let mut body = rule.clone();
        for (key, value) in wrong.as_object().expect("object") {
            body[key] = value.clone();
        }
        let (status, answer) = send(&admin, "POST", RULES, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    }
    let id = add_rule(&admin, rule.clone()).await;
    let uri = format!("{RULES}/{id}");
    let mut other = rule.clone();
    other["trigger"] = json!("deal_won");
    assert_eq!(
        send(&admin, "PUT", &uri, Some(other)).await.0,
        StatusCode::BAD_REQUEST
    );

    // Switching a kind off and on leaves the rules alone.
    for on in [false, true] {
        let body = json!({ "signals": { "kinds": { "support_late": on } } });
        let (status, _) = send(&admin, "PUT", "/api/crm-settings", Some(body)).await;
        assert_eq!(status, StatusCode::OK);
    }
    let (status, body) = send(&member, "GET", RULES, None).await;
    assert_eq!(status, StatusCode::OK);
    let rules = body["data"].as_array().expect("rules");
    assert!(rules.iter().any(|rule| rule["id"] == id.as_str()));
    delete_rule(&admin, &id).await;
    assert_eq!(
        send(&admin, "DELETE", &uri, None).await.0,
        StatusCode::NOT_FOUND
    );
}
