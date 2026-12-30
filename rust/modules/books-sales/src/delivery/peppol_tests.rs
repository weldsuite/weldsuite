//! Sending e-invoices against a database and an access point in memory
//! (`WELDSUITE_TEST_TENANT_URL`; each test returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "each test is one scenario read top to bottom"
)]

use std::sync::Arc;

use serde_json::{Value, json};
use weldsuite_books_domain::http::Caller;
use weldsuite_books_domain::peppol::messages::{Connection, attempt};
use weldsuite_books_domain::peppol::read::read;
use weldsuite_books_domain::peppol::testing::FakeAccessPoint;
use weldsuite_ports::{DynFileStore, FileStores, MemoryFileStore};

use super::peppol::{peppol_status, send_invoice};
use crate::test_support::{World, answer, customer, entity, fresh, invoice, row_of};

const CUSTOMER: &str = "0106:87654321";

struct Net {
    world: World,
    fake: FakeAccessPoint,
    entity: String,
    contact: String,
}

impl Net {
    /// A company on the network, with a customer who is too.
    async fn new() -> Option<Self> {
        let mut world = World::new()?;
        let fake = FakeAccessPoint::new(&[CUSTOMER]);
        let mut env = FakeAccessPoint::env();
        env.extend((*world.state.env).clone());
        world.state.env = Arc::new(env);
        world.state.http = Some(fake.http());
        world.state.keyring = weldsuite_db::Keyring {
            v2: Some("ab".repeat(32)),
            ..weldsuite_db::Keyring::default()
        };
        world.state.files = Some(FileStores {
            private: Arc::new(MemoryFileStore::default()) as Arc<dyn DynFileStore>,
            public: None,
        });
        let entity = entity(&world.db, "Acme BV", "nl", None).await;
        let contact = customer(&world.db, "Klant BV", false).await;
        sqlx::query("update parties set peppol_id = $2 where id = $1")
            .bind(&contact)
            .bind(CUSTOMER)
            .execute(&world.db)
            .await
            .unwrap();
        let company = fresh("ten");
        let key =
            weldsuite_db::encrypt_field(&format!("key-{company}"), &world.state.keyring).unwrap();
        sqlx::query(
            "insert into peppol_registrations (id, entity_id, participant_id, provider, provider_ref, \
               api_key_encrypted, status, registered_at, received_checked_at) \
             values ($1, $2, $3, 'e-invoice.be', $5, $4, 'active', now(), now())",
        )
        .bind(fresh("ppr"))
        .bind(&entity)
        .bind("0106:12345678")
        .bind(key)
        .bind(company)
        .execute(&world.db)
        .await
        .unwrap();
        Some(Self {
            world,
            fake,
            entity,
            contact,
        })
    }

    fn caller(&self) -> Caller {
        self.world.caller(&self.entity)
    }

    async fn invoice(&self, status: &str) -> String {
        let number = format!("F-{}", &fresh("n")[2..]);
        invoice(
            &self.world.db,
            &self.entity,
            &self.contact,
            &number,
            status,
            -30,
            None,
        )
        .await
    }

    async fn send(&self, id: &str) -> (u16, Value) {
        answer(send_invoice(&self.caller(), &self.world.state, id, None).await).await
    }

    async fn status(&self, id: &str) -> Value {
        let (status, body) =
            answer(peppol_status(&self.caller(), &self.world.state, id).await).await;
        assert_eq!(status, 200, "{body}");
        body["data"].clone()
    }

    /// The message's next try, now.
    async fn again(&self, message: &str) -> Value {
        sqlx::query("update peppol_messages set next_attempt_at = now() where id = $1")
            .bind(message)
            .execute(&self.world.db)
            .await
            .unwrap();
        let connection = Connection::of_entity(&self.caller(), &self.world.state, &self.entity)
            .await
            .unwrap()
            .unwrap();
        attempt(&self.caller(), &self.world.state, &connection, message)
            .await
            .unwrap()
            .unwrap();
        row_of(&self.world.db, "peppol_messages", message).await
    }
}

#[tokio::test]
async fn an_invoice_goes_out_once() {
    let Some(net) = Net::new().await else { return };
    let id = net.invoice("finalized").await;
    let before = net.status(&id).await;
    assert_eq!(before["canSend"], true, "{before}");
    assert_eq!(before["receiver"]["id"], CUSTOMER);

    let (status, body) = net.send(&id).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["data"]["status"], "sent");
    assert_eq!(body["data"]["peppol"]["status"], "sent");
    let sent = net.fake.sent();
    assert_eq!(sent.len(), 1);
    let read = read(&sent[0].1.ubl).unwrap();
    assert_eq!(
        (read.subtotal, read.tax, read.total),
        (10_000, 2_100, 12_100)
    );
    assert_eq!(read.sender.unwrap().to_string(), "0106:12345678");
    assert!(read.pdf.is_some_and(|pdf| pdf.starts_with(b"%PDF")));
    let events = net.world.events().await;
    assert!(events.iter().any(|(name, _)| name == "peppol_message.sent"));

    let (status, body) = net.send(&id).await;
    assert_eq!(status, 409);
    assert_eq!(
        body["error"]["details"]["peppol"]["status"], "sent",
        "{body}"
    );
    assert_eq!(net.fake.sent().len(), 1);
    let after = net.status(&id).await;
    assert_eq!(after["canSend"], false);
    assert_eq!(after["messages"][0]["status"], "sent");
}

#[tokio::test]
async fn an_answer_that_got_lost_does_not_send_twice() {
    let Some(net) = Net::new().await else { return };
    let id = net.invoice("sent").await;
    net.fake.lose_answers(true);
    let (status, body) = net.send(&id).await;
    assert_eq!(status, 200, "it is kept, and tried again");
    let message = body["data"]["peppol"]["id"].as_str().unwrap().to_owned();
    assert_eq!(body["data"]["peppol"]["status"], "queued");
    net.fake.lose_answers(false);
    net.fake.calls();
    let row = net.again(&message).await;
    assert_eq!(row["status"], "sent");
    assert_eq!(net.fake.sent().len(), 1);
    let calls = net.fake.calls();
    assert!(
        calls.iter().all(|c| c.starts_with("GET")),
        "only asked: {calls:?}"
    );
}

#[tokio::test]
async fn an_access_point_that_is_down_gets_it_later() {
    let Some(net) = Net::new().await else { return };
    let id = net.invoice("draft").await;
    net.fake.set_down(true);
    // Who receives it can't be asked: nothing is finalized.
    let (status, _) = net.send(&id).await;
    assert_eq!(status, 503);
    assert_eq!(
        row_of(&net.world.db, "invoices", &id).await["status"],
        "draft"
    );
    assert_eq!(net.status(&id).await["lookupFailed"], true);
    net.fake.set_down(false);

    net.fake.sent_state("TRANSIT");
    let id = net.invoice("sent").await;
    let (_, body) = net.send(&id).await;
    assert_eq!(body["data"]["peppol"]["status"], "sending");
    let message = body["data"]["peppol"]["id"].as_str().unwrap().to_owned();
    assert_eq!(net.again(&message).await["status"], "sending");
    let document = net.fake.sent()[0].0.clone();
    net.fake.set_state(&document, "FAILED");
    let failed = net.again(&message).await;
    assert_eq!(failed["status"], "failed");
    assert!(failed["error"].is_string());
    let events = net.world.events().await;
    assert!(
        events
            .iter()
            .any(|(name, _)| name == "peppol_message.failed")
    );
    // One that failed may go again.
    net.fake.sent_state("SENT");
    let (status, body) = net.send(&id).await;
    assert_eq!(status, 200);
    assert_eq!(body["data"]["peppol"]["status"], "sent");
}

#[tokio::test]
async fn what_the_network_would_refuse_stays_here() {
    let Some(net) = Net::new().await else { return };
    let id = net.invoice("draft").await;
    sqlx::query("update invoices set billing_address = null where id = $1")
        .bind(&id)
        .execute(&net.world.db)
        .await
        .unwrap();
    sqlx::query("update entities set bank_details = '{}'::jsonb where id = $1")
        .bind(&net.entity)
        .execute(&net.world.db)
        .await
        .unwrap();
    let status = net.status(&id).await;
    assert_eq!(status["problems"], json!(["seller_iban", "buyer_address"]));
    assert_eq!(status["canSend"], false);
    let (code, body) = net.send(&id).await;
    assert_eq!(code, 400, "{body}");
    assert_eq!(
        row_of(&net.world.db, "invoices", &id).await["status"],
        "draft"
    );

    net.fake.leaves(CUSTOMER);
    let (code, body) = net.send(&id).await;
    assert_eq!(code, 400);
    assert!(body.to_string().contains("can't receive"), "{body}");
    assert_eq!(net.status(&id).await["receiver"]["registered"], false);
    assert!(net.fake.sent().is_empty());
}
