//! `GET/PUT /api/presentations/settings`: Settings → Apps → WeldSlides.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::PRESENTATION_SETTINGS_UPDATED;
use weldsuite_kit::{ApiError, Data};

use crate::links;
use crate::present::{load_settings, object_body, save_settings};
use crate::{Caller, Refusal, SlidesState, answer};

/// Read by any member: the app's screens need the defaults.
pub(crate) async fn get(caller: Caller) -> Response {
    answer(
        async {
            let settings = load_settings(&caller.db).await?;
            Ok(Data(settings).into_response())
        }
        .await,
    )
}

fn size(value: &Value, name: &str) -> Result<f64, Refusal> {
    value
        .as_f64()
        .filter(|size| (100.0..=10_000.0).contains(size))
        .ok_or_else(|| ApiError::bad_request(format!("{name} must be 100 to 10000")).into())
}

/// A partial update: what is absent stays.
pub(crate) async fn put(State(state): State<SlidesState>, caller: Caller, body: Bytes) -> Response {
    answer(
        async {
            if caller.read_only {
                return Err(Refusal::forbidden("This workspace is read-only"));
            }
            let patch = object_body(&body)?;
            let mut settings = load_settings(&caller.db).await?;
            let was_public = settings.allow_public_links;
            if let Some(value) = patch.get("defaultWidth") {
                settings.default_width = size(value, "defaultWidth")?;
            }
            if let Some(value) = patch.get("defaultHeight") {
                settings.default_height = size(value, "defaultHeight")?;
            }
            if let Some(value) = patch.get("defaultTheme") {
                let theme = value
                    .as_str()
                    .filter(|theme| theme.chars().count() <= 255)
                    .ok_or_else(|| ApiError::bad_request("defaultTheme must be text"))?;
                theme.clone_into(&mut settings.default_theme);
            }
            for (name, slot) in [
                ("allowPublicLinks", &mut settings.allow_public_links),
                (
                    "allowAnonymousAudiences",
                    &mut settings.allow_anonymous_audiences,
                ),
            ] {
                if let Some(value) = patch.get(name) {
                    *slot = value.as_bool().ok_or_else(|| {
                        ApiError::bad_request(format!("{name} must be true or false"))
                    })?;
                }
            }
            if let Some(value) = patch.get("audienceLimit") {
                settings.audience_limit = value
                    .as_u64()
                    .and_then(|limit| u32::try_from(limit).ok())
                    .filter(|limit| *limit <= 1_000_000)
                    .ok_or_else(|| ApiError::bad_request("audienceLimit must be 0 to 1000000"))?;
            }
            save_settings(&caller.db, &settings, &caller.user_id).await?;
            if was_public && !settings.allow_public_links {
                // Public links stop working at once; the decks stay shared in
                // the workspace.
                if let Some(master) = caller.master(&state) {
                    links::revoke_public_publications(&master, &caller.workspace_id).await?;
                }
                crate::publications::demote_public(&caller.db).await?;
            }
            caller.publish(
                &state,
                PRESENTATION_SETTINGS_UPDATED,
                &caller.workspace_id,
                &json!({
                    "defaultWidth": settings.default_width,
                    "defaultHeight": settings.default_height,
                    "defaultTheme": settings.default_theme,
                    "allowPublicLinks": settings.allow_public_links,
                    "allowAnonymousAudiences": settings.allow_anonymous_audiences,
                    "audienceLimit": settings.audience_limit,
                }),
            );
            Ok(Data(settings).into_response())
        }
        .await,
    )
}
