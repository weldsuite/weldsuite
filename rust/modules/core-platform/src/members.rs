//! The people behind the user ids a settings page shows.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::workspace_members as members;

/// The members' names (their email without one) by user id. Someone who left
/// the workspace is not in it; a failed read is logged and names nobody.
pub(crate) async fn member_names(db: &PgPool, ids: Vec<String>) -> HashMap<String, String> {
    if ids.is_empty() {
        return HashMap::new();
    }
    let rows: Vec<(String, Option<String>, Option<String>)> = members::Entity::find()
        .select_only()
        .columns([
            members::Column::UserId,
            members::Column::Name,
            members::Column::Email,
        ])
        .filter(members::Column::UserId.is_in(ids))
        .filter(members::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
        .unwrap_or_else(|error| {
            tracing::warn!(%error, "settings: could not read the members' names");
            Vec::new()
        });
    rows.into_iter()
        .filter_map(|(id, name, email)| {
            let shown = name
                .filter(|n| !n.trim().is_empty())
                .or(email.filter(|e| !e.trim().is_empty()))?;
            Some((id, shown))
        })
        .collect()
}
