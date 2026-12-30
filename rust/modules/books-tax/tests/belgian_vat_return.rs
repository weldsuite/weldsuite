//! The Belgian VAT return over the routes: the boxes come from the invoices
//! and bills of the period, a correction the user fills in counts and stays
//! after a recalculation, nothing is sent or downloaded, and the return is
//! marked as filed by hand.

#![allow(
    clippy::disallowed_methods,
    reason = "the parties are written in SQL: contacts belong to another module"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::BooksState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, company, gate, id_of, tenant_db, under_api};

/// A new Belgian company, its books in French, as an admin.
struct Books {
    db: PgPool,
    admin: Api,
    company: String,
}

impl Books {
    async fn new() -> Option<Self> {
        let db = tenant_db()?;
        let state = BooksState::new(Events::new().publisher());
        let gate = gate();
        let mut routers = weldsuite_books::routers(&state, &gate);
        routers.extend(weldsuite_books_sales::routers(&state, &gate));
        routers.extend(weldsuite_books_purchases::routers(&state, &gate));
        routers.extend(weldsuite_books_tax::routers(&state, &gate));
        let admin = Person::new(&db)
            .with_role("ADMIN")
            .calls(under_api(routers));
        let body = json!({
            "jurisdictionCode": "BE",
            "locale": "fr-BE",
            "taxIdentifiers": { "vatNumber": "BE 0123.456.749" },
            "bankDetails": { "iban": "BE68539007547034" },
            "address": { "line1": "Rue 1", "city": "Namur", "postalCode": "5000", "country": "BE" },
        });
        let company = company(&admin, "TVA", body).await;
        Some(Self { db, admin, company })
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
        let rows = rows.as_array().expect("rows");
        let found = rows.iter().find(|row| row[key] == value);
        id_of(found.unwrap_or_else(|| panic!("no {value} in {list}: {rows:?}")))
    }

    async fn party(&self, role: &str) -> String {
        let id = weldsuite_kit::generate_id("pty");
        sqlx::query(
            "insert into parties (id, kind, display_name, role, company_id) \
             values ($1, 'company', 'Partner', $2, $3)",
        )
        .bind(&id)
        .bind(role)
        .bind(weldsuite_kit::generate_id("cmp"))
        .execute(&self.db)
        .await
        .expect("a party");
        id
    }

    async fn post(&self, path: &str, body: Value) -> Value {
        self.admin.expect(200, "POST", &self.at(path), body).await["data"].take()
    }

    async fn invoice(&self, net: &str, rate: &str) -> String {
        let body = json!({
            "contactId": self.party("customer").await,
            "issueDate": "2026-11-15",
            "dueDate": "2026-12-15",
            "billingAddress": { "line1": "Rue 2", "city": "Liège", "postalCode": "4000", "country": "BE" },
            "items": [{
                "description": "Travail",
                "quantity": "1",
                "unitPrice": net,
                "taxRateId": self.find("/tax-rates", "name", rate).await,
            }],
        });
        let id = id_of(&self.admin.create(&self.at("/invoices"), body).await);
        self.post(&format!("/invoices/{id}/finalize"), Value::Null)
            .await;
        id
    }

    /// An approved bill of lines: net amount, account code and rate.
    async fn bill(&self, lines: &[(&str, &str, &str)]) {
        let mut items = Vec::new();
        for (net, account, rate) in lines {
            items.push(json!({
                "description": "Achat",
                "quantity": "1",
                "unitPrice": net,
                "accountId": self.find("/gl-accounts", "code", account).await,
                "taxRateId": self.find("/tax-rates", "name", rate).await,
            }));
        }
        let body = json!({
            "contactId": self.party("supplier").await,
            "billNumber": weldsuite_kit::generate_id("b"),
            "issueDate": "2026-11-20",
            "dueDate": "2026-12-20",
            "items": items,
        });
        let id = id_of(&self.admin.create(&self.at("/bills"), body).await);
        let path = self.at(&format!("/bills/{id}/approve"));
        self.admin.expect(200, "PATCH", &path, Value::Null).await;
    }

    async fn calculate(&self, status: u16, period: &str, end: &str) -> Value {
        let body = json!({ "periodType": period, "periodStart": "2026-10-01", "periodEnd": end });
        self.admin
            .expect(status, "POST", &self.at("/vat-returns/calculate"), body)
            .await["data"]
            .take()
    }
}

/// The boxes that are not 0, by key.
fn filled(vat_return: &Value) -> Vec<String> {
    let boxes = vat_return["rubrieken"].as_object().expect("boxes");
    let mut filled: Vec<String> = boxes
        .iter()
        .filter(|(key, amount)| key.starts_with('b') && amount.as_f64() != Some(0.0))
        .map(|(key, amount)| format!("{key} {amount}"))
        .collect();
    filled.sort();
    filled
}

#[tokio::test]
async fn the_boxes_follow_from_the_books_and_are_filed_by_hand() {
    let Some(books) = Books::new().await else {
        return;
    };
    // The books are in French, on the Belgian chart.
    books.find("/gl-accounts", "name", "Fournisseurs").await;
    books.invoice("1000.00", "TVA 21 %").await;
    let credited = books.invoice("100.00", "TVA 6 %").await;
    let credit = books.at(&format!("/invoices/{credited}/credit-note"));
    let note = id_of(&books.admin.create(&credit, Value::Null).await);
    let dated = json!({ "issueDate": "2026-12-01" });
    let path = books.at(&format!("/invoices/{note}"));
    books.admin.patch(&path, dated).await;
    books
        .post(&format!("/invoices/{note}/finalize"), Value::Null)
        .await;
    // Goods, a machine and a service on one bill.
    books
        .bill(&[
            ("200.00", "604000", "TVA 21 %"),
            ("100.00", "230000", "TVA 21 %"),
            ("50.00", "612300", "TVA 21 %"),
        ])
        .await;
    // Goods from another EU country: the buyer owes and deducts the VAT.
    books
        .bill(&[("400.00", "604000", "Achat de biens de l’UE 21 %")])
        .await;

    // Belgium has no yearly return.
    books.calculate(400, "yearly", "2026-12-31").await;
    let first = books.calculate(201, "quarterly", "2026-12-31").await;
    assert_eq!(
        filled(&first),
        [
            "b01 100",
            "b03 1000",
            "b49 100",
            "b54 216",
            "b55 84",
            "b59 157.5",
            "b64 6",
            "b71 136.5",
            "b81 600",
            "b82 50",
            "b83 100",
            "b86 400"
        ]
    );

    let id = id_of(&first);
    let one = books.at(&format!("/vat-returns/{id}"));
    let adjusted = books
        .admin
        .patch(&one, json!({ "rubrieken": { "m62": 36.5 } }))
        .await;
    assert_eq!(adjusted["rubrieken"]["b71"], json!(100));
    let again = books.calculate(200, "quarterly", "2026-12-31").await;
    assert_eq!(again["rubrieken"]["b62"], json!(36.5));
    assert_eq!(again["rubrieken"]["r5g"], json!(100));

    for (method, path) in [("POST", "file"), ("GET", "xml")] {
        let path = books.at(&format!("/vat-returns/{id}/{path}"));
        books.admin.expect(400, method, &path, Value::Null).await;
    }
    let filed = books
        .post(&format!("/vat-returns/{id}/mark-filed"), json!({}))
        .await;
    assert_eq!(filed["status"], "filed");
    let check = books
        .post(&format!("/vat-returns/{id}/suppletie"), Value::Null)
        .await;
    assert_eq!(check["correctionRequired"], json!(false));
    assert_eq!(check["netDiff"], json!(0));
    let listed = books.admin.get(&books.at("/vat-returns")).await;
    assert_eq!(listed[0]["rubrieken"]["b71"], json!(100));
}
