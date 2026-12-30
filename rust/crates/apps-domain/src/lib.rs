//! WeldApps rules more than one module serves: the request bodies of
//! `@weldsuite/app-api-client/schemas/user-apps` (app-api's `/api/user-apps`
//! and external-api's `/v1/user-apps`, the CLI's surface), the manifest, the
//! scope grammar and set arithmetic, reserved app codes, bundle paths and
//! their content types, and the URL rules for lifecycle webhooks and preview
//! sessions.

pub mod adopt;
pub mod icon;
pub mod review;
pub mod schemas;
pub mod scopes;

/// The cache entry the bundle host keeps a code's bundle resolution in for a
/// minute (`uapp-assets:v2:<code>`). Whoever publishes, deactivates or
/// deletes an app drops it, so the next request serves the new state at once.
#[must_use]
pub fn asset_cache_key(code: &str) -> String {
    format!("uapp-assets:v2:{code}")
}
