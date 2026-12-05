//! What the show, publication and public routes share: the environment they
//! need beyond the deck routes (cache, realtime, the workspace directory, the
//! token secret), the live state of a show in the cache, rate limits, and the
//! workspace's WeldSlides settings.

use std::sync::Arc;
use std::time::Duration;

use axum::response::{IntoResponse, Response};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use weldsuite_db::{PgPool, Workspaces, orm};
use weldsuite_kit::ApiError;
use weldsuite_ports::{DynCache, DynRealtimePublisher, RealtimeMessage, Room};
use weldsuite_schema::tenant::system_settings;
use weldsuite_slides_domain::{SHOW_TTL_SECONDS, ShowLive, show_key};

use crate::Refusal;

/// The `system_settings` key the workspace's WeldSlides settings live under.
pub(crate) const SETTINGS_KEY: &str = "weldslides.settings";

/// The environment of presenting and publishing. Everything is optional: a
/// build without a token secret or a cache answers 503 on those routes.
#[derive(Clone, Default)]
pub struct PresentEnv {
    pub cache: Option<Arc<dyn DynCache>>,
    pub realtime: Option<Arc<dyn DynRealtimePublisher>>,
    /// Opens a workspace's database from a public route.
    pub workspaces: Option<Arc<Workspaces>>,
    /// Proxies in front of the server, for `X-Forwarded-For`.
    pub trusted_proxies: usize,
    /// `PRESENT_PORTAL_PUBLIC_URL`.
    pub portal_url: Option<String>,
    /// `PRESENT_TOKEN_SECRET`: signs audience tokens, derives publication
    /// tokens, keys password hashes.
    pub token_secret: Option<String>,
    pub ai: Option<weldsuite_ai::Ai>,
}

impl PresentEnv {
    pub(crate) fn secret(&self) -> Result<&str, Refusal> {
        self.token_secret
            .as_deref()
            .filter(|secret| !secret.is_empty())
            .ok_or_else(|| ApiError::unavailable("Presenting is not configured").into())
    }

    pub(crate) fn cache(&self) -> Result<&Arc<dyn DynCache>, Refusal> {
        self.cache
            .as_ref()
            .ok_or_else(|| ApiError::unavailable("Presenting is not configured").into())
    }

    /// The portal's address without a trailing slash.
    pub(crate) fn portal(&self) -> Option<&str> {
        self.portal_url
            .as_deref()
            .map(|url| url.trim_end_matches('/'))
            .filter(|url| !url.is_empty())
    }

    pub(crate) async fn live(&self, show_id: &str) -> Option<ShowLive> {
        let cache = self.cache.as_ref()?;
        let text = cache.get_boxed(&show_key(show_id)).await.ok()??;
        serde_json::from_str(&text).ok()
    }

    pub(crate) async fn put_live(&self, live: &ShowLive) -> Result<(), Refusal> {
        let cache = self.cache()?;
        let text = serde_json::to_string(live).map_err(|_| ApiError::internal())?;
        cache
            .put_boxed(
                &show_key(&live.show_id),
                &text,
                Some(Duration::from_secs(SHOW_TTL_SECONDS)),
            )
            .await
            .map_err(|error| {
                tracing::error!(%error, "[slides-api] writing a show's state failed");
                Refusal::from(ApiError::internal())
            })
    }

    pub(crate) async fn drop_live(&self, show_id: &str) {
        if let Some(cache) = &self.cache {
            let _ = cache.delete_boxed(&show_key(show_id)).await;
        }
    }

    /// A message to everyone in a show's room.
    pub(crate) async fn broadcast(&self, show_id: &str, payload: Value) {
        if let Some(realtime) = &self.realtime {
            let message = RealtimeMessage::room(Room::Show, show_id, payload);
            if let Err(error) = realtime.publish_boxed(&message).await {
                tracing::warn!(%error, "[slides-api] a show broadcast failed");
            }
        }
    }
}

pub(crate) fn now_secs() -> i64 {
    time::OffsetDateTime::now_utc().unix_timestamp()
}

/// An error answer with a code of our own.
pub(crate) fn failure(status: StatusCode, code: &'static str, message: &str) -> Response {
    ApiError::new(status, code, message).into_response()
}

/// The caller's address: the `X-Forwarded-For` entry `trusted_proxies` from
/// the right, when it looks like an address.
pub(crate) fn client_ip(headers: &HeaderMap, trusted_proxies: usize) -> Option<String> {
    let hops: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .filter(|hop| !hop.is_empty())
        .collect();
    hops.len()
        .checked_sub(trusted_proxies.max(1))
        .and_then(|at| hops.get(at))
        .filter(|ip| {
            (2..=45).contains(&ip.len())
                && ip
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() || matches!(b, b'.' | b':'))
        })
        .map(|ip| (*ip).to_owned())
}

/// The 429 when `key` has used up `max` hits in its window.
pub(crate) async fn limited(
    env: &PresentEnv,
    key: &str,
    max: i64,
    window_seconds: u64,
) -> Option<Response> {
    let cache = env.cache.as_ref()?;
    let window = u64::try_from(now_secs()).unwrap_or(0) / window_seconds;
    let counter = format!("present:rl:{key}:{window}");
    match cache
        .increment_boxed(&counter, 1, Some(Duration::from_secs(window_seconds * 2)))
        .await
    {
        Ok(count) if count > max => {
            let mut response = failure(
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMITED",
                "Too many requests",
            );
            let wait = window_seconds - u64::try_from(now_secs()).unwrap_or(0) % window_seconds;
            if let Ok(value) = HeaderValue::from_str(&wait.to_string()) {
                response.headers_mut().insert("retry-after", value);
            }
            Some(response)
        }
        Ok(_) => None,
        Err(error) => {
            tracing::warn!(%error, "[slides-api] a rate limit failed");
            None
        }
    }
}

/// Settings → Apps → WeldSlides.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Settings {
    pub default_width: f64,
    pub default_height: f64,
    pub default_theme: String,
    pub allow_public_links: bool,
    pub allow_anonymous_audiences: bool,
    pub audience_limit: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            default_width: 960.0,
            default_height: 540.0,
            default_theme: String::new(),
            allow_public_links: true,
            allow_anonymous_audiences: true,
            audience_limit: 0,
        }
    }
}

/// The workspace's settings, the defaults where none are stored.
pub(crate) async fn load_settings(db: &PgPool) -> Result<Settings, DbErr> {
    let row = system_settings::Entity::find()
        .filter(system_settings::Column::Key.eq(SETTINGS_KEY))
        .one(&orm(db))
        .await?;
    Ok(row
        .and_then(|row| row.value)
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default())
}

/// Stores the settings.
pub(crate) async fn save_settings(
    db: &PgPool,
    settings: &Settings,
    user_id: &str,
) -> Result<(), DbErr> {
    use system_settings::Column;
    let value = serde_json::to_value(settings).unwrap_or(Value::Null);
    system_settings::Entity::insert(system_settings::ActiveModel {
        id: Set(weldsuite_kit::generate_id("set")),
        key: Set(SETTINGS_KEY.to_owned()),
        category: Set("weldslides".to_owned()),
        value: Set(Some(value)),
        data_type: Set(Some("json".to_owned())),
        updated_by: Set(Some(user_id.to_owned())),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(Column::Key)
            .update_columns([Column::Value, Column::UpdatedBy])
            .value(
                Column::UpdatedAt,
                sea_orm::sea_query::Expr::current_timestamp(),
            )
            .to_owned(),
    )
    .exec_without_returning(&orm(db))
    .await?;
    Ok(())
}

/// The JSON object a request sent.
pub(crate) fn object_body(body: &[u8]) -> Result<Map<String, Value>, Refusal> {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(fields)) => Ok(fields),
        _ => Err(ApiError::bad_request("Send a JSON object").into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_caller_is_the_entry_the_trusted_proxy_added() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("6.6.6.6, 203.0.113.9"),
        );
        assert_eq!(client_ip(&headers, 1).as_deref(), Some("203.0.113.9"));
        assert_eq!(client_ip(&headers, 2).as_deref(), Some("6.6.6.6"));
        assert_eq!(client_ip(&headers, 3), None);
        assert_eq!(client_ip(&HeaderMap::new(), 1), None);
    }

    #[test]
    fn missing_settings_read_as_the_defaults() {
        let stored: Settings = serde_json::from_value(serde_json::json!({ "audienceLimit": 50 }))
            .expect("partial settings");
        assert_eq!(stored.audience_limit, 50);
        assert!(stored.allow_public_links);
        assert!((stored.default_width - 960.0).abs() < f64::EPSILON);
    }
}
