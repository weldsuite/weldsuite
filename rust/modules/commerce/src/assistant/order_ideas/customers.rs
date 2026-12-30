//! Who an order is from, and what they bought before.

use std::collections::HashSet;

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_commerce_domain::db::cents_or_zero;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{commerce_buyers, companies, order_items, orders, parties, people};

use super::super::rules::as_number;
use crate::Refusal;
use weldsuite_kit::{contains_pattern as like, escape_like};

const CANDIDATES: u64 = 5;
/// The orders read for what a customer bought before.
const ORDERS: u64 = 100;

#[derive(Debug, Clone)]
pub(super) struct Customer {
    kind: &'static str,
    id: String,
    name: String,
    email: Option<String>,
    party_id: Option<String>,
    terms_days: Option<i64>,
    open: Option<f64>,
    credit_limit: Option<f64>,
}

impl Customer {
    pub(super) fn json(&self) -> Value {
        json!({
            "kind": self.kind,
            "id": self.id,
            "name": self.name,
            "email": self.email,
            "paymentTermsDays": self.terms_days,
            "open": self.open,
            "creditLimit": self.credit_limit,
        })
    }
}

#[derive(Debug, Clone)]
struct Named {
    kind: &'static str,
    id: String,
    name: String,
    email: Option<String>,
}

impl Named {
    fn json(&self) -> Value {
        json!({ "kind": self.kind, "id": self.id, "name": self.name, "email": self.email })
    }
}

async fn companies_where(db: &PgPool, condition: Condition) -> Result<Vec<Named>, Refusal> {
    let found: Vec<(String, String, Option<String>)> = companies::Entity::find()
        .select_only()
        .columns([
            companies::Column::Id,
            companies::Column::Name,
            companies::Column::Email,
        ])
        .filter(companies::Column::DeletedAt.is_null())
        .filter(condition)
        .order_by_asc(companies::Column::Name)
        .limit(CANDIDATES)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(found
        .into_iter()
        .map(|(id, name, email)| Named {
            kind: "company",
            id,
            name,
            email,
        })
        .collect())
}

async fn people_where(db: &PgPool, condition: Condition) -> Result<Vec<Named>, Refusal> {
    let found: Vec<(String, Option<String>, Option<String>)> = people::Entity::find()
        .select_only()
        .columns([
            people::Column::Id,
            people::Column::DisplayName,
            people::Column::Email,
        ])
        .filter(people::Column::DeletedAt.is_null())
        .filter(condition)
        .limit(CANDIDATES)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(found
        .into_iter()
        .map(|(id, name, email)| Named {
            kind: "person",
            id,
            name: name.or_else(|| email.clone()).unwrap_or_default(),
            email,
        })
        .collect())
}

/// The company a person buys for, else the person.
async fn buys_for(db: &PgPool, person: Named) -> Result<Named, Refusal> {
    let company: Option<String> = commerce_buyers::Entity::find()
        .select_only()
        .column(commerce_buyers::Column::CompanyId)
        .filter(commerce_buyers::Column::PersonId.eq(person.id.as_str()))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some(company) = company else {
        return Ok(person);
    };
    let found =
        companies_where(db, Condition::all().add(companies::Column::Id.eq(company))).await?;
    Ok(match found.into_iter().next() {
        // The buyer's own address is where the order came from.
        Some(company) => Named {
            email: person.email,
            ..company
        },
        None => person,
    })
}

/// Id, payment terms, what is open and the credit limit.
type Party = (String, Option<String>, Option<BigDecimal>, Option<Value>);

async fn account(db: &PgPool, named: Named) -> Result<Customer, Refusal> {
    let column = if named.kind == "company" {
        parties::Column::CompanyId
    } else {
        parties::Column::PersonId
    };
    let party: Option<Party> = parties::Entity::find()
        .select_only()
        .columns([
            parties::Column::Id,
            parties::Column::PaymentTerms,
            parties::Column::OutstandingBalance,
            parties::Column::CreditLimit,
        ])
        .filter(column.eq(named.id.as_str()))
        .filter(parties::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let terms_days = party.as_ref().and_then(|p| {
        let digits: String =
            p.1.as_deref()?
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(char::is_ascii_digit)
                .collect();
        digits.parse().ok()
    });
    Ok(Customer {
        kind: named.kind,
        id: named.id,
        name: named.name,
        email: named.email,
        terms_days,
        open: party
            .as_ref()
            .map(|p| as_number(cents_or_zero(p.2.as_ref()))),
        credit_limit: party.as_ref().and_then(|p| {
            let amount = &p.3.as_ref()?["amount"];
            amount.as_f64().or_else(|| amount.as_str()?.parse().ok())
        }),
        party_id: party.map(|p| p.0),
    })
}

/// The customer (when there is exactly one) and else who it could be.
pub(super) async fn find(
    db: &PgPool,
    company_id: Option<&str>,
    person_id: Option<&str>,
    email: Option<&str>,
    name: Option<&str>,
) -> Result<(Option<Customer>, Vec<Value>), Refusal> {
    let by_id = if let Some(id) = company_id {
        companies_where(db, Condition::all().add(companies::Column::Id.eq(id))).await?
    } else if let Some(id) = person_id {
        people_where(db, Condition::all().add(people::Column::Id.eq(id))).await?
    } else {
        Vec::new()
    };
    let mut found = by_id;
    if found.is_empty()
        && let Some(email) = email
    {
        let exact = escape_like(email);
        let persons = people_where(
            db,
            Condition::all().add(people::Column::Email.ilike(exact.clone())),
        )
        .await?;
        if let [person] = &persons[..] {
            found = vec![buys_for(db, person.clone()).await?];
        } else {
            found = persons;
        }
        if found.is_empty() {
            found = companies_where(
                db,
                Condition::all().add(companies::Column::Email.ilike(exact)),
            )
            .await?;
        }
    }
    if found.is_empty()
        && let Some(name) = name
    {
        found = companies_where(
            db,
            Condition::all().add(companies::Column::Name.ilike(like(name))),
        )
        .await?;
        if found.is_empty() {
            found = people_where(
                db,
                Condition::all().add(people::Column::DisplayName.ilike(like(name))),
            )
            .await?;
        }
    }
    match found.len() {
        1 => Ok((Some(account(db, found.remove(0)).await?), Vec::new())),
        _ => Ok((None, found.iter().map(Named::json).collect())),
    }
}

/// The products and variants a customer ordered before.
pub(super) async fn bought(
    db: &PgPool,
    customer: Option<&Customer>,
) -> Result<HashSet<(String, Option<String>)>, Refusal> {
    let Some(party) = customer.and_then(|c| c.party_id.as_deref()) else {
        return Ok(HashSet::new());
    };
    let ids: Vec<String> = orders::Entity::find()
        .select_only()
        .column(orders::Column::Id)
        .filter(orders::Column::CounterpartyId.eq(party))
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::Status.ne("cancelled"))
        .order_by_desc(orders::Column::CreatedAt)
        .limit(ORDERS)
        .into_tuple()
        .all(&orm(db))
        .await?;
    if ids.is_empty() {
        return Ok(HashSet::new());
    }
    let found: Vec<(Option<String>, Option<String>)> = order_items::Entity::find()
        .select_only()
        .columns([
            order_items::Column::ProductId,
            order_items::Column::VariantId,
        ])
        .filter(order_items::Column::OrderId.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(found
        .into_iter()
        .filter_map(|(product, variant)| Some((product?, variant)))
        .collect())
}
