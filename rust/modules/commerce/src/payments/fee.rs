//! WeldSuite's storefront transaction fee (ADR COM-015) as payments meet it:
//! the plan's rule for a new payment, the master ledger once a payment is
//! paid or refunded, and `GET /api/commerce-payments/fee` for the payments
//! tab.
//!
//! The fee rules live in `weldsuite_commerce_domain::payments::fee` (which
//! payments carry it, how much) and `weldsuite_core_domain::storefront_fee`
//! (the master ledger, the wallet); this module joins the two.

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_commerce_domain::payments::connection;
use weldsuite_commerce_domain::payments::fee::{self, FeeRule};
use weldsuite_core_domain::meters::period_of;
use weldsuite_core_domain::plan_catalogue::load_plan_allowances;
use weldsuite_core_domain::storefront_fee::{
    Method, PaidFee, StorefrontFeeMode, give_back, month_totals, record_paid, storefront_fee_mode,
};
use weldsuite_db::PgPool;
use weldsuite_kit::Data;

use crate::config::PaymentsConfig;
use crate::{Caller, CommerceState, Refusal};

/// The plan's storefront fee rate (`storefrontFeeBasisPoints`), `None`
/// without a master database or when it can't be read.
async fn basis_points(master: &PgPool, workspace_id: &str) -> Option<i64> {
    match load_plan_allowances(master, workspace_id).await {
        Ok((_, allowances)) => Some(allowances.storefront_fee_basis_points),
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, "[commerce] the plan's storefront fee could not be read");
            None
        }
    }
}

/// The fee rule a new payment of the workspace decides its fee by; `None`
/// when the install runs the fee off, or the plan can't be read (the
/// payment then carries none: a checkout never waits on the fee).
pub(crate) async fn rule(config: &PaymentsConfig, workspace_id: &str) -> Option<FeeRule> {
    let mode = storefront_fee_mode();
    if mode == StorefrontFeeMode::Off {
        return None;
    }
    let master = config.master.as_ref()?;
    Some(FeeRule {
        basis_points: basis_points(master, workspace_id).await?,
        live: mode.is_live(),
    })
}

/// Brings a paid payment's fee into the master ledger: records it (and on a
/// pasted key takes it from the wallet), then gives back what its refunds
/// call for. `false` when something failed and the next read of the payment
/// should try again; a payment without a fee is `true` at once.
pub(crate) async fn settle(
    config: &PaymentsConfig,
    db: &PgPool,
    workspace_id: &str,
    payment_id: &str,
) -> bool {
    let Some(master) = config.master.as_ref() else {
        return true;
    };
    let found = match fee::of_paid_payment(db, payment_id).await {
        Ok(Some(found)) => found,
        Ok(None) => return true,
        Err(error) => {
            tracing::error!(%error, payment = payment_id, "[commerce] the payment's fee could not be read");
            return false;
        }
    };
    let mut status = found.status.clone();
    if matches!(
        status.as_str(),
        fee::status::PENDING | fee::status::SHADOW | fee::status::TEST
    ) {
        let Some(basis_points) = basis_points(master, workspace_id).await else {
            return false;
        };
        let paid_at = found
            .paid_at
            .map_or_else(OffsetDateTime::now_utc, time::PrimitiveDateTime::assume_utc);
        let paid = PaidFee {
            workspace_id,
            payment_id,
            order_id: &found.order_id,
            order_number: found.order_number.as_deref(),
            provider_payment_id: found.provider_payment_id.as_deref(),
            method: if found.oauth {
                Method::ApplicationFee
            } else {
                Method::Wallet
            },
            status: &found.status,
            currency: &found.currency,
            payment_minor: found.amount,
            base_minor: found.base,
            basis_points,
            fee_minor: found.minor,
            testmode: found.testmode,
            paid_at,
        };
        match record_paid(master, &paid, storefront_fee_mode()).await {
            Ok(recorded) => status = recorded.status,
            Err(error) => {
                tracing::error!(%error, payment = payment_id, "[commerce] the storefront fee could not be recorded");
                return false;
            }
        }
    }
    if found.refunded > 0 {
        match give_back(master, workspace_id, payment_id, found.refunded).await {
            Ok(Some(given)) => status = given.status,
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, payment = payment_id, "[commerce] the storefront fee could not be given back");
                return false;
            }
        }
    }
    if status != found.status
        && let Err(error) = fee::set_status(db, payment_id, &status).await
    {
        tracing::error!(%error, payment = payment_id, "[commerce] the fee's status could not be written");
        return false;
    }
    true
}

/// `GET /api/commerce-payments/fee`: the plan's storefront fee, how it is
/// taken from this shop, and this month's fees (`commerce:settings:read`).
/// `mode` says whether the install takes it yet: the platform shows it only
/// when `live`.
pub(crate) async fn read(State(state): State<CommerceState>, caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch the storefront fee";
    let result = async {
        let mode = storefront_fee_mode();
        let Some(master) = state.payments.master.as_ref() else {
            return Ok::<_, Refusal>(json!({ "mode": StorefrontFeeMode::Off.as_str() }));
        };
        let (_, allowances) = load_plan_allowances(master, &caller.workspace_id).await?;
        let method = connection::row(&caller.db).await?.map(|row| {
            if row["authMethod"] == "oauth" {
                Method::ApplicationFee.as_str()
            } else {
                Method::Wallet.as_str()
            }
        });
        let month = month_totals(
            master,
            &caller.workspace_id,
            &period_of(OffsetDateTime::now_utc()),
        )
        .await?;
        Ok(json!({
            "mode": mode.as_str(),
            "basisPoints": allowances.storefront_fee_basis_points,
            "currency": fee::CURRENCY,
            "method": method,
            "month": month,
        }))
    }
    .await;
    match result {
        Ok(found) => Data(found).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}
