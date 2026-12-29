//! The task a `WeldHR` checklist task puts in someone's `WeldFlow`:
//! `tasks.source_type` is [`HR_TASK_SOURCE`], `source_id` the checklist
//! task's id. `WeldHR` makes and follows it (the hr module's `flow_tasks`).
//!
//! Tasks without a project are open to every `tasks:read` holder (ADR
//! FLOW-002). These are not: their titles say who is joining or leaving, and
//! completing the last one of an offboarding ends the employment. Outside a
//! project only the people on the task may open it ([`may_open_hr_task`],
//! [`hr_tasks_open_to`]); someone who moves it into a project shares it with
//! that project.

use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{hr_checklist_tasks, hr_checklists, hr_employees, tasks};

/// `tasks.source_type` of a `WeldHR` checklist task.
pub const HR_TASK_SOURCE: &str = "hr_checklist_task";

/// What every such task's id starts with. Generated ids hold one underscore,
/// so an event's entity id tells whether it is about one of these.
pub const HR_TASK_ID_PREFIX: &str = "task_hr_";

/// The id of the one task a checklist task has, so two requests that make it
/// at the same time make one.
pub fn hr_task_id(checklist_task_id: &str) -> String {
    let own = checklist_task_id
        .strip_prefix("hrtsk_")
        .unwrap_or(checklist_task_id);
    format!("{HR_TASK_ID_PREFIX}{own}")
}

/// The tasks `user_id` may see as far as `WeldHR` is concerned: every other
/// task, and the HR tasks they are on (assignee or reporter) or that sit in a
/// project, which has its own rule.
pub fn hr_tasks_open_to(user_id: &str) -> Condition {
    use tasks::Column;
    Condition::any()
        .add(Column::SourceType.is_null())
        .add(Column::SourceType.ne(HR_TASK_SOURCE))
        .add(Column::ProjectId.is_not_null())
        .add(Column::AssigneeId.eq(user_id))
        .add(Column::ReporterId.eq(user_id))
        .add(PgExpr::contains(
            Expr::col((tasks::Entity, Column::AssigneeIds)),
            json!([user_id]),
        ))
}

/// [`hr_tasks_open_to`] for one task by id; true for an id without a task.
pub async fn may_open_hr_task(db: &PgPool, user_id: &str, task_id: &str) -> Result<bool, DbErr> {
    let db = &orm(db);
    let task = || {
        tasks::Entity::find()
            .select_only()
            .column(tasks::Column::Id)
            .filter(tasks::Column::Id.eq(task_id))
    };
    // Asked for rather than negated: a null assignee makes the condition
    // null, and so does its negation.
    let open: Option<String> = task()
        .filter(hr_tasks_open_to(user_id))
        .into_tuple()
        .one(db)
        .await?;
    if open.is_some() {
        return Ok(true);
    }
    let exists: Option<String> = task().into_tuple().one(db).await?;
    Ok(exists.is_none())
}

/// Where an HR task comes from, for the task's detail: `{ checklistName,
/// checklistKind, employeeId, employeeName, own }`, `own` when it is about the
/// viewer. `None` when the task isn't one, or its checklist is gone.
pub async fn hr_task_source(
    db: &PgPool,
    task: &Value,
    viewer: &str,
) -> Result<Option<Value>, DbErr> {
    if task["sourceType"] != HR_TASK_SOURCE {
        return Ok(None);
    }
    let Some(source_id) = task["sourceId"].as_str() else {
        return Ok(None);
    };
    let db = &orm(db);
    let Some(hr_task) = hr_checklist_tasks::Entity::find_by_id(source_id.to_owned())
        .one(db)
        .await?
    else {
        return Ok(None);
    };
    let checklist = hr_checklists::Entity::find_by_id(hr_task.checklist_id)
        .one(db)
        .await?;
    let employee = hr_employees::Entity::find_by_id(hr_task.employee_id)
        .filter(hr_employees::Column::DeletedAt.is_null())
        .one(db)
        .await?;
    let (Some(checklist), Some(employee)) = (checklist, employee) else {
        return Ok(None);
    };
    Ok(Some(json!({
        "checklistName": checklist.name,
        "checklistKind": checklist.kind,
        "employeeId": employee.id,
        "employeeName": employee_name(&employee),
        "own": employee.user_id.as_deref() == Some(viewer),
    })))
}

/// An employee as `WeldHR` names them: the preferred name for the first name.
pub fn employee_name(employee: &hr_employees::Model) -> String {
    let first = employee
        .preferred_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(&employee.first_name);
    format!("{first} {}", employee.last_name).trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_id_follows_from_the_checklist_task() {
        assert_eq!(
            hr_task_id("hrtsk_mwx9i0s3uuri7bgf"),
            "task_hr_mwx9i0s3uuri7bgf"
        );
        assert!(hr_task_id("other").starts_with(HR_TASK_ID_PREFIX));
        assert!(!weldsuite_kit::generate_id("task").starts_with(HR_TASK_ID_PREFIX));
    }
}
