//! The whiteboards of a project as the native WeldFlow apps read them, held
//! against the file they generate their client from
//! (`apps/mobile-shared/openapi/weldflow.yaml`): `listProjectBoards`,
//! `convertBoard` and `renderBoard`, sent as the file describes them through
//! board-api's router as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The rooms are a fake that answers the
//! two calls a render makes (the room's `snapshot`, the engine's `render`).
//!
//! The file's other operations are checked in
//! `modules/flow/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test has its own project and boards, replaced at its start.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_board::BoardState;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::collab::{BOARD_ENGINE, BOARD_ROOM};
use weldsuite_ports::{BoxFuture, CollabError, CollabRooms};

const WORKSPACE: &str = "org_openapi_contract_flow_board";
const USER: &str = "user_openapi_contract_flow_board";

/// A converted board in the project.
const BOARD: &str = "board_contract_flow";
/// An old project whiteboard, not converted yet.
const LEGACY: &str = "pwb_contract_flow_old";

/// What the test leaves in the shared test tenant, removed before and after
/// it: other suites clear `projects` and would trip over the whiteboard's
/// foreign key (connect's `engine_parity`).
const CLEAN: &str = "
delete from whiteboards where id = 'board_contract_flow';
delete from files where id = 'fil_contract_flow_board';
delete from project_whiteboards where project_id = 'proj_contract_flow_board';
delete from project_members where project_id = 'proj_contract_flow_board';
delete from projects where id = 'proj_contract_flow_board';
";

/// A project the caller is a member of, with a converted board (a drive file
/// of the project, uploaded by the caller) and an old whiteboard.
const FIXTURES: &str = "
insert into projects (id, name, created_at, updated_at) values
    ('proj_contract_flow_board', 'Contract flow boards', now(), now());
insert into project_members (id, project_id, user_id, role) values
    ('pmem_contract_flow_board', 'proj_contract_flow_board', 'user_openapi_contract_flow_board', 'member');
insert into files
    (id, file_name, mime_type, file_size, storage_path, uploaded_by_id, entity_type, entity_id)
values
    ('fil_contract_flow_board', 'Sitemap', 'application/vnd.weldsuite.board', 0,
     'boards/board_contract_flow', 'user_openapi_contract_flow_board', 'project',
     'proj_contract_flow_board');
insert into whiteboards (id, file_id, revision) values
    ('board_contract_flow', 'fil_contract_flow_board', 3);
insert into project_whiteboards (id, project_id, name, elements, updated_at) values
    ('pwb_contract_flow_old', 'proj_contract_flow_board', 'Old sketch', '[]'::jsonb,
     now() - interval '1 day');
";

/// What the engine draws: a cut-off drawing of a large board.
const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="640"><rect width="10" height="10"/></svg>"#;

/// The rooms of the test: the board's live content and the engine's render;
/// anything else throws.
struct Rooms;

impl CollabRooms for Rooms {
    fn call<'a>(
        &'a self,
        binding: &'a str,
        _name: &'a str,
        method: &'a str,
        _args: Value,
    ) -> BoxFuture<'a, Result<Value, CollabError>> {
        let answer = match (binding, method) {
            (BOARD_ROOM, "snapshot") => Ok(json!({ "revision": 3, "json": "{\"elements\":[]}" })),
            (BOARD_ENGINE, "render") => Ok(json!({ "svg": SVG, "elements": 120, "drawn": 100 })),
            _ => Err(CollabError::Threw(format!("{binding}.{method}"))),
        };
        Box::pin(std::future::ready(answer))
    }
}

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// `/api/boards` behind the session, tenant and permission layers, for a
/// project member who may read boards (what the apps' view-only viewer needs).
fn app(db: PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let state = BoardState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        collab: Some(Arc::new(Rooms)),
        links: None,
        ai: None,
        master: None,
    };
    let resolved = ResolvedPermissions {
        permissions: ["boards:read", "projects:read"].map(str::to_owned).to_vec(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api/boards", weldsuite_board::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(WORKSPACE.to_owned()),
                    session_id: "sess_openapi_contract_flow_board".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_flow_board".to_owned(),
                    clerk_org_id: Some(WORKSPACE.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 2).expect("tenant pool"))
}

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|board| board["id"].as_str())
        .collect()
}

/// A project's whiteboards, one page and the next, then what the viewer
/// does with one: convert it (already a board, so 200) and draw it; an old
/// whiteboard can't be drawn before it is converted.
#[tokio::test]
async fn a_projects_boards_answer_what_the_native_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldflow");

    let all = contract
        .success(
            &app,
            "listProjectBoards",
            &[],
            &[("projectId", "proj_contract_flow_board"), ("limit", "100")],
            None,
        )
        .await;
    let found = ids(&all);
    assert!(found.contains(&BOARD) && found.contains(&LEGACY), "{all}");
    let first = contract
        .success(
            &app,
            "listProjectBoards",
            &[],
            &[("projectId", "proj_contract_flow_board"), ("limit", "1")],
            None,
        )
        .await;
    let next = first["pagination"]["cursor"]
        .as_str()
        .unwrap_or_else(|| panic!("no cursor: {first}"))
        .to_owned();
    contract
        .success(
            &app,
            "listProjectBoards",
            &[],
            &[
                ("projectId", "proj_contract_flow_board"),
                ("limit", "1"),
                ("cursor", next.as_str()),
            ],
            None,
        )
        .await;

    let converted = contract
        .success(
            &app,
            "convertBoard",
            &[],
            &[],
            Some(&json!({ "whiteboardId": BOARD })),
        )
        .await;
    assert_eq!(converted["data"]["legacy"], false, "{converted}");

    let drawn = contract
        .success(
            &app,
            "renderBoard",
            &[("id", BOARD)],
            &[("width", "1024")],
            None,
        )
        .await;
    assert_eq!(drawn["data"]["drawn"], 100, "{drawn}");
    contract
        .success(&app, "renderBoard", &[("id", BOARD)], &[], None)
        .await;
    let legacy = contract
        .failure(&app, "renderBoard", &[("id", LEGACY)], None)
        .await;
    assert_eq!(legacy.status, 404);

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(&["listProjectBoards", "convertBoard", "renderBoard"]);
}
