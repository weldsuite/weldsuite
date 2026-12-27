//! Domain forwarding from end to end on the real schema: the routes write
//! the DNS records, ask for the certificates and the redirect service
//! answers, against a DNS host, a resolver and a Kubernetes API held in
//! memory ([`World`]).
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The rows are on their own names, cleaned at
//! the test's start and end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_custom_domains::{
    CertManagerHosts, ClusterSettings, KubeToken, Profile, Routes, Target,
};
use weldsuite_db::{
    Keyring, MasterDb, PgPool, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces,
    master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_host::{ForwardEdge, HostState, forward_edge_router, sweep_forwards};
use weldsuite_kit::RequestEnv;
use weldsuite_notifications::Notifier;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

const WORKSPACE: &str = "ws_host_forwards";
const ORG: &str = "org_host_forwards";
const USER: &str = "user_host_forwards";
const DOMAIN: &str = "dom_host_forwards";
const APEX: &str = "old.forwardtest";
const WWW: &str = "www.old.forwardtest";
const IPV4: &str = "203.0.113.10";
const IPV6: &str = "2001:db8::10";

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// The third parties: the zone at the DNS host by (relative name, type), a
/// resolver that answers from it, and the cluster's objects by path.
#[derive(Default)]
struct World {
    zone: Mutex<BTreeMap<(String, String), Vec<String>>>,
    /// The DNS host refuses new records of this type.
    refuses: Mutex<Option<&'static str>>,
    objects: Mutex<BTreeMap<String, Value>>,
}

impl World {
    fn set(&self, name: &str, kind: &str, values: &[&str]) {
        self.zone.lock().expect("lock").insert(
            (name.to_owned(), kind.to_owned()),
            values.iter().map(|value| (*value).to_owned()).collect(),
        );
    }

    fn values(&self, name: &str, kind: &str) -> Vec<String> {
        let key = (name.to_owned(), kind.to_owned());
        let zone = self.zone.lock().expect("lock");
        zone.get(&key).cloned().unwrap_or_default()
    }

    fn objects(&self, plural: &str) -> Vec<Value> {
        let objects = self.objects.lock().expect("lock");
        objects
            .iter()
            .filter(|(path, _)| path.contains(plural))
            .map(|(_, object)| object.clone())
            .collect()
    }

    /// cert-manager issued every certificate.
    fn issue(&self) {
        for (path, object) in self.objects.lock().expect("lock").iter_mut() {
            if path.contains("/certificates/") {
                object["status"] = json!({ "conditions": [{ "type": "Ready", "status": "True" }] });
            }
        }
    }

    fn dns_host(&self, request: &HttpRequest, path: &str) -> (u16, Value) {
        let body: Value = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_slice(body).ok())
            .unwrap_or_default();
        let path = path.split('?').next().unwrap_or_default();
        let parts: Vec<String> = path
            .trim_matches('/')
            .split('/')
            .map(|part| part.replace("%40", "@"))
            .collect();
        let mut zone = self.zone.lock().expect("lock");
        let set = |zone: &BTreeMap<(String, String), Vec<String>>, name: &str, kind: &str| {
            zone.get(&(name.to_owned(), kind.to_owned()))
                .filter(|values| !values.is_empty())
                .map(|values| {
                    let records: Vec<Value> = values
                        .iter()
                        .map(|value| json!({ "value": value }))
                        .collect();
                    json!({ "name": name, "type": kind, "ttl": 300, "records": records })
                })
        };
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        match parts.as_slice() {
            ["zones", _] => (
                200,
                json!({ "zone": { "name": APEX, "labels": { "weldhost/workspace": WORKSPACE } } }),
            ),
            ["zones", _, "rrsets"] => {
                let sets: Vec<Value> = zone
                    .keys()
                    .filter_map(|(name, kind)| set(&zone, name, kind))
                    .collect();
                (200, json!({ "rrsets": sets }))
            }
            ["zones", _, "rrsets", name, kind] => set(&zone, name, kind).map_or_else(
                || {
                    (
                        404,
                        json!({ "error": { "code": "not_found", "message": "gone" } }),
                    )
                },
                |rrset| (200, json!({ "rrset": rrset })),
            ),
            ["zones", _, "rrsets", name, kind, "actions", action] => {
                let refused = *action == "add_records"
                    && self
                        .refuses
                        .lock()
                        .expect("lock")
                        .is_some_and(|no| no == *kind);
                if refused {
                    let error = json!({ "code": "invalid_input", "message": "The zone is full" });
                    return (422, json!({ "error": error }));
                }
                let values = zone
                    .entry(((*name).to_owned(), (*kind).to_owned()))
                    .or_default();
                for record in body["records"].as_array().into_iter().flatten() {
                    let value = record["value"].as_str().unwrap_or_default().to_owned();
                    values.retain(|held| *held != value);
                    if *action == "add_records" {
                        values.push(value);
                    }
                }
                (201, json!({ "action": { "id": 1, "status": "success" } }))
            }
            _ => (500, json!({ "error": { "message": path } })),
        }
    }

    /// The A records of the asked name, as the zone holds them.
    fn resolver(&self, url: &str) -> (u16, Value) {
        let (name, _) = weldsuite_doh::read_question(url).expect("a DNS question");
        let name = name.trim_end_matches('.');
        let relative = match name.strip_suffix(APEX) {
            Some("") => "@",
            Some(label) => label.trim_end_matches('.'),
            None => return (200, json!({ "Status": 3 })),
        };
        let answers: Vec<Value> = self
            .values(relative, "A")
            .iter()
            .map(|ip| json!({ "name": name, "type": 1, "TTL": 60, "data": ip }))
            .collect();
        (200, json!({ "Status": 0, "Answer": answers }))
    }

    fn cluster(&self, request: &HttpRequest) -> (u16, Value) {
        let mut objects = self.objects.lock().expect("lock");
        let missing = (404, json!({ "message": "not found" }));
        match request.method.as_str() {
            "GET" => objects
                .get(&request.url)
                .map_or(missing, |object| (200, object.clone())),
            "POST" => {
                let object: Value =
                    serde_json::from_slice(request.body.as_deref().unwrap_or_default())
                        .expect("a manifest");
                let name = object["metadata"]["name"].as_str().expect("a name");
                objects.insert(format!("{}/{name}", request.url), object.clone());
                (201, object)
            }
            _ => objects
                .remove(&request.url)
                .map_or(missing, |_| (200, json!({}))),
        }
    }
}

/// One [`World`] behind every outbound client.
struct Net(Arc<World>);

impl DynOutboundHttp for Net {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let (status, body) = if request.url.starts_with("https://kube.test/") {
            self.0.cluster(&request)
        } else if request.url.starts_with("https://resolver.test/") {
            self.0.resolver(&request.url)
        } else if let Some(path) = request.url.strip_prefix("https://api.hetzner.cloud/v1") {
            self.0.dns_host(&request, path)
        } else {
            panic!("an unexpected request to {}", request.url);
        };
        Box::pin(async move { Ok(HttpResponse::new(status, body.to_string().into_bytes())) })
    }
}

fn net(world: &Arc<World>) -> OutboundHttp {
    OutboundHttp(Arc::new(Net(Arc::clone(world))))
}

fn hosts(world: &Arc<World>) -> Arc<CertManagerHosts> {
    Arc::new(CertManagerHosts::new(
        ClusterSettings {
            api_url: "https://kube.test".to_owned(),
            namespace: "weldsuite".to_owned(),
            token: KubeToken::Static("token".to_owned()),
            service: "weldsuite".to_owned(),
            service_port: "forward".to_owned(),
            ingress_class: Some("traefik".to_owned()),
            issuer: "letsencrypt".to_owned(),
            issuer_kind: "ClusterIssuer".to_owned(),
            dns_resolver: "https://resolver.test/dns-query".to_owned(),
        },
        Profile {
            owner: "WeldHost",
            component: "domain-forward",
            annotation: "weldsuite.org/forward-hostname",
            name_prefix: "weldforward",
            chart_switch: "config.host.forwarding.enabled",
            routes: Routes::Everything { service_port: None },
        },
        Target {
            host: "app.install.test".to_owned(),
            refused: vec!["install.test".to_owned()],
            apex_addresses: vec![IPV4.to_owned(), IPV6.to_owned()],
        },
        net(world),
        net(world),
    ))
}

struct Databases {
    master: PgPool,
    tenant: PgPool,
    tenant_url: String,
}

fn databases() -> Option<Databases> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant_url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some(Databases {
        master: master_pool(&master, 2).expect("master pool"),
        tenant: master_pool(&tenant_url, 2).expect("tenant pool"),
        tenant_url,
    })
}

async fn clean(db: &Databases) {
    sqlx::raw_sql(
        "delete from domain_forwards where workspace_id = 'ws_host_forwards';
         delete from workspaces where id = 'ws_host_forwards';",
    )
    .execute(&db.master)
    .await
    .expect("clean master");
    sqlx::raw_sql(
        "delete from dns_records where zone_id = 'dnz_host_forwards';
         delete from dns_zones where id = 'dnz_host_forwards';
         delete from domains where id = 'dom_host_forwards';",
    )
    .execute(&db.tenant)
    .await
    .expect("clean tenant");
}

async fn seed(db: &Databases) {
    clean(db).await;
    sqlx::query(
        "insert into workspaces (id, clerk_org_id, name, slug, database_url)
         values ($1, $2, 'Forwards', 'host-forwards-test', $3)",
    )
    .bind(WORKSPACE)
    .bind(ORG)
    .bind(&db.tenant_url)
    .execute(&db.master)
    .await
    .expect("seed the workspace");
    sqlx::raw_sql(
        "insert into domains (id, name, tld, full_domain, status, registrar)
         values ('dom_host_forwards', 'old', 'forwardtest', 'old.forwardtest', 'active', 'external');
         insert into dns_zones (id, domain_id, name, status, provider, external_zone_id)
         values ('dnz_host_forwards', 'dom_host_forwards', 'old.forwardtest', 'active', 'hetzner', '42');",
    )
    .execute(&db.tenant)
    .await
    .expect("seed the domain");
}

/// `/api` for a member who may do everything with DNS, or on an install
/// without forwarding.
fn app(db: &Databases, world: &Arc<World>, forwarding: Option<Arc<CertManagerHosts>>) -> Router {
    let state = HostState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        http: None,
        tenants: None,
        billing: None,
        notifier: Notifier::default(),
        certificates: None,
        forwarding,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["read", "create", "update", "delete"]
            .map(|action| format!("dns:{action}"))
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let env = RequestEnv(Arc::new(HashMap::from([(
        "HETZNER_DNS_API_TOKEN".to_owned(),
        "token".to_owned(),
    )])));
    let (master, tenant, http) = (db.master.clone(), db.tenant.clone(), net(world));
    Router::new()
        .nest("/api", weldsuite_host::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_host_forwards".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: tenant.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                extensions.insert(env.clone());
                extensions.insert(MasterDb(master.clone()));
                extensions.insert(http.clone());
                next.run(request)
            },
        ))
}

/// The redirect service, as a server just started has it.
fn edge(db: &Databases) -> Router {
    forward_edge_router(ForwardEdge {
        master: db.master.clone(),
        workspaces: Arc::new(Workspaces::new(
            db.master.clone(),
            Keyring::default(),
            WorkspaceConfig::default(),
        )),
        cache: None,
    })
}

async fn call(app: &Router, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// A visit to a host: the status and where it is sent.
async fn visit(edge: &Router, host: &str, path: &str) -> (u16, String) {
    let request = Request::builder()
        .uri(path)
        .header(header::HOST, host)
        .body(Body::empty())
        .expect("request");
    let response = edge.clone().oneshot(request).await.expect("response");
    let to = response
        .headers()
        .get(header::LOCATION)
        .map(|to| to.to_str().expect("text").to_owned())
        .unwrap_or_default();
    (response.status().as_u16(), to)
}

/// One scenario: a domain with a website is forwarded, changed and freed.
#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one scenario, read from top to bottom"
)]
async fn a_domain_with_and_without_www_is_forwarded() {
    let Some(db) = databases() else {
        eprintln!("test databases not set; skipping");
        return;
    };
    seed(&db).await;
    let world = Arc::new(World::default());
    // The old website and the mail, which is left alone.
    world.set("@", "A", &["198.51.100.7"]);
    world.set("www", "CNAME", &["old.forwardtest."]);
    world.set("@", "MX", &["10 mx.example.test."]);
    let cert = hosts(&world);
    let app = app(&db, &world, Some(Arc::clone(&cert)));
    let wanted = |target: &str, replace: bool| {
        json!({
            "domainId": DOMAIN, "hostname": APEX, "includeWww": true, "targetUrl": target,
            "statusCode": 301, "keepPath": true, "replaceRecords": replace,
        })
    };

    // The website's records are in the way: named, and nothing changes.
    let new = "https://new.example.test";
    let add = "/api/domain-forwards";
    let (status, body) = call(&app, "POST", add, Some(wanted(new, false))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "DNS_RECORDS_IN_THE_WAY", "{body}");
    let records = body["error"]["details"]["records"].as_array();
    assert_eq!(records.map(Vec::len), Some(2), "{body}");
    assert_eq!(world.values("@", "A"), ["198.51.100.7"]);

    // The DNS host refuses half way: the website's records are put back.
    *world.refuses.lock().expect("lock") = Some("AAAA");
    let (status, body) = call(&app, "POST", add, Some(wanted(new, true))).await;
    assert!(
        status.is_client_error() || status.is_server_error(),
        "{body}"
    );
    assert_eq!(world.values("@", "A"), ["198.51.100.7"]);
    assert_eq!(world.values("www", "CNAME"), ["old.forwardtest."]);
    *world.refuses.lock().expect("lock") = None;

    // Itself, and another's name, are no targets and hosts.
    let (status, body) = call(
        &app,
        "POST",
        add,
        Some(wanted("https://www.old.forwardtest/x", true)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"]["code"], "FORWARD_LOOP", "{body}");
    let mut other = wanted(new, true);
    other["hostname"] = json!("bold.forwardtest");
    let (status, body) = call(&app, "POST", add, Some(other)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"]["code"], "HOST_OUTSIDE_DOMAIN", "{body}");

    // Replaced: both names point here, the mail stays, and each gets a
    // certificate and a route to the redirect service.
    let (status, body) = call(&app, "POST", add, Some(wanted(new, true))).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let forward = body["data"].clone();
    let id = forward["id"].as_str().expect("an id").to_owned();
    assert_eq!(forward["status"], "pending", "{body}");
    assert_eq!(forward["hosts"][0]["hostname"], APEX, "{body}");
    assert_eq!(forward["hosts"][1]["hostname"], WWW, "{body}");
    for host in [&forward["hosts"][0], &forward["hosts"][1]] {
        assert_eq!(host["dnsReady"], true, "{body}");
        assert_eq!(host["sslStatus"], "issuing", "{body}");
    }
    for name in ["@", "www"] {
        assert_eq!(world.values(name, "A"), [IPV4]);
        assert_eq!(world.values(name, "AAAA"), [IPV6]);
    }
    assert_eq!(world.values("www", "CNAME"), [] as [&str; 0]);
    assert_eq!(world.values("@", "MX"), ["10 mx.example.test."]);
    assert_eq!(world.objects("/certificates/").len(), 2);
    let routes = world.objects("/ingresses/");
    assert_eq!(routes.len(), 2);
    let backend = &routes[0]["spec"]["rules"][0]["http"]["paths"][0]["backend"]["service"];
    assert_eq!(backend["port"]["name"], "forward");

    // The names are taken now.
    let (status, body) = call(&app, "POST", add, Some(wanted(new, true))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "HOST_TAKEN", "{body}");

    // The certificates are issued: the sweep notices.
    world.issue();
    let checked = sweep_forwards(&db.master, &cert, None)
        .await
        .expect("a sweep");
    assert!(checked >= 2);
    let list = format!("{add}?domainId={DOMAIN}");
    let (_, body) = call(&app, "GET", &list, None).await;
    assert_eq!(body["data"][0]["status"], "active", "{body}");

    // Visitors are sent on, with their path and query.
    let service = edge(&db);
    for host in [APEX, WWW, "OLD.forwardtest:443"] {
        assert_eq!(
            visit(&service, host, "/shop/item?id=3").await,
            (301, "https://new.example.test/shop/item?id=3".to_owned()),
            "{host}"
        );
    }
    assert_eq!(visit(&service, "other.forwardtest", "/").await.0, 404);

    // Another target, temporary, without the path.
    let change = json!({ "targetUrl": "https://sale.example.test/now", "statusCode": 302, "keepPath": false });
    let path = format!("{add}/{id}");
    let (status, body) = call(&app, "PATCH", &path, Some(change)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        visit(&service, WWW, "/shop").await,
        (302, "https://sale.example.test/now".to_owned())
    );

    // A suspended workspace forwards nothing.
    sqlx::query("update workspaces set is_active = false where id = $1")
        .bind(WORKSPACE)
        .execute(&db.master)
        .await
        .expect("suspend");
    assert_eq!(visit(&edge(&db), WWW, "/").await.0, 404);

    // Removed: the records, certificates and routes go, the mail stays.
    let (status, body) = call(&app, "DELETE", &path, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    for name in ["@", "www"] {
        assert_eq!(world.values(name, "A"), [] as [&str; 0]);
        assert_eq!(world.values(name, "AAAA"), [] as [&str; 0]);
    }
    assert_eq!(world.values("@", "MX"), ["10 mx.example.test."]);
    assert_eq!(world.objects("/"), [] as [Value; 0]);
    let (_, body) = call(&app, "GET", &list, None).await;
    assert_eq!(body["data"], json!([]), "{body}");
    clean(&db).await;
}

/// Without the redirect service the platform is told, and nothing is added.
#[tokio::test]
async fn an_install_without_forwarding_says_so() {
    let Some(db) = databases() else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let app = app(&db, &Arc::new(World::default()), None);
    let (status, body) = call(&app, "GET", "/api/domain-forwards/config", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["available"], false, "{body}");
    let path = format!("/api/domain-forwards?domainId={DOMAIN}");
    let (status, body) = call(&app, "GET", &path, None).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(body["error"]["code"], "FEATURE_UNAVAILABLE", "{body}");
}
