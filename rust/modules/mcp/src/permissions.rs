//! The bridge between the `/v1` routes' coarse scopes and the permission
//! catalog (`lib/permissions.ts`): the check is made by the request's method,
//! so a member granted only `leads:create` cannot delete leads through an
//! assistant, and a few routes pin their own permission.

use http::Method;
use weldsuite_external_api::MemberScopeRule;
pub use weldsuite_permissions::Grants;
use weldsuite_permissions::has_app_permission;

/// Route resources whose name differs from the catalog object, with the app
/// whose grants count (`None`: any app's).
fn catalog_object(scope: &str) -> (&str, Option<&'static str>) {
    let object = scope.split(':').next().unwrap_or_default();
    // Named otherwise than the catalog's object, so without this only an
    // owner's `*` reached them. The same table caps personal keys, and the
    // routes keep a member to the rows the app shows them.
    if matches!(
        object,
        "calendar_events"
            | "channel_members"
            | "chat_bookmarks"
            | "chat_drafts"
            | "chat_messages"
            | "chat_sections"
            | "pipeline_stages"
            | "social_accounts"
            | "social_analytics"
            | "social_campaigns"
            | "social_posts"
            | "task_comments"
            | "task_tags"
            | "time_entries"
    ) && let Some(mapped) = weldsuite_external_api::scope_object(object)
    {
        return mapped;
    }
    let object = match object {
        "drive" => "files",
        "members" => "team",
        "workflows" => "helpdesk-workflows",
        "user-apps" => "weldapps",
        "goals" | "sprints" | "whiteboards" => "projects",
        "mail_accounts" | "mail_labels" | "mail_folders" => "accounts",
        "mail_messages" | "mail_drafts" | "mail_attachments" => "messages",
        // WeldPanel's read API (`panel:read`): reports, dashboards, cohorts
        // and the lexicon; the routes pinned below read the rest.
        "panel" => "panel_reports",
        other => other,
    };
    (object, None)
}

/// Routes whose permission is not the one their method implies, by method
/// and Hono pattern; external-api caps personal keys with the same table.
pub use weldsuite_external_api::route_permission;

/// A scope verb outside `read`/`write` names a catalog action directly.
fn literal_verb(verb: Option<&str>) -> Option<&str> {
    match verb {
        None | Some("read" | "write") => None,
        Some(verb) => Some(verb),
    }
}

/// `hasPermission(grants, key)`: any app's grant counts (MCP has no app
/// context); wildcards and member denies as everywhere.
pub fn has_permission(grants: &Grants, key: &str) -> bool {
    has_app_permission(grants, key, None)
}

/// `canPerform(grants, scope, method, route)`: may the member run this
/// request?
pub fn can_perform(grants: &Grants, scope: &str, method: &Method, route: Option<&str>) -> bool {
    let (object, app) = catalog_object(scope);
    if object.is_empty() {
        return false;
    }
    if let Some(pinned) = route_permission(method, route) {
        return has_permission(grants, pinned);
    }
    if let Some(verb) = literal_verb(scope.split(':').nth(1)) {
        return has_app_permission(grants, &format!("{object}:{verb}"), app);
    }
    let actions: &[&str] = match method.as_str() {
        "GET" | "HEAD" => &["read"],
        "POST" => &["create", "update"],
        "PATCH" | "PUT" => &["update"],
        "DELETE" => &["delete"],
        _ => return false,
    };
    actions
        .iter()
        .any(|action| has_app_permission(grants, &format!("{object}:{action}"), app))
}

/// `canUseScope(grants, scope)`: is the tool worth offering?
pub fn can_use_scope(grants: &Grants, scope: &str) -> bool {
    let (object, app) = catalog_object(scope);
    if object.is_empty() {
        return false;
    }
    let raw_verb = scope.split(':').nth(1);
    if let Some(verb) = literal_verb(raw_verb) {
        return has_app_permission(grants, &format!("{object}:{verb}"), app);
    }
    let actions: &[&str] = if raw_verb == Some("read") {
        &["read"]
    } else {
        &["create", "update", "delete"]
    };
    actions
        .iter()
        .any(|action| has_app_permission(grants, &format!("{object}:{action}"), app))
}

/// The member's rule on `/v1` (`src/api/lib/scopes.ts`).
#[derive(Debug, Clone)]
pub struct MemberRule(pub Grants);

impl MemberScopeRule for MemberRule {
    fn require(&self, scope: &str, method: &Method, route: Option<&str>) -> Result<(), String> {
        if can_perform(&self.0, scope, method, route) {
            return Ok(());
        }
        let named = route_permission(method, route).unwrap_or(scope);
        Err(format!("Missing required permission for: {named}"))
    }

    fn holds(&self, scope: &str) -> bool {
        can_use_scope(&self.0, scope)
    }

    fn grants(&self) -> Option<&Grants> {
        Some(&self.0)
    }

    fn through_mcp(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grants(permissions: &[&str]) -> Grants {
        Grants {
            permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
            denies: Vec::new(),
        }
    }

    #[test]
    fn methods_pick_the_action() {
        let create_only = grants(&["leads:create"]);
        assert!(can_perform(
            &create_only,
            "leads:write",
            &Method::POST,
            None
        ));
        assert!(!can_perform(
            &create_only,
            "leads:write",
            &Method::DELETE,
            None
        ));
        assert!(can_use_scope(&create_only, "leads:write"));
        assert!(!can_use_scope(&create_only, "leads:read"));
        let drive = grants(&["files:read"]);
        assert!(can_use_scope(&drive, "drive:read"));
        let update = grants(&["reach_campaigns:update"]);
        assert!(can_perform(
            &update,
            "reach_campaigns:write",
            &Method::POST,
            Some("/v1/reach/campaigns/:id/launch")
        ));
        assert!(!can_perform(
            &update,
            "reach_campaigns:write",
            &Method::POST,
            Some("/v1/reach/campaigns")
        ));
        assert!(can_use_scope(
            &grants(&["weldapps:manage"]),
            "user-apps:manage"
        ));
        assert!(can_use_scope(&grants(&["*"]), "custom-objects:read"));
    }

    #[test]
    fn a_member_reaches_what_their_role_covers_in_the_app() {
        for (scope, permission) in [
            ("time_entries:write", "time:create"),
            ("calendar_events:read", "events:read"),
            ("task_comments:write", "tasks:create"),
            ("chat_messages:write", "messages:create"),
            ("social_posts:write", "posts:create"),
            ("social_accounts:read", "weldsocial:accounts:read"),
        ] {
            assert!(can_use_scope(&grants(&[permission]), scope), "{scope}");
            assert!(!can_use_scope(&grants(&["leads:read"]), scope), "{scope}");
        }
        // Another app's accounts say nothing about WeldSocial's.
        let mail = grants(&["weldmail:accounts:read"]);
        assert!(!can_use_scope(&mail, "social_accounts:read"));
        assert!(can_use_scope(&mail, "mail_accounts:read"));
    }

    #[test]
    fn panel_read_is_the_members_own_weldpanel_permissions() {
        let reports = grants(&["panel_reports:read"]);
        let get = Method::GET;
        // Offered to a member who reads reports; reports, dashboards,
        // cohorts and the lexicon need nothing more.
        assert!(can_use_scope(&reports, "panel:read"));
        assert!(!can_use_scope(
            &grants(&["panel_people:read"]),
            "panel:read"
        ));
        for route in [
            "/v1/panel/reports",
            "/v1/panel/reports/:id",
            "/v1/panel/reports/:id/results",
            "/v1/panel/dashboards",
            "/v1/panel/dashboards/:id",
            "/v1/panel/cohorts",
            "/v1/panel/events",
        ] {
            assert!(
                can_perform(&reports, "panel:read", &get, Some(route)),
                "{route}"
            );
        }
        // A query is a POST that only reads.
        assert!(can_perform(
            &reports,
            "panel:read",
            &Method::POST,
            Some("/v1/panel/query")
        ));
        assert!(!can_perform(
            &grants(&["panel_reports:create", "panel_reports:update"]),
            "panel:read",
            &Method::POST,
            Some("/v1/panel/query")
        ));
        // Projects and people have their own permissions.
        let projects = Some("/v1/panel/projects");
        assert!(!can_perform(&reports, "panel:read", &get, projects));
        assert!(can_perform(
            &grants(&["panel_projects:read"]),
            "panel:read",
            &get,
            projects
        ));
        for route in [
            "/v1/panel/people",
            "/v1/panel/people/:distinctId",
            "/v1/panel/groups",
            "/v1/panel/groups/:type/:key",
        ] {
            assert!(
                !can_perform(&reports, "panel:read", &get, Some(route)),
                "{route}"
            );
            assert!(
                can_perform(
                    &grants(&["panel_people:read"]),
                    "panel:read",
                    &get,
                    Some(route)
                ),
                "{route}"
            );
        }
        // A member's deny wins over a wildcard, as in the app.
        let denied = Grants {
            permissions: vec!["*".to_owned()],
            denies: vec!["panel_people:read".to_owned()],
        };
        assert!(!can_perform(
            &denied,
            "panel:read",
            &get,
            Some("/v1/panel/people")
        ));
    }
}
