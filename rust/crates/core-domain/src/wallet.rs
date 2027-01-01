//! The wallet's two kinds of tokens (ADR BILL-018) and the rules that run
//! on them (BILL-019).
//!
//! `workspace_credits.current_balance` holds every token; `plan_tokens` is
//! the part of it the plan granted this period. The rest are bought tokens.
//!
//! - **Usage** spends plan tokens first, then bought ones.
//! - **A purchase** (a domain, a phone number, an inbox, any paid extra)
//!   spends bought tokens only.
//! - **Tokens added, or taken back other than by use** (a top-up, a refund,
//!   a clawback, a correction) move the bought tokens. The plan tokens left
//!   stay within the balance.
//! - **At each grant** the plan tokens left from the last period expire (an
//!   `expiry` row), and the new period's grant becomes the plan tokens.
//!
//! The rules run as this install's `WALLET_RULES` says ([`WalletRules`]):
//! shadow until the customer notice, then live.

use std::sync::LazyLock;

use sea_orm::sea_query::{Expr, Func, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, PaginatorTrait,
    QueryFilter, QuerySelect,
};
use serde_json::{Value, json};
use time::{Month, OffsetDateTime};
use weldsuite_db::{OrmConn, PgPool, orm_error};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{credit_transactions, user_workspaces, workspace_credits};

use crate::plan_catalogue::{load_plan_allowances, pooled_seats};

use workspace_credits::Column as W;

/// What a bought token costs before VAT, in cents: €0.01, the same for
/// everyone and any amount (ADR BILL-016).
pub const TOKEN_CENTS: i64 = 1;

/// The fewest tokens a top-up buys: €10 (ADR BILL-016).
pub const MIN_TOP_UP: i64 = 1_000;

/// The most tokens one top-up buys: €10,000 before VAT. A larger purchase
/// is several top-ups.
pub const MAX_TOP_UP: i64 = 1_000_000;

/// How the wallet rules of ADR BILL-018 run on this install
/// (`WALLET_RULES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum WalletRules {
    /// The default until the customer notice. A paid plan's grant stays its
    /// flat `monthly_credits`, nothing expires, and an unpaid plan gets no
    /// monthly tokens. Each grant records in its metadata what the live
    /// rules would have granted and expired.
    #[default]
    Shadow,
    /// Included tokens per billed seat, prorated for seats added in a
    /// period. The plan tokens left expire at the next grant, and an unpaid
    /// plan gets its tokens each calendar month, on the wallet's first use
    /// in it.
    Live,
}

impl WalletRules {
    /// `WALLET_RULES`: `shadow` (or unset) or `live`.
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.map(str::trim) {
            None | Some("" | "shadow") => Ok(Self::Shadow),
            Some("live") => Ok(Self::Live),
            Some(other) => Err(format!(
                "WALLET_RULES must be shadow or live, got {other:?}"
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Shadow => "shadow",
            Self::Live => "live",
        }
    }
}

static WALLET_RULES: LazyLock<WalletRules> = LazyLock::new(|| {
    WalletRules::parse(std::env::var("WALLET_RULES").ok().as_deref()).unwrap_or_else(|error| {
        tracing::error!(%error, "[wallet] WALLET_RULES unreadable; running shadow");
        WalletRules::Shadow
    })
});

/// This install's wallet rules.
pub fn wallet_rules() -> WalletRules {
    *WALLET_RULES
}

/// Which tokens a spend may use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Funding {
    /// Usage: plan tokens first, then bought ones.
    PlanFirst,
    /// A purchase: bought tokens only.
    BoughtOnly,
}

/// One change of a wallet's balance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BalanceChange {
    /// Take `amount` (above 0), only while the tokens `funding` allows
    /// cover it.
    Spend { amount: i32, funding: Funding },
    /// Add `delta` tokens, or take them back when negative, without a guard:
    /// the bought tokens move, and the plan tokens left stay within the
    /// balance.
    Adjust(i32),
}

impl BalanceChange {
    /// What it adds to `current_balance`.
    pub fn delta(self) -> i32 {
        match self {
            Self::Spend { amount, .. } => -amount,
            Self::Adjust(delta) => delta,
        }
    }

    /// The new `current_balance`: an expression over the row before it.
    pub fn balance_expr(self) -> Expr {
        use sea_orm::ExprTrait as _;

        Expr::col(W::CurrentBalance).add(self.delta())
    }

    /// The new `plan_tokens`: an expression over the row before it.
    pub fn plan_tokens_expr(self) -> Expr {
        use sea_orm::ExprTrait as _;

        match self {
            Self::Spend {
                amount,
                funding: Funding::PlanFirst,
            } => Func::greatest([Expr::col(W::PlanTokens).sub(amount), Expr::val(0)]).into(),
            Self::Spend {
                funding: Funding::BoughtOnly,
                ..
            } => Expr::col(W::PlanTokens),
            Self::Adjust(delta) => Func::least([
                Expr::col(W::PlanTokens),
                Func::greatest([Expr::col(W::CurrentBalance).add(delta), Expr::val(0)]).into(),
            ])
            .into(),
        }
    }

    /// The condition the row must meet, if any: a spend needs the tokens
    /// its funding allows.
    pub fn guard(self) -> Option<Expr> {
        use sea_orm::ExprTrait as _;

        match self {
            Self::Spend {
                amount,
                funding: Funding::PlanFirst,
            } => Some(Expr::col(W::CurrentBalance).gte(amount)),
            Self::Spend {
                amount,
                funding: Funding::BoughtOnly,
            } => Some(
                Expr::col(W::CurrentBalance)
                    .sub(Expr::col(W::PlanTokens))
                    .gte(amount),
            ),
            Self::Adjust(_) => None,
        }
    }

    /// What the update does, in Rust: `(balance, plan tokens)` after the
    /// change, or `None` when the guard refuses it.
    pub fn apply(self, balance: i64, plan_tokens: i64) -> Option<(i64, i64)> {
        match self {
            Self::Spend { amount, funding } => {
                let amount = i64::from(amount);
                let covered = match funding {
                    Funding::PlanFirst => balance,
                    Funding::BoughtOnly => balance - plan_tokens,
                };
                (covered >= amount).then(|| match funding {
                    Funding::PlanFirst => (balance - amount, (plan_tokens - amount).max(0)),
                    Funding::BoughtOnly => (balance - amount, plan_tokens),
                })
            }
            Self::Adjust(delta) => {
                let after = balance + i64::from(delta);
                Some((after, plan_tokens.min(after.max(0))))
            }
        }
    }

    /// When this change uses the last plan token: a condition over the row
    /// before it. Only usage spends plan tokens.
    pub fn uses_last_plan_token(self) -> Option<Expr> {
        use sea_orm::ExprTrait as _;

        match self {
            Self::Spend {
                amount,
                funding: Funding::PlanFirst,
            } => Some(
                Expr::col(W::PlanTokens)
                    .gt(0)
                    .and(Expr::col(W::PlanTokens).lte(amount)),
            ),
            Self::Spend { .. } | Self::Adjust(_) => None,
        }
    }

    /// When this change empties the wallet: a condition over the row before
    /// it. Only a spend: tokens taken back (a clawback) tell nobody.
    pub fn empties_wallet(self) -> Option<Expr> {
        use sea_orm::ExprTrait as _;

        match self {
            Self::Spend { amount, .. } => Some(
                Expr::col(W::CurrentBalance)
                    .gt(0)
                    .and(Expr::col(W::CurrentBalance).lte(amount)),
            ),
            Self::Adjust(_) => None,
        }
    }
}

/// What a spend makes due to tell the billing owners (ADR BILL-018): the
/// plan's tokens used up for the period, or the wallet empty. The billing
/// renewals job tells them and clears it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AlertsDue {
    pub plan_tokens_used: bool,
    pub emptied: bool,
}

impl AlertsDue {
    /// From the wallet's `(balance, plan tokens)` before and after a spend.
    pub fn of(before: (i64, i64), after: (i64, i64)) -> Self {
        Self {
            plan_tokens_used: before.1 > 0 && after.1 <= 0,
            emptied: before.0 > 0 && after.0 <= 0,
        }
    }
}

/// An alert column stamped now, unless it is due already: an expression for
/// an update's `SET`.
pub fn due_now(column: W) -> Expr {
    Func::coalesce([Expr::col(column), Expr::current_timestamp()]).into()
}

/// [`due_now`] when `condition` (over the row before the update) holds;
/// otherwise the column as it was.
pub fn due_when(condition: Expr, column: W) -> Expr {
    Expr::case(condition, due_now(column))
        .finally(Expr::col(column))
        .into()
}

/// The first day of `now`'s month and of the next, at midnight UTC.
pub fn calendar_month(now: OffsetDateTime) -> (OffsetDateTime, OffsetDateTime) {
    let start = time::Date::from_calendar_date(now.year(), now.month(), 1)
        .unwrap_or(now.date())
        .midnight()
        .assume_utc();
    let (year, month) = if now.month() == Month::December {
        (now.year() + 1, Month::January)
    } else {
        (now.year(), now.month().next())
    };
    let end = time::Date::from_calendar_date(year, month, 1)
        .unwrap_or(now.date())
        .midnight()
        .assume_utc();
    (start, end)
}

/// `new Date()` to the millisecond, as the wallet's timestamps are written.
fn millis(at: OffsetDateTime) -> OffsetDateTime {
    at.replace_millisecond(at.millisecond()).unwrap_or(at)
}

/// A new, empty wallet. Under live rules its period has already ended, so
/// its first use grants an unpaid plan's tokens for the month; under
/// shadow rules it runs to the end of this month, as wallets always did.
pub fn new_wallet(
    workspace_id: &str,
    rules: WalletRules,
    now: OffsetDateTime,
) -> workspace_credits::ActiveModel {
    let (start, end) = calendar_month(now);
    let end = match rules {
        WalletRules::Shadow => end,
        WalletRules::Live => start,
    };
    workspace_credits::ActiveModel {
        id: Set(generate_id("wcr")),
        workspace_id: Set(workspace_id.to_owned()),
        current_balance: Set(0),
        plan_credits: Set(0),
        subscribed_credits: Set(0),
        monthly_allocation: Set(0),
        rolled_over_credits: Set(0),
        rollover_cap: Set(None),
        period_start: Set(start),
        period_end: Set(end),
        last_reset_at: Set(None),
        plan_tokens: Set(0),
        ..Default::default()
    }
}

/// Inserts [`new_wallet`] unless the workspace has one.
pub async fn ensure_wallet(
    db: &impl ConnectionTrait,
    workspace_id: &str,
    rules: WalletRules,
) -> Result<(), DbErr> {
    workspace_credits::Entity::insert(new_wallet(workspace_id, rules, OffsetDateTime::now_utc()))
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(db)
        .await?;
    Ok(())
}

/// A wallet row locked by the caller's transaction.
pub(crate) async fn lock(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<Option<workspace_credits::Model>, DbErr> {
    workspace_credits::Entity::find()
        .filter(W::WorkspaceId.eq(workspace_id))
        .lock_exclusive()
        .one(tx)
        .await
}

async fn key_taken(tx: &impl ConnectionTrait, key: &str) -> Result<bool, DbErr> {
    let taken: Option<String> = credit_transactions::Entity::find()
        .select_only()
        .column(credit_transactions::Column::Id)
        .filter(credit_transactions::Column::IdempotencyKey.eq(key))
        .into_tuple()
        .one(tx)
        .await?;
    Ok(taken.is_some())
}

/// One ledger row written inside the caller's transaction.
struct Row<'a> {
    workspace_id: &'a str,
    kind: &'a str,
    amount: i64,
    balance_after: i64,
    key: String,
    description: String,
    metadata: Value,
}

/// The new row's id.
async fn insert_row(tx: &impl ConnectionTrait, row: Row<'_>) -> Result<String, DbErr> {
    let int = |value: i64| {
        i32::try_from(value).map_err(|_| DbErr::Custom("integer out of range".to_owned()))
    };
    let id = generate_id("ctx");
    credit_transactions::Entity::insert(credit_transactions::ActiveModel {
        id: Set(id.clone()),
        workspace_id: Set(row.workspace_id.to_owned()),
        type_: Set(row.kind.to_owned()),
        amount: Set(int(row.amount)?),
        balance_after: Set(int(row.balance_after)?),
        idempotency_key: Set(Some(row.key)),
        description: Set(Some(row.description)),
        metadata: Set(Some(row.metadata)),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(credit_transactions::Column::IdempotencyKey)
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(tx)
    .await?;
    Ok(id)
}

/// Sets a locked wallet's balance and plan tokens.
async fn set_tokens(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    balance: i64,
    plan_tokens: i64,
) -> Result<(), DbErr> {
    let int =
        |value: i64| i32::try_from(value).unwrap_or(if value < 0 { i32::MIN } else { i32::MAX });
    workspace_credits::Entity::update_many()
        .col_expr(W::CurrentBalance, Expr::value(int(balance)))
        .col_expr(W::PlanTokens, Expr::value(int(plan_tokens.max(0))))
        .col_expr(W::UpdatedAt, Expr::value(millis(OffsetDateTime::now_utc())))
        .filter(W::WorkspaceId.eq(workspace_id))
        .exec(tx)
        .await?;
    Ok(())
}

/// What a renewal of the plan tokens did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Renewed {
    /// The plan tokens left from the last period that expired.
    pub expired: i64,
    /// The tokens granted for the new period.
    pub granted: i64,
}

/// The plan tokens left after a period, and what expiring them takes:
/// never more than the balance holds.
pub fn expiring(balance: i64, plan_tokens: i64) -> i64 {
    plan_tokens.min(balance.max(0)).max(0)
}

/// A new period's plan tokens.
#[derive(Debug, Clone)]
pub struct PlanGrant<'a> {
    pub workspace_id: &'a str,
    /// The tokens granted (0 grants nothing, but still expires).
    pub tokens: i64,
    /// The grant's ledger key; also checked first, so a renewal runs once.
    pub grant_key: String,
    /// The expiry's ledger key.
    pub expiry_key: String,
    pub description: String,
    pub metadata: Value,
}

/// Expires the plan tokens left and grants the new period's, on the
/// caller's transaction. Nothing happens when the grant's key is taken: it
/// is checked once the wallet row is locked, so a renewal running at the
/// same time sees the other's grant.
pub async fn renew_plan_tokens(
    tx: &impl ConnectionTrait,
    grant: PlanGrant<'_>,
) -> Result<Renewed, DbErr> {
    let Some(wallet) = lock(tx, grant.workspace_id).await? else {
        return Err(DbErr::RecordNotFound("workspace_credits".to_owned()));
    };
    if key_taken(tx, &grant.grant_key).await? {
        return Ok(Renewed::default());
    }
    let mut balance = i64::from(wallet.current_balance);
    let expired = expiring(balance, i64::from(wallet.plan_tokens));
    if expired > 0 {
        balance -= expired;
        set_tokens(tx, grant.workspace_id, balance, 0).await?;
        insert_row(
            tx,
            Row {
                workspace_id: grant.workspace_id,
                kind: "expiry",
                amount: -expired,
                balance_after: balance,
                key: grant.expiry_key.clone(),
                description: format!("Plan tokens expired: -{expired}"),
                metadata: json!({ "reason": "period_end", "planTokens": expired }),
            },
        )
        .await?;
    } else if wallet.plan_tokens != 0 {
        set_tokens(tx, grant.workspace_id, balance, 0).await?;
    }
    let tokens = grant.tokens.max(0);
    if tokens > 0 {
        let after = balance + tokens;
        set_tokens(tx, grant.workspace_id, after, tokens.min(after.max(0))).await?;
        insert_row(
            tx,
            Row {
                workspace_id: grant.workspace_id,
                kind: "monthly_allocation",
                amount: tokens,
                balance_after: after,
                key: grant.grant_key,
                description: grant.description,
                metadata: grant.metadata,
            },
        )
        .await?;
    }
    Ok(Renewed {
        expired,
        granted: tokens,
    })
}

/// Adds `tokens` to this period's plan tokens (seats added in a period,
/// prorated), on the caller's transaction, once per `key`. The tokens
/// granted.
pub async fn add_plan_tokens(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    tokens: i64,
    key: String,
    description: String,
    metadata: Value,
) -> Result<i64, DbErr> {
    if tokens <= 0 {
        return Ok(0);
    }
    ensure_wallet(tx, workspace_id, wallet_rules()).await?;
    let Some(wallet) = lock(tx, workspace_id).await? else {
        return Ok(0);
    };
    if key_taken(tx, &key).await? {
        return Ok(0);
    }
    let after = i64::from(wallet.current_balance) + tokens;
    let plan_tokens = (i64::from(wallet.plan_tokens) + tokens).min(after.max(0));
    set_tokens(tx, workspace_id, after, plan_tokens).await?;
    insert_row(
        tx,
        Row {
            workspace_id,
            kind: "monthly_allocation",
            amount: tokens,
            balance_after: after,
            key,
            description,
            metadata,
        },
    )
    .await?;
    Ok(tokens)
}

/// Adds `tokens` somebody paid for to the bought tokens, on the caller's
/// transaction, once per `key`. The ledger row's id; `None` when the key was
/// used before.
pub async fn add_bought_tokens(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    tokens: i32,
    key: String,
    description: String,
    metadata: Value,
) -> Result<Option<String>, DbErr> {
    ensure_wallet(tx, workspace_id, wallet_rules()).await?;
    let Some(wallet) = lock(tx, workspace_id).await? else {
        return Ok(None);
    };
    if key_taken(tx, &key).await? {
        return Ok(None);
    }
    let after = i64::from(wallet.current_balance) + i64::from(tokens);
    set_tokens(tx, workspace_id, after, i64::from(wallet.plan_tokens)).await?;
    let row = Row {
        workspace_id,
        kind: "purchase",
        amount: i64::from(tokens),
        balance_after: after,
        key,
        description,
        metadata,
    };
    insert_row(tx, row).await.map(Some)
}

/// Expires the plan tokens left now (a plan that ended), on the caller's
/// transaction, once per `key`. The tokens expired.
pub async fn expire_plan_tokens(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    key: String,
    reason: &str,
) -> Result<i64, DbErr> {
    let Some(wallet) = lock(tx, workspace_id).await? else {
        return Ok(0);
    };
    if key_taken(tx, &key).await? {
        return Ok(0);
    }
    let balance = i64::from(wallet.current_balance);
    let expired = expiring(balance, i64::from(wallet.plan_tokens));
    set_tokens(tx, workspace_id, balance - expired, 0).await?;
    if expired > 0 {
        insert_row(
            tx,
            Row {
                workspace_id,
                kind: "expiry",
                amount: -expired,
                balance_after: balance - expired,
                key,
                description: format!("Plan tokens expired: -{expired}"),
                metadata: json!({ "reason": reason, "planTokens": expired }),
            },
        )
        .await?;
    }
    Ok(expired)
}

/// Active members of a workspace (`user_workspaces`).
pub(crate) async fn active_members(
    db: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<i64, DbErr> {
    let count = user_workspaces::Entity::find()
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .count(db)
        .await?;
    Ok(i64::try_from(count).unwrap_or(i64::MAX))
}

/// Whether a wallet's period is over, so an unpaid plan's next month is due.
pub fn month_due(period_end: OffsetDateTime, now: OffsetDateTime) -> bool {
    period_end <= now
}

/// Under live rules, an unpaid plan's tokens for this calendar month
/// (ADR BILL-018): the included tokens per member, the plan tokens left
/// from last month expired first. Runs when the wallet's period is over,
/// once per month (the row is locked and checked again), so no job iterates
/// workspaces. A paid plan's tokens come with its renewal instead.
pub async fn grant_unpaid_month(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<Renewed, DbErr> {
    let (plan, allowances) = load_plan_allowances(master, workspace_id).await?;
    if plan.paid {
        return Ok(Renewed::default());
    }
    let mut tx = master.begin().await.map_err(orm_error)?;
    let renewed = {
        let conn = OrmConn::new(&mut tx);
        let Some(wallet) = lock(&conn, workspace_id).await? else {
            return Ok(Renewed::default());
        };
        if !month_due(wallet.period_end, now) {
            return Ok(Renewed::default());
        }
        let (start, end) = calendar_month(now);
        let members = active_members(&conn, workspace_id).await?;
        let seats = pooled_seats(false, 0, plan.pooled_members(members));
        let tokens = allowances.included_tokens_per_seat.max(0) * seats;
        let month = iso_timestamp(start);
        let renewed = renew_plan_tokens(
            &conn,
            PlanGrant {
                workspace_id,
                tokens,
                grant_key: format!("plan_grant:{workspace_id}:{month}"),
                expiry_key: format!("plan_expiry:{workspace_id}:{month}"),
                description: format!("Monthly plan tokens: +{tokens}"),
                metadata: json!({
                    "reason": "calendar_month",
                    "plan": plan.slug,
                    "includedTokensPerSeat": allowances.included_tokens_per_seat,
                    "seats": seats,
                    "periodStart": month,
                    "periodEnd": iso_timestamp(end),
                }),
            },
        )
        .await?;
        let allocation = i32::try_from(tokens).unwrap_or(i32::MAX);
        workspace_credits::Entity::update_many()
            .col_expr(W::PlanCredits, Expr::value(allocation))
            .col_expr(W::MonthlyAllocation, Expr::value(allocation))
            .col_expr(W::PeriodStart, Expr::value(start))
            .col_expr(W::PeriodEnd, Expr::value(end))
            .col_expr(W::LastResetAt, Expr::value(millis(now)))
            .filter(W::WorkspaceId.eq(workspace_id))
            .exec(&conn)
            .await?;
        renewed
    };
    tx.commit().await.map_err(orm_error)?;
    Ok(renewed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn spend(amount: i32, funding: Funding) -> BalanceChange {
        BalanceChange::Spend { amount, funding }
    }

    #[test]
    fn a_spend_that_uses_the_last_plan_token_or_empties_the_wallet_tells_the_owners() {
        // 150 tokens, 100 of them the plan's: 120 of usage uses the last plan token.
        let before = (150, 100);
        let after = spend(120, Funding::PlanFirst)
            .apply(150, 100)
            .expect("covered");
        assert_eq!(
            AlertsDue::of(before, after),
            AlertsDue {
                plan_tokens_used: true,
                emptied: false
            }
        );
        // All of it: both.
        let after = spend(150, Funding::PlanFirst)
            .apply(150, 100)
            .expect("covered");
        assert_eq!(
            AlertsDue::of(before, after),
            AlertsDue {
                plan_tokens_used: true,
                emptied: true
            }
        );
        // A purchase leaves the plan tokens, and empties only the bought ones.
        let after = spend(50, Funding::BoughtOnly)
            .apply(150, 100)
            .expect("covered");
        assert_eq!(AlertsDue::of(before, after), AlertsDue::default());
        // Nothing left to use up: no alert again.
        assert_eq!(AlertsDue::of((0, 0), (0, 0)), AlertsDue::default());
        // Only spends carry the SQL conditions; a clawback tells nobody.
        assert!(
            spend(1, Funding::PlanFirst)
                .uses_last_plan_token()
                .is_some()
        );
        assert!(
            spend(1, Funding::BoughtOnly)
                .uses_last_plan_token()
                .is_none()
        );
        assert!(spend(1, Funding::BoughtOnly).empties_wallet().is_some());
        assert!(BalanceChange::Adjust(-10).empties_wallet().is_none());
        assert!(BalanceChange::Adjust(-10).uses_last_plan_token().is_none());
    }

    #[test]
    fn the_setting_reads_shadow_or_live() {
        assert_eq!(WalletRules::parse(None), Ok(WalletRules::Shadow));
        assert_eq!(WalletRules::parse(Some("")), Ok(WalletRules::Shadow));
        assert_eq!(WalletRules::parse(Some("shadow")), Ok(WalletRules::Shadow));
        assert_eq!(WalletRules::parse(Some(" live ")), Ok(WalletRules::Live));
        assert!(WalletRules::parse(Some("on")).is_err());
    }

    #[test]
    fn usage_spends_plan_tokens_first() {
        // 150 tokens, 100 of them the plan's.
        assert_eq!(
            spend(60, Funding::PlanFirst).apply(150, 100),
            Some((90, 40))
        );
        assert_eq!(
            spend(120, Funding::PlanFirst).apply(150, 100),
            Some((30, 0))
        );
        assert_eq!(spend(150, Funding::PlanFirst).apply(150, 100), Some((0, 0)));
        assert_eq!(spend(151, Funding::PlanFirst).apply(150, 100), None);
    }

    #[test]
    fn a_purchase_spends_bought_tokens_only() {
        assert_eq!(
            spend(50, Funding::BoughtOnly).apply(150, 100),
            Some((100, 100))
        );
        assert_eq!(spend(51, Funding::BoughtOnly).apply(150, 100), None);
        assert_eq!(spend(1, Funding::BoughtOnly).apply(100, 100), None);
    }

    #[test]
    fn an_adjustment_moves_bought_tokens_and_keeps_plan_tokens_within_the_balance() {
        // A top-up adds bought tokens.
        assert_eq!(BalanceChange::Adjust(500).apply(150, 100), Some((650, 100)));
        // A clawback takes bought tokens first, then plan tokens.
        assert_eq!(BalanceChange::Adjust(-30).apply(150, 100), Some((120, 100)));
        assert_eq!(BalanceChange::Adjust(-80).apply(150, 100), Some((70, 70)));
        assert_eq!(BalanceChange::Adjust(-200).apply(150, 100), Some((-50, 0)));
    }

    #[test]
    fn expiry_takes_the_plan_tokens_left_within_the_balance() {
        assert_eq!(expiring(150, 100), 100);
        assert_eq!(expiring(40, 100), 40);
        assert_eq!(expiring(-10, 100), 0);
        assert_eq!(expiring(150, 0), 0);
    }

    #[test]
    fn a_live_wallet_starts_due_and_a_shadow_one_runs_the_month() {
        let now = time::Date::from_calendar_date(2026, Month::December, 14)
            .expect("date")
            .midnight()
            .assume_utc();
        let live = new_wallet("ws_1", WalletRules::Live, now);
        assert!(month_due(live.period_end.clone().unwrap(), now));
        let shadow = new_wallet("ws_1", WalletRules::Shadow, now);
        assert!(!month_due(shadow.period_end.clone().unwrap(), now));
        assert_eq!(
            iso_timestamp(shadow.period_end.unwrap()),
            "2027-01-01T00:00:00.000Z"
        );
    }
}
