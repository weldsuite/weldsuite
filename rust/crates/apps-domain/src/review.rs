//! When a new version of an app waits for staff review (ADR APPS-008), for
//! app-api's upload and external-api's (`weld app deploy`, connected
//! repositories) alike.

use serde_json::Value;

/// Whether a new version of `app` (a row as the routes answer it) stays a
/// draft until staff approve it. Once an app has been through review this
/// holds whatever its status is now; a rejected or resubmitted app goes back
/// to review. An official app, and one no review has ever decided on, goes
/// live on upload: nobody outside the owner's workspace can open the latter.
pub fn new_version_waits_for_review(app: &Value) -> bool {
    let text = |key: &str| app.get(key).and_then(Value::as_str).unwrap_or_default();
    if text("publisherType") == "weldsuite" {
        return false;
    }
    text("reviewStatus") == "approved" || app.get("reviewedAt").is_some_and(|at| !at.is_null())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn app(publisher: &str, visibility: &str, status: &str, reviewed: Option<&str>) -> Value {
        json!({
            "publisherType": publisher,
            "visibility": visibility,
            "reviewStatus": status,
            "reviewedAt": reviewed,
        })
    }

    #[test]
    fn a_new_version_waits_for_review_once_the_app_is_in_the_store() {
        let reviewed = Some("2026-01-01T00:00:00.000Z");
        for status in ["approved", "submitted", "rejected", "draft"] {
            assert!(
                new_version_waits_for_review(&app("community", "public", status, reviewed)),
                "{status}"
            );
        }
        assert!(new_version_waits_for_review(&app(
            "community",
            "public",
            "approved",
            None
        )));
    }

    #[test]
    fn an_app_that_was_never_reviewed_goes_live_on_upload() {
        for (visibility, status) in [("private", "draft"), ("public", "submitted")] {
            assert!(!new_version_waits_for_review(&app(
                "community",
                visibility,
                status,
                None
            )));
        }
    }

    #[test]
    fn an_official_app_goes_live_on_upload() {
        assert!(!new_version_waits_for_review(&app(
            "weldsuite",
            "public",
            "approved",
            Some("2026-01-01T00:00:00.000Z")
        )));
    }
}
