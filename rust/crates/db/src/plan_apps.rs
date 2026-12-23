//! The apps a workspace's plan includes (`plans.features.limits.apps`).
//!
//! A plan row that lists apps limits the workspaces on it to those, plus the
//! ones staff approved for a workspace (`workspace_app_access`, status
//! `approved`) and the apps on request only, whose own gate decides. A row
//! that doesn't list any, no plan at all and a partner-managed workspace
//! (its licence decides) are not limited here.

use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QuerySelect,
};
use serde_json::Value;
use sqlx::PgPool;
use weldsuite_catalogs::{app_store, store_app};
use weldsuite_permissions::normalize_app_code;
use weldsuite_schema::master::{plans, workspace_app_access, workspaces};

use crate::orm::orm;

/// An app's code as plans, licences and `api-modules.json` write it: the App
/// Store's `social` is `weldsocial`. A code no registry knows stays as it is.
pub fn canonical_app_code(code: &str) -> String {
    normalize_app_code(code).map_or_else(|| code.trim().to_lowercase(), str::to_owned)
}

/// Whether `apps` (canonical codes) includes `code`, in any spelling.
pub fn includes_app(apps: &[String], code: &str) -> bool {
    apps.contains(&canonical_app_code(code))
}

/// Whether `code` is one of WeldSuite's own apps, which plans list; a
/// workspace's own WeldApps and custom objects are never limited by a plan.
pub fn is_first_party(code: &str) -> bool {
    normalize_app_code(code).is_some() || store_app(code).is_some()
}

/// The apps a plan row lists (`features.limits.apps`), in canonical codes.
/// `None` when it lists none, or states them wrongly: a typo in a pricing
/// script never locks a workspace out of its apps.
pub fn plan_stated_apps(features: &Value) -> Option<Vec<String>> {
    let stated = features.get("limits")?.get("apps")?.as_array()?;
    let mut apps = Vec::with_capacity(stated.len());
    for code in stated {
        let code = canonical_app_code(code.as_str()?);
        if !apps.contains(&code) {
            apps.push(code);
        }
    }
    Some(apps)
}

/// The apps staff approved for the workspace, whatever its plan says.
async fn approved_apps(master: &PgPool, workspace_id: &str) -> Result<Vec<String>, DbErr> {
    workspace_app_access::Entity::find()
        .select_only()
        .column(workspace_app_access::Column::AppCode)
        .filter(workspace_app_access::Column::WorkspaceId.eq(workspace_id))
        .filter(workspace_app_access::Column::Status.eq("approved"))
        .into_tuple()
        .all(&orm(master))
        .await
}

/// `stated` with what a workspace may use beside its plan: the apps staff
/// approved for it, and every app on request only (`APP_ACCESS_REQUIRED` is
/// that app's own answer).
fn with_exceptions(mut stated: Vec<String>, approved: &[String]) -> Vec<String> {
    let on_request = app_store()
        .iter()
        .filter(|app| app.requires_approval)
        .map(|app| app.code.as_str());
    for code in approved.iter().map(String::as_str).chain(on_request) {
        let code = canonical_app_code(code);
        if !stated.contains(&code) {
            stated.push(code);
        }
    }
    stated
}

/// The apps the workspace may use on a plan with these features; `None` is
/// every app. Reads the exceptions only when the plan lists its apps.
pub async fn apps_on_plan(
    master: &PgPool,
    workspace_id: &str,
    features: Option<&Value>,
) -> Result<Option<Vec<String>>, DbErr> {
    let Some(stated) = features.and_then(plan_stated_apps) else {
        return Ok(None);
    };
    let approved = approved_apps(master, workspace_id).await?;
    Ok(Some(with_exceptions(stated, &approved)))
}

#[derive(FromQueryResult)]
struct WorkspacePlanRow {
    id: String,
    billing_mode: Option<String>,
    features: Option<Value>,
}

/// The apps the workspace's plan lets it use right now, read from the master
/// database rather than a cached resolution: what installing an app checks.
/// `None` is every app. `reference` is `workspaces.id` or the organization id.
pub async fn workspace_plan_apps(
    master: &PgPool,
    reference: &str,
) -> Result<Option<Vec<String>>, DbErr> {
    let row = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::BillingMode])
        .column(plans::Column::Features)
        .join(
            JoinType::LeftJoin,
            workspaces::Entity::belongs_to(plans::Entity)
                .from(workspaces::Column::PlanId)
                .to(plans::Column::Id)
                .into(),
        )
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .into_model::<WorkspacePlanRow>()
        .one(&orm(master))
        .await?;
    match row {
        Some(row) if row.billing_mode.as_deref() != Some("partner") => {
            apps_on_plan(master, &row.id, row.features.as_ref()).await
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_plan_lists_apps_in_canonical_codes() {
        let features = json!({ "limits": { "apps": ["weldmail", "social", "weldagent", "mail"] } });
        assert_eq!(
            plan_stated_apps(&features),
            Some(vec![
                "weldmail".to_owned(),
                "weldsocial".to_owned(),
                "weldagent".to_owned()
            ])
        );
        let apps = plan_stated_apps(&features).expect("stated");
        assert!(includes_app(&apps, "social"));
        assert!(includes_app(&apps, "weldagent"));
        assert!(!includes_app(&apps, "weldcrm"));
    }

    /// Unstated and malformed lists limit nothing.
    #[test]
    fn a_plan_without_a_readable_list_has_every_app() {
        for features in [
            json!({}),
            json!({ "limits": {} }),
            json!({ "limits": { "apps": null } }),
            json!({ "limits": { "apps": "weldmail" } }),
            json!({ "limits": { "apps": ["weldmail", 7] } }),
        ] {
            assert_eq!(plan_stated_apps(&features), None, "{features}");
        }
        assert_eq!(
            plan_stated_apps(&json!({ "limits": { "apps": [] } })),
            Some(Vec::new())
        );
    }

    #[test]
    fn approved_and_on_request_apps_come_on_top() {
        let apps = with_exceptions(
            vec!["weldmail".to_owned()],
            &["social".to_owned(), "weldmail".to_owned()],
        );
        assert_eq!(apps, ["weldmail", "weldsocial", "weldreach"]);
    }
}
