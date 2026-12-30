//! A personal key acts for its owner, so it may do no more than the owner
//! may do in the app: on every request a scope must be both on the key and
//! within the owner's effective permissions (role, teams, extras, denies),
//! read live, so a role change bites at once. An app session token the app
//! gateway minted for a member is capped the same way, by that member. A
//! workspace key and an app install token keep their scopes as granted.
//!
//! The `/v1` scopes are coarser than the permission catalog and not all
//! named after it, so each scope's namespace is mapped to the catalog
//! object (and app) whose permission the platform's own route checks; a
//! `write` scope needs the action the request's method implies. A scope
//! without a mapping needs `apikeys:create`, which is what minting a
//! workspace key with any scope already takes.

use std::sync::Arc;

use http::Method;
use weldsuite_permissions::{Grants, UNMAPPED_SCOPE_PERMISSION, has_app_permission};

use crate::session::{MemberScopeRule, MemberScopes, has_scope};

/// Routes whose permission is not the one their method implies
/// (`ROUTE_PERMISSIONS`), by method and Hono pattern.
pub fn route_permission(method: &Method, route: Option<&str>) -> Option<&'static str> {
    let route = route?;
    ROUTE_PERMISSIONS
        .iter()
        .find(|(want_method, want_route, _)| {
            *want_method == method.as_str() && *want_route == route
        })
        .map(|(_, _, permission)| *permission)
}

/// `ROUTE_PERMISSIONS`: method, route, the permission it pins.
const ROUTE_PERMISSIONS: [(&str, &str, &str); 33] = [
    ("POST", "/v1/reach/campaigns", "reach_campaigns:create"),
    (
        "POST",
        "/v1/reach/campaigns/:id/prospects",
        "reach_campaigns:update",
    ),
    (
        "DELETE",
        "/v1/reach/campaigns/:id/enrollments/:enrollmentId",
        "reach_campaigns:update",
    ),
    (
        "POST",
        "/v1/reach/campaigns/:id/launch",
        "reach_campaigns:update",
    ),
    (
        "POST",
        "/v1/reach/campaigns/:id/pause",
        "reach_campaigns:update",
    ),
    (
        "POST",
        "/v1/reach/campaigns/:id/resume",
        "reach_campaigns:update",
    ),
    ("POST", "/v1/reach/prospects", "reach_prospects:create"),
    (
        "POST",
        "/v1/reach/prospects/import",
        "reach_prospects:create",
    ),
    ("POST", "/v1/reach/lists", "reach_prospects:create"),
    (
        "POST",
        "/v1/reach/lists/:id/members",
        "reach_prospects:update",
    ),
    (
        "POST",
        "/v1/reach/lists/:id/members/remove",
        "reach_prospects:update",
    ),
    ("POST", "/v1/reach/suppressions", "reach_settings:update"),
    (
        "DELETE",
        "/v1/reach/suppressions/:id",
        "reach_settings:update",
    ),
    // Record chats (ADR CHAT-003): what WeldChat's own routes check. Following
    // a chat (which may create it) and reading it take `channels:read`,
    // writing `messages:create`.
    (
        "POST",
        "/v1/record-chats/:recordType/:recordId/open",
        "channels:read",
    ),
    (
        "GET",
        "/v1/record-chats/:recordType/:recordId/messages",
        "channels:read",
    ),
    (
        "POST",
        "/v1/record-chats/:recordType/:recordId/messages",
        "messages:create",
    ),
    // WeldPanel: a query only reads; projects and people have read
    // permissions of their own, as in the app.
    ("POST", "/v1/panel/query", "panel_reports:read"),
    ("GET", "/v1/panel/projects", "panel_projects:read"),
    ("GET", "/v1/panel/people", "panel_people:read"),
    ("GET", "/v1/panel/people/:distinctId", "panel_people:read"),
    ("GET", "/v1/panel/groups", "panel_people:read"),
    ("GET", "/v1/panel/groups/:type/:key", "panel_people:read"),
    // WeldBound: scheduling a campaign is what `bound_send:create` allows in
    // the app (OWNER and ADMIN), not what creating a campaign does (ADR
    // BOUND-008). The `bound_campaigns:send` scope has no permission key of
    // its own.
    (
        "POST",
        "/v1/bound/campaigns/:id/schedule",
        "bound_send:create",
    ),
    // WeldHost's DNS zones and records: the `domains` scopes, with the
    // permissions WeldHost's own DNS routes check (`dns:*`), not the domain's.
    ("GET", "/v1/domains/:domainId/zones", "dns:read"),
    ("POST", "/v1/domains/:domainId/zones", "dns:create"),
    ("GET", "/v1/domains/:domainId/zones/:id", "dns:read"),
    ("PATCH", "/v1/domains/:domainId/zones/:id", "dns:update"),
    ("DELETE", "/v1/domains/:domainId/zones/:id", "dns:delete"),
    (
        "GET",
        "/v1/domains/:domainId/zones/:zoneId/records",
        "dns:read",
    ),
    (
        "POST",
        "/v1/domains/:domainId/zones/:zoneId/records",
        "dns:create",
    ),
    (
        "GET",
        "/v1/domains/:domainId/zones/:zoneId/records/:id",
        "dns:read",
    ),
    (
        "PATCH",
        "/v1/domains/:domainId/zones/:zoneId/records/:id",
        "dns:update",
    ),
    (
        "DELETE",
        "/v1/domains/:domainId/zones/:zoneId/records/:id",
        "dns:delete",
    ),
];

pub use weldsuite_permissions::scope_object;

/// The catalog actions a request under `verb` performs: by the method for a
/// `write` scope (any write when the route asks without one), the verb
/// itself otherwise.
fn actions(verb: &str, method: Option<&Method>) -> &'static [&'static str] {
    match verb {
        "read" => &["read"],
        "write" => match method.map(Method::as_str) {
            None => &["create", "update", "delete"],
            Some("GET" | "HEAD") => &["read"],
            Some("POST") => &["create", "update"],
            Some("PATCH" | "PUT") => &["update"],
            Some("DELETE") => &["delete"],
            Some(_) => &[],
        },
        // Sending mail is creating a message in the app.
        "send" => &["create"],
        "manage" => &["manage"],
        "reply" => &["reply"],
        // Connecting one's own agent is using WeldAgent.
        "connect" => &["use"],
        _ => &[],
    }
}

/// May the owner, holding `grants`, do what `scope` covers on this request?
pub(crate) fn owner_may(
    grants: &Grants,
    scope: &str,
    method: Option<&Method>,
    route: Option<&str>,
) -> bool {
    if let Some(method) = method
        && let Some(pinned) = route_permission(method, route)
    {
        return has_app_permission(grants, pinned, None);
    }
    let (namespace, verb) = scope.split_once(':').unwrap_or((scope, ""));
    let Some((object, app)) = scope_object(namespace) else {
        return has_app_permission(grants, UNMAPPED_SCOPE_PERMISSION, None);
    };
    actions(verb, method)
        .iter()
        .any(|action| has_app_permission(grants, &format!("{object}:{action}"), app))
}

/// A personal key's rule: the key's scopes, capped by its owner's grants.
#[derive(Debug, Clone)]
pub(crate) struct OwnerRule {
    pub(crate) scopes: Vec<String>,
    pub(crate) grants: Grants,
}

impl OwnerRule {
    pub(crate) fn scopes(scopes: Vec<String>, grants: Grants) -> MemberScopes {
        MemberScopes(Arc::new(Self { scopes, grants }))
    }
}

impl MemberScopeRule for OwnerRule {
    fn require(&self, scope: &str, method: &Method, route: Option<&str>) -> Result<(), String> {
        if !has_scope(&self.scopes, scope) {
            return Err(format!("Missing required scope: {scope}"));
        }
        if owner_may(&self.grants, scope, Some(method), route) {
            return Ok(());
        }
        let named = route_permission(method, route).unwrap_or(scope);
        Err(format!("Missing required permission for: {named}"))
    }

    fn holds(&self, scope: &str) -> bool {
        has_scope(&self.scopes, scope) && owner_may(&self.grants, scope, None, None)
    }

    fn grants(&self) -> Option<&Grants> {
        Some(&self.grants)
    }
}

#[cfg(test)]
mod tests {
    use weldsuite_permissions::{SCOPE_OBJECTS, all_permission_keys};

    use super::*;

    fn grants(permissions: &[&str]) -> Grants {
        Grants {
            permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
            denies: Vec::new(),
        }
    }

    fn rule(scopes: &[&str], permissions: &[&str]) -> OwnerRule {
        OwnerRule {
            scopes: scopes.iter().map(|s| (*s).to_owned()).collect(),
            grants: grants(permissions),
        }
    }

    #[test]
    fn every_mapped_object_is_in_the_catalog() {
        for (namespace, object, _) in SCOPE_OBJECTS {
            let read = format!("{object}:read");
            assert!(
                all_permission_keys().any(|key| key == read),
                "{namespace} maps to {object}, which the catalog does not have"
            );
        }
    }

    #[test]
    fn every_pinned_route_names_a_catalog_permission() {
        for (_, route, permission) in ROUTE_PERMISSIONS {
            assert!(
                all_permission_keys().any(|key| key == permission),
                "{route} pins {permission}, which the catalog does not have"
            );
        }
    }

    /// ADR BOUND-008: a personal key that holds the named scope still needs
    /// what its owner may do in the app (`bound_send:create`: OWNER and
    /// ADMIN).
    #[test]
    fn scheduling_a_bound_campaign_needs_the_send_permission() {
        const SCHEDULE: &str = "/v1/bound/campaigns/:id/schedule";
        let scopes = ["bound_campaigns:write", "bound_campaigns:send"];
        let member = rule(
            &scopes,
            &["bound_campaigns:create", "bound_campaigns:update"],
        );
        // A member may draft...
        assert!(
            member
                .require(
                    "bound_campaigns:write",
                    &Method::POST,
                    Some("/v1/bound/campaigns")
                )
                .is_ok()
        );
        assert!(
            member
                .require(
                    "bound_campaigns:write",
                    &Method::PATCH,
                    Some("/v1/bound/campaigns/:id")
                )
                .is_ok()
        );
        // ...but the named scope on their key does not let them schedule.
        assert_eq!(
            member.require("bound_campaigns:send", &Method::POST, Some(SCHEDULE)),
            Err("Missing required permission for: bound_send:create".to_owned())
        );
        let admin = rule(&scopes, &["bound_send:create"]);
        assert!(
            admin
                .require("bound_campaigns:send", &Method::POST, Some(SCHEDULE))
                .is_ok()
        );
        // The permission alone is not enough: the key must hold the scope.
        let unnamed = rule(&["*", "bound_campaigns:write"], &["bound_send:create"]);
        assert_eq!(
            unnamed.require("bound_campaigns:send", &Method::POST, Some(SCHEDULE)),
            Err("Missing required scope: bound_campaigns:send".to_owned())
        );
        // The pin is for the schedule route only.
        assert_eq!(
            route_permission(&Method::POST, Some(SCHEDULE)),
            Some("bound_send:create")
        );
        assert_eq!(
            route_permission(&Method::POST, Some("/v1/bound/campaigns")),
            None
        );
    }

    /// A DNS record is WeldHost's `dns` object, as on WeldHost's own routes:
    /// the domain's permissions don't change its records.
    #[test]
    fn dns_records_need_the_dns_permissions() {
        const RECORDS: &str = "/v1/domains/:domainId/zones/:zoneId/records";
        const RECORD: &str = "/v1/domains/:domainId/zones/:zoneId/records/:id";
        let domains = rule(
            &["domains:read", "domains:write"],
            &[
                "domains:read",
                "domains:create",
                "domains:update",
                "domains:delete",
            ],
        );
        assert_eq!(
            domains.require("domains:write", &Method::POST, Some(RECORDS)),
            Err("Missing required permission for: dns:create".to_owned())
        );
        assert!(
            domains
                .require("domains:write", &Method::POST, Some("/v1/domains"))
                .is_ok()
        );
        let editor = rule(
            &["domains:read", "domains:write"],
            &["dns:read", "dns:update"],
        );
        assert!(
            editor
                .require("domains:read", &Method::GET, Some(RECORDS))
                .is_ok()
        );
        assert!(
            editor
                .require("domains:write", &Method::PATCH, Some(RECORD))
                .is_ok()
        );
        assert_eq!(
            editor.require("domains:write", &Method::DELETE, Some(RECORD)),
            Err("Missing required permission for: dns:delete".to_owned())
        );
    }

    #[test]
    fn a_wildcard_key_is_capped_at_its_owners_role() {
        let viewer = rule(&["*"], &["leads:read", "tickets:read"]);
        assert!(viewer.require("leads:read", &Method::GET, None).is_ok());
        assert!(viewer.holds("leads:read"));
        let refused = viewer.require("leads:write", &Method::POST, None);
        assert_eq!(
            refused,
            Err("Missing required permission for: leads:write".to_owned())
        );
        assert!(!viewer.holds("leads:write"));
        assert!(
            viewer
                .require("chat_messages:read", &Method::GET, None)
                .is_err()
        );
        assert!(
            viewer
                .require("webhooks:write", &Method::POST, None)
                .is_err()
        );
        assert!(!viewer.holds("user-apps:manage"));
    }

    #[test]
    fn the_key_still_needs_the_scope() {
        let owner = rule(&["leads:read"], &["*"]);
        assert!(owner.require("leads:read", &Method::GET, None).is_ok());
        assert_eq!(
            owner.require("tickets:read", &Method::GET, None),
            Err("Missing required scope: tickets:read".to_owned())
        );
        assert!(!owner.holds("mail_messages:send"));
    }

    #[test]
    fn writes_follow_the_method() {
        let create_only = rule(&["*"], &["leads:create"]);
        assert!(
            create_only
                .require("leads:write", &Method::POST, None)
                .is_ok()
        );
        assert!(
            create_only
                .require("leads:write", &Method::DELETE, None)
                .is_err()
        );
        assert!(
            create_only
                .require("leads:write", &Method::PATCH, None)
                .is_err()
        );
    }

    #[test]
    fn denies_and_pinned_routes_apply() {
        let denied = OwnerRule {
            scopes: vec!["*".to_owned()],
            grants: Grants {
                permissions: vec!["*".to_owned()],
                denies: vec!["invoices:read".to_owned()],
            },
        };
        assert!(denied.require("invoices:read", &Method::GET, None).is_err());
        assert!(denied.require("bills:read", &Method::GET, None).is_ok());
        let reports = rule(&["*"], &["panel_reports:read"]);
        assert!(
            reports
                .require("panel:read", &Method::GET, Some("/v1/panel/reports"))
                .is_ok()
        );
        assert!(
            reports
                .require("panel:read", &Method::GET, Some("/v1/panel/people"))
                .is_err()
        );
    }

    #[test]
    fn admins_keep_their_scopes_and_unknown_ones_need_key_rights() {
        let admin = rule(
            &["*", "mail_messages:send"],
            &[
                "apikeys:create",
                "invoices:read",
                "messages:create",
                "time:create",
                "weldapps:manage",
            ],
        );
        assert!(admin.require("payments:read", &Method::GET, None).is_ok());
        assert!(
            admin
                .require("time_entries:write", &Method::POST, None)
                .is_ok()
        );
        assert!(
            admin
                .require("mail_messages:send", &Method::POST, None)
                .is_ok()
        );
        assert!(admin.holds("user-apps:manage"));
        assert!(admin.require("brand_new:read", &Method::GET, None).is_ok());
        let member = rule(&["*"], &["leads:read"]);
        assert!(
            member
                .require("brand_new:read", &Method::GET, None)
                .is_err()
        );
    }
}
