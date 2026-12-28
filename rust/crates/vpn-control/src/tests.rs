use std::sync::{Arc, Mutex, OnceLock};

use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
use aws_lc_rs::rsa::{KeyPair, KeySize};
use base64::Engine as _;
use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use super::*;

/// A key of these tests' own, made once.
fn key() -> &'static str {
    static KEY: OnceLock<String> = OnceLock::new();
    KEY.get_or_init(|| {
        let key = KeyPair::generate(KeySize::Rsa2048).expect("a key");
        let der = AsDer::<Pkcs8V1Der<'_>>::as_der(&key).expect("PKCS#8");
        let body = base64::engine::general_purpose::STANDARD.encode(der.as_ref());
        format!("-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----\n")
    })
}

fn issuer() -> Issuer {
    Issuer::new(key(), "weldsuite".to_owned()).expect("the key imports")
}

fn claims(token: &str) -> Value {
    let issuer = issuer();
    let keys: JwkSet = serde_json::from_value(issuer.jwks().clone()).expect("a key set");
    let header = jsonwebtoken::decode_header(token).expect("a header");
    let key = keys
        .find(&header.kid.expect("a key id"))
        .expect("the key is in the set");
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_audience(&[AUDIENCE]);
    validation.set_issuer(&["weldsuite"]);
    jsonwebtoken::decode::<Value>(
        token,
        &DecodingKey::from_jwk(key).expect("a public key"),
        &validation,
    )
    .expect("the token verifies")
    .claims
}

#[test]
fn a_token_verifies_against_the_published_keys() {
    let token = issuer()
        .token("wsp_acme", OffsetDateTime::now_utc())
        .expect("a token");
    let claims = claims(&token);
    assert_eq!(claims[USER_ID_CLAIM], "wsp_acme:system");
    assert_eq!(claims["weldvpn/wt_account_domain_category"], "private");
    assert!(issuer().jwks()["keys"][0].get("d").is_none(), "public only");
}

#[test]
fn workspaces_that_differ_in_case_are_different_accounts() {
    let domain = |workspace: &str| {
        let token = issuer()
            .token(workspace, OffsetDateTime::now_utc())
            .expect("a token");
        claims(&token)["weldvpn/wt_account_domain"]
            .as_str()
            .expect("a domain")
            .to_owned()
    };
    let (lower, upper) = (domain("wsp_a"), domain("wsp_A"));
    assert_ne!(lower, upper);
    assert_eq!(lower, lower.to_lowercase());
}

#[test]
fn settings_need_all_three_variables() {
    let all = |name: &str| match name {
        "WELDVPN_API_URL" => Some("http://weldvpn:8081/".to_owned()),
        "WELDVPN_PUBLIC_URL" => Some("https://vpn.example".to_owned()),
        "WELDVPN_SIGNING_KEY" => Some(key().replace('\n', "\\n")),
        _ => None,
    };
    let settings = Settings::from_lookup(&all).expect("valid").expect("set");
    assert_eq!(settings.api_url, "http://weldvpn:8081");
    let without = |name: &str| (name != "WELDVPN_API_URL").then(|| all(name)).flatten();
    assert!(Settings::from_lookup(&without).expect("valid").is_none());
    let broken = |name: &str| match name {
        "WELDVPN_SIGNING_KEY" => Some("nonsense".to_owned()),
        other => all(other),
    };
    assert!(Settings::from_lookup(&broken).is_err());
}

#[test]
fn an_office_range_is_private_and_sensible() {
    let lan = |text: &str| Lan::parse(text).map(|lan| lan.to_string());
    assert_eq!(lan("192.168.1.0/24").as_deref(), Some("192.168.1.0/24"));
    assert_eq!(lan(" 192.168.1.44/24 ").as_deref(), Some("192.168.1.0/24"));
    assert_eq!(lan("172.16.4.0/22").as_deref(), Some("172.16.4.0/22"));
    for refused in [
        "0.0.0.0/0",
        "8.8.8.0/24",
        "10.0.0.0/8",
        "192.168.1.0",
        "192.168.1.0/31",
        "fd00::/64",
        "office",
        "",
    ] {
        assert_eq!(lan(refused), None, "{refused}");
    }
}

#[test]
fn a_second_range_avoids_the_ones_in_use() {
    let lan = |text: &str| Lan::parse(text).expect("a range");
    let office = lan("192.168.1.0/24");
    let first = office.alias(&[]).expect("a range");
    assert_eq!(first.to_string(), "10.208.0.0/24");
    assert_eq!(
        office.alias(&[first]).map(|lan| lan.to_string()).as_deref(),
        Some("10.208.1.0/24")
    );
    // An office that itself uses that space.
    assert_eq!(
        lan("10.208.0.0/16")
            .alias(&[])
            .map(|lan| lan.to_string())
            .as_deref(),
        Some("10.209.0.0/16")
    );
    let all: Vec<Lan> = (0..16)
        .map(|i| lan(&format!("10.{}.0.0/16", 208 + i)))
        .collect();
    assert_eq!(lan("192.168.0.0/16").alias(&all), None);
}

/// Answers from a script and keeps what it was asked.
#[derive(Default)]
struct Server {
    answers: Vec<(&'static str, u16, Value)>,
    asked: Mutex<Vec<(String, Value)>>,
}

impl DynOutboundHttp for Server {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let path = request.url.split("/api/").nth(1).unwrap_or_default();
        let call = format!("{} {path}", request.method);
        let body = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_slice(body).ok())
            .unwrap_or_default();
        self.asked
            .lock()
            .expect("the lock")
            .push((call.clone(), body));
        let answer = self
            .answers
            .iter()
            .find(|(asked, ..)| *asked == call)
            .map_or_else(
                || HttpResponse::new(200, b"{\"id\":\"made\"}".to_vec()),
                |(_, status, body)| HttpResponse::new(*status, body.to_string().into_bytes()),
            );
        Box::pin(std::future::ready(Ok(answer)))
    }
}

fn control(server: &Arc<Server>) -> VpnControl {
    VpnControl::new(
        Settings {
            api_url: "http://weldvpn".to_owned(),
            public_url: "https://vpn.example".to_owned(),
            issuer: issuer(),
        },
        OutboundHttp(Arc::clone(server) as Arc<dyn DynOutboundHttp>),
    )
}

fn group(id: &str, name: &str) -> Value {
    json!({ "id": id, "name": name })
}

fn peer(id: &str, groups: &Value) -> Value {
    json!({
        "id": id, "name": id, "ip": "100.64.0.1", "connected": true, "os": "linux",
        "last_seen": "2026-12-28T10:00:00Z", "groups": groups,
    })
}

/// One office two people reach, each with a device, and its gateway.
fn workspace() -> Vec<(&'static str, u16, Value)> {
    let (ann, bob) = (group("g-ann", "person:ann"), group("g-bob", "person:bob"));
    let gateway = group("g-gw", "office:n1:gateway");
    let lan = group("g-lan", "office:n1:lan");
    vec![
        ("GET groups", 200, json!([ann, bob, gateway, lan])),
        (
            "GET networks",
            200,
            json!([{
                "id": "n1", "name": "Head office",
                "description": "{\"lan\":\"192.168.1.0/24\",\"alias\":\"10.208.0.0/24\"}",
            }]),
        ),
        (
            "GET policies",
            200,
            json!([{ "id": "p1", "name": "office:n1", "rules": [{ "sources": [ann, bob], "destinations": [lan] }] }]),
        ),
        (
            "GET peers",
            200,
            json!([
                peer("laptop-ann", &json!([ann])),
                peer("laptop-bob", &json!([bob])),
                peer("box", &json!([gateway]))
            ]),
        ),
        (
            "GET setup-keys",
            200,
            json!([
                { "id": "k-ann", "key": "…", "auto_groups": ["g-ann"] },
                { "id": "k-bob", "key": "…", "auto_groups": ["g-bob"] },
            ]),
        ),
    ]
}

fn changes(server: &Server) -> Vec<(String, Value)> {
    let asked = server.asked.lock().expect("the lock");
    asked
        .iter()
        .filter(|(call, _)| !call.starts_with("GET"))
        .cloned()
        .collect()
}

#[tokio::test]
async fn a_snapshot_says_whose_each_device_is() {
    let server = Arc::new(Server {
        answers: workspace(),
        ..Server::default()
    });
    let control = control(&server);
    let snapshot = control
        .workspace("wsp")
        .snapshot()
        .await
        .expect("a snapshot");
    let office = snapshot.office("n1").expect("the office");
    assert_eq!(office.people, ["ann", "bob"]);
    assert_eq!(office.lan.to_string(), "192.168.1.0/24");
    let owners: Vec<_> = snapshot
        .devices()
        .into_iter()
        .map(|device| (device.peer.id, device.person, device.office))
        .collect();
    let some = |text: &str| Some(text.to_owned());
    assert_eq!(
        owners,
        [
            ("laptop-ann".to_owned(), some("ann"), None),
            ("laptop-bob".to_owned(), some("bob"), None),
            ("box".to_owned(), None, some("n1")),
        ]
    );
}

#[tokio::test]
async fn a_person_who_leaves_loses_devices_keys_and_offices() {
    let server = Arc::new(Server {
        answers: workspace(),
        ..Server::default()
    });
    control(&server)
        .workspace("wsp")
        .remove_person("ann")
        .await
        .expect("removed");
    let changes = changes(&server);
    let calls: Vec<&str> = changes.iter().map(|(call, _)| call.as_str()).collect();
    assert_eq!(
        calls,
        [
            "DELETE setup-keys/k-ann",
            "DELETE peers/laptop-ann",
            "PUT policies/p1",
            "DELETE groups/g-ann",
        ]
    );
    assert_eq!(changes[2].1["rules"][0]["sources"], json!(["g-bob"]));
}

#[tokio::test]
async fn an_office_nobody_may_reach_has_no_policy() {
    let server = Arc::new(Server {
        answers: workspace(),
        ..Server::default()
    });
    control(&server)
        .workspace("wsp")
        .update_office("n1", None, Some(&[]))
        .await
        .expect("updated");
    assert_eq!(
        changes(&server),
        [("DELETE policies/p1".to_owned(), Value::Null)]
    );
}

#[tokio::test]
async fn a_second_office_with_the_same_addresses_gets_a_second_range_of_its_own() {
    let server = Arc::new(Server {
        answers: workspace(),
        ..Server::default()
    });
    let _ = control(&server)
        .workspace("wsp")
        .create_office(NewOffice {
            name: "Warehouse",
            lan: Lan::parse("192.168.1.0/24").expect("a range"),
            people: &["ann".to_owned()],
        })
        .await
        .expect("made");
    let ranges: Vec<_> = changes(&server)
        .into_iter()
        .filter(|(call, _)| call.ends_with("/resources"))
        .map(|(_, body)| body["address"].clone())
        .collect();
    assert_eq!(ranges, [json!("192.168.1.0/24"), json!("10.208.1.0/24")]);
}

#[tokio::test]
async fn an_office_that_fails_halfway_is_taken_back() {
    let mut answers = workspace();
    answers.push((
        "POST networks/made/routers",
        500,
        json!({ "message": "no" }),
    ));
    let server = Arc::new(Server {
        answers,
        ..Server::default()
    });
    let made = control(&server)
        .workspace("wsp")
        .create_office(NewOffice {
            name: "Warehouse",
            lan: Lan::parse("192.168.9.0/24").expect("a range"),
            people: &[],
        })
        .await;
    assert!(matches!(made, Err(VpnError::Failed(why)) if why.contains("500")));
    assert!(
        changes(&server)
            .iter()
            .any(|(call, _)| call == "DELETE networks/made")
    );
}
