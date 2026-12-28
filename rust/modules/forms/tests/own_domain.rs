//! A form on the workspace's own domain, from end to end on the real schema:
//! adding the domain writes its DNS records through `WeldHost`, the form gets
//! a path there and the portal finds it, with its page title and tab icon.
//! The DNS host, the resolver and the Kubernetes API are held in memory
//! ([`World`]).
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The rows are on their own names, cleaned at
//! the test's start.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_custom_domains::{
    CertManagerHosts, ClusterSettings, KubeToken, Profile, Routes, Target,
};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_forms::{FormsState, TenantDb, TenantResolver};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

const WORKSPACE: &str = "ws_forms_own";
const ORG: &str = "org_forms_own";
const USER: &str = "user_forms_own";
/// The domain `WeldHost` keeps.
const ZONE: &str = "acme.formstest";
const HOST: &str = "forms.acme.formstest";
const TARGET: &str = "app.install.test";

/// The third parties: the zone at the DNS host by (relative name, type), a
/// resolver that answers from it, and the cluster's objects by path.
#[derive(Default)]
struct World {
    zone: Mutex<BTreeMap<(String, String), Vec<String>>>,
    objects: Mutex<BTreeMap<String, Value>>,
}

impl World {
    fn values(&self, name: &str, kind: &str) -> Vec<String> {
        let zone = self.zone.lock().expect("lock");
        zone.get(&(name.to_owned(), kind.to_owned()))
            .cloned()
            .unwrap_or_default()
    }

    fn set(&self, name: &str, kind: &str, values: &[&str]) {
        self.zone.lock().expect("lock").insert(
            (name.to_owned(), kind.to_owned()),
            values.iter().map(|value| (*value).to_owned()).collect(),
        );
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
        let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
        let mut zone = self.zone.lock().expect("lock");
        let rrset = |name: &str, kind: &str, values: &[String]| {
            let records: Vec<Value> = values
                .iter()
                .map(|value| json!({ "value": value }))
                .collect();
            json!({ "name": name, "type": kind, "ttl": 300, "records": records })
        };
        match parts.as_slice() {
            ["zones", _] => (
                200,
                json!({ "zone": { "name": ZONE, "labels": { "weldhost/workspace": WORKSPACE } } }),
            ),
            ["zones", _, "rrsets"] => {
                let sets: Vec<Value> = zone
                    .iter()
                    .map(|((name, kind), values)| rrset(name, kind, values))
                    .collect();
                (200, json!({ "rrsets": sets }))
            }
            ["zones", _, "rrsets", name, kind] => {
                zone.get(&((*name).to_owned(), (*kind).to_owned())).map_or(
                    (404, json!({ "error": { "code": "not_found" } })),
                    |values| (200, json!({ "rrset": rrset(name, kind, values) })),
                )
            }
            ["zones", _, "rrsets", name, kind, "actions", "add_records"] => {
                let values = zone
                    .entry(((*name).to_owned(), (*kind).to_owned()))
                    .or_default();
                for record in body["records"].as_array().into_iter().flatten() {
                    values.push(record["value"].as_str().unwrap_or_default().to_owned());
                }
                (201, json!({ "action": { "id": 1, "status": "success" } }))
            }
            _ => (500, json!({ "error": { "message": path } })),
        }
    }

    /// The zone's records of the asked name and type; a question for its
    /// addresses is answered with its CNAME too, as resolvers do.
    fn resolver(&self, url: &str) -> (u16, Value) {
        let (name, kind) = weldsuite_doh::read_question(url).expect("a DNS question");
        let name = name.trim_end_matches('.');
        let label = name.strip_suffix(ZONE).unwrap_or("none");
        let label = label.trim_end_matches('.');
        let answers: Vec<Value> = [("TXT", 16), ("CNAME", 5), ("A", 1)]
            .into_iter()
            .filter(|(_, number)| kind == *number || (kind == 1 && *number == 5))
            .flat_map(|(wanted, number)| {
                self.values(label, wanted).into_iter().map(
                    move |value| json!({ "name": name, "type": number, "TTL": 60, "data": value }),
                )
            })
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
            service: "weldsuite-forms".to_owned(),
            service_port: "http".to_owned(),
            ingress_class: None,
            issuer: "letsencrypt".to_owned(),
            issuer_kind: "ClusterIssuer".to_owned(),
            dns_resolver: "https://resolver.test/dns-query".to_owned(),
        },
        Profile {
            owner: "WeldForms",
            component: "forms-domain",
            annotation: "weldsuite.org/forms-hostname",
            name_prefix: "weldforms",
            chart_switch: "config.forms.customDomains.enabled",
            routes: Routes::Everything { service_port: None },
        },
        Target {
            host: TARGET.to_owned(),
            refused: vec!["install.test".to_owned()],
            apex_addresses: vec!["203.0.113.10".to_owned()],
        },
        net(world),
        net(world),
    ))
}

struct OneTenant(PgPool);

impl TenantResolver for OneTenant {
    fn tenant<'a>(&'a self, _reference: &'a str) -> BoxFuture<'a, Result<TenantDb, String>> {
        Box::pin(async move {
            Ok(TenantDb {
                db: self.0.clone(),
                workspace_id: WORKSPACE.to_owned(),
                clerk_org_id: Some(ORG.to_owned()),
                suspended: false,
            })
        })
    }
}

/// The member routes, for someone with every `WeldForms` permission and
/// `dns`, and the portal's.
fn app(master: &PgPool, tenant: &PgPool, world: &Arc<World>, dns: bool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = FormsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: Some(master.clone()),
        files: None,
        cache: None,
        jobs: None,
        realtime: None,
        mail: None,
        http: Some(net(world)),
        tenants: Some(Arc::new(OneTenant(tenant.clone()))),
        outbound: weldsuite_mail_domain::outbound::OutboundBindings::default(),
        env: Arc::new(
            [
                ("FORMS_PORTAL_SECRET", "portal"),
                ("FORMS_PORTAL_URL", "https://forms.install.test"),
                ("HETZNER_DNS_API_TOKEN", "token"),
            ]
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value.to_owned()))
            .collect::<HashMap<_, _>>(),
        ),
        local_cache: Arc::default(),
        ai: None,
        domains: Some(hosts(world)),
    };
    let mut permissions = vec!["weldforms:*".to_owned()];
    if dns {
        permissions.push("weldhost:dns:create".to_owned());
    }
    let resolved = ResolvedPermissions {
        permissions,
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api/forms", weldsuite_forms::router(state.clone(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_forms_own".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
        .nest("/public/forms", weldsuite_forms::public_router(state))
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

/// A member's call to `/api/forms`.
async fn call(app: &Router, method: &str, path: &str, body: Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/forms{path}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
}

/// The portal's call to `/public/forms` for a respondent on `host`.
async fn portal(app: &Router, host: &str, path: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .uri(format!("/public/forms{path}"))
        .header("x-forms-portal-key", "portal")
        .header("x-forms-host", host)
        .body(Body::empty())
        .expect("request");
    send(app, request).await
}

/// The master and tenant databases, or `None` to skip.
async fn databases() -> Option<(PgPool, PgPool)> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    sqlx::raw_sql(
        "delete from forms_custom_domains where workspace_id = 'ws_forms_own';
         delete from form_link_registry where workspace_id = 'ws_forms_own';
         delete from workspaces where id = 'ws_forms_own';
         delete from plans where id in ('plan_forms_free', 'plan_forms_paid');
         insert into plans (id, name, slug) values
           ('plan_forms_free', 'Free', 'free'), ('plan_forms_paid', 'Business', 'forms-own-paid')
           on conflict do nothing;
         insert into workspaces (id, clerk_org_id, name, slug, plan_id)
           values ('ws_forms_own', 'org_forms_own', 'Acme', 'forms-own-test', 'plan_forms_paid');",
    )
    .execute(&master)
    .await
    .expect("seed master");
    sqlx::raw_sql(
        "delete from dns_records where zone_id = 'dnz_forms_own';
         delete from dns_zones where id = 'dnz_forms_own';
         delete from domains where id = 'dom_forms_own';
         insert into domains (id, name, tld, full_domain, status, registrar)
           values ('dom_forms_own', 'acme', 'formstest', 'acme.formstest', 'active', 'external');
         insert into dns_zones (id, domain_id, name, status, provider, external_zone_id)
           values ('dnz_forms_own', 'dom_forms_own', 'acme.formstest', 'active', 'hetzner', '42');",
    )
    .execute(&tenant)
    .await
    .expect("seed tenant");
    Some((master, tenant))
}

/// A new form with one question, published; its id and public id.
async fn published_form(app: &Router, title: &str) -> (String, String) {
    let template = weldsuite_forms::starter_templates()[0]["id"].clone();
    let (status, made) = call(
        app,
        "POST",
        "/forms",
        json!({ "title": title, "templateId": template }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    let id = made["data"]["id"].as_str().expect("an id").to_owned();
    let (status, live) = call(app, "POST", &format!("/forms/{id}/publish"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{live}");
    let detail = call(app, "GET", &format!("/forms/{id}"), json!({})).await.1;
    let public_id = detail["data"]["publicId"].as_str().expect("a public id");
    (id, public_id.to_owned())
}

#[tokio::test]
async fn a_form_on_the_workspaces_own_domain() {
    let Some((master, tenant)) = databases().await else {
        return;
    };
    let world = Arc::new(World::default());
    let app_ = app(&master, &tenant, &world, true);

    plan_limit(&master, &app_).await;
    domain_through_weldhost(&master, &tenant, &world, &app_).await;
    paths_on_the_domain(&app_).await;
}

/// A free plan can't add a domain; the others can.
async fn plan_limit(master: &PgPool, app: &Router) {
    // By slug: another test's `free` plan may be there already.
    let plan = async |slug: &str| {
        sqlx::query(
            "update workspaces set plan_id = (select id from plans where slug = $1) where id = $2",
        )
        .bind(slug)
        .bind(WORKSPACE)
        .execute(master)
        .await
        .expect("set the plan");
    };
    plan("free").await;
    let (_, config) = call(app, "GET", "/domains/config", json!({})).await;
    assert_eq!(config["data"]["planAllows"], false);
    let (status, refused) = call(app, "POST", "/domains", json!({ "hostname": HOST })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(refused["error"]["code"], "PLAN_REQUIRED", "{refused}");
    plan("forms-own-paid").await;
    let (_, config) = call(app, "GET", "/domains/config", json!({})).await;
    assert_eq!(config["data"]["planAllows"], true);
}

/// The records are written when nothing is in the way, and only for a member
/// who may write DNS.
async fn domain_through_weldhost(
    master: &PgPool,
    tenant: &PgPool,
    world: &Arc<World>,
    app_: &Router,
) {
    // Someone else's site is at the name: nothing is written over it.
    world.set("forms", "A", &["192.0.2.1"]);
    let (status, added) = call(app_, "POST", "/domains", json!({ "hostname": HOST })).await;
    assert_eq!(status, StatusCode::CREATED, "{added}");
    assert_eq!(added["data"]["status"], "pending");
    assert_eq!(added["data"]["weldHostDomainId"], "dom_forms_own");
    assert_eq!(
        world.values("_weldforms.forms", "TXT"),
        Vec::<String>::new()
    );
    let id = added["data"]["id"].as_str().expect("an id").to_owned();
    let publish = format!("/domains/{id}/publish-dns");
    let (status, conflict) = call(app_, "POST", &publish, json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["error"]["code"], "DNS_CONFLICT", "{conflict}");
    assert_eq!(world.values("forms", "A"), ["192.0.2.1"]);

    // Without WeldHost's permission the domain is like any other.
    let outsider = app(master, tenant, world, false);
    let (_, listed) = call(&outsider, "GET", "/domains", json!({})).await;
    assert_eq!(listed["data"][0]["weldHostDomainId"], Value::Null);
    let (status, refused) = call(&outsider, "POST", &publish, json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "DNS_NOT_MANAGED");

    // The name is free: both records are written and the domain is checked.
    world.zone.lock().expect("lock").clear();
    let (status, written) = call(app_, "POST", &publish, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{written}");
    assert_eq!(world.values("forms", "CNAME"), [format!("{TARGET}.")]);
    assert_eq!(world.values("_weldforms.forms", "TXT").len(), 1);
    let records = written["data"]["dnsRecords"].as_array().expect("records");
    assert!(records.iter().all(|r| r["satisfied"] == true), "{written}");

    // The certificate is there: live, and links use it.
    world.issue();
    let refresh = format!("/domains/{id}/refresh");
    let (_, live) = call(app_, "POST", &refresh, json!({})).await;
    assert_eq!(live["data"]["status"], "active", "{live}");
    let (_, primary) = call(app_, "POST", &format!("/domains/{id}/primary"), json!({})).await;
    assert_eq!(primary["data"]["isPrimary"], true, "{primary}");
    // Again: nothing twice.
    let (status, _) = call(app_, "POST", &publish, json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(world.values("_weldforms.forms", "TXT").len(), 1);

    let update = format!("/domains/{id}");
    let (status, refused) = call(
        app_,
        "PATCH",
        &update,
        json!({ "faviconUrl": "javascript:alert(1)" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let icon = json!({ "faviconUrl": "https://files.install.test/icon.png" });
    let (status, saved) = call(app_, "PATCH", &update, icon.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["data"]["faviconUrl"], icon["faviconUrl"]);
}

/// A form gets a path, the portal finds it there and nowhere else.
async fn paths_on_the_domain(app: &Router) {
    let (status, draft) = call(app, "POST", "/forms", json!({ "title": "Draft" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let draft = draft["data"]["id"].as_str().expect("an id").to_owned();
    let put = async |id: &str, path: Value| {
        call(
            app,
            "PUT",
            &format!("/forms/{id}/path"),
            json!({ "path": path }),
        )
        .await
    };
    let (status, refused) = put(&draft, json!("contact")).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "FORM_NOT_PUBLISHED");

    let (contact, contact_public) = published_form(app, "Contact").await;
    let (survey, _) = published_form(app, "Survey").await;
    let (status, saved) = put(&contact, json!(" Contact ")).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["data"]["path"], "contact");
    assert_eq!(
        saved["data"]["publicUrl"],
        format!("https://{HOST}/contact")
    );
    for (path, status, code) in [
        ("contact", 409, "PATH_TAKEN"),
        ("api", 400, "PATH_RESERVED"),
        ("a/b", 400, "VALIDATION_ERROR"),
    ] {
        let (answered, refused) = put(&survey, json!(path)).await;
        assert_eq!(answered.as_u16(), status, "{refused}");
        assert_eq!(refused["error"]["code"], code);
    }

    let (status, found) = portal(app, HOST, "/host/forms/contact").await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["data"]["publicId"], contact_public.as_str());
    for (host, path) in [(HOST, "nothing"), ("forms.other.test", "contact")] {
        let (status, _) = portal(app, host, &format!("/host/forms/{path}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{host}/{path}");
    }

    let form = format!("/f/{contact_public}");
    let (status, open) = portal(app, HOST, &form).await;
    assert_eq!(status, StatusCode::OK, "{open}");
    assert_eq!(
        open["data"]["faviconUrl"],
        "https://files.install.test/icon.png"
    );
    assert_eq!(open["data"]["pageTitle"], Value::Null);
    // The install's own portal keeps its own icon.
    let (_, elsewhere) = portal(app, "forms.install.test", &form).await;
    assert_eq!(elsewhere["data"]["faviconUrl"], Value::Null);

    let (_, detail) = call(app, "GET", &format!("/forms/{contact}"), json!({})).await;
    let (status, updated) = call(
        app,
        "PATCH",
        &format!("/forms/{contact}"),
        json!({ "revision": detail["data"]["revision"], "settings": { "pageTitle": "Talk to Acme" } }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    let (_, open) = portal(app, HOST, &form).await;
    assert_eq!(open["data"]["pageTitle"], "Talk to Acme", "{open}");

    // Cleared: back to the long link, on the same domain.
    let (status, cleared) = put(&contact, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert_eq!(cleared["data"]["path"], Value::Null);
    assert_eq!(
        cleared["data"]["publicUrl"],
        format!("https://{HOST}/f/{contact_public}")
    );
}
