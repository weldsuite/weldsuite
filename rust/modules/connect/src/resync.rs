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

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_schema::tenant::{workflow_schedules, workflows};

use crate::sync::{SyncContext, sync_schedules, write_trigger_index};

/// The rows of the workflow in both tables as its saved triggers say.
pub(crate) async fn resync(
    db: &PgPool,
    master: &PgPool,
    workspace_id: &str,
    id: &str,
) -> Result<(), DbErr> {
    let workflow_id = id.to_owned();
    // The lock keeps a save that runs at the same time out until this is done.
    let saved = weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            let row: Option<(Option<Value>, String, Option<time::PrimitiveDateTime>)> =
                workflows::Entity::find_by_id(&workflow_id)
                    .select_only()
                    .columns([
                        workflows::Column::Triggers,
                        workflows::Column::Status,
                        workflows::Column::DeletedAt,
                    ])
                    .lock_exclusive()
                    .into_tuple()
                    .one(&OrmConn::new(&mut *conn))
                    .await?;
            let Some((triggers, status, deleted_at)) = row else {
                return Ok(None);
            };
            let active = status == "active" && deleted_at.is_none();
            write_trigger_index(conn, &workflow_id, triggers.as_ref(), active).await?;
            Ok::<_, crate::workflows::Rollback>(Some((triggers, active)))
        })
    })
    .await
    .map_err(|crate::workflows::Rollback(error)| error)?;
    let Some((triggers, active)) = saved else {
        return Ok(());
    };

    // The schedules it has, so that those of removed triggers go too.
    let known: Vec<Option<String>> = workflow_schedules::Entity::find()
        .select_only()
        .column(workflow_schedules::Column::TriggerId)
        .filter(workflow_schedules::Column::WorkflowId.eq(id))
        .filter(workflow_schedules::Column::TriggerId.is_not_null())
        .filter(workflow_schedules::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let previous: Value = known
        .into_iter()
        .flatten()
        .map(|trigger| json!({ "id": trigger, "type": "schedule" }))
        .collect();
    let ctx = SyncContext {
        master: Some(master.clone()),
        cache: None,
        workspace_id: workspace_id.to_owned(),
        clerk_org_id: String::new(),
        public_api_base: String::new(),
    };
    sync_schedules(db, &ctx, id, Some(&previous), triggers.as_ref(), active).await
}
