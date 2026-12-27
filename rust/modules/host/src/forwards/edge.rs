//! The redirect service: every request to a forwarded host name, on a
//! listener of its own (`FORWARD_LISTEN`), so those hosts never reach the
//! platform's API or the SPA. Each host's `Ingress` routes to that
//! listener's port. The host is looked up in the master `domain_forwards`
//! (cached); one nobody forwards, or of a suspended workspace, is a 404.

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::{Request, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use weldsuite_custom_domains::normalize_host;
use weldsuite_db::{PgPool, Workspaces, orm};
use weldsuite_ports::DynCache;
use weldsuite_schema::master::domain_forwards;

use super::target::location;

/// How long a lookup stays cached; every change forgets it.
const CACHE_TTL: Duration = Duration::from_secs(60);
/// How long a browser may remember a permanent forward. Without a limit it
/// would keep one for good, also after the customer changed the target.
const PERMANENT: &str = "public, max-age=3600";

/// What the redirect service needs from the server.
#[derive(Clone)]
pub struct ForwardEdge {
    pub master: PgPool,
    pub workspaces: Arc<Workspaces>,
    pub cache: Option<Arc<dyn DynCache>>,
}

impl std::fmt::Debug for ForwardEdge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ForwardEdge").finish_non_exhaustive()
    }
}

/// The redirect service's router: every path is a forward.
pub fn forward_edge_router(edge: ForwardEdge) -> Router {
    Router::new().fallback(serve).with_state(edge)
}

/// A forwarded host as the redirect service sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    workspace_id: String,
    target_url: String,
    status_code: i32,
    keep_path: bool,
}

fn cache_key(host: &str) -> String {
    format!("host:forward:{host}")
}

async fn lookup(
    master: &PgPool,
    cache: Option<&Arc<dyn DynCache>>,
    host: &str,
) -> Result<Option<Entry>, DbErr> {
    let key = cache_key(host);
    if let Some(cache) = cache
        && let Ok(Some(raw)) = cache.get_boxed(&key).await
        && let Ok(entry) = serde_json::from_str::<Option<Entry>>(&raw)
    {
        return Ok(entry);
    }
    let entry = domain_forwards::Entity::find()
        .filter(domain_forwards::Column::Hostname.eq(host))
        .one(&orm(master))
        .await?
        .map(|row| Entry {
            workspace_id: row.workspace_id,
            target_url: row.target_url,
            status_code: row.status_code,
            keep_path: row.keep_path,
        });
    if let Some(cache) = cache
        && let Ok(raw) = serde_json::to_string(&entry)
        && let Err(error) = cache.put_boxed(&key, &raw, Some(CACHE_TTL)).await
    {
        tracing::warn!(%error, "[domain-forwards] the cache write failed");
    }
    Ok(entry)
}

/// Forgets what is cached of these host names.
pub(super) async fn forget(cache: Option<&Arc<dyn DynCache>>, hosts: &[String]) {
    let Some(cache) = cache else { return };
    for host in hosts {
        if let Err(error) = cache.delete_boxed(&cache_key(host)).await {
            tracing::warn!(%error, "[domain-forwards] the cache delete failed");
        }
    }
}

/// The host a request was sent to, lower case, without port or root dot.
fn request_host(request: &Request) -> Option<String> {
    let raw = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .or_else(|| request.uri().host())?;
    let name = match raw.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => raw,
    };
    Some(normalize_host(name)).filter(|host| !host.is_empty())
}

fn plain(status: StatusCode, text: &'static str) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], text).into_response()
}

fn redirect(entry: &Entry, path_and_query: &str) -> Response {
    let to = location(&entry.target_url, entry.keep_path, path_and_query);
    let Ok(to) = HeaderValue::from_str(&to) else {
        return plain(StatusCode::BAD_REQUEST, "Bad request");
    };
    let (status, caching) = if entry.status_code == 301 {
        (StatusCode::MOVED_PERMANENTLY, PERMANENT)
    } else {
        (StatusCode::FOUND, "no-store")
    };
    let mut response = status.into_response();
    let headers = response.headers_mut();
    headers.insert(header::LOCATION, to);
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(caching));
    response
}

async fn serve(State(edge): State<ForwardEdge>, request: Request) -> Response {
    const MISSING: &str = "There is no website at this address.";
    const UNAVAILABLE: &str = "This address can't be reached right now. Please try again later.";
    let Some(host) = request_host(&request) else {
        return plain(StatusCode::NOT_FOUND, MISSING);
    };
    let path_and_query = request
        .uri()
        .path_and_query()
        .map_or_else(|| "/".to_owned(), |pq| pq.as_str().to_owned());
    let entry = match lookup(&edge.master, edge.cache.as_ref(), &host).await {
        Ok(Some(entry)) => entry,
        Ok(None) => return plain(StatusCode::NOT_FOUND, MISSING),
        Err(error) => {
            tracing::error!(%error, "[domain-forwards] host lookup failed");
            return plain(StatusCode::SERVICE_UNAVAILABLE, UNAVAILABLE);
        }
    };
    // From the master database, cached: the tenant database stays closed.
    match edge.workspaces.tenant(&entry.workspace_id).await {
        Ok(tenant) if tenant.suspended => plain(StatusCode::NOT_FOUND, MISSING),
        Ok(_) => redirect(&entry, &path_and_query),
        Err(error) => {
            tracing::error!(%error, "[domain-forwards] workspace lookup failed");
            plain(StatusCode::SERVICE_UNAVAILABLE, UNAVAILABLE)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(status_code: i32) -> Entry {
        Entry {
            workspace_id: "ws_a".to_owned(),
            target_url: "https://new.nl/".to_owned(),
            status_code,
            keep_path: true,
        }
    }

    fn header_of(response: &Response, name: header::HeaderName) -> &str {
        response
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
    }

    #[test]
    fn permanent_and_temporary() {
        let permanent = redirect(&entry(301), "/a?b=c");
        assert_eq!(permanent.status(), StatusCode::MOVED_PERMANENTLY);
        assert_eq!(
            header_of(&permanent, header::LOCATION),
            "https://new.nl/a?b=c"
        );
        assert_eq!(header_of(&permanent, header::CACHE_CONTROL), PERMANENT);
        let temporary = redirect(&entry(302), "/");
        assert_eq!(temporary.status(), StatusCode::FOUND);
        assert_eq!(header_of(&temporary, header::CACHE_CONTROL), "no-store");
    }

    #[test]
    fn hosts_are_read_without_port_or_case() {
        let host = |value: &str| {
            let request = Request::builder()
                .header(header::HOST, value)
                .body(axum::body::Body::empty())
                .expect("request");
            request_host(&request)
        };
        assert_eq!(host("WWW.Old.nl:443").as_deref(), Some("www.old.nl"));
        assert_eq!(host("old.nl.").as_deref(), Some("old.nl"));
        assert_eq!(host(""), None);
    }
}
