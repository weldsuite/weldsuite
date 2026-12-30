//! The flow of an inbound call on a carrier number, on the real tenant
//! schema, with the media server and the call worker faked
//! (`weldsuite_ports::call_worker::FakeCallWorker`, `Rooms` below). The
//! tests drive the flow's entry points the way the call worker's events, the
//! durable timers and the members' browsers do.
//!
//! They run when `WELDSUITE_TEST_TENANT_URL` is set (a database built by
//! `scripts/rust-test-db.ts`); otherwise each returns early. Ids are fresh,
//! so runs share the database; the available members are not, so the tests
//! take turns (`LOCK`).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; scenarios read top to bottom"
)]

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
use weldsuite_catalogs::permission_keys::{ACTIVITIES_UPDATE, CONVERSATIONS_UPDATE};
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::call_rooms::{
    CallParticipant, CallRecording, CallRoomInfo, DynCallRooms, InboundConfig, NewCallRoom,
    ParticipantRecording, SipDial, SipParticipant,
};
use weldsuite_ports::call_worker::{
    AudioSource, ConverseRequest, DynCallWorker, FakeCallWorker, GatherReason, LeftReason,
    ResumeRequest, UtteranceReason, WorkerCommand, WorkerEvent, WorkerEventKind,
};
use weldsuite_ports::{
    BoxFuture, DynCache, DynFileStore, DynJobs, Job, JobContext, JobError, JobRequest, MemoryCache,
    MemoryFileStore, PortError, StepFn, StepRetry,
};
use weldsuite_video_rooms::{JoinToken, VideoError};

use crate::call_rooms::inbound_metadata;
use crate::desk_phone_inbound::Route;
use crate::inbound_flow::{Live, caller_identity_key};
use crate::inbound_jobs::{
    INBOUND_AGENT_JOB, INBOUND_JOIN_JOB, INBOUND_ROUND_JOB, INBOUND_SUMMARY_JOB,
    INBOUND_VOICEMAIL_JOB, InboundJob,
};
use crate::{CallMedia, CallState, PublicCtx};
use crate::{inbound_worker, livekit_inbound};

/// One test at a time: they change who is available to take calls.
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// A media server that remembers what it was asked.
#[derive(Default)]
struct Rooms {
    log: Mutex<Vec<String>>,
    dials: Mutex<Vec<SipDial>>,
    listed: Mutex<Vec<CallRoomInfo>>,
}

impl Rooms {
    fn note(&self, line: String) {
        self.log.lock().unwrap().push(line);
    }

    fn log(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }

    fn logged(&self, start: &str) -> bool {
        self.log().iter().any(|line| line.starts_with(start))
    }
}

impl DynCallRooms for Rooms {
    fn create_call_room<'a>(
        &'a self,
        _room: &'a NewCallRoom,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(std::future::ready(Ok(())))
    }

    fn join_token<'a>(
        &'a self,
        room: &'a str,
        participant: &'a CallParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        self.note(format!(
            "token:{room}:{}:data={}",
            participant.identity, participant.publishes_data
        ));
        Box::pin(std::future::ready(Ok(JoinToken {
            participant_id: participant.identity.clone(),
            token: format!("token-of-{}", participant.identity),
        })))
    }

    fn dial<'a>(&'a self, dial: &'a SipDial) -> BoxFuture<'a, Result<SipParticipant, VideoError>> {
        self.dials.lock().unwrap().push(dial.clone());
        Box::pin(std::future::ready(Ok(SipParticipant {
            participant_id: "PA_fwd".to_owned(),
            identity: dial.identity.clone(),
            room: dial.room.clone(),
            sip_call_id: "SCL_fwd".to_owned(),
        })))
    }

    fn delete_room<'a>(&'a self, room: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        self.note(format!("delete:{room}"));
        Box::pin(std::future::ready(Ok(())))
    }

    fn record<'a>(
        &'a self,
        recording: &'a CallRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        self.note(format!("record:{}:{}", recording.room, recording.key));
        Box::pin(std::future::ready(Ok("EG_room".to_owned())))
    }

    fn set_room_metadata<'a>(
        &'a self,
        _room: &'a str,
        _metadata: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(std::future::ready(Ok(())))
    }

    fn list_call_rooms<'a>(
        &'a self,
        prefix: &'a str,
    ) -> BoxFuture<'a, Result<Vec<CallRoomInfo>, VideoError>> {
        let rooms = self
            .listed
            .lock()
            .unwrap()
            .iter()
            .filter(|info| info.name.starts_with(prefix))
            .cloned()
            .collect();
        Box::pin(std::future::ready(Ok(rooms)))
    }

    fn record_participant<'a>(
        &'a self,
        recording: &'a ParticipantRecording,
    ) -> BoxFuture<'a, Result<String, VideoError>> {
        self.note(format!(
            "record_participant:{}:{}:{}",
            recording.room, recording.identity, recording.key
        ));
        Box::pin(std::future::ready(Ok("EG_caller".to_owned())))
    }

    fn stop_recording<'a>(&'a self, egress_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        self.note(format!("stop_recording:{egress_id}"));
        Box::pin(std::future::ready(Ok(())))
    }
}

/// Keeps the jobs it is asked to start.
#[derive(Default)]
struct Started(Mutex<Vec<JobRequest>>);

impl Started {
    fn requests(&self) -> Vec<JobRequest> {
        self.0.lock().unwrap().clone()
    }

    fn named(&self, name: &str) -> Vec<JobRequest> {
        self.requests()
            .into_iter()
            .filter(|request| request.name == name)
            .collect()
    }
}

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

/// One test's server, tenant database, media server and worker.
struct Rig {
    db: PgPool,
    workspace: String,
    rooms: Arc<Rooms>,
    worker: Arc<FakeCallWorker>,
    jobs: Arc<Started>,
    state: CallState,
    ctx: PublicCtx,
    opened: Arc<Mutex<u32>>,
    _turn: tokio::sync::MutexGuard<'static, ()>,
}

impl Rig {
    async fn new() -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
            return None;
        };
        let turn = LOCK.lock().await;
        let db = master_pool(&url, 4).unwrap();
        sqlx::query("delete from desk_phone_agents")
            .execute(&db)
            .await
            .unwrap();
        let rooms = Arc::new(Rooms::default());
        let worker = Arc::new(FakeCallWorker::new());
        let jobs = Arc::new(Started::default());
        let opened = Arc::new(Mutex::new(0_u32));
        let tenant = db.clone();
        let counter = Arc::clone(&opened);
        let state = CallState {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            master: None,
            http: None,
            storage: None,
            realtime: None,
            tenants: Some(Arc::new(move |_workspace: String| {
                *counter.lock().unwrap() += 1;
                let tenant = tenant.clone();
                Box::pin(async move { Ok(tenant) })
            })),
            cache: Some(Arc::new(MemoryCache::new()) as Arc<dyn DynCache>),
            assignment: None,
            media: Some(CallMedia {
                rooms: Arc::clone(&rooms) as Arc<dyn DynCallRooms>,
                client_url: "wss://lk.example.eu".to_owned(),
                trunk_id: "ST_out".to_owned(),
                records: true,
                inbound: Some(InboundConfig {
                    trunk_id: "ST_in".to_owned(),
                    rule_id: "SDR_rule".to_owned(),
                }),
            }),
            livekit_keys: None,
            didww: None,
            number_billing: None,
            recordings: Some(Arc::new(MemoryFileStore::default()) as Arc<dyn DynFileStore>),
            ai: None,
            voice_agent: false,
            jobs: Some(Arc::clone(&jobs) as Arc<dyn DynJobs>),
            worker: Some(Arc::clone(&worker) as Arc<dyn DynCallWorker>),
            worker_secret: Some("worker-secret".to_owned()),
            server_url: Some("http://server.test".to_owned()),
        };
        Some(Self {
            db,
            workspace: generate_id("ws"),
            rooms,
            worker,
            jobs,
            state,
            ctx: PublicCtx::background(),
            opened,
            _turn: turn,
        })
    }

    /// A member who takes calls.
    async fn member(&self) -> String {
        let user = generate_id("u_in");
        sqlx::query(
            "insert into workspace_members (id, user_id, name, role, status, member_type) \
             values ($1, $2, 'Test Member', 'MEMBER', 'ACTIVE', 'INTERNAL')",
        )
        .bind(generate_id("wm"))
        .bind(&user)
        .execute(&self.db)
        .await
        .unwrap();
        sqlx::query("insert into desk_phone_agents (user_id, available) values ($1, true)")
            .bind(&user)
            .execute(&self.db)
            .await
            .unwrap();
        user
    }

    /// A carrier number, with a route when `route` is `(action, options)`.
    async fn number(&self, route: Option<(&str, &Value)>) -> String {
        let number = format!("+3197{:08}", rand_digits());
        let id = generate_id("vpn");
        sqlx::query(
            "insert into voip_phone_numbers (id, provider, phone_number, country_code, status, \
             enable_recording) values ($1, 'didww', $2, 'NL', 'active', false)",
        )
        .bind(&id)
        .bind(&number)
        .execute(&self.db)
        .await
        .unwrap();
        if let Some((action, options)) = route {
            sqlx::query(
                "insert into desk_phone_routes (id, voip_phone_number_id, action, options) \
                 values ($1, $2, $3, $4)",
            )
            .bind(generate_id("dpr"))
            .bind(&id)
            .bind(action)
            .bind(options)
            .execute(&self.db)
            .await
            .unwrap();
        }
        number
    }

    /// An inbound call on `to` in a fresh room, as the start leaves it.
    async fn call(&self, to: &str, recorded: bool) -> (String, String) {
        let id = generate_id("vcall");
        let room = format!("in-{}", generate_id("r"));
        sqlx::query(
            "insert into voip_calls (id, user_id, provider, direction, status, from_number, \
             to_number, initiated_at, room_name, is_recorded) values \
             ($1, 'system', 'didww', 'inbound', 'initiated', '+31612345678', $2, now(), $3, $4)",
        )
        .bind(&id)
        .bind(to)
        .bind(&room)
        .bind(recorded)
        .execute(&self.db)
        .await
        .unwrap();
        (id, room)
    }

    async fn live(&self, call_id: &str) -> Live<'_> {
        Live::with_db(
            &self.state,
            &self.ctx,
            self.state.media.as_ref().unwrap(),
            self.workspace.clone(),
            String::new(),
            self.db.clone(),
            call_id,
        )
        .await
        .unwrap()
        .expect("the call")
    }

    async fn row(&self, call_id: &str) -> Value {
        sqlx::query_scalar("select to_jsonb(c) from voip_calls c where id = $1")
            .bind(call_id)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }

    async fn leg_statuses(&self, call_id: &str, user: &str) -> Vec<String> {
        sqlx::query_scalar(
            "select status from desk_phone_call_legs where call_id = $1 and user_id = $2 \
             order by created_at, id",
        )
        .bind(call_id)
        .bind(user)
        .fetch_all(&self.db)
        .await
        .unwrap()
    }

    /// How often the worker was told to play the ringback in a loop.
    fn holds(&self) -> usize {
        self.worker
            .commands()
            .iter()
            .filter(|command| {
                matches!(
                    command,
                    WorkerCommand::Play { request, .. }
                        if request.command_id == "hold" && request.looped
                )
            })
            .count()
    }

    fn joins(&self) -> usize {
        self.worker
            .commands()
            .iter()
            .filter(|command| matches!(command, WorkerCommand::Join { .. }))
            .count()
    }

    /// The server's routes, for `user`, behind the session and tenant layers.
    fn app(&self, user: &str) -> Router {
        let gate = Arc::new(PermissionGate::new(|_| {
            Err::<TenantPermissionQueries, _>(ApiError::internal())
        }));
        let resolved = ResolvedPermissions {
            permissions: vec![
                CONVERSATIONS_UPDATE.to_owned(),
                ACTIVITIES_UPDATE.to_owned(),
            ],
            ..ResolvedPermissions::default()
        };
        let db = self.db.clone();
        let workspace = self.workspace.clone();
        let user = user.to_owned();
        let api: Router = crate::router(self.state.clone(), &gate);
        Router::new()
            .nest("/api", api)
            .layer(axum::middleware::from_fn(
                move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                    request.extensions_mut().insert(AuthContext {
                        user_id: user.clone(),
                        org_id: None,
                        session_id: "sess_inbound".to_owned(),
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
    }

    async fn cache(&self, key: &str, value: &str) {
        self.state
            .cache
            .as_ref()
            .unwrap()
            .put_boxed(key, value, None)
            .await
            .unwrap();
    }

    /// The cache knows which call a room is (the start writes it).
    async fn know_room(&self, room: &str, call: &str) {
        self.cache(
            &format!("call-inbound-room:{room}"),
            &format!("{}:{call}", self.workspace),
        )
        .await;
    }
}

fn rand_digits() -> u32 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    nanos % 100_000_000
}

fn route(action: &str, options: Option<Value>) -> Route {
    Route {
        action: action.to_owned(),
        voice_agent_id: None,
        forward_to_e164: None,
        options,
    }
}

async fn post(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri(uri)
        .header(header::HOST, "api.test.weldsuite.eu")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn worker_event(room: &str, seq: u64, kind: WorkerEventKind) -> WorkerEvent {
    WorkerEvent {
        room: room.to_owned(),
        seq,
        worker_id: Some("fake-call-worker".to_owned()),
        worker_url: None,
        kind,
    }
}

/// The first three timers, in the order `InboundJob::all` gives them.
fn timers(rig: &Rig) -> (InboundJob, InboundJob, InboundJob) {
    let [round, join, end, ..] = InboundJob::all(&rig.state);
    (round, join, end)
}

async fn run_round(rig: &Rig, call: &str, round: i32) {
    timers(rig)
        .0
        .run(
            &Inline,
            json!({ "workspaceId": rig.workspace, "callId": call, "round": round }),
        )
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn the_team_hears_the_ringback_while_it_rings() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;

    rig.live(&call)
        .await
        .run(
            Some(&route("agents", Some(json!({ "ringSeconds": 20 })))),
            None,
        )
        .await
        .unwrap();

    // The worker joined, heard by the SIP side, and plays the ringback in a loop.
    assert_eq!(rig.joins(), 1);
    assert!(
        rig.rooms
            .logged(&format!("token:{room}:worker-{call}:data=false"))
    );
    assert_eq!(rig.holds(), 1);
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "queue");
    assert_eq!(row["flow_round"], 0);
    assert!(!row["queue_entered_at"].is_null());
    // The member rings, and the round has its timer.
    assert_eq!(rig.leg_statuses(&call, &member).await, ["ringing"]);
    let armed = rig.jobs.named(INBOUND_ROUND_JOB);
    assert_eq!(armed.len(), 1);
    assert_eq!(armed[0].key, format!("inbound-round-{call}-0"));
    assert_eq!(armed[0].payload["round"], 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_greeting_plays_once_and_then_the_ringback() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    let options = json!({ "greetingAudioKey": "workspaces/w/call-audio/hello.wav" });

    rig.live(&call)
        .await
        .run(Some(&route("agents", Some(options))), None)
        .await
        .unwrap();

    let plays: Vec<_> = rig
        .worker
        .commands()
        .into_iter()
        .filter_map(|command| match command {
            WorkerCommand::Play { request, .. } => Some(request),
            _ => None,
        })
        .collect();
    assert_eq!(plays.len(), 1);
    assert_eq!(plays[0].command_id, "greeting");
    assert!(!plays[0].looped);
    assert!(matches!(
        &plays[0].source,
        AudioSource::Audio { url }
            if url == "http://server.test/internal/call-worker/audio/workspaces/w/call-audio/hello.wav"
    ));
    assert_eq!(rig.holds(), 0);

    // Its end starts the ringback.
    rig.live(&call)
        .await
        .on_play_ended("greeting")
        .await
        .unwrap();
    assert_eq!(rig.holds(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_timer_for_another_round_changes_nothing() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    let armed = rig.jobs.requests().len();

    // A timer of a round the call is not in.
    run_round(&rig, &call, 5).await;

    let row = rig.row(&call).await;
    assert_eq!(row["flow_round"], 0);
    assert_eq!(row["flow_stage"], "queue");
    assert_eq!(rig.leg_statuses(&call, &member).await, ["ringing"]);
    assert_eq!(rig.jobs.requests().len(), armed);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_round_that_ends_rings_again_with_its_own_timer() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();

    run_round(&rig, &call, 0).await;

    let row = rig.row(&call).await;
    assert_eq!(row["flow_round"], 1);
    assert_eq!(row["flow_stage"], "queue");
    assert!(row["outcome"].is_null());
    // The first ring ended, a new one rings.
    assert_eq!(rig.leg_statuses(&call, &member).await.len(), 2);
    assert_eq!(
        rig.leg_statuses(&call, &member)
            .await
            .last()
            .map(String::as_str),
        Some("ringing")
    );
    let keys: Vec<String> = rig
        .jobs
        .named(INBOUND_ROUND_JOB)
        .into_iter()
        .map(|request| request.key)
        .collect();
    assert_eq!(
        keys,
        [
            format!("inbound-round-{call}-0"),
            format!("inbound-round-{call}-1")
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_queue_that_runs_out_takes_a_voicemail_that_is_always_recorded() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let number = rig.number(None).await;
    // The number's recording switch is off.
    let (call, room) = rig.call(&number, false).await;
    rig.cache(&caller_identity_key(&room), "sip_+31612345678")
        .await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    // The caller has waited longer than the queue allows.
    sqlx::query("update voip_calls set queue_entered_at = now() - interval '1 hour' where id = $1")
        .bind(&call)
        .execute(&rig.db)
        .await
        .unwrap();

    run_round(&rig, &call, 0).await;
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "voicemail_prompt");
    assert_eq!(row["outcome"], "missed");
    // No recorded prompt: the beep.
    let beeps = rig
        .worker
        .commands()
        .into_iter()
        .filter(|command| {
            matches!(command, WorkerCommand::Play { request, .. } if request.command_id == "vm-beep")
        })
        .count();
    assert_eq!(beeps, 1);
    assert!(!rig.rooms.logged("record_participant"));

    // The beep ends: the caller's side is recorded, for at most 180 s.
    rig.live(&call)
        .await
        .on_play_ended("vm-beep")
        .await
        .unwrap();
    let key = format!("workspaces/{}/call-recordings/{call}.mp3", rig.workspace);
    assert!(
        rig.rooms
            .logged(&format!("record_participant:{room}:sip_+31612345678:{key}"))
    );
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "voicemail");
    assert_eq!(row["outcome"], "voicemail");
    assert_eq!(row["is_recorded"], true);
    assert_eq!(row["recording_sid"], "EG_caller");
    assert!(!row["flow_deadline_at"].is_null());
    let ends = rig.jobs.named(INBOUND_VOICEMAIL_JOB);
    assert_eq!(ends.len(), 1);
    assert_eq!(ends[0].key, format!("inbound-vm-{call}"));

    // A second end of the beep starts nothing more.
    rig.live(&call)
        .await
        .on_play_ended("vm-beep")
        .await
        .unwrap();
    assert_eq!(
        rig.rooms
            .log()
            .iter()
            .filter(|line| line.starts_with("record_participant"))
            .count(),
        1
    );

    // The time is up: the recording stops and the room closes.
    timers(&rig)
        .2
        .run(
            &Inline,
            json!({ "workspaceId": rig.workspace, "callId": call }),
        )
        .await
        .unwrap();
    assert!(rig.rooms.logged("stop_recording:EG_caller"));
    assert!(rig.rooms.logged(&format!("delete:{room}")));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_voicemail_without_the_callers_identity_records_the_room() {
    let Some(rig) = Rig::new().await else { return };
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;

    // Nobody is staffed: straight to the voicemail.
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    assert_eq!(rig.row(&call).await["flow_stage"], "voicemail_prompt");
    rig.live(&call)
        .await
        .on_play_ended("vm-beep")
        .await
        .unwrap();

    assert!(rig.rooms.logged(&format!("record:{room}:")));
    assert_eq!(rig.row(&call).await["outcome"], "voicemail");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_menu_reads_a_key_and_follows_it() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let options = json!({
        "menu": {
            "prompt": "",
            "promptAudioKey": "workspaces/w/call-audio/menu.wav",
            "choices": [
                { "digit": "1", "label": "Sales", "action": "agents" },
                { "digit": "2", "label": "Message", "action": "voicemail" },
            ],
            "fallbackDigit": "1",
        }
    });
    let number = rig.number(Some(("menu", &options))).await;

    // A valid key.
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("menu", Some(options.clone()))), None)
        .await
        .unwrap();
    let gathers: Vec<_> = rig
        .worker
        .commands()
        .into_iter()
        .filter_map(|command| match command {
            WorkerCommand::Gather { request, .. } => Some(request),
            _ => None,
        })
        .collect();
    assert_eq!(gathers.len(), 1);
    assert_eq!(gathers[0].command_id, "menu");
    assert_eq!(gathers[0].valid_digits, "12");
    assert_eq!(gathers[0].max_digits, 1);
    assert!(matches!(
        &gathers[0].prompt,
        Some(AudioSource::Audio { .. })
    ));
    assert_eq!(rig.row(&call).await["flow_stage"], "menu");

    rig.live(&call)
        .await
        .on_gather_done(Some("2"), GatherReason::Valid)
        .await
        .unwrap();
    assert_eq!(rig.row(&call).await["flow_stage"], "voicemail_prompt");
    // The same keypress delivered again changes nothing.
    rig.live(&call)
        .await
        .on_gather_done(Some("1"), GatherReason::Valid)
        .await
        .unwrap();
    assert_eq!(rig.row(&call).await["flow_stage"], "voicemail_prompt");

    // Silence falls back to the team.
    let (silent, _room) = rig.call(&number, false).await;
    rig.live(&silent)
        .await
        .run(Some(&route("menu", Some(options.clone()))), None)
        .await
        .unwrap();
    rig.live(&silent)
        .await
        .on_gather_done(None, GatherReason::Timeout)
        .await
        .unwrap();
    assert_eq!(rig.row(&silent).await["flow_stage"], "queue");

    // Nothing pressed and nowhere to fall back: hang up.
    let bare = json!({ "menu": { "prompt": "", "choices": [
        { "digit": "1", "action": "agents" }
    ] } });
    let bare_number = rig.number(Some(("menu", &bare))).await;
    let (quiet, quiet_room) = rig.call(&bare_number, false).await;
    rig.live(&quiet)
        .await
        .run(Some(&route("menu", Some(bare))), None)
        .await
        .unwrap();
    rig.live(&quiet)
        .await
        .on_gather_done(None, GatherReason::Timeout)
        .await
        .unwrap();
    assert!(rig.rooms.logged(&format!("delete:{quiet_room}")));
}

#[tokio::test(flavor = "multi_thread")]
async fn of_two_members_answering_one_gets_the_room_and_the_other_a_409() {
    let Some(rig) = Rig::new().await else { return };
    let first = rig.member().await;
    let second = rig.member().await;
    let stranger = generate_id("u_in");
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    assert_eq!(rig.leg_statuses(&call, &first).await, ["ringing"]);
    assert_eq!(rig.leg_statuses(&call, &second).await, ["ringing"]);

    // A member whose browser is not ringing may not answer.
    let uri = format!("/api/desk/phone/calls/{call}/answer");
    let (status, body) = post(&rig.app(&stranger), &uri).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "NOT_RINGING_FOR_YOU");

    let (first_app, second_app) = (rig.app(&first), rig.app(&second));
    let (one, two) = tokio::join!(post(&first_app, &uri), post(&second_app, &uri));
    let mut results = [one, two];
    results.sort_by_key(|(status, _)| status.as_u16());
    let [(won, body), (lost, refusal)] = results;
    assert_eq!(won, StatusCode::OK);
    assert_eq!(lost, StatusCode::CONFLICT);
    assert_eq!(refusal["error"]["code"], "ALREADY_ANSWERED");

    // The winner has a token for this room only.
    assert_eq!(body["data"]["id"], call);
    assert_eq!(body["data"]["media"]["engine"], "livekit");
    assert_eq!(body["data"]["media"]["url"], "wss://lk.example.eu");
    assert_eq!(body["data"]["media"]["room"], room);
    assert!(
        body["data"]["media"]["token"]
            .as_str()
            .unwrap()
            .starts_with("token-of-member-")
    );

    // The call is the winner's: answering, with a join deadline and the
    // worker's audio stopped; nobody else rings.
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "answering");
    assert_eq!(row["outcome"], "answered");
    assert_eq!(row["status"], "active");
    let winner = row["answered_by_user_id"].as_str().unwrap().to_owned();
    assert!(winner == first || winner == second);
    let loser = if winner == first { &second } else { &first };
    assert_eq!(rig.leg_statuses(&call, &winner).await, ["answered"]);
    assert_eq!(rig.leg_statuses(&call, loser).await, ["ended"]);
    assert!(
        rig.worker
            .commands()
            .iter()
            .any(|command| matches!(command, WorkerCommand::Stop { .. }))
    );
    assert_eq!(rig.jobs.named(INBOUND_JOIN_JOB).len(), 1);
    // Not recorded: the number's switch is off.
    assert!(!rig.rooms.logged("record:"));

    // The call ends: the winner isn't busy any more, so the next call rings
    // for them too.
    rig.know_room(&room, &call).await;
    Box::pin(livekit_inbound::handle(
        &rig.state,
        &rig.ctx,
        &json!({ "event": "room_finished", "id": generate_id("ev") }),
        &room,
        &Value::Null,
    ))
    .await
    .unwrap();
    assert!(!rig.row(&call).await["ended_at"].is_null());
    assert_eq!(rig.leg_statuses(&call, &winner).await, ["ended"]);
    let (next, _) = rig.call(&number, false).await;
    rig.live(&next)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    assert_eq!(rig.leg_statuses(&next, &winner).await, ["ringing"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_call_is_recorded_from_the_answer_only_when_the_number_records() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, true).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    // Ringing records nothing.
    assert!(!rig.rooms.logged("record:"));

    let (status, _) = post(
        &rig.app(&member),
        &format!("/api/desk/phone/calls/{call}/answer"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    assert!(rig.rooms.logged(&format!(
        "record:{room}:workspaces/{}/call-recordings/{call}.mp3",
        rig.workspace
    )));
    assert_eq!(rig.row(&call).await["recording_sid"], "EG_room");
}

#[tokio::test(flavor = "multi_thread")]
async fn declining_ends_only_that_members_ring() {
    let Some(rig) = Rig::new().await else { return };
    let first = rig.member().await;
    let second = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();

    let (status, _) = post(
        &rig.app(&first),
        &format!("/api/desk/phone/calls/{call}/decline"),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    assert_eq!(rig.leg_statuses(&call, &first).await, ["ended"]);
    assert_eq!(rig.leg_statuses(&call, &second).await, ["ringing"]);
    let row = rig.row(&call).await;
    assert!(row["agent_answered_at"].is_null());
    assert_eq!(row["flow_stage"], "queue");

    // A call that is gone is a 404.
    let (status, _) = post(
        &rig.app(&first),
        "/api/desk/phone/calls/vcall_missing/decline",
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_who_never_joins_hands_the_caller_back_to_the_queue() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    let (status, _) = post(
        &rig.app(&member),
        &format!("/api/desk/phone/calls/{call}/answer"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let holds = rig.holds();
    let claim = rig.jobs.named(INBOUND_JOIN_JOB).remove(0).payload["claimMs"]
        .as_i64()
        .unwrap();
    let join = timers(&rig).1;

    // A deadline of another claim does nothing.
    join.run(
        &Inline,
        json!({ "workspaceId": rig.workspace, "callId": call, "claimMs": claim + 1 }),
    )
    .await
    .unwrap();
    assert_eq!(rig.row(&call).await["flow_stage"], "answering");

    // Nobody joined: the claim is undone and the caller hears the ringback.
    join.run(
        &Inline,
        json!({ "workspaceId": rig.workspace, "callId": call, "claimMs": claim }),
    )
    .await
    .unwrap();
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "queue");
    assert_eq!(row["flow_round"], 1);
    assert_eq!(row["status"], "initiated");
    assert!(row["agent_answered_at"].is_null());
    assert!(row["answered_at"].is_null());
    assert!(row["outcome"].is_null());
    assert!(rig.holds() > holds);
    // The member who did not join rings again in the next round.
    let legs = rig.leg_statuses(&call, &member).await;
    assert_eq!(legs.first().map(String::as_str), Some("ended"));
    assert_eq!(legs.last().map(String::as_str), Some("ringing"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_who_joined_keeps_the_call_past_the_deadline() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    let (status, _) = post(
        &rig.app(&member),
        &format!("/api/desk/phone/calls/{call}/answer"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let claim = rig.jobs.named(INBOUND_JOIN_JOB).remove(0).payload["claimMs"]
        .as_i64()
        .unwrap();
    // The member's browser joined (the media server's webhook says so).
    sqlx::query("update voip_calls set flow_stage = 'connected' where id = $1")
        .bind(&call)
        .execute(&rig.db)
        .await
        .unwrap();

    timers(&rig)
        .1
        .run(
            &Inline,
            json!({ "workspaceId": rig.workspace, "callId": call, "claimMs": claim }),
        )
        .await
        .unwrap();

    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "connected");
    assert_eq!(row["answered_by_user_id"], member);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_who_joins_between_the_deadline_check_and_the_undo_keeps_the_call() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    let (status, _) = post(
        &rig.app(&member),
        &format!("/api/desk/phone/calls/{call}/answer"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // The deadline job read the call while it was `answering` ...
    let stale = rig.live(&call).await;
    // ... and the member's browser joined before the undo ran.
    sqlx::query("update voip_calls set flow_stage = 'connected' where id = $1")
        .bind(&call)
        .execute(&rig.db)
        .await
        .unwrap();
    let before = rig.row(&call).await;
    let holds = rig.holds();

    stale.return_to_queue().await.unwrap();

    let after = rig.row(&call).await;
    assert_eq!(after["flow_stage"], "connected");
    assert_eq!(after["flow_round"], before["flow_round"]);
    assert_eq!(after["status"], "active");
    assert_eq!(after["answered_by_user_id"], member);
    assert!(!after["agent_answered_at"].is_null());
    assert!(!after["answered_at"].is_null());
    assert_eq!(after["outcome"], "answered");
    assert_eq!(rig.holds(), holds);
    let legs = rig.leg_statuses(&call, &member).await;
    assert_eq!(legs.last().map(String::as_str), Some("answered"));
}

#[tokio::test(flavor = "multi_thread")]
async fn ending_an_answered_inbound_call_closes_its_own_room() {
    let Some(rig) = Rig::new().await else { return };
    let member = rig.member().await;
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;
    sqlx::query("update voip_calls set user_id = $2 where id = $1")
        .bind(&call)
        .bind(&member)
        .execute(&rig.db)
        .await
        .unwrap();

    let (status, _) = post(&rig.app(&member), &format!("/api/calls/{call}/hangup")).await;

    assert_eq!(status, StatusCode::OK);
    assert!(rig.rooms.logged(&format!("delete:{room}")));
    assert!(!rig.rooms.logged("delete:call-"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_forward_is_a_second_phone_leg_from_the_dialled_number() {
    let Some(rig) = Rig::new().await else { return };
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;
    let mut forward = route("forward", None);
    forward.forward_to_e164 = Some("+31201234567".to_owned());

    rig.live(&call)
        .await
        .run(Some(&forward), None)
        .await
        .unwrap();

    let dials = rig.rooms.dials.lock().unwrap().clone();
    assert_eq!(dials.len(), 1);
    assert_eq!(dials[0].trunk_id, "ST_out");
    assert_eq!(dials[0].to, "+31201234567");
    assert_eq!(dials[0].from, number);
    assert_eq!(dials[0].room, room);
    assert_eq!(dials[0].identity, format!("sip-fwd-{call}"));
    assert!(dials[0].dialtone);
    assert_eq!(dials[0].attributes["weldsuite.forwardTo"], "+31201234567");
    assert_eq!(rig.row(&call).await["flow_stage"], "forward");
    // The worker has nothing to do with it.
    assert_eq!(rig.joins(), 0);

    // A number that is not E.164 is refused and the caller hung up.
    let (bad, bad_room) = rig.call(&number, false).await;
    let mut refused = route("forward", None);
    refused.forward_to_e164 = Some("0612345678".to_owned());
    rig.live(&bad)
        .await
        .run(Some(&refused), None)
        .await
        .unwrap();
    assert_eq!(rig.rooms.dials.lock().unwrap().len(), 1);
    assert!(rig.rooms.logged(&format!("delete:{bad_room}")));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_number_without_a_route_rings_its_member_and_then_takes_a_voicemail() {
    let Some(rig) = Rig::new().await else { return };
    let member = generate_id("u_in");
    let number = rig.number(None).await;
    let (call, _room) = rig.call(&number, false).await;

    rig.live(&call)
        .await
        .run(None, Some(&member))
        .await
        .unwrap();
    let row = rig.row(&call).await;
    assert_eq!(row["flow_stage"], "ringing_member");
    assert!(!row["queue_entered_at"].is_null());
    assert_eq!(rig.leg_statuses(&call, &member).await, ["ringing"]);

    // One ring, then the voicemail.
    run_round(&rig, &call, 0).await;
    assert_eq!(rig.leg_statuses(&call, &member).await, ["ended"]);
    assert_eq!(rig.row(&call).await["flow_stage"], "voicemail_prompt");

    // No route and nobody assigned: hang up.
    let (nobody, nobody_room) = rig.call(&number, false).await;
    rig.live(&nobody).await.run(None, None).await.unwrap();
    assert!(rig.rooms.logged(&format!("delete:{nobody_room}")));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_event_is_handled_once_however_often_it_is_delivered() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;
    let options = json!({ "greetingAudioKey": "workspaces/w/call-audio/hello.wav" });
    rig.live(&call)
        .await
        .run(Some(&route("agents", Some(options))), None)
        .await
        .unwrap();
    rig.know_room(&room, &call).await;

    let ended = worker_event(
        &room,
        7,
        WorkerEventKind::PlayEnded {
            command_id: "greeting".to_owned(),
        },
    );
    Box::pin(inbound_worker::handle(&rig.state, &ended))
        .await
        .unwrap();
    Box::pin(inbound_worker::handle(&rig.state, &ended))
        .await
        .unwrap();
    assert_eq!(rig.holds(), 1);

    // The same number from another worker process is another event.
    let mut other = ended.clone();
    other.worker_id = Some("another-replica".to_owned());
    Box::pin(inbound_worker::handle(&rig.state, &other))
        .await
        .unwrap();
    assert_eq!(rig.holds(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worker_that_shuts_down_is_replaced_and_plays_the_stage_again() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let number = rig.number(None).await;
    let (call, room) = rig.call(&number, false).await;
    rig.live(&call)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    rig.know_room(&room, &call).await;
    assert_eq!((rig.joins(), rig.holds()), (1, 1));

    let left = worker_event(
        &room,
        3,
        WorkerEventKind::Left {
            reason: LeftReason::Shutdown,
        },
    );
    Box::pin(inbound_worker::handle(&rig.state, &left))
        .await
        .unwrap();
    assert_eq!((rig.joins(), rig.holds()), (2, 2));

    // A member who joined after an answer is normal: nothing is replayed.
    let joined = worker_event(
        &room,
        4,
        WorkerEventKind::Left {
            reason: LeftReason::MemberJoined,
        },
    );
    Box::pin(inbound_worker::handle(&rig.state, &joined))
        .await
        .unwrap();
    assert_eq!((rig.joins(), rig.holds()), (2, 2));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_restarted_worker_gets_back_only_the_rooms_the_media_server_lists() {
    let Some(rig) = Rig::new().await else { return };
    let _member = rig.member().await;
    let number = rig.number(None).await;
    let (waiting, waiting_room) = rig.call(&number, false).await;
    rig.live(&waiting)
        .await
        .run(Some(&route("agents", None)), None)
        .await
        .unwrap();
    let (answered, answered_room) = rig.call(&number, false).await;
    sqlx::query("update voip_calls set flow_stage = 'connected' where id = $1")
        .bind(&answered)
        .execute(&rig.db)
        .await
        .unwrap();
    *rig.rooms.listed.lock().unwrap() = vec![
        CallRoomInfo {
            name: waiting_room,
            metadata: inbound_metadata(&rig.workspace, &waiting),
        },
        CallRoomInfo {
            name: answered_room,
            metadata: inbound_metadata(&rig.workspace, &answered),
        },
        // A room nobody wrote metadata for opens no tenant.
        CallRoomInfo {
            name: "in-unclaimed".to_owned(),
            metadata: String::new(),
        },
    ];
    *rig.opened.lock().unwrap() = 0;
    let before = (rig.joins(), rig.holds());

    let resumed = inbound_worker::resume_rooms(
        &rig.state,
        &ResumeRequest {
            worker_id: "fake-call-worker".to_owned(),
            worker_url: None,
            rooms: Vec::new(),
        },
    )
    .await
    .unwrap();

    // Only the call in a stage with audio is replayed; only the two rooms
    // with a call opened a tenant.
    assert_eq!(resumed, 1);
    assert_eq!((rig.joins(), rig.holds()), (before.0 + 1, before.1 + 1));
    assert_eq!(*rig.opened.lock().unwrap(), 2);
}

/// The routes need no database.
#[tokio::test(flavor = "multi_thread")]
async fn the_workers_routes_want_the_shared_secret() {
    let rooms = Arc::new(Rooms::default());
    let state = CallState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        http: None,
        storage: None,
        realtime: None,
        tenants: None,
        cache: None,
        assignment: None,
        media: Some(CallMedia {
            rooms: rooms as Arc<dyn DynCallRooms>,
            client_url: "wss://lk.example.eu".to_owned(),
            trunk_id: "ST_out".to_owned(),
            records: false,
            inbound: None,
        }),
        livekit_keys: None,
        didww: None,
        number_billing: None,
        recordings: None,
        ai: None,
        voice_agent: false,
        jobs: None,
        worker: None,
        worker_secret: Some("worker-secret".to_owned()),
        server_url: None,
    };
    let app: Router = crate::public_router(state);
    let event = json!({ "room": "call-not-inbound", "seq": 1, "type": "joined" });
    let send = |token: Option<&str>| {
        let mut request = Request::builder()
            .method("POST")
            .uri("/internal/call-worker/events")
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let request = request.body(Body::from(event.to_string())).unwrap();
        let app = app.clone();
        async move { app.oneshot(request).await.unwrap().status() }
    };

    assert_eq!(send(None).await, StatusCode::UNAUTHORIZED);
    assert_eq!(send(Some("wrong")).await, StatusCode::UNAUTHORIZED);
    // A room that is not an inbound call's is ignored.
    assert_eq!(send(Some("worker-secret")).await, StatusCode::OK);
}

// ── The AI agent (TASK-445) ──────────────────────────────────────────────────

/// What the caller said, as the worker sends it: any bytes, the fake model
/// answers whatever the test queued.
const SAID: &str = "UklGRg==";

/// A call that an AI agent takes, the models' answers queued in `ai`.
struct AgentCall {
    rig: Rig,
    ai: FakeProvider,
    agent: String,
    contact: String,
    conversation: String,
    call: String,
    room: String,
    seq: std::sync::atomic::AtomicU64,
}

impl AgentCall {
    async fn new(ai: FakeProvider) -> Option<Self> {
        let mut rig = Rig::new().await?;
        rig.state.voice_agent = true;
        rig.state.ai = Some(Ai::fake(
            AiConfig {
                default_provider: Some(ProviderId::Mistral),
                mistral: Endpoint {
                    base_url: "https://api.mistral.ai/v1".to_owned(),
                    api_key: Some("key".to_owned()),
                },
                ..AiConfig::default()
            },
            ai.clone(),
        ));
        let agent = generate_id("dva");
        sqlx::query(
            "insert into desk_voice_agents (id, name, system_prompt, greeting) \
             values ($1, 'Robin', 'Sell bicycles.', 'Welcome to the bicycle shop.')",
        )
        .bind(&agent)
        .execute(&rig.db)
        .await
        .unwrap();
        let options = json!({ "language": "nl-NL", "ringSeconds": 20 });
        let number = rig.number(Some(("ai_agent", &options))).await;
        let (call, room) = rig.call(&number, false).await;
        rig.know_room(&room, &call).await;
        let contact = generate_id("per");
        let conversation = Self::conversation(&rig.db, &contact, "Phone call").await;
        sqlx::query(
            "update voip_calls set desk_conversation_id = $2, contact_id = $3 where id = $1",
        )
        .bind(&call)
        .bind(&conversation)
        .bind(&contact)
        .execute(&rig.db)
        .await
        .unwrap();
        Some(Self {
            rig,
            ai,
            agent,
            contact,
            conversation,
            call,
            room,
            seq: std::sync::atomic::AtomicU64::new(1),
        })
    }

    async fn conversation(db: &PgPool, contact: &str, title: &str) -> String {
        let id = generate_id("dconv");
        sqlx::query(
            "insert into desk_conversations (id, conversation_number, title, state, channel, name, \
             contact_id) values ($1, (select coalesce(max(conversation_number), 0) + 1 from \
             desk_conversations), $3, 'open', 'phone', 'Sam Jansen', $2)",
        )
        .bind(&id)
        .bind(contact)
        .bind(title)
        .execute(db)
        .await
        .unwrap();
        id
    }

    /// The number's route starts and the call is picked up.
    async fn start(&self) {
        self.ring().await;
        self.event(WorkerEventKind::Joined).await;
    }

    /// The number's route starts.
    async fn ring(&self) {
        let mut route = route(
            "ai_agent",
            Some(json!({ "language": "nl-NL", "ringSeconds": 20 })),
        );
        route.voice_agent_id = Some(self.agent.clone());
        let live = self.rig.live(&self.call).await;
        Box::pin(live.run(Some(&route), None)).await.unwrap();
    }

    async fn event(&self, kind: WorkerEventKind) {
        let seq = self.seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let event = worker_event(&self.room, seq, kind);
        Box::pin(inbound_worker::handle(&self.rig.state, &event))
            .await
            .unwrap();
    }

    /// The caller answered `agent-{round}`, or said nothing.
    async fn utterance(&self, round: i32, audio: Option<&str>) {
        self.event(WorkerEventKind::Utterance {
            command_id: format!("agent-{round}"),
            reason: if audio.is_some() {
                UtteranceReason::Speech
            } else {
                UtteranceReason::Silence
            },
            audio: audio.map(str::to_owned),
            duration_ms: 1200,
            interrupted: false,
        })
        .await;
    }

    /// Wait for what a turn's task does.
    async fn until(&self, what: &str, done: impl AsyncFn() -> bool) {
        for _ in 0..200 {
            if done().await {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        panic!(
            "never: {what}; commands {:?}, call {}",
            self.rig.worker.commands().len(),
            self.rig.row(&self.call).await
        );
    }

    fn converses(&self) -> Vec<ConverseRequest> {
        self.rig
            .worker
            .commands()
            .into_iter()
            .filter_map(|command| match command {
                WorkerCommand::Converse { request, .. } => Some(request),
                _ => None,
            })
            .collect()
    }

    async fn listens(&self, round: i32) {
        let id = format!("agent-{round}");
        self.until(&id, async || {
            self.converses()
                .iter()
                .any(|request| request.command_id == id)
        })
        .await;
    }

    async fn plays(&self, id: &str) {
        self.until(id, async || {
            self.rig.worker.commands().iter().any(|command| {
                matches!(command, WorkerCommand::Play { request, .. } if request.command_id == id)
            })
        })
        .await;
    }

    async fn stage(&self, stage: &str) {
        self.until(stage, async || {
            self.rig.row(&self.call).await["flow_stage"] == stage
        })
        .await;
    }

    /// The call's messages: `(metadata.event, author, body)`.
    async fn messages(&self) -> Vec<(String, String, String)> {
        sqlx::query_as(
            "select metadata->>'event', author_type, body from desk_messages \
             where conversation_id = $1 order by created_at, id",
        )
        .bind(&self.conversation)
        .fetch_all(&self.rig.db)
        .await
        .unwrap()
    }

    async fn lines(&self) -> Vec<(String, String)> {
        self.messages()
            .await
            .into_iter()
            .filter(|(event, _, _)| event == "ai_transcript")
            .map(|(_, author, body)| (author, body))
            .collect()
    }

    async fn events(&self, event: &str) -> usize {
        self.messages()
            .await
            .iter()
            .filter(|(name, _, _)| name == event)
            .count()
    }

    /// The bodies the chat model was sent.
    fn asked(&self) -> Vec<String> {
        self.ai
            .calls()
            .iter()
            .filter(|call| call.url.ends_with("/chat/completions"))
            .map(|call| call.body.to_string())
            .collect()
    }

    async fn job(&self, name: &str, round: i32) {
        InboundJob::all(&self.rig.state)
            .iter()
            .find(|job| job.name() == name)
            .unwrap()
            .run(
                &Inline,
                json!({
                    "workspaceId": self.rig.workspace, "callId": self.call, "round": round,
                }),
            )
            .await
            .unwrap();
    }

    async fn hang_up(&self) {
        Box::pin(livekit_inbound::handle(
            &self.rig.state,
            &self.rig.ctx,
            &json!({ "event": "room_finished", "id": generate_id("ev") }),
            &self.room,
            &Value::Null,
        ))
        .await
        .unwrap();
    }
}

/// The whole of a call: the disclosure, an answer from the help center, a
/// person on request, and the transcript and summary on the ticket.
#[tokio::test(flavor = "multi_thread")]
async fn an_ai_agent_answers_from_the_help_center_and_hands_over_on_request() {
    let word = format!("zadelpen{}", rand_digits());
    let ai = FakeProvider::new()
        .reply_text("audio")
        .reply_text(&format!("Hoe stel ik de {word} af?"))
        .reply_tool_call("search_help_center", &json!({ "query": word }))
        .reply_text("**Draai** de bout los.")
        .reply_text("audio")
        .reply_text("Mag ik een medewerker?")
        .reply_tool_call("transfer_to_person", &json!({}))
        .reply_text("audio")
        .reply_text("De beller vroeg hoe de zadelpen werkt.");
    let Some(agent) = AgentCall::new(ai).await else {
        return;
    };
    let rig = &agent.rig;
    let member = rig.member().await;
    sqlx::query(
        "insert into helpdesk_articles (id, title, slug, content, author_id, status, visibility, \
         published_at) values ($1, $2, $1, '<p>Draai de <b>zeskantbout</b> los.</p>', 'u', \
         'published', 'public', now())",
    )
    .bind(generate_id("art"))
    .bind(format!("De {word} afstellen"))
    .execute(&rig.db)
    .await
    .unwrap();

    agent.start().await;
    agent.listens(0).await;
    let row = rig.row(&agent.call).await;
    assert_eq!(row["flow_stage"], "ai_agent");
    assert_eq!(row["status"], "active");
    assert!(!row["answered_at"].is_null());
    let first = &agent.converses()[0];
    assert!(matches!(first.prompt, Some(AudioSource::Inline { .. })));
    // Who is speaking and that it is written down come first.
    let (author, opening) = agent.lines().await.remove(0);
    assert_eq!(author, "bot");
    assert!(
        opening.starts_with("U spreekt met een AI-assistent."),
        "{opening}"
    );
    assert!(opening.ends_with("Welcome to the bicycle shop."));
    assert_eq!(agent.events("ai_answered").await, 1);

    agent.utterance(0, Some(SAID)).await;
    agent.listens(1).await;
    let asked = agent.asked();
    assert_eq!(asked.len(), 2);
    assert!(asked[0].contains("Sell bicycles."));
    // Room to think next to the answer; 300 could be spent before a word.
    assert!(asked[0].contains(r#""max_tokens":2000"#), "{}", asked[0]);
    // The article's own words went to the model.
    assert!(
        asked[1].contains("Draai de zeskantbout los."),
        "{}",
        asked[1]
    );
    assert_eq!(
        agent.lines().await[1..],
        [
            ("visitor".to_owned(), format!("Hoe stel ik de {word} af?")),
            ("bot".to_owned(), "Draai de bout los.".to_owned()),
        ]
    );
    // The same words delivered again are not a second turn.
    agent.utterance(0, Some(SAID)).await;
    assert_eq!(rig.row(&agent.call).await["flow_round"], 1);

    agent.utterance(1, Some(SAID)).await;
    agent.plays("agent-transfer").await;
    agent
        .event(WorkerEventKind::PlayEnded {
            command_id: "agent-transfer".to_owned(),
        })
        .await;
    agent.stage("queue").await;
    let row = rig.row(&agent.call).await;
    assert!(row["answered_at"].is_null());
    assert_eq!(row["status"], "initiated");
    assert_eq!(rig.leg_statuses(&agent.call, &member).await, ["ringing"]);
    assert_eq!(agent.events("ai_handed_over").await, 1);

    agent.hang_up().await;
    assert_eq!(agent.events("call_ended").await, 1);
    assert_eq!(rig.jobs.named(INBOUND_SUMMARY_JOB).len(), 1);
    agent.job(INBOUND_SUMMARY_JOB, 0).await;
    agent.job(INBOUND_SUMMARY_JOB, 0).await;
    assert_eq!(
        rig.row(&agent.call).await["ai_summary"],
        "De beller vroeg hoe de zadelpen werkt."
    );
    assert_eq!(agent.events("ai_summary").await, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_silent_caller_is_asked_once_and_then_the_agent_hangs_up() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.start().await;
    agent.listens(0).await;
    agent.utterance(0, None).await;
    agent.listens(1).await;
    assert_eq!(agent.lines().await[1].1, "Bent u er nog?");
    agent.utterance(1, None).await;
    agent.plays("agent-end").await;
    assert!(!agent.rig.rooms.logged("delete:"));
    agent
        .event(WorkerEventKind::PlayEnded {
            command_id: "agent-end".to_owned(),
        })
        .await;
    assert!(agent.rig.rooms.logged("delete:"));
    agent.hang_up().await;
    let row = agent.rig.row(&agent.call).await;
    // Nobody missed it, and there is nothing to summarise.
    assert_eq!(row["outcome"], "answered");
    assert_eq!(row["status"], "completed");
    assert_eq!(agent.rig.jobs.named(INBOUND_SUMMARY_JOB).len(), 0);
}

/// The minutes count from the pick-up, and a call that never got there is a
/// missed one that costs nothing.
#[tokio::test(flavor = "multi_thread")]
async fn a_call_that_is_never_picked_up_is_not_answered() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.ring().await;
    agent.listens(0).await;
    let row = agent.rig.row(&agent.call).await;
    assert_eq!(row["status"], "active");
    assert!(row["answered_at"].is_null());
    agent.hang_up().await;
    let row = agent.rig.row(&agent.call).await;
    assert_eq!(row["status"], "canceled");
    assert_eq!(row["duration"], 0);
    assert_ne!(row["outcome"], "answered");
    assert_eq!(row["credits_consumed"].as_i64().unwrap_or(0), 0);
}

/// The worker reported the pick-up while the menu played: an agent chosen
/// there does not wait for another one.
#[tokio::test(flavor = "multi_thread")]
async fn an_agent_chosen_in_the_menu_has_answered() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    sqlx::query("update voip_calls set flow_stage = 'menu' where id = $1")
        .bind(&agent.call)
        .execute(&agent.rig.db)
        .await
        .unwrap();
    let options = crate::desk_phone_options::for_number(
        &agent.rig.db,
        agent.rig.row(&agent.call).await["to_number"]
            .as_str()
            .unwrap(),
    )
    .await
    .unwrap();
    let live = agent.rig.live(&agent.call).await;
    Box::pin(live.start_ai_agent(Some(&agent.agent), &options))
        .await
        .unwrap();
    agent.listens(0).await;
    let row = agent.rig.row(&agent.call).await;
    assert_eq!(row["flow_stage"], "ai_agent");
    assert!(!row["answered_at"].is_null());
}

/// Noise that is taken for speech each time does not keep the agent asking.
#[tokio::test(flavor = "multi_thread")]
async fn a_line_that_cannot_be_made_out_goes_to_the_team() {
    let ai = FakeProvider::new()
        .reply_text("audio")
        .reply_text("")
        .reply_text("audio")
        .reply_text("")
        .reply_text("audio")
        .reply_text("");
    let Some(agent) = AgentCall::new(ai).await else {
        return;
    };
    agent.rig.member().await;
    agent.start().await;
    for round in 0..3 {
        agent.listens(round).await;
        agent.utterance(round, Some(SAID)).await;
    }
    agent.stage("queue").await;
    assert_eq!(agent.events("ai_handed_over").await, 1);
    // The opening and two requests to say it again.
    assert_eq!(agent.lines().await.len(), 3);
    assert_eq!(agent.asked().len(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_model_that_fails_hands_the_caller_to_the_team() {
    let ai = FakeProvider::new()
        .reply_text("audio")
        .reply_status(400, "no");
    let Some(agent) = AgentCall::new(ai).await else {
        return;
    };
    agent.rig.member().await;
    agent.start().await;
    agent.listens(0).await;
    agent.utterance(0, Some(SAID)).await;
    agent.stage("queue").await;
    assert_eq!(agent.events("ai_handed_over").await, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_that_cannot_answer_rings_the_team() {
    let Some(mut agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.rig.member().await;
    // The server's switch is off.
    agent.rig.state.voice_agent = false;
    agent.start().await;
    agent.stage("queue").await;
    assert_eq!(agent.converses().len(), 0);
    assert!(agent.ai.calls().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_disabled_agent_rings_the_team() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.rig.member().await;
    sqlx::query("update desk_voice_agents set enabled = false where id = $1")
        .bind(&agent.agent)
        .execute(&agent.rig.db)
        .await
        .unwrap();
    agent.start().await;
    agent.stage("queue").await;
    assert!(agent.ai.calls().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lost_round_goes_to_a_person_and_a_finished_one_does_not() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.rig.member().await;
    agent.start().await;
    agent.listens(0).await;
    agent.utterance(0, None).await;
    agent.listens(1).await;
    assert_eq!(agent.rig.jobs.named(INBOUND_AGENT_JOB).len(), 2);
    agent.job(INBOUND_AGENT_JOB, 0).await;
    assert_eq!(agent.rig.row(&agent.call).await["flow_stage"], "ai_agent");
    agent.job(INBOUND_AGENT_JOB, 1).await;
    assert_eq!(agent.rig.row(&agent.call).await["flow_stage"], "queue");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_worker_says_the_last_line_again() {
    let Some(agent) = AgentCall::new(FakeProvider::new()).await else {
        return;
    };
    agent.start().await;
    agent.listens(0).await;
    agent
        .event(WorkerEventKind::Left {
            reason: LeftReason::Shutdown,
        })
        .await;
    let ids: Vec<String> = agent
        .converses()
        .into_iter()
        .map(|request| request.command_id)
        .collect();
    assert_eq!(ids, ["agent-0", "agent-0"]);
    assert_eq!(agent.lines().await.len(), 1);
}

/// A caller's number proves nothing, so a ticket's subject stays out.
#[tokio::test(flavor = "multi_thread")]
async fn the_agent_tells_a_tickets_status_and_not_what_it_is_about() {
    let ai = FakeProvider::new()
        .reply_text("audio")
        .reply_text("Hoe staat het met mijn ticket?")
        .reply_tool_call("my_open_tickets", &json!({}))
        .reply_text("Uw ticket is open.");
    let Some(agent) = AgentCall::new(ai).await else {
        return;
    };
    AgentCall::conversation(&agent.rig.db, &agent.contact, "Secret illness").await;
    agent.start().await;
    agent.listens(0).await;
    agent.utterance(0, Some(SAID)).await;
    agent.listens(1).await;
    let asked = agent.asked();
    assert!(asked[1].contains("openedOn"), "{}", asked[1]);
    assert!(!asked[1].contains("Secret illness"));
    assert!(!asked[1].contains("Phone call\\"));
}
