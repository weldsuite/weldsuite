//! `/v1`'s DNS records against the real tenant schema and a fake Hetzner:
//! every write goes to the DNS host, then the zone's rows are re-synced from
//! it, so what `/v1` answers is what the DNS host serves (ADR HOST-003).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The tenant database is shared with other crates' tests, so every row here
//! has an `_hv1_` id and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{
    Keyring, PgPool, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use crate::{ExternalApiState, MailBindings};

const WORKSPACE: &str = "ws_hv1";

const CLEANUP: &str = "
    delete from dns_records where zone_id like 'zone\\_hv1\\_%';
    delete from reach_domains where id like 'rd\\_hv1\\_%';
    delete from dns_zones where id like 'zone\\_hv1\\_%';
    delete from domains where id like 'dom\\_hv1\\_%';
";

/// Two domains with a zone at the DNS host, and one connected to WeldReach.
const SEED: &str = "
    insert into domains (id, name, tld, full_domain) values
        ('dom_hv1_a', 'hv1', 'example', 'hv1.example'),
        ('dom_hv1_b', 'hv1b', 'example', 'hv1b.example'),
        ('dom_hv1_r', 'hv1r', 'example', 'hv1r.example');
    insert into dns_zones (id, domain_id, name, provider, external_zone_id) values
        ('zone_hv1_a', 'dom_hv1_a', 'hv1.example', 'hetzner', 'hv1.example'),
        ('zone_hv1_b', 'dom_hv1_b', 'hv1b.example', 'hetzner', 'hv1b.example'),
        ('zone_hv1_r', 'dom_hv1_r', 'hv1r.example', 'hetzner', 'hv1r.example');
    insert into reach_domains (id, host_domain_id, name) values
        ('rd_hv1_r', 'dom_hv1_r', 'hv1r.example');
";

const RECORDS: &str = "/domains/dom_hv1_a/zones/zone_hv1_a/records";

#[tokio::test]
async fn v1_dns_records_write_through_to_the_dns_host() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let hetzner = FakeHetzner::default();
    hetzner.put("hv1.example", "www", "A", &["192.0.2.1"]);
    let app = app(&db, &hetzner);

    // The first list syncs the zone from the DNS host.
    let (status, body) = call(&app, "GET", RECORDS, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(values(&body), ["192.0.2.1"]);

    // A record is created at the DNS host, and answered as its row.
    let api = json!({ "type": "A", "name": "api", "value": "192.0.2.2", "ttl": 600 });
    let (status, body) = call(&app, "POST", RECORDS, Some(&api)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["value"], "192.0.2.2");
    let id = body["data"]["id"].as_str().expect("an id").to_owned();
    assert_eq!(hetzner.values("hv1.example", "api", "A"), ["192.0.2.2"]);
    // Again: the record that is there.
    let (status, body) = call(&app, "POST", RECORDS, Some(&api)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], id.as_str());

    // An update replaces it at the DNS host; the row keeps its id.
    let record = format!("{RECORDS}/{id}");
    let changed = json!({ "type": "A", "name": "api", "value": "192.0.2.3" });
    let (status, body) = call(&app, "PATCH", &record, Some(&changed)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], id.as_str());
    assert_eq!(body["data"]["value"], "192.0.2.3");
    assert_eq!(hetzner.values("hv1.example", "api", "A"), ["192.0.2.3"]);
    let (status, body) = call(&app, "GET", &record, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["value"], "192.0.2.3");

    // A record is reached through its own domain and zone only.
    for elsewhere in [
        format!("/domains/dom_hv1_b/zones/zone_hv1_a/records/{id}"),
        format!("/domains/dom_hv1_b/zones/zone_hv1_b/records/{id}"),
    ] {
        let (status, body) = call(&app, "GET", &elsewhere, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{elsewhere}: {body}");
        let (status, body) = call(&app, "DELETE", &elsewhere, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{elsewhere}: {body}");
    }

    // A locked record is neither changed nor deleted.
    let locked = weldsuite_host_domain::sync::add_user_lock(None, "Pinned by ops");
    sqlx::query("update dns_records set metadata = $1 where id = $2")
        .bind(&locked)
        .bind(&id)
        .execute(&db)
        .await
        .expect("lock");
    for (method, body) in [("PATCH", Some(&api)), ("DELETE", None)] {
        let (status, answer) = call(&app, method, &record, body).await;
        assert_eq!(status, StatusCode::LOCKED, "{method}: {answer}");
        assert_eq!(answer["error"]["code"], "RECORD_LOCKED");
        assert_eq!(answer["error"]["message"], "Pinned by ops");
    }
    assert_eq!(hetzner.values("hv1.example", "api", "A"), ["192.0.2.3"]);
    sqlx::query("update dns_records set metadata = null where id = $1")
        .bind(&id)
        .execute(&db)
        .await
        .expect("unlock");

    // A delete removes it at the DNS host, and its row with the re-sync.
    let (status, body) = call(&app, "DELETE", &record, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        hetzner.values("hv1.example", "api", "A"),
        Vec::<String>::new()
    );
    let (status, body) = call(&app, "GET", &record, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // A record joins the ones of its name and type with their TTL: the DNS
    // host refuses any other.
    hetzner.put("hv1.example", "@", "TXT", &["\"v=spf1 -all\""]);
    hetzner.set_ttl("hv1.example", "@", "TXT", 300);
    let txt = json!({ "type": "TXT", "name": "@", "value": "verification=1", "ttl": 3600 });
    let (status, body) = call(&app, "POST", RECORDS, Some(&txt)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["ttl"], 300);

    // A value that doesn't fit its type never reaches the DNS host.
    let misfit = json!({ "type": "A", "name": "smtp", "value": "SMTP.GOOGLE.COM" });
    let (status, body) = call(&app, "POST", RECORDS, Some(&misfit)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "INVALID_DNS_RECORD");
    assert_eq!(body["error"]["details"]["field"], "value");

    // The DNS host's refusal, in its words.
    let refused = json!({ "type": "A", "name": "bad", "value": "192.0.2.66" });
    let (status, body) = call(&app, "POST", RECORDS, Some(&refused)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "HETZNER_DNS_ERROR");
    assert_eq!(body["error"]["message"], "invalid record value");

    // WeldReach's mail records of a connected domain are left alone.
    let dmarc = json!({ "type": "TXT", "name": "_dmarc", "value": "v=DMARC1; p=none" });
    let reach = "/domains/dom_hv1_r/zones/zone_hv1_r/records";
    let (status, body) = call(&app, "POST", reach, Some(&dmarc)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "DNS_RECORD_MANAGED_BY_WELDREACH");
    assert_eq!(
        hetzner.values("hv1r.example", "_dmarc", "TXT"),
        Vec::<String>::new()
    );

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

/// The values of a list's records.
fn values(body: &Value) -> Vec<String> {
    body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|row| row["value"].as_str().map(str::to_owned))
        .collect()
}

/// Hetzner's Cloud DNS API, kept in memory: zones labelled with
/// [`WORKSPACE`], their record sets by name and type. A record value of
/// `192.0.2.66` is refused.
#[derive(Clone, Default)]
struct FakeHetzner {
    sets: Arc<Mutex<Sets>>,
}

/// Record sets by zone, name and type: their TTL and values.
type Sets = BTreeMap<(String, String, String), (u64, Vec<String>)>;

impl FakeHetzner {
    fn put(&self, zone: &str, name: &str, kind: &str, values: &[&str]) {
        self.sets.lock().expect("sets").insert(
            (zone.to_owned(), name.to_owned(), kind.to_owned()),
            (3600, values.iter().map(|v| (*v).to_owned()).collect()),
        );
    }

    fn set_ttl(&self, zone: &str, name: &str, kind: &str, ttl: u64) {
        let key = (zone.to_owned(), name.to_owned(), kind.to_owned());
        if let Some(set) = self.sets.lock().expect("sets").get_mut(&key) {
            set.0 = ttl;
        }
    }

    fn values(&self, zone: &str, name: &str, kind: &str) -> Vec<String> {
        self.sets
            .lock()
            .expect("sets")
            .get(&(zone.to_owned(), name.to_owned(), kind.to_owned()))
            .map(|(_, values)| values.clone())
            .unwrap_or_default()
    }

    fn rrset(name: &str, kind: &str, ttl: u64, values: &[String]) -> Value {
        let records: Vec<Value> = values
            .iter()
            .map(|value| json!({ "value": value, "comment": null }))
            .collect();
        json!({ "name": name, "type": kind, "ttl": ttl, "records": records })
    }

    fn answer(&self, request: &HttpRequest) -> (u16, Value) {
        let done = json!({ "action": { "id": 1, "status": "success" } });
        let missing = (
            404,
            json!({ "error": { "code": "not_found", "message": "not found" } }),
        );
        let path = request
            .url
            .strip_prefix("https://api.hetzner.cloud/v1/zones/")
            .unwrap_or_default();
        let path = path.split('?').next().unwrap_or_default();
        let parts: Vec<String> = path.split('/').map(decode).collect();
        let body: Value = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_slice(body).ok())
            .unwrap_or(Value::Null);
        let mut sets = self.sets.lock().expect("sets");
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        match (request.method.as_str(), parts.as_slice()) {
            ("GET", [zone]) => (
                200,
                json!({ "zone": { "id": 1, "name": zone, "status": "ok",
                    "labels": { "weldhost/workspace": WORKSPACE } } }),
            ),
            ("GET", [zone, "rrsets"]) => {
                let rrsets: Vec<Value> = sets
                    .iter()
                    .filter(|((z, _, _), _)| z == zone)
                    .map(|((_, name, kind), (ttl, values))| Self::rrset(name, kind, *ttl, values))
                    .collect();
                (
                    200,
                    json!({ "rrsets": rrsets, "meta": { "pagination": { "next_page": null } } }),
                )
            }
            ("GET", [zone, "rrsets", name, kind]) => sets
                .get(&((*zone).to_owned(), (*name).to_owned(), (*kind).to_owned()))
                .map_or(missing, |(ttl, values)| {
                    (
                        200,
                        json!({ "rrset": Self::rrset(name, kind, *ttl, values) }),
                    )
                }),
            ("POST", [zone, "rrsets", name, kind, "actions", action]) => {
                let key = ((*zone).to_owned(), (*name).to_owned(), (*kind).to_owned());
                let given: Vec<String> = body["records"]
                    .as_array()
                    .map(|records| {
                        records
                            .iter()
                            .filter_map(|r| r["value"].as_str().map(str::to_owned))
                            .collect()
                    })
                    .unwrap_or_default();
                if given.iter().any(|value| value == "192.0.2.66") {
                    return (
                        422,
                        json!({ "error": { "code": "invalid_input", "message": "invalid record value" } }),
                    );
                }
                let ttl = body["ttl"].as_u64().unwrap_or(3600);
                match *action {
                    "add_records" => {
                        let set = sets.entry(key).or_insert((ttl, Vec::new()));
                        if set.0 != ttl {
                            let message = format!("({name}, {kind}) has differing record TTLs");
                            return (
                                422,
                                json!({ "error": { "code": "invalid_input", "message": message } }),
                            );
                        }
                        set.1.extend(given);
                    }
                    "set_records" => {
                        let set = sets.entry(key).or_insert((ttl, Vec::new()));
                        set.1 = given;
                    }
                    "remove_records" => {
                        if let Some(set) = sets.get_mut(&key) {
                            set.1.retain(|value| !given.contains(value));
                            if set.1.is_empty() {
                                sets.remove(&key);
                            }
                        }
                    }
                    "change_ttl" => {
                        if let Some(set) = sets.get_mut(&key) {
                            set.0 = ttl;
                        }
                    }
                    _ => return missing,
                }
                (201, done)
            }
            _ => missing,
        }
    }
}

impl DynOutboundHttp for FakeHetzner {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let (status, body) = self.answer(&request);
        Box::pin(std::future::ready(Ok(HttpResponse::new(
            status,
            body.to_string().into_bytes(),
        ))))
    }
}

/// A path segment without its percent-encoding.
fn decode(segment: &str) -> String {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(byte) = segment
                .get(i + 1..i + 3)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
        {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// WeldHost's `/v1` routes behind a workspace key with the `domains`
/// scopes, the DNS host configured and faked.
fn app(db: &PgPool, hetzner: &FakeHetzner) -> Router {
    let env: HashMap<String, String> =
        HashMap::from([("HETZNER_DNS_API_TOKEN".to_owned(), "test".to_owned())]);
    let state = ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: db.clone(),
        workspaces: Arc::new(Workspaces::new(
            db.clone(),
            Keyring { v1: None, v2: None },
            WorkspaceConfig::default(),
        )),
        cache: None,
        env: Arc::new(env),
        public_files: None,
        files: None,
        realtime: None,
        assignment: None,
        mail: MailBindings::default(),
        panel: None,
        record_chats: None,
        agent_bridge: None,
        collab: None,
        http: Some(OutboundHttp(Arc::new(hetzner.clone()))),
    };
    let db = db.clone();
    super::routes(Router::new())
        .with_state(state)
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let session = serde_json::from_value::<crate::session::ApiSession>(json!({
                        "keyId": "key_hv1",
                        "keyType": "workspace",
                        "workspaceId": WORKSPACE,
                        "scopes": ["domains:read", "domains:write"],
                    }))
                    .expect("a session");
                    request.extensions_mut().insert(session);
                    request.extensions_mut().insert(Tenant {
                        workspace_id: WORKSPACE.to_owned(),
                        clerk_org_id: None,
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: Option<&Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
