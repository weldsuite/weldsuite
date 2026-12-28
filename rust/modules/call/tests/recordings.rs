//! A recorded call, end to end on the real tenant schema (phases 4 and 5 of
//! `weldsuite-documentation/plans/telephony-didww-livekit.md`):
//!
//! - `LiveKit`'s `egress_ended` webhook puts the recording's file on the call
//!   and starts its transcription;
//! - `POST /api/calls/:id/recording/access` mints a link, which
//!   `GET /public/call-recordings/:token` serves, whole or by range, and only
//!   for that recording;
//! - `POST /api/call-intelligence/calls/:id/transcription` starts one run
//!   (503 without a recorder or AI, 422 without a recording, 409 while one
//!   runs);
//! - the `call.transcription` job reads the recording from the private
//!   bucket, sends it to the install's transcription model (faked at the
//!   HTTP port, `weldsuite_ai::FakeProvider`), stores the transcript and
//!   writes the summary onto the call.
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

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use http::{Request, StatusCode, header};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_auth::AuthContext;
use weldsuite_call::{
    CALL_TRANSCRIPTION_JOB, CallMedia, CallState, CallTranscriptionJob, CallTranscriptionRun,
    LiveKitKeys,
};
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_CREATE, ACTIVITIES_READ, ACTIVITIES_UPDATE, TELEPHONY_MANAGE,
};
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::call_rooms::{
    CallParticipant, CallRecording, DynCallRooms, NewCallRoom, SipDial, SipParticipant,
};
use weldsuite_ports::{
    BoxFuture, DynCache, DynFileStore, DynJobs, Job, JobContext, JobError, JobRequest, MemoryCache,
    MemoryFileStore, PortError, PutOptions, StepFn, StepRetry,
};
use weldsuite_video_rooms::{JoinToken, VideoError};

const LIVEKIT_KEY: &str = "weldsuite";
const LIVEKIT_SECRET: &str = "a-long-enough-secret-for-hs256-signing";

/// A call room that only records (nothing in these tests dials).
struct Recorder;

impl DynCallRooms for Recorder {
    fn create_call_room<'a>(
        &'a self,
        _room: &'a NewCallRoom,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(std::future::ready(Ok(())))
    }

    fn join_token<'a>(
        &'a self,
        _room: &'a str,
        _participant: &'a CallParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        Box::pin(std::future::ready(Err(VideoError::new(
            None,
            "not in this test",
        ))))
    }

    fn dial<'a>(&'a self, _dial: &'a SipDial) -> BoxFuture<'a, Result<SipParticipant, VideoError>> {
        Box::pin(std::future::ready(Err(VideoError::new(
            None,
            "not in this test",
        ))))
    }

    fn delete_room<'a>(&'a self, _room: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(std::future::ready(Ok(())))
    }

    fn record<'a>(
        &'a self,
        _recording: &'a CallRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        Box::pin(std::future::ready(Ok("EG_test".to_owned())))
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

/// `frames` MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz): 26 ms each.
fn mp3(frames: usize) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(frames * 417);
    for _ in 0..frames {
        bytes.extend_from_slice(&[0xff, 0xfb, 0x90, 0x00]);
        bytes.extend(std::iter::repeat_n(0_u8, 413));
    }
    bytes
}

struct Setup {
    store: Arc<MemoryFileStore>,
    jobs: Arc<Started>,
    fake: FakeProvider,
}

impl Setup {
    fn new() -> Self {
        Self {
            store: Arc::new(MemoryFileStore::default()),
            jobs: Arc::new(Started::default()),
            fake: FakeProvider::new(),
        }
    }

    /// The server with a recorder, the private bucket, AI and jobs; `records`
    /// false is a server without them.
    fn state(&self, tenant: &PgPool, records: bool) -> CallState {
        let tenant = tenant.clone();
        CallState {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            master: None,
            http: None,
            storage: None,
            realtime: None,
            tenants: Some(Arc::new(move |_workspace: String| {
                let tenant = tenant.clone();
                Box::pin(async move { Ok(tenant) })
            })),
            cache: Some(Arc::new(MemoryCache::new()) as Arc<dyn DynCache>),
            assignment: None,
            media: Some(CallMedia {
                rooms: Arc::new(Recorder),
                client_url: "wss://lk.example.eu".to_owned(),
                trunk_id: "ST_test".to_owned(),
                records,
                inbound: None,
            }),
            livekit_keys: Some(LiveKitKeys {
                api_key: LIVEKIT_KEY.to_owned(),
                api_secret: LIVEKIT_SECRET.to_owned(),
            }),
            didww: None,
            number_billing: None,
            recordings: records.then(|| Arc::clone(&self.store) as Arc<dyn DynFileStore>),
            ai: records.then(|| fake_ai(&self.fake)),
            voice_agent: false,
            jobs: records.then(|| Arc::clone(&self.jobs) as Arc<dyn DynJobs>),
            worker: None,
            worker_secret: None,
            server_url: None,
        }
    }
}

/// `/api` and the public routes, behind the session and tenant layers, for
/// `user`, who reads, creates and updates their own activities and manages
/// the phone numbers.
fn app(tenant: &PgPool, workspace: &str, user: &str, state: CallState) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: vec![
            ACTIVITIES_READ.to_owned(),
            ACTIVITIES_CREATE.to_owned(),
            ACTIVITIES_UPDATE.to_owned(),
            TELEPHONY_MANAGE.to_owned(),
        ],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    let workspace = workspace.to_owned();
    let user = user.to_owned();
    let api: Router = weldsuite_call::router(state.clone(), &gate);
    let public: Router = weldsuite_call::public_router(state);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: None,
                    session_id: "sess_call_recordings".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: workspace.clone(),
                    clerk_org_id: None,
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
        .merge(public)
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, http::HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, headers, bytes.to_vec())
}

async fn post(app: &Router, uri: &str, body: &Value) -> (StatusCode, Value) {
    send_json(app, "POST", uri, body).await
}

async fn send_json(app: &Router, method: &str, uri: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::HOST, "api.test.weldsuite.eu")
        .header("x-forwarded-proto", "https")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let (status, _, bytes) = send(app, request).await;
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn get(
    app: &Router,
    uri: &str,
    range: Option<&str>,
) -> (StatusCode, http::HeaderMap, Vec<u8>) {
    let mut request = Request::builder().method("GET").uri(uri);
    if let Some(range) = range {
        request = request.header(header::RANGE, range);
    }
    send(app, request.body(Body::empty()).unwrap()).await
}

/// A `LiveKit` webhook delivery, signed as `LiveKit` signs them.
async fn deliver(app: &Router, event: &Value) -> StatusCode {
    let body = event.to_string();
    let claims = json!({
        "iss": LIVEKIT_KEY,
        "sha256": STANDARD.encode(Sha256::digest(body.as_bytes())),
        "exp": 4_102_444_800_i64,
    });
    let token = encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(LIVEKIT_SECRET.as_bytes()),
    )
    .unwrap();
    let request = Request::builder()
        .method("POST")
        .uri("/public/webhooks/livekit-call")
        .header(header::AUTHORIZATION, token)
        .header(header::CONTENT_TYPE, "application/webhook+json")
        .body(Body::from(body))
        .unwrap();
    send(app, request).await.0
}

fn recording_key(workspace: &str, call: &str) -> String {
    format!("workspaces/{workspace}/call-recordings/{call}.mp3")
}

/// An answered, ended outbound call on `LiveKit` of `user`, recording asked for
/// and started (`recording_sid`), nothing stored yet.
async fn call(db: &PgPool, user: &str) -> String {
    let id = generate_id("vcall");
    sqlx::query(
        "insert into voip_calls (id, user_id, provider, direction, status, from_number, to_number, \
         initiated_at, answered_at, ended_at, duration, is_recorded, recording_sid) values \
         ($1, $2, 'didww', 'outbound', 'completed', '+3197010267177', '+31612345678', \
         now() - interval '5 minutes', now() - interval '4 minutes', now() - interval '1 minute', 180, true, 'EG_test')",
    )
    .bind(&id)
    .bind(user)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn row(db: &PgPool, id: &str) -> Value {
    sqlx::query_scalar("select to_jsonb(c) from voip_calls c where id = $1")
        .bind(id)
        .fetch_one(db)
        .await
        .unwrap()
}

fn egress_ended(workspace: &str, call: &str, egress: &str, status: &str, size: u64) -> Value {
    json!({
        "event": "egress_ended",
        "id": generate_id("EV"),
        "createdAt": "1797600000",
        "egressInfo": {
            "egressId": egress,
            "roomName": format!("call-{workspace}-{call}"),
            "status": status,
            "fileResults": [{
                "filename": recording_key(workspace, call),
                "size": size.to_string(),
                "duration": "62400000000",
            }],
        },
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn the_recorder_puts_the_file_on_the_call_and_starts_its_transcript() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let workspace = generate_id("ws");
    let user = generate_id("u_rec");
    let setup = Setup::new();
    let app = app(&db, &workspace, &user, setup.state(&db, true));

    // Another recorder's file is not this call's.
    let id = call(&db, &user).await;
    let status = deliver(
        &app,
        &egress_ended(&workspace, &id, "EG_other", "EGRESS_COMPLETE", 4096),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(row(&db, &id).await["recording_storage_key"].is_null());

    // A failed recording: the call is not recorded.
    let failed = call(&db, &user).await;
    let status = deliver(
        &app,
        &egress_ended(&workspace, &failed, "EG_test", "EGRESS_FAILED", 0),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let failed = row(&db, &failed).await;
    assert_eq!(failed["is_recorded"], false);
    assert!(failed["recording_storage_key"].is_null());

    // The recording: on the call, with its size and length, and a
    // transcription pending, its run started.
    let status = deliver(
        &app,
        &egress_ended(&workspace, &id, "EG_test", "EGRESS_COMPLETE", 4096),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let recorded = row(&db, &id).await;
    assert_eq!(
        recorded["recording_storage_key"],
        recording_key(&workspace, &id)
    );
    assert_eq!(recorded["recording_file_size"], 4096);
    assert_eq!(recorded["recording_duration"], 62);
    assert_eq!(recorded["transcription_status"], "pending");
    let started = setup.jobs.0.lock().unwrap().clone();
    assert_eq!(started.len(), 1);
    assert_eq!(started[0].name, CALL_TRANSCRIPTION_JOB);
    let run: CallTranscriptionRun = serde_json::from_value(started[0].payload.clone()).unwrap();
    assert_eq!(run.call_id, id);
    assert_eq!(run.key, recording_key(&workspace, &id));
    assert_eq!(
        Some(run.transcription_id.clone()),
        recorded["transcription_id"].as_str().map(str::to_owned)
    );
    let transcript: String =
        sqlx::query_scalar("select status from crm_transcriptions where id = $1")
            .bind(&run.transcription_id)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(transcript, "pending");

    // The same delivery again changes nothing.
    let status = deliver(
        &app,
        &egress_ended(&workspace, &id, "EG_test", "EGRESS_COMPLETE", 4096),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(setup.jobs.0.lock().unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_link_plays_the_recording_and_nothing_else() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let workspace = generate_id("ws");
    let user = generate_id("u_rec");
    let setup = Setup::new();
    let app = app(&db, &workspace, &user, setup.state(&db, true));

    let id = call(&db, &user).await;
    // No recording yet: no link.
    let (status, _) = post(
        &app,
        &format!("/api/calls/{id}/recording/access"),
        &json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let key = recording_key(&workspace, &id);
    let audio = mp3(40);
    setup
        .store
        .put_boxed(&key, audio.clone(), &PutOptions::content_type("audio/mpeg"))
        .await
        .unwrap();
    sqlx::query("update voip_calls set recording_storage_key = $2 where id = $1")
        .bind(&id)
        .bind(&key)
        .execute(&db)
        .await
        .unwrap();

    let (status, answer) = post(
        &app,
        &format!("/api/calls/{id}/recording/access"),
        &json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let link = answer["data"]["url"].as_str().unwrap().to_owned();
    assert!(
        link.starts_with("https://api.test.weldsuite.eu/public/call-recordings/"),
        "{link}"
    );
    assert!(answer["data"]["expiresAt"].is_string());
    let path = link.trim_start_matches("https://api.test.weldsuite.eu");

    // Whole, by range, and past the end.
    let (status, headers, body) = get(&app, path, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "audio/mpeg");
    assert_eq!(headers[header::CACHE_CONTROL], "private, no-store");
    assert_eq!(body, audio);
    let (status, headers, body) = get(&app, path, Some("bytes=0-9")).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        headers[header::CONTENT_RANGE],
        format!("bytes 0-9/{}", audio.len())
    );
    assert_eq!(body, audio[..10]);
    let (status, _, _) = get(&app, path, Some("bytes=999999-")).await;
    assert_eq!(status, StatusCode::RANGE_NOT_SATISFIABLE);

    // A token that was never minted, or isn't one.
    let (status, _, _) = get(
        &app,
        &format!("/public/call-recordings/{}", "a".repeat(40)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = get(&app, "/public/call-recordings/short", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A teammate's call is not the member's to play.
    let teammate = call(&db, &generate_id("u_rec")).await;
    sqlx::query("update voip_calls set recording_storage_key = $2 where id = $1")
        .bind(&teammate)
        .bind(recording_key(&workspace, &teammate))
        .execute(&db)
        .await
        .unwrap();
    let (status, _) = post(
        &app,
        &format!("/api/calls/{teammate}/recording/access"),
        &json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_route_starts_one_transcription_of_a_recording() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let workspace = generate_id("ws");
    let user = generate_id("u_rec");
    let setup = Setup::new();
    let id = call(&db, &user).await;
    let uri = format!("/api/call-intelligence/calls/{id}/transcription");

    // A server that records nothing transcribes nothing.
    let off = app(&db, &workspace, &user, setup.state(&db, false));
    let (status, answer) = post(&off, &uri, &json!({})).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{answer}");

    let on = app(&db, &workspace, &user, setup.state(&db, true));
    // No recording to transcribe.
    let (status, answer) = post(&on, &uri, &json!({})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{answer}");
    assert_eq!(answer["error"]["code"], "NO_RECORDING");

    sqlx::query("update voip_calls set recording_storage_key = $2 where id = $1")
        .bind(&id)
        .bind(recording_key(&workspace, &id))
        .execute(&db)
        .await
        .unwrap();
    let (status, answer) = post(&on, &uri, &json!({ "language": "nl" })).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let transcription = answer["data"]["id"].as_str().unwrap().to_owned();
    assert_eq!(row(&db, &id).await["transcription_status"], "pending");
    let started = setup.jobs.0.lock().unwrap().clone();
    assert_eq!(started.len(), 1);
    let run: CallTranscriptionRun = serde_json::from_value(started[0].payload.clone()).unwrap();
    assert_eq!(run.transcription_id, transcription);
    assert_eq!(run.language.as_deref(), Some("nl"));
    assert_eq!(run.user_id, user);

    // One run at a time.
    let (status, _) = post(&on, &uri, &json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(setup.jobs.0.lock().unwrap().len(), 1);

    // A language that is no language code.
    let (status, _) = post(&on, &uri, &json!({ "language": "x".repeat(40) })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

/// A workspace with `balance` credits in the master wallet.
async fn wallet(master: &PgPool, balance: i32) -> String {
    let id = generate_id("ws");
    sqlx::query("insert into workspaces (id, name, slug) values ($1, $1, $1)")
        .bind(&id)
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

/// A recorded call of a new member with its transcription pending, and the
/// run the server would start for it.
async fn pending_run(tenant: &PgPool, workspace: &str) -> CallTranscriptionRun {
    let user = generate_id("u_rec");
    let id = call(tenant, &user).await;
    let key = recording_key(workspace, &id);
    let transcription = generate_id("trans");
    sqlx::query(
        "insert into crm_transcriptions (id, activity_id, status, created_at, updated_at) \
         values ($1, $2, 'pending', now(), now())",
    )
    .bind(&transcription)
    .bind(&id)
    .execute(tenant)
    .await
    .unwrap();
    sqlx::query(
        "update voip_calls set recording_storage_key = $2, transcription_id = $3, \
         transcription_status = 'pending' where id = $1",
    )
    .bind(&id)
    .bind(&key)
    .bind(&transcription)
    .execute(tenant)
    .await
    .unwrap();
    CallTranscriptionRun {
        workspace_id: workspace.to_owned(),
        clerk_org_id: None,
        user_id: user,
        call_id: id,
        transcription_id: transcription,
        key,
        language: None,
        run_id: generate_id("ctr"),
    }
}

fn job(
    tenant: &PgPool,
    master: &PgPool,
    store: Arc<MemoryFileStore>,
    fake: &FakeProvider,
) -> CallTranscriptionJob {
    let tenant = tenant.clone();
    CallTranscriptionJob {
        tenants: Arc::new(move |_workspace: String| {
            let tenant = tenant.clone();
            Box::pin(async move { Ok(tenant) })
        }),
        store,
        ai: fake_ai(fake),
        master: Some(master.clone()),
        events: EntityEventPublisher::new(None, TaskTracker::new()),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_job_stores_the_transcript_and_the_summary() {
    let (Ok(tenant_url), Ok(master_url)) = (
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_TENANT_URL or WELDSUITE_TEST_MASTER_URL is not set; skipping");
        return;
    };
    let tenant = master_pool(&tenant_url, 4).unwrap();
    let master = master_pool(&master_url, 4).unwrap();
    let workspace = wallet(&master, 100).await;
    let run = pending_run(&tenant, &workspace).await;
    let (id, transcription) = (run.call_id.clone(), run.transcription_id.clone());

    let store = Arc::new(MemoryFileStore::default());
    store
        .put_boxed(&run.key, mp3(200), &PutOptions::content_type("audio/mpeg"))
        .await
        .unwrap();
    let fake = FakeProvider::new()
        .reply_text("Goedemiddag, ik bel over de offerte.")
        .reply_text("Het gesprek ging over de offerte.");
    job(&tenant, &master, store, &fake)
        .run(&Inline, serde_json::to_value(&run).unwrap())
        .await
        .unwrap();

    let calls = fake.calls();
    assert_eq!(calls.len(), 2, "one chunk, then the summary");
    assert!(
        calls[0].url.ends_with("/audio/transcriptions"),
        "{}",
        calls[0].url
    );
    assert!(
        calls[1].url.ends_with("/chat/completions"),
        "{}",
        calls[1].url
    );

    let (status, full_text): (String, Option<String>) =
        sqlx::query_as("select status, full_text from crm_transcriptions where id = $1")
            .bind(&transcription)
            .fetch_one(&tenant)
            .await
            .unwrap();
    assert_eq!(status, "completed");
    assert_eq!(
        full_text.as_deref(),
        Some("Goedemiddag, ik bel over de offerte.")
    );
    let segments: Vec<(String, Option<String>)> = sqlx::query_as(
        "select text, timestamp from crm_transcript_segments where transcription_id = $1 \
         order by sequence_number",
    )
    .bind(&transcription)
    .fetch_all(&tenant)
    .await
    .unwrap();
    assert_eq!(
        segments,
        [(
            "Goedemiddag, ik bel over de offerte.".to_owned(),
            Some("00:00:00".to_owned())
        )]
    );
    let call = row(&tenant, &id).await;
    assert_eq!(call["transcription_status"], "completed");
    assert_eq!(call["ai_summary"], "Het gesprek ging over de offerte.");

    // Charged to the workspace as WeldCall's AI usage.
    let features: Vec<Option<String>> =
        sqlx::query_scalar("select feature from ai_provider_usage where workspace_id = $1")
            .bind(&workspace)
            .fetch_all(&master)
            .await
            .unwrap();
    assert_ne!(features, []);
    assert!(
        features
            .iter()
            .all(|feature| feature.as_deref() == Some("call")),
        "{features:?}"
    );
}

/// A DIDWW number of the workspace, recording off, as `didww_buy` leaves one.
async fn number(db: &PgPool) -> String {
    let id = generate_id("vpn");
    sqlx::query(
        "insert into voip_phone_numbers (id, provider, phone_number, country_code, status, \
         enable_recording) values ($1, 'didww', $2, 'NL', 'active', false)",
    )
    .bind(&id)
    .bind(&id)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn records(db: &PgPool, number: &str) -> Option<bool> {
    sqlx::query_scalar("select enable_recording from voip_phone_numbers where id = $1")
        .bind(number)
        .fetch_one(db)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_settings_turn_a_number_s_recording_on_and_off() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let setup = Setup::new();
    let app = app(
        &db,
        &generate_id("ws"),
        &generate_id("u_rec"),
        setup.state(&db, true),
    );
    let id = number(&db).await;
    let uri = format!("/api/telephony/phone-numbers/{id}");

    let (status, answer) = send_json(&app, "PUT", &uri, &json!({ "enableRecording": true })).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(records(&db, &id).await, Some(true));

    // A change of name leaves it as it is.
    let (status, _) = send_json(&app, "PUT", &uri, &json!({ "displayName": "Sales" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(records(&db, &id).await, Some(true));

    let (status, _) = send_json(&app, "PUT", &uri, &json!({ "enableRecording": false })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(records(&db, &id).await, Some(false));

    let (status, _) = send_json(&app, "PUT", &uri, &json!({ "enableRecording": "yes" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

/// A workspace member of `status` and `kind`.
async fn member(db: &PgPool, status: &str, kind: &str) -> String {
    let user = generate_id("u_num");
    sqlx::query(
        "insert into workspace_members (id, user_id, email, status, member_type) \
         values ($1, $2, $3, $4, $5)",
    )
    .bind(generate_id("wm"))
    .bind(&user)
    .bind(format!("{user}@example.com"))
    .bind(status)
    .bind(kind)
    .execute(db)
    .await
    .unwrap();
    user
}

/// Who a number is assigned to, and whether it says since when.
async fn assignee(db: &PgPool, number: &str) -> (Option<String>, bool) {
    sqlx::query_as(
        "select assigned_user_id, assigned_at is not null from voip_phone_numbers where id = $1",
    )
    .bind(number)
    .fetch_one(db)
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_settings_assign_a_number_to_a_member_and_to_nobody() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let setup = Setup::new();
    let app = app(
        &db,
        &generate_id("ws"),
        &generate_id("u_num"),
        setup.state(&db, true),
    );
    let id = number(&db).await;
    let uri = format!("/api/telephony/phone-numbers/{id}");
    let user = member(&db, "ACTIVE", "INTERNAL").await;

    let (status, answer) = send_json(&app, "PUT", &uri, &json!({ "assignedUserId": user })).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(assignee(&db, &id).await, (Some(user.clone()), true));

    // Another change leaves it as it is.
    let (status, _) = send_json(&app, "PUT", &uri, &json!({ "displayName": "Sales" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(assignee(&db, &id).await, (Some(user.clone()), true));

    // Somebody else's id, a pending invitation and a guest are refused, and
    // nothing of the change is saved.
    for refused in [
        generate_id("u_num"),
        member(&db, "PENDING", "INTERNAL").await,
        member(&db, "ACTIVE", "GUEST").await,
    ] {
        let body = json!({ "assignedUserId": refused, "enableRecording": true });
        let (status, answer) = send_json(&app, "PUT", &uri, &body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
        assert_eq!(assignee(&db, &id).await, (Some(user.clone()), true));
        assert_eq!(records(&db, &id).await, Some(false));
    }

    for nobody in [json!(null), json!("")] {
        let (status, _) = send_json(&app, "PUT", &uri, &json!({ "assignedUserId": user })).await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = send_json(&app, "PUT", &uri, &json!({ "assignedUserId": nobody })).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(assignee(&db, &id).await, (None, false));
    }
}
