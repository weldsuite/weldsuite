//! The assistant's routes against the real tenant schema
//! (`WELDSUITE_TEST_TENANT_URL`; each test returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; each test is one scenario read top to bottom"
)]

use serde_json::{Value, json};
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_books_domain::assistant::AssistantSettings;
use weldsuite_books_domain::bank_matching::auto_reconcile_batch;
use weldsuite_books_domain::bank_processing::undo_line;
use weldsuite_books_domain::differences;
use weldsuite_books_domain::http::{Caller, validate_value};
use weldsuite_permissions::{Permissions, ResolvedPermissions};

use crate::assistant::{
    Answer, Said, book_answer, done_lines, questions, read_answer, think_about,
};
use crate::processing_tests::{World, account, answer, company, data, fresh, line, row, text};

/// The caller with these permissions.
fn with(mut caller: Caller, granted: &[&str]) -> Caller {
    caller.permissions = Permissions::new(
        ResolvedPermissions {
            permissions: granted.iter().map(|p| (*p).to_owned()).collect(),
            ..ResolvedPermissions::default()
        },
        None,
        false,
        caller.user_id.clone(),
    );
    caller
}

fn category(account: &str, also: &[&str], remember: bool) -> Answer {
    validate_value(
        &json!({ "how": "category", "accountId": account, "alsoLineIds": also, "remember": remember }),
        read_answer,
    )
    .unwrap()
}

async fn asked(caller: &Caller) -> Value {
    let (status, body) = answer(questions(caller).await).await;
    assert_eq!(status, 200, "{body}");
    data(&body).clone()
}

fn question<'a>(asked: &'a Value, id: &str) -> &'a Value {
    asked["questions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|q| q["id"] == json!(id))
        .unwrap()
}

#[tokio::test]
async fn an_answer_is_booked_for_the_same_lines_and_remembered() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let software = account(&world.db, &entity, "4500", "Software", "expense", "debit").await;
    let adobe = (Some("Adobe Systems"), None);
    let mut ids = Vec::new();
    for amount in ["-45.00", "-46.00", "-47.00"] {
        ids.push(line(&world.db, &entity, &bank, amount, "Subscription", adobe).await);
    }
    let other = line(
        &world.db,
        &entity,
        &bank,
        "-12.00",
        "Lunch",
        (Some("Cafe"), None),
    )
    .await;
    let caller = with(world.caller(&entity), &["banking:create"]);

    // Nothing is known about either: two questions, one of them for three lines.
    let first = asked(&caller).await;
    assert_eq!(first["total"], 4);
    assert_eq!(first["mine"], 4);
    assert_eq!(first["questions"].as_array().unwrap().len(), 2);
    let lead = first["questions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|q| q["line"]["counterpartyName"] == "Adobe Systems")
        .unwrap()
        .clone();
    assert_eq!(lead["kind"], "new");
    assert_eq!(lead["canRemember"], true);
    let also: Vec<&str> = lead["alsoLineIds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert_eq!(also.len(), 2);

    // Another counterparty's line does not go along, whoever asks for it.
    let mut lines = also.clone();
    lines.push(&other);
    let id = text(&lead, "id");
    let (status, body) = answer(
        book_answer(
            &caller,
            &world.state,
            id,
            &category(&software, &lines, true),
        )
        .await,
    )
    .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(data(&body)["booked"].as_array().unwrap().len(), 3);
    assert_eq!(data(&body)["skipped"], json!([other]));
    assert!(data(&body)["rule"]["id"].is_string());
    for id in &ids {
        let row = row(&world.db, id).await;
        assert_eq!(text(&row, "status"), "reconciled");
        assert_eq!(text(&row, "categoryAccountId"), software);
    }
    let events: Vec<String> = world.events().await.into_iter().map(|(n, _)| n).collect();
    assert_eq!(
        events
            .iter()
            .filter(|n| *n == "bank_transaction.processed")
            .count(),
        3
    );
    assert!(events.contains(&"reconciliation_rule.created".to_owned()));

    // A second answer to the same question is refused.
    let again = book_answer(&caller, &world.state, id, &category(&software, &[], false)).await;
    assert_eq!(answer(again).await.0, 409);

    // What it learned books the next one alone, and says why.
    let next = line(&world.db, &entity, &bank, "-48.00", "Subscription", adobe).await;
    let (count, _) = auto_reconcile_batch(&world.db, None, &bank, None)
        .await
        .unwrap();
    assert_eq!(count, 1);
    let (_, body) = answer(done_lines(&caller).await).await;
    let items = data(&body)["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], json!(next));
    assert_eq!(items[0]["reason"], "rule");
    assert_eq!(items[0]["account"]["name"], "Software");

    // Taken back it is a question again, and stays one when new lines arrive.
    undo_line(&world.db, &row(&world.db, &next).await, None)
        .await
        .unwrap();
    let (count, _) = auto_reconcile_batch(&world.db, None, &bank, None)
        .await
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(question(&asked(&caller).await, &next)["kind"], "rule");

    // Money in only: nothing.
    let caller = caller.with_query("direction=in");
    let (_, body) = answer(done_lines(&caller).await).await;
    assert_eq!(data(&body)["total"], 0);
}

#[tokio::test]
async fn a_regular_payment_that_costs_more_is_asked_about() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let phone = account(&world.db, &entity, "4520", "Phone", "expense", "debit").await;
    let kpn = (Some("KPN"), None);
    let caller = world.caller(&entity);
    for _ in 0..2 {
        let id = line(&world.db, &entity, &bank, "-40.00", "Phone", kpn).await;
        let booked = book_answer(&caller, &world.state, &id, &category(&phone, &[], false)).await;
        assert_eq!(answer(booked).await.0, 200);
    }
    let same = line(&world.db, &entity, &bank, "-40.00", "Phone", kpn).await;
    let more = line(&world.db, &entity, &bank, "-46.50", "Phone", kpn).await;
    let asked = asked(&caller).await;
    let usual = question(&asked, &same);
    assert_eq!(usual["kind"], "usual");
    assert_eq!(usual["answer"]["accountId"], json!(phone));
    assert_eq!(usual["answer"]["times"], 2);
    assert_eq!(usual["earlier"].as_array().unwrap().len(), 2);
    let changed = question(&asked, &more);
    assert_eq!(changed["kind"], "price_change");
    assert_eq!(changed["change"], json!({ "from": 40, "to": 46.5 }));

    // Without the permission to add rules nothing is booked either.
    let refused = book_answer(&caller, &world.state, &more, &category(&phone, &[], true)).await;
    assert_eq!(answer(refused).await.0, 403);
    assert_eq!(text(&row(&world.db, &more).await, "status"), "unreconciled");
}

#[tokio::test]
async fn a_question_goes_to_who_it_is_for_and_then_to_who_keeps_the_books() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let settings = AssistantSettings::default()
        .changed(
            json!({
                "people": { "sales": ["user_sales"] },
                "tasks": { "applyRules": "ask" },
            })
            .as_object()
            .unwrap(),
        )
        .unwrap();
    differences::store(&world.db, &entity, &settings.stored_in(None))
        .await
        .unwrap();
    let came_in = line(
        &world.db,
        &entity,
        &bank,
        "250.00",
        "Order",
        (Some("Bakker"), None),
    )
    .await;
    let went_out = line(
        &world.db,
        &entity,
        &bank,
        "-20.00",
        "Pens",
        (Some("Shop"), None),
    )
    .await;

    let mine = asked(&world.caller(&entity).with_query("mine=true")).await;
    assert_eq!(mine["mine"], 1);
    assert_eq!(mine["others"], 1);
    assert_eq!(mine["questions"][0]["id"], json!(went_out));
    let keeper = || with(world.caller(&entity), &["accounts:update"]).with_query("mine=true");
    assert_eq!(asked(&keeper()).await["mine"], 1);
    sqlx::query(
        "update bank_transactions set created_at = now() - interval '3 days' where id = $1",
    )
    .bind(&came_in)
    .execute(&world.db)
    .await
    .unwrap();
    let late = asked(&keeper()).await;
    assert_eq!(late["mine"], 2);
    assert_eq!(question(&late, &came_in)["askedTo"], json!(["user_sales"]));
}

#[tokio::test]
async fn a_task_that_asks_first_leaves_the_line_with_its_answer() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let rent = account(&world.db, &entity, "4210", "Rent", "expense", "debit").await;
    let caller = with(world.caller(&entity), &["banking:create"]);
    let landlord = (Some("Vastgoed"), None);
    let first = line(&world.db, &entity, &bank, "-900.00", "Rent", landlord).await;
    let taught = book_answer(&caller, &world.state, &first, &category(&rent, &[], true)).await;
    assert_eq!(answer(taught).await.0, 200);
    let settings = AssistantSettings::default()
        .changed(
            json!({ "tasks": { "applyRules": "ask" } })
                .as_object()
                .unwrap(),
        )
        .unwrap();
    differences::store(&world.db, &entity, &settings.stored_in(None))
        .await
        .unwrap();
    let second = line(&world.db, &entity, &bank, "-900.00", "Rent", landlord).await;
    let (count, _) = auto_reconcile_batch(&world.db, None, &bank, None)
        .await
        .unwrap();
    assert_eq!(count, 0);
    let asked = asked(&caller).await;
    let waiting = question(&asked, &second);
    assert_eq!(waiting["kind"], "rule");
    assert_eq!(waiting["answer"]["accountId"], json!(rent));
    let yes: Answer = validate_value(
        &json!({ "how": "rule", "targetId": waiting["suggestion"]["id"] }),
        read_answer,
    )
    .unwrap();
    let (status, body) = answer(book_answer(&caller, &world.state, &second, &yes).await).await;
    assert_eq!(status, 200, "{body}");
}

fn words(text: &str) -> Said {
    Said {
        words: Some(text.to_owned()),
        document_id: None,
    }
}

/// The state's AI is `fake`.
fn with_ai(world: &mut World, fake: &FakeProvider) {
    world.state.ai = Some(Ai::fake(
        AiConfig {
            default_provider: Some(ProviderId::Mistral),
            mistral: Endpoint {
                base_url: "https://api.mistral.ai/v1".to_owned(),
                api_key: Some("key".to_owned()),
            },
            ..AiConfig::default()
        },
        fake.clone(),
    ));
}

#[tokio::test]
async fn words_become_an_answer_to_confirm_and_nothing_is_booked() {
    let fake = FakeProvider::new()
        .reply_json(&json!({
            "action": "category", "accountCode": "4610", "remember": true, "sure": true,
            "why": "Vakliteratuur voor het werk.",
        }))
        .reply_json(&json!({
            "action": "category", "accountCode": "9999", "remember": true, "sure": true,
            "why": "Made up.",
        }));
    let Some(mut world) = World::new() else {
        return;
    };
    with_ai(&mut world, &fake);
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let books = account(&world.db, &entity, "4610", "Books", "expense", "debit").await;
    let id = line(
        &world.db,
        &entity,
        &bank,
        "-32.95",
        "BOL 992",
        (Some("bol"), None),
    )
    .await;
    let caller = world.caller(&entity);
    let (status, body) = answer(
        think_about(
            &caller,
            &world.state,
            &id,
            &words("a book for work, always"),
        )
        .await,
    )
    .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(data(&body)["action"], "category");
    assert_eq!(data(&body)["answer"]["accountId"], json!(books));
    assert_eq!(data(&body)["remember"], true);
    assert_eq!(text(&row(&world.db, &id).await, "status"), "unreconciled");
    // An account that is not in the books is no answer.
    let (_, body) = answer(think_about(&caller, &world.state, &id, &Said::default()).await).await;
    assert_eq!(data(&body)["action"], "unclear");
    assert_eq!(data(&body)["answer"], Value::Null);
    assert_eq!(data(&body)["sure"], false);

    // Without an AI provider the route says so.
    world.state.ai = None;
    let off = think_about(&caller, &world.state, &id, &Said::default()).await;
    assert_eq!(answer(off).await.0, 503);
}

#[tokio::test]
async fn a_receipt_says_what_it_was_and_which_vat_comes_back() {
    let said = json!({
        "action": "category", "accountCode": "4300", "remember": false, "sure": true,
        "why": "A monitor for the office.",
    });
    let fake = FakeProvider::new().reply_json(&said).reply_json(&said);
    let Some(mut world) = World::new() else {
        return;
    };
    with_ai(&mut world, &fake);
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    account(&world.db, &entity, "4300", "Office", "expense", "debit").await;
    let (sales, purchase) = (fresh("tax"), fresh("tax"));
    for (id, kind) in [(&sales, "sales"), (&purchase, "purchase")] {
        sqlx::query(
            "insert into tax_rates (id, entity_id, jurisdiction_code, name, rate, type) \
             values ($1, $2, 'NL', 'BTW 21%', 21, $3)",
        )
        .bind(id)
        .bind(&entity)
        .bind(kind)
        .execute(&world.db)
        .await
        .unwrap();
    }
    let receipt = |entity: String, total: f64| {
        let db = world.db.clone();
        async move {
            let id = fresh("doc");
            sqlx::query(
                "insert into documents (id, entity_id, file_name, file_key, type, source, status, ocr_result) \
                 values ($1, $2, 'bon.jpg', $3, 'receipt', 'scan', 'processed', $4)",
            )
            .bind(&id)
            .bind(entity)
            .bind(format!("k/{id}"))
            .bind(json!({
                "vendor": { "name": "Elektro Smit" }, "currency": "EUR", "total": total,
                "lineItems": [{ "description": "Monitor 27 inch" }],
                "taxBreakdown": [{ "rate": 21, "taxAmount": 67.51 }],
            }))
            .execute(&db)
            .await
            .unwrap();
            id
        }
    };
    let id = line(
        &world.db,
        &entity,
        &bank,
        "-389.00",
        "SMIT 41",
        (Some("Elektro Smit"), None),
    )
    .await;
    let caller = world.caller(&entity);
    let with = |document: String| Said {
        words: None,
        document_id: Some(document),
    };

    let good = with(receipt(entity.clone(), 389.0).await);
    let (status, body) = answer(think_about(&caller, &world.state, &id, &good).await).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(data(&body)["answer"]["taxRateId"], json!(purchase));
    let read = &data(&body)["receipt"];
    assert_eq!(read["name"], "Elektro Smit");
    assert_eq!(read["matches"], true);
    assert_eq!(read["vatBack"], 67.51);

    // A receipt for another amount: no VAT is guessed from it.
    let other = with(receipt(entity.clone(), 39.0).await);
    let (_, body) = answer(think_about(&caller, &world.state, &id, &other).await).await;
    assert_eq!(data(&body)["receipt"]["matches"], false);
    assert_eq!(data(&body)["receipt"]["vatBack"], Value::Null);
    assert_eq!(data(&body)["answer"]["taxRateId"], Value::Null);

    // Another company's receipt is not found, and nothing was booked.
    let (elsewhere, _, _) = company(&world.db, "NL12ABNA0000000002").await;
    let theirs = with(receipt(elsewhere, 389.0).await);
    let refused = think_about(&caller, &world.state, &id, &theirs).await;
    assert_eq!(answer(refused).await.0, 404);
    assert_eq!(text(&row(&world.db, &id).await, "status"), "unreconciled");
}

#[tokio::test]
async fn what_somebody_else_answered_waits_for_the_accountants_eye() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let office = account(&world.db, &entity, "4300", "Office", "expense", "debit").await;
    let shop = (Some("Elektro Smit"), None);
    let id = line(&world.db, &entity, &bank, "-389.00", "Monitor", shop).await;
    let caller = world.caller(&entity);
    let booked = book_answer(&caller, &world.state, &id, &category(&office, &[], false)).await;
    assert_eq!(answer(booked).await.0, 200);

    let seen = |caller: Caller| async move {
        let (status, body) = answer(done_lines(&caller.with_query("by=person")).await).await;
        assert_eq!(status, 200, "{body}");
        data(&body).clone()
    };
    // Not for the one who answered.
    assert_eq!(seen(world.caller(&entity)).await["total"], 0);
    let answered_by = caller.user_id.clone();
    let accountant = || {
        let mut caller = world.caller(&entity);
        caller.user_id = "user_accountant".to_owned();
        caller
    };
    let waiting = seen(accountant()).await;
    assert_eq!(waiting["items"][0]["id"], json!(id));
    assert_eq!(waiting["items"][0]["bookedBy"], json!(answered_by));
    sqlx::query("update journal_entries set reviewed_at = now() where id = $1")
        .bind(waiting["items"][0]["journalEntryId"].as_str())
        .execute(&world.db)
        .await
        .unwrap();
    assert_eq!(seen(accountant()).await["total"], 0);
}

#[tokio::test]
async fn a_question_for_someone_with_a_day_off_does_not_wait() {
    let Some(world) = World::new() else {
        return;
    };
    let (entity, bank, _) = company(&world.db, "NL91ABNA0417164300").await;
    let user = format!("user_{entity}");
    let settings = AssistantSettings::default()
        .changed(json!({ "people": { "bank": [user] } }).as_object().unwrap())
        .unwrap();
    differences::store(&world.db, &entity, &settings.stored_in(None))
        .await
        .unwrap();
    let id = line(
        &world.db,
        &entity,
        &bank,
        "-20.00",
        "Pens",
        (Some("Shop"), None),
    )
    .await;
    let keeper = || with(world.caller(&entity), &["accounts:update"]);
    assert_eq!(question(&asked(&keeper()).await, &id)["waited"], false);

    let employee = format!("emp_{entity}");
    sqlx::query("insert into hr_employees (id, user_id, first_name, last_name, email, status) values ($1, $2, 'Tom', 'Visser', 'tom@example.test', 'active')")
        .bind(&employee)
        .bind(&user)
        .execute(&world.db)
        .await
        .unwrap();
    sqlx::query(
        "insert into hr_leave_requests (id, employee_id, leave_type_id, start_date, end_date, days, status) \
         values ($1, $2, 'lt', current_date - 1, current_date + 1, 3, 'approved')",
    )
    .bind(format!("lr_{entity}"))
    .bind(&employee)
    .execute(&world.db)
    .await
    .unwrap();
    let away = asked(&keeper()).await;
    assert_eq!(question(&away, &id)["waited"], true);
    assert_eq!(question(&away, &id)["mine"], true);
    let one = asked(&keeper().with_query(&format!("lineId={id}"))).await;
    assert_eq!(one["questions"].as_array().unwrap().len(), 1);
}
