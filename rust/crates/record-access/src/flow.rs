//! WeldFlow's records: a project opens to `projects:scope:all`, its manager
//! and its active members (ADR FLOW-001); a project's task opens to those
//! who may open the project, a task without one to the people involved in it.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{project_members, projects, tasks};

use crate::{Can, string_list, unique_ids};

/// Live projects the user may open: `projects:scope:all`, the manager, or an
/// active member.
pub(crate) async fn visible_projects(
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    project_ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    let scope_all = can.can("projects:scope:all").await?;
    open_project_ids(db, user_id, project_ids, scope_all).await
}

/// `select id, project_manager_id from projects where id = any($1) and
/// deleted_at is null`.
async fn live_projects(
    db: &PgPool,
    project_ids: &[String],
) -> Result<Vec<(String, Option<String>)>, DbErr> {
    projects::Entity::find()
        .select_only()
        .columns([projects::Column::Id, projects::Column::ProjectManagerId])
        .filter(projects::Column::Id.is_in(project_ids.iter().map(String::as_str)))
        .filter(projects::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
}

/// Of `project_ids`, those the user is an active member of.
async fn member_of_projects(
    db: &PgPool,
    user_id: &str,
    project_ids: &[String],
) -> Result<Vec<String>, DbErr> {
    project_members::Entity::find()
        .select_only()
        .column(project_members::Column::ProjectId)
        .filter(project_members::Column::ProjectId.is_in(project_ids.iter().map(String::as_str)))
        .filter(project_members::Column::UserId.eq(user_id))
        .filter(project_members::Column::IsActive.eq(true))
        .filter(project_members::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
}

/// `openProjectIds`: of `project_ids`, the live ones the user may open.
async fn open_project_ids(
    db: &PgPool,
    user_id: &str,
    project_ids: &[String],
    scope_all: bool,
) -> Result<HashSet<String>, DbErr> {
    let live = live_projects(db, project_ids).await?;
    let mut open = HashSet::new();
    let mut others = Vec::new();
    for (id, manager) in live {
        if scope_all || manager.as_deref() == Some(user_id) {
            open.insert(id);
        } else {
            others.push(id);
        }
    }
    if others.is_empty() {
        return Ok(open);
    }
    open.extend(member_of_projects(db, user_id, &others).await?);
    Ok(open)
}

/// A project task opens to those who may open its project; a task without
/// one to the people involved in it (assignee, reporter, watcher).
pub(crate) async fn visible_tasks(
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    entity_ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    type TaskRow = (
        String,
        Option<String>,
        Option<Value>,
        Option<String>,
        Option<Value>,
        Option<String>,
    );
    let rows: Vec<TaskRow> = tasks::Entity::find()
        .select_only()
        .columns([
            tasks::Column::Id,
            tasks::Column::AssigneeId,
            tasks::Column::AssigneeIds,
            tasks::Column::ReporterId,
            tasks::Column::Watchers,
            tasks::Column::ProjectId,
        ])
        .filter(tasks::Column::Id.is_in(entity_ids.iter().map(String::as_str)))
        .filter(tasks::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut visible = HashSet::new();
    let mut via_project: Vec<(String, String)> = Vec::new();
    for (id, assignee, assignees, reporter, watchers, project) in rows {
        if let Some(project) = project.filter(|p| !p.is_empty()) {
            via_project.push((id, project));
            continue;
        }
        let involved = assignee.as_deref() == Some(user_id)
            || reporter.as_deref() == Some(user_id)
            || string_list(&assignees.unwrap_or(Value::Null))
                .iter()
                .any(|a| a == user_id)
            || string_list(&watchers.unwrap_or(Value::Null))
                .iter()
                .any(|w| w == user_id);
        if involved {
            visible.insert(id);
        }
    }
    if !via_project.is_empty() {
        let project_ids: Vec<String> = unique_ids(
            &via_project
                .iter()
                .map(|(_, p)| p.clone())
                .collect::<Vec<_>>(),
        );
        let open = visible_projects(db, user_id, can, &project_ids).await?;
        for (id, project) in via_project {
            if open.contains(&project) {
                visible.insert(id);
            }
        }
    }
    Ok(visible)
}
