//! A US sales tax return over its routes: it adds up the agency's rows of the
//! tax ledger, adjustments move what is due, filing freezes it and stamps the
//! rows, the payment books a balanced entry, and each step asks its
//! permission and publishes its event.

#![allow(
    clippy::disallowed_methods,
    reason = "the tax ledger is written in SQL: only the tax engine fills it"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::BooksState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, company, gate, id_of, tenant_db, under_api};

/// A new Texan company registered with its state, and its books as its owner.
struct Books {
    db: PgPool,
    events: Events,
    state: BooksState,
    person: Person,
    owner: Api,
    company: String,
    agency: String,
}

/// A row of the tax ledger.
#[derive(Clone, Copy)]
struct Sale {
    date: &'static str,
    gross: &'static str,
    /// The exempt part of the gross amount, sold for resale.
    resale: &'static str,
    /// The buyer's exemption certificate, which the exempt part needs.
    certificate: Option<&'static str>,
    taxable: &'static str,
    tax: &'static str,
}

impl Books {
    async fn new() -> Option<Self> {
        let db = tenant_db()?;
        let events = Events::new();
        let state = BooksState::new(events.publisher());
        let person = Person::new(&db);
        let owner = calls(&state, &person.with_role("OWNER"));
        let texas = json!({
            "jurisdictionCode": "US",
            "address": { "line1": "1 Main St", "city": "Austin", "state": "TX", "postalCode": "78701", "country": "US" },
        });
        let company = company(&owner, "Sales tax", texas).await;
        let agency = owner
            .create(
                &format!("/api/sales-tax-agencies?entityId={company}"),
                json!({
                    "stateCode": "TX",
                    "status": "registered",
                    "registrationNumber": "TX-1",
                    "filingFrequency": "monthly",
                    "firstPeriodStart": "2026-01-01",
                }),
            )
            .await;
        events.take().await;
        Some(Self {
            db,
            events,
            state,
            person,
            owner,
            company,
            agency: id_of(&agency),
        })
    }

    fn at(&self, path: &str) -> String {
        format!("/api{path}?entityId={}", self.company)
    }

    async fn sold(&self, sale: Sale) {
        sqlx::query(
            "insert into tax_lines (id, entity_id, source_type, source_id, journal_entry_id, tax_date, \
               direction, rate, jurisdiction_code, jurisdiction_level, state_code, gross_amount, \
               exempt_amount, exempt_reason, taxable_amount, tax_amount, currency, \
               base_taxable_amount, base_tax_amount, agency_id, certificate_id) \
             values ($1, $2, 'invoice', $3, $4, $5::date, 'sales', 6.25, 'US-TX', 'state', 'TX', \
               $6::numeric, $7::numeric, case when $7::numeric = 0 then null else 'resale' end, \
               $8::numeric, $9::numeric, 'USD', $8::numeric, $9::numeric, $10, $11)",
        )
        .bind(weldsuite_kit::generate_id("txl"))
        .bind(&self.company)
        .bind(weldsuite_kit::generate_id("inv"))
        .bind(weldsuite_kit::generate_id("je"))
        .bind(sale.date)
        .bind(sale.gross)
        .bind(sale.resale)
        .bind(sale.taxable)
        .bind(sale.tax)
        .bind(&self.agency)
        .bind(sale.certificate)
        .execute(&self.db)
        .await
        .expect("a row of the tax ledger");
    }

    async fn open(&self, start: &str, end: &str) -> String {
        let body = json!({ "agencyId": self.agency, "periodStart": start, "periodEnd": end });
        id_of(&self.owner.create(&self.at("/tax-returns"), body).await)
    }

    /// January's return with 62.50 due, calculated.
    async fn january(&self) -> String {
        self.sold(Sale {
            date: "2026-01-15",
            gross: "1000.00",
            resale: "0",
            certificate: None,
            taxable: "1000.00",
            tax: "62.50",
        })
        .await;
        let id = self.open("2026-01-01", "2026-01-31").await;
        self.act(200, &id, "calculate", Value::Null).await;
        self.events.take().await;
        id
    }

    async fn act(&self, status: u16, id: &str, step: &str, body: Value) -> Value {
        let path = self.at(&format!("/tax-returns/{id}/{step}"));
        self.owner.expect(status, "POST", &path, body).await["data"].take()
    }
}

fn calls(state: &BooksState, person: &Person) -> Api {
    let gate = gate();
    let mut routers = weldsuite_books::routers(state, &gate);
    routers.extend(weldsuite_books_sales_tax::routers(state, &gate));
    person.calls(under_api(routers))
}

fn amount(value: &Value) -> f64 {
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .unwrap_or_else(|| panic!("no amount: {value}"))
}

#[tokio::test]
#[allow(clippy::float_cmp, reason = "whole cents, as the return rounds them")]
async fn the_return_adds_up_the_periods_sales() {
    let Some(books) = Books::new().await else {
        return;
    };
    for sale in [
        Sale {
            date: "2026-01-01",
            gross: "1000.00",
            resale: "0",
            certificate: None,
            taxable: "1000.00",
            tax: "62.50",
        },
        Sale {
            date: "2026-01-31",
            gross: "500.00",
            resale: "300.00",
            certificate: Some("cert_1"),
            taxable: "200.00",
            tax: "12.50",
        },
        // February's.
        Sale {
            date: "2026-02-01",
            gross: "800.00",
            resale: "0",
            certificate: None,
            taxable: "800.00",
            tax: "50.00",
        },
    ] {
        books.sold(sale).await;
    }
    let id = books.open("2026-01-01", "2026-01-31").await;
    assert_eq!(books.events.names().await, ["tax_return.created"]);
    let done = books.act(200, &id, "calculate", Value::Null).await;
    assert_eq!(books.events.names().await, ["tax_return.updated"]);
    assert_eq!(done["status"], "calculated");
    let summary = &done["summary"];
    let of = |key: &str| amount(&summary[key]);
    assert_eq!(
        [
            of("grossSales"),
            of("totalDeductions"),
            of("taxableSales"),
            of("salesTaxDue")
        ],
        [1500.0, 300.0, 1200.0, 75.0],
        "{summary}"
    );
    assert_eq!(amount(&done["totalDue"]), 75.0);

    // An exempt sale without a certificate is taxed after all.
    let bare = Sale {
        date: "2026-01-10",
        gross: "100.00",
        resale: "100.00",
        certificate: None,
        taxable: "0",
        tax: "0",
    };
    books.sold(bare).await;
    let again = books.act(200, &id, "calculate", Value::Null).await;
    let uncured = amount(&again["summary"]["uncuredExempt"]["tax"]);
    assert_eq!(
        (uncured, amount(&again["totalDue"])),
        (6.25, 81.25),
        "{again}"
    );

    // An adjustment moves what is due, not the worksheet.
    let path = books.at(&format!("/tax-returns/{id}"));
    let penalty =
        json!({ "adjustments": [{ "type": "penalty", "amount": 5, "description": "Late" }] });
    let adjusted = books.owner.patch(&path, penalty).await;
    assert_eq!(amount(&adjusted["totalDue"]), 86.25, "{adjusted}");
    assert_eq!(amount(&adjusted["summary"]["salesTaxDue"]), 81.25);
}

#[tokio::test]
async fn a_period_has_one_return() {
    let Some(books) = Books::new().await else {
        return;
    };
    let id = books.open("2026-01-01", "2026-01-31").await;
    books.events.take().await;
    let list = books.at("/tax-returns");
    let of = |start: &str, end: &str| json!({ "agencyId": books.agency, "periodStart": start, "periodEnd": end });
    let january = of("2026-01-01", "2026-01-31");
    books
        .owner
        .expect(409, "POST", &list, january.clone())
        .await;
    // Not a month, for an agency that is filed monthly.
    let odd = of("2026-02-01", "2026-03-31");
    books.owner.expect(400, "POST", &list, odd).await;

    let path = books.at(&format!("/tax-returns/{id}"));
    books.owner.delete(&path).await;
    assert_eq!(books.events.names().await, ["tax_return.deleted"]);
    books.owner.expect(404, "GET", &path, Value::Null).await;
    books.owner.create(&list, january).await;
}

#[tokio::test]
async fn filing_needs_a_calculation_of_the_ledger_as_it_is() {
    let Some(books) = Books::new().await else {
        return;
    };
    let id = books.open("2026-01-01", "2026-01-31").await;
    let confirmation = json!({ "confirmationNumber": "C-1", "filedAt": "2026-02-10" });
    books.act(400, &id, "file", confirmation.clone()).await;
    books.act(200, &id, "calculate", Value::Null).await;

    // A sale booked since: the worksheet no longer holds.
    books
        .sold(Sale {
            date: "2026-01-20",
            gross: "100.00",
            resale: "0",
            certificate: None,
            taxable: "100.00",
            tax: "6.25",
        })
        .await;
    books.act(409, &id, "file", confirmation.clone()).await;
    books.act(200, &id, "calculate", Value::Null).await;
    // Not before the period is over.
    let early = json!({ "confirmationNumber": "C-1", "filedAt": "2026-01-30" });
    books.act(400, &id, "file", early).await;
    books.events.take().await;

    let filed = books.act(200, &id, "file", confirmation.clone()).await;
    assert_eq!(filed["status"], "filed");
    assert_eq!(books.events.names().await, ["tax_return.filed"]);
    let stamped: i64 =
        sqlx::query_scalar("select count(*) from tax_lines where tax_return_id = $1")
            .bind(&id)
            .fetch_one(&books.db)
            .await
            .expect("the stamped rows");
    assert_eq!(stamped, 1);

    // Filed is final.
    books.act(409, &id, "file", confirmation).await;
    books.act(409, &id, "calculate", Value::Null).await;
    let path = books.at(&format!("/tax-returns/{id}"));
    let (status, answer) = books.owner.call("DELETE", &path, Value::Null).await;
    assert!(status.is_client_error(), "{answer}");
}

#[tokio::test]
async fn the_payment_books_what_was_due() {
    let Some(books) = Books::new().await else {
        return;
    };
    let ledger = books
        .owner
        .get(&format!(
            "{}&pageSize=500&limit=500",
            books.at("/gl-accounts")
        ))
        .await;
    let ledger = ledger
        .as_array()
        .expect("accounts")
        .iter()
        .find(|account| account["type"] == "asset")
        .map(id_of)
        .expect("an asset account");
    let bank = weldsuite_kit::generate_id("bank");
    sqlx::query("insert into bank_accounts (id, entity_id, name, ledger_account_id) values ($1, $2, 'Bank', $3)")
        .bind(&bank)
        .bind(&books.company)
        .bind(&ledger)
        .execute(&books.db)
        .await
        .expect("a bank account");
    let id = books.january().await;
    let pay =
        |amount: f64| json!({ "bankAccountId": bank, "amount": amount, "date": "2026-02-15" });
    books.act(400, &id, "payment", pay(62.5)).await;
    let confirmation = json!({ "confirmationNumber": "C-1", "filedAt": "2026-02-10" });
    books.act(200, &id, "file", confirmation).await;
    books.events.take().await;

    // Another amount needs its reason.
    books.act(400, &id, "payment", pay(60.0)).await;
    let paid = books.act(200, &id, "payment", pay(62.5)).await;
    assert_eq!(paid["status"], "paid");
    assert_eq!(books.events.names().await, ["tax_return.paid"]);
    let entry = paid["payment"]["journalEntryId"]
        .as_str()
        .expect("an entry");
    let entry = books
        .owner
        .get(&books.at(&format!("/journal-entries/{entry}")))
        .await;
    let side = |side: &str| -> f64 {
        entry["lines"]
            .as_array()
            .expect("lines")
            .iter()
            .map(|line| amount(&line[side]))
            .sum()
    };
    assert!((side("debit") - 62.5).abs() < 0.001, "{entry}");
    assert!((side("credit") - 62.5).abs() < 0.001, "{entry}");
    books.act(409, &id, "payment", pay(62.5)).await;
}

#[tokio::test]
async fn each_step_of_the_return_asks_its_permission() {
    let Some(books) = Books::new().await else {
        return;
    };
    let id = books.january().await;
    let list = books.at("/tax-returns");
    let one = books.at(&format!("/tax-returns/{id}"));
    let step = |name: &str| books.at(&format!("/tax-returns/{id}/{name}"));
    let holding = |keys: &[&str]| calls(&books.state, &books.person.colleague().holding(keys));

    holding(&["reports:read"])
        .refuses(&[("GET", &list), ("GET", &one)])
        .await;
    let reader = holding(&["taxes:read"]);
    reader.get(&one).await;
    reader
        .refuses(&[
            ("POST", &list),
            ("PATCH", &one),
            ("DELETE", &one),
            ("POST", &step("calculate")),
        ])
        .await;
    // Preparing a return is not filing or paying it.
    holding(&["taxes:read", "taxes:create", "taxes:update"])
        .refuses(&[("POST", &step("file")), ("POST", &step("payment"))])
        .await;
}
