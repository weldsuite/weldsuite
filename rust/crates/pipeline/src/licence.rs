//! `licenceGate()` (`worker-kit/src/middleware/licence-gate.ts`) and the
//! read-only rules (`worker-kit/src/read-only.ts`).
//!
//! A partner-managed workspace may use only the apps in its licence, and
//! every workspace only the apps the install's licence covers (ADR OPS-028):
//! a path owned by a module none of them opens is refused with 403
//! `APP_NOT_LICENSED`. A workspace whose plan lists its apps gets 403
//! `APP_NOT_IN_PLAN` for a path of another app. A read-only workspace (partner suspended, licence not
//! active, the install's licence expired past its grace) refuses writes with
//! 403 `WORKSPACE_READ_ONLY`; one whose database
//! is being moved answers 503 `WORKSPACE_MOVING` with `Retry-After`. Reads,
//! search and the user-level paths always pass.

use axum::extract::{OriginalUri, Request};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::{Method, StatusCode};
use serde_json::json;
use weldsuite_catalogs::{missing_licensed_app_for_path, missing_plan_app_for_path};
use weldsuite_db::{ReadOnlyReason, Tenant};
use weldsuite_kit::ApiError;

/// User-level core paths: they change the caller's own settings, never
/// workspace data.
const READ_ONLY_ALLOWED_PREFIXES: [&str; 5] = [
    "/api/search",
    "/api/me",
    "/api/user-preferences",
    "/api/notification-preferences",
    "/api/push-tokens",
];

/// `POST /api/docs/:id/session`, `POST /api/sheets/:id/session`,
/// `POST /api/presentations/:id/session` and
/// `POST /api/knowledge/pages/:id/session` only mint a ticket for the room
/// socket; the handler downgrades to view mode itself.
fn is_session_ticket(path: &str) -> bool {
    let path = path.strip_suffix('/').unwrap_or(path);
    let segments: Vec<&str> = path.split('/').collect();
    match segments.as_slice() {
        [
            "",
            "api",
            "docs" | "sheets" | "presentations",
            id,
            "session",
        ]
        | ["", "api", "knowledge", "pages", id, "session"] => !id.is_empty(),
        _ => false,
    }
}

/// May this request run in a read-only workspace (`isReadOnlyRequestAllowed`)?
/// Reads always; a write only on the side-effect-free paths. Prefixes match on
/// a segment boundary, so `/api/me` does not open `/api/members`.
pub fn is_read_only_request_allowed(method: &Method, path: &str) -> bool {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return true;
    }
    if READ_ONLY_ALLOWED_PREFIXES.iter().any(|prefix| {
        path.strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    }) {
        return true;
    }
    *method == Method::POST && is_session_ticket(path)
}

/// 403 `APP_NOT_LICENSED` (`appNotLicensedBody`).
pub fn app_not_licensed(app: &str) -> ApiError {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "APP_NOT_LICENSED",
        format!("This workspace is not licensed for {app}."),
    )
    .with_details(json!({ "app": app }))
}

/// 403 `APP_NOT_IN_PLAN`: the workspace's plan doesn't include the app, and a
/// bigger one does.
pub fn app_not_in_plan(app: &str) -> ApiError {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "APP_NOT_IN_PLAN",
        format!("This workspace's plan does not include {app}."),
    )
    .with_details(json!({ "app": app }))
}

/// The refusal for an app the workspace may not use: its plan's, or its
/// licence's.
pub fn app_refused(app: &str, plan_limited: bool) -> ApiError {
    if plan_limited {
        app_not_in_plan(app)
    } else {
        app_not_licensed(app)
    }
}

fn is_write(method: &Method) -> bool {
    !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS)
}

/// 403 `WORKSPACE_READ_ONLY` (`workspaceReadOnlyBody`); `details.reason` is
/// `partner_suspended`, `install_licence_expired` (the install's licence,
/// ADR OPS-028) or `licence_inactive`.
pub fn workspace_read_only(reason: Option<ReadOnlyReason>) -> ApiError {
    let reason = match reason {
        Some(
            reason @ (ReadOnlyReason::PartnerSuspended | ReadOnlyReason::InstallLicenceExpired),
        ) => reason,
        _ => ReadOnlyReason::LicenceInactive,
    };
    ApiError::new(
        StatusCode::FORBIDDEN,
        "WORKSPACE_READ_ONLY",
        weldsuite_db::read_only_message(Some(reason)),
    )
    .with_details(json!({ "reason": reason.as_str() }))
}

/// The gate's decision for one request; `None` lets it through.
pub fn licence_decision(tenant: &Tenant, method: &Method, path: &str) -> Option<ApiError> {
    if let Some(licensed) = tenant.licensed_apps() {
        let plan_limited = tenant.restrictions.plan_limited;
        let missing = if plan_limited {
            missing_plan_app_for_path(path, is_write(method), licensed)
        } else {
            missing_licensed_app_for_path(path, licensed)
        };
        if let Some(missing) = missing {
            return Some(app_refused(missing, plan_limited));
        }
    }
    if tenant.restrictions.read_only && !is_read_only_request_allowed(method, path) {
        return Some(match tenant.read_only_reason() {
            Some(ReadOnlyReason::DatabaseMove) => ApiError::workspace_moving(),
            reason => workspace_read_only(reason),
        });
    }
    None
}

/// Middleware: `axum::middleware::from_fn(licence_gate)`, after `workspace_db`.
/// Checks the full path, also inside a nested router.
pub async fn licence_gate(request: Request, next: Next) -> Response {
    let path = request
        .extensions()
        .get::<OriginalUri>()
        .map_or_else(|| request.uri().path(), |uri| uri.0.path())
        .to_owned();
    if let Some(tenant) = request.extensions().get::<Tenant>()
        && let Some(refusal) = licence_decision(tenant, request.method(), &path)
    {
        return refusal.into_response();
    }
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_exceptions_match_the_workers() {
        let allowed = |method: Method, path: &str| is_read_only_request_allowed(&method, path);
        assert!(allowed(Method::GET, "/api/companies"));
        assert!(allowed(Method::POST, "/api/search"));
        assert!(allowed(Method::PATCH, "/api/me/profile"));
        assert!(!allowed(Method::POST, "/api/members"));
        assert!(!allowed(Method::POST, "/api/merge"));
        assert!(allowed(Method::POST, "/api/docs/doc_1/session"));
        assert!(allowed(Method::POST, "/api/sheets/sh_1/session/"));
        assert!(!allowed(Method::PUT, "/api/docs/doc_1/session"));
        assert!(!allowed(Method::POST, "/api/docs/doc_1/session/extra"));
        assert!(!allowed(Method::POST, "/api/docs//session"));
        assert!(allowed(Method::POST, "/api/knowledge/pages/kpg_1/session"));
        assert!(!allowed(Method::POST, "/api/knowledge/pages//session"));
        assert!(!allowed(Method::POST, "/api/knowledge/pages/kpg_1/content"));
        assert!(!allowed(Method::PUT, "/api/knowledge/pages/kpg_1/content"));
        assert!(!allowed(Method::POST, "/api/weldagent/templates/export"));
    }

    /// WeldAgent's module tools refuse a write with `read_only_message`; it
    /// must stay the words of the HTTP gate.
    #[test]
    fn the_agents_refusal_words_are_the_gates() {
        for reason in [
            ReadOnlyReason::PartnerSuspended,
            ReadOnlyReason::LicenceInactive,
            ReadOnlyReason::InstallLicenceExpired,
        ] {
            assert_eq!(
                workspace_read_only(Some(reason)).message(),
                weldsuite_db::read_only_message(Some(reason))
            );
        }
        assert_eq!(
            ApiError::workspace_moving().message(),
            weldsuite_db::read_only_message(Some(ReadOnlyReason::DatabaseMove))
        );
    }

    fn tenant(restrictions: weldsuite_db::WorkspaceRestrictions) -> Tenant {
        Tenant {
            workspace_id: "ws_1".to_owned(),
            clerk_org_id: Some("org_1".to_owned()),
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://u:p@127.0.0.1:1/db")
                .expect("url"),
            suspended: false,
            restrictions,
        }
    }

    #[tokio::test]
    async fn licence_and_read_only_decisions() {
        let crm = weldsuite_catalogs::api_module("crm").expect("crm");
        let crm_path = format!("{}/1", crm.prefixes[0]);
        let own_app = crm.apps.as_ref().expect("gated")[0].clone();

        let direct = tenant(weldsuite_db::WorkspaceRestrictions::default());
        assert!(licence_decision(&direct, &Method::POST, &crm_path).is_none());

        let unlicensed = tenant(weldsuite_db::WorkspaceRestrictions {
            licensed_apps: Some(vec!["weldpass".to_owned()]),
            ..weldsuite_db::WorkspaceRestrictions::default()
        });
        let refusal = licence_decision(&unlicensed, &Method::GET, &crm_path).expect("refused");
        assert_eq!(refusal.code(), "APP_NOT_LICENSED");
        assert_eq!(refusal.details(), Some(&json!({ "app": own_app })));
        assert!(licence_decision(&unlicensed, &Method::GET, "/api/me/permissions").is_none());
        // Integrations are core platform: open without a WeldConnect licence.
        assert!(
            licence_decision(&unlicensed, &Method::POST, "/api/integrations/connections").is_none()
        );
        let workflows = licence_decision(&unlicensed, &Method::GET, "/api/workflows")
            .expect("WeldConnect's own screens stay gated");
        assert_eq!(workflows.details(), Some(&json!({ "app": "weldconnect" })));

        let moving = tenant(weldsuite_db::WorkspaceRestrictions {
            read_only: true,
            read_only_reason: Some(ReadOnlyReason::DatabaseMove),
            ..weldsuite_db::WorkspaceRestrictions::default()
        });
        let refusal = licence_decision(&moving, &Method::POST, &crm_path).expect("refused");
        assert_eq!(
            (refusal.status().as_u16(), refusal.code()),
            (503, "WORKSPACE_MOVING")
        );
        assert_eq!(refusal.retry_after(), Some(30));
        assert!(licence_decision(&moving, &Method::GET, &crm_path).is_none());

        let suspended = tenant(weldsuite_db::WorkspaceRestrictions {
            licensed_apps: Some(vec![own_app.clone()]),
            read_only: true,
            read_only_reason: Some(ReadOnlyReason::PartnerSuspended),
            ..weldsuite_db::WorkspaceRestrictions::default()
        });
        let refusal = licence_decision(&suspended, &Method::DELETE, &crm_path).expect("refused");
        assert_eq!(
            (refusal.status().as_u16(), refusal.code()),
            (403, "WORKSPACE_READ_ONLY")
        );
    }

    /// A plan's app list through the gate: its own code, and narrower on the
    /// routes apps share than a licence.
    #[tokio::test]
    async fn a_plans_apps_through_the_gate() {
        let on = |plan_limited: bool| {
            tenant(weldsuite_db::WorkspaceRestrictions {
                licensed_apps: Some(vec!["weldmail".to_owned()]),
                plan_limited,
                ..weldsuite_db::WorkspaceRestrictions::default()
            })
        };
        let plan = on(true);
        let refusal = licence_decision(&plan, &Method::GET, "/api/tickets").expect("refused");
        assert_eq!(
            (refusal.status().as_u16(), refusal.code()),
            (403, "APP_NOT_IN_PLAN")
        );
        assert_eq!(refusal.details(), Some(&json!({ "app": "welddesk" })));
        assert!(licence_decision(&plan, &Method::POST, "/api/people").is_none());
        assert!(licence_decision(&plan, &Method::GET, "/api/projects").is_none());
        assert!(licence_decision(&plan, &Method::POST, "/api/projects").is_some());
        assert!(licence_decision(&plan, &Method::GET, "/api/opportunities").is_some());
        // The same apps as a partner's licence open the whole CRM module.
        assert!(licence_decision(&on(false), &Method::GET, "/api/opportunities").is_none());
        assert_eq!(
            licence_decision(&on(false), &Method::GET, "/api/tickets")
                .expect("refused")
                .code(),
            "APP_NOT_LICENSED"
        );
    }

    /// The install's licence (ADR OPS-028) through the gate: without one
    /// nothing changes; with one its modules and, past grace, read-only
    /// apply to every workspace.
    #[tokio::test]
    async fn the_install_licence_through_the_gate() {
        use weldsuite_db::{InstallCeiling, RestrictionInput, compute_workspace_restrictions};
        let crm = weldsuite_catalogs::api_module("crm").expect("crm");
        let crm_path = format!("{}/1", crm.prefixes[0]);
        let books = weldsuite_catalogs::api_module("books").expect("books");
        let books_path = format!("{}/1", books.prefixes[0]);
        let crm_app = crm.apps.as_ref().expect("gated")[0].clone();
        let gate = |install: Option<&InstallCeiling>, method: Method, path: &str| {
            let restrictions = compute_workspace_restrictions(&RestrictionInput {
                install,
                ..RestrictionInput::default()
            });
            licence_decision(&tenant(restrictions), &method, path)
        };

        // No install licence: a direct workspace may do anything, as before.
        for (method, path) in [
            (Method::GET, crm_path.as_str()),
            (Method::POST, crm_path.as_str()),
            (Method::DELETE, books_path.as_str()),
        ] {
            assert!(gate(None, method, path).is_none());
        }

        // A licence for WeldCRM only: WeldBooks is refused, WeldCRM writes.
        let crm_only = InstallCeiling {
            apps: Some(vec![crm_app.clone()]),
            read_only: false,
        };
        assert!(gate(Some(&crm_only), Method::POST, &crm_path).is_none());
        let refusal = gate(Some(&crm_only), Method::GET, &books_path).expect("refused");
        assert_eq!(refusal.code(), "APP_NOT_LICENSED");
        assert!(gate(Some(&crm_only), Method::GET, "/api/me/permissions").is_none());

        // Past grace: reads pass, writes are refused with the install's reason.
        let expired = InstallCeiling {
            apps: None,
            read_only: true,
        };
        assert!(gate(Some(&expired), Method::GET, &crm_path).is_none());
        assert!(gate(Some(&expired), Method::PATCH, "/api/me/profile").is_none());
        let refusal = gate(Some(&expired), Method::POST, &crm_path).expect("refused");
        assert_eq!(
            (refusal.status().as_u16(), refusal.code()),
            (403, "WORKSPACE_READ_ONLY")
        );
        assert_eq!(
            refusal.details(),
            Some(&json!({ "reason": "install_licence_expired" }))
        );
        assert!(
            refusal
                .message()
                .contains("licence of this WeldSuite install")
        );
    }

    #[test]
    fn read_only_bodies() {
        let partner = workspace_read_only(Some(ReadOnlyReason::PartnerSuspended));
        assert_eq!(partner.code(), "WORKSPACE_READ_ONLY");
        assert_eq!(
            partner.details(),
            Some(&json!({ "reason": "partner_suspended" }))
        );
        assert_eq!(
            workspace_read_only(None).details(),
            Some(&json!({ "reason": "licence_inactive" }))
        );
        assert_eq!(
            app_not_licensed("weldcrm").message(),
            "This workspace is not licensed for weldcrm."
        );
    }
}
