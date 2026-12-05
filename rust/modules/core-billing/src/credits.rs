//! The plan's monthly tokens (BILL-005, amended by BILL-018): granted on
//! every anchor of a paid plan, once per (workspace, anchor), as Global's
//! `updateSubscriptionCredits` did on `invoice.paid`. A yearly plan gets
//! them every month, not once a year. Bought tokens are never taken.
//!
//! How much, and what happens to last period's, follows the install's
//! `WALLET_RULES` (`weldsuite_core_domain::wallet`):
//!
//! - **shadow** (the default until the customer notice): the plan's flat
//!   `monthly_credits`, added on top of the balance, as always. The grant's
//!   metadata records what the live rules would have granted and expired.
//! - **live**: `includedTokensPerSeat` × the billed seats where the plan's
//!   catalogue states it (the flat credits where it doesn't). The plan tokens
//!   left from the last period expire first, and seats added in a period
//!   bring their tokens prorated ([`grant_for_change`]).

use sea_orm::sea_query::{Expr, Func, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_core_domain::plan_catalogue::PlanLimits;
use weldsuite_core_domain::wallet::{self, PlanGrant, WalletRules, expiring, wallet_rules};
use weldsuite_db::utc_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{credit_transactions, workspace_credits};

use crate::period::{iso, prorate};
use crate::plans::Plan;

/// `$n::timestamptz` bound from `toISOString()`: the instant, to the
/// millisecond.
fn instant(at: OffsetDateTime) -> OffsetDateTime {
    utc_timestamp(at).assume_utc()
}

/// `monthly_grant:<workspace>:<period start>`, Global's key.
pub(crate) fn grant_key(workspace_id: &str, anchor: OffsetDateTime) -> String {
    format!("monthly_grant:{workspace_id}:{}", iso(anchor))
}

/// What a plan grants each period for some seats (ADR BILL-018).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct GrantSize {
    /// The plan's flat `monthly_credits`: the grant before the live rules.
    pub(crate) flat: i64,
    /// `includedTokensPerSeat` when the plan's catalogue states it.
    pub(crate) per_seat: Option<i64>,
    /// The billed seats (at least one).
    pub(crate) seats: i64,
}

impl GrantSize {
    pub(crate) fn of(plan: Option<&Plan>, seats: i64) -> Self {
        Self {
            flat: plan
                .and_then(|plan| plan.monthly_credits)
                .map_or(0, i64::from)
                .max(0),
            per_seat: plan
                .and_then(|plan| plan.features.as_ref())
                .and_then(|features| PlanLimits::from_features(features).included_tokens_per_seat),
            seats: seats.max(1),
        }
    }

    /// The live rules' grant: per seat where the plan states it, else the
    /// flat credits.
    pub(crate) fn live(self) -> i64 {
        self.per_seat
            .map_or(self.flat, |per_seat| per_seat.max(0) * self.seats)
    }

    /// The grant under `rules`.
    pub(crate) fn tokens(self, rules: WalletRules) -> i64 {
        match rules {
            WalletRules::Shadow => self.flat,
            WalletRules::Live => self.live(),
        }
    }
}

/// What the live rules would have done at a shadow grant: the grant per
/// seat, and the last grant's tokens left unused (estimated from the
/// consumption since it, within the balance).
async fn shadow_report(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    size: GrantSize,
) -> Result<Value, DbErr> {
    use workspace_credits::Column as W;
    let wallet: Option<(i32, i32, Option<OffsetDateTime>)> = workspace_credits::Entity::find()
        .select_only()
        .columns([W::CurrentBalance, W::MonthlyAllocation, W::LastResetAt])
        .filter(W::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(tx)
        .await?;
    let would_expire = match wallet {
        Some((balance, allocation, Some(since))) if allocation > 0 => {
            let spent: Option<Option<i64>> = credit_transactions::Entity::find()
                .select_only()
                .expr(Func::sum(Expr::col(credit_transactions::Column::Amount)))
                .filter(credit_transactions::Column::WorkspaceId.eq(workspace_id))
                .filter(credit_transactions::Column::Type.eq("consumption"))
                .filter(credit_transactions::Column::CreatedAt.gte(since))
                .into_tuple()
                .one(tx)
                .await?;
            let used = -spent.flatten().unwrap_or(0);
            expiring(i64::from(balance), (i64::from(allocation) - used).max(0))
        }
        _ => 0,
    };
    Ok(json!({
        "rules": "shadow",
        "liveGrant": size.live(),
        "includedTokensPerSeat": size.per_seat,
        "seats": size.seats,
        "wouldExpire": would_expire,
    }))
}

/// Points the wallet's allocation at the period's grant and grants it for
/// the month starting at `anchor`, once (see the module doc for the rules).
/// Returns the tokens granted (0 when already granted or the plan has none).
pub(crate) async fn grant_monthly(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    size: GrantSize,
    anchor: OffsetDateTime,
    next_anchor: OffsetDateTime,
) -> Result<i64, DbErr> {
    use workspace_credits::Column as W;
    let rules = wallet_rules();
    workspace_credits::Entity::insert(workspace_credits::ActiveModel {
        id: Set(generate_id("wcr")),
        workspace_id: Set(workspace_id.to_owned()),
        current_balance: Set(0),
        plan_credits: Set(0),
        subscribed_credits: Set(0),
        monthly_allocation: Set(0),
        rolled_over_credits: Set(0),
        rollover_cap: Set(None),
        period_start: Set(instant(anchor)),
        period_end: Set(instant(next_anchor)),
        last_reset_at: Set(None),
        ..Default::default()
    })
    .on_conflict(OnConflict::new().do_nothing().to_owned())
    .exec_without_returning(tx)
    .await?;
    let shadow = match rules {
        WalletRules::Shadow => Some(shadow_report(tx, workspace_id, size).await?),
        WalletRules::Live => None,
    };
    let credits = i32::try_from(size.tokens(rules)).unwrap_or(i32::MAX);
    workspace_credits::Entity::update_many()
        .col_expr(W::PlanCredits, Expr::value(credits))
        .col_expr(W::SubscribedCredits, Expr::value(0))
        .col_expr(W::MonthlyAllocation, Expr::value(credits))
        .col_expr(W::PeriodStart, Expr::value(instant(anchor)))
        .col_expr(W::PeriodEnd, Expr::value(instant(next_anchor)))
        .col_expr(W::UpdatedAt, Expr::current_timestamp())
        .filter(W::WorkspaceId.eq(workspace_id))
        .exec(tx)
        .await?;
    let metadata = |rules: Option<Value>| {
        let mut metadata = json!({
            "reason": "period_renewal",
            "provider": "mollie",
            "planCredits": credits,
            "periodStart": iso(anchor),
            "periodEnd": iso(next_anchor),
        });
        if let Some(rules) = rules {
            metadata["walletRules"] = rules;
        }
        metadata
    };
    if rules == WalletRules::Live {
        let renewed = wallet::renew_plan_tokens(
            tx,
            PlanGrant {
                workspace_id,
                tokens: i64::from(credits),
                grant_key: grant_key(workspace_id, anchor),
                expiry_key: format!("plan_expiry:{workspace_id}:{}", iso(anchor)),
                description: format!("Monthly plan tokens: +{credits}"),
                metadata: metadata(Some(json!({
                    "rules": "live",
                    "includedTokensPerSeat": size.per_seat,
                    "seats": size.seats,
                }))),
            },
        )
        .await?;
        workspace_credits::Entity::update_many()
            .col_expr(W::LastResetAt, Expr::current_timestamp())
            .filter(W::WorkspaceId.eq(workspace_id))
            .exec(tx)
            .await?;
        return Ok(renewed.granted);
    }
    if credits == 0 {
        return Ok(0);
    }
    add_flat_grant(
        tx,
        workspace_id,
        credits,
        grant_key(workspace_id, anchor),
        metadata(shadow),
    )
    .await
}

/// The grant before the live rules: `credits` on top of the balance, once
/// per `key`. The tokens granted.
async fn add_flat_grant(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    credits: i32,
    key: String,
    metadata: Value,
) -> Result<i64, DbErr> {
    use workspace_credits::Column as W;
    let taken: Option<String> = credit_transactions::Entity::find()
        .select_only()
        .column(credit_transactions::Column::Id)
        .filter(credit_transactions::Column::IdempotencyKey.eq(&key))
        .into_tuple()
        .one(tx)
        .await?;
    if taken.is_some() {
        return Ok(0);
    }
    let balance = workspace_credits::Entity::update_many()
        .col_expr(
            W::CurrentBalance,
            sea_orm::ExprTrait::add(Expr::col(W::CurrentBalance), credits),
        )
        .col_expr(W::LastResetAt, Expr::current_timestamp())
        .col_expr(W::UpdatedAt, Expr::current_timestamp())
        .filter(W::WorkspaceId.eq(workspace_id))
        .exec_with_returning(tx)
        .await?
        .into_iter()
        .next()
        .map(|wallet| wallet.current_balance)
        .ok_or_else(|| DbErr::RecordNotFound("workspace_credits".to_owned()))?;
    credit_transactions::Entity::insert(credit_transactions::ActiveModel {
        id: Set(generate_id("ctx")),
        workspace_id: Set(workspace_id.to_owned()),
        type_: Set("monthly_allocation".to_owned()),
        amount: Set(credits),
        balance_after: Set(balance),
        idempotency_key: Set(Some(key)),
        description: Set(Some(format!("Monthly plan credits: +{credits}"))),
        metadata: Set(Some(metadata)),
        ..Default::default()
    })
    .exec_without_returning(tx)
    .await?;
    Ok(i64::from(credits))
}

/// Under live rules, the plan tokens a change within a period adds (more
/// seats, a dearer plan): the difference in the period's grant, prorated to
/// what is left of the period (ADR BILL-018), once per change. The tokens
/// granted.
pub(crate) async fn grant_for_change(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    from: GrantSize,
    to: GrantSize,
    period: (OffsetDateTime, OffsetDateTime),
    now: OffsetDateTime,
) -> Result<i64, DbErr> {
    if wallet_rules() != WalletRules::Live {
        return Ok(0);
    }
    let (start, end) = period;
    let tokens = prorate(to.live() - from.live(), start, end, now);
    if tokens <= 0 {
        return Ok(0);
    }
    wallet::add_plan_tokens(
        tx,
        workspace_id,
        tokens,
        format!(
            "plan_grant:change:{workspace_id}:{}:{}:{}",
            iso(start),
            from.live(),
            to.live()
        ),
        format!("Plan tokens for the rest of the period: +{tokens}"),
        json!({
            "reason": "plan_change",
            "from": from.live(),
            "to": to.live(),
            "seats": to.seats,
            "periodStart": iso(start),
            "periodEnd": iso(end),
        }),
    )
    .await
}

/// The plan ended: the allocation follows the Free plan's credits. Under
/// shadow rules the balance is left alone; under live rules the plan tokens
/// left expire now, and the period ends, so Free's month is granted on the
/// wallet's next use.
pub(crate) async fn reset_allocation(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    free_credits: i64,
) -> Result<(), DbErr> {
    use workspace_credits::Column as W;
    let credits = i32::try_from(free_credits.max(0)).unwrap_or(i32::MAX);
    let mut update = workspace_credits::Entity::update_many()
        .col_expr(W::PlanCredits, Expr::value(credits))
        .col_expr(W::SubscribedCredits, Expr::value(0))
        .col_expr(W::MonthlyAllocation, Expr::value(credits))
        .col_expr(W::UpdatedAt, Expr::current_timestamp());
    if wallet_rules() == WalletRules::Live {
        let now = OffsetDateTime::now_utc();
        wallet::expire_plan_tokens(
            tx,
            workspace_id,
            format!("plan_expiry:{workspace_id}:ended:{}", iso(now)),
            "plan_ended",
        )
        .await?;
        update = update.col_expr(W::PeriodEnd, Expr::value(instant(now)));
    }
    update
        .filter(W::WorkspaceId.eq(workspace_id))
        .exec(tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn size(flat: i64, per_seat: Option<i64>, seats: i64) -> GrantSize {
        GrantSize {
            flat,
            per_seat,
            seats,
        }
    }

    #[test]
    fn shadow_grants_the_flat_credits_and_live_grants_per_seat() {
        let starter = size(500, Some(200), 3);
        assert_eq!(starter.tokens(WalletRules::Shadow), 500);
        assert_eq!(starter.tokens(WalletRules::Live), 600);
    }

    #[test]
    fn a_plan_without_tokens_per_seat_keeps_its_flat_credits() {
        assert_eq!(size(500, None, 3).tokens(WalletRules::Live), 500);
    }

    #[test]
    fn the_seats_are_at_least_one() {
        let plan = Plan {
            id: "plan_starter".to_owned(),
            name: "Starter".to_owned(),
            slug: "starter".to_owned(),
            description: None,
            price_monthly: "12.00".to_owned(),
            price_yearly: "0".to_owned(),
            currency: "EUR".to_owned(),
            included_users: Some(0),
            monthly_credits: Some(500),
            features: Some(json!({ "limits": { "includedTokensPerSeat": 200 } })),
            max_users: None,
            max_custom_domains: None,
            remove_branding: false,
            is_active: true,
            is_default: false,
            has_api_access: false,
            sort_order: 1,
            badge: None,
        };
        let size = GrantSize::of(Some(&plan), 0);
        assert_eq!(size.seats, 1);
        assert_eq!(size.per_seat, Some(200));
        assert_eq!(size.live(), 200);
        assert_eq!(GrantSize::of(None, 4).live(), 0);
    }
}
