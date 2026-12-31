//! Plan billing on the Kubernetes editions (ADR BILL-014): app-api's
//! `/api/billing/*` with the same paths and response shapes, on Mollie
//! instead of Stripe. Global keeps Stripe (`apps/workers/app-api/src/routes/billing`,
//! billing-worker); nothing here runs there.
//!
//! - **The master DB is the record.** Plan, seats, cycle, period and status
//!   stay on `workspaces`, so the seat check, limits and lock gate read them
//!   as before. `billing_accounts` holds the Mollie customer, the default
//!   mandate, the seat price the running period was bought at, the monthly
//!   anchor and what is scheduled for the period end. Everything is written
//!   only after Mollie confirms a payment the server read back.
//! - **WeldSuite charges the mandate itself** (no Mollie Subscriptions API):
//!   the hourly `weldsuite cron billing-renewals` ([`renewals`]) charges what
//!   is due on each anchor as a recurring payment.
//! - **Upgrades now, prorated; downgrades at the period end.** More seats or
//!   a dearer plan are charged on the mandate for the rest of the period and
//!   granted once Mollie takes the payment on. Fewer seats, a cheaper plan,
//!   another cycle and cancelling wait for the renewal. Nothing is refunded
//!   for part of a period.
//! - **Invoices are WeldBooks invoices** in WeldSuite's own workspace, issued
//!   through [`InvoiceIssuer`] once a payment is paid (never before, so an
//!   abandoned checkout leaves nothing to credit), mirrored into master
//!   `billing_invoices` with the printable document copied into the files
//!   bucket, and emailed to the billing owners once (`settle::mail_invoice`),
//!   with a link to the billing page where it opens.
//! - **Past due:** a charge that fails sets `past_due`, emails the billing
//!   owners a pay link ([`paylink`]) and keeps the plan working for the grace
//!   period (`BILLING_GRACE_DAYS`, 14), after which it ends on Free, or,
//!   where a paid plan is required, gets 30 days before deletion.
//! - **New workspaces start with a trial, not on Free** ([`trial`], ADR
//!   BILL-020): a card is saved by a zero-amount payment, the chosen paid
//!   plan runs as `trialing` for 14 days, and the renewal job makes the first
//!   charge when it ends. Seven days before, the billing owners are told
//!   what the card will be charged; a plan that ends where a paid plan is
//!   required tells them the date the workspace will be deleted.
//!   A private person can start on their free plan instead ([`free`]).
//! - **No payment method yet** (`payment_method`): a paid plan without a
//!   mandate (every workspace that moved from Global) is warned before its
//!   renewal (`BILLING_RENEWAL_NOTICE_DAYS`, 14): one email to the billing
//!   owners and a banner, through the grace period if the renewal is refused.
//! - **Private people are consumers** ([`consumer`]): they can withdraw from
//!   an order for 14 days, and their trial is charged only after that; a
//!   yearly plan can be stopped on any day after its first year. Those are the
//!   only plan refunds; a business plan never gets one for part of a period.
//! - **Add-ons ride on the plan** ([`addons`]): WeldReach inboxes, €8.00
//!   each per month, billed on every anchor; one added between anchors is
//!   charged at once for the rest of the month.
//! - **WeldHost's domains** ([`domains`], ADR HOST-009): a registration is
//!   a one-off payment on the hosted checkout, a renewal a charge on the
//!   mandate (or a hosted checkout without one), both invoiced like a plan;
//!   the host module registers or renews the domain once Mollie says paid.
//! - **The credit wallet** (ADR BILL-018, `wallet`): the renewal job emails
//!   the billing owners when the plan's credits, or all credits, run out,
//!   and tops up a wallet with auto top-up on that ran low, on the mandate,
//!   at most once a day.
//! - **Staff change a paying workspace's plan** ([`staff`], ADR BILL-021):
//!   plan, seats and a seat price of their own, at once, from the admin
//!   console or `weldsuite admin billing plan`; the price is charged from
//!   the next renewal.
//! - **A partner's customers pay its price** (`resale`): one plan, by the
//!   month, on the terms in the workspace's licence.
//! - **One webhook** (`/api/webhooks/mollie`, shared with BILL-013's top-up):
//!   [`settle::settle_payment`] reads the payment back and applies it once.

mod access;
mod account;
pub mod addons;
mod buyer;
pub mod consumer;
mod credits;
pub mod domains;
pub mod engine;
pub mod extras;
pub mod free;
pub mod lines;
pub mod moved;
mod notify;
pub mod numbers;
mod orm_bridge;
pub mod paylink;
mod payment_method;
pub mod period;
pub mod phone_check;
mod plans;
pub mod renewals;
pub mod resale;
mod routes;
mod seats;
pub mod settings;
pub mod settle;
pub mod staff;
mod store;
mod storefront_fees;
pub mod top_up;
pub mod trial;
mod usage;
pub mod vat;
mod wallet;
mod workspace;

use std::sync::Arc;

use axum::Router;
use time::OffsetDateTime;
use weldsuite_db::PgPool;
use weldsuite_mollie::Mollie;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{BoxFuture, DynFileStore, Identity, OutboundHttp};

pub use access::{BillingError, BillingResult, Caller};
pub use addons::{InboxBilling, InboxCharge, charge_inbox_added, inbox_billing, inbox_line};
pub use buyer::BillingDetails;
pub use domains::{
    DomainChargeRequest, DomainCheckoutStarted, DomainLineInput, DomainPaymentKind,
    DomainRenewalCharged, DomainReturn, charge_domain_renewal, consumer_domain_prices,
    domain_checkout, refresh_payment,
};
pub use lines::{Charge, Line, LineKind};
pub use moved::MovedAccount;
pub use notify::{
    BillingMail, BillingMailKind, BillingMailer, ConsumerMail, ConsumerMailKind, InvoiceMail,
    TrialMail, TrialMailKind, UsageMail, WalletMail, WalletMailKind,
};
pub use numbers::{
    NumberAdded, NumberBilling, NumberCharge, NumberPayer, charge_number_added, number_billing,
    number_delivered, plan_pays_numbers, refund_number,
};
pub use phone_check::{PhoneCheck, TextMessages};
pub use settings::{BillingSettings, WEBHOOK_PATH};
pub use settle::{Settled, settle_payment};
pub use top_up::{QuotedTopUp, TopUpRequest, quote_top_up};
pub use vat::{Treatment, VatDecision};
pub use wallet::send_numbers_renewal;

/// The language a customer's invoices and emails are in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Language(weldsuite_i18n::Locale);

impl Language {
    /// English.
    pub const EN: Self = Self(weldsuite_i18n::Locale::EN);

    /// From `workspace_settings.language`: the language of the tag when
    /// `rust/catalogs/i18n` has it (`nl-NL` is Dutch), else English.
    pub fn parse(text: Option<&str>) -> Self {
        Self(weldsuite_i18n::Locale::resolve([text]))
    }

    pub fn as_str(self) -> &'static str {
        self.0.as_str()
    }

    /// The catalog language the lines and emails are written in.
    pub fn locale(self) -> weldsuite_i18n::Locale {
        self.0
    }
}

impl serde::Serialize for Language {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> serde::Deserialize<'de> for Language {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        <String as serde::Deserialize>::deserialize(deserializer)
            .map(|text| Self::parse(Some(&text)))
    }
}

/// A paid charge to invoice.
#[derive(Debug, Clone)]
pub struct IssueRequest {
    /// The customer workspace (`workspaces.id`).
    pub workspace_id: String,
    pub customer: BillingDetails,
    pub charge: Charge,
    /// The Mollie payment that paid it (`tr_…`).
    pub payment_id: String,
    pub paid_at: OffsetDateTime,
    /// How it was paid, masked (`Visa •••• 4242`).
    pub method_label: Option<String>,
    pub language: Language,
}

/// An invoice the issuer made.
#[derive(Debug, Clone)]
pub struct IssuedInvoice {
    /// The invoice in the issuer's books.
    pub provider_invoice_id: String,
    pub number: String,
    /// The printable document and its media type, when the issuer renders
    /// one.
    pub document: Option<(Vec<u8>, &'static str)>,
}

/// Whoever issues the VAT invoices: WeldBooks in WeldSuite's own workspace
/// on the EU edition (the binary's `WeldBooksIssuer`). A failure is retried
/// by the renewal job; a paid payment is never left without its invoice.
pub trait InvoiceIssuer: Send + Sync {
    fn issue_paid<'a>(
        &'a self,
        request: &'a IssueRequest,
    ) -> BoxFuture<'a, Result<IssuedInvoice, String>>;
}

/// A workspace's tenant database, by `workspaces.id` or Clerk org id.
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// What the routes, the webhook and the renewal job share.
#[derive(Clone)]
pub struct BillingState {
    pub master: PgPool,
    pub settings: Arc<BillingSettings>,
    pub mollie: Mollie,
    /// The process's outbound client; a request's own (conformance) wins.
    pub http: Option<OutboundHttp>,
    /// The identity provider, for the seat cap and pending invitations.
    pub identity: Option<Arc<dyn Identity>>,
    /// Other workspaces' tenant databases: billing details for renewals.
    pub tenants: Option<TenantDatabases>,
    /// The private bucket: invoice documents.
    pub files: Option<Arc<dyn DynFileStore>>,
    pub issuer: Arc<dyn InvoiceIssuer>,
    pub mailer: Option<Arc<dyn BillingMailer>>,
    /// Monthly add-ons billed on each anchor (WeldReach inboxes).
    pub addons: Option<Arc<dyn AddonSource>>,
    /// Texts the codes of people who start on Free with an address of ours.
    pub phone_check: Option<Arc<PhoneCheck>>,
    /// Without `phone_check`, those people start on Free with nothing proved.
    pub free_without_phone: bool,
}

impl std::fmt::Debug for BillingState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BillingState")
            .field("settings", &self.settings)
            .field("identity", &self.identity.is_some())
            .field("files", &self.files.is_some())
            .field("mailer", &self.mailer.is_some())
            .finish_non_exhaustive()
    }
}

impl BillingState {
    /// Builds the state from the settings and the app's ports.
    #[allow(clippy::too_many_arguments)] // one per port
    pub fn new(
        master: PgPool,
        settings: BillingSettings,
        http: Option<OutboundHttp>,
        identity: Option<Arc<dyn Identity>>,
        tenants: Option<TenantDatabases>,
        files: Option<Arc<dyn DynFileStore>>,
        issuer: Arc<dyn InvoiceIssuer>,
        mailer: Option<Arc<dyn BillingMailer>>,
    ) -> Self {
        Self {
            mollie: Mollie::new(&settings.api_url, &settings.api_key),
            master,
            settings: Arc::new(settings),
            http,
            identity,
            tenants,
            files,
            issuer,
            mailer,
            addons: None,
            phone_check: None,
            free_without_phone: false,
        }
    }

    /// Bills `addons` on every anchor.
    #[must_use]
    pub fn with_addons(mut self, addons: Arc<dyn AddonSource>) -> Self {
        self.addons = Some(addons);
        self
    }

    /// Lets people with an address of ours start on Free by proving a phone.
    #[must_use]
    pub fn with_phone_check(mut self, check: Option<PhoneCheck>) -> Self {
        self.phone_check = check.map(Arc::new);
        self
    }

    /// Lets them start with nothing proved while no codes can be texted.
    #[must_use]
    pub fn with_free_without_phone(mut self, allowed: bool) -> Self {
        self.free_without_phone = allowed;
        self
    }
}

/// Monthly add-ons on the plan's charge (ADR BILL-014, phase 5): the lines
/// a workspace owes for the month `period` on its anchor.
pub trait AddonSource: Send + Sync {
    fn lines<'a>(
        &'a self,
        workspace_id: &'a str,
        period: (OffsetDateTime, OffsetDateTime),
        language: Language,
    ) -> BoxFuture<'a, Result<Vec<Line>, String>>;
}

/// `/api/billing`: behind the session, the tenant database and the
/// permission gate.
pub fn router<S, Q>(state: BillingState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    routes::router(gate).with_state(state)
}

/// The pay links (`/public/billing/pay/:token`), ahead of the session.
pub fn public_router<S>(state: BillingState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    routes::public_router().with_state(state)
}
