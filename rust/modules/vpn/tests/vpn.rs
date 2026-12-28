//! WeldVPN over `/api/vpn` against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`) and a control server in
//! memory: how a device and a gateway join, who sees and changes what, and
//! what happens to someone who leaves.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Each test has users of its own, removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
use aws_lc_rs::rsa::{KeyPair, KeySize};
use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use base64::Engine as _;
use http::{Extensions, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{
    PERSONAL_APPLICATION_NAME, Tenant, TenantPermissionQueries, WorkspaceRestrictions,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, MemoryCache, OutboundHttp, PortError,
};
use weldsuite_vpn::{VpnState, public_router, router};
use weldsuite_vpn_control::{Issuer, Settings, VpnControl};

/// The control server's API for one workspace, in memory.
#[derive(Default)]
struct ControlServer {
    collections: Mutex<BTreeMap<String, Vec<Value>>>,
    made: Mutex<u32>,
    down: Mutex<bool>,
}

impl ControlServer {
    fn id(&self) -> String {
        let mut made = self.made.lock().expect("the lock");
        *made += 1;
        format!("c{made}")
    }

    /// Groups by id, as the server writes them inside other things.
    fn groups(collections: &BTreeMap<String, Vec<Value>>, ids: &Value) -> Value {
        let ids: Vec<&Value> = ids.as_array().into_iter().flatten().collect();
        collections
            .get("groups")
            .into_iter()
            .flatten()
            .filter(|group| ids.contains(&&group["id"]))
            .cloned()
            .collect()
    }

    fn answer(&self, request: &HttpRequest) -> HttpResponse {
        let path = request.url.split("/api/").nth(1).unwrap_or_default();
        let body: Value = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_slice(body).ok())
            .unwrap_or_default();
        let mut collections = self.collections.lock().expect("the lock");
        let (collection, id) = match path.rsplit_once('/') {
            // A network's ranges and gateways, a collection of their own.
            Some((_, "resources" | "routers")) | None => (path, None),
            Some((collection, id)) => (collection, Some(id)),
        };
        let ok = |value: &Value| HttpResponse::new(200, value.to_string().into_bytes());
        let mut written = body;
        if collection == "policies" && written["rules"].is_array() {
            for side in ["sources", "destinations"] {
                written["rules"][0][side] = Self::groups(&collections, &written["rules"][0][side]);
            }
        }
        match (request.method.as_str(), id) {
            ("GET", _) => ok(&json!(collections.get(collection))),
            ("POST", _) => {
                written["id"] = json!(self.id());
                if collection == "setup-keys" {
                    written["key"] = json!(format!("key-{}", self.id()));
                }
                collections
                    .entry(collection.to_owned())
                    .or_default()
                    .push(written.clone());
                ok(&written)
            }
            (method, Some(id)) => {
                let items = collections.entry(collection.to_owned()).or_default();
                let Some(at) = items.iter().position(|item| item["id"] == id) else {
                    return HttpResponse::new(404, b"{}".to_vec());
                };
                if method == "DELETE" {
                    items.remove(at);
                    return ok(&json!({}));
                }
                written["id"] = json!(id);
                items[at] = written.clone();
                ok(&written)
            }
            _ => HttpResponse::new(405, Vec::new()),
        }
    }

    /// A device joins with a key, which is then used up. Its id.
    fn join(&self, key: &str, name: &str) -> String {
        let mut collections = self.collections.lock().expect("the lock");
        let keys = collections.entry("setup-keys".to_owned()).or_default();
        let at = keys
            .iter()
            .position(|known| known["key"] == key)
            .expect("the key is good");
        let groups = Self::groups(
            &collections,
            &collections["setup-keys"][at]["auto_groups"].clone(),
        );
        collections
            .get_mut("setup-keys")
            .expect("the keys")
            .remove(at);
        let id = self.id();
        collections
            .entry("peers".to_owned())
            .or_default()
            .push(json!({
                "id": id, "name": name, "ip": "100.64.0.9", "connected": true,
                "os": "Linux", "last_seen": "2026-12-28T10:00:00Z", "groups": groups,
            }));
        id
    }
}

impl DynOutboundHttp for ControlServer {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let down = *self.down.lock().expect("the lock");
        let answer = if down {
            HttpResponse::new(502, b"no".to_vec())
        } else {
            self.answer(&request)
        };
        Box::pin(std::future::ready(Ok(answer)))
    }
}

/// A company of its own: admin Ann, members Kim and Sam, guest Vic.
struct Company {
    app: Router,
    db: PgPool,
    server: Arc<ControlServer>,
    tag: &'static str,
}

impl Company {
    async fn start(tag: &'static str) -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        let options: PgConnectOptions = url.parse().expect("tenant URL");
        let db = PgPoolOptions::new()
            .max_connections(3)
            .connect_lazy_with(options.application_name(PERSONAL_APPLICATION_NAME));
        let server = Arc::new(ControlServer::default());
        let company = Self {
            app: app(&db, &server, tag),
            db,
            server,
            tag,
        };
        company.clean().await;
        for (name, role) in [
            ("ann", "ADMIN"),
            ("kim", "MEMBER"),
            ("sam", "MEMBER"),
            ("vic", "VIEWER"),
        ] {
            sqlx::query(
                "insert into workspace_members (id, user_id, role, permissions, member_type, status)
                 values ($1, $2, $3, '[]', 'INTERNAL', 'ACTIVE')",
            )
            .bind(format!("wm_{tag}_{name}"))
            .bind(company.user(name))
            .bind(role)
            .execute(&company.db)
            .await
            .expect("member");
        }
        Some(company)
    }

    fn user(&self, name: &str) -> String {
        format!("u_{}_{name}", self.tag)
    }

    async fn clean(&self) {
        sqlx::query("delete from workspace_members where user_id like $1")
            .bind(format!("u\\_{}\\_%", self.tag))
            .execute(&self.db)
            .await
            .expect("cleanup");
    }

    /// `user` is empty for a program that isn't signed in.
    async fn send(
        &self,
        user: &str,
        method: &str,
        path: &str,
        body: &Value,
    ) -> (StatusCode, Value) {
        let user = match user {
            "" => String::new(),
            name => self.user(name),
        };
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/vpn{path}"))
            .header("x-user", user)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .expect("request");
        let response = self.app.clone().oneshot(request).await.expect("infallible");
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

    /// The data of a request that must work.
    async fn ok(&self, user: &str, method: &str, path: &str, body: Value) -> Value {
        let (status, answer) = self.send(user, method, path, &body).await;
        assert!(
            status.is_success(),
            "{user} {method} {path}: {status} {answer}"
        );
        answer["data"].clone()
    }

    async fn status(&self, user: &str, method: &str, path: &str, body: Value) -> StatusCode {
        self.send(user, method, path, &body).await.0
    }

    /// An office of Ann's that `people` may reach; its id.
    async fn office(&self, name: &str, addresses: &str, people: &[&str]) -> String {
        let people: Vec<String> = people.iter().map(|name| self.user(name)).collect();
        let body = json!({ "name": name, "addresses": addresses, "people": people });
        let office = self.ok("ann", "POST", "/offices", body).await;
        office["id"].as_str().expect("an id").to_owned()
    }

    /// The program on a computer asks to join; its two codes.
    async fn ask(&self, name: &str) -> (String, String) {
        let asked = self
            .ok("", "POST", "/enrol/device", json!({ "name": name }))
            .await;
        let code = |key: &str| asked[key].as_str().expect("a code").to_owned();
        (code("deviceCode"), code("userCode"))
    }

    async fn collect(&self, device_code: &str) -> (StatusCode, Value) {
        let body = json!({ "deviceCode": device_code });
        let (status, answer) = self.send("", "POST", "/enrol/token", &body).await;
        (status, answer["data"].clone())
    }

    /// `user` adds a computer; its id.
    async fn device(&self, user: &str, name: &str) -> String {
        let (device, code) = self.ask(name).await;
        let approve = format!("/enrolments/{code}/approve");
        self.ok(user, "POST", &approve, Value::Null).await;
        let (_, admitted) = self.collect(&device).await;
        let key = admitted["setupKey"].as_str().expect("a key");
        self.server.join(key, name)
    }
}

fn control(server: &Arc<ControlServer>) -> VpnControl {
    let key = KeyPair::generate(KeySize::Rsa2048).expect("a key");
    let der = AsDer::<Pkcs8V1Der<'_>>::as_der(&key).expect("PKCS#8");
    let body = base64::engine::general_purpose::STANDARD.encode(der.as_ref());
    let pem = format!("-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----\n");
    let settings = Settings {
        api_url: "http://weldvpn".to_owned(),
        public_url: "https://vpn.example.test".to_owned(),
        issuer: Issuer::new(&pem, "weldsuite".to_owned()).expect("the key imports"),
    };
    let http: Arc<dyn DynOutboundHttp> = server.clone();
    VpnControl::new(settings, OutboundHttp(http))
}

fn app(db: &PgPool, server: &Arc<ControlServer>, tag: &'static str) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions: &Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let state = VpnState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        control: control(server),
        cache: Arc::new(MemoryCache::default()),
        app_url: "https://app.example.test".to_owned(),
    };
    let db = db.clone();
    let signed_in = Router::new()
        .nest("/api/vpn", router(state.clone(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let user = request
                        .headers()
                        .get("x-user")
                        .and_then(|value| value.to_str().ok())
                        .unwrap_or_default()
                        .to_owned();
                    request.extensions_mut().insert(AuthContext {
                        user_id: user,
                        org_id: None,
                        session_id: String::new(),
                        factor_verification_age: None,
                    });
                    request.extensions_mut().insert(Tenant {
                        workspace_id: format!("ws_{tag}"),
                        clerk_org_id: Some(format!("org_{tag}")),
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ));
    signed_in.nest("/api/vpn", public_router(state))
}

#[tokio::test]
async fn a_computer_joins_once_its_owner_confirms_it() {
    let Some(company) = Company::start("vpn_join").await else {
        return;
    };
    let (device, code) = company.ask("Kim's laptop").await;
    let (_, waiting) = company.collect(&device).await;
    assert_eq!(waiting["status"], "pending");

    // Typed without the dash, in lower case.
    let typed = code.replace('-', "").to_lowercase();
    let shown = company
        .ok("kim", "GET", &format!("/enrolments/{typed}"), Value::Null)
        .await;
    assert_eq!(shown, json!({ "name": "Kim's laptop" }));
    let approve = format!("/enrolments/{code}/approve");
    assert_eq!(
        company.status("vic", "POST", &approve, Value::Null).await,
        StatusCode::FORBIDDEN,
        "a guest connects nothing"
    );
    company.ok("kim", "POST", &approve, Value::Null).await;
    assert_eq!(
        company.status("sam", "POST", &approve, Value::Null).await,
        StatusCode::NOT_FOUND,
        "a confirmed code is used up"
    );

    let (_, admitted) = company.collect(&device).await;
    assert_eq!(admitted["status"], "complete");
    assert_eq!(admitted["serverUrl"], "https://vpn.example.test");
    assert_eq!(admitted["office"], Value::Null);
    assert_eq!(
        company.collect(&device).await.0,
        StatusCode::BAD_REQUEST,
        "the key is handed over once"
    );

    let key = admitted["setupKey"].as_str().expect("a key");
    let id = company.server.join(key, "Kim's laptop");
    let mine = company.ok("kim", "GET", "/mine", Value::Null).await;
    assert_eq!(mine["devices"][0]["id"], json!(id));
    let sams = company.ok("sam", "GET", "/mine", Value::Null).await;
    assert_eq!(sams["devices"], json!([]));
    let remove = format!("/mine/devices/{id}");
    assert_eq!(
        company.status("sam", "DELETE", &remove, Value::Null).await,
        StatusCode::NOT_FOUND,
        "someone else's"
    );
    assert_eq!(
        company.status("kim", "DELETE", &remove, Value::Null).await,
        StatusCode::NO_CONTENT
    );
    let mine = company.ok("kim", "GET", "/mine", Value::Null).await;
    assert_eq!(mine["devices"], json!([]));
    company.clean().await;
}

#[tokio::test]
async fn an_office_is_only_there_for_the_people_it_was_opened_to() {
    let Some(company) = Company::start("vpn_office").await else {
        return;
    };
    let id = company
        .office("Head office", "192.168.1.0/24", &["kim", "nobody"])
        .await;
    let (device, code) = company.ask("office-box").await;
    let gateways = format!("/offices/{id}/gateways");
    assert_eq!(
        company
            .status("kim", "POST", &gateways, json!({ "code": code }))
            .await,
        StatusCode::FORBIDDEN,
        "a member adds no gateway"
    );
    company
        .ok("ann", "POST", &gateways, json!({ "code": code }))
        .await;
    let (_, admitted) = company.collect(&device).await;
    assert_eq!(
        admitted["office"],
        json!({
            "name": "Head office",
            "addresses": "192.168.1.0/24",
            "secondAddresses": "10.208.0.0/24",
        })
    );
    let key = admitted["setupKey"].as_str().expect("a key");
    let gateway = company.server.join(key, "office-box");

    let kims = company.ok("kim", "GET", "/mine", Value::Null).await;
    assert_eq!(
        kims["offices"],
        json!([{
            "id": id, "name": "Head office", "addresses": "192.168.1.0/24",
            "secondAddresses": "10.208.0.0/24", "direct": true, "online": true,
        }])
    );
    let sams = company.ok("sam", "GET", "/mine", Value::Null).await;
    assert_eq!(sams["offices"], json!([]));

    let offices = company.ok("ann", "GET", "/offices", Value::Null).await;
    assert_eq!(
        offices[0]["people"],
        json!([company.user("kim")]),
        "no strangers"
    );
    assert_eq!(offices[0]["gateways"][0]["id"], json!(gateway));
    for (method, path) in [
        ("GET", "/offices".to_owned()),
        ("PATCH", format!("/offices/{id}")),
        ("DELETE", format!("/offices/{id}")),
        ("GET", "/devices".to_owned()),
        ("DELETE", format!("/devices/{gateway}")),
    ] {
        assert_eq!(
            company.status("kim", method, &path, json!({})).await,
            StatusCode::FORBIDDEN,
            "{method} {path}"
        );
    }

    // Sam instead of Kim.
    let body = json!({ "name": "HQ", "people": [company.user("sam")] });
    let office = company
        .ok("ann", "PATCH", &format!("/offices/{id}"), body)
        .await;
    assert_eq!(office["name"], "HQ");
    assert_eq!(office["addresses"], "192.168.1.0/24");
    let kims = company.ok("kim", "GET", "/mine", Value::Null).await;
    assert_eq!(kims["offices"], json!([]));

    company
        .status("ann", "DELETE", &format!("/offices/{id}"), Value::Null)
        .await;
    let sams = company.ok("sam", "GET", "/mine", Value::Null).await;
    assert_eq!(sams["offices"], json!([]));
    let devices = company.ok("ann", "GET", "/devices", Value::Null).await;
    assert_eq!(devices, json!([]), "its gateway went with it");
    company.clean().await;
}

#[tokio::test]
async fn an_office_needs_a_sensible_address_range() {
    let Some(company) = Company::start("vpn_range").await else {
        return;
    };
    for addresses in ["0.0.0.0/0", "8.8.8.0/24", "192.168.1.1", ""] {
        let body = json!({ "name": "Office", "addresses": addresses });
        assert_eq!(
            company.status("ann", "POST", "/offices", body).await,
            StatusCode::BAD_REQUEST,
            "{addresses:?}"
        );
    }
    company.clean().await;
}

#[tokio::test]
async fn someone_who_left_is_off_the_network_when_the_offices_are_read() {
    let Some(company) = Company::start("vpn_left").await else {
        return;
    };
    company
        .office("Head office", "192.168.1.0/24", &["kim", "sam"])
        .await;
    company.device("kim", "Kim's laptop").await;
    company.device("sam", "Sam's laptop").await;
    sqlx::query("update workspace_members set deleted_at = now() where user_id = $1")
        .bind(company.user("kim"))
        .execute(&company.db)
        .await
        .expect("Kim left");

    let offices = company.ok("ann", "GET", "/offices", Value::Null).await;
    assert_eq!(offices[0]["people"], json!([company.user("sam")]));
    let devices = company.ok("ann", "GET", "/devices", Value::Null).await;
    let names: Vec<&Value> = devices
        .as_array()
        .into_iter()
        .flatten()
        .map(|device| &device["name"])
        .collect();
    assert_eq!(names, ["Sam's laptop"]);
    company.clean().await;
}

#[tokio::test]
async fn a_control_server_that_is_down_is_a_503() {
    let Some(company) = Company::start("vpn_down").await else {
        return;
    };
    *company.server.down.lock().expect("the lock") = true;
    let (status, answer) = company.send("kim", "GET", "/mine", &Value::Null).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(!answer.to_string().contains("502"), "{answer}");
    company.clean().await;
}

#[tokio::test]
async fn the_published_keys_are_public_and_bare() {
    let Some(company) = Company::start("vpn_keys").await else {
        return;
    };
    let (status, keys) = company.send("", "GET", "/jwks.json", &Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(keys["keys"][0]["kty"], "RSA");
    assert!(keys["keys"][0].get("d").is_none());
    company.clean().await;
}
