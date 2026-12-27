//! Checklist tasks in `WeldFlow`. A task someone has to do (the one it is
//! assigned to, or the employee themselves) is a task in their `WeldFlow`
//! as well: a row of `tasks` whose source is the checklist task
//! (`weldsuite_flow_domain::hr_tasks`).
//!
//! - **`WeldHR` to `WeldFlow`** happens in the request that changes the
//!   checklist: [`follow_checklist`] makes the missing tasks and closes the
//!   ones nobody has any more, and passes on what the request changed in one
//!   task. Only what changed: a title, a due date or an assignee someone
//!   edited in `WeldFlow` stays until `WeldHR` changes that same thing.
//! - **`WeldFlow` to `WeldHR`** goes over the entity events, since tasks are
//!   completed from many places (`WeldFlow`, the public API, workflows,
//!   agents): [`HrTasksSubscriber`] completes or reopens the checklist task.
//!   Both sides write only a difference, so the events of one write find
//!   nothing left to do on the other side.
//!
//! The checklist is what counts: a failure here is logged and never fails
//! the `WeldHR` request, and the next change to the checklist makes up for it.

use std::sync::Arc;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, ExprTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_calendar_domain::{cancel_calendar_event, confirm_calendar_event};
use weldsuite_catalogs::entity_events::{
    HR_CHECKLIST_UPDATED, PROJECT_TASK_COMPLETED, PROJECT_TASK_CREATED, PROJECT_TASK_DELETED,
    PROJECT_TASK_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_flow_domain::analytics::task_analytics_payload;
use weldsuite_flow_domain::hr_tasks::{
    HR_TASK_ID_PREFIX, HR_TASK_SOURCE, employee_name, hr_task_id,
};
use weldsuite_flow_domain::stage::stage_for_status;
use weldsuite_flow_domain::task_tree::{removed_event_data, soft_delete_task_tree};
use weldsuite_flow_domain::tasks::create_task_once;
use weldsuite_ports::{BatchHandler, BoxFuture, Delivery, Disposition};
use weldsuite_schema::tenant::{
    hr_checklist_tasks as hr_tasks, hr_checklists as checklists, hr_employees as employees, tasks,
};
use weldsuite_subscribers::{HubEvent, Tenants};

use crate::employees::to_json;
use crate::lifecycle::{TaskChange, TaskPatch, outcome_events, update_task};
use crate::{Caller, HrError, HrState};

/// The durable consumer's name.
pub const HR_TASKS_CONSUMER: &str = "hr-tasks";

/// The events that can complete or reopen a checklist task.
pub const HR_TASKS_TOPICS: &[&str] = &["project_task:completed", "project_task:updated"];

// ---------------------------------------------------------------------------
// WeldHR to WeldFlow
// ---------------------------------------------------------------------------

/// Bring the `WeldFlow` tasks of a checklist in line with it. `change` is the
/// task this request changed, whose changed fields are passed on.
pub(crate) async fn follow_checklist(
    state: &HrState,
    caller: &Caller,
    checklist_id: &str,
    change: Option<&TaskChange>,
) {
    if let Err(error) = try_follow(state, caller, checklist_id, change).await {
        tracing::error!(
            ?error,
            checklist_id,
            "hr: the WeldFlow tasks did not follow"
        );
    }
}

/// [`follow_checklist`] for the running checklists of an employee.
pub(crate) async fn follow_employee(state: &HrState, caller: &Caller, employee_id: &str) {
    let running: Result<Vec<String>, DbErr> = checklists::Entity::find()
        .select_only()
        .column(checklists::Column::Id)
        .filter(checklists::Column::EmployeeId.eq(employee_id))
        .filter(checklists::Column::Status.eq("in_progress"))
        .into_tuple()
        .all(&orm(&caller.db))
        .await;
    match running {
        Ok(ids) => {
            for id in ids {
                follow_checklist(state, caller, &id, None).await;
            }
        }
        Err(error) => {
            tracing::error!(%error, employee_id, "hr: the WeldFlow tasks did not follow");
        }
    }
}

/// The employee is another workspace member now: the open tasks they do
/// themselves move along. That includes the ones from before they were a
/// member, which name nobody.
pub(crate) async fn employee_relinked(
    state: &HrState,
    caller: &Caller,
    before: &Value,
    after: &Value,
) {
    let employee_id = after["id"].as_str().unwrap_or_default();
    if let (Some(old), Some(new)) = (before["userId"].as_str(), after["userId"].as_str()) {
        let moved = async {
            let own: Vec<hr_tasks::Model> = hr_tasks::Entity::find()
                .filter(hr_tasks::Column::EmployeeId.eq(employee_id))
                .filter(
                    Condition::any()
                        .add(hr_tasks::Column::AssigneeUserId.eq(old))
                        .add(
                            hr_tasks::Column::AssigneeUserId
                                .is_null()
                                .and(hr_tasks::Column::AssigneeRole.eq("employee")),
                        ),
                )
                .filter(hr_tasks::Column::CompletedAt.is_null())
                .all(&orm(&caller.db))
                .await?;
            for task in own {
                let patch = TaskPatch {
                    assignee_user_id: weldsuite_kit::validation::Field::Set(new.to_owned()),
                    ..TaskPatch::default()
                };
                let (change, _) =
                    update_task(&caller.db, &task.id, &patch, &caller.user_id).await?;
                try_follow(state, caller, &task.checklist_id, Some(&change)).await?;
            }
            Ok::<_, HrError>(())
        };
        if let Err(error) = moved.await {
            tracing::error!(?error, employee_id, "hr: the tasks did not move along");
        }
    }
    follow_employee(state, caller, employee_id).await;
}

/// The checklist tasks are gone: so are their `WeldFlow` tasks.
pub(crate) async fn remove(state: &HrState, caller: &Caller, checklist_task_ids: &[String]) {
    let removed = async {
        let linked: Vec<tasks::Model> = tasks::Entity::find()
            .filter(tasks::Column::SourceType.eq(HR_TASK_SOURCE))
            .filter(tasks::Column::SourceId.is_in(checklist_task_ids))
            .filter(tasks::Column::DeletedAt.is_null())
            .all(&orm(&caller.db))
            .await?;
        for task in linked {
            delete(state, caller, &task.id).await?;
        }
        Ok::<_, DbErr>(())
    };
    if let Err(error) = removed.await {
        tracing::error!(%error, "hr: the WeldFlow tasks were not removed");
    }
}

async fn try_follow(
    state: &HrState,
    caller: &Caller,
    checklist_id: &str,
    change: Option<&TaskChange>,
) -> Result<(), HrError> {
    let db = &orm(&caller.db);
    let Some(checklist) = checklists::Entity::find_by_id(checklist_id.to_owned())
        .one(db)
        .await?
    else {
        return Ok(());
    };
    let employee = employees::Entity::find_by_id(checklist.employee_id.clone())
        .filter(employees::Column::DeletedAt.is_null())
        .one(db)
        .await?;
    let rows = hr_tasks::Entity::find()
        .filter(hr_tasks::Column::ChecklistId.eq(checklist_id))
        .all(db)
        .await?;
    let mut linked: std::collections::HashMap<String, tasks::Model> = tasks::Entity::find()
        .filter(tasks::Column::SourceType.eq(HR_TASK_SOURCE))
        .filter(tasks::Column::SourceId.is_in(rows.iter().map(|row| row.id.as_str())))
        .all(db)
        .await?
        .into_iter()
        .filter_map(|task| Some((task.source_id.clone()?, task)))
        .collect();
    for row in &rows {
        let change = change.filter(|change| change.after["id"] == row.id.as_str());
        let who = employee.as_ref().and_then(|employee| doer(row, employee));
        match (linked.remove(&row.id), who, employee.as_ref()) {
            (None, Some(who), Some(employee)) => {
                if row.completed_at.is_none() && checklist.status == "in_progress" {
                    create(state, caller, &checklist, employee, row, &who).await?;
                }
            }
            (Some(task), Some(who), Some(employee)) => {
                if checklist.status == "cancelled" {
                    cancel(state, caller, &task).await?;
                } else {
                    update(state, caller, employee, row, &task, &who, change).await?;
                }
            }
            (Some(task), _, _) => {
                if checklist.status == "cancelled" {
                    cancel(state, caller, &task).await?;
                } else {
                    take_away(state, caller, &task).await?;
                }
            }
            (None, _, _) => {}
        }
    }
    Ok(())
}

/// Who has to do a checklist task: the member it is assigned to, else the
/// employee when it is theirs. Nobody when the employee may not see it, or
/// for someone who has not joined the workspace yet.
fn doer(task: &hr_tasks::Model, employee: &employees::Model) -> Option<String> {
    let member = |id: &Option<String>| {
        id.clone().filter(|id| {
            !id.is_empty() && !id.starts_with("invited_") && !id.starts_with("pending_clerk_")
        })
    };
    let own = member(&employee.user_id);
    let who = member(&task.assignee_user_id)
        .or_else(|| own.clone().filter(|_| task.assignee_role == "employee"))?;
    (own.as_ref() != Some(&who) || task.visible_to_employee).then_some(who)
}

/// The task's title for `who`: with the employee's name, unless it is about
/// themselves. A manager with three new hires has to tell them apart.
fn title(task: &hr_tasks::Model, employee: &employees::Model, who: &str) -> String {
    if employee.user_id.as_deref() == Some(who) {
        task.title.clone()
    } else {
        format!("{} · {}", task.title, employee_name(employee))
    }
}

fn publish(
    state: &HrState,
    caller: &Caller,
    event: weldsuite_catalogs::entity_events::EventName,
    task: &Value,
    changes: Option<Map<String, Value>>,
) {
    let id = task["id"].as_str().unwrap_or_default();
    let mut entity_event = EntityEvent::new(
        event,
        id,
        task_analytics_payload(task, &Value::Null, now_ms()),
    );
    if let Some(changes) = changes {
        entity_event = entity_event.with_changes(changes);
    }
    caller.send(state, entity_event);
}

fn now_ms() -> i64 {
    i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or(i64::MAX)
}

async fn create(
    state: &HrState,
    caller: &Caller,
    checklist: &checklists::Model,
    employee: &employees::Model,
    row: &hr_tasks::Model,
    who: &str,
) -> Result<(), HrError> {
    let data = json!({
        "title": title(row, employee, who),
        "description": row.description,
        // Midnight UTC is that plain day in every time zone.
        "dueDate": row.due_date.map(|day| format!("{day}T00:00:00.000Z")),
        "assigneeId": who,
        "reporterId": checklist.started_by,
        "isBillable": false,
        "sourceType": HR_TASK_SOURCE,
        "sourceId": row.id,
    });
    let Value::Object(data) = data else {
        return Ok(());
    };
    let created = create_task_once(
        &caller.db,
        &data,
        None,
        &caller.user_id,
        &hr_task_id(&row.id),
    )
    .await
    .map_err(|error| HrError::internal(error.to_string()))?;
    if let Some(created) = created {
        publish(state, caller, PROJECT_TASK_CREATED, &created.row, None);
    }
    Ok(())
}

/// Pass on what `change` changed, and give the task back to someone it was
/// taken from ([`take_away`]).
async fn update(
    state: &HrState,
    caller: &Caller,
    employee: &employees::Model,
    row: &hr_tasks::Model,
    task: &tasks::Model,
    who: &str,
    change: Option<&TaskChange>,
) -> Result<(), HrError> {
    use tasks::Column;
    let changed = |keys: &[&str]| {
        change.is_some_and(|change| {
            keys.iter()
                .any(|key| change.before[key] != change.after[key])
        })
    };
    let taken = task.assignee_id.is_none();
    // Deleted in WeldFlow by the person themselves: only a new assignment
    // brings it back.
    let assigned = changed(&["assigneeUserId", "assigneeRole", "visibleToEmployee"])
        && task.assignee_id.as_deref() != Some(who);
    let back = task.deleted_at.is_some() && (taken || assigned) && row.completed_at.is_none();
    if task.deleted_at.is_some() && !back {
        return Ok(());
    }
    let mut set = tasks::Entity::update_many();
    let mut changes = Map::new();
    let mut note = |key: &str, old: Value, new: Value| {
        let differs = old != new;
        if differs {
            changes.insert(key.to_owned(), json!({ "old": old, "new": new }));
        }
        differs
    };
    let new_assignee =
        (taken || assigned) && note("assigneeId", json!(task.assignee_id), json!(who));
    if new_assignee {
        set = set
            .col_expr(Column::AssigneeId, Expr::value(who))
            .col_expr(Column::AssigneeIds, Expr::value(json!([who])));
    }
    if new_assignee || changed(&["title"]) || back {
        let title = title(row, employee, who);
        if note("title", json!(task.title), json!(title)) {
            set = set.col_expr(Column::Title, Expr::value(title));
        }
    }
    if (changed(&["description"]) || back)
        && note(
            "description",
            json!(task.description),
            json!(row.description),
        )
    {
        set = set.col_expr(Column::Description, Expr::value(row.description.clone()));
    }
    let due = row.due_date.map(time::Date::midnight);
    if (changed(&["dueDate"]) || back) && due != task.due_date {
        let day = |at: Option<time::PrimitiveDateTime>| json!(at.map(|at| at.date().to_string()));
        note("dueDate", day(task.due_date), day(due));
        set = set.col_expr(Column::DueDate, Expr::value(due));
    }
    let status = if back {
        Some("todo")
    } else if row.completed_at.is_some() && changed(&["completedAt"]) && task.status != "done" {
        Some("done")
    } else if row.completed_at.is_none() && changed(&["completedAt"]) && task.status == "done" {
        Some("todo")
    } else {
        None
    };
    if back {
        set = set.col_expr(
            Column::DeletedAt,
            Expr::value(None::<time::PrimitiveDateTime>),
        );
    }
    if let Some(status) = status {
        note("status", json!(task.status), json!(status));
        set = set_status(&caller.db, set, task, status).await?;
    } else if changes.is_empty() {
        return Ok(());
    }
    let Some(after) = write(&caller.db, set, &task.id).await? else {
        return Ok(());
    };
    if status == Some("done") {
        publish(state, caller, PROJECT_TASK_COMPLETED, &after, None);
    }
    publish(state, caller, PROJECT_TASK_UPDATED, &after, Some(changes));
    Ok(())
}

/// The columns of a status change (its board column and completion stamp),
/// and the calendar block of the task along with it.
async fn set_status(
    db: &PgPool,
    set: sea_orm::UpdateMany<tasks::Entity>,
    task: &tasks::Model,
    status: &str,
) -> Result<sea_orm::UpdateMany<tasks::Entity>, DbErr> {
    use tasks::Column;
    let done = status == "done";
    let mut set = set
        .col_expr(Column::Status, Expr::value(status))
        .col_expr(Column::CompletedDate, Expr::value(done.then(utc_now)));
    if let Some(stage) = stage_for_status(
        db,
        task.project_id.as_deref(),
        task.stage_id.as_deref(),
        status,
    )
    .await?
    {
        set = set.col_expr(Column::StageId, Expr::value(stage));
    }
    if let Some(event) = task
        .calendar_event_id
        .as_deref()
        .filter(|id| !id.is_empty())
    {
        if status == "todo" {
            confirm_calendar_event(db, event).await?;
        } else {
            cancel_calendar_event(db, event).await?;
        }
    }
    Ok(set)
}

async fn write(
    db: &PgPool,
    set: sea_orm::UpdateMany<tasks::Entity>,
    id: &str,
) -> Result<Option<Value>, HrError> {
    set.col_expr(tasks::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(tasks::Column::Id.eq(id))
        .exec_with_returning(&orm(db))
        .await?
        .pop()
        .map(to_json)
        .transpose()
}

/// The checklist was cancelled: so is what was still open of it.
async fn cancel(state: &HrState, caller: &Caller, task: &tasks::Model) -> Result<(), HrError> {
    if task.deleted_at.is_some() || matches!(task.status.as_str(), "done" | "cancelled") {
        return Ok(());
    }
    let set = set_status(&caller.db, tasks::Entity::update_many(), task, "cancelled").await?;
    if let Some(after) = write(&caller.db, set, &task.id).await? {
        let mut changes = Map::new();
        changes.insert(
            "status".to_owned(),
            json!({ "old": task.status, "new": "cancelled" }),
        );
        publish(state, caller, PROJECT_TASK_UPDATED, &after, Some(changes));
    }
    Ok(())
}

/// Nobody has the checklist task any more. Without an assignee the deleted
/// row says that `WeldHR` took it, not that the person threw it away, so
/// assigning it again brings it back ([`update`]). What was done stays.
async fn take_away(state: &HrState, caller: &Caller, task: &tasks::Model) -> Result<(), HrError> {
    if task.status == "done" && task.deleted_at.is_none() {
        return Ok(());
    }
    delete(state, caller, &task.id).await?;
    if task.assignee_id.is_some() {
        tasks::Entity::update_many()
            .col_expr(tasks::Column::AssigneeId, Expr::value(None::<String>))
            .col_expr(tasks::Column::AssigneeIds, Expr::value(None::<Value>))
            .filter(tasks::Column::Id.eq(task.id.as_str()))
            .exec(&orm(&caller.db))
            .await?;
    }
    Ok(())
}

async fn delete(state: &HrState, caller: &Caller, id: &str) -> Result<(), DbErr> {
    for removed in soft_delete_task_tree(&caller.db, id)
        .await?
        .unwrap_or_default()
    {
        caller.publish(
            state,
            PROJECT_TASK_DELETED,
            &removed.id,
            removed_event_data(&removed),
        );
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// WeldFlow to WeldHR
// ---------------------------------------------------------------------------

/// The `hr-tasks` subscriber: a completed or reopened `WeldFlow` task
/// completes or reopens its checklist task.
pub struct HrTasksSubscriber {
    tenants: Arc<dyn Tenants>,
    events: EntityEventPublisher,
}

impl std::fmt::Debug for HrTasksSubscriber {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HrTasksSubscriber").finish_non_exhaustive()
    }
}

impl HrTasksSubscriber {
    pub fn new(tenants: Arc<dyn Tenants>, events: EntityEventPublisher) -> Self {
        Self { tenants, events }
    }

    async fn handle_one(&self, delivery: &Delivery) -> Disposition {
        let event = match HubEvent::parse(&delivery.payload) {
            Ok(event) => event,
            Err(error) => {
                tracing::error!(%error, "[hr-tasks] not an entity event; dropped");
                return Disposition::Ack;
            }
        };
        if !concerns_completion(&event) {
            return Disposition::Ack;
        }
        match self.follow(&event).await {
            Ok(()) => Disposition::Ack,
            Err(error) => Disposition::retry(error),
        }
    }

    async fn follow(&self, event: &HubEvent) -> Result<(), String> {
        let tenant = self
            .tenants
            .tenant(&event.metadata.workspace_id)
            .await
            .map_err(|error| format!("cannot resolve the workspace: {error}"))?;
        let db = &tenant.db;
        let task = tasks::Entity::find_by_id(event.entity_id.clone())
            .filter(tasks::Column::SourceType.eq(HR_TASK_SOURCE))
            .filter(tasks::Column::DeletedAt.is_null())
            .one(&orm(db))
            .await
            .map_err(|error| error.to_string())?;
        // The task as it is now, not as the event found it: a late event
        // about an earlier state changes nothing.
        let Some((source_id, status)) = task.and_then(|task| Some((task.source_id?, task.status)))
        else {
            return Ok(());
        };
        let done = status == "done";
        let open: Option<bool> = hr_tasks::Entity::find_by_id(source_id.clone())
            .select_only()
            .column_as(hr_tasks::Column::CompletedAt.is_null(), "open")
            .filter(
                Condition::all().add(
                    hr_tasks::Column::ChecklistId.in_subquery(
                        sea_orm::sea_query::Query::select()
                            .column(checklists::Column::Id)
                            .from(checklists::Entity)
                            .and_where(checklists::Column::Status.ne("cancelled"))
                            .to_owned(),
                    ),
                ),
            )
            .into_tuple()
            .one(&orm(db))
            .await
            .map_err(|error| error.to_string())?;
        // Gone, in a cancelled checklist, or already so. Cancelling the
        // WeldFlow task says nothing about the checklist.
        if open != Some(done) || status == "cancelled" {
            return Ok(());
        }
        let actor = event.metadata.user_id.as_deref().unwrap_or("system");
        let patch = TaskPatch {
            completed: Some(done),
            ..TaskPatch::default()
        };
        let (change, outcome) = update_task(db, &source_id, &patch, actor)
            .await
            .map_err(|error| format!("{error:?}"))?;
        let context = EventContext::new(&event.metadata.workspace_id, actor, EventSource::System);
        let checklist_id = change.after["checklistId"].as_str().unwrap_or_default();
        let updated = (
            HR_CHECKLIST_UPDATED,
            checklist_id.to_owned(),
            json!({ "id": checklist_id, "employeeId": change.after["employeeId"] }),
        );
        for (name, id, data) in
            std::iter::once(updated).chain(outcome_events(checklist_id, &outcome))
        {
            self.events
                .publish_and_wait(&context, EntityEvent::new(name, id, data))
                .await;
        }
        Ok(())
    }
}

/// Whether an event can be about the completion of a task from `WeldHR`: its
/// id says it is one, so no other task opens a database, and an event that
/// lists its changes lists the status.
fn concerns_completion(event: &HubEvent) -> bool {
    event.entity_id.starts_with(HR_TASK_ID_PREFIX)
        && !event.metadata.workspace_id.is_empty()
        && (event.action == "completed"
            || event
                .changes()
                .is_none_or(|changes| changes.keys().iter().any(|key| key == "status")))
}

impl BatchHandler for HrTasksSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                out.push(self.handle_one(delivery).await);
            }
            out
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(json: &str) -> HubEvent {
        HubEvent::parse(json.as_bytes()).expect("an event")
    }

    #[test]
    fn only_a_status_change_of_an_hr_task_opens_the_workspace() {
        let with = |id: &str, action: &str, changes: &str| {
            event(&format!(
                r#"{{"entityId":"{id}","action":"{action}"{changes},"metadata":{{"workspaceId":"ws_1"}}}}"#
            ))
        };
        assert!(concerns_completion(&with("task_hr_a", "completed", "")));
        assert!(concerns_completion(&with("task_hr_a", "updated", "")));
        assert!(concerns_completion(&with(
            "task_hr_a",
            "updated",
            r#","changes":{"status":{"old":"todo","new":"done"}}"#
        )));
        assert!(!concerns_completion(&with(
            "task_hr_a",
            "updated",
            r#","changes":{"title":{"old":"a","new":"b"}}"#
        )));
        assert!(!concerns_completion(&with("task_abc", "completed", "")));
    }
}
