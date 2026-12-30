//! The route of an inbound call on a carrier number (ADR CALL-011, TASK-400):
//! the greeting or menu, the queue and its ring rounds, answering, voicemail,
//! forwarding. The server decides, the call worker plays the audio and reads
//! the keypresses (`weldsuite_ports::call_worker`).
//!
//! `livekit_inbound` creates the call row, the desk conversation and the
//! room metadata and then calls [`start`], once per call, from the first SIP
//! participant's `participant_joined` (a redelivery after a failed start runs
//! it again, so every step is idempotent). The call keeps its place in
//! `voip_calls.flow_stage`, `flow_round` and `flow_deadline_at`, so a
//! restarted worker or server picks it up again:
//!
//! ```text
//! (none) -> menu -> routing -> ...            a keypad menu, the choice
//!        -> queue                              greeting, hold audio, rounds
//!        -> ringing_member                     a number with an assignee
//!        -> voicemail_prompt -> voicemail      prompt, beep, recording
//!        -> forward                            a second SIP leg out
//!        -> ai_agent -> routing -> ...         an AI agent, then a person
//! queue | ringing_member -> answering -> connected    a member claimed it
//! answering -> queue                           the browser never joined
//! any -> done                                  the call ended
//! ```
//!
//! The worker joining the room is what answers the carrier's INVITE, so the
//! first thing every route does is place the worker ([`Live::ensure_placed`]).
//! Which replica holds a room is kept in the cache next to the room's call;
//! a command that finds the room gone re-places it through the Service.
//!
//! Timers are durable one-shot jobs (`inbound_jobs`), keyed per (call,
//! round), that re-read the call and do nothing unless it is still in the
//! state they were armed for. No tenant is opened except for a call's own
//! event.

use std::time::{Duration, SystemTime};

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_core_domain::meters::MeterContext;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_ports::call_rooms::{
    CallMedia, CallParticipant, CallRecording, ParticipantRecording, SipDial,
};
use weldsuite_ports::call_worker::{
    AudioSource, ConverseRequest, DynCallWorker, GatherReason, GatherRequest, JoinRequest,
    LeftReason, PlayRequest, Tone, VideoError,
};
use weldsuite_schema::tenant::{desk_phone_call_legs as legs, voip_calls, voip_phone_numbers};

use crate::call_audio::worker_audio_url;
use crate::call_recordings;
use crate::call_rooms::{forward_identity, worker_identity};
use crate::credits::{self, Rate};
use crate::crm;
use crate::desk_phone_inbound::{Route, pick_choice};
use crate::desk_phone_legs::{record_answer, unclaim_call};
use crate::desk_phone_messages::post_phone_message;
use crate::desk_phone_options::{self, MenuChoice, RouteOptions};
use crate::desk_phone_realtime::{publish_queue_change, send_inbox_event};
use crate::desk_phone_ring::{
    Call, StaffedAgent, end_leg, end_ringing_legs, media_agents, notify_phone_ended, ring_agents,
    ring_member, ring_waiting_calls,
};
use crate::inbound_jobs;
use crate::livekit_calls::{self, MAX_DURATION_SECS, RINGING_TIMEOUT_SECS};
use crate::{CallState, PublicCtx};

/// The stages of `voip_calls.flow_stage` (module docs).
pub(crate) const STAGE_MENU: &str = "menu";
pub(crate) const STAGE_ROUTING: &str = "routing";
/// An AI agent speaks with the caller (`inbound_agent`).
pub(crate) const STAGE_AI_AGENT: &str = "ai_agent";
pub(crate) const STAGE_QUEUE: &str = "queue";
pub(crate) const STAGE_RINGING_MEMBER: &str = "ringing_member";
pub(crate) const STAGE_VOICEMAIL_PROMPT: &str = "voicemail_prompt";
pub(crate) const STAGE_VOICEMAIL: &str = "voicemail";
pub(crate) const STAGE_FORWARD: &str = "forward";
pub(crate) const STAGE_ANSWERING: &str = "answering";
pub(crate) const STAGE_CONNECTED: &str = "connected";
pub(crate) const STAGE_DONE: &str = "done";

/// The ids of the worker commands, so an event says which one ended.
const CMD_GREETING: &str = "greeting";
const CMD_HOLD: &str = "hold";
const CMD_MENU: &str = "menu";
const CMD_VM_PROMPT: &str = "vm-prompt";
const CMD_VM_BEEP: &str = "vm-beep";

/// The longest a voicemail runs (as Telnyx's `max_length`).
pub(crate) const VOICEMAIL_MAX_SECONDS: u64 = 180;

/// How long a member who answered has to get into the room.
pub(crate) const JOIN_DEADLINE_SECONDS: u64 = 20;

/// The menu's gather: silence allowed after the prompt, and how often the
/// prompt is played (as Telnyx's).
const MENU_TIMEOUT_MS: u32 = 8000;
const MENU_TRIES: u32 = 2;

/// How often the worker's departure is answered with a new placement before
/// it is given up on (a join that never works must not spin).
const REPLAY_LIMIT: i64 = 5;
const REPLAY_WINDOW_SECONDS: u64 = 600;

/// How long the cache keeps which replica holds a room, and the caller's
/// identity in it.
pub(crate) const ROOM_STATE_TTL_SECONDS: u64 = 6 * 60 * 60;

/// What the flow needs of a call that was just created.
pub(crate) struct FlowCtx<'a> {
    pub(crate) state: &'a CallState,
    pub(crate) ctx: &'a PublicCtx,
    /// The media server, with the inbound trunk and rule ids.
    pub(crate) media: &'a CallMedia,
    /// The registry's reference of the workspace (its Clerk org id, or its
    /// own id): what the phone flows and realtime key on.
    pub(crate) workspace_ref: &'a str,
    /// `workspaces.id`, as the room metadata carries it.
    pub(crate) workspace_id: &'a str,
    /// The workspace's tenant database.
    pub(crate) db: &'a PgPool,
    #[allow(dead_code, reason = "carried for the flow's later steps")]
    pub(crate) master: &'a PgPool,
    /// The dialled number's `voip_phone_numbers.id`.
    #[allow(dead_code, reason = "carried for the flow's later steps")]
    pub(crate) number_id: &'a str,
    /// The member the number is assigned to, if any.
    pub(crate) assigned_user_id: Option<&'a str>,
    /// The call's WeldDesk phone conversation.
    #[allow(dead_code, reason = "the call row carries it as well")]
    pub(crate) conversation_id: &'a str,
    #[allow(dead_code, reason = "carried for the flow's later steps")]
    pub(crate) caller: &'a crm::Caller,
    /// The room the dispatch rule made for the call (`in-…`).
    #[allow(dead_code, reason = "the call row carries it as well")]
    pub(crate) room: &'a str,
}

/// An inbound call and what any step of its flow needs, whichever entry
/// point found it: the call worker's event, a job, the member's answer.
pub(crate) struct Live<'a> {
    pub(crate) state: &'a CallState,
    pub(crate) ctx: &'a PublicCtx,
    pub(crate) media: &'a CallMedia,
    /// `workspaces.id`.
    pub(crate) workspace_id: String,
    /// The registry's reference of the workspace: what realtime keys on.
    pub(crate) workspace_ref: String,
    pub(crate) db: PgPool,
    pub(crate) call: voip_calls::Model,
    /// The call's room (`in-…`).
    pub(crate) room: String,
}

/// The phone flows' handle on `live`: binds `telnyx` and `$phone`.
macro_rules! phone {
    ($live:expr, $phone:ident) => {
        let telnyx = $live.ctx.telnyx($live.state);
        let $phone = $live
            .ctx
            .phone($live.state, &telnyx, &$live.db, &$live.workspace_ref);
    };
}

pub(crate) use phone;

/// A duration setting stored as a number of seconds (at least one).
fn seconds_of(value: &Value, default: u64) -> u64 {
    value
        .as_f64()
        .filter(|seconds| seconds.is_finite() && *seconds >= 1.0)
        .map_or(default, |seconds| {
            // A stored number of seconds is small and positive.
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let whole = seconds as u64;
            whole
        })
}

/// A worker command failed because the room is not on that replica (or the
/// replica is gone): it is placed again.
fn lost(error: &VideoError) -> bool {
    error.status.is_none() || error.status == Some(404)
}

/// A key of the cache: which replica holds a room.
fn worker_url_key(room: &str) -> String {
    format!("call-worker-room:{room}")
}

/// A key of the cache: the identity the caller has in a room.
pub(crate) fn caller_identity_key(room: &str) -> String {
    format!("call-inbound-caller:{room}")
}

/// What a command to the worker is.
pub(crate) enum Command<'c> {
    Play(&'c PlayRequest),
    Gather(&'c GatherRequest),
    Converse(&'c ConverseRequest),
    Stop,
}

impl<'a> Live<'a> {
    /// The call `call` that `livekit_inbound` just made.
    pub(crate) fn from_start(flow: &FlowCtx<'a>, call: &voip_calls::Model) -> Self {
        Self {
            state: flow.state,
            ctx: flow.ctx,
            media: flow.media,
            workspace_id: flow.workspace_id.to_owned(),
            workspace_ref: flow.workspace_ref.to_owned(),
            db: flow.db.clone(),
            call: call.clone(),
            room: flow.room.to_owned(),
        }
    }

    /// The inbound call `call_id` of `workspace` (its id or its registry
    /// reference), opened on its own tenant database. `None` when the call
    /// is gone or not an inbound call on the media server.
    pub(crate) async fn open(
        state: &'a CallState,
        ctx: &'a PublicCtx,
        workspace: &str,
        call_id: &str,
    ) -> Result<Option<Live<'a>>, String> {
        let Some(media) = state.media.as_ref() else {
            return Ok(None);
        };
        let (workspace_id, workspace_ref) = match ctx.master(state) {
            Some(master) => {
                let Some(id) = credits::resolve_workspace(&master, workspace)
                    .await
                    .map_err(|error| error.to_string())?
                else {
                    return Ok(None);
                };
                let reference = crate::registry::reference_of(&master, &id)
                    .await
                    .map_err(|error| error.to_string())?
                    .unwrap_or_else(|| workspace.to_owned());
                (id, reference)
            }
            None => (workspace.to_owned(), workspace.to_owned()),
        };
        let db = ctx.tenant(state, workspace).await?;
        Self::with_db(state, ctx, media, workspace_id, workspace_ref, db, call_id).await
    }

    /// [`Live::open`] for a caller who is already on the workspace's tenant
    /// database (a member's own request).
    pub(crate) async fn with_db(
        state: &'a CallState,
        ctx: &'a PublicCtx,
        media: &'a CallMedia,
        workspace_id: String,
        workspace_ref: String,
        db: PgPool,
        call_id: &str,
    ) -> Result<Option<Live<'a>>, String> {
        let call = voip_calls::Entity::find()
            .filter(voip_calls::Column::Id.eq(call_id))
            .filter(voip_calls::Column::Provider.eq(livekit_calls::PROVIDER))
            .filter(voip_calls::Column::Direction.eq("inbound"))
            .filter(voip_calls::Column::RoomName.is_not_null())
            .one(&orm(&db))
            .await
            .map_err(|error| error.to_string())?;
        Ok(call.map(|call| {
            let room = call.room_name.clone().unwrap_or_default();
            Self {
                state,
                ctx,
                media,
                workspace_id,
                workspace_ref,
                db,
                call,
                room,
            }
        }))
    }

    /// The call row as it is now.
    pub(crate) async fn fresh(&self) -> Result<Option<voip_calls::Model>, String> {
        voip_calls::Entity::find_by_id(&self.call.id)
            .one(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())
    }

    /// This live call again, from the database.
    async fn reload(mut self) -> Result<Option<Self>, String> {
        Ok(self.fresh().await?.map(|call| {
            self.call = call;
            self
        }))
    }

    pub(crate) fn stage(&self) -> Option<&str> {
        self.call.flow_stage.as_deref()
    }

    /// Whether nobody has the call yet and it has not ended.
    fn unclaimed(&self) -> bool {
        self.call.ended_at.is_none() && self.call.agent_answered_at.is_none()
    }

    /// An entity event of the call, from the system.
    pub(crate) fn publish(&self, data: &Value) {
        let context = EventContext::new(&self.workspace_id, "system", EventSource::System);
        publish_entity_event(
            &self.state.events,
            &context,
            CALL_UPDATED,
            &self.call.id,
            data,
        );
    }

    /// Update this call's row; the caller adds the columns and conditions.
    pub(crate) fn update(&self) -> sea_orm::UpdateMany<voip_calls::Entity> {
        voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&self.call.id))
    }

    /// Move the call from one of the stages `from` (`""` is none yet) to
    /// `to`, with the deadline of its next timer. `true` when this call
    /// moved it: a second delivery of the event that moves it finds it
    /// moved. A call somebody answered or that ended does not move.
    pub(crate) async fn move_stage(
        &self,
        from: &[&str],
        to: &str,
        deadline: Option<PrimitiveDateTime>,
    ) -> Result<bool, String> {
        let mut was = Condition::any();
        for stage in from {
            was = if stage.is_empty() {
                was.add(voip_calls::Column::FlowStage.is_null())
            } else {
                was.add(voip_calls::Column::FlowStage.eq(*stage))
            };
        }
        let moved = self
            .update()
            .col_expr(voip_calls::Column::FlowStage, Expr::value(to))
            .col_expr(voip_calls::Column::FlowDeadlineAt, Expr::value(deadline))
            .filter(voip_calls::Column::EndedAt.is_null())
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .filter(was)
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        Ok(moved.rows_affected > 0)
    }

    // ── The worker ───────────────────────────────────────────────────────────

    fn worker(&self) -> Result<&std::sync::Arc<dyn DynCallWorker>, String> {
        self.state
            .worker
            .as_ref()
            .ok_or_else(|| "no call worker is configured".to_owned())
    }

    /// The replica that holds this call's room, as the cache remembers it.
    pub(crate) async fn remembered_worker(&self) -> Option<String> {
        let cache = self.state.cache.as_ref()?;
        match cache.get_boxed(&worker_url_key(&self.room)).await {
            Ok(url) => url.filter(|url| !url.is_empty()),
            Err(error) => {
                tracing::warn!(%error, room = self.room, "[call-inbound] reading the worker's address failed");
                None
            }
        }
    }

    /// Remember that the replica at `url` holds this call's room.
    pub(crate) async fn remember_worker(&self, url: &str) {
        if let Some(cache) = &self.state.cache
            && let Err(error) = cache
                .put_boxed(
                    &worker_url_key(&self.room),
                    url,
                    Some(Duration::from_secs(ROOM_STATE_TTL_SECONDS)),
                )
                .await
        {
            tracing::warn!(%error, room = self.room, "[call-inbound] remembering the worker's address failed");
        }
    }

    /// Have a worker join the room (any replica, through the Service); the
    /// join is what answers the carrier's INVITE. Idempotent: a worker that
    /// is in the room says so. The replica is kept for the room's commands.
    ///
    /// The worker is not hidden: `LiveKit` SIP picks the call up when it
    /// subscribes to somebody's audio, and it is never told of a hidden
    /// participant's. The members' browsers play the caller only.
    pub(crate) async fn place(&self) -> Result<String, String> {
        let worker = self.worker()?;
        let participant = CallParticipant {
            identity: worker_identity(&self.call.id),
            name: "Call worker".to_owned(),
            publishes_data: false,
        };
        let token = self
            .media
            .rooms
            .join_token(&self.room, &participant)
            .await
            .map_err(|error| error.to_string())?;
        let request = JoinRequest {
            url: self.media.client_url.clone(),
            token: token.token,
            call_id: self.call.id.clone(),
            workspace_id: self.workspace_id.clone(),
        };
        let answer = worker
            .join(&self.room, &request)
            .await
            .map_err(|error| error.to_string())?;
        let url = answer
            .worker_url
            .filter(|url| !url.is_empty())
            .ok_or("the call worker did not say where it is")?;
        self.remember_worker(&url).await;
        Ok(url)
    }

    /// The worker is in the room: the replica the cache knows, else a new
    /// placement.
    pub(crate) async fn ensure_placed(&self) -> Result<String, String> {
        match self.remembered_worker().await {
            Some(url) => Ok(url),
            None => self.place().await,
        }
    }

    /// Send a command to the room's replica. A room that is not there any
    /// more (the replica restarted or shut down) is placed again, once, and
    /// the command sent to the new replica: a `play` or a `gather` is the
    /// stage's audio. A `stop` or a `leave` of a room that is gone has
    /// nothing to do.
    pub(crate) async fn send(&self, command: Command<'_>) -> Result<(), String> {
        let worker = self.worker()?;
        let mut url = self.ensure_placed().await?;
        let mut placed_again = false;
        loop {
            let sent = match &command {
                Command::Play(request) => worker.play(&url, &self.room, request).await,
                Command::Gather(request) => worker.gather(&url, &self.room, request).await,
                Command::Converse(request) => worker.converse(&url, &self.room, request).await,
                Command::Stop => worker.stop(&url, &self.room).await,
            };
            let Err(error) = sent else {
                return Ok(());
            };
            if !lost(&error) {
                return Err(error.to_string());
            }
            if matches!(command, Command::Stop) {
                tracing::info!(%error, room = self.room, "[call-inbound] the worker is not in the room; nothing to stop");
                return Ok(());
            }
            if placed_again {
                return Err(error.to_string());
            }
            tracing::warn!(%error, room = self.room, "[call-inbound] the worker lost the room, placing it again");
            url = self.place().await?;
            placed_again = true;
        }
    }

    /// The ringback tone, looping: what a waiting caller hears.
    async fn hold(&self) -> Result<(), String> {
        self.send(Command::Play(&PlayRequest {
            command_id: CMD_HOLD.to_owned(),
            source: AudioSource::Tone {
                name: Tone::Ringback,
            },
            looped: true,
            interrupt_on_digit: false,
        }))
        .await
    }

    /// A recorded clip the worker can fetch; `None` without the server's
    /// own address.
    fn clip(&self, key: &str) -> Option<AudioSource> {
        let source = worker_audio_url(self.state, key).map(|url| AudioSource::Audio { url });
        if source.is_none() {
            tracing::warn!(
                call = self.call.id,
                "[call-inbound] no CALL_SERVER_URL, a recorded clip is skipped"
            );
        }
        source
    }

    /// Play a source once under `command_id`; its end is an event.
    pub(crate) async fn play_once(
        &self,
        command_id: &str,
        source: AudioSource,
    ) -> Result<(), String> {
        self.send(Command::Play(&PlayRequest {
            command_id: command_id.to_owned(),
            source,
            looped: false,
            interrupt_on_digit: false,
        }))
        .await
    }

    /// Hang the caller up: closing the room drops the SIP leg, whose leaving
    /// ends the call.
    pub(crate) async fn hangup(&self) {
        if let Err(error) = self.media.rooms.delete_room(&self.room).await {
            tracing::warn!(%error, room = self.room, "[call-inbound] closing the call's room failed");
        }
    }

    // ── Timers ───────────────────────────────────────────────────────────────

    /// The timer jobs are durable and keyed; without a job runner (none in
    /// the binary) a call would wait for its caller to give up.
    pub(crate) async fn arm(&self, request: Result<weldsuite_ports::JobRequest, String>) {
        let Some(jobs) = &self.state.jobs else {
            tracing::error!(
                call = self.call.id,
                "[call-inbound] no job runner: the call's timers are not armed"
            );
            return;
        };
        match request {
            Ok(request) => {
                if let Err(error) = jobs.start_boxed(request).await {
                    tracing::error!(%error, call = self.call.id, "[call-inbound] arming a timer failed");
                }
            }
            Err(error) => {
                tracing::error!(%error, call = self.call.id, "[call-inbound] a timer's request is not valid");
            }
        }
    }

    async fn arm_round(&self, round: i32, after: Duration) {
        self.arm(inbound_jobs::round_request(
            &self.workspace_id,
            &self.call.id,
            round,
            SystemTime::now() + after,
        ))
        .await;
    }

    // ── The route ────────────────────────────────────────────────────────────

    /// Run the number's route (or, without one, ring its assignee).
    pub(crate) async fn run(
        &self,
        route: Option<&Route>,
        assigned: Option<&str>,
    ) -> Result<(), String> {
        // A start that was delivered again after the call moved on.
        if matches!(
            self.stage(),
            Some(STAGE_ANSWERING | STAGE_CONNECTED | STAGE_VOICEMAIL | STAGE_FORWARD | STAGE_DONE)
        ) || self.call.ended_at.is_some()
        {
            return Ok(());
        }
        let Some(route) = route else {
            let options = desk_phone_options::resolve(None);
            return match assigned {
                Some(user) => self.start_member(user, &options).await,
                None => self.hangup_without_route().await,
            };
        };
        let options = desk_phone_options::resolve(route.options.as_ref());
        match route.action.as_str() {
            "agents" => {
                self.start_agents(&options, options.department_id.as_deref())
                    .await
            }
            "menu" if options.menu.is_some() => self.start_menu(&options).await,
            "voicemail" => self.start_voicemail(&options).await,
            "forward" => match route.forward_to_e164.as_deref().filter(|to| !to.is_empty()) {
                Some(to) => self.start_forward(to).await,
                None => self.hangup_without_route().await,
            },
            "ai_agent" => {
                self.start_ai_agent(route.voice_agent_id.as_deref(), &options)
                    .await
            }
            _ => self.hangup_without_route().await,
        }
    }

    async fn hangup_without_route(&self) -> Result<(), String> {
        phone!(self, phone);
        post_phone_message(
            &phone,
            self.call.desk_conversation_id.as_deref(),
            "Call ended (no inbound route configured)".to_owned(),
            json!({ "event": "call_hangup_no_route", "callId": self.call.id }),
        )
        .await;
        self.hangup().await;
        Ok(())
    }

    // ── Agents ───────────────────────────────────────────────────────────────

    /// Ring the team: the caller hears the greeting and then the ringback
    /// while the members' browsers ring, round after round until the
    /// queue's limit.
    pub(crate) async fn start_agents(
        &self,
        options: &RouteOptions,
        department_id: Option<&str>,
    ) -> Result<(), String> {
        self.ensure_placed().await?;
        let call = self.enter_queue(STAGE_QUEUE, department_id).await?;
        let Some(call) = call else {
            return Ok(());
        };
        // Nobody staffed: waiting would be pointless.
        if media_agents(&self.db, department_id).await?.is_empty() {
            return self.unanswered("nobody_staffed").await;
        }
        match options
            .greeting_audio
            .as_deref()
            .and_then(|key| self.clip(key))
        {
            Some(greeting) => self.play_once(CMD_GREETING, greeting).await?,
            None => self.hold().await?,
        }
        phone!(self, phone);
        publish_queue_change(&phone).await;
        let round = call.flow_round.unwrap_or(0);
        ring_agents(
            &phone,
            &Call::from_model(call.clone()),
            &options.ring_seconds,
            &[],
        )
        .await?;
        let after = Self::next_round_in(&call, options);
        self.arm_round(round, after).await;
        Ok(())
    }

    /// A number without a route rings the member it is assigned to, then
    /// goes to voicemail.
    pub(crate) async fn start_member(
        &self,
        user_id: &str,
        options: &RouteOptions,
    ) -> Result<(), String> {
        self.ensure_placed().await?;
        let Some(call) = self.enter_queue(STAGE_RINGING_MEMBER, None).await? else {
            return Ok(());
        };
        self.hold().await?;
        phone!(self, phone);
        publish_queue_change(&phone).await;
        let agent = StaffedAgent {
            user_id: user_id.to_owned(),
            sip_username: String::new(),
        };
        ring_member(
            &phone,
            &Call::from_model(call.clone()),
            &agent,
            &options.ring_seconds,
        )
        .await?;
        let round = call.flow_round.unwrap_or(0);
        self.arm_round(
            round,
            Duration::from_secs(seconds_of(&options.ring_seconds, 25)),
        )
        .await;
        Ok(())
    }

    /// The call enters the queue, once: it waits for a member from now (its
    /// queue time starts), in `stage`, round 0. A call already queued keeps
    /// its time and round. `None` when the call is no longer waiting.
    async fn enter_queue(
        &self,
        stage: &str,
        department_id: Option<&str>,
    ) -> Result<Option<voip_calls::Model>, String> {
        let now = utc_now();
        self.update()
            .col_expr(voip_calls::Column::QueueEnteredAt, Expr::value(now))
            .col_expr(voip_calls::Column::DepartmentId, Expr::value(department_id))
            .col_expr(voip_calls::Column::FlowStage, Expr::value(stage))
            .col_expr(voip_calls::Column::FlowRound, Expr::value(0))
            .filter(voip_calls::Column::QueueEnteredAt.is_null())
            .filter(voip_calls::Column::EndedAt.is_null())
            .filter(voip_calls::Column::Outcome.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        let call = self.fresh().await?;
        Ok(call.filter(|call| {
            call.ended_at.is_none() && call.agent_answered_at.is_none() && call.outcome.is_none()
        }))
    }

    /// How long until the round that just started is over: the ring time,
    /// or what is left of the queue's limit when that is sooner. Stored as
    /// the deadline the timer is armed for.
    fn next_round_in(call: &voip_calls::Model, options: &RouteOptions) -> Duration {
        let ring = Duration::from_secs(seconds_of(&options.ring_seconds, 25));
        let Some(entered) = call.queue_entered_at else {
            return ring;
        };
        let limit = entered
            + time::Duration::seconds(
                i64::try_from(seconds_of(&options.max_wait_seconds, 300)).unwrap_or(300),
            );
        let left = (limit - utc_now()).whole_seconds().max(0);
        ring.min(Duration::from_secs(u64::try_from(left).unwrap_or(0)))
    }

    /// The timer of ring round `round` fired. A call that moved on (a member
    /// took it, it ended, it is on another round) has nothing to do.
    pub(crate) async fn round_due(self, round: i32) -> Result<(), String> {
        let Some(live) = self.reload().await? else {
            return Ok(());
        };
        let call = &live.call;
        if !live.unclaimed()
            || call.outcome.is_some()
            || call.flow_round != Some(round)
            || !matches!(live.stage(), Some(STAGE_QUEUE | STAGE_RINGING_MEMBER))
        {
            return Ok(());
        }
        phone!(live, phone);
        // The round is over: its members' browsers stop ringing.
        let ended = end_ringing_legs(&phone, &call.id, None).await?;
        notify_phone_ended(&phone, &call.id, &ended, "timeout").await;
        let options = desk_phone_options::for_number(&live.db, &call.to_number)
            .await
            .map_err(|error| error.to_string())?;
        let limit_passed = call.queue_entered_at.is_none_or(|entered| {
            let wait = i64::try_from(seconds_of(&options.max_wait_seconds, 300)).unwrap_or(300);
            utc_now() >= entered + time::Duration::seconds(wait)
        });
        if live.stage() == Some(STAGE_RINGING_MEMBER) || limit_passed {
            let reason = if limit_passed {
                "queue_timeout"
            } else {
                "no_answer"
            };
            if !ended.is_empty() {
                publish_queue_change(&phone).await;
            }
            return live.unanswered(reason).await;
        }
        // The next round, once.
        let next = round + 1;
        let moved = live
            .update()
            .col_expr(voip_calls::Column::FlowRound, Expr::value(next))
            .filter(voip_calls::Column::FlowRound.eq(round))
            .filter(voip_calls::Column::EndedAt.is_null())
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .filter(voip_calls::Column::Outcome.is_null())
            .exec(&orm(&live.db))
            .await
            .map_err(|error| error.to_string())?;
        if moved.rows_affected == 0 {
            return Ok(());
        }
        let mut call = call.clone();
        call.flow_round = Some(next);
        ring_agents(
            &phone,
            &Call::from_model(call.clone()),
            &options.ring_seconds,
            &[],
        )
        .await?;
        live.arm_round(next, Self::next_round_in(&call, &options))
            .await;
        Ok(())
    }

    /// Nobody answered in time, or nobody was staffed: stop the ringing,
    /// count the call missed, then voicemail or hang up per the route, and
    /// last offer the members who were ringing the next waiting caller.
    /// Idempotent: only the call that moves it from "no outcome" does
    /// anything.
    pub(crate) async fn unanswered(&self, reason: &str) -> Result<(), String> {
        let missed = self
            .update()
            .col_expr(voip_calls::Column::Outcome, Expr::value("missed"))
            .filter(voip_calls::Column::Outcome.is_null())
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .filter(voip_calls::Column::EndedAt.is_null())
            .exec_with_returning(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        let Some(call) = missed.into_iter().next() else {
            return Ok(());
        };
        tracing::info!(call = call.id, reason, "[call-inbound] call unanswered");
        phone!(self, phone);
        let ended = end_ringing_legs(&phone, &call.id, None).await?;
        notify_phone_ended(&phone, &call.id, &ended, "timeout").await;
        publish_queue_change(&phone).await;
        let options = desk_phone_options::for_number(&self.db, &call.to_number)
            .await
            .map_err(|error| error.to_string())?;
        if options.when_unanswered == "voicemail" {
            self.start_voicemail(&options).await?;
        } else {
            post_phone_message(
                &phone,
                call.desk_conversation_id.as_deref(),
                "Missed call".to_owned(),
                json!({ "event": "call_missed", "callId": call.id }),
            )
            .await;
            self.hangup().await;
        }
        if !ended.is_empty() {
            ring_waiting_calls(&phone, Some(&call.id)).await;
        }
        Ok(())
    }

    // ── Menu ─────────────────────────────────────────────────────────────────

    /// A keypad menu in front of the route: the recorded prompt plays and
    /// one key is read.
    pub(crate) async fn start_menu(&self, options: &RouteOptions) -> Result<(), String> {
        self.ensure_placed().await?;
        if !self.move_stage(&["", STAGE_MENU], STAGE_MENU, None).await? {
            return Ok(());
        }
        self.menu_audio(options).await
    }

    /// The menu's prompt and the key it waits for.
    async fn menu_audio(&self, options: &RouteOptions) -> Result<(), String> {
        let Some(menu) = &options.menu else {
            return self.hangup_without_route().await;
        };
        let valid_digits: String = menu.choices.iter().map(|c| c.digit.as_str()).collect();
        let prompt = menu.prompt_audio.as_deref().and_then(|key| self.clip(key));
        self.send(Command::Gather(&GatherRequest {
            command_id: CMD_MENU.to_owned(),
            prompt,
            valid_digits,
            max_digits: 1,
            timeout_ms: MENU_TIMEOUT_MS,
            tries: MENU_TRIES,
        }))
        .await
    }

    /// The menu's gather ended: run the key pressed, or the fallback, else
    /// hang up. A step that fails hangs the call up.
    pub(crate) async fn on_gather_done(
        &self,
        digits: Option<&str>,
        reason: GatherReason,
    ) -> Result<(), String> {
        if self.stage() != Some(STAGE_MENU) {
            return Ok(());
        }
        let options = desk_phone_options::for_number(&self.db, &self.call.to_number)
            .await
            .map_err(|error| error.to_string())?;
        let Some(menu) = &options.menu else {
            return self.hangup_without_route().await;
        };
        // A retried event finds the menu answered already.
        if !self.move_stage(&[STAGE_MENU], STAGE_ROUTING, None).await? {
            return Ok(());
        }
        let status = match reason {
            GatherReason::Valid => "valid",
            GatherReason::Timeout => "timeout",
            GatherReason::Invalid => "invalid",
        };
        let (choice, fallback) = pick_choice(menu, Some(status), digits);
        phone!(self, phone);
        let conversation = self.call.desk_conversation_id.as_deref();
        let Some(choice) = choice else {
            post_phone_message(
                &phone,
                conversation,
                "Caller made no menu choice".to_owned(),
                json!({ "event": "menu_no_choice", "callId": self.call.id }),
            )
            .await;
            self.hangup().await;
            return Ok(());
        };
        let label = choice
            .label
            .as_deref()
            .map(weldsuite_kit::validation::js_trim)
            .filter(|label| !label.is_empty());
        let named = match label {
            Some(label) => format!("{} ({label})", choice.digit),
            None => choice.digit.clone(),
        };
        let mut metadata = json!({
            "event": "menu_choice",
            "callId": self.call.id,
            "digit": choice.digit,
            "label": label,
            "action": choice.action,
        });
        if fallback {
            metadata["fallback"] = json!(true);
        }
        post_phone_message(
            &phone,
            conversation,
            if fallback {
                format!("No valid choice, continuing with {named}")
            } else {
                format!("Caller chose {named}")
            },
            metadata,
        )
        .await;
        if let Err(error) = self.run_choice(choice, &options).await {
            tracing::error!(%error, call = self.call.id, "[call-inbound] menu choice failed");
            self.hangup().await;
        }
        Ok(())
    }

    async fn run_choice(&self, choice: &MenuChoice, options: &RouteOptions) -> Result<(), String> {
        let given = |value: &Option<String>| value.clone().filter(|text| !text.is_empty());
        match choice.action.as_str() {
            "agents" => {
                self.start_agents(options, choice.department_id.as_deref())
                    .await
            }
            "voicemail" => self.start_voicemail(options).await,
            "forward" => {
                if let Some(to) = given(&choice.forward_to_e164) {
                    self.start_forward(&to).await
                } else {
                    self.hangup().await;
                    Ok(())
                }
            }
            "ai_agent" => {
                self.start_ai_agent(choice.voice_agent_id.as_deref(), options)
                    .await
            }
            _ => {
                self.hangup().await;
                Ok(())
            }
        }
    }

    // ── Voicemail ────────────────────────────────────────────────────────────

    /// The caller leaves a message: the recorded prompt (when there is one),
    /// the beep, and then the caller's side of the call is recorded. A server
    /// that cannot record cannot take a message, so it hangs up.
    pub(crate) async fn start_voicemail(&self, options: &RouteOptions) -> Result<(), String> {
        phone!(self, phone);
        if !call_recordings::can_record(self.state) {
            tracing::warn!(
                call = self.call.id,
                "[call-inbound] voicemail needs the recorder and the private bucket; hanging up"
            );
            self.update()
                .col_expr(voip_calls::Column::Outcome, Expr::value("missed"))
                .filter(voip_calls::Column::Outcome.is_null())
                .filter(voip_calls::Column::AgentAnsweredAt.is_null())
                .exec(&orm(&self.db))
                .await
                .map_err(|error| error.to_string())?;
            post_phone_message(
                &phone,
                self.call.desk_conversation_id.as_deref(),
                "Missed call".to_owned(),
                json!({ "event": "call_missed", "callId": self.call.id }),
            )
            .await;
            self.hangup().await;
            return Ok(());
        }
        self.ensure_placed().await?;
        self.update()
            .col_expr(voip_calls::Column::Outcome, Expr::value("missed"))
            .filter(voip_calls::Column::Outcome.is_null())
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        if !self
            .move_stage(
                &[
                    "",
                    STAGE_MENU,
                    STAGE_ROUTING,
                    STAGE_QUEUE,
                    STAGE_RINGING_MEMBER,
                    STAGE_VOICEMAIL_PROMPT,
                ],
                STAGE_VOICEMAIL_PROMPT,
                None,
            )
            .await?
        {
            return Ok(());
        }
        publish_queue_change(&phone).await;
        self.voicemail_audio(options).await
    }

    /// The voicemail's prompt, or the beep when there is none.
    async fn voicemail_audio(&self, options: &RouteOptions) -> Result<(), String> {
        match options
            .voicemail_audio
            .as_deref()
            .and_then(|key| self.clip(key))
        {
            Some(prompt) => self.play_once(CMD_VM_PROMPT, prompt).await,
            None => self.beep().await,
        }
    }

    async fn beep(&self) -> Result<(), String> {
        self.play_once(CMD_VM_BEEP, AudioSource::Tone { name: Tone::Beep })
            .await
    }

    /// The beep is over (or could not be played): the message is recorded
    /// from here. The caller's side of the call goes to the file a call
    /// recording has, so the recordings' links, the call page and the
    /// transcript work on it; it is kept whatever the number's recording
    /// switch says (ADR CALL-013 governs live calls). Once.
    async fn begin_voicemail_recording(&self) -> Result<(), String> {
        let deadline = utc_now()
            + time::Duration::seconds(i64::try_from(VOICEMAIL_MAX_SECONDS).unwrap_or(180));
        if !self
            .move_stage(&[STAGE_VOICEMAIL_PROMPT], STAGE_VOICEMAIL, Some(deadline))
            .await?
        {
            return Ok(());
        }
        let key = call_recordings::recording_key(&self.workspace_id, &self.call.id);
        let Some(egress) = self.record_caller(&key).await else {
            tracing::error!(
                call = self.call.id,
                "[call-inbound] the voicemail could not be recorded; hanging up"
            );
            self.hangup().await;
            return Ok(());
        };
        self.update()
            .col_expr(voip_calls::Column::Outcome, Expr::value("voicemail"))
            .col_expr(voip_calls::Column::IsRecorded, Expr::value(true))
            .col_expr(voip_calls::Column::RecordingSid, Expr::value(egress))
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .filter(voip_calls::Column::EndedAt.is_null())
            .filter(
                Condition::any()
                    .add(voip_calls::Column::Outcome.is_null())
                    .add(voip_calls::Column::Outcome.eq("missed")),
            )
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        self.arm(inbound_jobs::voicemail_request(
            &self.workspace_id,
            &self.call.id,
            SystemTime::now() + Duration::from_secs(VOICEMAIL_MAX_SECONDS + 5),
        ))
        .await;
        self.publish(&json!({ "id": self.call.id, "outcome": "voicemail", "isRecorded": true }));
        Ok(())
    }

    /// Start recording what the caller says: the caller's participant when
    /// its identity is known, else the whole room (the beep included).
    async fn record_caller(&self, key: &str) -> Option<String> {
        let identity = match &self.state.cache {
            Some(cache) => cache
                .get_boxed(&caller_identity_key(&self.room))
                .await
                .ok()
                .flatten()
                .filter(|identity| !identity.is_empty()),
            None => None,
        };
        if let Some(identity) = identity {
            match self
                .media
                .rooms
                .record_participant(&ParticipantRecording {
                    room: self.room.clone(),
                    identity,
                    key: key.to_owned(),
                })
                .await
            {
                Ok(egress) => return Some(egress),
                Err(error) => {
                    tracing::warn!(%error, call = self.call.id, "[call-inbound] recording the caller failed, recording the room");
                }
            }
        }
        self.media
            .rooms
            .record(&CallRecording {
                room: self.room.clone(),
                key: key.to_owned(),
            })
            .await
            .map_err(|error| {
                tracing::warn!(%error, call = self.call.id, "[call-inbound] recording the room failed");
            })
            .ok()
    }

    /// The voicemail's time is up: stop the recording and close the room.
    pub(crate) async fn voicemail_due(self) -> Result<(), String> {
        let Some(live) = self.reload().await? else {
            return Ok(());
        };
        if live.call.ended_at.is_some() || live.stage() != Some(STAGE_VOICEMAIL) {
            return Ok(());
        }
        if let Some(egress) = live.call.recording_sid.as_deref()
            && let Err(error) = live.media.rooms.stop_recording(egress).await
        {
            tracing::warn!(%error, call = live.call.id, "[call-inbound] stopping the voicemail's recording failed");
        }
        live.hangup().await;
        Ok(())
    }

    // ── Forward ──────────────────────────────────────────────────────────────

    /// Forward the call to the number the route holds: a second SIP leg in
    /// the room over the outbound trunk, from the number that was dialled.
    /// The destination must pass the rate card and the wallet must hold a
    /// minute of it; the minutes are settled at the destination's rate when
    /// the leg ends.
    pub(crate) async fn start_forward(&self, to: &str) -> Result<(), String> {
        phone!(self, phone);
        let conversation = self.call.desk_conversation_id.as_deref();
        let refuse = |why: &'static str| async move {
            tracing::warn!(call = self.call.id, why, "[call-inbound] forward refused");
            post_phone_message(
                &phone,
                conversation,
                "Call ended (it could not be forwarded)".to_owned(),
                json!({ "event": "call_forward_refused", "callId": self.call.id }),
            )
            .await;
            self.hangup().await;
            Ok::<(), String>(())
        };
        let Some(to) = livekit_calls::e164(to) else {
            return refuse("the number is not E.164").await;
        };
        // The destination's rate and a minute of it in the wallet, as
        // `POST /api/calls` asks before it dials; the leg lasts as long as the
        // wallet covers.
        let mut max_duration_secs = MAX_DURATION_SECS;
        if let Some(master) = self.ctx.master(self.state) {
            match credits::destination_rate(&master, &to)
                .await
                .map_err(|error| error.to_string())?
            {
                Rate::PerMinute(rate) => {
                    let required = credits::cost_of(rate, 60);
                    let (available, balance) =
                        credits::check(&master, &self.workspace_id, required)
                            .await
                            .map_err(|error| error.to_string())?;
                    let ctx = MeterContext::new(&master, self.state.cache.as_ref());
                    let included = credits::included_minutes(ctx, &self.workspace_id, rate).await;
                    if required > 0 && !available && included == 0 {
                        return refuse("not enough credits").await;
                    }
                    max_duration_secs =
                        credits::covered_secs_with(included, balance, rate, MAX_DURATION_SECS);
                }
                Rate::Blocked => return refuse("the destination is blocked").await,
            }
        }
        // A second delivery finds the call forwarding already.
        if !self
            .move_stage(&["", STAGE_MENU, STAGE_ROUTING], STAGE_FORWARD, None)
            .await?
        {
            return Ok(());
        }
        let dial = SipDial {
            trunk_id: self.media.trunk_id.clone(),
            to: to.clone(),
            from: self.call.to_number.clone(),
            room: self.room.clone(),
            identity: forward_identity(&self.call.id),
            name: to.clone(),
            attributes: [
                ("weldsuite.callId".to_owned(), self.call.id.clone()),
                ("weldsuite.forwardTo".to_owned(), to.clone()),
            ]
            .into(),
            ringing_timeout_secs: RINGING_TIMEOUT_SECS,
            max_duration_secs,
            dialtone: true,
        };
        if let Err(error) = self.media.rooms.dial(&dial).await {
            tracing::error!(%error, call = self.call.id, "[call-inbound] dialling the forward target failed");
            return refuse("dialling failed").await;
        }
        post_phone_message(
            &phone,
            conversation,
            format!("Forwarding call to {to}"),
            json!({ "event": "call_forwarded", "forwardToE164": to, "callId": self.call.id }),
        )
        .await;
        Ok(())
    }

    // ── Answering ────────────────────────────────────────────────────────────

    /// A member claimed the call (`inbound_answer`): the others stop ringing,
    /// the winner is told, the conversation is theirs, a recording starts
    /// when the number records, the worker's hold audio stops, and the
    /// browser has `JOIN_DEADLINE_SECONDS` to get into the room.
    pub(crate) async fn after_claim(
        &self,
        claimed: &voip_calls::Model,
        user_id: &str,
        leg_id: &str,
    ) {
        phone!(self, phone);
        let call = Call::from_model(claimed.clone());
        let others = end_ringing_legs(&phone, &claimed.id, Some(leg_id))
            .await
            .unwrap_or_else(|error| {
                tracing::error!(%error, "[call-inbound] ending the other legs failed");
                Vec::new()
            });
        notify_phone_ended(&phone, &claimed.id, &others, "answered_elsewhere").await;
        send_inbox_event(
            &phone,
            user_id,
            "phone.answered",
            json!({
                "callId": claimed.id,
                "conversationId": claimed.desk_conversation_id,
                "answeredByUserId": user_id,
            }),
        )
        .await;
        publish_queue_change(&phone).await;
        record_answer(&phone, &call, user_id).await;
        if claimed.is_recorded == Some(true)
            && claimed.recording_sid.is_none()
            && call_recordings::can_record(self.state)
        {
            call_recordings::start(
                self.media,
                &self.db,
                &self.workspace_id,
                &claimed.id,
                &self.room,
            )
            .await;
        }
        if let Err(error) = self.send(Command::Stop).await {
            tracing::warn!(%error, call = claimed.id, "[call-inbound] stopping the hold audio failed");
        }
        let claim_ms = claimed
            .agent_answered_at
            .map_or(0, crate::desk_phone_ring::epoch_ms);
        self.arm(inbound_jobs::join_request(
            &self.workspace_id,
            &self.call.id,
            claim_ms,
            SystemTime::now() + Duration::from_secs(JOIN_DEADLINE_SECONDS),
        ))
        .await;
        if !others.is_empty() {
            ring_waiting_calls(&phone, None).await;
        }
    }

    /// The join deadline of the claim made at `claim_ms` passed. A member
    /// whose browser is not in the room (a denied microphone, a dead tab)
    /// does not hold the caller: the call goes back to the queue.
    pub(crate) async fn join_due(self, claim_ms: i64) -> Result<(), String> {
        let Some(live) = self.reload().await? else {
            return Ok(());
        };
        let call = &live.call;
        let same_claim = call
            .agent_answered_at
            .is_some_and(|at| crate::desk_phone_ring::epoch_ms(at) == claim_ms);
        if call.ended_at.is_some() || live.stage() != Some(STAGE_ANSWERING) || !same_claim {
            return Ok(());
        }
        live.return_to_queue().await
    }

    /// Undo the member's claim and put the caller back in the queue: the
    /// member's leg ends, the call is waiting again, the hold audio plays,
    /// the next ring round starts.
    pub(crate) async fn return_to_queue(&self) -> Result<(), String> {
        let Some(user_id) = self.call.answered_by_user_id.clone() else {
            return Ok(());
        };
        phone!(self, phone);
        let owner = self.number_owner().await?;
        let member_route = self.is_member_route(owner.as_deref()).await?;
        let round = self.call.flow_round.unwrap_or(0) + 1;
        let stage = if member_route {
            STAGE_RINGING_MEMBER
        } else {
            STAGE_QUEUE
        };
        // One conditional update: a member whose browser joined meanwhile
        // (stage `connected`) keeps the call, and nothing else is touched.
        if !unclaim_call(
            &self.db,
            &self.call.id,
            &user_id,
            owner.as_deref().unwrap_or("system"),
            true,
            Some((stage, round)),
        )
        .await?
        {
            return Ok(());
        }
        let answered: Vec<String> = legs::Entity::find()
            .select_only()
            .column(legs::Column::Id)
            .filter(legs::Column::CallId.eq(&self.call.id))
            .filter(legs::Column::UserId.eq(&user_id))
            .filter(legs::Column::Status.eq("answered"))
            .into_tuple()
            .all(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        for leg in answered {
            end_leg(&self.db, &leg).await?;
        }
        send_inbox_event(
            &phone,
            &user_id,
            "phone.ended",
            json!({ "callId": self.call.id, "reason": "timeout" }),
        )
        .await;
        self.publish(&json!({ "id": self.call.id, "status": "initiated" }));
        publish_queue_change(&phone).await;
        self.hold().await?;
        let Some(call) = self.fresh().await? else {
            return Ok(());
        };
        let options = desk_phone_options::for_number(&self.db, &call.to_number)
            .await
            .map_err(|error| error.to_string())?;
        match owner.filter(|_| member_route) {
            Some(member) => {
                let agent = StaffedAgent {
                    user_id: member,
                    sip_username: String::new(),
                };
                ring_member(
                    &phone,
                    &Call::from_model(call.clone()),
                    &agent,
                    &options.ring_seconds,
                )
                .await?;
            }
            None => {
                ring_agents(
                    &phone,
                    &Call::from_model(call.clone()),
                    &options.ring_seconds,
                    &[],
                )
                .await?;
            }
        }
        self.arm_round(round, Self::next_round_in(&call, &options))
            .await;
        Ok(())
    }

    /// The member the call's number is assigned to.
    async fn number_owner(&self) -> Result<Option<String>, String> {
        let owner: Option<Option<String>> = voip_phone_numbers::Entity::find()
            .select_only()
            .column(voip_phone_numbers::Column::AssignedUserId)
            .filter(voip_phone_numbers::Column::PhoneNumber.eq(&self.call.to_number))
            .filter(voip_phone_numbers::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        Ok(owner.flatten().filter(|user| !user.is_empty()))
    }

    /// Whether the call's number has no route and rings its assignee.
    async fn is_member_route(&self, owner: Option<&str>) -> Result<bool, String> {
        if owner.is_none() {
            return Ok(false);
        }
        let phone: Option<String> = voip_phone_numbers::Entity::find()
            .select_only()
            .column(voip_phone_numbers::Column::Id)
            .filter(voip_phone_numbers::Column::PhoneNumber.eq(&self.call.to_number))
            .filter(voip_phone_numbers::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        let Some(phone) = phone else {
            return Ok(false);
        };
        Ok(crate::desk_phone_ingest::load_route(&self.db, &phone)
            .await?
            .is_none())
    }

    // ── What the worker reports ──────────────────────────────────────────────

    /// A non-looping `play` finished.
    pub(crate) async fn on_play_ended(&self, command_id: &str) -> Result<(), String> {
        match (self.stage(), command_id) {
            (Some(STAGE_QUEUE | STAGE_RINGING_MEMBER), CMD_GREETING) => self.hold().await,
            (Some(STAGE_VOICEMAIL_PROMPT), CMD_VM_PROMPT) => self.beep().await,
            (Some(STAGE_VOICEMAIL_PROMPT), CMD_VM_BEEP) => self.begin_voicemail_recording().await,
            (Some(STAGE_AI_AGENT), command) => self.on_agent_command(command, false).await,
            _ => Ok(()),
        }
    }

    /// A command failed in the worker (the room stays joined): the flow goes
    /// on without that audio.
    pub(crate) async fn on_command_error(&self, command_id: Option<&str>) -> Result<(), String> {
        match (self.stage(), command_id) {
            (Some(STAGE_QUEUE | STAGE_RINGING_MEMBER), Some(CMD_GREETING)) => self.hold().await,
            (Some(STAGE_VOICEMAIL_PROMPT), Some(CMD_VM_PROMPT)) => self.beep().await,
            (Some(STAGE_VOICEMAIL_PROMPT), Some(CMD_VM_BEEP)) => {
                self.begin_voicemail_recording().await
            }
            (Some(STAGE_AI_AGENT), Some(command)) => self.on_agent_command(command, true).await,
            _ => Ok(()),
        }
    }

    /// The worker is gone from the room without the call being over (its
    /// replica shut down, or the connection broke): another worker takes
    /// the room and plays what the stage plays. A placement that keeps
    /// failing is given up on.
    pub(crate) async fn on_worker_lost(&self, reason: LeftReason) -> Result<(), String> {
        if !matches!(reason, LeftReason::Shutdown | LeftReason::Disconnected)
            || self.call.ended_at.is_some()
        {
            return Ok(());
        }
        if !matches!(
            self.stage(),
            Some(
                STAGE_MENU
                    | STAGE_QUEUE
                    | STAGE_RINGING_MEMBER
                    | STAGE_VOICEMAIL_PROMPT
                    | STAGE_AI_AGENT
            )
        ) {
            return Ok(());
        }
        if let Some(cache) = &self.state.cache {
            let tries = cache
                .increment_boxed(
                    &format!("call-worker-replay:{}", self.call.id),
                    1,
                    Some(Duration::from_secs(REPLAY_WINDOW_SECONDS)),
                )
                .await
                .map_err(|error| error.to_string())?;
            if tries > REPLAY_LIMIT {
                tracing::error!(
                    call = self.call.id,
                    "[call-inbound] the worker keeps losing the room, giving up"
                );
                return Ok(());
            }
        }
        self.replay().await
    }

    /// Place the room and play the current stage's audio again.
    pub(crate) async fn replay(&self) -> Result<(), String> {
        let stage = self.stage();
        if !matches!(
            stage,
            Some(
                STAGE_MENU
                    | STAGE_QUEUE
                    | STAGE_RINGING_MEMBER
                    | STAGE_VOICEMAIL_PROMPT
                    | STAGE_AI_AGENT
            )
        ) || self.call.ended_at.is_some()
        {
            return Ok(());
        }
        self.place().await?;
        match stage {
            Some(STAGE_QUEUE | STAGE_RINGING_MEMBER) => self.hold().await,
            Some(STAGE_MENU) => {
                let options = desk_phone_options::for_number(&self.db, &self.call.to_number)
                    .await
                    .map_err(|error| error.to_string())?;
                self.menu_audio(&options).await
            }
            Some(STAGE_VOICEMAIL_PROMPT) => {
                let options = desk_phone_options::for_number(&self.db, &self.call.to_number)
                    .await
                    .map_err(|error| error.to_string())?;
                self.voicemail_audio(&options).await
            }
            Some(STAGE_AI_AGENT) => self.agent_again().await,
            _ => Ok(()),
        }
    }
}

/// The routes' start: once per call, from the first SIP join.
///
/// `route` is the number's `desk_phone_routes` row; `None` when it has none,
/// in which case a number with an assignee (`flow.assigned_user_id`) rings
/// that member and then goes to voicemail, and one without hangs up (design
/// 2.3). Called after the call row, the room metadata and the desk
/// conversation exist.
///
/// A failure is the webhook's failure (the media server retries the
/// delivery), so the flow's steps are idempotent on the call.
///
/// # Errors
/// A message for the log; the webhook answers 500.
pub(crate) async fn start(
    flow: &FlowCtx<'_>,
    call: &voip_calls::Model,
    route: Option<&Route>,
) -> Result<(), String> {
    // A call this server cannot play audio into: it rings out at the trunk.
    if flow.state.worker.is_none() {
        return Err("no call worker is configured (CALL_WORKER_URL)".to_owned());
    }
    // The row as it is now: a delivery that runs again finds its stage.
    let call = voip_calls::Entity::find_by_id(&call.id)
        .one(&orm(flow.db))
        .await
        .map_err(|error| error.to_string())?
        .unwrap_or_else(|| call.clone());
    let live = Live::from_start(flow, &call);
    live.run(route, flow.assigned_user_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stored_number_of_seconds_is_read_with_a_floor() {
        assert_eq!(seconds_of(&json!(25), 9), 25);
        assert_eq!(seconds_of(&json!(25.9), 9), 25);
        assert_eq!(seconds_of(&json!(0), 9), 9);
        assert_eq!(seconds_of(&json!(-3), 9), 9);
        assert_eq!(seconds_of(&json!(null), 9), 9);
        assert_eq!(seconds_of(&json!("25"), 9), 9);
    }

    #[test]
    fn a_room_that_is_gone_is_placed_again_and_other_failures_are_not() {
        assert!(lost(&VideoError::new(Some(404), "no such room")));
        assert!(lost(&VideoError::new(None, "connection refused")));
        assert!(!lost(&VideoError::new(Some(503), "shutting down")));
        assert!(!lost(&VideoError::new(Some(400), "bad request")));
    }

    #[test]
    fn the_cache_keeps_a_rooms_replica_and_caller_apart() {
        assert_eq!(worker_url_key("in-1"), "call-worker-room:in-1");
        assert_eq!(caller_identity_key("in-1"), "call-inbound-caller:in-1");
    }
}
