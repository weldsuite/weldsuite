//! WeldSlides: `/api/presentations`.
//!
//! A presentation is a WeldDrive file plus a `presentations` row, so who may
//! see or change it follows WeldDrive's sharing rules on top of the
//! `presentations:*` permissions; a deck the caller may not see is a 404. Its
//! content lives in its room (`SLIDE_ROOM`, one per deck) and the room's
//! checkpoints in the private bucket. The room and the slides engine
//! (`SLIDE_ENGINE`) are the collab-rooms service on Kubernetes
//! (`rust/docs/collab-rooms.md`), reached through the
//! [`CollabRooms`](weldsuite_ports::CollabRooms) port. The interface with
//! them (object keys, room and engine methods) is the one `@weldsuite/slides-domain`
//! serves; Rust never parses a deck, it hands snapshots over as JSON text.
//!
//! One file per object: [`records`] (rows and keys), [`routes`] (decks),
//! [`versions`] (version history). Shows, publications, the public present
//! routes and the AI routes join them as `shows`, `publications`, `public` and
//! `ai`.
//!
//! The paths and bodies are the contract in
//! `packages/clients/app-api-client/src/schemas/presentations.ts`.

mod agent;
mod ai;
mod links;
mod polls;
mod present;
mod public;
mod publications;
mod records;
mod routes;
mod settings;
mod shows;
mod versions;

pub use agent::{AgentScope, agent_call};
pub use links::cleanup_links;
pub use present::PresentEnv;
pub use public::public_router;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRequestParts};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use time::OffsetDateTime;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{
    PRESENTATIONS_COMMENT, PRESENTATIONS_CREATE, PRESENTATIONS_DELETE, PRESENTATIONS_MANAGE,
    PRESENTATIONS_READ, PRESENTATIONS_SHARE, PRESENTATIONS_UPDATE,
};
use weldsuite_core_domain::drive_access::{DriveRole, can_edit};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, iso_timestamp, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};
use weldsuite_ports::FileStores;
use weldsuite_ports::collab::{CollabError, CollabRooms, RequestCollab, SLIDE_ENGINE, SLIDE_ROOM};

/// What the slides handlers share.
#[derive(Clone)]
pub struct SlidesState {
    pub events: EntityEventPublisher,
    /// The private bucket (checkpoints, versions, thumbnails). A request's
    /// [`FileStores`] wins.
    pub files: Option<FileStores>,
    /// The collab-rooms service. A request's [`RequestCollab`] wins.
    pub collab: Option<Arc<dyn CollabRooms>>,
    /// The master database (account pictures in the room).
    pub master: Option<PgPool>,
    /// Shows, publications and the public routes.
    pub present: PresentEnv,
}

impl std::fmt::Debug for SlidesState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SlidesState")
            .field("collab", &self.collab.is_some())
            .finish_non_exhaustive()
    }
}

/// The largest request `POST /api/presentations` reads: the snapshot limit
/// (`PRESENTATION_SNAPSHOT_MAX_BYTES`, 32 MiB) with room to spare, so a larger
/// snapshot still gets the route's own 400.
const CREATE_BODY_LIMIT: usize = 40 * 1024 * 1024;

/// `/api/presentations`, to nest under `/api` behind the session, tenant
/// database, licence and flag layers. Each route carries its permission.
pub fn router<S, Q>(state: SlidesState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([PRESENTATIONS_READ]);
    let update = || gate.require([PRESENTATIONS_UPDATE]);
    let share = || gate.require([PRESENTATIONS_SHARE]);
    Router::new()
        .route("/settings", get(settings::get).route_layer(read()))
        .route(
            "/settings",
            put(settings::put).route_layer(gate.require([PRESENTATIONS_MANAGE])),
        )
        .route(
            "/generate",
            post(ai::generate).route_layer(gate.require([PRESENTATIONS_CREATE])),
        )
        .route("/{id}/ai", post(ai::assist).route_layer(update()))
        .route("/shows", get(shows::by_session).route_layer(read()))
        .route("/shows/{show_id}", get(shows::detail).route_layer(read()))
        .route(
            "/shows/{show_id}",
            patch(shows::update).route_layer(share()),
        )
        .route(
            "/shows/{show_id}/responses",
            get(shows::results).route_layer(share()),
        )
        .route(
            "/shows/{show_id}/token",
            post(shows::token).route_layer(read()),
        )
        .route(
            "/shows/{show_id}/deck",
            get(shows::deck).route_layer(read()),
        )
        .route("/{id}/shows", post(shows::start).route_layer(share()))
        .route("/{id}/shows", get(shows::list).route_layer(read()))
        .route(
            "/{id}/publication",
            get(publications::get).route_layer(read()),
        )
        .route(
            "/{id}/publication/deck",
            get(publications::deck).route_layer(read()),
        )
        .route(
            "/{id}/publication/media/{file_id}",
            get(publications::media).route_layer(read()),
        )
        .route(
            "/{id}/publication",
            put(publications::put).route_layer(share()),
        )
        .route(
            "/{id}/publication",
            axum::routing::delete(publications::remove).route_layer(share()),
        )
        .route("/", get(routes::list).route_layer(read()))
        .route(
            "/",
            post(routes::create)
                .route_layer(gate.require([PRESENTATIONS_CREATE]))
                .layer(DefaultBodyLimit::max(CREATE_BODY_LIMIT)),
        )
        .route("/{id}", get(routes::detail).route_layer(read()))
        .route("/{id}", patch(routes::update).route_layer(update()))
        .route(
            "/{id}",
            axum::routing::delete(routes::remove).route_layer(gate.require([PRESENTATIONS_DELETE])),
        )
        .route("/{id}/session", post(routes::session).route_layer(read()))
        .route("/{id}/snapshot", get(routes::snapshot).route_layer(read()))
        .route(
            "/{id}/thumbnail",
            get(routes::thumbnail).route_layer(read()),
        )
        .route("/{id}/render", get(routes::render).route_layer(read()))
        .route("/{id}/versions", get(versions::list).route_layer(read()))
        .route(
            "/{id}/versions",
            post(versions::create).route_layer(update()),
        )
        .route(
            "/{id}/versions/{version_id}",
            patch(versions::rename).route_layer(update()),
        )
        .route(
            "/{id}/versions/{version_id}/snapshot",
            get(versions::snapshot).route_layer(read()),
        )
        .route(
            "/{id}/versions/{version_id}/restore",
            post(versions::restore).route_layer(update()),
        )
        .with_state(state)
}

/// Who is asking, in which workspace, with what permissions.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    pub(crate) permissions: Permissions,
    pub(crate) events: EventContext,
    /// The workspace is read-only.
    pub(crate) read_only: bool,
    /// `workspaces.id`: room names and bucket keys use it.
    pub(crate) workspace_id: String,
    files: Option<FileStores>,
    collab: Option<RequestCollab>,
    /// The master database, when the request has one.
    master: Option<PgPool>,
}

impl Caller {
    pub(crate) fn can(&self, key: &str) -> bool {
        self.permissions.has_any(&[key])
    }

    /// Not read-only, with `presentations:update`.
    pub(crate) fn may_update(&self) -> bool {
        !self.read_only && self.can(PRESENTATIONS_UPDATE)
    }

    /// An owner or editor on the file, who may update.
    pub(crate) fn may_edit(&self, role: DriveRole) -> bool {
        can_edit(Some(role)) && self.may_update()
    }

    /// May comment without editing: not read-only, with `presentations:comment`.
    pub(crate) fn may_comment(&self) -> bool {
        !self.read_only && self.can(PRESENTATIONS_COMMENT)
    }

    /// What the room lets the caller do on a deck: edit (owner or editor with
    /// `presentations:update`), comment (anyone else who may see it, with
    /// `presentations:comment`), or only view; a read-only workspace is view
    /// only.
    pub(crate) fn session_mode(&self, role: DriveRole) -> &'static str {
        if self.may_edit(role) {
            "edit"
        } else if self.may_comment() {
            "comment"
        } else {
            "view"
        }
    }

    /// The private bucket: the request's, else the state's.
    pub(crate) fn files(&self, state: &SlidesState) -> Result<FileStores, Refusal> {
        self.files
            .clone()
            .or_else(|| state.files.clone())
            .ok_or_else(|| {
                tracing::error!("[slides-api] no bucket");
                ApiError::internal().into()
            })
    }

    /// The master database: the request's, else the state's.
    pub(crate) fn master(&self, state: &SlidesState) -> Option<PgPool> {
        self.master.clone().or_else(|| state.master.clone())
    }

    fn collab(&self, state: &SlidesState) -> Option<Arc<dyn CollabRooms>> {
        self.collab
            .as_ref()
            .map(|request| Arc::clone(&request.0))
            .or_else(|| state.collab.clone())
    }

    /// `SLIDE_ROOM.get(idFromName(name))[method](...args)`.
    pub(crate) async fn room(
        &self,
        state: &SlidesState,
        name: &str,
        method: &str,
        args: Value,
    ) -> Result<Value, Refusal> {
        self.call(state, SLIDE_ROOM, name, method, args).await
    }

    /// The slides engine's `method` (`packages/domains/slides`).
    pub(crate) async fn engine(
        &self,
        state: &SlidesState,
        method: &str,
        args: Value,
    ) -> Result<Value, Refusal> {
        self.call(state, SLIDE_ENGINE, "", method, args).await
    }

    async fn call(
        &self,
        state: &SlidesState,
        binding: &str,
        name: &str,
        method: &str,
        args: Value,
    ) -> Result<Value, Refusal> {
        let Some(collab) = self.collab(state) else {
            return Err(ApiError::unavailable("Live editing is not configured").into());
        };
        collab
            .call(binding, name, method, args)
            .await
            .map_err(|error| match error {
                CollabError::Threw(message) => {
                    tracing::error!(%message, binding, method, "[slides-api] the room threw");
                    ApiError::internal().into()
                }
                CollabError::Unavailable(error) => {
                    tracing::error!(%error, binding, method, "[slides-api] collab-rooms unreachable");
                    ApiError::unavailable("Live editing is unavailable").into()
                }
            })
    }

    /// `publishEntityEvent({ c, entityType, action, entityId, data })`.
    pub(crate) fn publish(&self, state: &SlidesState, event: EventName, id: &str, data: &Value) {
        publish_entity_event(&state.events, &self.events, event, id, data);
    }

    /// The same, with `changes`.
    pub(crate) fn publish_changes(
        &self,
        state: &SlidesState,
        event: EventName,
        id: &str,
        data: &Value,
        changes: Map<String, Value>,
    ) {
        let entity =
            weldsuite_events::EntityEvent::new(event, id, data.clone()).with_changes(changes);
        state.events.publish(&self.events, entity);
    }
}

/// Behind the session, tenant database and permission layers; without them
/// it is a routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let auth = parts.extensions.get::<AuthContext>();
        let tenant = parts.extensions.get::<Tenant>();
        let permissions = parts.extensions.get::<Permissions>();
        let caller =
            if let (Some(auth), Some(tenant), Some(permissions)) = (auth, tenant, permissions) {
                Ok(Self {
                    db: tenant.db.clone(),
                    user_id: auth.user_id.clone(),
                    permissions: permissions.clone(),
                    events: EventContext::for_request(auth, tenant),
                    read_only: tenant.read_only_reason().is_some(),
                    workspace_id: tenant.workspace_id.clone(),
                    files: parts.extensions.get::<FileStores>().cloned(),
                    collab: parts.extensions.get::<RequestCollab>().cloned(),
                    master: parts
                        .extensions
                        .get::<weldsuite_db::MasterDb>()
                        .map(|master| master.0.clone()),
                })
            } else {
                tracing::error!("slides: a route without the session, tenant or permission layer");
                Err(ApiError::internal())
            };
        std::future::ready(caller)
    }
}

/// A route's answer off the happy path: a response the route writes itself
/// (400, 403, 404, 409, a validation failure), or an unexpected error (500).
pub(crate) enum Refusal {
    Response(Box<Response>),
    Database(sea_orm::DbErr),
}

impl From<sea_orm::DbErr> for Refusal {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Database(error)
    }
}

/// A call into a crate not converted to the ORM yet.
impl From<sqlx::Error> for Refusal {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(weldsuite_db::orm_error(error))
    }
}

impl From<ApiError> for Refusal {
    fn from(error: ApiError) -> Self {
        Self::Response(Box::new(error.into_response()))
    }
}

impl Refusal {
    pub(crate) fn not_found(resource: &str, id: &str) -> Self {
        ApiError::not_found(resource, Some(id)).into()
    }

    pub(crate) fn forbidden(message: &str) -> Self {
        ApiError::forbidden().with_message(message).into()
    }

    pub(crate) fn respond(self) -> Response {
        match self {
            Self::Response(response) => *response,
            Self::Database(error) => {
                tracing::error!(%error, "[slides-api] a query failed");
                ApiError::internal().into_response()
            }
        }
    }
}

/// The handler's result as a response.
pub(crate) fn answer(result: Result<Response, Refusal>) -> Response {
    result.unwrap_or_else(Refusal::respond)
}

/// `new Date()` as the text the drive file takes.
pub(crate) fn now() -> String {
    iso_timestamp(OffsetDateTime::now_utc())
}

/// `zValidator('json', schema)`: the body read by `read`, or the 400 (bad
/// JSON, or the schema's issues).
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Refusal> {
    let rejected = |response: Response| Refusal::Response(Box::new(response));
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| rejected(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| rejected(invalid.into_response()))?;
    value.ok_or_else(|| ApiError::internal().into())
}

/// `zValidator('query', schema)`.
pub(crate) fn validate_query<T>(
    raw: Option<&str>,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Refusal> {
    let query = weldsuite_kit::validation::query_values(raw);
    let mut issues = Issues::default();
    let value = read(&mut issues, &query);
    issues
        .finish()
        .map_err(|invalid| Refusal::Response(Box::new(invalid.into_response())))?;
    Ok(value)
}

/// The same colour for a person in every deck.
pub(crate) fn color_for(user_id: &str) -> &'static str {
    const PALETTE: [&str; 10] = [
        "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#65a30d",
        "#4f46e5", "#ca8a04",
    ];
    let hash = user_id.encode_utf16().fold(0u32, |hash, unit| {
        hash.wrapping_mul(31).wrapping_add(u32::from(unit))
    });
    PALETTE[(hash % 10) as usize]
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use serde_json::json;
    use weldsuite_ports::BoxFuture;

    use super::*;

    #[test]
    fn colours_match_the_other_rooms() {
        // The same hash as the docs and board rooms, so a person keeps one
        // colour across the office apps.
        for (user, colour) in [
            ("", "#2563eb"),
            ("a", "#65a30d"),
            ("user_alice", "#4f46e5"),
            ("user_bob", "#dc2626"),
            ("été", "#16a34a"),
        ] {
            assert_eq!(color_for(user), colour, "{user}");
        }
    }

    /// A collab-rooms service that records its calls and answers a fixed value.
    struct FakeRooms {
        calls: Mutex<Vec<(String, String, String, Value)>>,
        answer: Result<Value, String>,
    }

    impl CollabRooms for FakeRooms {
        fn call<'a>(
            &'a self,
            binding: &'a str,
            name: &'a str,
            method: &'a str,
            args: Value,
        ) -> BoxFuture<'a, Result<Value, CollabError>> {
            self.calls.lock().expect("lock").push((
                binding.to_owned(),
                name.to_owned(),
                method.to_owned(),
                args,
            ));
            let answer = self.answer.clone().map_err(CollabError::Threw);
            Box::pin(async move { answer })
        }
    }

    fn rooms(answer: Result<Value, String>) -> Arc<FakeRooms> {
        Arc::new(FakeRooms {
            calls: Mutex::new(Vec::new()),
            answer,
        })
    }

    fn state(rooms: &Arc<FakeRooms>) -> SlidesState {
        SlidesState {
            events: EntityEventPublisher::new(None, weldsuite_events::TaskTracker::default()),
            files: None,
            collab: Some(Arc::clone(rooms) as Arc<dyn CollabRooms>),
            master: None,
            present: PresentEnv::default(),
        }
    }

    fn caller(keys: &[&str], read_only: bool) -> Caller {
        Caller {
            db: PgPool::connect_lazy("postgres://localhost/none").expect("lazy pool"),
            user_id: "user_1".to_owned(),
            permissions: Permissions::new(
                weldsuite_permissions::ResolvedPermissions {
                    permissions: keys.iter().map(|key| (*key).to_owned()).collect(),
                    ..Default::default()
                },
                None,
                false,
                "user_1".to_owned(),
            ),
            events: EventContext::new("ws_1", "user_1", weldsuite_events::EventSource::Api),
            read_only,
            workspace_id: "ws_1".to_owned(),
            files: None,
            collab: None,
            master: None,
        }
    }

    #[tokio::test]
    async fn rooms_and_engines_are_called_on_their_bindings() {
        let fake = rooms(Ok(json!({ "ok": true })));
        let state = state(&fake);
        let caller = caller(&[], false);
        caller
            .room(&state, "ws_1:prs_1", "snapshot", json!([{ "a": 1 }]))
            .await
            .map_err(|_| ())
            .expect("room");
        caller
            .engine(&state, "newPresentation", json!([null, null]))
            .await
            .map_err(|_| ())
            .expect("engine");
        let calls = fake.calls.lock().expect("lock");
        assert_eq!(calls[0].0, "SLIDE_ROOM");
        assert_eq!(calls[0].1, "ws_1:prs_1");
        assert_eq!(calls[0].2, "snapshot");
        assert_eq!(calls[1].0, "SLIDE_ENGINE");
        assert_eq!(calls[1].1, "");
    }

    #[tokio::test]
    async fn a_room_that_throws_is_a_500() {
        let fake = rooms(Err("boom".to_owned()));
        let state = state(&fake);
        let response = match caller(&[], false)
            .room(&state, "n", "snapshot", json!([]))
            .await
        {
            Ok(_) => panic!("the room threw"),
            Err(refusal) => refusal.respond(),
        };
        assert_eq!(response.status(), http::StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[tokio::test]
    async fn without_collab_rooms_live_editing_is_unavailable() {
        let state = SlidesState {
            events: EntityEventPublisher::new(None, weldsuite_events::TaskTracker::default()),
            files: None,
            collab: None,
            master: None,
            present: PresentEnv::default(),
        };
        let response = match caller(&[], false)
            .room(&state, "n", "snapshot", json!([]))
            .await
        {
            Ok(_) => panic!("no rooms"),
            Err(refusal) => refusal.respond(),
        };
        assert_eq!(response.status(), http::StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn the_session_mode_follows_the_role_and_the_permissions() {
        let editor = caller(&[PRESENTATIONS_UPDATE, PRESENTATIONS_COMMENT], false);
        assert_eq!(editor.session_mode(DriveRole::Owner), "edit");
        assert_eq!(editor.session_mode(DriveRole::Editor), "edit");
        // A Drive viewer who holds the update permission comments.
        assert_eq!(editor.session_mode(DriveRole::Viewer), "comment");
        let commenter = caller(&[PRESENTATIONS_COMMENT], false);
        assert_eq!(commenter.session_mode(DriveRole::Editor), "comment");
        let reader = caller(&[PRESENTATIONS_READ], false);
        assert_eq!(reader.session_mode(DriveRole::Owner), "view");
        // A read-only workspace is view only.
        let frozen = caller(&[PRESENTATIONS_UPDATE, PRESENTATIONS_COMMENT], true);
        assert_eq!(frozen.session_mode(DriveRole::Owner), "view");
    }
}
