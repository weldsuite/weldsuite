//! Plan billing on the real schema (`WELDSUITE_TEST_MASTER_URL` and
//! `WELDSUITE_TEST_TENANT_URL`, built by `scripts/rust-test-db.ts`; skipped
//! without them), against a recorded Mollie and an issuer that only counts:
//! a checkout, its first payment, renewals on the anchor, a prorated seat
//! upgrade, a scheduled decrease, a failed renewal, past due, the end of
//! the grace period on Free, a credit top-up priced with VAT on top,
//! WeldReach inboxes on the plan (pro rata between anchors, on each anchor),
//! and every invoice emailed to the billing owners exactly once (a send
//! nobody took retried by the renewal job). And a workspace that moved from
//! Global without a payment method: warned once before its renewal, asked
//! for one when the renewal is refused, and paying through the pay link.
//! And the monthly invoice of the storefront fees Mollie collected. And a
//! new workspace's card trial (ADR BILL-020): started by a card, changed for
//! free, its billing owners reminded once seven days before its end, charged
//! when it ends, and ended without Free to fall back to, with an email that
//! says when the workspace will be deleted; a cancelled trial gets no
//! reminder, and that email when it ends. And staff moving a paying
//! workspace to another plan at a price of their own (ADR BILL-021): now,
//! nothing charged, the renewal charging their price. And a partner's customer
//! WeldSuite collects from: only the partner's plan, at its price, by the
//! month, from the trial to renewals after the price changed. And phone numbers on
//! the plan's charge (ADR CALL-014): charged when bought and invoiced once
//! delivered, refunded when they can't be ordered, billed on each anchor and,
//! when credits stop paying them, between anchors, and pulled back when the
//! plan ends unpaid.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use time::macros::datetime;
use weldsuite_core_billing::consumer;
use weldsuite_core_billing::engine::{self, Actor, CheckoutAnswer, CheckoutInput};
use weldsuite_core_billing::extras::{self, ExtraSet};
use weldsuite_core_billing::free;
use weldsuite_core_billing::moved::open_account;
use weldsuite_core_billing::numbers::stranded_numbers;
use weldsuite_core_billing::period::Cycle;
use weldsuite_core_billing::renewals::run_renewals;
use weldsuite_core_billing::resale::change_terms;
use weldsuite_core_billing::staff::{Applied, PlanChange, Refusal, change_plan};
use weldsuite_core_billing::trial::{self, TrialMethod};
use weldsuite_core_billing::{
    AddonSource, BillingError, BillingMail, BillingMailKind, BillingMailer, BillingSettings,
    BillingState, ConsumerMail, ConsumerMailKind, DomainChargeRequest, DomainLineInput,
    DomainPaymentKind, DomainReturn, InboxCharge, InvoiceIssuer, InvoiceMail, IssueRequest,
    IssuedInvoice, Language, Line, LineKind, MovedAccount, NumberAdded, NumberCharge, NumberPayer,
    Settled, TopUpRequest, Treatment, TrialMail, TrialMailKind, UsageMail, WalletMail,
    WalletMailKind, charge_inbox_added, charge_number_added, consumer_domain_prices,
    domain_checkout, inbox_line, number_billing, number_delivered, plan_pays_numbers, quote_top_up,
    refund_number, settle_payment,
};
use weldsuite_core_domain::plan_extras::ExtraKind;
use weldsuite_core_domain::storage_quota::storage_limit;
use weldsuite_db::OrmConn;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, MemoryIdentity, Organization,
    OutboundHttp, PortError,
};

const WS: &str = "ws_billingdb1";
const ORG: &str = "org_billingdb1";
const PLAN: &str = "plan_billingdb_business";
/// Family, and the free plan of private people.
const FAMILY: &str = "plan_billingdb_family";
const PERSONAL_FREE: &str = "plan_billingdb_pfree";
const FREE: &str = "plan_billingdb_free";
const MOVED: &str = "ws_billingdb2";

/// The tests share the tenant database (whose first `workspace_settings`
/// row is the billing details) and each runs the renewal job over every
/// account: one at a time.
async fn serial() -> tokio::sync::MutexGuard<'static, ()> {
    static SERIAL: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    SERIAL
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await
}

async fn databases() -> Option<(PgPool, PgPool)> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some((
        PgPool::connect(&master).await.expect("master"),
        PgPool::connect(&tenant).await.expect("tenant"),
    ))
}

/// The Mollie customer the fake makes for `workspace_id` (`cst_` and letters
/// or digits only).
fn customer_of(workspace_id: &str) -> String {
    let id: String = workspace_id
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect();
    format!("cst_{id}")
}

/// Mollie as the tests set it: customers, payments (first ones open on a
/// checkout, recurring ones in `recurring_status`), read back as stored.
#[derive(Default)]
struct FakeMollie {
    payments: Mutex<HashMap<String, Value>>,
    next: Mutex<u32>,
    recurring_status: Mutex<String>,
    created: Mutex<Vec<Value>>,
    /// The refunds asked for: the payment and the refund.
    refunds: Mutex<Vec<(String, Value)>>,
}

impl FakeMollie {
    fn set(&self, id: &str, patch: &Value) {
        let mut payments = self.payments.lock().expect("lock");
        let payment = payments.get_mut(id).expect("payment");
        for (key, value) in patch.as_object().expect("object") {
            payment[key] = value.clone();
        }
    }

    fn last_created(&self) -> Value {
        self.created
            .lock()
            .expect("lock")
            .last()
            .cloned()
            .expect("a payment")
    }

    /// The refunds of payment `id`, in order.
    fn refunds_of(&self, id: &str) -> Vec<Value> {
        self.refunds
            .lock()
            .expect("lock")
            .iter()
            .filter(|(payment, _)| payment == id)
            .map(|(_, refund)| refund.clone())
            .collect()
    }
}

impl DynOutboundHttp for FakeMollie {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let answer =
            |status: u16, body: Value| Ok(HttpResponse::new(status, body.to_string().into_bytes()));
        let path = request
            .url
            .trim_start_matches("https://api.mollie.test/v2")
            .to_owned();
        let result = match (request.method.as_str(), path.as_str()) {
            ("POST", "/customers") => {
                let body: Value =
                    serde_json::from_slice(request.body.as_deref().unwrap_or_default())
                        .expect("json");
                // One customer per workspace (`customer_id` is unique).
                let workspace = body["metadata"]["workspaceId"]
                    .as_str()
                    .unwrap_or("billingdb");
                answer(201, json!({ "id": customer_of(workspace) }))
            }
            ("POST", "/payments") => {
                let body: Value =
                    serde_json::from_slice(request.body.as_deref().unwrap_or_default())
                        .expect("json");
                let mut next = self.next.lock().expect("lock");
                *next += 1;
                let id = format!("tr_billingdb{next}");
                let recurring = body["sequenceType"] == "recurring";
                let status = if recurring {
                    self.recurring_status.lock().expect("lock").clone()
                } else {
                    "open".to_owned()
                };
                let payment = json!({
                    "id": id,
                    "status": status,
                    "amount": body["amount"],
                    "metadata": body["metadata"],
                    "sequenceType": body["sequenceType"],
                    "customerId": body["customerId"],
                    "mandateId": body["mandateId"],
                    "method": if recurring { json!("creditcard") } else { Value::Null },
                    "paidAt": if status == "paid" { json!("2026-12-14T10:00:00+00:00") } else { Value::Null },
                    "_links": { "checkout": { "href": format!("https://www.mollie.test/checkout/{id}") } },
                });
                self.created.lock().expect("lock").push(body);
                self.payments
                    .lock()
                    .expect("lock")
                    .insert(id, payment.clone());
                answer(201, payment)
            }
            // As Mollie: the payment shows what was refunded of it at once.
            ("POST", p) if p.starts_with("/payments/") && p.ends_with("/refunds") => {
                let body: Value =
                    serde_json::from_slice(request.body.as_deref().unwrap_or_default())
                        .expect("json");
                let id = p
                    .trim_start_matches("/payments/")
                    .trim_end_matches("/refunds")
                    .to_owned();
                let mut refunds = self.refunds.lock().expect("lock");
                let refund = json!({
                    "id": format!("re_billingdb{}", refunds.len() + 1),
                    "status": "pending",
                    "amount": body["amount"],
                    "description": body["description"],
                });
                refunds.push((id.clone(), refund.clone()));
                if let Some(payment) = self.payments.lock().expect("lock").get_mut(&id) {
                    payment["amountRefunded"] = body["amount"].clone();
                }
                answer(201, refund)
            }
            ("GET", p) if p.starts_with("/payments/") && p.contains("/refunds") => {
                let id = p.trim_start_matches("/payments/");
                let id = id.split('/').next().unwrap_or_default();
                answer(
                    200,
                    json!({ "_embedded": { "refunds": self.refunds_of(id) } }),
                )
            }
            ("GET", p) if p.starts_with("/payments/") => {
                let id = p.trim_start_matches("/payments/");
                match self.payments.lock().expect("lock").get(id) {
                    Some(payment) => answer(200, payment.clone()),
                    None => answer(404, json!({ "detail": "no such payment" })),
                }
            }
            ("GET", p) if p.contains("/mandates") => answer(
                200,
                json!({ "_embedded": { "mandates": [
                    { "id": "mdt_billingdb1", "status": "valid", "method": "creditcard",
                      "details": { "cardNumber": "4242", "cardLabel": "Visa" } },
                ] } }),
            ),
            _ => answer(404, json!({ "detail": format!("unexpected {path}") })),
        };
        Box::pin(std::future::ready(result))
    }
}

/// The workspace's live WeldReach inboxes, as the test sets them.
#[derive(Default)]
struct FakeInboxes {
    count: AtomicI64,
}

impl AddonSource for FakeInboxes {
    fn lines<'a>(
        &'a self,
        _workspace_id: &'a str,
        period: (OffsetDateTime, OffsetDateTime),
        language: Language,
    ) -> BoxFuture<'a, Result<Vec<Line>, String>> {
        let count = self.count.load(Ordering::SeqCst);
        let lines = if count > 0 {
            vec![inbox_line(count, period, language)]
        } else {
            Vec::new()
        };
        Box::pin(std::future::ready(Ok(lines)))
    }
}

/// Counts the invoices it is asked for.
#[derive(Default)]
struct CountingIssuer {
    issued: Mutex<Vec<IssueRequest>>,
}

impl InvoiceIssuer for CountingIssuer {
    fn issue_paid<'a>(
        &'a self,
        request: &'a IssueRequest,
    ) -> BoxFuture<'a, Result<IssuedInvoice, String>> {
        let mut issued = self.issued.lock().expect("lock");
        issued.push(request.clone());
        let number = format!("WS-{:04}", issued.len());
        Box::pin(std::future::ready(Ok(IssuedInvoice {
            provider_invoice_id: format!("inv_billingdb{}", issued.len()),
            number,
            document: None,
        })))
    }
}

/// Keeps the emails it is given; refuses invoice emails while `refuse` is
/// set (nobody took them).
#[derive(Default)]
struct RecordingMailer {
    dunning: Mutex<Vec<BillingMail>>,
    invoices: Mutex<Vec<InvoiceMail>>,
    wallet: Mutex<Vec<WalletMail>>,
    usage: Mutex<Vec<UsageMail>>,
    trial: Mutex<Vec<TrialMail>>,
    consumer: Mutex<Vec<ConsumerMail>>,
    refuse: AtomicBool,
}

impl RecordingMailer {
    fn invoice_numbers(&self) -> Vec<String> {
        self.invoices
            .lock()
            .expect("lock")
            .iter()
            .map(|mail| mail.number.clone())
            .collect()
    }
}

impl BillingMailer for RecordingMailer {
    fn send<'a>(&'a self, mail: &'a BillingMail) -> BoxFuture<'a, Result<(), String>> {
        self.dunning.lock().expect("lock").push(mail.clone());
        Box::pin(std::future::ready(Ok(())))
    }

    fn send_invoice<'a>(&'a self, mail: &'a InvoiceMail) -> BoxFuture<'a, Result<(), String>> {
        let result = if self.refuse.load(Ordering::SeqCst) {
            Err("relay down".to_owned())
        } else {
            self.invoices.lock().expect("lock").push(mail.clone());
            Ok(())
        };
        Box::pin(std::future::ready(result))
    }

    fn send_wallet<'a>(&'a self, mail: &'a WalletMail) -> BoxFuture<'a, Result<(), String>> {
        self.wallet.lock().expect("lock").push(mail.clone());
        Box::pin(std::future::ready(Ok(())))
    }

    fn send_usage<'a>(&'a self, mail: &'a UsageMail) -> BoxFuture<'a, Result<(), String>> {
        self.usage.lock().expect("lock").push(mail.clone());
        Box::pin(std::future::ready(Ok(())))
    }

    fn send_trial<'a>(&'a self, mail: &'a TrialMail) -> BoxFuture<'a, Result<(), String>> {
        self.trial.lock().expect("lock").push(mail.clone());
        Box::pin(std::future::ready(Ok(())))
    }

    fn send_consumer<'a>(&'a self, mail: &'a ConsumerMail) -> BoxFuture<'a, Result<(), String>> {
        let result = if self.refuse.load(Ordering::SeqCst) {
            Err("relay down".to_owned())
        } else {
            self.consumer.lock().expect("lock").push(mail.clone());
            Ok(())
        };
        Box::pin(std::future::ready(result))
    }
}

/// The numbers of the invoices the issuer made, in order.
fn issued_numbers(issuer: &CountingIssuer) -> Vec<String> {
    (1..=issuer.issued.lock().expect("lock").len())
        .map(|n| format!("WS-{n:04}"))
        .collect()
}

async fn exec(db: &PgPool, sql: &'static str, binds: &[&str]) {
    let mut query = sqlx::query(sql);
    for bind in binds {
        query = query.bind(*bind);
    }
    query
        .execute(db)
        .await
        .unwrap_or_else(|e| panic!("{sql}: {e}"));
}

async fn reset(master: &PgPool, tenant: &PgPool) {
    clear(master, WS).await;
    clear(master, MOVED).await;
    // Every settings row, not just this test's: the buyer is the workspace's
    // oldest row (`buyer.rs`), and CI runs every crate's database tests on one
    // database, so a row an earlier test left would be read instead of the
    // seeded one.
    exec(tenant, "delete from workspace_settings", &[]).await;
}

/// Everything master holds for `workspace_id`.
async fn clear(master: &PgPool, workspace_id: &str) {
    for sql in [
        "delete from billing_payments where workspace_id = $1",
        "delete from billing_invoices where workspace_id = $1",
        "delete from billing_accounts where workspace_id = $1",
        "delete from credit_transactions where workspace_id = $1",
        "delete from workspace_credits where workspace_id = $1",
        "delete from usage_meters where workspace_id = $1",
        "delete from commerce_platform_fees where workspace_id = $1",
        "delete from user_workspaces where workspace_id = $1",
        "delete from workspace_app_access where workspace_id = $1",
        "delete from workspace_due_index where workspace_id = $1",
        "delete from workspaces where id = $1",
    ] {
        exec(master, sql, &[workspace_id]).await;
    }
    exec(
        master,
        "delete from phone_number_registry where clerk_org_id in ($1, $2)",
        &[workspace_id, ORG],
    )
    .await;
}

/// Business (€25 per seat per month) and Free.
async fn seed_plans(master: &PgPool) {
    exec(
        master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, included_users,
             max_users, monthly_credits, sort_order, is_active)
         values ($1, 'Business', 'billingdb-business', 25, 264, 'EUR', 0, null, 100, 2, true)
         on conflict (id) do update set price_monthly = 25, price_yearly = 264, monthly_credits = 100,
             features = null",
        &[PLAN],
    )
    .await;
    // The Free plan the end of a subscription moves to (`slug = 'free'`). The
    // master database is shared with the other crates' tests, so it is the
    // same Free plan core-onboarding's test expects (one user, 100 credits),
    // whichever test makes it first.
    exec(
        master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, max_users,
             monthly_credits, sort_order)
         values ($1, 'Free', 'free', 0, 0, 'EUR', 1, 100, 0)
         on conflict do nothing",
        &[FREE],
    )
    .await;
}

/// The billing details: Dutch, billed to billing@billingdb.test.
async fn seed_details(tenant: &PgPool) {
    exec(
        tenant,
        "insert into workspace_settings (id, legal_name, email, address_line_1, city, postal_code, country, language)
         values ('wss_billingdb1', 'Billing DB B.V.', 'billing@billingdb.test', 'Keizersgracht 1',
                 'Amsterdam', '1015 AA', 'NL', 'nl')",
        &[],
    )
    .await;
}

async fn seed(master: &PgPool, tenant: &PgPool) {
    seed_plans(master).await;
    exec(
        master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active, paid_plan_required)
         values ($1, $2, 'Billing DB', 'billing-db-test', (select id from plans where slug = 'free'), true, false)",
        &[WS, ORG],
    )
    .await;
    // WeldReach, approved: its billing status follows the plan.
    exec(
        master,
        "insert into workspace_app_access (id, workspace_id, app_code, status)
         values ('waa_billingdb1', $1, 'weldreach', 'approved')",
        &[WS],
    )
    .await;
    seed_details(tenant).await;
}

fn state(
    master: &PgPool,
    tenant: &PgPool,
    mollie: &Arc<FakeMollie>,
    issuer: &Arc<CountingIssuer>,
    inboxes: &Arc<FakeInboxes>,
    mailer: &Arc<RecordingMailer>,
) -> BillingState {
    let settings = BillingSettings::from_lookup(&|name: &str| {
        match name {
            "BILLING_PROVIDER" => Some("mollie"),
            "MOLLIE_API_KEY" => Some("test_billingdb"),
            "MOLLIE_API_URL" => Some("https://api.mollie.test/v2"),
            "PUBLIC_URL" => Some("https://app.weldsuite.test"),
            "BILLING_ISSUER_WORKSPACE_ID" => Some("ws_issuer"),
            "BILLING_PAY_LINK_KEY" => Some("0123456789abcdef0123456789abcdef"),
            _ => None,
        }
        .map(str::to_owned)
    })
    .expect("valid")
    .expect("on");
    let tenant = tenant.clone();
    let tenants: weldsuite_core_billing::TenantDatabases = Arc::new(move |_| {
        let tenant = tenant.clone();
        Box::pin(async move { Ok(tenant) })
    });
    BillingState::new(
        master.clone(),
        settings,
        Some(OutboundHttp(Arc::clone(mollie) as Arc<dyn DynOutboundHttp>)),
        None,
        Some(tenants),
        None,
        Arc::clone(issuer) as Arc<dyn InvoiceIssuer>,
        Some(Arc::clone(mailer) as Arc<dyn BillingMailer>),
    )
    .with_addons(Arc::clone(inboxes) as Arc<dyn AddonSource>)
}

async fn workspace(master: &PgPool) -> Value {
    sqlx::query_scalar(
        "select jsonb_build_object('plan', plan_id, 'seats', purchased_seats,
             'status', subscription_status, 'cycle', subscription_cycle,
             'start', to_char(subscription_current_period_start, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
             'end', to_char(subscription_current_period_end, 'YYYY-MM-DD\"T\"HH24:MI:SS'))
         from workspaces where id = $1",
    )
    .bind(WS)
    .fetch_one(master)
    .await
    .expect("workspace")
}

/// WeldReach's billing status for the workspace.
async fn reach_billing(master: &PgPool) -> String {
    sqlx::query_scalar(
        "select billing_status from workspace_app_access where workspace_id = $1 and app_code = 'weldreach'",
    )
    .bind(WS)
    .fetch_one(master)
    .await
    .expect("app access")
}

async fn account(master: &PgPool) -> Value {
    sqlx::query_scalar("select to_jsonb(a) from billing_accounts a where workspace_id = $1")
        .bind(WS)
        .fetch_one(master)
        .await
        .expect("account")
}

async fn pay(state: &BillingState, mollie: &FakeMollie, id: &str, now: OffsetDateTime) -> Settled {
    let card = json!({ "cardNumber": "4242", "cardLabel": "Visa" });
    pay_by(state, mollie, id, now, "creditcard", &card).await
}

/// [`pay`] by `method`, with its `details`.
async fn pay_by(
    state: &BillingState,
    mollie: &FakeMollie,
    id: &str,
    now: OffsetDateTime,
    method: &str,
    details: &Value,
) -> Settled {
    mollie.set(
        id,
        &json!({
            "status": "paid",
            "mandateId": "mdt_billingdb1",
            "method": method,
            "details": details,
            "paidAt": weldsuite_core_billing::period::iso(now),
        }),
    );
    let http = state.http.clone().expect("http");
    let payment = state.mollie.payment(&http, id).await.expect("payment");
    settle_payment(state, &payment, now).await.expect("settled")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one subscription, start to end
async fn a_subscription_from_checkout_to_free() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };

    // 1. Checkout: a first payment for 3 seats × €25 + 21% VAT.
    let t0 = datetime!(2026-11-14 10:00:00 UTC);
    let answer = engine::checkout(
        &state,
        &master,
        None,
        &actor,
        &CheckoutInput {
            plan_id: PLAN.to_owned(),
            seats: 3,
            cycle: Cycle::Monthly,
            success_url: None,
            cancel_url: None,
        },
        t0,
    )
    .await
    .expect("checkout");
    let CheckoutAnswer::Redirect(url) = answer else {
        panic!("a new subscription pays on the checkout: {answer:?}");
    };
    assert!(
        url.starts_with("https://www.mollie.test/checkout/"),
        "{url}"
    );
    let first = mollie.last_created();
    assert_eq!(first["sequenceType"], "first");
    assert_eq!(first["amount"]["value"], "90.75", "3 × €25 + 21%");
    assert!(
        first["redirectUrl"]
            .as_str()
            .unwrap_or_default()
            .contains("checkout=bpy_")
    );
    // Nothing changes before it is paid.
    assert_eq!(workspace(&master).await["seats"], 0);

    // 2. Paid: active, 3 seats, a month on the anchor, credits, an invoice.
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::Activated
    );
    // A second delivery changes nothing.
    assert!(matches!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::Recorded(_)
    ));
    let ws = workspace(&master).await;
    assert_eq!(ws["plan"], PLAN);
    assert_eq!(ws["seats"], 3);
    assert_eq!(ws["status"], "active");
    assert_eq!(ws["end"], "2026-12-14T10:00:00");
    let acc = account(&master).await;
    assert_eq!(acc["mandate_id"], "mdt_billingdb1");
    assert_eq!(acc["unit_amount"], 2500);
    assert_eq!(acc["anchor_day"], 14);
    let balance: i32 =
        sqlx::query_scalar("select current_balance from workspace_credits where workspace_id = $1")
            .bind(WS)
            .fetch_one(&master)
            .await
            .expect("credits");
    assert_eq!(balance, 100, "the plan's monthly credits");
    assert_eq!(issuer.issued.lock().expect("lock").len(), 1);
    let invoices: i64 =
        sqlx::query_scalar("select count(*) from billing_invoices where workspace_id = $1")
            .bind(WS)
            .fetch_one(&master)
            .await
            .expect("invoices");
    assert_eq!(invoices, 1);
    // Emailed once to the billing owners, the second delivery included, in
    // the workspace's language.
    {
        let sent = mailer.invoices.lock().expect("lock");
        assert_eq!(sent.len(), 1, "one email per invoice");
        let mail = &sent[0];
        assert_eq!(mail.number, "WS-0001");
        assert_eq!(mail.recipients, vec!["billing@billingdb.test".to_owned()]);
        assert_eq!(mail.language, Language::parse(Some("nl")));
        assert_eq!(mail.workspace_name, "Billing DB");
        assert_eq!(mail.amount, "€ 90,75");
        assert_eq!(mail.treatment, Treatment::Domestic);
        assert_eq!((mail.tax.as_str(), mail.rate.as_str()), ("€ 15,75", "21"));
        assert_eq!(
            mail.billing_url,
            "https://app.weldsuite.test/settings/billing"
        );
        assert_ne!(mail.date, "");
    }

    // 3. Two more seats on day 11 of 30: prorated on the mandate, at once.
    let t1 = datetime!(2026-11-24 09:00:00 UTC);
    let answer = engine::set_seats(&state, &master, None, &actor, 5, t1)
        .await
        .expect("seats");
    assert_eq!(
        answer,
        CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: 5
        }
    );
    let proration = mollie.last_created();
    assert_eq!(proration["sequenceType"], "recurring");
    assert_eq!(proration["mandateId"], "mdt_billingdb1");
    // 2 × €25 × 20/30 days = €33.33, + 21% = €40.33.
    assert_eq!(proration["amount"]["value"], "40.33");
    assert_eq!(workspace(&master).await["seats"], 5);

    // 3b. A WeldReach inbox the same day: the rest of the month on the
    // mandate, €8.00 × 20/30 = €5.33, + 21% = €6.45.
    let added = charge_inbox_added(&state, WS, Some("user_billingdb"), "rmbx_1", 1, t1)
        .await
        .expect("inbox charged");
    assert!(matches!(added, InboxCharge::Charged { .. }), "{added:?}");
    let inbox = mollie.last_created();
    assert_eq!(inbox["sequenceType"], "recurring");
    assert_eq!(inbox["amount"]["value"], "6.45");
    inboxes.count.store(1, Ordering::SeqCst);
    // The same create again: its charge already pays this month's slot, so
    // nothing new goes to Mollie.
    let sent = mollie.created.lock().expect("lock").len();
    assert_eq!(
        charge_inbox_added(&state, WS, Some("user_billingdb"), "rmbx_1", 1, t1)
            .await
            .expect("covered"),
        InboxCharge::Covered
    );
    // Deleted and another added: this month's slot is already paid.
    assert_eq!(
        charge_inbox_added(&state, WS, Some("user_billingdb"), "rmbx_2", 1, t1)
            .await
            .expect("covered"),
        InboxCharge::Covered
    );
    assert_eq!(mollie.created.lock().expect("lock").len(), sent);
    // A second inbox whose payment fails at once isn't added, and its charge
    // pays for no slot: the next one is charged, not covered.
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    assert!(matches!(
        charge_inbox_added(&state, WS, None, "rmbx_x", 2, t1).await,
        Err(BillingError::Api(_))
    ));
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    assert!(matches!(
        charge_inbox_added(&state, WS, None, "rmbx_y", 2, t1).await,
        Ok(InboxCharge::Charged { .. })
    ));
    assert_eq!(mollie.last_created()["amount"]["value"], "6.45");
    inboxes.count.store(2, Ordering::SeqCst);

    // 4. One seat fewer waits for the period end.
    let answer = engine::set_seats(&state, &master, None, &actor, 4, t1)
        .await
        .expect("decrease");
    assert!(
        matches!(
            answer,
            CheckoutAnswer::Changed {
                scheduled: true,
                ..
            }
        ),
        "{answer:?}"
    );
    assert_eq!(workspace(&master).await["seats"], 5, "until the period end");

    // 5. The anchor: the scheduled 4 seats are billed for the next month.
    let t2 = datetime!(2026-12-14 10:30:00 UTC);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.charged, 1, "{report:?}");
    assert_eq!(report.failed, 0, "{report:?}");
    let renewal = mollie.last_created();
    assert_eq!(renewal["sequenceType"], "recurring");
    // 4 × €25 and the two inboxes, €8.00 each, + 21%.
    assert_eq!(
        renewal["amount"]["value"], "140.36",
        "(4 × €25 + 2 × €8) + 21%"
    );
    let ws = workspace(&master).await;
    assert_eq!(ws["seats"], 4);
    assert_eq!(ws["end"], "2027-01-14T10:00:00");
    // Running again in the same hour charges nothing twice.
    let again = run_renewals(&state, t2).await;
    assert_eq!(again.charged, 0, "{again:?}");
    // Every invoice so far (checkout, proration, inboxes, renewal) was
    // emailed once, as it was issued; the job had none left to send.
    assert_eq!(mailer.invoice_numbers(), issued_numbers(&issuer));
    assert_eq!(again.invoices_mailed, 0, "{again:?}");
    // The anchor paid the inbox for the new month: adding it back is covered.
    assert_eq!(
        charge_inbox_added(&state, WS, None, "rmbx_3", 1, t2)
            .await
            .expect("covered"),
        InboxCharge::Covered
    );

    // 6. The next renewal fails: past due, the plan keeps working.
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    let t3 = datetime!(2027-01-14 10:30:00 UTC);
    let report = run_renewals(&state, t3).await;
    assert_eq!(report.past_due, 1, "{report:?}");
    assert_eq!(workspace(&master).await["status"], "past_due");
    assert!(account(&master).await["past_due_payment_id"].is_string());
    // No new inbox while a charge is open.
    assert!(matches!(
        charge_inbox_added(&state, WS, None, "rmbx_4", 2, t3).await,
        Err(BillingError::Api(_))
    ));

    // 7. Fourteen days later, still unpaid: Free.
    let t4 = datetime!(2027-01-29 11:00:00 UTC);
    let report = run_renewals(&state, t4).await;
    assert_eq!(report.ended, 1, "{report:?}");
    let ws = workspace(&master).await;
    assert_eq!(ws["status"], "canceled");
    assert_eq!(ws["seats"], 0);
    assert!(ws["end"].is_null());
    let free: String = sqlx::query_scalar("select id from plans where slug = 'free'")
        .fetch_one(&master)
        .await
        .expect("free");
    assert_eq!(ws["plan"], free);
    assert!(account(&master).await["next_charge_at"].is_null());
    // On Free, inboxes need a paid plan again, and the ones there pause.
    assert!(matches!(
        charge_inbox_added(&state, WS, None, "rmbx_5", 2, t4).await,
        Err(BillingError::Api(_))
    ));
    assert_eq!(reach_billing(&master).await, "canceled");
    // A new paid plan (or a comp) resumes them.
    let mut connection = master.acquire().await.expect("connection");
    weldsuite_core_billing::addons::resume_inboxes(&mut connection, WS)
        .await
        .expect("resumed");
    drop(connection);
    assert_eq!(reach_billing(&master).await, "active");

    // 8. A credit top-up: its €10 price is before VAT, so €12.10 is charged,
    // and once paid it is invoiced like a plan charge (no plan needed).
    let top_up = TopUpRequest {
        checkout_id: "ctp_billingdb1",
        workspace_id: WS,
        user_id: "user_billingdb",
        credits: 1000,
        net: 1000,
        currency: "EUR",
    };
    let quoted = quote_top_up(&state, &top_up).await.expect("quote");
    assert_eq!(quoted.gross, 1210, "€10 + 21%");
    // The same checkout prices the same charge.
    assert_eq!(quote_top_up(&state, &top_up).await.expect("again"), quoted);
    let invoiced_before = issuer.issued.lock().expect("lock").len();
    // The top-up (weldsuite-core-platform) creates the payment: as it would.
    mollie.payments.lock().expect("lock").insert(
        "tr_billingdbtopup".to_owned(),
        json!({
            "id": "tr_billingdbtopup",
            "status": "open",
            "amount": { "currency": "EUR", "value": "12.10" },
            "sequenceType": "oneoff",
            "metadata": {
                "kind": "credit_topup",
                "checkoutId": "ctp_billingdb1",
                "workspaceId": WS,
                "credits": 1000,
                "billingChargeId": quoted.charge_id,
            },
        }),
    );
    let t5 = datetime!(2027-02-01 09:00:00 UTC);
    // The relay refuses the invoice email this time.
    mailer.refuse.store(true, Ordering::SeqCst);
    let mailed_before = mailer.invoice_numbers().len();
    assert_eq!(
        pay(&state, &mollie, "tr_billingdbtopup", t5).await,
        Settled::CreditsBought
    );
    assert!(matches!(
        pay(&state, &mollie, "tr_billingdbtopup", t5).await,
        Settled::Recorded(_)
    ));
    assert_eq!(mailer.invoice_numbers().len(), mailed_before, "refused");
    let mark: Option<String> =
        sqlx::query_scalar("select metadata ->> 'invoiceMail' from billing_payments where id = $1")
            .bind(&quoted.charge_id)
            .fetch_one(&master)
            .await
            .expect("mark");
    assert_eq!(mark.as_deref(), Some("due"), "tried again later");
    // The next run sends it, once.
    mailer.refuse.store(false, Ordering::SeqCst);
    let report = run_renewals(&state, t5).await;
    assert_eq!(report.invoices_mailed, 1, "{report:?}");
    let report = run_renewals(&state, t5).await;
    assert_eq!(report.invoices_mailed, 0, "{report:?}");
    assert_eq!(mailer.invoice_numbers(), issued_numbers(&issuer));
    let requests = issuer.issued.lock().expect("lock").clone();
    assert_eq!(requests.len(), invoiced_before + 1, "one invoice");
    let invoice = requests.last().expect("invoice");
    assert_eq!(invoice.charge.gross, 1210);
    assert_eq!(invoice.charge.lines[0].kind, LineKind::Credits);
    assert_eq!(invoice.charge.lines[0].description, "1000 credits");
    let (status, kind): (String, String) = sqlx::query_as(
        "select status, kind from billing_payments where id = $1 and invoice_id is not null",
    )
    .bind(&quoted.charge_id)
    .fetch_one(&master)
    .await
    .expect("charge");
    assert_eq!((status.as_str(), kind.as_str()), ("succeeded", "credits"));
    // A top-up never touches the plan.
    assert_eq!(workspace(&master).await["plan"], free);

    // Without billing details there is no VAT to decide: refused, as a plan is.
    exec(
        &tenant,
        "update workspace_settings set country = null where id = 'wss_billingdb1'",
        &[],
    )
    .await;
    let refused = quote_top_up(
        &state,
        &TopUpRequest {
            checkout_id: "ctp_billingdb2",
            ..top_up
        },
    )
    .await;
    assert!(matches!(refused, Err(BillingError::Api(_))), "{refused:?}");

    reset(&master, &tenant).await;
}

/// The `billing_accounts` row of `workspace_id`.
async fn account_of(master: &PgPool, workspace_id: &str) -> Value {
    sqlx::query_scalar("select to_jsonb(a) from billing_accounts a where workspace_id = $1")
        .bind(workspace_id)
        .fetch_one(master)
        .await
        .expect("account")
}

/// The billing emails sent about `workspace_id`, in order.
fn mails_for(mailer: &RecordingMailer, workspace_id: &str) -> Vec<BillingMail> {
    mailer
        .dunning
        .lock()
        .expect("lock")
        .iter()
        .filter(|mail| mail.workspace_id == workspace_id)
        .cloned()
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one renewal, notice to payment
async fn a_workspace_moved_from_global_adds_a_payment_method() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed_plans(&master).await;
    seed_details(&tenant).await;
    // As the move from Global leaves it: Business with 3 seats, renewing on
    // 14 December, no Mollie customer and no mandate.
    exec(
        &master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, purchased_seats,
             subscription_status, subscription_cycle, subscription_current_period_start,
             subscription_current_period_end, is_active, paid_plan_required)
         values ($1, 'org_billingdb2', 'Moved DB', 'moved-db-test', $2, 3, 'active', 'monthly',
                 '2026-11-14 10:00:00', '2026-12-14 10:00:00', true, false)",
        &[MOVED, PLAN],
    )
    .await;
    // The move opens its billing account: the plan's seat price, renewing
    // when Global's period ends, nothing to charge it on.
    let opened = open_account(&master, MOVED, datetime!(2026-11-20 12:00:00 UTC))
        .await
        .expect("open the account");
    assert_eq!(
        opened,
        MovedAccount::Opened {
            unit_amount: 2500,
            next_charge_at: datetime!(2026-12-14 10:00:00 UTC),
        }
    );
    let again = open_account(&master, MOVED, datetime!(2026-11-21 12:00:00 UTC))
        .await
        .expect("open it again");
    assert_eq!(again, opened, "a second run sets the same account");
    let acc = account_of(&master, MOVED).await;
    assert_eq!(acc["anchor_day"], 14);
    assert_eq!(acc["customer_id"], Value::Null);
    assert_eq!(acc["mandate_id"], Value::Null);
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);

    // 1. Fifteen days before the renewal: nothing yet.
    let report = run_renewals(&state, datetime!(2026-11-29 12:00:00 UTC)).await;
    assert_eq!(report.method_notices, 0, "{report:?}");
    assert!(mails_for(&mailer, MOVED).is_empty());

    // 2. Inside the fourteen days: one notice, even from two runs at once.
    let t1 = datetime!(2026-11-30 12:00:00 UTC);
    let (a, b) = tokio::join!(run_renewals(&state, t1), run_renewals(&state, t1));
    assert_eq!(a.method_notices + b.method_notices, 1, "{a:?} {b:?}");
    assert_eq!(a.failed + b.failed, 0, "{a:?} {b:?}");
    let mails = mails_for(&mailer, MOVED);
    assert_eq!(mails.len(), 1);
    let notice = &mails[0];
    assert_eq!(notice.kind, BillingMailKind::PaymentMethodNeeded);
    assert_eq!(notice.ends_on.as_deref(), Some("14 december 2026"));
    assert_eq!(notice.plan_name, "Business");
    assert_eq!(notice.language, Language::parse(Some("nl")));
    assert_eq!(notice.recipients, vec!["billing@billingdb.test".to_owned()]);
    assert!(notice.no_method);
    assert_eq!(notice.pay_url, None, "nothing to pay yet");
    assert_eq!(
        notice.billing_url,
        "https://app.weldsuite.test/settings/billing"
    );
    // A week later, and on the day itself: not again.
    for at in [
        datetime!(2026-12-07 12:00:00 UTC),
        datetime!(2026-12-14 09:00:00 UTC),
    ] {
        let report = run_renewals(&state, at).await;
        assert_eq!(report.method_notices, 0, "{report:?}");
    }
    assert_eq!(mails_for(&mailer, MOVED).len(), 1);

    // 3. The renewal: no mandate to charge, so past due, and the email asks
    // for a payment method (with the pay link) rather than calling the
    // payment refused.
    let t2 = datetime!(2026-12-14 10:30:00 UTC);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.past_due, 1, "{report:?}");
    assert_eq!(report.method_notices, 0, "{report:?}");
    let acc = account_of(&master, MOVED).await;
    assert!(
        acc["past_due_payment_id"].is_string(),
        "the refused renewal is the open charge"
    );
    assert!(
        acc["dunning_reminded_at"].is_null(),
        "the reminder still comes"
    );
    let mails = mails_for(&mailer, MOVED);
    assert_eq!(mails.len(), 2);
    let failed = &mails[1];
    assert_eq!(failed.kind, BillingMailKind::PaymentFailed);
    assert!(failed.no_method);
    assert_eq!(failed.ends_on.as_deref(), Some("28 december 2026"));
    assert!(
        failed
            .pay_url
            .as_deref()
            .is_some_and(|url| url.starts_with("https://app.weldsuite.test/public/billing/pay/")),
        "the failure email carries the pay link"
    );

    // 4. Halfway through the grace period: the reminder, worded the same way.
    let report = run_renewals(&state, datetime!(2026-12-21 11:00:00 UTC)).await;
    assert_eq!(report.reminded, 1, "{report:?}");
    let mails = mails_for(&mailer, MOVED);
    assert_eq!(mails.len(), 3);
    assert_eq!(mails[2].kind, BillingMailKind::PaymentReminder);
    assert!(mails[2].no_method);
    assert!(
        mails.iter().all(|mail| !mail.paid_plan_required),
        "this one falls back to Free, and its emails say so"
    );

    // 5. The pay link works without a Mollie customer: one is made, and
    // paying saves the payment method and clears the open charge.
    let url = engine::outstanding_checkout(&state, &master, None, MOVED, None)
        .await
        .expect("checkout")
        .expect("something is open");
    assert!(
        url.starts_with("https://www.mollie.test/checkout/"),
        "{url}"
    );
    let payment = mollie.last_created();
    assert_eq!(payment["sequenceType"], "first");
    assert_eq!(payment["customerId"], customer_of(MOVED));
    assert_eq!(payment["amount"]["value"], "90.75", "3 × €25 + 21%");
    let id = mollie
        .payments
        .lock()
        .expect("lock")
        .iter()
        .find(|(_, p)| p["sequenceType"] == "first")
        .map(|(id, _)| id.clone())
        .expect("the pay link's payment");
    let t3 = datetime!(2026-12-22 09:00:00 UTC);
    assert_eq!(pay(&state, &mollie, &id, t3).await, Settled::PastDuePaid);
    let acc = account_of(&master, MOVED).await;
    assert_eq!(acc["mandate_id"], "mdt_billingdb1");
    assert!(
        acc["past_due_payment_id"].is_null(),
        "paying cleared the open charge"
    );

    // 6. With a payment method, the next renewal brings no notice.
    let report = run_renewals(&state, datetime!(2027-01-02 12:00:00 UTC)).await;
    assert_eq!(report.method_notices, 0, "{report:?}");
    assert_eq!(mails_for(&mailer, MOVED).len(), 3);

    reset(&master, &tenant).await;
}

/// The workspace's wallet row, as `to_jsonb` writes it.
async fn wallet_of(master: &PgPool) -> Value {
    sqlx::query_scalar("select to_jsonb(w) from workspace_credits w where workspace_id = $1")
        .bind(WS)
        .fetch_one(master)
        .await
        .expect("wallet")
}

/// The last wallet email sent.
fn last_usage_mail(mailer: &RecordingMailer) -> UsageMail {
    mailer
        .usage
        .lock()
        .expect("lock")
        .last()
        .cloned()
        .expect("a usage email")
}

/// The usage meters' warnings (ADR BILL-017): one email per meter and month
/// at 80% and one at 100%, none for a month that has ended.
#[tokio::test(flavor = "multi_thread")]
async fn a_usage_meter_warns_its_owners_once_a_month() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    exec(
        &master,
        r#"update plans set features = '{"limits": {"pastAllowance": "spend",
             "meters": {"emails": {"perWorkspace": 100, "block": 100, "tokensPerBlock": 10}}}}'::jsonb
         where id = $1"#,
        &[PLAN],
    )
    .await;
    exec(
        &master,
        "update workspaces set plan_id = $2 where id = $1",
        &[WS, PLAN],
    )
    .await;
    exec(
        &master,
        "insert into usage_meters (workspace_id, meter, period, used, warn_80_due_at)
         values ($1, 'emails', '2027-03', 85, '2027-03-10T08:00:00Z'),
                ($1, 'emails', '2027-02', 90, '2027-02-27T08:00:00Z')",
        &[WS],
    )
    .await;
    let t1 = datetime!(2027-03-10 09:00:00 UTC);

    // 80% of this month's emails: one email, in the billing details'
    // language. February's stamp is dropped: that month started again.
    let report = run_renewals(&state, t1).await;
    assert_eq!(report.usage_warnings, 1, "{report:?}");
    let mail = last_usage_mail(&mailer);
    assert_eq!(mail.meter, "emails");
    assert!(!mail.full && !mail.stops, "{mail:?}");
    assert_eq!((mail.used.as_str(), mail.allowance.as_str()), ("85", "100"));
    assert_eq!(mail.recipients, ["billing@billingdb.test"]);
    assert_eq!(mail.language, Language::parse(Some("nl")));
    assert_eq!(mail.resets_on, "1 april 2027");
    assert_eq!(
        run_renewals(&state, t1).await.usage_warnings,
        0,
        "sent once"
    );
    let stamped: i64 = sqlx::query_scalar(
        "select count(*) from usage_meters where workspace_id = $1
           and (warn_80_due_at is not null or warn_100_due_at is not null)",
    )
    .bind(WS)
    .fetch_one(&master)
    .await
    .expect("count");
    assert_eq!(stamped, 0, "every stamp claimed, February's too");

    // The allowance used up: the 100% email, which marks both as sent.
    exec(
        &master,
        "update usage_meters set used = 100, warn_100_due_at = '2027-03-11T08:00:00Z'
         where workspace_id = $1 and period = '2027-03'",
        &[WS],
    )
    .await;
    let t2 = datetime!(2027-03-11 09:00:00 UTC);
    assert_eq!(run_renewals(&state, t2).await.usage_warnings, 1);
    let mail = last_usage_mail(&mailer);
    assert!(mail.full, "{mail:?}");
    assert_eq!(mail.used, "100");
    let warned: (bool, bool) = sqlx::query_as(
        "select warned_80_at is not null, warned_100_at is not null from usage_meters
         where workspace_id = $1 and period = '2027-03'",
    )
    .bind(WS)
    .fetch_one(&master)
    .await
    .expect("the row");
    assert_eq!(warned, (true, true));
    assert_eq!(mailer.usage.lock().expect("lock").len(), 2);

    exec(
        &master,
        "update plans set features = null where id = $1",
        &[PLAN],
    )
    .await;
    reset(&master, &tenant).await;
}

fn last_wallet_mail(mailer: &RecordingMailer) -> WalletMail {
    mailer
        .wallet
        .lock()
        .expect("lock")
        .last()
        .cloned()
        .expect("a wallet email")
}

/// The Mollie payment of the last auto top-up charge.
async fn last_auto_payment(master: &PgPool) -> String {
    sqlx::query_scalar(
        "select provider_payment_id from billing_payments
         where workspace_id = $1 and idempotency_key like 'auto_top_up:%'
         order by created_at desc limit 1",
    )
    .bind(WS)
    .fetch_one(master)
    .await
    .expect("an auto top-up")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // the alerts, then auto top-up from charge to failure
async fn a_wallet_alerts_its_owners_and_tops_itself_up() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    *mollie.recurring_status.lock().expect("lock") = "pending".to_owned();
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    exec(
        &master,
        "insert into workspace_credits (id, workspace_id, current_balance, plan_credits,
             subscribed_credits, monthly_allocation, rolled_over_credits, period_start, period_end,
             plan_tokens, empty_alert_due_at)
         values ('wcr_billingdb1', $1, 0, 0, 0, 0, 0, '2027-03-01T00:00:00Z',
                 '2027-04-01T00:00:00Z', 0, '2027-03-10T08:00:00Z')",
        &[WS],
    )
    .await;
    let t1 = datetime!(2027-03-10 09:00:00 UTC);

    // Usage took the last credit: one email, in the billing details' language.
    let report = run_renewals(&state, t1).await;
    assert_eq!(report.wallet_alerts, 1, "{report:?}");
    let mail = last_wallet_mail(&mailer);
    assert_eq!(mail.kind, WalletMailKind::Empty);
    assert_eq!(mail.recipients, ["billing@billingdb.test"]);
    assert_eq!(mail.language, Language::parse(Some("nl")));
    assert_eq!(run_renewals(&state, t1).await.wallet_alerts, 0, "sent once");

    // The plan's credits are used up, bought ones are left.
    exec(
        &master,
        "update workspace_credits set current_balance = 500, plan_tokens = 0,
             plan_tokens_alert_due_at = '2027-03-10T08:30:00Z'
         where workspace_id = $1",
        &[WS],
    )
    .await;
    assert_eq!(run_renewals(&state, t1).await.wallet_alerts, 1);
    let mail = last_wallet_mail(&mailer);
    assert_eq!(mail.kind, WalletMailKind::PlanUsed);
    assert_eq!(mail.renews_on.as_deref(), Some("1 april 2027"));
    // Emptied, then topped up before the run: nothing to say.
    exec(
        &master,
        "update workspace_credits set empty_alert_due_at = '2027-03-10T08:45:00Z'
         where workspace_id = $1",
        &[WS],
    )
    .await;
    assert_eq!(run_renewals(&state, t1).await.wallet_alerts, 0);
    assert_eq!(wallet_of(&master).await["empty_alert_due_at"], Value::Null);

    // Auto top-up on, the balance under its threshold, a mandate to charge.
    exec(
        &master,
        "insert into billing_accounts (id, workspace_id, customer_id, mandate_id)
         values ('bac_billingdbw', $1, 'cst_billingdb1', 'mdt_billingdb1')",
        &[WS],
    )
    .await;
    exec(
        &master,
        "update workspace_credits set auto_top_up_enabled = true, auto_top_up_threshold = 1000,
             auto_top_up_amount = 5000
         where workspace_id = $1",
        &[WS],
    )
    .await;
    let report = run_renewals(&state, t1).await;
    assert_eq!(
        (report.auto_top_ups, report.auto_top_ups_failed),
        (1, 0),
        "{report:?}"
    );
    let created = mollie.last_created();
    assert_eq!(created["sequenceType"], "recurring");
    assert_eq!(created["mandateId"], "mdt_billingdb1");
    assert_eq!(created["amount"]["value"], "60.50", "€50 + 21%");
    assert_eq!(created["metadata"]["kind"], "credit_topup");
    assert_eq!(created["metadata"]["credits"], 5000);
    assert_eq!(created["metadata"]["autoTopUp"], true);
    let charge_id = created["metadata"]["billingChargeId"]
        .as_str()
        .expect("the charge")
        .to_owned();
    let (key, status): (String, String) =
        sqlx::query_as("select idempotency_key, status from billing_payments where id = $1")
            .bind(&charge_id)
            .fetch_one(&master)
            .await
            .expect("charge");
    assert_eq!(
        (key.as_str(), status.as_str()),
        ("auto_top_up:ws_billingdb1:2027-03-10", "processing")
    );
    // At most once a day, and never while one is open (a SEPA debit).
    let report = run_renewals(&state, t1 + time::Duration::hours(1)).await;
    assert_eq!(report.auto_top_ups, 0, "{report:?}");
    let t2 = t1 + time::Duration::hours(25);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.auto_top_ups, 0, "one is open: {report:?}");
    // Paid: the webhook settles the charge and the invoice is issued (the
    // credits are the top-up's to grant).
    let paid = last_auto_payment(&master).await;
    assert_eq!(
        pay(&state, &mollie, &paid, t2).await,
        Settled::CreditsBought
    );
    assert_eq!(issuer.issued.lock().expect("lock").len(), 1, "invoiced");

    // The next day's charge fails: auto top-up turns off and says so.
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    let report = run_renewals(&state, t2).await;
    assert_eq!(
        (report.auto_top_ups, report.auto_top_ups_failed),
        (0, 1),
        "{report:?}"
    );
    let wallet = wallet_of(&master).await;
    assert_eq!(wallet["auto_top_up_enabled"], false);
    assert!(wallet["auto_top_up_failed_at"].is_string(), "{wallet}");
    let mail = last_wallet_mail(&mailer);
    assert_eq!(mail.kind, WalletMailKind::AutoTopUpFailed);
    assert_eq!(mail.credits.as_deref(), Some("5.000"));
    // Mollie's webhook for it changes nothing more, and emails nobody again.
    let failed = last_auto_payment(&master).await;
    assert_ne!(failed, paid);
    let http = state.http.clone().expect("http");
    let payment = state.mollie.payment(&http, &failed).await.expect("payment");
    let settled = settle_payment(&state, &payment, t2).await.expect("settled");
    assert!(matches!(settled, Settled::Recorded(_)), "{settled:?}");
    assert_eq!(mailer.wallet.lock().expect("lock").len(), 3);
    // Off: nothing more is charged.
    let report = run_renewals(&state, t2 + time::Duration::days(2)).await;
    assert_eq!(
        (report.auto_top_ups, report.auto_top_ups_failed),
        (0, 0),
        "{report:?}"
    );

    reset(&master, &tenant).await;
}

/// The storefront fee invoices of `WS` the issuer was asked for.
fn fee_invoices(issuer: &CountingIssuer) -> Vec<IssueRequest> {
    issuer
        .issued
        .lock()
        .expect("lock")
        .iter()
        .filter(|request| {
            request.workspace_id == WS
                && request.charge.lines.first().map(|line| line.kind)
                    == Some(LineKind::StorefrontFees)
        })
        .cloned()
        .collect()
}

/// A fee row's invoice charge and what of its give-backs an invoice netted.
async fn fee_row(master: &PgPool, id: &str) -> (Option<String>, i64) {
    sqlx::query_as(
        "select invoice_charge_id, returned_invoiced_minor from commerce_platform_fees where id = $1",
    )
    .bind(id)
    .fetch_one(master)
    .await
    .expect("fee row")
}

/// ADR COM-015: the application fees Mollie collected are billed once a
/// month, VAT included, less what refunds gave back; wallet fees and this
/// month's fees are not; give-backs larger than the fees wait for more fees.
#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one workspace's fees over three months
async fn storefront_fees_are_invoiced_once_a_month() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    // October and November: €12.10 and €2.42 collected, €1.21 of November's
    // given back. A wallet fee, and December's fee, are not billed now.
    exec(
        &master,
        "insert into commerce_platform_fees (id, workspace_id, payment_id, order_id, method, status,
             currency, payment_minor, base_minor, basis_points, fee_minor, charged_minor,
             returned_minor, period, paid_at)
         values ('cpf_billingdb1', $1, 'cpy_billingdb1', 'ord_billingdb1', 'application_fee', 'collected',
                 'EUR', 121000, 100000, 121, 1210, 1210, 0, '2026-10', '2026-10-15T10:00:00Z'),
                ('cpf_billingdb2', $1, 'cpy_billingdb2', 'ord_billingdb2', 'application_fee', 'collected',
                 'EUR', 24200, 20000, 121, 242, 242, 121, '2026-11', '2026-11-20T10:00:00Z'),
                ('cpf_billingdb3', $1, 'cpy_billingdb3', 'ord_billingdb3', 'wallet', 'charged',
                 'EUR', 50000, 41322, 121, 500, 500, 0, '2026-11', '2026-11-21T10:00:00Z'),
                ('cpf_billingdb4', $1, 'cpy_billingdb4', 'ord_billingdb4', 'application_fee', 'collected',
                 'EUR', 99900, 82562, 121, 999, 999, 0, '2026-12', '2026-12-01T01:00:00Z')",
        &[WS],
    )
    .await;

    // Only at the invoice hour.
    let report = run_renewals(&state, datetime!(2026-12-01 05:00:00 UTC)).await;
    assert_eq!(report.fee_invoices, 0, "{report:?}");
    assert!(fee_invoices(&issuer).is_empty());

    // €14.52 collected less €1.21 given back: €13.31 with Dutch VAT in it.
    let report = run_renewals(&state, datetime!(2026-12-01 06:00:00 UTC)).await;
    assert_eq!(report.fee_invoices, 1, "{report:?}");
    let billed = fee_invoices(&issuer);
    assert_eq!(billed.len(), 1);
    let charge = &billed[0].charge;
    assert_eq!((charge.net, charge.tax, charge.gross), (1100, 231, 1331));
    assert_eq!(charge.vat.treatment, Treatment::Domestic);
    let line = &charge.lines[0];
    assert!(
        line.description.starts_with("Transactiekosten webwinkel"),
        "{line:?}"
    );
    assert_eq!(
        (line.period_start.as_deref(), line.period_end.as_deref()),
        (
            Some("2026-10-01T00:00:00.000Z"),
            Some("2026-12-01T00:00:00.000Z")
        )
    );
    let charge_row: (String, String, i32, bool) = sqlx::query_as(
        "select id, status, amount, invoice_id is not null from billing_payments
         where workspace_id = $1 and kind = 'storefront_fees'",
    )
    .bind(WS)
    .fetch_one(&master)
    .await
    .expect("the fee charge");
    assert_eq!(
        (charge_row.1.as_str(), charge_row.2, charge_row.3),
        ("succeeded", 1331, true)
    );
    assert_eq!(billed[0].payment_id, charge_row.0);
    assert_eq!(
        fee_row(&master, "cpf_billingdb1").await,
        (Some(charge_row.0.clone()), 0)
    );
    assert_eq!(
        fee_row(&master, "cpf_billingdb2").await,
        (Some(charge_row.0.clone()), 121)
    );
    assert_eq!(fee_row(&master, "cpf_billingdb3").await, (None, 0));
    assert_eq!(fee_row(&master, "cpf_billingdb4").await, (None, 0));

    // Nothing left to bill this month.
    let report = run_renewals(&state, datetime!(2026-12-01 06:30:00 UTC)).await;
    assert_eq!(report.fee_invoices, 0, "{report:?}");

    // A November fee settled after this month's invoice waits for next
    // month's: this month's charge is found on master, before the tenant.
    exec(
        &master,
        "insert into commerce_platform_fees (id, workspace_id, payment_id, order_id, method, status,
             currency, payment_minor, base_minor, basis_points, fee_minor, charged_minor,
             returned_minor, period, paid_at)
         values ('cpf_billingdb5', $1, 'cpy_billingdb5', 'ord_billingdb5', 'application_fee', 'collected',
                 'EUR', 12100, 10000, 121, 121, 121, 0, '2026-11', '2026-11-30T23:00:00Z')",
        &[WS],
    )
    .await;
    let report = run_renewals(&state, datetime!(2026-12-02 06:00:00 UTC)).await;
    assert_eq!(report.fee_invoices, 0, "{report:?}");
    assert_eq!(fee_invoices(&issuer).len(), 1);
    assert_eq!(fee_row(&master, "cpf_billingdb5").await, (None, 0));

    // October's fee given back in full: more than there is to bill, so it
    // waits for January's invoice, which bills December's fee less it.
    exec(
        &master,
        "update commerce_platform_fees set returned_minor = 1210, status = 'returned' where id = 'cpf_billingdb1'",
        &[],
    )
    .await;
    let report = run_renewals(&state, datetime!(2026-12-02 06:00:00 UTC)).await;
    assert_eq!(report.fee_invoices, 0, "{report:?}");
    let report = run_renewals(&state, datetime!(2027-01-01 06:00:00 UTC)).await;
    assert_eq!(
        report.fee_invoices, 0,
        "€9.99 and €1.21 less €12.10: {report:?}"
    );
    exec(
        &master,
        "update commerce_platform_fees set charged_minor = 2420, fee_minor = 2420 where id = 'cpf_billingdb4'",
        &[],
    )
    .await;
    let report = run_renewals(&state, datetime!(2027-01-02 06:00:00 UTC)).await;
    assert_eq!(report.fee_invoices, 1, "{report:?}");
    let billed = fee_invoices(&issuer);
    assert_eq!(billed.len(), 2);
    assert_eq!(billed[1].charge.gross, 1331, "€24.20 and €1.21 less €12.10");
    assert_eq!(fee_row(&master, "cpf_billingdb1").await.1, 1210);
    assert!(fee_row(&master, "cpf_billingdb4").await.0.is_some());
    assert!(fee_row(&master, "cpf_billingdb5").await.0.is_some());

    reset(&master, &tenant).await;
}

/// The trial emails sent about the test's workspace, in order.
fn trial_mails(mailer: &RecordingMailer) -> Vec<TrialMail> {
    mailer
        .trial
        .lock()
        .expect("lock")
        .iter()
        .filter(|mail| mail.workspace_id == WS)
        .cloned()
        .collect()
}

/// The `deleted on` of the test's workspace, as text.
async fn scheduled_deletion(master: &PgPool) -> Option<String> {
    sqlx::query_scalar(
        "select to_char(scheduled_deletion_at, 'YYYY-MM-DD\"T\"HH24:MI:SS') from workspaces where id = $1",
    )
    .bind(WS)
    .fetch_one(master)
    .await
    .expect("workspace")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one trial, card to deletion
async fn a_new_workspace_trial_from_card_to_first_charge() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed_plans(&master).await;
    seed_details(&tenant).await;
    // As onboarding makes it where plans are billed (ADR BILL-020): no plan,
    // a paid one required, deleted in 30 days unless a trial starts.
    exec(
        &master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active, paid_plan_required,
             scheduled_deletion_at)
         values ($1, $2, 'Billing DB', 'billing-db-test', null, true, true, '2027-01-09 09:00:00')",
        &[WS, ORG],
    )
    .await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let mut state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    // Signed up from an ad: onboarding kept it with the organization.
    state.identity = Some(Arc::new(MemoryIdentity::new().with_organization(
        Organization {
            id: ORG.to_owned(),
            public_metadata: json!({ "adSource": { "source": "google", "campaign": "crm-nl" } }),
            ..Organization::default()
        },
    )));
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = |seats: i64| CheckoutInput {
        plan_id: PLAN.to_owned(),
        seats,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };

    // 1. The trial checkout by card: nothing is charged, and it saves a
    // mandate.
    let url = trial::checkout(&state, &master, None, &actor, &input(2), TrialMethod::Card)
        .await
        .expect("trial checkout");
    assert!(
        url.starts_with("https://www.mollie.test/checkout/"),
        "{url}"
    );
    let first = mollie.last_created();
    assert_eq!(first["sequenceType"], "first");
    assert_eq!(first["amount"]["value"], "0.00");
    assert_eq!(first["method"], json!(["creditcard"]));
    assert!(
        workspace(&master).await["status"].is_null(),
        "not before the payment"
    );
    let source: Value = sqlx::query_scalar(
        "select metadata->'adSource' from billing_payments where workspace_id = $1 and kind = 'trial'",
    )
    .bind(WS)
    .fetch_one(&master)
    .await
    .expect("the trial's charge");
    assert_eq!(source, json!({ "source": "google", "campaign": "crm-nl" }));

    // 2. The card is confirmed: two seats of Business, trialing for 14 days,
    // the first charge at its end, the plan's credits, no invoice, and
    // nothing to refund.
    let t0 = datetime!(2026-12-10 09:00:00 UTC);
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::TrialStarted
    );
    assert_eq!(mollie.refunds_of("tr_billingdb1").len(), 0);
    let ws = workspace(&master).await;
    assert_eq!(ws["plan"], PLAN);
    assert_eq!(ws["seats"], 2);
    assert_eq!(ws["status"], "trialing");
    assert_eq!(ws["start"], "2026-12-10T09:00:00");
    assert_eq!(ws["end"], "2026-12-24T09:00:00");
    assert_eq!(
        scheduled_deletion(&master).await,
        None,
        "starting cleared it"
    );
    let acc = account(&master).await;
    assert_eq!(acc["mandate_id"], "mdt_billingdb1");
    assert_eq!(acc["unit_amount"], 2500);
    assert_eq!(acc["anchor_day"], 24);
    let balance: i32 =
        sqlx::query_scalar("select current_balance from workspace_credits where workspace_id = $1")
            .bind(WS)
            .fetch_one(&master)
            .await
            .expect("credits");
    assert_eq!(balance, 100, "the plan's credits for the trial");
    assert!(issuer.issued.lock().expect("lock").is_empty());

    // 3. One trial per workspace.
    assert!(matches!(
        trial::checkout(&state, &master, None, &actor, &input(2), TrialMethod::Card).await,
        Err(BillingError::Api(_))
    ));

    // 4. A seat more during the trial: at once, and nothing is charged.
    let sent = mollie.created.lock().expect("lock").len();
    let t1 = datetime!(2026-12-15 12:00:00 UTC);
    let answer = engine::set_seats(&state, &master, None, &actor, 3, t1)
        .await
        .expect("seats");
    assert_eq!(
        answer,
        CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: 3
        }
    );
    assert_eq!(mollie.created.lock().expect("lock").len(), sent);
    assert_eq!(workspace(&master).await["seats"], 3);

    // 5. Seven days before the trial ends, its billing owners are told what
    // the card will be charged and when, once: the plan, seats and cycle
    // it has, VAT included, in the billing details' language (Dutch).
    let report = run_renewals(&state, datetime!(2026-12-17 08:30:00 UTC)).await;
    assert_eq!(report.trial_reminders, 0, "not yet: {report:?}");
    let report = run_renewals(&state, datetime!(2026-12-17 09:30:00 UTC)).await;
    assert_eq!(report.trial_reminders, 1, "{report:?}");
    assert_eq!(report.charged, 0, "{report:?}");
    let reminders = trial_mails(&mailer);
    assert_eq!(reminders.len(), 1, "{reminders:?}");
    let reminder = &reminders[0];
    assert_eq!(reminder.kind, TrialMailKind::Ending);
    assert_eq!(reminder.plan_name, "Business");
    assert_eq!(reminder.seats.as_deref(), Some("3"));
    assert!(!reminder.yearly);
    assert_eq!(reminder.amount.as_deref(), Some("€ 90,75"), "3 × €25 + 21%");
    assert_eq!(reminder.date, "24 december 2026");
    assert_eq!(reminder.recipients, ["billing@billingdb.test"]);
    assert_eq!(
        reminder.billing_url, state.settings.return_url,
        "Settings › Billing"
    );
    let report = run_renewals(&state, datetime!(2026-12-18 09:30:00 UTC)).await;
    assert_eq!(report.trial_reminders, 0, "once per trial: {report:?}");
    assert_eq!(trial_mails(&mailer).len(), 1);
    assert_eq!(mollie.created.lock().expect("lock").len(), sent);

    // 6. The trial ends: the first charge, for what the trial has by then.
    let t2 = datetime!(2026-12-24 09:30:00 UTC);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.charged, 1, "{report:?}");
    let charge = mollie.last_created();
    assert_eq!(charge["sequenceType"], "recurring");
    assert_eq!(charge["amount"]["value"], "90.75", "3 × €25 + 21%");
    let ws = workspace(&master).await;
    assert_eq!(ws["status"], "active");
    assert_eq!(ws["end"], "2027-01-24T09:00:00");
    assert_eq!(issuer.issued.lock().expect("lock").len(), 1);

    // 7. The next charge fails and stays open past the grace period: no Free
    // to fall back to, so the plan ends with 30 days before deletion, and
    // the billing owners are told that date, not that it is on Free. The
    // failure email and the reminder halfway say so too (`paid_plan_required`
    // words them for the pay-or-delete window instead of Free).
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    let t3 = datetime!(2027-01-24 09:30:00 UTC);
    assert_eq!(run_renewals(&state, t3).await.past_due, 1);
    let report = run_renewals(&state, datetime!(2027-01-31 10:00:00 UTC)).await;
    assert_eq!(report.reminded, 1, "{report:?}");
    let dunning = mails_for(&mailer, WS);
    let kinds: Vec<_> = dunning.iter().map(|mail| mail.kind).collect();
    assert_eq!(
        kinds,
        [
            BillingMailKind::PaymentFailed,
            BillingMailKind::PaymentReminder
        ]
    );
    assert!(
        dunning.iter().all(|mail| mail.paid_plan_required),
        "{dunning:?}"
    );
    assert_eq!(dunning[1].ends_on.as_deref(), Some("7 februari 2027"));
    let t4 = datetime!(2027-02-08 10:00:00 UTC);
    let report = run_renewals(&state, t4).await;
    assert_eq!(report.ended, 1, "{report:?}");
    let ws = workspace(&master).await;
    assert_eq!(ws["status"], "canceled");
    assert_eq!(ws["plan"], PLAN, "not Free");
    assert_eq!(
        scheduled_deletion(&master).await.as_deref(),
        Some("2027-03-10T10:00:00")
    );
    assert!(
        mails_for(&mailer, WS)
            .iter()
            .all(|mail| mail.kind != BillingMailKind::PlanEnded),
        "no \"now on Free\" email"
    );
    let mails = trial_mails(&mailer);
    assert_eq!(mails.len(), 2, "{mails:?}");
    let notice = &mails[1];
    assert_eq!(notice.kind, TrialMailKind::Deletion);
    assert_eq!(notice.date, "10 maart 2027");
    assert_eq!(notice.plan_name, "Business");
    assert!(!notice.trial, "it ended as a paid plan");
    assert_eq!(notice.recipients, ["billing@billingdb.test"]);

    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one trial, checkout to second charge
async fn a_trial_started_with_ideal_is_charged_by_direct_debit() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed_plans(&master).await;
    seed_details(&tenant).await;
    exec(
        &master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active, paid_plan_required,
             scheduled_deletion_at)
         values ($1, $2, 'Billing DB', 'billing-db-test', null, true, true, '2027-01-09 09:00:00')",
        &[WS, ORG],
    )
    .await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = CheckoutInput {
        plan_id: PLAN.to_owned(),
        seats: 2,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };
    trial::checkout(&state, &master, None, &actor, &input, TrialMethod::Bank)
        .await
        .expect("trial checkout");
    let first = mollie.last_created();
    assert_eq!(first["amount"]["value"], "0.02");
    assert_eq!(first["method"], json!(["ideal", "bancontact"]));
    // A second tab, paid after the first.
    trial::checkout(&state, &master, None, &actor, &input, TrialMethod::Bank)
        .await
        .expect("second checkout");

    // Paid with iDEAL: the trial starts on the SEPA Direct Debit mandate the
    // payment left, and the €0.02 is kept, however often Mollie calls.
    let ideal =
        json!({ "consumerName": "Billing DB B.V.", "consumerAccount": "NL91ABNA0417164300" });
    let t0 = datetime!(2026-12-10 09:00:00 UTC);
    assert_eq!(
        pay_by(&state, &mollie, "tr_billingdb1", t0, "ideal", &ideal).await,
        Settled::TrialStarted
    );
    let ws = workspace(&master).await;
    assert_eq!(ws["status"], "trialing");
    let acc = account(&master).await;
    assert_eq!(acc["mandate_id"], "mdt_billingdb1");
    assert_eq!(acc["mandate_method"], "directdebit");
    assert!(matches!(
        pay_by(&state, &mollie, "tr_billingdb1", t0, "ideal", &ideal).await,
        Settled::Recorded(_)
    ));
    assert_eq!(mollie.refunds_of("tr_billingdb1").len(), 0);
    // The second tab's started nothing: it goes back, once.
    for _ in 0..2 {
        assert!(matches!(
            pay_by(&state, &mollie, "tr_billingdb2", t0, "ideal", &ideal).await,
            Settled::Recorded(_)
        ));
    }
    let refunds = mollie.refunds_of("tr_billingdb2");
    assert_eq!(refunds.len(), 1, "{refunds:?}");
    assert_eq!(refunds[0]["amount"]["value"], "0.02");
    assert!(
        issuer.issued.lock().expect("lock").is_empty(),
        "never invoiced"
    );

    // Its reminder names the amount to be charged, less the €0.02.
    run_renewals(&state, datetime!(2026-12-17 09:30:00 UTC)).await;
    let reminders = trial_mails(&mailer);
    assert_eq!(reminders[0].amount.as_deref(), Some("€ 60,48"));

    // The trial ends: the first charge goes on that mandate, less the
    // €0.02, and so does its invoice.
    let report = run_renewals(&state, datetime!(2026-12-24 09:30:00 UTC)).await;
    assert_eq!(report.charged, 1, "{report:?}");
    let charge = mollie.last_created();
    assert_eq!(charge["sequenceType"], "recurring");
    assert_eq!(charge["mandateId"], "mdt_billingdb1");
    assert_eq!(charge["amount"]["value"], "60.48", "2 × €25 + 21% − €0.02");
    {
        let requests = issuer.issued.lock().expect("lock");
        let invoiced = &requests[0].charge;
        assert_eq!(
            (invoiced.net, invoiced.tax, invoiced.gross),
            (4998, 1050, 6048)
        );
        assert_eq!(invoiced.lines[1].kind, LineKind::TrialCredit);
    }
    // The renewal is invoiced once paid, but the renewal job's retry of paid
    // charges without an invoice leaves the trial's €0.02 alone.
    assert_eq!(report.invoices_issued, 0, "{report:?}");
    assert!(
        issuer
            .issued
            .lock()
            .expect("lock")
            .iter()
            .all(|request| request.payment_id != "tr_billingdb1"),
        "the trial payment is never invoiced"
    );

    // Taken off once: the second charge is the full price.
    run_renewals(&state, datetime!(2027-01-24 09:30:00 UTC)).await;
    assert_eq!(mollie.last_created()["amount"]["value"], "60.50");

    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cancelled_trial_ends_with_a_deletion_notice() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed_plans(&master).await;
    seed_details(&tenant).await;
    exec(
        &master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active, paid_plan_required,
             scheduled_deletion_at)
         values ($1, $2, 'Billing DB', 'billing-db-test', null, true, true, '2027-01-09 09:00:00')",
        &[WS, ORG],
    )
    .await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = CheckoutInput {
        plan_id: PLAN.to_owned(),
        seats: 2,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };
    trial::checkout(&state, &master, None, &actor, &input, TrialMethod::Bank)
        .await
        .expect("trial checkout");
    let t0 = datetime!(2026-12-10 09:00:00 UTC);
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::TrialStarted
    );
    let sent = mollie.created.lock().expect("lock").len();

    // 1. Cancelled during the trial: it ends with the trial, so there is no
    // reminder of a charge that won't come.
    engine::cancel(&master, WS, datetime!(2026-12-12 10:00:00 UTC))
        .await
        .expect("cancel");
    let report = run_renewals(&state, datetime!(2026-12-17 09:30:00 UTC)).await;
    assert_eq!(report.trial_reminders, 0, "{report:?}");
    assert!(trial_mails(&mailer).is_empty());

    // 2. The trial ends: nothing is charged, the plan ends with 30 days
    // before deletion, and the billing owners are told the date.
    let report = run_renewals(&state, datetime!(2026-12-24 09:30:00 UTC)).await;
    assert_eq!(report.ended, 1, "{report:?}");
    assert_eq!(report.charged, 0, "{report:?}");
    assert_eq!(mollie.created.lock().expect("lock").len(), sent);
    // The €0.02 has no charge to come off, so it goes back.
    let refunds = mollie.refunds_of("tr_billingdb1");
    assert_eq!(refunds.len(), 1, "{refunds:?}");
    assert_eq!(refunds[0]["amount"]["value"], "0.02");
    assert_eq!(workspace(&master).await["status"], "canceled");
    assert_eq!(
        scheduled_deletion(&master).await.as_deref(),
        Some("2027-01-23T09:30:00")
    );
    let mails = trial_mails(&mailer);
    assert_eq!(mails.len(), 1, "{mails:?}");
    let notice = &mails[0];
    assert_eq!(notice.kind, TrialMailKind::Deletion);
    assert!(notice.trial, "it ended during its trial");
    assert_eq!(notice.plan_name, "Business");
    assert_eq!(notice.date, "23 januari 2027");
    assert_eq!(notice.recipients, ["billing@billingdb.test"]);
    assert!(mails_for(&mailer, WS).is_empty(), "no dunning email");

    // 3. Once: the plan has ended, so later runs send nothing more.
    let report = run_renewals(&state, datetime!(2026-12-25 09:30:00 UTC)).await;
    assert_eq!(report.ended, 0, "{report:?}");
    assert_eq!(trial_mails(&mailer).len(), 1);
    assert_eq!(mollie.refunds_of("tr_billingdb1").len(), 1);

    reset(&master, &tenant).await;
}

/// Scale: €40 per seat per month, at most 10 seats.
const SCALE: &str = "plan_billingdb_scale";

/// [`weldsuite_core_billing::staff::change_plan`] in a transaction of its
/// own, committed when it applies.
async fn staff_change(
    state: &BillingState,
    master: &PgPool,
    change: &PlanChange,
    now: OffsetDateTime,
) -> Result<Applied, Refusal> {
    let mut tx = master.begin().await.expect("begin");
    let result = change_plan(Some(state), master, &OrmConn::new(&mut tx), WS, change, now)
        .await
        .expect("database");
    if result.is_ok() {
        tx.commit().await.expect("commit");
    }
    result
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one staff change, checkout to renewal
async fn staff_move_a_paying_workspace_to_their_own_price() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    exec(
        &master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, included_users,
             max_users, monthly_credits, sort_order, is_active)
         values ($1, 'Scale', 'billingdb-scale', 40, 0, 'EUR', 0, 10, 200, 3, true)
         on conflict (id) do update set price_monthly = 40, max_users = 10, deleted_at = null",
        &[SCALE],
    )
    .await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let scale = |seats: i64, unit_amount: i64| PlanChange {
        plan_id: SCALE.to_owned(),
        seats,
        unit_amount,
    };

    // Not paying through Mollie yet: refused, nothing written.
    let t0 = datetime!(2026-11-14 10:00:00 UTC);
    assert_eq!(
        staff_change(&state, &master, &scale(4, 1900), t0).await,
        Err(Refusal::NotPaying)
    );

    // Business, 3 seats at €25, paid.
    engine::checkout(
        &state,
        &master,
        None,
        &actor,
        &CheckoutInput {
            plan_id: PLAN.to_owned(),
            seats: 3,
            cycle: Cycle::Monthly,
            success_url: None,
            cancel_url: None,
        },
        t0,
    )
    .await
    .expect("checkout");
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::Activated
    );
    // The customer schedules fewer seats for the period end.
    let t1 = datetime!(2026-11-20 09:00:00 UTC);
    engine::set_seats(&state, &master, None, &actor, 2, t1)
        .await
        .expect("scheduled");
    assert_eq!(account(&master).await["scheduled_seats"], 2);
    let charges = mollie.created.lock().expect("lock").len();

    // Staff: Scale, 4 seats, at €19 a seat. Now, and nothing charged.
    let applied = staff_change(&state, &master, &scale(4, 1900), t1)
        .await
        .expect("applied");
    assert_eq!(applied.from_plan_id.as_deref(), Some(PLAN));
    assert_eq!(
        (applied.from_seats, applied.from_unit_amount),
        (3, Some(2500))
    );
    assert_eq!(applied.plan_name, "Scale");
    assert_eq!((applied.cycle, applied.list_price), ("monthly", Some(4000)));
    assert!(applied.dropped_scheduled);
    let ws = workspace(&master).await;
    assert_eq!(
        (ws["plan"].as_str(), ws["seats"].as_i64()),
        (Some(SCALE), Some(4))
    );
    assert_eq!(ws["end"], "2026-12-14T10:00:00", "the period stays");
    let acc = account(&master).await;
    assert_eq!(acc["unit_amount"], 1900);
    assert!(
        acc["scheduled_seats"].is_null(),
        "the scheduled change is dropped"
    );
    assert_eq!(mollie.created.lock().expect("lock").len(), charges);

    // The same again, too few or too many seats, a price out of range.
    assert_eq!(
        staff_change(&state, &master, &scale(4, 1900), t1).await,
        Err(Refusal::Unchanged)
    );
    assert_eq!(
        staff_change(&state, &master, &scale(11, 1900), t1).await,
        Err(Refusal::Seats {
            min: 1,
            max: Some(10)
        })
    );
    assert_eq!(
        staff_change(&state, &master, &scale(4, 1_000_001), t1).await,
        Err(Refusal::Price)
    );

    // The renewal charges the staff price: 4 × €19 + 21% = €91.96.
    let t2 = datetime!(2026-12-14 10:30:00 UTC);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.charged, 1, "{report:?}");
    assert_eq!(mollie.last_created()["amount"]["value"], "91.96");
    let ws = workspace(&master).await;
    assert_eq!(
        (ws["plan"].as_str(), ws["seats"].as_i64()),
        (Some(SCALE), Some(4))
    );
    assert_eq!(account(&master).await["unit_amount"], 1900, "it stays");

    reset(&master, &tenant).await;
}

/// A bought number in the master registry: €3.10 a month, paid until
/// `paid_until`.
async fn own_number(master: &PgPool, id: &str, phone: &str, paid_until: OffsetDateTime) {
    sqlx::query(
        "insert into phone_number_registry (phone_number, clerk_org_id, voip_phone_number_id,
             is_active, provider, country_code, number_type, monthly_price_tokens, paid_until)
         values ($1, $2, $3, true, 'didww', 'NL', 'local', 310, $4)",
    )
    .bind(phone)
    .bind(ORG)
    .bind(id)
    .bind(weldsuite_db::utc_timestamp(paid_until))
    .execute(master)
    .await
    .expect("number");
}

/// A plan without WeldCall waits until the workspace's three numbers are
/// released; a plan with it, or without a list, doesn't.
async fn numbers_hold_a_plan_without_weldcall(
    state: &BillingState,
    master: &PgPool,
    tenant: &PgPool,
) {
    let starter = json!({ "limits": { "apps": ["weldmail"] } });
    let business = json!({ "limits": { "apps": ["weldmail", "weldcall"] } });
    assert_eq!(
        stranded_numbers(master, WS, Some(&starter))
            .await
            .expect("numbers")
            .len(),
        3
    );
    for features in [None, Some(&business)] {
        let numbers = stranded_numbers(master, WS, features).await;
        assert!(numbers.expect("numbers").is_empty(), "{features:?}");
    }

    // The checkout holds it too, for a client that skips the check before it,
    // and no number is sold once such a plan is scheduled.
    let before: Option<Value> = sqlx::query_scalar("select features from plans where id = $1")
        .bind(PLAN)
        .fetch_one(master)
        .await
        .expect("features");
    set_features(master, Some(&starter)).await;
    exec(
        master,
        "update billing_accounts set scheduled_plan_id = $2 where workspace_id = $1",
        &[WS, PLAN],
    )
    .await;
    let now = datetime!(2027-01-04 09:00:00 UTC);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = CheckoutInput {
        plan_id: PLAN.to_owned(),
        seats: 3,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };
    match engine::checkout(state, master, None, &actor, &input, now).await {
        Err(BillingError::Api(error)) => assert_eq!(error.code(), "PHONE_NUMBERS_NOT_RELEASED"),
        other => panic!("not refused: {other:?}"),
    }
    assert_eq!(
        refused(charge_number_added(state, &number("vpn_4", "+31200000004", 0), now).await),
        "PLAN_CHANGE_SCHEDULED"
    );
    exec(
        master,
        "update billing_accounts set scheduled_plan_id = null where workspace_id = $1",
        &[WS],
    )
    .await;
    set_features(master, before.as_ref()).await;
}

async fn set_features(master: &PgPool, features: Option<&Value>) {
    sqlx::query("update plans set features = $2 where id = $1")
        .bind(PLAN)
        .bind(features)
        .execute(master)
        .await
        .expect("features");
}

async fn paid_until(master: &PgPool, id: &str) -> String {
    sqlx::query_scalar(
        "select to_char(paid_until, 'YYYY-MM-DD\"T\"HH24:MI:SS')
         from phone_number_registry where voip_phone_number_id = $1",
    )
    .bind(id)
    .fetch_one(master)
    .await
    .expect("paid until")
}

fn number<'a>(id: &'a str, name: &'a str, setup: i64) -> NumberAdded<'a> {
    NumberAdded {
        workspace_id: WS,
        user_id: Some("user_billingdb"),
        number_id: id,
        name,
        monthly: 310,
        setup,
    }
}

/// The code a purchase was refused with.
fn refused(result: Result<NumberCharge, BillingError>) -> String {
    match result {
        Err(BillingError::Api(error)) => error.code().to_owned(),
        other => panic!("not refused: {other:?}"),
    }
}

/// A paid Business plan of 3 seats from `t0`, on card.
async fn subscribe(
    state: &BillingState,
    master: &PgPool,
    tenant: &PgPool,
    mollie: &FakeMollie,
    t0: OffsetDateTime,
) {
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = CheckoutInput {
        plan_id: PLAN.to_owned(),
        seats: 3,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };
    engine::checkout(state, master, None, &actor, &input, t0)
        .await
        .expect("checkout");
    assert_eq!(
        pay(state, mollie, "tr_billingdb1", t0).await,
        Settled::Activated
    );
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one number after another, on one plan
async fn a_phone_number_is_charged_when_bought_and_invoiced_when_delivered() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let invoices = || issuer.issued.lock().expect("lock").len();
    let payments = || mollie.created.lock().expect("lock").len();
    let last_payment = || format!("tr_billingdb{}", payments());

    // 1. Without a paid plan nothing is sold, and nothing is asked of Mollie.
    let t0 = datetime!(2026-11-14 10:00:00 UTC);
    assert_eq!(
        refused(charge_number_added(&state, &number("vpn_1", "+31200000001", 0), t0).await),
        "PAID_PLAN_REQUIRED"
    );
    assert_eq!(payments(), 0);
    subscribe(&state, &master, &tenant, &mollie, t0).await;

    // 2. Ten days in: 20 of the 30 days, €3.10 × 20/30 = €2.07, and €1.00
    // setup, + 21% = €3.71. The quote says the same before VAT.
    let t1 = datetime!(2026-11-24 09:00:00 UTC);
    let quote = number_billing(&state, WS, t1).await.expect("quote");
    assert_eq!(quote.payer, NumberPayer::Plan);
    assert_eq!(quote.first_charge(310, 100, t1), Some(307));
    let bought = number("vpn_1", "+31200000001", 100);
    let charged = charge_number_added(&state, &bought, t1).await;
    assert!(
        matches!(charged, Ok(NumberCharge::Charged { .. })),
        "{charged:?}"
    );
    let payment = mollie.last_created();
    assert_eq!(payment["sequenceType"], "recurring");
    assert_eq!(payment["amount"]["value"], "3.71");
    // The same purchase again is the same charge.
    let sent = payments();
    assert!(charge_number_added(&state, &bought, t1).await.is_ok());
    assert_eq!(payments(), sent);

    // 3. Paid, but not delivered yet: no invoice, the hourly job included.
    assert_eq!(invoices(), 1, "the plan's");
    run_renewals(&state, t1).await;
    assert_eq!(invoices(), 1, "not before the carrier delivers");
    let until = datetime!(2026-12-14 10:00:00 UTC);
    assert_eq!(
        number_delivered(&state, WS, "vpn_1")
            .await
            .expect("delivered"),
        Some(until)
    );
    assert_eq!(invoices(), 2);
    let lines = issuer.issued.lock().expect("lock")[1].charge.lines.clone();
    assert_eq!(
        lines.iter().map(|line| line.amount).collect::<Vec<_>>(),
        [207, 100]
    );
    // Told twice, invoiced once. A delivered number is no longer refunded.
    assert!(number_delivered(&state, WS, "vpn_1").await.is_ok());
    assert!(refund_number(&state, WS, "vpn_1").await.expect("no refund"));
    assert_eq!(invoices(), 2);
    assert_eq!(mollie.refunds.lock().expect("lock").len(), 0);

    // 4. The carrier refuses the next one: all of it goes back, once, and it
    // is never invoiced.
    charge_number_added(&state, &number("vpn_2", "+31200000002", 0), t1)
        .await
        .expect("charged");
    let refused_payment = last_payment();
    assert!(refund_number(&state, WS, "vpn_2").await.expect("refunded"));
    assert!(refund_number(&state, WS, "vpn_2").await.expect("refunded"));
    let refunds = mollie.refunds_of(&refused_payment);
    assert_eq!(refunds.len(), 1);
    assert_eq!(refunds[0]["amount"]["value"], "2.50", "€2.07 + 21%");
    run_renewals(&state, t1).await;
    assert_eq!(invoices(), 2);

    // 5. A direct debit still under way when the carrier refuses: refunded
    // once the money is in.
    *mollie.recurring_status.lock().expect("lock") = "pending".to_owned();
    charge_number_added(&state, &number("vpn_3", "+31200000003", 0), t1)
        .await
        .expect("granted while it clears");
    let debit = last_payment();
    assert!(refund_number(&state, WS, "vpn_3").await.expect("marked"));
    assert_eq!(mollie.refunds_of(&debit).len(), 0);
    pay(&state, &mollie, &debit, t1).await;
    assert_eq!(mollie.refunds_of(&debit).len(), 1);

    // 6. A payment refused at once: no number, and the plan isn't past due.
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    assert_eq!(
        refused(charge_number_added(&state, &number("vpn_4", "+31200000004", 0), t1).await),
        "PAYMENT_FAILED"
    );
    assert!(account(&master).await["past_due_payment_id"].is_null());
    assert_eq!(workspace(&master).await["status"], "active");
    assert_eq!(invoices(), 2);

    // 7. A number the plan didn't charge is nobody's to refund or date here.
    assert!(!refund_number(&state, WS, "vpn_other").await.expect("none"));
    assert_eq!(
        number_delivered(&state, WS, "vpn_other")
            .await
            .expect("none"),
        None
    );

    // 8. A comped workspace keeps paying from credits.
    exec(
        &master,
        "update workspaces set comp_granted_at = '2026-11-20' where id = $1",
        &[WS],
    )
    .await;
    assert_eq!(
        charge_number_added(&state, &number("vpn_5", "+31200000005", 0), t1)
            .await
            .expect("credits"),
        NumberCharge::Credits
    );
    assert!(!plan_pays_numbers(&master, ORG, t1).await.expect("comped"));
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn phone_numbers_renew_with_the_plan_and_stop_with_it() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    subscribe(
        &state,
        &master,
        &tenant,
        &mollie,
        datetime!(2026-11-14 10:00:00 UTC),
    )
    .await;
    let anchor = datetime!(2026-12-14 10:00:00 UTC);
    own_number(&master, "vpn_1", "+31200000001", anchor).await;
    // Paid with credits, for the calendar month.
    let first = datetime!(2027-01-01 00:00:00 UTC);
    own_number(&master, "vpn_2", "+31200000002", first).await;
    assert!(plan_pays_numbers(&master, ORG, anchor).await.expect("plan"));

    // 1. The anchor bills the seats and each number up to the next one: the
    // second only from the day its credits stop paying (13 of 31 days).
    let report = run_renewals(&state, datetime!(2026-12-14 10:30:00 UTC)).await;
    assert_eq!((report.charged, report.failed), (1, 0), "{report:?}");
    assert_eq!(
        mollie.last_created()["amount"]["value"],
        "96.07",
        "(3 × €25 + €3.10 + €1.30) + 21%"
    );
    assert_eq!(paid_until(&master, "vpn_1").await, "2027-01-14T10:00:00");
    assert_eq!(paid_until(&master, "vpn_2").await, "2027-01-14T10:00:00");

    // 2. A number that comes over from credits between anchors, paused for
    // lack of them, is charged for the days left and works again.
    own_number(&master, "vpn_3", "+31200000003", first).await;
    exec(
        &master,
        "update phone_number_registry set paused_at = now() where voip_phone_number_id = $1",
        &["vpn_3"],
    )
    .await;
    let t1 = datetime!(2027-01-04 08:05:00 UTC);
    let report = run_renewals(&state, t1).await;
    assert_eq!(
        (report.numbers_charged, report.failed),
        (1, 0),
        "{report:?}"
    );
    assert_eq!(
        mollie.last_created()["amount"]["value"],
        "1.21",
        "€3.10 × 10/31 + 21%"
    );
    assert_eq!(paid_until(&master, "vpn_3").await, "2027-01-14T10:00:00");
    let paused: bool = sqlx::query_scalar(
        "select paused_at is not null from phone_number_registry where voip_phone_number_id = 'vpn_3'",
    )
    .fetch_one(&master)
    .await
    .expect("paused");
    assert!(!paused);
    // Once: the next hour has nothing to charge.
    let again = run_renewals(&state, t1).await;
    assert_eq!(again.numbers_charged, 0, "{again:?}");
    // Every charge was invoiced: the plan's, the anchor's, the number's.
    assert_eq!(issuer.issued.lock().expect("lock").len(), 3);

    numbers_hold_a_plan_without_weldcall(&state, &master, &tenant).await;

    // 3. A released number isn't billed any more.
    exec(
        &master,
        "update phone_number_registry set is_active = false where voip_phone_number_id = $1",
        &["vpn_3"],
    )
    .await;

    // 4. The next anchor's payment fails: past due, the numbers keep working
    // through the grace period, and no new one is sold.
    *mollie.recurring_status.lock().expect("lock") = "failed".to_owned();
    let t2 = datetime!(2027-01-14 10:30:00 UTC);
    let report = run_renewals(&state, t2).await;
    assert_eq!(report.past_due, 1, "{report:?}");
    assert_eq!(
        mollie.last_created()["amount"]["value"],
        "98.25",
        "(3 × €25 + 2 × €3.10) + 21%"
    );
    assert_eq!(paid_until(&master, "vpn_1").await, "2027-02-14T10:00:00");
    assert_eq!(
        refused(charge_number_added(&state, &number("vpn_4", "+31200000004", 0), t2).await),
        "PAYMENT_OUTSTANDING"
    );

    // 5. Never paid: the plan ends, and with it the month its numbers were
    // to get from that payment. Credits are asked for them from here.
    let t3 = datetime!(2027-01-29 11:00:00 UTC);
    let report = run_renewals(&state, t3).await;
    assert_eq!(report.ended, 1, "{report:?}");
    for id in ["vpn_1", "vpn_2"] {
        assert_eq!(paid_until(&master, id).await, "2027-01-29T11:00:00", "{id}");
    }
    assert!(!plan_pays_numbers(&master, ORG, t3).await.expect("ended"));
    reset(&master, &tenant).await;
}

/// A family's plan, and the free plan of private people, which isn't on sale.
async fn seed_personal_plans(master: &PgPool) {
    exec(
        master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, max_users,
             monthly_credits, sort_order, is_active)
         values ($1, 'Family', 'billingdb-family', 24, 240, 'EUR', 6, 300, 13, true)
         on conflict (id) do nothing",
        &[FAMILY],
    )
    .await;
    exec(
        master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, max_users,
             monthly_credits, sort_order, is_active)
         values ($1, 'Free', 'personal-free', 0, 0, 'EUR', 1, 0, 10, false)
         on conflict do nothing",
        &[PERSONAL_FREE],
    )
    .await;
}

/// A family's workspace on `status` of the Family plan, with three members.
async fn seed_family(master: &PgPool, status: &'static str) {
    seed_personal_plans(master).await;
    exec(
        master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, purchased_seats,
             subscription_status, subscription_cycle, subscription_current_period_start,
             subscription_current_period_end, is_active, paid_plan_required, audience)
         values ($1, $2, 'Billing DB', 'billing-db-test', $3, 3, $4, 'monthly',
                 '2026-12-10 09:00:00', '2026-12-24 09:00:00', true, true, 'personal')",
        &[WS, ORG, FAMILY, status],
    )
    .await;
    for (id, user) in [
        ("uw_billingdbf1", "user_billingdbf1"),
        ("uw_billingdbf2", "user_billingdbf2"),
        ("uw_billingdbf3", "user_billingdbf3"),
    ] {
        exec(
            master,
            "insert into users (id, email) values ($1, $1 || '@home.test') on conflict do nothing",
            &[user],
        )
        .await;
        exec(
            master,
            "insert into user_workspaces (id, user_id, workspace_id, role, status)
             values ($1, $2, $3, 'org:member', 'ACTIVE')",
            &[id, user, WS],
        )
        .await;
    }
}

async fn end(state: &BillingState, master: &PgPool) -> engine::Ended {
    engine::end_subscription(state, master, WS, datetime!(2026-12-24 09:30:00 UTC))
        .await
        .expect("ended")
}

/// Members and `paid_plan_required`.
async fn members_and_requirement(master: &PgPool) -> (i64, bool) {
    sqlx::query_as(
        "select (select count(*) from user_workspaces where workspace_id = w.id and status = 'ACTIVE'),
                w.paid_plan_required
           from workspaces w where w.id = $1",
    )
    .bind(WS)
    .fetch_one(master)
    .await
    .expect("workspace")
}

#[tokio::test(flavor = "multi_thread")]
async fn a_private_plan_that_ends_moves_to_free_and_loses_nothing() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);

    // A paid plan and a trial that isn't continued follow the same rule.
    for status in ["active", "trialing"] {
        reset(&master, &tenant).await;
        seed_plans(&master).await;
        seed_details(&tenant).await;
        seed_family(&master, status).await;

        assert_eq!(end(&state, &master).await, engine::Ended::DowngradedToFree);

        let ws = workspace(&master).await;
        let personal_free: String =
            sqlx::query_scalar("select id from plans where slug = 'personal-free'")
                .fetch_one(&master)
                .await
                .expect("the free plan of private people");
        assert_eq!(
            ws["plan"],
            json!(personal_free),
            "{status}: not on sale, still used"
        );
        assert_eq!(ws["status"], "canceled");
        assert_eq!(ws["seats"], 0);
        assert_eq!(scheduled_deletion(&master).await, None, "{status}");
        assert_eq!(
            members_and_requirement(&master).await,
            (3, false),
            "{status}: every member stays"
        );
        assert!(trial_mails(&mailer).is_empty(), "no deletion notice");
        // Its year without use counts from the plan's end.
        assert_eq!(
            first_unused_look(&master, WS).await.as_deref(),
            Some("2027-10-25T09:30:00"),
            "{status}"
        );
    }

    // A deletion the owner asked for isn't called off by the plan's end.
    reset(&master, &tenant).await;
    seed_details(&tenant).await;
    seed_family(&master, "active").await;
    exec(
        &master,
        "update workspaces set deletion_requested_by = 'user_billingdbf1',
             scheduled_deletion_at = '2027-01-20 09:00:00' where id = $1",
        &[WS],
    )
    .await;
    assert_eq!(end(&state, &master).await, engine::Ended::DowngradedToFree);
    assert_eq!(
        scheduled_deletion(&master).await.as_deref(),
        Some("2027-01-20T09:00:00")
    );
    reset(&master, &tenant).await;
}

/// When the clean-up of unused free workspaces first looks at one.
async fn first_unused_look(master: &PgPool, workspace_id: &str) -> Option<String> {
    sqlx::query_scalar(
        "select to_char(next_due_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS')
           from workspace_due_index where kind = 'free_unused' and workspace_id = $1",
    )
    .bind(workspace_id)
    .fetch_optional(master)
    .await
    .expect("due index")
}

/// A private person's new workspace, as onboarding makes it: no plan, a paid
/// one required, deleted in 30 days. They are its admin.
async fn seed_new_personal(master: &PgPool, workspace_id: &str, slug: &str) {
    exec(
        master,
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active,
             paid_plan_required, scheduled_deletion_at, audience)
         values ($1, 'org_' || $1, 'Sanne', $2, null, true, true, '2027-01-23 09:00:00', 'personal')",
        &[workspace_id, slug],
    )
    .await;
    exec(
        master,
        "insert into users (id, email) values ('user_billingdbf1', 'user_billingdbf1@home.test')
         on conflict do nothing",
        &[],
    )
    .await;
    exec(
        master,
        "insert into user_workspaces (id, user_id, workspace_id, role, status)
         values ('uw_' || $1, 'user_billingdbf1', $1, 'org:admin', 'ACTIVE')",
        &[workspace_id],
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_private_person_starts_on_free_without_a_payment_method_once() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    reset(&master, &tenant).await;
    seed_plans(&master).await;
    seed_personal_plans(&master).await;
    seed_new_personal(&master, WS, "billing-db-test").await;
    let now = datetime!(2026-12-24 09:30:00 UTC);
    let actor = |workspace_id: &str| Actor {
        workspace_id: workspace_id.to_owned(),
        user_id: Some("user_billingdbf1".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let on_sale = async |yes: bool| {
        sqlx::query(
            r#"update plans set is_active = $1, features = '{"audience": "personal"}'
                where slug = 'personal-free'"#,
        )
        .bind(yes)
        .execute(&master)
        .await
        .expect("on sale");
    };

    // Not while the plan isn't on sale.
    on_sale(false).await;
    let refused = free::start(&state, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(refused).0, "FREE_UNAVAILABLE");
    on_sale(true).await;

    // Never a company.
    exec(
        &master,
        "update workspaces set audience = null where id = $1",
        &[WS],
    )
    .await;
    let refused = free::start(&state, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(refused).0, "FREE_UNAVAILABLE");
    exec(
        &master,
        "update workspaces set audience = 'personal' where id = $1",
        &[WS],
    )
    .await;

    // Nor somebody who signed up with one of our own addresses, while no
    // codes can be texted and the install doesn't let them start without.
    exec(
        &master,
        "insert into personal_addresses (email, same_as, user_id)
         values ('billing.dbtest@own.test', 'billingdbtest@own.test', $1)",
        &["user_billingdbf1"],
    )
    .await;
    let refused = free::start(&state, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(refused).0, "FREE_UNAVAILABLE");
    exec(
        &master,
        "delete from personal_addresses where user_id = $1",
        &["user_billingdbf1"],
    )
    .await;

    let plan = free::start(&state, &master, &actor(WS), None, now)
        .await
        .expect("on Free");
    let ws = workspace(&master).await;
    assert_eq!(ws["plan"], json!(plan));
    assert!(ws["status"].is_null(), "no subscription");
    assert_eq!(scheduled_deletion(&master).await, None);
    assert_eq!(members_and_requirement(&master).await, (1, false));
    assert_eq!(
        first_unused_look(&master, WS).await.as_deref(),
        Some("2027-10-25T09:30:00")
    );

    // Already started, and a second workspace of the same person.
    let again = free::start(&state, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(again).0, "FREE_UNAVAILABLE");
    seed_new_personal(&master, MOVED, "billing-db-second").await;
    let second = free::start(&state, &master, &actor(MOVED), None, now).await;
    assert_eq!(api_error(second).0, "FREE_ALREADY_USED");
    assert_eq!(first_unused_look(&master, MOVED).await, None);

    // With the first one deleted, the second can.
    exec(
        &master,
        "update workspaces set deleted_at = now() where id = $1",
        &[WS],
    )
    .await;
    free::start(&state, &master, &actor(MOVED), None, now)
        .await
        .expect("the only one");

    on_sale(false).await;
    reset(&master, &tenant).await;
}

/// Keeps the texts instead of sending them.
#[derive(Default)]
struct Texts(Mutex<Vec<String>>);

impl weldsuite_core_billing::TextMessages for Texts {
    fn send<'a>(&'a self, _: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>> {
        self.0.lock().expect("lock").push(text.to_owned());
        Box::pin(std::future::ready(Ok(())))
    }
}

impl Texts {
    fn last_code(&self) -> String {
        let texts = self.0.lock().expect("lock");
        let text = texts.last().expect("a text");
        text.rsplit('#').next().expect("a code").to_owned()
    }
}

/// The state with codes that go to [`Texts`].
fn texting_state(master: &PgPool, tenant: &PgPool) -> (BillingState, Arc<Texts>) {
    let texts = Arc::new(Texts::default());
    let check = weldsuite_core_billing::PhoneCheck::new(
        Arc::clone(&texts) as Arc<dyn weldsuite_core_billing::TextMessages>,
        Arc::new(weldsuite_ports::MemoryCache::new()),
        &weldsuite_kit::random_string(32, "0123456789abcdef"),
        "https://app.weldsuite.test",
        10,
    );
    let state = state(
        master,
        tenant,
        &Arc::default(),
        &Arc::default(),
        &Arc::default(),
        &Arc::default(),
    )
    .with_phone_check(Some(check));
    (state, texts)
}

#[tokio::test(flavor = "multi_thread")]
async fn somebody_with_an_address_of_ours_proves_a_number_for_free_once() {
    const NUMBER: (&str, &str) = ("NL", "06 12345678");
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let (state, texts) = texting_state(&master, &tenant);
    let clean = async || {
        for statement in [
            "delete from personal_addresses where user_id like 'user_billingdbf%'",
            "delete from free_phone_numbers where user_id like 'user_billingdbf%'",
        ] {
            exec(&master, statement, &[]).await;
        }
    };
    reset(&master, &tenant).await;
    clean().await;
    seed_plans(&master).await;
    seed_personal_plans(&master).await;
    seed_new_personal(&master, WS, "billing-db-test").await;
    exec(
        &master,
        r#"update plans set is_active = true, features = '{"audience": "personal"}'
            where slug = 'personal-free'"#,
        &[],
    )
    .await;
    let now = datetime!(2026-12-25 09:30:00 UTC);
    let actor = |workspace_id: &str| Actor {
        workspace_id: workspace_id.to_owned(),
        user_id: Some("user_billingdbf1".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let locale = weldsuite_i18n::Locale::EN;

    // With an email address there is nothing to prove, and no code to pay for.
    let refused = free::send_code(&state, &master, &actor(WS), NUMBER, locale, now).await;
    assert_eq!(api_error(refused).0, "FREE_UNAVAILABLE");

    exec(
        &master,
        "insert into personal_addresses (email, same_as, user_id)
         values ('billing.dbtest@own.test', 'billingdbtest@own.test', $1)",
        &["user_billingdbf1"],
    )
    .await;
    // Being let in without a number is only for while no codes can be texted.
    let lenient = state.clone().with_free_without_phone(true);
    let refused = free::start(&lenient, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(refused).0, "FREE_PHONE_REQUIRED");
    let without = lenient.with_phone_check(None);
    let proof = free::proof(&without, &master, "user_billingdbf1").await;
    assert_eq!(proof.expect("read"), free::Proof::None);
    let refused = free::start(&state, &master, &actor(WS), None, now).await;
    assert_eq!(api_error(refused).0, "FREE_PHONE_REQUIRED");

    // Somebody else has the number: it is only said once the code is right.
    free::send_code(&state, &master, &actor(WS), NUMBER, locale, now)
        .await
        .expect("sent");
    let code = texts.last_code();
    let hash = state
        .phone_check
        .as_ref()
        .expect("on")
        .number_hash("31612345678");
    exec(
        &master,
        "insert into free_phone_numbers (number_hash, user_id) values ($1, 'user_billingdbf2')",
        &[&hash],
    )
    .await;
    let refused = free::start(&state, &master, &actor(WS), Some(&code), now).await;
    assert_eq!(api_error(refused).0, "FREE_PHONE_USED");
    assert!(workspace(&master).await["plan"].is_null());

    // Their account is deleted: the number is free again.
    weldsuite_core_domain::free_phones::release(&weldsuite_db::orm(&master), "user_billingdbf2")
        .await
        .expect("released");
    let plan = free::start(&state, &master, &actor(WS), Some(&code), now)
        .await
        .expect("on Free");
    assert_eq!(workspace(&master).await["plan"], json!(plan));

    // Proved once is enough for their next workspace.
    exec(
        &master,
        "update workspaces set deleted_at = now() where id = $1",
        &[WS],
    )
    .await;
    seed_new_personal(&master, MOVED, "billing-db-second").await;
    free::start(&state, &master, &actor(MOVED), None, now)
        .await
        .expect("no code needed");

    exec(
        &master,
        "update plans set is_active = false where slug = 'personal-free'",
        &[],
    )
    .await;
    clean().await;
    reset(&master, &tenant).await;
}

const FLAT_PERSONAL: &str = "plan_billingdb_flat_personal";
const FLAT_FAMILY: &str = "plan_billingdb_flat_family";

/// Personal (€9, one person) and Family (€24, six people): one price a month
/// for the workspace, VAT included.
async fn seed_flat_plans(master: &PgPool) {
    for (id, name, slug, price, people) in [
        (
            FLAT_PERSONAL,
            "Personal",
            "billingdb-flat-personal",
            "9",
            "1",
        ),
        (FLAT_FAMILY, "Family", "billingdb-flat-family", "24", "6"),
    ] {
        exec(
            master,
            "insert into plans (id, name, slug, price_monthly, price_yearly, currency, included_users,
                 max_users, monthly_credits, sort_order, is_active, features)
             values ($1, $2, $3, $4::numeric, 0, 'EUR', 0, $5::int, 0, 9, true,
                 '{\"flatPrice\": true, \"priceIncludesVat\": true, \"audience\": \"personal\"}')
             on conflict (id) do nothing",
            &[id, name, slug, price, people],
        )
        .await;
    }
}

/// `count` active members in the test workspace.
async fn seed_members(master: &PgPool, count: usize) {
    exec(
        master,
        "delete from user_workspaces where workspace_id = $1",
        &[WS],
    )
    .await;
    for n in 0..count {
        let id = format!("usr_billingdb_family{n}");
        let email = format!("family{n}@billingdb.test");
        exec(
            master,
            "insert into users (id, email) values ($1, $2) on conflict do nothing",
            &[&id, &email],
        )
        .await;
        let row = format!("uws_billingdb_family{n}");
        exec(
            master,
            "insert into user_workspaces (id, user_id, workspace_id, role, status)
             values ($1, $2, $3, 'org:member', 'ACTIVE')",
            &[&row, &id, WS],
        )
        .await;
    }
}

fn api_error<T: std::fmt::Debug>(result: Result<T, BillingError>) -> (String, String) {
    match result {
        Err(BillingError::Api(error)) => (error.code().to_owned(), error.message().to_owned()),
        other => panic!("not refused: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one family, trial to upgrade
async fn a_family_pays_one_price_including_vat() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    seed_flat_plans(&master).await;
    // A private person's workspace, already on Personal: its plan says whose
    // plans it is offered.
    let t0 = datetime!(2026-12-14 10:00:00 UTC);
    exec(
        &master,
        "update workspaces set plan_id = $2 where id = $1",
        &[WS, FLAT_PERSONAL],
    )
    .await;
    seed_members(&master, 1).await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = |plan: &str, seats: i64| CheckoutInput {
        plan_id: plan.to_owned(),
        seats,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };

    // 1. A business plan is not for it, whatever the client asks.
    let (code, message) =
        api_error(engine::checkout(&state, &master, None, &actor, &input(PLAN, 1), t0).await);
    assert_eq!(code, "PLAN_AUDIENCE");
    assert_eq!(
        message,
        "The Business plan is for businesses. Choose a personal plan for this workspace."
    );

    // 2. Personal: €9.00 to pay, €7.44 and €1.56 VAT, one seat whatever is asked.
    engine::checkout(&state, &master, None, &actor, &input(FLAT_PERSONAL, 4), t0)
        .await
        .expect("checkout");
    assert_eq!(mollie.last_created()["amount"]["value"], "9.00");
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::Activated
    );
    let ws = workspace(&master).await;
    assert_eq!(
        (&ws["plan"], &ws["seats"]),
        (&json!(FLAT_PERSONAL), &json!(1))
    );
    assert_eq!(account(&master).await["unit_amount"], 900);
    {
        let invoices = issuer.issued.lock().expect("lock");
        let charge = &invoices[0].charge;
        assert_eq!((charge.net, charge.tax, charge.gross), (744, 156, 900));
        assert_eq!(charge.lines[0].description, "Personal, maandelijks");
    }
    let mirrored: (i32, i32, i32) = sqlx::query_as(
        "select amount_paid, tax_amount, subtotal_amount from billing_invoices where workspace_id = $1",
    )
    .bind(WS)
    .fetch_one(&master)
    .await
    .expect("invoice");
    assert_eq!(mirrored, (900, 156, 744));

    // 3. No seats to buy.
    let (_, message) = api_error(engine::set_seats(&state, &master, None, &actor, 2, t0).await);
    assert!(message.contains("one price for everyone"), "{message}");

    // 4. Seven people don't fit in Family, six do.
    let halfway = datetime!(2026-12-30 10:00:00 UTC);
    seed_members(&master, 7).await;
    let (_, message) = api_error(
        engine::checkout(
            &state,
            &master,
            None,
            &actor,
            &input(FLAT_FAMILY, 7),
            halfway,
        )
        .await,
    );
    assert!(message.contains("for up to 6 people"), "{message}");
    seed_members(&master, 6).await;

    // 5. The upgrade: the difference for the days left, VAT included. 15 of
    // 31 days of (€24 - €9) is €7.26.
    let answer = engine::checkout(
        &state,
        &master,
        None,
        &actor,
        &input(FLAT_FAMILY, 6),
        halfway,
    )
    .await
    .expect("upgrade");
    assert_eq!(
        answer,
        CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: 1
        }
    );
    assert_eq!(mollie.last_created()["amount"]["value"], "7.26");
    {
        let invoices = issuer.issued.lock().expect("lock");
        let charge = &invoices.last().expect("invoice").charge;
        assert_eq!((charge.net, charge.tax, charge.gross), (600, 126, 726));
        assert_eq!(
            charge.lines[0].description,
            "Overstap naar Family, rest van de periode"
        );
    }

    // 6. The renewal: €24.00 for all six, with a WeldReach inbox before VAT
    // beside it, priced as it is on every plan.
    inboxes.count.store(1, Ordering::SeqCst);
    let renewal = datetime!(2027-01-14 10:05:00 UTC);
    run_renewals(&state, renewal).await;
    {
        let invoices = issuer.issued.lock().expect("lock");
        let charge = &invoices.last().expect("invoice").charge;
        let family = charge
            .lines
            .iter()
            .find(|line| line.kind == LineKind::Plan)
            .expect("the plan line");
        assert_eq!((family.quantity, family.gross), (1, Some(2400)));
        assert_eq!((family.amount, family.tax(2100)), (1983, 417));
        let inbox = charge
            .lines
            .iter()
            .find(|line| line.kind == LineKind::Addon)
            .expect("the inbox line");
        assert_eq!(inbox.gross, None);
        assert_eq!(charge.gross, 2400 + inbox.amount + inbox.tax(2100));
    }

    // 7. Back to Personal needs the others gone, and waits for the period end.
    let after = datetime!(2027-01-15 10:00:00 UTC);
    let (_, message) = api_error(
        engine::checkout(
            &state,
            &master,
            None,
            &actor,
            &input(FLAT_PERSONAL, 1),
            after,
        )
        .await,
    );
    assert!(message.contains("for up to 1 people"), "{message}");
    seed_members(&master, 1).await;
    let answer = engine::checkout(
        &state,
        &master,
        None,
        &actor,
        &input(FLAT_PERSONAL, 1),
        after,
    )
    .await
    .expect("downgrade");
    assert!(
        matches!(
            answer,
            CheckoutAnswer::Changed {
                scheduled: true,
                ..
            }
        ),
        "{answer:?}"
    );
    seed_members(&master, 0).await;
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_company_takes_no_personal_plan() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    seed_flat_plans(&master).await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let family = CheckoutInput {
        plan_id: FLAT_FAMILY.to_owned(),
        seats: 1,
        cycle: Cycle::Monthly,
        success_url: None,
        cancel_url: None,
    };
    let now = datetime!(2026-12-14 10:00:00 UTC);

    // On Free, and on a running business subscription.
    let checkout = engine::checkout(&state, &master, None, &actor, &family, now).await;
    assert_eq!(api_error(checkout).0, "PLAN_AUDIENCE");
    subscribe(&state, &master, &tenant, &mollie, now).await;
    let change = engine::checkout(&state, &master, None, &actor, &family, now).await;
    assert_eq!(api_error(change).0, "PLAN_AUDIENCE");

    // A new workspace without a plan is a company's: no personal trial.
    exec(
        &master,
        "update workspaces set plan_id = null, subscription_status = null, paid_plan_required = true
         where id = $1",
        &[WS],
    )
    .await;
    let trial = trial::checkout(&state, &master, None, &actor, &family, TrialMethod::Bank).await;
    assert_eq!(api_error(trial).0, "PLAN_AUDIENCE");

    // A private person's new workspace has no plan either, and says so itself.
    exec(
        &master,
        "update workspaces set audience = 'personal' where id = $1",
        &[WS],
    )
    .await;
    let business = CheckoutInput {
        plan_id: PLAN.to_owned(),
        ..family.clone()
    };
    let trial = trial::checkout(&state, &master, None, &actor, &business, TrialMethod::Bank).await;
    assert_eq!(api_error(trial).0, "PLAN_AUDIENCE");
    trial::checkout(&state, &master, None, &actor, &family, TrialMethod::Bank)
        .await
        .expect("a private person's trial of Family");
    reset(&master, &tenant).await;
}

const FLAT_YEAR: &str = "plan_billingdb_flat_year";

/// A private person's workspace with a yearly plan of one euro a day.
struct Private {
    master: PgPool,
    mollie: Arc<FakeMollie>,
    issuer: Arc<CountingIssuer>,
    mailer: Arc<RecordingMailer>,
    state: BillingState,
    actor: Actor,
}

impl Private {
    async fn new(master: &PgPool, tenant: &PgPool) -> Self {
        reset(master, tenant).await;
        seed_personal_plans(master).await;
        seed_details(tenant).await;
        exec(
            master,
            "insert into plans (id, name, slug, price_monthly, price_yearly, currency, included_users,
                 max_users, monthly_credits, sort_order, is_active, features)
             values ($1, 'Family', 'billingdb-flat-year', 40, 365, 'EUR', 0, 6, 0, 9, true,
                 '{\"flatPrice\": true, \"priceIncludesVat\": true, \"audience\": \"personal\"}')
             on conflict (id) do nothing",
            &[FLAT_YEAR],
        )
        .await;
        exec(
            master,
            "insert into workspaces (id, clerk_org_id, name, slug, plan_id, is_active,
                 paid_plan_required, audience)
             values ($1, $2, 'Billing DB', 'billing-db-test', null, true, true, 'personal')",
            &[WS, ORG],
        )
        .await;
        let mollie = Arc::new(FakeMollie::default());
        "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
        let issuer = Arc::new(CountingIssuer::default());
        let mailer = Arc::new(RecordingMailer::default());
        let inboxes = Arc::new(FakeInboxes::default());
        Self {
            state: state(master, tenant, &mollie, &issuer, &inboxes, &mailer),
            master: master.clone(),
            mollie,
            issuer,
            mailer,
            actor: Actor {
                workspace_id: WS.to_owned(),
                user_id: Some("user_billingdb".to_owned()),
                tenant: Some(tenant.clone()),
            },
        }
    }

    fn input() -> CheckoutInput {
        CheckoutInput {
            plan_id: FLAT_YEAR.to_owned(),
            seats: 1,
            cycle: Cycle::Yearly,
            success_url: None,
            cancel_url: None,
        }
    }

    /// The id of the payment Mollie made last.
    fn last_payment(&self) -> String {
        format!(
            "tr_billingdb{}",
            self.mollie.created.lock().expect("lock").len()
        )
    }

    /// Buys the plan at the checkout and pays it at `now`; the payment.
    async fn buy(&self, now: OffsetDateTime) -> String {
        engine::checkout(
            &self.state,
            &self.master,
            None,
            &self.actor,
            &Self::input(),
            now,
        )
        .await
        .expect("checkout");
        let id = self.last_payment();
        assert_eq!(
            pay(&self.state, &self.mollie, &id, now).await,
            Settled::Activated
        );
        id
    }

    async fn withdraw(&self, now: OffsetDateTime) -> Result<consumer::Left, BillingError> {
        consumer::withdraw(&self.state, &self.master, WS, Some("user_billingdb"), now).await
    }

    async fn end_now(&self, now: OffsetDateTime) -> Result<consumer::Left, BillingError> {
        consumer::end_now(&self.state, &self.master, WS, Some("user_billingdb"), now).await
    }

    fn mails(&self) -> Vec<ConsumerMail> {
        self.mailer.consumer.lock().expect("lock").clone()
    }

    fn last_mail(&self) -> ConsumerMail {
        self.mails().last().cloned().expect("an email")
    }

    /// What was refunded of payment `id`, in order.
    fn refunded(&self, id: &str) -> Vec<String> {
        self.mollie
            .refunds_of(id)
            .iter()
            .map(|refund| {
                refund["amount"]["value"]
                    .as_str()
                    .expect("amount")
                    .to_owned()
            })
            .collect()
    }

    async fn on_free(&self) -> bool {
        let ws = workspace(&self.master).await;
        let next = account(&self.master).await["next_charge_at"].clone();
        ws["status"] == "canceled" && ws["end"].is_null() && next.is_null()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_private_person_withdraws_from_a_trial_and_from_a_paid_plan() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let home = Private::new(&master, &tenant).await;

    // The trial runs until the withdrawal period is over: ordered on Tuesday
    // 2 February, the last day is the 16th, the first charge the 17th.
    trial::checkout(
        &home.state,
        &master,
        None,
        &home.actor,
        &Private::input(),
        TrialMethod::Bank,
    )
    .await
    .expect("trial checkout");
    let ordered = datetime!(2027-02-02 09:30:00 UTC);
    assert_eq!(
        pay(&home.state, &home.mollie, &home.last_payment(), ordered).await,
        Settled::TrialStarted
    );
    assert_eq!(workspace(&master).await["end"], "2027-02-17T07:00:00");
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::TrialStarted);
    assert_eq!(mail.amount.as_deref(), Some("€ 364,98"), "less the €0.02");
    assert_eq!(mail.date, "17 februari 2027");
    assert_eq!(mail.withdraw_until.as_deref(), Some("16 februari 2027"));
    assert!(mail.yearly);

    // Nothing is charged before it, and only the €0.02 was paid to give back.
    let last_minute = datetime!(2027-02-16 22:59:00 UTC);
    assert_eq!(run_renewals(&home.state, last_minute).await.charged, 0);
    let (code, _) = api_error(home.withdraw(datetime!(2027-02-16 23:00:00 UTC)).await);
    assert_eq!(code, "WITHDRAWAL_CLOSED");
    let (code, _) = api_error(home.end_now(last_minute).await);
    assert_eq!(code, "END_NOW_UNAVAILABLE");
    let trial_payment = home.last_payment();
    assert_eq!(home.withdraw(last_minute).await.expect("left").refund, 2);
    assert_eq!(home.refunded(&trial_payment), ["0.02"]);
    assert!(home.on_free().await);
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::Withdrawn);
    assert_eq!(mail.amount.as_deref(), Some("€ 0,02"));

    // Bought at the checkout: paid at once, and given back in full.
    let bought = datetime!(2027-03-01 09:00:00 UTC);
    let payment = home.buy(bought).await;
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::Subscribed);
    assert_eq!(mail.amount.as_deref(), Some("€ 365,00"));
    assert_eq!(mail.date, "1 maart 2028", "when it renews");
    // Nobody takes the email: it waits for the renewal job.
    home.mailer.refuse.store(true, Ordering::SeqCst);
    let day_two = datetime!(2027-03-03 09:00:00 UTC);
    let sent = home.mails().len();
    assert_eq!(home.withdraw(day_two).await.expect("left").refund, 36_500);
    assert_eq!(home.refunded(&payment), ["365.00"]);
    assert!(home.on_free().await);
    let (code, _) = api_error(home.withdraw(day_two).await);
    assert_eq!(code, "WITHDRAWAL_CLOSED", "once");
    assert_eq!(home.mails().len(), sent);
    home.mailer.refuse.store(false, Ordering::SeqCst);
    let report = run_renewals(&home.state, day_two).await;
    assert_eq!((report.consumer_mails, report.consumer_refunds), (1, 0));
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::Withdrawn);
    assert_eq!(mail.amount.as_deref(), Some("€ 365,00"));
    assert_eq!(
        run_renewals(&home.state, day_two).await.consumer_mails,
        0,
        "once"
    );
    // Mollie calls about the refund, or the bank takes the money back.
    home.mollie.set(
        &payment,
        &json!({ "amountChargedBack": { "currency": "EUR", "value": "365.00" } }),
    );
    let http = home.state.http.clone().expect("http");
    let read = home
        .state
        .mollie
        .payment(&http, &payment)
        .await
        .expect("payment");
    assert!(matches!(
        settle_payment(&home.state, &read, day_two)
            .await
            .expect("settled"),
        Settled::Recorded(_)
    ));
    assert!(home.on_free().await, "not past due");
    assert_eq!(home.refunded(&payment).len(), 1);
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_private_yearly_plan_is_announced_and_can_be_stopped_after_its_first_year() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let home = Private::new(&master, &tenant).await;
    let bought = datetime!(2027-03-01 09:00:00 UTC);
    let first = home.buy(bought).await;
    let (code, _) = api_error(home.end_now(datetime!(2027-06-01 09:00:00 UTC)).await);
    assert_eq!(code, "END_NOW_UNAVAILABLE", "its first year");

    // The reminder: once, a month before the renewal.
    let early = run_renewals(&home.state, datetime!(2028-01-30 08:00:00 UTC)).await;
    assert_eq!(early.yearly_reminders, 0);
    let window = datetime!(2028-01-31 10:00:00 UTC);
    assert_eq!(run_renewals(&home.state, window).await.yearly_reminders, 1);
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::Renewal);
    assert_eq!(mail.amount.as_deref(), Some("€ 365,00"));
    assert_eq!(mail.date, "1 maart 2028");
    let again = run_renewals(&home.state, window + time::Duration::days(3)).await;
    assert_eq!(again.yearly_reminders, 0);

    // The second year is collected by direct debit, and still under way when
    // it is stopped: refunded once paid, invoiced as charged.
    *home.mollie.recurring_status.lock().expect("lock") = "pending".to_owned();
    let mut now = datetime!(2028-03-01 10:00:00 UTC);
    assert_eq!(run_renewals(&home.state, now).await.charged, 1);
    let second = home.last_payment();
    now += time::Duration::days(1);
    assert_eq!(workspace(&master).await["end"], "2029-03-01T09:00:00");
    // Two days used of 365.
    assert_eq!(home.end_now(now).await.expect("left").refund, 36_300);
    assert!(home.on_free().await);
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::Stopped);
    assert_eq!(mail.amount.as_deref(), Some("€ 363,00"));
    assert!(home.refunded(&second).is_empty(), "not paid yet");
    let invoices = home.issuer.issued.lock().expect("lock").len();
    pay(
        &home.state,
        &home.mollie,
        &second,
        now + time::Duration::days(3),
    )
    .await;
    assert_eq!(home.refunded(&second), ["363.00"]);
    assert!(home.refunded(&first).is_empty(), "the first year is used");
    assert_eq!(home.issuer.issued.lock().expect("lock").len(), invoices + 1);
    assert!(home.on_free().await);
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_charge_that_fails_after_a_private_person_left_is_not_owed() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let home = Private::new(&master, &tenant).await;
    home.buy(datetime!(2027-03-01 09:00:00 UTC)).await;
    *home.mollie.recurring_status.lock().expect("lock") = "pending".to_owned();
    let now = datetime!(2028-03-01 10:00:00 UTC);
    assert_eq!(run_renewals(&home.state, now).await.charged, 1);
    let second = home.last_payment();
    assert_eq!(home.end_now(now).await.expect("left").refund, 36_400);
    home.mollie.set(&second, &json!({ "status": "failed" }));
    let http = home.state.http.clone().expect("http");
    let read = home
        .state
        .mollie
        .payment(&http, &second)
        .await
        .expect("payment");
    assert_eq!(
        settle_payment(&home.state, &read, now)
            .await
            .expect("settled"),
        Settled::Recorded("not paid")
    );
    assert!(home.on_free().await);
    assert!(account(&master).await["past_due_since"].is_null());
    assert_eq!(home.refunded(&second).len(), 0);
    reset(&master, &tenant).await;
}

/// What private people are shown for `nets`.
async fn shown(state: &BillingState, nets: &[i64]) -> Option<Vec<i64>> {
    consumer_domain_prices(state, None, WS, nets)
        .await
        .expect("prices")
}

/// Buys a domain at each of `nets`: what Mollie is asked to collect.
async fn domains_charged(
    state: &BillingState,
    mollie: &FakeMollie,
    order: &str,
    nets: &[i64],
) -> String {
    let lines: Vec<DomainLineInput> = nets
        .iter()
        .enumerate()
        .map(|(n, net)| DomainLineInput {
            domain: format!("d{n}.billingdb.test"),
            net: *net,
        })
        .collect();
    let ids: Vec<String> = (0..nets.len()).map(|n| format!("dom_{order}{n}")).collect();
    let request = DomainChargeRequest {
        workspace_id: WS,
        user_id: None,
        kind: DomainPaymentKind::Registration,
        order_id: order,
        domain_ids: &ids,
        lines: &lines,
        currency: "EUR",
    };
    let back = DomainReturn {
        success_path: "/w/x/success",
        cancel_path: None,
    };
    domain_checkout(state, None, &request, &back)
        .await
        .expect("checkout");
    mollie.last_created()["amount"]["value"]
        .as_str()
        .expect("amount")
        .to_owned()
}

/// Private people see domain prices including VAT, and those add up to what
/// is charged; a workspace for work is told nothing about VAT.
#[tokio::test(flavor = "multi_thread")]
async fn private_people_pay_the_domain_prices_they_were_shown() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let mut state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    exec(
        &master,
        "update workspaces set plan_id = $2 where id = $1",
        &[WS, PLAN],
    )
    .await;
    // VAT on each is 0.525, 2.31 and 0.0021 of a euro: rounded per domain.
    let nets = [250, 1100, 1];

    // A plan for work, with and without other features.
    assert_eq!(shown(&state, &nets).await, None);
    set_features(&master, Some(&json!({ "audience": "business" }))).await;
    assert_eq!(shown(&state, &nets).await, None);

    // Private people in the Netherlands, then in Germany: 21%, and 19% once
    // the seller is registered for the One-Stop Shop.
    set_features(&master, Some(&json!({ "audience": "personal" }))).await;
    assert_eq!(shown(&state, &nets).await, Some(vec![303, 1331, 1]));
    assert_eq!(
        domains_charged(&state, &mollie, "dconl", &nets).await,
        "16.35"
    );
    exec(&tenant, "update workspace_settings set country = 'DE'", &[]).await;
    assert_eq!(shown(&state, &nets).await, Some(vec![303, 1331, 1]));
    let mut settings = (*state.settings).clone();
    settings.seller.oss_registered = true;
    state.settings = Arc::new(settings);
    assert_eq!(shown(&state, &nets).await, Some(vec![298, 1309, 1]));
    assert_eq!(
        domains_charged(&state, &mollie, "dcode", &nets).await,
        "16.08"
    );

    // Before the billing details are complete: the saved country's VAT, then
    // the seller's.
    exec(&tenant, "update workspace_settings set city = null", &[]).await;
    assert_eq!(shown(&state, &[1100]).await, Some(vec![1309]));
    exec(&tenant, "delete from workspace_settings", &[]).await;
    assert_eq!(shown(&state, &[1100]).await, Some(vec![1331]));

    // Signed up for private use, with no plan yet.
    set_features(&master, None).await;
    exec(
        &master,
        "update workspaces set plan_id = null, audience = 'personal' where id = $1",
        &[WS],
    )
    .await;
    assert_eq!(shown(&state, &[1100]).await, Some(vec![1331]));

    reset(&master, &tenant).await;
}

impl Private {
    /// [`Private::new`], on a family plan that sells extras.
    async fn with_extras(master: &PgPool, tenant: &PgPool) -> Self {
        let home = Self::new(master, tenant).await;
        exec(
            master,
            "update plans set features = features || '{
                 \"limits\": { \"fileStorageGbPerSeat\": 2048, \"trialFileStorageGb\": 50 },
                 \"extras\": { \"member\": { \"price\": 200, \"max\": 4 },
                                \"storage100\": { \"price\": 200, \"max\": 5 } }
             }'::jsonb where id = $1",
            &[FLAT_YEAR],
        )
        .await;
        home
    }

    async fn buy_for(&self, cycle: Cycle, now: OffsetDateTime) -> String {
        let input = CheckoutInput {
            cycle,
            ..Self::input()
        };
        engine::checkout(&self.state, &self.master, None, &self.actor, &input, now)
            .await
            .expect("checkout");
        let id = self.last_payment();
        assert_eq!(
            pay(&self.state, &self.mollie, &id, now).await,
            Settled::Activated
        );
        id
    }

    async fn extra(
        &self,
        kind: ExtraKind,
        quantity: i64,
        now: OffsetDateTime,
    ) -> Result<ExtraSet, BillingError> {
        extras::set(
            &self.state,
            &self.master,
            None,
            &self.actor,
            kind,
            quantity,
            now,
        )
        .await
    }

    /// `billing_accounts`: the extras now, and those planned.
    async fn extras(&self) -> (Value, Value) {
        let account = account(&self.master).await;
        (
            account["extras"].clone(),
            account["scheduled_extras"].clone(),
        )
    }

    /// The amounts Mollie was asked for so far.
    fn amounts(&self) -> Vec<String> {
        let created = self.mollie.created.lock().expect("lock");
        created
            .iter()
            .map(|p| p["amount"]["value"].as_str().unwrap_or_default().to_owned())
            .collect()
    }

    async fn storage_gb(&self) -> i64 {
        storage_limit(&self.master, WS)
            .await
            .expect("limit")
            .expect("a limit")
            / (1024 * 1024 * 1024)
    }
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one family, from its trial on
async fn a_family_orders_lowers_and_withdraws_from_extras() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let home = Private::with_extras(&master, &tenant).await;
    let (member, storage) = (ExtraKind::Member, ExtraKind::Storage100);

    // Not during the trial, and nothing the plan doesn't offer.
    let (code, _) = api_error(
        home.extra(storage, 1, datetime!(2027-02-02 09:00 UTC))
            .await,
    );
    assert_eq!(code, "BAD_REQUEST", "no plan yet");
    trial::checkout(
        &home.state,
        &master,
        None,
        &home.actor,
        &Private::input(),
        TrialMethod::Bank,
    )
    .await
    .expect("trial checkout");
    let ordered = datetime!(2027-02-02 09:30:00 UTC);
    pay(&home.state, &home.mollie, &home.last_payment(), ordered).await;
    assert_eq!(home.storage_gb().await, 50);
    let (code, _) = api_error(
        home.extra(storage, 1, datetime!(2027-02-03 09:00 UTC))
            .await,
    );
    assert_eq!(code, "EXTRAS_AFTER_TRIAL");
    home.withdraw(datetime!(2027-02-04 09:00 UTC))
        .await
        .expect("left");

    // A month at €40, to 1 April. 100 GB on the 11th: 21 of 31 days, €1.35.
    home.buy_for(Cycle::Monthly, datetime!(2027-03-01 09:00:00 UTC))
        .await;
    assert_eq!(home.storage_gb().await, 2048);
    let day = datetime!(2027-03-11 09:00:00 UTC);
    let (code, _) = api_error(home.extra(ExtraKind::Storage500, 1, day).await);
    assert_eq!(code, "BAD_REQUEST", "not offered");
    let (code, _) = api_error(home.extra(member, 5, day).await);
    assert_eq!(code, "BAD_REQUEST", "ten people at most");
    let set = home.extra(storage, 1, day).await.expect("ordered");
    assert_eq!((set.quantity, set.charged), (1, 135));
    assert_eq!(home.amounts().last().map(String::as_str), Some("1.35"));
    assert_eq!(home.storage_gb().await, 2148);
    let issued = home.issuer.issued.lock().expect("lock").last().cloned();
    let line = issued.expect("an invoice").charge.lines[0].clone();
    assert_eq!(line.description, "100 GB extra opslag, rest van de maand");
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::ExtraOrdered);
    assert_eq!(mail.plan_name, "100 GB extra opslag");
    assert_eq!(mail.paid.as_deref(), Some("€ 1,35"));
    assert_eq!(mail.amount.as_deref(), Some("€ 2,00"));
    assert_eq!(mail.date, "1 april 2027");
    assert_eq!(mail.withdraw_until.as_deref(), Some("25 maart 2027"));
    // Asked again, it is there already.
    let (payments, mails) = (home.amounts().len(), home.mails().len());
    assert_eq!(home.extra(storage, 1, day).await.expect("same").charged, 0);
    assert_eq!(
        (home.amounts().len(), home.mails().len()),
        (payments, mails)
    );

    // Past its withdrawal period it ends on the anchor, until taken back.
    let late = datetime!(2027-03-28 09:00:00 UTC);
    let set = home.extra(storage, 0, late).await.expect("lowered");
    assert_eq!((set.quantity, set.refund), (1, 0));
    assert_eq!(
        set.scheduled,
        Some((0, "2027-04-01T09:00:00.000Z".to_owned()))
    );
    assert_eq!(home.storage_gb().await, 2148, "paid until then");
    home.extra(storage, 1, late).await.expect("kept");
    assert_eq!(
        home.extras().await,
        (json!({ "storage100": 1 }), Value::Null)
    );
    home.extra(storage, 0, late).await.expect("lowered again");

    // A seventh person: 4 of 31 days, €0.26.
    let set = home.extra(member, 1, late).await.expect("a place");
    assert_eq!(set.charged, 26);
    let place = home.last_payment();

    // The anchor: the plan and the place; the storage has ended.
    let report = run_renewals(&home.state, datetime!(2027-04-01 10:00:00 UTC)).await;
    assert_eq!((report.charged, report.failed), (1, 0));
    assert_eq!(home.amounts().last().map(String::as_str), Some("42.00"));
    assert_eq!(home.extras().await, (json!({ "member": 1 }), Value::Null));
    assert_eq!(home.storage_gb().await, 2048);
    let renewal = home.last_payment();

    // Withdrawn from within its 14 days, once the place is free: all that was
    // paid for it goes back, its part of the renewal too.
    let april = datetime!(2027-04-02 09:00:00 UTC);
    seed_members(&master, 7).await;
    let (code, _) = api_error(home.extra(member, 0, april).await);
    assert_eq!(code, "BAD_REQUEST", "seven people");
    seed_members(&master, 6).await;
    let set = home.extra(member, 0, april).await.expect("withdrawn");
    assert_eq!((set.quantity, set.refund, set.scheduled), (0, 226, None));
    assert_eq!(home.refunded(&place), ["0.26"]);
    assert_eq!(home.refunded(&renewal), ["2.00"]);
    let mail = home.last_mail();
    assert_eq!(mail.kind, ConsumerMailKind::ExtraWithdrawn);
    assert_eq!(mail.plan_name, "Extra lid");
    assert_eq!(mail.amount.as_deref(), Some("€ 2,26"));
    assert_eq!(workspace(&master).await["status"], "active");
    let report = run_renewals(&home.state, april).await;
    assert_eq!((report.consumer_refunds, report.consumer_mails), (0, 0));

    // The same step again is a new order: refused by the bank, then paid.
    "failed".clone_into(&mut home.mollie.recurring_status.lock().expect("lock"));
    let (code, _) = api_error(home.extra(member, 1, april).await);
    assert_eq!(code, "PAYMENT_FAILED");
    assert!(home.extras().await.0.is_null());
    // By direct debit: there at once, and owed when it fails later.
    "pending".clone_into(&mut home.mollie.recurring_status.lock().expect("lock"));
    home.extra(member, 1, april).await.expect("accepted");
    assert_eq!(home.extras().await.0, json!({ "member": 1 }));
    let debit = home.last_payment();
    home.mollie.set(&debit, &json!({ "status": "failed" }));
    let http = home.state.http.clone().expect("http");
    let read = home.state.mollie.payment(&http, &debit).await;
    assert_eq!(
        settle_payment(&home.state, &read.expect("payment"), april)
            .await
            .expect("settled"),
        Settled::PastDue
    );
    let (code, _) = api_error(home.extra(storage, 1, april).await);
    assert_eq!(code, "PAYMENT_OUTSTANDING");

    // The plan ends: so do its extras.
    engine::end_subscription(&home.state, &master, WS, april)
        .await
        .expect("ended");
    assert_eq!(home.extras().await, (Value::Null, Value::Null));
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn extras_on_a_yearly_plan_are_billed_every_month() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    let home = Private::with_extras(&master, &tenant).await;
    let storage = ExtraKind::Storage100;
    home.buy_for(Cycle::Yearly, datetime!(2027-03-01 09:00:00 UTC))
        .await;

    // Mollie's answer is lost and the payment stands: its webhook grants it.
    "pending".clone_into(&mut home.mollie.recurring_status.lock().expect("lock"));
    let day = datetime!(2027-03-11 09:00:00 UTC);
    home.extra(storage, 2, day).await.expect("ordered");
    let debit = home.last_payment();
    exec(
        &master,
        "update billing_accounts set extras = null where workspace_id = $1",
        &[WS],
    )
    .await;
    exec(
        &master,
        "update billing_payments set metadata = metadata - 'applied' where provider_payment_id = $1",
        &[&debit],
    )
    .await;
    // The same order again takes no second payment row.
    let paid = pay(&home.state, &home.mollie, &debit, day).await;
    assert_eq!(paid, Settled::AddonPaid);
    assert_eq!(home.extras().await.0, json!({ "storage100": 2 }));

    // One of the two withdrawn from while the next month is being collected.
    let report = run_renewals(&home.state, datetime!(2027-04-01 10:00:00 UTC)).await;
    assert_eq!(report.charged, 1);
    assert_eq!(home.amounts().last().map(String::as_str), Some("4.00"));
    assert_eq!(workspace(&master).await["end"], "2028-03-01T09:00:00");

    // Withdrawing from the plan is over; a new pack's own period is not.
    let april = datetime!(2027-04-05 09:00:00 UTC);
    "paid".clone_into(&mut home.mollie.recurring_status.lock().expect("lock"));
    home.extra(storage, 4, april).await.expect("two more");
    let two = home.last_payment();
    let set = home.extra(storage, 1, april).await.expect("lowered");
    assert_eq!(set.quantity, 2, "the first two stay until the anchor");
    assert_eq!(set.scheduled.map(|(quantity, _)| quantity), Some(1));
    assert_eq!(home.refunded(&two).len(), 1);
    assert_eq!(set.refund, 346, "26 of 30 days, twice");
    reset(&master, &tenant).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_company_pays_vat_on_top_of_extra_storage_and_has_no_withdrawal() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed(&master, &tenant).await;
    let before: Option<Value> = sqlx::query_scalar("select features from plans where id = $1")
        .bind(PLAN)
        .fetch_one(&master)
        .await
        .expect("features");
    set_features(
        &master,
        Some(&json!({
            "limits": { "fileStorageGbPerSeat": 1024 },
            "extras": { "storage100": { "price": 500, "max": 10 } }
        })),
    )
    .await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let state = state(
        &master,
        &tenant,
        &mollie,
        &Arc::new(CountingIssuer::default()),
        &Arc::new(FakeInboxes::default()),
        &Arc::new(RecordingMailer::default()),
    );
    subscribe(
        &state,
        &master,
        &tenant,
        &mollie,
        datetime!(2026-11-14 10:00:00 UTC),
    )
    .await;
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let set = async |quantity: i64, now: OffsetDateTime| {
        extras::set(
            &state,
            &master,
            None,
            &actor,
            ExtraKind::Storage100,
            quantity,
            now,
        )
        .await
        .expect("set")
    };

    // Ten days in: 20 of the 30 days, €5 × 20/30 = €3.33, + 21% = €4.03.
    let ordered = set(1, datetime!(2026-11-24 09:00:00 UTC)).await;
    assert_eq!((ordered.quantity, ordered.charged), (1, 403));
    assert_eq!(mollie.last_created()["amount"]["value"], "4.03");
    let gb = storage_limit(&master, WS)
        .await
        .expect("limit")
        .expect("a limit")
        / (1024 * 1024 * 1024);
    assert_eq!(gb, 3 * 1024 + 100);

    // The next day: it runs to the end of the month, nothing goes back.
    let lowered = set(0, datetime!(2026-11-25 09:00:00 UTC)).await;
    assert_eq!((lowered.quantity, lowered.refund), (1, 0));
    assert!(lowered.scheduled.is_some());

    set_features(&master, before.as_ref()).await;
    reset(&master, &tenant).await;
}

/// A new workspace the partner `ptr_billingdb` resells Business to, at €31.
async fn seed_resold(master: &PgPool, tenant: &PgPool) {
    seed_plans(master).await;
    seed_details(tenant).await;
    for sql in [
        "delete from workspace_licences where partner_id = 'ptr_billingdb'",
        "insert into partners (id, name, billing_email) values ('ptr_billingdb', 'Brightdesk IT', 'b@partner.test')
         on conflict do nothing",
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, included_users,
             max_users, monthly_credits, sort_order, is_active)
         values ('plan_billingdb_scale', 'Scale', 'billingdb-scale', 40, 0, 'EUR', 0, 10, 200, 3, true)
         on conflict (id) do update set price_monthly = 40, max_users = 10, deleted_at = null",
    ] {
        exec(master, sql, &[]).await;
    }
    exec(
        master,
        "insert into workspaces (id, clerk_org_id, name, slug, partner_id, is_active, paid_plan_required)
         values ($1, $2, 'Billing DB', 'billing-db-test', 'ptr_billingdb', true, true)",
        &[WS, ORG],
    )
    .await;
    exec(
        master,
        "insert into workspace_licences (id, workspace_id, partner_id, feature_plan_id, max_seats, resale_pricing)
         values ('wsl_billingdb', $1, 'ptr_billingdb', $2, 2,
                 '{\"type\": \"per_seat\", \"currency\": \"EUR\", \"amount\": 3100}')",
        &[WS, PLAN],
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one customer of a partner, from trial to a new price
async fn a_partners_customer_pays_the_partners_price() {
    let Some((master, tenant)) = databases().await else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    let _serial = serial().await;
    reset(&master, &tenant).await;
    seed_resold(&master, &tenant).await;
    let mollie = Arc::new(FakeMollie::default());
    "paid".clone_into(&mut mollie.recurring_status.lock().expect("lock"));
    let issuer = Arc::new(CountingIssuer::default());
    let inboxes = Arc::new(FakeInboxes::default());
    let mailer = Arc::new(RecordingMailer::default());
    let state = state(&master, &tenant, &mollie, &issuer, &inboxes, &mailer);
    let actor = Actor {
        workspace_id: WS.to_owned(),
        user_id: Some("user_billingdb".to_owned()),
        tenant: Some(tenant.clone()),
    };
    let input = |plan: &str, cycle: Cycle| CheckoutInput {
        plan_id: plan.to_owned(),
        seats: 2,
        cycle,
        success_url: None,
        cancel_url: None,
    };
    let t0 = datetime!(2026-12-10 09:00:00 UTC);

    // 1. No subscription yet: new terms have nothing to move.
    assert!(matches!(
        change_terms(&state, &master, WS, PLAN, 3000, t0).await,
        Ok(false)
    ));

    // 2. Another plan or the yearly price can't be bought, by either way in.
    for (plan, cycle) in [
        ("plan_billingdb_scale", Cycle::Monthly),
        (PLAN, Cycle::Yearly),
    ] {
        let input = input(plan, cycle);
        let started = trial::checkout(&state, &master, None, &actor, &input, TrialMethod::Card);
        let (code, message) = api_error(started.await);
        assert_eq!(code, "PARTNER_TERMS");
        assert!(message.starts_with("Brightdesk IT"), "{message}");
        let bought = engine::checkout(&state, &master, None, &actor, &input, t0).await;
        assert_eq!(api_error(bought).0, "PARTNER_TERMS");
    }

    // 3. The trial of the partner's plan, at its price.
    let ours = input(PLAN, Cycle::Monthly);
    trial::checkout(&state, &master, None, &actor, &ours, TrialMethod::Card)
        .await
        .expect("trial checkout");
    assert_eq!(
        pay(&state, &mollie, "tr_billingdb1", t0).await,
        Settled::TrialStarted
    );
    assert_eq!(account(&master).await["unit_amount"], 3100);
    let yearly = input(PLAN, Cycle::Yearly);
    let changed = engine::checkout(&state, &master, None, &actor, &yearly, t0).await;
    assert_eq!(api_error(changed).0, "PARTNER_TERMS");

    // 4. The first charge.
    let report = run_renewals(&state, datetime!(2026-12-24 09:30:00 UTC)).await;
    assert_eq!(report.charged, 1, "{report:?}");
    assert_eq!(
        mollie.last_created()["amount"]["value"],
        "75.02",
        "2 × €31 + 21%"
    );

    // 5. The partner lowers its price: nothing now, the next charge at it.
    let sent = mollie.created.lock().expect("lock").len();
    let t1 = datetime!(2027-01-05 12:00:00 UTC);
    assert!(matches!(
        change_terms(&state, &master, WS, PLAN, 2800, t1).await,
        Ok(true)
    ));
    assert_eq!(mollie.created.lock().expect("lock").len(), sent);
    let report = run_renewals(&state, datetime!(2027-01-24 09:30:00 UTC)).await;
    assert_eq!(report.charged, 1, "{report:?}");
    assert_eq!(
        mollie.last_created()["amount"]["value"],
        "67.76",
        "2 × €28 + 21%"
    );

    // 6. What the customer asked for itself stays: fewer seats at the period's
    // end, then the end of the plan.
    let t2 = datetime!(2027-01-25 12:00:00 UTC);
    engine::set_seats(&state, &master, None, &actor, 1, t2)
        .await
        .expect("fewer seats");
    let refused = change_terms(&state, &master, WS, PLAN, 3000, t2).await;
    assert_eq!(api_error(refused).0, "CONFLICT");
    assert_eq!(account(&master).await["scheduled_seats"], 1);
    engine::cancel(&master, WS, t2).await.expect("cancelled");
    let refused = change_terms(&state, &master, WS, PLAN, 3000, t2).await;
    assert!(api_error(refused).1.contains("cancelled"));

    exec(
        &master,
        "delete from workspace_licences where workspace_id = $1",
        &[WS],
    )
    .await;
}
