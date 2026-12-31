//! `HubSpot` into `WeldCRM`: a sync brings its companies, contacts and deals
//! in once, linked to each other and to what was there; a delivery of its
//! webhook writes what changed.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set (`scripts/rust-test-db.ts`),
//! on copies of the tables in a throwaway schema.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use base64::Engine as _;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt as _;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_integrations::crm::CrmDeps;
use weldsuite_integrations::crm::job::CrmSyncJob;
use weldsuite_integrations::{IntegrationsState, TenantResolver, public_router};
use weldsuite_kit::portal::tokens::random_token;
use weldsuite_ports::{
    BoxFuture, DynCache, DynOutboundHttp, HttpRequest, HttpResponse, Job, JobContext, JobError,
    MemoryCache, OutboundHttp, PortError, StepFn, StepRetry,
};

/// The tables the CRM's services write to and read.
const TABLES: &str = "^(crm_|compan|people|person_|part(y|ies)|customer|integration_|sync_logs)";

/// `HubSpot`: records by object and id, associations by `from/to/id`.
#[derive(Default)]
struct Hub {
    records: HashMap<(&'static str, &'static str), Value>,
    links: HashMap<(&'static str, &'static str, &'static str), Vec<Value>>,
}

struct Fake(Mutex<Hub>);

impl Fake {
    fn answer(&self, request: &HttpRequest) -> Option<Value> {
        let hub = self.0.lock().expect("hub");
        let url = request.url.strip_prefix("https://api.hubapi.com/crm/")?;
        let (path, query) = url.split_once('?').unwrap_or((url, ""));
        let body: Value = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_slice(body).ok())
            .unwrap_or_default();
        let inputs: Vec<&str> = body["inputs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|input| input["id"].as_str())
            .collect();
        let record = |object: &str, id: &str| {
            let ((_, id), properties) = hub
                .records
                .iter()
                .find(|((o, i), _)| *o == object && *i == id)?;
            Some(json!({ "id": id, "properties": properties }))
        };
        let parts: Vec<&str> = path.split('/').collect();
        match (request.method.as_str(), parts.as_slice()) {
            ("GET", ["v3", "pipelines", "deals"]) => {
                let mut stages = vec![
                    json!({ "id": "new", "label": "New", "displayOrder": 0,
                      "metadata": { "isClosed": "false", "probability": "0.2" } }),
                    json!({ "id": "closedwon", "label": "Closed won", "displayOrder": 1,
                      "metadata": { "isClosed": "true", "probability": "1.0" } }),
                ];
                // The ones a test adds later.
                stages.extend(
                    hub.records
                        .iter()
                        .filter(|((object, _), _)| *object == "stages")
                        .map(|(_, stage)| stage.clone()),
                );
                Some(json!({ "results": [
                    { "id": "default", "label": "Sales Pipeline", "stages": stages },
                ] }))
            }
            // One record a page.
            ("GET", ["v3", "objects", object]) => {
                let mut ids: Vec<&str> = hub
                    .records
                    .keys()
                    .filter(|(o, _)| o == object)
                    .map(|(_, id)| *id)
                    .collect();
                ids.sort_unstable();
                let after = query
                    .split('&')
                    .find_map(|pair| pair.strip_prefix("after="));
                let at = after.map_or(0, |after| after.parse().expect("a page"));
                let mut page = json!({
                    "results": ids.get(at).and_then(|id| record(object, id)).into_iter()
                        .collect::<Vec<_>>(),
                });
                if at + 1 < ids.len() {
                    page["paging"] = json!({ "next": { "after": (at + 1).to_string() } });
                }
                Some(page)
            }
            ("POST", ["v3", "objects", object, "batch", "read"]) => Some(json!({
                "results": inputs.iter().filter_map(|id| record(object, id)).collect::<Vec<_>>(),
            })),
            ("POST", ["v4", "associations", from, to, "batch", "read"]) => {
                let results: Vec<Value> = inputs
                    .iter()
                    .filter_map(|id| {
                        let links = hub
                            .links
                            .iter()
                            .find(|((f, t, i), _)| f == from && t == to && i == id)?
                            .1;
                        Some(json!({ "from": { "id": id }, "to": links }))
                    })
                    .collect();
                Some(json!({ "results": results }))
            }
            _ => None,
        }
    }

    fn set(&self, object: &'static str, id: &'static str, properties: Value) {
        self.0
            .lock()
            .expect("hub")
            .records
            .insert((object, id), properties);
    }

    fn link(&self, from: (&'static str, &'static str), to: &'static str, links: Vec<Value>) {
        self.0
            .lock()
            .expect("hub")
            .links
            .insert((from.0, to, from.1), links);
    }
}

impl DynOutboundHttp for Fake {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let signed_in = request
            .headers
            .iter()
            .any(|(name, value)| name == "Authorization" && value == "Bearer token");
        let answer = if signed_in {
            self.answer(&request)
        } else {
            None
        };
        Box::pin(async move {
            Ok(answer.map_or_else(
                || HttpResponse::new(404, b"{}".to_vec()),
                |body| HttpResponse::new(200, body.to_string().into_bytes()),
            ))
        })
    }
}

/// Runs each step once.
struct OnceSteps;

impl JobContext for OnceSteps {
    fn key(&self) -> &'static str {
        "hubspot-import"
    }

    fn run_step<'s>(
        &'s self,
        _name: &'s str,
        _retry: StepRetry,
        step: &'s StepFn<'s>,
    ) -> BoxFuture<'s, Result<Value, JobError>> {
        step()
    }
}

struct Install {
    admin: PgPool,
    db: PgPool,
    schema: String,
    hub: Arc<Fake>,
    cache: Arc<dyn DynCache>,
    /// The app's, which `HubSpot` signs with.
    secret: String,
}

impl Install {
    /// Fresh copies of [`TABLES`], with one connection as a server's pool has.
    async fn new(url: &str) -> Self {
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect(url)
            .await
            .expect("tenant database");
        let schema = format!(
            "hubspot_{}",
            weldsuite_kit::random_string(10, "abcdefghijklmnopqrstuvwxyz")
        );
        sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
            "create schema {schema}; \
             do $$ declare t text; begin \
               for t in select tablename from pg_tables \
                 where schemaname = 'public' and tablename ~ '{TABLES}' \
               loop execute format('create table {schema}.%I (like public.%I including all)', t, t); \
               end loop; end $$;"
        )))
        .execute(&admin)
        .await
        .expect("tables");
        let options = PgConnectOptions::from_str(url)
            .expect("url")
            .options([("search_path", format!("{schema},public"))]);
        let db = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .expect("scoped pool");
        Self {
            admin,
            db,
            schema,
            hub: Arc::new(Fake(Mutex::default())),
            cache: Arc::new(MemoryCache::default()),
            secret: random_token(16),
        }
    }

    fn tenants(&self) -> TenantResolver {
        let db = self.db.clone();
        Arc::new(move |reference: String| {
            let db = db.clone();
            Box::pin(async move {
                Ok(Tenant {
                    workspace_id: reference.clone(),
                    clerk_org_id: Some(reference),
                    db,
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                })
            })
        })
    }

    fn http(&self) -> OutboundHttp {
        OutboundHttp(Arc::clone(&self.hub) as Arc<dyn DynOutboundHttp>)
    }

    async fn sync(&self) {
        let deps = CrmDeps {
            tenants: self.tenants(),
            http: Some(self.http()),
            env: Arc::new(HashMap::new()),
            realtime: None,
            events: None,
            cache: Some(Arc::clone(&self.cache)),
        };
        let payload = json!({
            "workspaceId": "ws_hub", "connectionId": "intc_hub",
            "provider": "hubspot", "syncType": "full",
        });
        CrmSyncJob { deps }
            .run(&OnceSteps, payload)
            .await
            .expect("sync");
    }

    /// A delivery, signed with `secret`.
    async fn deliver(&self, events: &Value, secret: &str) -> StatusCode {
        use hmac::{KeyInit, Mac};
        let env = [
            ("HUBSPOT_CLIENT_SECRET", self.secret.as_str()),
            ("APP_API_PUBLIC_URL", "https://api.weldsuite.test"),
        ];
        let state = IntegrationsState {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            master: None,
            cache: Some(Arc::clone(&self.cache)),
            http: Some(self.http()),
            ponto_http: None,
            env: Arc::new(env.map(|(k, v)| (k.to_owned(), v.to_owned())).into()),
            books: None,
            tenants: Some(self.tenants()),
            github_sync: None,
            connect_internal: None,
            execute_workflow: None,
            merge_internal: None,
        };
        let body = events.to_string();
        let now = (time::OffsetDateTime::now_utc().unix_timestamp() * 1000).to_string();
        let mut mac =
            hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
        mac.update(format!("POSThttps://api.weldsuite.test/webhook/hubspot{body}{now}").as_bytes());
        let signature =
            base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
        let request = Request::post("/webhook/hubspot")
            .header("x-hubspot-signature-v3", signature)
            .header("x-hubspot-request-timestamp", now)
            .body(Body::from(body))
            .expect("request");
        public_router::<()>(state)
            .with_state(())
            .oneshot(request)
            .await
            .expect("answer")
            .status()
    }

    async fn rows(&self, sql: &'static str) -> Vec<Value> {
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "select to_jsonb(r) from ({sql}) r"
        )))
        .fetch_all(&self.db)
        .await
        .expect(sql)
    }

    async fn run(&self, sql: &'static str) {
        sqlx::raw_sql(sql).execute(&self.db).await.expect(sql);
    }

    async fn drop(self) {
        self.db.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "drop schema {} cascade",
            self.schema
        )))
        .execute(&self.admin)
        .await
        .expect("drop schema");
    }
}

fn to(id: i64, label: Option<&str>) -> Value {
    json!({ "toObjectId": id, "associationTypes": [{ "typeId": 1, "label": label }] })
}

const COMPANIES: &str = "select name, website, phone, source from companies \
    where deleted_at is null order by name";
const PEOPLE: &str = "select p.first_name, p.email, p.title, p.in_crm, \
      (select string_agg(c.name || case when pc.is_primary then '*' else '' end, ',' \
         order by c.name) \
       from person_companies pc join companies c on c.id = pc.company_id \
       where pc.person_id = p.id) companies \
    from people p where p.deleted_at is null order by p.email";
const DEALS: &str = "select o.name, trim_scale(o.amount)::text amount, o.currency, o.status, s.name stage, \
      p.name pipeline, o.owner_id owner, c.name company, \
      to_char(o.actual_close_date, 'YYYY-MM-DD') closed \
    from crm_opportunities o left join crm_pipeline_stages s on s.id = o.stage_id \
      left join crm_pipelines p on p.id = o.pipeline left join companies c on c.id = o.customer_id \
    where o.deleted_at is null order by o.name";

async fn seed(install: &Install) {
    install
        .run(
            "insert into integration_connections (id, provider, name, status, direction, \
               oauth_tokens, sync_settings, connected_by) \
             values ('intc_hub', 'hubspot', 'HubSpot', 'active', 'inbound', \
               '{\"accessToken\":\"token\"}', '{\"syncOpportunities\":true}', 'user_ada'); \
             insert into companies (id, name, display_name, website, phone) \
             values ('co_acme', 'Acme BV', 'Acme BV', 'https://www.acme.test/', null); \
             insert into people (id, first_name, display_name, email, title, in_crm) \
             values ('pe_bob', 'Bob', 'Bob', 'Bob@acme.test', null, true);",
        )
        .await;
    install
        .cache
        .put_boxed(
            "hubspot_portal:77",
            r#"[{"workspaceId":"ws_hub","connectionId":"intc_hub"}]"#,
            None,
        )
        .await
        .expect("portal");
    let hub = &install.hub;
    hub.set(
        "companies",
        "501",
        json!({ "name": "Acme Inc.", "domain": "acme.test", "phone": "+31 20 1" }),
    );
    hub.set(
        "companies",
        "502",
        json!({ "name": "Beta", "domain": "beta.test" }),
    );
    hub.set(
        "contacts",
        "601",
        json!({ "firstname": "Robert", "email": "bob@acme.test", "jobtitle": "CEO" }),
    );
    hub.set(
        "contacts",
        "602",
        json!({ "firstname": "Eve", "lastname": "Beta", "email": "eve@beta.test" }),
    );
    hub.link(
        ("contacts", "601"),
        "companies",
        vec![to(501, Some("Primary"))],
    );
    hub.link(
        ("contacts", "602"),
        "companies",
        vec![to(501, None), to(502, Some("Primary"))],
    );
    hub.set(
        "deals",
        "701",
        json!({
            "dealname": "Big deal", "amount": "1200.50", "deal_currency_code": "EUR",
            "pipeline": "default", "dealstage": "new", "closedate": "2027-03-01T00:00:00Z",
        }),
    );
    hub.set(
        "deals",
        "702",
        json!({
            "dealname": "Old deal", "amount": "10", "deal_currency_code": "EUR",
            "pipeline": "default", "dealstage": "closedwon", "closedate": "2025-02-01T00:00:00Z",
        }),
    );
    hub.link(
        ("deals", "701"),
        "companies",
        vec![to(502, Some("Primary"))],
    );
    hub.link(("deals", "701"), "contacts", vec![to(602, None)]);
}

#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one install, from first sync to delivery"
)]
async fn records_come_in_once_and_changes_follow() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let install = Install::new(&url).await;
    seed(&install).await;
    install.sync().await;

    // What was there is linked and only its empty fields are filled.
    let companies = json!([
        { "name": "Acme BV", "website": "https://www.acme.test/", "phone": "+31 20 1", "source": null },
        { "name": "Beta", "website": "https://beta.test", "phone": null, "source": "hubspot" },
    ]);
    let people = json!([
        { "first_name": "Bob", "email": "Bob@acme.test", "title": "CEO", "in_crm": true,
          "companies": "Acme BV*" },
        { "first_name": "Eve", "email": "eve@beta.test", "title": null, "in_crm": true,
          "companies": "Acme BV,Beta*" },
    ]);
    let old_deal = json!({
        "name": "Old deal", "amount": "10", "currency": "EUR", "status": "won",
        "stage": "Closed won", "pipeline": "Sales Pipeline (HubSpot)", "owner": "user_ada",
        "company": null, "closed": "2025-02-01",
    });
    let deals = json!([
        { "name": "Big deal", "amount": "1200.5", "currency": "EUR", "status": "open",
          "stage": "New", "pipeline": "Sales Pipeline (HubSpot)", "owner": "user_ada",
          "company": "Beta", "closed": null },
        old_deal,
    ]);
    assert_eq!(json!(install.rows(COMPANIES).await), companies);
    assert_eq!(json!(install.rows(PEOPLE).await), people);
    assert_eq!(json!(install.rows(DEALS).await), deals);

    // Again: nothing changed, nothing added.
    install.sync().await;
    assert_eq!(json!(install.rows(COMPANIES).await), companies);
    assert_eq!(json!(install.rows(DEALS).await), deals);
    let logs = install
        .rows(
            "select items_created created, items_updated updated, items_skipped skipped, \
               items_failed failed from sync_logs order by started_at",
        )
        .await;
    assert_eq!(
        json!(logs),
        json!([
            { "created": 4, "updated": 2, "skipped": 0, "failed": 0 },
            { "created": 0, "updated": 0, "skipped": 6, "failed": 0 },
        ])
    );

    // A delivery: a company renamed, a deal won, a contact added; what was
    // deleted in WeldCRM stays deleted, and what HubSpot deletes stays.
    install
        .run("update companies set deleted_at = now() where name = 'Beta'")
        .await;
    let hub = &install.hub;
    hub.set(
        "companies",
        "501",
        json!({ "name": "Acme NV", "domain": "acme.test" }),
    );
    hub.set(
        "companies",
        "502",
        json!({ "name": "Beta 2", "domain": "beta.test" }),
    );
    hub.set(
        "contacts",
        "603",
        json!({ "firstname": "Zoe", "email": "zoe@acme.test" }),
    );
    hub.link(
        ("contacts", "603"),
        "companies",
        vec![to(501, Some("Primary"))],
    );
    hub.set(
        "deals",
        "701",
        json!({ "dealname": "Big deal", "amount": "1300", "pipeline": "default",
                "dealstage": "closedwon" }),
    );
    let event = |id: i64, object: &str, what: &str| json!({ "portalId": 77, "objectId": id, "objectTypeId": object, "subscriptionType": what });
    let events = json!([
        event(501, "0-2", "object.propertyChange"),
        event(502, "0-2", "object.propertyChange"),
        event(603, "0-1", "object.creation"),
        event(601, "0-1", "object.deletion"),
        event(701, "0-3", "object.propertyChange"),
        { "portalId": 99, "objectId": 1, "objectTypeId": "0-1",
          "subscriptionType": "object.creation" },
    ]);
    assert_eq!(
        install.deliver(&events, &random_token(16)).await,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(json!(install.rows(DEALS).await)[0]["status"], "open");

    // Not while a sync is writing.
    install
        .cache
        .put_boxed("hubspot_lock:intc_hub", "1", None)
        .await
        .expect("lock");
    assert_eq!(
        install.deliver(&events, &install.secret).await,
        StatusCode::SERVICE_UNAVAILABLE
    );
    install
        .cache
        .delete_boxed("hubspot_lock:intc_hub")
        .await
        .expect("unlock");

    assert_eq!(
        install.deliver(&events, &install.secret).await,
        StatusCode::OK
    );
    assert_eq!(
        json!(install.rows(COMPANIES).await),
        json!([{ "name": "Acme NV", "website": "https://acme.test", "phone": "+31 20 1",
                 "source": null }])
    );
    let names: Vec<Value> = install
        .rows(PEOPLE)
        .await
        .iter()
        .map(|person| person["first_name"].clone())
        .collect();
    assert_eq!(json!(names), json!(["Bob", "Eve", "Zoe"]));
    let after = install.rows(DEALS).await;
    assert_eq!(
        json!([after[0]["amount"], after[0]["status"], after[0]["stage"]]),
        json!(["1300", "won", "Closed won"])
    );
    assert_eq!(after[1], old_deal);

    // A stage HubSpot gets later is added next to the ones that came in.
    hub.set(
        "stages",
        "talks",
        json!({ "id": "talks", "label": "Talks", "displayOrder": 2,
                "metadata": { "isClosed": "false", "probability": "0.5" } }),
    );
    hub.set(
        "deals",
        "701",
        json!({ "dealname": "Big deal", "amount": "1300", "pipeline": "default",
                "dealstage": "talks" }),
    );
    let events = json!([event(701, "0-3", "object.propertyChange")]);
    assert_eq!(
        install.deliver(&events, &install.secret).await,
        StatusCode::OK
    );
    assert_eq!(install.rows(DEALS).await[0]["stage"], "Talks");
    let stages = install
        .rows(
            "select s.name from crm_pipeline_stages s join crm_pipelines p on p.id = s.pipeline \
             where p.name = 'Sales Pipeline (HubSpot)' order by s.position, s.name",
        )
        .await;
    assert_eq!(
        json!(stages),
        json!([{ "name": "New" }, { "name": "Closed won" }, { "name": "Talks" }])
    );
    install.drop().await;
}
