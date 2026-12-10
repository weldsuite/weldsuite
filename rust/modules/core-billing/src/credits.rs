//! The plan's monthly tokens (BILL-005, amended by BILL-018): granted on
//! every anchor of a paid plan, once per (workspace, anchor), as Global's
//! `updateSubscriptionCredits` did on `invoice.paid`. A yearly plan gets
//! them every month, not once a year. Bought tokens are never taken.
//!
//! How much, and what happens to last period's, follows the install's
//! `WALLET_RULES` (`weldsuite_core_domain::wallet`):
//!
//! - **shadow** (the default until the customer notice): the plan's flat
//!   `monthly_credits`, added on top of the balance, as always. What the
//!   live rules would have granted and expired is logged at every grant
//!   ([`ShadowReport`]), and kept in the grant's metadata when there is a
//!   grant: a plan whose flat credits are 0 writes no ledger row.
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
use weldsuite_core_domain::wallet::{self, PlanGrant, WalletRules, wallet_rules};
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

/// What the live rules would have done at a shadow grant (ADR BILL-018).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ShadowReport {
    size: GrantSize,
    /// The tokens used since the last paid period began; `None` when this
    /// grant starts the first paid period ([`LastPeriod::First`]).
    used: Option<i64>,
}

impl ShadowReport {
    /// The plan tokens the live rules would expire at this grant: the last
    /// paid period's grant (taken as this one's) less what was used since,
    /// as usage spends plan tokens first. Nothing at the first paid grant,
    /// which has no paid tokens before it (Free's own tokens left, which the
    /// live rules would expire too, aren't estimated).
    fn would_expire(self) -> i64 {
        self.used
            .map_or(0, |used| (self.size.live() - used.max(0)).max(0))
    }

    /// The report kept in the grant's ledger metadata.
    fn json(self) -> Value {
        json!({
            "rules": "shadow",
            "liveGrant": self.size.live(),
            "includedTokensPerSeat": self.size.per_seat,
            "seats": self.size.seats,
            "flatGrant": self.size.flat,
            "usedLastPeriod": self.used,
            "wouldExpire": self.would_expire(),
        })
    }

    /// Logs the report: the only record of it when the flat grant is 0 and
    /// no ledger row is written, which on the EU plans is every grant.
    fn log(self, workspace_id: &str, anchor: OffsetDateTime) {
        tracing::info!(
            workspace = workspace_id,
            period_start = %iso(anchor),
            live_grant = self.size.live(),
            per_seat = ?self.size.per_seat,
            seats = self.size.seats,
            flat_grant = self.size.flat,
            used_last_period = ?self.used,
            would_expire = self.would_expire(),
            "billing: wallet rules shadow grant"
        );
    }
}

/// The tokens a workspace's usage took since `since`.
async fn used_since(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    since: OffsetDateTime,
) -> Result<i64, DbErr> {
    let spent: Option<Option<i64>> = credit_transactions::Entity::find()
        .select_only()
        .expr(Func::sum(Expr::col(credit_transactions::Column::Amount)))
        .filter(credit_transactions::Column::WorkspaceId.eq(workspace_id))
        .filter(credit_transactions::Column::Type.eq("consumption"))
        .filter(credit_transactions::Column::CreatedAt.gte(since))
        .into_tuple()
        .one(tx)
        .await?;
    Ok(-spent.flatten().unwrap_or(0))
}

/// What a wallet's period says at a grant at `anchor`, read before the
/// wallet moves to the new period.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LastPeriod {
    /// The period already starts at `anchor`: this one was granted before.
    Granted,
    /// A paid period, from its start: a grant points the wallet's period
    /// end at the next anchor, so it ends at `anchor`.
    Paid(OffsetDateTime),
    /// No paid period before this one: no wallet yet, the calendar month
    /// of the wallet provisioning creates (Free's), or a period that ends
    /// off this anchor.
    First,
}

impl LastPeriod {
    /// From the wallet's `(period_start, period_end)`.
    fn of(period: Option<(OffsetDateTime, OffsetDateTime)>, anchor: OffsetDateTime) -> Self {
        let anchor = instant(anchor);
        match period {
            Some((start, _)) if start >= anchor => Self::Granted,
            Some((start, end)) if end == anchor => Self::Paid(start),
            _ => Self::First,
        }
    }
}

/// The shadow report for a grant at `anchor`, read before the wallet moves
/// to the new period: `None` when this period was granted before.
async fn shadow_report(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    size: GrantSize,
    anchor: OffsetDateTime,
) -> Result<Option<ShadowReport>, DbErr> {
    use workspace_credits::Column as W;
    let period: Option<(OffsetDateTime, OffsetDateTime)> = workspace_credits::Entity::find()
        .select_only()
        .columns([W::PeriodStart, W::PeriodEnd])
        .filter(W::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(tx)
        .await?;
    let used = match LastPeriod::of(period, anchor) {
        LastPeriod::Granted => return Ok(None),
        LastPeriod::Paid(since) => Some(used_since(tx, workspace_id, since).await?),
        LastPeriod::First => None,
    };
    Ok(Some(ShadowReport { size, used }))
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
    let shadow = match rules {
        WalletRules::Shadow => shadow_report(tx, workspace_id, size, anchor).await?,
        WalletRules::Live => None,
    };
    if let Some(report) = shadow {
        report.log(workspace_id, anchor);
    }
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
        metadata(shadow.map(ShadowReport::json)),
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
/// what is left of the period (ADR BILL-018), once per change. Under shadow
/// rules they are only logged. The tokens granted.
pub(crate) async fn grant_for_change(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    from: GrantSize,
    to: GrantSize,
    period: (OffsetDateTime, OffsetDateTime),
    now: OffsetDateTime,
) -> Result<i64, DbErr> {
    let (start, end) = period;
    let tokens = prorate(to.live() - from.live(), start, end, now);
    if tokens <= 0 {
        return Ok(0);
    }
    if wallet_rules() != WalletRules::Live {
        tracing::info!(
            workspace = workspace_id,
            period_start = %iso(start),
            from = from.live(),
            to = to.live(),
            seats = to.seats,
            would_grant = tokens,
            "billing: wallet rules shadow change"
        );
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
    fn a_shadow_report_holds_the_live_grant_when_the_flat_grant_is_zero() {
        // Business on the EU rows: no flat credits, 500 per seat, 5 seats.
        let business = size(0, Some(500), 5);
        let report = ShadowReport {
            size: business,
            used: Some(1_000),
        };
        assert_eq!(business.tokens(WalletRules::Shadow), 0);
        assert_eq!(report.would_expire(), 1_500);
        let json = report.json();
        assert_eq!(json["rules"], "shadow");
        assert_eq!(json["liveGrant"], 2_500);
        assert_eq!(json["flatGrant"], 0);
        assert_eq!(json["usedLastPeriod"], 1_000);
        assert_eq!(json["wouldExpire"], 1_500);
    }

    #[test]
    fn a_shadow_report_expires_nothing_used_up_or_on_a_new_wallet() {
        let starter = size(0, Some(200), 2);
        let used_up = ShadowReport {
            size: starter,
            used: Some(900),
        };
        assert_eq!(used_up.would_expire(), 0);
        let new_wallet = ShadowReport {
            size: starter,
            used: None,
        };
        assert_eq!(new_wallet.would_expire(), 0);
        assert_eq!(new_wallet.json()["usedLastPeriod"], Value::Null);
    }

    #[test]
    fn only_a_paid_period_ending_at_the_anchor_has_tokens_to_expire() {
        use time::macros::datetime;
        let anchor = datetime!(2026-12-10 14:03:22 UTC);
        // The wallet provisioning creates holds Free's calendar month: the
        // first paid grant has no paid tokens before it.
        let provisioned = (
            datetime!(2026-12-01 00:00 UTC),
            datetime!(2027-01-01 00:00 UTC),
        );
        assert_eq!(LastPeriod::of(Some(provisioned), anchor), LastPeriod::First);
        assert_eq!(LastPeriod::of(None, anchor), LastPeriod::First);
        // The last paid grant pointed the period's end at this anchor.
        let paid = (datetime!(2026-11-10 14:03:22 UTC), anchor);
        assert_eq!(
            LastPeriod::of(Some(paid), anchor),
            LastPeriod::Paid(datetime!(2026-11-10 14:03:22 UTC))
        );
        // This anchor was granted already.
        let granted = (anchor, datetime!(2027-01-10 14:03:22 UTC));
        assert_eq!(LastPeriod::of(Some(granted), anchor), LastPeriod::Granted);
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
