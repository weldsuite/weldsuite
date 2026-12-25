//! WeldHost's port to plan billing (ADR HOST-009). Domains are paid through
//! Mollie: a registration on Mollie's hosted checkout, a renewal on the
//! workspace's mandate (or a hosted checkout without one), each invoiced like
//! a plan charge. The binary implements [`DomainBilling`] over
//! `weldsuite-core-billing`, which this module crate can't depend on.
//!
//! Mollie's webhook is the binary's: once it has settled a payment it hands
//! a domain payment ([`DomainPayment::from_mollie`]) to
//! [`crate::settle_domain_payment`], which registers or renews the domains.

use axum::response::Response;
use serde_json::{Map, Value};
use weldsuite_ports::{BoxFuture, OutboundHttp};

/// What a domain payment pays for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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
}

/// One domain on a charge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainLine {
    /// `example.com`.
    pub domain: String,
    /// A year of it, in cents, before VAT.
    pub net: i64,
}

/// A charge for domains.
#[derive(Debug, Clone, Copy)]
pub struct DomainCharge<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    /// Who asked; `None` for the renewal sweep.
    pub user_id: Option<&'a str>,
    pub kind: DomainPaymentKind,
    /// The order: one charge per order, so a retry never charges twice.
    /// Unique across workspaces.
    pub order_id: &'a str,
    /// The domains' rows, in the order of `lines`.
    pub domain_ids: &'a [String],
    pub lines: &'a [DomainLine],
    /// `EUR`.
    pub currency: &'a str,
}

/// Where a hosted checkout returns: paths on the platform.
#[derive(Debug, Clone, Copy)]
pub struct CheckoutReturn<'a> {
    pub success_path: &'a str,
    pub cancel_path: Option<&'a str>,
}

/// A started hosted checkout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartedCheckout {
    pub checkout_url: String,
    /// The Mollie payment (`tr_…`).
    pub payment_id: String,
}

/// What charging a renewal on the mandate did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenewalCharge {
    /// Paid: renew now.
    Paid { payment_id: String },
    /// Being collected (a direct debit clears in days): the webhook renews
    /// once it is paid.
    Pending { payment_id: String },
    /// The workspace has no mandate (a Free workspace): renewed by hand
    /// through a hosted checkout.
    NoMandate,
    /// The mandate refused the charge, or it failed at once.
    Refused,
}

/// Where a domain payment stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DomainPaymentState {
    Paid,
    /// Failed, canceled or expired: it won't be paid.
    Failed,
    /// Still open or being collected.
    Open,
}

/// A domain payment as Mollie reported it, read back by the server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainPayment {
    /// `tr_…`.
    pub payment_id: String,
    /// `workspaces.id`.
    pub workspace_id: String,
    pub kind: DomainPaymentKind,
    pub order_id: String,
    pub domain_ids: Vec<String>,
    pub state: DomainPaymentState,
}

impl DomainPayment {
    /// A Mollie payment's id, state and metadata as a domain payment; `None`
    /// for any other payment.
    pub fn from_mollie(
        payment_id: &str,
        status: &str,
        metadata: &Map<String, Value>,
    ) -> Option<Self> {
        let text = |key: &str| {
            metadata
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
        };
        let kind = DomainPaymentKind::parse(text("domainPayment")?)?;
        let domain_ids: Vec<String> = metadata
            .get("domainIds")?
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        if domain_ids.is_empty() {
            return None;
        }
        let state = match status {
            "paid" => DomainPaymentState::Paid,
            "failed" | "canceled" | "expired" => DomainPaymentState::Failed,
            _ => DomainPaymentState::Open,
        };
        Some(Self {
            payment_id: payment_id.to_owned(),
            workspace_id: text("workspaceId")?.to_owned(),
            kind,
            order_id: text("domainOrderId")?.to_owned(),
            domain_ids,
            state,
        })
    }
}

/// A refusal answered as it is (`BILLING_DETAILS_REQUIRED`, `PARTNER_MANAGED`,
/// a provider error).
pub type BillingRefusal = Box<Response>;

/// Plan billing, as WeldHost uses it.
pub trait DomainBilling: Send + Sync {
    /// What private people pay for each of `nets` (a year of a domain, in
    /// cents before VAT): the price with the VAT a charge would add now, to
    /// the cent. `None` for a workspace for work, which sees prices before
    /// VAT.
    fn consumer_prices<'a>(
        &'a self,
        http: Option<OutboundHttp>,
        workspace_id: &'a str,
        nets: &'a [i64],
    ) -> BoxFuture<'a, Result<Option<Vec<i64>>, BillingRefusal>>;

    /// The charge on Mollie's hosted checkout.
    fn checkout<'a>(
        &'a self,
        http: Option<OutboundHttp>,
        charge: DomainCharge<'a>,
        back: CheckoutReturn<'a>,
    ) -> BoxFuture<'a, Result<StartedCheckout, BillingRefusal>>;

    /// A renewal on the workspace's mandate.
    fn charge_renewal<'a>(
        &'a self,
        http: Option<OutboundHttp>,
        charge: DomainCharge<'a>,
    ) -> BoxFuture<'a, Result<RenewalCharge, BillingRefusal>>;

    /// Reads a payment back from Mollie and settles its charge, as the
    /// webhook does: the domain payment, or `None` when it is none (or
    /// doesn't match its charge).
    fn refresh<'a>(
        &'a self,
        payment_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<DomainPayment>, BillingRefusal>>;
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn domain_payments_are_read_from_their_metadata() {
        let metadata = json!({
            "kind": "billing",
            "paymentRowId": "bpy_1",
            "workspaceId": "ws_1",
            "domainPayment": "registration",
            "domainOrderId": "dco_1",
            "domainIds": ["dom_1", "dom_2"],
        });
        let metadata = metadata.as_object().expect("object");
        let payment = DomainPayment::from_mollie("tr_1", "paid", metadata).expect("domain payment");
        assert_eq!(payment.kind, DomainPaymentKind::Registration);
        assert_eq!(payment.state, DomainPaymentState::Paid);
        assert_eq!(payment.domain_ids, ["dom_1", "dom_2"]);
        assert_eq!(
            DomainPayment::from_mollie("tr_1", "expired", metadata).map(|p| p.state),
            Some(DomainPaymentState::Failed)
        );
        assert_eq!(
            DomainPayment::from_mollie("tr_1", "pending", metadata).map(|p| p.state),
            Some(DomainPaymentState::Open)
        );
        let plan = json!({ "kind": "billing", "paymentRowId": "bpy_2", "workspaceId": "ws_1" });
        assert_eq!(
            DomainPayment::from_mollie("tr_2", "paid", plan.as_object().expect("object")),
            None
        );
    }
}
