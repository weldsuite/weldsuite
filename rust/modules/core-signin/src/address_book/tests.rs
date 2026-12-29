//! WeldID's calls about new addresses, with tokens signed by a key of the
//! test's own. Against a migrated master database
//! (`WELDSUITE_TEST_MASTER_URL`), except where nothing reads one.
#![allow(
    clippy::disallowed_methods,
    reason = "the tests write the rows they check"
)]

use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair as _};
use axum::body::Body;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use http::Request;
use http_body_util::BodyExt as _;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use tower::ServiceExt as _;
use weldsuite_db::master_pool;

use super::*;

const ISSUER: &str = "https://auth.example.test";

struct WeldId {
    router: Router,
    key: EncodingKey,
}

impl WeldId {
    fn new(master: PgPool, domain: &str, per_day: u64) -> Self {
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(
            &ECDSA_P256_SHA256_FIXED_SIGNING,
            &aws_lc_rs::rand::SystemRandom::new(),
        )
        .expect("key");
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref())
            .expect("pair");
        // An uncompressed point: 0x04, x, y.
        let point = pair.public_key().as_ref();
        let jwks = json!({ "keys": [{
            "kty": "EC", "crv": "P-256", "alg": "ES256", "use": "sig", "kid": "k1",
            "x": URL_SAFE_NO_PAD.encode(&point[1..33]),
            "y": URL_SAFE_NO_PAD.encode(&point[33..65]),
        }] });
        // The settings the install's sessions are checked with.
        let sessions = OidcSettings::new(ISSUER, vec!["weldsuite-api".to_owned()]);
        let verifier = SessionVerifier::oidc_with_jwks(for_this_api(&sessions), &jwks.to_string())
            .expect("verifier");
        Self {
            router: address_book_router(AddressBook::with_verifier(
                master, domain, per_day, verifier,
            )),
            key: EncodingKey::from_ec_der(pkcs8.as_ref()),
        }
    }

    fn token(&self, sub: &str, aud: &str) -> String {
        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some("k1".to_owned());
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let claims = json!({ "iss": ISSUER, "sub": sub, "aud": aud, "iat": now, "exp": now + 60 });
        jsonwebtoken::encode(&header, &claims, &self.key).expect("token")
    }

    async fn call_with(&self, token: Option<&str>, call: &str, body: Value) -> (u16, Value) {
        let mut request =
            Request::post(format!("/{call}")).header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let request = request.body(Body::from(body.to_string())).expect("request");
        let response = self
            .router
            .clone()
            .oneshot(request)
            .await
            .expect("response");
        let status = response.status().as_u16();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or_default())
    }

    async fn call(&self, call: &str, body: Value) -> Value {
        let token = self.token(SUBJECT, AUDIENCE);
        let (status, answer) = self.call_with(Some(&token), call, body).await;
        assert_eq!(status, 200, "{call}: {answer}");
        answer["data"].clone()
    }
}

#[tokio::test]
async fn only_weldid_itself_may_ask() {
    // No database behind it: whoever isn't WeldID never gets that far.
    let master = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://weldsuite:x@127.0.0.1:1/master")
        .expect("url");
    let weldid = WeldId::new(master.clone(), "x.test", 1);
    let other_key = WeldId::new(master, "x.test", 1).token(SUBJECT, AUDIENCE);
    let refused = [
        None,
        Some("nonsense".to_owned()),
        // A person's session, a person or client with this audience, and a
        // token another key signed.
        Some(weldid.token("usr_1", "weldsuite-api")),
        Some(weldid.token(SUBJECT, "weldsuite-api")),
        Some(weldid.token("usr_1", AUDIENCE)),
        Some(other_key),
    ];
    for call in [
        "offer",
        "check",
        "claim",
        "release",
        "attach",
        "recover",
        "replace-code",
    ] {
        for token in &refused {
            let (status, _) = weldid.call_with(token.as_deref(), call, json!({})).await;
            assert_eq!(status, 401, "{call} {token:?}");
        }
    }
}

#[tokio::test]
async fn an_address_from_choosing_to_recovering() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL unset");
        return;
    };
    let master = master_pool(&url, 4).expect("master");
    let domain = "book.newaddr.test";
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
    let weldid = WeldId::new(master.clone(), domain, 2);
    let email = "anna.devries@book.newaddr.test";
    let user = format!("usr_{}", weldsuite_kit::random_string(20, "abcdefghjk"));

    assert_eq!(weldid.call("offer", json!({})).await["available"], true);
    for (name, reason) in [("ab", "invalid"), ("support", "reserved")] {
        let answer = weldid.call("check", json!({ "name": name })).await;
        assert_eq!(answer, json!({ "reason": reason }));
    }
    let name = json!({ "name": "Anna.Devries" });
    assert_eq!(weldid.call("check", name.clone()).await["email"], email);
    assert_eq!(weldid.call("claim", name.clone()).await["email"], email);
    // Held for this sign-up; free again once it let go.
    assert_eq!(weldid.call("claim", name.clone()).await["reason"], "taken");
    weldid.call("release", json!({ "email": email })).await;
    assert_eq!(weldid.call("claim", name.clone()).await["email"], email);

    let owner = json!({ "email": email, "userId": user });
    let code = weldid.call("attach", owner.clone()).await["recoveryCode"].clone();
    assert!(code.as_str().is_some_and(|code| code.len() == 29), "{code}");
    // It has an owner now: nobody else gets it, and nothing lets go of it.
    let token = weldid.token(SUBJECT, AUDIENCE);
    let (status, _) = weldid.call_with(Some(&token), "attach", owner).await;
    assert_eq!(status, 503);
    weldid.call("release", json!({ "email": email })).await;
    let spelled = json!({ "name": "annadevries" });
    assert_eq!(weldid.call("check", spelled).await["reason"], "taken");

    let with = |code: &Value| json!({ "email": email, "code": code });
    let wrong = weldid.call("recover", with(&json!("AAAAA"))).await;
    assert_eq!(wrong["userId"], Value::Null);
    assert_eq!(weldid.call("recover", with(&code)).await["userId"], user);
    let replacing = json!({ "userId": user, "code": code });
    let next = weldid.call("replace-code", replacing.clone()).await["recoveryCode"].clone();
    assert!(next.is_string());
    let again = weldid.call("replace-code", replacing).await;
    assert_eq!(again["recoveryCode"], Value::Null, "a code works once");
    let old = weldid.call("recover", with(&code)).await;
    assert_eq!(old["userId"], Value::Null);
    assert_eq!(weldid.call("recover", with(&next)).await["userId"], user);

    // Two a day here: the second sign-up is the last, and a claim that was
    // let go doesn't count.
    let second = json!({ "name": "second.one" });
    weldid.call("claim", second.clone()).await;
    assert_eq!(weldid.call("offer", json!({})).await["available"], false);
    let third = json!({ "name": "third.one" });
    let (status, _) = weldid.call_with(Some(&token), "claim", third.clone()).await;
    assert_eq!(status, 403);
    weldid
        .call(
            "release",
            json!({ "email": "second.one@book.newaddr.test" }),
        )
        .await;
    assert_eq!(weldid.call("offer", json!({})).await["available"], true);
    // The first one was yesterday: there is room for two again.
    sqlx::query(
        "update personal_addresses set created_at = now() - interval '25 hours' where email = $1",
    )
    .bind(email)
    .execute(&master)
    .await
    .expect("yesterday");
    weldid.call("claim", second).await;
    assert_eq!(
        weldid.call("claim", third).await["email"],
        "third.one@book.newaddr.test"
    );
    assert_eq!(weldid.call("offer", json!({})).await["available"], false);

    // Never an address elsewhere.
    let elsewhere = json!({ "email": "anna@example.com", "userId": user });
    let (status, _) = weldid.call_with(Some(&token), "attach", elsewhere).await;
    assert_eq!(status, 400);
}
