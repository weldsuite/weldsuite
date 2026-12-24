//! Workspaces of private people: the Free, Personal, Duo and Family plans.
//!
//! Their plan row says `"audience": "personal"` in `plans.features`. In such
//! a workspace a member's files are their own: a new file is private until it
//! is shared, and no role opens someone else's private file
//! (`weldsuite_core_domain::drive_access`).
//!
//! Those rules run on a tenant pool alone, in many crates and jobs, while the
//! plan is in the master database. [`crate::Workspaces`] reads it when it
//! resolves the workspace and marks the pool it hands out, so every reader of
//! that pool applies the same rule and none has to be told. The mark is the
//! connections' `application_name`, which also shows in `pg_stat_activity`.

use serde_json::Value;
use sqlx::PgPool;

/// The `application_name` of a personal workspace's connections. Public for
/// tests, which open their tenant pool themselves.
pub const PERSONAL_APPLICATION_NAME: &str = "weldsuite-personal";

/// Whether a plan with these features is for private people: `audience` is
/// `personal`, next to `limits` or in it. Any other plan is a business plan.
pub fn plan_is_personal(features: Option<&Value>) -> bool {
    let personal = |value: &Value| value["audience"].as_str() == Some("personal");
    features.is_some_and(|features| personal(features) || personal(&features["limits"]))
}

/// Whether `db`, a tenant pool from [`crate::Workspaces::tenant`], belongs to
/// a workspace on a plan for private people.
pub fn is_personal_workspace(db: &PgPool) -> bool {
    db.connect_options().get_application_name() == Some(PERSONAL_APPLICATION_NAME)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn only_a_plan_that_says_so_is_personal() {
        assert!(plan_is_personal(Some(&json!({ "audience": "personal" }))));
        assert!(plan_is_personal(Some(
            &json!({ "limits": { "audience": "personal" } })
        )));
        for features in [
            json!({}),
            json!(null),
            json!({ "audience": "business" }),
            json!({ "audience": true }),
            json!({ "limits": { "apps": ["weldmail"] } }),
        ] {
            assert!(!plan_is_personal(Some(&features)), "{features}");
        }
        assert!(!plan_is_personal(None));
    }
}
