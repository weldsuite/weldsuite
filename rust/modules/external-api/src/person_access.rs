//! Whose rows a person reaches over `/v1` (a personal key's owner, the member
//! an app session token acts for, an MCP member), by the rules of the app's
//! own routes:
//!
//! - Calendars and their events: the person's own calendars and the ones
//!   shared with them; an event is written on a calendar they may edit, and a
//!   calendar is changed by its owner (ADR CAL-001; no `scope:all`).
//! - Projects, and what is in them (tasks, sprints, milestones, goals,
//!   documents, files, sheets, labels, members, messages, whiteboards): those
//!   of the projects they manage or are a member of, or of every project with
//!   `projects:scope:all`. A viewer only reads; the project itself and its
//!   members are changed by those who manage it (ADR FLOW-001). Tasks and
//!   labels without a project are the workspace's (ADR FLOW-002).
//! - Task tags: their own.
//! - Time entries: their own, and those of the projects they manage; only
//!   their own change, until approved or invoiced (ADR FLOW-006).
//! - Task comments: those of the tasks in their projects and of tasks without
//!   a project; the author edits, the author or a project manager deletes
//!   (ADR FLOW-001).
//!
//! `WeldChat`'s objects have theirs in [`crate::chat_access`]. A workspace key
//! or an app install token has no person behind it and keeps the workspace's
//! rows, as its scopes say.

use std::collections::HashSet;

use sea_orm::sea_query::Query;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_db::orm;
use weldsuite_flow_domain::access::{
    ProjectAccess, managed_project_ids, member_project_ids, resolve_project_access,
};
use weldsuite_flow_domain::task_dependencies::LinkAccess;
use weldsuite_permissions::has_app_permission;
use weldsuite_schema::tenant::{
    calendar_events, calendar_shares, calendars, files, milestones, project_documents,
    project_files, project_goals, project_labels, project_members, project_messages,
    project_whiteboards, projects, sprints, task_comments, task_tags, tasks, time_entries,
};

use crate::crud::{Caller, Fail};
use crate::session::{bad_request, conflict, forbidden, not_found};

const PROJECT_READ_ONLY: &str = "You do not have write access to this project";
const EDIT_PROJECT_DENIED: &str =
    "You must be a project owner, admin, or manager to edit this project";
const DELETE_PROJECT_DENIED: &str =
    "You must be a project owner, admin, or manager to delete this project";
const MANAGE_MEMBERS_DENIED: &str =
    "You must be a project owner, admin, or manager to manage its members";
const MANAGER_CHANGE_DENIED: &str = "Only a project owner can change the project manager";
const OWNER_CHANGE_DENIED: &str = "Only a project owner can grant or revoke the owner role";

/// What a by-id request does with a row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Act {
    Read,
    Update,
    Delete,
}

/// The person behind the call, if there is one.
fn person(caller: &Caller) -> Option<&str> {
    caller
        .session
        .user_id
        .as_deref()
        .filter(|id| !id.is_empty())
}

/// `projects:scope:all`: every project, a member of it or not.
fn every_project(caller: &Caller) -> bool {
    caller
        .session
        .member
        .as_ref()
        .and_then(|member| member.0.grants())
        .is_some_and(|grants| has_app_permission(grants, "projects:scope:all", Some("weldflow")))
}

async fn project(caller: &Caller, user: &str, id: &str) -> Result<ProjectAccess, DbErr> {
    resolve_project_access(&caller.db, Some(user), every_project(caller), id).await
}

fn text<'a>(body: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    body.get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
}

/// The rows of `scope` the caller may list; `None` for all of them.
pub(crate) async fn listed(caller: &Caller, scope: &str) -> Result<Option<Condition>, Fail> {
    let Some(user) = person(caller) else {
        return Ok(None);
    };
    Ok(match scope {
        "calendars" => Some(calendars_of(user)),
        "calendar_events" => {
            let open = Query::select()
                .column(calendars::Column::Id)
                .from(calendars::Entity)
                .cond_where(calendars_of(user).add(calendars::Column::DeletedAt.is_null()))
                .to_owned();
            Some(Condition::all().add(calendar_events::Column::CalendarId.in_subquery(open)))
        }
        "time_entries" => {
            let managed = if every_project(caller) {
                Condition::all().add(time_entries::Column::ProjectId.is_not_null())
            } else {
                let ids = managed_project_ids(&caller.db, user).await?;
                Condition::all().add(time_entries::Column::ProjectId.is_in(ids))
            };
            Some(
                Condition::any()
                    .add(time_entries::Column::UserId.eq(user))
                    .add(managed),
            )
        }
        "task_comments" if !every_project(caller) => {
            let ids = member_project_ids(&caller.db, user).await?;
            let open = Query::select()
                .column(tasks::Column::Id)
                .from(tasks::Entity)
                .cond_where(
                    Condition::any()
                        .add(tasks::Column::ProjectId.is_null())
                        .add(tasks::Column::ProjectId.is_in(ids)),
                )
                .to_owned();
            Some(Condition::all().add(task_comments::Column::TaskId.in_subquery(open)))
        }
        "task_tags" => Some(Condition::all().add(task_tags::Column::UserId.eq(user))),
        _ if every_project(caller) => None,
        "projects" => Some(in_projects(caller, user, projects::Column::Id).await?),
        "tasks" => Some(
            Condition::any()
                .add(tasks::Column::ProjectId.is_null())
                .add(in_projects(caller, user, tasks::Column::ProjectId).await?),
        ),
        "project_labels" => Some(
            Condition::any()
                .add(project_labels::Column::ProjectId.is_null())
                .add(in_projects(caller, user, project_labels::Column::ProjectId).await?),
        ),
        "goals" => Some(in_projects(caller, user, project_goals::Column::ProjectId).await?),
        "sprints" => Some(in_projects(caller, user, sprints::Column::ProjectId).await?),
        "milestones" => Some(in_projects(caller, user, milestones::Column::ProjectId).await?),
        "project_documents" => {
            Some(in_projects(caller, user, project_documents::Column::ProjectId).await?)
        }
        "project_files" => Some(in_projects(caller, user, project_files::Column::ProjectId).await?),
        "project_members" => {
            Some(in_projects(caller, user, project_members::Column::ProjectId).await?)
        }
        "project_messages" => {
            Some(in_projects(caller, user, project_messages::Column::ProjectId).await?)
        }
        // The files list of `/v1/project-sheets`: `entity_id` is the project.
        "project_sheets" => Some(in_projects(caller, user, files::Column::EntityId).await?),
        "whiteboards" => {
            Some(in_projects(caller, user, project_whiteboards::Column::ProjectId).await?)
        }
        _ => None,
    })
}

/// `column` names a project the person manages or is a member of.
async fn in_projects(
    caller: &Caller,
    user: &str,
    column: impl ColumnTrait,
) -> Result<Condition, DbErr> {
    let ids = member_project_ids(&caller.db, user).await?;
    Ok(Condition::all().add(column.is_in(ids)))
}

/// Before a by-id request on a row of `scope`: a row the person may not see
/// is a 404, as if it did not exist, and one they may only read a 403.
pub(crate) async fn guard(
    caller: &Caller,
    scope: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    let Some(user) = person(caller) else {
        return Ok(());
    };
    match scope {
        "calendars" => guard_calendar(caller, user, label, id, act).await,
        "calendar_events" => {
            let calendar: Option<String> = calendar_events::Entity::find_by_id(id.to_owned())
                .select_only()
                .column(calendar_events::Column::CalendarId)
                .into_tuple()
                .one(&orm(&caller.db))
                .await?;
            let access = match &calendar {
                Some(calendar) => calendar_access(caller, user, calendar).await?,
                None => CalendarAccess::None,
            };
            match (access, act) {
                (CalendarAccess::None, _) => Err(not_found(label, id).into()),
                (CalendarAccess::View, Act::Update | Act::Delete) => Err(view_only()),
                _ => Ok(()),
            }
        }
        "time_entries" => guard_time_entry(caller, user, label, id, act).await,
        "task_comments" => guard_comment(caller, user, label, id, act).await,
        "task_tags" => {
            let owner: Option<String> = task_tags::Entity::find_by_id(id.to_owned())
                .select_only()
                .column(task_tags::Column::UserId)
                .into_tuple()
                .one(&orm(&caller.db))
                .await?;
            if owner.as_deref() == Some(user) {
                Ok(())
            } else {
                Err(not_found(label, id).into())
            }
        }
        "projects" => {
            let access = project(caller, user, id).await?;
            if !access.may_access() {
                return Err(not_found(label, id).into());
            }
            match act {
                Act::Update if !access.is_admin => Err(forbidden(EDIT_PROJECT_DENIED).into()),
                Act::Delete if !access.is_admin => Err(forbidden(DELETE_PROJECT_DENIED).into()),
                _ => Ok(()),
            }
        }
        "project_members" => guard_member(caller, user, label, id, act).await,
        "project_messages" => guard_message(caller, user, label, id, act).await,
        _ => {
            // A row that is gone is the route's own 404, one without a
            // project the workspace's.
            let Some(of_project) = project_of(caller, scope, id).await? else {
                return Ok(());
            };
            let access = project(caller, user, &of_project).await?;
            if !access.may_access() {
                return Err(not_found(label, id).into());
            }
            if act != Act::Read && !access.can_write {
                return Err(forbidden(PROJECT_READ_ONLY).into());
            }
            Ok(())
        }
    }
}

/// What the person sends for a row of `scope`: whether they may put it there,
/// and their own id where the row says whose it is. `id` is the row that
/// changes, `None` for a new one.
pub(crate) async fn write(
    caller: &Caller,
    scope: &str,
    body: &mut Map<String, Value>,
    id: Option<&str>,
) -> Result<(), Fail> {
    let Some(user) = person(caller) else {
        return Ok(());
    };
    let create = id.is_none();
    match scope {
        "calendars" => {
            body.remove("ownerId");
            if create {
                body.insert("ownerId".into(), json!(user));
            }
        }
        "calendar_events" => {
            let Some(calendar) = text(body, "calendarId") else {
                return Ok(());
            };
            match calendar_access(caller, user, calendar).await? {
                CalendarAccess::None => return Err(not_found("Calendar", calendar).into()),
                CalendarAccess::View => return Err(view_only()),
                CalendarAccess::Edit | CalendarAccess::Own => {}
            }
        }
        "time_entries" => {
            let task_project = match text(body, "taskId") {
                Some(task) => task_project(caller, task).await?,
                None => None,
            };
            let named = text(body, "projectId");
            if let (Some(named), Some(of_task)) = (named, &task_project)
                && named != of_task
            {
                return Err(bad_request("The task does not belong to the given project").into());
            }
            for id in named.into_iter().chain(task_project.as_deref()) {
                if !project(caller, user, id).await?.can_write {
                    return Err(forbidden("You do not have write access to this project").into());
                }
            }
        }
        "task_comments" => {
            body.remove("authorId");
            if !create {
                // A comment stays on its task.
                body.remove("taskId");
                return Ok(());
            }
            if let Some(task) = text(body, "taskId")
                && let Some(id) = task_project(caller, task).await?
                && !project(caller, user, &id).await?.can_write
            {
                return Err(
                    forbidden("You do not have write access to this task's project").into(),
                );
            }
            body.insert("authorId".into(), json!(user));
        }
        "task_tags" => _ = body.remove("userId"),
        "projects" => write_project(caller, user, body, id).await?,
        "project_members" => write_member(caller, user, body, id).await?,
        "tasks" | "goals" | "sprints" | "milestones" | "project_documents" | "project_files"
        | "project_labels" | "project_messages" | "whiteboards" => {
            if scope == "project_messages" {
                body.remove("senderId");
                if create {
                    body.insert("senderId".into(), json!(user));
                } else {
                    // A message stays in its project.
                    body.remove("projectId");
                }
            }
            if let Some(id) = text(body, "projectId") {
                let access = visible_project(caller, user, id).await?;
                if !access.can_write {
                    return Err(forbidden(PROJECT_READ_ONLY).into());
                }
            }
        }
        _ => {}
    }
    Ok(())
}

// ── Projects ────────────────────────────────────────────────────────────────

/// The person's access to a project they name; 404 when they may not see it.
async fn visible_project(caller: &Caller, user: &str, id: &str) -> Result<ProjectAccess, Fail> {
    let access = project(caller, user, id).await?;
    if access.may_access() {
        Ok(access)
    } else {
        Err(not_found("Project", id).into())
    }
}

/// The project a live row of `scope` is in; `None` for a row without one, one
/// that is gone, and a scope whose rows are in no project.
async fn project_of(caller: &Caller, scope: &str, id: &str) -> Result<Option<String>, DbErr> {
    /// `select project_id from t where id = $1 and deleted_at is null`.
    macro_rules! of {
        ($table:ident) => {
            $table::Entity::find_by_id(id.to_owned())
                .select_only()
                .column($table::Column::ProjectId)
                .filter($table::Column::DeletedAt.is_null())
                .into_tuple::<Option<String>>()
                .one(&orm(&caller.db))
                .await?
        };
    }
    let found = match scope {
        "tasks" => of!(tasks),
        "goals" => of!(project_goals),
        "sprints" => of!(sprints),
        "milestones" => of!(milestones),
        "project_documents" => of!(project_documents),
        "project_files" => of!(project_files),
        "project_labels" => of!(project_labels),
        "whiteboards" => of!(project_whiteboards),
        _ => None,
    };
    Ok(found.flatten().filter(|id| !id.is_empty()))
}

/// The tasks a person may link another one to: those without a project and
/// those of their projects.
pub(crate) async fn links(caller: &Caller) -> Result<LinkAccess, DbErr> {
    Ok(match person(caller) {
        Some(user) if !every_project(caller) => {
            LinkAccess::Projects(Some(member_project_ids(&caller.db, user).await?))
        }
        _ => LinkAccess::Unchecked,
    })
}

/// A new project is managed by the person unless the body names someone;
/// handing it over later takes an owner.
async fn write_project(
    caller: &Caller,
    user: &str,
    body: &mut Map<String, Value>,
    id: Option<&str>,
) -> Result<(), Fail> {
    let Some(id) = id else {
        if text(body, "projectManagerId").is_none() {
            body.insert("projectManagerId".into(), json!(user));
        }
        return Ok(());
    };
    let Some(next) = body.get("projectManagerId") else {
        return Ok(());
    };
    let manager: Option<Option<String>> = projects::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(projects::Column::ProjectManagerId)
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    if next.as_str() != manager.flatten().as_deref()
        && !project(caller, user, id).await?.can_change_owners()
    {
        return Err(forbidden(MANAGER_CHANGE_DENIED).into());
    }
    Ok(())
}

/// Adding a member takes managing the project, and the owner role an owner.
/// A membership stays with its project and its person.
async fn write_member(
    caller: &Caller,
    user: &str,
    body: &mut Map<String, Value>,
    id: Option<&str>,
) -> Result<(), Fail> {
    let owner = text(body, "role").is_some_and(|role| role.eq_ignore_ascii_case("owner"));
    let access = if let Some(id) = id {
        body.remove("projectId");
        body.remove("userId");
        let Some((of_project, role)) = membership(caller, id).await? else {
            return Ok(());
        };
        let changes = body.contains_key("role") || body.contains_key("isActive");
        if !changes || !(owner || role.eq_ignore_ascii_case("owner")) {
            return Ok(());
        }
        project(caller, user, &of_project).await?
    } else {
        let Some(id) = text(body, "projectId") else {
            return Ok(());
        };
        let access = visible_project(caller, user, id).await?;
        if !access.is_admin {
            return Err(forbidden(MANAGE_MEMBERS_DENIED).into());
        }
        if !owner {
            return Ok(());
        }
        access
    };
    if access.can_change_owners() {
        Ok(())
    } else {
        Err(forbidden(OWNER_CHANGE_DENIED).into())
    }
}

/// A live membership's project and role.
async fn membership(caller: &Caller, id: &str) -> Result<Option<(String, String)>, DbErr> {
    project_members::Entity::find_by_id(id.to_owned())
        .select_only()
        .columns([
            project_members::Column::ProjectId,
            project_members::Column::Role,
        ])
        .filter(project_members::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await
}

async fn guard_member(
    caller: &Caller,
    user: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    let Some((of_project, role)) = membership(caller, id).await? else {
        return Err(not_found(label, id).into());
    };
    let access = project(caller, user, &of_project).await?;
    if !access.may_access() {
        return Err(not_found(label, id).into());
    }
    if act != Act::Read && !access.is_admin {
        return Err(forbidden(MANAGE_MEMBERS_DENIED).into());
    }
    if act == Act::Delete && role.eq_ignore_ascii_case("owner") && !access.can_change_owners() {
        return Err(forbidden(OWNER_CHANGE_DENIED).into());
    }
    Ok(())
}

/// A message is changed by its sender, and removed by its sender or someone
/// who manages the project.
async fn guard_message(
    caller: &Caller,
    user: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    let message: Option<(String, Option<String>)> =
        project_messages::Entity::find_by_id(id.to_owned())
            .select_only()
            .columns([
                project_messages::Column::SenderId,
                project_messages::Column::ProjectId,
            ])
            .filter(project_messages::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&caller.db))
            .await?;
    let Some((sender, of_project)) = message else {
        return Err(not_found(label, id).into());
    };
    let access = match of_project.as_deref().filter(|id| !id.is_empty()) {
        Some(of_project) => Some(project(caller, user, of_project).await?),
        None => None,
    };
    if access.as_ref().is_some_and(|access| !access.may_access()) {
        return Err(not_found(label, id).into());
    }
    let own = sender == user;
    match act {
        Act::Update if !own => Err(forbidden("You can only edit your own messages").into()),
        Act::Update if access.as_ref().is_some_and(|access| !access.can_write) => {
            Err(forbidden(PROJECT_READ_ONLY).into())
        }
        Act::Delete if !own && !access.is_some_and(|access| access.is_admin) => {
            Err(forbidden("You can only delete your own messages").into())
        }
        _ => Ok(()),
    }
}

/// The hourly rates a person may not read: those of the other members of
/// projects they don't manage.
pub(crate) struct HiddenRates {
    user: String,
    managed: HashSet<String>,
}

impl HiddenRates {
    /// `None` when every rate of `scope`'s rows shows.
    pub(crate) async fn of(caller: &Caller, scope: &str) -> Result<Option<Self>, DbErr> {
        let Some(user) = person(caller) else {
            return Ok(None);
        };
        if scope != "project_members" || every_project(caller) {
            return Ok(None);
        }
        let managed = managed_project_ids(&caller.db, user).await?;
        Ok(Some(Self {
            user: user.to_owned(),
            managed: managed.into_iter().collect(),
        }))
    }

    pub(crate) fn hide(&self, row: &mut Value) {
        let shows = row["userId"].as_str() == Some(self.user.as_str())
            || row["projectId"]
                .as_str()
                .is_some_and(|project| self.managed.contains(project));
        if !shows {
            row["hourlyRate"] = Value::Null;
        }
    }
}

// ── Calendars ───────────────────────────────────────────────────────────────

/// How the person may touch a calendar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CalendarAccess {
    None,
    View,
    Edit,
    Own,
}

fn view_only() -> Fail {
    forbidden("You can view this calendar but not change its events").into()
}

/// The calendars the person owns or that are shared with them.
fn calendars_of(user: &str) -> Condition {
    let shared = Query::select()
        .column(calendar_shares::Column::CalendarId)
        .from(calendar_shares::Entity)
        .and_where(calendar_shares::Column::SharedWithId.eq(user))
        .and_where(calendar_shares::Column::DeletedAt.is_null())
        .to_owned();
    Condition::all().add(
        Condition::any()
            .add(calendars::Column::OwnerId.eq(user))
            .add(calendars::Column::Id.in_subquery(shared)),
    )
}

async fn calendar_access(caller: &Caller, user: &str, id: &str) -> Result<CalendarAccess, DbErr> {
    let db = &orm(&caller.db);
    let owner: Option<String> = calendars::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(calendars::Column::OwnerId)
        .filter(calendars::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    match owner {
        None => return Ok(CalendarAccess::None),
        Some(owner) if owner == user => return Ok(CalendarAccess::Own),
        Some(_) => {}
    }
    let share: Option<String> = calendar_shares::Entity::find()
        .select_only()
        .column(calendar_shares::Column::Permission)
        .filter(calendar_shares::Column::CalendarId.eq(id))
        .filter(calendar_shares::Column::SharedWithId.eq(user))
        .filter(calendar_shares::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    Ok(match share.as_deref() {
        None => CalendarAccess::None,
        Some("edit" | "manage") => CalendarAccess::Edit,
        Some(_) => CalendarAccess::View,
    })
}

async fn guard_calendar(
    caller: &Caller,
    user: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    match (calendar_access(caller, user, id).await?, act) {
        (CalendarAccess::None, _) => return Err(not_found(label, id).into()),
        (_, Act::Read) | (CalendarAccess::Own, Act::Update) => return Ok(()),
        (CalendarAccess::Own, Act::Delete) => {}
        _ => return Err(forbidden("Only the calendar's owner can change it").into()),
    }
    let default: Option<Option<bool>> = calendars::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(calendars::Column::IsDefault)
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    if default.flatten() == Some(true) {
        return Err(bad_request("Cannot delete default calendar").into());
    }
    Ok(())
}

// ── Time entries ────────────────────────────────────────────────────────────

async fn guard_time_entry(
    caller: &Caller,
    user: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    use time_entries::Column;
    type Entry = (String, Option<String>, Option<String>, Option<String>);
    let entry: Option<Entry> = time_entries::Entity::find_by_id(id.to_owned())
        .select_only()
        .columns([
            Column::UserId,
            Column::ProjectId,
            Column::Status,
            Column::InvoiceId,
        ])
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    let Some((owner, of_project, status, invoice)) = entry else {
        return Err(not_found(label, id).into());
    };
    let own = owner == user;
    if act == Act::Read {
        let manages = match of_project.as_deref() {
            Some(of_project) if !own => project(caller, user, of_project).await?.is_admin,
            _ => false,
        };
        return if own || manages {
            Ok(())
        } else {
            Err(not_found(label, id).into())
        };
    }
    if !own {
        return Err(not_found(label, id).into());
    }
    if invoice.is_some() {
        return Err(conflict("This time entry is on an invoice and cannot be changed").into());
    }
    if status.as_deref() == Some("approved") {
        return Err(conflict("Approved time entries are locked").into());
    }
    Ok(())
}

/// A live task's project; 404 when the task is gone.
async fn task_project(caller: &Caller, task: &str) -> Result<Option<String>, Fail> {
    let project: Option<Option<String>> = tasks::Entity::find_by_id(task.to_owned())
        .select_only()
        .column(tasks::Column::ProjectId)
        .filter(tasks::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    let project = project.ok_or_else(|| not_found("Task", task))?;
    Ok(project.filter(|id| !id.is_empty()))
}

// ── Task comments ───────────────────────────────────────────────────────────

async fn guard_comment(
    caller: &Caller,
    user: &str,
    label: &str,
    id: &str,
    act: Act,
) -> Result<(), Fail> {
    let comment: Option<(String, String)> = task_comments::Entity::find_by_id(id.to_owned())
        .select_only()
        .columns([
            task_comments::Column::TaskId,
            task_comments::Column::AuthorId,
        ])
        .filter(task_comments::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    let Some((task, author)) = comment else {
        return Err(not_found(label, id).into());
    };
    let access = match task_project(caller, &task).await? {
        Some(of_project) => Some(project(caller, user, &of_project).await?),
        None => None,
    };
    if access.as_ref().is_some_and(|access| !access.may_access()) {
        return Err(not_found(label, id).into());
    }
    let own = author == user;
    match act {
        Act::Update if !own => Err(forbidden("You can only edit your own comments").into()),
        Act::Delete if !own && !access.is_some_and(|access| access.is_admin) => {
            Err(forbidden("You can only delete your own comments").into())
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests;
