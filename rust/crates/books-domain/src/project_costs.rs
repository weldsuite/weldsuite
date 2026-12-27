//! Costs of a WeldFlow project that can go on an invoice to its customer (ADR
//! BOOKS-017): lines of booked supplier bills and approved expense claims that
//! are tagged with the project, and the link that keeps a cost from being
//! billed twice (`bill_items.invoice_id`, `hr_declarations.invoice_id`).
//!
//! A bill line counts at its net amount, an expense claim at the amount
//! claimed. Credit notes of suppliers are left out: they lower a cost, which
//! the owner settles on the draft by hand. The customer is the project's, as
//! for its hours ([`crate::time_billing`]).

use std::collections::{HashMap, HashSet};

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use time::Date;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::tenant::{bill_items, bills, hr_declarations, projects};

use crate::time_billing::{cents_text, contacts_of};

/// Bill statuses that count as cost.
pub const COUNTED_BILLS: [&str; 4] = ["approved", "partial", "overdue", "paid"];
/// Expense claim statuses that count as cost.
pub const COUNTED_DECLARATIONS: [&str; 2] = ["approved", "paid"];

/// Where a cost is recorded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CostSource {
    /// A line of a supplier bill (`bill_items.id`).
    Bill,
    /// An expense claim (`hr_declarations.id`).
    Declaration,
}

impl CostSource {
    pub fn code(self) -> &'static str {
        match self {
            Self::Bill => "bill",
            Self::Declaration => "declaration",
        }
    }

    pub fn parse(code: &str) -> Option<Self> {
        match code {
            "bill" => Some(Self::Bill),
            "declaration" => Some(Self::Declaration),
            _ => None,
        }
    }
}

/// A cost, named.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct CostRef {
    pub source: CostSource,
    pub id: String,
}

/// A cost with everything an invoice line needs.
#[derive(Debug, Clone)]
pub struct ProjectCost {
    pub cost: CostRef,
    /// The bill of a bill line, the claim itself otherwise.
    pub document_id: String,
    pub project_id: String,
    pub project_name: String,
    pub contact_id: Option<String>,
    pub contact_name: Option<String>,
    pub date: Date,
    pub description: String,
    pub cents: i64,
    pub currency: String,
    /// The accounting entity the bill is booked in; a claim has none.
    pub entity_id: Option<String>,
    pub invoice_id: Option<String>,
    /// It counts as cost, and its project is billed.
    pub billable: bool,
}

impl ProjectCost {
    /// Whether the cost can be invoiced now.
    pub fn is_unbilled(&self) -> bool {
        self.billable && self.invoice_id.is_none() && self.cents > 0
    }

    pub fn json(&self) -> Value {
        json!({
            "source": self.cost.source.code(),
            "id": self.cost.id,
            "date": self.date.to_string(),
            "description": self.description,
            "amount": cents_text(self.cents),
        })
    }
}

/// Which costs to read.
#[derive(Debug, Clone, Default)]
pub struct CostFilter<'a> {
    pub project_id: Option<&'a str>,
    /// A WeldBooks contact, or a WeldCRM company or person without one.
    pub contact_id: Option<&'a str>,
    pub from: Option<Date>,
    pub to: Option<Date>,
    /// Only bills of this accounting entity.
    pub entity_id: Option<&'a str>,
    /// The caller may read bills, and expense claims.
    pub bills: bool,
    pub declarations: bool,
}

/// An amount in cents.
pub fn cents_of(amount: Option<&sea_orm::prelude::BigDecimal>) -> i64 {
    amount
        .and_then(|a| {
            (a * sea_orm::prelude::BigDecimal::from(100))
                .round(0)
                .to_plain_string()
                .parse::<i64>()
                .ok()
        })
        .unwrap_or(0)
}

type BillLine = (bill_items::Model, Option<bills::Model>);

/// Bill lines and claims with their project and its customer; those of a
/// deleted project are left out.
async fn described(
    db: &PgPool,
    lines: Vec<BillLine>,
    claims: Vec<hr_declarations::Model>,
    fallback_currency: &str,
) -> Result<Vec<ProjectCost>, DbErr> {
    let ids: HashSet<String> = lines
        .iter()
        .filter_map(|(line, _)| line.project_id.clone())
        .chain(claims.iter().filter_map(|claim| claim.project_id.clone()))
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows = projects::Entity::find()
        .filter(projects::Column::Id.is_in(ids))
        .filter(projects::Column::DeletedAt.is_null())
        .all(&orm(db))
        .await?;
    let contacts = contacts_of(db, &rows).await?;
    let by_id: HashMap<&str, &projects::Model> =
        rows.iter().map(|row| (row.id.as_str(), row)).collect();
    let place = |project_id: Option<&String>| {
        let project = by_id.get(project_id?.as_str())?;
        let contact = contacts.get(&project.id).cloned();
        Some((*project, contact.unzip()))
    };
    let mut out = Vec::new();
    for (line, bill) in lines {
        let (Some(bill), Some((project, (contact_id, contact_name)))) =
            (bill, place(line.project_id.as_ref()))
        else {
            continue;
        };
        out.push(ProjectCost {
            cost: CostRef {
                source: CostSource::Bill,
                id: line.id,
            },
            document_id: bill.id,
            project_id: project.id.clone(),
            project_name: project.name.clone(),
            contact_id,
            contact_name,
            date: bill.issue_date.date(),
            description: line.description,
            cents: cents_of(line.line_total.as_ref()),
            currency: bill
                .currency
                .filter(|c| !c.is_empty())
                .unwrap_or_else(|| fallback_currency.to_owned()),
            entity_id: Some(line.entity_id),
            invoice_id: line.invoice_id,
            billable: project.is_billable
                && bill.deleted_at.is_none()
                && bill.type_ != "credit_note"
                && COUNTED_BILLS.contains(&bill.status.as_str()),
        });
    }
    for claim in claims {
        let Some((project, (contact_id, contact_name))) = place(claim.project_id.as_ref()) else {
            continue;
        };
        out.push(ProjectCost {
            document_id: claim.id.clone(),
            cost: CostRef {
                source: CostSource::Declaration,
                id: claim.id,
            },
            project_id: project.id.clone(),
            project_name: project.name.clone(),
            contact_id,
            contact_name,
            date: claim.expense_date,
            description: claim.description,
            cents: cents_of(Some(&claim.amount)),
            currency: claim.currency,
            entity_id: None,
            invoice_id: claim.invoice_id,
            billable: project.is_billable && COUNTED_DECLARATIONS.contains(&claim.status.as_str()),
        });
    }
    Ok(out)
}

/// The costs that pass `filter` and can be invoiced now, oldest first, each
/// with a customer.
///
/// # Errors
///
/// The database's.
pub async fn unbilled_costs(
    db: &PgPool,
    filter: &CostFilter<'_>,
    fallback_currency: &str,
) -> Result<Vec<ProjectCost>, DbErr> {
    let mut lines = Vec::new();
    if filter.bills {
        let mut query = bill_items::Entity::find()
            .find_also_related_bill()
            .filter(bill_items::Column::ProjectId.is_not_null())
            .filter(bill_items::Column::InvoiceId.is_null())
            .filter(bill_items::Column::DeletedAt.is_null())
            .filter(bills::Column::Status.is_in(COUNTED_BILLS));
        if let Some(project) = filter.project_id {
            query = query.filter(bill_items::Column::ProjectId.eq(project));
        }
        if let Some(entity) = filter.entity_id {
            query = query.filter(bill_items::Column::EntityId.eq(entity));
        }
        if let Some(from) = filter.from {
            query = query.filter(bills::Column::IssueDate.gte(from.midnight()));
        }
        if let Some(day) = filter.to.and_then(Date::next_day) {
            query = query.filter(bills::Column::IssueDate.lt(day.midnight()));
        }
        lines = query
            .order_by_asc(bill_items::Column::SortOrder)
            .all(&orm(db))
            .await?;
    }
    let mut claims = Vec::new();
    if filter.declarations {
        let mut query = hr_declarations::Entity::find()
            .filter(hr_declarations::Column::ProjectId.is_not_null())
            .filter(hr_declarations::Column::InvoiceId.is_null())
            .filter(hr_declarations::Column::Status.is_in(COUNTED_DECLARATIONS));
        if let Some(project) = filter.project_id {
            query = query.filter(hr_declarations::Column::ProjectId.eq(project));
        }
        if let Some(from) = filter.from {
            query = query.filter(hr_declarations::Column::ExpenseDate.gte(from));
        }
        if let Some(to) = filter.to {
            query = query.filter(hr_declarations::Column::ExpenseDate.lte(to));
        }
        claims = query.all(&orm(db)).await?;
    }
    let mut costs = described(db, lines, claims, fallback_currency).await?;
    costs.retain(|cost| {
        cost.is_unbilled()
            && cost.contact_id.is_some()
            && filter
                .contact_id
                .is_none_or(|wanted| cost.contact_id.as_deref() == Some(wanted))
    });
    costs.sort_by_key(|cost| cost.date);
    Ok(costs)
}

/// The costs named by `refs`, invoiced or not, in the order of `refs`
/// (missing ones are left out).
///
/// # Errors
///
/// The database's.
pub async fn costs_by_refs(
    db: &PgPool,
    refs: &[CostRef],
    fallback_currency: &str,
) -> Result<Vec<ProjectCost>, DbErr> {
    let ids = |source: CostSource| -> Vec<String> {
        refs.iter()
            .filter(|cost| cost.source == source)
            .map(|cost| cost.id.clone())
            .collect()
    };
    let (line_ids, claim_ids) = (ids(CostSource::Bill), ids(CostSource::Declaration));
    let lines = if line_ids.is_empty() {
        Vec::new()
    } else {
        bill_items::Entity::find()
            .find_also_related_bill()
            .filter(bill_items::Column::Id.is_in(line_ids))
            .filter(bill_items::Column::DeletedAt.is_null())
            .all(&orm(db))
            .await?
    };
    let claims = if claim_ids.is_empty() {
        Vec::new()
    } else {
        hr_declarations::Entity::find()
            .filter(hr_declarations::Column::Id.is_in(claim_ids))
            .all(&orm(db))
            .await?
    };
    let mut found = described(db, lines, claims, fallback_currency).await?;
    found.sort_by_key(|cost| refs.iter().position(|wanted| *wanted == cost.cost));
    Ok(found)
}

/// Joins a bill line to its bill.
trait WithBill {
    fn find_also_related_bill(self) -> sea_orm::SelectTwo<bill_items::Entity, bills::Entity>;
}

impl WithBill for sea_orm::Select<bill_items::Entity> {
    fn find_also_related_bill(self) -> sea_orm::SelectTwo<bill_items::Entity, bills::Entity> {
        use sea_orm::{JoinType, QuerySelect as _};
        self.join(
            JoinType::LeftJoin,
            bill_items::Entity::belongs_to(bills::Entity)
                .from(bill_items::Column::BillId)
                .to(bills::Column::Id)
                .into(),
        )
        .select_also(bills::Entity)
    }
}

/// Puts `costs` on the line `item_id` of `invoice_id`, only those that are
/// on no invoice: how many it took.
///
/// # Errors
///
/// The database's.
pub async fn claim_costs<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    item_id: &str,
    costs: &[CostRef],
) -> Result<u64, DbErr> {
    let mut taken = 0;
    for cost in costs {
        taken += match cost.source {
            CostSource::Bill => {
                bill_items::Entity::update_many()
                    .col_expr(bill_items::Column::InvoiceId, Expr::value(invoice_id))
                    .col_expr(bill_items::Column::InvoiceItemId, Expr::value(item_id))
                    .col_expr(bill_items::Column::UpdatedAt, Expr::value(utc_now()))
                    .filter(bill_items::Column::Id.eq(cost.id.as_str()))
                    .filter(bill_items::Column::InvoiceId.is_null())
                    .filter(bill_items::Column::DeletedAt.is_null())
                    .exec(conn)
                    .await?
                    .rows_affected
            }
            CostSource::Declaration => {
                hr_declarations::Entity::update_many()
                    .col_expr(hr_declarations::Column::InvoiceId, Expr::value(invoice_id))
                    .col_expr(hr_declarations::Column::InvoiceItemId, Expr::value(item_id))
                    .col_expr(hr_declarations::Column::UpdatedAt, Expr::value(utc_now()))
                    .filter(hr_declarations::Column::Id.eq(cost.id.as_str()))
                    .filter(hr_declarations::Column::InvoiceId.is_null())
                    .filter(hr_declarations::Column::Status.is_in(COUNTED_DECLARATIONS))
                    .exec(conn)
                    .await?
                    .rows_affected
            }
        };
    }
    Ok(taken)
}

/// The costs of the line `old_item` go to `new_item`, which replaces it.
///
/// # Errors
///
/// The database's.
pub async fn move_costs<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    old_item: &str,
    new_item: &str,
) -> Result<(), DbErr> {
    bill_items::Entity::update_many()
        .col_expr(bill_items::Column::InvoiceItemId, Expr::value(new_item))
        .filter(bill_items::Column::InvoiceId.eq(invoice_id))
        .filter(bill_items::Column::InvoiceItemId.eq(old_item))
        .exec(conn)
        .await?;
    hr_declarations::Entity::update_many()
        .col_expr(
            hr_declarations::Column::InvoiceItemId,
            Expr::value(new_item),
        )
        .filter(hr_declarations::Column::InvoiceId.eq(invoice_id))
        .filter(hr_declarations::Column::InvoiceItemId.eq(old_item))
        .exec(conn)
        .await?;
    Ok(())
}

/// Frees the costs an invoice (or some of its lines) had billed.
///
/// # Errors
///
/// The database's.
pub async fn release_costs<C: sea_orm::ConnectionTrait>(
    conn: &C,
    invoice_id: &str,
    item_ids: Option<&[String]>,
) -> Result<(), DbErr> {
    let none = || Expr::value(Option::<String>::None);
    let lines = Condition::all()
        .add(bill_items::Column::InvoiceId.eq(invoice_id))
        .add_option(item_ids.map(|ids| bill_items::Column::InvoiceItemId.is_in(ids.to_vec())));
    bill_items::Entity::update_many()
        .col_expr(bill_items::Column::InvoiceId, none())
        .col_expr(bill_items::Column::InvoiceItemId, none())
        .col_expr(bill_items::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(lines)
        .exec(conn)
        .await?;
    let claims = Condition::all()
        .add(hr_declarations::Column::InvoiceId.eq(invoice_id))
        .add_option(item_ids.map(|ids| hr_declarations::Column::InvoiceItemId.is_in(ids.to_vec())));
    hr_declarations::Entity::update_many()
        .col_expr(hr_declarations::Column::InvoiceId, none())
        .col_expr(hr_declarations::Column::InvoiceItemId, none())
        .col_expr(hr_declarations::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(claims)
        .exec(conn)
        .await?;
    Ok(())
}
