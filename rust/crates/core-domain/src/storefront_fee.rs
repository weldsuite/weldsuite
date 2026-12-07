//! WeldSuite's transaction fee on WeldCommerce storefront payments (ADR
//! COM-015), on the master database.
//!
//! The tenant's payment row says what the fee is when the payment is created
//! (`weldsuite_commerce_domain::payments::fee`). Once the payment is paid it
//! is recorded here, in `commerce_platform_fees`:
//!
//! - **On Mollie Connect** Mollie took it as an application fee: `collected`.
//! - **On a pasted API key** it is taken from the wallet now, plan tokens
//!   first, at a token a cent ([`charge_up_to`]). What an empty wallet can't
//!   pay is written off and the payment goes through: `charged`, or `waived`
//!   when anything was written off (ADR BILL-019).
//! - **Refunds** give back the refunded share of what was taken, as bought
//!   tokens; Mollie keeps an application fee on a refund. The monthly fee
//!   invoice nets what was given back.
//!
//! The monthly fee invoice (core-billing) and the WeldCommerce payments tab
//! read only this table.
//!
//! `STOREFRONT_FEE` ([`StorefrontFeeMode`]) runs it: `shadow` until the
//! merchant terms are updated (every fee recorded as `shadow`, nothing
//! taken), then `live`.

use std::sync::LazyLock;

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::commerce_platform_fees as fees;

use crate::credits::{CreditsError, LedgerEntry, charge_up_to, refund_credits};
use crate::meters::period_of;

/// How this install runs the storefront fee (`STOREFRONT_FEE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum StorefrontFeeMode {
    /// No payment carries a fee.
    Off,
    /// The default until the merchant terms are updated: every storefront
    /// payment records the fee it would carry, and nothing is taken or
    /// shown.
    #[default]
    Shadow,
    /// Mollie takes it, or the wallet pays it; the platform shows it.
    Live,
}

impl StorefrontFeeMode {
    /// `STOREFRONT_FEE`: `off`, `shadow` (or unset) or `live`.
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.map(str::trim) {
            None | Some("" | "shadow") => Ok(Self::Shadow),
            Some("off") => Ok(Self::Off),
            Some("live") => Ok(Self::Live),
            Some(other) => Err(format!(
                "STOREFRONT_FEE must be off, shadow or live, got {other:?}"
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Shadow => "shadow",
            Self::Live => "live",
        }
    }

    pub fn is_live(self) -> bool {
        self == Self::Live
    }
}

static STOREFRONT_FEE: LazyLock<StorefrontFeeMode> = LazyLock::new(|| {
    StorefrontFeeMode::parse(std::env::var("STOREFRONT_FEE").ok().as_deref()).unwrap_or_else(
        |error| {
            tracing::error!(%error, "[storefront-fee] STOREFRONT_FEE unreadable; running shadow");
            StorefrontFeeMode::Shadow
        },
    )
});

/// This install's `STOREFRONT_FEE`.
pub fn storefront_fee_mode() -> StorefrontFeeMode {
    *STOREFRONT_FEE
}

/// How a fee is taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    /// Mollie's application fee, on a payment made through Mollie Connect.
    ApplicationFee,
    /// Tokens from the wallet, on a payment made with a pasted API key.
    Wallet,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ApplicationFee => "application_fee",
            Self::Wallet => "wallet",
        }
    }
}

/// `commerce_platform_fees.status`, as the tenant's `platform_fee_status`
/// spells them.
pub mod status {
    pub const SHADOW: &str = "shadow";
    pub const TEST: &str = "test";
    pub const PENDING: &str = "pending";
    pub const COLLECTED: &str = "collected";
    pub const CHARGED: &str = "charged";
    pub const WAIVED: &str = "waived";
    pub const RETURNED: &str = "returned";
}

/// A paid storefront payment's fee, as the tenant's payment row has it.
#[derive(Debug, Clone)]
pub struct PaidFee<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    pub payment_id: &'a str,
    pub order_id: &'a str,
    /// The order's number, for the wallet's ledger.
    pub order_number: Option<&'a str>,
    pub provider_payment_id: Option<&'a str>,
    pub method: Method,
    /// The tenant's `platform_fee_status`: `pending`, `shadow` or `test`.
    pub status: &'a str,
    pub currency: &'a str,
    pub payment_minor: i64,
    pub base_minor: i64,
    pub basis_points: i64,
    pub fee_minor: i64,
    pub testmode: bool,
    pub paid_at: OffsetDateTime,
}

/// The ledger key of a wallet fee: one charge per payment.
fn charge_key(workspace_id: &str, payment_id: &str) -> String {
    format!("storefront-fee:{workspace_id}:{payment_id}")
}

/// What [`record_paid`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recorded {
    pub status: String,
    pub charged: i64,
    pub waived: i64,
}

/// Records a paid payment's fee, and for a pasted key takes it from the
/// wallet now (when live, and not on a test payment). Recording it again
/// changes nothing and answers what was recorded.
///
/// # Errors
/// A failed statement or a ledger refusal: nothing is recorded, and the next
/// read of the payment tries again (the charge is idempotent on the
/// payment).
pub async fn record_paid(
    master: &PgPool,
    fee: &PaidFee<'_>,
    mode: StorefrontFeeMode,
) -> Result<Recorded, CreditsError> {
    let db = orm(master);
    if let Some(existing) = find(&db, fee.workspace_id, fee.payment_id).await? {
        return Ok(Recorded {
            status: existing.status,
            charged: existing.charged_minor,
            waived: existing.waived_minor,
        });
    }
    let pending = fee.status == status::PENDING && !fee.testmode;
    let (status, charged, waived) = match fee.method {
        _ if fee.testmode || fee.status == status::TEST => (status::TEST, 0, 0),
        // Mollie took it with the payment, whatever the mode is now.
        Method::ApplicationFee if pending => (status::COLLECTED, fee.fee_minor, 0),
        Method::Wallet if pending && mode.is_live() => {
            let description = fee.order_number.map_or_else(
                || "Storefront fee".to_owned(),
                |number| format!("Storefront fee, order {number}"),
            );
            let charge = charge_up_to(
                master,
                &LedgerEntry {
                    workspace_id: fee.workspace_id,
                    amount: fee.fee_minor,
                    service_type: Some("storefront_fee"),
                    idempotency_key: Some(charge_key(fee.workspace_id, fee.payment_id)),
                    reference_id: Some(fee.payment_id),
                    reference_type: Some("commerce_payment"),
                    description: Some(description),
                    metadata: Some(json!({
                        "orderId": fee.order_id,
                        "paymentId": fee.payment_id,
                        "basisPoints": fee.basis_points,
                    })),
                },
                None,
            )
            .await?;
            let status = if charge.written_off > 0 {
                status::WAIVED
            } else {
                status::CHARGED
            };
            if charge.written_off > 0 {
                tracing::info!(
                    workspace = fee.workspace_id,
                    payment = fee.payment_id,
                    written_off = charge.written_off,
                    "[storefront-fee] the wallet couldn't pay the fee; written off"
                );
            }
            (status, charge.taken, charge.written_off)
        }
        _ => (status::SHADOW, 0, 0),
    };
    let now = OffsetDateTime::now_utc();
    fees::Entity::insert(fees::ActiveModel {
        id: Set(generate_id("cpf")),
        workspace_id: Set(fee.workspace_id.to_owned()),
        payment_id: Set(fee.payment_id.to_owned()),
        order_id: Set(fee.order_id.to_owned()),
        provider_payment_id: Set(fee.provider_payment_id.map(str::to_owned)),
        method: Set(fee.method.as_str().to_owned()),
        status: Set(status.to_owned()),
        currency: Set(fee.currency.to_owned()),
        payment_minor: Set(fee.payment_minor),
        base_minor: Set(fee.base_minor),
        basis_points: Set(i32::try_from(fee.basis_points).unwrap_or(0)),
        fee_minor: Set(fee.fee_minor),
        charged_minor: Set(charged),
        waived_minor: Set(waived),
        returned_minor: Set(0),
        returned_invoiced_minor: Set(0),
        testmode: Set(fee.testmode),
        period: Set(period_of(fee.paid_at)),
        paid_at: Set(fee.paid_at),
        invoice_charge_id: Set(None),
        created_at: Set(now),
        updated_at: Set(now),
    })
    .on_conflict(
        OnConflict::columns([fees::Column::WorkspaceId, fees::Column::PaymentId])
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(&db)
    .await?;
    // A concurrent read recorded it first: answer what is there.
    let row = find(&db, fee.workspace_id, fee.payment_id).await?;
    Ok(row.map_or_else(
        || Recorded {
            status: status.to_owned(),
            charged,
            waived,
        },
        |row| Recorded {
            status: row.status,
            charged: row.charged_minor,
            waived: row.waived_minor,
        },
    ))
}

async fn find(
    db: &impl ConnectionTrait,
    workspace_id: &str,
    payment_id: &str,
) -> Result<Option<fees::Model>, DbErr> {
    fees::Entity::find()
        .filter(fees::Column::WorkspaceId.eq(workspace_id))
        .filter(fees::Column::PaymentId.eq(payment_id))
        .one(db)
        .await
}

/// What refunds give back of what a fee took: the refunded share of the
/// payment, all of it once the whole payment is refunded.
#[must_use]
pub fn returnable(charged: i64, payment: i64, refunded: i64) -> i64 {
    if charged <= 0 || payment <= 0 || refunded <= 0 {
        return 0;
    }
    if refunded >= payment {
        return charged;
    }
    let exact = i128::from(charged) * i128::from(refunded);
    let payment = i128::from(payment);
    i64::try_from((exact + payment / 2) / payment)
        .unwrap_or(charged)
        .min(charged)
}

/// What [`give_back`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GivenBack {
    /// Tokens given back now.
    pub tokens: i64,
    /// The fee's status after it.
    pub status: String,
}

/// Gives back the share of a fee that `refunded` (what the payment's
/// refunds that reached `refunded` come to) calls for, as bought tokens,
/// and records it. Only what wasn't given back yet; `None` when there is
/// nothing to give or no fee recorded. A shadow fee records what it would
/// have given, and gives nothing.
///
/// # Errors
/// A failed statement or a ledger refusal: nothing is recorded, and the next
/// read of the payment tries again (the grant is idempotent on what it
/// brings the total to).
pub async fn give_back(
    master: &PgPool,
    workspace_id: &str,
    payment_id: &str,
    refunded: i64,
) -> Result<Option<GivenBack>, CreditsError> {
    let mut tx = master.begin().await.map_err(orm_error)?;
    let conn = OrmConn::new(&mut tx);
    // The row is locked while the tokens are granted: two refunds of the
    // same payment can't both give the same share.
    let row = fees::Entity::find()
        .filter(fees::Column::WorkspaceId.eq(workspace_id))
        .filter(fees::Column::PaymentId.eq(payment_id))
        .lock_exclusive()
        .one(&conn)
        .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let taken = match row.status.as_str() {
        status::COLLECTED | status::CHARGED | status::WAIVED | status::RETURNED => {
            row.charged_minor
        }
        // What it would have given back.
        status::SHADOW => row.fee_minor,
        _ => 0,
    };
    let target = returnable(taken, row.payment_minor, refunded);
    let tokens = target - row.returned_minor;
    if tokens <= 0 {
        return Ok(None);
    }
    let shadow = row.status == status::SHADOW;
    if !shadow {
        refund_credits(
            master,
            &LedgerEntry {
                workspace_id,
                amount: tokens,
                service_type: Some("storefront_fee"),
                idempotency_key: Some(format!(
                    "storefront-fee-return:{workspace_id}:{payment_id}:{target}"
                )),
                reference_id: Some(payment_id),
                reference_type: Some("commerce_payment"),
                description: Some("Storefront fee given back on a refund".to_owned()),
                metadata: Some(json!({ "orderId": row.order_id, "paymentId": payment_id })),
            },
        )
        .await?;
    }
    let status = if !shadow && target >= taken {
        status::RETURNED.to_owned()
    } else {
        row.status.clone()
    };
    fees::Entity::update_many()
        .col_expr(fees::Column::ReturnedMinor, Expr::value(target))
        .col_expr(fees::Column::Status, Expr::value(status.as_str()))
        .col_expr(
            fees::Column::UpdatedAt,
            Expr::value(OffsetDateTime::now_utc()),
        )
        .filter(fees::Column::Id.eq(row.id.as_str()))
        .exec(&conn)
        .await?;
    tx.commit().await.map_err(orm_error)?;
    Ok(Some(GivenBack {
        tokens: if shadow { 0 } else { tokens },
        status,
    }))
}

/// A month of a workspace's fees, as the WeldCommerce payments tab shows it.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthTotals {
    /// `2026-12`.
    pub period: String,
    /// Paid storefront payments that carried a fee.
    pub payments: i64,
    /// The fees on them.
    pub fees: i64,
    /// Taken by Mollie or from the wallet.
    pub charged: i64,
    /// Written off: the wallet was empty.
    pub waived: i64,
    /// Given back on refunds.
    pub returned: i64,
}

/// The live fees of `period` (test and shadow fees left out).
///
/// # Errors
/// A failed statement.
pub async fn month_totals(
    master: &PgPool,
    workspace_id: &str,
    period: &str,
) -> Result<MonthTotals, DbErr> {
    let rows: Vec<(i64, i64, i64, i64)> = fees::Entity::find()
        .select_only()
        .columns([
            fees::Column::FeeMinor,
            fees::Column::ChargedMinor,
            fees::Column::WaivedMinor,
            fees::Column::ReturnedMinor,
        ])
        .filter(fees::Column::WorkspaceId.eq(workspace_id))
        .filter(fees::Column::Period.eq(period))
        .filter(fees::Column::Status.is_in([
            status::COLLECTED,
            status::CHARGED,
            status::WAIVED,
            status::RETURNED,
        ]))
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut totals = MonthTotals {
        period: period.to_owned(),
        ..MonthTotals::default()
    };
    for (fee, charged, waived, returned) in rows {
        totals.payments += 1;
        totals.fees += fee;
        totals.charged += charged;
        totals.waived += waived;
        totals.returned += returned;
    }
    Ok(totals)
}

/// Statuses the monthly fee invoice bills: what Mollie collected.
const INVOICED: [&str; 2] = [status::COLLECTED, status::RETURNED];

fn to_invoice() -> sea_orm::Condition {
    use sea_orm::ExprTrait as _;
    sea_orm::Condition::all()
        .add(fees::Column::Method.eq(Method::ApplicationFee.as_str()))
        .add(fees::Column::Status.is_in(INVOICED))
        .add(
            sea_orm::Condition::any()
                .add(fees::Column::InvoiceChargeId.is_null())
                .add(
                    Expr::col(fees::Column::ReturnedMinor)
                        .gt(Expr::col(fees::Column::ReturnedInvoicedMinor)),
                ),
        )
}

/// The workspaces with application fees of months before `period` not on a
/// fee invoice yet, or with fees given back that no invoice has netted.
///
/// # Errors
/// A failed statement.
pub async fn workspaces_to_invoice(master: &PgPool, period: &str) -> Result<Vec<String>, DbErr> {
    fees::Entity::find()
        .select_only()
        .column(fees::Column::WorkspaceId)
        .distinct()
        .filter(to_invoice())
        .filter(fees::Column::Period.lt(period))
        .order_by_asc(fees::Column::WorkspaceId)
        .into_tuple()
        .all(&orm(master))
        .await
}

/// What a workspace's next fee invoice bills.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ToInvoice {
    /// Application fees not invoiced yet, in cents.
    pub fees: i64,
    /// Fees given back that no invoice has netted, in cents.
    pub returned: i64,
    /// The first and last month the fees were paid in.
    pub first_period: Option<String>,
    pub last_period: Option<String>,
    /// The rows, locked by the caller's transaction.
    ids: Vec<(String, bool, i64)>,
}

impl ToInvoice {
    /// What the invoice comes to.
    pub fn net(&self) -> i64 {
        self.fees - self.returned
    }
}

/// The workspace's application fees of months before `period` that no
/// invoice bills yet and the give-backs none nets, locked for the rest of
/// `tx`.
///
/// # Errors
/// A failed statement.
pub async fn lock_to_invoice(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    period: &str,
) -> Result<ToInvoice, DbErr> {
    let rows = fees::Entity::find()
        .filter(fees::Column::WorkspaceId.eq(workspace_id))
        .filter(to_invoice())
        .filter(fees::Column::Period.lt(period))
        .order_by_asc(fees::Column::Period)
        .lock_exclusive()
        .all(tx)
        .await?;
    let mut found = ToInvoice::default();
    for row in rows {
        let new_fee = row.invoice_charge_id.is_none();
        if new_fee {
            found.fees += row.charged_minor;
            if found.first_period.is_none() {
                found.first_period = Some(row.period.clone());
            }
            found.last_period = Some(row.period.clone());
        }
        found.returned += row.returned_minor - row.returned_invoiced_minor;
        found.ids.push((row.id, new_fee, row.returned_minor));
    }
    Ok(found)
}

/// Marks what `found` billed as billed by charge `charge_id`, in the
/// transaction [`lock_to_invoice`] locked it in.
///
/// # Errors
/// A failed statement.
pub async fn mark_invoiced(
    tx: &impl ConnectionTrait,
    found: &ToInvoice,
    charge_id: &str,
) -> Result<(), DbErr> {
    let now = OffsetDateTime::now_utc();
    for (id, new_fee, returned) in &found.ids {
        let mut update = fees::Entity::update_many()
            .col_expr(fees::Column::ReturnedInvoicedMinor, Expr::value(*returned))
            .col_expr(fees::Column::UpdatedAt, Expr::value(now))
            .filter(fees::Column::Id.eq(id.as_str()));
        if *new_fee {
            update = update.col_expr(fees::Column::InvoiceChargeId, Expr::value(charge_id));
        }
        update.exec(tx).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mode_reads_off_shadow_or_live() {
        assert_eq!(
            StorefrontFeeMode::parse(None),
            Ok(StorefrontFeeMode::Shadow)
        );
        assert_eq!(
            StorefrontFeeMode::parse(Some(" ")),
            Ok(StorefrontFeeMode::Shadow)
        );
        assert_eq!(
            StorefrontFeeMode::parse(Some("off")),
            Ok(StorefrontFeeMode::Off)
        );
        assert_eq!(
            StorefrontFeeMode::parse(Some("live")),
            Ok(StorefrontFeeMode::Live)
        );
        assert!(StorefrontFeeMode::parse(Some("true")).is_err());
    }

    #[test]
    fn a_refund_gives_back_its_share_of_the_fee() {
        // A €100 payment with a €1 fee.
        assert_eq!(returnable(100, 10_000, 10_000), 100);
        assert_eq!(
            returnable(100, 10_000, 12_000),
            100,
            "never more than taken"
        );
        assert_eq!(returnable(100, 10_000, 5_000), 50);
        assert_eq!(returnable(100, 10_000, 2_550), 26, "rounded half up");
        assert_eq!(returnable(100, 10_000, 0), 0);
        // A waived fee that took nothing gives nothing back.
        assert_eq!(returnable(0, 10_000, 10_000), 0);
    }

    #[test]
    fn an_invoice_nets_what_was_given_back() {
        let found = ToInvoice {
            fees: 1_250,
            returned: 50,
            ..ToInvoice::default()
        };
        assert_eq!(found.net(), 1_200);
    }
}
