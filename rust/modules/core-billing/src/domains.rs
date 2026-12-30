//! WeldHost's domains on Mollie (ADR HOST-009): a domain's first year and its
//! renewals are charges like a plan's, priced before VAT, with the VAT the
//! buyer's billing details lead to on top and a WeldBooks invoice once paid.
//!
//! - **Registration** is a one-off payment on Mollie's hosted checkout
//!   ([`domain_checkout`]); the domains are registered at the registrar only
//!   once Mollie reports it paid (the webhook hands the paid payment to the
//!   host module).
//! - **Renewal** is charged on the workspace's mandate, the one the plan is
//!   billed on ([`charge_domain_renewal`]); a workspace without one renews
//!   by hand through a hosted checkout, as a registration is paid.
//!
//! The payment is a plan billing payment (`kind: billing`, its charge row as
//! `paymentRowId`), so [`crate::settle_payment`] records it and issues the
//! invoice; its metadata also names the domain order (`domainPayment`,
//! `domainOrderId`, `domainIds`) the host module settles.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_core_domain::plan_limits::is_private_workspace;
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_mollie::{
    Money, NewPayment, Payment, PaymentStatus, Sequence, checkout_locale, with_query,
};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::billing_payments;

use crate::account::Account;
use crate::buyer::{self, BillingDetails};
use crate::engine::{BRAND, http_of, recurring_payment_with, refuse_partner, unreachable};
use crate::lines::{Charge, Line, LineKind};
use crate::store::{ChargeMeta, ChargeRow, Purpose};
use crate::vat::{VatCheck, decide, vat_of};
use crate::workspace::Workspace;
use crate::{BillingError, BillingResult, BillingState, Language};

/// `metadata.domainPayment` of a domain's payment: `registration` or
/// `renewal`.
pub const DOMAIN_PAYMENT: &str = "domainPayment";
/// `metadata.domainOrderId`: the host module's order.
pub const DOMAIN_ORDER_ID: &str = "domainOrderId";
/// `metadata.domainIds`: the domains' rows in the tenant database.
pub const DOMAIN_IDS: &str = "domainIds";

/// What a domain payment pays for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DomainPaymentKind {
    /// The first year of one or more domains.
    Registration,
    /// One more year of one domain.
    Renewal,
}

impl DomainPaymentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Registration => "registration",
            Self::Renewal => "renewal",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "registration" => Some(Self::Registration),
            "renewal" => Some(Self::Renewal),
            _ => None,
        }
    }

    /// The `billing.domain.*` line text.
    fn line_key(self) -> &'static str {
        match self {
            Self::Registration => "billing.domain.registration",
            Self::Renewal => "billing.domain.renewal",
        }
    }
}

/// `ChargeMeta.domain`: the order the charge pays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DomainOrderMeta {
    pub(crate) kind: DomainPaymentKind,
    /// The host module's order.
    pub(crate) order_id: String,
    /// The domains' rows in the workspace's tenant database.
    pub(crate) domain_ids: Vec<String>,
}

/// One domain on the charge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainLineInput {
    /// `example.com`.
    pub domain: String,
    /// A year of it, in cents, before VAT.
    pub net: i64,
}

/// What a domain charge is for.
#[derive(Debug, Clone, Copy)]
pub struct DomainChargeRequest<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    /// Who asked; nobody for the renewal sweep.
    pub user_id: Option<&'a str>,
    pub kind: DomainPaymentKind,
    /// The order: one charge row per order (`domain:<kind>:<order id>`), so
    /// a retry never charges twice. Unique across workspaces.
    pub order_id: &'a str,
    /// The domains' rows, in the order of `lines`.
    pub domain_ids: &'a [String],
    pub lines: &'a [DomainLineInput],
    /// `EUR`.
    pub currency: &'a str,
}

/// Where a hosted checkout returns: paths on the platform
/// (`BillingSettings::public_url`), so no caller can send the customer off
/// the platform.
#[derive(Debug, Clone, Copy)]
pub struct DomainReturn<'a> {
    /// `/w/<workspace>/weldhost/domains/purchase/success?registration_ids=…`;
    /// `checkout=<charge row>` is added.
    pub success_path: &'a str,
    pub cancel_path: Option<&'a str>,
}

/// A started hosted checkout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainCheckoutStarted {
    pub checkout_url: String,
    /// The Mollie payment (`tr_…`).
    pub payment_id: String,
    /// The charge row (`billing_payments.id`).
    pub charge_id: String,
}

/// What charging a renewal on the mandate did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DomainRenewalCharged {
    /// Paid at once: renew now.
    Paid { payment_id: String },
    /// Accepted (a direct debit clears in days): the webhook renews once
    /// it is paid.
    Pending { payment_id: String },
    /// The workspace has no mandate to charge.
    NoMandate,
    /// The mandate refused the charge, or it failed at once.
    Refused { payment_id: Option<String> },
}

/// `billing.domain.registration` for `domain`.
fn line_description(kind: DomainPaymentKind, domain: &str, language: Language) -> String {
    weldsuite_i18n::tf(language.locale(), kind.line_key(), &[("domain", domain)])
}

/// The charge row's idempotency key.
fn charge_key(kind: DomainPaymentKind, order_id: &str) -> String {
    format!("domain:{}:{order_id}", kind.as_str())
}

/// The payment's metadata (Mollie keeps at most 1 KB of it).
fn payment_metadata(row: &ChargeRow, request: &DomainChargeRequest<'_>) -> Value {
    json!({
        "kind": "billing",
        "paymentRowId": row.id,
        "workspaceId": row.workspace_id,
        DOMAIN_PAYMENT: request.kind.as_str(),
        DOMAIN_ORDER_ID: request.order_id,
        DOMAIN_IDS: request.domain_ids,
    })
}

/// The 400 that opens the billing-details dialog, for every field.
fn all_details_required() -> BillingError {
    buyer::details_required(&["legalName", "addressLine1", "postalCode", "city", "country"]).into()
}

/// The buyer's billing details. Someone buying now gets the fields still
/// missing; the renewal sweep falls back on those of the last charge.
async fn details_of(
    state: &BillingState,
    workspace: &Workspace,
    interactive: bool,
) -> BillingResult<BillingDetails> {
    if interactive {
        let Some(tenants) = &state.tenants else {
            return Err(BillingError::internal(
                "Failed to start checkout",
                "no tenant databases",
            ));
        };
        let tenant = tenants(workspace.id.clone())
            .await
            .map_err(|error| BillingError::internal("Failed to start checkout", error))?;
        return match buyer::load(&tenant, &workspace.name).await? {
            Ok(details) => Ok(details),
            Err(missing) => Err(buyer::details_required(&missing).into()),
        };
    }
    crate::renewals::details_for(state, workspace)
        .await?
        .ok_or_else(all_details_required)
}

/// What private people pay for each of `nets` (cents before VAT): the price
/// including VAT, which is what they must be shown. `None` for a workspace
/// for work.
///
/// The VAT is the one [`write_charge`] adds a moment later: same details, same
/// decision, rounded per domain as [`Charge::new`] rounds each line, so the
/// prices add up to the amount charged. Until the billing details are complete
/// it is that of the country saved so far, else of the seller's; the checkout
/// asks for the rest first, and refuses a total that is no longer right.
pub async fn consumer_domain_prices(
    state: &BillingState,
    http: Option<OutboundHttp>,
    workspace_id: &str,
    nets: &[i64],
) -> BillingResult<Option<Vec<i64>>> {
    if !is_private_workspace(&state.master, workspace_id).await? {
        return Ok(None);
    }
    let failed = |error: String| BillingError::internal("Failed to price the domains", error);
    let Some(workspace) = Workspace::load(&state.master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let tenants = state
        .tenants
        .as_ref()
        .ok_or_else(|| failed("no tenant databases".to_owned()))?;
    let tenant = tenants(workspace.id.clone()).await.map_err(failed)?;
    let seller = &state.settings.seller;
    let vat = if let Ok(details) = buyer::load(&tenant, &workspace.name).await? {
        let http = http_of(state, http)?;
        buyer::vat_for(Some(&http), seller, &details).await
    } else {
        let country = buyer::saved_country(&tenant).await?;
        decide(
            seller,
            country.as_deref().unwrap_or(&seller.country),
            VatCheck::None,
        )
    };
    Ok(Some(
        nets.iter()
            .map(|net| net + vat_of(*net, vat.rate_bps))
            .collect(),
    ))
}

/// Prices the order for the buyer and writes its charge row (or returns the
/// one an earlier call for the same order wrote). 400
/// `BILLING_DETAILS_REQUIRED` until the billing details are complete: the
/// VAT, and the invoice, need them.
async fn write_charge(
    state: &BillingState,
    http: &OutboundHttp,
    request: &DomainChargeRequest<'_>,
) -> BillingResult<(ChargeRow, Charge, Language)> {
    if request.lines.is_empty()
        || request.lines.len() != request.domain_ids.len()
        || request.lines.iter().any(|line| line.net <= 0)
    {
        return Err(ApiError::bad_request("Nothing to charge for these domains").into());
    }
    let master = &state.master;
    let Some(workspace) = Workspace::load(master, request.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    let details = details_of(state, &workspace, request.user_id.is_some()).await?;
    let vat = buyer::vat_for(Some(http), &state.settings.seller, &details).await;
    let language = details.language();
    let lines = request
        .lines
        .iter()
        .map(|line| Line {
            kind: LineKind::Domain,
            description: line_description(request.kind, &line.domain, language),
            quantity: 1,
            unit_amount: line.net,
            amount: line.net,
            gross: None,
            period_start: None,
            period_end: None,
            plan_id: None,
            addon: None,
        })
        .collect();
    let charge = Charge::new(request.currency, lines, vat);
    let meta = ChargeMeta {
        purpose: Purpose::Domain,
        charge: charge.clone(),
        plan_id: None,
        seats: None,
        cycle: None,
        unit_amount: None,
        period_start: None,
        period_end: None,
        settles: None,
        user_id: request.user_id.map(str::to_owned),
        language: Some(language.as_str().to_owned()),
        customer: Some(details),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: Some(DomainOrderMeta {
            kind: request.kind,
            order_id: request.order_id.to_owned(),
            domain_ids: request.domain_ids.to_vec(),
        }),
        hold: None,
        numbers: Vec::new(),
        extra: None,
        extra_refunds: Vec::new(),
        ad_source: None,
    };
    let row = ChargeRow::create(
        master,
        &workspace.id,
        &charge_key(request.kind, request.order_id),
        &meta,
    )
    .await?;
    if row.workspace_id != workspace.id {
        return Err(BillingError::internal(
            "Failed to start checkout",
            "the order belongs to another workspace",
        ));
    }
    // The row of an earlier call for the same order keeps its own lines.
    let charge = row.meta().map_or(charge, |meta| meta.charge);
    Ok((row, charge, language))
}

/// A charge Mollie never took (refused, or unreachable), so the row isn't
/// left `processing`.
async fn mark_unsent(state: &BillingState, row_id: &str, status: &str, reason: &str) {
    use billing_payments::Column as P;
    if let Err(error) = billing_payments::Entity::update_many()
        .col_expr(P::Status, Expr::value(status.to_owned()))
        .col_expr(P::FailureMessage, Expr::value(reason.to_owned()))
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(row_id))
        .filter(P::ProviderPaymentId.is_null())
        .exec(&orm(&state.master))
        .await
    {
        tracing::error!(%error, row = row_id, "billing: unsent domain charge not marked");
    }
}

/// `path` under the platform's origin; `None` for anything but a path.
fn platform_url(base: &str, path: &str) -> Option<String> {
    if path.starts_with('/') && !path.starts_with("//") && !path.contains('\\') {
        Some(format!("{}{path}", base.trim_end_matches('/')))
    } else {
        None
    }
}

/// The domains' first year (or a renewal without a mandate) on Mollie's
/// hosted checkout: its URL. Nothing is registered until the payment is
/// paid.
pub async fn domain_checkout(
    state: &BillingState,
    http: Option<OutboundHttp>,
    request: &DomainChargeRequest<'_>,
    back: &DomainReturn<'_>,
) -> BillingResult<DomainCheckoutStarted> {
    let http = http_of(state, http)?;
    let (row, charge, language) = write_charge(state, &http, request).await?;
    if let Some(payment_id) = row.provider_payment_id.clone() {
        // The order went to checkout already (a double submit): send the
        // customer to the same payment while it can still be paid.
        let payment = state
            .mollie
            .payment(&http, &payment_id)
            .await
            .map_err(unreachable)?;
        return match payment.checkout_url {
            Some(checkout_url) if !payment.status.is_final_failure() => Ok(DomainCheckoutStarted {
                checkout_url,
                payment_id,
                charge_id: row.id,
            }),
            _ => Err(ApiError::conflict("This order was already sent to checkout").into()),
        };
    }
    let base = &state.settings.public_url;
    let redirect = platform_url(base, back.success_path)
        .and_then(|url| with_query(&url, "checkout", &row.id))
        .ok_or_else(|| {
            BillingError::internal("Failed to start checkout", "the return path is invalid")
        })?;
    let cancel = back.cancel_path.and_then(|path| platform_url(base, path));
    let amount = Money::from_cents(&charge.currency, charge.gross);
    let description = charge.description(BRAND);
    let payment = NewPayment {
        amount: &amount,
        description: &description,
        redirect_url: Some(&redirect),
        cancel_url: cancel.as_deref(),
        webhook_url: &state.settings.webhook_url,
        metadata: payment_metadata(&row, request),
        sequence: Sequence::OneOff,
        methods: Vec::new(),
        locale: checkout_locale(Some(language.as_str())),
        application_fee: None,
    };
    let created = match state.mollie.create(&http, &payment, &row.id).await {
        Ok(created) => created,
        Err(error) => {
            mark_unsent(state, &row.id, "canceled", "Mollie couldn't be reached").await;
            return Err(unreachable(error));
        }
    };
    ChargeRow::set_payment(&state.master, &row.id, &created.id).await?;
    let checkout_url = created.checkout_url.ok_or_else(|| {
        BillingError::internal(
            "Failed to start checkout",
            format!("Mollie gave payment {} no checkout", created.id),
        )
    })?;
    tracing::info!(
        workspace = %row.workspace_id,
        row = %row.id,
        payment = %created.id,
        kind = request.kind.as_str(),
        "billing: domain checkout started"
    );
    Ok(DomainCheckoutStarted {
        checkout_url,
        payment_id: created.id,
        charge_id: row.id,
    })
}

/// A domain's renewal on the workspace's mandate.
/// [`DomainRenewalCharged::NoMandate`] without one: the caller offers a
/// hosted checkout ([`domain_checkout`]) or, for the sweep, warns the
/// admins.
pub async fn charge_domain_renewal(
    state: &BillingState,
    http: Option<OutboundHttp>,
    request: &DomainChargeRequest<'_>,
) -> BillingResult<DomainRenewalCharged> {
    let http = http_of(state, http)?;
    let account = Account::load(&state.master, request.workspace_id).await?;
    let Some(account) = account.filter(Account::can_charge) else {
        return Ok(DomainRenewalCharged::NoMandate);
    };
    let (row, charge, _) = write_charge(state, &http, request).await?;
    if let Some(payment_id) = row.provider_payment_id.clone() {
        // Sent already (a retry of the same attempt): its state decides.
        let payment = state
            .mollie
            .payment(&http, &payment_id)
            .await
            .map_err(unreachable)?;
        return Ok(renewal_outcome(&payment));
    }
    if row.status != "processing" {
        // Refused before it reached Mollie: the next attempt is a new order.
        return Ok(DomainRenewalCharged::Refused { payment_id: None });
    }
    let metadata = payment_metadata(&row, request);
    let payment = match recurring_payment_with(
        state,
        &state.master,
        &http,
        &account,
        &row,
        &charge,
        metadata,
    )
    .await
    {
        Ok(payment) => payment,
        Err(error) if error.is_refusal() => {
            tracing::warn!(%error, workspace = %row.workspace_id, row = %row.id, "billing: mandate refused a domain renewal");
            mark_unsent(state, &row.id, "failed", "The mandate refused the charge").await;
            return Ok(DomainRenewalCharged::Refused { payment_id: None });
        }
        Err(error) => {
            mark_unsent(state, &row.id, "canceled", "Mollie couldn't be reached").await;
            return Err(unreachable(error));
        }
    };
    if payment.status.is_final_failure() || payment.status == PaymentStatus::Paid {
        // Recorded (and, once paid, invoiced) now rather than at the webhook.
        crate::settle::settle_payment(state, &payment, OffsetDateTime::now_utc()).await?;
    }
    tracing::info!(workspace = %row.workspace_id, row = %row.id, payment = %payment.id, status = payment.status.as_str(), "billing: domain renewal charged on the mandate");
    Ok(renewal_outcome(&payment))
}

fn renewal_outcome(payment: &Payment) -> DomainRenewalCharged {
    let payment_id = payment.id.clone();
    if payment.status == PaymentStatus::Paid {
        DomainRenewalCharged::Paid { payment_id }
    } else if payment.status.is_final_failure() {
        DomainRenewalCharged::Refused {
            payment_id: Some(payment_id),
        }
    } else {
        DomainRenewalCharged::Pending { payment_id }
    }
}

/// Reads a payment back from Mollie and settles its charge, as the webhook
/// does: for a page that asks before the webhook came (the purchase success
/// page). `None` for an id that isn't a payment of this account.
pub async fn refresh_payment(
    state: &BillingState,
    http: Option<OutboundHttp>,
    payment_id: &str,
) -> BillingResult<Option<(Payment, crate::settle::Settled)>> {
    if !weldsuite_mollie::is_payment_id(payment_id) {
        return Ok(None);
    }
    let http = http_of(state, http)?;
    let payment = match state.mollie.payment(&http, payment_id).await {
        Ok(payment) => payment,
        Err(error) if error.is_not_found() => return Ok(None),
        Err(error) => return Err(unreachable(error)),
    };
    let settled = crate::settle::settle_payment(state, &payment, OffsetDateTime::now_utc()).await?;
    Ok(Some((payment, settled)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domain_lines_are_written_in_the_buyers_language() {
        let en = line_description(DomainPaymentKind::Registration, "example.com", Language::EN);
        assert_eq!(en, "Domain registration: example.com (1 year)");
        let nl = line_description(
            DomainPaymentKind::Renewal,
            "example.nl",
            Language::parse(Some("nl")),
        );
        assert_eq!(nl, "Domeinverlenging: example.nl (1 jaar)");
    }

    #[test]
    fn charge_keys_name_the_kind_and_the_order() {
        assert_eq!(
            charge_key(DomainPaymentKind::Registration, "dco_1"),
            "domain:registration:dco_1"
        );
        assert_eq!(
            charge_key(DomainPaymentKind::Renewal, "dom_1:2027-01-31:1"),
            "domain:renewal:dom_1:2027-01-31:1"
        );
    }

    #[test]
    fn checkouts_return_only_to_the_platform() {
        let base = "https://app.weldsuite.eu/";
        assert_eq!(
            platform_url(base, "/w/org_1/weldhost/domains").as_deref(),
            Some("https://app.weldsuite.eu/w/org_1/weldhost/domains")
        );
        assert_eq!(platform_url(base, "//evil.example/x"), None);
        assert_eq!(platform_url(base, "https://evil.example/x"), None);
        assert_eq!(platform_url(base, "/\\evil.example"), None);
    }

    #[test]
    fn payment_kinds_round_trip() {
        for kind in [DomainPaymentKind::Registration, DomainPaymentKind::Renewal] {
            assert_eq!(DomainPaymentKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(DomainPaymentKind::parse("transfer"), None);
    }
}
