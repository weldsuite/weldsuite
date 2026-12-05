//! The record types and their rules.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_legal_entities::EntityScopeCondition;
use weldsuite_schema::tenant::{
    companies, crm_leads, crm_opportunities, domains, helpdesk_conversations, helpdesk_tickets,
    hr_employees, people, products,
};

use crate::{Can, backing, books, flow, in_ids, unique_ids};

/// A record type with a read rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RecordType {
    Company,
    Person,
    /// Legacy name of a person (record chats).
    Contact,
    Opportunity,
    Lead,
    Task,
    Project,
    Domain,
    Sheet,
    Doc,
    Board,
    /// A WeldSlides presentation (`presentations`).
    Presentation,
    /// WeldBooks' records (ADR BOOKS-015).
    Invoice,
    Bill,
    BankTransaction,
    AccountingDocument,
    VatReturn,
    /// A WeldBooks contact (`parties`).
    Party,
    /// A helpdesk ticket (`helpdesk_tickets`).
    Ticket,
    /// A helpdesk conversation (`helpdesk_conversations`).
    Conversation,
    /// A catalogue product (`products`).
    Product,
    /// A WeldHR employee (`hr_employees`).
    Employee,
}

impl RecordType {
    /// The record chats' `entity_type` for the type, and the name this rule
    /// goes by elsewhere.
    pub fn type_name(self) -> &'static str {
        match self {
            Self::Company => "company",
            Self::Person => "person",
            Self::Contact => "contact",
            Self::Opportunity => "opportunity",
            Self::Lead => "lead",
            Self::Task => "task",
            Self::Project => "project",
            Self::Domain => "domain",
            Self::Sheet => "sheet",
            Self::Doc => "doc",
            Self::Board => "board",
            Self::Presentation => "presentation",
            Self::Invoice => "invoice",
            Self::Bill => "bill",
            Self::BankTransaction => "bank_transaction",
            Self::AccountingDocument => "accounting_document",
            Self::VatReturn => "vat_return",
            Self::Party => "accounting_contact",
            Self::Ticket => "ticket",
            Self::Conversation => "conversation",
            Self::Product => "product",
            Self::Employee => "employee",
        }
    }

    /// The workspace permission that opens the type's records: the one its
    /// own routes check.
    pub fn required_permission(self) -> &'static str {
        match self {
            Self::Company => "companies:read",
            Self::Person | Self::Contact => "people:read",
            Self::Opportunity => "opportunities:read",
            Self::Lead => "leads:read",
            Self::Task => "tasks:read",
            Self::Project => "projects:read",
            Self::Domain => "domains:read",
            Self::Sheet => "sheets:read",
            Self::Doc => "docs:read",
            Self::Board => "boards:read",
            Self::Presentation => "presentations:read",
            Self::Invoice | Self::AccountingDocument | Self::Party => "invoices:read",
            Self::Bill => "bills:read",
            Self::BankTransaction => "banking:read",
            Self::VatReturn => "reports:read",
            Self::Ticket => "tickets:read",
            Self::Conversation => "conversations:read",
            Self::Product => "products:read",
            Self::Employee => "employees:read",
        }
    }

    /// The record's own check (`filterVisible`): of `ids`, the live records
    /// the user may see, the type's permission aside ([`visible_records`]
    /// checks both).
    ///
    /// # Errors
    ///
    /// The database's.
    #[allow(clippy::too_many_lines, reason = "one arm per record type")]
    pub async fn filter_visible(
        self,
        db: &PgPool,
        user_id: &str,
        can: &Can<'_>,
        ids: &[String],
    ) -> Result<HashSet<String>, DbErr> {
        if ids.is_empty() {
            return Ok(HashSet::new());
        }
        let ids = unique_ids(ids);
        match self {
            Self::Company => {
                owner_scoped::<companies::Entity>(
                    db,
                    user_id,
                    can.can("companies:scope:all").await?,
                    &ids,
                    (
                        companies::Column::Id,
                        companies::Column::DeletedAt,
                        companies::Column::OwnerId,
                    ),
                )
                .await
            }
            Self::Person | Self::Contact => {
                owner_scoped::<people::Entity>(
                    db,
                    user_id,
                    can.can("people:scope:all").await?,
                    &ids,
                    (
                        people::Column::Id,
                        people::Column::DeletedAt,
                        people::Column::OwnerId,
                    ),
                )
                .await
            }
            Self::Opportunity => {
                owner_scoped::<crm_opportunities::Entity>(
                    db,
                    user_id,
                    can.can("opportunities:scope:all").await?,
                    &ids,
                    (
                        crm_opportunities::Column::Id,
                        crm_opportunities::Column::DeletedAt,
                        crm_opportunities::Column::OwnerId,
                    ),
                )
                .await
            }
            Self::Lead => {
                owner_scoped::<crm_leads::Entity>(
                    db,
                    user_id,
                    can.can("leads:scope:all").await?,
                    &ids,
                    (
                        crm_leads::Column::Id,
                        crm_leads::Column::DeletedAt,
                        crm_leads::Column::OwnerId,
                    ),
                )
                .await
            }
            Self::Domain => {
                live::<domains::Entity>(db, &ids, domains::Column::Id, domains::Column::DeletedAt)
                    .await
            }
            Self::Ticket => {
                live::<helpdesk_tickets::Entity>(
                    db,
                    &ids,
                    helpdesk_tickets::Column::Id,
                    helpdesk_tickets::Column::DeletedAt,
                )
                .await
            }
            Self::Conversation => {
                live::<helpdesk_conversations::Entity>(
                    db,
                    &ids,
                    helpdesk_conversations::Column::Id,
                    helpdesk_conversations::Column::DeletedAt,
                )
                .await
            }
            Self::Product => {
                live::<products::Entity>(
                    db,
                    &ids,
                    products::Column::Id,
                    products::Column::DeletedAt,
                )
                .await
            }
            Self::Employee => {
                live::<hr_employees::Entity>(
                    db,
                    &ids,
                    hr_employees::Column::Id,
                    hr_employees::Column::DeletedAt,
                )
                .await
            }
            Self::Task => flow::visible_tasks(db, user_id, can, &ids).await,
            Self::Project => flow::visible_projects(db, user_id, can, &ids).await,
            Self::Sheet | Self::Doc | Self::Board | Self::Presentation => {
                backing::visible(self, db, user_id, can, &ids).await
            }
            Self::Invoice
            | Self::Bill
            | Self::BankTransaction
            | Self::AccountingDocument
            | Self::VatReturn
            | Self::Party => {
                books::visible_in(self, db, user_id, can, &ids, &EntityScopeCondition::All).await
            }
        }
    }
}

/// Of `ids`, the live records the user may see: the type's permission, then
/// the record's own check. Nothing without the permission.
///
/// # Errors
///
/// The database's.
pub async fn visible_records(
    kind: RecordType,
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    if ids.is_empty() || !can.can(kind.required_permission()).await? {
        return Ok(HashSet::new());
    }
    kind.filter_visible(db, user_id, can, ids).await
}

/// `canAccessEntity`: may the user see this one record?
///
/// # Errors
///
/// The database's.
pub async fn can_access_record(
    kind: RecordType,
    db: &PgPool,
    user_id: &str,
    id: &str,
    can: &Can<'_>,
) -> Result<bool, DbErr> {
    let visible = visible_records(kind, db, user_id, can, &[id.to_owned()]).await?;
    Ok(visible.contains(id))
}

/// `select id from <table> where id = any($ids) and deleted_at is null`.
async fn live<E: EntityTrait>(
    db: &PgPool,
    ids: &[String],
    id: E::Column,
    deleted_at: E::Column,
) -> Result<HashSet<String>, DbErr> {
    let found: Vec<String> = E::find()
        .select_only()
        .column(id)
        .filter(in_ids(id, ids))
        .filter(deleted_at.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(found.into_iter().collect())
}

/// A CRM record within the owner scope: `<object>:scope:all`, or the record's
/// owner (`$scope_all or owner_id = $user`); not deleted.
async fn owner_scoped<E: EntityTrait>(
    db: &PgPool,
    user_id: &str,
    scope_all: bool,
    ids: &[String],
    (id, deleted_at, owner_id): (E::Column, E::Column, E::Column),
) -> Result<HashSet<String>, DbErr> {
    let mut find = E::find()
        .select_only()
        .column(id)
        .filter(in_ids(id, ids))
        .filter(deleted_at.is_null());
    if !scope_all {
        find = find.filter(owner_id.eq(user_id));
    }
    let found: Vec<String> = find.into_tuple().all(&orm(db)).await?;
    Ok(found.into_iter().collect())
}
