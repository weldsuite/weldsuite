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
    COMPANIES_READ, COMPANIES_SCOPE_ALL, CONVERSATIONS_READ, INVOICES_READ, PANEL_PEOPLE_READ,
    PEOPLE_READ, PEOPLE_SCOPE_ALL, PEOPLE_UPDATE, REACH_INBOX_READ, SETTINGS_MANAGE,
    SIGN_ENVELOPES_MANAGE, SIGN_ENVELOPES_READ,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_crm_domain::signals::usage::{self, Found, Moved};
use weldsuite_crm_domain::signals::{Kind, Settings, sources, store};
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
