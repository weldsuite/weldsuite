//! The client against recorded answers: the token, the limiter's neighbours
//! (401 and 429), JSON:API reading and the bodies the typed calls send.

use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use super::*;

/// Records the requests and answers each with the next canned response.
struct Recorded {
    requests: Mutex<Vec<HttpRequest>>,
    answers: Mutex<Vec<Result<HttpResponse, PortError>>>,
}

impl DynOutboundHttp for Recorded {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        self.requests.lock().expect("lock").push(request);
        let answer = self.answers.lock().expect("lock").remove(0);
        Box::pin(std::future::ready(answer))
    }
}

fn settings() -> Settings {
    Settings {
        api_key: "key-1".to_owned(),
        api_url: "https://api.test/v3".to_owned(),
        auth_url: "https://auth.test/token".to_owned(),
        callback_secret: "secret".to_owned(),
        callback_base_url: "https://app.test".to_owned(),
        inbound_trunk_id: "trunk-1".to_owned(),
        capacity_group_id: None,
    }
}

fn client(answers: Vec<Result<HttpResponse, PortError>>) -> (Arc<Recorded>, Didww) {
    let recorded = Arc::new(Recorded {
        requests: Mutex::default(),
        answers: Mutex::new(answers),
    });
    let http = OutboundHttp(Arc::clone(&recorded) as Arc<dyn DynOutboundHttp>);
    (recorded, Didww::new(settings(), http))
}

#[allow(clippy::unnecessary_wraps, reason = "the fake's answers are Results")]
fn answer(status: u16, body: &Value) -> Result<HttpResponse, PortError> {
    Ok(HttpResponse::new(status, body.to_string().into_bytes()))
}

fn token(value: &str) -> Result<HttpResponse, PortError> {
    answer(
        200,
        &json!({ "access_token": value, "token_type": "Bearer", "expires_in": 3600 }),
    )
}

fn header<'a>(request: &'a HttpRequest, name: &str) -> Option<&'a str> {
    request
        .headers
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn body_of(request: &HttpRequest) -> Value {
    serde_json::from_slice(request.body.as_deref().expect("body")).expect("json")
}

#[test]
fn settings_need_the_key_the_secret_the_origin_and_the_trunk() {
    let env = |missing: &'static str| {
        move |name: &str| {
            if name == missing {
                return None;
            }
            match name {
                "DIDWW_API_KEY" => Some("k".to_owned()),
                "DIDWW_CALLBACK_SECRET" => Some("s".to_owned()),
                "DIDWW_CALLBACK_BASE_URL" => Some("https://api.weldsuite.eu/".to_owned()),
                "DIDWW_INBOUND_TRUNK_ID" => Some("t".to_owned()),
                _ => None,
            }
        }
    };
    let settings = Settings::from_lookup(&env("")).expect("configured");
    assert_eq!(settings.api_url, DEFAULT_API_URL);
    assert_eq!(settings.auth_url, DEFAULT_AUTH_URL);
    assert_eq!(settings.capacity_group_id, None, "optional");
    assert_eq!(
        settings.callback_url(),
        "https://api.weldsuite.eu/public/webhooks/didww"
    );
    for missing in [
        "DIDWW_API_KEY",
        "DIDWW_CALLBACK_SECRET",
        "DIDWW_CALLBACK_BASE_URL",
        "DIDWW_INBOUND_TRUNK_ID",
    ] {
        assert!(Settings::from_lookup(&env(missing)).is_none(), "{missing}");
    }
}

#[tokio::test]
async fn mints_one_token_and_reuses_it() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            200,
            &json!({ "data": [{ "id": "c1", "type": "countries", "attributes": { "iso": "NL", "name": "Netherlands" } }] }),
        ),
        answer(
            200,
            &json!({ "data": { "id": "o1", "type": "orders", "attributes": { "status": "pending" } } }),
        ),
    ]);
    let country = didww.country("nl").await.expect("country").expect("found");
    assert_eq!(country.id, "c1");
    didww.get_order("o1").await.expect("order");
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests.len(), 3, "one token, two calls");
    let mint = &requests[0];
    assert_eq!(mint.url, "https://auth.test/token");
    assert_eq!(header(mint, "api-key"), Some("key-1"));
    let minted = body_of(mint);
    assert_eq!(minted["aud"], json!(["api.didww.com"]));
    assert_eq!(minted["api_version"], API_VERSION);
    assert_eq!(minted["expires_in"], 3600);
    for call in &requests[1..] {
        assert_eq!(header(call, "authorization"), Some("Bearer t1"));
        assert_eq!(header(call, "accept"), Some("application/vnd.api+json"));
    }
    assert!(
        requests[1]
            .url
            .starts_with("https://api.test/v3/countries?filter%5Biso%5D=NL")
    );
}

#[tokio::test]
async fn a_401_mints_a_new_token_and_retries_once() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            401,
            &json!({ "errors": [{ "title": "Unauthorized", "detail": "invalid_token", "code": "401", "status": "401" }] }),
        ),
        token("t2"),
        answer(
            200,
            &json!({ "data": { "id": "o1", "type": "orders", "attributes": { "status": "completed", "amount": "5.0" } } }),
        ),
    ]);
    let order = didww.get_order("o1").await.expect("order after the retry");
    assert_eq!(order.status, OrderStatus::Completed);
    assert_eq!(order.amount.as_deref(), Some("5.0"));
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(header(&requests[1], "authorization"), Some("Bearer t1"));
    assert_eq!(header(&requests[3], "authorization"), Some("Bearer t2"));
}

#[tokio::test]
async fn a_second_401_is_the_answer() {
    let refusal = json!({ "errors": [{ "title": "Unauthorized", "detail": "invalid_token", "code": "401", "status": "401" }] });
    let (_, didww) = client(vec![
        token("t1"),
        answer(401, &refusal),
        token("t2"),
        answer(401, &refusal),
    ]);
    let error = didww.get_order("o1").await.expect_err("refused");
    assert!(error.is_status(401), "{error}");
}

#[tokio::test]
async fn a_429_waits_and_tries_again() {
    let mut limited = HttpResponse::new(429, b"{}".to_vec());
    limited
        .headers
        .push(("retry-after".to_owned(), "0".to_owned()));
    let (recorded, didww) = client(vec![
        token("t1"),
        Ok(limited),
        answer(
            200,
            &json!({ "data": { "id": "o1", "type": "orders", "attributes": { "status": "pending" } } }),
        ),
    ]);
    let order = didww.get_order("o1").await.expect("order");
    assert_eq!(order.status, OrderStatus::Pending);
    assert_eq!(recorded.requests.lock().expect("lock").len(), 3);
}

#[tokio::test]
async fn the_token_service_refusing_is_an_error() {
    let (_, didww) = client(vec![answer(
        401,
        &json!({ "error": "invalid_client", "error_description": "unknown key" }),
    )]);
    let error = didww.get_order("o1").await.expect_err("no token");
    assert!(matches!(error, DidwwError::BadResponse(_)), "{error}");
    assert!(error.to_string().contains("unknown key"));
}

#[tokio::test]
async fn did_groups_carry_their_skus_and_requirement() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            200,
            &json!({
                "data": [{
                    "id": "g1", "type": "did_groups",
                    "attributes": { "prefix": "20", "area_name": "Amsterdam", "number_type": "local", "features": ["voice_in", "emergency"], "is_metered": false, "service_restrictions": null },
                    "meta": { "needs_registration": true, "available_dids_enabled": true, "is_available": true },
                    "relationships": {
                        "city": { "data": { "type": "cities", "id": "city1" } },
                        "address_requirement": { "data": { "type": "address_requirements", "id": "req1" } },
                        "stock_keeping_units": { "data": [{ "type": "stock_keeping_units", "id": "sku1" }] }
                    }
                }, {
                    "id": "g2", "type": "did_groups",
                    "attributes": { "prefix": "10", "area_name": "Rotterdam", "number_type": "local", "features": ["voice_in"] },
                    "meta": { "needs_registration": false },
                    "relationships": { "address_requirement": { "data": null }, "stock_keeping_units": { "data": [] } }
                }],
                "included": [
                    { "id": "sku1", "type": "stock_keeping_units", "attributes": { "setup_price": "0.5", "monthly_price": "1.25", "channels_included_count": 2 } }
                ],
                "links": {}
            }),
        ),
    ]);
    let groups = didww
        .did_groups("c1", "local", Some("city1"))
        .await
        .expect("groups");
    assert_eq!(groups.len(), 2);
    let first = &groups[0];
    assert!(first.needs_registration && first.available_dids_enabled);
    assert_eq!(first.requirement_id.as_deref(), Some("req1"));
    assert_eq!(first.city_id.as_deref(), Some("city1"));
    assert_eq!(first.skus[0].monthly_price, "1.25");
    assert_eq!(first.skus[0].setup_price, "0.5");
    assert_eq!(first.skus[0].channels_included, 2);
    assert_eq!(first.features, ["voice_in", "emergency"]);
    assert_eq!(groups[1].requirement_id, None);
    assert_eq!(groups[1].skus.len(), 0);
    let url = recorded.requests.lock().expect("lock")[1].url.clone();
    for part in [
        "filter%5Bcountry.id%5D=c1",
        "filter%5Bnumber_type%5D=local",
        "filter%5Bcity.id%5D=city1",
        "include=stock_keeping_units%2Caddress_requirement",
    ] {
        assert!(url.contains(part), "{part} in {url}");
    }
}

#[tokio::test]
async fn one_group_is_read_with_its_offers() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            200,
            &json!({
                "data": {
                    "id": "g1", "type": "did_groups",
                    "attributes": { "prefix": "20", "area_name": "Amsterdam", "number_type": "local", "features": ["voice_in"] },
                    "meta": { "needs_registration": true },
                    "relationships": {
                        "country": { "data": { "type": "countries", "id": "c1" } },
                        "address_requirement": { "data": { "type": "address_requirements", "id": "req1" } },
                        "stock_keeping_units": { "data": [{ "type": "stock_keeping_units", "id": "sku1" }] }
                    }
                },
                "included": [
                    { "id": "sku1", "type": "stock_keeping_units", "attributes": { "setup_price": "0", "monthly_price": "1.00" } },
                    { "id": "c1", "type": "countries", "attributes": { "iso": "NL", "name": "Netherlands" } }
                ]
            }),
        ),
    ]);
    let group = didww.did_group("g1").await.expect("group");
    assert_eq!(group.requirement_id.as_deref(), Some("req1"));
    assert_eq!(group.skus[0].id, "sku1");
    assert_eq!(group.country_iso.as_deref(), Some("NL"));
    let url = recorded.requests.lock().expect("lock")[1].url.clone();
    assert!(
        url.contains("/did_groups/g1?include=stock_keeping_units%2Caddress_requirement%2Ccountry")
    );
}

#[tokio::test]
async fn follows_the_next_link_of_a_page() {
    let page = |id: &str, next: Option<&str>| {
        answer(
            200,
            &json!({
                "data": [{ "id": id, "type": "cities", "attributes": { "name": id } }],
                "links": next.map_or(json!({}), |n| json!({ "next": n })),
            }),
        )
    };
    let (recorded, didww) = client(vec![
        token("t1"),
        page("a", Some("https://api.test/v3/cities?page%5Bnumber%5D=2")),
        page("b", None),
    ]);
    let cities = didww.cities("c1").await.expect("cities");
    assert_eq!(
        cities.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
        ["a", "b"]
    );
    let second_page = recorded.requests.lock().expect("lock")[2].url.clone();
    assert_eq!(second_page, "https://api.test/v3/cities?page%5Bnumber%5D=2");
    // Kept: a second look asks DIDWW nothing.
    didww.cities("c1").await.expect("cached");
    assert_eq!(recorded.requests.lock().expect("lock").len(), 3);
}

#[tokio::test]
async fn a_422_of_the_dry_run_lists_what_is_missing() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            422,
            &json!({ "errors": [
                { "title": "Following mandatory fields are not filled in (Contact Email)", "detail": "Following mandatory fields are not filled in (Contact Email)", "code": "100", "status": "422", "source": { "pointer": "/data/relationships/identity" } },
                { "title": "1 Identity Proof(s) required", "detail": "1 Identity Proof(s) (Passport) required", "code": "100", "status": "422" }
            ] }),
        ),
        answer(
            201,
            &json!({ "data": { "id": "v1", "type": "address_requirement_validations" } }),
        ),
    ]);
    let validation = didww
        .validate("req1", Some("i1"), Some("a1"))
        .await
        .expect("answered");
    let Validation::Problems(problems) = validation else {
        panic!("expected problems");
    };
    assert_eq!(problems.len(), 2);
    assert_eq!(problems[0].field.as_deref(), Some("identity"));
    assert_eq!(problems[1].field, None);
    assert_eq!(
        problems[1].message,
        "1 Identity Proof(s) (Passport) required"
    );
    let sent = body_of(&recorded.requests.lock().expect("lock")[1]);
    assert_eq!(sent["data"]["type"], "address_requirement_validations");
    assert_eq!(
        sent["data"]["relationships"]["address_requirement"]["data"]["id"],
        "req1"
    );
    assert_eq!(sent["data"]["relationships"]["address"]["data"]["id"], "a1");
    assert_eq!(
        didww.validate("req1", None, Some("a1")).await.expect("ok"),
        Validation::Ok
    );
}

#[tokio::test]
async fn an_order_is_not_back_ordered_and_names_its_callback() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            201,
            &json!({ "data": { "id": "o1", "type": "orders", "attributes": {
                "reference": "FZH-1", "status": "pending", "amount": "1.75", "external_reference_id": "ws_1:vpn_1",
                "items": [{ "type": "did_order_items", "attributes": { "qty": 1, "nrc": "0.5", "mrc": "1.25" } }]
            } } }),
        ),
    ]);
    let order = didww
        .order(&NewOrder {
            sku_id: "sku1".to_owned(),
            pick: Pick::Reservation("res1".to_owned()),
            external_reference_id: "ws_1:vpn_1".to_owned(),
            callback_url: "https://app.test/public/webhooks/didww".to_owned(),
        })
        .await
        .expect("order");
    assert_eq!(order.items[0].mrc.as_deref(), Some("1.25"));
    assert_eq!(order.reference.as_deref(), Some("FZH-1"));
    let request = recorded.requests.lock().expect("lock")[1].clone();
    assert_eq!(request.url, "https://api.test/v3/orders");
    assert_eq!(
        header(&request, "content-type"),
        Some("application/vnd.api+json")
    );
    let sent = body_of(&request);
    let attributes = &sent["data"]["attributes"];
    assert_eq!(attributes["allow_back_ordering"], false);
    assert_eq!(attributes["callback_method"], "post");
    assert_eq!(attributes["external_reference_id"], "ws_1:vpn_1");
    let item = &attributes["items"][0];
    assert_eq!(item["type"], "did_order_items");
    assert_eq!(item["attributes"]["sku_id"], "sku1");
    assert_eq!(item["attributes"]["did_reservation_id"], "res1");
    assert!(item["attributes"].get("qty").is_none());
}

#[tokio::test]
async fn insufficient_balance_is_a_400_with_the_amounts() {
    let (_, didww) = client(vec![
        token("t1"),
        answer(
            400,
            &json!({ "errors": [{ "title": "Insufficient balance", "detail": "Insufficient balance", "code": "400", "status": "400", "meta": { "available_balance": "1.5", "total_cost": "5.67" } }] }),
        ),
    ]);
    let error = didww
        .order(&NewOrder {
            sku_id: "sku1".to_owned(),
            pick: Pick::Any,
            external_reference_id: "x".to_owned(),
            callback_url: "https://app.test/cb".to_owned(),
        })
        .await
        .expect_err("refused");
    assert!(error.is_status(400));
    assert_eq!(error.problems()[0].message, "Insufficient balance");
    assert!(error.is_account_problem());
}

#[test]
fn only_the_account_s_own_refusals_are_account_problems() {
    let refusal = |status: u16, title: &str| DidwwError::Api {
        status,
        errors: vec![ApiErrorItem {
            title: title.to_owned(),
            detail: title.to_owned(),
            code: status.to_string(),
            pointer: None,
        }],
    };
    assert!(refusal(401, "Unauthorized").is_account_problem());
    assert!(refusal(403, "Forbidden").is_account_problem());
    assert!(refusal(400, "insufficient balance").is_account_problem());
    assert!(!refusal(422, "DID is not available").is_account_problem());
    assert!(!refusal(404, "Not found").is_account_problem());
    assert!(!DidwwError::BadResponse("no data".to_owned()).is_account_problem());
}

#[tokio::test]
async fn a_requirement_reads_its_documents_and_proof_types() {
    let (_, didww) = client(vec![
        token("t1"),
        answer(
            200,
            &json!({
                "data": { "id": "req1", "type": "address_requirements",
                    "attributes": {
                        "number_type": "local", "identity_type": "any", "personal_area_level": "country", "business_area_level": null,
                        "address_area_level": "city", "personal_mandatory_fields": ["birth_date", "id_number"], "business_mandatory_fields": [],
                        "personal_proof_qty": 1, "business_proof_qty": 0, "address_proof_qty": 1, "service_description_required": true, "restriction_message": "Residents only"
                    },
                    "relationships": {
                        "country": { "data": { "type": "countries", "id": "c1" } },
                        "personal_permanent_document": { "data": { "type": "supporting_document_templates", "id": "tpl1" } },
                        "business_permanent_document": { "data": null },
                        "personal_onetime_document": { "data": null },
                        "business_onetime_document": { "data": null },
                        "personal_proof_types": { "data": [{ "type": "proof_types", "id": "pt1" }] },
                        "business_proof_types": { "data": [] },
                        "address_proof_types": { "data": [{ "type": "proof_types", "id": "pt2" }] }
                    } },
                "included": [
                    { "id": "c1", "type": "countries", "attributes": { "iso": "DE", "name": "Germany" } },
                    { "id": "tpl1", "type": "supporting_document_templates", "attributes": { "name": "Germany Registration Form", "url": "https://didww.test/form.pdf", "permanent": true } },
                    { "id": "pt1", "type": "proof_types", "attributes": { "name": "Passport" } },
                    { "id": "pt2", "type": "proof_types", "attributes": { "name": "Utility Bill" } }
                ]
            }),
        ),
    ]);
    let r = didww.requirement("req1").await.expect("requirement");
    assert_eq!(r.country_code.as_deref(), Some("DE"));
    assert_eq!(r.address_area_level, "city");
    assert_eq!(r.personal_area_level.as_deref(), Some("country"));
    assert_eq!(r.business_area_level, None);
    assert_eq!(r.personal_mandatory_fields, ["birth_date", "id_number"]);
    assert_eq!(
        r.personal_proof_types,
        [NamedType {
            id: "pt1".to_owned(),
            name: "Passport".to_owned()
        }]
    );
    assert_eq!(r.address_proof_types[0].name, "Utility Bill");
    let form = r.personal_supporting_document.expect("a form");
    assert_eq!(
        (form.template_id.as_str(), form.name.as_str()),
        ("tpl1", "Germany Registration Form")
    );
    assert!(r.business_supporting_document.is_none() && r.personal_onetime_document.is_none());
    assert!(r.service_description_required);
    assert_eq!(r.restriction_message.as_deref(), Some("Residents only"));
}

#[test]
fn the_fingerprint_is_the_sha1_of_each_keys_der() {
    let pem =
        |body: &str| format!("-----BEGIN PUBLIC KEY-----\n{body}\n-----END PUBLIC KEY-----\n");
    assert_eq!(
        fingerprint(&[pem("AAEC"), pem("AwQF")]).expect("fingerprint"),
        "0c7a623fd2bbc05b06423be359e4021d36e721ad:::ad8e639582695a67f4f86f5db120b68d9859de3c"
    );
    assert!(fingerprint(&[pem("AAEC")]).is_err());
    assert!(fingerprint(&[pem("AAEC"), pem("***")]).is_err());
}

#[tokio::test]
async fn public_keys_need_no_token() {
    let (recorded, didww) = client(vec![answer(
        200,
        &json!({ "data": [
            { "id": "k1", "type": "public_keys", "attributes": { "key": "-----BEGIN PUBLIC KEY-----\nAAEC\n-----END PUBLIC KEY-----\n" } },
            { "id": "k2", "type": "public_keys", "attributes": { "key": "-----BEGIN PUBLIC KEY-----\nAwQF\n-----END PUBLIC KEY-----\n" } }
        ] }),
    )]);
    let keys = didww.public_keys().await.expect("keys");
    assert_eq!(
        keys.iter().map(|k| k.id.as_str()).collect::<Vec<_>>(),
        ["k1", "k2"]
    );
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests.len(), 1, "no token was minted");
    assert!(header(&requests[0], "authorization").is_none());
}

#[tokio::test]
async fn an_encrypted_file_goes_up_as_multipart_with_its_fingerprint() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            201,
            &json!({ "data": { "id": "f1", "type": "encrypted_files", "attributes": { "expires_at": "2026-12-07T10:00:00.000Z" } } }),
        ),
    ]);
    let file = didww
        .upload_encrypted_file("My passport (1).pdf", b"\x00\x01cipher", "aa:::bb")
        .await
        .expect("uploaded");
    assert_eq!(file.id, "f1");
    let request = recorded.requests.lock().expect("lock")[1].clone();
    let content_type = header(&request, "content-type")
        .expect("content type")
        .to_owned();
    let boundary = content_type
        .strip_prefix("multipart/form-data; boundary=")
        .expect("multipart");
    let body = String::from_utf8_lossy(request.body.as_deref().expect("body")).into_owned();
    assert!(body.starts_with(&format!("--{boundary}\r\n")));
    assert!(body.contains("name=\"encrypted_files[file]\"; filename=\"My_passport__1_.pdf.enc\""));
    assert!(body.contains("Content-Type: application/octet-stream\r\n\r\n\u{0}\u{1}cipher\r\n"));
    assert!(body.contains("name=\"encrypted_files[encryption_fingerprint]\"\r\n\r\naa:::bb\r\n"));
    assert!(body.ends_with(&format!("--{boundary}--\r\n")));
}

#[tokio::test]
async fn an_address_verification_names_the_dids_and_the_callback() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(
            201,
            &json!({ "data": { "id": "av1", "type": "address_verifications", "attributes": { "status": "pending", "reject_reasons": null } } }),
        ),
    ]);
    let verification = didww
        .create_address_verification(&NewVerification {
            address_id: "a1".to_owned(),
            did_ids: vec!["d1".to_owned()],
            onetime_file_ids: vec!["f1".to_owned()],
            service_description: Some("Support line".to_owned()),
            external_reference_id: "ws_1:vpn_1".to_owned(),
            callback_url: "https://app.test/public/webhooks/didww".to_owned(),
        })
        .await
        .expect("verification");
    assert_eq!(verification.status, "pending");
    assert_eq!(verification.reject_reasons.len(), 0);
    let sent = body_of(&recorded.requests.lock().expect("lock")[1]);
    assert_eq!(sent["data"]["attributes"]["callback_method"], "post");
    assert_eq!(
        sent["data"]["attributes"]["service_description"],
        "Support line"
    );
    assert_eq!(sent["data"]["relationships"]["address"]["data"]["id"], "a1");
    assert_eq!(sent["data"]["relationships"]["dids"]["data"][0]["id"], "d1");
    assert_eq!(
        sent["data"]["relationships"]["onetime_files"]["data"][0]["type"],
        "encrypted_files"
    );
}

#[tokio::test]
async fn a_number_joins_a_capacity_group() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(200, &json!({ "data": { "id": "d1", "type": "dids" } })),
    ]);
    didww
        .add_did_to_capacity_group("d1", "group-1")
        .await
        .expect("added");
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests[1].url, "https://api.test/v3/dids/d1");
    assert_eq!(
        body_of(&requests[1]),
        json!({ "data": {
            "id": "d1",
            "type": "dids",
            "relationships": { "shared_capacity_group": {
                "data": { "id": "group-1", "type": "shared_capacity_groups" },
            } },
        } })
    );
}

#[tokio::test]
async fn a_did_is_routed_to_the_trunk_and_released_by_terminating() {
    let (recorded, didww) = client(vec![
        token("t1"),
        answer(200, &json!({ "data": { "id": "d1", "type": "dids" } })),
        answer(200, &json!({ "data": { "id": "d1", "type": "dids" } })),
    ]);
    didww
        .route_did_to_trunk("d1", "trunk-1")
        .await
        .expect("routed");
    didww.terminate_did("d1").await.expect("terminated");
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests[1].method, "PATCH");
    assert_eq!(
        body_of(&requests[1])["data"]["relationships"]["voice_in_trunk"]["data"]["id"],
        "trunk-1"
    );
    assert_eq!(
        body_of(&requests[2])["data"]["attributes"]["terminated"],
        true
    );
}

#[tokio::test]
async fn ids_never_reach_a_path_unchecked() {
    let (recorded, didww) = client(vec![]);
    let error = didww.get_order("../balance").await.expect_err("refused");
    assert!(matches!(error, DidwwError::BadResponse(_)));
    assert!(recorded.requests.lock().expect("lock").is_empty());
}

fn sms_settings(name: &str) -> Option<String> {
    match name {
        "DIDWW_SMS_SENDER" => Some("WeldSuite".to_owned()),
        "DIDWW_SMS_USERNAME" => Some("trunk".to_owned()),
        "DIDWW_SMS_PASSWORD" => Some(["pass", "word"].concat()),
        _ => None,
    }
}

#[test]
fn text_messages_are_off_without_a_sender_and_refuse_half_a_login() {
    use crate::sms::SmsSettings;
    assert_eq!(SmsSettings::from_lookup(&|_| None), Ok(None));
    assert!(matches!(
        SmsSettings::from_lookup(&sms_settings),
        Ok(Some(_))
    ));
    for without in ["DIDWW_SMS_USERNAME", "DIDWW_SMS_PASSWORD"] {
        let half = |name: &str| (name != without).then(|| sms_settings(name)).flatten();
        assert!(SmsSettings::from_lookup(&half).is_err(), "{without}");
    }
    let long = |name: &str| match name {
        "DIDWW_SMS_SENDER" => Some("WeldSuite Codes".to_owned()),
        name => sms_settings(name),
    };
    assert!(SmsSettings::from_lookup(&long).is_err());
}

#[tokio::test]
async fn a_text_message_goes_over_the_trunk_once() {
    use crate::sms::{SmsError, SmsSettings, SmsTrunk};
    let recorded = Arc::new(Recorded {
        requests: Mutex::default(),
        answers: Mutex::new(vec![answer(201, &json!({})), answer(429, &json!({}))]),
    });
    let trunk = SmsTrunk::new(
        SmsSettings::from_lookup(&sms_settings)
            .expect("valid")
            .expect("on"),
        OutboundHttp(Arc::clone(&recorded) as Arc<dyn DynOutboundHttp>),
    );
    trunk.send("31612345678", "hello").await.expect("taken on");
    assert!(matches!(
        trunk.send("31612345678", "hello").await,
        Err(SmsError::Refused(429))
    ));

    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests.len(), 2, "never sent again by itself");
    assert_eq!(
        requests[0].url,
        "https://eu.sms-out.didww.com/outbound_messages"
    );
    assert_eq!(
        header(&requests[0], "authorization"),
        Some("Basic dHJ1bms6cGFzc3dvcmQ=")
    );
    let body: Value =
        serde_json::from_slice(requests[0].body.as_deref().expect("body")).expect("JSON");
    assert_eq!(
        body["data"]["attributes"],
        json!({ "destination": "31612345678", "source": "WeldSuite", "content": "hello" })
    );
}
