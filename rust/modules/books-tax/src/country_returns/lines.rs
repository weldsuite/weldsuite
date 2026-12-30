//! The tax-ledger lines of a period as the country forms read them: with
//! their rate and what they come from, and for a purchase whether it was
//! goods, services or an investment.
//!
//! The ledger does not store that last one. It follows from the accounts the
//! purchase was booked on: a fixed asset is an investment, cost of goods
//! sold and stock are goods, everything else is services and other goods. A
//! bill has its lines per VAT rate; any other purchase (a bank line booked
//! directly) has the costs of its journal entry.

use std::collections::HashMap;

use sea_orm::sea_query::{Query, SelectStatement};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use weldsuite_books_domain::js;
use weldsuite_db::orm;
use weldsuite_schema::tenant::{accounts, bill_items, bills, journal_lines, parties, tax_lines};

use super::{Kinds, Line, Source};
use crate::orm_bridge::{column_text, date_of};

const BILL_SOURCES: [&str; 2] = ["bill", "bill_credit_note"];

/// Amounts booked per kind.
#[derive(Default)]
struct Booked {
    goods: f64,
    services: f64,
    investments: f64,
}

impl Booked {
    fn add(&mut self, kind: Kind, amount: f64) {
        match kind {
            Kind::Goods => self.goods += amount,
            Kind::Services => self.services += amount,
            Kind::Investment => self.investments += amount,
        }
    }

    fn shares(&self) -> Kinds {
        let total = self.goods + self.services + self.investments;
        if total.abs() < 0.005 {
            return Kinds::SERVICES;
        }
        Kinds {
            goods: self.goods / total,
            services: self.services / total,
            investments: self.investments / total,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Goods,
    Services,
    Investment,
}

/// What is bought on an account, `None` for one that is no purchase (the
/// bank, VAT, a supplier). Class 3 of the Belgian, German and French charts
/// is stock.
fn kind_of(type_: &str, subtype: Option<&str>, code: &str) -> Option<Kind> {
    match (type_, subtype) {
        ("asset", Some("fixed_assets")) => Some(Kind::Investment),
        ("asset", Some("current_assets")) if code.starts_with('3') => Some(Kind::Goods),
        ("expense", Some("cost_of_goods_sold")) => Some(Kind::Goods),
        ("expense", _) => Some(Kind::Services),
        _ => None,
    }
}

/// The period's lines of the entity, One-Stop Shop sales included: they are
/// turnover on the return of the seller's own country.
pub(crate) async fn load(
    db: &PgPool,
    entity_id: &str,
    start_day: &str,
    end_day: &str,
) -> Result<Vec<Line>, DbErr> {
    use tax_lines::Column as C;
    type Row = (
        Option<String>,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        String,
        String,
        String,
    );
    let in_period = Condition::all()
        .add(C::EntityId.eq(entity_id))
        .add(C::TaxDate.gte(date_of(start_day)?))
        .add(C::TaxDate.lte(date_of(end_day)?));
    let text = |column: C| column_text((tax_lines::Entity, column));
    let rows: Vec<Row> = tax_lines::Entity::find()
        .select_only()
        .column(C::TaxCategoryCode)
        .column(C::Direction)
        .column(C::SourceType)
        .column(C::SourceId)
        .column(C::JournalEntryId)
        .column(C::TaxRateId)
        .column_as(text(C::Rate), "rate_text")
        .column_as(text(C::BaseTaxableAmount), "base_text")
        .column_as(text(C::BaseTaxAmount), "tax_text")
        .filter(in_period.clone())
        .into_tuple()
        .all(&orm(db))
        .await?;

    let purchases = in_period.add(C::Direction.eq("purchase"));
    let kinds = account_kinds(db, entity_id).await?;
    let of_bills = bill_kinds(db, &kinds, sources(&purchases, C::SourceId, true)).await?;
    let of_entries = entry_kinds(db, &kinds, sources(&purchases, C::JournalEntryId, false)).await?;

    let amount = |value: &str| js::numeric_text(Some(value));
    Ok(rows
        .into_iter()
        .map(
            |(category, direction, source, source_id, entry, rate_id, rate, base, tax)| {
                let booked = if BILL_SOURCES.contains(&source.as_str()) {
                    of_bills.get(&(source_id.unwrap_or_default(), rate_id.unwrap_or_default()))
                } else {
                    of_entries.get(&entry)
                };
                Line {
                    category: category.unwrap_or_default(),
                    purchase: direction == "purchase",
                    rate: amount(&rate),
                    base: amount(&base),
                    tax: amount(&tax),
                    source: match source.as_str() {
                        "write_off" => Source::WriteOff,
                        "write_off_recovery" => Source::WriteOffRecovery,
                        _ => Source::Document,
                    },
                    kinds: booked.map_or(Kinds::SERVICES, Booked::shares),
                }
            },
        )
        .collect())
}

/// `column` of the purchase lines that come from a bill, or that do not.
fn sources(purchases: &Condition, column: tax_lines::Column, bills: bool) -> SelectStatement {
    let source = tax_lines::Column::SourceType;
    Query::select()
        .column(column)
        .from(tax_lines::Entity)
        .cond_where(purchases.clone())
        .and_where(if bills {
            source.is_in(BILL_SOURCES)
        } else {
            source.is_not_in(BILL_SOURCES)
        })
        .and_where(column.is_not_null())
        .to_owned()
}

/// What is bought on each account of the entity.
async fn account_kinds(db: &PgPool, entity_id: &str) -> Result<HashMap<String, Kind>, DbErr> {
    use accounts::Column as C;
    let rows: Vec<(String, String, Option<String>, String)> = accounts::Entity::find()
        .select_only()
        .columns([C::Id, C::Type, C::Subtype, C::Code])
        .filter(C::EntityId.eq(entity_id))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, type_, subtype, code)| {
            Some((id, kind_of(&type_, subtype.as_deref(), &code)?))
        })
        .collect())
}

/// What was bought on each bill, per tax rate. A line without an account is
/// booked on the bill's, else on the supplier's default expense account.
async fn bill_kinds(
    db: &PgPool,
    kinds: &HashMap<String, Kind>,
    bill_ids: SelectStatement,
) -> Result<HashMap<(String, String), Booked>, DbErr> {
    let bills: Vec<(String, Option<String>, Option<String>)> = bills::Entity::find()
        .select_only()
        .column(bills::Column::Id)
        .column(bills::Column::ExpenseAccountId)
        .column(bills::Column::ContactId)
        .filter(bills::Column::Id.in_subquery(bill_ids.clone()))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let suppliers: HashMap<String, Option<String>> = parties::Entity::find()
        .select_only()
        .column(parties::Column::Id)
        .column(parties::Column::DefaultExpenseAccountId)
        .filter(
            parties::Column::Id.in_subquery(
                Query::select()
                    .column(bills::Column::ContactId)
                    .from(bills::Entity)
                    .and_where(bills::Column::Id.in_subquery(bill_ids.clone()))
                    .to_owned(),
            ),
        )
        .into_tuple::<(String, Option<String>)>()
        .all(&orm(db))
        .await?
        .into_iter()
        .collect();
    let defaults: HashMap<String, String> = bills
        .into_iter()
        .filter_map(|(id, account, supplier)| {
            let account = account
                .filter(|a| !a.is_empty())
                .or_else(|| suppliers.get(&supplier?)?.clone())?;
            Some((id, account))
        })
        .collect();
    let items: Vec<(String, Option<String>, Option<String>, Option<String>)> =
        bill_items::Entity::find()
            .select_only()
            .column(bill_items::Column::BillId)
            .column(bill_items::Column::TaxRateId)
            .column(bill_items::Column::AccountId)
            .column_as(
                column_text((bill_items::Entity, bill_items::Column::LineTotal)),
                "total_text",
            )
            .filter(bill_items::Column::BillId.in_subquery(bill_ids))
            .filter(bill_items::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm(db))
            .await?;
    let mut out: HashMap<(String, String), Booked> = HashMap::new();
    for (bill, rate, account, total) in items {
        let account = account
            .filter(|a| !a.is_empty())
            .or_else(|| defaults.get(&bill).cloned());
        let kind = account
            .and_then(|a| kinds.get(&a).copied())
            .unwrap_or(Kind::Services);
        out.entry((bill, rate.unwrap_or_default()))
            .or_default()
            .add(kind, js::numeric_text(total.as_deref()));
    }
    Ok(out)
}

/// What was bought in each journal entry: its lines on purchase accounts.
async fn entry_kinds(
    db: &PgPool,
    kinds: &HashMap<String, Kind>,
    entry_ids: SelectStatement,
) -> Result<HashMap<String, Booked>, DbErr> {
    use journal_lines::Column as C;
    let text = |column: C| column_text((journal_lines::Entity, column));
    let lines: Vec<(String, String, Option<String>, Option<String>)> =
        journal_lines::Entity::find()
            .select_only()
            .column(C::JournalEntryId)
            .column(C::AccountId)
            .column_as(text(C::Debit), "debit_text")
            .column_as(text(C::Credit), "credit_text")
            .filter(C::JournalEntryId.in_subquery(entry_ids))
            .into_tuple()
            .all(&orm(db))
            .await?;
    let mut out: HashMap<String, Booked> = HashMap::new();
    for (entry, account, debit, credit) in lines {
        if let Some(kind) = kinds.get(&account) {
            let amount = js::numeric_text(debit.as_deref()) - js::numeric_text(credit.as_deref());
            out.entry(entry).or_default().add(*kind, amount);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_account_says_what_was_bought() {
        for (type_, subtype, code, kind) in [
            ("asset", "fixed_assets", "240000", Some(Kind::Investment)),
            ("asset", "current_assets", "340000", Some(Kind::Goods)),
            ("asset", "current_assets", "490000", None),
            ("expense", "cost_of_goods_sold", "604000", Some(Kind::Goods)),
            (
                "expense",
                "operating_expense",
                "612000",
                Some(Kind::Services),
            ),
            ("liability", "accounts_payable", "440000", None),
        ] {
            assert_eq!(kind_of(type_, Some(subtype), code), kind, "{code}");
        }
    }

    #[test]
    fn a_bill_is_split_by_what_its_lines_cost() {
        let mut booked = Booked::default();
        assert_eq!(booked.shares(), Kinds::SERVICES);
        booked.add(Kind::Goods, 75.0);
        booked.add(Kind::Investment, 25.0);
        let shares = booked.shares();
        assert_eq!(
            (shares.goods, shares.services, shares.investments),
            (0.75, 0.0, 0.25)
        );
    }
}
