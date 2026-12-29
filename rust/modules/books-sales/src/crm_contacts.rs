//! The WeldBooks contact of a WeldCRM company or person: made the first time
//! it is invoiced, from a deal ([`crate::deals`]) or from a project's hours
//! ([`crate::time_billing`]).

use sea_orm::{ActiveModelTrait, ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_books_domain::guards::{AuditInput, write_accounting_audit};
use weldsuite_books_domain::http::{BooksState, Caller, Refusal};
use weldsuite_catalogs::entity_events::ACCOUNTING_CONTACT_CREATED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{companies, parties, people};

/// A live CRM company or person.
pub(crate) struct CrmCustomer {
    pub id: String,
    pub company: bool,
    pub name: String,
    pub email: Option<String>,
    pub address: Option<Value>,
}

pub(crate) async fn crm_customer(db: &PgPool, id: &str) -> Result<Option<CrmCustomer>, DbErr> {
    let company = companies::Entity::find_by_id(id.to_owned())
        .filter(companies::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    if let Some(company) = company {
        return Ok(Some(CrmCustomer {
            id: company.id,
            company: true,
            name: company.display_name,
            email: company.email,
            address: company.primary_address,
        }));
    }
    let person = people::Entity::find_by_id(id.to_owned())
        .filter(people::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    Ok(person.map(|person| CrmCustomer {
        id: person.id,
        company: false,
        name: person.display_name,
        email: person.email,
        address: person.primary_address,
    }))
}

/// The contact with this id, else a new one for the WeldCRM company or person
/// with this id.
///
/// # Errors
///
/// A refusal (400) when there is neither.
pub(crate) async fn contact_party(
    caller: &Caller,
    state: &BooksState,
    id: &str,
) -> Result<parties::Model, Refusal> {
    let db = &caller.db;
    let found = parties::Entity::find_by_id(id.to_owned())
        .filter(parties::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    if let Some(party) = found {
        return Ok(party);
    }
    let Some(customer) = crm_customer(db, id).await? else {
        return Err(Refusal::bad_request(
            "The customer is not a WeldBooks contact",
        ));
    };
    create_contact(caller, state, customer).await
}

/// Makes `customer` a WeldBooks contact.
///
/// # Errors
///
/// The database's.
pub(crate) async fn create_contact(
    caller: &Caller,
    state: &BooksState,
    customer: CrmCustomer,
) -> Result<parties::Model, Refusal> {
    let db = &caller.db;
    let now = utc_now();
    let kind = if customer.company {
        "company"
    } else {
        "person"
    };
    let party = parties::ActiveModel {
        id: Set(generate_id("acn")),
        kind: Set(Some(kind.to_owned())),
        role: Set("customer".to_owned()),
        display_name: Set(Some(customer.name.clone())),
        company_id: Set(customer.company.then(|| customer.id.clone())),
        person_id: Set((!customer.company).then(|| customer.id.clone())),
        billing_address: Set(customer.address),
        // A contact the daily run made for an installment has no owner.
        owner_id: Set(caller
            .user()
            .filter(|user| *user != crate::installments::SYSTEM_USER)
            .map(str::to_owned)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
    .insert(&orm(db))
    .await?;
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: None,
            entity_type: "accounting_contact",
            entity_id: &party.id,
            action: "created",
            changes: None,
        },
    )
    .await;
    caller.publish(
        state,
        ACCOUNTING_CONTACT_CREATED,
        &party.id,
        json!({
            "id": party.id,
            "displayName": party.display_name,
            "kind": party.kind,
            "role": party.role,
            "companyId": party.company_id,
            "personId": party.person_id,
        }),
    );
    Ok(party)
}
