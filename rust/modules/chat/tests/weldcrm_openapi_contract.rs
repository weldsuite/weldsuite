//! The record chats the native WeldCRM apps show on a company or person
//! (the Chat tab: `getRecordChannel`, `postRecordChatMessage` and
//! `listChatMessages` in `apps/mobile-shared/openapi/weldcrm.yaml`),
//! through `/api/chat-entity-channels` and `/api/chat-messages` as the
//! server mounts them, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`; WeldChat's own file
//! in `tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's member, company, person and their chats have ids of their
//! own, replaced at its start and removed at its end.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_chat::ChatState;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_openapi_contract_crm_chat";
const COMPANY: &str = "comp_contract_crm_chat";
const PERSON: &str = "pers_contract_crm_chat";

/// The test's records' chats, everything in them, then the records.
const CLEAN: &str = "
delete from chat_message_reads where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_reminders where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_channel_role_links where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_bookmarks where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_drafts where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_calls where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_messages where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_channel_members where channel_id in (select id from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat'));
delete from chat_channels where entity_id in ('comp_contract_crm_chat', 'pers_contract_crm_chat');
delete from people where id = 'pers_contract_crm_chat';
delete from companies where id = 'comp_contract_crm_chat';
delete from workspace_members where id = 'wm_contract_crm_chat';
";

/// The owner (named, so messages carry an author name), their company and
/// a person.
const FIXTURES: &str = "
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_crm_chat', 'user_openapi_contract_crm_chat', 'chat@example.test', 'Chad Chat',
     'OWNER', 'ACTIVE', 'INTERNAL');
insert into companies (id, name, display_name, owner_id) values
    ('comp_contract_crm_chat', 'Native CRM Chat BV', 'Native CRM Chat BV', 'user_openapi_contract_crm_chat');
insert into people (id, display_name, first_name, last_name, email) values
    ('pers_contract_crm_chat', 'Petra Chat', 'Petra', 'Chat', 'petra@crm-chat.native-contract.test');
";

/// The operations of weldcrm.yaml this file checks.
const CHAT_OPERATIONS: &[&str] = &[
    "getRecordChannel",
    "postRecordChatMessage",
    "listChatMessages",
];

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

/// `/api/chat-entity-channels` and `/api/chat-messages` behind the session,
/// tenant and permission layers, for a workspace owner. No realtime, jobs,
/// video or presence: the record chat needs none.
fn app(db: PgPool) -> Router {
    let state = ChatState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        files: None,
        jobs: None,
        unpin_jobs: false,
        http: None,
        presence: None,
        env: Arc::default(),
        video: None,
        leave_meetings: None,
        ring_jobs: false,
        tenants: None,
        ai: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: vec!["*".to_owned()],
        role: "OWNER".to_owned(),
        is_owner: true,
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest(
            "/api/chat-entity-channels",
            weldsuite_chat::record_chats(state.clone(), &gate),
        )
        .nest("/api/chat-messages", weldsuite_chat::messages(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_crm_chat".to_owned()),
                    session_id: "sess_openapi_contract_crm_chat".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_chat".to_owned(),
                    clerk_org_id: Some("org_openapi_contract_crm_chat".to_owned()),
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

/// One record's chat as the Chat tab uses it: none before the first
/// message, the first message making it, a second one in it, the chat
/// again, and its messages, newest first, with the next page.
async fn record_chat(contract: &Contract, app: &Router, entity_type: &str, entity_id: &str) {
    let record = [("entityType", entity_type), ("entityId", entity_id)];
    let before = contract
        .success(app, "getRecordChannel", &record, &[], None)
        .await;
    assert_eq!(before["data"], Value::Null, "{before}");

    let first = contract
        .success(
            app,
            "postRecordChatMessage",
            &record,
            &[],
            Some(&json!({ "content": "Called them about the renewal" })),
        )
        .await;
    let channel = first["data"]["channel"]["id"]
        .as_str()
        .expect("the new chat's id")
        .to_owned();
    contract
        .success(
            app,
            "postRecordChatMessage",
            &record,
            &[],
            Some(&json!({ "content": "They signed" })),
        )
        .await;

    let after = contract
        .success(app, "getRecordChannel", &record, &[], None)
        .await;
    assert_eq!(after["data"]["id"], channel.as_str(), "{after}");

    let messages = contract
        .success(
            app,
            "listChatMessages",
            &[],
            &[("channelId", channel.as_str()), ("limit", "50")],
            None,
        )
        .await;
    assert_eq!(
        messages["data"].as_array().map(Vec::len),
        Some(2),
        "{messages}"
    );
    let page = contract
        .success(
            app,
            "listChatMessages",
            &[],
            &[("channelId", channel.as_str()), ("limit", "1")],
            None,
        )
        .await;
    if let Some(cursor) = page["pagination"]["cursor"].as_str() {
        contract
            .success(
                app,
                "listChatMessages",
                &[],
                &[
                    ("channelId", channel.as_str()),
                    ("cursor", cursor),
                    ("limit", "1"),
                ],
                None,
            )
            .await;
    }
}

/// The company's and the person's chats.
#[tokio::test]
async fn record_chats_are_what_the_weldcrm_apps_use() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldcrm");

    record_chat(&contract, &app, "company", COMPANY).await;
    record_chat(&contract, &app, "person", PERSON).await;

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(CHAT_OPERATIONS);
}
