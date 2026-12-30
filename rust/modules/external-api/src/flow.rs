//! WeldFlow's objects: `/v1/projects`, `/v1/tasks`, `/v1/time-entries`,
//! `/v1/milestones` (with their computed stats) and the plain groups
//! (`/v1/goals`, `/v1/sprints`, `/v1/task-comments`, `/v1/task-tags`,
//! `/v1/project-*`, `/v1/whiteboards`), on `weldsuite_flow_domain` where
//! the TypeScript routes use `@weldsuite/flow-domain`.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::{ActiveValue::Set, ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    PROJECT_CREATED, PROJECT_DELETED, PROJECT_DOCUMENT_CREATED, PROJECT_DOCUMENT_DELETED,
    PROJECT_DOCUMENT_UPDATED, PROJECT_FILE_CREATED, PROJECT_FILE_DELETED, PROJECT_FILE_UPDATED,
    PROJECT_GOAL_CREATED, PROJECT_GOAL_DELETED, PROJECT_GOAL_UPDATED, PROJECT_LABEL_CREATED,
    PROJECT_LABEL_DELETED, PROJECT_LABEL_UPDATED, PROJECT_MEMBER_ADDED, PROJECT_MEMBER_REMOVED,
    PROJECT_MEMBER_UPDATED, PROJECT_MESSAGE_CREATED, PROJECT_MESSAGE_DELETED,
    PROJECT_MESSAGE_UPDATED, PROJECT_MILESTONE_CREATED, PROJECT_MILESTONE_DELETED,
    PROJECT_MILESTONE_UPDATED, PROJECT_SPRINT_COMPLETED, PROJECT_SPRINT_CREATED,
    PROJECT_SPRINT_DELETED, PROJECT_SPRINT_STARTED, PROJECT_SPRINT_UPDATED, PROJECT_TASK_CREATED,
    PROJECT_TASK_DELETED, PROJECT_TASK_UPDATED, PROJECT_TIME_ENTRY_CREATED,
    PROJECT_TIME_ENTRY_DELETED, PROJECT_TIME_ENTRY_UPDATED, PROJECT_UPDATED,
    PROJECT_WHITEBOARD_CREATED, PROJECT_WHITEBOARD_DELETED, PROJECT_WHITEBOARD_UPDATED,
    TASK_COMMENT_CREATED, TASK_COMMENT_DELETED, TASK_COMMENT_UPDATED, TASK_TAG_CREATED,
    TASK_TAG_DELETED, TASK_TAG_UPDATED,
};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_flow_domain::agile::{LinkedItem, SprintStamps, sprint_stamps};
use weldsuite_flow_domain::agile_links::{
    clear_members, delete_sprint, epic_error, epic_ids, epic_write, patch_epic, sent_text, set_epic,
};
use weldsuite_flow_domain::hr_tasks::{HR_TASK_SOURCE, hr_tasks_open_to, may_open_hr_task};
use weldsuite_flow_domain::stage::{apply_status_change, task_status_aliases};
use weldsuite_flow_domain::stats::{
    milestone_refs, milestone_stats, project_stats, with_milestone_stats, with_project_stats,
};
use weldsuite_flow_domain::task_dependencies::{
    DependencyFailure, LinkInput, ParentChange, check_new_task_links, link_created_task,
    plan_dependency_update, validate_task_relations, write_dependency_rows,
};
use weldsuite_flow_domain::task_relations::{
    TaskReferences, changed_task_references, find_invalid_task_reference,
};
use weldsuite_flow_domain::task_tree::soft_delete_task_tree;
use weldsuite_flow_domain::tasks::{CreateError, create_task};
use weldsuite_kit::id::generate_id;
use weldsuite_kit::validation::Field;
use weldsuite_schema::tenant::{
    milestones, project_documents, project_files, project_goals, project_labels, project_members,
    project_messages, project_whiteboards, projects, sprints, task_comments, task_tags, tasks,
    time_entries,
};

use crate::ExternalApiState;
use crate::crud::{
    Answer, Caller, Fail, changes, created, dates, field, js_date, list_query, live_or_404,
    no_content, now, ok, soft_delete, to_date,
};
use crate::list::{cast, list_rows, one_of, param, search_any, when, when_flag};
use crate::person_access::{self, Act};
use crate::schemas::{
    CREATE_TIME_ENTRY, LIST_GOALS, LIST_MILESTONES, LIST_PROJECT_DOCUMENTS, LIST_PROJECT_FILES,
    LIST_PROJECT_LABELS, LIST_PROJECT_MEMBERS, LIST_PROJECT_MESSAGES, LIST_PROJECTS, LIST_SPRINTS,
    LIST_TASK_COMMENTS, LIST_TASK_TAGS, LIST_TASKS, LIST_TIME_ENTRIES, LIST_WHITEBOARDS,
    UPDATE_TIME_ENTRY,
};
use crate::schemas_gen::{
    CREATE_GOAL, CREATE_MILESTONE, CREATE_PROJECT, CREATE_PROJECT_DOCUMENT, CREATE_PROJECT_FILE,
    CREATE_PROJECT_LABEL, CREATE_PROJECT_MEMBER, CREATE_PROJECT_MESSAGE, CREATE_SPRINT,
    CREATE_TASK, CREATE_TASK_COMMENT, CREATE_TASK_TAG, CREATE_WHITEBOARD, UPDATE_GOAL,
    UPDATE_MILESTONE, UPDATE_PROJECT, UPDATE_PROJECT_DOCUMENT, UPDATE_PROJECT_FILE,
    UPDATE_PROJECT_LABEL, UPDATE_PROJECT_MEMBER, UPDATE_PROJECT_MESSAGE, UPDATE_SPRINT,
    UPDATE_TASK, UPDATE_TASK_COMMENT, UPDATE_TASK_TAG, UPDATE_WHITEBOARD,
};
use crate::session::{bad_request, forbidden, internal, internal_with, not_found};
use crate::simple::{self, Dates, F, Simple, Stats};
use crate::tables_gen::{
    MILESTONES, PROJECT_DOCUMENTS, PROJECT_FILES, PROJECT_GOALS, PROJECT_LABELS, PROJECT_MEMBERS,
    PROJECT_MESSAGES, PROJECT_WHITEBOARDS, PROJECTS, SPRINTS, TASK_COMMENTS, TASK_TAGS, TASKS,
    TIME_ENTRIES,
};
use crate::zod;

type S = State<ExternalApiState>;

/// Flow's routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    let router = [
        &PROJECT_GROUP,
        &MILESTONE_GROUP,
        &GOALS,
        &SPRINTS_GROUP,
        &TASK_COMMENTS_GROUP,
        &TASK_TAGS_GROUP,
        &DOCUMENTS,
        &FILES,
        &LABELS,
        &MEMBERS,
        &MESSAGES,
        &WHITEBOARDS,
    ]
    .into_iter()
    .fold(router, simple::mount);
    router
        .route(
            "/tasks",
            simple::scoped(get(list_tasks), "tasks:read")
                .merge(simple::scoped(post(create_task_route), "tasks:write")),
        )
        .route(
            "/tasks/{id}",
            simple::scoped(get(get_task), "tasks:read").merge(simple::scoped(
                patch(update_task).delete(delete_task),
                "tasks:write",
            )),
        )
        .route(
            "/time-entries",
            simple::scoped(get(list_time_entries), "time_entries:read").merge(simple::scoped(
                post(create_time_entry),
                "time_entries:write",
            )),
        )
        .route(
            "/time-entries/{id}",
            simple::scoped(get(get_time_entry), "time_entries:read").merge(simple::scoped(
                patch(update_time_entry).delete(delete_time_entry),
                "time_entries:write",
            )),
        )
}

// ---------------------------------------------------------------------------
// The plain groups
// ---------------------------------------------------------------------------

static PROJECT_GROUP: Simple = Simple {
    path: "/projects",
    scope: "projects",
    table: &PROJECTS,
    label: "Project",
    prefix: "prj",
    list: &LIST_PROJECTS,
    create: &CREATE_PROJECT,
    update: &UPDATE_PROJECT,
    filter: |f| {
        Condition::all()
            .add(projects::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[projects::Column::Name], &v)
            }))
            .add_option(when(f, "ownerId", |v| {
                projects::Column::ProjectManagerId.eq(v)
            }))
            .add_option(when(f, "status", |v| projects::Column::Status.eq(v)))
            .add_option(when_flag(f, "isActive", |flag| {
                projects::Column::IsActive.eq(flag)
            }))
    },
    filters: &[
        F::Search("search"),
        F::Eq("ownerId"),
        F::Eq("status"),
        F::Flag("isActive"),
    ],
    dates: &["startDate", "endDate"],
    events: Some([PROJECT_CREATED, PROJECT_UPDATED, PROJECT_DELETED]),
    data: &["name"],
    deleted_data: None,
    prepare: None,
    stats: Stats::Project,
    touch: true,
};

static MILESTONE_GROUP: Simple = Simple {
    path: "/milestones",
    scope: "milestones",
    table: &MILESTONES,
    label: "Milestone",
    prefix: "ms",
    list: &LIST_MILESTONES,
    create: &CREATE_MILESTONE,
    update: &UPDATE_MILESTONE,
    filter: |f| {
        Condition::all()
            .add(milestones::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[milestones::Column::Name], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                milestones::Column::ProjectId.eq(v)
            }))
            .add_option(when(f, "status", |v| milestones::Column::Status.eq(v)))
    },
    filters: &[F::Search("search"), F::Eq("projectId"), F::Eq("status")],
    dates: &["dueDate", "completedAt"],
    events: Some([
        PROJECT_MILESTONE_CREATED,
        PROJECT_MILESTONE_UPDATED,
        PROJECT_MILESTONE_DELETED,
    ]),
    data: &["name", "projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::Milestone,
    touch: true,
};

static GOALS: Simple = Simple {
    path: "/goals",
    scope: "goals",
    table: &PROJECT_GOALS,
    label: "Goal",
    prefix: "goal",
    list: &LIST_GOALS,
    create: &CREATE_GOAL,
    update: &UPDATE_GOAL,
    filter: |f| {
        Condition::all()
            .add(project_goals::Column::DeletedAt.is_null())
            .add_option(when(f, "projectId", |v| {
                project_goals::Column::ProjectId.eq(v)
            }))
    },
    filters: &[F::Eq("projectId")],
    dates: &[],
    events: Some([
        PROJECT_GOAL_CREATED,
        PROJECT_GOAL_UPDATED,
        PROJECT_GOAL_DELETED,
    ]),
    data: &["projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

static SPRINTS_GROUP: Simple = Simple {
    path: "/sprints",
    scope: "sprints",
    table: &SPRINTS,
    label: "Sprint",
    prefix: "spr",
    list: &LIST_SPRINTS,
    create: &CREATE_SPRINT,
    update: &UPDATE_SPRINT,
    filter: |f| {
        Condition::all()
            .add(sprints::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[sprints::Column::Name], &v)
            }))
            .add_option(when(f, "projectId", |v| sprints::Column::ProjectId.eq(v)))
            .add_option(when(f, "status", |v| sprints::Column::Status.eq(v)))
    },
    filters: &[F::Search("search"), F::Eq("projectId"), F::Eq("status")],
    dates: &["startDate", "endDate", "startedAt", "completedAt"],
    events: Some([
        PROJECT_SPRINT_CREATED,
        PROJECT_SPRINT_UPDATED,
        PROJECT_SPRINT_DELETED,
    ]),
    data: &["name", "projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

/// A new sprint needs a project, as in the platform.
pub(crate) fn sprint_needs_project(body: &Map<String, Value>) -> Result<(), Fail> {
    match body.get("projectId").and_then(Value::as_str) {
        Some(project) if !project.is_empty() => Ok(()),
        _ => Err(bad_request("Missing required field: projectId").into()),
    }
}

/// The `startedAt` and `completedAt` a sprint's new status brings, written
/// into `body` (as `Date`s) like the platform's own sprint routes do. `id` is
/// `None` for a sprint being created.
pub(crate) async fn stamp_sprint(
    db: &PgPool,
    id: Option<&str>,
    body: &mut Map<String, Value>,
) -> Result<(SprintStamps, Dates), Fail> {
    let row = match id {
        Some(id) => Some(live_or_404(db, &SPRINTS, "Sprint", id).await?),
        None => None,
    };
    let before = row
        .as_ref()
        .map(|row| row["status"].as_str().unwrap_or_default());
    let after = body
        .get("status")
        .and_then(Value::as_str)
        .or(before)
        .unwrap_or("planned");
    let has_started = row.as_ref().is_some_and(|row| !row["startedAt"].is_null());
    let stamps = sprint_stamps(before, after, has_started);
    let stamp = now();
    // A sprint's stamps follow its status; a body can't set them.
    body.remove("startedAt");
    body.remove("completedAt");
    if stamps.stamp_started {
        body.insert("startedAt".into(), json!(stamp));
    }
    if let Some(set) = stamps.stamp_completed {
        body.insert("completedAt".into(), json!(set.then_some(stamp)));
    }
    Ok((stamps, &["startedAt", "completedAt"]))
}

/// The `started` and `completed` events of a sprint's new status.
pub(crate) fn publish_sprint_stamps(
    state: &ExternalApiState,
    caller: &Caller,
    id: &str,
    row: &Value,
    stamps: SprintStamps,
) {
    let event = json!({
        "id": id,
        "projectId": field(row, "projectId"),
        "name": field(row, "name"),
        "status": field(row, "status"),
    });
    if stamps.started {
        caller.publish(&state.events, PROJECT_SPRINT_STARTED, id, event.clone());
    }
    if stamps.completed {
        caller.publish(&state.events, PROJECT_SPRINT_COMPLETED, id, event);
    }
}

/// Delete a sprint: its tasks go back to the backlog, each with its event.
pub(crate) async fn remove_sprint(state: &ExternalApiState, caller: &Caller, id: &str) -> Answer {
    let row = live_or_404(&caller.db, &SPRINTS, "Sprint", id).await?;
    let released = delete_sprint(&caller.db, id).await?;
    caller.publish(
        &state.events,
        PROJECT_SPRINT_DELETED,
        id,
        json!({ "id": id, "name": field(&row, "name"), "projectId": field(&row, "projectId") }),
    );
    for task in released {
        let mut left = Map::new();
        left.insert("sprintId".into(), json!({ "old": id, "new": null }));
        caller.publish_changes(
            &state.events,
            PROJECT_TASK_UPDATED,
            &task.id,
            json!({ "id": task.id, "projectId": task.project_id, "title": task.title }),
            Some(left),
        );
    }
    no_content()
}

/// task-comments: the schema's `body` is the `content` column; a create
/// fills in the author and the task type.
#[allow(clippy::unnecessary_wraps)] // a `simple::Prepare` hook
fn comment_values(
    caller: &Caller,
    values: &mut Map<String, Value>,
    create: bool,
) -> Result<Dates, Fail> {
    let body = values.remove("body");
    if create {
        let author = match values.get("authorId") {
            Some(Value::Null) | None => json!(caller.session.actor()),
            Some(author) => author.clone(),
        };
        values.insert("authorId".into(), author);
        values.insert("content".into(), body.unwrap_or_else(|| json!("")));
        if matches!(values.get("taskType"), Some(Value::Null) | None) {
            values.insert("taskType".into(), json!("project"));
        }
    } else if let Some(body) = body {
        values.insert("content".into(), body);
    }
    Ok(&[])
}

static TASK_COMMENTS_GROUP: Simple = Simple {
    path: "/task-comments",
    scope: "task_comments",
    table: &TASK_COMMENTS,
    label: "TaskComment",
    prefix: "tcmt",
    list: &LIST_TASK_COMMENTS,
    create: &CREATE_TASK_COMMENT,
    update: &UPDATE_TASK_COMMENT,
    filter: |f| {
        Condition::all()
            .add(task_comments::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[task_comments::Column::Content], &v)
            }))
            .add_option(when(f, "taskId", |v| task_comments::Column::TaskId.eq(v)))
    },
    filters: &[F::Search("search"), F::Eq("taskId")],
    dates: &[],
    events: Some([
        TASK_COMMENT_CREATED,
        TASK_COMMENT_UPDATED,
        TASK_COMMENT_DELETED,
    ]),
    data: &["taskId"],
    deleted_data: None,
    prepare: Some(comment_values),
    stats: Stats::None,
    touch: true,
};

/// task-tags: a create belongs to the caller (`userId`).
#[allow(clippy::unnecessary_wraps)] // a `simple::Prepare` hook
fn tag_values(
    caller: &Caller,
    values: &mut Map<String, Value>,
    create: bool,
) -> Result<Dates, Fail> {
    if create {
        values.insert("userId".into(), json!(caller.session.actor()));
    }
    Ok(&[])
}

static TASK_TAGS_GROUP: Simple = Simple {
    path: "/task-tags",
    scope: "task_tags",
    table: &TASK_TAGS,
    label: "TaskTag",
    prefix: "ttag",
    list: &LIST_TASK_TAGS,
    create: &CREATE_TASK_TAG,
    update: &UPDATE_TASK_TAG,
    filter: |f| {
        Condition::all()
            .add(task_tags::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[task_tags::Column::Name], &v)
            }))
            .add_option(when(f, "userId", |v| task_tags::Column::UserId.eq(v)))
    },
    filters: &[F::Search("search"), F::Eq("userId")],
    dates: &[],
    events: Some([TASK_TAG_CREATED, TASK_TAG_UPDATED, TASK_TAG_DELETED]),
    data: &["name"],
    deleted_data: None,
    prepare: Some(tag_values),
    stats: Stats::None,
    touch: true,
};

static DOCUMENTS: Simple = Simple {
    path: "/project-documents",
    scope: "project_documents",
    table: &PROJECT_DOCUMENTS,
    label: "ProjectDocument",
    prefix: "pdoc",
    list: &LIST_PROJECT_DOCUMENTS,
    create: &CREATE_PROJECT_DOCUMENT,
    update: &UPDATE_PROJECT_DOCUMENT,
    filter: |f| {
        Condition::all()
            .add(project_documents::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[project_documents::Column::Title], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                project_documents::Column::ProjectId.eq(v)
            }))
            .add_option(when(f, "parentId", |v| {
                project_documents::Column::ParentId.eq(v)
            }))
    },
    filters: &[F::Search("search"), F::Eq("projectId"), F::Eq("parentId")],
    dates: &[],
    events: Some([
        PROJECT_DOCUMENT_CREATED,
        PROJECT_DOCUMENT_UPDATED,
        PROJECT_DOCUMENT_DELETED,
    ]),
    data: &["projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

static FILES: Simple = Simple {
    path: "/project-files",
    scope: "project_files",
    table: &PROJECT_FILES,
    label: "ProjectFile",
    prefix: "pfile",
    list: &LIST_PROJECT_FILES,
    create: &CREATE_PROJECT_FILE,
    update: &UPDATE_PROJECT_FILE,
    filter: |f| {
        Condition::all()
            .add(project_files::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[project_files::Column::FileName], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                project_files::Column::ProjectId.eq(v)
            }))
            .add_option(when(f, "fileType", |v| {
                project_files::Column::FileType.eq(v)
            }))
    },
    filters: &[F::Search("search"), F::Eq("projectId"), F::Eq("fileType")],
    dates: &[],
    events: Some([
        PROJECT_FILE_CREATED,
        PROJECT_FILE_UPDATED,
        PROJECT_FILE_DELETED,
    ]),
    data: &["projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

/// project-labels: `color` is NOT NULL, so a create defaults it.
#[allow(clippy::unnecessary_wraps)] // a `simple::Prepare` hook
fn label_values(_: &Caller, values: &mut Map<String, Value>, create: bool) -> Result<Dates, Fail> {
    if create && matches!(values.get("color"), Some(Value::Null) | None) {
        values.insert("color".into(), json!("#6B7280"));
    }
    Ok(&[])
}

static LABELS: Simple = Simple {
    path: "/project-labels",
    scope: "project_labels",
    table: &PROJECT_LABELS,
    label: "ProjectLabel",
    prefix: "plbl",
    list: &LIST_PROJECT_LABELS,
    create: &CREATE_PROJECT_LABEL,
    update: &UPDATE_PROJECT_LABEL,
    filter: |f| {
        Condition::all()
            .add(project_labels::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[project_labels::Column::Name], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                project_labels::Column::ProjectId.eq(v)
            }))
    },
    filters: &[F::Search("search"), F::Eq("projectId")],
    dates: &[],
    events: Some([
        PROJECT_LABEL_CREATED,
        PROJECT_LABEL_UPDATED,
        PROJECT_LABEL_DELETED,
    ]),
    data: &["name"],
    deleted_data: None,
    prepare: Some(label_values),
    stats: Stats::None,
    touch: true,
};

static MEMBERS: Simple = Simple {
    path: "/project-members",
    scope: "project_members",
    table: &PROJECT_MEMBERS,
    label: "ProjectMember",
    prefix: "pmem",
    list: &LIST_PROJECT_MEMBERS,
    create: &CREATE_PROJECT_MEMBER,
    update: &UPDATE_PROJECT_MEMBER,
    filter: |f| {
        Condition::all()
            .add(project_members::Column::DeletedAt.is_null())
            .add_option(when(f, "projectId", |v| {
                project_members::Column::ProjectId.eq(v)
            }))
            .add_option(when(f, "userId", |v| project_members::Column::UserId.eq(v)))
            .add_option(when(f, "role", |v| project_members::Column::Role.eq(v)))
    },
    filters: &[F::Eq("projectId"), F::Eq("userId"), F::Eq("role")],
    dates: &[],
    events: Some([
        PROJECT_MEMBER_ADDED,
        PROJECT_MEMBER_UPDATED,
        PROJECT_MEMBER_REMOVED,
    ]),
    data: &["projectId", "userId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

/// project-messages: the documented `body` and `authorId` are the columns
/// `message` and `sender_id`. A create is sent by the caller unless it names
/// an author, in the project's own conversation, as in the app.
#[allow(clippy::unnecessary_wraps)] // a `simple::Prepare` hook
fn message_values(
    caller: &Caller,
    values: &mut Map<String, Value>,
    create: bool,
) -> Result<Dates, Fail> {
    let unset = |values: &Map<String, Value>, key: &str| values.get(key).is_none_or(Value::is_null);
    let body = values.remove("body");
    if unset(values, "message")
        && let Some(body) = body
    {
        values.insert("message".into(), body);
    }
    let author = values.remove("authorId");
    if create {
        if unset(values, "senderId") {
            let author = author.filter(|author| !author.is_null());
            values.insert(
                "senderId".into(),
                author.unwrap_or_else(|| json!(caller.session.actor())),
            );
        }
        if unset(values, "conversationId")
            && let Some(project) = values.get("projectId").cloned()
        {
            values.insert("conversationId".into(), project);
        }
    } else if values.contains_key("message") {
        values.insert("editedAt".into(), json!(now()));
        return Ok(&["editedAt"]);
    }
    Ok(&[])
}

/// A project message's row with its documented names beside the columns'.
pub(crate) fn message_names(row: &mut Value) {
    row["body"] = row["message"].clone();
    row["authorId"] = row["senderId"].clone();
}

static MESSAGES: Simple = Simple {
    path: "/project-messages",
    scope: "project_messages",
    table: &PROJECT_MESSAGES,
    label: "ProjectMessage",
    prefix: "pmsg",
    list: &LIST_PROJECT_MESSAGES,
    create: &CREATE_PROJECT_MESSAGE,
    update: &UPDATE_PROJECT_MESSAGE,
    filter: |f| {
        Condition::all()
            .add(project_messages::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[project_messages::Column::Message], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                project_messages::Column::ProjectId.eq(v)
            }))
    },
    filters: &[F::Search("search"), F::Eq("projectId")],
    dates: &[],
    events: Some([
        PROJECT_MESSAGE_CREATED,
        PROJECT_MESSAGE_UPDATED,
        PROJECT_MESSAGE_DELETED,
    ]),
    data: &["projectId"],
    deleted_data: None,
    prepare: Some(message_values),
    stats: Stats::None,
    touch: true,
};

static WHITEBOARDS: Simple = Simple {
    path: "/whiteboards",
    scope: "whiteboards",
    table: &PROJECT_WHITEBOARDS,
    label: "Whiteboard",
    prefix: "pwb",
    list: &LIST_WHITEBOARDS,
    create: &CREATE_WHITEBOARD,
    update: &UPDATE_WHITEBOARD,
    filter: |f| {
        Condition::all()
            .add(project_whiteboards::Column::DeletedAt.is_null())
            .add_option(when(f, "search", |v| {
                search_any(&[project_whiteboards::Column::Name], &v)
            }))
            .add_option(when(f, "projectId", |v| {
                project_whiteboards::Column::ProjectId.eq(v)
            }))
    },
    filters: &[F::Search("search"), F::Eq("projectId")],
    dates: &[],
    events: Some([
        PROJECT_WHITEBOARD_CREATED,
        PROJECT_WHITEBOARD_UPDATED,
        PROJECT_WHITEBOARD_DELETED,
    ]),
    data: &["name", "projectId"],
    deleted_data: None,
    prepare: None,
    stats: Stats::None,
    touch: true,
};

/// `withProjectStats` / `withMilestoneStats` over rows, as the list and
/// the detail read them.
pub(crate) async fn decorate(
    db: &weldsuite_db::PgPool,
    stats: Stats,
    rows: Vec<Value>,
) -> Result<Vec<Value>, Fail> {
    Ok(match stats {
        Stats::None => rows,
        Stats::Project => {
            let ids: Vec<String> = rows
                .iter()
                .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned))
                .collect();
            let stats = project_stats(db, &ids).await?;
            with_project_stats(rows, &stats)
        }
        Stats::Milestone => {
            let stats = milestone_stats(db, &milestone_refs(&rows)).await?;
            with_milestone_stats(rows, &stats)
        }
    })
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/// The task list's conditions: the search on the title and description, or
/// the task number it names; the status as any of its aliases; an assignee
/// as the assignee or one of `assigneeIds`; the due dates as `Date`s.
fn tasks_list(f: &Value) -> Condition {
    use tasks::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            Condition::any()
                .add(search_any(&[Column::Title, Column::Description], &v))
                .add_option(param(f, "number").map(|number| {
                    sea_orm::ExprTrait::eq(Column::Number.into_expr(), cast(number, "integer"))
                }))
        }))
        .add_option(when(f, "projectId", |v| Column::ProjectId.eq(v)))
        .add_option(when(f, "status", |_| one_of(f, "statuses", Column::Status)))
        .add_option(when(f, "priority", |v| Column::Priority.eq(v)))
        .add_option(when(f, "type", |v| Column::Type.eq(v)))
        // `sprintId=none`: the backlog, tasks in no sprint.
        .add_option(when(f, "sprintId", |v| {
            if v == "none" {
                Column::SprintId.is_null()
            } else {
                Column::SprintId.eq(v)
            }
        }))
        .add_option(when(f, "milestoneId", |v| Column::MilestoneId.eq(v)))
        .add_option(when(f, "parentTaskId", |v| Column::ParentTaskId.eq(v)))
        .add_option(when(f, "epicId", |v| Column::EpicId.eq(v)))
        .add_option(when(f, "assigneeId", |v| {
            Condition::any().add(Column::AssigneeId.eq(v.clone())).add(
                sea_orm::sea_query::extension::postgres::PgExpr::contains(
                    Column::AssigneeIds.into_expr(),
                    json!([v]),
                ),
            )
        }))
        .add_option(when(f, "dueFrom", |v| {
            sea_orm::ExprTrait::gte(Column::DueDate.into_expr(), cast(v, "timestamp"))
        }))
        .add_option(when(f, "dueTo", |v| {
            sea_orm::ExprTrait::lte(Column::DueDate.into_expr(), cast(v, "timestamp"))
        }))
}

/// The task number a search names (`TASK-1042`, `#1042`, `1042`).
fn number_search(term: &str) -> Option<String> {
    let trimmed = weldsuite_kit::validation::js_trim(term);
    let trimmed = trimmed.strip_prefix('#').unwrap_or(trimmed);
    let lower = trimmed.get(..5).map(str::to_ascii_lowercase);
    let digits = if lower.as_deref() == Some("task-") {
        &trimmed[5..]
    } else {
        trimmed
    };
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then(|| {
        // `Number(numberMatch)`: leading zeros go.
        let stripped = digits.trim_start_matches('0');
        if stripped.is_empty() { "0" } else { stripped }.to_owned()
    })
}

/// A list date filter: `new Date(value)` (an invalid one throws: 500).
fn date_filter(parsed: &zod::Parsed, key: &str) -> Result<Value, Fail> {
    match parsed.text(key) {
        Some(text) => to_date(text),
        None => Ok(Value::Null),
    }
}

async fn list_tasks(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_TASKS, raw.as_deref())?;
    let search = q.text("search");
    let statuses = q
        .text("status")
        .map_or_else(|| json!([]), |status| json!(task_status_aliases(status)));
    let filters = json!({
        "search": search.map_or(Value::Null, |term| json!(term)),
        "number": search.and_then(number_search).map_or(Value::Null, Value::String),
        "projectId": crate::crud::text(&q, "projectId"),
        "status": crate::crud::text(&q, "status"),
        "statuses": statuses,
        "priority": crate::crud::text(&q, "priority"),
        "type": crate::crud::text(&q, "type"),
        "sprintId": crate::crud::text(&q, "sprintId"),
        "milestoneId": crate::crud::text(&q, "milestoneId"),
        "parentTaskId": crate::crud::text(&q, "parentTaskId"),
        "epicId": crate::crud::text(&q, "epicId"),
        "assigneeId": crate::crud::text(&q, "assigneeId"),
        "dueFrom": date_filter(&q, "dueDateFrom")?,
        "dueTo": date_filter(&q, "dueDateTo")?,
    });
    let open = person_access::listed(&caller, "tasks").await?;
    let mut page = list_rows(
        &caller.db,
        &TASKS.entity,
        tasks_list(&filters)
            .add(hr_tasks_open_to(caller.session.actor()))
            .add_option(open),
        &list_query(&q),
    )
    .await?;
    let rows: Vec<Value> = page.rows.into_iter().map(|row| TASKS.js(row)).collect();
    page.rows = with_epics(&caller.db, rows).await?;
    Ok(page.respond())
}

/// A task from `WeldHR` answers only to the people on it; to anyone else,
/// and to a key without an owner, it isn't there.
async fn guard_hr_task(caller: &Caller, id: &str) -> Result<(), Fail> {
    if may_open_hr_task(&caller.db, caller.session.actor(), id).await? {
        Ok(())
    } else {
        Err(not_found("Task", id).into())
    }
}

/// [`guard_hr_task`] for the task a comment is written on.
pub(crate) async fn guard_comment_task(
    caller: &Caller,
    comment: &Map<String, Value>,
) -> Result<(), Fail> {
    match comment.get("taskId").and_then(Value::as_str) {
        Some(task) => guard_hr_task(caller, task).await,
        None => Ok(()),
    }
}

/// The comments of the tasks the caller may see ([`guard_hr_task`]).
pub(crate) fn comments_open_to(caller: &Caller) -> Condition {
    use weldsuite_schema::tenant::task_comments;
    let hidden = sea_orm::sea_query::Query::select()
        .column(tasks::Column::Id)
        .from(tasks::Entity)
        .cond_where(
            Condition::all()
                .add(tasks::Column::SourceType.eq(HR_TASK_SOURCE))
                .add(
                    tasks::Column::Id.not_in_subquery(
                        sea_orm::sea_query::Query::select()
                            .column(tasks::Column::Id)
                            .from(tasks::Entity)
                            .and_where(tasks::Column::SourceType.eq(HR_TASK_SOURCE))
                            .cond_where(hr_tasks_open_to(caller.session.actor()))
                            .to_owned(),
                    ),
                ),
        )
        .to_owned();
    Condition::all().add(task_comments::Column::TaskId.not_in_subquery(hidden))
}

/// [`comments_open_to`] for one comment by id: 404 when it is hidden.
pub(crate) async fn guard_comment(caller: &Caller, id: &str) -> Result<(), Fail> {
    use weldsuite_schema::tenant::task_comments;
    let task: Option<String> = task_comments::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(task_comments::Column::TaskId)
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    match task {
        Some(task) if !may_open_hr_task(&caller.db, caller.session.actor(), &task).await? => {
            Err(not_found("TaskComment", id).into())
        }
        _ => Ok(()),
    }
}

async fn get_task(caller: Caller, Path(id): Path<String>) -> Answer {
    guard_hr_task(&caller, &id).await?;
    person_access::guard(&caller, "tasks", "Task", &id, Act::Read).await?;
    let row = live_or_404(&caller.db, &TASKS, "Task", &id).await?;
    ok(with_epic(&caller.db, row).await?)
}

// `tasks.epic_id` is Rust only (FLOW-023, `RUST_ONLY_COLUMNS` in
// `tools/inventory.mts`): `TASKS` leaves it out, so the task routes read and
// write it here. A row shows `epicId` only when it has one, which keeps every
// answer about a task without an epic exactly Global's.

/// `rows` with `epicId` on those that belong to an epic or a feature.
async fn with_epics(db: &PgPool, mut rows: Vec<Value>) -> Result<Vec<Value>, Fail> {
    let epics = {
        let ids: Vec<&str> = rows
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str))
            .collect();
        epic_ids(db, &ids).await?
    };
    if epics.is_empty() {
        return Ok(rows);
    }
    for row in &mut rows {
        let epic = row
            .get("id")
            .and_then(Value::as_str)
            .and_then(|id| epics.get(id))
            .cloned();
        if let (Some(epic), Value::Object(fields)) = (epic, row) {
            fields.insert("epicId".into(), Value::String(epic));
        }
    }
    Ok(rows)
}

/// `row` with `epicId` when it belongs to an epic or a feature.
async fn with_epic(db: &PgPool, row: Value) -> Result<Value, Fail> {
    Ok(with_epics(db, vec![row])
        .await?
        .pop()
        .unwrap_or(Value::Null))
}

/// The epic a create body links the task to: `Err` with the 400's message
/// when it may not (FLOW-023's rules, as the platform applies them).
async fn create_epic(
    db: &PgPool,
    data: &Map<String, Value>,
    project_id: Option<&str>,
) -> Result<Result<(), String>, Fail> {
    let Some(epic) = data
        .get("epicId")
        .and_then(Value::as_str)
        .filter(|epic| !epic.is_empty())
    else {
        return Ok(Ok(()));
    };
    let text = |key: &str| {
        data.get(key)
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
    };
    let item = LinkedItem {
        id: None,
        project_id,
        kind: Some(text("type").unwrap_or("task")),
        parent_task_id: text("parentTaskId"),
    };
    Ok(match epic_error(db, &item, epic).await? {
        Some(message) => Err(message),
        None => Ok(()),
    })
}

/// `dependsOn` / `blocks` as `createTask`'s callers pass them.
fn link_input(body: &Map<String, Value>) -> LinkInput {
    let ids = |key: &str| -> Option<Vec<String>> {
        body.get(key).and_then(Value::as_array).map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        })
    };
    LinkInput {
        depends_on: ids("dependsOn"),
        blocks: ids("blocks"),
    }
}

/// `parentTaskId` as a change: absent, null or an id.
fn parent_change(body: &Map<String, Value>) -> ParentChange {
    match body.get("parentTaskId") {
        None => ParentChange::Absent,
        Some(Value::String(id)) => ParentChange::Set(id.clone()),
        Some(_) => ParentChange::Null,
    }
}

/// `coerceDates`: `new Date(text)` of a task date, which throws for an
/// invalid one (an empty string too).
fn check_task_dates(data: &Map<String, Value>) -> Result<(), Fail> {
    for key in ["dueDate", "startDate"] {
        if let Some(Value::String(text)) = data.get(key)
            && js_date(text).is_none()
        {
            return Err(internal().into());
        }
    }
    Ok(())
}

fn task_event(row: &Value) -> Value {
    json!({ "id": field(row, "id"), "projectId": field(row, "projectId"), "title": field(row, "title") })
}

fn dependency_failure(failure: &DependencyFailure, id: &str) -> Fail {
    match failure {
        DependencyFailure::NotFound(_) => not_found("Task", id).into(),
        DependencyFailure::Forbidden(message) => forbidden(message.clone()).into(),
        DependencyFailure::Invalid(message) => bad_request(message.clone()).into(),
    }
}

async fn create_task_route(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_TASK, &headers, &body)?;
    let mut data = parsed.body.clone();
    person_access::write(&caller, "tasks", &mut data, None).await?;
    let links = link_input(&data);
    let has_links = data.contains_key("dependsOn") || data.contains_key("blocks");
    data.remove("dependsOn");
    data.remove("blocks");
    let project_id = data
        .get("projectId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Some(project) = &project_id {
        let live: Option<String> = projects::Entity::find_by_id(project.clone())
            .filter(projects::Column::DeletedAt.is_null())
            .select_only()
            .column(projects::Column::Id)
            .into_tuple()
            .one(&orm(&caller.db))
            .await?;
        if live.is_none() {
            return Err(not_found("Project", project).into());
        }
    }
    if let Some(message) = validate_task_relations(
        &caller.db,
        None,
        None,
        Some(project_id.as_deref()),
        &parent_change(&data),
    )
    .await?
    {
        return Err(bad_request(message).into());
    }
    if let Some(message) =
        find_invalid_task_reference(&caller.db, project_id.as_deref(), &references(&data)).await?
    {
        return Err(bad_request(message).into());
    }
    if let Err(message) = create_epic(&caller.db, &data, project_id.as_deref()).await? {
        return Err(bad_request(message).into());
    }
    if has_links
        && let Some(failure) =
            check_new_task_links(&caller.db, &links, &person_access::links(&caller).await?).await?
    {
        return Err(dependency_failure(&failure, ""));
    }
    check_task_dates(&data)?;
    let made = match create_task(
        &caller.db,
        &data,
        project_id.as_deref(),
        caller.session.actor(),
    )
    .await
    {
        Ok(made) => made,
        Err(CreateError::Database(error)) => return Err(error.into()),
        Err(CreateError::InvalidDate) => return Err(internal().into()),
    };
    let mut row = made.row;
    let id = field(&row, "id").as_str().unwrap_or_default().to_owned();
    if has_links {
        if let Some(failure) =
            link_created_task(&caller.db, &id, &links, caller.session.actor()).await?
        {
            return Err(bad_request(failure.message()).into());
        }
        if let Some(linked) = TASKS.find_any(&caller.db, &id).await? {
            row = linked;
        }
    }
    caller.publish(&state.events, PROJECT_TASK_CREATED, &id, task_event(&row));
    created(with_epic(&caller.db, row).await?)
}

/// A task's project, parent, stage, status, type and epic, as a PATCH
/// checks them.
type TaskState = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

/// The only `tasks` columns a PATCH writes.
const PATCHABLE_TASK_COLUMNS: [&str; 23] = [
    "title",
    "description",
    "status",
    "priority",
    "type",
    "stageId",
    "sprintId",
    "milestoneId",
    "parentTaskId",
    "assigneeId",
    "customerId",
    "contactId",
    "personId",
    "startDate",
    "dueDate",
    "estimatedHours",
    "duration",
    "storyPoints",
    "labels",
    "tags",
    "isBillable",
    "repeat",
    "customFields",
];

/// The sprint, milestone, deliverable and stage a body or a row names (the
/// parent has checks of its own).
fn references(data: &Map<String, Value>) -> TaskReferences {
    let get = |key: &str| data.get(key).and_then(Value::as_str).map(str::to_owned);
    TaskReferences {
        sprint_id: get("sprintId"),
        milestone_id: get("milestoneId"),
        deliverable_id: get("deliverableId"),
        // `/v1` has no releases yet.
        release_id: None,
        stage_id: get("stageId"),
        parent_task_id: None,
    }
}

/// The fields a PATCH's `updated` event lists as changed: what the History
/// tab shows, and what cycle time and cumulative flow are worked out from. A
/// stage move that changes the status is listed as the status, as the
/// platform's PATCH does.
const HISTORY_FIELDS: [&str; 15] = [
    "title",
    "status",
    "priority",
    "type",
    "dueDate",
    "startDate",
    "labels",
    "tags",
    "parentTaskId",
    "sprintId",
    "milestoneId",
    "storyPoints",
    "isBillable",
    "epicId",
    "stageId",
];

/// What `update` changes of the stored row, for the event.
fn task_changes(existing: &Value, update: &Map<String, Value>) -> Option<Map<String, Value>> {
    let mut tracked: Map<String, Value> = update
        .iter()
        .filter(|(key, _)| HISTORY_FIELDS.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    if let Some(status) = tracked.get("status")
        && existing.get("status") != Some(status)
    {
        tracked.remove("stageId");
    }
    changes(existing, &tracked)
}

/// `syncAssigneeFields(update, data)`.
fn sync_assignees(update: &mut Map<String, Value>, data: &Map<String, Value>) {
    if let Some(ids) = data.get("assigneeIds") {
        let ids: Vec<Value> = ids.as_array().cloned().unwrap_or_default();
        let first = ids.first().cloned().unwrap_or(Value::Null);
        update.insert(
            "assigneeIds".into(),
            if ids.is_empty() {
                Value::Null
            } else {
                Value::Array(ids)
            },
        );
        update.insert("assigneeId".into(), first);
    } else if let Some(assignee) = data.get("assigneeId") {
        let truthy = assignee.as_str().is_some_and(|s| !s.is_empty());
        update.insert(
            "assigneeIds".into(),
            if truthy {
                json!([assignee])
            } else {
                Value::Null
            },
        );
    }
}

#[allow(clippy::too_many_lines)]
async fn update_task(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_TASK, &headers, &body)?;
    guard_hr_task(&caller, &id).await?;
    person_access::guard(&caller, "tasks", "Task", &id, Act::Update).await?;
    let body = &parsed.body;
    let existing: Option<TaskState> = tasks::Entity::find_by_id(id.clone())
        .filter(tasks::Column::DeletedAt.is_null())
        .select_only()
        .columns([
            tasks::Column::ProjectId,
            tasks::Column::ParentTaskId,
            tasks::Column::StageId,
            tasks::Column::Status,
            tasks::Column::Type,
            tasks::Column::EpicId,
        ])
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    let Some((project, parent_now, stage_now, status, kind_now, epic_now)) = existing else {
        return Err(not_found("Task", &id).into());
    };
    let sent_project = body.get("projectId").map(Value::as_str);
    if let Some(message) = validate_task_relations(
        &caller.db,
        Some((project.as_deref(), parent_now.as_deref())),
        Some(&id),
        sent_project,
        &parent_change(body),
    )
    .await?
    {
        return Err(bad_request(message).into());
    }
    let mut before = live_or_404(&caller.db, &TASKS, "Task", &id).await?;
    let stored_refs = before.as_object().map(references).unwrap_or_default();
    if let Some(message) = find_invalid_task_reference(
        &caller.db,
        project.as_deref(),
        &changed_task_references(&stored_refs, &references(body)),
    )
    .await?
    {
        return Err(bad_request(message).into());
    }
    // FLOW-023: a link the body sets must hold, and a kept link the change
    // breaks (the task became an epic or a subtask) goes.
    let stored = json!({
        "id": id,
        "projectId": project,
        "type": kind_now,
        "parentTaskId": parent_now,
        "epicId": epic_now,
    });
    let sent_epic = sent_text(body.get("epicId"));
    let epic_change = match patch_epic(
        &caller.db,
        &stored,
        &sent_epic,
        &sent_text(body.get("type")),
        &sent_text(body.get("parentTaskId")),
    )
    .await?
    {
        Ok(change) => change,
        Err(message) => return Err(bad_request(message).into()),
    };
    let epic = epic_write(&sent_epic, &epic_change);
    let plan = if body.contains_key("dependsOn") || body.contains_key("blocks") {
        let access = person_access::links(&caller).await?;
        match plan_dependency_update(&caller.db, &id, &link_input(body), &access).await? {
            Ok(plan) => Some(plan),
            Err(failure) => return Err(dependency_failure(&failure, &id)),
        }
    } else {
        None
    };
    let mut date_props = vec!["updatedAt"];
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    for key in PATCHABLE_TASK_COLUMNS {
        let Some(value) = body.get(key) else { continue };
        let value = match (key, value) {
            ("dueDate" | "startDate", Value::String(text)) => {
                date_props.push(key);
                to_date(text)?
            }
            _ => value.clone(),
        };
        update.insert(key.to_owned(), value);
    }
    sync_assignees(&mut update, body);
    let stage_sent = body.get("stageId").map(Value::as_str);
    let change = apply_status_change(
        &caller.db,
        project.as_deref(),
        stage_now.as_deref(),
        status.as_deref(),
        stage_sent,
        update
            .get("status")
            .and_then(Value::as_str)
            .map(str::to_owned),
    )
    .await?;
    if let Some(next) = change.status {
        update.insert("status".into(), json!(next));
    }
    if let Some(stage_id) = change.stage_id {
        update.insert("stageId".into(), json!(stage_id));
    }
    if change.completes {
        update.insert("completedDate".into(), json!(now()));
        date_props.push("completedDate");
    }
    if let Some(plan) = plan {
        let mut tx = caller.db.begin().await?;
        let conn = OrmConn::new(&mut tx);
        write_dependency_rows(&conn, &id, &plan, &now(), caller.session.actor()).await?;
        TASKS
            .patch_on(&conn, &id, &update, true, &date_props)
            .await?;
        set_epic(&conn, &id, &epic).await?;
        tx.commit().await?;
    } else {
        TASKS
            .patch(&caller.db, &id, &update, true, &date_props)
            .await?;
        set_epic(&orm(&caller.db), &id, &epic).await?;
    }
    // An epic or feature that changed type lets go of what it can no longer
    // hold (FLOW-023).
    if let Some(Value::String(kind)) = body.get("type") {
        clear_members(&caller.db, &id, kind_now.as_deref(), Some(kind.as_str())).await?;
    }
    let row = TASKS
        .find_any(&caller.db, &id)
        .await?
        .ok_or_else(|| not_found("Task", &id))?;
    // The epic is written beside the row's own columns, so it joins here.
    before["epicId"] = json!(epic_now);
    match epic {
        Field::Absent => {}
        Field::Null => _ = update.insert("epicId".into(), Value::Null),
        Field::Set(epic) => _ = update.insert("epicId".into(), json!(epic)),
    }
    caller.publish_changes(
        &state.events,
        PROJECT_TASK_UPDATED,
        &id,
        task_event(&row),
        task_changes(&before, &update),
    );
    ok(with_epic(&caller.db, row).await?)
}

async fn delete_task(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    guard_hr_task(&caller, &id).await?;
    person_access::guard(&caller, "tasks", "Task", &id, Act::Delete).await?;
    let removed = soft_delete_task_tree(&caller.db, &id)
        .await?
        .ok_or_else(|| not_found("Task", &id))?;
    for row in removed {
        caller.publish(
            &state.events,
            PROJECT_TASK_DELETED,
            &row.id,
            json!({ "id": row.id, "projectId": row.project_id, "title": row.title }),
        );
    }
    no_content()
}

// ---------------------------------------------------------------------------
// Time entries
// ---------------------------------------------------------------------------

fn time_entries_list(f: &Value) -> Condition {
    use time_entries::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "projectId", |v| Column::ProjectId.eq(v)))
        .add_option(when(f, "taskId", |v| Column::TaskId.eq(v)))
        .add_option(when(f, "userId", |v| Column::UserId.eq(v)))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when_flag(f, "billable", |flag| Column::Billable.eq(flag)))
        .add_option(when(f, "fromDate", |v| {
            sea_orm::ExprTrait::gte(Column::Date.into_expr(), cast(v, "date"))
        }))
        .add_option(when(f, "toDate", |v| {
            sea_orm::ExprTrait::lte(Column::Date.into_expr(), cast(v, "date"))
        }))
}

async fn list_time_entries(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_TIME_ENTRIES, raw.as_deref())?;
    let filters = json!({
        "projectId": crate::crud::text(&q, "projectId"),
        "taskId": crate::crud::text(&q, "taskId"),
        "userId": crate::crud::text(&q, "userId"),
        "status": crate::crud::text(&q, "status"),
        "billable": crate::crud::flag(&q, "billable"),
        "fromDate": crate::crud::text(&q, "fromDate"),
        "toDate": crate::crud::text(&q, "toDate"),
    });
    let open = person_access::listed(&caller, "time_entries").await?;
    let mut page = list_rows(
        &caller.db,
        &TIME_ENTRIES.entity,
        time_entries_list(&filters).add_option(open),
        &list_query(&q),
    )
    .await?;
    page.rows = page
        .rows
        .into_iter()
        .map(|row| TIME_ENTRIES.js(row))
        .collect();
    Ok(page.respond())
}

async fn get_time_entry(caller: Caller, Path(id): Path<String>) -> Answer {
    person_access::guard(&caller, "time_entries", "TimeEntry", &id, Act::Read).await?;
    crate::crud::get_live(&caller.db, &TIME_ENTRIES, "TimeEntry", &id).await
}

/// `String(value)` of a string or a number.
fn js_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(n) => weldsuite_core_domain::js::number_text(n.as_f64().unwrap_or(f64::NAN)),
        other => other.to_string(),
    }
}

/// `computeCost(rate, duration)`: `String((duration / 60) * rate)`, or null.
fn compute_cost(rate: Option<&Value>, duration: Option<&Value>) -> Value {
    let number = |value: Option<&Value>| -> Option<f64> {
        match value? {
            Value::Null => None,
            Value::Number(n) => n.as_f64(),
            Value::String(text) => Some(weldsuite_kit::validation::js_number(text)),
            _ => Some(f64::NAN),
        }
    };
    let (Some(rate), Some(duration)) = (number(rate), number(duration)) else {
        return Value::Null;
    };
    if !rate.is_finite() || !duration.is_finite() {
        return Value::Null;
    }
    json!(weldsuite_core_domain::js::number_text(
        (duration / 60.0) * rate
    ))
}

/// `value ? new Date(value) : null`.
fn date_or_null(value: Option<&Value>) -> Result<Value, Fail> {
    match value.and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(text) => to_date(text),
        None => Ok(Value::Null),
    }
}

fn time_entry_event(id: &str, row: &Value, user: &Value) -> Value {
    let duration = match row.get("duration") {
        Some(Value::String(text)) => {
            weldsuite_core_domain::js::number_value(weldsuite_kit::validation::js_number(text))
        }
        Some(Value::Number(n)) => Value::Number(n.clone()),
        _ => json!(0),
    };
    json!({
        "id": id,
        "projectId": field(row, "projectId"),
        "taskId": field(row, "taskId"),
        "userId": user,
        "duration": duration,
    })
}

async fn create_time_entry(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let mut parsed = zod::json(&CREATE_TIME_ENTRY, &headers, &body)?;
    person_access::write(&caller, "time_entries", &mut parsed.body, None).await?;
    let body = &parsed.body;
    let user = caller
        .session
        .user_id
        .clone()
        .or_else(|| {
            body.get("userId")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .filter(|u| !u.is_empty());
    let Some(user) = user else {
        return Err(bad_request("userId is required for workspace API keys").into());
    };
    let stamp = now();
    let id = generate_id("te");
    let or_null = |key: &str| match body.get(key) {
        Some(Value::Null) | None => Value::Null,
        Some(value) => value.clone(),
    };
    let mut values = Map::new();
    values.insert("id".into(), json!(id));
    values.insert("projectId".into(), or_null("projectId"));
    values.insert("taskId".into(), or_null("taskId"));
    values.insert("userId".into(), json!(user));
    values.insert("date".into(), or_null("date"));
    values.insert(
        "duration".into(),
        json!(js_string(body.get("duration").unwrap_or(&Value::Null))),
    );
    values.insert("description".into(), or_null("description"));
    values.insert("activity".into(), or_null("activity"));
    values.insert(
        "billable".into(),
        body.get("billable").cloned().unwrap_or(json!(true)),
    );
    values.insert(
        "rate".into(),
        body.get("rate")
            .map_or(Value::Null, |rate| json!(js_string(rate))),
    );
    values.insert(
        "cost".into(),
        compute_cost(body.get("rate"), body.get("duration")),
    );
    values.insert("startTime".into(), date_or_null(body.get("startTime"))?);
    values.insert("endTime".into(), date_or_null(body.get("endTime"))?);
    values.insert("location".into(), or_null("location"));
    values.insert(
        "isRemote".into(),
        body.get("isRemote").cloned().unwrap_or(json!(false)),
    );
    values.insert("status".into(), json!("draft"));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    let row = TIME_ENTRIES
        .insert(
            &caller.db,
            &values,
            &["startTime", "endTime", "createdAt", "updatedAt"],
        )
        .await?;
    caller.publish(
        &state.events,
        PROJECT_TIME_ENTRY_CREATED,
        &id,
        time_entry_event(&id, &row, &json!(user)),
    );
    created(row)
}

const PLAIN_UPDATE_FIELDS: [&str; 8] = [
    "date",
    "description",
    "activity",
    "billable",
    "location",
    "isRemote",
    "taskId",
    "projectId",
];

async fn update_time_entry(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let mut parsed = zod::json(&UPDATE_TIME_ENTRY, &headers, &body)?;
    person_access::guard(&caller, "time_entries", "TimeEntry", &id, Act::Update).await?;
    person_access::write(&caller, "time_entries", &mut parsed.body, Some(&id)).await?;
    let body = &parsed.body;
    let existing = live_or_404(&caller.db, &TIME_ENTRIES, "TimeEntry", &id).await?;
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    for key in PLAIN_UPDATE_FIELDS {
        if let Some(value) = body.get(key) {
            update.insert(key.into(), value.clone());
        }
    }
    if let Some(duration) = body.get("duration") {
        update.insert("duration".into(), json!(js_string(duration)));
    }
    if let Some(rate) = body.get("rate") {
        let rate = if rate.is_null() {
            Value::Null
        } else {
            json!(js_string(rate))
        };
        update.insert("rate".into(), rate);
    }
    if body.contains_key("startTime") {
        update.insert("startTime".into(), date_or_null(body.get("startTime"))?);
    }
    if body.contains_key("endTime") {
        update.insert("endTime".into(), date_or_null(body.get("endTime"))?);
    }
    if body.contains_key("rate") || body.contains_key("duration") {
        let pick = |key: &str| match body.get(key) {
            Some(Value::Null) | None => existing.get(key).cloned(),
            Some(value) => Some(value.clone()),
        };
        update.insert(
            "cost".into(),
            compute_cost(pick("rate").as_ref(), pick("duration").as_ref()),
        );
    }
    let row = TIME_ENTRIES
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &dates(&parsed, &["updatedAt", "startTime", "endTime"]),
        )
        .await?
        .ok_or_else(|| internal_with("Failed to update time entry"))?;
    let user = field(&row, "userId");
    caller.publish(
        &state.events,
        PROJECT_TIME_ENTRY_UPDATED,
        &id,
        time_entry_event(&id, &row, &user),
    );
    ok(row)
}

async fn delete_time_entry(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    person_access::guard(&caller, "time_entries", "TimeEntry", &id, Act::Delete).await?;
    let row = soft_delete(&caller.db, &TIME_ENTRIES, &id)
        .await?
        .ok_or_else(|| not_found("TimeEntry", &id))?;
    let user = field(&row, "userId");
    caller.publish(
        &state.events,
        PROJECT_TIME_ENTRY_DELETED,
        &id,
        time_entry_event(&id, &row, &user),
    );
    no_content()
}

/// The person who creates a project joins it as an owner, as in the app; the
/// project stands even when that fails (they manage it).
pub(crate) async fn add_creator(state: &ExternalApiState, caller: &Caller, project: &str) {
    let Some(user) = caller
        .session
        .user_id
        .as_deref()
        .filter(|id| !id.is_empty())
    else {
        return;
    };
    let id = generate_id("pmem");
    let at = weldsuite_db::utc_now();
    let added = project_members::Entity::insert(project_members::ActiveModel {
        id: Set(id.clone()),
        project_id: Set(project.to_owned()),
        user_id: Set(user.to_owned()),
        role: Set("owner".to_owned()),
        is_active: Set(true),
        joined_at: Set(at),
        created_at: Set(at),
        updated_at: Set(at),
        ..Default::default()
    })
    .exec_without_returning(&orm(&caller.db))
    .await;
    match added {
        Ok(_) => caller.publish(
            &state.events,
            PROJECT_MEMBER_ADDED,
            &id,
            json!({ "id": id, "projectId": project, "userId": user, "role": "owner" }),
        ),
        Err(error) => {
            tracing::error!(%error, "external-api: the project's creator did not join it");
        }
    }
}

/// The rows of a decorated list (`list_rows` then [`decorate`]).
pub(crate) async fn decorated_page(
    caller: &Caller,
    spec: &Simple,
    parsed: &zod::Parsed,
    condition: Condition,
) -> Answer {
    let mut page = list_rows(
        &caller.db,
        &spec.table.entity,
        condition,
        &list_query(parsed),
    )
    .await?;
    let rows = page
        .rows
        .into_iter()
        .map(|row| spec.table.js(row))
        .collect();
    page.rows = decorate(&caller.db, spec.stats, rows).await?;
    Ok(page.respond())
}

#[cfg(test)]
mod tests;
