//! What a breakdown's rows are called: an owner's name, a stage's and a
//! pipeline's. Looked up for the rows an answer keeps only.

use std::collections::{BTreeSet, HashMap};

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{crm_pipeline_stages, crm_pipelines, workspace_members};

/// The key of a row without a value (a lead nobody owns). The platform
/// shows its own word for it; the label is for the API.
pub(crate) const NONE: &str = weldsuite_analytics::tally::NONE;

/// The pipeline a deal without one is in (`pipeline` defaults to it).
pub(crate) const DEFAULT_PIPELINE: &str = "default";

/// The label of each of `keys` in `dimension`; a key without one keeps
/// itself as its label.
pub(crate) async fn labels(
    db: &PgPool,
    dimension: &str,
    keys: &[String],
) -> Result<HashMap<String, String>, DbErr> {
    let mut labels = match dimension {
        "owner" => owners(db, keys).await?,
        "stage" => stages(db, keys).await?,
        "pipeline" => pipelines(db, keys).await?,
        _ => HashMap::new(),
    };
    if keys.iter().any(|key| key == NONE) {
        labels.insert(NONE.to_owned(), "Not set".to_owned());
    }
    Ok(labels)
}

/// Members by user id: their name, else their e-mail address.
async fn owners(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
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

/// Pipelines by id; the default pipeline's name for `default`.
async fn pipelines(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids: Vec<&str> = keys.iter().map(String::as_str).collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String, Option<bool>)> = crm_pipelines::Entity::find()
        .select_only()
        .columns([
            crm_pipelines::Column::Id,
            crm_pipelines::Column::Name,
            crm_pipelines::Column::IsDefault,
        ])
        .filter(
            sea_orm::Condition::any()
                .add(crm_pipelines::Column::Id.is_in(ids))
                .add(crm_pipelines::Column::IsDefault.eq(true)),
        )
        .filter(crm_pipelines::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut names = HashMap::new();
    for (id, name, is_default) in rows {
        if is_default == Some(true) && keys.iter().any(|key| key == DEFAULT_PIPELINE) {
            names
                .entry(DEFAULT_PIPELINE.to_owned())
                .or_insert_with(|| name.clone());
        }
        names.insert(id, name);
    }
    Ok(names)
}

/// Stages by id (a deal's `stage_id`, else its `stage` text, which labels
/// itself). When the stages come from more than one pipeline, each is
/// called "Pipeline · Stage", as stage names repeat across pipelines.
async fn stages(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids: Vec<&str> = keys.iter().map(String::as_str).collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String, Option<String>)> = crm_pipeline_stages::Entity::find()
        .select_only()
        .columns([
            crm_pipeline_stages::Column::Id,
            crm_pipeline_stages::Column::Name,
            crm_pipeline_stages::Column::Pipeline,
        ])
        .filter(crm_pipeline_stages::Column::Id.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let pipeline_ids: BTreeSet<String> = rows
        .iter()
        .filter_map(|(_, _, pipeline)| pipeline.clone())
        .collect();
    if pipeline_ids.len() < 2 {
        return Ok(rows.into_iter().map(|(id, name, _)| (id, name)).collect());
    }
    let pipeline_keys: Vec<String> = pipeline_ids.into_iter().collect();
    let pipeline_names = pipelines(db, &pipeline_keys).await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, pipeline)| {
            let label = match pipeline.and_then(|pipeline| pipeline_names.get(&pipeline).cloned()) {
                Some(pipeline) => format!("{pipeline} \u{b7} {name}"),
                None => name,
            };
            (id, label)
        })
        .collect())
}
