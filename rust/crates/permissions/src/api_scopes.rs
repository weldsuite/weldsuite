//! The public API's (`/v1`) scopes in catalog terms: which permission a scope
//! namespace stands for. A personal key is held to it on every request
//! (external-api), and a member who hands scopes to an app at install is held
//! to it once, since the install's token keeps them whoever calls.

use crate::app_scope::{PermissionSubject, has_app_permission};
use crate::catalog::all_permission_keys;

/// Needed for a scope the table below does not know.
pub const UNMAPPED_SCOPE_PERMISSION: &str = "apikeys:create";

/// A `/v1` scope namespace, the catalog object its routes act on, and the
/// app whose grants count (`None`: any app's).
pub const SCOPE_OBJECTS: &[(&str, &str, Option<&str>)] = &[
    ("accounting_contacts", "invoices", Some("weldbooks")),
    ("accounting_documents", "invoices", Some("weldbooks")),
    ("accounting_entities", "entities", Some("weldbooks")),
    ("accounting_settings", "settings", Some("weldbooks")),
    ("activities", "activities", None),
    ("agents", "weldagent", None),
    // Every app's analytics (`/v1/analytics`, ADR EVT-023); the route checks
    // `<app>:analytics:read` for the app asked.
    ("analytics", "analytics", None),
    ("articles", "articles", Some("welddesk")),
    ("audit_logs", "general", None),
    ("bank_accounts", "banking", Some("weldbooks")),
    ("bank_transactions", "banking", Some("weldbooks")),
    ("bills", "bills", Some("weldbooks")),
    ("bound_campaigns", "bound_campaigns", Some("weldbound")),
    ("bound_contacts", "bound_contacts", Some("weldbound")),
    ("bound_settings", "bound_settings", Some("weldbound")),
    ("calendar_events", "events", Some("weldcalendar")),
    ("calendars", "calendars", Some("weldcalendar")),
    ("channel_members", "channels", Some("weldchat")),
    ("channels", "channels", Some("weldchat")),
    ("chat_bookmarks", "messages", Some("weldchat")),
    ("chat_drafts", "messages", Some("weldchat")),
    ("chat_messages", "messages", Some("weldchat")),
    ("chat_sections", "channels", Some("weldchat")),
    ("companies", "companies", None),
    ("conversations", "conversations", Some("welddesk")),
    ("domains", "domains", Some("weldhost")),
    ("drive", "files", Some("welddrive")),
    ("files", "files", Some("welddrive")),
    ("fiscal_periods", "journal", Some("weldbooks")),
    ("folders", "folders", Some("welddrive")),
    ("fx_rates", "reports", Some("weldbooks")),
    ("gl_accounts", "accounts", Some("weldbooks")),
    ("goals", "projects", Some("weldflow")),
    ("icp_declarations", "reports", Some("weldbooks")),
    ("invoices", "invoices", Some("weldbooks")),
    ("journal_entries", "journal", Some("weldbooks")),
    ("knowledge", "knowledge", Some("weldknow")),
    ("leads", "leads", None),
    ("legal_entities", "legal_entities", None),
    ("mail_accounts", "accounts", Some("weldmail")),
    ("mail_attachments", "messages", Some("weldmail")),
    ("mail_drafts", "messages", Some("weldmail")),
    ("mail_folders", "accounts", Some("weldmail")),
    ("mail_labels", "accounts", Some("weldmail")),
    ("mail_messages", "messages", Some("weldmail")),
    ("members", "team", None),
    ("milestones", "milestones", Some("weldflow")),
    ("opportunities", "opportunities", None),
    ("panel", "panel_reports", Some("weldpanel")),
    ("panel_reports", "panel_reports", Some("weldpanel")),
    ("payments", "invoices", Some("weldbooks")),
    ("people", "people", None),
    ("presentations", "presentations", Some("weldslides")),
    ("pipeline_stages", "pipelines", None),
    ("pipelines", "pipelines", None),
    ("project_documents", "projects", Some("weldflow")),
    ("project_files", "projects", Some("weldflow")),
    ("project_labels", "projects", Some("weldflow")),
    ("project_members", "projects", Some("weldflow")),
    ("project_messages", "projects", Some("weldflow")),
    ("project_sheets", "projects", Some("weldflow")),
    ("projects", "projects", Some("weldflow")),
    ("quotes", "quotes", None),
    ("reach_campaigns", "reach_campaigns", Some("weldreach")),
    ("reach_inbox", "reach_inbox", Some("weldreach")),
    ("reach_prospects", "reach_prospects", Some("weldreach")),
    ("reach_settings", "reach_settings", Some("weldreach")),
    ("reconciliation_rules", "banking", Some("weldbooks")),
    ("recurring_invoices", "invoices", Some("weldbooks")),
    ("reports", "reports", None),
    ("settings", "settings", None),
    ("social_accounts", "accounts", Some("weldsocial")),
    ("social_analytics", "analytics", Some("weldsocial")),
    ("social_campaigns", "campaigns", Some("weldsocial")),
    ("social_posts", "posts", Some("weldsocial")),
    ("sprints", "projects", Some("weldflow")),
    ("square", "integrations", None),
    ("task_comments", "tasks", None),
    ("task_tags", "tasks", None),
    ("tasks", "tasks", None),
    ("tax_rates", "taxes", Some("weldbooks")),
    ("tickets", "tickets", Some("welddesk")),
    ("time_entries", "time", Some("weldflow")),
    ("user-apps", "weldapps", None),
    ("vat_returns", "reports", Some("weldbooks")),
    ("webhooks", "webhooks", None),
    ("whiteboards", "projects", Some("weldflow")),
    ("workflows", "workflows", Some("weldconnect")),
];

/// The catalog object and app a scope's namespace acts on.
pub fn scope_object(namespace: &str) -> Option<(&'static str, Option<&'static str>)> {
    SCOPE_OBJECTS
        .iter()
        .find(|(name, _, _)| *name == namespace)
        .map(|(_, object, app)| (*object, *app))
}

/// The actions an app holding a scope with `verb` can perform.
fn kept_actions(verb: &str) -> &'static [&'static str] {
    match verb {
        "read" => &["read"],
        "write" => &["create", "update", "delete"],
        // Sending mail is creating a message in the app.
        "send" => &["create"],
        "manage" => &["manage"],
        "reply" => &["reply"],
        "connect" => &["use"],
        "*" => &[
            "read", "create", "update", "delete", "manage", "reply", "use",
        ],
        _ => &[],
    }
}

/// The catalog permissions (and the app whose grants count) behind `scope`.
fn scope_requirements(scope: &str) -> Vec<(String, Option<&'static str>)> {
    if scope == "*" {
        let mut all: Vec<_> = SCOPE_OBJECTS
            .iter()
            .flat_map(|(namespace, _, _)| scope_requirements(&format!("{namespace}:*")))
            .collect();
        all.push((UNMAPPED_SCOPE_PERMISSION.to_owned(), None));
        return all;
    }
    let (namespace, verb) = scope.split_once(':').unwrap_or((scope, ""));
    // Scheduling a WeldBound campaign, and nothing else of the campaign's (the
    // pinned route of external-api).
    let campaign_send = ("bound_send:create".to_owned(), None);
    if scope == "bound_campaigns:send" {
        return vec![campaign_send];
    }
    let mut required = Vec::new();
    if let Some((object, app)) = scope_object(namespace) {
        // WeldHost's DNS zones and records sit under the `domains` scopes.
        let dns = (namespace == "domains").then_some("dns");
        for object in std::iter::once(object).chain(dns) {
            for action in kept_actions(verb) {
                let key = format!("{object}:{action}");
                if all_permission_keys().any(|known| known == key) {
                    required.push((key, app));
                }
            }
        }
        if scope == "bound_campaigns:*" {
            required.push(campaign_send);
        }
    }
    if required.is_empty() {
        required.push((UNMAPPED_SCOPE_PERMISSION.to_owned(), None));
    }
    required
}

/// The first permission `subject` lacks for handing out `scopes`, if any.
pub fn missing_scope_permission<P: PermissionSubject + ?Sized>(
    subject: &P,
    scopes: &[String],
) -> Option<String> {
    scopes
        .iter()
        .flat_map(|scope| scope_requirements(scope))
        .find(|(permission, app)| !has_app_permission(subject, permission, *app))
        .map(|(permission, _)| permission)
}

#[cfg(test)]
mod tests {
    use weldsuite_catalogs::permissions;

    use super::*;
    use crate::app_scope::Grants;

    fn grants(keys: &[&str]) -> Grants {
        Grants {
            permissions: keys.iter().map(|key| (*key).to_owned()).collect(),
            denies: Vec::new(),
        }
    }

    fn missing(subject: &Grants, scopes: &[&str]) -> Option<String> {
        let scopes: Vec<String> = scopes.iter().map(|s| (*s).to_owned()).collect();
        missing_scope_permission(subject, &scopes)
    }

    #[test]
    fn a_scope_is_handed_out_only_with_every_action_it_allows() {
        let reader = grants(&["tickets:read"]);
        assert_eq!(missing(&reader, &["tickets:read"]), None);
        assert_eq!(
            missing(&reader, &["tickets:read", "tickets:write"]).as_deref(),
            Some("tickets:create")
        );
        let editor = grants(&["tickets:read", "tickets:create", "tickets:update"]);
        assert_eq!(
            missing(&editor, &["tickets:write"]).as_deref(),
            Some("tickets:delete")
        );
        assert!(missing(&editor, &["tickets:*"]).is_some());
    }

    #[test]
    fn dns_campaign_sends_and_unknown_scopes_need_their_own_permissions() {
        let domains = grants(&["domains:read"]);
        assert_eq!(
            missing(&domains, &["domains:read"]).as_deref(),
            Some("dns:read")
        );
        assert_eq!(
            missing(&grants(&[]), &["bound_campaigns:send"]).as_deref(),
            Some("bound_send:create")
        );
        assert_eq!(
            missing(&grants(&[]), &["something_new:read"]).as_deref(),
            Some(UNMAPPED_SCOPE_PERMISSION)
        );
    }

    #[test]
    fn every_scope_needs_the_owners_grants() {
        let role = |name: &str| Grants {
            permissions: permissions().system_roles[name].permissions.clone(),
            denies: Vec::new(),
        };
        assert_eq!(missing(&role("OWNER"), &["*"]), None);
        assert!(missing(&role("MEMBER"), &["*"]).is_some());
    }
}
