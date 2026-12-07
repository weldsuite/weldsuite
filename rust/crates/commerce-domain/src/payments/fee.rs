//! WeldSuite's storefront transaction fee on a payment (ADR COM-015): which
//! payments carry it, and how much it is.
//!
//! Only orders placed at the storefront checkout (`orders.source =
//! 'storefront'`) carry it, never POS, manual, B2B-invoice or imported
//! orders. It is the plan's basis points of what the payment pays excluding
//! VAT, rounded to the cent, in euros only. On Mollie Connect it is sent as
//! Mollie's application fee, capped at what Mollie allows; on a pasted API
//! key it is taken from the workspace's wallet once the payment is paid
//! (`weldsuite_core_domain::storefront_fee`).
//!
//! The decision is written on the payment row (`platform_fee_minor`,
//! `platform_fee_status`) when the payment is created.

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use time::PrimitiveDateTime;
use weldsuite_db::orm;
use weldsuite_schema::tenant::{
    commerce_payment_connections as connections, commerce_payments, commerce_refunds,
    orders as order_rows,
};

use crate::db;

/// The only currency the fee is taken in, for now: tokens are euros, and
/// Mollie wants an application fee in the merchant's balance currency.
pub const CURRENCY: &str = "EUR";

/// The order source the storefront checkout places orders with.
pub const STOREFRONT_SOURCE: &str = "storefront";

/// `platform_fee_status` values.
pub mod status {
    /// A storefront payment that carries no fee (not in euros, too small, a
    /// plan without one).
    pub const EXEMPT: &str = "exempt";
    /// Shadow mode: what the fee would have been; nothing is taken.
    pub const SHADOW: &str = "shadow";
    /// A test payment: the fee is shown, nothing is ever taken.
    pub const TEST: &str = "test";
    /// Live: taken once the payment is paid.
    pub const PENDING: &str = "pending";
    /// Mollie took it as an application fee.
    pub const COLLECTED: &str = "collected";
    /// Taken in tokens, all of it.
    pub const CHARGED: &str = "charged";
    /// The wallet couldn't pay all of it; the rest was written off.
    pub const WAIVED: &str = "waived";
    /// All of what was taken was given back on refunds.
    pub const RETURNED: &str = "returned";
}

/// How this install runs the fee, and the workspace's plan rate: what a new
/// payment needs to decide its fee. `None` on the payment is "off".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FeeRule {
    /// The plan's `storefrontFeeBasisPoints` (100 is 1%).
    pub basis_points: i64,
    /// `STOREFRONT_FEE=live`: Mollie takes it, or the wallet pays it. Else
    /// shadow: recorded, never taken.
    pub live: bool,
}

/// What a new payment knows when it decides its fee.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FeeFacts<'a> {
    /// `orders.source`.
    pub source: Option<&'a str>,
    pub currency: &'a str,
    /// What this payment asks for, in cents.
    pub payment: i64,
    /// The order's total and the VAT in it, in cents.
    pub order_total: i64,
    pub order_tax: i64,
    /// Made through Mollie Connect: the fee can be an application fee.
    pub oauth: bool,
    pub testmode: bool,
}

/// The fee a payment carries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fee {
    /// In cents: what it is (or would be).
    pub minor: i64,
    pub status: &'static str,
    /// Send it to Mollie as the payment's application fee.
    pub application_fee: bool,
}

/// `numerator × multiplier / divisor`, rounded half up; 0 for anything not
/// positive.
fn share(numerator: i64, multiplier: i64, divisor: i64) -> i64 {
    if numerator <= 0 || multiplier <= 0 || divisor <= 0 {
        return 0;
    }
    let exact = i128::from(numerator) * i128::from(multiplier);
    let divisor = i128::from(divisor);
    i64::try_from((exact + divisor / 2) / divisor).unwrap_or(i64::MAX)
}

/// What of `payment` is not VAT: its share of the order's total excluding
/// VAT. A payment of the whole order is the total less the VAT.
#[must_use]
pub fn excluding_vat(payment: i64, order_total: i64, order_tax: i64) -> i64 {
    if payment <= 0 || order_total <= 0 {
        return 0;
    }
    let net = (order_total - order_tax.max(0)).clamp(0, order_total);
    if payment == order_total {
        return net;
    }
    share(payment, net, order_total)
}

/// `basis_points` of `base`, rounded to the cent.
#[must_use]
pub fn fee_on(base: i64, basis_points: i64) -> i64 {
    share(base, basis_points, 10_000)
}

/// The largest application fee Mollie takes on a payment: the payment less
/// €0.35 and 6% of it (0 when that is nothing).
#[must_use]
pub fn mollie_maximum(payment: i64) -> i64 {
    let six_percent = (i128::from(payment.max(0)) * 6 + 99) / 100;
    let six_percent = i64::try_from(six_percent).unwrap_or(i64::MAX);
    payment
        .saturating_sub(35)
        .saturating_sub(six_percent)
        .max(0)
}

/// The fee of a new payment; `None` when it carries none at all (the fee
/// is off, or it isn't a storefront sale).
#[must_use]
pub fn decide(rule: Option<FeeRule>, facts: &FeeFacts<'_>) -> Option<Fee> {
    let rule = rule?;
    if facts.source != Some(STOREFRONT_SOURCE) {
        return None;
    }
    let exempt = Fee {
        minor: 0,
        status: status::EXEMPT,
        application_fee: false,
    };
    if !facts.currency.eq_ignore_ascii_case(CURRENCY) {
        return Some(exempt);
    }
    let base = excluding_vat(facts.payment, facts.order_total, facts.order_tax);
    let mut minor = fee_on(base, rule.basis_points);
    if facts.oauth {
        minor = minor.min(mollie_maximum(facts.payment));
    }
    if minor <= 0 {
        return Some(exempt);
    }
    let status = if facts.testmode {
        status::TEST
    } else if rule.live {
        status::PENDING
    } else {
        status::SHADOW
    };
    Some(Fee {
        minor,
        status,
        // A test payment carries it too when live: Mollie moves no money in
        // test mode, and the request is the one a live payment makes.
        application_fee: rule.live && facts.oauth,
    })
}

/// A paid payment's fee, for the master ledger
/// (`weldsuite_core_domain::storefront_fee`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaymentFee {
    pub payment_id: String,
    pub order_id: String,
    pub order_number: Option<String>,
    pub provider_payment_id: Option<String>,
    /// UTC.
    pub paid_at: Option<PrimitiveDateTime>,
    /// The payment, in cents.
    pub amount: i64,
    pub currency: String,
    pub testmode: bool,
    /// The fee, in cents.
    pub minor: i64,
    /// `platform_fee_status`.
    pub status: String,
    /// What the fee is taken on: the payment excluding VAT.
    pub base: i64,
    /// The payment was made through Mollie Connect, so Mollie took the fee.
    pub oauth: bool,
    /// What the payment's refunds that reached `refunded` come to.
    pub refunded: i64,
}

fn whole(amount: &BigDecimal) -> i64 {
    i64::try_from(db::cents(amount)).unwrap_or(0)
}

/// The fee of a paid payment that carries one; `None` for any other.
///
/// # Errors
/// A failed statement.
pub async fn of_paid_payment(db: &PgPool, payment_id: &str) -> Result<Option<PaymentFee>, DbErr> {
    let orm = orm(db);
    let Some(payment) = commerce_payments::Entity::find_by_id(payment_id)
        .one(&orm)
        .await?
    else {
        return Ok(None);
    };
    let (Some(minor), Some(status)) = (payment.platform_fee_minor, payment.platform_fee_status)
    else {
        return Ok(None);
    };
    if payment.status != "paid" || status == status::EXEMPT || minor <= 0 {
        return Ok(None);
    }
    // The connection the payment was made on, even when it was replaced
    // since: its method says whether Mollie took the fee.
    let auth: Option<String> = match payment.connection_id.as_deref() {
        Some(id) => {
            connections::Entity::find_by_id(id)
                .select_only()
                .column(connections::Column::AuthMethod)
                .into_tuple()
                .one(&orm)
                .await?
        }
        None => None,
    };
    let order: Option<(String, BigDecimal, Option<BigDecimal>)> =
        order_rows::Entity::find_by_id(payment.order_id.as_str())
            .select_only()
            .columns([
                order_rows::Column::OrderNumber,
                order_rows::Column::Total,
                order_rows::Column::TaxTotal,
            ])
            .into_tuple()
            .one(&orm)
            .await?;
    let refunded: Option<Option<BigDecimal>> = commerce_refunds::Entity::find()
        .select_only()
        .expr(Func::sum(Expr::col((
            commerce_refunds::Entity,
            commerce_refunds::Column::Amount,
        ))))
        .filter(commerce_refunds::Column::PaymentId.eq(payment_id))
        .filter(commerce_refunds::Column::Status.eq("refunded"))
        .into_tuple()
        .one(&orm)
        .await?;
    let amount = whole(&payment.amount);
    let base = order.as_ref().map_or(0, |(_, total, tax)| {
        excluding_vat(amount, whole(total), tax.as_ref().map_or(0, whole))
    });
    Ok(Some(PaymentFee {
        payment_id: payment.id,
        order_id: payment.order_id,
        order_number: order.map(|(number, _, _)| number),
        provider_payment_id: payment.provider_payment_id,
        paid_at: payment.paid_at,
        amount,
        currency: payment.currency,
        testmode: payment.testmode,
        minor,
        status,
        base,
        oauth: auth.as_deref() == Some("oauth"),
        refunded: refunded.flatten().as_ref().map_or(0, whole),
    }))
}

/// Writes the fee's status on the payment after the master ledger moved it.
///
/// # Errors
/// A failed statement.
pub async fn set_status(db: &PgPool, payment_id: &str, status: &str) -> Result<(), DbErr> {
    commerce_payments::Entity::update_many()
        .col_expr(
            commerce_payments::Column::PlatformFeeStatus,
            Expr::value(status),
        )
        .col_expr(commerce_payments::Column::UpdatedAt, Expr::value(db::now()))
        .filter(commerce_payments::Column::Id.eq(payment_id))
        .filter(commerce_payments::Column::PlatformFeeStatus.ne(status))
        .exec(&orm(db))
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(payment: i64) -> FeeFacts<'static> {
        FeeFacts {
            source: Some("storefront"),
            currency: "EUR",
            payment,
            order_total: 12_100,
            order_tax: 2_100,
            oauth: true,
            testmode: false,
        }
    }

    const LIVE: Option<FeeRule> = Some(FeeRule {
        basis_points: 100,
        live: true,
    });

    #[test]
    fn the_fee_is_taken_on_the_payment_excluding_vat() {
        assert_eq!(excluding_vat(12_100, 12_100, 2_100), 10_000);
        // Half of the order: half of what isn't VAT.
        assert_eq!(excluding_vat(6_050, 12_100, 2_100), 5_000);
        assert_eq!(excluding_vat(1, 3, 0), 1);
        assert_eq!(excluding_vat(0, 12_100, 2_100), 0);
        assert_eq!(excluding_vat(500, 0, 0), 0);
        // A tax larger than the total leaves nothing to take a fee on.
        assert_eq!(excluding_vat(500, 500, 900), 0);
    }

    #[test]
    fn the_fee_is_rounded_to_the_cent() {
        assert_eq!(fee_on(10_000, 100), 100);
        assert_eq!(fee_on(10_000, 50), 50);
        assert_eq!(fee_on(150, 100), 2, "1.5 cents rounds up");
        assert_eq!(fee_on(149, 100), 1);
        assert_eq!(fee_on(49, 100), 0);
        assert_eq!(fee_on(10_000, 0), 0);
    }

    #[test]
    fn mollie_caps_the_application_fee() {
        // €10.00: at most €10.00 − €0.35 − €0.60.
        assert_eq!(mollie_maximum(1_000), 905);
        assert_eq!(mollie_maximum(37), 0);
        assert_eq!(mollie_maximum(0), 0);
    }

    #[test]
    fn a_live_storefront_payment_on_connect_carries_an_application_fee() {
        assert_eq!(
            decide(LIVE, &facts(12_100)),
            Some(Fee {
                minor: 100,
                status: status::PENDING,
                application_fee: true
            })
        );
    }

    #[test]
    fn a_pasted_key_is_charged_from_the_wallet_not_by_mollie() {
        let fee = decide(
            LIVE,
            &FeeFacts {
                oauth: false,
                ..facts(12_100)
            },
        )
        .expect("a fee");
        assert_eq!(fee.minor, 100);
        assert!(!fee.application_fee);
    }

    #[test]
    fn shadow_records_the_fee_and_sends_nothing() {
        let shadow = Some(FeeRule {
            basis_points: 200,
            live: false,
        });
        assert_eq!(
            decide(shadow, &facts(12_100)),
            Some(Fee {
                minor: 200,
                status: status::SHADOW,
                application_fee: false
            })
        );
    }

    #[test]
    fn only_storefront_sales_in_euros_carry_it() {
        assert_eq!(decide(None, &facts(12_100)), None, "the fee is off");
        for source in [None, Some("manual"), Some("pos"), Some("shopify")] {
            assert_eq!(
                decide(
                    LIVE,
                    &FeeFacts {
                        source,
                        ..facts(12_100)
                    }
                ),
                None
            );
        }
        let dollars = decide(
            LIVE,
            &FeeFacts {
                currency: "USD",
                ..facts(12_100)
            },
        );
        assert_eq!(dollars.map(|f| (f.minor, f.status)), Some((0, "exempt")));
    }

    #[test]
    fn a_fee_too_small_to_take_is_exempt() {
        let small = decide(
            LIVE,
            &FeeFacts {
                payment: 40,
                order_total: 40,
                order_tax: 0,
                ..facts(40)
            },
        );
        assert_eq!(small.map(|f| f.status), Some("exempt"));
        let free = decide(
            Some(FeeRule {
                basis_points: 0,
                live: true,
            }),
            &facts(12_100),
        );
        assert_eq!(free.map(|f| f.status), Some("exempt"));
    }

    #[test]
    fn a_test_payment_shows_the_fee() {
        let fee = decide(
            LIVE,
            &FeeFacts {
                testmode: true,
                ..facts(12_100)
            },
        )
        .expect("a fee");
        assert_eq!((fee.minor, fee.status), (100, "test"));
    }
}
