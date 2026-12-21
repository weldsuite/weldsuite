//! What a breakdown's rows are called: a warehouse's name, a picker's name.
//! Looked up for the rows an answer keeps only.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_analytics::metric::MetricAnswer;
use weldsuite_analytics::tally::NONE;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{warehouses, workspace_members};

/// Names the rows of `answer`, a breakdown by `dimension`; a `type` row
/// keeps its key.
pub(crate) async fn relabel(
    db: &PgPool,
    dimension: &str,
    answer: &mut MetricAnswer,
) -> Result<(), DbErr> {
    let keys = answer.row_keys();
    let mut names = match dimension {
        "warehouse" => warehouse_names(db, &keys).await?,
        "picker" => member_names(db, &keys).await?,
        _ => HashMap::new(),
    };
    if keys.iter().any(|key| key == NONE) {
        names.insert(NONE.to_owned(), "Not set".to_owned());
    }
    answer.relabel(&names);
    Ok(())
}

/// The keys that stand for a record.
fn ids(keys: &[String]) -> Vec<&str> {
    keys.iter()
        .map(String::as_str)
        .filter(|key| *key != NONE)
        .collect()
}

/// Warehouses by id: their name.
async fn warehouse_names(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids = ids(keys);
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String)> = warehouses::Entity::find()
        .select_only()
        .columns([warehouses::Column::Id, warehouses::Column::Name])
        .filter(warehouses::Column::Id.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter(|(_, name)| !name.trim().is_empty())
        .collect())
}

/// Members by user id: their name, else their e-mail address.
async fn member_names(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids = ids(keys);
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::UserId,
            workspace_members::Column::Name,
            workspace_members::Column::Email,
        ])
        .filter(workspace_members::Column::UserId.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut names = HashMap::new();
    for (user_id, name, email) in rows {
        let label = [name, email]
            .into_iter()
            .flatten()
            .map(|text| text.trim().to_owned())
            .find(|text| !text.is_empty());
        if let Some(label) = label {
            // A member listed twice (left and rejoined) keeps the first name.
            names.entry(user_id).or_insert(label);
        }
    }
    Ok(names)
}
