//! WeldCall: calls (`/api/calls`), call intelligence
//! (`/api/call-intelligence`: phone numbers, statistics, call
//! transcriptions), the `WeldDesk` phone channel (`/api/desk/phone`: voice
//! agents, inbound routes, the member's "take calls" switch and the call
//! queue) and telephony (`/api/telephony`: searching, buying and pricing
//! numbers, their registration).
//!
//! The `WeldDesk` phone queue is split by who acts: the route's execution in
//! `inbound_flow`, ringing in `desk_phone_ring`, the members' claims in
//! `desk_phone_legs`, the member's switch in `desk_phone_softphone`. Live
//! call translation is not available: starting, changing and stopping one
//! answer 503 `ai_unavailable`, and its state reads as stored
//! (`desk_phone_translation`).
//!
//! Calls from a number the workspace holds at the carrier (provider `didww`,
//! ADR CALL-011) run on the media server: each call is a `LiveKit` room
//! (`livekit_calls`: `POST /api/calls` creates it and the browser's token,
//! `POST /api/calls/:id/dial` has the server dial the number into it over the
//! carrier trunk, `POST /api/calls/:id/hangup` closes it). Answers, ends and
//! durations come only from the media server's webhook
//! (`/public/webhooks/livekit-call`, `livekit_webhook`), and minutes are
//! charged per destination from the rate card (`credits`). `staff_numbers` is
//! what `weldsuite admin phone-numbers` uses to attach such a number.
//!
//! Calls *to* such a number (TASK-400) come in through the media server's
//! SIP trunk into a room of their own (`livekit_inbound` starts the call from
//! the webhook), and the route runs on the server (`inbound_flow`): the call
//! worker (`rust/bins/call-worker`) joins the room to play the recorded
//! greetings, the ringback and the menu, and reports the keypresses
//! (`inbound_worker`); ring rounds, the join deadline and the voicemail's
//! end are durable timers (`inbound_jobs`); members answer or decline in the
//! browser (`inbound_answer`) and the server hands the winner a token for
//! that room.

mod analytics;
mod call_audio;
mod call_recordings;
mod call_rooms;
mod call_transcription;
mod calls;
mod credits;
mod crm;
mod desk_phone;
mod desk_phone_carrier;
mod desk_phone_inbound;
mod desk_phone_ingest;
mod desk_phone_legs;
mod desk_phone_messages;
mod desk_phone_options;
mod desk_phone_queue_routes;
mod desk_phone_realtime;
mod desk_phone_ring;
mod desk_phone_schema;
mod desk_phone_softphone;
mod desk_phone_translation;
mod desk_routing;
mod didww_buy;
mod didww_callback;
mod didww_registration;
mod didww_search;
mod didww_support;
mod inbound_agent;
mod inbound_answer;
mod inbound_flow;
mod inbound_jobs;
mod inbound_worker;
mod intelligence;
mod js;
mod livekit_calls;
mod livekit_inbound;
mod livekit_webhook;
mod number_billing;
mod numbers;
mod registry;
pub mod renewals;
pub mod staff_numbers;
mod telephony;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use weldsuite_auth::{AuthContext, SessionClaims};
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_CREATE, ACTIVITIES_DELETE, ACTIVITIES_READ, ACTIVITIES_UPDATE, CONVERSATIONS_READ,
    CONVERSATIONS_UPDATE, SETTINGS_MANAGE, TELEPHONY_MANAGE, TELEPHONY_READ,
};
use weldsuite_db::{MasterDb, PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_kit::{ApiError, RequestEnv};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};
use weldsuite_ports::call_worker::DynCallWorker;
use weldsuite_ports::{
    BoxFuture, DynCache, DynFileStore, DynJobs, DynRealtimePublisher, PresenceReader, RequestCache,
};

pub use crate::call_transcription::{
    CALL_TRANSCRIPTION_JOB, CallTranscriptionJob, CallTranscriptionRun,
};
use crate::desk_phone_ring::Phone;
pub use crate::inbound_jobs::InboundJob;
pub use crate::livekit_webhook::LiveKitKeys;
pub use crate::number_billing::{NumberBilling, NumberPayer, NumberPurchase, NumberQuote};
pub use weldsuite_ports::call_rooms::CallMedia;

/// A workspace's tenant database, by its Clerk org id
/// (`getTenantDbForWorkspace`), for the routes that find the workspace
/// themselves (the webhooks).
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// What the WeldCall handlers share.
#[derive(Clone)]
pub struct CallState {
    pub events: EntityEventPublisher,
    /// The master database: credits, the phone number registry
    /// and the telephony price list. A request's `MasterDb`
    /// (conformance) wins.
    pub master: Option<PgPool>,
    /// Realtime (`REALTIME`): the fan-out of the phone channel's desk
    /// messages, the phone queue's events to members' inboxes, and live
    /// presence. A request's `PresenceReader` (conformance) answers presence
    /// first.
    pub realtime: Option<Arc<dyn DynRealtimePublisher>>,
    /// Workspaces' tenant databases for the webhook. A request's `Tenant`
    /// (conformance) wins.
    pub tenants: Option<TenantDatabases>,
    /// The cache credit metering reads through. A request's `RequestCache`
    /// (conformance) wins.
    pub cache: Option<Arc<dyn DynCache>>,
    /// WeldDesk's `AssignmentRouter` for phone conversations; without it the
    /// pick is the local balanced one (as the worker without the binding).
    pub assignment:
        Option<std::sync::Arc<weldsuite_desk_domain::assignment_router::AssignmentRouter>>,
    /// The media server phone calls run on, with its carrier trunk
    /// (`LIVEKIT_*`, `LIVEKIT_SIP_OUTBOUND_TRUNK_ID`); without it a call from a
    /// carrier number answers 503.
    pub media: Option<CallMedia>,
    /// The media server's webhook key pair; without it
    /// `/public/webhooks/livekit-call` answers 503.
    pub livekit_keys: Option<LiveKitKeys>,
    /// DIDWW, where numbers are bought (`DIDWW_*`); without it the buying
    /// routes answer 503 `TELEPHONY_UNAVAILABLE`.
    pub didww: Option<weldsuite_didww::Didww>,
    /// Numbers on the plan's charge (ADR CALL-014); without it they are paid
    /// from bought credits.
    pub number_billing: Option<Arc<dyn NumberBilling>>,
    /// The private bucket (`PRIVATE_STORAGE`) the media server's recorder
    /// writes call recordings into and they are played from
    /// (`call_recordings`); without it no call is recorded.
    pub recordings: Option<Arc<dyn DynFileStore>>,
    /// The install's AI, when it has a provider: a recorded call's
    /// transcript and summary (`call_transcription`).
    pub ai: Option<weldsuite_ai::Ai>,
    /// Whether AI agents may answer calls on carrier numbers
    /// (`CALL_VOICE_AGENT_ENABLED`, with an AI provider that speaks).
    pub voice_agent: bool,
    /// Durable jobs: a recording's transcription, the timers of an inbound
    /// call.
    pub jobs: Option<Arc<dyn DynJobs>>,
    /// The call worker that plays audio into an inbound call's room and
    /// reads the caller's keypresses (`CALL_WORKER_URL`); without it inbound
    /// calls on carrier numbers cannot be answered.
    pub worker: Option<Arc<dyn DynCallWorker>>,
    /// The bearer secret the worker and the server share
    /// (`CALL_WORKER_SECRET`): the worker presents it on its calls to the
    /// server's `/internal/call-worker` routes.
    pub worker_secret: Option<String>,
    /// The server's own address as the worker reaches it
    /// (`CALL_SERVER_URL`, the Service): where the worker fetches recorded
    /// greetings from (`call_audio::worker_audio_url`).
    pub server_url: Option<String>,
}

impl std::fmt::Debug for CallState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CallState")
            .field("events", &self.events)
            .field("master", &self.master.is_some())
            .field("realtime", &self.realtime.is_some())
            .field("media", &self.media)
            .field("recordings", &self.recordings.is_some())
            .field("ai", &self.ai.is_some())
            .field("voice_agent", &self.voice_agent)
            .field("jobs", &self.jobs.is_some())
            .field("worker", &self.worker.is_some())
            .field("number_billing", &self.number_billing.is_some())
            .finish_non_exhaustive()
    }
}

/// The operator's switch for AI agents that answer calls
/// (`CALL_VOICE_AGENT_ENABLED=true`).
pub fn voice_agent_enabled(lookup: &impl Fn(&str) -> Option<String>) -> bool {
    lookup("CALL_VOICE_AGENT_ENABLED").is_some_and(|value| value.trim() == "true")
}

/// Whether inbound calls on carrier numbers are set up on this server: the
/// media server with its inbound trunk and rule, and the call worker.
pub(crate) fn inbound_media(state: &CallState) -> bool {
    state.worker.is_some()
        && state
            .media
            .as_ref()
            .is_some_and(|media| media.inbound.is_some())
}

/// call-api's routes, relative to `/api`, to merge behind the session,
/// tenant database, licence and flag layers. Each route carries its
/// `requirePermission` from `gate`.
#[allow(clippy::too_many_lines)] // one route per line, as the worker registers them
pub fn router<S, Q>(state: CallState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let activities_read = || gate.require([ACTIVITIES_READ]);
    let activities_create = || gate.require([ACTIVITIES_CREATE]);
    let activities_update = || gate.require([ACTIVITIES_UPDATE]);
    let activities_delete = || gate.require([ACTIVITIES_DELETE]);
    let telephony_read = || gate.require([TELEPHONY_READ]);
    let telephony_manage = || gate.require([TELEPHONY_MANAGE]);
    let settings_manage = || gate.require([SETTINGS_MANAGE]);
    let conversations_read = || gate.require([CONVERSATIONS_READ]);
    let conversations_update = || gate.require([CONVERSATIONS_UPDATE]);
    // The routes that talk to DIDWW answer 503 `TELEPHONY_UNAVAILABLE` on a
    // server without it.
    let gate_state = state.clone();
    let didww =
        move || axum::middleware::from_fn_with_state(gate_state.clone(), didww_support::gate);
    let calls = Router::new()
        .route("/", get(calls::list).route_layer(activities_read()))
        .route("/", post(calls::create).route_layer(activities_create()))
        .route(
            "/contact-stats",
            get(calls::contact_stats).route_layer(activities_read()),
        )
        .route("/{id}", get(calls::detail).route_layer(activities_read()))
        .route("/{id}", put(calls::update).route_layer(activities_update()))
        .route(
            "/{id}/dial",
            post(livekit_calls::dial).route_layer(activities_update()),
        )
        .route(
            "/{id}/hangup",
            post(livekit_calls::hangup).route_layer(activities_update()),
        )
        .route(
            "/{id}/recording/access",
            post(call_recordings::access).route_layer(activities_read()),
        )
        .route(
            "/{id}",
            delete(calls::remove).route_layer(activities_delete()),
        );
    let intelligence = Router::new()
        .route(
            "/phone-numbers",
            get(intelligence::list_numbers).route_layer(activities_read()),
        )
        .route(
            "/phone-numbers/{id}",
            patch(intelligence::update_number).route_layer(activities_update()),
        )
        .route(
            "/phone-numbers/{id}",
            delete(intelligence::delete_number).route_layer(activities_delete()),
        )
        .route(
            "/stats",
            get(intelligence::stats).route_layer(activities_read()),
        )
        .route(
            "/calls/{id}/transcription",
            get(intelligence::transcription).route_layer(activities_read()),
        )
        .route(
            "/calls/{id}/transcription",
            post(call_transcription::create).route_layer(activities_create()),
        )
        .route(
            "/calls/{id}/transcription/status",
            get(intelligence::transcription_status).route_layer(activities_read()),
        );
    let desk_phone = Router::new()
        .route(
            "/agents",
            get(desk_phone::list_agents).route_layer(conversations_read()),
        )
        .route(
            "/agents",
            post(desk_phone::create_agent).route_layer(settings_manage()),
        )
        .route(
            "/agents/{id}",
            get(desk_phone::agent).route_layer(conversations_read()),
        )
        .route(
            "/agents/{id}",
            patch(desk_phone::update_agent).route_layer(settings_manage()),
        )
        .route(
            "/agents/{id}",
            delete(desk_phone::delete_agent).route_layer(settings_manage()),
        )
        .route(
            "/routes",
            get(desk_phone::list_routes).route_layer(conversations_read()),
        )
        .route(
            "/routes",
            put(desk_phone::upsert_route).route_layer(settings_manage()),
        )
        .route(
            "/audio",
            post(call_audio::upload)
                .layer(call_audio::upload_limit())
                .route_layer(settings_manage()),
        )
        .route(
            "/audio/access",
            post(call_audio::access).route_layer(conversations_read()),
        )
        .route(
            "/softphone",
            get(desk_phone_softphone::state).route_layer(conversations_read()),
        )
        .route(
            "/softphone",
            put(desk_phone_softphone::set_available).route_layer(conversations_update()),
        )
        .route(
            "/queue",
            get(desk_phone_queue_routes::list).route_layer(conversations_read()),
        )
        .route(
            "/queue/{call_id}/pickup",
            post(desk_phone_queue_routes::pickup).route_layer(conversations_update()),
        )
        .route(
            "/calls/{call_id}/answer",
            post(inbound_answer::answer).route_layer(conversations_update()),
        )
        .route(
            "/calls/{call_id}/decline",
            post(inbound_answer::decline).route_layer(conversations_update()),
        )
        .route(
            "/calls/{call_id}/translation",
            get(desk_phone_translation::state).route_layer(conversations_read()),
        )
        .route(
            "/calls/{call_id}/translation",
            post(desk_phone_translation::unavailable)
                .patch(desk_phone_translation::unavailable)
                .delete(desk_phone_translation::unavailable)
                .route_layer(conversations_update()),
        );
    let telephony = Router::new()
        .route(
            "/configured",
            get(telephony::configured).route_layer(telephony_read()),
        )
        .route(
            "/coverage/cities",
            get(didww_search::cities)
                .route_layer(didww())
                .route_layer(telephony_read()),
        )
        .route(
            "/phone-numbers/search",
            post(didww_search::search)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/reserve",
            post(didww_search::reserve)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/buy",
            post(didww_buy::buy)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/{id}/verification",
            post(didww_buy::resubmit)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/{id}/emergency",
            post(didww_buy::emergency)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/{id}",
            put(telephony::update_number)
                .delete(telephony::delete_number)
                .route_layer(telephony_manage()),
        )
        .route(
            "/phone-numbers/{id}/set-default",
            post(telephony::set_default).route_layer(telephony_manage()),
        )
        .route(
            "/requirements/{requirement_id}",
            get(didww_search::requirement)
                .route_layer(didww())
                .route_layer(telephony_read()),
        )
        .route(
            "/identities",
            get(didww_registration::list_identities).route_layer(telephony_read()),
        )
        .route(
            "/identities",
            post(didww_registration::create_identity)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/identities/{id}",
            get(didww_registration::identity)
                .route_layer(didww())
                .route_layer(telephony_read()),
        )
        .route(
            "/identities/{id}",
            patch(didww_registration::update_identity)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/addresses",
            get(didww_registration::list_addresses).route_layer(telephony_read()),
        )
        .route(
            "/addresses",
            post(didww_registration::create_address)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/addresses/{id}",
            patch(didww_registration::update_address)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/encryption-keys",
            get(didww_registration::encryption_keys)
                .route_layer(didww())
                .route_layer(telephony_read()),
        )
        .route(
            "/documents",
            post(didww_registration::upload_document)
                .layer(didww_registration::upload_limit())
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/documents",
            get(didww_registration::list_documents).route_layer(telephony_read()),
        )
        .route(
            "/documents/{id}",
            delete(didww_registration::delete_document).route_layer(telephony_manage()),
        )
        .route(
            "/registration/check",
            post(didww_registration::check)
                .route_layer(didww())
                .route_layer(telephony_manage()),
        )
        .route(
            "/pricing",
            get(telephony::pricing).route_layer(telephony_read()),
        )
        .route(
            "/service-rates",
            get(telephony::service_rates).route_layer(telephony_read()),
        );
    Router::new()
        .nest("/call-analytics", analytics::routes(gate))
        .nest("/calls", calls)
        .nest("/call-intelligence", intelligence)
        .nest("/desk/phone", desk_phone)
        .nest("/telephony", telephony)
        .with_state(state)
}

/// The routes ahead of sign-in, at their full paths: the media server's and
/// DIDWW's webhooks, signed links to recordings and clips, and the call
/// worker's own routes, each behind its own signature or secret.
pub fn public_router<S>(state: CallState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(
            "/public/webhooks/livekit-call",
            post(livekit_webhook::receive),
        )
        .route("/public/webhooks/didww", post(didww_callback::receive))
        .route(
            &format!("{}/{{token}}", call_recordings::PUBLIC_PATH),
            get(call_recordings::stream),
        )
        .route(
            &format!("{}/{{token}}", call_audio::PUBLIC_PATH),
            get(call_audio::stream),
        )
        .route(
            &format!("{}/{{*key}}", call_audio::WORKER_PATH),
            get(call_audio::worker_fetch),
        )
        .route("/internal/call-worker/events", post(inbound_worker::events))
        .route("/internal/call-worker/resume", post(inbound_worker::resume))
        .with_state(state)
}

/// Who is asking, in which workspace, with what the request brings.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    /// The signed-in member's name (the session token's `name`), when it has one.
    pub(crate) display_name: Option<String>,
    /// `c.get('workspaceId')`: `workspaces.id`.
    pub(crate) workspace_id: String,
    /// `c.get('clerkOrgId')`.
    pub(crate) clerk_org_id: Option<String>,
    permissions: Option<Permissions>,
    pub(crate) events: EventContext,
    env: Option<RequestEnv>,
    master: Option<PgPool>,
    presence: Option<PresenceReader>,
    cache: Option<RequestCache>,
}

impl Caller {
    /// The phone flows' handle on this request:
    /// `{ env: c.env, db: c.get('tenantDb'), workspaceId: c.get('clerkOrgId') }`.
    pub(crate) fn phone<'a>(&'a self, state: &'a CallState, org: &'a str) -> Phone<'a> {
        Phone {
            state,
            db: &self.db,
            workspace: org,
            presence: self.presence.as_ref(),
        }
    }

    /// `c.get('clerkOrgId')` as the phone flows key on it.
    pub(crate) fn org(&self) -> String {
        self.clerk_org_id.clone().unwrap_or_default()
    }

    /// `publishEntityEvent({ c, entityType, action, entityId, data })`.
    pub(crate) fn publish(
        &self,
        state: &CallState,
        event: EventName,
        entity_id: &str,
        data: &Value,
    ) {
        publish_entity_event(&state.events, &self.events, event, entity_id, data);
    }

    /// `hasContextPermission(c, key)`.
    pub(crate) fn can(&self, key: &str) -> bool {
        self.permissions
            .as_ref()
            .is_some_and(|permissions| permissions.has_any(&[key]))
    }

    /// The owner scope (`scopeFor`): none with `activities:scope:all`, else
    /// the caller's own id.
    pub(crate) fn scope(&self) -> Option<&str> {
        if self.can("activities:scope:all") {
            None
        } else {
            Some(&self.user_id)
        }
    }

    fn conformance(&self) -> bool {
        self.env.is_some()
    }

    /// `getMasterDb(c.env)`: the test's (conformance), else the state's.
    pub(crate) fn master(&self, state: &CallState) -> Option<PgPool> {
        if self.conformance() {
            return self.master.clone();
        }
        state.master.clone()
    }

    /// `c.env.WORKSPACE_CACHE`: the test's KV (conformance), else the state's.
    pub(crate) fn cache(&self, state: &CallState) -> Option<Arc<dyn DynCache>> {
        self.cache
            .as_ref()
            .map(|RequestCache(cache)| Arc::clone(cache))
            .or_else(|| state.cache.clone())
    }
}

/// Behind the session and tenant database layers; without them it is a
/// routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        let caller = if let (Some(auth), Some(tenant)) =
            (extensions.get::<AuthContext>(), extensions.get::<Tenant>())
        {
            Ok(Self {
                db: tenant.db.clone(),
                user_id: auth.user_id.clone(),
                display_name: extensions
                    .get::<SessionClaims>()
                    .and_then(|claims| claims.0.get("name"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .filter(|name| !name.trim().is_empty()),
                workspace_id: tenant.workspace_id.clone(),
                clerk_org_id: tenant.clerk_org_id.clone(),
                permissions: extensions.get::<Permissions>().cloned(),
                events: EventContext::for_request(auth, tenant),
                env: extensions.get::<RequestEnv>().cloned(),
                master: extensions.get::<MasterDb>().map(|master| master.0.clone()),
                presence: extensions.get::<PresenceReader>().cloned(),
                cache: extensions.get::<RequestCache>().cloned(),
            })
        } else {
            tracing::error!("call: a route without the session or tenant layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// What a public route reads off its request: the test's env, and databases
/// in conformance builds.
pub(crate) struct PublicCtx {
    env: Option<RequestEnv>,
    master: Option<PgPool>,
    tenant: Option<PgPool>,
    presence: Option<PresenceReader>,
}

impl<S: Send + Sync> FromRequestParts<S> for PublicCtx {
    type Rejection = std::convert::Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        std::future::ready(Ok(Self {
            env: extensions.get::<RequestEnv>().cloned(),
            master: extensions.get::<MasterDb>().map(|master| master.0.clone()),
            tenant: extensions.get::<Tenant>().map(|tenant| tenant.db.clone()),
            presence: extensions.get::<PresenceReader>().cloned(),
        }))
    }
}

impl PublicCtx {
    /// A context with no request behind it (a durable job, the worker's
    /// events): the install's own databases and environment.
    pub(crate) fn background() -> Self {
        Self {
            env: None,
            master: None,
            tenant: None,
            presence: None,
        }
    }

    /// The phone flows' handle on a webhook event:
    /// `{ env, db, workspaceId }` for the workspace `org` (its Clerk org id)
    /// and its tenant database.
    pub(crate) fn phone<'a>(
        &'a self,
        state: &'a CallState,
        db: &'a PgPool,
        org: &'a str,
    ) -> Phone<'a> {
        Phone {
            state,
            db,
            workspace: org,
            presence: self.presence.as_ref(),
        }
    }

    fn conformance(&self) -> bool {
        self.env.is_some()
    }

    pub(crate) fn master(&self, state: &CallState) -> Option<PgPool> {
        if self.conformance() {
            return self.master.clone();
        }
        state.master.clone()
    }

    /// `getTenantDbForWorkspace(env, clerkOrgId)`: the test's tenant
    /// database for every workspace (conformance), else the workspace's.
    pub(crate) async fn tenant(&self, state: &CallState, org_id: &str) -> Result<PgPool, String> {
        if self.conformance() {
            return self
                .tenant
                .clone()
                .ok_or_else(|| "no tenant database".to_owned());
        }
        match &state.tenants {
            Some(tenants) => tenants(org_id.to_owned()).await,
            None => Err("no tenant resolver".to_owned()),
        }
    }
}

/// `zValidator('json', schema)`: the body read by `read`, or the 400 (bad
/// JSON, or the schema's issues).
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Box<Response>> {
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| Box::new(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| Box::new(invalid.into_response()))?;
    value.ok_or_else(|| Box::new(ApiError::internal().into_response()))
}

/// A 500 carrying the route's message, after logging what went wrong.
pub(crate) fn internal(error: &dyn std::fmt::Display, message: &str) -> Response {
    tracing::error!(%error, "[call-api] {message}");
    ApiError::internal().with_message(message).into_response()
}

// Last, so the i18n extractor (which reads a file up to its first test module)
// sees the whole of this one.
#[cfg(test)]
mod inbound_tests;
