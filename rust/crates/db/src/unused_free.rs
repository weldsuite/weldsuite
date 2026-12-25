//! When a workspace on the free plan of private people was last used, kept in
//! the workspace due index ([`crate::due_index`]) on the master database.
//! Its clean-up (`weldsuite_core_onboarding::sweep_unused_free`) reads it
//! there, so no tenant database is opened to find out.
//!
//! A row of [`KIND`] says when the clean-up looks at the workspace next:
//! [`FIRST_LOOK_DAYS`] after its last use. It is created when a workspace
//! starts on that plan or moves to it ([`track`]), and every use moves it on
//! ([`note_use`]). A workspace without a row is never cleaned up.

use sea_orm::sea_query::{Expr, ExprTrait};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};
use weldsuite_schema::master::workspace_due_index::{self, Column};

use crate::due_index::set_due;
use crate::orm::orm;

/// The due index's kind: when the clean-up looks at the workspace next.
pub const KIND: &str = "free_unused";

/// The due index's kind: when a workspace the clean-up warned about is
/// deleted. Nothing sweeps this kind by itself: it is read next to the
/// workspace's row of [`KIND`], and one before that row is of an earlier,
/// called off warning.
pub const DELETE_KIND: &str = "free_unused_delete";

/// Unused this long, a workspace is deleted.
pub const UNUSED_DAYS: i64 = 365;

/// The first warning goes out this long before the deletion.
pub const FIRST_WARNING_DAYS: i64 = 60;

/// The last warning goes out this long before the deletion.
pub const LAST_WARNING_DAYS: i64 = 14;

/// How long after its last use the clean-up looks at a workspace.
pub const FIRST_LOOK_DAYS: i64 = UNUSED_DAYS - FIRST_WARNING_DAYS;

/// A use this soon after the one noted before changes nothing.
const NOTED_EVERY: Duration = Duration::hours(12);

fn first_look(used_at: OffsetDateTime) -> OffsetDateTime {
    used_at + Duration::days(FIRST_LOOK_DAYS)
}

/// The workspace is on the free plan of private people from `now`: its time
/// without use starts here. Best effort.
pub async fn track(master: &PgPool, workspace_id: &str, now: OffsetDateTime) {
    set_due(master, KIND, workspace_id, first_look(now)).await;
}

/// Somebody used the workspace at `now`. Only moves the row of a workspace
/// that has one, which also calls off a deletion it was warned about: the
/// row's version changes, so a sweep that listed it before leaves it alone.
/// Whether the row moved.
pub async fn note_use(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    let next = first_look(now);
    let moved = workspace_due_index::Entity::update_many()
        .col_expr(Column::NextDueAt, Expr::value(next))
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .col_expr(Column::Version, Expr::col(Column::Version).add(1))
        .filter(Column::Kind.eq(KIND))
        .filter(Column::WorkspaceId.eq(workspace_id))
        .filter(Column::NextDueAt.lt(next - NOTED_EVERY))
        .exec(&orm(master))
        .await?;
    Ok(moved.rows_affected > 0)
}
