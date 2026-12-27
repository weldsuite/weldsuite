//! What a domain costs, as a workspace on a plan for private people sees it
//! (including VAT, the renewal's price too) and as a workspace for work does
//! (before VAT, as ever), through the WeldHost router on the real schema.
//! Plan billing is a stand-in that adds 21%: its own sums are tested in
//! `core-billing/tests/billing_db.rs`.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The rows are on their own TLD, cleaned at
//! the test's start and end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_db::{MasterDb, PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_host::{
    BillingRefusal, CheckoutReturn, DomainBilling, DomainCharge, DomainPayment, HostState,
    RenewalCharge, StartedCheckout,
};
use weldsuite_kit::RequestEnv;
use weldsuite_notifications::Notifier;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

const ORG: &str = "org_host_consumer";
const USER: &str = "user_host_consumer";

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

/// The registrar: every name is free, for €8.05.
struct Registrar;

impl DynOutboundHttp for Registrar {
    fn send(&self, _: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let body = json!({ "available": true, "price": 805, "currency": "EUR" });
        Box::pin(async move { Ok(HttpResponse::new(200, body.to_string().into_bytes())) })
    }
}

/// Plan billing that adds 21% for private people, and remembers the charges.
struct Billing {
    private: bool,
    charged: Mutex<Vec<i64>>,
}

impl DomainBilling for Billing {
    fn consumer_prices<'a>(
        &'a self,
        _: Option<OutboundHttp>,
        _: &'a str,
        nets: &'a [i64],
    ) -> BoxFuture<'a, Result<Option<Vec<i64>>, BillingRefusal>> {
        let prices = self
            .private
            .then(|| nets.iter().map(|net| net + (net * 21 + 50) / 100).collect());
        Box::pin(async move { Ok(prices) })
    }

    fn checkout<'a>(
        &'a self,
        _: Option<OutboundHttp>,
        charge: DomainCharge<'a>,
        _: CheckoutReturn<'a>,
    ) -> BoxFuture<'a, Result<StartedCheckout, BillingRefusal>> {
        let nets = charge.lines.iter().map(|line| line.net);
        self.charged.lock().expect("lock").extend(nets);
        Box::pin(async {
            Ok(StartedCheckout {
                checkout_url: "https://mollie.test/pay/1".to_owned(),
                payment_id: "tr_1".to_owned(),
            })
        })
    }

    fn charge_renewal<'a>(
        &'a self,
        _: Option<OutboundHttp>,
        _: DomainCharge<'a>,
    ) -> BoxFuture<'a, Result<RenewalCharge, BillingRefusal>> {
        unreachable!("nothing is renewed here")
    }

    fn refresh<'a>(
        &'a self,
        _: &'a str,
    ) -> BoxFuture<'a, Result<Option<DomainPayment>, BillingRefusal>> {
        unreachable!("no payment is read back here")
    }
}

fn databases() -> Option<(PgPool, PgPool)> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some((
        master_pool(&master, 2).expect("master pool"),
        master_pool(&tenant, 2).expect("tenant pool"),
    ))
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    sqlx::raw_sql("delete from domain_pricing where tld = '.consumertest'")
        .execute(master)
        .await
        .expect("clean prices");
    sqlx::raw_sql("delete from domains where tld in ('consumertest', 'nopricetest')")
        .execute(tenant)
        .await
        .expect("clean domains");
}

/// `/api/domains` for a member who may do everything with domains.
fn app(master: &PgPool, tenant: &PgPool, billing: &Arc<Billing>) -> Router {
    let state = HostState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        http: None,
        tenants: None,
        billing: Some(Arc::clone(billing) as Arc<dyn DomainBilling>),
        notifier: Notifier::default(),
        forwarding: None,
        certificates: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["read", "create", "update"]
            .map(|action| format!("domains:{action}"))
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let env = RequestEnv(Arc::new(HashMap::from(
        [
            ("REALTIME_REGISTER_API_KEY", "key"),
            ("REALTIME_REGISTER_CUSTOMER", "customer"),
            ("REALTIME_REGISTER_OTE", "true"),
            ("REALTIME_REGISTER_CONTACT_ADMIN", "admin"),
            ("HETZNER_DNS_API_TOKEN", "token"),
        ]
        .map(|(name, value)| (name.to_owned(), value.to_owned())),
    )));
    let (master, tenant) = (master.clone(), tenant.clone());
    let api: Router = weldsuite_host::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_host_consumer".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_host_consumer".to_owned(),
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
                extensions.insert(OutboundHttp(Arc::new(Registrar)));
                next.run(request)
            },
        ))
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

fn billing(private: bool) -> Arc<Billing> {
    Arc::new(Billing {
        private,
        charged: Mutex::default(),
    })
}

/// One scenario on one TLD: its rows are shared by both workspaces.
#[tokio::test]
async fn private_people_see_and_pay_prices_including_vat() {
    let Some((master, tenant)) = databases() else {
        eprintln!("test databases not set; skipping");
        return;
    };
    clean(&master, &tenant).await;
    // €8.05 at the registrar and €2 on top is €11 a year, then €15.
    sqlx::raw_sql(
        "insert into domain_pricing
             (id, tld, registration_price, renewal_price, transfer_price, currency, markup_amount)
         values ('dpr_consumertest', '.consumertest', 8.05, 12.10, 8.05, 'EUR', 200)",
    )
    .execute(&master)
    .await
    .expect("seed prices");
    sqlx::raw_sql(
        "insert into domains (id, name, tld, full_domain, status, registrar) values
           ('dom_consumer_own', 'own', 'consumertest', 'own.consumertest', 'active', 'realtimeregister'),
           ('dom_consumer_ext', 'ext', 'consumertest', 'ext.consumertest', 'active', 'external'),
           ('dom_consumer_nop', 'own', 'nopricetest', 'own.nopricetest', 'active', 'realtimeregister')",
    )
    .execute(&tenant)
    .await
    .expect("seed domains");

    let private_billing = billing(true);
    let private = app(&master, &tenant, &private_billing);
    let work_billing = billing(false);
    let work = app(&master, &tenant, &work_billing);
    let names = json!({ "domains": ["a.consumertest", "b.consumertest"] });

    // Private: both prices including VAT, on every row.
    let (status, body) = call(&private, "POST", "/api/domains/check", Some(names.clone())).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for row in [&body["data"][0], &body["data"][1]] {
        assert_eq!(row["price"], 1331, "{body}");
        assert_eq!(row["renewalPrice"], 1815, "{body}");
        assert_eq!(row["priceIncludesVat"], true, "{body}");
    }
    // For work: before VAT, and nothing new in the answer.
    let (status, body) = call(&work, "POST", "/api/domains/check", Some(names)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["price"], 1100, "{body}");
    assert!(body["data"][0].get("renewalPrice").is_none(), "{body}");
    assert!(body["data"][0].get("priceIncludesVat").is_none(), "{body}");

    // The renewal's price: only for a domain WeldHost renews.
    let quote = async |app: &Router, id: &str| {
        let (status, body) = call(
            app,
            "GET",
            &format!("/api/domains/{id}/renewal-price"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["data"].clone()
    };
    assert_eq!(
        quote(&private, "dom_consumer_own").await,
        json!({ "price": 1815, "currency": "EUR", "priceIncludesVat": true })
    );
    assert_eq!(
        quote(&work, "dom_consumer_own").await,
        json!({ "price": 1500, "currency": "EUR", "priceIncludesVat": false })
    );
    assert!(quote(&private, "dom_consumer_ext").await["price"].is_null());
    assert!(quote(&private, "dom_consumer_nop").await["price"].is_null());
    let (status, _) = call(&private, "GET", "/api/domains/none/renewal-price", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Another total than the one shown: nothing is charged or written.
    let order = |total: i64| json!({ "domains": ["a.consumertest", "b.consumertest"], "expectedTotal": total });
    let (status, body) = call(&private, "POST", "/api/domains/checkout", Some(order(2200))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "PRICE_CHANGED");
    assert!(private_billing.charged.lock().expect("lock").is_empty());
    let pending: i64 = sqlx::query_scalar(
        "select count(*) from domains where full_domain in ('a.consumertest', 'b.consumertest')",
    )
    .fetch_one(&tenant)
    .await
    .expect("count");
    assert_eq!(pending, 0);

    // The total shown is the total charged; billing adds the VAT to the nets.
    let (status, body) = call(
        &private,
        "POST",
        "/api/domains/checkout",
        Some(order(2 * 1331)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(*private_billing.charged.lock().expect("lock"), [1100, 1100]);

    // A workspace for work isn't held to a total, sent or not.
    let (status, body) = call(&work, "POST", "/api/domains/checkout", Some(order(1))).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(*work_billing.charged.lock().expect("lock"), [1100, 1100]);

    clean(&master, &tenant).await;
}
