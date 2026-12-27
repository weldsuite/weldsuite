//! Buying and renewing domains (ADR HOST-009): Realtime Register registers
//! them, Hetzner's Cloud DNS hosts their zones behind WeldHost's nameservers,
//! and Mollie takes the payment through plan billing ([`crate::billing`]).
//!
//! - **Checkout** ([`start_checkout`]): the domains are checked and priced
//!   (the registry's price, or the catalogue's, with its markup, before
//!   VAT), written as `pending_payment` rows of one order (`dco_…`, in
//!   their metadata), and paid on Mollie's hosted checkout. Nothing is
//!   registered yet.
//! - **Paid** ([`crate::settle_domain_payment`], from Mollie's webhook or
//!   the success page's poll): each row of the order is claimed once, its
//!   zone made at the DNS host, and the domain registered at the registrar
//!   with the platform's contact handles and auto-renew off there. A
//!   payment that fails or expires drops the order's unpaid rows. A paid
//!   domain is never refunded automatically: a registration the registrar
//!   refuses is left `registration_failed` for staff.
//! - **Renewal** ([`charge_and_renew`]): one more year at the catalogue's
//!   renewal price, charged on the workspace's mandate by the sweep before
//!   the domain expires (or at once by "Renew now"), and renewed at the
//!   registrar once paid, on the condition that the domain still expires on
//!   the date that was charged for. Without a mandate the domain is renewed
//!   by hand through a hosted checkout; a sweep that can't charge warns the
//!   workspace's admins once per expiry.

use std::time::Duration as StdDuration;

use weldsuite_catalogs::entity_events::EventName;
use weldsuite_events::{EntityEvent, EventContext, EventSource};
use weldsuite_host_domain::dns_host::{DnsHost, RecordInput, Zone, ZoneError};
use weldsuite_notifications::{NewNotification, create_and_deliver};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::{workspace_members, workspace_settings};

use super::{
    ApiError, BigDecimal, Caller, CheckResult, ColumnTrait, Condition, Created, DNS_ZONE_CREATED,
    DOMAIN_CREATED, DOMAIN_DELETED, DOMAIN_UPDATED, Data, DbErr, Duration, EntityTrait, Expr,
    HostDnsProvider, HostDomainRegistrationStatus, HostDomainStatus, HostState, IntoResponse, Map,
    OffsetDateTime, PgPool, Pricing, PrimitiveDateTime, Providers, QueryFilter, QueryOrder,
    QuerySelect, RealtimeRegistrar, Response, Set, StatusCode, Value, ZoneErrorKind, app_error,
    apply_markup, bad_gateway, catalog_markup, dns_zones, domain_pricing, domains, error_response,
    generate_id, internal, iso_timestamp, js_date_iso, json, live_domain, numeric_text, orm,
    parse_float, persist_zone, poll_renewal, pricing_map, pricing_of, public_domain, round,
    rtr_unconfigured, text, timestamp_of, tld_of, utc_now,
};
use crate::billing::{
    CheckoutReturn, DomainCharge, DomainLine, DomainPayment, DomainPaymentKind, DomainPaymentState,
    RenewalCharge,
};
use crate::js::encode_uri_component;
use crate::registrar::{
    ProcessResult, RegisterInput, RegisteredDomain, platform_contacts, privacy_protect_for_domain,
};

/// The most domains one checkout registers.
const MAX_CHECKOUT_DOMAINS: usize = 10;
/// What a registration or a renewal buys, in months.
const PERIOD_MONTHS: i64 = 12;
/// Plan billing's currency: domains are priced in it.
pub(super) const CURRENCY: &str = "EUR";
/// `registrar` of the domains WeldHost registers.
const REALTIME_REGISTER: &str = "realtimeregister";
/// How long the registrar's webhook may finish a process.
const PROCESS_MAPPING_TTL: StdDuration = StdDuration::from_hours(14 * 24);
/// How long before a domain expires its renewal is charged.
pub(crate) const RENEW_WINDOW: Duration = Duration::days(14);
/// How long after it expired the registrar still renews a domain.
pub(crate) const RENEW_GRACE: Duration = Duration::days(7);
/// Mandate charges per expiry before the sweep stops trying.
pub(crate) const MAX_RENEWAL_ATTEMPTS: i64 = 3;
/// How long after a failed charge the sweep tries again.
pub(crate) const RENEWAL_RETRY: Duration = Duration::days(1);

/// The 503 of an install where buying domains isn't set up: no plan
/// billing, DNS host or platform contact handle.
fn purchase_unavailable() -> Response {
    error_response(
        StatusCode::SERVICE_UNAVAILABLE,
        "DOMAIN_PURCHASE_UNAVAILABLE",
        "Buying domains is not available on this install",
    )
}

/// The 409 of a checkout whose total is no longer the one that was shown:
/// the registry's price moved, or the billing details led to other VAT.
fn price_changed() -> Response {
    error_response(
        StatusCode::CONFLICT,
        "PRICE_CHANGED",
        "The price has changed. Check the new total before you pay.",
    )
}

pub(crate) fn metadata_text<'a>(metadata: Option<&'a Value>, key: &str) -> Option<&'a str> {
    metadata
        .and_then(|m| m.get(key))
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
}

pub(crate) fn metadata_number(metadata: Option<&Value>, key: &str) -> Option<i64> {
    metadata.and_then(|m| m.get(key)).and_then(Value::as_i64)
}

/// `metadata || $patch` on the row (keys in `patch` replace, the rest stay).
fn merge_metadata(column: Option<&Value>, patch: &Value) -> Value {
    let mut merged = column
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(patch) = patch.as_object() {
        for (key, value) in patch {
            if value.is_null() {
                merged.remove(key);
            } else {
                merged.insert(key.clone(), value.clone());
            }
        }
    }
    Value::Object(merged)
}

/// `YYYY-MM-DD` of a stored timestamp.
fn date_of(at: PrimitiveDateTime) -> String {
    let date = at.date();
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

/// The platform path inside the workspace (`/w/<org>/…`), as
/// `workspaceAppUrl` builds it.
fn workspace_path(clerk_org_id: Option<&str>, path: &str) -> String {
    match clerk_org_id.filter(|org| !org.is_empty()) {
        Some(org) => format!("/w/{}{path}", encode_uri_component(org)),
        None => path.to_owned(),
    }
}

async fn publish_system(
    state: &HostState,
    workspace_id: &str,
    event: EventName,
    id: &str,
    data: Value,
) {
    let context = EventContext::new(workspace_id, "system", EventSource::System);
    state
        .events
        .publish_and_wait(&context, EntityEvent::new(event, id, data))
        .await;
}

async fn load_row(db: &PgPool, id: &str) -> Result<Option<domains::Model>, DbErr> {
    domains::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await
}

fn row_event(row: &domains::Model) -> Value {
    json!({ "id": row.id, "name": row.full_domain, "status": row.status })
}

// ── Checkout ────────────────────────────────────────────────────────────────

/// What `POST /checkout` buys, once its body passed `checkoutInput`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct CheckoutInput {
    /// Trimmed, lower-cased and without repeats: `domains` then `domain`.
    pub(super) names: Vec<String>,
    auto_renew: bool,
    contact: Option<Value>,
    /// The total private people were shown, in cents including VAT.
    expected_total: Option<i64>,
}

/// `domainsFromCheckoutInput` and the options.
pub(super) fn checkout_input(body: &Map<String, Value>) -> CheckoutInput {
    let listed = body
        .get("domains")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str);
    let single = body.get("domain").and_then(Value::as_str);
    let mut names: Vec<String> = Vec::new();
    for name in listed.chain(single) {
        let name = name.trim().to_lowercase();
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    CheckoutInput {
        names,
        auto_renew: body
            .get("autoRenew")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        contact: body.get("contact").filter(|c| c.is_object()).cloned(),
        expected_total: body.get("expectedTotal").and_then(Value::as_i64),
    }
}

/// Each domain's line, priced as the search showed it; the refusal for
/// the first that can't be bought.
fn price_lines(
    names: &[String],
    checks: &[CheckResult],
    map: &[(String, Pricing)],
) -> Result<Vec<DomainLine>, Box<Response>> {
    let mut lines = Vec::new();
    let mut currency: Option<String> = None;
    for name in names {
        let check = checks
            .iter()
            .find(|c| c.name.eq_ignore_ascii_case(name))
            .filter(|c| c.available && c.reason.as_deref() != Some("check_failed"));
        let Some(check) = check else {
            return Err(Box::new(
                ApiError::bad_request(format!("Domain {name} is not available for registration"))
                    .into_response(),
            ));
        };
        let tld = tld_of(name);
        let pricing = pricing_of(map, &tld);
        let no_price = || {
            Box::new(
                ApiError::internal()
                    .with_message(format!("No price available for .{tld}"))
                    .into_response(),
            )
        };
        let Some(cents) = apply_markup(check.price_cents, pricing, check.currency.as_deref())
            .filter(|cents| cents.is_finite() && *cents >= 1.0)
        else {
            return Err(no_price());
        };
        let line_currency = pricing
            .and_then(|p| p.currency.clone())
            .or_else(|| check.currency.clone())
            .unwrap_or_else(|| "usd".to_owned())
            .to_lowercase();
        if currency.as_ref().is_some_and(|c| *c != line_currency) {
            return Err(Box::new(
                ApiError::bad_request("All domains in the cart must use the same currency")
                    .into_response(),
            ));
        }
        if !line_currency.eq_ignore_ascii_case(CURRENCY) {
            return Err(no_price());
        }
        currency = Some(line_currency);
        #[allow(clippy::cast_possible_truncation)]
        lines.push(DomainLine {
            domain: name.clone(),
            net: cents.round() as i64,
        });
    }
    Ok(lines)
}

/// `insertOrReusePendingCheckoutRows`: a `pending_payment` row per domain
/// of the order, reusing one of an earlier attempt that never reached
/// checkout.
async fn write_pending_rows(
    db: &PgPool,
    input: &CheckoutInput,
    order_id: &str,
) -> Result<Vec<String>, DbErr> {
    let conn = orm(db);
    let existing = domains::Entity::find()
        .filter(domains::Column::FullDomain.is_in(input.names.clone()))
        .filter(domains::Column::Status.eq(HostDomainStatus::Pending))
        .filter(
            domains::Column::RegistrationStatus.eq(HostDomainRegistrationStatus::PendingPayment),
        )
        .filter(domains::Column::DeletedAt.is_null())
        .order_by_asc(domains::Column::CreatedAt)
        .all(&conn)
        .await?;
    let metadata = json!({ "registrationYears": 1, "checkoutOrderId": order_id });
    let at = utc_now();
    let mut ids = Vec::with_capacity(input.names.len());
    for name in &input.names {
        let privacy = privacy_protect_for_domain(name);
        let reusable = existing.iter().find(|row| {
            row.full_domain == *name
                && metadata_text(row.metadata.as_ref(), "checkoutOrderId").is_none()
        });
        if let Some(row) = reusable {
            domains::Entity::update_many()
                .set(domains::ActiveModel {
                    auto_renew: Set(Some(input.auto_renew)),
                    privacy_protection: Set(Some(privacy)),
                    registrant_contact: Set(input.contact.clone()),
                    metadata: Set(Some(metadata.clone())),
                    updated_at: Set(at),
                    ..Default::default()
                })
                .filter(domains::Column::Id.eq(&row.id))
                .exec(&conn)
                .await?;
            ids.push(row.id.clone());
            continue;
        }
        let id = generate_id("dom");
        domains::Entity::insert(domains::ActiveModel {
            id: Set(id.clone()),
            name: Set(name.split('.').next().unwrap_or_default().to_owned()),
            tld: Set(tld_of(name)),
            full_domain: Set(name.clone()),
            registrar: Set(Some(REALTIME_REGISTER.to_owned())),
            status: Set(HostDomainStatus::Pending),
            registration_status: Set(Some(HostDomainRegistrationStatus::PendingPayment)),
            auto_renew: Set(Some(input.auto_renew)),
            privacy_protection: Set(Some(privacy)),
            registrant_contact: Set(input.contact.clone()),
            metadata: Set(Some(metadata.clone())),
            created_at: Set(at),
            updated_at: Set(at),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await?;
        ids.push(id);
    }
    Ok(ids)
}

/// `metadata ->> 'checkoutOrderId' = $order`.
fn of_order(order_id: &str) -> Expr {
    Expr::cust_with_values("metadata ->> 'checkoutOrderId' = $1", [order_id.to_owned()])
}

/// Soft-deletes the order's rows that were never paid: those of a checkout
/// that failed to start, or of a payment that failed or expired.
async fn drop_unpaid(
    db: &PgPool,
    ids: &[String],
    order_id: &str,
) -> Result<Vec<domains::Model>, DbErr> {
    let at = utc_now();
    domains::Entity::update_many()
        .set(domains::ActiveModel {
            deleted_at: Set(Some(at)),
            updated_at: Set(at),
            ..Default::default()
        })
        .filter(domains::Column::Id.is_in(ids.to_vec()))
        .filter(
            domains::Column::RegistrationStatus.eq(HostDomainRegistrationStatus::PendingPayment),
        )
        .filter(domains::Column::DeletedAt.is_null())
        .filter(of_order(order_id))
        .exec_with_returning(&orm(db))
        .await
}

/// `jsonb_set(coalesce(metadata, '{}'), '{key}', to_jsonb($value))`.
fn set_metadata_key(key: &str, value: &str) -> Expr {
    Expr::cust_with_values(
        format!("jsonb_set(coalesce(metadata, '{{}}'::jsonb), '{{{key}}}', to_jsonb($1::text))"),
        [value.to_owned()],
    )
}

/// Refuses ([`price_changed`]) a checkout that would charge private people
/// another total than the one they were shown.
async fn check_total(
    billing: &dyn crate::DomainBilling,
    caller: &Caller,
    input: &CheckoutInput,
    lines: &[DomainLine],
) -> Result<(), Box<Response>> {
    let Some(expected) = input.expected_total else {
        return Ok(());
    };
    let nets: Vec<i64> = lines.iter().map(|line| line.net).collect();
    let prices = billing
        .consumer_prices(caller.http.clone(), &caller.workspace_id, &nets)
        .await?;
    if prices.is_some_and(|prices| prices.iter().sum::<i64>() != expected) {
        return Err(Box::new(price_changed()));
    }
    Ok(())
}

/// `POST /domains/checkout`: the hosted checkout of the domains' first year.
pub(super) async fn start_checkout(
    state: &HostState,
    caller: &Caller,
    input: CheckoutInput,
) -> Response {
    let Some(billing) = state.billing.clone() else {
        return purchase_unavailable();
    };
    let providers = caller.providers(state);
    let Some(rtr) = providers.rtr.clone() else {
        return rtr_unconfigured();
    };
    if providers.new_zone_host().is_none() || platform_contacts(&providers.contacts).is_none() {
        return purchase_unavailable();
    }
    if input.names.is_empty() {
        return ApiError::bad_request("Provide at least one domain").into_response();
    }
    if input.names.len() > MAX_CHECKOUT_DOMAINS {
        return ApiError::bad_request(format!(
            "You can register up to {MAX_CHECKOUT_DOMAINS} domains at a time"
        ))
        .into_response();
    }
    let Some(master) = caller.master(state) else {
        return internal(&"no master database", "Failed to initiate checkout");
    };
    let map = match pricing_map(&master).await {
        Ok(map) => map,
        Err(error) => return internal(&error, "Failed to initiate checkout"),
    };
    let checks = rtr.check_domains(&input.names).await;
    let lines = match price_lines(&input.names, &checks, &map) {
        Ok(lines) => lines,
        Err(refusal) => return *refusal,
    };
    if let Err(refusal) = check_total(billing.as_ref(), caller, &input, &lines).await {
        return *refusal;
    }
    let order_id = generate_id("dco");
    let ids = match write_pending_rows(&caller.db, &input, &order_id).await {
        Ok(ids) => ids,
        Err(error) => return internal(&error, "Failed to initiate checkout"),
    };
    let query = format!("registration_ids={}", ids.join(","));
    let org = caller.clerk_org_id.as_deref();
    let success = workspace_path(org, &format!("/weldhost/domains/purchase/success?{query}"));
    let cancel = workspace_path(org, &format!("/weldhost/domains/purchase/cancel?{query}"));
    let user = caller.events.user_id.clone();
    let charge = DomainCharge {
        workspace_id: &caller.workspace_id,
        user_id: Some(&user),
        kind: DomainPaymentKind::Registration,
        order_id: &order_id,
        domain_ids: &ids,
        lines: &lines,
        currency: CURRENCY,
    };
    let back = CheckoutReturn {
        success_path: &success,
        cancel_path: Some(&cancel),
    };
    let started = match billing.checkout(caller.http.clone(), charge, back).await {
        Ok(started) => started,
        Err(refusal) => {
            if let Err(error) = drop_unpaid(&caller.db, &ids, &order_id).await {
                tracing::error!(%error, order = %order_id, "[host] unpaid domain rows not dropped");
            }
            return *refusal;
        }
    };
    // The success page's poll reads the payment back by this id.
    if let Err(error) = domains::Entity::update_many()
        .col_expr(
            domains::Column::Metadata,
            set_metadata_key("checkoutPaymentId", &started.payment_id),
        )
        .filter(domains::Column::Id.is_in(ids.clone()))
        .exec(&orm(&caller.db))
        .await
    {
        tracing::error!(%error, order = %order_id, "[host] checkout payment id not stored");
    }
    for (id, name) in ids.iter().zip(&input.names) {
        caller.publish(
            state,
            DOMAIN_CREATED,
            id,
            &json!({ "id": id, "name": name, "status": "pending" }),
        );
    }
    Created(json!({
        "checkoutSessionId": started.payment_id,
        "checkoutUrl": started.checkout_url,
        "registrationIds": ids,
    }))
    .into_response()
}

/// A paid checkout the webhook hasn't settled yet (it is late, or can't
/// reach this install), read back from Mollie for the success page's poll.
pub(super) async fn refresh_checkout(state: &HostState, caller: &Caller, row: &Value) {
    // `pending_registration` too: a claim that was cut off is taken over by
    // `register_one`, once it is old enough.
    let waiting = match text(row, "registrationStatus") {
        Some("pending_payment") => true,
        Some("pending_registration") => row
            .get("updatedAt")
            .and_then(Value::as_str)
            .and_then(|at| timestamp_of(at).ok())
            .is_some_and(|claimed| claim_is_stale(claimed, utc_now())),
        _ => false,
    };
    if !waiting {
        return;
    }
    let Some(billing) = &state.billing else {
        return;
    };
    let Some(payment_id) = metadata_text(row.get("metadata"), "checkoutPaymentId") else {
        return;
    };
    match billing.refresh(payment_id).await {
        Ok(Some(payment))
            if payment.state != DomainPaymentState::Open
                && payment.workspace_id == caller.workspace_id =>
        {
            if let Err(error) =
                settle_detached(state, &caller.db, &caller.workspace_id, &payment).await
            {
                tracing::warn!(%error, payment = %payment.payment_id, "[host] domain payment not settled from the poll");
            }
        }
        Ok(_) => {}
        Err(refusal) => {
            tracing::warn!(status = %refusal.status(), payment = payment_id, "[host] domain payment not read back");
        }
    }
}

/// A domain payment read back from Mollie by the sweep and applied, in case
/// its webhook was missed or Mollie stopped retrying it: a mandate charge
/// still being collected (a direct debit takes days), or a paid registration
/// that couldn't be finished yet.
pub(crate) async fn refresh_domain_payment(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    payment_id: &str,
) -> Result<(), String> {
    let Some(billing) = &state.billing else {
        return Ok(());
    };
    match billing.refresh(payment_id).await {
        Ok(Some(payment))
            if payment.state != DomainPaymentState::Open
                && payment.workspace_id == workspace_id =>
        {
            settle_in(state, db, workspace_id, &payment).await
        }
        Ok(_) => Ok(()),
        Err(refusal) => Err(format!("payment not read back ({})", refusal.status())),
    }
}

// ── Paid ────────────────────────────────────────────────────────────────────

/// Applies a domain payment Mollie reported (and the server read back):
/// registers or renews the domains once it is paid, drops an order that
/// won't be. `Err` when it should be retried (Mollie calls the webhook
/// again).
pub async fn settle_domain_payment(
    state: &HostState,
    payment: &DomainPayment,
) -> Result<(), String> {
    if payment.state == DomainPaymentState::Open {
        return Ok(());
    }
    let tenants = state
        .tenants
        .as_ref()
        .ok_or_else(|| "no tenant databases".to_owned())?;
    let (db, workspace_id) = tenants(payment.workspace_id.clone()).await?;
    settle_detached(state, &db, &workspace_id, payment).await
}

/// [`settle_in`] for a web request (Mollie's webhook, the success page's
/// poll): a request whose client hangs up is dropped where it stands, which
/// would leave a paid domain claimed and never registered.
async fn settle_detached(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    payment: &DomainPayment,
) -> Result<(), String> {
    let (state, db, workspace_id, payment) = (
        state.clone(),
        db.clone(),
        workspace_id.to_owned(),
        payment.clone(),
    );
    detached(async move { settle_in(&state, &db, &workspace_id, &payment).await }).await
}

/// Runs `work` to its end, also when the caller is dropped while waiting.
async fn detached(
    work: impl Future<Output = Result<(), String>> + Send + 'static,
) -> Result<(), String> {
    tokio::spawn(work)
        .await
        .unwrap_or_else(|error| Err(format!("settling stopped: {error}")))
}

async fn settle_in(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    payment: &DomainPayment,
) -> Result<(), String> {
    // Before the work too: if the server stops halfway, the sweep still
    // comes by for what was left.
    mark_sweep(state, workspace_id).await;
    let result = match (payment.kind, payment.state) {
        (_, DomainPaymentState::Open) => Ok(()),
        (DomainPaymentKind::Registration, DomainPaymentState::Paid) => {
            register_order(state, db, workspace_id, payment).await
        }
        (DomainPaymentKind::Registration, DomainPaymentState::Failed) => {
            let dropped = drop_unpaid(db, &payment.domain_ids, &payment.order_id)
                .await
                .map_err(|error| error.to_string())?;
            for row in &dropped {
                publish_system(state, workspace_id, DOMAIN_DELETED, &row.id, row_event(row)).await;
            }
            Ok(())
        }
        (DomainPaymentKind::Renewal, DomainPaymentState::Paid) => {
            let providers = Providers::new(None, state.http.clone());
            let rtr = providers
                .rtr
                .ok_or_else(|| "Realtime Register is not configured".to_owned())?;
            let mut retry = None;
            for id in &payment.domain_ids {
                if let Err(error) =
                    renew_paid(state, db, workspace_id, &rtr, id, &payment.payment_id).await
                {
                    tracing::error!(%error, domain = %id, payment = %payment.payment_id, "[host] paid renewal not renewed yet");
                    retry = Some(error);
                }
            }
            retry.map_or(Ok(()), Err)
        }
        (DomainPaymentKind::Renewal, DomainPaymentState::Failed) => {
            // A hosted checkout left unpaid is nothing to act on; a mandate
            // charge that failed afterwards (a direct debit) warns the admins.
            if !payment.order_id.starts_with("dco_") {
                for id in &payment.domain_ids {
                    if let Some(row) = load_row(db, id).await.map_err(|e| e.to_string())? {
                        patch_metadata(db, &row, &json!({ "renewalStatus": "refused" }))
                            .await
                            .map_err(|e| e.to_string())?;
                        warn_admins(state, db, workspace_id, &row, Warning::Refused).await;
                    }
                }
            }
            Ok(())
        }
    };
    mark_sweep(state, workspace_id).await;
    result
}

/// Has the daily sweep look at the workspace.
async fn mark_sweep(state: &HostState, workspace_id: &str) {
    if let Some(master) = &state.master {
        weldsuite_db::due_index::mark_due(
            master,
            crate::renew_due::KIND,
            workspace_id,
            OffsetDateTime::now_utc(),
        )
        .await;
    }
}

/// Registers each paid domain of the order.
async fn register_order(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    payment: &DomainPayment,
) -> Result<(), String> {
    let mut providers = Providers::new(None, state.http.clone());
    providers.dns.workspace = Some(workspace_id.to_owned());
    let rtr = providers
        .rtr
        .clone()
        .ok_or_else(|| "Realtime Register is not configured".to_owned())?;
    let (registrant, contacts) = platform_contacts(&providers.contacts)
        .ok_or_else(|| "REALTIME_REGISTER_CONTACT_ADMIN is not set".to_owned())?;
    let dns = providers
        .new_zone_host()
        .ok_or_else(|| "HETZNER_DNS_API_TOKEN is not set".to_owned())?;
    let registrar = Registrar {
        rtr: &rtr,
        dns: &dns,
        registrant: &registrant,
        contacts: &contacts,
    };
    let mut retry = None;
    for id in &payment.domain_ids {
        if let Err(error) =
            register_one(state, db, workspace_id, &registrar, id, &payment.order_id).await
        {
            tracing::error!(%error, domain = %id, order = %payment.order_id, "[host] paid domain not registered yet");
            retry = Some(error);
        }
    }
    retry.map_or(Ok(()), Err)
}

/// What registering needs.
struct Registrar<'a> {
    rtr: &'a RealtimeRegistrar,
    dns: &'a weldsuite_host_domain::dns_host::Dns,
    registrant: &'a str,
    contacts: &'a Value,
}

/// Why a zone wasn't made.
#[derive(Debug, PartialEq, Eq)]
enum ZoneStep {
    /// Try again later (the DNS host or the database was unreachable).
    Retry(String),
    /// It won't work for this domain.
    Fail(String),
}

impl From<ZoneError> for ZoneStep {
    fn from(error: ZoneError) -> Self {
        match error.kind {
            ZoneErrorKind::InAnotherAccount | ZoneErrorKind::InvalidDomain => {
                Self::Fail(error.message)
            }
            ZoneErrorKind::AuthFailed | ZoneErrorKind::Unknown => Self::Retry(error.to_string()),
        }
    }
}

/// The zone an attempt that was cut off made at the DNS host before its row
/// was written: `None` when the host has none. It may have stopped before
/// the branded nameservers were added, so they are added again (one already
/// there stays as it is). The host refuses a zone of another workspace.
async fn leftover_zone(dns: &dyn DnsHost, domain: &str) -> Result<Option<Zone>, ZoneError> {
    let Some(zone) = dns.get_zone(domain).await? else {
        return Ok(None);
    };
    for nameserver in &zone.nameservers {
        let record = RecordInput {
            kind: "NS".to_owned(),
            name: "@".to_owned(),
            content: nameserver.clone(),
            ttl: None,
            priority: None,
            comment: None,
        };
        dns.create_record(&zone.id, &record).await?;
    }
    Ok(Some(zone))
}

/// The domain's zone and its nameservers: the one an earlier attempt made,
/// or a new one (its row's id, to announce). `cut_off`: an earlier attempt
/// ended halfway, and may have left a zone without a row.
async fn zone_for(
    db: &PgPool,
    row: &domains::Model,
    dns: &weldsuite_host_domain::dns_host::Dns,
    cut_off: bool,
) -> Result<(Vec<String>, Option<String>), ZoneStep> {
    let existing = dns_zones::Entity::find()
        .filter(dns_zones::Column::DomainId.eq(&row.id))
        .filter(dns_zones::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
        .map_err(|error| ZoneStep::Retry(error.to_string()))?;
    if let Some(zone) = existing {
        let nameservers: Vec<String> = zone
            .external_nameservers
            .as_ref()
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        if !nameservers.is_empty() {
            return Ok((nameservers, None));
        }
    }
    let leftover = if cut_off {
        leftover_zone(dns.as_ref(), &row.full_domain)
            .await
            .map_err(ZoneStep::from)?
    } else {
        None
    };
    let made_now = leftover.is_none();
    let created = match leftover {
        Some(zone) => Ok(zone),
        None => dns.create_zone(&row.full_domain).await,
    };
    let zone = created.map_err(ZoneStep::from)?;
    let zone_row_id = generate_id("zone");
    if let Err(error) = persist_zone(
        db,
        &row.id,
        &row.full_domain,
        &zone,
        HostDnsProvider::Hetzner,
        &zone_row_id,
        false,
    )
    .await
    {
        if made_now {
            dns.delete_zone(&zone.id).await;
        }
        return Err(ZoneStep::Retry(error.to_string()));
    }
    Ok((zone.nameservers, Some(zone_row_id)))
}

/// Registers one paid row of `order_id`, once: only the call that moves it
/// from `pending_payment` to `pending_registration` goes on, or that takes
/// over a claim cut off before it ended ([`CLAIM_STALE`]). `Err` to be
/// retried (the row is left unpaid-looking again for the retry to claim):
/// the DNS host or the registrar was unreachable. A registrar that answers
/// with a refusal leaves the row `registration_failed`.
#[allow(clippy::too_many_lines)]
async fn register_one(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    registrar: &Registrar<'_>,
    id: &str,
    order_id: &str,
) -> Result<(), String> {
    let error_text = |error: DbErr| error.to_string();
    let Some(row) = load_row(db, id).await.map_err(error_text)? else {
        tracing::error!(
            domain = id,
            order = order_id,
            "[host] paid domain row not found"
        );
        return Ok(());
    };
    if row.registration_status == Some(HostDomainRegistrationStatus::Registered)
        || row.status == HostDomainStatus::Active
    {
        return Ok(());
    }
    // Stamped once: a paid row left `pending_payment` by a retry is one the
    // sweep finishes (`retry_paid_registrations`), unlike an unpaid one.
    let mut paid = json!({ PAID_AT: paid_at(row.metadata.as_ref(), OffsetDateTime::now_utc()) });
    let now = utc_now();
    let mut uncertain = uncertain_since(row.metadata.as_ref());
    if row.registration_status == Some(HostDomainRegistrationStatus::PendingRegistration)
        && uncertain.is_none()
    {
        // Cut off at an unknown point: the registrar may have the domain.
        uncertain = Some(row.updated_at);
        paid[REGISTRATION_UNCERTAIN] = json!(iso_timestamp(row.updated_at.assume_utc()));
    }
    let claimed = domains::Entity::update_many()
        .set(domains::ActiveModel {
            registration_status: Set(Some(HostDomainRegistrationStatus::PendingRegistration)),
            metadata: Set(Some(merge_metadata(row.metadata.as_ref(), &paid))),
            updated_at: Set(now),
            ..Default::default()
        })
        .filter(domains::Column::Id.eq(id))
        // The status it was read with, so a claim made since is left alone.
        .filter(domains::Column::RegistrationStatus.eq(row.registration_status))
        .filter(claimable(now))
        .filter(domains::Column::DeletedAt.is_null())
        .filter(of_order(order_id))
        .exec(&orm(db))
        .await
        .map_err(error_text)?
        .rows_affected;
    if claimed == 0 {
        if row.deleted_at.is_some()
            && row.registration_status == Some(HostDomainRegistrationStatus::PendingPayment)
        {
            tracing::error!(
                domain = %row.full_domain,
                order = order_id,
                "[host] a domain was paid after its checkout was abandoned: not registered; register or refund it by hand"
            );
        }
        return Ok(());
    }
    let (nameservers, new_zone) = match zone_for(db, &row, registrar.dns, uncertain.is_some()).await
    {
        Ok(zone) => zone,
        Err(ZoneStep::Retry(message)) => {
            unclaim(db, id).await;
            return Err(message);
        }
        Err(ZoneStep::Fail(message)) => {
            mark_failed(db, &row, &message, None)
                .await
                .map_err(error_text)?;
            announce(state, db, workspace_id, id).await;
            return Ok(());
        }
    };
    if let Some(zone_row_id) = &new_zone {
        publish_system(
            state,
            workspace_id,
            DNS_ZONE_CREATED,
            zone_row_id,
            json!({ "id": zone_row_id, "name": row.full_domain, "status": "pending" }),
        )
        .await;
    }
    let years = metadata_number(row.metadata.as_ref(), "registrationYears")
        .filter(|years| *years >= 1)
        .unwrap_or(1);
    let privacy = privacy_protect_for_domain(&row.full_domain);
    let input = RegisterInput {
        name: &row.full_domain,
        registrant: registrar.registrant,
        contacts: registrar.contacts,
        nameservers: &nameservers,
        privacy_protect: privacy,
        period_months: years * PERIOD_MONTHS,
    };
    if uncertain.is_some() {
        // An earlier call got no answer: if it went through, the domain is
        // in our account already, and registering it again would fail.
        match registrar.rtr.get_domain(&row.full_domain).await {
            Ok(domain) => {
                apply_registered(db, &row, &domain, registrar.registrant)
                    .await
                    .map_err(error_text)?;
                announce(state, db, workspace_id, id).await;
                return Ok(());
            }
            Err(error) if error.is_transient() => {
                unclaim(db, id).await;
                return Err(error.to_string());
            }
            Err(_) => {}
        }
    }
    let written = match registrar.rtr.register(&input).await {
        Ok(ProcessResult::Completed(domain)) => {
            apply_registered(db, &row, &domain, registrar.registrant).await
        }
        Ok(ProcessResult::Pending {
            process_id,
            privacy_protect,
        }) => {
            let at = utc_now();
            let written = domains::Entity::update_many()
                .set(domains::ActiveModel {
                    registration_status: Set(Some(HostDomainRegistrationStatus::PendingWorkflow)),
                    registrar: Set(Some(REALTIME_REGISTER.to_owned())),
                    rtr_process_id: Set(Some(process_id.to_string())),
                    rtr_registrant_handle: Set(Some(registrar.registrant.to_owned())),
                    privacy_protection: Set(Some(privacy_protect)),
                    updated_at: Set(at),
                    ..Default::default()
                })
                .filter(domains::Column::Id.eq(id))
                .exec(&orm(db))
                .await
                .map(|_| ());
            map_process(state, workspace_id, id, process_id, "registration").await;
            written
        }
        Ok(ProcessResult::Failed { code, message }) => {
            mark_failed(db, &row, &message, Some((None, &code))).await
        }
        Err(error) if error.is_transient() => {
            // The registrar was unreachable: release the claim, and answer
            // an error so Mollie's webhook (or the success page) retries.
            tracing::warn!(%error, domain = %row.full_domain, "[host] registrar unreachable; the registration is retried");
            if uncertain.is_none() {
                let since = iso_timestamp(OffsetDateTime::now_utc());
                if let Err(db_error) =
                    patch_metadata(db, &row, &json!({ REGISTRATION_UNCERTAIN: since })).await
                {
                    tracing::error!(%db_error, domain = id, "[host] registration retry flag not stored");
                }
            }
            unclaim(db, id).await;
            return Err(error.to_string());
        }
        Err(error) if still_settling(uncertain, utc_now()) => {
            // The unanswered call may have started a registration process
            // at the registrar, which refuses a second one until it ends.
            // Retried: once it ends, the lookup above finds the domain.
            tracing::warn!(%error, domain = %row.full_domain, "[host] registrar refused a registration an earlier call may still be making; retried");
            unclaim(db, id).await;
            return Err(error.to_string());
        }
        Err(error) => {
            mark_failed(
                db,
                &row,
                &error.message,
                Some((Some(error.status), &error.code)),
            )
            .await
        }
    };
    written.map_err(error_text)?;
    announce(state, db, workspace_id, id).await;
    Ok(())
}

/// Metadata key: when a registration call first got no answer (ISO time),
/// so the registrar may have registered the domain, or started to. The retry
/// asks the registrar first.
const REGISTRATION_UNCERTAIN: &str = "registrationUncertain";

/// How long after an unanswered call a refusal is retried rather than taken
/// as final: long enough for a registry's process to finish, and inside the
/// day or so Mollie keeps calling the webhook.
const UNCERTAIN_WAIT: Duration = Duration::hours(24);

/// When the row's first unanswered registration call was, if it had one.
fn uncertain_since(metadata: Option<&Value>) -> Option<PrimitiveDateTime> {
    metadata
        .and_then(|metadata| metadata.get(REGISTRATION_UNCERTAIN))
        .and_then(Value::as_str)
        .and_then(|iso| timestamp_of(iso).ok())
}

/// How long a claim (`pending_registration`) may take. An older one was cut
/// off (the server stopped, or the database refused the result) and is taken
/// over. Longer than the zone and registrar calls of one domain can take.
const CLAIM_STALE: Duration = Duration::minutes(10);

/// Whether a claim last written at `claimed` was cut off.
fn claim_is_stale(claimed: PrimitiveDateTime, now: PrimitiveDateTime) -> bool {
    now - claimed >= CLAIM_STALE
}

/// The rows a registration may claim: paid ones waiting, and claims that
/// were cut off ([`claim_is_stale`]).
fn claimable(now: PrimitiveDateTime) -> Condition {
    Condition::any()
        .add(domains::Column::RegistrationStatus.eq(HostDomainRegistrationStatus::PendingPayment))
        .add(
            Condition::all()
                .add(
                    domains::Column::RegistrationStatus
                        .eq(HostDomainRegistrationStatus::PendingRegistration),
                )
                .add(domains::Column::UpdatedAt.lte(now - CLAIM_STALE)),
        )
}

/// Whether a refusal may still be the registrar finishing an earlier call.
fn still_settling(since: Option<PrimitiveDateTime>, now: PrimitiveDateTime) -> bool {
    since.is_some_and(|since| now - since < UNCERTAIN_WAIT)
}

/// Metadata key: when the row's payment was first found paid (ISO time).
const PAID_AT: &str = "paidAt";

/// The row's `paidAt`, or `now` the first time.
fn paid_at(metadata: Option<&Value>, now: OffsetDateTime) -> String {
    metadata_text(metadata, PAID_AT).map_or_else(|| iso_timestamp(now), str::to_owned)
}

/// Paid registrations still waiting (`pending_payment` with `paidAt`): the
/// DNS host or the registrar was unreachable, or an unanswered call was
/// still settling, and Mollie may have stopped calling the webhook. Or a
/// claim (`pending_registration`) that was cut off. Each
/// payment is read back and applied again, so the domain is registered, or
/// once the wait is over marked `registration_failed` for staff. Called by
/// the daily sweep; answers how many rows were waiting.
pub(crate) async fn retry_paid_registrations(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
) -> Result<usize, String> {
    let rows = domains::Entity::find()
        .filter(domains::Column::DeletedAt.is_null())
        .filter(domains::Column::RegistrationStatus.is_in([
            HostDomainRegistrationStatus::PendingPayment,
            HostDomainRegistrationStatus::PendingRegistration,
        ]))
        .filter(Expr::cust_with_values(
            "(metadata ->> $1) IS NOT NULL",
            [PAID_AT.to_owned()],
        ))
        .all(&orm(db))
        .await
        .map_err(|error| error.to_string())?;
    let payments: std::collections::BTreeSet<&str> = rows
        .iter()
        .filter_map(|row| metadata_text(row.metadata.as_ref(), "checkoutPaymentId"))
        .collect();
    for payment_id in payments {
        if let Err(error) = refresh_domain_payment(state, db, workspace_id, payment_id).await {
            tracing::error!(%error, payment = payment_id, "[host] paid domain registration still waiting");
        }
    }
    Ok(rows.len())
}

/// `pending_registration` back to `pending_payment`, for the retry.
async fn unclaim(db: &PgPool, id: &str) {
    if let Err(error) = domains::Entity::update_many()
        .set(domains::ActiveModel {
            registration_status: Set(Some(HostDomainRegistrationStatus::PendingPayment)),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(domains::Column::Id.eq(id))
        .filter(
            domains::Column::RegistrationStatus
                .eq(HostDomainRegistrationStatus::PendingRegistration),
        )
        .exec(&orm(db))
        .await
    {
        tracing::error!(%error, domain = id, "[host] domain claim not released");
    }
}

/// `domain:updated` with the row as it is now.
async fn announce(state: &HostState, db: &PgPool, workspace_id: &str, id: &str) {
    match load_row(db, id).await {
        Ok(Some(row)) => {
            publish_system(state, workspace_id, DOMAIN_UPDATED, id, row_event(&row)).await;
        }
        Ok(None) => {}
        Err(error) => tracing::warn!(%error, domain = id, "[host] domain event not published"),
    }
}

/// `rtr:process:<id>` → the row, for the registrar's webhook.
async fn map_process(state: &HostState, workspace_id: &str, id: &str, process_id: i64, kind: &str) {
    let Some(cache) = &state.cache else {
        return;
    };
    let mapping = json!({ "workspaceId": workspace_id, "domainId": id, "kind": kind }).to_string();
    if let Err(error) = cache
        .put_boxed(
            &format!("rtr:process:{process_id}"),
            &mapping,
            Some(PROCESS_MAPPING_TTL),
        )
        .await
    {
        tracing::warn!(%error, domain = id, "[host] registrar process mapping not cached");
    }
}

/// A stored expiry from the registrar's date; `None` for none, or one it
/// can't read.
fn expiry_of(domain: &RegisteredDomain) -> Option<PrimitiveDateTime> {
    domain
        .expires_at
        .as_deref()
        .filter(|at| !at.is_empty())
        .and_then(js_date_iso)
        .and_then(|iso| timestamp_of(&iso).ok())
}

fn registrar_status_of(domain: &RegisteredDomain) -> String {
    domain.status.join(",").chars().take(100).collect()
}

async fn apply_registered(
    db: &PgPool,
    row: &domains::Model,
    domain: &RegisteredDomain,
    registrant: &str,
) -> Result<(), DbErr> {
    let at = utc_now();
    domains::Entity::update_many()
        .set(domains::ActiveModel {
            status: Set(HostDomainStatus::Active),
            registration_status: Set(Some(HostDomainRegistrationStatus::Registered)),
            registrar: Set(Some(REALTIME_REGISTER.to_owned())),
            external_registrar_id: Set(Some(domain.id.clone())),
            registrar_status: Set(Some(registrar_status_of(domain))),
            registered_at: Set(Some(at)),
            expires_at: Set(expiry_of(domain)),
            locked: Set(Some(domain.locked)),
            auto_renew: Set(Some(row.auto_renew.unwrap_or(true))),
            privacy_protection: Set(Some(domain.privacy_protect)),
            rtr_registrant_handle: Set(Some(registrant.to_owned())),
            registrar_synced_at: Set(Some(at)),
            updated_at: Set(at),
            ..Default::default()
        })
        .filter(domains::Column::Id.eq(&row.id))
        .exec(&orm(db))
        .await?;
    tracing::info!(domain = %row.full_domain, "[host] domain registered");
    Ok(())
}

/// A paid registration the registrar (or the DNS host) refused: left for
/// staff, never refunded automatically.
async fn mark_failed(
    db: &PgPool,
    row: &domains::Model,
    message: &str,
    rtr: Option<(Option<u16>, &str)>,
) -> Result<(), DbErr> {
    tracing::error!(domain = %row.full_domain, message, "[host] paid domain registration failed; resolve it by hand");
    let patch = json!({
        "error": message,
        "rtrStatus": rtr.and_then(|(status, _)| status),
        "rtrCode": rtr.map(|(_, code)| code),
    });
    domains::Entity::update_many()
        .set(domains::ActiveModel {
            status: Set(HostDomainStatus::Cancelled),
            registration_status: Set(Some(HostDomainRegistrationStatus::RegistrationFailed)),
            metadata: Set(Some(merge_metadata(row.metadata.as_ref(), &patch))),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(domains::Column::Id.eq(&row.id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

// ── Renewal ─────────────────────────────────────────────────────────────────

/// What renewing a domain came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RenewOutcome {
    /// One more year at the registrar.
    Renewed,
    /// Paid; the registrar's process finishes it.
    Renewing,
    /// The payment is being collected; the webhook renews.
    Pending,
    /// No mandate to charge.
    NoMandate,
    /// The mandate refused the charge.
    Refused,
    /// Paid, but the registrar refused the renewal: staff renew it.
    Failed,
    /// Nothing to do (this payment renewed it already).
    Skipped,
}

/// Why a renewal couldn't be charged.
pub(crate) enum RenewError {
    /// The catalogue has no renewal price for the TLD.
    NoPrice,
    /// Billing refused (billing details missing, a partner workspace, the
    /// provider unreachable).
    Refusal(Box<Response>),
    Db(DbErr),
}

impl From<DbErr> for RenewError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

impl std::fmt::Display for RenewError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoPrice => f.write_str("no renewal price"),
            Self::Refusal(response) => write!(f, "billing refused ({})", response.status()),
            Self::Db(error) => error.fmt(f),
        }
    }
}

/// A year's renewal of `tld` in cents before VAT.
async fn renewal_price(master: &PgPool, tld: &str) -> Result<Option<i64>, DbErr> {
    Ok(renewal_of(&renewal_prices(master).await?, tld))
}

/// `tld`'s price in [`renewal_prices`]: a later row for the same TLD wins.
pub(super) fn renewal_of(prices: &[(String, Option<i64>)], tld: &str) -> Option<i64> {
    prices
        .iter()
        .rev()
        .find(|(row_tld, _)| row_tld.eq_ignore_ascii_case(tld))
        .and_then(|(_, price)| *price)
}

/// Every active TLD (without its dot) with a year's renewal in cents before
/// VAT: the catalogue's renewal price with its markup (`applyMarkup(…,
/// 'renewal')`), `None` when it isn't in euros.
#[allow(clippy::type_complexity)]
pub(super) async fn renewal_prices(master: &PgPool) -> Result<Vec<(String, Option<i64>)>, DbErr> {
    let rows: Vec<(String, String, BigDecimal, Option<i32>, Option<BigDecimal>)> =
        domain_pricing::Entity::find()
            .select_only()
            .columns([
                domain_pricing::Column::Tld,
                domain_pricing::Column::Currency,
                domain_pricing::Column::RenewalPrice,
                domain_pricing::Column::MarkupAmount,
                domain_pricing::Column::MarkupPercent,
            ])
            .filter(domain_pricing::Column::IsActive.eq(true))
            .into_tuple()
            .all(&orm(master))
            .await?;
    Ok(rows
        .into_iter()
        .map(|(tld, currency, price, markup_amount, markup_percent)| {
            let tld = tld.strip_prefix('.').unwrap_or(&tld).to_owned();
            let cents = renewal_cents(currency, &price, markup_amount, markup_percent.as_ref());
            (tld, cents)
        })
        .collect())
}

/// A catalogue row's renewal price with its markup, in cents.
fn renewal_cents(
    currency: String,
    price: &BigDecimal,
    markup_amount: Option<i32>,
    markup_percent: Option<&BigDecimal>,
) -> Option<i64> {
    if !currency.eq_ignore_ascii_case(CURRENCY) {
        return None;
    }
    let pricing = Pricing {
        currency: Some(currency),
        registration_price: None,
        markup_amount,
        markup_percent: markup_percent.map(numeric_text),
    };
    let major = parse_float(&json!(numeric_text(price))).filter(|m| m.is_finite())?;
    let cents = catalog_markup(round(major * 100.0), Some(&pricing));
    #[allow(clippy::cast_possible_truncation)]
    (cents.is_finite() && cents >= 1.0).then(|| cents.round() as i64)
}

/// `GET /domains/:id/renewal-price`: what "Renew now" would charge for one
/// more year, `{ price, currency, priceIncludesVat }`: including VAT for
/// private people, before VAT for a workspace for work. `price` is `null`
/// for a domain WeldHost doesn't renew, or a TLD without a price.
pub(super) async fn renewal_quote(state: &HostState, caller: &Caller, id: &str) -> Response {
    let row = match domains::Entity::find_by_id(id.to_owned())
        .filter(domains::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await
    {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found("Domain", Some(id)).into_response(),
        Err(error) => return app_error(&error),
    };
    let Some(master) = caller.master(state) else {
        return internal(&"no master database", "Failed to fetch the renewal price");
    };
    let net = if row.registrar.as_deref() == Some(REALTIME_REGISTER) {
        match renewal_price(&master, &row.tld).await {
            Ok(net) => net,
            Err(error) => return internal(&error, "Failed to fetch the renewal price"),
        }
    } else {
        None
    };
    let nets: Vec<i64> = net.into_iter().collect();
    let consumer = match &state.billing {
        Some(billing) => {
            match billing
                .consumer_prices(caller.http.clone(), &caller.workspace_id, &nets)
                .await
            {
                Ok(consumer) => consumer,
                Err(refusal) => return *refusal,
            }
        }
        None => None,
    };
    let includes_vat = consumer.is_some();
    Data(json!({
        "price": consumer.unwrap_or(nets).first(),
        "currency": CURRENCY,
        "priceIncludesVat": includes_vat,
    }))
    .into_response()
}

/// `metadata || patch` on the domain.
/// Merges `patch` into the row's metadata as it is now (`null` removes a key).
async fn patch_metadata(db: &PgPool, row: &domains::Model, patch: &Value) -> Result<(), DbErr> {
    let fresh = load_row(db, &row.id).await?;
    let metadata = fresh
        .as_ref()
        .map_or(row.metadata.as_ref(), |r| r.metadata.as_ref());
    domains::Entity::update_many()
        .set(domains::ActiveModel {
            metadata: Set(Some(merge_metadata(metadata, patch))),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(domains::Column::Id.eq(&row.id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// The expiry a renewal is for (`YYYY-MM-DD`, or `none`).
pub(crate) fn renewal_for(row: &domains::Model) -> String {
    row.expires_at.map_or_else(|| "none".to_owned(), date_of)
}

/// Charges a domain's renewal on the mandate and renews it once paid.
/// `user` is who asked ("Renew now"); the sweep has nobody.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn charge_and_renew(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    master: &PgPool,
    rtr: &RealtimeRegistrar,
    row: &domains::Model,
    user: Option<&str>,
    http: Option<OutboundHttp>,
) -> Result<RenewOutcome, RenewError> {
    let Some(billing) = state.billing.clone() else {
        return Err(RenewError::Refusal(Box::new(purchase_unavailable())));
    };
    let expiry = renewal_for(row);
    let metadata = row.metadata.as_ref();
    let same_expiry = metadata_text(metadata, "renewalFor") == Some(expiry.as_str());
    if same_expiry && metadata_text(metadata, "renewalStatus") == Some("pending") {
        return Ok(RenewOutcome::Pending);
    }
    let Some(net) = renewal_price(master, &row.tld).await? else {
        return Err(RenewError::NoPrice);
    };
    let attempts = if same_expiry {
        metadata_number(metadata, "renewalAttempts").unwrap_or(0)
    } else {
        0
    };
    // A charge cut off before its answer was stored is asked again under
    // the same order (and so the same charge row and Mollie idempotency
    // key): it is never charged twice.
    let interrupted = same_expiry && metadata_text(metadata, "renewalStatus") == Some("charging");
    let attempt = if interrupted {
        attempts.max(1)
    } else {
        attempts + 1
    };
    let order_id = format!("{}:{expiry}:{attempt}", row.id);
    let now = iso_timestamp(OffsetDateTime::now_utc());
    patch_metadata(
        db,
        row,
        &json!({
            "renewalFor": expiry,
            "renewalAttempts": attempt,
            "renewalStatus": "charging",
            "renewalTriedAt": now,
        }),
    )
    .await?;
    let ids = [row.id.clone()];
    let lines = [DomainLine {
        domain: row.full_domain.clone(),
        net,
    }];
    let charge = DomainCharge {
        workspace_id,
        user_id: user,
        kind: DomainPaymentKind::Renewal,
        order_id: &order_id,
        domain_ids: &ids,
        lines: &lines,
        currency: CURRENCY,
    };
    let charged = match billing.charge_renewal(http, charge).await {
        Ok(charged) => charged,
        Err(refusal) => {
            patch_metadata(db, row, &json!({ "renewalStatus": "failed" })).await?;
            return Err(RenewError::Refusal(refusal));
        }
    };
    match charged {
        RenewalCharge::Paid { payment_id } => {
            match renew_paid(state, db, workspace_id, rtr, &row.id, &payment_id).await {
                Ok(renewed) => Ok(renewed),
                Err(error) => {
                    // Paid, the registrar unreachable: Mollie's webhook and
                    // the sweep's read-back of the payment try it again.
                    tracing::error!(%error, domain = %row.full_domain, "[host] paid renewal not renewed yet");
                    patch_metadata(
                        db,
                        row,
                        &json!({ "renewalStatus": "pending", "renewalChargeId": payment_id }),
                    )
                    .await?;
                    Ok(RenewOutcome::Pending)
                }
            }
        }
        RenewalCharge::Pending { payment_id } => {
            patch_metadata(
                db,
                row,
                &json!({ "renewalStatus": "pending", "renewalChargeId": payment_id }),
            )
            .await?;
            Ok(RenewOutcome::Pending)
        }
        RenewalCharge::NoMandate => {
            // Nothing was charged: the attempt doesn't count.
            patch_metadata(
                db,
                row,
                &json!({ "renewalStatus": "no_mandate", "renewalAttempts": attempts }),
            )
            .await?;
            Ok(RenewOutcome::NoMandate)
        }
        RenewalCharge::Refused => {
            patch_metadata(db, row, &json!({ "renewalStatus": "refused" })).await?;
            Ok(RenewOutcome::Refused)
        }
    }
}

/// Renews a domain `payment_id` paid for, once per payment, on the
/// condition that it still expires on the date the registrar has now.
/// `Err` when the registrar couldn't be reached (retried: the condition
/// keeps a second call from renewing twice).
#[allow(clippy::too_many_lines)]
pub(crate) async fn renew_paid(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    rtr: &RealtimeRegistrar,
    id: &str,
    payment_id: &str,
) -> Result<RenewOutcome, String> {
    let error_text = |error: DbErr| error.to_string();
    let claimed = domains::Entity::update_many()
        .col_expr(
            domains::Column::Metadata,
            set_metadata_key("renewalPaymentId", payment_id),
        )
        .filter(domains::Column::Id.eq(id))
        .filter(domains::Column::DeletedAt.is_null())
        .filter(Expr::cust_with_values(
            "coalesce(metadata ->> 'renewalPaymentId', '') <> $1",
            [payment_id.to_owned()],
        ))
        .exec(&orm(db))
        .await
        .map_err(error_text)?
        .rows_affected;
    if claimed == 0 {
        return Ok(RenewOutcome::Skipped);
    }
    let Some(row) = load_row(db, id).await.map_err(error_text)? else {
        return Ok(RenewOutcome::Skipped);
    };
    let expiry = row.expires_at.map(date_of);
    let result = rtr
        .renew(&row.full_domain, PERIOD_MONTHS, expiry.as_deref())
        .await;
    let renewed = match result {
        Ok(ProcessResult::Completed(domain)) => {
            let at = utc_now();
            let patch =
                json!({ "renewalStatus": "renewed", "rtrRenewalProcessId": null, "error": null });
            let mut update = domains::ActiveModel {
                status: Set(HostDomainStatus::Active),
                registration_status: Set(Some(HostDomainRegistrationStatus::Renewed)),
                renewed_at: Set(Some(at)),
                registrar_status: Set(Some(registrar_status_of(&domain))),
                registrar_synced_at: Set(Some(at)),
                metadata: Set(Some(merge_metadata(row.metadata.as_ref(), &patch))),
                updated_at: Set(at),
                ..Default::default()
            };
            if let Some(expires) = expiry_of(&domain) {
                update.expires_at = Set(Some(expires));
            }
            domains::Entity::update_many()
                .set(update)
                .filter(domains::Column::Id.eq(id))
                .exec(&orm(db))
                .await
                .map_err(error_text)?;
            tracing::info!(domain = %row.full_domain, payment = payment_id, "[host] domain renewed");
            RenewOutcome::Renewed
        }
        Ok(ProcessResult::Pending { process_id, .. }) => {
            let patch = json!({
                "renewalStatus": "renewing",
                "rtrRenewalProcessId": process_id.to_string(),
            });
            domains::Entity::update_many()
                .set(domains::ActiveModel {
                    registration_status: Set(Some(HostDomainRegistrationStatus::PendingRenewal)),
                    metadata: Set(Some(merge_metadata(row.metadata.as_ref(), &patch))),
                    updated_at: Set(utc_now()),
                    ..Default::default()
                })
                .filter(domains::Column::Id.eq(id))
                .exec(&orm(db))
                .await
                .map_err(error_text)?;
            map_process(state, workspace_id, id, process_id, "renewal").await;
            RenewOutcome::Renewing
        }
        Err(error) if error.is_transient() => {
            // Unreachable: release the payment for the retry.
            let patch = json!({ "renewalPaymentId": null });
            if let Ok(Some(fresh)) = load_row(db, id).await {
                let _ = domains::Entity::update_many()
                    .set(domains::ActiveModel {
                        metadata: Set(Some(merge_metadata(fresh.metadata.as_ref(), &patch))),
                        ..Default::default()
                    })
                    .filter(domains::Column::Id.eq(id))
                    .exec(&orm(db))
                    .await;
            }
            return Err(error.to_string());
        }
        Ok(ProcessResult::Failed { message, .. })
        | Err(crate::registrar::RtrError { message, .. }) => {
            tracing::error!(domain = %row.full_domain, payment = payment_id, message, "[host] a paid renewal was refused by the registrar; renew it by hand");
            let patch = json!({ "renewalStatus": "registrar_failed", "error": message });
            domains::Entity::update_many()
                .set(domains::ActiveModel {
                    metadata: Set(Some(merge_metadata(row.metadata.as_ref(), &patch))),
                    updated_at: Set(utc_now()),
                    ..Default::default()
                })
                .filter(domains::Column::Id.eq(id))
                .exec(&orm(db))
                .await
                .map_err(error_text)?;
            RenewOutcome::Failed
        }
    };
    announce(state, db, workspace_id, id).await;
    Ok(renewed)
}

/// `POST /domains/:id/renew`: one more year now, charged on the mandate; a
/// hosted checkout when there is none or it refuses.
pub(super) async fn renew_now(state: &HostState, caller: &Caller, id: &str) -> Response {
    if state.billing.is_none() {
        return purchase_unavailable();
    }
    let row = match domains::Entity::find_by_id(id.to_owned())
        .filter(domains::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await
    {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found("Domain", Some(id)).into_response(),
        Err(error) => return app_error(&error),
    };
    match row.registrar.as_deref() {
        Some("cloudflare") => {
            return ApiError::bad_request(
                "Renewal is not available via API for domains registered through Cloudflare Registrar",
            )
            .into_response();
        }
        Some(REALTIME_REGISTER) => {}
        _ => {
            return ApiError::bad_request(
                "Renewal is only supported for Realtime Register domains",
            )
            .into_response();
        }
    }
    let providers = caller.providers(state);
    let Some(rtr) = providers.rtr.clone() else {
        return rtr_unconfigured();
    };
    let Some(master) = caller.master(state) else {
        return internal(&"no master database", "Failed to renew domain");
    };
    if row.registration_status == Some(HostDomainRegistrationStatus::PendingRenewal) {
        if let Err(error) = poll_renewal(&caller.db, &rtr, id).await {
            tracing::warn!(%error, domain = id, "[host] renewal poll failed");
        }
        return renewal_answer(caller, id, "pending", None).await;
    }
    let user = caller.events.user_id.clone();
    let renewed = charge_and_renew(
        state,
        &caller.db,
        &caller.workspace_id,
        &master,
        &rtr,
        &row,
        Some(&user),
        caller.http.clone(),
    )
    .await;
    match renewed {
        // `renew_paid` announced the renewed domain.
        Ok(RenewOutcome::Renewed | RenewOutcome::Skipped) => {
            renewal_answer(caller, id, "renewed", None).await
        }
        Ok(RenewOutcome::Renewing | RenewOutcome::Pending) => {
            renewal_answer(caller, id, "pending", None).await
        }
        Ok(RenewOutcome::NoMandate | RenewOutcome::Refused) => {
            renew_by_checkout(state, caller, &master, &row).await
        }
        Ok(RenewOutcome::Failed) => bad_gateway(
            "REGISTRAR_UNAVAILABLE",
            "The renewal was paid, but the registrar didn't accept it. Contact support.",
        ),
        Err(RenewError::NoPrice) => ApiError::internal()
            .with_message("No renewal price available for this TLD")
            .into_response(),
        Err(RenewError::Refusal(refusal)) => *refusal,
        Err(RenewError::Db(error)) => internal(&error, "Failed to renew domain"),
    }
}

/// A renewal paid on Mollie's hosted checkout: no mandate, or it refused.
async fn renew_by_checkout(
    state: &HostState,
    caller: &Caller,
    master: &PgPool,
    row: &domains::Model,
) -> Response {
    let Some(billing) = state.billing.clone() else {
        return purchase_unavailable();
    };
    let net = match renewal_price(master, &row.tld).await {
        Ok(Some(net)) => net,
        Ok(None) => {
            return ApiError::internal()
                .with_message("No renewal price available for this TLD")
                .into_response();
        }
        Err(error) => return internal(&error, "Failed to renew domain"),
    };
    let order_id = generate_id("dco");
    let ids = [row.id.clone()];
    let lines = [DomainLine {
        domain: row.full_domain.clone(),
        net,
    }];
    let org = caller.clerk_org_id.as_deref();
    let page = format!("/weldhost/domains/{}", encode_uri_component(&row.id));
    let success = workspace_path(org, &format!("{page}?renewal=success"));
    let cancel = workspace_path(org, &page);
    let user = caller.events.user_id.clone();
    let charge = DomainCharge {
        workspace_id: &caller.workspace_id,
        user_id: Some(&user),
        kind: DomainPaymentKind::Renewal,
        order_id: &order_id,
        domain_ids: &ids,
        lines: &lines,
        currency: CURRENCY,
    };
    let back = CheckoutReturn {
        success_path: &success,
        cancel_path: Some(&cancel),
    };
    match billing.checkout(caller.http.clone(), charge, back).await {
        Ok(started) => {
            if let Err(error) = patch_metadata(
                &caller.db,
                row,
                &json!({ "renewalCheckoutPaymentId": started.payment_id }),
            )
            .await
            {
                tracing::warn!(%error, domain = %row.id, "[host] renewal checkout not recorded");
            }
            renewal_answer(caller, &row.id, "checkout", Some(&started.checkout_url)).await
        }
        Err(refusal) => *refusal,
    }
}

/// The domain, with what renewing it came to.
async fn renewal_answer(
    caller: &Caller,
    id: &str,
    outcome: &str,
    checkout_url: Option<&str>,
) -> Response {
    match live_domain(&caller.db, id).await {
        Ok(Some(row)) => {
            let mut body = public_domain(row);
            body["renewal"] = json!(outcome);
            body["checkoutUrl"] = json!(checkout_url);
            Data(body).into_response()
        }
        Ok(None) => ApiError::not_found("Domain", Some(id)).into_response(),
        Err(error) => app_error(&error),
    }
}

// ── Warnings ────────────────────────────────────────────────────────────────

/// Why a renewal needs the admins.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Warning {
    /// No payment method to charge.
    NoPaymentMethod,
    /// The payment method refused the charge (or billing couldn't charge).
    Refused,
}

/// Tells the workspace's owners and admins, in the app, that a domain
/// needs renewing by hand before it expires: once per expiry.
pub(crate) async fn warn_admins(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    row: &domains::Model,
    warning: Warning,
) {
    let expiry = renewal_for(row);
    let fresh = load_row(db, &row.id).await.ok().flatten();
    let metadata = fresh
        .as_ref()
        .map_or(row.metadata.as_ref(), |r| r.metadata.as_ref());
    if metadata_text(metadata, "renewalWarnedFor") == Some(expiry.as_str()) {
        return;
    }
    if let Err(error) = patch_metadata(db, row, &json!({ "renewalWarnedFor": expiry })).await {
        tracing::warn!(%error, domain = %row.id, "[host] renewal warning not recorded");
        return;
    }
    let locale = workspace_locale(db).await;
    let args = [
        ("domain", row.full_domain.as_str()),
        ("date", expiry.as_str()),
    ];
    let title = weldsuite_i18n::tf(locale, "billing.domain.renewalNeeded.title", &args);
    let body = weldsuite_i18n::tf(
        locale,
        match warning {
            Warning::NoPaymentMethod => "billing.domain.renewalNeeded.noPaymentMethod",
            Warning::Refused => "billing.domain.renewalNeeded.refused",
        },
        &args,
    );
    notify_admins(
        state,
        db,
        workspace_id,
        &NewNotification {
            title,
            body,
            category: "system".to_owned(),
            notification_type: "domain_renewal".to_owned(),
            entity_type: "domain".to_owned(),
            entity_id: row.id.clone(),
            action_url: format!("/weldhost/domains/{}", row.id),
            severity: "warning".to_owned(),
            actor_type: Some("system".to_owned()),
            ..NewNotification::default()
        },
    )
    .await;
}

/// The workspace's language, for what is written to its admins.
pub(crate) async fn workspace_locale(db: &PgPool) -> weldsuite_i18n::Locale {
    let language: Option<String> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple::<Option<String>>()
        .one(&orm(db))
        .await
        .ok()
        .flatten()
        .flatten();
    weldsuite_i18n::Locale::resolve([language.as_deref()])
}

/// Sends `notification` to each of the workspace's owners and admins (its
/// `workspace_id`, `clerk_org_id` and `user_id` are filled in here). A
/// failure is logged, never answered.
pub(crate) async fn notify_admins(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    notification: &NewNotification,
) {
    let about = notification.entity_id.as_str();
    let users: Vec<String> = match workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::UserId)
        .distinct()
        .filter(workspace_members::Column::Role.is_in(["OWNER", "ADMIN"]))
        .filter(workspace_members::Column::Status.eq("ACTIVE"))
        .filter(workspace_members::Column::DeletedAt.is_null())
        .filter(workspace_members::Column::UserId.ne(""))
        .into_tuple()
        .all(&orm(db))
        .await
    {
        Ok(users) => users,
        Err(error) => {
            tracing::warn!(%error, about, "[host] admins not found for a renewal warning");
            return;
        }
    };
    // The realtime hub is the Clerk org id where the workspace has one.
    let clerk_org_id = match &state.master {
        Some(master) => workspaces::Entity::find_by_id(workspace_id.to_owned())
            .select_only()
            .column(workspaces::Column::ClerkOrgId)
            .into_tuple::<Option<String>>()
            .one(&orm(master))
            .await
            .ok()
            .flatten()
            .flatten(),
        None => None,
    };
    let hub = clerk_org_id
        .clone()
        .unwrap_or_else(|| workspace_id.to_owned());
    for user in users {
        let params = NewNotification {
            workspace_id: hub.clone(),
            clerk_org_id: clerk_org_id.clone(),
            user_id: user,
            ..notification.clone()
        };
        if let Err(error) = create_and_deliver(db, &state.notifier, &params).await {
            tracing::warn!(%error, about, "[host] renewal warning not delivered");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_host_domain::dns_host::{Created as HostCreated, DnsRecord, Written};
    use weldsuite_ports::BoxFuture;

    #[test]
    fn paid_at_keeps_the_first_time() {
        use time::macros::datetime;
        let now = datetime!(2026-12-16 10:00 UTC);
        assert_eq!(paid_at(None, now), "2026-12-16T10:00:00.000Z");
        let metadata = json!({ PAID_AT: "2026-12-15T08:30:00.000Z" });
        assert_eq!(paid_at(Some(&metadata), now), "2026-12-15T08:30:00.000Z");
    }

    #[test]
    fn a_refusal_is_retried_for_a_day_after_an_unanswered_call() {
        use time::macros::datetime;
        let metadata = json!({ REGISTRATION_UNCERTAIN: "2026-12-16T10:00:00.000Z" });
        let since = uncertain_since(Some(&metadata));
        assert_eq!(since, Some(datetime!(2026-12-16 10:00)));
        assert!(still_settling(since, datetime!(2026-12-16 10:05)));
        assert!(still_settling(since, datetime!(2026-12-17 09:59)));
        assert!(!still_settling(since, datetime!(2026-12-17 10:00)));
        // No unanswered call: a refusal is final at once.
        assert_eq!(uncertain_since(Some(&json!({}))), None);
        assert_eq!(uncertain_since(None), None);
        assert!(!still_settling(None, datetime!(2026-12-16 10:05)));
    }

    #[test]
    fn a_claim_is_taken_over_once_it_was_cut_off() {
        use sea_orm::{DbBackend, QueryTrait};
        use time::macros::datetime;
        let claimed = datetime!(2026-12-21 10:00);
        assert!(!claim_is_stale(claimed, datetime!(2026-12-21 10:09:59)));
        assert!(claim_is_stale(claimed, datetime!(2026-12-21 10:10)));

        let sql = domains::Entity::find()
            .filter(claimable(datetime!(2026-12-21 10:10)))
            .build(DbBackend::Postgres)
            .to_string();
        let (_, filter) = sql.split_once("WHERE").expect("filtered");
        assert!(filter.contains("pending_payment"), "{filter}");
        assert!(filter.contains("pending_registration"), "{filter}");
        assert!(filter.contains("<= '2026-12-21 10:00:00"), "{filter}");
    }

    /// A DNS host with one zone (or none) that records what is written.
    struct OneZone {
        zone: Option<Zone>,
        written: std::sync::Mutex<Vec<String>>,
    }

    impl DnsHost for OneZone {
        fn create_zone<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<Zone, ZoneError>> {
            unreachable!("a leftover zone is never made again")
        }
        fn get_zone<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<Option<Zone>, ZoneError>> {
            Box::pin(std::future::ready(Ok(self.zone.clone())))
        }
        fn delete_zone<'a>(&'a self, _: &'a str) -> BoxFuture<'a, ()> {
            unreachable!("a leftover zone is never deleted")
        }
        fn list_records<'a>(
            &'a self,
            _: &'a str,
        ) -> BoxFuture<'a, Result<Vec<DnsRecord>, ZoneError>> {
            unreachable!()
        }
        fn create_record<'a>(
            &'a self,
            zone: &'a str,
            record: &'a RecordInput,
        ) -> BoxFuture<'a, Result<Written, ZoneError>> {
            self.written.lock().expect("lock").push(format!(
                "{zone} {} {} {}",
                record.name, record.kind, record.content
            ));
            Box::pin(std::future::ready(Ok(Written {
                outcome: HostCreated::Created,
                id: None,
            })))
        }
        fn update_record<'a>(
            &'a self,
            _: &'a str,
            _: &'a str,
            _: &'a RecordInput,
        ) -> BoxFuture<'a, Result<Option<String>, ZoneError>> {
            unreachable!()
        }
        fn delete_record<'a>(
            &'a self,
            _: &'a str,
            _: &'a str,
        ) -> BoxFuture<'a, Result<(), ZoneError>> {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn a_zone_left_by_a_cut_off_attempt_is_finished() {
        let host = OneZone {
            zone: Some(Zone {
                id: "example.eu".to_owned(),
                nameservers: vec!["ns1.weldhost.com".to_owned(), "ns2.weldhost.com".to_owned()],
                status: "pending".to_owned(),
            }),
            written: std::sync::Mutex::default(),
        };
        let zone = leftover_zone(&host, "example.eu").await.expect("read");
        assert_eq!(zone.map(|z| z.id).as_deref(), Some("example.eu"));
        assert_eq!(
            *host.written.lock().expect("lock"),
            [
                "example.eu @ NS ns1.weldhost.com",
                "example.eu @ NS ns2.weldhost.com"
            ]
        );

        let none = OneZone {
            zone: None,
            written: std::sync::Mutex::default(),
        };
        assert!(
            leftover_zone(&none, "example.eu")
                .await
                .expect("read")
                .is_none()
        );
    }

    #[test]
    fn a_zone_of_another_workspace_is_not_retried() {
        let step = |kind| {
            ZoneStep::from(ZoneError {
                kind,
                message: "boom".to_owned(),
            })
        };
        assert_eq!(
            step(ZoneErrorKind::InAnotherAccount),
            ZoneStep::Fail("boom".to_owned())
        );
        assert!(matches!(step(ZoneErrorKind::Unknown), ZoneStep::Retry(_)));
    }

    #[tokio::test]
    async fn settling_goes_on_when_the_request_is_dropped() {
        let (go, wait) = tokio::sync::oneshot::channel::<()>();
        let (done, finished) = tokio::sync::oneshot::channel::<()>();
        let mut request = Box::pin(detached(async move {
            wait.await.map_err(|e| e.to_string())?;
            done.send(()).map_err(|()| "gone".to_owned())
        }));
        // The request started the work, then its client hung up.
        assert!(futures_util::poll!(&mut request).is_pending());
        drop(request);
        go.send(()).expect("the work still runs");
        finished.await.expect("the work finished");
    }

    fn check(name: &str, available: bool, price: Option<f64>, currency: &str) -> CheckResult {
        CheckResult {
            name: name.to_owned(),
            available,
            premium: false,
            price_cents: price,
            currency: Some(currency.to_owned()),
            reason: None,
        }
    }

    fn eur(registration: &str, markup: Option<i32>) -> Pricing {
        Pricing {
            currency: Some("EUR".to_owned()),
            registration_price: Some(registration.to_owned()),
            markup_amount: markup,
            markup_percent: None,
        }
    }

    #[test]
    fn checkout_names_are_trimmed_lowered_and_unique() {
        let body =
            json!({ "domains": [" Example.COM ", "example.com", "shop.nl"], "domain": "SHOP.nl" });
        let input = checkout_input(body.as_object().expect("object"));
        assert_eq!(input.names, ["example.com", "shop.nl"]);
        assert!(input.auto_renew);
        let off = json!({ "domain": "a.io", "autoRenew": false });
        assert!(!checkout_input(off.as_object().expect("object")).auto_renew);
    }

    #[test]
    fn checkout_lines_are_priced_in_euros_before_vat() {
        let map = vec![
            ("com".to_owned(), eur("9.99", Some(200))),
            ("io".to_owned(), eur("30.00", None)),
        ];
        let names = vec!["example.com".to_owned(), "example.io".to_owned()];
        let checks = vec![
            check("example.com", true, Some(899.0), "EUR"),
            // Wholesale in dollars: the catalogue's euro price is used.
            check("example.io", true, Some(3500.0), "USD"),
        ];
        let lines = price_lines(&names, &checks, &map).expect("priced");
        // 8.99 + 2.00 = 10.99, rounded up to a whole euro.
        assert_eq!(
            lines[0],
            DomainLine {
                domain: "example.com".to_owned(),
                net: 1100
            }
        );
        assert_eq!(
            lines[1],
            DomainLine {
                domain: "example.io".to_owned(),
                net: 3000
            }
        );
    }

    #[test]
    fn checkout_refuses_what_cant_be_bought() {
        let map = vec![("com".to_owned(), eur("9.99", None))];
        let taken = price_lines(
            &["taken.com".to_owned()],
            &[check("taken.com", false, Some(899.0), "EUR")],
            &map,
        );
        assert_eq!(
            taken.map(|_| ()).map_err(|r| r.status()),
            Err(StatusCode::BAD_REQUEST)
        );
        // Not priced in euros: no price.
        let dollars = price_lines(
            &["example.dev".to_owned()],
            &[check("example.dev", true, Some(1200.0), "USD")],
            &[],
        );
        assert_eq!(
            dollars.map(|_| ()).map_err(|r| r.status()),
            Err(StatusCode::INTERNAL_SERVER_ERROR)
        );
    }

    #[test]
    fn return_paths_stay_in_the_workspace() {
        assert_eq!(
            workspace_path(
                Some("org_1"),
                "/weldhost/domains/purchase/success?registration_ids=dom_1"
            ),
            "/w/org_1/weldhost/domains/purchase/success?registration_ids=dom_1"
        );
        assert_eq!(
            workspace_path(None, "/weldhost/domains"),
            "/weldhost/domains"
        );
    }

    #[test]
    fn metadata_merges_and_drops_nulls() {
        let merged = merge_metadata(
            Some(&json!({ "checkoutOrderId": "dco_1", "error": "x" })),
            &json!({ "error": null, "renewalStatus": "renewed" }),
        );
        assert_eq!(
            merged,
            json!({ "checkoutOrderId": "dco_1", "renewalStatus": "renewed" })
        );
    }
}
