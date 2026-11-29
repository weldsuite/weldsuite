//! WeldBooks' records (ADR BOOKS-015): an invoice, a bill, a bank line, an
//! inbox document, a VAT return and a contact (`parties`).
//!
//! The type's read permission opens the type (`invoices:read`, `bills:read`,
//! `banking:read`; a document and a contact are read with `invoices:read`, a
//! VAT return with `reports:read`, the permission its routes check), and the
//! record's legal entity must be one the member sees (ADR SEC-015: owners see
//! all, a listed member sees the entity, anyone else sees it unless it is
//! restricted), by [`weldsuite_legal_entities::weldbooks_entity_scope`], the
//! rule the search uses too. The check is the same for one record and for a
//! batch, so lists and single checks cannot drift. A document without an
//! entity belongs to the default entity. A contact belongs to the workspace,
//! not to an entity: the permission is the whole rule.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_legal_entities::{EntityScopeCondition, weldbooks_entity_scope};
use weldsuite_schema::tenant::{
    bank_transactions, bills, documents, invoices, parties, vat_returns,
};

use crate::{Can, RecordType};

/// The live records among `ids` the member may see, narrowed to the records
/// of the entities `within` allows (the request's legal entity, for a list of
/// one entity's records). A contact has no entity, so `within` does not
/// narrow contacts. The type's permission is checked by the caller.
///
/// # Errors
///
/// The database's.
pub async fn visible_in(
    kind: RecordType,
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    ids: &[String],
    within: &EntityScopeCondition,
) -> Result<HashSet<String>, DbErr> {
    let orm = orm(db);
    if kind == RecordType::Party {
        let live: Vec<String> = parties::Entity::find()
            .select_only()
            .column(parties::Column::Id)
            .filter(parties::Column::Id.is_in(ids.iter().map(String::as_str)))
            .filter(parties::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm)
            .await?;
        return Ok(live.into_iter().collect());
    }
    let Some(resolved) = can.resolved().await? else {
        return Ok(HashSet::new());
    };
    let scope = weldbooks_entity_scope(db, user_id, resolved).await?;
    let ids = ids.iter().map(String::as_str);
    let found: Vec<String> = match kind {
        RecordType::Invoice => {
            invoices::Entity::find()
                .select_only()
                .column(invoices::Column::Id)
                .filter(invoices::Column::Id.is_in(ids))
                .filter(invoices::Column::DeletedAt.is_null())
                .filter(scope.condition(invoices::Column::EntityId))
                .filter(within.condition(invoices::Column::EntityId))
                .into_tuple()
                .all(&orm)
                .await?
        }
        RecordType::Bill => {
            bills::Entity::find()
                .select_only()
                .column(bills::Column::Id)
                .filter(bills::Column::Id.is_in(ids))
                .filter(bills::Column::DeletedAt.is_null())
                .filter(scope.condition(bills::Column::EntityId))
                .filter(within.condition(bills::Column::EntityId))
                .into_tuple()
                .all(&orm)
                .await?
        }
        RecordType::BankTransaction => {
            bank_transactions::Entity::find()
                .select_only()
                .column(bank_transactions::Column::Id)
                .filter(bank_transactions::Column::Id.is_in(ids))
                .filter(bank_transactions::Column::DeletedAt.is_null())
                .filter(scope.condition(bank_transactions::Column::EntityId))
                .filter(within.condition(bank_transactions::Column::EntityId))
                .into_tuple()
                .all(&orm)
                .await?
        }
        RecordType::AccountingDocument => {
            // A document with no entity is the default entity's (the scope's
            // `include_unassigned`).
            documents::Entity::find()
                .select_only()
                .column(documents::Column::Id)
                .filter(documents::Column::Id.is_in(ids))
                .filter(documents::Column::DeletedAt.is_null())
                .filter(scope.condition(documents::Column::EntityId))
                .filter(within.condition(documents::Column::EntityId))
                .into_tuple()
                .all(&orm)
                .await?
        }
        RecordType::VatReturn => {
            vat_returns::Entity::find()
                .select_only()
                .column(vat_returns::Column::Id)
                .filter(vat_returns::Column::Id.is_in(ids))
                .filter(vat_returns::Column::DeletedAt.is_null())
                .filter(scope.condition(vat_returns::Column::EntityId))
                .filter(within.condition(vat_returns::Column::EntityId))
                .into_tuple()
                .all(&orm)
                .await?
        }
        _ => Vec::new(),
    };
    Ok(found.into_iter().collect())
}
