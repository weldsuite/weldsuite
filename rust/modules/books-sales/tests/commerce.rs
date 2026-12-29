//! WeldBooks for WeldCommerce's payments (`CommerceInvoicing`), on the real
//! tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; returns early without it): a paid order becomes
//! a finalised invoice with its payment recorded, and a partial refund a
//! credit note scaled to the refunded amount, both once.
#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::Value;
use weldsuite_books_domain::http::BooksState;
use weldsuite_books_domain::order_vat_repair::{Missing, Reason, find, repair};
use weldsuite_books_sales::CommerceInvoicing;
use weldsuite_commerce_domain::payments::books::{
    Actor, CreditNoteRequest, InvoiceRequest, Invoicing, PaymentFacts,
};
use weldsuite_db::PgPool;
use weldsuite_events::{EntityEventPublisher, TaskTracker};

/// The tests run side by side, so two of them can read the same nanosecond.
fn fresh(prefix: &str) -> String {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let count = COUNT.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    format!("{prefix}{nanos:x}{count:x}")
}

async fn account(
    db: &PgPool,
    entity: &str,
    code: &str,
    name: &str,
    kind: &str,
    side: &str,
) -> String {
    let id = fresh("acc_");
    sqlx::query(
        "insert into accounts (id, entity_id, code, name, type, normal_side) \
         values ($1, $2, $3, $4, $5, $6)",
    )
    .bind(&id)
    .bind(entity)
    .bind(code)
    .bind(name)
    .bind(kind)
    .bind(side)
    .execute(db)
    .await
    .expect("account");
    id
}

/// A Dutch seller with the accounts an invoice posts to; its id.
async fn seller(db: &PgPool) -> String {
    let id = fresh("ent_bs_");
    sqlx::query(
        r#"insert into entities (id, name, jurisdiction_code, base_currency, is_active,
             tax_identifiers, bank_details, address)
           values ($1, 'Books test seller', 'NL', 'EUR', true,
             '{"vatNumber": "NL123456789B01", "registrationNumber": "12345678"}'::jsonb,
             '{"iban": "NL91ABNA0417164300"}'::jsonb,
             '{"street": "Main 1", "city": "Amsterdam", "postalCode": "1011AA", "country": "NL"}'::jsonb)"#,
    )
    .bind(&id)
    .execute(db)
    .await
    .expect("entity");
    account(db, &id, "1300", "Debtors", "asset", "debit").await;
    account(db, &id, "8000", "Revenue", "revenue", "credit").await;
    account(db, &id, "1600", "Creditors", "liability", "credit").await;
    account(db, &id, "1700", "VAT payable", "liability", "credit").await;
    let ledger = account(db, &id, "1100", "Bank", "asset", "debit").await;
    sqlx::query(
        "insert into bank_accounts (id, entity_id, name, ledger_account_id, is_default) \n         values ($1, $2, 'Bank', $3, true)",
    )
    .bind(fresh("bank_"))
    .bind(&id)
    .bind(&ledger)
    .execute(db)
    .await
    .expect("bank account");
    id
}

/// An order of one 2 x 12.10 line, VAT inclusive at 21%, for a customer.
async fn order(db: &PgPool) -> String {
    let person = fresh("per_");
    sqlx::query("insert into people (id, display_name, email, in_crm) values ($1, 'Sam Shopper', 'sam@example.com', false)")
        .bind(&person)
        .execute(db)
        .await
        .expect("person");
    let party = fresh("party_");
    sqlx::query("insert into parties (id, kind, person_id, role, display_name) values ($1, 'person', $2, 'customer', 'Sam Shopper')")
        .bind(&party)
        .bind(&person)
        .execute(db)
        .await
        .expect("party");
    let id = fresh("ord_");
    sqlx::query(
        "insert into orders (id, order_number, status, payment_status, currency, customer_name, \
           customer_email, person_id, counterparty_id, prices_include_tax, subtotal, discount_total, \
           tax_total, total, vat_treatment, destination_country, source) \
         values ($1, $2, 'confirmed', 'paid', 'EUR', 'Sam Shopper', 'sam@example.com', $3, $4, true, \
           20.00, 0, 4.20, 24.20, 'domestic', 'NL', 'manual')",
    )
    .bind(&id)
    .bind(fresh("BK-"))
    .bind(&person)
    .bind(&party)
    .execute(db)
    .await
    .expect("order");
    sqlx::query(
        "insert into order_items (id, order_id, name, quantity, unit_price, tax_rate, tax_amount, total, vat_category) \
         values ($1, $2, 'Widget', 2, 12.10, 21.00, 4.20, 24.20, 'standard')",
    )
    .bind(fresh("oitm_"))
    .bind(&id)
    .execute(db)
    .await
    .expect("item");
    id
}

// One scenario, read top to bottom: invoice, payment, credit note, retries.
#[allow(clippy::too_many_lines)]
#[tokio::test]
async fn a_paid_order_is_invoiced_once_and_a_partial_refund_credited() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    let order = order(&db).await;
    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let actor = Actor {
        db: &db,
        workspace_id: "ws_books_test",
        clerk_org_id: None,
        user_id: "user_books_test",
    };

    let request = InvoiceRequest {
        actor,
        order_id: &order,
        entity_id: &entity,
        payment: Some(PaymentFacts {
            amount: 2420,
            currency: "EUR".to_owned(),
            method: Some("ideal".to_owned()),
            reference: Some("tr_books".to_owned()),
            paid_at: None,
        }),
    };
    let invoice = books.invoice_order(&request).await.expect("invoiced");
    assert_ne!(invoice.number, "");
    let row: Value = sqlx::query_scalar(
        "select jsonb_build_object('status', status, 'type', type, 'total', total::text, \
           'taxTotal', tax_total::text, 'paid', amount_paid::text, 'balance', balance_due::text, \
           'journal', journal_entry_id, 'order', commerce_order_id) from invoices where id = $1",
    )
    .bind(&invoice.id)
    .fetch_one(&db)
    .await
    .expect("invoice row");
    assert_eq!(row["order"], order.as_str());
    assert_eq!(row["total"], "24.20");
    assert_eq!(row["taxTotal"], "4.20");
    assert_eq!(row["paid"], "24.20");
    assert_eq!(row["balance"], "0.00");
    assert_eq!(row["status"], "paid");
    assert!(row["journal"].is_string(), "the invoice was posted");

    // Again: the same invoice, the payment not recorded twice.
    let again = books.invoice_order(&request).await.expect("again");
    assert_eq!(again.id, invoice.id);
    let payments: i64 =
        sqlx::query_scalar("select count(*) from payment_allocations where invoice_id = $1")
            .bind(&invoice.id)
            .fetch_one(&db)
            .await
            .expect("allocations");
    assert_eq!(payments, 1);

    // A partial refund: a credit note for 10.00, its VAT in proportion.
    let refund = CreditNoteRequest {
        actor,
        order_id: &order,
        refund_id: "cref_books_test",
        invoice_id: &invoice.id,
        entity_id: &entity,
        amount: 1000,
        currency: "EUR",
        reason: Some("Return"),
        reference: Some("re_books"),
    };
    let credit = books.credit_note(&refund).await.expect("credit note");
    // Again for the same refund (a retry after a failure part-way): the same
    // note, its payment out recorded once.
    let again = books.credit_note(&refund).await.expect("credit note again");
    assert_eq!(again.id, credit.id);
    let notes: i64 = sqlx::query_scalar(
        "select count(*) from invoices where credit_note_for_invoice_id = $1 and deleted_at is null",
    )
    .bind(&invoice.id)
    .fetch_one(&db)
    .await
    .expect("notes");
    assert_eq!(notes, 1);
    let outs: i64 =
        sqlx::query_scalar("select count(*) from payment_allocations where invoice_id = $1")
            .bind(&credit.id)
            .fetch_one(&db)
            .await
            .expect("note allocations");
    assert_eq!(outs, 1);
    let note: Value = sqlx::query_scalar(
        "select jsonb_build_object('type', type, 'total', total::text, 'taxTotal', tax_total::text, \
           'subtotal', subtotal::text, 'for', credit_note_for_invoice_id, 'journal', journal_entry_id) \
         from invoices where id = $1",
    )
    .bind(&credit.id)
    .fetch_one(&db)
    .await
    .expect("note row");
    assert_eq!(note["type"], "credit_note");
    // The customer sees the order's reference on the note; the refund tag
    // stays in the internal notes.
    let (invoice_ref, note_ref, note_internal): (Option<String>, Option<String>, Option<String>) =
        sqlx::query_as(
            "select i.reference, n.reference, n.internal_notes from invoices i, invoices n              where i.id = $1 and n.id = $2",
        )
        .bind(&invoice.id)
        .bind(&credit.id)
        .fetch_one(&db)
        .await
        .expect("references");
    assert_eq!(note_ref, invoice_ref);
    assert!(
        note_internal
            .as_deref()
            .is_some_and(|notes| notes.contains("WeldCommerce refund cref_books_test"))
    );
    assert_eq!(note["total"], "10.00");
    assert_eq!(note["taxTotal"], "1.74");
    assert_eq!(note["subtotal"], "8.26");
    assert_eq!(note["for"], invoice.id.as_str());
    assert!(note["journal"].is_string(), "the credit note was posted");
    let lines: Vec<(String, String)> = sqlx::query_as(
        "select line_total::text, line_total_with_tax::text from invoice_items where invoice_id = $1",
    )
    .bind(&credit.id)
    .fetch_all(&db)
    .await
    .expect("lines");
    assert_eq!(lines, vec![("8.26".to_owned(), "10.00".to_owned())]);
}

/// An order without VAT facts (not priced by the EU engine) of a seller in the
/// Dutch small-business scheme: its invoice carries no VAT, like any other.
#[tokio::test]
async fn an_order_of_a_seller_in_the_kor_is_invoiced_without_vat() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    sqlx::query(
        r#"update entities set jurisdiction_settings =
             '{"kor": {"enabled": true, "startDate": "2020-01-01"}}'::jsonb where id = $1"#,
    )
    .bind(&entity)
    .execute(&db)
    .await
    .expect("kor");
    sqlx::query(
        "insert into tax_rates (id, entity_id, name, rate, type, jurisdiction_code) \
         values ($1, $2, 'BTW 21%', 21, 'sales', 'NL')",
    )
    .bind(fresh("txr_"))
    .bind(&entity)
    .execute(&db)
    .await
    .expect("rate");
    let order = order(&db).await;
    sqlx::query("update orders set vat_treatment = null where id = $1")
        .bind(&order)
        .execute(&db)
        .await
        .expect("order");
    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let invoice = books
        .invoice_order(&InvoiceRequest {
            actor: Actor {
                db: &db,
                workspace_id: "ws_books_test",
                clerk_org_id: None,
                user_id: "user_books_test",
            },
            order_id: &order,
            entity_id: &entity,
            payment: None,
        })
        .await
        .expect("invoiced");
    let tax: String = sqlx::query_scalar("select tax_total::text from invoices where id = $1")
        .bind(&invoice.id)
        .fetch_one(&db)
        .await
        .expect("invoice row");
    assert_eq!(tax, "0.00");
}

/// `(source, box, taxable, tax)` of the VAT return's ledger rows of a document.
async fn ledger(db: &PgPool, document: &str) -> Vec<(String, Option<String>, String, String)> {
    sqlx::query_as(
        "select t.source_type, r.jurisdiction_metadata ->> 'btwRubriek', \
           t.base_taxable_amount::numeric(12,2)::text, t.base_tax_amount::numeric(12,2)::text \
         from tax_lines t left join tax_rates r on r.id = t.tax_rate_id where t.source_id = $1",
    )
    .bind(document)
    .fetch_all(db)
    .await
    .expect("tax lines")
}

/// The rates of a Dutch entity that share 21%, or 0%, with the right one.
async fn dutch_rates(db: &PgPool, entity: &str) {
    for (name, rate, kind, category, rubriek) in [
        ("BTW Voorbelasting 21%", 21, "purchase", "standard", "5b"),
        ("OSS BE 21%", 21, "sales", "eu_b2c_distance", ""),
        ("BTW Hoog 21%", 21, "both", "standard", "1a"),
        ("BTW Nul 0%", 0, "both", "zero", "1e"),
        ("BTW Export buiten EU", 0, "sales", "export_goods", "3a"),
        ("BTW ICL diensten", 0, "sales", "eu_b2b_service", "3b"),
        ("BTW ICL goederen", 0, "sales", "eu_b2b_goods", "3b"),
    ] {
        sqlx::query(
            "insert into tax_rates (id, entity_id, name, rate, type, jurisdiction_code, \
               tax_category_code, jurisdiction_metadata) \
             values ($1, $2, $3, $4, $5, 'NL', $6, jsonb_build_object('btwRubriek', $7::text))",
        )
        .bind(fresh("txr_"))
        .bind(entity)
        .bind(name)
        .bind(rate)
        .bind(kind)
        .bind(category)
        .bind(rubriek)
        .execute(db)
        .await
        .expect("rate");
    }
}

/// Invoice `order` (finalised), as a payment does.
async fn invoiced(db: &PgPool, order: &str, entity: &str) -> String {
    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let request = InvoiceRequest {
        actor: actor(db),
        order_id: order,
        entity_id: entity,
        payment: None,
    };
    books.invoice_order(&request).await.expect("invoiced").id
}

fn actor(db: &PgPool) -> Actor<'_> {
    Actor {
        db,
        workspace_id: "ws_books_test",
        clerk_org_id: None,
        user_id: "user_books_test",
    }
}

fn row(
    source: &str,
    rubriek: &str,
    taxable: &str,
    tax: &str,
) -> (String, Option<String>, String, String) {
    (
        source.into(),
        Some(rubriek.into()),
        taxable.into(),
        tax.into(),
    )
}

/// The VAT of a webshop order reaches the VAT return, and a refund takes its
/// part back out.
#[tokio::test]
async fn the_vat_of_an_order_is_in_the_vat_return() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    dutch_rates(&db, &entity).await;
    let order = order(&db).await;
    let invoice = invoiced(&db, &order, &entity).await;
    assert_eq!(
        ledger(&db, &invoice).await,
        vec![row("invoice", "1a", "20.00", "4.20")]
    );

    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let credit = books
        .credit_note(&CreditNoteRequest {
            actor: actor(&db),
            order_id: &order,
            refund_id: "cref_vat_test",
            invoice_id: &invoice,
            entity_id: &entity,
            amount: 1000,
            currency: "EUR",
            reason: None,
            reference: None,
        })
        .await
        .expect("credit note");
    assert_eq!(
        ledger(&db, &credit.id).await,
        vec![row("credit_note", "1a", "-8.26", "-1.74")]
    );
}

/// An order for a customer in the United States: no VAT.
async fn export_order(db: &PgPool) -> String {
    let export = order(db).await;
    sqlx::query("update orders set vat_treatment = 'outside_eu', destination_country = 'US', tax_total = 0 where id = $1")
        .bind(&export)
        .execute(db)
        .await
        .expect("order");
    sqlx::query("update order_items set tax_rate = 0, tax_amount = 0 where order_id = $1")
        .bind(&export)
        .execute(db)
        .await
        .expect("item");
    export
}

/// A consumer in another EU country without the One-Stop Shop pays Dutch VAT
/// (box 1a); a sale outside the EU goes into box 3a.
#[tokio::test]
async fn sales_abroad_reach_their_box_of_the_vat_return() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    dutch_rates(&db, &entity).await;
    let abroad = order(&db).await;
    sqlx::query("update orders set vat_treatment = 'seller_rate_cross_border', destination_country = 'DE' where id = $1")
        .bind(&abroad)
        .execute(&db)
        .await
        .expect("order");
    let invoice = invoiced(&db, &abroad, &entity).await;
    assert_eq!(
        ledger(&db, &invoice).await,
        vec![row("invoice", "1a", "20.00", "4.20")]
    );

    let export = export_order(&db).await;
    let invoice = invoiced(&db, &export, &entity).await;
    assert_eq!(
        ledger(&db, &invoice).await,
        vec![row("invoice", "3a", "24.20", "0.00")]
    );
}

/// A draft like the booked invoice `booked`; its id.
async fn old_draft(db: &PgPool, booked: &str) -> String {
    let draft = fresh("inv_old_");
    sqlx::query(
        "insert into invoices select (jsonb_populate_record(i, jsonb_build_object('id', $2::text, \
           'invoice_number', $2::text, 'status', 'draft', 'journal_entry_id', null))).* \
         from invoices i where id = $1",
    )
    .bind(booked)
    .bind(&draft)
    .execute(db)
    .await
    .expect("draft");
    sqlx::query(
        "insert into invoice_items select (jsonb_populate_record(t, jsonb_build_object('id', $3::text, \
           'invoice_id', $2::text))).* from invoice_items t where invoice_id = $1",
    )
    .bind(booked)
    .bind(&draft)
    .bind(fresh("ili_"))
    .execute(db)
    .await
    .expect("line");
    draft
}

/// A draft made before its lines were linked to a rate is linked when it is
/// finalised; a credit note for an invoice booked without that link is not,
/// as its invoice never reached the return either.
#[tokio::test]
async fn an_older_draft_is_linked_when_it_is_finalised() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    let order = order(&db).await;
    // Without a rate of 21% nothing can be linked: the invoice books as it did.
    let booked = invoiced(&db, &order, &entity).await;
    assert_eq!(ledger(&db, &booked).await, vec![]);
    dutch_rates(&db, &entity).await;

    let draft = old_draft(&db, &booked).await;
    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let credit = books
        .credit_note(&CreditNoteRequest {
            actor: actor(&db),
            order_id: &order,
            refund_id: "cref_old_test",
            invoice_id: &booked,
            entity_id: &entity,
            amount: 1000,
            currency: "EUR",
            reason: None,
            reference: None,
        })
        .await
        .expect("credit note");
    assert_eq!(ledger(&db, &credit.id).await, vec![]);

    // The order's invoice is now the draft.
    sqlx::query("update invoices set status = 'cancelled' where id = $1")
        .bind(&booked)
        .execute(&db)
        .await
        .expect("cancelled");
    assert_eq!(invoiced(&db, &order, &entity).await, draft);
    assert_eq!(
        ledger(&db, &draft).await,
        vec![row("invoice", "1a", "20.00", "4.20")]
    );
}

/// A refund of 10.00 on `invoice`; the credit note's id.
async fn refunded(db: &PgPool, order: &str, invoice: &str, entity: &str) -> String {
    let books = CommerceInvoicing::new(BooksState::new(EntityEventPublisher::new(
        None,
        TaskTracker::new(),
    )));
    let refund = fresh("cref_");
    books
        .credit_note(&CreditNoteRequest {
            actor: actor(db),
            order_id: order,
            refund_id: &refund,
            invoice_id: invoice,
            entity_id: entity,
            amount: 1000,
            currency: "EUR",
            reason: None,
            reference: None,
        })
        .await
        .expect("credit note")
        .id
}

fn reasons(found: &[Missing]) -> Vec<(&str, Option<Reason>)> {
    found.iter().map(|m| (m.id.as_str(), m.reason)).collect()
}

/// VAT that was booked without a rate is added in a period that is not
/// filed, credit notes included, once; a filed period stays as it is.
#[tokio::test]
async fn booked_vat_is_added_to_periods_that_are_not_filed() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    // Booked without rates to link, as before the fix.
    let (first, second) = (order(&db).await, order(&db).await);
    let filed = invoiced(&db, &first, &entity).await;
    let late_credit = refunded(&db, &first, &filed, &entity).await;
    let open = invoiced(&db, &second, &entity).await;
    let credit = refunded(&db, &second, &open, &entity).await;
    assert!(
        find(&db, &entity)
            .await
            .expect("found")
            .iter()
            .all(|m| m.reason == Some(Reason::NoRate))
    );
    dutch_rates(&db, &entity).await;
    sqlx::query("update invoices set issue_date = '2026-11-25' where id = $1")
        .bind(&filed)
        .execute(&db)
        .await
        .expect("date");
    sqlx::query(
        "insert into vat_returns (id, entity_id, period_type, period_start, period_end, status) \
         values ($1, $2, 'monthly', '2026-11-01', '2026-11-30', 'filed')",
    )
    .bind(fresh("vat_"))
    .bind(&entity)
    .execute(&db)
    .await
    .expect("return");

    let found = find(&db, &entity).await.expect("found");
    assert_eq!(
        reasons(&found),
        [
            (filed.as_str(), Some(Reason::Filed)),
            (late_credit.as_str(), Some(Reason::Invoice)),
            (open.as_str(), None),
            (credit.as_str(), None),
        ]
    );
    assert_eq!((found[2].taxable, found[2].tax), (20.0, 4.2));
    assert_eq!((found[3].taxable, found[3].tax), (-8.26, -1.74));

    let done = repair(&db, &entity, &found).await.expect("repaired");
    assert_eq!(done, [open.clone(), credit.clone()]);
    // A second run on the same list adds nothing.
    assert_eq!(
        repair(&db, &entity, &found).await.expect("again"),
        Vec::<String>::new()
    );
    assert_eq!(
        ledger(&db, &open).await,
        vec![row("invoice", "1a", "20.00", "4.20")]
    );
    assert_eq!(
        ledger(&db, &credit).await,
        vec![row("credit_note", "1a", "-8.26", "-1.74")]
    );
    assert_eq!(ledger(&db, &filed).await, vec![]);
    assert_eq!(ledger(&db, &late_credit).await, vec![]);
    assert_eq!(find(&db, &entity).await.expect("left").len(), 2);

    // A refund after the repair takes its VAT out of the return.
    let later = refunded(&db, &second, &open, &entity).await;
    assert_eq!(
        ledger(&db, &later).await,
        vec![row("credit_note", "1a", "-8.26", "-1.74")]
    );
}

/// The tax lock date counts as filed, also for a return filed elsewhere.
#[tokio::test]
async fn booked_vat_before_the_tax_lock_date_is_left_alone() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    let order = order(&db).await;
    let invoice = invoiced(&db, &order, &entity).await;
    dutch_rates(&db, &entity).await;
    let found = find(&db, &entity).await.expect("found");
    assert_eq!(reasons(&found), [(invoice.as_str(), None)]);
    sqlx::query("update entities set tax_lock_date = '2999-12-31' where id = $1")
        .bind(&entity)
        .execute(&db)
        .await
        .expect("locked");
    // Filed between the list and the repair: nothing is written.
    assert!(repair(&db, &entity, &found).await.is_err());
    assert_eq!(ledger(&db, &invoice).await, vec![]);
    let found = find(&db, &entity).await.expect("found");
    assert_eq!(reasons(&found), [(invoice.as_str(), Some(Reason::Filed))]);
}

/// A draft without VAT of a sale outside the EU gets its rate for box 3a too.
#[tokio::test]
async fn an_older_export_draft_is_linked_when_it_is_finalised() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    let order = export_order(&db).await;
    let booked = invoiced(&db, &order, &entity).await;
    dutch_rates(&db, &entity).await;
    let draft = old_draft(&db, &booked).await;
    sqlx::query("update invoices set status = 'cancelled' where id = $1")
        .bind(&booked)
        .execute(&db)
        .await
        .expect("cancelled");
    assert_eq!(invoiced(&db, &order, &entity).await, draft);
    assert_eq!(
        ledger(&db, &draft).await,
        vec![row("invoice", "3a", "24.20", "0.00")]
    );
}

/// An order of a German business, 24.20 without VAT.
async fn business_order(db: &PgPool) -> String {
    let id = export_order(db).await;
    sqlx::query("update orders set vat_treatment = 'reverse_charge', destination_country = 'DE', buyer_vat_number = 'DE123456789' where id = $1")
        .bind(&id)
        .execute(db)
        .await
        .expect("order");
    id
}

async fn tax_number(db: &PgPool, invoice: &str) -> Option<String> {
    sqlx::query_scalar("select contact_tax_number from invoices where id = $1")
        .bind(invoice)
        .fetch_one(db)
        .await
        .expect("invoice")
}

/// A sale to a business in another EU country is in box 3b with the VAT
/// number of the order, also when the customer has no company record.
#[tokio::test]
async fn a_sale_to_an_eu_business_is_in_box_3b() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    // Without the rate, as before: nothing to link, and it still books.
    let old = business_order(&db).await;
    let booked = invoiced(&db, &old, &entity).await;
    assert_eq!(ledger(&db, &booked).await, vec![]);
    dutch_rates(&db, &entity).await;
    let order = business_order(&db).await;
    let invoice = invoiced(&db, &order, &entity).await;
    assert_eq!(
        ledger(&db, &invoice).await,
        vec![row("invoice", "3b", "24.20", "0.00")]
    );
    assert_eq!(
        tax_number(&db, &invoice).await.as_deref(),
        Some("DE123456789")
    );
    let credit = refunded(&db, &order, &invoice, &entity).await;
    assert_eq!(
        ledger(&db, &credit).await,
        vec![row("credit_note", "3b", "-10.00", "0.00")]
    );

    // A draft from before gets its rate and number when it is finalised.
    let draft = old_draft(&db, &booked).await;
    sqlx::query("update invoices set contact_tax_number = null where id = $1")
        .bind(&draft)
        .execute(&db)
        .await
        .expect("draft");
    sqlx::query("update invoices set status = 'cancelled' where id = $1")
        .bind(&booked)
        .execute(&db)
        .await
        .expect("cancelled");
    assert_eq!(invoiced(&db, &old, &entity).await, draft);
    assert_eq!(
        ledger(&db, &draft).await,
        vec![row("invoice", "3b", "24.20", "0.00")]
    );
    assert_eq!(
        tax_number(&db, &draft).await.as_deref(),
        Some("DE123456789")
    );
}

/// A number VIES rejected does not end up on the invoice: the buyer was
/// charged as a consumer.
#[tokio::test]
async fn a_rejected_vat_number_stays_off_the_invoice() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    dutch_rates(&db, &entity).await;
    let order = order(&db).await;
    sqlx::query("update orders set vat_treatment = 'seller_rate_cross_border', destination_country = 'DE', buyer_vat_number = 'DE000000000' where id = $1")
        .bind(&order)
        .execute(&db)
        .await
        .expect("order");
    let invoice = invoiced(&db, &order, &entity).await;
    assert_eq!(tax_number(&db, &invoice).await, None);
}

/// Booked sales to EU businesses are added where neither the VAT return nor
/// the ICP is filed; a filed ICP says nothing about a sale with VAT.
#[tokio::test]
async fn booked_sales_to_eu_businesses_are_added_unless_the_icp_is_filed() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = weldsuite_db::master_pool(&url, 1).expect("pool");
    let entity = seller(&db).await;
    let mut booked = Vec::new();
    for _ in 0..3 {
        let order = business_order(&db).await;
        booked.push((order.clone(), invoiced(&db, &order, &entity).await));
    }
    let domestic = invoiced(&db, &order(&db).await, &entity).await;
    let [(_, filed), (nameless_order, nameless), (sold, open)] = booked.as_slice() else {
        panic!("three invoices");
    };
    let credit = refunded(&db, sold, open, &entity).await;
    // As booked before the number of the order was copied.
    sqlx::query("update invoices set contact_tax_number = null where entity_id = $1")
        .bind(&entity)
        .execute(&db)
        .await
        .expect("numbers");
    sqlx::query("update orders set buyer_vat_number = null where id = $1")
        .bind(nameless_order)
        .execute(&db)
        .await
        .expect("number");
    for (invoice, day) in [
        (&domestic, "2026-11-24"),
        (filed, "2026-11-25"),
        (nameless, "2026-12-01"),
    ] {
        sqlx::query("update invoices set issue_date = $2::date where id = $1")
            .bind(invoice)
            .bind(day)
            .execute(&db)
            .await
            .expect("date");
    }
    // Written off: the sale still belongs in box 3b.
    sqlx::query("update invoices set status = 'uncollectible' where id = $1")
        .bind(open)
        .execute(&db)
        .await
        .expect("status");
    let unrated = find(&db, &entity).await.expect("found");
    assert_eq!(unrated.len(), 5);
    dutch_rates(&db, &entity).await;
    sqlx::query(
        "insert into icp_declarations (id, entity_id, period_type, period_start, period_end, status) \
         values ($1, $2, 'monthly', '2026-11-01', '2026-11-30', 'filed')",
    )
    .bind(fresh("icp_"))
    .bind(&entity)
    .execute(&db)
    .await
    .expect("icp");

    let found = find(&db, &entity).await.expect("found");
    assert_eq!(
        reasons(&found),
        [
            (domestic.as_str(), None),
            (filed.as_str(), Some(Reason::Filed)),
            (nameless.as_str(), Some(Reason::NoVatNumber)),
            (open.as_str(), None),
            (credit.as_str(), None),
        ]
    );
    let done = repair(&db, &entity, &found).await.expect("repaired");
    assert_eq!(done, [domestic.clone(), open.clone(), credit.clone()]);
    assert_eq!(
        ledger(&db, open).await,
        vec![row("invoice", "3b", "24.20", "0.00")]
    );
    assert_eq!(
        ledger(&db, &credit).await,
        vec![row("credit_note", "3b", "-10.00", "0.00")]
    );
    for id in [open, &credit] {
        assert_eq!(tax_number(&db, id).await.as_deref(), Some("DE123456789"));
    }
    assert_eq!(ledger(&db, filed).await, vec![]);
    assert_eq!(tax_number(&db, filed).await, None);
}
