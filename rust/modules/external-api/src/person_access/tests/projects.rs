//! Projects and what is in them: a person reaches those of their projects.

use super::*;

const CLEANUP: &str = "
    create temp table if not exists pj_projects (id text);
    truncate pj_projects;
    insert into pj_projects select id from projects
        where project_manager_id like 'u\\_pj\\_%' or id like '%\\_pj\\_%';
    delete from tasks where id like '%\\_pj\\_%' or title like 'pj %'
        or project_id in (select id from pj_projects);
    delete from task_tags where user_id like 'u\\_pj\\_%';
    delete from files where id like '%\\_pj\\_%';
    delete from project_goals where project_id in (select id from pj_projects);
    delete from sprints where project_id in (select id from pj_projects);
    delete from milestones where project_id in (select id from pj_projects);
    delete from project_documents where project_id in (select id from pj_projects);
    delete from project_files where project_id in (select id from pj_projects);
    delete from project_labels where id like '%\\_pj\\_%' or project_id in (select id from pj_projects);
    delete from project_messages where project_id in (select id from pj_projects);
    delete from project_whiteboards where project_id in (select id from pj_projects);
    delete from project_members where project_id in (select id from pj_projects);
    delete from projects where id in (select id from pj_projects);
";

/// Ann manages A and B. In A, Bob is a member, Dan an admin and Vic a viewer.
/// Eve left A. Cas is in nothing.
const SEED: &str = "
    insert into projects (id, name, project_manager_id, created_at, updated_at) values
        ('prj_pj_a', 'A', 'u_pj_ann', now(), now()),
        ('prj_pj_b', 'B', 'u_pj_ann', now(), now());
    insert into project_members (id, project_id, user_id, role, is_active, hourly_rate, created_at, updated_at) values
        ('pmb_pj_ann', 'prj_pj_a', 'u_pj_ann', 'owner', true, 90, now(), now()),
        ('pmb_pj_bob', 'prj_pj_a', 'u_pj_bob', 'member', true, 50, now(), now()),
        ('pmb_pj_dan', 'prj_pj_a', 'u_pj_dan', 'admin', true, 60, now(), now()),
        ('pmb_pj_vic', 'prj_pj_a', 'u_pj_vic', 'viewer', true, 40, now(), now()),
        ('pmb_pj_eve', 'prj_pj_a', 'u_pj_eve', 'member', false, 40, now(), now());
    insert into tasks (id, title, project_id, created_at, updated_at) values
        ('tsk_pj_a', 'In A', 'prj_pj_a', now(), now()),
        ('tsk_pj_b', 'In B', 'prj_pj_b', now(), now()),
        ('tsk_pj_free', 'Free', null, now(), now());
    insert into project_goals (id, project_id, created_at, updated_at) values
        ('gol_pj_a', 'prj_pj_a', now(), now()), ('gol_pj_b', 'prj_pj_b', now(), now());
    insert into sprints (id, project_id, name, status, start_date, end_date, created_at, updated_at) values
        ('spr_pj_a', 'prj_pj_a', 'S', 'planned', now(), now(), now(), now()),
        ('spr_pj_b', 'prj_pj_b', 'S', 'planned', now(), now(), now(), now());
    insert into milestones (id, project_id, name, due_date, created_at, updated_at) values
        ('mst_pj_a', 'prj_pj_a', 'M', now(), now(), now()),
        ('mst_pj_b', 'prj_pj_b', 'M', now(), now(), now());
    insert into project_documents (id, project_id, title, created_at, updated_at) values
        ('doc_pj_a', 'prj_pj_a', 'D', now(), now()), ('doc_pj_b', 'prj_pj_b', 'D', now(), now());
    insert into project_files (id, project_id, file_name, mime_type, file_size, storage_path, created_at, updated_at) values
        ('pfl_pj_a', 'prj_pj_a', 'F', 'text/plain', 1, 'a', now(), now()),
        ('pfl_pj_b', 'prj_pj_b', 'F', 'text/plain', 1, 'b', now(), now());
    insert into project_labels (id, project_id, name, color, created_at, updated_at) values
        ('lbl_pj_a', 'prj_pj_a', 'L', '#fff', now(), now()),
        ('lbl_pj_b', 'prj_pj_b', 'L', '#fff', now(), now()),
        ('lbl_pj_free', null, 'L', '#fff', now(), now());
    insert into project_messages (id, conversation_id, project_id, sender_id, message, created_at, updated_at) values
        ('msg_pj_a', 'c', 'prj_pj_a', 'u_pj_ann', 'hi', now(), now()),
        ('msg_pj_b', 'c', 'prj_pj_b', 'u_pj_ann', 'hi', now(), now());
    insert into project_whiteboards (id, project_id, name, created_at, updated_at) values
        ('pwb_pj_a', 'prj_pj_a', 'W', now(), now()), ('pwb_pj_b', 'prj_pj_b', 'W', now(), now());
    insert into task_tags (id, user_id, name, color, created_at, updated_at) values
        ('ttg_pj_ann', 'u_pj_ann', 'T', '#fff', now(), now());
    insert into files (id, file_name, mime_type, file_size, storage_path, file_type, entity_type, entity_id, created_at, updated_at) values
        ('fil_pj_a', 'S', 'x', 1, 'a', 'spreadsheet', 'project', 'prj_pj_a', now(), now()),
        ('fil_pj_b', 'S', 'x', 1, 'b', 'spreadsheet', 'project', 'prj_pj_b', now(), now());
";

const ANN: &str = "u_pj_ann";
const BOB: &str = "u_pj_bob";
const CAS: &str = "u_pj_cas";
const DAN: &str = "u_pj_dan";
const EVE: &str = "u_pj_eve";
const VIC: &str = "u_pj_vic";
const ADMIN: &str = "u_pj_cas+all";

/// Each object: its path, its row in A, its row in B, its row in no project.
const OBJECTS: [(&str, &str, &str, Option<&str>); 9] = [
    ("/projects", "prj_pj_a", "prj_pj_b", None),
    ("/tasks", "tsk_pj_a", "tsk_pj_b", Some("tsk_pj_free")),
    ("/goals", "gol_pj_a", "gol_pj_b", None),
    ("/sprints", "spr_pj_a", "spr_pj_b", None),
    ("/milestones", "mst_pj_a", "mst_pj_b", None),
    ("/project-documents", "doc_pj_a", "doc_pj_b", None),
    ("/project-files", "pfl_pj_a", "pfl_pj_b", None),
    (
        "/project-labels",
        "lbl_pj_a",
        "lbl_pj_b",
        Some("lbl_pj_free"),
    ),
    ("/whiteboards", "pwb_pj_a", "pwb_pj_b", None),
];

#[tokio::test]
async fn a_person_reaches_the_projects_they_are_in() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    // One connection: the cleanup's temporary table is its own.
    let db = master_pool(&tenant_url, 1).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    nothing_shows_to_an_outsider(&app).await;
    reads(&app).await;
    members_write_and_viewers_read(&app).await;
    messages(&app).await;
    members(&app).await;
    projects(&app).await;
    links(&app).await;

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

/// Every place at once, so a failure names all that show.
async fn nothing_shows_to_an_outsider(app: &Router) {
    let mut shown = Vec::new();
    let more = [
        ("/project-messages", "msg_pj_a", "msg_pj_b", None),
        ("/project-members", "pmb_pj_ann", "pmb_pj_bob", None),
        ("/task-tags", "ttg_pj_ann", "ttg_pj_ann", None),
    ];
    for caller in [CAS, EVE] {
        for (path, a, _, free) in OBJECTS.into_iter().chain(more) {
            let listed = seeded(app, path, caller).await;
            if listed != free.map(str::to_owned).into_iter().collect::<Vec<_>>() {
                shown.push(format!("{caller} lists {path}: {listed:?}"));
            }
            for method in ["GET", "PATCH", "DELETE"] {
                let body = (method == "PATCH").then(|| json!({ "name": "Mine", "title": "Mine" }));
                let (status, _) =
                    call(app, method, &format!("{path}/{a}"), caller, body.as_ref()).await;
                if status != StatusCode::NOT_FOUND {
                    shown.push(format!("{caller} {method} {path}/{a}: {status}"));
                }
            }
        }
        let sheets = seeded(app, "/project-sheets", caller).await;
        if !sheets.is_empty() {
            shown.push(format!("{caller} lists /project-sheets: {sheets:?}"));
        }
    }
    assert!(shown.is_empty(), "{shown:#?}");
}

async fn reads(app: &Router) {
    for (path, a, b, free) in OBJECTS {
        let mut one = vec![a.to_owned()];
        one.extend(free.map(str::to_owned));
        let mut both = vec![a.to_owned(), b.to_owned()];
        both.extend(free.map(str::to_owned));
        for (caller, want) in [
            (ANN, &both),
            (ADMIN, &both),
            (KEY, &both),
            (BOB, &one),
            (DAN, &one),
            (VIC, &one),
        ] {
            assert_eq!(
                &seeded(app, path, caller).await,
                want,
                "{path} as {caller:?}"
            );
        }
        for caller in [ANN, ADMIN, KEY, BOB, VIC] {
            expect(app, "GET", &format!("{path}/{a}"), caller, None, 200).await;
        }
        for caller in [BOB, DAN, VIC] {
            expect(app, "GET", &format!("{path}/{b}"), caller, None, 404).await;
        }
        // Asking for a project they aren't in finds nothing.
        if path != "/projects" {
            let other = format!("{path}?projectId=prj_pj_b");
            assert_eq!(seeded(app, &other, BOB).await, Vec::<String>::new());
        }
    }
    assert_eq!(seeded(app, "/project-sheets", BOB).await, ["fil_pj_a"]);
    for caller in [ANN, KEY] {
        assert_eq!(seeded(app, "/project-sheets", caller).await.len(), 2);
    }
    assert_eq!(seeded(app, "/task-tags", ANN).await, ["ttg_pj_ann"]);
    assert_eq!(seeded(app, "/task-tags", KEY).await, ["ttg_pj_ann"]);
}

async fn members_write_and_viewers_read(app: &Router) {
    for (path, a, _, _) in &OBJECTS[1..] {
        let row = format!("{path}/{a}");
        let body = json!({ "name": "New", "title": "New" });
        expect(app, "PATCH", &row, VIC, Some(&body), 403).await;
        expect(app, "DELETE", &row, VIC, None, 403).await;
        let body = if *path == "/goals" {
            json!({ "metadata": {} })
        } else {
            body
        };
        expect(app, "PATCH", &row, BOB, Some(&body), 200).await;
    }
    // Nothing is put in, or moved to, a project they can't write to.
    for (path, extra) in [
        ("/tasks", json!({ "title": "pj new" })),
        (
            "/milestones",
            json!({ "name": "New", "dueDate": "2027-01-04T10:00:00Z" }),
        ),
        ("/project-labels", json!({ "name": "New" })),
        ("/whiteboards", json!({ "name": "New" })),
        ("/project-messages", json!({ "body": "New" })),
    ] {
        for (caller, project, want) in [
            (CAS, "prj_pj_a", 404),
            (BOB, "prj_pj_b", 404),
            (VIC, "prj_pj_a", 403),
            (BOB, "prj_pj_a", 201),
        ] {
            let mut body = extra.clone();
            body["projectId"] = json!(project);
            expect(app, "POST", path, caller, Some(&body), want).await;
        }
    }
    let away = json!({ "projectId": "prj_pj_b" });
    expect(app, "PATCH", "/milestones/mst_pj_a", BOB, Some(&away), 404).await;
    // A task of no project stays the workspace's.
    let title = json!({ "title": "Free still" });
    expect(app, "PATCH", "/tasks/tsk_pj_free", CAS, Some(&title), 200).await;
    expect(app, "DELETE", "/milestones/mst_pj_a", BOB, None, 204).await;
    expect(app, "DELETE", "/tasks/tsk_pj_b", BOB, None, 404).await;
}

async fn messages(app: &Router) {
    let hers = "/project-messages/msg_pj_a";
    let text = json!({ "message": "changed" });
    expect(app, "PATCH", hers, BOB, Some(&text), 403).await;
    expect(app, "DELETE", hers, BOB, None, 403).await;
    expect(app, "PATCH", hers, ANN, Some(&text), 200).await;
    let new = json!({ "projectId": "prj_pj_a", "body": "mine", "authorId": ANN });
    let row = expect(app, "POST", "/project-messages", BOB, Some(&new), 201).await;
    says(&row, "mine", BOB);
    assert_eq!(row["conversationId"], "prj_pj_a");
    let his = format!("/project-messages/{}", row["id"].as_str().expect("an id"));
    says(&expect(app, "GET", &his, BOB, None, 200).await, "mine", BOB);
    let (_, list) = call(app, "GET", "/project-messages?search=mine", BOB, None).await;
    says(&list["data"][0], "mine", BOB);
    let edit = json!({ "body": "edited" });
    let row = expect(app, "PATCH", &his, BOB, Some(&edit), 200).await;
    says(&row, "edited", BOB);
    assert!(!row["editedAt"].is_null());
    // The column's own names still work.
    let row = expect(app, "PATCH", &his, BOB, Some(&text), 200).await;
    says(&row, "changed", BOB);
    // A workspace key names who wrote it.
    let row = expect(app, "POST", "/project-messages", "", Some(&new), 201).await;
    says(&row, "mine", ANN);
    // Someone who manages the project may remove anyone's.
    expect(app, "DELETE", &his, DAN, None, 204).await;
}

/// A project message under both its documented names and the column's.
fn says(row: &Value, text: &str, author: &str) {
    for (key, want) in [
        ("body", text),
        ("message", text),
        ("authorId", author),
        ("senderId", author),
    ] {
        assert_eq!(row[key], want, "{key}: {row}");
    }
}

async fn members(app: &Router) {
    let list = "/project-members?projectId=prj_pj_a";
    let (_, body) = call(app, "GET", list, BOB, None).await;
    for row in body["data"].as_array().expect("a list") {
        let own = row["userId"] == BOB;
        assert_eq!(!row["hourlyRate"].is_null(), own, "{row}");
    }
    let row = expect(app, "GET", "/project-members/pmb_pj_dan", BOB, None, 200).await;
    assert!(row["hourlyRate"].is_null());
    let row = expect(app, "GET", "/project-members/pmb_pj_bob", DAN, None, 200).await;
    assert!(!row["hourlyRate"].is_null());

    let join = |project: &str, user: &str, role: &str| json!({ "projectId": project, "userId": user, "role": role });
    let new = "/project-members";
    expect(
        app,
        "POST",
        new,
        CAS,
        Some(&join("prj_pj_a", CAS, "member")),
        404,
    )
    .await;
    expect(
        app,
        "POST",
        new,
        BOB,
        Some(&join("prj_pj_a", CAS, "member")),
        403,
    )
    .await;
    expect(
        app,
        "POST",
        new,
        DAN,
        Some(&join("prj_pj_a", CAS, "Owner")),
        403,
    )
    .await;
    let row = expect(
        app,
        "POST",
        new,
        DAN,
        Some(&join("prj_pj_a", CAS, "member")),
        201,
    )
    .await;
    assert_eq!(seeded(app, "/projects", CAS).await, ["prj_pj_a"]);
    let cas = format!("/project-members/{}", row["id"].as_str().expect("an id"));

    let owner = json!({ "role": "owner" });
    expect(
        app,
        "PATCH",
        "/project-members/pmb_pj_bob",
        BOB,
        Some(&owner),
        403,
    )
    .await;
    expect(
        app,
        "PATCH",
        "/project-members/pmb_pj_dan",
        DAN,
        Some(&owner),
        403,
    )
    .await;
    let less = json!({ "role": "viewer" });
    expect(
        app,
        "PATCH",
        "/project-members/pmb_pj_ann",
        DAN,
        Some(&less),
        403,
    )
    .await;
    expect(app, "DELETE", "/project-members/pmb_pj_ann", DAN, None, 403).await;
    // A membership doesn't move to another project or person.
    let away = json!({ "projectId": "prj_pj_b", "userId": DAN, "role": "viewer" });
    let row = expect(app, "PATCH", &cas, DAN, Some(&away), 200).await;
    assert_eq!(
        (&row["projectId"], &row["userId"]),
        (&json!("prj_pj_a"), &json!(CAS))
    );
    expect(app, "DELETE", &cas, DAN, None, 204).await;
    assert_eq!(seeded(app, "/projects", CAS).await, Vec::<String>::new());
}

async fn projects(app: &Router) {
    let name = json!({ "name": "A" });
    for caller in [BOB, VIC] {
        expect(app, "PATCH", "/projects/prj_pj_a", caller, Some(&name), 403).await;
        expect(app, "DELETE", "/projects/prj_pj_a", caller, None, 403).await;
    }
    expect(app, "PATCH", "/projects/prj_pj_a", DAN, Some(&name), 200).await;
    let take = json!({ "projectManagerId": DAN });
    expect(app, "PATCH", "/projects/prj_pj_a", DAN, Some(&take), 403).await;
    // Who creates a project is in it, also when someone else manages it.
    for body in [
        json!({ "name": "Mine" }),
        json!({ "name": "Hers", "projectManagerId": ANN }),
    ] {
        let row = expect(app, "POST", "/projects", CAS, Some(&body), 201).await;
        let path = format!("/projects/{}", row["id"].as_str().expect("an id"));
        let manager = body["projectManagerId"].as_str().unwrap_or(CAS);
        assert_eq!(row["projectManagerId"], manager);
        expect(app, "GET", &path, CAS, None, 200).await;
        expect(app, "GET", &path, BOB, None, 404).await;
        expect(app, "PATCH", &path, CAS, Some(&name), 200).await;
    }
}

async fn links(app: &Router) {
    for (linked, want) in [("tsk_pj_b", 403), ("tsk_pj_free", 201)] {
        let body = json!({ "title": "pj linked", "projectId": "prj_pj_a", "dependsOn": [linked] });
        expect(app, "POST", "/tasks", BOB, Some(&body), want).await;
    }
    let body = json!({ "blocks": ["tsk_pj_b"] });
    expect(app, "PATCH", "/tasks/tsk_pj_a", BOB, Some(&body), 403).await;
    expect(app, "PATCH", "/tasks/tsk_pj_a", ANN, Some(&body), 200).await;
}

/// The seeded rows a list answers, sorted.
async fn seeded(app: &Router, path: &str, caller: &str) -> Vec<String> {
    let mark = if path.contains('?') { '&' } else { '?' };
    let path = format!("{path}{mark}limit=200");
    let (status, body) = call(app, "GET", &path, caller, None).await;
    assert_eq!(status, StatusCode::OK, "{path} as {caller:?}: {body}");
    let mut found: Vec<String> = body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|row| row["id"].as_str())
        .filter(|id| id.contains("_pj_"))
        .map(str::to_owned)
        .collect();
    found.sort();
    found
}
