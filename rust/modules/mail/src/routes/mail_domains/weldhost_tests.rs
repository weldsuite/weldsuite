//! A mail domain's records written into its WeldHost zone (ADR MAIL-019),
//! through the mail router: the real master and tenant schemas, a Hetzner
//! Cloud DNS kept in memory, and a resolver that answers from it.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise each test returns early. The databases are shared, so every
//! test has a domain of its own (`<name>.wdns.test`), cleaned before and
//! after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::domains::{DomainRecordsConfig, ManualDomains};
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_mail_domain::recipients::DnsOverHttps;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
    RecordingEventBus,
};

use crate::MailState;

const WORKSPACE: &str = "ws_wdns";
const MX: &str = "10 mx.weldsuite.test.";
const SPF: &str = "\"v=spf1 include:_spf.weldsuite.test ~all\"";
const DKIM: &str = "\"v=DKIM1; k=rsa; p=WELDKEY\"";
const DMARC: &str = "\"v=DMARC1; p=none; rua=mailto:dmarc@weldsuite.test\"";

const MAIL: &[&str] = &[
    "accounts:read",
    "accounts:create",
    "accounts:update",
    "accounts:delete",
];
const MAIL_AND_DNS: &[&str] = &[
    "accounts:read",
    "accounts:create",
    "accounts:update",
    "accounts:delete",
    "weldhost:dns:create",
];

/// Record sets by zone, name and type: their TTL and values.
type RecordSets = BTreeMap<(String, String, String), (u64, Vec<String>)>;

/// Hetzner's Cloud DNS API, kept in memory: zones labelled with
/// [`WORKSPACE`], their record sets by zone, name and type. Also the resolver
/// the mail domain's checks ask, which knows what the zones hold.
#[derive(Default)]
struct FakeDns {
    sets: Mutex<RecordSets>,
    writes: Mutex<Vec<String>>,
    /// The API refuses every call.
    down: AtomicBool,
    /// The API refuses to write a record whose value contains this.
    refused: Mutex<Option<String>>,
    /// The resolver can't be asked.
    unresolved: AtomicBool,
}

type Answer = (u16, Value);

impl FakeDns {
    fn put(&self, zone: &str, name: &str, kind: &str, ttl: u64, values: &[&str]) {
        self.sets.lock().expect("sets").insert(
            (zone.to_owned(), name.to_owned(), kind.to_owned()),
            (ttl, values.iter().map(|v| (*v).to_owned()).collect()),
        );
    }

    fn values(&self, zone: &str, name: &str, kind: &str) -> Vec<String> {
        self.sets
            .lock()
            .expect("sets")
            .get(&(zone.to_owned(), name.to_owned(), kind.to_owned()))
            .map(|(_, values)| values.clone())
            .unwrap_or_default()
    }

    fn writes(&self) -> usize {
        self.writes.lock().expect("writes").len()
    }

    fn rrset(name: &str, kind: &str, ttl: u64, values: &[String]) -> Value {
        let records: Vec<Value> = values
            .iter()
            .map(|value| json!({ "value": value, "comment": null }))
            .collect();
        json!({ "name": name, "type": kind, "ttl": ttl, "records": records })
    }

    fn answer(&self, request: &HttpRequest) -> Answer {
        let error = |status: u16, code: &str, message: &str| {
            (
                status,
                json!({ "error": { "code": code, "message": message } }),
            )
        };
        if self.down.load(Ordering::SeqCst) {
            return error(403, "forbidden", "the DNS host is down");
        }
        let path = request
            .url
            .strip_prefix("https://api.hetzner.cloud/v1/zones/")
            .unwrap_or_default();
        let path = path.split('?').next().unwrap_or_default();
        let parts: Vec<String> = path
            .split('/')
            .map(|part| part.replace("%40", "@"))
            .collect();
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        let mut sets = self.sets.lock().expect("sets");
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
                .map_or_else(
                    || error(404, "not_found", "not found"),
                    |(ttl, values)| {
                        (
                            200,
                            json!({ "rrset": Self::rrset(name, kind, *ttl, values) }),
                        )
                    },
                ),
            ("POST", [zone, "rrsets", name, kind, "actions", "add_records"]) => {
                let body: Value =
                    serde_json::from_slice(request.body.as_deref().unwrap_or_default())
                        .expect("a JSON body");
                let value = body["records"][0]["value"]
                    .as_str()
                    .expect("one record")
                    .to_owned();
                if let Some(refused) = self.refused.lock().expect("refused").as_deref()
                    && value.contains(refused)
                {
                    return error(422, "invalid_input", "invalid record value");
                }
                let ttl = body["ttl"].as_u64().unwrap_or(3600);
                let key = ((*zone).to_owned(), (*name).to_owned(), (*kind).to_owned());
                let set = sets.entry(key).or_insert((ttl, Vec::new()));
                assert_eq!(set.0, ttl, "{name} {kind}: a set has one TTL");
                self.writes
                    .lock()
                    .expect("writes")
                    .push(format!("{name} {kind} {value}"));
                set.1.push(value);
                (201, json!({ "action": { "id": 1, "status": "success" } }))
            }
            _ => panic!("WeldMail only adds records: {} {}", request.method, path),
        }
    }
}

struct Api(Arc<FakeDns>);

impl DynOutboundHttp for Api {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let (status, body) = self.0.answer(&request);
        Box::pin(std::future::ready(Ok(HttpResponse::new(
            status,
            body.to_string().into_bytes(),
        ))))
    }
}

struct Resolver(Arc<FakeDns>);

impl DnsOverHttps for Resolver {
    fn get<'a>(&'a self, url: &'a str) -> BoxFuture<'a, Result<(u16, String), String>> {
        if self.0.unresolved.load(Ordering::SeqCst) {
            return Box::pin(std::future::ready(Err("no answer".to_owned())));
        }
        let query = url.split_once('?').expect("a query").1;
        let asked = crate::util::query_map(Some(query));
        let (name, kind) = (&asked["name"], &asked["type"]);
        let answers: Vec<Value> = self
            .0
            .sets
            .lock()
            .expect("sets")
            .iter()
            .filter(|((zone, record, k), _)| {
                let full = if record == "@" {
                    zone.clone()
                } else {
                    format!("{record}.{zone}")
                };
                full == *name && k == kind
            })
            .flat_map(|(_, (_, values))| values.iter().map(|value| json!({ "data": value })))
            .collect();
        let body = json!({ "Status": 0, "Answer": answers }).to_string();
        Box::pin(std::future::ready(Ok((200, body))))
    }
}

async fn run_sql(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql.to_owned()))
        .execute(db)
        .await
        .expect("sql");
}

/// One domain, active in WeldHost with its zone at the DNS host, and a
/// member of the workspace.
struct World {
    app: Router,
    dns: Arc<FakeDns>,
    bus: Arc<RecordingEventBus>,
    tracker: TaskTracker,
    db: PgPool,
    master: PgPool,
    name: &'static str,
    domain: String,
}

impl World {
    async fn new(name: &'static str, permissions: &[&str]) -> Option<Self> {
        let (Ok(master), Ok(tenant)) = (
            std::env::var("WELDSUITE_TEST_MASTER_URL"),
            std::env::var("WELDSUITE_TEST_TENANT_URL"),
        ) else {
            eprintln!("test databases not set; skipping");
            return None;
        };
        let master = master_pool(&master, 2).expect("master pool");
        let db = master_pool(&tenant, 2).expect("tenant pool");
        let dns = Arc::new(FakeDns::default());
        let bus = Arc::new(RecordingEventBus::new());
        let tracker = TaskTracker::new();
        let state = MailState {
            events: EntityEventPublisher::new(Some(bus.clone()), tracker.clone()),
            master: Some(master.clone()),
            cache: None,
            outbound: OutboundBindings::default(),
            files: None,
            jobs: None,
            system_mail: None,
            http: Some(OutboundHttp(Arc::new(Api(dns.clone())))),
            doh: None,
            domains: Some(Arc::new(ManualDomains::new(
                DomainRecordsConfig {
                    mx_host: "mx.weldsuite.test".to_owned(),
                    spf_include: Some("_spf.weldsuite.test".to_owned()),
                    dkim: Some(("ws1".to_owned(), DKIM.trim_matches('"').to_owned())),
                    dmarc: DMARC.trim_matches('"').to_owned(),
                    dmarc_report_address: Some("dmarc@weldsuite.test".to_owned()),
                },
                Arc::new(Resolver(dns.clone())),
                "https://resolver.test/dns-query".to_owned(),
            ))),
            workspace_tenants: None,
            ai: None,
            outlook: None,
            env: Arc::new(HashMap::from([(
                "HETZNER_DNS_API_TOKEN".to_owned(),
                "test".to_owned(),
            )])),
        };
        let world = Self {
            app: app(state, db.clone(), permissions),
            dns,
            bus,
            tracker,
            db,
            master,
            name,
            domain: format!("{name}.wdns.test"),
        };
        world.clean().await;
        run_sql(
            &world.master,
            &format!(
                "insert into workspaces (id, name, slug, clerk_org_id)
                   values ('{WORKSPACE}', 'WeldMail DNS', 'wdns', 'org_wdns')
                   on conflict do nothing;"
            ),
        )
        .await;
        world
            .sql(&format!(
                "insert into domains (id, name, tld, full_domain, status)
                   values ('dom_wdns_{name}', '{name}.wdns', 'test', '{name}.wdns.test', 'active');
                 insert into dns_zones (id, domain_id, name, provider, external_zone_id)
                   values ('zone_wdns_{name}', 'dom_wdns_{name}', '{name}.wdns.test', 'hetzner', '{name}.wdns.test');"
            ))
            .await;
        Some(world)
    }

    async fn sql(&self, sql: &str) {
        run_sql(&self.db, sql).await;
    }

    async fn clean(&self) {
        let name = self.name;
        self.sql(&format!(
            "delete from mail_labels where account_id in
               (select id from mail_accounts where email like '%@{name}.wdns.test');
             delete from mail_accounts where email like '%@{name}.wdns.test';
             delete from mail_groups where email like '%@{name}.wdns.test';
             delete from mail_domains where domain_name = '{name}.wdns.test';
             delete from dns_records where zone_id = 'zone_wdns_{name}';
             delete from reach_domains where id = 'rd_wdns_{name}';
             delete from dns_zones where id = 'zone_wdns_{name}';
             delete from domains where id = 'dom_wdns_{name}';"
        ))
        .await;
        run_sql(
            &self.master,
            &format!(
                "delete from mail_account_registry where email like '%@{name}.wdns.test';
                 delete from mail_domain_registry where domain = '{name}.wdns.test';"
            ),
        )
        .await;
    }

    /// A record set of this domain's zone at the DNS host.
    fn put(&self, name: &str, kind: &str, values: &[&str]) {
        self.dns.put(&self.domain, name, kind, 300, values);
    }

    fn at(&self, name: &str, kind: &str) -> Vec<String> {
        self.dns.values(&self.domain, name, kind)
    }

    async fn call(&self, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api{path}"))
            .header("content-type", "application/json")
            .body(if body.is_null() {
                Body::empty()
            } else {
                Body::from(body.to_string())
            })
            .expect("request");
        let response = self.app.clone().oneshot(request).await.expect("infallible");
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// `POST /mail-accounts` for `user` on the domain: always created.
    async fn mailbox(&self, user: &str) {
        let (status, body) = self
            .call(
                "POST",
                "/mail-accounts",
                &json!({ "name": user, "email": format!("{user}@{}", self.domain) }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    /// The mail domain as the Domains page reads it.
    async fn row(&self) -> Value {
        let path = format!("/mail-domains/by-name/{}", self.domain);
        let (status, body) = self.call("GET", &path, &Value::Null).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["data"].clone()
    }

    /// The Domains page's button.
    async fn publish(&self) -> (StatusCode, Value) {
        let id = self.row().await["id"].as_str().expect("id").to_owned();
        let path = format!("/mail-domains/{id}/publish-dns");
        let (status, body) = self.call("POST", &path, &Value::Null).await;
        let answer = if status.is_success() {
            body["data"].clone()
        } else {
            body
        };
        (status, answer)
    }

    /// The events published so far, forgotten afterwards.
    async fn events(&self) -> Vec<Value> {
        self.tracker.close();
        self.tracker.wait().await;
        self.tracker.reopen();
        let events = self.bus.payloads();
        self.bus.clear();
        events
    }

    /// The locks of the zone's `kind` record at `name` valued `value`.
    async fn locks(&self, kind: &str, value: &str) -> Value {
        let (metadata,): (Option<Value>,) = sqlx::query_as(
            "select metadata from dns_records
             where zone_id = $1 and type::text = $2 and value = $3",
        )
        .bind(format!("zone_wdns_{}", self.name))
        .bind(kind)
        .bind(value)
        .fetch_one(&self.db)
        .await
        .expect("the record's row");
        metadata.unwrap_or_default()["locks"].clone()
    }
}

/// The mail router for a member with `permissions`.
fn app(state: MailState, db: PgPool, permissions: &[&str]) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let api: Router = crate::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: "user_wdns".to_owned(),
                    org_id: Some("org_wdns".to_owned()),
                    session_id: "sess_wdns".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some("org_wdns".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_wdns".to_owned(),
                ));
                next.run(request)
            },
        ))
}

/// Where the row's record of `purpose` stands in the zone.
fn zone(row: &Value, purpose: &str) -> Value {
    record(row, purpose)["zone"].clone()
}

fn record<'a>(row: &'a Value, purpose: &str) -> &'a Value {
    row["dnsRecords"]
        .as_array()
        .expect("records")
        .iter()
        .find(|record| record["purpose"] == purpose)
        .unwrap_or_else(|| panic!("no {purpose} record: {row}"))
}

fn of_type(events: &[Value], kind: &str) -> usize {
    events
        .iter()
        .filter(|event| event["eventType"] == kind)
        .count()
}

/// An empty zone: the first mailbox writes the four records, once, and the
/// domain works right away.
#[tokio::test]
async fn the_first_mailbox_publishes_the_records() {
    let Some(world) = World::new("empty", MAIL_AND_DNS).await else {
        return;
    };
    world.put("www", "A", &["192.0.2.1"]);
    world.put("@", "TXT", &["\"site-verification=1\""]);

    world.mailbox("info").await;
    assert_eq!(world.at("@", "MX"), [MX]);
    assert_eq!(world.at("@", "TXT"), ["\"site-verification=1\"", SPF]);
    assert_eq!(world.at("ws1._domainkey", "TXT"), [DKIM]);
    assert_eq!(world.at("_dmarc", "TXT"), [DMARC]);
    assert_eq!(world.at("www", "A"), ["192.0.2.1"]);
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    assert_eq!(row["isActive"], true);
    assert_eq!(row["weldHostDomainId"], "dom_wdns_empty");
    for purpose in ["mx", "spf", "dkim", "dmarc"] {
        assert_eq!(zone(&row, purpose), json!({ "state": "present" }));
    }

    // The events WeldHost's own route publishes, one for each record.
    let events = world.events().await;
    let mx = events
        .iter()
        .find(|event| event["eventType"] == "dns_record:created")
        .expect("a DNS event");
    assert_eq!(
        mx["data"],
        json!({
            "id": "zone_wdns_empty",
            "zoneId": "zone_wdns_empty",
            "name": "empty.wdns.test",
            "type": "MX",
            "value": "mx.weldsuite.test",
        })
    );
    assert_eq!(of_type(&events, "dns_record:created"), 4);
    assert_eq!(of_type(&events, "mail_domain:verified"), 1);

    // WeldHost locks what mail needs; the DMARC policy stays the user's.
    let locks = world.locks("MX", "mx.weldsuite.test").await;
    assert_eq!(locks[0]["source"], "weldmail", "{locks}");
    let locks = world.locks("TXT", DMARC.trim_matches('"')).await;
    assert!(locks.as_array().is_none_or(Vec::is_empty), "{locks}");
    let locks = world.locks("TXT", "site-verification=1").await;
    assert!(locks.as_array().is_none_or(Vec::is_empty), "{locks}");

    // Again, by the button and by a second mailbox: nothing changes.
    assert_eq!(world.dns.writes(), 4);
    let (status, row) = world.publish().await;
    assert_eq!(status, StatusCode::OK, "{row}");
    assert_eq!(row["dnsStatus"], "verified");
    world.mailbox("sales").await;
    assert_eq!(world.dns.writes(), 4);
    let events = world.events().await;
    assert_eq!(of_type(&events, "dns_record:created"), 0);
    world.clean().await;
}

/// Another provider receives the domain's mail: its MX stays, unlocked, and
/// the SPF record waits, as it would speak against that provider.
#[tokio::test]
async fn another_providers_mx_is_left_alone() {
    let Some(world) = World::new("othermx", MAIL_AND_DNS).await else {
        return;
    };
    world.put("@", "MX", &["1 aspmx.l.google.com."]);

    world.mailbox("info").await;
    assert_eq!(world.at("@", "MX"), ["1 aspmx.l.google.com."]);
    assert_eq!(world.at("@", "TXT"), Vec::<String>::new());
    assert_eq!(world.at("ws1._domainkey", "TXT"), [DKIM]);
    assert_eq!(world.at("_dmarc", "TXT"), [DMARC]);
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "pending");
    let found = json!(["aspmx.l.google.com"]);
    assert_eq!(
        zone(&row, "mx"),
        json!({ "state": "conflict", "found": found })
    );
    assert_eq!(
        zone(&row, "spf"),
        json!({ "state": "held", "found": found })
    );
    assert_eq!(zone(&row, "dkim"), json!({ "state": "present" }));
    let locks = world.locks("MX", "aspmx.l.google.com").await;
    assert!(locks.as_array().is_none_or(Vec::is_empty), "{locks}");
    let events = world.events().await;
    assert_eq!(of_type(&events, "dns_record:created"), 2);
    assert_eq!(of_type(&events, "mail_domain:updated"), 1);

    // Pressing the button changes nothing until the user removes that MX.
    let (status, row) = world.publish().await;
    assert_eq!(status, StatusCode::OK, "{row}");
    assert_eq!(world.dns.writes(), 2);
    world.dns.sets.lock().expect("sets").remove(&(
        world.domain.clone(),
        "@".to_owned(),
        "MX".to_owned(),
    ));
    let (_, row) = world.publish().await;
    assert_eq!(world.at("@", "MX"), [MX]);
    assert_eq!(world.at("@", "TXT"), [SPF]);
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    world.clean().await;
}

/// The domain's own SPF and DMARC records: neither is changed, and no second
/// one is written beside them.
#[tokio::test]
async fn an_existing_spf_and_dmarc_record_are_left_alone() {
    let Some(world) = World::new("ownspf", MAIL_AND_DNS).await else {
        return;
    };
    let spf = "\"v=spf1 include:_spf.google.com ~all\"";
    let dmarc = "\"v=DMARC1; p=reject; rua=mailto:me@ownspf.wdns.test\"";
    world.put("@", "TXT", &[spf]);
    world.put("_dmarc", "TXT", &[dmarc]);

    world.mailbox("info").await;
    assert_eq!(world.at("@", "TXT"), [spf]);
    assert_eq!(world.at("_dmarc", "TXT"), [dmarc]);
    assert_eq!(world.at("@", "MX"), [MX]);
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(
        zone(&row, "spf"),
        json!({ "state": "conflict", "found": [spf.trim_matches('"')] })
    );
    assert_eq!(
        zone(&row, "dmarc"),
        json!({ "state": "conflict", "found": [dmarc.trim_matches('"')] })
    );
    // The DMARC record still counts, and the suggestion keeps its policy.
    assert_eq!(record(&row, "dmarc")["verified"], true);
    assert_eq!(
        record(&row, "dmarc")["value"],
        "v=DMARC1; p=reject; rua=mailto:me@ownspf.wdns.test,mailto:dmarc@weldsuite.test"
    );
    let locks = world.locks("TXT", spf.trim_matches('"')).await;
    assert!(locks.as_array().is_none_or(Vec::is_empty), "{locks}");

    // Both merged by hand: "Check now" sees it, and there is nothing to add.
    world.put(
        "@",
        "TXT",
        &["\"v=spf1 include:_spf.google.com include:_spf.weldsuite.test ~all\""],
    );
    world.put(
        "_dmarc",
        "TXT",
        &["\"v=DMARC1; p=reject; rua=mailto:me@ownspf.wdns.test,mailto:dmarc@weldsuite.test\""],
    );
    let writes = world.dns.writes();
    let (_, row) = world.publish().await;
    assert_eq!(world.dns.writes(), writes);
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    assert_eq!(zone(&row, "spf"), json!({ "state": "present" }));
    assert_eq!(zone(&row, "dmarc"), json!({ "state": "present" }));
    world.clean().await;
}

/// A locked record, and a domain connected to WeldReach, whose records are
/// WeldReach's: both go through WeldHost's own refusal.
#[tokio::test]
async fn locked_and_weldreach_records_are_refused() {
    let Some(world) = World::new("locked", MAIL_AND_DNS).await else {
        return;
    };
    world.put("@", "MX", &["5 mail.locked.wdns.test."]);
    world.mailbox("info").await;
    let lock = weldsuite_host_domain::sync::add_user_lock(None, "Pinned by ops");
    sqlx::query("update dns_records set metadata = $1 where zone_id = $2 and type = 'MX'")
        .bind(&lock)
        .bind("zone_wdns_locked")
        .execute(&world.db)
        .await
        .expect("lock");
    let (_, row) = world.publish().await;
    assert_eq!(
        zone(&row, "mx"),
        json!({ "state": "locked", "found": ["mail.locked.wdns.test"], "reason": "Pinned by ops" })
    );
    assert_eq!(world.at("@", "MX"), ["5 mail.locked.wdns.test."]);
    world.clean().await;

    let Some(world) = World::new("reach", MAIL_AND_DNS).await else {
        return;
    };
    world
        .sql(
            "insert into reach_domains (id, host_domain_id, name)
             values ('rd_wdns_reach', 'dom_wdns_reach', 'reach.wdns.test')",
        )
        .await;
    world.put("@", "MX", &["10 mx.reach.test."]);
    world.put("@", "TXT", &["\"v=spf1 include:reach.test ~all\""]);
    world.mailbox("info").await;
    let row = world.row().await;
    assert_eq!(
        zone(&row, "mx"),
        json!({ "state": "weldreach", "found": ["mx.reach.test"] })
    );
    assert_eq!(zone(&row, "spf")["state"], "weldreach");
    // Not there yet, but WeldReach's to write.
    assert_eq!(
        zone(&row, "dmarc"),
        json!({ "state": "weldreach", "found": [] })
    );
    assert_eq!(world.at("_dmarc", "TXT"), Vec::<String>::new());
    assert_eq!(world.at("@", "MX"), ["10 mx.reach.test."]);
    world.clean().await;
}

/// The DNS host refuses: the mailbox is there all the same, the domain waits
/// and says what is missing, and the button finishes it.
#[tokio::test]
async fn a_failing_dns_host_leaves_the_mailbox() {
    let Some(world) = World::new("down", MAIL_AND_DNS).await else {
        return;
    };
    world.dns.down.store(true, Ordering::SeqCst);
    world.mailbox("info").await;
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(row["isActive"], true);
    for purpose in ["mx", "spf", "dkim", "dmarc"] {
        let zone = zone(&row, purpose);
        assert_eq!(zone["state"], "failed", "{purpose}: {row}");
        assert!(
            zone["message"].as_str().is_some_and(|m| !m.is_empty()),
            "{zone}"
        );
    }
    let events = world.events().await;
    assert_eq!(of_type(&events, "mail_account:created"), 1);
    assert_eq!(of_type(&events, "dns_record:created"), 0);

    // One record refused: the others are written.
    world.dns.down.store(false, Ordering::SeqCst);
    *world.dns.refused.lock().expect("refused") = Some("DKIM1".to_owned());
    let (status, row) = world.publish().await;
    assert_eq!(status, StatusCode::OK, "{row}");
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(
        zone(&row, "dkim"),
        json!({ "state": "failed", "message": "invalid record value" })
    );
    assert_eq!(zone(&row, "spf"), json!({ "state": "present" }));
    assert_eq!(world.dns.writes(), 3);

    *world.dns.refused.lock().expect("refused") = None;
    let (_, row) = world.publish().await;
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    assert_eq!(world.dns.writes(), 4);
    world.clean().await;
}

/// The resolver doesn't answer after the write: the records are there, the
/// domain waits for its next check.
#[tokio::test]
async fn an_unanswered_lookup_keeps_what_was_written() {
    let Some(world) = World::new("lookup", MAIL_AND_DNS).await else {
        return;
    };
    world.dns.unresolved.store(true, Ordering::SeqCst);
    world.mailbox("info").await;
    assert_eq!(world.at("@", "MX"), [MX]);
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(record(&row, "mx")["verified"], false);
    assert_eq!(zone(&row, "mx"), json!({ "state": "present" }));

    world.dns.unresolved.store(false, Ordering::SeqCst);
    let id = row["id"].as_str().expect("id");
    let (_, body) = world
        .call("POST", &format!("/mail-domains/{id}/verify"), &Value::Null)
        .await;
    assert_eq!(body["data"]["dnsStatus"], "verified", "{body}");
    assert_eq!(zone(&body["data"], "mx"), json!({ "state": "present" }));

    // A working domain isn't turned off by a lookup that fails.
    world.dns.unresolved.store(true, Ordering::SeqCst);
    let (_, row) = world.publish().await;
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    world.clean().await;
}

/// Without WeldHost's permission for DNS records nothing is written: the
/// mailbox is made and the records are listed to publish by hand.
#[tokio::test]
async fn without_the_dns_permission_the_steps_stay_manual() {
    let Some(world) = World::new("noperm", MAIL).await else {
        return;
    };
    world.mailbox("info").await;
    assert_eq!(world.dns.writes(), 0);
    let row = world.row().await;
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(row["dnsRecords"].as_array().map(Vec::len), Some(4));
    assert_eq!(zone(&row, "mx"), json!({ "state": "missing" }));
    let (status, body) = world.publish().await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(world.dns.writes(), 0);
    world.clean().await;
}

/// A zone kept somewhere else: the manual steps, as before.
#[tokio::test]
async fn a_zone_kept_elsewhere_stays_manual() {
    let Some(world) = World::new("elsewhere", MAIL_AND_DNS).await else {
        return;
    };
    world
        .sql(
            "update dns_zones set provider = 'custom', external_zone_id = null
             where id = 'zone_wdns_elsewhere'",
        )
        .await;
    world.mailbox("info").await;
    let row = world.row().await;
    assert_eq!(row["weldHostDomainId"], Value::Null);
    assert_eq!(row["dnsStatus"], "pending");
    assert_eq!(zone(&row, "mx"), Value::Null);
    let (status, body) = world.publish().await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(world.dns.writes(), 0);
    world.clean().await;
}

/// A domain added by hand has an ownership record to publish too; an email
/// group needs its domain's records as a mailbox does.
#[tokio::test]
async fn an_added_domain_and_a_group_publish_as_well() {
    let Some(world) = World::new("added", MAIL_AND_DNS).await else {
        return;
    };
    let (status, body) = world
        .call(
            "POST",
            "/mail-domains",
            &json!({ "domainName": world.domain }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["weldHostDomainId"], "dom_wdns_added");
    let (status, row) = world.publish().await;
    assert_eq!(status, StatusCode::OK, "{row}");
    assert_eq!(world.at("_weldmail-verify", "TXT").len(), 1);
    assert_eq!(row["dnsStatus"], "verified", "{row}");
    assert_eq!(zone(&row, "verification"), json!({ "state": "present" }));
    world.clean().await;

    let Some(world) = World::new("group", MAIL_AND_DNS).await else {
        return;
    };
    world
        .sql(
            "insert into mail_accounts (id, name, email)
             values ('macc_wdns_member', 'Member', 'member@group.wdns.test')",
        )
        .await;
    let (status, body) = world
        .call(
            "POST",
            "/mail-groups",
            &json!({
                "name": "Team",
                "email": format!("team@{}", world.domain),
                "memberAccountIds": ["macc_wdns_member"],
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(world.at("@", "MX"), [MX]);
    assert_eq!(world.row().await["dnsStatus"], "verified");
    world.clean().await;
}
