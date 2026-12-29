//! The VAT return over its routes: it adds up what the invoices and the
//! journal of the period booked, a recalculation keeps one return per period,
//! a filed return is final, and each step asks its permission and publishes
//! its event.

#![allow(
    clippy::disallowed_methods,
    reason = "the customer is written in SQL: contacts belong to another module"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::BooksState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, dutch_company, gate, id_of, tenant_db, under_api};

/// A new Dutch company and its books as an admin.
struct Books {
    db: PgPool,
    events: Events,
    state: BooksState,
    person: Person,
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
        let company = dutch_company(&admin, "VAT").await;
        events.take().await;
        Some(Self {
            db,
            events,
            state,
            person,
            admin,
            company,
        })
    }

    fn at(&self, path: &str) -> String {
        format!("/api{path}?entityId={}", self.company)
    }

    /// The id of the row of `list` whose `key` is `value`.
    async fn find(&self, list: &str, key: &str, value: &str) -> String {
        let rows = self
            .admin
            .get(&format!("{}&pageSize=500&limit=500", self.at(list)))
            .await;
        let found = rows
            .as_array()
            .expect("rows")
            .iter()
            .find(|row| row[key] == value);
        id_of(found.unwrap_or_else(|| panic!("no {value} in {list}")))
    }

    /// A finalised invoice of one line, dated `date`.
    async fn invoice(&self, date: &str, net: &str, rate: &str) -> String {
        let customer = weldsuite_kit::generate_id("pty");
        sqlx::query(
            "insert into parties (id, kind, display_name, role, company_id) \
             values ($1, 'company', 'Buyer', 'customer', $2)",
        )
        .bind(&customer)
        .bind(weldsuite_kit::generate_id("cmp"))
        .execute(&self.db)
        .await
        .expect("a customer");
        let body = json!({
            "contactId": customer,
            "issueDate": date,
            "dueDate": date,
            "billingAddress": { "line1": "Main 2", "city": "Utrecht", "postalCode": "3511AA", "country": "NL" },
            "items": [{
                "description": "Work",
                "quantity": "1",
                "unitPrice": net,
                "taxRateId": self.find("/tax-rates", "name", rate).await,
            }],
        });
        let id = id_of(&self.admin.create(&self.at("/invoices"), body).await);
        let finalize = self.at(&format!("/invoices/{id}/finalize"));
        self.admin.expect(200, "POST", &finalize, Value::Null).await;
        id
    }

    /// A posted cost of 121.00, of which 21.00 is VAT to reclaim.
    async fn cost(&self, date: &str) {
        let body = json!({
            "date": date,
            "description": "Desk",
            "lines": [
                {
                    "accountId": self.find("/gl-accounts", "code", "4000").await,
                    "debit": "121.00",
                    "taxRateId": self.find("/tax-rates", "name", INPUT).await,
                    "taxAmount": "21.00",
                },
                { "accountId": self.find("/gl-accounts", "code", "1100").await, "credit": "121.00" },
            ],
        });
        let id = id_of(&self.admin.create(&self.at("/journal-entries"), body).await);
        let post = self.at(&format!("/journal-entries/{id}/post"));
        self.admin.expect(200, "POST", &post, Value::Null).await;
    }

    async fn calculate(&self, status: u16) -> Value {
        self.admin
            .expect(
                status,
                "POST",
                &self.at("/vat-returns/calculate"),
                first_quarter(),
            )
            .await["data"]
            .take()
    }
}

const HIGH: &str = "BTW Hoog 21%";
const LOW: &str = "BTW Laag 9%";
const INPUT: &str = "BTW Voorbelasting 21%";

fn first_quarter() -> Value {
    json!({ "periodType": "quarterly", "periodStart": "2026-01-01", "periodEnd": "2026-03-31" })
}

fn calls(state: &BooksState, person: &Person) -> Api {
    let gate = gate();
    let mut routers = weldsuite_books::routers(state, &gate);
    routers.extend(weldsuite_books_sales::routers(state, &gate));
    routers.extend(weldsuite_books_tax::routers(state, &gate));
    person.calls(under_api(routers))
}

/// The boxes of a return, in `keys`' order.
fn boxes<const N: usize>(vat_return: &Value, keys: [&str; N]) -> [f64; N] {
    keys.map(|key| {
        vat_return["rubrieken"][key]
            .as_f64()
            .unwrap_or_else(|| panic!("no {key}: {vat_return}"))
    })
}

#[tokio::test]
#[allow(clippy::float_cmp, reason = "whole cents, as the return rounds them")]
async fn the_return_adds_up_what_the_period_booked() {
    let Some(books) = Books::new().await else {
        return;
    };
    books.invoice("2026-01-15", "100.00", HIGH).await;
    let credited = books.invoice("2026-02-10", "50.00", HIGH).await;
    books.invoice("2026-03-31", "200.00", LOW).await;
    books.cost("2026-02-20").await;
    // The next quarter's.
    books.invoice("2026-04-01", "1000.00", HIGH).await;
    books.events.take().await;

    let first = books.calculate(201).await;
    assert_eq!(books.events.names().await, ["vat_return.created"]);
    let [high, high_vat, low, low_vat] = boxes(&first, ["r1a", "r1aBtw", "r1b", "r1bBtw"]);
    assert_eq!([high, high_vat, low, low_vat], [150.0, 31.5, 200.0, 18.0]);
    // Owed, reclaimed, and what is left to pay.
    let totals = boxes(&first, ["r5a", "r5b", "r5c", "r5g"]);
    assert_eq!(totals, [49.5, 21.0, 28.5, 28.5]);

    // A credit note takes its VAT back out, in the same return.
    let credit = books.at(&format!("/invoices/{credited}/credit-note"));
    let note = id_of(&books.admin.create(&credit, Value::Null).await);
    let dated = json!({ "issueDate": "2026-03-15" });
    let note_path = books.at(&format!("/invoices/{note}"));
    books.admin.patch(&note_path, dated).await;
    let finalize = books.at(&format!("/invoices/{note}/finalize"));
    books
        .admin
        .expect(200, "POST", &finalize, Value::Null)
        .await;
    books.events.take().await;
    let again = books.calculate(200).await;
    assert_eq!(again["id"], first["id"]);
    assert_eq!(books.events.names().await, ["vat_return.updated"]);
    assert_eq!(boxes(&again, ["r1a", "r1aBtw"]), [100.0, 21.0]);
    assert_eq!(boxes(&again, ["r5a", "r5g"]), [39.0, 18.0]);
}

#[tokio::test]
async fn a_filed_return_is_final() {
    let Some(books) = Books::new().await else {
        return;
    };
    books.invoice("2026-01-15", "100.00", HIGH).await;
    let id = id_of(&books.calculate(201).await);
    let one = books.at(&format!("/vat-returns/{id}"));
    books.events.take().await;

    let filed = books.at(&format!("/vat-returns/{id}/mark-filed"));
    let how = json!({ "filingReference": "Portal", "filedAt": "2026-04-20" });
    books.admin.expect(200, "POST", &filed, how.clone()).await;
    assert_eq!(books.events.names().await, ["vat_return.updated"]);

    books.calculate(400).await;
    books.admin.expect(400, "POST", &filed, how).await;
    let notes = json!({ "notes": "Late" });
    books.admin.expect(400, "PATCH", &one, notes).await;
    books.admin.expect(400, "DELETE", &one, Value::Null).await;
    assert_eq!(books.events.names().await, Vec::<String>::new());
}

#[tokio::test]
async fn a_period_has_one_return() {
    let Some(books) = Books::new().await else {
        return;
    };
    let id = id_of(&books.calculate(201).await);
    let calculate = books.at("/vat-returns/calculate");
    let january =
        json!({ "periodType": "monthly", "periodStart": "2026-01-01", "periodEnd": "2026-01-31" });
    books
        .admin
        .expect(400, "POST", &calculate, january.clone())
        .await;
    let half = json!({ "periodType": "quarterly", "periodStart": "2026-04-01", "periodEnd": "2026-05-15" });
    books.admin.expect(400, "POST", &calculate, half).await;

    // Without the quarter's return, its month is free.
    books.events.take().await;
    let one = books.at(&format!("/vat-returns/{id}"));
    books.admin.delete(&one).await;
    assert_eq!(books.events.names().await, ["vat_return.deleted"]);
    books.admin.expect(404, "GET", &one, Value::Null).await;
    books.admin.create(&calculate, january).await;
}

#[tokio::test]
async fn each_step_of_the_return_asks_its_permission() {
    let Some(books) = Books::new().await else {
        return;
    };
    let id = id_of(&books.calculate(201).await);
    let list = books.at("/vat-returns");
    let one = books.at(&format!("/vat-returns/{id}"));
    let holding = |keys: &[&str]| calls(&books.state, &books.person.colleague().holding(keys));

    holding(&["invoices:read"])
        .refuses(&[("GET", &list), ("GET", &one)])
        .await;
    let reader = holding(&["reports:read"]);
    reader.get(&one).await;
    reader
        .refuses(&[
            ("POST", &books.at("/vat-returns/calculate")),
            ("PATCH", &one),
            ("DELETE", &one),
            ("POST", &books.at(&format!("/vat-returns/{id}/file"))),
            ("POST", &books.at(&format!("/vat-returns/{id}/mark-filed"))),
            ("POST", &books.at(&format!("/vat-returns/{id}/suppletie"))),
        ])
        .await;
}
