//! The installments of a fixed-price project (Rust only, edition feature
//! `books-time-billing`, ADR BOOKS-018): what each one comes to, and the link
//! that keeps it from being invoiced twice (`project_installments.invoice_id`,
//! the same link as on `time_entries`).

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use weldsuite_db::utc_now;
use weldsuite_schema::tenant::project_installments::{Column, Entity, Model};

use crate::project_costs::cents_of;
use crate::time_billing::cents_text;

/// Text of up to `digits` digits and two decimals, in hundredths: `1234.5`
/// is 123450. `None` for anything else.
pub fn parse_hundredths(text: &str, digits: usize) -> Option<i64> {
    let text = text.trim();
    let (whole, decimals) = text.split_once('.').unwrap_or((text, ""));
    let numeric = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty()
        || whole.len() > digits
        || decimals.len() > 2
        || !numeric(whole)
        || !numeric(decimals)
        || (decimals.is_empty() && text.contains('.'))
    {
        return None;
    }
    format!("{whole}{decimals:0<2}").parse().ok()
}

/// `percentage` (in hundredths of a percent) of `price`, to the cent.
fn share(price: i64, percentage: i64) -> i64 {
    let product = i128::from(price) * i128::from(percentage);
    i64::try_from((product + 5_000) / 10_000).unwrap_or(i64::MAX)
}

/// What each of a project's installments comes to in cents, in the order of
/// `rows` (oldest first); `None` for a percentage while the project has no
/// price. An invoiced installment keeps what it was invoiced for. When the
/// percentages make exactly 100, the last one takes the cents that rounding
/// left, so together they are the price.
pub fn amounts(price: Option<i64>, rows: &[Model]) -> Vec<Option<i64>> {
    let percentages: Vec<Option<i64>> = rows
        .iter()
        .map(|row| row.percentage.as_ref().map(|p| cents_of(Some(p))))
        .collect();
    let mut out: Vec<Option<i64>> = rows
        .iter()
        .zip(&percentages)
        .map(|(row, percentage)| match percentage {
            Some(percentage) => price.map(|price| share(price, *percentage)),
            None => Some(cents_of(row.amount.as_ref())),
        })
        .collect();
    if let Some(price) = price
        && percentages.iter().flatten().sum::<i64>() == 10_000
        && let Some(last) = percentages.iter().rposition(Option::is_some)
    {
        let others: i64 = (0..rows.len())
            .filter(|index| *index != last && percentages[*index].is_some())
            .filter_map(|index| out[index])
            .sum();
        out[last] = Some(price - others);
    }
    for (row, amount) in rows.iter().zip(&mut out) {
        if row.invoice_id.is_some() && row.invoiced_amount.is_some() {
            *amount = Some(cents_of(row.invoiced_amount.as_ref()));
        }
    }
    out
}

/// Puts the installment `id` on the line `item_id` of `invoice_id`, only
/// while it is on no invoice: whether it did.
///
/// # Errors
///
/// The database's.
pub async fn claim_installment<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    item_id: &str,
    id: &str,
    cents: i64,
) -> Result<bool, DbErr> {
    let amount: Option<BigDecimal> = cents_text(cents).parse().ok();
    let now = utc_now();
    let claimed = Entity::update_many()
        .col_expr(Column::InvoiceId, Expr::value(invoice_id))
        .col_expr(Column::InvoiceItemId, Expr::value(item_id))
        .col_expr(Column::InvoicedAmount, Expr::value(amount))
        .col_expr(Column::DraftedAt, Expr::value(now))
        .col_expr(Column::BlockedReason, Expr::value(Option::<String>::None))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::Id.eq(id))
        .filter(Column::InvoiceId.is_null())
        .filter(Column::DeletedAt.is_null())
        .exec(conn)
        .await?;
    Ok(claimed.rows_affected == 1)
}

/// The installment of the line `old_item` goes to `new_item`, which replaces it.
///
/// # Errors
///
/// The database's.
pub async fn move_installment<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    old_item: &str,
    new_item: &str,
) -> Result<(), DbErr> {
    Entity::update_many()
        .col_expr(Column::InvoiceItemId, Expr::value(new_item))
        .filter(Column::InvoiceId.eq(invoice_id))
        .filter(Column::InvoiceItemId.eq(old_item))
        .exec(conn)
        .await?;
    Ok(())
}

/// Frees the installments an invoice (or some of its lines) had billed.
/// `drafted_at` stays, so the daily run leaves them to a person.
///
/// # Errors
///
/// The database's.
pub async fn release_installments<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    item_ids: Option<&[String]>,
) -> Result<(), DbErr> {
    let mut update = Entity::update_many()
        .col_expr(Column::InvoiceId, Expr::value(Option::<String>::None))
        .col_expr(Column::InvoiceItemId, Expr::value(Option::<String>::None))
        .col_expr(
            Column::InvoicedAmount,
            Expr::value(Option::<BigDecimal>::None),
        )
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
        .filter(Column::InvoiceId.eq(invoice_id));
    if let Some(items) = item_ids {
        update = update.filter(Column::InvoiceItemId.is_in(items.to_vec()));
    }
    update.exec(conn).await?;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    fn row(amount: Option<&str>, percentage: Option<&str>) -> Model {
        Model {
            id: "pin_1".to_owned(),
            project_id: "prj_1".to_owned(),
            entity_id: "ent_1".to_owned(),
            name: "Start".to_owned(),
            amount: amount.map(|a| a.parse().unwrap()),
            percentage: percentage.map(|p| p.parse().unwrap()),
            due_on: None,
            milestone_id: Some("ms_1".to_owned()),
            invoice_id: None,
            invoice_item_id: None,
            invoiced_amount: None,
            drafted_at: None,
            blocked_reason: None,
            created_by: None,
            created_at: utc_now(),
            updated_at: utc_now(),
            deleted_at: None,
        }
    }

    #[test]
    fn hundredths_are_plain_decimals() {
        assert_eq!(parse_hundredths("1234.5", 13), Some(123_450));
        assert_eq!(parse_hundredths(" 30 ", 3), Some(3_000));
        for wrong in ["", ".5", "1.", "1.234", "-1", "1,5", "1e3", "1234"] {
            assert_eq!(parse_hundredths(wrong, 3), None, "{wrong}");
        }
    }

    #[test]
    fn percentages_are_of_the_price_and_amounts_are_their_own() {
        let rows = [row(None, Some("30")), row(Some("250.00"), None)];
        assert_eq!(
            amounts(Some(1_000_000), &rows),
            [Some(300_000), Some(25_000)]
        );
        assert_eq!(amounts(None, &rows), [None, Some(25_000)]);
    }

    #[test]
    fn percentages_that_make_a_hundred_add_up_to_the_price() {
        let rows = [
            row(None, Some("50")),
            row(Some("1.00"), None),
            row(None, Some("50")),
        ];
        // Rounded alone, both halves of 99.99 are 50.00.
        assert_eq!(
            amounts(Some(9_999), &rows),
            [Some(5_000), Some(100), Some(4_999)]
        );
    }

    #[test]
    fn an_invoiced_installment_keeps_its_amount() {
        let mut first = row(None, Some("50"));
        first.invoice_id = Some("inv_1".to_owned());
        first.invoiced_amount = Some("400.00".parse().unwrap());
        assert_eq!(
            amounts(Some(100_000), &[first, row(None, Some("50"))]),
            [Some(40_000), Some(50_000)]
        );
    }
}
