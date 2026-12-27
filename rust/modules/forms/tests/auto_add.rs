//! WeldCRM's auto-add of the people who submit a form, through the
//! `forms.process-response` job on a real tenant database: who a response
//! adds, and the responses that add nobody.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_forms::{
    FormsState, ProcessResponseJob, ProcessResponseParams, TenantDb, TenantResolver, process_steps,
};
use weldsuite_ports::BoxFuture;

struct OneTenant(PgPool);

impl TenantResolver for OneTenant {
    fn tenant<'a>(&'a self, _reference: &'a str) -> BoxFuture<'a, Result<TenantDb, String>> {
        let tenant = TenantDb {
            db: self.0.clone(),
            workspace_id: "ws_forms_auto_add".to_owned(),
            clerk_org_id: None,
            suspended: false,
        };
        Box::pin(std::future::ready(Ok(tenant)))
    }
}

fn job(db: &PgPool) -> ProcessResponseJob {
    ProcessResponseJob {
        tenants: Arc::new(OneTenant(db.clone())),
        state: FormsState {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            master: None,
            files: None,
            cache: None,
            jobs: None,
            realtime: None,
            mail: None,
            http: None,
            tenants: None,
            outbound: weldsuite_mail_domain::outbound::OutboundBindings::default(),
            env: Arc::new(HashMap::new()),
            local_cache: Arc::default(),
            ai: None,
            domains: None,
        },
        request: http::Extensions::new(),
        steps: process_steps(),
    }
}

/// A published form with one contact question, and a response to it.
async fn seed(db: &PgPool, form: &str, email: &str, settings: &Value) {
    let definition = json!({
        "blocks": [
            { "id": "b_c", "ref": "c", "type": "contact_info", "title": "You", "properties": {} }
        ],
        "endings": [{ "id": "e_done", "ref": "thanks", "title": "Thanks" }],
    });
    sqlx::query(
        "insert into forms (id, title, status, definition, settings, access, owner_user_id) \
         values ($1, 'Contact', 'published', $2, $3, 'workspace', $4)",
    )
    .bind(form)
    .bind(&definition)
    .bind(settings)
    .bind(format!("user_{form}"))
    .execute(db)
    .await
    .expect("form");
    sqlx::query(
        "insert into form_versions (id, form_id, number, definition, published_by_user_id) \
         values ($1, $1, 1, $2, 'user')",
    )
    .bind(form)
    .bind(&definition)
    .execute(db)
    .await
    .expect("version");
    sqlx::query(
        "insert into form_responses (id, form_id, version_id, status, answers, started_at, submitted_at) \
         values ($1, $1, $1, 'completed', $2, now(), now())",
    )
    .bind(form)
    .bind(json!({ "b_c": { "firstName": "Jan", "lastName": "Jansen", "email": email } }))
    .execute(db)
    .await
    .expect("response");
}

async fn run(db: &PgPool, form: &str, mode: &str) {
    job(db)
        .run_inline(&ProcessResponseParams {
            clerk_org_id: "org_forms_auto_add".to_owned(),
            workspace_id: "ws_forms_auto_add".to_owned(),
            form_id: form.to_owned(),
            response_id: form.to_owned(),
            mode: mode.to_owned(),
            retry_integration_id: None,
        })
        .await
        .expect("the run");
}

/// `(in CRM, source, owner, last name)` of the person with this address.
type Person = (bool, Option<String>, Option<String>, Option<String>);

async fn person(db: &PgPool, email: &str) -> Option<Person> {
    sqlx::query_as("select in_crm, source, owner_id, last_name from people where email = $1")
        .bind(email)
        .fetch_optional(db)
        .await
        .expect("person")
}

#[tokio::test]
async fn a_submitted_form_adds_who_sent_it() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = PgPool::connect(&url).await.expect("tenant database");
    let id = weldsuite_kit::generate_id("t").to_lowercase();
    let tag = format!("fa{}", &id[id.len().saturating_sub(10)..]);
    let address = |who: &str| format!("{who}@{tag}.test");
    let form = |n: &str| format!("frm_{tag}{n}");

    // The owner of the form is a member: they own the person.
    let owner = format!("user_{}", form("a"));
    sqlx::query("insert into workspace_members (id, user_id, email) values ($1, $2, $3)")
        .bind(format!("wm_{tag}"))
        .bind(&owner)
        .bind(format!("owner@ours-{tag}.test"))
        .execute(&db)
        .await
        .expect("member");
    seed(&db, &form("a"), &address("jan"), &json!({})).await;
    run(&db, &form("a"), "submit").await;
    assert_eq!(
        person(&db, &address("jan")).await,
        Some((
            true,
            Some("weldforms".to_owned()),
            Some(owner),
            Some("Jansen".to_owned())
        ))
    );

    // Members, an edited response, and a form with its own CRM integration
    // (skipped here, as its creator is no member): nobody.
    let members = json!({ "respondentMode": "members" });
    seed(&db, &form("b"), &address("member"), &members).await;
    run(&db, &form("b"), "submit").await;
    seed(&db, &form("c"), &address("edited"), &json!({})).await;
    run(&db, &form("c"), "update").await;
    seed(&db, &form("d"), &address("mapped"), &json!({})).await;
    sqlx::query(
        "insert into form_integrations (id, form_id, kind, config, created_by_user_id) \
         values ($1, $1, 'crm', $2, 'user_nobody')",
    )
    .bind(form("d"))
    .bind(json!({ "target": "lead", "emailFieldId": "b_c" }))
    .execute(&db)
    .await
    .expect("integration");
    run(&db, &form("d"), "submit").await;
    for who in ["member", "edited", "mapped"] {
        assert_eq!(person(&db, &address(who)).await, None, "{who}");
    }

    let like = format!("%{tag}%");
    for statement in [
        "delete from form_response_actions where form_id like $1",
        "delete from form_integrations where form_id like $1",
        "delete from form_responses where form_id like $1",
        "delete from form_versions where form_id like $1",
        "delete from forms where id like $1",
        "delete from parties where person_id in (select id from people where email like $1)",
        "delete from people where email like $1",
        "delete from workspace_members where id like $1",
    ] {
        sqlx::query(statement)
            .bind(&like)
            .execute(&db)
            .await
            .expect(statement);
    }
}
