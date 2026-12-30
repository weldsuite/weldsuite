//! The Exact Online connector end to end on a tenant database
//! (`WELDSUITE_TEST_TENANT_URL`; skipped without one), against [`FakeExact`].

#![allow(clippy::unwrap_used)]
#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use std::sync::Arc;

use serde_json::{Map, Value, json};
use weldsuite_db::{Keyring, PgPool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_ports::MemoryCache;

use super::auth::{Tokens, change_credentials, now_ms, renew};
use super::fake::{DIVISION, FakeExact, date};
use crate::auth::{
    Accounting, AuthEnv, TenantRef, complete_accounting_oauth, select_administration,
    start_accounting_oauth,
};
use crate::catchup::probe_updates;
use crate::clients::Kind;
use crate::sync::{SyncArgs, SyncEnv, Trigger, sync_connection};

const RECEIVABLES: &str = "cashflow/Receivables";
const SALES: &str = "salesentry/SalesEntries";

struct Test {
    db: PgPool,
    fake: Arc<FakeExact>,
    env: SyncEnv,
    id: String,
    /// A part of every id, which makes this test's records its own.
    tag: String,
}

impl Test {
    /// A connection whose access token runs out in `lifetime` milliseconds.
    async fn new(lifetime: i64) -> Option<Self> {
        let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
        let db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await
            .unwrap();
        let tag = uuid::Uuid::new_v4().to_string()[..8].to_owned();
        let id = format!("con_{tag}");
        let fake = Arc::new(FakeExact::default());
        let (access, refresh) = fake.sign_in();
        let mut credentials = Map::new();
        Tokens {
            access,
            refresh,
            expires_at: now_ms() + lifetime,
        }
        .write(&mut credentials);
        credentials.insert("administrationId".to_owned(), json!(DIVISION));
        credentials.insert("entityId".to_owned(), json!(format!("ent_{tag}")));
        sqlx::query(
            "insert into entities (id, name, jurisdiction_code, base_currency)
             values ($1, 'Import BV', 'NL', 'EUR')",
        )
        .bind(format!("ent_{tag}"))
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "insert into connector_connections (id, provider, display_name, status, credentials,
               external_account_id, enabled_syncs, connected_at)
             values ($1, 'exact', 'Exact test', 'active', $2, $1,
               '[\"contacts\",\"invoices\",\"bills\"]', now())",
        )
        .bind(&id)
        .bind(Value::Object(credentials))
        .execute(&db)
        .await
        .unwrap();
        let env = SyncEnv {
            keyring: Keyring::default(),
            storage: None,
            http: Some(fake.http()),
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            due: None,
            exact: Some(FakeExact::app()),
        };
        Some(Self {
            db,
            fake,
            env,
            id,
            tag,
        })
    }

    async fn row(&self) -> Value {
        sqlx::query_scalar("select to_jsonb(c) from connector_connections c where id = $1")
            .bind(&self.id)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }

    async fn run(&self) {
        let connection = self.row().await;
        sync_connection(&SyncArgs {
            db: &self.db,
            env: &self.env,
            connection: &connection,
            owner_id: "user_exact_test",
            workspace_id: "ws_exact_test",
            trigger: Trigger::Schedule,
            full: false,
            syncs: None,
        })
        .await
        .unwrap();
        let failed: Vec<(String, Option<String>, Option<Value>)> = sqlx::query_as(
            "select sync_name, error, error_samples from connector_sync_runs
             where connection_id = $1 and status <> 'success'",
        )
        .bind(&self.id)
        .fetch_all(&self.db)
        .await
        .unwrap();
        assert!(failed.is_empty(), "{failed:?}");
    }

    async fn has_news(&self) -> bool {
        probe_updates(&self.db, &self.row().await, &self.env)
            .await
            .unwrap()
    }

    /// The id of this test's record `n`.
    fn guid(&self, n: usize) -> String {
        format!("{}-0000-0000-0000-{n:012}", self.tag)
    }

    fn sales_entry(&self, n: usize, modified: &str) {
        self.fake.put(
            SALES,
            "EntryID",
            json!({
                "EntryID": self.guid(n),
                "EntryNumber": 26_700_000 + n,
                "InvoiceNumber": format!("{}{n}", self.tag),
                "EntryDate": date("2026-01-01T00:00:00.000Z"),
                "DueDate": date("2026-01-31T00:00:00.000Z"),
                "Currency": "EUR",
                "AmountDC": 121.0,
                "AmountFC": 121.0,
                "Status": 20,
                "Customer": self.guid(900),
                "CustomerName": format!("Bakker {}", self.tag),
                "Modified": date(modified),
                "SalesEntryLines": { "results": [{
                    "ID": self.guid(500 + n), "LineNumber": 1, "Description": "Hours",
                    "Quantity": 1, "AmountFC": 100.0, "VATAmountFC": 21.0, "VATPercentage": 0.21,
                }] },
            }),
        );
    }

    fn receivable(&self, n: usize, status: i64, modified: &str) {
        self.fake.put(
            RECEIVABLES,
            "TransactionEntryID",
            json!({
                "TransactionEntryID": self.guid(n), "AmountFC": 121.0, "Status": status,
                "EndDate": date("2026-02-01T00:00:00.000Z"), "Modified": date(modified),
            }),
        );
    }

    async fn invoices(&self) -> Vec<(String, String)> {
        sqlx::query_as(
            "select invoice_number, status from invoices where invoice_number like $1 || '%'
             order by invoice_number",
        )
        .bind(&self.tag)
        .fetch_all(&self.db)
        .await
        .unwrap()
    }
}

#[tokio::test]
async fn invoices_arrive_and_a_later_payment_follows() {
    let Some(test) = Test::new(600_000).await else {
        return;
    };
    // Three documents are two pages.
    for n in 1..=3 {
        let at = format!("2026-01-0{n}T10:00:00.120Z");
        test.sales_entry(n, &at);
        test.receivable(n, 20, &at);
    }
    let number = |n: usize| format!("{}{n}", test.tag);
    let sent = |n: usize| (number(n), "sent".to_owned());
    assert!(test.has_news().await);
    test.run().await;
    assert_eq!(test.invoices().await, [sent(1), sent(2), sent(3)]);
    let customers: i64 =
        sqlx::query_scalar("select count(*) from parties where display_name = 'Bakker ' || $1")
            .bind(&test.tag)
            .fetch_one(&test.db)
            .await
            .unwrap();
    assert_eq!(customers, 1);
    assert!(!test.has_news().await);

    // Paid: only the payment term changes, not the entry.
    test.receivable(1, 50, "2026-02-01T09:00:00.000Z");
    assert!(test.has_news().await);
    test.run().await;
    assert_eq!(
        test.invoices().await,
        [(number(1), "paid".to_owned()), sent(2), sent(3)]
    );
    assert!(!test.has_news().await);
}

#[tokio::test]
async fn tokens_are_renewed_once_and_kept() {
    let Some(test) = Test::new(0).await else {
        return;
    };
    // Two at once: the second takes what the first stored.
    let renewed = || {
        renew(
            &test.db,
            test.env.http.as_ref(),
            &test.env.keyring,
            test.env.exact.as_ref(),
            &test.id,
            None,
        )
    };
    let (one, two) = tokio::join!(renewed(), renewed());
    assert_eq!(one.unwrap().refresh, two.unwrap().refresh);
    assert_eq!(test.fake.tokens_issued(), 2);
    // A change to the connection leaves them alone.
    change_credentials(&test.db, &test.env.keyring, &test.id, |stored| {
        stored.insert("entityId".to_owned(), json!("ent_1"));
    })
    .await
    .unwrap();
    let stored = test.row().await["credentials"].clone();
    assert_eq!(stored["refreshToken"], "refresh-2");
    assert_eq!(stored["entityId"], "ent_1");
    // Refused before its time: renewed, and the call made again.
    test.fake.revoke_access();
    test.fake.take_calls();
    assert!(!test.has_news().await);
    assert_eq!(
        test.fake.take_calls()[..3],
        ["401", "token", "crm/Accounts"]
    );
    assert_eq!(test.row().await["credentials"]["refreshToken"], "refresh-3");
}

#[tokio::test]
async fn a_dead_refresh_token_ends_the_connection() {
    let Some(test) = Test::new(0).await else {
        return;
    };
    change_credentials(&test.db, &test.env.keyring, &test.id, |stored| {
        stored.insert("refreshToken".to_owned(), json!("used"));
    })
    .await
    .unwrap();
    let error = probe_updates(&test.db, &test.row().await, &test.env)
        .await
        .unwrap_err();
    assert_eq!(error.kind, Kind::Auth);
    assert_eq!(test.fake.take_calls(), ["token"]);
}

#[tokio::test]
async fn signing_in_and_choosing_an_administration_connects() {
    let Some(test) = Test::new(0).await else {
        return;
    };
    let env = AuthEnv {
        sync: test.env.clone(),
        cache: Some(Arc::new(MemoryCache::default())),
        internal_api_secret: None,
        app_api_public_url: None,
        public_app_url: Some("https://app.example.test".to_owned()),
        environment: None,
        moneybird_client_id: None,
        moneybird_client_secret: None,
        webhook_base_url: String::new(),
    };
    // This test's own administrations: a connection is one per administration.
    for name in ["One", "Two"] {
        test.fake.put(
            "system/Divisions",
            "Code",
            json!({
                "Code": format!("{}{name}", test.tag), "Description": name, "Currency": "EUR",
                "Status": 1,
            }),
        );
    }
    let user = format!("user_{}", test.tag);
    let started = start_accounting_oauth(
        Accounting::Exact,
        &env,
        "ws_exact_test",
        &user,
        &["contacts".to_owned()],
        None,
        "https://app.example.test/settings/integrations/exact",
        Some("ent_1"),
    )
    .await
    .unwrap();
    let url = url::Url::parse(started["authorizeUrl"].as_str().unwrap()).unwrap();
    let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
    assert_eq!(
        query["redirect_uri"],
        "https://app.example.test/settings/integrations/callback"
    );
    let db = test.db.clone();
    let finish = |state: String| {
        let db = db.clone();
        let env = &env;
        async move {
            complete_accounting_oauth(Accounting::Exact, env, "code", &state, |_| async {
                Ok(TenantRef {
                    db,
                    workspace_id: "ws_exact_test".to_owned(),
                })
            })
            .await
        }
    };
    let finished = finish(query["state"].clone()).await.unwrap();
    assert_eq!(finished["needsPicker"], true);
    assert_eq!(finished["administrations"].as_array().unwrap().len(), 2);
    // A state works once.
    assert!(finish(query["state"].clone()).await.is_err());

    // The access token ran out meanwhile: renewed, and the renewal kept.
    test.fake.revoke_access();
    let id = finished["connection"]["id"].as_str().unwrap();
    let chosen = format!("{}Two", test.tag);
    let selected = select_administration(
        &test.db,
        &env,
        id,
        &chosen,
        "ws_exact_test",
        "ws_exact_test",
        &user,
    )
    .await
    .unwrap();
    assert_eq!(selected["connection"]["displayName"], "Exact Online (Two)");
    let stored: Value =
        sqlx::query_scalar("select credentials from connector_connections where id = $1")
            .bind(id)
            .fetch_one(&test.db)
            .await
            .unwrap();
    assert_eq!(stored["administrationId"], chosen.as_str());
    assert_eq!(stored["entityId"], "ent_1");
    assert_eq!(stored["refreshToken"], "refresh-3");
}
