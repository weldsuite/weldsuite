//! What the native WeldMeet apps read, held against the file they generate
//! their client from (`apps/mobile-shared/openapi/weldmeet.yaml`): every
//! operation in it that WeldMeet serves, sent as the file describes it
//! through the router as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). A change to these routes that would
//! break the apps fails here; change the file with it, as
//! `apps/mobile-shared/README.md` ("Changing the contract") says.
//!
//! The file's `listPeople` (the People tab) is WeldCRM's and is checked in
//! `modules/crm/tests/weldmeet_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's rows have ids starting `mt_oc_`, and its two members (and what the
//! routes made for them) are replaced at its start. The video provider is a
//! fake that hands out tokens, the recordings bucket is empty (the routes
//! only mint signed links for the files), and nothing is e-mailed
//! (`sendEmail: false`).

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use axum::Router;
use axum::body::Body;
use http::Request;
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_meet::{Listed, MeetState, MeetWorkflows, RecordingsBucket};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::video_rooms::{
    DynVideoRooms, JoinToken, NewParticipant, RoomParticipant, VideoError,
};
use weldsuite_ports::{BoxFuture, MemoryCache, ObjectInfo, PortError};

const ORG: &str = "org_meet_openapi_contract";
/// The organizer of the test's meetings.
const HOST: &str = "user_meet_openapi_contract";
/// A member who organizes nothing: joins, and is refused the host's controls.
const GUEST: &str = "user_meet_openapi_contract_guest";

/// What an earlier run left: the fixtures, and what the routes made for the
/// test's members (meetings, sessions, chat, the contacts and activities
/// the invitations and ended sessions wrote).
const CLEAN: &str = r"
delete from meeting_messages where meeting_id like 'mt\_oc\_%' or author_id in ('user_meet_openapi_contract', 'user_meet_openapi_contract_guest');
delete from meeting_session_waitlist where meeting_id like 'mt\_oc\_%' or meeting_id in (select id from meetings where organizer_id = 'user_meet_openapi_contract');
delete from crm_transcript_segments where transcription_id like 'mt\_oc\_%';
delete from crm_transcriptions where id like 'mt\_oc\_%';
delete from crm_activities where assigned_to_id = 'user_meet_openapi_contract';
delete from meeting_sessions where meeting_id like 'mt\_oc\_%' or started_by in ('user_meet_openapi_contract', 'user_meet_openapi_contract_guest');
delete from meetings where id like 'mt\_oc\_%' or organizer_id in ('user_meet_openapi_contract', 'user_meet_openapi_contract_guest');
delete from people where email like '%@meet-oc.example.test';
delete from workspace_members where user_id in ('user_meet_openapi_contract', 'user_meet_openapi_contract_guest');
";

/// The fixtures. Every nullable field the apps read gets a value in one row
/// and none in another: a recorded meeting with a transcript and summary, a
/// bare one, a failed recording, a meeting whose host must join first (its
/// session waiting), a locked one, one with people in its waiting room, and
/// one for invited people only that a member once walked in on as a guest.
const FIXTURES: &str = r#"
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('mt_oc_wm_host', 'user_meet_openapi_contract', 'host@meet-oc.example.test', 'Hannah Host', 'ADMIN', 'ACTIVE', 'INTERNAL'),
    ('mt_oc_wm_guest', 'user_meet_openapi_contract_guest', 'guest@meet-oc.example.test', 'Gus Guest', 'MEMBER', 'ACTIVE', 'INTERNAL');

insert into meetings (id, title, description, organizer_id, attendees, meeting_type, status, access_type, waiting_room, allow_recording, allow_screen_share, host_must_join_first, lock_after_start, join_code, active_session_id, scheduled_start, scheduled_end, is_recurring, created_at, updated_at) values
    ('mt_oc_rec', 'Recorded sync', 'Weekly team sync', 'user_meet_openapi_contract',
     '[{"userId":"user_meet_openapi_contract","email":"host@meet-oc.example.test","name":"Hannah Host","avatar":"https://example.test/hannah.png","status":"accepted","role":"organizer","personId":"mt_oc_person"},{"userId":"","email":"ada@meet-oc.example.test","name":"Ada Lovelace","status":"pending","role":"attendee"},{"email":"nobody@meet-oc.example.test","avatar":null,"status":null,"role":null}]',
     'video', 'completed', 'anyone_with_link', true, true, true, false, false, 'wm-oct-rec-aaa', null, now() - interval '2 hours', now() - interval '1 hour', false, now() - interval '3 days', now() - interval '1 day'),
    ('mt_oc_bare', 'Bare meeting', null, 'user_meet_openapi_contract', null, 'audio', 'scheduled', 'invited_only', null, null, null, null, null, null, null, null, null, null, now() - interval '4 days', now() - interval '4 days'),
    ('mt_oc_failed', 'Failed recording', null, 'user_meet_openapi_contract', '[]', 'video', 'completed', 'workspace', false, true, true, false, false, 'wm-oct-fai-bbb', null, null, null, false, now() - interval '5 days', now() - interval '5 days'),
    ('mt_oc_hf', 'Host joins first', null, 'user_meet_openapi_contract', '[]', 'video', 'in_progress', 'workspace', false, true, true, true, false, 'wm-oct-hos-ccc', 'mt_oc_s_hf', null, null, false, now() - interval '6 days', now() - interval '6 days'),
    ('mt_oc_lock', 'Locked meeting', null, 'user_meet_openapi_contract', '[]', 'video', 'in_progress', 'workspace', false, true, true, false, true, 'wm-oct-loc-ddd', 'mt_oc_s_lock', null, null, false, now() - interval '7 days', now() - interval '7 days'),
    ('mt_oc_wait', 'Waiting room', null, 'user_meet_openapi_contract', '[]', 'video', 'in_progress', 'anyone_with_link', true, true, true, false, false, 'wm-oct-wai-eee', 'mt_oc_s_wait', null, null, false, now() - interval '8 days', now() - interval '8 days'),
    ('mt_oc_inv', 'Invited only', null, 'user_meet_openapi_contract',
     '[{"userId":"","email":"Guest@meet-oc.example.test","name":"Gus","status":"accepted","role":"attendee","source":"walk_in"}]',
     'video', 'in_progress', 'invited_only', false, true, true, false, false, 'wm-oct-inv-fff', 'mt_oc_s_inv', null, null, false, now() - interval '9 days', now() - interval '9 days');

insert into meeting_sessions (id, meeting_id, session_type, status, cf_app_id, started_by, started_by_name, participants, started_at, ended_at, duration, max_participants, recording_status, recording_video_key, recording_audio_key, recording_size_bytes, recording_duration_seconds, recording_ready_at, recording_error, summary_status, summary_text, created_at, updated_at) values
    ('mt_oc_s_rec', 'mt_oc_rec', 'video', 'ended', 'room_rec', 'user_meet_openapi_contract', 'Hannah Host',
     '[{"userId":"user_meet_openapi_contract","userName":"Hannah Host","userAvatar":"https://example.test/hannah.png","joinedAt":"2026-01-01T10:00:00.000Z","leftAt":"2026-01-01T11:00:00.000Z"},{"userId":"guest:ada@meet-oc.example.test","userName":null,"joinedAt":null,"leftAt":null}]',
     now() - interval '2 hours', now() - interval '1 hour', 3600, 2, 'ready', 'recordings/mt_oc_s_rec/video.mp4', 'recordings/mt_oc_s_rec/audio.mp3', 1048576, 3540, now() - interval '1 hour', null, 'completed', 'A short summary of the sync.', now() - interval '2 hours', now() - interval '1 hour'),
    ('mt_oc_s_failed', 'mt_oc_failed', 'video', 'ended', null, 'user_meet_openapi_contract', 'Hannah Host', null, null, null, null, 0, 'failed', null, null, null, null, null, 'The encoder gave up', null, null, now() - interval '5 days', now() - interval '5 days'),
    ('mt_oc_s_hf', 'mt_oc_hf', 'video', 'waiting', 'room_hf', 'user_meet_openapi_contract', 'Hannah Host', '[]', null, null, null, 0, null, null, null, null, null, null, null, null, null, now() - interval '1 minute', now() - interval '1 minute'),
    ('mt_oc_s_lock', 'mt_oc_lock', 'video', 'active', 'room_lock', 'user_meet_openapi_contract', 'Hannah Host',
     '[{"userId":"user_meet_oc_other","userName":"Sam Someone","joinedAt":"2026-01-01T10:00:00.000Z"}]',
     now() - interval '1 minute', null, null, 1, null, null, null, null, null, null, null, null, null, now() - interval '1 minute', now() - interval '1 minute'),
    ('mt_oc_s_wait', 'mt_oc_wait', 'video', 'active', 'room_wait', 'user_meet_openapi_contract', 'Hannah Host',
     '[{"userId":"user_meet_oc_other","userName":"Sam Someone","joinedAt":"2026-01-01T10:00:00.000Z"}]',
     now() - interval '1 minute', null, null, 1, null, null, null, null, null, null, null, null, null, now() - interval '1 minute', now() - interval '1 minute'),
    ('mt_oc_s_inv', 'mt_oc_inv', 'video', 'active', 'room_inv', 'user_meet_openapi_contract', 'Hannah Host',
     '[{"userId":"user_meet_oc_other","userName":"Sam Someone","joinedAt":"2026-01-01T10:00:00.000Z"}]',
     now() - interval '1 minute', null, null, 1, null, null, null, null, null, null, null, null, null, now() - interval '1 minute', now() - interval '1 minute');

insert into crm_transcriptions (id, activity_id, status, full_text, provider, language, speaker_count, word_count, created_at, updated_at) values
    ('mt_oc_tr', 'mt_oc_s_rec', 'completed', 'Welcome everyone. Let us start.', 'mistral', 'en', 2, 5, now(), now());
insert into crm_transcript_segments (id, transcription_id, speaker_id, speaker_label, speaker_name, text, start_time, end_time, sequence_number, created_at) values
    ('mt_oc_seg_1', 'mt_oc_tr', 0, 'Speaker 1', 'Hannah Host', 'Welcome everyone.', 0.0, 2.5, 0, now()),
    ('mt_oc_seg_2', 'mt_oc_tr', 1, null, null, 'Let us start.', 2.5, 4.0, 1, now());

insert into meeting_session_waitlist (id, meeting_id, session_id, name, email, status, requested_at, decided_at, decided_by, created_at, updated_at) values
    ('mt_oc_w_p1', 'mt_oc_wait', 'mt_oc_s_wait', 'Pia Pending', 'pia@meet-oc.example.test', 'pending', now() - interval '3 minutes', null, null, now(), now()),
    ('mt_oc_w_p2', 'mt_oc_wait', 'mt_oc_s_wait', 'Paul Pending', 'paul@meet-oc.example.test', 'pending', now() - interval '2 minutes', null, null, now(), now()),
    ('mt_oc_w_p3', 'mt_oc_wait', 'mt_oc_s_wait', 'Pat Pending', 'pat@meet-oc.example.test', 'pending', now() - interval '1 minute', null, null, now(), now()),
    ('mt_oc_w_done', 'mt_oc_wait', null, 'Dora Done', 'dora@meet-oc.example.test', 'admitted', now() - interval '1 hour', now() - interval '50 minutes', 'user_meet_openapi_contract', now(), now());
"#;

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

/// A video provider that hands out rooms and tokens and has nobody connected.
struct FakeRooms {
    next: AtomicU32,
}

impl FakeRooms {
    fn id(&self, prefix: &str) -> String {
        format!("{prefix}_{}", self.next.fetch_add(1, Ordering::Relaxed))
    }
}

impl DynVideoRooms for FakeRooms {
    fn create_room<'a>(&'a self, _title: &'a str) -> BoxFuture<'a, Result<String, VideoError>> {
        let room = self.id("room_contract");
        Box::pin(async move { Ok(room) })
    }

    fn add_participant<'a>(
        &'a self,
        _room_id: &'a str,
        _participant: &'a NewParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        let token = JoinToken {
            participant_id: self.id("participant_contract"),
            token: "livekit-join-token".to_owned(),
        };
        Box::pin(async move { Ok(token) })
    }

    fn remove_participant<'a>(
        &'a self,
        _room_id: &'a str,
        _participant_id: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
    }

    fn list_participants<'a>(
        &'a self,
        _room_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<RoomParticipant>, VideoError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    fn live_participant_count<'a>(
        &'a self,
        _room_id: &'a str,
    ) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async { Ok(0) })
    }

    fn kick_participants<'a>(
        &'a self,
        _room_id: &'a str,
        _participant_ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
    }

    fn kick_all<'a>(&'a self, _room_id: &'a str) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async { Ok(0) })
    }

    fn end_room<'a>(&'a self, _room_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
    }
}

/// A recordings bucket with nothing in it: minting a link only needs it to
/// exist.
struct EmptyBucket;

impl RecordingsBucket for EmptyBucket {
    fn head<'a>(&'a self, _key: &'a str) -> BoxFuture<'a, Result<Option<ObjectInfo>, PortError>> {
        Box::pin(std::future::ready(Ok(None)))
    }

    fn get<'a>(
        &'a self,
        _key: &'a str,
        _range: Option<(u64, u64)>,
    ) -> BoxFuture<'a, Result<Option<Vec<u8>>, PortError>> {
        Box::pin(std::future::ready(Ok(None)))
    }

    fn list<'a>(
        &'a self,
        _prefix: &'a str,
        _cursor: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Listed, PortError>> {
        Box::pin(std::future::ready(Ok(Listed::default())))
    }

    fn delete_many<'a>(&'a self, _keys: &'a [String]) -> BoxFuture<'a, Result<(), PortError>> {
        Box::pin(std::future::ready(Ok(())))
    }
}

fn state(tracker: &TaskTracker) -> MeetState {
    MeetState {
        events: EntityEventPublisher::new(None, tracker.clone()),
        cache: Some(Arc::new(MemoryCache::new())),
        master: None,
        realtime: None,
        video: Some(Arc::new(FakeRooms {
            next: AtomicU32::new(1),
        })),
        http: None,
        outbound: OutboundBindings::default(),
        files: None,
        recordings: Some(Arc::new(EmptyBucket)),
        workflows: MeetWorkflows::default(),
        tenants: None,
        livekit: None,
        ai: None,
        trusted_proxies: 1,
    }
}

/// `/api/meetings`, `/api/meeting-sessions`, `/api/meeting-messages` and
/// `/api/meeting-waitlist` behind the session, tenant and permission layers,
/// for `user` holding `permissions`.
fn app(db: PgPool, tracker: &TaskTracker, user: &'static str, permissions: &[&str]) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let owner = permissions.contains(&"*");
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
        role: if owner { "OWNER" } else { "MEMBER" }.to_owned(),
        is_owner: owner,
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_meet::router(state(tracker), &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_meet_openapi_contract".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_meet_openapi_contract".to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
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
    Some(master_pool(&url, 4).expect("tenant pool"))
}

/// Today (UTC) plus `offset` days at `hour`:00, as the apps send an instant.
fn at(offset: i64, hour: u8) -> String {
    let date = OffsetDateTime::now_utc().date() + Duration::days(offset);
    format!(
        "{:04}-{:02}-{:02}T{hour:02}:00:00.000Z",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

fn id(body: &Value) -> String {
    body["data"]["id"].as_str().expect("an id").to_owned()
}

/// Waits for what the routes started in the background (the other calls the
/// caller leaves when they join a session), so the next step finds it done.
async fn settle(tracker: &TaskTracker) {
    tracker.close();
    tracker.wait().await;
    tracker.reopen();
}

/// The entry of `list` (an array) with `id`.
fn entry<'a>(list: &'a Value, id: &str) -> &'a Value {
    list.as_array()
        .and_then(|rows| rows.iter().find(|row| row["id"] == id))
        .unwrap_or_else(|| panic!("{id} is not in {list}"))
}

/// Every operation of weldmeet.yaml but `listPeople`, with data that gives
/// each nullable field a value and none: meetings scheduled, instant and
/// invited to, their sessions started, joined (also while the host must
/// join first), left and ended, the meeting chat, the waiting room, and a
/// recording with its transcript.
#[tokio::test]
async fn weldmeet_answers_what_the_native_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let tracker = TaskTracker::new();
    let host = app(db.clone(), &tracker, HOST, &["*"]);
    let guest = app(
        db.clone(),
        &tracker,
        GUEST,
        &["meetings:read", "sessions:read", "sessions:create"],
    );
    let admin = app(db, &tracker, GUEST, &["*"]);
    let contract = Contract::load("weldmeet");

    let scheduled = meetings(&contract, &host).await;
    sessions(&contract, &host, &guest, &tracker, &scheduled).await;
    waiting_for_the_host(&contract, &host, &guest).await;
    invited_only(&contract, &host, &guest, &admin).await;
    chat(&contract, &host).await;
    waiting_room(&contract, &host, &guest).await;
    recordings(&contract, &host, &scheduled).await;

    // `listPeople` is WeldCRM's route, checked beside the CRM router.
    contract.finish_only(&OPERATIONS);
}

/// The operations of weldmeet.yaml this file checks.
const OPERATIONS: [&str; 20] = [
    "listMeetings",
    "createMeeting",
    "startInstantMeeting",
    "getMeetingByJoinCode",
    "getMeeting",
    "updateMeeting",
    "cancelMeeting",
    "inviteToMeeting",
    "getMeetingRecording",
    "getMeetingTranscription",
    "getActiveSession",
    "startSession",
    "joinSession",
    "leaveSession",
    "endSession",
    "listMeetingMessages",
    "sendMeetingMessage",
    "listWaitlist",
    "admitWaitlistEntry",
    "denyWaitlistEntry",
];

/// Scheduling, reading, changing, inviting to and cancelling meetings.
/// Returns the id of a meeting nobody has recorded.
#[allow(clippy::too_many_lines)] // one flow, operation by operation
async fn meetings(contract: &Contract, host: &Router) -> String {
    let created = contract
        .success(
            host,
            "createMeeting",
            &[],
            &[],
            Some(&json!({
                "title": "Planning",
                "description": "Next quarter",
                "meetingType": "video",
                "accessType": "workspace",
                "waitingRoom": true,
                "scheduledStart": at(1, 9),
                "scheduledEnd": at(1, 10),
            })),
        )
        .await;
    let planning = id(&created);
    let code = created["data"]["joinCode"]
        .as_str()
        .expect("a join code")
        .to_owned();
    assert!(code.starts_with("wm-"), "{created}");
    let unscheduled = id(&contract
        .success(
            host,
            "createMeeting",
            &[],
            &[],
            Some(&json!({ "title": "Unscheduled" })),
        )
        .await);
    let invalid = contract
        .failure(host, "createMeeting", &[], Some(&json!({ "title": "" })))
        .await;
    assert_eq!(invalid.status, 400);

    let by_code = contract
        .success(
            host,
            "getMeetingByJoinCode",
            &[("code", code.as_str())],
            &[],
            None,
        )
        .await;
    assert_eq!(by_code["data"]["id"], planning.as_str(), "{by_code}");
    let unknown = contract
        .failure(
            host,
            "getMeetingByJoinCode",
            &[("code", "wm-nop-nop-nop")],
            None,
        )
        .await;
    assert_eq!(unknown.status, 404);
    let read = contract
        .success(
            host,
            "getMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            None,
        )
        .await;
    assert_eq!(read["data"]["waitingRoom"], true, "{read}");
    contract
        .success(host, "getMeeting", &[("meetingId", "mt_oc_rec")], &[], None)
        .await;
    contract
        .success(
            host,
            "getMeeting",
            &[("meetingId", "mt_oc_bare")],
            &[],
            None,
        )
        .await;
    let missing = contract
        .failure(host, "getMeeting", &[("meetingId", "mt_oc_missing")], None)
        .await;
    assert_eq!(missing.status, 404);

    contract
        .success(
            host,
            "updateMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            Some(&json!({
                "title": "Planning, moved",
                "description": null,
                "waitingRoom": false,
                "scheduledStart": at(2, 9),
                "scheduledEnd": null,
            })),
        )
        .await;
    let moved = contract
        .success(
            host,
            "getMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            None,
        )
        .await;
    assert_eq!(moved["data"]["title"], "Planning, moved", "{moved}");
    assert_eq!(moved["data"]["waitingRoom"], false, "{moved}");
    assert!(moved["data"]["scheduledEnd"].is_null(), "{moved}");

    // The lists, in every shape the apps ask for.
    let all = contract
        .success(host, "listMeetings", &[], &[("limit", "100")], None)
        .await;
    assert_eq!(
        entry(&all["data"], "mt_oc_rec")["organizer"]["name"],
        "Hannah Host",
        "{all}"
    );
    contract
        .success(
            host,
            "listMeetings",
            &[],
            &[("view", "upcoming"), ("limit", "100")],
            None,
        )
        .await;
    let history = contract
        .success(
            host,
            "listMeetings",
            &[],
            &[
                ("view", "history"),
                ("include", "lastSession"),
                ("search", "Recorded"),
            ],
            None,
        )
        .await;
    assert_eq!(
        entry(&history["data"], "mt_oc_rec")["lastSession"]["id"],
        "mt_oc_s_rec",
        "{history}"
    );
    let invited = contract
        .success(
            host,
            "listMeetings",
            &[],
            &[("personId", "mt_oc_person")],
            None,
        )
        .await;
    entry(&invited["data"], "mt_oc_rec");
    let first = contract
        .success(host, "listMeetings", &[], &[("limit", "1")], None)
        .await;
    assert_eq!(first["pagination"]["hasMore"], true, "{first}");
    let cursor = first["pagination"]["cursor"]
        .as_str()
        .expect("a cursor")
        .to_owned();
    contract
        .success(
            host,
            "listMeetings",
            &[],
            &[("limit", "1"), ("cursor", cursor.as_str())],
            None,
        )
        .await;

    // Inviting: a member by address, and someone outside; asking again adds
    // nobody.
    let invitation = json!({
        "invitees": [
            { "email": "ada@meet-oc.example.test", "name": "Ada Lovelace" },
            { "email": "guest@meet-oc.example.test" },
        ],
        "sendEmail": false,
    });
    let invited = contract
        .success(
            host,
            "inviteToMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            Some(&invitation),
        )
        .await;
    assert_eq!(
        invited["data"]["attendees"].as_array().map(Vec::len),
        Some(3),
        "{invited}"
    );
    contract
        .success(
            host,
            "inviteToMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            Some(&invitation),
        )
        .await;
    let nobody = contract
        .failure(
            host,
            "inviteToMeeting",
            &[("meetingId", planning.as_str())],
            Some(&json!({ "invitees": [] })),
        )
        .await;
    assert_eq!(nobody.status, 400);

    contract
        .success(
            host,
            "cancelMeeting",
            &[("meetingId", planning.as_str())],
            &[],
            None,
        )
        .await;
    let again = contract
        .failure(
            host,
            "cancelMeeting",
            &[("meetingId", planning.as_str())],
            None,
        )
        .await;
    assert_eq!(again.status, 400);
    unscheduled
}

/// Starting a session (waiting, then with the caller inside), joining,
/// leaving and ending it, and an instant meeting.
#[allow(clippy::too_many_lines)] // one flow, operation by operation
async fn sessions(
    contract: &Contract,
    host: &Router,
    guest: &Router,
    tracker: &TaskTracker,
    meeting: &str,
) {
    let none = contract
        .success(
            host,
            "getActiveSession",
            &[],
            &[("meetingId", meeting)],
            None,
        )
        .await;
    assert!(none["data"].is_null(), "{none}");

    // Started without joining: waiting, no token.
    let started = contract
        .success(
            host,
            "startSession",
            &[],
            &[],
            Some(&json!({ "meetingId": meeting })),
        )
        .await;
    assert_eq!(started["data"]["status"], "waiting", "{started}");
    let session = started["data"]["sessionId"]
        .as_str()
        .expect("a session")
        .to_owned();
    let active = contract
        .success(
            host,
            "getActiveSession",
            &[],
            &[("meetingId", meeting)],
            None,
        )
        .await;
    assert_eq!(active["data"]["id"], session.as_str(), "{active}");
    let twice = contract
        .failure(
            host,
            "startSession",
            &[],
            Some(&json!({ "meetingId": meeting })),
        )
        .await;
    assert_eq!(twice.status, 409);

    // The host goes in (the session goes live), then a member.
    let joined = contract
        .success(
            host,
            "joinSession",
            &[("sessionId", session.as_str())],
            &[],
            None,
        )
        .await;
    assert!(joined["data"]["authToken"].is_string(), "{joined}");
    let member = contract
        .success(
            guest,
            "joinSession",
            &[("sessionId", session.as_str())],
            &[],
            None,
        )
        .await;
    assert_eq!(
        member["data"]["participants"].as_array().map(Vec::len),
        Some(2),
        "{member}"
    );
    settle(tracker).await;
    let refused = contract
        .failure(
            guest,
            "endSession",
            &[("sessionId", session.as_str())],
            None,
        )
        .await;
    assert_eq!(refused.status, 403);
    contract
        .success(
            guest,
            "leaveSession",
            &[("sessionId", session.as_str())],
            &[],
            None,
        )
        .await;
    contract
        .success(
            host,
            "endSession",
            &[("sessionId", session.as_str())],
            &[],
            None,
        )
        .await;
    let over = contract
        .success(
            host,
            "getActiveSession",
            &[],
            &[("meetingId", meeting)],
            None,
        )
        .await;
    assert!(over["data"].is_null(), "{over}");
    let ended = contract
        .failure(
            host,
            "joinSession",
            &[("sessionId", session.as_str())],
            None,
        )
        .await;
    assert_eq!(ended.status, 400);

    // Started with the caller inside: the token comes with it, and leaving
    // as the last one ends the session.
    let inline = contract
        .success(
            host,
            "startSession",
            &[],
            &[("join", "true")],
            Some(&json!({ "meetingId": "mt_oc_bare" })),
        )
        .await;
    assert_eq!(inline["data"]["status"], "active", "{inline}");
    assert!(inline["data"]["authToken"].is_string(), "{inline}");
    settle(tracker).await;
    let inline_session = inline["data"]["sessionId"]
        .as_str()
        .expect("a session")
        .to_owned();
    contract
        .success(
            host,
            "leaveSession",
            &[("sessionId", inline_session.as_str())],
            &[],
            None,
        )
        .await;
    let gone = contract
        .failure(
            host,
            "leaveSession",
            &[("sessionId", "mt_oc_s_missing")],
            None,
        )
        .await;
    assert_eq!(gone.status, 404);

    // An instant meeting, with and without a title; each is ended after.
    let titled = contract
        .success(
            host,
            "startInstantMeeting",
            &[],
            &[],
            Some(&json!({ "title": "Quick call", "meetingType": "audio" })),
        )
        .await;
    assert!(titled["data"]["joinCode"].is_string(), "{titled}");
    settle(tracker).await;
    let instant_session = titled["data"]["sessionId"]
        .as_str()
        .expect("a session")
        .to_owned();
    contract
        .success(
            host,
            "endSession",
            &[("sessionId", instant_session.as_str())],
            &[],
            None,
        )
        .await;
    let plain = contract
        .success(host, "startInstantMeeting", &[], &[], Some(&json!({})))
        .await;
    settle(tracker).await;
    let plain_session = plain["data"]["sessionId"]
        .as_str()
        .expect("a session")
        .to_owned();
    contract
        .success(
            host,
            "endSession",
            &[("sessionId", plain_session.as_str())],
            &[],
            None,
        )
        .await;
}

/// A member joining while the host must join first is told to wait (no
/// token) until the host is in; a locked meeting refuses a member who is
/// not invited.
async fn waiting_for_the_host(contract: &Contract, host: &Router, guest: &Router) {
    let early = contract
        .success(
            guest,
            "joinSession",
            &[("sessionId", "mt_oc_s_hf")],
            &[],
            None,
        )
        .await;
    assert_eq!(early["data"]["status"], "waiting", "{early}");
    assert_eq!(early["data"]["reason"], "host_must_join_first", "{early}");
    assert!(early["data"].get("authToken").is_none(), "{early}");
    contract
        .success(
            host,
            "joinSession",
            &[("sessionId", "mt_oc_s_hf")],
            &[],
            None,
        )
        .await;
    let later = contract
        .success(
            guest,
            "joinSession",
            &[("sessionId", "mt_oc_s_hf")],
            &[],
            None,
        )
        .await;
    assert!(later["data"]["authToken"].is_string(), "{later}");
    assert!(later["data"].get("status").is_none(), "{later}");

    let locked = contract
        .failure(guest, "joinSession", &[("sessionId", "mt_oc_s_lock")], None)
        .await;
    assert_eq!(locked.status, 403);
}

/// What a member who organizes nothing reads. Not invited to the invited-only
/// meeting: a 404 for it. Invited (the address is stored with a capital): the
/// whole meeting, in their list too. A meeting any member may join reads
/// without what only its people see, and is in no list of theirs.
async fn reads_as(contract: &Contract, member: &Router, invited: bool) {
    let invited_only = [("meetingId", "mt_oc_inv")];
    if invited {
        let read = contract
            .success(member, "getMeeting", &invited_only, &[], None)
            .await;
        assert_eq!(read["data"]["joinCode"], "wm-oct-inv-fff", "{read}");
    } else {
        let refused = contract
            .failure(member, "getMeeting", &invited_only, None)
            .await;
        assert_eq!(refused.status, 404);
    }
    // The meeting's chat is read by whoever may see the meeting.
    let chat = [("meetingId", "mt_oc_inv")];
    if invited {
        contract
            .success(member, "listMeetingMessages", &[], &chat, None)
            .await;
    } else {
        let response = member
            .clone()
            .oneshot(
                Request::get("/api/meeting-messages?meetingId=mt_oc_inv")
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("answers");
        assert_eq!(response.status(), 404);
    }
    let open = contract
        .success(
            member,
            "getMeeting",
            &[("meetingId", "mt_oc_wait")],
            &[],
            None,
        )
        .await;
    assert_eq!(open["data"]["title"], "Waiting room", "{open}");
    assert!(open["data"]["joinCode"].is_null(), "{open}");
    assert!(open["data"]["attendees"].is_null(), "{open}");

    let list = contract
        .success(member, "listMeetings", &[], &[("limit", "100")], None)
        .await;
    let listed = |id: &str| {
        list["data"]
            .as_array()
            .expect("meetings")
            .iter()
            .any(|meeting| meeting["id"] == id)
    };
    assert_eq!(listed("mt_oc_inv"), invited, "{list}");
    assert!(!listed("mt_oc_wait"), "{list}");
}

/// "Who can join" on invited only: a member who isn't invited can't look the
/// meeting up by its code, join it or start it, whatever their role and though
/// their address is on the list as a walk-in; the organizer can, and so can
/// the member once invited (by an attendee entry without a user id, as a
/// calendar event adds one).
async fn invited_only(contract: &Contract, host: &Router, guest: &Router, admin: &Router) {
    for member in [guest, admin] {
        let looked_up = contract
            .failure(
                member,
                "getMeetingByJoinCode",
                &[("code", "wm-oct-inv-fff")],
                None,
            )
            .await;
        let joined = contract
            .failure(member, "joinSession", &[("sessionId", "mt_oc_s_inv")], None)
            .await;
        let started = contract
            .failure(
                member,
                "startSession",
                &[],
                Some(&json!({ "meetingId": "mt_oc_bare" })),
            )
            .await;
        for refused in [looked_up, joined, started] {
            let body = refused.body.unwrap_or_default();
            assert_eq!(refused.status, 403, "{body}");
            assert_eq!(body["error"]["code"], "INVITE_ONLY", "{body}");
        }
    }
    reads_as(contract, guest, false).await;
    let organizer = contract
        .success(
            host,
            "joinSession",
            &[("sessionId", "mt_oc_s_inv")],
            &[],
            None,
        )
        .await;
    assert!(organizer["data"]["authToken"].is_string(), "{organizer}");

    contract
        .success(
            host,
            "inviteToMeeting",
            &[("meetingId", "mt_oc_inv")],
            &[],
            Some(&json!({
                "invitees": [{ "email": "guest@meet-oc.example.test" }],
                "sendEmail": false,
            })),
        )
        .await;
    let found = contract
        .success(
            guest,
            "getMeetingByJoinCode",
            &[("code", "wm-oct-inv-fff")],
            &[],
            None,
        )
        .await;
    assert_eq!(found["data"]["attendees"][0]["userId"], "", "{found}");
    reads_as(contract, guest, true).await;
    let invited = contract
        .success(
            guest,
            "joinSession",
            &[("sessionId", "mt_oc_s_inv")],
            &[],
            None,
        )
        .await;
    assert!(invited["data"]["authToken"].is_string(), "{invited}");
}

/// Writing in a meeting's chat and paging back through it.
async fn chat(contract: &Contract, host: &Router) {
    for content in ["Hello", "Is the recording on?", "Thanks all"] {
        let sent = contract
            .success(
                host,
                "sendMeetingMessage",
                &[],
                &[],
                Some(&json!({ "meetingId": "mt_oc_rec", "content": content })),
            )
            .await;
        assert_eq!(sent["data"]["authorName"], "Hannah Host", "{sent}");
    }
    let empty = contract
        .failure(
            host,
            "sendMeetingMessage",
            &[],
            Some(&json!({ "meetingId": "mt_oc_rec", "content": "" })),
        )
        .await;
    assert_eq!(empty.status, 400);
    let nowhere = contract
        .failure(
            host,
            "sendMeetingMessage",
            &[],
            Some(&json!({ "meetingId": "mt_oc_missing", "content": "Anyone?" })),
        )
        .await;
    assert_eq!(nowhere.status, 404);

    let newest = contract
        .success(
            host,
            "listMeetingMessages",
            &[],
            &[("meetingId", "mt_oc_rec"), ("limit", "2")],
            None,
        )
        .await;
    assert_eq!(newest["data"]["hasMore"], true, "{newest}");
    assert_eq!(
        newest["data"]["messages"][0]["content"], "Thanks all",
        "{newest}"
    );
    let before = newest["data"]["nextCursor"]
        .as_str()
        .expect("a cursor")
        .to_owned();
    let older = contract
        .success(
            host,
            "listMeetingMessages",
            &[],
            &[("meetingId", "mt_oc_rec"), ("before", before.as_str())],
            None,
        )
        .await;
    assert_eq!(older["data"]["hasMore"], false, "{older}");
    assert!(older["data"]["nextCursor"].is_null(), "{older}");
    contract
        .success(
            host,
            "listMeetingMessages",
            &[],
            &[("meetingId", "mt_oc_bare")],
            None,
        )
        .await;
}

/// Who waits to be let in, and the organizer letting them in or out.
async fn waiting_room(contract: &Contract, host: &Router, guest: &Router) {
    let all = contract.success(host, "listWaitlist", &[], &[], None).await;
    assert!(
        entry(&all["data"], "mt_oc_w_done")["sessionId"].is_null(),
        "{all}"
    );
    let pending = contract
        .success(
            host,
            "listWaitlist",
            &[],
            &[
                ("sessionId", "mt_oc_s_wait"),
                ("status", "pending"),
                ("limit", "10"),
            ],
            None,
        )
        .await;
    assert_eq!(
        pending["data"].as_array().map(Vec::len),
        Some(3),
        "{pending}"
    );

    let admitted = contract
        .success(
            host,
            "admitWaitlistEntry",
            &[("entryId", "mt_oc_w_p1")],
            &[],
            None,
        )
        .await;
    assert_eq!(admitted["data"]["status"], "admitted", "{admitted}");
    let denied = contract
        .success(
            host,
            "denyWaitlistEntry",
            &[("entryId", "mt_oc_w_p2")],
            &[],
            None,
        )
        .await;
    assert_eq!(denied["data"]["status"], "denied", "{denied}");
    let decided = contract
        .failure(
            host,
            "admitWaitlistEntry",
            &[("entryId", "mt_oc_w_p1")],
            None,
        )
        .await;
    assert_eq!(decided.status, 400);
    let not_theirs = contract
        .failure(
            guest,
            "denyWaitlistEntry",
            &[("entryId", "mt_oc_w_p3")],
            None,
        )
        .await;
    assert_eq!(not_theirs.status, 403);
    let unknown = contract
        .failure(
            host,
            "admitWaitlistEntry",
            &[("entryId", "mt_oc_w_missing")],
            None,
        )
        .await;
    assert_eq!(unknown.status, 404);
}

/// A recording that is ready (signed links, summary, transcript), one that
/// failed, and a meeting nobody recorded.
async fn recordings(contract: &Contract, host: &Router, unrecorded: &str) {
    let ready = contract
        .success(
            host,
            "getMeetingRecording",
            &[("meetingId", "mt_oc_rec")],
            &[],
            None,
        )
        .await;
    assert_eq!(ready["data"]["status"], "ready", "{ready}");
    assert!(ready["data"]["url"].is_string(), "{ready}");
    assert!(ready["data"]["audioUrl"].is_string(), "{ready}");
    let failed = contract
        .success(
            host,
            "getMeetingRecording",
            &[("meetingId", "mt_oc_failed")],
            &[],
            None,
        )
        .await;
    assert_eq!(failed["data"]["status"], "failed", "{failed}");
    assert!(failed["data"]["url"].is_null(), "{failed}");
    let none = contract
        .success(
            host,
            "getMeetingRecording",
            &[("meetingId", unrecorded)],
            &[],
            None,
        )
        .await;
    assert!(none["data"].is_null(), "{none}");

    let transcript = contract
        .success(
            host,
            "getMeetingTranscription",
            &[("meetingId", "mt_oc_rec")],
            &[],
            None,
        )
        .await;
    assert_eq!(
        transcript["data"]["segments"].as_array().map(Vec::len),
        Some(2),
        "{transcript}"
    );
    assert_eq!(
        transcript["data"]["summary"], "A short summary of the sync.",
        "{transcript}"
    );
    let missing = contract
        .failure(
            host,
            "getMeetingTranscription",
            &[("meetingId", "mt_oc_failed")],
            None,
        )
        .await;
    assert_eq!(missing.status, 404);
}
