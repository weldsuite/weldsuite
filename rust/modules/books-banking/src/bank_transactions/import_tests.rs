//! `POST /api/bank-transactions/import` against the real tenant schema
//! (`WELDSUITE_TEST_TENANT_URL`; each test returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL; each test is one scenario read top to bottom"
)]

use serde_json::Value;
use sqlx::PgPool;
use weldsuite_books_domain::http::{BooksState, Caller};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;

use super::{FileBody, import_file};
use crate::import::{DeleteScope, delete_lines};

struct Bank {
    db: PgPool,
    entity: String,
    id: String,
}

impl Bank {
    async fn new() -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
            return None;
        };
        let db = weldsuite_db::master_pool(&url, 2).unwrap();
        let entity = generate_id("ent");
        sqlx::query(
            "insert into entities (id, name, jurisdiction_code, base_currency, is_active) values ($1, 'Import test', 'NL', 'EUR', true)",
        )
        .bind(&entity)
        .execute(&db)
        .await
        .unwrap();
        let id = generate_id("bac");
        sqlx::query(
            "insert into bank_accounts (id, entity_id, name, iban, currency) values ($1, $2, 'Bank', 'NL91ABNA0417164300', 'EUR')",
        )
        .bind(&id)
        .bind(&entity)
        .execute(&db)
        .await
        .unwrap();
        Some(Self { db, entity, id })
    }

    async fn import(&self, content: String) -> (u16, Value) {
        let caller = Caller::in_process(
            self.db.clone(),
            "ws_import_test",
            "ws_import_test",
            "user",
            &self.entity,
            None,
        );
        let state = BooksState::new(EntityEventPublisher::new(None, TaskTracker::new()));
        let body = FileBody {
            bank_account_id: Some(self.id.clone()),
            content,
            file_name: Some("statement.sta".to_owned()),
            format: None,
            csv_format: None,
            sample_size: 0,
            remember_csv_format: false,
            ignore_account_mismatch: false,
        };
        let response = match import_file(&caller, &state, body).await {
            Ok(response) => response,
            Err(refusal) => refusal.respond("Failed"),
        };
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    /// Undo the import that `body` answered.
    async fn undo(&self, body: &Value) {
        let batch = body["data"]["batchId"].as_str().unwrap();
        delete_lines(&self.db, Vec::new(), DeleteScope::ImportBatch(batch))
            .await
            .unwrap();
    }

    async fn balance(&self) -> String {
        sqlx::query_scalar("select current_balance::text from bank_accounts where id = $1")
            .bind(&self.id)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }
}

/// An MT940 statement of one day (`YYMMDD`): one line in, and the closing.
fn statement(iban: &str, day: &str, amount: &str, closing: &str) -> String {
    format!(
        ":20:X\n:25:{iban}\n:60F:C{day}EUR0,00\n:61:{day}C{amount},00N078{day}\n:62F:C{day}EUR{closing},00\n-\n"
    )
}

const IBAN: &str = "NL91ABNA0417164300";

#[tokio::test]
async fn an_older_statement_leaves_the_balance_of_the_newest_one() {
    let Some(bank) = Bank::new().await else {
        return;
    };
    let (status, body) = bank.import(statement(IBAN, "260331", "50", "350")).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(bank.balance().await, "350.00");
    // January, brought in later: March still says what is on the account.
    let (status, _) = bank.import(statement(IBAN, "260131", "100", "100")).await;
    assert_eq!(status, 201);
    assert_eq!(bank.balance().await, "350.00");
    // A line typed in after April's statement counts on top of its closing.
    sqlx::query(
        "insert into bank_transactions (id, entity_id, bank_account_id, date, amount, status, source) \
         values ($1, $2, $3, '2026-05-02', '7.50', 'unreconciled', 'manual')",
    )
    .bind(generate_id("bt"))
    .bind(&bank.entity)
    .bind(&bank.id)
    .execute(&bank.db)
    .await
    .unwrap();
    bank.import(statement(IBAN, "260430", "20", "370")).await;
    assert_eq!(bank.balance().await, "377.50");
}

#[tokio::test]
async fn a_statement_of_another_iban_is_refused() {
    let Some(bank) = Bank::new().await else {
        return;
    };
    let (status, body) = bank
        .import(statement("NL86INGB0002445588", "260331", "50", "350"))
        .await;
    assert_eq!(status, 409, "{body}");
    assert_eq!(body["error"]["code"], "ACCOUNT_MISMATCH");
    assert_eq!(body["error"]["details"]["fileAccountLast4"], "5588");
}

#[tokio::test]
async fn undoing_an_older_statement_leaves_the_balance_of_the_newest_one() {
    let Some(bank) = Bank::new().await else {
        return;
    };
    let (_, march) = bank.import(statement(IBAN, "260331", "50", "350")).await;
    let (_, january) = bank.import(statement(IBAN, "260131", "100", "100")).await;
    bank.undo(&january).await;
    assert_eq!(bank.balance().await, "350.00");
    // The newest one takes its own lines back out.
    bank.undo(&march).await;
    assert_eq!(bank.balance().await, "300.00");
}
