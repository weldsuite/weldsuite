//! Triggers of a workflow that was not saved in the editor.
//!
//! The editor's save keeps `workflow_trigger_index` and `workflow_schedules`
//! in step with the triggers inside the workflow. The public API and the MCP
//! tools write the workflow only, so what they made active never started.
//! Every write publishes `workflow:created` / `updated` / `deleted`; the
//! `weldconnect` subscriber brings both tables in step from the row itself.
//! After the editor's own save this changes nothing.
//!
//! Webhook triggers are left alone: their address comes from a save in the
//! editor.

use sea_orm::sea_query::LockType;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_schema::tenant::{workflow_schedules, workflows};

use crate::sync::{SyncContext, sync_schedules, write_trigger_index};
use crate::workflows::Rollback;

/// The rows of the workflow in both tables as its saved triggers say.
///
/// The workflow's row stays locked until both are done: two events of one
/// workflow handled at the same time would otherwise each add its schedules.
/// The schedules are written on a connection of their own, so the lock is one
/// that lets a row refer to the workflow (`FOR NO KEY UPDATE`).
pub(crate) async fn resync(
    db: &PgPool,
    master: &PgPool,
    workspace_id: &str,
    id: &str,
) -> Result<(), DbErr> {
    let pool = db.clone();
    let workflow_id = id.to_owned();
    let ctx = SyncContext {
        master: Some(master.clone()),
        cache: None,
        workspace_id: workspace_id.to_owned(),
        clerk_org_id: String::new(),
        public_api_base: String::new(),
    };
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            let row: Option<(Option<Value>, String, Option<time::PrimitiveDateTime>)> =
                workflows::Entity::find_by_id(&workflow_id)
                    .select_only()
                    .columns([
                        workflows::Column::Triggers,
                        workflows::Column::Status,
                        workflows::Column::DeletedAt,
                    ])
                    .lock(LockType::NoKeyUpdate)
                    .into_tuple()
                    .one(&OrmConn::new(&mut *conn))
                    .await?;
            let Some((triggers, status, deleted_at)) = row else {
                return Ok(());
            };
            let active = status == "active" && deleted_at.is_none();
            write_trigger_index(conn, &workflow_id, triggers.as_ref(), active).await?;
            let previous = scheduled(&pool, &workflow_id).await?;
            sync_schedules(
                &pool,
                &ctx,
                &workflow_id,
                Some(&previous),
                triggers.as_ref(),
                active,
            )
            .await?;
            Ok::<_, Rollback>(())
        })
    })
    .await
    .map_err(|Rollback(error)| error)
}

/// The schedule triggers the workflow has rows for, so that the rows of
/// triggers it no longer has go too.
async fn scheduled(db: &PgPool, workflow_id: &str) -> Result<Value, DbErr> {
    let known: Vec<Option<String>> = workflow_schedules::Entity::find()
        .select_only()
        .column(workflow_schedules::Column::TriggerId)
        .filter(workflow_schedules::Column::WorkflowId.eq(workflow_id))
        .filter(workflow_schedules::Column::TriggerId.is_not_null())
        .filter(workflow_schedules::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(known
        .into_iter()
        .flatten()
        .map(|trigger| json!({ "id": trigger, "type": "schedule" }))
        .collect())
}
