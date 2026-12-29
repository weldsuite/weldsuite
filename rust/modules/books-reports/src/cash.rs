//! What is in the bank, as the ledger has it: the money accounts' balance
//! today. The dashboard and the forecast show the same figure.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_books_domain::js::days_from_civil;
use weldsuite_books_domain::reports_basis::{AggregateOptions, AggregateRow, Ledger, LedgerRange};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::bank_accounts;

/// `rows` as one balance, each account on its normal side.
fn signed(ledger: &Ledger, rows: &[AggregateRow]) -> f64 {
    rows.iter().fold(0.0, |total, row| {
        let credit_side = ledger
            .account(&row.account_id)
            .is_some_and(|a| a.normal_side == "credit");
        total
            + if credit_side {
                row.credit - row.debit
            } else {
                row.debit - row.credit
            }
    })
}

/// The ledger balance of the money accounts at the end of `today`. A bank
/// account's own `currentBalance` moves only with bank transactions, so a
/// payment recorded without a statement line would not show in it.
pub(crate) async fn cash_balance(
    db: &PgPool,
    entity_id: &str,
    entity: &Value,
    ledger: &Ledger,
    today: &str,
) -> Result<f64, DbErr> {
    let part = |range: std::ops::Range<usize>| {
        today
            .get(range)
            .and_then(|text| text.parse().ok())
            .unwrap_or(1)
    };
    let orm = weldsuite_db::orm(db);
    let linked: Vec<Option<String>> = bank_accounts::Entity::find()
        .select_only()
        .column(bank_accounts::Column::LedgerAccountId)
        .filter(bank_accounts::Column::EntityId.eq(entity_id))
        .filter(bank_accounts::Column::DeletedAt.is_null())
        .filter(bank_accounts::Column::IsActive.eq(true))
        .into_tuple()
        .all(&orm)
        .await?;
    let mut money_account_ids: Vec<String> = Vec::new();
    for id in linked.into_iter().flatten().filter(|id| !id.is_empty()) {
        if !money_account_ids.contains(&id) {
            money_account_ids.push(id);
        }
    }
    let any_linked_bank: Option<String> = bank_accounts::Entity::find()
        .select_only()
        .column(bank_accounts::Column::Id)
        .filter(bank_accounts::Column::EntityId.eq(entity_id))
        .filter(bank_accounts::Column::DeletedAt.is_null())
        .filter(bank_accounts::Column::LedgerAccountId.is_not_null())
        .into_tuple()
        .one(&orm)
        .await?;
    if any_linked_bank.is_none() {
        // No bank account is linked to the ledger: payments post to the
        // chart's bank account (see `resolve_money_account`).
        let template_code = if entity.get("jurisdictionCode").and_then(Value::as_str) == Some("IN")
        {
            "1200"
        } else {
            "1100"
        };
        let chart = || ledger.accounts().iter().filter(|a| !a.virtual_account);
        let fallback = chart()
            .find(|a| a.code == template_code && a.subtype.as_deref() == Some("bank"))
            .or_else(|| chart().find(|a| a.subtype.as_deref() == Some("bank")));
        if let Some(fallback) = fallback
            && !money_account_ids.contains(&fallback.id)
        {
            money_account_ids.push(fallback.id.clone());
        }
    }
    if money_account_ids.is_empty() {
        return Ok(0.0);
    }
    let (year, month) = (part(0..4), part(5..7));
    let ids: Vec<&str> = money_account_ids.iter().map(String::as_str).collect();
    let today_end = days_from_civil(
        year,
        month,
        today.get(8..10).and_then(|d| d.parse().ok()).unwrap_or(1),
    ) * 86_400_000
        + 86_399_999;
    let rows = ledger
        .aggregate(
            LedgerRange {
                from: None,
                to: today_end,
            },
            AggregateOptions {
                account_ids: &ids,
                ..AggregateOptions::default()
            },
        )
        .await?;
    Ok(signed(ledger, &rows))
}
