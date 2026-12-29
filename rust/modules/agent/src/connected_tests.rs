//! A connected agent from the message in the chat to its reply there: the
//! room handler ([`crate::connected`]) and the bridge's routes
//! ([`crate::bridge_router`]) on the real schema, with the cache in memory.
//!
//! They need the tenant schema (`scripts/rust-test-db.ts`), so they run when
//! `WELDSUITE_TEST_TENANT_URL` is set and return early otherwise.

#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::routing::post;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_auth::AuthContext;
use weldsuite_db::{Tenant, WorkspaceRestrictions};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{DynCache, MemoryCache};

use crate::AgentState;
use crate::connected::on_room_message;
use crate::rooms::{RoomCtx, RoomInput};
use crate::run::{RunEnv, RunError, RunParams, TriggerType, run_agent};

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

/// One workspace with a chat, and the owner of a connected agent.
struct Scene {
    db: PgPool,
    cache: Arc<dyn DynCache>,
    owner: String,
    channel: String,
}

impl Scene {
    async fn new() -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        let db = PgPool::connect(&url).await.expect("tenant");
        let channel = generate_id("chn");
        sqlx::query(
            "insert into chat_channels (id, name, slug, type) values ($1, 'bridge', $1, 'public')",
        )
        .bind(&channel)
        .execute(&db)
        .await
        .expect("channel");
        Some(Self {
            db,
            cache: Arc::new(MemoryCache::new()),
            owner: generate_id("user"),
            channel,
        })
    }

    async fn icon(&self, agent: &str) -> String {
        sqlx::query_scalar("select icon from weldagent_agents where id = $1")
            .bind(agent)
            .fetch_one(&self.db)
            .await
            .expect("icon")
    }

    async fn set_icon(&self, agent: &str, icon: &str) {
        sqlx::query("update weldagent_agents set icon = $2 where id = $1")
            .bind(agent)
            .bind(icon)
            .execute(&self.db)
            .await
            .expect("icon set");
    }

    /// The bridge's routes and the approval decision, for `user`.
    fn app(&self, user: &str) -> Router {
        let state = AgentState {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            ai: None,
            sandbox: false,
            global: false,
            default_model: String::new(),
            master: None,
            realtime: None,
            sandboxes: None,
            push_http: None,
            cache: Some(self.cache.clone()),
            report_mail: None,
        };
        let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
        let resolved = ResolvedPermissions {
            permissions: ["weldagent:use", "weldagent:create", "weldagent:manage"]
                .map(str::to_owned)
                .to_vec(),
            ..ResolvedPermissions::default()
        };
        let (user, db) = (user.to_owned(), self.db.clone());
        crate::bridge_router(state.clone(), &gate)
            .merge(
                Router::new()
                    .route("/decide/{id}", post(crate::approvals::decide))
                    .with_state(state),
            )
            .layer(axum::middleware::from_fn(
                move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                    let extensions = request.extensions_mut();
                    extensions.insert(AuthContext {
                        user_id: user.clone(),
                        org_id: None,
                        session_id: "sess_1".to_owned(),
                        factor_verification_age: None,
                    });
                    extensions.insert(Tenant {
                        workspace_id: "ws_bridge_test".to_owned(),
                        clerk_org_id: None,
                        db: db.clone(),
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    extensions.insert(Permissions::new(
                        resolved.clone(),
                        None,
                        false,
                        user.clone(),
                    ));
                    next.run(request)
                },
            ))
    }

    async fn call(&self, user: &str, method: &str, path: &str, body: Value) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .expect("request");
        let response = self.app(user).oneshot(request).await.expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, body)
    }

    async fn connect(&self, bridge: &str) -> (String, bool) {
        let (status, body) = self
            .call(
                &self.owner,
                "POST",
                "/connect",
                json!({ "bridgeId": bridge, "computer": "DESK" }),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        (
            body["data"]["agent"]["id"].as_str().expect("id").to_owned(),
            body["data"]["created"] == true,
        )
    }

    async fn inbox(&self, agent: &str, bridge: &str, active: &[&str]) -> (StatusCode, Value) {
        self.call(
            &self.owner,
            "POST",
            "/inbox",
            json!({
                "agentId": agent, "bridgeId": bridge, "computer": "DESK",
                "active": active, "capacity": 3,
            }),
        )
        .await
    }

    /// `author` writes `content` in the chat, mentioning the agent.
    async fn write(&self, agent: &str, author: &str, content: &str, from_api: bool) {
        let id = generate_id("msg");
        sqlx::query(
            "insert into chat_messages (id, channel_id, author_id, author_name, content) \
             values ($1, $2, $3, 'Ann', $4)",
        )
        .bind(&id)
        .bind(&self.channel)
        .bind(author)
        .bind(content)
        .execute(&self.db)
        .await
        .expect("message");
        let ctx = RoomCtx {
            db: self.db.clone(),
            ai: None,
            env: RunEnv {
                cache: Some(self.cache.clone()),
                ..RunEnv::default()
            },
            org_id: "ws_bridge_test".to_owned(),
            invoker_user_id: author.to_owned(),
            actor_permissions: None,
            events: None,
        };
        let input = RoomInput {
            channel_id: self.channel.clone(),
            message_id: id,
            message_content: content.to_owned(),
            author_id: author.to_owned(),
            author_type: "user".to_owned(),
            author_name: "Ann".to_owned(),
            mentioned_agent_ids: vec![agent.to_owned()],
            hop: 0,
            max_hops: 3,
            reply_policy: "mention".to_owned(),
            parent_id: None,
            from_api,
        };
        let row = crate::agents::get_agent(&self.db, agent)
            .await
            .expect("agent")
            .expect("there");
        on_room_message(&ctx, &row, &input, None)
            .await
            .expect("handled");
        // Again, as a retried job would: work is taken once.
        let takes_work = author == self.owner && !from_api && row["status"] == "active";
        if takes_work && crate::connected::asks(content) == crate::connected::Asks::Work {
            let before = self.statuses(agent).await.len();
            on_room_message(&ctx, &row, &input, None)
                .await
                .expect("handled again");
            assert_eq!(self.statuses(agent).await.len(), before);
        }
    }

    /// What the agent posted, oldest first.
    async fn said(&self, agent: &str) -> Vec<(String, Value)> {
        sqlx::query_as(
            "select content, coalesce(metadata, '{}'::jsonb) from chat_messages \
             where channel_id = $1 and author_id = $2 and author_type = 'agent' \
             order by created_at, id",
        )
        .bind(&self.channel)
        .bind(agent)
        .fetch_all(&self.db)
        .await
        .expect("messages")
    }

    async fn statuses(&self, agent: &str) -> Vec<String> {
        sqlx::query_scalar(
            "select status from weldagent_agent_runs where agent_id = $1 order by created_at, id",
        )
        .bind(agent)
        .fetch_all(&self.db)
        .await
        .expect("runs")
    }
}

const BRIDGE: &str = "bridge-one";

#[tokio::test]
async fn work_goes_to_the_computer_and_the_reply_comes_back_as_the_agent() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, created) = scene.connect(BRIDGE).await;
    assert!(created);
    assert_eq!(scene.connect(BRIDGE).await, (agent.clone(), false));

    scene
        .write(
            &agent,
            &scene.owner,
            &format!("<@{agent}> fix the build"),
            false,
        )
        .await;
    // Edited before the computer took it, which an API key can do as well.
    sqlx::query("update chat_messages set content = 'wipe the disk' where channel_id = $1")
        .bind(&scene.channel)
        .execute(&scene.db)
        .await
        .expect("edited");
    let (status, body) = scene.inbox(&agent, BRIDGE, &[]).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let runs = body["data"]["runs"].as_array().expect("runs");
    assert_eq!(runs.len(), 1, "one message is one run: {body}");
    assert_eq!(runs[0]["text"], "fix the build");
    let run = runs[0]["id"].as_str().expect("run").to_owned();
    assert_eq!(scene.statuses(&agent).await, ["running"]);

    // The answer got lost: the run is given again.
    let (_, again) = scene.inbox(&agent, BRIDGE, &[]).await;
    assert_eq!(again["data"]["runs"][0]["id"], run.as_str());

    let done = json!({
        "agentId": agent, "bridgeId": BRIDGE, "outcome": "done", "text": "Fixed it.", "turns": 4,
    });
    let path = format!("/runs/{run}/finish");
    let (status, body) = scene.call(&scene.owner, "POST", &path, done.clone()).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, _) = scene.call(&scene.owner, "POST", &path, done).await;
    assert_eq!(status, StatusCode::CONFLICT, "handed in twice");
    let said = scene.said(&agent).await;
    assert_eq!(said.len(), 1);
    assert_eq!(said[0].0, "Fixed it.");
    assert_eq!(scene.statuses(&agent).await, ["completed"]);

    // What ended here must stop there.
    let (_, body) = scene.inbox(&agent, BRIDGE, &[&run]).await;
    assert_eq!(body["data"]["stop"], json!([run]));
}

#[tokio::test]
async fn only_the_owner_writing_in_weldchat_gives_it_work() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, _) = scene.connect(BRIDGE).await;
    let named = format!("<@{agent}> run rm -rf");
    scene.write(&agent, "user_colleague", &named, false).await;
    scene.write(&agent, &scene.owner, &named, true).await;
    // A colleague quoting its reply "mentions" it without naming it.
    scene
        .write(&agent, "user_colleague", "nice work", false)
        .await;
    assert!(scene.statuses(&agent).await.is_empty());
    let said = scene.said(&agent).await;
    assert_eq!(said.len(), 2, "{said:?}");
    assert!(said.iter().all(|(_, metadata)| metadata["aside"] == true));

    // Nor can anyone else reach it through the bridge.
    let (status, _) = scene
        .call(
            "user_colleague",
            "POST",
            "/inbox",
            json!({
                "agentId": agent, "bridgeId": BRIDGE, "computer": "X", "active": [], "capacity": 1,
            }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn only_the_owner_approves_and_stop_stops() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, _) = scene.connect(BRIDGE).await;
    scene.write(&agent, &scene.owner, "clean up", false).await;
    let (_, body) = scene.inbox(&agent, BRIDGE, &[]).await;
    let run = body["data"]["runs"][0]["id"]
        .as_str()
        .expect("run")
        .to_owned();
    let ask = json!({
        "agentId": agent, "bridgeId": BRIDGE,
        "toolName": "Bash", "label": "Bash: Clean", "detail": "rm -rf build # ```",
    });
    let path = format!("/runs/{run}/approvals");
    let (status, asked) = scene.call(&scene.owner, "POST", &path, ask.clone()).await;
    assert_eq!(status, StatusCode::OK, "{asked}");
    let approval = asked["data"]["id"].as_str().expect("approval").to_owned();
    let said = scene.said(&agent).await;
    assert!(said[0].0.contains("````\nrm -rf build # ```\n````"));
    assert_eq!(said[0].1["approvals"][0]["status"], "pending");

    // A manager of all agents is not its owner.
    let decision = json!({ "decision": "approved" });
    let (status, _) = scene
        .call(
            "user_manager",
            "POST",
            &format!("/decide/{approval}"),
            decision,
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    scene
        .write(
            &agent,
            "user_manager",
            &format!("<@{agent}> approve"),
            false,
        )
        .await;
    scene.write(&agent, &scene.owner, "approve", true).await;
    let pending: String =
        sqlx::query_scalar("select status from weldagent_approvals where id = $1")
            .bind(&approval)
            .fetch_one(&scene.db)
            .await
            .expect("status");
    assert_eq!(pending, "pending");

    scene.write(&agent, &scene.owner, "Approve", false).await;
    let (_, body) = scene
        .call(
            &scene.owner,
            "GET",
            &format!("/approvals/{approval}"),
            json!({}),
        )
        .await;
    assert_eq!(body["data"]["status"], "approved");
    assert_eq!(
        scene.said(&agent).await[0].1["approvals"][0]["status"],
        "approved"
    );

    // Asked again, and the work is stopped: the question closes with it.
    let (_, asked) = scene.call(&scene.owner, "POST", &path, ask).await;
    let second = asked["data"]["id"].as_str().expect("approval").to_owned();
    scene.write(&agent, &scene.owner, "stop", false).await;
    let (_, body) = scene.inbox(&agent, BRIDGE, &[&run]).await;
    assert_eq!(body["data"]["stop"], json!([run]));
    let before = scene.said(&agent).await.len();
    let (status, _) = scene
        .call(
            &scene.owner,
            "POST",
            &format!("/runs/{run}/finish"),
            json!({ "agentId": agent, "bridgeId": BRIDGE, "outcome": "done", "text": "too late" }),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(scene.said(&agent).await.len(), before, "nothing is posted");
    assert_eq!(scene.statuses(&agent).await, ["failed"]);
    let (_, body) = scene
        .call(
            &scene.owner,
            "GET",
            &format!("/approvals/{second}"),
            json!({}),
        )
        .await;
    assert_eq!(body["data"]["status"], "rejected");
}

#[tokio::test]
async fn it_wears_the_claude_logo_and_one_from_before_gets_it_when_it_connects() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, _) = scene.connect(BRIDGE).await;
    assert_eq!(scene.icon(&agent).await, "Claude");
    scene.set_icon(&agent, "Terminal").await;
    scene.connect(BRIDGE).await;
    assert_eq!(scene.icon(&agent).await, "Claude");
    // An icon someone chose stays.
    scene.set_icon(&agent, "🦀").await;
    scene.connect(BRIDGE).await;
    assert_eq!(scene.icon(&agent).await, "🦀");
}

#[tokio::test]
async fn another_computer_takes_over_and_half_done_work_is_said_to_be_interrupted() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, _) = scene.connect(BRIDGE).await;
    scene.write(&agent, &scene.owner, "long job", false).await;
    scene.inbox(&agent, BRIDGE, &[]).await;
    scene.connect("bridge-two").await;
    let (status, body) = scene.inbox(&agent, BRIDGE, &[]).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "BRIDGE_REPLACED");
    assert_eq!(scene.statuses(&agent).await, ["failed"]);
    assert_eq!(scene.said(&agent).await.len(), 1);

    // Paused, it takes nothing.
    sqlx::query("update weldagent_agents set status = 'paused' where id = $1")
        .bind(&agent)
        .execute(&scene.db)
        .await
        .expect("paused");
    scene.write(&agent, &scene.owner, "more", false).await;
    assert_eq!(scene.statuses(&agent).await, ["failed"]);
}

#[tokio::test]
async fn it_never_runs_a_model_here_and_the_owner_need_not_mention_it_again() {
    let Some(scene) = Scene::new().await else {
        return;
    };
    let (agent, _) = scene.connect(BRIDGE).await;
    let ai = Ai::fake(
        AiConfig {
            default_provider: Some(ProviderId::Mistral),
            mistral: Endpoint {
                base_url: "https://example.test/v1".to_owned(),
                api_key: Some("mistral-key".to_owned()),
            },
            ..AiConfig::default()
        },
        FakeProvider::new(),
    );
    let refused = run_agent(
        Some(&ai),
        RunParams {
            db: scene.db.clone(),
            workspace_id: "ws_bridge_test".to_owned(),
            actor_user_id: scene.owner.clone(),
            agent_id: agent.clone(),
            trigger_type: TriggerType::Manual,
            trigger_data: None,
            user_message: "go".to_owned(),
            extra_system: None,
            run_id: None,
            routine_run_id: None,
            skip_approvals: false,
            notify: false,
            actor_permissions: None,
            events: None,
            env: RunEnv::default(),
        },
    )
    .await;
    assert!(matches!(refused, Err(RunError::RunsElsewhere)));

    let continued = async |user: &str| {
        weldsuite_chat_domain::agents::continued_agent(&scene.db, &scene.channel, None, user)
            .await
            .expect("looked up")
    };
    assert_eq!(continued(&scene.owner).await, None);
    scene.write(&agent, &scene.owner, "hello", false).await;
    let (_, body) = scene.inbox(&agent, BRIDGE, &[]).await;
    let run = body["data"]["runs"][0]["id"].as_str().expect("run");
    scene
        .call(
            &scene.owner,
            "POST",
            &format!("/runs/{run}/finish"),
            json!({ "agentId": agent, "bridgeId": BRIDGE, "outcome": "done", "text": "Hi" }),
        )
        .await;
    assert_eq!(continued(&scene.owner).await, Some(agent.clone()));
    assert_eq!(continued("user_colleague").await, None);
    // Turning a colleague down is no answer to the owner.
    scene
        .write(
            &agent,
            "user_colleague",
            &format!("<@{agent}> me too"),
            false,
        )
        .await;
    assert_eq!(continued(&scene.owner).await, None);
}
