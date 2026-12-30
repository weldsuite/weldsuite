//! The books of a company in a country whose VAT return is copied by hand,
//! for the tests of those returns.

#![allow(
    clippy::disallowed_methods,
    reason = "the parties are written in SQL: contacts belong to another module"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::BooksState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, company, gate, id_of, tenant_db, under_api};

/// The books of a new company, as an admin.
pub(crate) struct Books {
    pub(crate) db: PgPool,
    pub(crate) admin: Api,
    pub(crate) company: String,
}

impl Books {
    /// `body` is the entity to create.
    pub(crate) async fn new(name: &str, body: Value) -> Option<Self> {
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
        let company = company(&admin, name, body).await;
        Some(Self { db, admin, company })
    }

    pub(crate) fn at(&self, path: &str) -> String {
        format!("/api{path}?entityId={}", self.company)
    }

    /// The id of the row of `list` whose `key` is `value`.
    pub(crate) async fn find(&self, list: &str, key: &str, value: &str) -> String {
        let rows = self
            .admin
            .get(&format!("{}&pageSize=500&limit=500", self.at(list)))
            .await;
        let rows = rows.as_array().expect("rows");
        let found = rows.iter().find(|row| row[key] == value);
        id_of(found.unwrap_or_else(|| panic!("no {value} in {list}: {rows:?}")))
    }

    pub(crate) async fn party(&self, role: &str) -> String {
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

    pub(crate) async fn post(&self, path: &str, body: Value) -> Value {
        self.admin.expect(200, "POST", &self.at(path), body).await["data"].take()
    }

    pub(crate) async fn invoice(&self, net: &str, rate: &str) -> String {
        let body = json!({
            "contactId": self.party("customer").await,
            "issueDate": "2026-11-15",
            "dueDate": "2026-12-15",
            "billingAddress": { "line1": "Rue 2", "city": "Berlin", "postalCode": "10115", "country": "DE" },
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
    pub(crate) async fn bill(&self, lines: &[(&str, &str, &str)]) {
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

    pub(crate) async fn calculate(&self, status: u16, period: &str, end: &str) -> Value {
        let body = json!({ "periodType": period, "periodStart": "2026-10-01", "periodEnd": end });
        self.admin
            .expect(status, "POST", &self.at("/vat-returns/calculate"), body)
            .await["data"]
            .take()
    }
}

/// The boxes that are not 0, by key.
pub(crate) fn filled(vat_return: &Value) -> Vec<String> {
    let boxes = vat_return["rubrieken"].as_object().expect("boxes");
    let mut filled: Vec<String> = boxes
        .iter()
        .filter(|(key, amount)| key.starts_with('b') && amount.as_f64() != Some(0.0))
        .map(|(key, amount)| format!("{key} {amount}"))
        .collect();
    filled.sort();
    filled
}
