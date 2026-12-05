//! A workspace's installed apps: the rows of `workspace_installed_apps` in
//! its own database, the list the platform's app switcher and the API's app
//! gate read. `enable` installs an app as the App Store does (or turns an
//! earlier install back on, its settings kept); `disable` turns it off and
//! keeps the row, so enabling it again restores it as it was. Apps on
//! request only (WeldReach) are approved with `access approve`, which checks
//! the request first.
//!
//! The install lives in the tenant database and the audit row in master, so
//! the change and its row are two writes: the change first, then the row (a
//! failed row is reported, the change stays), as `outside-eu` does.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::json;
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_db::orm;
use weldsuite_reach_domain::schemas::WELDREACH_APP_CODE;
use weldsuite_schema::master::app_catalog;
use weldsuite_schema::tenant::workspace_installed_apps as installed;

use crate::access::WorkspaceRef;
use crate::audit::{self, AuditEntry};
use crate::staff::{Actor, checked_reason};
use crate::{StaffError, StaffResult};

/// One row of a workspace's installed apps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledApp {
    pub app_code: String,
    /// `first_party`, or the type of an app a user built.
    pub app_type: String,
    /// On, and not removed.
    pub enabled: bool,
    pub installed_by: Option<String>,
    pub installed_at: Option<String>,
}

/// Every app row of the workspace's database, removed ones included (shown
/// as off), in the order the app switcher shows them.
pub async fn list(tenant: &PgPool) -> StaffResult<Vec<InstalledApp>> {
    type Row = (
        String,
        String,
        bool,
        Option<OffsetDateTime>,
        Option<String>,
        Option<OffsetDateTime>,
    );
    let rows: Vec<Row> = installed::Entity::find()
        .select_only()
        .columns([
            installed::Column::AppCode,
            installed::Column::AppType,
            installed::Column::IsActive,
            installed::Column::DeletedAt,
            installed::Column::InstalledBy,
            installed::Column::InstalledAt,
        ])
        .order_by_asc(installed::Column::DisplayOrder)
        .order_by_asc(installed::Column::AppCode)
        .into_tuple()
        .all(&orm(tenant))
        .await?;
    Ok(rows
        .into_iter()
        .map(
            |(app_code, app_type, active, deleted_at, installed_by, installed_at)| InstalledApp {
                app_code,
                app_type,
                enabled: active && deleted_at.is_none(),
                installed_by,
                installed_at: installed_at.map(|at| at.date().to_string()),
            },
        )
        .collect())
}

/// The app code `code` names (an alias such as `crm` too), checked against
/// the permission registry, which knows every module's app whether or not
/// the App Store catalogue was seeded.
pub fn app_code(code: &str) -> StaffResult<&'static str> {
    weldsuite_permissions::normalize_app_code(code)
        .ok_or_else(|| StaffError::Refused(format!("Unknown app \"{}\".", code.trim())))
}

/// An app turned on or off.
#[derive(Debug, Clone, Copy)]
pub struct AppChange<'a> {
    pub app_code: &'static str,
    pub enable: bool,
    pub reason: &'a str,
    pub dry_run: bool,
}

/// What [`change`] did, or would do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppOutcome {
    pub app_code: String,
    pub enable: bool,
    /// Whether it was on before.
    pub was_enabled: bool,
    pub applied: bool,
    pub warnings: Vec<String>,
}

/// Whether the catalogue says the app is on request only.
async fn on_request_only(master: &PgPool, app_code: &str) -> StaffResult<bool> {
    if app_code == WELDREACH_APP_CODE {
        return Ok(true);
    }
    let requires: Option<bool> = app_catalog::Entity::find()
        .select_only()
        .column(app_catalog::Column::RequiresApproval)
        .filter(app_catalog::Column::Code.eq(app_code))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(requires.unwrap_or(false))
}

/// Turn an app on or off in `workspace` (whose database is `tenant`), then
/// record `workspace.app_enable` or `workspace.app_disable`.
pub async fn change(
    master: &PgPool,
    tenant: &PgPool,
    actor: &Actor,
    workspace: &WorkspaceRef,
    request: AppChange<'_>,
) -> StaffResult<AppOutcome> {
    let reason = checked_reason(request.reason)?;
    let action = if request.enable {
        "workspace.app_enable"
    } else {
        "workspace.app_disable"
    };
    let entry = AuditEntry {
        workspace_id: Some(&workspace.id),
        target_type: "workspace",
        target_id: &workspace.id,
        action,
        actor_email: &actor.email,
        reason: Some(reason),
        details: Some(json!({ "appCode": request.app_code })),
    };
    let refuse = async |message: String| {
        if !request.dry_run {
            audit::record_failure(master, &entry, &message).await;
        }
        StaffError::Refused(message)
    };
    if workspace.deleted {
        return Err(refuse("This workspace has been deleted.".to_owned()).await);
    }
    if request.enable && on_request_only(master, request.app_code).await? {
        return Err(refuse(format!(
            "{} is on request only: approve the workspace's request with \
             `weldsuite admin access approve`.",
            request.app_code
        ))
        .await);
    }
    let rows = list(tenant).await?;
    let current = rows.iter().find(|row| row.app_code == request.app_code);
    let was_enabled = current.is_some_and(|row| row.enabled);
    let mut outcome = AppOutcome {
        app_code: request.app_code.to_owned(),
        enable: request.enable,
        was_enabled,
        applied: false,
        warnings: Vec::new(),
    };
    if !request.enable && current.is_none() {
        return Err(refuse(format!("{} is not installed here.", request.app_code)).await);
    }
    if was_enabled == request.enable {
        outcome.warnings.push(format!(
            "{} was already {}: nothing changed.",
            request.app_code,
            if request.enable { "on" } else { "off" }
        ));
        return Ok(outcome);
    }
    if request.dry_run {
        return Ok(outcome);
    }
    if request.enable {
        crate::access::install(tenant, request.app_code, &actor.email).await?;
    } else {
        installed::Entity::update_many()
            .col_expr(installed::Column::IsActive, Expr::value(false))
            .col_expr(installed::Column::UpdatedAt, Expr::current_timestamp())
            .filter(installed::Column::AppCode.eq(request.app_code))
            .exec(&orm(tenant))
            .await?;
    }
    outcome.applied = true;
    if let Err(error) = audit::record_success(
        &orm(master),
        &AuditEntry {
            details: Some(json!({ "appCode": request.app_code, "wasEnabled": was_enabled })),
            ..entry.clone()
        },
    )
    .await
    {
        outcome.warnings.push(format!(
            "The change is made, but its audit row failed: {error}"
        ));
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_codes_come_from_the_registry_aliases_included() {
        assert_eq!(app_code("weldcrm").ok(), Some("weldcrm"));
        assert_eq!(app_code(" CRM ").ok(), Some("weldcrm"));
        assert!(app_code("weldnothing").is_err());
    }
}
