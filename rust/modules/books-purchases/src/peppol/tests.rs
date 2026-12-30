//! Joining, receiving and leaving against a database and an access point in
//! memory (`WELDSUITE_TEST_TENANT_URL` and `WELDSUITE_TEST_MASTER_URL`; each
//! test returns early without them).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "each test is one scenario read top to bottom"
)]

use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::State;
use http::{HeaderMap, Request};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use tower::ServiceExt;
use weldsuite_books_domain::peppol::access_point::MAX_UBL_BYTES;
use weldsuite_books_domain::peppol::messages::Connection;
use weldsuite_books_domain::peppol::testing::FakeAccessPoint;
use weldsuite_db::Tenant;
use weldsuite_ports::{DynFileStore, FileStores, MemoryFileStore};

use super::receive::poll;
use super::sweep::{release_deleted, sweep_workspace};
use super::{registration, webhook};
use crate::test_support::{Company, World, answer_of, company, count, fresh, row_of, supplier};

const DOMESTIC: &str =
    include_str!("../../../../crates/books-domain/tests/fixtures/peppol/domestic.xml");
const CREDIT: &str =
    include_str!("../../../../crates/books-domain/tests/fixtures/peppol/credit-note.xml");

struct Net {
    world: World,
    master: PgPool,
    fake: FakeAccessPoint,
    company: Company,
    /// The company's own id on the network.
    participant: String,
    /// This run's workspace: the master rows are shared.
    workspace: String,
}

/// A number no other run has.
fn number() -> String {
    let digits = u32::from_str_radix(&uuid::Uuid::new_v4().simple().to_string()[..7], 16).unwrap();
    format!("{:08}", digits % 90_000_000 + 10_000_000)
}

impl Net {
    async fn new() -> Option<Self> {
        let mut world = World::new()?;
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL is not set; skipping");
            return None;
        };
        let master = weldsuite_db::master_pool(&url, 2).unwrap();
        let fake = FakeAccessPoint::new(&[]);
        world.state.http = Some(fake.http());
        world.state.env = Arc::new(FakeAccessPoint::env());
        world.state.master = Some(master.clone());
        world.state.keyring = weldsuite_db::Keyring {
            v2: Some("ab".repeat(32)),
            ..weldsuite_db::Keyring::default()
        };
        world.state.files = Some(FileStores {
            private: Arc::new(MemoryFileStore::default()) as Arc<dyn DynFileStore>,
            public: None,
        });
        let company = company(&world.db, "NL91ABNA0417164300").await;
        let kvk = number();
        sqlx::query(
            r#"update entities set legal_name = 'Ontvanger BV', contact = '{"email": "info@ontvanger.test"}'::jsonb,
                 tax_identifiers = jsonb_build_object('registrationNumber', $2::text, 'vatNumber', 'NL123456789B01')
               where id = $1"#,
        )
        .bind(&company.entity)
        .bind(&kvk)
        .execute(&world.db)
        .await
        .unwrap();
        for (rate, code) in [(21, "standard"), (9, "reduced")] {
            sqlx::query(
                "insert into tax_rates (id, entity_id, jurisdiction_code, name, rate, type, tax_category_code) \
                 values ($1, $2, 'NL', 'VAT', $3, 'purchase', $4)",
            )
            .bind(fresh("tax"))
            .bind(&company.entity)
            .bind(rate)
            .bind(code)
            .execute(&world.db)
            .await
            .unwrap();
        }
        Some(Self {
            world,
            master,
            fake,
            company,
            participant: format!("0106:{kvk}"),
            workspace: fresh("ws"),
        })
    }

    fn caller(&self) -> weldsuite_books_domain::http::Caller {
        weldsuite_books_domain::http::Caller::in_process(
            self.world.db.clone(),
            &self.workspace,
            &self.workspace,
            "user_p3",
            &self.company.entity,
            None,
        )
    }

    fn tenant(&self) -> Tenant {
        Tenant {
            workspace_id: self.workspace.clone(),
            clerk_org_id: None,
            db: self.world.db.clone(),
            suspended: false,
            restrictions: weldsuite_db::WorkspaceRestrictions::default(),
        }
    }

    async fn join_with(&self, body: Value) -> (u16, Value) {
        let mut headers = HeaderMap::new();
        headers.insert("content-type", "application/json".parse().unwrap());
        answer_of(
            registration::register(
                self.caller(),
                State(self.world.state.clone()),
                headers,
                Bytes::from(body.to_string()),
            )
            .await,
        )
        .await
    }

    async fn join(&self) -> Value {
        let (status, body) = self.join_with(json!({ "authorized": true })).await;
        assert_eq!(status, 200, "{body}");
        body["data"].clone()
    }

    async fn leave(&self) -> (u16, Value) {
        answer_of(registration::leave(self.caller(), State(self.world.state.clone())).await).await
    }

    async fn connection(&self) -> Connection {
        Connection::of_entity(&self.caller(), &self.world.state, &self.company.entity)
            .await
            .unwrap()
            .unwrap()
    }

    async fn poll(&self) -> usize {
        poll(&self.caller(), &self.world.state, &self.connection().await)
            .await
            .unwrap()
    }

    async fn token(&self) -> Option<String> {
        sqlx::query_scalar("select id from peppol_participant_index where participant_id = $1")
            .bind(&self.participant)
            .fetch_optional(&self.master)
            .await
            .unwrap()
    }

    async fn messages(&self) -> Vec<Value> {
        sqlx::query_scalar(
            "select to_jsonb(m) from peppol_messages m where entity_id = $1 order by created_at",
        )
        .bind(&self.company.entity)
        .fetch_all(&self.world.db)
        .await
        .unwrap()
    }

    /// The access point's call; the status answered.
    async fn call(&self, token: &str, body: &str, signature: &str) -> u16 {
        let app = webhook::public_router::<()>(&self.world.state, None)
            .layer(axum::Extension(self.tenant()));
        app.oneshot(
            Request::post(format!("/public/peppol-webhooks/{token}"))
                .header("content-type", "application/json")
                .header("x-signature", signature)
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap()
        .status()
        .as_u16()
    }

    /// Waits until the calls taken in are worked off.
    async fn settled(&self, messages: usize) -> Vec<Value> {
        for _ in 0..200 {
            let found = self.messages().await;
            if found.len() >= messages && found.iter().all(|m| !m["bill_id"].is_null()) {
                return found;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        panic!("{messages} messages did not arrive");
    }
}

#[tokio::test]
async fn a_company_joins_once_and_only_with_its_details() {
    let Some(net) = Net::new().await else { return };
    let (status, _) = net.join_with(json!({})).await;
    assert_eq!(status, 400, "nobody said they may");
    sqlx::query("update entities set contact = null where id = $1")
        .bind(&net.company.entity)
        .execute(&net.world.db)
        .await
        .unwrap();
    let (status, body) = net.join_with(json!({ "authorized": true })).await;
    assert_eq!(status, 400);
    assert!(
        body.to_string().contains(r#""missing":["email"]"#),
        "{body}"
    );
    assert_eq!(net.fake.companies(), 0);

    sqlx::query(r#"update entities set contact = '{"email": "a@b.test"}'::jsonb where id = $1"#)
        .bind(&net.company.entity)
        .execute(&net.world.db)
        .await
        .unwrap();
    let joined = net.join().await;
    assert_eq!(joined["registration"]["status"], "active");
    assert_eq!(
        joined["registration"]["participantId"],
        json!(net.participant)
    );
    assert!(net.fake.on_network(&net.participant));
    // What the access point gave is not shown, and not stored readable.
    let text = joined.to_string();
    assert!(!text.contains("key-ten") && !text.contains("webhook-secret"));
    let events = net.world.events().await;
    assert!(
        events
            .iter()
            .any(|(name, _)| name == "peppol_registration.created")
    );
    // The sweep comes back to this workspace.
    let due: i64 = sqlx::query_scalar(
        "select count(*) from workspace_due_index where workspace_id = $1 and kind = 'books-peppol'",
    )
    .bind(&net.workspace)
    .fetch_one(&net.master)
    .await
    .unwrap();
    assert_eq!(due, 1);

    let (status, _) = net.join_with(json!({ "authorized": true })).await;
    assert_eq!(status, 409);
    assert_eq!(net.fake.companies(), 1);
}

#[tokio::test]
async fn a_try_that_broke_off_goes_on_where_it_stopped() {
    let Some(net) = Net::new().await else { return };
    // Another provider has it.
    net.fake.joins(&net.participant);
    let tried = net.join().await;
    assert_eq!(tried["registration"]["status"], "failed");
    assert!(
        tried["registration"]["error"]
            .as_str()
            .unwrap()
            .contains("registered_elsewhere")
    );
    assert_eq!(net.fake.companies(), 1);
    // They ended it there.
    net.fake.leaves(&net.participant);
    net.fake.calls();
    assert_eq!(net.join().await["registration"]["status"], "active");
    assert_eq!(net.fake.companies(), 1, "the company is not made twice");
    assert_eq!(net.fake.calls().len(), 1, "only the registration is left");
}

#[tokio::test]
async fn a_company_belongs_to_one_workspace() {
    let Some(net) = Net::new().await else { return };
    net.join().await;
    let Some(mut other) = Net::new().await else {
        return;
    };
    sqlx::query(
        "update entities set tax_identifiers = jsonb_build_object('registrationNumber', $2::text) where id = $1",
    )
    .bind(&other.company.entity)
    .bind(net.participant.trim_start_matches("0106:"))
    .execute(&other.world.db)
    .await
    .unwrap();
    other.participant.clone_from(&net.participant);
    let (status, body) = other.join_with(json!({ "authorized": true })).await;
    assert_eq!(status, 409, "{body}");
    assert_eq!(other.fake.companies(), 0, "nothing was made for it");
}

#[tokio::test]
async fn an_e_invoice_arrives_once_as_a_draft_bill() {
    let Some(net) = Net::new().await else { return };
    net.join().await;
    let from = supplier(&net.world.db, "Lassers", None).await;
    sqlx::query("update parties set peppol_id = $2 where id = $1")
        .bind(&from)
        .bind("0106:12345678")
        .execute(&net.world.db)
        .await
        .unwrap();
    net.world.events().await;
    let document = net.fake.receive(&net.participant, DOMESTIC);
    let token = net.token().await.unwrap();
    let (body, signature) = FakeAccessPoint::notice("document.received", &document);
    assert_eq!(net.call("ppi_nobody", &body, &signature).await, 404);
    assert_eq!(net.call(&token, &body, "sha256=00").await, 401);
    assert_eq!(net.call(&token, &body, &signature).await, 200);
    // They call again when unsure.
    assert_eq!(net.call(&token, &body, &signature).await, 200);
    net.settled(1).await;
    assert_eq!(net.poll().await, 0, "it is here already");

    let messages = net.messages().await;
    assert_eq!(messages.len(), 1);
    let message = &messages[0];
    assert_eq!(message["status"], "received");
    assert_eq!(message["document_number"], "2026-0042");
    assert_eq!(message["sender_id"], "0106:12345678");
    let doc = row_of(
        &net.world.db,
        "documents",
        message["document_id"].as_str().unwrap(),
    )
    .await;
    assert_eq!(doc["source"], "peppol");
    assert_eq!(doc["mime_type"], "application/pdf");
    // Read from the invoice's own supplier: another test's contact may have
    // the same id, never another company.
    assert!(doc["matched_contact_id"].is_string());

    let bill = row_of(&net.world.db, "bills", message["bill_id"].as_str().unwrap()).await;
    assert_eq!(bill["status"], "draft");
    assert_eq!(bill["external_reference"], "2026-0042");
    assert_eq!(bill["contact_name"], "Lassers B.V.");
    assert_eq!(bill["total"].to_string().trim_matches('"'), "1268.11");
    assert_eq!(bill["internal_notes"], Value::Null, "the totals agree");
    let lines = count(
        &net.world.db,
        "select count(*) from bill_items where bill_id = $1 and tax_rate_id is not null",
        bill["id"].as_str().unwrap(),
    )
    .await;
    assert_eq!(lines, 3, "each line has its VAT rate");
    let events = net.world.events().await;
    let names: Vec<&str> = events.iter().map(|(name, _)| name.as_str()).collect();
    for name in ["bill.created", "peppol_message.received"] {
        assert_eq!(
            names.iter().filter(|n| **n == name).count(),
            1,
            "{name}: {names:?}"
        );
    }
}

#[tokio::test]
async fn the_sweep_brings_what_no_call_did() {
    let Some(net) = Net::new().await else { return };
    net.join().await;
    net.fake.receive(&net.participant, CREDIT);
    net.fake
        .receive(&net.participant, "<html>not an invoice</html>");
    let now = OffsetDateTime::now_utc();
    // The database is shared: only this company's messages are looked at.
    sweep_workspace(&net.world.state, &net.tenant(), now)
        .await
        .unwrap();
    assert!(net.messages().await.is_empty(), "looked a moment ago");
    net.fake.set_down(true);
    let connection = net.connection().await;
    assert!(
        poll(&net.caller(), &net.world.state, &connection)
            .await
            .is_err()
    );
    net.fake.set_down(false);
    assert_eq!(net.poll().await, 2);

    let messages = net.messages().await;
    let credit = messages
        .iter()
        .find(|m| m["document_type"] == "credit_note")
        .unwrap();
    let bill = row_of(&net.world.db, "bills", credit["bill_id"].as_str().unwrap()).await;
    assert_eq!(bill["type"], "credit_note");
    let odd = messages.iter().find(|m| m["status"] == "failed").unwrap();
    assert_eq!(odd["bill_id"], Value::Null);
    let doc = row_of(
        &net.world.db,
        "documents",
        odd["document_id"].as_str().unwrap(),
    )
    .await;
    assert_eq!(
        (&doc["status"], &doc["mime_type"]),
        (&json!("failed"), &json!("application/xml"))
    );
    assert_eq!(net.poll().await, 0);
}

#[tokio::test]
async fn leaving_brings_the_last_ones_in_first() {
    let Some(net) = Net::new().await else { return };
    let (status, _) = net.leave().await;
    assert_eq!(status, 400);
    net.join().await;
    net.fake.receive(&net.participant, DOMESTIC);
    net.fake.set_down(true);
    let (status, _) = net.leave().await;
    assert_eq!(status, 503);
    assert!(net.token().await.is_some(), "still registered");
    net.fake.set_down(false);
    let (status, body) = net.leave().await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["data"]["registration"], Value::Null);
    assert_eq!(net.messages().await.len(), 1);
    assert!(!net.fake.on_network(&net.participant));
    assert_eq!(net.fake.companies(), 0);
    assert!(net.token().await.is_none());
    // And may come back.
    assert_eq!(net.join().await["registration"]["status"], "active");
}

#[tokio::test]
async fn one_that_cannot_be_fetched_holds_nothing_up() {
    let Some(net) = Net::new().await else { return };
    net.join().await;
    let large = net
        .fake
        .receive(&net.participant, &"x".repeat(MAX_UBL_BYTES + 1));
    net.fake.receive(&net.participant, DOMESTIC);
    assert_eq!(net.poll().await, 2);
    assert_eq!(net.poll().await, 0, "it is not asked for again");
    let messages = net.messages().await;
    let failed = messages
        .iter()
        .find(|m| m["provider_message_id"] == large)
        .unwrap();
    assert_eq!(failed["status"], "failed");
    assert_eq!(failed["error"], "not_fetched");
    assert!(!failed["document_id"].is_null(), "a person sees it");
    let (status, body) = net.leave().await;
    assert_eq!(status, 200, "{body}");
}

#[tokio::test]
async fn a_deleted_workspace_leaves_the_network() {
    let Some(net) = Net::new().await else { return };
    net.join().await;
    let now = OffsetDateTime::now_utc();
    let deleted = |days: i64| {
        let id = net.workspace.clone();
        let master = net.master.clone();
        async move {
            sqlx::query(
                "insert into workspaces (id, clerk_org_id, name, slug, deleted_at) \
                 values ($1, $1, 'Gone', $1, now() - ($2 || ' days')::interval) \
                 on conflict (id) do update set deleted_at = excluded.deleted_at",
            )
            .bind(id)
            .bind(days.to_string())
            .execute(&master)
            .await
            .unwrap();
        }
    };
    deleted(1).await;
    release_deleted(&net.world.state, now).await.unwrap();
    assert!(net.fake.on_network(&net.participant), "it may come back");
    deleted(3).await;
    release_deleted(&net.world.state, now).await.unwrap();
    assert!(!net.fake.on_network(&net.participant));
    assert_eq!(net.fake.companies(), 0);
    assert!(net.token().await.is_none());
}
