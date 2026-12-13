//! A voice clip's transcript, end to end on the real schema: `POST
//! /api/chat-clips/:channelId` marks the clip `processing` and starts the
//! `chat.clip-transcription` job (503 without AI, 409 while one runs, 400
//! for a file outside the workspace's chat uploads), and the job reads the
//! clip from the public store, sends it to the install's transcription model
//! (faked at the HTTP port, `weldsuite_ai::FakeProvider`), writes the
//! `completed` transcript onto the clip and meters the call in the master
//! wallet; a clip whose file is gone ends `failed` with no model call.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` (and, for the job's charge,
//! `WELDSUITE_TEST_MASTER_URL`) are set, databases built by
//! `scripts/rust-test-db.ts`; otherwise each test returns early. Ids are
//! fresh, so runs share the databases.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL; scenarios read top to bottom"
)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode, header};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_auth::AuthContext;
use weldsuite_chat::{CLIP_TRANSCRIPTION_JOB, ChatState, ClipRun, ClipTranscriptionJob};
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BoxFuture, DynFileStore, DynJobs, FileStores, Job, JobContext, JobError, JobRequest,
    MemoryFileStore, PortError, PutOptions, StepFn, StepRetry,
};

const PUBLIC_URL: &str = "https://files.test.weldsuite.eu";
const ORG: &str = "org_clip_test";
const WORKSPACE: &str = "ws_clip_test";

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

/// Keeps the jobs it is asked to start.
#[derive(Default)]
struct Started(Mutex<Vec<JobRequest>>);

impl DynJobs for Started {
    fn start_boxed(&self, request: JobRequest) -> BoxFuture<'_, Result<(), PortError>> {
        self.0.lock().unwrap().push(request);
        Box::pin(std::future::ready(Ok(())))
    }

    fn signal_boxed<'a>(
        &'a self,
        _name: &'a str,
        _key: &'a str,
        _signal: &'a str,
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        Box::pin(std::future::ready(Ok(false)))
    }
}

/// Refuses to start any job.
struct Refusing;

impl DynJobs for Refusing {
    fn start_boxed(&self, _request: JobRequest) -> BoxFuture<'_, Result<(), PortError>> {
        Box::pin(std::future::ready(Err(PortError::backend("jobs are down"))))
    }

    fn signal_boxed<'a>(
        &'a self,
        _name: &'a str,
        _key: &'a str,
        _signal: &'a str,
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        Box::pin(std::future::ready(Ok(false)))
    }
}

/// Runs every step inline, once.
struct Inline;

impl JobContext for Inline {
    fn key(&self) -> &'static str {
        "test"
    }

    fn run_step<'s>(
        &'s self,
        _name: &'s str,
        _retry: StepRetry,
        step: &'s StepFn<'s>,
    ) -> BoxFuture<'s, Result<Value, JobError>> {
        step()
    }
}

fn fake_ai(fake: &FakeProvider) -> Ai {
    Ai::fake(
        AiConfig {
            default_provider: Some(ProviderId::Mistral),
            mistral: Endpoint {
                base_url: "https://api.mistral.ai/v1".to_owned(),
                api_key: Some("key".to_owned()),
            },
            ..AiConfig::default()
        },
        fake.clone(),
    )
}

fn state(
    ai: Option<Ai>,
    jobs: Option<Arc<dyn DynJobs>>,
    store: Option<Arc<dyn DynFileStore>>,
) -> ChatState {
    ChatState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        files: store.map(|public| FileStores {
            private: Arc::new(MemoryFileStore::default()),
            public: Some(public),
        }),
        jobs,
        unpin_jobs: false,
        http: None,
        presence: None,
        env: Arc::new(HashMap::from([(
            "R2_PUBLIC_URL".to_owned(),
            PUBLIC_URL.to_owned(),
        )])),
        video: None,
        leave_meetings: None,
        ring_jobs: false,
        tenants: None,
        ai,
    }
}

/// The clips router for `user`, who may post messages.
fn app(db: &PgPool, user: &str, state: ChatState) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["messages:create", "messages:update"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let user = user.to_owned();
    Router::new()
        .nest("/api/chat-clips", weldsuite_chat::clips(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_clip".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
                ));
                next.run(request)
            },
        ))
}

async fn post(app: &Router, channel: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri(format!("/api/chat-clips/{channel}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn channel(db: &PgPool) -> String {
    let id = generate_id("ch");
    sqlx::query(
        "insert into chat_channels (id, name, slug, type) values ($1, 'clip_test', $1, 'public')",
    )
    .bind(&id)
    .execute(db)
    .await
    .unwrap();
    id
}

/// A voice clip as the composer sends it, at `url`.
fn clip(id: &str, url: &str) -> Value {
    json!({
        "id": id,
        "fileName": "voice-1.webm",
        "fileSize": 2048,
        "mimeType": "audio/webm;codecs=opus",
        "url": url,
        "clipType": "audio",
        "durationSeconds": 4,
    })
}

async fn message(db: &PgPool, channel: &str, user: &str, attachments: &Value) -> String {
    let id = generate_id("msg");
    sqlx::query(
        "insert into chat_messages (id, channel_id, author_id, author_name, content, attachments, \
         has_attachments) values ($1, $2, $3, 'Author', '', $4::jsonb, true)",
    )
    .bind(&id)
    .bind(channel)
    .bind(user)
    .bind(attachments)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn attachments(db: &PgPool, message: &str) -> Vec<Value> {
    let value: Value = sqlx::query_scalar("select attachments from chat_messages where id = $1")
        .bind(message)
        .fetch_one(db)
        .await
        .unwrap();
    value.as_array().cloned().unwrap_or_default()
}

fn key_in(channel: &str) -> String {
    format!(
        "workspaces/{ORG}/chat/{channel}/files/{}/voice-1.webm",
        generate_id("k")
    )
}

#[tokio::test]
async fn the_route_marks_the_clip_and_starts_one_run() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let user = generate_id("u_clip");
    let channel = channel(&db).await;
    let key = key_in(&channel);
    let attachment = generate_id("chatfile");
    let outside = generate_id("chatfile");
    let message = message(
        &db,
        &channel,
        &user,
        &json!([
            clip(&attachment, &format!("{PUBLIC_URL}/{key}")),
            clip(
                &outside,
                &format!("{PUBLIC_URL}/workspaces/org_other/chat/{channel}/files/x/voice-1.webm"),
            ),
        ]),
    )
    .await;
    let body = |attachment: &str| json!({ "messageId": message, "attachmentId": attachment });

    // Without AI the clip is left alone.
    let off = app(&db, &user, state(None, None, None));
    let (status, answer) = post(&off, &channel, &body(&attachment)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{answer}");
    assert!(
        attachments(&db, &message).await[0]
            .get("transcript")
            .is_none()
    );

    let store: Arc<dyn DynFileStore> = Arc::new(MemoryFileStore::default());

    // A run that cannot start leaves the clip as it was.
    let refusing = app(
        &db,
        &user,
        state(
            Some(fake_ai(&FakeProvider::new())),
            Some(Arc::new(Refusing) as Arc<dyn DynJobs>),
            Some(Arc::clone(&store)),
        ),
    );
    let (status, answer) = post(&refusing, &channel, &body(&attachment)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{answer}");
    assert!(
        attachments(&db, &message).await[0]
            .get("transcript")
            .is_none()
    );

    let started = Arc::new(Started::default());
    let on = app(
        &db,
        &user,
        state(
            Some(fake_ai(&FakeProvider::new())),
            Some(Arc::clone(&started) as Arc<dyn DynJobs>),
            Some(store),
        ),
    );

    // A file outside this workspace's chat uploads is never read.
    let (status, answer) = post(&on, &channel, &body(&outside)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");

    let (status, answer) = post(&on, &channel, &body(&attachment)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["data"]["status"], "processing");
    assert_eq!(
        attachments(&db, &message).await[0]["transcript"],
        json!({ "status": "processing" })
    );
    let runs = started.0.lock().unwrap().clone();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].name, CLIP_TRANSCRIPTION_JOB);
    let run: ClipRun = serde_json::from_value(runs[0].payload.clone()).unwrap();
    assert_eq!(runs[0].key, run.job_key());
    assert_eq!(run.file_key, key);
    assert_eq!(run.mime_type, "audio/webm");
    assert_eq!(run.workspace_id, WORKSPACE);
    assert_eq!(run.clerk_org_id.as_deref(), Some(ORG));

    // One run at a time.
    let (status, answer) = post(&on, &channel, &body(&attachment)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    assert_eq!(started.0.lock().unwrap().len(), 1);
}

/// A workspace whose Clerk org is `org`, with `balance` credits.
async fn wallet(master: &PgPool, org: &str, balance: i32) -> String {
    let id = generate_id("ws");
    sqlx::query("insert into workspaces (id, name, slug, clerk_org_id) values ($1, $1, $1, $2)")
        .bind(&id)
        .bind(org)
        .execute(master)
        .await
        .unwrap();
    sqlx::query(
        "insert into workspace_credits (id, workspace_id, current_balance, plan_credits, \
         subscribed_credits, monthly_allocation, rolled_over_credits, period_start, period_end) \
         values ($1, $2, $3, 0, 0, 0, 0, now(), now() + interval '30 days')",
    )
    .bind(generate_id("wcr"))
    .bind(&id)
    .bind(balance)
    .execute(master)
    .await
    .unwrap();
    id
}

fn job(
    tenant: &PgPool,
    master: &PgPool,
    store: Arc<dyn DynFileStore>,
    fake: &FakeProvider,
) -> ClipTranscriptionJob {
    let tenant = tenant.clone();
    ClipTranscriptionJob {
        tenants: Arc::new(move |_workspace: String| {
            let tenant = tenant.clone();
            Box::pin(async move { Ok(tenant) })
        }),
        store,
        ai: fake_ai(fake),
        master: Some(master.clone()),
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
    }
}

fn run_of(workspace: &str, channel: &str, message: &str, attachment: &str, key: &str) -> ClipRun {
    ClipRun {
        workspace_id: workspace.to_owned(),
        clerk_org_id: None,
        user_id: "user_clip".to_owned(),
        channel_id: channel.to_owned(),
        message_id: message.to_owned(),
        attachment_id: attachment.to_owned(),
        file_key: key.to_owned(),
        mime_type: "audio/webm".to_owned(),
        file_name: "voice-1.webm".to_owned(),
        run_id: generate_id("ctr"),
    }
}

#[tokio::test]
async fn the_job_writes_the_transcript_and_meters_the_call() {
    let (Ok(tenant_url), Ok(master_url)) = (
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_TENANT_URL or WELDSUITE_TEST_MASTER_URL is not set; skipping");
        return;
    };
    let tenant = master_pool(&tenant_url, 4).unwrap();
    let master = master_pool(&master_url, 4).unwrap();
    let workspace = wallet(&master, &generate_id("org"), 100).await;
    let channel = channel(&tenant).await;
    let key = key_in(&channel);
    let attachment = generate_id("chatfile");
    let mut processing = clip(&attachment, &format!("{PUBLIC_URL}/{key}"));
    processing["transcript"] = json!({ "status": "processing" });
    let message = message(&tenant, &channel, "user_clip", &json!([processing])).await;

    let store = Arc::new(MemoryFileStore::default());
    store
        .put_boxed(
            &key,
            vec![0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3],
            &PutOptions::content_type("audio/webm"),
        )
        .await
        .unwrap();
    let fake = FakeProvider::new().reply_text("Hallo team, tot morgen.");
    let run = run_of(&workspace, &channel, &message, &attachment, &key);
    job(&tenant, &master, store, &fake)
        .run(&Inline, serde_json::to_value(&run).unwrap())
        .await
        .unwrap();

    let calls = fake.calls();
    assert_eq!(calls.len(), 1);
    assert!(
        calls[0].url.ends_with("/audio/transcriptions"),
        "{}",
        calls[0].url
    );
    let upload = calls[0].body.as_str().unwrap_or_default();
    assert!(upload.contains("filename=\"voice-1.webm\"\r\ncontent-type: audio/webm\r\n"));

    assert_eq!(
        attachments(&tenant, &message).await[0]["transcript"],
        json!({
            "status": "completed",
            "fullText": "Hallo team, tot morgen.",
            "segments": [{
                "text": "Hallo team, tot morgen.",
                "startTime": 0,
                "endTime": 60,
                "timestamp": "00:00",
            }],
        })
    );

    // Metered once, under the run's key, as WeldChat's.
    let usage: Vec<(Option<String>, Option<String>)> = sqlx::query_as(
        "select feature, workspace_id from ai_provider_usage where idempotency_key = $1",
    )
    .bind(format!(
        "chat-clip:{message}:{attachment}:{}:usage",
        run.run_id
    ))
    .fetch_all(&master)
    .await
    .unwrap();
    assert_eq!(usage, [(Some("chat".to_owned()), Some(workspace.clone()))]);
    let (balance, accrued): (i32, i32) = sqlx::query_as(
        "select current_balance, ai_millitokens from workspace_credits where workspace_id = $1",
    )
    .bind(&workspace)
    .fetch_one(&master)
    .await
    .unwrap();
    assert!(
        (100 - balance) * 1000 + accrued > 0,
        "charged: {balance} left, {accrued} accrued"
    );
}

#[tokio::test]
async fn a_clip_whose_file_is_gone_fails_without_a_model_call() {
    let (Ok(tenant_url), Ok(master_url)) = (
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_TENANT_URL or WELDSUITE_TEST_MASTER_URL is not set; skipping");
        return;
    };
    let tenant = master_pool(&tenant_url, 4).unwrap();
    let master = master_pool(&master_url, 4).unwrap();
    let workspace = wallet(&master, &generate_id("org"), 100).await;
    let channel = channel(&tenant).await;
    let key = key_in(&channel);
    let attachment = generate_id("chatfile");
    let message = message(
        &tenant,
        &channel,
        "user_clip",
        &json!([clip(&attachment, &format!("{PUBLIC_URL}/{key}"))]),
    )
    .await;

    let fake = FakeProvider::new();
    let run = run_of(&workspace, &channel, &message, &attachment, &key);
    let error = job(
        &tenant,
        &master,
        Arc::new(MemoryFileStore::default()),
        &fake,
    )
    .run(&Inline, serde_json::to_value(&run).unwrap())
    .await
    .expect_err("no file");
    assert!(error.to_string().contains("missing"), "{error}");
    assert!(fake.calls().is_empty(), "no model call");
    assert_eq!(
        attachments(&tenant, &message).await[0]["transcript"],
        json!({ "status": "failed", "errorMessage": "The clip could not be transcribed" })
    );
}
