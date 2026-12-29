//! Invoicing a deal against a database (`WELDSUITE_TEST_TENANT_URL`; each
//! test returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "each test is one scenario read top to bottom"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::http::{Caller, Refusal};

use super::{FromDeal, Kind, deal_overview, invoice_from_deal};
use crate::test_support::{
    DEFAULT_ENTITY, World, answer, customer, entity, fresh, make_default, quote, row_of,
    with_permissions,
};

const OWNER: &str = "user_p4";

/// A live CRM company, with no WeldBooks contact.
async fn company(world: &World, name: &str) -> String {
    let id = fresh("cmp");
    sqlx::query(
        "insert into companies (id, name, display_name, email, primary_address) values ($1, $2, $2, 'billing@klant.test', \
         '{\"line1\": \"Klantweg 2\", \"city\": \"Utrecht\", \"postalCode\": \"3511AB\", \"country\": \"NL\"}'::jsonb)",
    )
    .bind(&id)
    .bind(name)
    .execute(&world.db)
    .await
    .unwrap();
    id
}

async fn deal(world: &World, customer_id: &str, amount: &str, lines: Option<Value>) -> String {
    let id = fresh("opp");
    sqlx::query(
        "insert into crm_opportunities (id, name, customer_id, amount, currency, owner_id, line_items) \
         values ($1, 'Website redesign', $2, $3::numeric, 'EUR', $4, $5)",
    )
    .bind(&id)
    .bind(customer_id)
    .bind(amount)
    .bind(OWNER)
    .bind(lines)
    .execute(&world.db)
    .await
    .unwrap();
    id
}

/// The entity's default 21% rate.
async fn default_rate(world: &World, ent: &str) -> String {
    let id = fresh("txr");
    sqlx::query(
        "insert into tax_rates (id, entity_id, jurisdiction_code, name, rate, type, tax_category_code, is_default, is_active) \
         values ($1, $2, 'NL', 'BTW Hoog 21%', 21.00, 'both', 'standard', true, true)",
    )
    .bind(&id)
    .bind(ent)
    .execute(&world.db)
    .await
    .unwrap();
    id
}

async fn invoiced(world: &World, caller: &Caller, deal: &str, body: FromDeal) -> (u16, Value) {
    let result = invoice_from_deal(caller, &world.state, deal, body).await;
    answer(result.map_err(Refusal::from)).await
}

fn named(source: Kind) -> FromDeal {
    FromDeal {
        source: Some(source),
        ..FromDeal::default()
    }
}

#[tokio::test]
async fn a_deals_amount_becomes_a_linked_draft_and_its_company_a_contact() {
    let Some(world) = World::new() else { return };
    let _guard = DEFAULT_ENTITY.lock().await;
    let ent = entity(&world.db, "Acme B.V.", "nl-NL", None).await;
    make_default(&world.db, &ent).await;
    let rate = default_rate(&world, &ent).await;
    let cmp = company(&world, "Deal Klant BV").await;
    let id = deal(&world, &cmp, "1500.00", None).await;
    let caller = world.system(&ent);

    let (status, before) = answer(deal_overview(&caller, &id).await).await;
    assert_eq!(status, 200, "{before}");
    assert_eq!(before["data"]["contact"]["id"], Value::Null);
    assert_eq!(before["data"]["contact"]["name"], "Deal Klant BV");
    assert_eq!(before["data"]["contact"]["email"], "billing@klant.test");
    assert_eq!(
        before["data"]["sources"],
        json!([{ "source": "amount", "subtotal": "1500.00", "currency": "EUR" }])
    );
    assert_eq!(before["data"]["invoices"], json!([]));

    let (status, out) = invoiced(&world, &caller, &id, FromDeal::default()).await;
    assert_eq!(status, 201, "{out}");
    let invoice = &out["data"];
    assert_eq!(invoice["status"], "draft");
    assert_eq!(invoice["opportunityId"], json!(id));
    assert_eq!(invoice["contactName"], "Deal Klant BV");
    assert_eq!(invoice["contactEmail"], "billing@klant.test");
    assert_eq!(invoice["subtotal"], "1500.00");
    assert_eq!(invoice["taxTotal"], "315.00", "the entity's default rate");
    assert_eq!(invoice["total"], "1815.00");
    assert_eq!(invoice["items"][0]["description"], "Website redesign");
    assert_eq!(invoice["items"][0]["taxRateId"], json!(rate));
    let stored = row_of(&world.db, "invoices", invoice["id"].as_str().unwrap()).await;
    assert_eq!(stored["opportunity_id"], json!(id));
    let party = row_of(&world.db, "parties", invoice["contactId"].as_str().unwrap()).await;
    assert_eq!(party["company_id"], json!(cmp));
    assert_eq!(party["role"], "customer");
    let events: Vec<String> = world.events().await.into_iter().map(|(n, _)| n).collect();
    assert!(
        events.contains(&"accounting_contact.created".to_owned())
            && events.contains(&"invoice.created".to_owned()),
        "{events:?}"
    );

    // The deal lists it; asking again without saying what is refused, naming
    // the source is not, and the contact is reused.
    let (_, after) = answer(deal_overview(&caller, &id).await).await;
    assert_eq!(after["data"]["invoices"].as_array().unwrap().len(), 1);
    assert_eq!(after["data"]["invoices"][0]["id"], invoice["id"]);
    assert_eq!(after["data"]["contact"]["id"], invoice["contactId"]);
    let (status, _) = invoiced(&world, &caller, &id, FromDeal::default()).await;
    assert_eq!(status, 409);
    let (status, again) = invoiced(&world, &caller, &id, named(Kind::Amount)).await;
    assert_eq!(status, 201, "{again}");
    assert_eq!(again["data"]["contactId"], invoice["contactId"]);
}

#[tokio::test]
async fn a_deals_lines_keep_their_own_rates() {
    let Some(world) = World::new() else { return };
    let ent = entity(&world.db, "Acme B.V.", "nl-NL", None).await;
    let rate = default_rate(&world, &ent).await;
    let contact = customer(&world.db, "Regel Klant BV", false).await;
    let lines = json!([
        { "name": "Licence", "quantity": 2, "price": "100" },
        { "description": "Book", "quantity": 1, "unitPrice": 50, "taxRate": 9 },
        { "description": "Exempt", "unitPrice": 10, "taxRate": 0 },
    ]);
    let id = deal(&world, &contact, "9999.00", Some(lines)).await;
    let caller = world.system(&ent);

    let (_, seen) = answer(deal_overview(&caller, &id).await).await;
    assert_eq!(seen["data"]["sources"][0]["source"], "lines");
    assert_eq!(seen["data"]["sources"][0]["subtotal"], "260.00");
    assert_eq!(seen["data"]["sources"][0]["lineCount"], 3);

    let body = FromDeal {
        entity_id: Some(ent.clone()),
        ..FromDeal::default()
    };
    let (status, out) = invoiced(&world, &caller, &id, body).await;
    assert_eq!(status, 201, "{out}");
    let invoice = &out["data"];
    assert_eq!(invoice["contactId"], json!(contact));
    assert_eq!(invoice["subtotal"], "260.00");
    // 200 at 21% and 50 at 9%; the line at 0% stays untaxed.
    assert_eq!(invoice["taxTotal"], "46.50");
    assert_eq!(invoice["items"][0]["taxRateId"], json!(rate));
    assert_eq!(invoice["items"][0]["description"], "Licence");

    // A line that can't be invoiced is refused before anything is written.
    let cmp = company(&world, "Geen contact BV").await;
    let bad = deal(&world, &cmp, "0", Some(json!([{ "name": "No price" }]))).await;
    let body = FromDeal {
        entity_id: Some(ent),
        ..FromDeal::default()
    };
    let (status, _) = invoiced(&world, &caller, &bad, body).await;
    assert_eq!(status, 400);
    let made: i64 = sqlx::query_scalar("select count(*) from parties where company_id = $1")
        .bind(&cmp)
        .fetch_one(&world.db)
        .await
        .unwrap();
    assert_eq!(made, 0);
}

#[tokio::test]
async fn an_accepted_quote_comes_first_and_only_its_rest_is_invoiced() {
    let Some(world) = World::new() else { return };
    let ent = entity(&world.db, "Acme B.V.", "nl-NL", None).await;
    // A CRM quote: it names the company, which has no WeldBooks contact.
    let cmp = company(&world, "Offerte Klant BV").await;
    let id = deal(&world, &cmp, "500.00", None).await;
    let caller = world.system(&ent);
    let accepted = quote(&world.db, &cmp, "accepted", 30).await;
    let open = quote(&world.db, &cmp, "sent", 30).await;
    sqlx::query("update crm_quotes set opportunity_id = $1 where id = any($2)")
        .bind(&id)
        .bind(vec![accepted.clone(), open])
        .execute(&world.db)
        .await
        .unwrap();

    let (_, seen) = answer(deal_overview(&caller, &id).await).await;
    let sources = seen["data"]["sources"].as_array().unwrap();
    assert_eq!(sources.len(), 2, "the open quote is not offered: {seen}");
    assert_eq!(sources[0]["quoteId"], json!(accepted));
    assert_eq!(sources[0]["percentageLeft"], 100.0);

    let body = || FromDeal {
        entity_id: Some(ent.clone()),
        ..FromDeal::default()
    };
    let (status, out) = invoiced(&world, &caller, &id, body()).await;
    assert_eq!(status, 201, "{out}");
    assert_eq!(out["data"]["quoteId"], json!(accepted));
    assert_eq!(out["data"]["opportunityId"], json!(id));
    assert_eq!(out["data"]["contactName"], "Offerte Klant BV");
    assert_eq!(out["data"]["subtotal"], "300.00");
    assert_eq!(
        row_of(&world.db, "crm_quotes", &accepted).await["status"],
        "invoiced"
    );

    // The quote is done: its deal is not billed again for its amount unasked.
    let (status, _) = invoiced(&world, &caller, &id, body()).await;
    assert_eq!(status, 409);
    let (status, _) = invoiced(&world, &caller, &id, named(Kind::Quote)).await;
    assert_eq!(status, 409);

    // A quote invoiced for 40% offers the other 60%.
    let part = quote(&world.db, &cmp, "accepted", 30).await;
    sqlx::query("update crm_quotes set opportunity_id = $1 where id = $2")
        .bind(&id)
        .bind(&part)
        .execute(&world.db)
        .await
        .unwrap();
    let advance = crate::quotes::FromQuote {
        entity_id: Some(ent.clone()),
        percentage: Some(40.0),
        fallback_contact_id: out["data"]["contactId"].as_str().map(str::to_owned),
        ..crate::quotes::FromQuote::default()
    };
    let made = crate::quotes::invoice_from_quote(&caller, &world.state, &part, advance).await;
    let (status, made) = answer(made.map_err(Refusal::from)).await;
    assert_eq!(status, 201, "{made}");
    assert_eq!(
        made["data"]["opportunityId"],
        json!(id),
        "a quote's invoice is its deal's too"
    );
    let (status, rest) = invoiced(&world, &caller, &id, body()).await;
    assert_eq!(status, 201, "{rest}");
    assert_eq!(rest["data"]["subtotal"], "180.00");
    let (_, seen) = answer(deal_overview(&caller, &id).await).await;
    assert_eq!(seen["data"]["invoices"].as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn a_member_sees_and_invoices_only_the_deals_they_may_read() {
    let Some(world) = World::new() else { return };
    let ent = entity(&world.db, "Acme B.V.", "nl-NL", None).await;
    let contact = customer(&world.db, "Klant BV", false).await;
    let own = deal(&world, &contact, "100.00", None).await;
    let other = deal(&world, &contact, "100.00", None).await;
    sqlx::query("update crm_opportunities set owner_id = 'user_other' where id = $1")
        .bind(&other)
        .execute(&world.db)
        .await
        .unwrap();
    let member = with_permissions(
        world.caller(&ent),
        &["opportunities:read", "invoices:read", "invoices:create"],
    );
    assert_eq!(answer(deal_overview(&member, &own).await).await.0, 200);
    assert_eq!(answer(deal_overview(&member, &other).await).await.0, 404);
    let (status, _) = invoiced(&world, &member, &other, FromDeal::default()).await;
    assert_eq!(status, 404);
    let manager = with_permissions(
        world.caller(&ent),
        &[
            "opportunities:read",
            "opportunities:scope:all",
            "invoices:read",
        ],
    );
    assert_eq!(answer(deal_overview(&manager, &other).await).await.0, 200);
    assert_eq!(
        answer(deal_overview(&manager, "opp_none").await).await.0,
        404
    );
}
