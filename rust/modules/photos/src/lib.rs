//! WeldPhotos: `/api/photos`.
//!
//! A photo or video is a `files` row (`entity_type` `photo`), so the
//! workspace's storage limit counts it and WeldDrive's 30-day purge clears its
//! trash, plus a `photos` row with what the timeline needs: when it was taken,
//! its size, its camera and its two small pictures. The id is the file's.
//!
//! **Who sees a photo.** Its owner, and nobody else until the owner puts it in
//! an album others can see. An album is `private`, shared with chosen `people`
//! or open to the `workspace`; its owner may let the others add photos of
//! their own. No role, OWNER and ADMIN included, sees more than that. What the
//! caller cannot see is a 404.
//!
//! **Pictures.** The client makes the small pictures (it has the photo decoded
//! already) and sends them after the photo itself, so the server never decodes
//! an image. The original goes up through the upload broker
//! (`/api/storage`, folder `photos`), which also reserves its storage.
//!
//! **Dates.** `takenAt` is the wall clock of where the photo was taken, sent
//! and shown as if it were UTC: a photo of 23:50 on holiday stays on that day.

mod albums;
mod photos;
mod pictures;
mod records;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRequestParts};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use http::header::{CONTENT_TYPE, HOST};
use http::request::Parts;
use serde_json::{Map, Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{
    PHOTOS_CREATE, PHOTOS_DELETE, PHOTOS_READ, PHOTOS_UPDATE,
};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, Presence, json_body, query_values};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{FileStores, PortError};

/// What the handlers share.
#[derive(Debug, Clone)]
pub struct PhotosState {
    pub events: EntityEventPublisher,
    /// The private bucket; every photo and picture is in it.
    pub files: Option<FileStores>,
    /// The master database, for the due index of the trash purge.
    pub master: Option<PgPool>,
}

/// The most photos one request changes.
pub(crate) const MAX_IDS: usize = 200;

/// `/api/photos`, to nest under `/api` behind the session, tenant database,
/// licence and flag layers. Each route carries its permission.
pub fn router<S, Q>(state: PhotosState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([PHOTOS_READ]);
    let create = || gate.require([PHOTOS_CREATE]);
    let update = || gate.require([PHOTOS_UPDATE]);
    let delete = || gate.require([PHOTOS_DELETE]);
    Router::new()
        .route("/", get(photos::list).route_layer(read()))
        .route("/", post(photos::create).route_layer(create()))
        .route("/months", get(photos::months).route_layer(read()))
        .route("/known", post(photos::known).route_layer(create()))
        .route("/favorite", post(photos::favorite).route_layer(update()))
        .route("/trash", post(photos::trash).route_layer(delete()))
        .route("/restore", post(photos::restore).route_layer(delete()))
        .route("/purge", post(photos::purge).route_layer(delete()))
        .route("/albums", get(albums::list).route_layer(read()))
        .route("/albums", post(albums::create).route_layer(update()))
        .route("/albums/{id}", get(albums::detail).route_layer(read()))
        .route(
            "/albums/{id}",
            axum::routing::patch(albums::update).route_layer(update()),
        )
        .route(
            "/albums/{id}",
            axum::routing::delete(albums::remove).route_layer(update()),
        )
        .route(
            "/albums/{id}/add",
            post(albums::add_photos).route_layer(update()),
        )
        .route(
            "/albums/{id}/remove",
            post(albums::remove_photos).route_layer(update()),
        )
        .route("/{id}", get(photos::detail).route_layer(read()))
        .route(
            "/{id}",
            axum::routing::patch(photos::update).route_layer(update()),
        )
        .route(
            "/{id}/picture/{size}",
            post(pictures::store)
                .route_layer(create())
                .layer(DefaultBodyLimit::max(pictures::MAX_PICTURE_BYTES + 1)),
        )
        .with_state(state)
}

/// Who is asking, and in which workspace.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    pub(crate) workspace_id: String,
    /// Object keys are `workspaces/<org>/…`.
    pub(crate) org_id: String,
    /// The request's origin, which private objects are served from.
    pub(crate) origin: String,
    events: EventContext,
}

impl Caller {
    pub(crate) fn publish(&self, state: &PhotosState, event: EventName, id: &str, data: &Value) {
        publish_entity_event(&state.events, &self.events, event, id, data);
    }

    /// What every one of this workspace's photo objects starts with.
    pub(crate) fn key_prefix(&self) -> String {
        format!("workspaces/{}/photos/", self.org_id)
    }

    /// Where a private object is served (`GET /api/storage/private/*`).
    pub(crate) fn object_url(&self, key: &str) -> String {
        let path: Vec<String> = key.split('/').map(encode_segment).collect();
        format!("{}/api/storage/private/{}", self.origin, path.join("/"))
    }
}

/// A path segment, everything but the unreserved characters escaped.
fn encode_segment(text: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// The origin as the client reached it: the ingress' forwarded headers, else
/// the `Host` header over HTTP.
fn request_origin(headers: &HeaderMap) -> String {
    let header = |name: &str| {
        headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(',').next())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    let host = header("x-forwarded-host")
        .or_else(|| header(HOST.as_str()))
        .unwrap_or("localhost");
    let scheme = header("x-forwarded-proto").unwrap_or("http");
    let host = match (scheme, host.rsplit_once(':')) {
        ("http", Some((name, "80"))) | ("https", Some((name, "443"))) => name,
        _ => host,
    };
    format!("{scheme}://{}", host.to_ascii_lowercase())
}

/// Behind the session and tenant database layers; without them it is a
/// routing mistake (500). A workspace API key has no photos, so it is a 401.
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let auth = parts.extensions.get::<AuthContext>();
        let tenant = parts.extensions.get::<Tenant>();
        let caller = match (auth, tenant) {
            (Some(auth), Some(_)) if auth.user_id.is_empty() => Err(ApiError::unauthorized()),
            (Some(auth), Some(tenant)) => match tenant.clerk_org_id.clone() {
                Some(org_id) if !org_id.is_empty() => Ok(Self {
                    db: tenant.db.clone(),
                    user_id: auth.user_id.clone(),
                    workspace_id: tenant.workspace_id.clone(),
                    org_id,
                    origin: request_origin(&parts.headers),
                    events: EventContext::for_request(auth, tenant),
                }),
                _ => Err(ApiError::org_required()),
            },
            _ => {
                tracing::error!("photos: a route without the session or tenant layer");
                Err(ApiError::internal())
            }
        };
        std::future::ready(caller)
    }
}

/// Why a handler stopped.
#[derive(Debug)]
pub(crate) enum Refusal {
    Response(Box<Response>),
    Database(sea_orm::DbErr),
    Storage(PortError),
}

impl From<ApiError> for Refusal {
    fn from(error: ApiError) -> Self {
        Self::Response(Box::new(error.into_response()))
    }
}

impl From<sea_orm::DbErr> for Refusal {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<sqlx::Error> for Refusal {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(weldsuite_db::orm_error(error))
    }
}

impl From<PortError> for Refusal {
    fn from(error: PortError) -> Self {
        Self::Storage(error)
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Self::Response(response) => *response,
            Self::Database(error) => {
                tracing::error!(%error, "photos: a query failed");
                ApiError::internal().into_response()
            }
            Self::Storage(error) => {
                tracing::error!(%error, "photos: the file store failed");
                ApiError::internal().into_response()
            }
        }
    }
}

pub(crate) type Outcome = Result<Response, Refusal>;

pub(crate) fn not_found(resource: &str, id: &str) -> Refusal {
    ApiError::not_found(resource, Some(id)).into()
}

/// The body read by `read`, or the 400.
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> Option<T>,
) -> Result<T, Refusal> {
    let refuse = |response: Response| Refusal::Response(Box::new(response));
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| refuse(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues
        .object(&body)
        .and_then(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| refuse(invalid.into_response()))?;
    value.ok_or_else(|| ApiError::internal().into())
}

/// The query string read by `read`, or the 400.
pub(crate) fn validate_query<T>(
    raw: Option<&str>,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Refusal> {
    let query = query_values(raw);
    let mut issues = Issues::default();
    let value = read(&mut issues, &query);
    issues
        .finish()
        .map_err(|invalid| Refusal::Response(Box::new(invalid.into_response())))?;
    Ok(value)
}

/// `{ "ids": […] }`: one to [`MAX_IDS`] photos, each once.
pub(crate) fn read_ids(headers: &HeaderMap, body: &Bytes) -> Result<Vec<String>, Refusal> {
    validate(headers, body, ids_of)
}

pub(crate) fn ids_of(issues: &mut Issues, body: &Map<String, Value>) -> Option<Vec<String>> {
    let mut ids = issues
        .list(
            body,
            "ids",
            Presence::Required,
            Some(1),
            Some(MAX_IDS),
            read_id,
        )
        .into_option()?;
    ids.sort_unstable();
    ids.dedup();
    Some(ids)
}

/// An id in a list.
pub(crate) fn read_id(issues: &mut Issues, item: &Value) -> Option<String> {
    issues.item_text(
        item,
        weldsuite_kit::validation::Text::length(Some(1), Some(255)),
    )
}

/// `{ "data": { "ids": […] } }`: the photos a request changed.
pub(crate) fn changed(ids: &[String]) -> Response {
    weldsuite_kit::Data(json!({ "ids": ids })).into_response()
}
