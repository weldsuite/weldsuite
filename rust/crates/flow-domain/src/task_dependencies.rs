//! Task relation guards (`@weldsuite/flow-domain/task-dependencies`):
//! dependency links (`dependsOn` / `blocks`) with cycle detection and the
//! reciprocal side kept in sync, and the `parentTaskId` / `projectId`
//! checks of a write.
//!
//! A caller without a person behind it (a workspace-wide key) has no per-user
//! project boundary ([`LinkAccess::Unchecked`]); for a person the links stay
//! within the projects they may open ([`LinkAccess::Projects`]).
//!
//! FLOW-015, transition release: the arrays stay and are kept in step with the
//! typed `task_dependencies` rows (a new pair becomes an `fs` / lag 0 row, a
//! pair that has a row keeps its type and lag, a dropped pair loses its row),
//! and cycle detection reads the table as well as the arrays.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use time::PrimitiveDateTime;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{task_dependencies, tasks};

use crate::js::{offset_of_iso, timestamp_of_iso};
use crate::task_tree::soft_delete_task_tree;

/// Why a dependency change was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DependencyFailure {
    /// The task itself is missing (`kind: 'not-found'`).
    NotFound(String),
    /// A bad link (`kind: 'invalid'`): a 400 with the message.
    Invalid(String),
    /// A linked task in a project the caller cannot see (`kind: 'forbidden'`).
    Forbidden(String),
}

impl DependencyFailure {
    pub fn message(&self) -> &str {
        match self {
            Self::NotFound(message) | Self::Invalid(message) | Self::Forbidden(message) => message,
        }
    }
}

/// Which linked tasks a caller may add.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkAccess {
    /// Any live task (no per-user boundary).
    Unchecked,
    /// Tasks without a project, or in one of these projects; `None` is
    /// `projects:scope:all`.
    Projects(Option<Vec<String>>),
}

const LINKED_TASK_DENIED: &str = "You are not a member of a linked task's project";
const CIRCULAR: &str = "Circular dependency detected";

/// The links a body sets; `None` leaves that list as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LinkInput {
    pub depends_on: Option<Vec<String>>,
    pub blocks: Option<Vec<String>>,
}

/// A linked task's side of the change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReciprocalLink {
    pub id: String,
    pub blocks: Option<Vec<String>>,
    pub depends_on: Option<Vec<String>>,
}

/// A predecessor and the task that waits for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DependencyPair {
    pub predecessor_id: String,
    pub successor_id: String,
}

/// A pair that becomes a `task_dependencies` row, with its project.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RowAdd {
    pub predecessor_id: String,
    pub successor_id: String,
    pub project_id: String,
}

/// `DependencyRowChanges`: the rows a change of the two lists implies. A pair
/// that cannot be a row (a task of another project, or none) stays in the
/// arrays only.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DependencyRowChanges {
    pub add: Vec<RowAdd>,
    pub remove: Vec<DependencyPair>,
}

/// What [`commit_dependency_update`] writes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DependencyPlan {
    pub depends_on: Vec<String>,
    pub blocks: Vec<String>,
    pub reciprocal: Vec<ReciprocalLink>,
    pub rows: DependencyRowChanges,
}

/// What changed in a task's two lists.
#[derive(Debug, Clone, Default)]
pub struct LinkDiff {
    pub added_deps: Vec<String>,
    pub removed_deps: Vec<String>,
    pub added_blocks: Vec<String>,
    pub removed_blocks: Vec<String>,
}

/// `SYSTEM_ACTOR`: who a row made by an array write is credited to when the
/// writer did not say.
pub const SYSTEM_ACTOR: &str = "system";

/// The refusals of `/api/task-dependencies`, sent to the client as they are.
pub mod messages {
    pub const SELF: &str = "A task cannot depend on itself";
    pub const NO_PROJECT: &str = "Both tasks must belong to a project";
    pub const DIFFERENT_PROJECTS: &str = "Both tasks must belong to the same project";
    pub const DUPLICATE: &str = "These tasks are already linked";
    pub const CYCLE: &str = "Circular dependency detected";
    pub const LIST_SCOPE: &str = "Give projectId or taskId";
}

/// `withId(ids, id)`: the list with `id` once.
pub fn with_id(ids: &[String], id: &str) -> Vec<String> {
    let mut out = ids.to_vec();
    if !out.iter().any(|entry| entry == id) {
        out.push(id.to_owned());
    }
    out
}

/// `withoutId(ids, id)`.
pub fn without_id(ids: &[String], id: &str) -> Vec<String> {
    ids.iter().filter(|entry| *entry != id).cloned().collect()
}

/// `[...new Set(ids)]`.
pub fn unique(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(ids.len());
    for id in ids {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

/// A `jsonb` string list (`(row.x as string[]) || []`).
pub fn id_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| match item {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// `predecessorsOf(db, taskId)`: what a task waits for, its `dependsOn`
/// array and the predecessors of its `task_dependencies` rows (FLOW-015).
pub async fn predecessors_of(db: &PgPool, task_id: &str) -> Result<Vec<String>, DbErr> {
    let depends_on: Option<Option<Value>> = tasks::Entity::find()
        .select_only()
        .column(tasks::Column::DependsOn)
        .filter(tasks::Column::Id.eq(task_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let rows = predecessor_rows(db, task_id).await?;
    let mut out = unique(&id_list(depends_on.flatten().as_ref()));
    for id in rows {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

/// `select predecessor_id from task_dependencies where successor_id = $1`.
async fn predecessor_rows(db: &PgPool, task_id: &str) -> Result<Vec<String>, DbErr> {
    task_dependencies::Entity::find()
        .select_only()
        .column(task_dependencies::Column::PredecessorId)
        .filter(task_dependencies::Column::SuccessorId.eq(task_id))
        .into_tuple()
        .all(&orm(db))
        .await
}

/// `select id, project_id, deleted_at is not null from tasks where id = any($1)`.
async fn tasks_by_id(
    db: &PgPool,
    ids: &[String],
) -> Result<Vec<(String, Option<String>, bool)>, DbErr> {
    let rows: Vec<(String, Option<String>, Option<PrimitiveDateTime>)> = tasks::Entity::find()
        .select_only()
        .column(tasks::Column::Id)
        .column(tasks::Column::ProjectId)
        .column(tasks::Column::DeletedAt)
        .filter(tasks::Column::Id.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, project_id, deleted_at)| (id, project_id, deleted_at.is_some()))
        .collect())
}

/// `detectCycle(db, taskId, newDependsOn)`: following what each task waits
/// for (the arrays and the table), from `new_depends_on`, reaches `task_id`.
pub async fn detect_cycle(
    db: &PgPool,
    task_id: &str,
    new_depends_on: &[String],
) -> Result<bool, DbErr> {
    let mut visited: Vec<String> = Vec::new();
    let mut queue: std::collections::VecDeque<String> = new_depends_on.iter().cloned().collect();
    while let Some(current) = queue.pop_front() {
        if current == task_id {
            return Ok(true);
        }
        if visited.contains(&current) {
            continue;
        }
        visited.push(current.clone());
        queue.extend(predecessors_of(db, &current).await?);
    }
    Ok(false)
}

/// `wouldCloseCycle(db, predecessorId, successorId)`: does the predecessor
/// already wait, through any chain, for the successor?
pub async fn would_close_cycle(
    db: &PgPool,
    predecessor_id: &str,
    successor_id: &str,
) -> Result<bool, DbErr> {
    detect_cycle(db, successor_id, &[predecessor_id.to_owned()]).await
}

/// `waitsForAfter(db, taskId, newDependsOn, removedDeps)`: what a task waits
/// for once a request is applied: its new `dependsOn` list plus the
/// predecessors of its rows that the request does not drop.
pub async fn waits_for_after(
    db: &PgPool,
    task_id: &str,
    new_depends_on: &[String],
    removed_deps: &[String],
) -> Result<Vec<String>, DbErr> {
    let rows = predecessor_rows(db, task_id).await?;
    let mut out = unique(new_depends_on);
    for id in rows {
        if !removed_deps.contains(&id) && !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

/// `dependencyRowChanges(db, selfId, diff)`: the rows a diff of a task's two
/// lists implies, for pairs inside one project (both tasks live, same
/// non-null project).
pub async fn dependency_row_changes(
    db: &PgPool,
    self_id: &str,
    diff: &LinkDiff,
) -> Result<DependencyRowChanges, DbErr> {
    let mut linked: Vec<String> = Vec::new();
    for list in [
        &diff.added_deps,
        &diff.removed_deps,
        &diff.added_blocks,
        &diff.removed_blocks,
    ] {
        for id in list {
            if !linked.contains(id) {
                linked.push(id.clone());
            }
        }
    }
    if linked.is_empty() {
        return Ok(DependencyRowChanges::default());
    }
    let mut wanted = vec![self_id.to_owned()];
    wanted.extend(linked);
    let rows = tasks_by_id(db, &wanted).await?;
    let project_of = |id: &str| -> Option<String> {
        rows.iter()
            .find(|(row, _, _)| row == id)
            .and_then(|(_, project, deleted)| if *deleted { None } else { project.clone() })
    };
    let self_project = project_of(self_id);
    let same_project = |other: &str| -> Option<String> {
        match (&self_project, project_of(other)) {
            (Some(mine), Some(theirs)) if *mine == theirs => Some(theirs),
            _ => None,
        }
    };
    let mut changes = DependencyRowChanges::default();
    for pred in &diff.added_deps {
        if let Some(project_id) = same_project(pred) {
            changes.add.push(RowAdd {
                predecessor_id: pred.clone(),
                successor_id: self_id.to_owned(),
                project_id,
            });
        }
    }
    for succ in &diff.added_blocks {
        if let Some(project_id) = same_project(succ) {
            changes.add.push(RowAdd {
                predecessor_id: self_id.to_owned(),
                successor_id: succ.clone(),
                project_id,
            });
        }
    }
    for pred in &diff.removed_deps {
        changes.remove.push(DependencyPair {
            predecessor_id: pred.clone(),
            successor_id: self_id.to_owned(),
        });
    }
    for succ in &diff.removed_blocks {
        changes.remove.push(DependencyPair {
            predecessor_id: self_id.to_owned(),
            successor_id: succ.clone(),
        });
    }
    Ok(changes)
}

/// Every added link must be a live task other than `self_id`, in a
/// project the caller may access.
async fn check_links(
    db: &PgPool,
    self_id: Option<&str>,
    added: &[String],
    access: &LinkAccess,
) -> Result<Option<DependencyFailure>, DbErr> {
    if added.is_empty() {
        return Ok(None);
    }
    if self_id.is_some_and(|me| added.iter().any(|id| id == me)) {
        return Ok(Some(DependencyFailure::Invalid(
            "A task cannot depend on or block itself".to_owned(),
        )));
    }
    let rows = tasks_by_id(db, added).await?;
    for linked in added {
        let live = rows.iter().any(|(id, _, deleted)| id == linked && !deleted);
        if !live {
            return Ok(Some(DependencyFailure::Invalid(format!(
                "Linked task {linked} not found"
            ))));
        }
    }
    if let LinkAccess::Projects(Some(accessible)) = access
        && rows.iter().any(|(_, project, _)| {
            project.as_deref().is_some_and(|project| {
                !project.is_empty() && !accessible.iter().any(|a| a == project)
            })
        })
    {
        return Ok(Some(DependencyFailure::Forbidden(
            LINKED_TASK_DENIED.to_owned(),
        )));
    }
    Ok(None)
}

async fn any_cycle(db: &PgPool, blocked: &[String], depends_on: &[String]) -> Result<bool, DbErr> {
    for blocked_id in blocked {
        if detect_cycle(db, blocked_id, depends_on).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `checkNewTaskLinks(db, input)`: the links of a task about to be
/// created exist, are open to the caller and close no cycle.
pub async fn check_new_task_links(
    db: &PgPool,
    input: &LinkInput,
    access: &LinkAccess,
) -> Result<Option<DependencyFailure>, DbErr> {
    let depends_on = unique(input.depends_on.as_deref().unwrap_or_default());
    let blocks = unique(input.blocks.as_deref().unwrap_or_default());
    let mut all = depends_on.clone();
    all.extend(blocks.iter().cloned());
    if let Some(failure) = check_links(db, None, &all, access).await? {
        return Ok(Some(failure));
    }
    if depends_on.iter().any(|id| blocks.contains(id))
        || any_cycle(db, &blocks, &depends_on).await?
    {
        return Ok(Some(DependencyFailure::Invalid(CIRCULAR.to_owned())));
    }
    Ok(None)
}

/// `planDependencyUpdate(db, id, input)`: the new lists and the
/// reciprocal rows, once the added links pass (existence, access,
/// cycles). Writes nothing.
#[allow(clippy::too_many_lines)]
pub async fn plan_dependency_update(
    db: &PgPool,
    id: &str,
    input: &LinkInput,
    access: &LinkAccess,
) -> Result<Result<DependencyPlan, DependencyFailure>, DbErr> {
    let current: Option<(Option<Value>, Option<Value>)> = tasks::Entity::find()
        .select_only()
        .column(tasks::Column::DependsOn)
        .column(tasks::Column::Blocks)
        .filter(tasks::Column::Id.eq(id))
        .filter(tasks::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some((old_depends_on, old_blocks)) = current else {
        return Ok(Err(DependencyFailure::NotFound(format!(
            "Task {id} not found"
        ))));
    };
    let old_depends_on = id_list(old_depends_on.as_ref());
    let old_blocks = id_list(old_blocks.as_ref());
    let new_depends_on = input
        .depends_on
        .as_deref()
        .map_or_else(|| old_depends_on.clone(), unique);
    let new_blocks = input
        .blocks
        .as_deref()
        .map_or_else(|| old_blocks.clone(), unique);

    let minus = |a: &[String], b: &[String]| -> Vec<String> {
        a.iter().filter(|x| !b.contains(x)).cloned().collect()
    };
    let added_deps = minus(&new_depends_on, &old_depends_on);
    let removed_deps = minus(&old_depends_on, &new_depends_on);
    let added_blocks = minus(&new_blocks, &old_blocks);
    let removed_blocks = minus(&old_blocks, &new_blocks);

    let mut added = added_deps.clone();
    added.extend(added_blocks.iter().cloned());
    if let Some(failure) = check_links(db, Some(id), &added, access).await? {
        return Ok(Err(failure));
    }
    // A new `blocks` edge closes a cycle when the blocked task is reachable
    // from what this task waits for once the request is applied (its new
    // `dependsOn` plus the rows the request does not drop).
    let cyclic = (!added_deps.is_empty() && detect_cycle(db, id, &added_deps).await?)
        || (!added_blocks.is_empty() && {
            let waits_for = waits_for_after(db, id, &new_depends_on, &removed_deps).await?;
            any_cycle(db, &added_blocks, &waits_for).await?
        });
    if cyclic {
        return Ok(Err(DependencyFailure::Invalid(CIRCULAR.to_owned())));
    }

    let mut linked: Vec<String> = Vec::new();
    for list in [&added_deps, &removed_deps, &added_blocks, &removed_blocks] {
        for linked_id in list {
            if !linked.contains(linked_id) {
                linked.push(linked_id.clone());
            }
        }
    }
    let mut reciprocal = Vec::new();
    if !linked.is_empty() {
        let rows: Vec<(String, Option<Value>, Option<Value>)> = tasks::Entity::find()
            .select_only()
            .column(tasks::Column::Id)
            .column(tasks::Column::Blocks)
            .column(tasks::Column::DependsOn)
            .filter(tasks::Column::Id.is_in(&linked))
            .into_tuple()
            .all(&orm(db))
            .await?;
        let with_self = |ids: Vec<String>| {
            let mut ids = unique(&ids);
            if !ids.iter().any(|x| x == id) {
                ids.push(id.to_owned());
            }
            ids
        };
        let without_self =
            |ids: Vec<String>| ids.into_iter().filter(|x| x != id).collect::<Vec<_>>();
        for (row_id, blocks, depends_on) in rows {
            let row_blocks = id_list(blocks.as_ref());
            let row_depends_on = id_list(depends_on.as_ref());
            let mut link = ReciprocalLink {
                id: row_id.clone(),
                blocks: None,
                depends_on: None,
            };
            if added_deps.contains(&row_id) {
                link.blocks = Some(with_self(row_blocks.clone()));
            }
            if removed_deps.contains(&row_id) {
                link.blocks = Some(without_self(row_blocks.clone()));
            }
            if added_blocks.contains(&row_id) {
                link.depends_on = Some(with_self(row_depends_on.clone()));
            }
            if removed_blocks.contains(&row_id) {
                link.depends_on = Some(without_self(row_depends_on.clone()));
            }
            reciprocal.push(link);
        }
    }
    let rows = dependency_row_changes(
        db,
        id,
        &LinkDiff {
            added_deps,
            removed_deps,
            added_blocks,
            removed_blocks,
        },
    )
    .await?;
    Ok(Ok(DependencyPlan {
        depends_on: new_depends_on,
        blocks: new_blocks,
        reciprocal,
        rows,
    }))
}

/// `$n::timestamp` and `$n::timestamptz` of the `now` a writer passes (an
/// ISO timestamp).
fn stamps(now: &str) -> Result<(PrimitiveDateTime, time::OffsetDateTime), DbErr> {
    match (timestamp_of_iso(now), offset_of_iso(now)) {
        (Some(stamp), Some(stamptz)) => Ok((stamp, stamptz)),
        _ => Err(DbErr::Type(format!(
            "invalid input syntax for type timestamp: \"{now}\""
        ))),
    }
}

/// The reciprocal rows, the task's own lists and the typed rows they imply, on
/// a transaction the caller opened (it may write the task's other columns on
/// it too). `now` is the `updatedAt` written; `user_id` the creator of new
/// rows (`dependencyRowStatements`).
pub async fn write_dependency_rows(
    conn: &impl ConnectionTrait,
    id: &str,
    plan: &DependencyPlan,
    now: &str,
    user_id: &str,
) -> Result<(), DbErr> {
    let (stamp, _) = stamps(now)?;
    for link in &plan.reciprocal {
        // Only the side that changes is written.
        let mut update = tasks::Entity::update_many();
        if let Some(blocks) = &link.blocks {
            update = update.col_expr(tasks::Column::Blocks, Expr::val(serde_json::json!(blocks)));
        }
        if let Some(depends_on) = &link.depends_on {
            update = update.col_expr(
                tasks::Column::DependsOn,
                Expr::val(serde_json::json!(depends_on)),
            );
        }
        update
            .col_expr(tasks::Column::UpdatedAt, Expr::val(stamp))
            .filter(tasks::Column::Id.eq(&link.id))
            .exec(conn)
            .await?;
    }
    tasks::Entity::update_many()
        .col_expr(
            tasks::Column::DependsOn,
            Expr::val(serde_json::json!(plan.depends_on)),
        )
        .col_expr(
            tasks::Column::Blocks,
            Expr::val(serde_json::json!(plan.blocks)),
        )
        .col_expr(tasks::Column::UpdatedAt, Expr::val(stamp))
        .filter(tasks::Column::Id.eq(id))
        .filter(tasks::Column::DeletedAt.is_null())
        .exec(conn)
        .await?;
    write_typed_rows(conn, &plan.rows, now, user_id).await
}

/// `dependencyRowStatements`: new pairs are inserted as `fs` / lag 0 and left
/// alone when they already have a row; dropped pairs are deleted.
pub async fn write_typed_rows(
    conn: &impl ConnectionTrait,
    changes: &DependencyRowChanges,
    now: &str,
    user_id: &str,
) -> Result<(), DbErr> {
    let (_, stamptz) = stamps(now)?;
    for pair in &changes.add {
        task_dependencies::Entity::insert(task_dependencies::ActiveModel {
            id: Set(generate_id("tdp")),
            project_id: Set(pair.project_id.clone()),
            predecessor_id: Set(pair.predecessor_id.clone()),
            successor_id: Set(pair.successor_id.clone()),
            type_: Set("fs".to_owned()),
            lag_days: Set(0),
            created_by: Set(user_id.to_owned()),
            created_at: Set(stamptz),
            updated_at: Set(stamptz),
        })
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(conn)
        .await?;
    }
    for pair in &changes.remove {
        task_dependencies::Entity::delete_many()
            .filter(task_dependencies::Column::PredecessorId.eq(&pair.predecessor_id))
            .filter(task_dependencies::Column::SuccessorId.eq(&pair.successor_id))
            .exec(conn)
            .await?;
    }
    Ok(())
}

/// `commitDependencyUpdate(db, id, plan, {}, userId)`: the plan as one
/// transaction.
pub async fn commit_dependency_update(
    db: &PgPool,
    id: &str,
    plan: &DependencyPlan,
    user_id: &str,
) -> Result<(), DbErr> {
    let now = iso_timestamp(time::OffsetDateTime::now_utc());
    let mut tx = db.begin().await.map_err(orm_error)?;
    write_dependency_rows(&OrmConn::new(&mut tx), id, plan, &now, user_id).await?;
    tx.commit().await.map_err(orm_error)
}

/// `linkCreatedTask(db, id, input)`: the links of a task just created;
/// when they cannot be written the task is taken back out (soft-deleted)
/// and the failure returned.
pub async fn link_created_task(
    db: &PgPool,
    id: &str,
    input: &LinkInput,
    user_id: &str,
) -> Result<Option<DependencyFailure>, DbErr> {
    let planned = async {
        match plan_dependency_update(db, id, input, &LinkAccess::Unchecked).await? {
            Ok(plan) => commit_dependency_update(db, id, &plan, user_id)
                .await
                .map(|()| None),
            Err(failure) => Ok(Some(failure)),
        }
    }
    .await;
    match planned {
        Ok(None) => Ok(None),
        Ok(Some(failure)) => {
            let _ = soft_delete_task_tree(db, id).await;
            Ok(Some(failure))
        }
        Err(error) => {
            let _ = soft_delete_task_tree(db, id).await;
            Err(error)
        }
    }
}

/// `isDescendantOf(db, candidateId, ancestorId)`: the candidate is the
/// ancestor or sits below it (its parent chain, at most 100 steps).
pub async fn is_descendant_of(
    db: &PgPool,
    candidate_id: &str,
    ancestor_id: &str,
) -> Result<bool, DbErr> {
    let mut seen: Vec<String> = Vec::new();
    let mut cursor = Some(candidate_id.to_owned());
    for _ in 0..100 {
        let Some(current) = cursor.filter(|id| !id.is_empty()) else {
            return Ok(false);
        };
        if current == ancestor_id {
            return Ok(true);
        }
        if seen.contains(&current) {
            return Ok(false);
        }
        let parent: Option<Option<String>> = tasks::Entity::find()
            .select_only()
            .column(tasks::Column::ParentTaskId)
            .filter(tasks::Column::Id.eq(&current))
            .into_tuple()
            .one(&orm(db))
            .await?;
        seen.push(current);
        cursor = parent.flatten();
    }
    Ok(false)
}

/// The parent a write checks: `parentTaskId` absent, `null` or set.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParentChange {
    Absent,
    Null,
    Set(String),
}

/// The new parent's own checks, shared by flow-api's PATCH and
/// [`validate_task_relations`]: a live task of `project_id`, not the task
/// itself or one of its descendants. `None` when fine.
pub async fn parent_error(
    db: &PgPool,
    id: Option<&str>,
    current_parent: Option<&str>,
    project_id: Option<&str>,
    parent: &ParentChange,
) -> Result<Option<String>, DbErr> {
    let ParentChange::Set(parent_id) = parent else {
        return Ok(None);
    };
    if Some(parent_id.as_str()) == current_parent {
        return Ok(None);
    }
    if id == Some(parent_id.as_str()) {
        return Ok(Some("A task cannot be its own parent".to_owned()));
    }
    let row: Option<(Option<String>, Option<PrimitiveDateTime>)> = tasks::Entity::find()
        .select_only()
        .column(tasks::Column::ProjectId)
        .column(tasks::Column::DeletedAt)
        .filter(tasks::Column::Id.eq(parent_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some((parent_project, None)) = row else {
        return Ok(Some(format!("Parent task {parent_id} not found")));
    };
    if parent_project.as_deref() != project_id {
        return Ok(Some(
            "Parent task must belong to the same project".to_owned(),
        ));
    }
    if let Some(id) = id
        && is_descendant_of(db, parent_id, id).await?
    {
        return Ok(Some(
            "Cannot move a task under itself or one of its subtasks".to_owned(),
        ));
    }
    Ok(None)
}

/// `validateTaskRelations(db, existing, id, data)`: a PATCH may only
/// repeat the task's project; a changed parent must pass
/// [`parent_error`]. `existing` is `(projectId, parentTaskId)`, `None` on
/// create; `project` is the body's `projectId` (`None` absent,
/// `Some(None)` null).
pub async fn validate_task_relations(
    db: &PgPool,
    existing: Option<(Option<&str>, Option<&str>)>,
    id: Option<&str>,
    project: Option<Option<&str>>,
    parent: &ParentChange,
) -> Result<Option<String>, DbErr> {
    let current_project = existing.and_then(|(project, _)| project);
    if existing.is_some()
        && let Some(sent) = project
        && sent != current_project
    {
        return Ok(Some("projectId cannot be changed with PATCH".to_owned()));
    }
    let project_id = if existing.is_some() {
        current_project
    } else {
        project.flatten()
    };
    let current_parent = existing.and_then(|(_, parent)| parent);
    parent_error(db, id, current_parent, project_id, parent).await
}
