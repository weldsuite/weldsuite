//! Marking a workspace deleted on the master database, for every path that
//! deletes one without waiting for the identity provider's feed.

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DatabaseConnection, DbErr, EntityTrait, QueryFilter};
use weldsuite_db::utc_now;
use weldsuite_schema::master::{user_workspaces, workspaces};

/// `deleted_at` (an earlier stamp kept), inactive, and no memberships left,
/// pending ones included: what deleting the workspace in its settings or at
/// the provider does. The database teardown and the object purge
/// (`workspace-teardown`) take deleted workspaces from here.
pub async fn mark_workspace_deleted(
    db: &DatabaseConnection,
    workspace_id: &str,
) -> Result<(), DbErr> {
    let stamp = utc_now();
    workspaces::Entity::update_many()
        .col_expr(workspaces::Column::IsActive, Expr::value(false))
        .col_expr(
            workspaces::Column::DeletedAt,
            Func::coalesce([Expr::col(workspaces::Column::DeletedAt), Expr::value(stamp)]).into(),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::value(stamp))
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(db)
        .await?;
    user_workspaces::Entity::delete_many()
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .exec(db)
        .await?;
    Ok(())
}
