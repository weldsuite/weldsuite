//! The install's workspaces as staff see them: list, show, suspend and
//! unsuspend (`weldsuite admin workspaces`).
//!
//! A suspended workspace is `is_active = false` on its master row, as the
//! admin console's "schedule deletion" leaves it: the server refuses its
//! requests, `weldsuite migrate` skips its database and the crons pass it
//! by. Servers cache a workspace's row for up to five minutes
//! (`WorkspaceConfig::cache_ttl`), so a suspension reaches every pod within
//! that time, not at once.
//!
//! Unsuspending first brings the workspace's database to this release's
//! migration level, since `weldsuite migrate` skipped it while it was
//! suspended. A workspace scheduled for deletion is unsuspended only with
//! `cancel_deletion`, which clears the schedule as the console's "cancel
//! deletion" does and is recorded as `workspace.deletion_cancel`.

use std::collections::HashMap;

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, ExprTrait as _, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::PrimitiveDateTime;
use weldsuite_db::{OrmConn, orm, utc_now};
use weldsuite_migrations::{DatabaseOptions, Folder, Journal, migrate_connection, pending};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{plans, user_workspaces, workspace_database_moves, workspaces};

use crate::access::{WorkspaceRef, find_workspace};
use crate::audit::{self, AuditEntry};
use crate::staff::{Actor, checked_reason};
use crate::{StaffError, StaffResult};

/// The most rows `list` returns when no limit is given.
pub const DEFAULT_LIMIT: u64 = 100;

/// Move statuses during which a workspace's database is being worked on.
const ACTIVE_MOVE_STATUSES: [&str; 8] = weldsuite_migrations::ACTIVE_DATABASE_MOVE_STATUSES;

/// A workspace's state, as the list filters and shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Active,
    Suspended,
    /// Suspended, with a deletion scheduled.
    Scheduled,
    /// Torn down: only the master row is left.
    Deleted,
}

impl Status {
    pub fn parse(input: &str) -> StaffResult<Self> {
        match input.trim().to_ascii_lowercase().as_str() {
            "active" => Ok(Self::Active),
            "suspended" => Ok(Self::Suspended),
            "scheduled" => Ok(Self::Scheduled),
            "deleted" => Ok(Self::Deleted),
            other => Err(StaffError::Refused(format!(
                "Unknown status \"{other}\": active, suspended, scheduled or deleted."
            ))),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Suspended => "suspended",
            Self::Scheduled => "scheduled",
            Self::Deleted => "deleted",
        }
    }

    fn of(is_active: bool, scheduled: bool, deleted: bool) -> Self {
        if deleted {
            Self::Deleted
        } else if scheduled {
            Self::Scheduled
        } else if is_active {
            Self::Active
        } else {
            Self::Suspended
        }
    }

    fn condition(self) -> Condition {
        use workspaces::Column;
        match self {
            Self::Deleted => Condition::all().add(Column::DeletedAt.is_not_null()),
            Self::Scheduled => Condition::all()
                .add(Column::DeletedAt.is_null())
                .add(Column::ScheduledDeletionAt.is_not_null()),
            Self::Active => Condition::all()
                .add(Column::DeletedAt.is_null())
                .add(Column::ScheduledDeletionAt.is_null())
                .add(Column::IsActive.eq(true)),
            Self::Suspended => Condition::all()
                .add(Column::DeletedAt.is_null())
                .add(Column::ScheduledDeletionAt.is_null())
                .add(Column::IsActive.eq(false)),
        }
    }
}

/// One row of `list`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub status: Status,
    pub plan: Option<String>,
    /// `provisioning_status`: `ready` once its database exists.
    pub database: String,
    pub created_at: String,
}

impl WorkspaceSummary {
    pub fn json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "slug": self.slug,
            "status": self.status.as_str(),
            "plan": self.plan,
            "database": self.database,
            "createdAt": self.created_at,
        })
    }
}

/// `%`, `_` and `\` taken literally in a `like` pattern.
fn like_pattern(search: &str) -> String {
    let mut pattern = String::from("%");
    for c in search.trim().to_lowercase().chars() {
        if matches!(c, '%' | '_' | '\\') {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern.push('%');
    pattern
}

fn date(at: Option<PrimitiveDateTime>) -> Option<String> {
    at.map(|at| at.date().to_string())
}

/// Plan names by id: the plans table is small.
async fn plan_names(master: &PgPool) -> StaffResult<HashMap<String, String>> {
    let rows: Vec<(String, String)> = plans::Entity::find()
        .select_only()
        .columns([plans::Column::Id, plans::Column::Name])
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows.into_iter().collect())
}

/// Workspaces, newest first: those whose name or slug contains `search`
/// (or whose id or organization id is it), in `status`, at most `limit`.
pub async fn list(
    master: &PgPool,
    search: Option<&str>,
    status: Option<Status>,
    limit: u64,
) -> StaffResult<Vec<WorkspaceSummary>> {
    use workspaces::Column;
    type Row = (
        String,
        String,
        String,
        bool,
        Option<PrimitiveDateTime>,
        Option<PrimitiveDateTime>,
        Option<String>,
        String,
        PrimitiveDateTime,
    );
    let mut query = workspaces::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Name,
            Column::Slug,
            Column::IsActive,
            Column::ScheduledDeletionAt,
            Column::DeletedAt,
            Column::PlanId,
            Column::ProvisioningStatus,
            Column::CreatedAt,
        ])
        .order_by_desc(Column::CreatedAt)
        .order_by_asc(Column::Id)
        .limit(limit);
    if let Some(search) = search.map(str::trim).filter(|s| !s.is_empty()) {
        let pattern = like_pattern(search);
        let lower =
            |column: Column| Expr::expr(Func::lower(Expr::col((workspaces::Entity, column))));
        query = query.filter(
            Condition::any()
                .add(lower(Column::Name).like(pattern.as_str()))
                .add(lower(Column::Slug).like(pattern.as_str()))
                .add(Column::Id.eq(search))
                .add(Column::ClerkOrgId.eq(search)),
        );
    }
    if let Some(status) = status {
        query = query.filter(status.condition());
    }
    let rows: Vec<Row> = query.into_tuple().all(&orm(master)).await?;
    let plans = plan_names(master).await?;
    Ok(rows
        .into_iter()
        .map(
            |(id, name, slug, is_active, scheduled, deleted, plan_id, database, created_at)| {
                WorkspaceSummary {
                    id,
                    name,
                    slug,
                    status: Status::of(is_active, scheduled.is_some(), deleted.is_some()),
                    plan: plan_id.map(|plan| plans.get(&plan).cloned().unwrap_or(plan)),
                    database,
                    created_at: created_at.date().to_string(),
                }
            },
        )
        .collect())
}

/// Everything `show` prints about one workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceDetails {
    pub summary: WorkspaceSummary,
    pub organization_id: Option<String>,
    pub members: u64,
    pub pending_members: u64,
    pub billing_mode: String,
    pub subscription_status: Option<String>,
    pub trial_expired_at: Option<String>,
    pub provisioning_error: Option<String>,
    /// Where its database lives: the shard (`shared_project_id`), the
    /// database's name and its region.
    pub shard: Option<String>,
    pub database_name: Option<String>,
    pub region: Option<String>,
    /// A move or copy of its database in progress: kind and status.
    pub database_move: Option<(String, String)>,
    pub scheduled_deletion_at: Option<String>,
    pub deletion_requested_by: Option<String>,
    pub deletion_reason: Option<String>,
    pub deleted_at: Option<String>,
    pub onboarding_completed_at: Option<String>,
}

impl WorkspaceDetails {
    pub fn json(&self) -> Value {
        let mut value = self.summary.json();
        let extra = json!({
            "organizationId": self.organization_id,
            "members": self.members,
            "pendingMembers": self.pending_members,
            "billingMode": self.billing_mode,
            "subscriptionStatus": self.subscription_status,
            "trialExpiredAt": self.trial_expired_at,
            "provisioningError": self.provisioning_error,
            "shard": self.shard,
            "databaseName": self.database_name,
            "region": self.region,
            "databaseMove": self.database_move.as_ref().map(|(kind, status)| json!({ "kind": kind, "status": status })),
            "scheduledDeletionAt": self.scheduled_deletion_at,
            "deletionRequestedBy": self.deletion_requested_by,
            "deletionReason": self.deletion_reason,
            "deletedAt": self.deleted_at,
            "onboardingCompletedAt": self.onboarding_completed_at,
        });
        if let (Some(target), Value::Object(extra)) = (value.as_object_mut(), extra) {
            target.extend(extra);
        }
        value
    }
}

/// The workspace `reference` names (id, slug or organization id), whole.
pub async fn show(master: &PgPool, reference: &str) -> StaffResult<WorkspaceDetails> {
    let found = find_workspace(master, reference).await?;
    let db = orm(master);
    let row = workspaces::Entity::find_by_id(found.id.clone())
        .one(&db)
        .await?
        .ok_or_else(|| StaffError::refused(format!("No workspace \"{}\".", found.id)))?;
    let count = |status: MembershipStatus| {
        user_workspaces::Entity::find()
            .filter(user_workspaces::Column::WorkspaceId.eq(found.id.as_str()))
            .filter(user_workspaces::Column::Status.eq(status))
            .count(&db)
    };
    let members = count(MembershipStatus::ACTIVE).await?;
    let pending_members = count(MembershipStatus::PENDING).await?;
    let database_move = active_move(master, &found.id).await?;
    let plans = plan_names(master).await?;
    Ok(WorkspaceDetails {
        summary: WorkspaceSummary {
            status: Status::of(
                row.is_active,
                row.scheduled_deletion_at.is_some(),
                row.deleted_at.is_some(),
            ),
            plan: row
                .plan_id
                .map(|plan| plans.get(&plan).cloned().unwrap_or(plan)),
            database: row.provisioning_status,
            created_at: row.created_at.date().to_string(),
            id: row.id,
            name: row.name,
            slug: row.slug,
        },
        organization_id: row.clerk_org_id,
        members,
        pending_members,
        billing_mode: row.billing_mode,
        subscription_status: row.subscription_status,
        trial_expired_at: date(row.trial_expired_at),
        provisioning_error: row.provisioning_error,
        shard: row.shared_project_id,
        database_name: row.neon_database_name,
        region: row.neon_region,
        database_move,
        scheduled_deletion_at: date(row.scheduled_deletion_at),
        deletion_requested_by: row.deletion_requested_by,
        deletion_reason: row.deletion_reason,
        deleted_at: date(row.deleted_at),
        onboarding_completed_at: date(row.onboarding_completed_at),
    })
}

/// A workspace suspended or unsuspended.
#[derive(Debug, Clone, Copy)]
pub struct Suspension<'a> {
    pub suspend: bool,
    /// Unsuspend a workspace scheduled for deletion, cancelling the deletion.
    pub cancel_deletion: bool,
    pub reason: &'a str,
    pub dry_run: bool,
}

/// What [`change`] did, or would do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuspensionOutcome {
    pub workspace: WorkspaceRef,
    pub before: Status,
    pub after: Status,
    /// Migrations brought to its database before unsuspending it (or, in a
    /// dry run, the ones that would be).
    pub migrations: Vec<String>,
    pub applied: bool,
    pub warnings: Vec<String>,
}

/// The state of the master row `change` decides on.
struct Current {
    is_active: bool,
    scheduled_deletion_at: Option<PrimitiveDateTime>,
    trial_expired_at: Option<PrimitiveDateTime>,
    has_database: bool,
}

/// `is_active`, `scheduled_deletion_at`, `trial_expired_at`, `database_url`.
type CurrentRow = (
    bool,
    Option<PrimitiveDateTime>,
    Option<PrimitiveDateTime>,
    Option<String>,
);

/// The kind and status of the workspace's database move in progress, if
/// any: its database is being copied or locked on purpose.
async fn active_move(master: &PgPool, id: &str) -> StaffResult<Option<(String, String)>> {
    Ok(workspace_database_moves::Entity::find()
        .select_only()
        .columns([
            workspace_database_moves::Column::Kind,
            workspace_database_moves::Column::Status,
        ])
        .filter(workspace_database_moves::Column::WorkspaceId.eq(id))
        .filter(workspace_database_moves::Column::Status.is_in(ACTIVE_MOVE_STATUSES))
        .into_tuple()
        .one(&orm(master))
        .await?)
}

async fn current(master: &PgPool, id: &str) -> StaffResult<Current> {
    use workspaces::Column;
    let row: Option<CurrentRow> = workspaces::Entity::find_by_id(id.to_owned())
        .select_only()
        .columns([
            Column::IsActive,
            Column::ScheduledDeletionAt,
            Column::TrialExpiredAt,
            Column::DatabaseUrl,
        ])
        .into_tuple()
        .one(&orm(master))
        .await?;
    let (is_active, scheduled_deletion_at, trial_expired_at, database_url) =
        row.ok_or_else(|| StaffError::refused(format!("No workspace \"{id}\".")))?;
    Ok(Current {
        is_active,
        scheduled_deletion_at,
        trial_expired_at,
        has_database: database_url.is_some(),
    })
}

/// The audit action of suspending (`suspend`) or unsuspending a workspace
/// that is `before`, and what it is after. Suspending one scheduled for
/// deletion leaves it scheduled.
fn decide(suspend: bool, before: Status) -> (&'static str, Status) {
    match (suspend, before) {
        (true, Status::Scheduled) => ("workspace.suspend", Status::Scheduled),
        (true, _) => ("workspace.suspend", Status::Suspended),
        (false, Status::Scheduled) => ("workspace.deletion_cancel", Status::Active),
        (false, _) => ("workspace.unsuspend", Status::Active),
    }
}

/// Suspend or unsuspend the workspace `reference` names, with its audit row
/// (`workspace.suspend`, `workspace.unsuspend` or, when a scheduled deletion
/// is cancelled, `workspace.deletion_cancel`). `tenant` opens its database,
/// which an unsuspend migrates first; it is only called for that.
pub async fn change<F, Fut>(
    master: &PgPool,
    actor: &Actor,
    reference: &str,
    request: Suspension<'_>,
    tenant: F,
) -> StaffResult<SuspensionOutcome>
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = StaffResult<PgPool>>,
{
    let reason = checked_reason(request.reason)?;
    let workspace = find_workspace(master, reference).await?;
    let state = current(master, &workspace.id).await?;
    let before = Status::of(
        state.is_active,
        state.scheduled_deletion_at.is_some(),
        workspace.deleted,
    );
    let (action, after) = decide(request.suspend, before);
    let cancels_deletion = action == "workspace.deletion_cancel";
    let entry = AuditEntry {
        workspace_id: Some(&workspace.id),
        target_type: "workspace",
        target_id: &workspace.id,
        action,
        actor_email: &actor.email,
        reason: Some(reason),
        details: Some(json!({ "before": before.as_str() })),
    };
    let refused = async |message: String| {
        if !request.dry_run {
            audit::record_failure(master, &entry, &message).await;
        }
        StaffError::Refused(message)
    };
    if before == Status::Deleted {
        return Err(refused("This workspace has been deleted.".to_owned()).await);
    }
    if cancels_deletion && !request.cancel_deletion {
        return Err(refused(
            "This workspace is scheduled for deletion: pass --cancel-deletion to cancel the \
             deletion and unsuspend it."
                .to_owned(),
        )
        .await);
    }
    let mut outcome = SuspensionOutcome {
        workspace: workspace.clone(),
        before,
        after,
        migrations: Vec::new(),
        applied: false,
        warnings: Vec::new(),
    };
    if before == after {
        outcome.warnings.push(format!(
            "The workspace was already {}: nothing changed.",
            before.as_str()
        ));
        return Ok(outcome);
    }
    if !request.suspend && state.trial_expired_at.is_some() && !cancels_deletion {
        outcome.warnings.push(
            "Its trial expired: billing may suspend it again unless it gets a plan.".to_owned(),
        );
    }

    // An unsuspend first brings the database to this release's level, but
    // not while it is being moved: `weldsuite migrate` leaves it alone too,
    // and the move migrates the copy when it finishes.
    if !request.suspend && state.has_database {
        if let Some((kind, status)) = active_move(master, &outcome.workspace.id).await? {
            return Err(refused(format!(
                "Its database is being moved ({kind}, {status}): unsuspend it once the move \
                 has finished."
            ))
            .await);
        }
        let pool = tenant(outcome.workspace.id.clone()).await?;
        match bring_up_to_date(&pool, request.dry_run).await {
            Ok((migrations, warning)) => {
                outcome.migrations = migrations;
                outcome.warnings.extend(warning);
            }
            Err(UpToDate::Unreadable(message)) => return Err(StaffError::Refused(message)),
            Err(UpToDate::Failed(message)) => return Err(refused(message).await),
        }
    }
    if request.dry_run {
        return Ok(outcome);
    }

    let details = json!({
        "before": before.as_str(),
        "after": outcome.after.as_str(),
        "scheduledDeletionAt": cancels_deletion
            .then(|| state.scheduled_deletion_at.map(|at| at.to_string()))
            .flatten(),
        "migrations": outcome.migrations,
    });
    let entry = AuditEntry {
        details: Some(details),
        ..entry.clone()
    };
    write(master, &entry, !request.suspend, cancels_deletion).await?;
    outcome.applied = true;
    outcome.warnings.push(
        "Servers cache a workspace for up to five minutes: the change reaches every pod within \
         that time."
            .to_owned(),
    );
    Ok(outcome)
}

/// Why [`bring_up_to_date`] did not.
enum UpToDate {
    /// Its migrations could not be read (a dry run).
    Unreadable(String),
    /// A migration failed.
    Failed(String),
}

/// Migrate the workspace's database to this release (in a dry run, list
/// what would be applied): the migrations, and a warning if it is still not
/// at the journal level.
async fn bring_up_to_date(
    pool: &PgPool,
    dry_run: bool,
) -> Result<(Vec<String>, Option<String>), UpToDate> {
    let journal = Journal::embedded(Folder::Tenant);
    let mut conn = pool.acquire().await.map_err(|error| {
        UpToDate::Unreadable(format!("Its database could not be opened: {error}"))
    })?;
    if dry_run {
        return pending(&mut conn, journal)
            .await
            .map(|migrations| (migrations, None))
            .map_err(|error| {
                UpToDate::Unreadable(format!(
                    "Its database's migrations could not be read: {error}"
                ))
            });
    }
    let migrated = migrate_connection(&mut conn, journal, DatabaseOptions::default())
        .await
        .map_err(|error| {
            UpToDate::Failed(format!(
                "Its database could not be migrated, so it stays suspended: {error}"
            ))
        })?;
    let warning = migrated.journal_gap.map(|gap| {
        format!(
            "Its database is not at the journal level ({gap}); run `weldsuite migrate \
             --apply-skipped`."
        )
    });
    Ok((migrated.applied, warning))
}

/// The master row and its audit row, in one transaction. Cancelling a
/// deletion clears its schedule as the console's "cancel deletion" does.
async fn write(
    master: &PgPool,
    entry: &AuditEntry<'_>,
    active: bool,
    cancels_deletion: bool,
) -> StaffResult<()> {
    use workspaces::Column;
    let mut tx = master.begin().await?;
    let conn = OrmConn::new(&mut tx);
    let mut update = workspaces::Entity::update_many()
        .col_expr(Column::IsActive, Expr::value(active))
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
        .filter(Column::Id.eq(entry.target_id));
    if cancels_deletion {
        let none: Option<PrimitiveDateTime> = None;
        let no_text: Option<String> = None;
        update = update
            .col_expr(Column::ScheduledDeletionAt, Expr::value(none))
            .col_expr(Column::TrialExpiredAt, Expr::value(none))
            .col_expr(Column::DeletionRequestedAt, Expr::value(none))
            .col_expr(Column::DeletionRequestedBy, Expr::value(no_text.clone()))
            .col_expr(Column::DeletionReason, Expr::value(no_text));
    }
    update.exec(&conn).await?;
    audit::record_success(&conn, entry).await?;

    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suspending_and_unsuspending_decide_the_action_and_the_status_after() {
        assert_eq!(
            decide(true, Status::Active),
            ("workspace.suspend", Status::Suspended)
        );
        assert_eq!(
            decide(true, Status::Scheduled),
            ("workspace.suspend", Status::Scheduled),
            "a scheduled deletion stays scheduled"
        );
        assert_eq!(
            decide(false, Status::Suspended),
            ("workspace.unsuspend", Status::Active)
        );
        assert_eq!(
            decide(false, Status::Scheduled),
            ("workspace.deletion_cancel", Status::Active)
        );
    }

    #[test]
    fn a_status_follows_deletion_then_schedule_then_activity() {
        assert_eq!(Status::of(true, false, false), Status::Active);
        assert_eq!(Status::of(false, false, false), Status::Suspended);
        assert_eq!(Status::of(false, true, false), Status::Scheduled);
        assert_eq!(Status::of(false, true, true), Status::Deleted);
        assert_eq!(Status::parse(" Suspended ").ok(), Some(Status::Suspended));
        assert!(Status::parse("paused").is_err());
    }

    #[test]
    fn search_patterns_take_wildcards_literally() {
        assert_eq!(like_pattern(" Acme "), "%acme%");
        assert_eq!(like_pattern("50%_off"), "%50\\%\\_off%");
    }
}
