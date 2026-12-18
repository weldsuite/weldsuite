//! The persona creates tasks (AGENT-019): with `tasks:create` and
//! `projects:read`, in a project the person may add tasks to, assigned to
//! them; anywhere else it is told why not.

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use weldsuite_db::orm;
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{project_members, projects, tasks};

use super::*;

const MAKER: &str = "user_task_maker";

/// A live project named `name`; `role`: the maker's membership, if any.
async fn project(db: &PgPool, name: &str, role: Option<&str>) -> String {
    let id = generate_id("prj");
    let now = weldsuite_db::utc_now();
    projects::Entity::insert(projects::ActiveModel {
        id: sea_orm::Set(id.clone()),
        name: sea_orm::Set(name.to_owned()),
        status: sea_orm::Set("Active".to_owned()),
        created_at: sea_orm::Set(now),
        updated_at: sea_orm::Set(now),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await
    .expect("project");
    if let Some(role) = role {
        project_members::Entity::insert(project_members::ActiveModel {
            id: sea_orm::Set(generate_id("pm")),
            project_id: sea_orm::Set(id.clone()),
            user_id: sea_orm::Set(MAKER.to_owned()),
            role: sea_orm::Set(role.to_owned()),
            is_active: sea_orm::Set(true),
            joined_at: sea_orm::Set(now),
            created_at: sea_orm::Set(now),
            updated_at: sea_orm::Set(now),
            ..Default::default()
        })
        .exec_without_returning(&orm(db))
        .await
        .expect("member");
    }
    id
}

fn ask(content: &str) -> Value {
    json!({ "messages": [{ "role": "user", "content": content }] })
}

const MAKES_TASKS: [&str; 5] = [
    "agents:read",
    "weldagent:use",
    "tasks:read",
    "tasks:create",
    "projects:read",
];

#[tokio::test]
async fn the_persona_creates_a_task_in_the_persons_project_assigned_to_them() {
    let Some(tenant) = tenant() else { return };
    let mine = project(&tenant, "Analytics rollout", Some("member")).await;
    let watched = project(&tenant, "Board reporting", Some("viewer")).await;
    let elsewhere = project(&tenant, "Someone else's", None).await;
    let title = format!("Every app needs analytics {}", generate_id("t"));
    let call = |project: Option<&str>| {
        let mut args = json!({ "title": title, "dueDate": "2026-12-31" });
        if let Some(project) = project {
            args["projectId"] = json!(project);
        }
        args
    };
    let fake = FakeProvider::new()
        .reply_tool_call("create_task", &call(None))
        .reply_tool_call("create_task", &call(Some(&elsewhere)))
        .reply_tool_call("create_task", &call(Some(&watched)))
        .reply_tool_call("create_task", &call(Some("prj_missing")))
        .reply_tool_call("create_task", &call(Some(&mine)))
        .reply_text("Created.");
    let router = app_as(
        tenant.clone(),
        Some(Ai::fake(config(), fake.clone())),
        &MAKES_TASKS,
        MAKER,
    );
    let (status, text, _) = post(
        &router,
        "/ai/chat",
        &ask("create task that every app needs analytics"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json_of(&text)["data"]["text"], "Created.");

    let calls = fake.calls();
    assert_eq!(calls.len(), 6);
    assert!(
        lookup_tool_names(&calls[0]).contains(&"create_task".to_owned()),
        "{:?}",
        lookup_tool_names(&calls[0])
    );
    let system = calls[0].body["messages"][0]["content"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    assert!(system.contains("CREATING TASKS"), "{system}");
    assert!(!system.contains("You only read"), "{system}");

    // What each call answered the model: the last tool message of the next request.
    let told = |step: usize| {
        calls[step].body["messages"]
            .as_array()
            .and_then(|messages| messages.iter().rev().find(|m| m["role"] == "tool"))
            .map(|message| message["content"].to_string())
            .unwrap_or_default()
    };
    assert!(
        told(1).contains("Every task needs a project"),
        "{}",
        told(1)
    );
    // Not a member, and only a viewer.
    assert!(
        told(2).contains("can't add tasks to that project"),
        "{}",
        told(2)
    );
    assert!(
        told(3).contains("can't add tasks to that project"),
        "{}",
        told(3)
    );
    assert!(
        told(4).contains("No project has that projectId"),
        "{}",
        told(4)
    );

    // One task, in the person's own project: theirs, due when asked.
    let made = tasks::Entity::find()
        .filter(tasks::Column::Title.eq(title.as_str()))
        .all(&orm(&tenant))
        .await
        .expect("tasks");
    assert_eq!(made.len(), 1, "{made:?}");
    let task = &made[0];
    assert_eq!(task.project_id.as_deref(), Some(mine.as_str()));
    assert_eq!(task.assignee_id.as_deref(), Some(MAKER));
    assert_eq!(task.reporter_id.as_deref(), Some(MAKER));
    assert_eq!(task.status, "todo");
    assert!(task.number.is_some());
    assert_eq!(
        task.due_date.map(|due| due.date().to_string()).as_deref(),
        Some("2026-12-31")
    );
    assert!(told(5).contains(&title), "{}", told(5));
}

#[tokio::test]
async fn without_projects_or_the_create_permission_the_persona_only_reads() {
    let Some(tenant) = tenant() else { return };
    for permissions in [
        // May create tasks, but can't find a project to put one in.
        &["agents:read", "weldagent:use", "tasks:read", "tasks:create"][..],
        // May see projects and tasks, but not create one.
        &[
            "agents:read",
            "weldagent:use",
            "tasks:read",
            "projects:read",
        ][..],
    ] {
        let fake = FakeProvider::new().reply_text("I can't do that here.");
        let router = app_as(
            tenant.clone(),
            Some(Ai::fake(config(), fake.clone())),
            permissions,
            MAKER,
        );
        let (status, _, _) = post(&router, "/ai/chat", &ask("create a task")).await;
        assert_eq!(status, StatusCode::OK);
        let call = &fake.calls()[0];
        assert!(
            !lookup_tool_names(call).contains(&"create_task".to_owned()),
            "{permissions:?}"
        );
        let system = call.body["messages"][0]["content"]
            .as_str()
            .unwrap_or_default();
        // Once a test installed the workspace's tools for the process, it may
        // change the workspace through those instead; never by create_task.
        let changes = tool_names(call).contains(&"change_workspace".to_owned());
        assert_eq!(
            system.contains("You only read"),
            !changes,
            "{permissions:?}"
        );
        assert!(!system.contains("CREATING TASKS"), "{permissions:?}");
    }
}
