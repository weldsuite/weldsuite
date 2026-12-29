//! What a breakdown's rows are called: the name of the record each key
//! stands for, looked up for the rows an answer keeps only.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::workspace_members;

use crate::metric::MetricAnswer;
use crate::tally::NONE;

/// Names the rows of `answer` whose key is the `id` of a record of `E`, by
/// its `name`. The row of the records without one reads "Not set"; a key
/// without a record keeps itself as its label.
pub async fn name_rows<E: EntityTrait>(
    db: &PgPool,
    id: E::Column,
    name: E::Column,
    answer: &mut MetricAnswer,
) -> Result<(), DbErr> {
    let keys = answer.row_keys();
    let ids: Vec<&str> = keys
        .iter()
        .map(String::as_str)
        .filter(|key| *key != NONE)
        .collect();
    if !ids.is_empty() {
        let rows: Vec<(String, Option<String>)> = E::find()
            .select_only()
            .column(id)
            .column(name)
            .filter(id.is_in(ids))
            .into_tuple()
            .all(&orm(db))
            .await?;
        let names: HashMap<String, String> = rows
            .into_iter()
            .filter_map(|(id, name)| Some((id, name?.trim().to_owned())))
            .filter(|(_, name)| !name.is_empty())
            .collect();
        answer.relabel(&names);
    }
    name_unset(answer);
    Ok(())
}

/// Members by user id: their name, else their e-mail address.
pub async fn member_names(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids: Vec<&str> = keys
        .iter()
        .map(String::as_str)
        .filter(|key| *key != NONE)
        .collect();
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

/// Names the rows of `answer` whose key is a member's user id.
pub async fn name_members(db: &PgPool, answer: &mut MetricAnswer) -> Result<(), DbErr> {
    let names = member_names(db, &answer.row_keys()).await?;
    answer.relabel(&names);
    name_unset(answer);
    Ok(())
}

/// Names the row of the records without a value "Not set".
pub fn name_unset(answer: &mut MetricAnswer) {
    answer.relabel(&HashMap::from([(NONE.to_owned(), "Not set".to_owned())]));
}
