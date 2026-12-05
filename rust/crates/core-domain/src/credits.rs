//! The prepaid credits wallet (`@weldsuite/credits`): the master database's
//! `workspace_credits` row and its `credit_transactions` ledger, scoped by
//! `workspaces.id`. Social publishing, calls, meetings, WeldMerge and AI
//! (`weldsuite-ai`'s billing) meter against it; the writes moved here from
//! `weldsuite-social-domain`, which still re-exports them.
//!
//! Without an interactive transaction (neon-http has none) the TypeScript
//! code orders its statements so the ledger stays right: dedupe on the
//! idempotency key, a conditional balance change, then the ledger insert,
//! compensating the balance when a concurrent call won the key. The same
//! statements run here.
//!
//! The balance holds plan tokens and bought tokens (ADR BILL-018,
//! [`crate::wallet`]): usage spends plan tokens first, a purchase bought
//! tokens only. The wallet never goes below zero (BILL-019): usage that
//! already happened takes what the wallet holds and the rest is written off
//! ([`charge_up_to`]). AI is metered in thousandths of a token through an
//! accrual on the wallet (ADR AI-013, [`charge_millitokens`]).

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, DbErr,
    EntityTrait, QueryFilter, QuerySelect, RuntimeErr, TryInsertResult,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{credit_transactions, workspace_credits, workspaces};

use crate::wallet::{
    self, AlertsDue, BalanceChange, Funding, WalletRules, due_now, due_when, ensure_wallet,
    grant_unpaid_month, month_due, wallet_rules,
};

use workspace_credits::Column as W;

/// Why a credits call failed.
#[derive(Debug)]
pub enum CreditsError {
    /// The arguments were refused (`[credits] amount must be …`).
    Invalid(String),
    Database(DbErr),
}

impl std::fmt::Display for CreditsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(message) => f.write_str(message),
            // The statement's own error, as sqlx wrote it.
            Self::Database(
                DbErr::Conn(RuntimeErr::SqlxError(error))
                | DbErr::Exec(RuntimeErr::SqlxError(error))
                | DbErr::Query(RuntimeErr::SqlxError(error)),
            ) => error.fmt(f),
            Self::Database(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for CreditsError {}

impl From<DbErr> for CreditsError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

/// `resolveInternalWorkspaceId`: `workspaces.id` from either id of a
/// workspace (its own or its Clerk org id).
pub async fn resolve_internal_workspace_id(
    master: &PgPool,
    reference: &str,
) -> Result<Option<String>, DbErr> {
    workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .into_tuple()
        .one(&orm(master))
        .await
}

async fn find_by_idempotency_key(
    db: &DatabaseConnection,
    key: &str,
) -> Result<Option<(String, i32)>, DbErr> {
    credit_transactions::Entity::find()
        .select_only()
        .columns([
            credit_transactions::Column::Id,
            credit_transactions::Column::BalanceAfter,
        ])
        .filter(credit_transactions::Column::IdempotencyKey.eq(key))
        .into_tuple()
        .one(db)
        .await
}

/// `$n::int` of an amount: Postgres refuses one outside `integer`'s range.
fn int(amount: i64) -> Result<i32, DbErr> {
    i32::try_from(amount).map_err(|_| DbErr::Custom("integer out of range".to_owned()))
}

/// `new Date()` as the TypeScript writes it to a `timestamptz` column: to
/// the millisecond.
fn now() -> OffsetDateTime {
    let now = OffsetDateTime::now_utc();
    now.replace_millisecond(now.millisecond()).unwrap_or(now)
}

/// The wallet's `(balance, plan tokens, period end)`.
async fn wallet_state(
    db: &DatabaseConnection,
    workspace_id: &str,
) -> Result<Option<(i32, i32, OffsetDateTime)>, DbErr> {
    workspace_credits::Entity::find()
        .select_only()
        .columns([W::CurrentBalance, W::PlanTokens, W::PeriodEnd])
        .filter(W::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(db)
        .await
}

/// A wallet's tokens (ADR BILL-018).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Tokens {
    /// Every token: `current_balance`.
    pub balance: i64,
    /// The plan tokens left this period, part of the balance.
    pub plan_tokens: i64,
}

impl Tokens {
    /// The bought tokens: the balance less the plan tokens, what a purchase
    /// may spend.
    pub fn bought(self) -> i64 {
        self.balance - self.plan_tokens
    }
}

/// `getOrCreateWorkspaceCredits`: the wallet's tokens, creating the row on
/// first use. Under live rules an unpaid plan's tokens for the month are
/// granted first, once its period is over ([`grant_unpaid_month`]).
pub async fn open_wallet(master: &PgPool, workspace_id: &str) -> Result<Tokens, DbErr> {
    let db = orm(master);
    let rules = wallet_rules();
    let mut state = wallet_state(&db, workspace_id).await?;
    if state.is_none() {
        ensure_wallet(&db, workspace_id, rules).await?;
        state = wallet_state(&db, workspace_id).await?;
    }
    let now = OffsetDateTime::now_utc();
    if rules == WalletRules::Live
        && let Some((_, _, period_end)) = state
        && month_due(period_end, now)
    {
        // A grant that fails leaves the wallet as it was; the next use tries
        // again.
        if let Err(error) = grant_unpaid_month(master, workspace_id, now).await {
            tracing::warn!(%error, workspace = workspace_id, "[credits] the month's plan tokens weren't granted");
        }
        state = wallet_state(&db, workspace_id).await?;
    }
    Ok(
        state.map_or_else(Tokens::default, |(balance, plan_tokens, _)| Tokens {
            balance: i64::from(balance),
            plan_tokens: i64::from(plan_tokens),
        }),
    )
}

/// One ledger change.
#[derive(Debug, Clone)]
pub struct LedgerEntry<'a> {
    pub workspace_id: &'a str,
    pub amount: i64,
    pub service_type: Option<&'a str>,
    pub idempotency_key: Option<String>,
    pub reference_id: Option<&'a str>,
    pub reference_type: Option<&'a str>,
    pub description: Option<String>,
    pub metadata: Option<Value>,
}

/// What a consumption did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Consumed {
    Ok { transaction_id: String },
    Insufficient { current_balance: i64, required: i64 },
}

/// What [`check_credits`] found (`CheckCreditsResult`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CreditCheck {
    pub available: bool,
    pub current_balance: i64,
    pub required: i64,
    /// `required - current_balance` when not available, else 0.
    pub shortfall: i64,
}

impl CreditCheck {
    /// The verdict for a wallet holding `current_balance` asked for `required`.
    pub fn of(current_balance: i64, required: i64) -> Self {
        let available = current_balance >= required;
        Self {
            available,
            current_balance,
            required,
            shortfall: if available {
                0
            } else {
                required - current_balance
            },
        }
    }
}

/// The type of a [`grant_credits`] ledger row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrantKind {
    /// Credits given back for a consumption that didn't happen.
    Refund,
    /// A correction; the only kind that may be negative. A negative one may
    /// take the balance below zero, so usage never books one: it uses
    /// [`charge_up_to`] (ADR BILL-019).
    Adjustment,
    /// Credits given for free (onboarding, support).
    Bonus,
}

impl GrantKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Refund => "refund",
            Self::Adjustment => "adjustment",
            Self::Bonus => "bonus",
        }
    }
}

/// The ledger row; `None` when a concurrent call won the idempotency key.
async fn insert_transaction(
    db: &impl ConnectionTrait,
    entry: &LedgerEntry<'_>,
    kind: &str,
    amount: i64,
    balance_after: i32,
    description: &str,
    user_id: Option<&str>,
) -> Result<Option<String>, DbErr> {
    let inserted = credit_transactions::Entity::insert(credit_transactions::ActiveModel {
        id: Set(generate_id("ctx")),
        workspace_id: Set(entry.workspace_id.to_owned()),
        type_: Set(kind.to_owned()),
        amount: Set(int(amount)?),
        balance_after: Set(balance_after),
        service_type: Set(entry.service_type.map(str::to_owned)),
        reference_id: Set(entry.reference_id.map(str::to_owned)),
        reference_type: Set(entry.reference_type.map(str::to_owned)),
        idempotency_key: Set(entry.idempotency_key.clone()),
        description: Set(Some(description.to_owned())),
        metadata: Set(entry.metadata.clone()),
        user_id: Set(user_id.map(str::to_owned)),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(credit_transactions::Column::IdempotencyKey)
            .do_nothing()
            .to_owned(),
    )
    .try_insert()
    .exec(db)
    .await?;
    Ok(match inserted {
        TryInsertResult::Inserted(result) => Some(result.last_insert_id),
        TryInsertResult::Conflicted | TryInsertResult::Empty => None,
    })
}

/// One guarded statement, stamped now, so a concurrent spend can't
/// overdraw between the check and the change: the wallet's `(balance, plan
/// tokens)` after it, or `None` when no wallet matched or the guard refused.
async fn change_balance(
    db: &DatabaseConnection,
    workspace_id: &str,
    change: BalanceChange,
) -> Result<Option<(i32, i32)>, DbErr> {
    let mut condition = Condition::all().add(W::WorkspaceId.eq(workspace_id));
    if let Some(guard) = change.guard() {
        condition = condition.add(guard);
    }
    let mut update = workspace_credits::Entity::update_many()
        .col_expr(W::CurrentBalance, change.balance_expr())
        .col_expr(W::PlanTokens, change.plan_tokens_expr())
        .col_expr(W::UpdatedAt, Expr::value(now()));
    // The billing owners hear when usage takes the last plan token or the
    // last token (ADR BILL-018), from the billing renewals job.
    if let Some(used) = change.uses_last_plan_token() {
        update = update.col_expr(
            W::PlanTokensAlertDueAt,
            due_when(used, W::PlanTokensAlertDueAt),
        );
    }
    if let Some(emptied) = change.empties_wallet() {
        update = update.col_expr(W::EmptyAlertDueAt, due_when(emptied, W::EmptyAlertDueAt));
    }
    let updated = update.filter(condition).exec_with_returning(db).await?;
    Ok(updated
        .first()
        .map(|wallet| (wallet.current_balance, wallet.plan_tokens)))
}

/// Undo a balance change after losing the idempotency race. Tokens a lost
/// spend took come back as bought tokens.
async fn compensate(db: &DatabaseConnection, workspace_id: &str, delta: i64) -> Result<(), DbErr> {
    change_balance(db, workspace_id, BalanceChange::Adjust(int(delta)?)).await?;
    Ok(())
}

/// `checkCredits`: whether the wallet holds at least `amount`, creating the
/// empty wallet on first use.
pub async fn check_credits(
    master: &PgPool,
    workspace_id: &str,
    amount: i64,
) -> Result<CreditCheck, CreditsError> {
    if amount <= 0 {
        return Err(CreditsError::Invalid(format!(
            "[credits] amount must be a positive integer, got {amount}"
        )));
    }
    let tokens = open_wallet(master, workspace_id).await?;
    Ok(CreditCheck::of(tokens.balance, amount))
}

/// `consumeCredits`: take `amount` from the wallet unless that would
/// overdraw it, and record the consumption.
pub async fn consume_credits(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
) -> Result<Consumed, CreditsError> {
    consume_credits_by(master, entry, None).await
}

/// [`consume_credits`], recording the member who caused it (`userId`).
/// Usage: plan tokens first, then bought ones.
pub async fn consume_credits_by(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    user_id: Option<&str>,
) -> Result<Consumed, CreditsError> {
    spend(master, entry, user_id, Funding::PlanFirst).await
}

/// A purchase (a domain, a phone number, an inbox, any paid extra): take
/// `amount` from the bought tokens only, never the plan's (ADR BILL-018),
/// and record it. `Insufficient` reports the bought tokens.
pub async fn purchase_credits(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    user_id: Option<&str>,
) -> Result<Consumed, CreditsError> {
    spend(master, entry, user_id, Funding::BoughtOnly).await
}

async fn spend(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    user_id: Option<&str>,
    funding: Funding,
) -> Result<Consumed, CreditsError> {
    if entry.amount <= 0 {
        return Err(CreditsError::Invalid(format!(
            "[credits] amount must be a positive integer, got {}",
            entry.amount
        )));
    }
    let db = orm(master);
    if let Some(key) = &entry.idempotency_key
        && let Some((id, _)) = find_by_idempotency_key(&db, key).await?
    {
        return Ok(Consumed::Ok { transaction_id: id });
    }
    let tokens = open_wallet(master, entry.workspace_id).await?;
    // `current_balance - amount where current_balance >= amount` (or the
    // bought tokens, for a purchase).
    let amount = int(entry.amount)?;
    let updated = change_balance(
        &db,
        entry.workspace_id,
        BalanceChange::Spend { amount, funding },
    )
    .await?;
    let Some((new_balance, _)) = updated else {
        return Ok(Consumed::Insufficient {
            current_balance: match funding {
                Funding::PlanFirst => tokens.balance,
                Funding::BoughtOnly => tokens.bought(),
            },
            required: entry.amount,
        });
    };
    let description = entry
        .description
        .clone()
        .unwrap_or_else(|| format!("{} consumption", entry.service_type.unwrap_or("undefined")));
    let inserted = insert_transaction(
        &db,
        entry,
        "consumption",
        -entry.amount,
        new_balance,
        &description,
        user_id,
    )
    .await?;
    match (inserted, &entry.idempotency_key) {
        (Some(id), _) => Ok(Consumed::Ok { transaction_id: id }),
        (None, Some(key)) => {
            compensate(&db, entry.workspace_id, entry.amount).await?;
            let winner = find_by_idempotency_key(&db, key).await?;
            Ok(Consumed::Ok {
                transaction_id: winner.map(|(id, _)| id).unwrap_or_default(),
            })
        }
        (None, None) => Ok(Consumed::Ok {
            transaction_id: String::new(),
        }),
    }
}

/// `grantCredits`: add `amount` to the wallet as bought tokens (or, for
/// an [`GrantKind::Adjustment`], take it: bought tokens first, and the
/// balance may go below zero) and record it. The transaction id.
pub async fn grant_credits(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    kind: GrantKind,
    user_id: Option<&str>,
) -> Result<String, CreditsError> {
    if entry.amount == 0 {
        return Err(CreditsError::Invalid(format!(
            "[credits] grant amount must be a non-zero integer, got {}",
            entry.amount
        )));
    }
    if entry.amount < 0 && kind != GrantKind::Adjustment {
        return Err(CreditsError::Invalid(format!(
            "[credits] negative grants are only allowed for adjustments (got type={})",
            kind.as_str()
        )));
    }
    let db = orm(master);
    if let Some(key) = &entry.idempotency_key
        && let Some((id, _)) = find_by_idempotency_key(&db, key).await?
    {
        return Ok(id);
    }
    open_wallet(master, entry.workspace_id).await?;
    let updated = change_balance(
        &db,
        entry.workspace_id,
        BalanceChange::Adjust(int(entry.amount)?),
    )
    .await?;
    let Some((new_balance, _)) = updated else {
        return Err(CreditsError::Invalid(format!(
            "[credits] workspace_credits row missing for workspace {}",
            entry.workspace_id
        )));
    };
    let description = entry
        .description
        .clone()
        .unwrap_or_else(|| format!("{} of {} credits", kind.as_str(), entry.amount));
    let inserted = insert_transaction(
        &db,
        entry,
        kind.as_str(),
        entry.amount,
        new_balance,
        &description,
        user_id,
    )
    .await?;
    match (inserted, &entry.idempotency_key) {
        (Some(id), _) => Ok(id),
        (None, Some(key)) => {
            compensate(&db, entry.workspace_id, -entry.amount).await?;
            let winner = find_by_idempotency_key(&db, key).await?;
            Ok(winner.map(|(id, _)| id).unwrap_or_default())
        }
        (None, None) => Ok(String::new()),
    }
}

/// What [`charge_up_to`] did.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Charged {
    /// The ledger row (empty when a concurrent call won a key-less race).
    pub transaction_id: String,
    /// The tokens taken.
    pub taken: i64,
    /// The rest, written off.
    pub written_off: i64,
}

/// What a charge of `amount` takes from a wallet holding `balance`: all of
/// it, or what the wallet holds, never below zero.
pub fn affordable(amount: i64, balance: i64) -> i64 {
    amount.min(balance.max(0)).max(0)
}

/// The ledger row of `key`: `(id, amount, metadata)`.
async fn find_row(
    db: &impl ConnectionTrait,
    key: &str,
) -> Result<Option<(String, i32, Option<Value>)>, DbErr> {
    credit_transactions::Entity::find()
        .select_only()
        .columns([
            credit_transactions::Column::Id,
            credit_transactions::Column::Amount,
            credit_transactions::Column::Metadata,
        ])
        .filter(credit_transactions::Column::IdempotencyKey.eq(key))
        .into_tuple()
        .one(db)
        .await
}

fn charged_of((id, amount, metadata): (String, i32, Option<Value>)) -> Charged {
    Charged {
        transaction_id: id,
        taken: -i64::from(amount.min(0)),
        written_off: metadata
            .as_ref()
            .and_then(|meta| meta.get("writtenOff"))
            .and_then(Value::as_i64)
            .unwrap_or(0),
    }
}

/// Usage that already happened (a finished call, an AI answer, labels
/// made): take `amount`, plan tokens first, or as much of it as the wallet
/// holds, and write the rest off (ADR BILL-019: the wallet never goes below
/// zero and nothing is charged afterwards). One ledger row: a
/// `consumption` of what was taken, or a `write_off` of 0 when the wallet
/// was empty; `requested` and `writtenOff` go into its metadata when short.
pub async fn charge_up_to(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    user_id: Option<&str>,
) -> Result<Charged, CreditsError> {
    if entry.amount <= 0 {
        return Err(CreditsError::Invalid(format!(
            "[credits] amount must be a positive integer, got {}",
            entry.amount
        )));
    }
    let db = orm(master);
    if let Some(key) = &entry.idempotency_key
        && let Some(row) = find_row(&db, key).await?
    {
        return Ok(charged_of(row));
    }
    let mut tokens = open_wallet(master, entry.workspace_id).await?;
    // A concurrent spend can move the balance between the read and the
    // guarded change: read again and retry, then write it all off.
    let mut charge = None;
    for _ in 0..3 {
        let take = affordable(entry.amount, tokens.balance);
        if take == 0 {
            break;
        }
        let spend = BalanceChange::Spend {
            amount: int(take)?,
            funding: Funding::PlanFirst,
        };
        if let Some((balance, _)) = change_balance(&db, entry.workspace_id, spend).await? {
            charge = Some((take, balance));
            break;
        }
        tokens = open_wallet(master, entry.workspace_id).await?;
    }
    let (taken, balance_after) = charge.unwrap_or((0, int(tokens.balance)?));
    let written_off = entry.amount - taken;
    let mut metadata = entry.metadata.clone().unwrap_or_else(|| json!({}));
    if written_off > 0
        && let Some(fields) = metadata.as_object_mut()
    {
        fields.insert("requested".to_owned(), json!(entry.amount));
        fields.insert("writtenOff".to_owned(), json!(written_off));
    }
    let row = LedgerEntry {
        metadata: Some(metadata),
        ..entry.clone()
    };
    let description = entry
        .description
        .clone()
        .unwrap_or_else(|| format!("{} consumption", entry.service_type.unwrap_or("undefined")));
    let description = if written_off > 0 {
        format!("{description} ({written_off} written off)")
    } else {
        description
    };
    let kind = if taken > 0 {
        "consumption"
    } else {
        "write_off"
    };
    let inserted = insert_transaction(
        &db,
        &row,
        kind,
        -taken,
        balance_after,
        &description,
        user_id,
    )
    .await?;
    match (inserted, &entry.idempotency_key) {
        (Some(id), _) => Ok(Charged {
            transaction_id: id,
            taken,
            written_off,
        }),
        (None, Some(key)) => {
            if taken > 0 {
                compensate(&db, entry.workspace_id, taken).await?;
            }
            Ok(find_row(&db, key).await?.map_or_else(
                || Charged {
                    transaction_id: String::new(),
                    taken: 0,
                    written_off: 0,
                },
                charged_of,
            ))
        }
        (None, None) => Ok(Charged {
            transaction_id: String::new(),
            taken,
            written_off,
        }),
    }
}

/// What a ledger key charged, if a row has it: what a refund of that
/// charge may give back, since [`charge_up_to`] can take less than it was
/// asked for, and what a replay of work that already ran was charged.
pub async fn charged_for_key(master: &PgPool, key: &str) -> Result<Option<Charged>, DbErr> {
    Ok(find_row(&orm(master), key).await?.map(charged_of))
}

/// Thousandths of a token in a token (ADR AI-013).
pub const MILLITOKENS_PER_TOKEN: i64 = 1_000;

/// An accrual of `accrued` millitokens and a cost of `millitokens`: the
/// whole tokens that come due, and the millitokens left (under one token).
pub fn accrue(accrued: i64, millitokens: i64) -> (i64, i64) {
    let total = accrued.max(0) + millitokens.max(0);
    (total / MILLITOKENS_PER_TOKEN, total % MILLITOKENS_PER_TOKEN)
}

/// AI usage, in thousandths of a token (ADR AI-013): `entry.amount`
/// millitokens join the wallet's accrual, and the whole tokens the accrual
/// passes are charged, plan tokens first, up to what the wallet holds (the
/// rest is written off, BILL-019). One transaction on the locked wallet row.
///
/// A ledger row is written only when whole tokens come due: a
/// `consumption`, or a `write_off` of 0 when the wallet was empty, with the
/// call's millitokens in its metadata. A key a ledger row already has
/// changes nothing; a call that brought no whole token leaves no row, so its
/// caller guards a replay of it (`weldsuite-ai` checks its own ops ledger).
pub async fn charge_millitokens(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
    user_id: Option<&str>,
) -> Result<Charged, CreditsError> {
    if entry.amount <= 0 {
        return Err(CreditsError::Invalid(format!(
            "[credits] millitokens must be a positive integer, got {}",
            entry.amount
        )));
    }
    if let Some(key) = &entry.idempotency_key
        && let Some(row) = find_row(&orm(master), key).await?
    {
        return Ok(charged_of(row));
    }
    open_wallet(master, entry.workspace_id).await?;
    let mut tx = master.begin().await.map_err(orm_error)?;
    let charged = {
        let conn = OrmConn::new(&mut tx);
        let Some(wallet) = wallet::lock(&conn, entry.workspace_id).await? else {
            return Ok(Charged::default());
        };
        if let Some(key) = &entry.idempotency_key
            && let Some(row) = find_row(&conn, key).await?
        {
            return Ok(charged_of(row));
        }
        let (due, left) = accrue(i64::from(wallet.ai_millitokens), entry.amount);
        let balance = i64::from(wallet.current_balance);
        let taken = affordable(due, balance);
        let plan_tokens = i64::from(wallet.plan_tokens);
        let (balance_after, plan_after) = BalanceChange::Spend {
            amount: int(taken)?,
            funding: Funding::PlanFirst,
        }
        .apply(balance, plan_tokens)
        .unwrap_or((balance, plan_tokens));
        let mut update = workspace_credits::Entity::update_many()
            .col_expr(W::CurrentBalance, Expr::value(int(balance_after)?))
            .col_expr(W::PlanTokens, Expr::value(int(plan_after.max(0))?))
            .col_expr(W::AiMillitokens, Expr::value(int(left)?))
            .col_expr(W::UpdatedAt, Expr::value(now()));
        let alerts = AlertsDue::of((balance, plan_tokens), (balance_after, plan_after));
        if alerts.plan_tokens_used {
            update = update.col_expr(W::PlanTokensAlertDueAt, due_now(W::PlanTokensAlertDueAt));
        }
        if alerts.emptied {
            update = update.col_expr(W::EmptyAlertDueAt, due_now(W::EmptyAlertDueAt));
        }
        update
            .filter(W::WorkspaceId.eq(entry.workspace_id))
            .exec(&conn)
            .await?;
        if due == 0 {
            Charged::default()
        } else {
            let written_off = due - taken;
            let mut metadata = entry.metadata.clone().unwrap_or_else(|| json!({}));
            if let Some(fields) = metadata.as_object_mut() {
                fields.insert("millitokens".to_owned(), json!(entry.amount));
                fields.insert("tokensDue".to_owned(), json!(due));
                if written_off > 0 {
                    fields.insert("requested".to_owned(), json!(due));
                    fields.insert("writtenOff".to_owned(), json!(written_off));
                }
            }
            let row = LedgerEntry {
                metadata: Some(metadata),
                ..entry.clone()
            };
            let description = entry.description.clone().unwrap_or_else(|| {
                format!("{} consumption", entry.service_type.unwrap_or("undefined"))
            });
            let description = if written_off > 0 {
                format!("{description} ({written_off} written off)")
            } else {
                description
            };
            let kind = if taken > 0 {
                "consumption"
            } else {
                "write_off"
            };
            let id = insert_transaction(
                &conn,
                &row,
                kind,
                -taken,
                int(balance_after)?,
                &description,
                user_id,
            )
            .await?;
            Charged {
                transaction_id: id.unwrap_or_default(),
                taken,
                written_off,
            }
        }
    };
    tx.commit().await.map_err(orm_error)?;
    Ok(charged)
}

/// `refundCredits` (`grantCredits` of type `refund`): give `amount` back
/// and record it. The transaction id.
pub async fn refund_credits(
    master: &PgPool,
    entry: &LedgerEntry<'_>,
) -> Result<String, CreditsError> {
    grant_credits(master, entry, GrantKind::Refund, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_check_reports_the_shortfall() {
        assert_eq!(
            CreditCheck::of(3, 1),
            CreditCheck {
                available: true,
                current_balance: 3,
                required: 1,
                shortfall: 0
            }
        );
        assert_eq!(
            CreditCheck::of(-4, 1),
            CreditCheck {
                available: false,
                current_balance: -4,
                required: 1,
                shortfall: 5
            }
        );
    }

    #[test]
    fn a_charge_takes_what_the_wallet_holds() {
        assert_eq!(affordable(30, 100), 30);
        assert_eq!(affordable(130, 100), 100);
        assert_eq!(affordable(30, 0), 0);
        assert_eq!(affordable(30, -20), 0);
    }

    #[test]
    fn the_accrual_charges_whole_tokens_and_keeps_the_rest() {
        // A $0.0001 call is 25 millitokens: forty of them make a token.
        assert_eq!(accrue(0, 25), (0, 25));
        assert_eq!(accrue(975, 25), (1, 0));
        // A $0.75 call is 187,500 millitokens.
        assert_eq!(accrue(0, 187_500), (187, 500));
        assert_eq!(accrue(500, 187_500), (188, 0));
        assert_eq!(accrue(999, 2), (1, 1));
        assert_eq!(accrue(-5, 10), (0, 10));
    }

    #[test]
    fn bought_tokens_are_the_balance_less_the_plan_tokens() {
        let tokens = Tokens {
            balance: 150,
            plan_tokens: 100,
        };
        assert_eq!(tokens.bought(), 50);
    }

    #[test]
    fn grant_kinds_name_the_ledger_types() {
        assert_eq!(GrantKind::Refund.as_str(), "refund");
        assert_eq!(GrantKind::Adjustment.as_str(), "adjustment");
        assert_eq!(GrantKind::Bonus.as_str(), "bonus");
    }
}
