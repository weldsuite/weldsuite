//! Who may see a record. One rule per record type: the workspace permission
//! that opens the type, then the record's own check (CRM ownership scope,
//! project membership, a WeldBooks record's legal entity, a Drive role on a
//! sheet's file, …), always for a batch of ids so lists and single checks
//! cannot drift.
//!
//! Three places ask it:
//!
//! - record chats (ADR CHAT-006): `weldsuite_chat_domain::entity`'s providers
//!   read a record chat's access from here;
//! - Drive's own routes, for the files a module keeps for one of its records
//!   ([`files`], ADR EVT-021): such a file opens through Drive only to who may
//!   see its record;
//! - the routes that open a stored object by its key ([`stored`]), for the
//!   photos of `WeldPhotos` ([`photos`]) and the files of `WeldDrive`.
//!
//! A type without a rule here is closed: nobody passes [`visible_records`]
//! for it.

mod backing;
mod books;
mod can;
pub mod files;
mod flow;
pub mod photos;
mod record;
pub mod stored;
mod views;

use std::collections::HashSet;

use sea_orm::ColumnTrait;
use sea_orm::sea_query::{Expr, Func, Query, SimpleExpr};
use serde_json::Value;

pub use backing::{BackingFile, backing_files};
pub use books::visible_in as books_visible_in;
pub use can::{Can, UserPermissions};
pub use record::{RecordType, can_access_record, visible_records};
pub use views::{RecordRef, read_refs, record_views};

/// `[...new Set(ids)]`: the ids without repeats, in first-seen order.
pub fn unique_ids(ids: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.iter()
        .filter(|id| seen.insert((*id).clone()))
        .cloned()
        .collect()
}

/// `column in (select jsonb_array_elements_text($ids))`: the ids travel as
/// one JSON array, so the statement binds one parameter however many ids it
/// reads. `is_in` binds one per id, and Postgres takes at most 65,535 per
/// statement, which a workspace's visible records can exceed.
pub fn in_ids<C: ColumnTrait>(column: C, ids: &[String]) -> SimpleExpr {
    let list = Value::Array(ids.iter().cloned().map(Value::String).collect());
    column.in_subquery(
        Query::select()
            .expr(Func::cust("jsonb_array_elements_text").arg(Expr::val(list)))
            .to_owned(),
    )
}

/// A `jsonb` string array (`string[] | null`) as a list.
pub fn string_list(value: &Value) -> Vec<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use sea_orm::{DbBackend, EntityTrait, QueryFilter, QuerySelect, QueryTrait};
    use weldsuite_schema::tenant::files;

    use super::in_ids;

    #[test]
    fn any_number_of_ids_binds_one_parameter() {
        let ids: Vec<String> = (0..70_000).map(|i| format!("cmp_{i}")).collect();
        let statement = files::Entity::find()
            .select_only()
            .column(files::Column::Id)
            .filter(in_ids(files::Column::EntityId, &ids))
            .build(DbBackend::Postgres);
        assert!(
            statement
                .sql
                .ends_with(r#""entity_id" IN (SELECT jsonb_array_elements_text($1))"#),
            "{}",
            statement.sql
        );
        assert_eq!(statement.values.map(|values| values.0.len()), Some(1));
    }
}
