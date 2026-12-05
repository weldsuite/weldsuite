//! The `workspace_database_moves` row of a restore, an export or an import,
//! and the workspace's provisioning state around it. While a move row is
//! active, `weldsuite migrate` leaves the database alone and the server
//! treats the workspace as read-only (`soft_locked`, `copying`).

use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter};
use serde_json::Value;
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_db::{orm, utc_now};
use weldsuite_migrations::ACTIVE_DATABASE_MOVE_STATUSES;
use weldsuite_schema::master::{workspace_database_moves as moves, workspaces};

use crate::{DumpError, DumpResult};

/// A move row to start.
pub(crate) struct Start<'a> {
    pub(crate) workspace_id: &'a str,
    /// `restore`, `export` or `import`.
    pub(crate) kind: &'a str,
    /// `copying`, or `soft_locked` for an export (the workspace reads but
    /// does not write while it is read).
    pub(crate) status: &'a str,
    pub(crate) actor: &'a str,
    pub(crate) reason: &'a str,
}

/// Record the move; refused when another is active for the workspace.
pub(crate) async fn start(master: &PgPool, start: &Start<'_>) -> DumpResult<String> {
    let active = moves::Entity::find()
        .filter(moves::Column::WorkspaceId.eq(start.workspace_id))
        .filter(moves::Column::Status.is_in(ACTIVE_DATABASE_MOVE_STATUSES))
        .one(&orm(master))
        .await
        .map_err(|error| DumpError::failed("reading the database moves", error))?;
    if let Some(active) = active {
        return Err(DumpError::refused(format!(
            "{}: a database move ({}, {}) is in progress",
            start.workspace_id, active.kind, active.status
        )));
    }
    let id = weldsuite_kit::generate_id("wdm");
    let now = OffsetDateTime::now_utc();
    moves::Entity::insert(moves::ActiveModel {
        id: Set(id.clone()),
        workspace_id: Set(start.workspace_id.to_owned()),
        kind: Set(start.kind.to_owned()),
        status: Set(start.status.to_owned()),
        current_step: Set(Some(start.status.to_owned())),
        requested_target: Set("install".to_owned()),
        source_neon_project_id: Set(String::new()),
        source_neon_branch_id: Set(String::new()),
        source_database_name: Set(String::new()),
        source_role_name: Set(String::new()),
        started_by: Set(start.actor.to_owned()),
        reason: Set(Some(start.reason.to_owned())),
        started_at: Set(Some(now)),
        soft_locked_at: Set((start.status == "soft_locked").then_some(now)),
        ..Default::default()
    })
    .exec_without_returning(&orm(master))
    .await
    .map_err(|error| DumpError::failed("recording the move", error))?;
    Ok(id)
}

/// The move finished; `verification` says what it carried.
pub(crate) async fn finish(master: &PgPool, move_id: &str, verification: Value) -> DumpResult<()> {
    let now = OffsetDateTime::now_utc();
    moves::Entity::update_many()
        .col_expr(moves::Column::Status, Expr::value("completed"))
        .col_expr(moves::Column::CurrentStep, Expr::value("completed"))
        .col_expr(moves::Column::Verification, Expr::value(verification))
        .col_expr(moves::Column::CompletedAt, Expr::value(now))
        .col_expr(moves::Column::UpdatedAt, Expr::value(now))
        .filter(moves::Column::Id.eq(move_id))
        .exec(&orm(master))
        .await
        .map(drop)
        .map_err(|error| DumpError::failed("recording the finished move", error))
}

/// Best effort: the error being reported matters more than this row.
pub(crate) async fn fail(master: &PgPool, move_id: &str, error: &str) {
    let result = moves::Entity::update_many()
        .col_expr(moves::Column::Status, Expr::value("failed"))
        .col_expr(moves::Column::Error, Expr::value(error.to_owned()))
        .col_expr(
            moves::Column::UpdatedAt,
            Expr::value(OffsetDateTime::now_utc()),
        )
        .filter(moves::Column::Id.eq(move_id))
        .exec(&orm(master))
        .await;
    if let Err(db_error) = result {
        tracing::error!(%db_error, move_id, "recording the failed move failed");
    }
}

/// `ready` (with `database_provisioned_at`), `provisioning`, or `failed`
/// with its error.
pub(crate) async fn set_provisioning(
    master: &PgPool,
    workspace_id: &str,
    status: &str,
    error: Option<&str>,
) -> DumpResult<()> {
    let provisioned_at = (status == "ready").then(utc_now);
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::DatabaseProvisionedAt,
            Expr::value(provisioned_at),
        )
        .col_expr(workspaces::Column::ProvisioningStatus, Expr::value(status))
        .col_expr(
            workspaces::Column::ProvisioningError,
            Expr::value(error.map(str::to_owned)),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(&orm(master))
        .await
        .map(drop)
        .map_err(|error| DumpError::failed("recording whether the workspace is ready", error))
}
