//! An invoice over its routes: numbers run on without gaps per company, the
//! totals follow the lines, finalising books a balanced entry and freezes the
//! invoice, a payment settles it, a credit note takes it back, and each step
//! asks its permission and publishes its event.

#![allow(
    clippy::disallowed_methods,
    reason = "the customer is written in SQL: contacts belong to another module"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::BooksState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, dutch_company, gate, id_of, tenant_db, under_api};

const HIGH: &str = "BTW Hoog 21%";
const LOW: &str = "BTW Laag 9%";

/// A new Dutch company, a customer, and its books as an admin.
struct Sales {
    events: Events,
    state: BooksState,
    person: Person,
    admin: Api,
    company: String,
    customer: String,
}

impl Sales {
    async fn new() -> Option<Self> {
        let db = tenant_db()?;
        let events = Events::new();
        let state = BooksState::new(events.publisher());
        let person = Person::new(&db);
        let admin = calls(&state, &person.with_role("ADMIN"));
        let company = dutch_company(&admin, "Sales").await;
        let customer = customer(&db).await;
        events.take().await;
        Some(Self {
            events,
            state,
            person,
            admin,
            company,
            customer,
        })
    }

    fn at(&self, path: &str) -> String {
        format!("/api{path}?entityId={}", self.company)
    }

    /// The company's tax rate called `name`.
    async fn rate(&self, name: &str) -> String {
        let rates = self.admin.get(&self.at("/tax-rates")).await;
        let found = rates
            .as_array()
            .expect("rates")
            .iter()
            .find(|rate| rate["name"] == name);
        id_of(found.unwrap_or_else(|| panic!("no rate {name}")))
    }

    async fn draft(&self, items: Value) -> Value {
        let body = json!({
            "contactId": self.customer,
            "issueDate": "2026-03-10",
            "dueDate": "2026-04-09",
            "billingAddress": { "line1": "Main 1", "city": "Amsterdam", "postalCode": "1011AA", "country": "NL" },
            "items": items,
        });
        self.admin.create(&self.at("/invoices"), body).await
    }

    /// A finalised invoice of 100.00 with 21% VAT.
    async fn invoice(&self) -> String {
        let rate = self.rate(HIGH).await;
        let draft = self
            .draft(json!([{ "description": "Work", "quantity": "1", "unitPrice": "100", "taxRateId": rate }]))
            .await;
        let id = id_of(&draft);
        self.act(200, &id, "finalize", Value::Null).await;
        id
    }

    async fn detail(&self, id: &str) -> Value {
        self.admin.get(&self.at(&format!("/invoices/{id}"))).await
    }

    async fn act(&self, status: u16, id: &str, step: &str, body: Value) -> Value {
        let path = self.at(&format!("/invoices/{id}/{step}"));
        self.admin.expect(status, "POST", &path, body).await["data"].take()
    }
}

fn calls(state: &BooksState, person: &Person) -> Api {
    let gate = gate();
    let mut routers = weldsuite_books::routers(state, &gate);
    routers.extend(weldsuite_books_sales::routers(state, &gate));
    person.calls(under_api(routers))
}

async fn customer(db: &PgPool) -> String {
    let id = weldsuite_kit::generate_id("pty");
    sqlx::query(
        "insert into parties (id, kind, display_name, role, company_id) \
         values ($1, 'company', 'Buyer', 'customer', $2)",
    )
    .bind(&id)
    .bind(weldsuite_kit::generate_id("cmp"))
    .execute(db)
    .await
    .expect("a customer");
    id
}

fn cents(amount: &Value) -> i64 {
    let text = amount.as_str().expect("an amount");
    let (whole, part) = text.split_once('.').expect("two decimals");
    let sign = if whole.starts_with('-') { -1 } else { 1 };
    whole.parse::<i64>().expect("euros") * 100 + sign * part.parse::<i64>().expect("cents")
}

#[tokio::test]
async fn the_totals_follow_the_lines() {
    let Some(sales) = Sales::new().await else {
        return;
    };
    let (high, low) = (sales.rate(HIGH).await, sales.rate(LOW).await);
    let draft = sales
        .draft(json!([
            { "description": "Hours", "quantity": "3", "unitPrice": "33.33", "taxRateId": high },
            { "description": "Book", "quantity": "2", "unitPrice": "10.00", "discountPercent": "10", "taxRateId": low },
        ]))
        .await;
    assert_eq!(draft["status"], "draft");
    // 99.99 at 21% is 21.00; 20.00 less 10% is 18.00, at 9% 1.62.
    assert_eq!(draft["subtotal"], "117.99", "{draft}");
    assert_eq!(draft["taxTotal"], "22.62", "{draft}");
    assert_eq!(draft["total"], "140.61", "{draft}");
    assert_eq!(draft["balanceDue"], "140.61");
    assert_eq!(sales.events.names().await, ["invoice.created"]);

    let id = id_of(&draft);
    let path = sales.at(&format!("/invoices/{id}"));
    let one = json!({ "items": [{ "description": "Hours", "quantity": "1", "unitPrice": "50", "taxRateId": high }] });
    sales.admin.patch(&path, one).await;
    let changed = sales.detail(&id).await;
    assert_eq!(changed["total"], "60.50");
    assert_eq!(changed["items"].as_array().map(Vec::len), Some(1));
    assert_eq!(sales.events.names().await, ["invoice.updated"]);
}

#[tokio::test]
async fn numbers_run_on_per_company() {
    let (Some(ours), Some(theirs)) = (Sales::new().await, Sales::new().await) else {
        return;
    };
    let line = json!([{ "description": "Work", "quantity": "1", "unitPrice": "1" }]);
    let mut numbers = Vec::new();
    for _ in 0..3 {
        let invoice = ours.draft(line.clone()).await;
        numbers.push(
            invoice["invoiceNumber"]
                .as_str()
                .expect("a number")
                .to_owned(),
        );
    }
    let counted: Vec<u64> = numbers
        .iter()
        .map(|number| {
            let digits = number.rsplit('-').next().expect("a counter");
            digits.parse().expect("a number")
        })
        .collect();
    assert_eq!(
        counted,
        [counted[0], counted[0] + 1, counted[0] + 2],
        "{numbers:?}"
    );

    // Another company counts for itself.
    let other = theirs.draft(line.clone()).await;
    assert_eq!(other["invoiceNumber"], json!(numbers[0]));

    // Two at once never share a number.
    let (a, b) = tokio::join!(ours.draft(line.clone()), ours.draft(line));
    assert_ne!(a["invoiceNumber"], b["invoiceNumber"]);
}

#[tokio::test]
async fn finalising_books_a_balanced_entry_and_freezes_the_invoice() {
    let Some(sales) = Sales::new().await else {
        return;
    };
    let rate = sales.rate(HIGH).await;
    let line = json!([{ "description": "Work", "quantity": "3", "unitPrice": "33.33", "taxRateId": rate }]);
    let id = id_of(&sales.draft(line).await);
    sales.events.take().await;

    let done = sales.act(200, &id, "finalize", Value::Null).await;
    assert_eq!(
        sales.events.names().await,
        ["invoice.updated", "journal_entry.created"]
    );
    let entry = done["journalEntryId"].as_str().expect("an entry");
    let entry = sales
        .admin
        .get(&sales.at(&format!("/journal-entries/{entry}")))
        .await;
    assert_eq!(entry["status"], "posted");
    let lines = entry["lines"].as_array().expect("lines");
    let side = |side: &str| lines.iter().map(|line| cents(&line[side])).sum::<i64>();
    assert_eq!((side("debit"), side("credit")), (12099, 12099), "{entry}");

    let path = sales.at(&format!("/invoices/{id}"));
    let change = json!({ "notes": "Late change" });
    sales.admin.expect(400, "PATCH", &path, change).await;
    sales.admin.expect(400, "DELETE", &path, Value::Null).await;
    sales.act(400, &id, "finalize", Value::Null).await;
    assert_eq!(sales.events.names().await, Vec::<String>::new());
}

#[tokio::test]
async fn payments_settle_an_invoice_and_a_credit_note_takes_it_back() {
    let Some(sales) = Sales::new().await else {
        return;
    };
    let paid = sales.invoice().await;
    sales.events.take().await;
    let pay = |amount: &str| json!({ "amount": amount, "date": "2026-03-20", "paymentMethod": "bank_transfer" });
    let part = sales.act(201, &paid, "record-payment", pay("21.00")).await;
    assert_eq!(part["balanceDue"], "100.00", "{part}");
    assert_ne!(part["status"], "paid");
    let rest = sales.act(201, &paid, "record-payment", pay("100.00")).await;
    assert_eq!(rest["balanceDue"], "0.00", "{rest}");
    assert_eq!(rest["status"], "paid");
    assert_eq!(
        sales.events.names().await,
        ["payment.created", "payment.created"]
    );

    let wrong = sales.invoice().await;
    let note = sales.act(201, &wrong, "credit-note", json!({})).await;
    let credit = sales.detail(&id_of(&note)).await;
    assert_eq!(credit["type"], "credit_note");
    assert_eq!(cents(&credit["total"]).abs(), 12100, "{credit}");
    assert_eq!(credit["creditNoteForInvoiceId"], json!(wrong));
    let notes = sales.detail(&wrong).await["creditNotes"].take();
    assert_eq!(notes.as_array().map(Vec::len), Some(1), "{notes}");
}

#[tokio::test]
async fn a_draft_can_be_deleted_and_is_gone_from_the_list() {
    let Some(sales) = Sales::new().await else {
        return;
    };
    let line = json!([{ "description": "Work", "quantity": "1", "unitPrice": "1" }]);
    let gone = id_of(&sales.draft(line.clone()).await);
    let kept = id_of(&sales.draft(line).await);
    sales.events.take().await;

    let path = sales.at(&format!("/invoices/{gone}"));
    sales.admin.expect(200, "DELETE", &path, Value::Null).await;
    assert_eq!(sales.events.names().await, ["invoice.deleted"]);
    sales.admin.expect(404, "GET", &path, Value::Null).await;
    let left = sales.admin.get(&sales.at("/invoices")).await;
    let left: Vec<String> = left
        .as_array()
        .expect("invoices")
        .iter()
        .map(id_of)
        .collect();
    assert_eq!(left, [kept]);
}

#[tokio::test]
async fn each_step_of_an_invoice_asks_its_permission() {
    let Some(sales) = Sales::new().await else {
        return;
    };
    let line = json!([{ "description": "Work", "quantity": "1", "unitPrice": "1" }]);
    let id = id_of(&sales.draft(line).await);
    let list = sales.at("/invoices");
    let one = sales.at(&format!("/invoices/{id}"));
    let step = |name: &str| sales.at(&format!("/invoices/{id}/{name}"));

    let holding = |keys: &[&str]| calls(&sales.state, &sales.person.colleague().holding(keys));
    holding(&["journal:read"])
        .refuses(&[("GET", &list), ("GET", &one)])
        .await;
    let reader = holding(&["invoices:read"]);
    reader.get(&one).await;
    reader
        .refuses(&[
            ("POST", &list),
            ("PATCH", &one),
            ("DELETE", &one),
            ("POST", &step("finalize")),
            ("POST", &step("credit-note")),
            ("POST", &step("duplicate")),
        ])
        .await;
    // Money in is a banking matter, not one of invoicing.
    holding(&["invoices:read", "invoices:create", "invoices:update"])
        .refuses(&[("POST", &step("record-payment"))])
        .await;
    assert_eq!(sales.detail(&id).await["status"], "draft");
}
