//! Signing up with a new address of ours, and setting a new password with
//! its recovery code, on the real schema.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise returns early. The
//! database is shared: each test has a domain of its own.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_core_domain::altcha;
use weldsuite_core_domain::personal_addresses::PER_DAY;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_ports::{Prompt, SignInError};

use crate::NewAddresses;
use crate::flow::now_ms;
use crate::tests::{Harness, Reply, harness, harness_with};

const KEY: &str = "test-key";

/// A password nobody used before, which every rule accepts.
fn password() -> String {
    format!(
        "Aa1{}",
        weldsuite_kit::random_string(12, "abcdefghijkmnpqr")
    )
}

async fn setup(domain: &str) -> Option<(PgPool, Harness)> {
    setup_with(domain, PER_DAY).await
}

async fn setup_with(domain: &str, per_day: u64) -> Option<(PgPool, Harness)> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL unset");
        return None;
    };
    let master = master_pool(&url, 4).expect("master");
    sqlx::query("delete from personal_addresses where email like '%@' || $1")
        .bind(domain)
        .execute(&master)
        .await
        .expect("clean");
    sqlx::query(
        r#"insert into plans (id, slug, name, is_active, features)
           values ('plan_newaddr', 'newaddr-personal', 'Personal', true, '{"audience":"personal"}')
           on conflict do nothing"#,
    )
    .execute(&master)
    .await
    .expect("a personal plan on sale");
    let harness = harness_with(NewAddresses::new(master.clone(), domain, KEY, per_day));
    // Account ids no other test, or earlier run, has in the database.
    let numbers = weldsuite_kit::random_string(15, "123456789");
    harness
        .provider
        .number_from(numbers.parse().expect("a number"));
    Some((master, harness))
}

impl Harness {
    async fn choose(&self, name: &str, token: &str) -> Reply {
        let request = self.provider.add_auth_request(&[Prompt::Create]);
        self.post(
            "/new-address",
            None,
            json!({
                "authRequest": request,
                "name": name,
                "password": password(),
                "firstName": "Anna",
                "botCheck": token,
            }),
        )
        .await
    }

    async fn recover(&self, email: &str, code: &str, password: &str) -> Reply {
        self.post(
            "/password-reset/recovery-code",
            None,
            json!({ "email": email, "code": code, "password": password }),
        )
        .await
    }
}

fn solved() -> String {
    altcha::solve(&altcha::create(KEY, 20, now_ms())).expect("solved")
}

#[tokio::test]
async fn somebody_without_an_address_signs_up_and_recovers_their_password() {
    let Some((master, h)) = setup("signup.newaddr.test").await else {
        return;
    };
    let offer = h.get("/new-address", None).await;
    assert_eq!(offer.body["data"]["available"], json!(true));
    assert_eq!(offer.body["data"]["domain"], json!("signup.newaddr.test"));
    assert!(offer.body["data"]["challenge"]["signature"].is_string());

    let free = h
        .post(
            "/new-address/check",
            None,
            json!({ "name": "Anna.Devries" }),
        )
        .await;
    assert_eq!(
        free.body["data"],
        json!({ "available": true, "email": "anna.devries@signup.newaddr.test", "reason": null })
    );

    let done = h.choose("Anna.Devries", &solved()).await;
    assert_eq!(done.status, StatusCode::OK, "{}", done.body);
    assert_eq!(done.step(), "complete");
    assert!(done.cookie.is_some());
    let email = "anna.devries@signup.newaddr.test";
    assert_eq!(done.body["data"]["email"], json!(email));
    let code = done.body["data"]["recoveryCode"]
        .as_str()
        .expect("code")
        .to_owned();
    // Nothing was emailed: there is no mailbox to read it in.
    assert!(h.provider.sent().is_empty() && h.provider.returned().is_empty());
    let user = h.provider.user_by_email(email).expect("account");
    assert!(user.user.email_verified);
    let stored: (Option<String>, Option<String>) = sqlx::query_as(
        "select user_id, recovery_code_hash from personal_addresses where email = $1",
    )
    .bind(email)
    .fetch_one(&master)
    .await
    .expect("row");
    assert_eq!(stored.0.as_deref(), Some(user.user.id.as_str()));
    assert!(!stored.1.expect("hash").contains(&code));

    // Taken, also spelled another way.
    for name in ["anna.devries", "anna-devries", "ANNADEVRIES"] {
        let taken = h
            .post("/new-address/check", None, json!({ "name": name }))
            .await;
        assert_eq!(taken.body["data"]["reason"], json!("taken"), "{name}");
    }
    assert_eq!(
        h.choose("annadevries", &solved()).await.error(),
        "ADDRESS_TAKEN"
    );

    // The code sets a new password once, and is replaced by another.
    let another = password();
    let wrong = h.recover(email, "AAAAA-BBBBB", &another).await;
    assert_eq!(wrong.error(), "INVALID_CODE");
    let reset = h.recover(email, &code.to_lowercase(), &another).await;
    assert_eq!(reset.status, StatusCode::OK, "{}", reset.body);
    let next = reset.body["data"]["recoveryCode"].as_str().expect("next");
    assert_ne!(next, code);
    assert_eq!(
        h.recover(email, &code, &password()).await.error(),
        "INVALID_CODE"
    );
    let request = h.provider.add_auth_request(&[]);
    assert_eq!(
        h.sign_in(&request, email, &another).await.step(),
        "complete"
    );
    assert_eq!(
        h.recover(email, next, &password()).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_name_is_refused_with_its_reason() {
    let Some((master, h)) = setup("names.newaddr.test").await else {
        return;
    };
    // An account from before there was a list keeps its address.
    h.provider
        .add_user("oldname@names.newaddr.test", &password());
    // One nobody can have.
    sqlx::query(
        "insert into personal_addresses (email, same_as) values ('kept.name@names.newaddr.test', 'keptname@names.newaddr.test')",
    )
    .execute(&master)
    .await
    .expect("blocked");
    for (name, reason, code) in [
        ("ann", "invalid", "ADDRESS_INVALID"),
        ("support", "reserved", "ADDRESS_RESERVED"),
        ("oldname", "taken", "ADDRESS_TAKEN"),
        ("keptname", "taken", "ADDRESS_TAKEN"),
    ] {
        let check = h
            .post("/new-address/check", None, json!({ "name": name }))
            .await;
        assert_eq!(check.body["data"]["reason"], json!(reason), "{name}");
        assert_eq!(h.choose(name, &solved()).await.error(), code, "{name}");
    }
    // Typed as an address they have, it is no way around the choice.
    let request = h.provider.add_auth_request(&[Prompt::Create]);
    let typed = h
        .post(
            "/sign-up",
            None,
            json!({ "authRequest": request, "email": "bobby@Names.newaddr.test", "password": password() }),
        )
        .await;
    assert_eq!(typed.error(), "EMAIL_TAKEN");
}

#[tokio::test]
async fn only_so_many_addresses_a_day() {
    let Some((_, h)) = setup_with("limit.newaddr.test", 1).await else {
        return;
    };
    assert_eq!(h.choose("firstone", &solved()).await.step(), "complete");
    let offer = h.get("/new-address", None).await;
    assert_eq!(offer.body["data"]["available"], json!(false));
    // Whoever has an address can still recover it.
    assert_eq!(offer.body["data"]["domain"], json!("limit.newaddr.test"));
    assert_eq!(
        h.choose("secondone", &solved()).await.error(),
        "NEW_ADDRESS_UNAVAILABLE"
    );
}

#[tokio::test]
async fn a_claim_whose_sign_up_failed_is_free_again() {
    let Some((master, h)) = setup("claims.newaddr.test").await else {
        return;
    };
    let token = solved();
    assert_eq!(
        h.choose("willem", "bm9wZQ").await.error(),
        "BOT_CHECK_FAILED"
    );
    assert_eq!(h.choose("willem", &token).await.step(), "complete");
    assert_eq!(
        h.choose("willem2", &token).await.error(),
        "BOT_CHECK_FAILED"
    );

    let insert = async |email: &str, same_as: &str, held: &str| {
        sqlx::query(
            "insert into personal_addresses (email, same_as, held_until)
             values ($1, $2, now() + $3::interval)",
        )
        .bind(email)
        .bind(same_as)
        .bind(held)
        .execute(&master)
        .await
        .expect("held");
    };
    // Somebody is signing up with it now; somebody else gave up on theirs.
    insert(
        "busy.name@claims.newaddr.test",
        "busyname@claims.newaddr.test",
        "5 minutes",
    )
    .await;
    insert(
        "left.name@claims.newaddr.test",
        "leftname@claims.newaddr.test",
        "-1 minute",
    )
    .await;
    assert_eq!(
        h.choose("busyname", &solved()).await.error(),
        "ADDRESS_TAKEN"
    );
    assert_eq!(h.choose("leftname", &solved()).await.step(), "complete");
    // A held address has no account to recover.
    let held = h
        .recover("busy.name@claims.newaddr.test", "AAAAA", &password())
        .await;
    assert_eq!(held.error(), "INVALID_CODE");

    // The provider fails on the account: the claim is let go.
    h.provider.fail_create_user(Some(SignInError::WeakPassword));
    assert_eq!(h.choose("pieter", &solved()).await.error(), "WEAK_PASSWORD");
    h.provider.fail_create_user(None);
    let again = h
        .post("/new-address/check", None, json!({ "name": "pieter" }))
        .await;
    assert_eq!(again.body["data"]["available"], json!(true));
}

#[tokio::test]
async fn the_code_is_answered_even_when_signing_in_does_not_work() {
    let Some((_, h)) = setup("lag.newaddr.test").await else {
        return;
    };
    // More refusals than there are tries.
    h.provider.lag_new_accounts(50);
    let done = h.choose("saskia", &solved()).await;
    assert_eq!(done.step(), "needs_credentials");
    assert!(done.body["data"]["recoveryCode"].is_string());
}

#[tokio::test]
async fn without_the_setting_there_are_no_new_addresses() {
    let h = harness();
    let offer = h.get("/new-address", None).await;
    assert_eq!(
        offer.body["data"],
        json!({ "available": false, "domain": Value::Null, "challenge": Value::Null })
    );
    assert_eq!(
        h.choose("annadevries", "x").await.error(),
        "NEW_ADDRESS_UNAVAILABLE"
    );
    assert_eq!(
        h.recover("a@b.test", "AAAAA", &password()).await.error(),
        "NEW_ADDRESS_UNAVAILABLE"
    );
}
