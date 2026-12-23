//! What pays for bought numbers (ADR CALL-014). Where plans are billed
//! through Mollie, a number is a monthly line on the plan's charge, and a new
//! one is charged at once for the rest of the plan's month: the binary hands
//! the module a [`NumberBilling`] over `weldsuite-core-billing` (module crates
//! don't depend on each other). A workspace that charge doesn't reach (comped,
//! billed by a partner) and an install without plan billing pay from bought
//! credits, as every number did before (ADR CALL-012).
//!
//! Call minutes are always the credit wallet's (`crate::credits`).

use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_kit::ApiError;
use weldsuite_ports::BoxFuture;

use crate::didww_support::{Tokens, iso_json, pro_rata};

/// What pays for a workspace's numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NumberPayer {
    /// The plan's charge, on the saved payment method.
    Plan,
    /// Bought credits.
    Credits,
    /// Nothing yet: the workspace needs a paid plan first.
    PlanRequired,
}

impl NumberPayer {
    fn as_str(self) -> &'static str {
        match self {
            Self::Plan => "plan",
            Self::Credits => "credits",
            Self::PlanRequired => "plan_required",
        }
    }
}

/// What a number costs this workspace now, and whether it can be paid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NumberQuote {
    pub payer: NumberPayer,
    /// What the plan charges at once, in cents before VAT: the rest of its
    /// month and the setup fee. `None` when the plan doesn't pay.
    pub first_charge: Option<i64>,
    /// When the plan charges the next whole month.
    pub renews_at: Option<PrimitiveDateTime>,
    pub has_payment_method: bool,
    /// A plan payment is outstanding: nothing is sold until it is paid.
    pub past_due: bool,
}

/// A number about to be ordered.
#[derive(Debug, Clone, Copy)]
pub struct NumberPurchase<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    pub user_id: &'a str,
    /// Its `voip_phone_numbers` id.
    pub number_id: &'a str,
    /// What the invoice calls it.
    pub name: &'a str,
    /// A month of it, in cents before VAT.
    pub monthly: i64,
    /// Its one-time fee, in cents before VAT.
    pub setup: i64,
}

/// Number billing on the plan's charge.
pub trait NumberBilling: Send + Sync {
    /// What a number of `monthly` and `setup` cents costs the workspace.
    fn quote<'a>(
        &'a self,
        workspace_id: &'a str,
        monthly: i64,
        setup: i64,
    ) -> BoxFuture<'a, Result<NumberQuote, ApiError>>;

    /// Charges a number before it is ordered. `false`: the plan doesn't bill
    /// this workspace, bought credits pay. `Err` refuses the purchase (no
    /// paid plan, no payment method, a payment refused or outstanding).
    fn charge<'a>(&'a self, number: NumberPurchase<'a>) -> BoxFuture<'a, Result<bool, ApiError>>;

    /// The order is through: the charge can be invoiced. Answers when the
    /// number is paid until, or `None` when the plan didn't pay for it. Safe
    /// to ask again.
    fn delivered<'a>(
        &'a self,
        workspace_id: &'a str,
        number_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<PrimitiveDateTime>, String>>;

    /// The order was refused or canceled: the charge goes back in full, once.
    /// `false` when the plan didn't pay for the number.
    fn refund<'a>(
        &'a self,
        workspace_id: &'a str,
        number_id: &'a str,
    ) -> BoxFuture<'a, Result<bool, String>>;
}

/// The search's price answer: what is charged now for a number of `tokens`,
/// in cents (a credit is a cent), and the `billing` object that says who
/// pays it.
pub(crate) async fn price_now(
    billing: Option<&dyn NumberBilling>,
    workspace_id: &str,
    tokens: Tokens,
    now: PrimitiveDateTime,
) -> Result<(i64, Value), ApiError> {
    let quote = match billing {
        Some(billing) => {
            billing
                .quote(workspace_id, tokens.monthly, tokens.setup)
                .await?
        }
        None => NumberQuote {
            payer: NumberPayer::Credits,
            first_charge: None,
            renews_at: None,
            has_payment_method: false,
            past_due: false,
        },
    };
    let first = match (quote.payer, quote.first_charge) {
        (NumberPayer::Plan, Some(first)) => first,
        (NumberPayer::Credits, _) => pro_rata(tokens.monthly, now) + tokens.setup,
        // A plan that starts today starts its month today.
        _ => tokens.monthly + tokens.setup,
    };
    Ok((
        first,
        json!({
            "payer": quote.payer.as_str(),
            "hasPaymentMethod": quote.has_payment_method,
            "pastDue": quote.past_due,
            "renewsAt": iso_json(quote.renews_at),
        }),
    ))
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    struct Fixed(NumberQuote);

    impl NumberBilling for Fixed {
        fn quote<'a>(
            &'a self,
            _workspace_id: &'a str,
            _monthly: i64,
            _setup: i64,
        ) -> BoxFuture<'a, Result<NumberQuote, ApiError>> {
            Box::pin(std::future::ready(Ok(self.0)))
        }

        fn charge<'a>(
            &'a self,
            _number: NumberPurchase<'a>,
        ) -> BoxFuture<'a, Result<bool, ApiError>> {
            Box::pin(std::future::ready(Ok(true)))
        }

        fn delivered<'a>(
            &'a self,
            _workspace_id: &'a str,
            _number_id: &'a str,
        ) -> BoxFuture<'a, Result<Option<PrimitiveDateTime>, String>> {
            Box::pin(std::future::ready(Ok(None)))
        }

        fn refund<'a>(
            &'a self,
            _workspace_id: &'a str,
            _number_id: &'a str,
        ) -> BoxFuture<'a, Result<bool, String>> {
            Box::pin(std::future::ready(Ok(false)))
        }
    }

    const TOKENS: Tokens = Tokens {
        monthly: 310,
        setup: 100,
    };
    const NOW: PrimitiveDateTime = datetime!(2026-12-22 09:00);

    #[tokio::test]
    async fn the_plans_own_month_prices_a_number_it_pays() {
        let billing = Fixed(NumberQuote {
            payer: NumberPayer::Plan,
            first_charge: Some(330),
            renews_at: Some(datetime!(2027-01-14 10:00)),
            has_payment_method: true,
            past_due: false,
        });
        let (first, answer) = price_now(Some(&billing), "ws_1", TOKENS, NOW)
            .await
            .expect("priced");
        assert_eq!(first, 330);
        assert_eq!(
            answer,
            json!({
                "payer": "plan",
                "hasPaymentMethod": true,
                "pastDue": false,
                "renewsAt": "2027-01-14T10:00:00.000Z",
            })
        );
    }

    #[tokio::test]
    async fn credits_pay_the_calendar_month_without_plan_billing() {
        let (first, answer) = price_now(None, "ws_1", TOKENS, NOW).await.expect("priced");
        // 10 of December's 31 days, and the setup fee.
        assert_eq!(first, 200);
        assert_eq!(answer["payer"], "credits");
        assert_eq!(answer["renewsAt"], Value::Null);
    }

    #[tokio::test]
    async fn without_a_plan_the_first_month_is_whole() {
        let billing = Fixed(NumberQuote {
            payer: NumberPayer::PlanRequired,
            first_charge: None,
            renews_at: None,
            has_payment_method: false,
            past_due: false,
        });
        let (first, answer) = price_now(Some(&billing), "ws_1", TOKENS, NOW)
            .await
            .expect("priced");
        assert_eq!(first, 410);
        assert_eq!(answer["payer"], "plan_required");
    }
}
