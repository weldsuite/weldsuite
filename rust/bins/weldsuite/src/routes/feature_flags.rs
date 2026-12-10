//! `GET /api/feature-flags` (`app-api/src/routes/feature-flags/index.ts`): the
//! client-visible flags for the caller. Reading your own flag set needs no
//! permission. Keep the keys in sync with `featureFlagsResponseSchema` in
//! `@weldsuite/app-api-client`.

use axum::response::{IntoResponse, Response};
use http::header::CACHE_CONTROL;
use serde_json::json;
use weldsuite_catalogs::flags::{
    CHAT_VISUALS_GALLERY, UPGRADE_BUTTON, WELDFLOW_MOVE_TASK, WELDHR_PAYROLL_DIGIPOORT,
    WELDMERGE_SECURITY,
};
use weldsuite_kit::Data;
use weldsuite_pipeline::Flags;

pub(crate) async fn list(flags: Flags) -> Response {
    let body = json!({
        "upgrade-button": flags.is_on(UPGRADE_BUTTON).await,
        "weldflow-move-task": flags.is_on(WELDFLOW_MOVE_TASK).await,
        // Payroll has no flag any more; always true, for platform builds from
        // before that which still read it to show the payroll pages.
        "weldhr-payroll": true,
        "weldhr-payroll-digipoort": flags.is_on(WELDHR_PAYROLL_DIGIPOORT).await,
        "chat-visuals-gallery": flags.is_on(CHAT_VISUALS_GALLERY).await,
        "weldmerge-security": flags.is_on(WELDMERGE_SECURITY).await,
    });
    // Never cached: a flag flip must take effect at once.
    ([(CACHE_CONTROL, "no-store")], Data(body)).into_response()
}
