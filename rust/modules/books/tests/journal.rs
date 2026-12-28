//! The journal over its routes: an entry balances or is refused, a posted
//! entry never changes and is corrected by its mirror image, a closed period
//! takes no bookings, and each step asks its permission and publishes its
//! event.

use serde_json::{Value, json};
use weldsuite_books::BooksState;
use weldsuite_testkit::{Api, Events, Person, company, gate, id_of, tenant_db, under_api};

/// A new Dutch company with its chart of accounts, and its books as an admin.
struct Books {
    events: Events,
    person: Person,
    state: BooksState,
    admin: Api,
    company: String,
}

impl Books {
    async fn new() -> Option<Self> {
        let db = tenant_db()?;
        let events = Events::new();
        let state = BooksState::new(events.publisher());
        let person = Person::new(&db);
        let admin = calls(&state, &person.with_role("ADMIN"));
        let company = company(&admin, "Journal", json!({ "jurisdictionCode": "NL" })).await;
        events.take().await;
        Some(Self {
            events,
            person,
            state,
            admin,
            company,
        })
    }

    fn holding(&self, keys: &[&str]) -> Api {
        calls(&self.state, &self.person.colleague().holding(keys))
    }

    fn at(&self, path: &str) -> String {
        format!("/api{path}?entityId={}", self.company)
    }

    async fn account(&self, code: &str) -> String {
        let accounts = self
            .admin
            .get(&format!(
                "{}&pageSize=500&limit=500",
                self.at("/gl-accounts")
            ))
            .await;
        let found = accounts
            .as_array()
            .expect("accounts")
            .iter()
            .find(|account| account["code"] == code);
        id_of(found.unwrap_or_else(|| panic!("no account {code}")))
    }

    /// An entry of `debit` on the bank and `credit` on revenue.
    async fn sale(&self, date: &str, debit: &str, credit: &str) -> Value {
        json!({
            "date": date,
            "description": "Cash sale",
            "lines": [
                { "accountId": self.account("1100").await, "debit": debit },
                { "accountId": self.account("8000").await, "credit": credit },
            ],
        })
    }

    async fn entry(&self, id: &str) -> Value {
        self.admin
            .get(&self.at(&format!("/journal-entries/{id}")))
            .await
    }

    async fn post(&self, status: u16, path: &str) -> Value {
        self.admin
            .expect(status, "POST", &self.at(path), Value::Null)
            .await
    }
}

fn calls(state: &BooksState, person: &Person) -> Api {
    person.calls(under_api(weldsuite_books::routers(state, &gate())))
}

/// The debit and credit of each line, in order.
fn amounts(entry: &Value) -> Vec<(&str, &str)> {
    entry["lines"]
        .as_array()
        .expect("lines")
        .iter()
        .map(|line| {
            (
                line["debit"].as_str().expect("debit"),
                line["credit"].as_str().expect("credit"),
            )
        })
        .collect()
}

#[tokio::test]
async fn an_entry_that_does_not_balance_is_refused() {
    let Some(books) = Books::new().await else {
        return;
    };
    let entries = books.at("/journal-entries");
    for (debit, credit) in [
        ("100.00", "90.00"),
        ("100.00", "100.01"),
        ("10.01", "10.00"),
        ("0", "50.00"),
    ] {
        let body = books.sale("2026-03-10", debit, credit).await;
        let answer = books.admin.expect(400, "POST", &entries, body).await;
        assert!(
            answer.to_string().contains("not balanced"),
            "{debit}/{credit}: {answer}"
        );
    }
    let kept = books.admin.get(&entries).await;
    assert_eq!(kept.as_array().map(Vec::len), Some(0), "{kept}");
    assert_eq!(books.events.names().await, Vec::<String>::new());
}

#[tokio::test]
async fn a_draft_is_edited_posted_and_then_fixed() {
    let Some(books) = Books::new().await else {
        return;
    };
    let entries = books.at("/journal-entries");
    let body = books.sale("2026-03-10", "120.50", "120.50").await;
    let id = id_of(&books.admin.create(&entries, body).await);
    assert_eq!(books.events.names().await, ["journal_entry.created"]);

    let path = books.at(&format!("/journal-entries/{id}"));
    books
        .admin
        .patch(&path, json!({ "description": "Till, 10 March" }))
        .await;
    let draft = books.entry(&id).await;
    assert_eq!(draft["status"], "draft");
    assert_eq!(draft["description"], "Till, 10 March");
    assert_eq!(amounts(&draft), [("120.50", "0.00"), ("0.00", "120.50")]);
    assert_eq!(books.events.names().await, ["journal_entry.updated"]);

    books
        .post(200, &format!("/journal-entries/{id}/post"))
        .await;
    assert_eq!(books.entry(&id).await["status"], "posted");
    assert_eq!(books.events.names().await, ["journal_entry.updated"]);

    // Posted is final.
    let change = json!({ "description": "Something else" });
    books.admin.expect(400, "PATCH", &path, change).await;
    books.admin.expect(400, "DELETE", &path, Value::Null).await;
    books
        .post(400, &format!("/journal-entries/{id}/post"))
        .await;
    assert_eq!(books.entry(&id).await["description"], "Till, 10 March");
    assert_eq!(books.events.names().await, Vec::<String>::new());
}

#[tokio::test]
async fn a_reversal_is_the_mirror_of_the_entry_and_happens_once() {
    let Some(books) = Books::new().await else {
        return;
    };
    let body = books.sale("2026-03-10", "75.00", "75.00").await;
    let id = id_of(
        &books
            .admin
            .create(&books.at("/journal-entries"), body)
            .await,
    );
    let reverse = format!("/journal-entries/{id}/reverse");
    books.post(400, &reverse).await;
    books
        .post(200, &format!("/journal-entries/{id}/post"))
        .await;
    books.events.take().await;

    let reversal = id_of(&books.post(201, &reverse).await["data"]);
    assert_eq!(books.events.names().await, ["journal_entry.updated"]);
    let original = books.entry(&id).await;
    assert_eq!(original["status"], "reversed");
    assert_eq!(original["reversedById"], json!(reversal));
    let mirror = books.entry(&reversal).await;
    assert_eq!(mirror["status"], "posted");
    assert_eq!(amounts(&mirror), [("0.00", "75.00"), ("75.00", "0.00")]);

    books.post(400, &reverse).await;
}

#[tokio::test]
async fn a_deleted_draft_leaves_the_journal() {
    let Some(books) = Books::new().await else {
        return;
    };
    let entries = books.at("/journal-entries");
    let keep = books.sale("2026-03-10", "10.00", "10.00").await;
    let keep = id_of(&books.admin.create(&entries, keep).await);
    let gone = books.sale("2026-03-11", "20.00", "20.00").await;
    let gone = id_of(&books.admin.create(&entries, gone).await);
    books.events.take().await;

    let path = books.at(&format!("/journal-entries/{gone}"));
    books.admin.delete(&path).await;
    assert_eq!(books.events.names().await, ["journal_entry.deleted"]);
    books.admin.expect(404, "GET", &path, Value::Null).await;
    let left = books.admin.get(&entries).await;
    let left: Vec<String> = left
        .as_array()
        .expect("entries")
        .iter()
        .map(id_of)
        .collect();
    assert_eq!(left, [keep]);
}

#[tokio::test]
async fn a_closed_period_takes_no_bookings_until_it_is_reopened() {
    let Some(books) = Books::new().await else {
        return;
    };
    let entries = books.at("/journal-entries");
    let body = books.sale("2026-01-20", "15.00", "15.00").await;
    let draft = id_of(&books.admin.create(&entries, body.clone()).await);
    let period = books
        .admin
        .create(
            &books.at("/fiscal-periods"),
            json!({
                "name": "January",
                "type": "month",
                "entityId": books.company,
                "startDate": "2026-01-01",
                "endDate": "2026-01-31",
            }),
        )
        .await;
    let period = format!("/fiscal-periods/{}", id_of(&period));
    books.events.take().await;

    books.post(200, &format!("{period}/close")).await;
    assert_eq!(books.events.names().await, ["fiscal_period.updated"]);
    books
        .admin
        .expect(400, "POST", &entries, body.clone())
        .await;
    books
        .post(400, &format!("/journal-entries/{draft}/post"))
        .await;
    // Another month is open.
    let february = books.sale("2026-02-01", "15.00", "15.00").await;
    books.admin.create(&entries, february).await;

    books.post(200, &format!("{period}/reopen")).await;
    books
        .post(200, &format!("/journal-entries/{draft}/post"))
        .await;
}

#[tokio::test]
async fn each_step_of_the_journal_asks_its_permission() {
    let Some(books) = Books::new().await else {
        return;
    };
    let entries = books.at("/journal-entries");
    let body = books.sale("2026-03-10", "10.00", "10.00").await;
    let id = id_of(&books.admin.create(&entries, body.clone()).await);
    let one = books.at(&format!("/journal-entries/{id}"));
    let post = books.at(&format!("/journal-entries/{id}/post"));
    let reverse = books.at(&format!("/journal-entries/{id}/reverse"));

    books
        .holding(&["invoices:read"])
        .refuses(&[("GET", &entries), ("GET", &one)])
        .await;
    let reader = books.holding(&["journal:read"]);
    reader.get(&one).await;
    reader
        .refuses(&[
            ("POST", &entries),
            ("PATCH", &one),
            ("DELETE", &one),
            ("POST", &post),
            ("POST", &reverse),
        ])
        .await;
    assert_eq!(books.entry(&id).await["status"], "draft");
}
