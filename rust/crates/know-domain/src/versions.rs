//! A page's history: immutable snapshots of its blocks. Autosave and the
//! public API snapshot at most every ten minutes; named versions are explicit.

use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm, utc_minutes_ago, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::knowledge_page_versions as versions;

/// The shortest gap between two automatic snapshots of a page.
const AUTO_SNAPSHOT_MINUTES: i64 = 10;

/// Keeps `content` as a version. `created_by` is `None` for a workspace key.
///
/// # Errors
/// A failed statement.
pub async fn create(
    db: &PgPool,
    page_id: &str,
    content: &Value,
    created_by: Option<&str>,
    label: Option<&str>,
) -> Result<versions::Model, sea_orm::DbErr> {
    versions::Entity::insert(versions::ActiveModel {
        id: Set(generate_id("kver")),
        page_id: Set(page_id.to_owned()),
        content: Set(content.clone()),
        label: Set(label.map(str::to_owned)),
        created_by_id: Set(created_by.map(str::to_owned)),
        created_at: Set(utc_now()),
    })
    .exec_with_returning(&orm(db))
    .await
}

/// An automatic snapshot, unless the page has one from the last ten minutes.
///
/// # Errors
/// A failed statement.
pub async fn auto_snapshot(
    db: &PgPool,
    page_id: &str,
    content: &Value,
    created_by: Option<&str>,
) -> Result<(), sea_orm::DbErr> {
    let recent: Option<String> = versions::Entity::find()
        .select_only()
        .column(versions::Column::Id)
        .filter(versions::Column::PageId.eq(page_id))
        .filter(versions::Column::CreatedAt.gt(utc_minutes_ago(AUTO_SNAPSHOT_MINUTES)))
        .into_tuple()
        .one(&orm(db))
        .await?;
    if recent.is_none() {
        create(db, page_id, content, created_by, None).await?;
    }
    Ok(())
}
