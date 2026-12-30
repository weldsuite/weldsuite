//! Which master rows belong to one workspace, for `workspace export`: a rule
//! for every master table, in the order an import writes them (a table
//! after the ones its foreign keys point at). A master table without a rule
//! fails the unit test below, so a new table is decided on, not left out
//! unnoticed.

/// How a table's rows of one workspace are found. `{refs}` stands for the
/// workspace's references (its id and its organization id) as a text array.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Filter {
    /// `workspaces` itself.
    Id,
    Workspace,
    WorkspaceOrOrg,
    Org,
    /// The apps it owns or has installed: an install needs its app.
    Apps,
    /// The versions and clients of those apps.
    OfApps,
}

const APPS: &str = "owner_workspace_id = any({refs}) \
     or id in (select app_id from public.user_app_installs where workspace_id = any({refs}))";
const OF_APPS: &str = "app_id in (select id from public.user_apps \
     where owner_workspace_id = any({refs}) \
        or id in (select app_id from public.user_app_installs where workspace_id = any({refs})))";

impl Filter {
    /// The `where`, with `refs` (a SQL text array) in it.
    pub(crate) fn sql(self, refs: &str) -> String {
        let template = match self {
            Self::Id => "id = any({refs})",
            Self::Workspace => "workspace_id = any({refs})",
            Self::WorkspaceOrOrg => "workspace_id = any({refs}) or clerk_org_id = any({refs})",
            Self::Org => "clerk_org_id = any({refs})",
            Self::Apps => APPS,
            Self::OfApps => OF_APPS,
        };
        template.replace("{refs}", refs)
    }

    /// The table's own columns the filter reads.
    #[cfg(test)]
    fn columns(self) -> &'static [&'static str] {
        match self {
            Self::Id => &["id"],
            Self::Workspace => &["workspace_id"],
            Self::WorkspaceOrOrg => &["workspace_id", "clerk_org_id"],
            Self::Org => &["clerk_org_id"],
            Self::Apps => &["owner_workspace_id", "id"],
            Self::OfApps => &["app_id"],
        }
    }
}

/// What an export does with a master table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rule {
    /// The workspace's rows go with it; an import refuses one whose key is
    /// taken.
    Rows(Filter),
    /// Rows other workspaces may share (an app several installed): an
    /// import adds the ones the install lacks and keeps the ones it has.
    Shared(Filter),
    /// The install's own, not the workspace's.
    Skip(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MasterTable {
    pub(crate) name: &'static str,
    pub(crate) rule: Rule,
}

const fn rows(name: &'static str, filter: Filter) -> MasterTable {
    MasterTable {
        name,
        rule: Rule::Rows(filter),
    }
}

const fn shared(name: &'static str, filter: Filter) -> MasterTable {
    MasterTable {
        name,
        rule: Rule::Shared(filter),
    }
}

const fn skip(name: &'static str, why: &'static str) -> MasterTable {
    MasterTable {
        name,
        rule: Rule::Skip(why),
    }
}

const BILLING: &str = "billing is the install's own: Mollie accounts, invoices and payments stay";
const CATALOGUE: &str = "the App Store catalogue is the install's own";
const PARTNERS: &str = "resellers and their licences are the install's own";
const PRICES: &str = "the install's own price list";
const LAKEHOUSE: &str = "the install's analytics catalogue";
const INSTALL: &str = "the install's own";

use Filter::{Apps, Id, OfApps, Org, Workspace, WorkspaceOrOrg};

/// Every master table, in the order an import writes them.
pub(crate) const MASTER: &[MasterTable] = &[
    rows("workspaces", Id),
    shared("user_apps", Apps),
    shared("user_app_versions", OfApps),
    shared("user_app_oauth_clients", OfApps),
    rows("user_app_installs", Workspace),
    rows("user_app_tokens", Workspace),
    rows("ad_sync_index", WorkspaceOrOrg),
    skip(
        "admin_audit_events",
        "the staff audit stays with the install that wrote it",
    ),
    skip("admin_users", "the install's own staff list"),
    skip("ai_gateway_credits", INSTALL),
    rows("ai_provider_usage", Workspace),
    rows("api_key_registry", Workspace),
    skip("app_catalog", CATALOGUE),
    rows("app_developer_accounts", Workspace),
    skip("app_screenshots", CATALOGUE),
    rows("bank_feed_connection_index", Org),
    skip("billing_accounts", BILLING),
    skip("billing_invoices", BILLING),
    skip("billing_payments", BILLING),
    // WeldBound's signup keys go with the workspace, so its forms keep
    // working; its sending tier and overrides too, like the outbound mail
    // policies.
    rows("bound_publishable_keys", Workspace),
    rows("bound_sending_policies", Workspace),
    rows("commerce_connection_registry", Workspace),
    // The storefront fees its payments carried go with the workspace, like
    // its credit ledger, so a payment read back on the new install neither
    // takes nor invoices its fee again.
    rows("commerce_platform_fees", Workspace),
    skip("credit_packages", PRICES),
    rows("credit_transactions", Workspace),
    skip("database_pool", INSTALL),
    rows("digest_schedules", Workspace),
    rows("domain_forwards", Workspace),
    skip("domain_pricing", PRICES),
    rows("drive_link_registry", Workspace),
    skip("enterprise_inquiries", "WeldSuite's own sales inquiries"),
    rows("feature_flag_overrides", Workspace),
    skip("feature_requests", "WeldSuite's own feedback board"),
    rows("form_abuse_reports", Workspace),
    rows("form_invitation_registry", WorkspaceOrOrg),
    rows("form_link_registry", WorkspaceOrOrg),
    rows("forms_custom_domains", Workspace),
    skip(
        "free_phone_numbers",
        "accounts at the install's own identity provider, hashed with its own key",
    ),
    rows("helpcenter_domain_registry", Workspace),
    skip("iceberg_namespace_properties", LAKEHOUSE),
    skip("iceberg_tables", LAKEHOUSE),
    rows("mail_account_registry", Workspace),
    skip("mail_dmarc_pool_daily", "the install's own DMARC reports"),
    skip("mail_dmarc_report_log", "the install's own DMARC reports"),
    rows("mail_domain_registry", Workspace),
    skip("mail_threat_indicators", "the install's own threat list"),
    rows("merge_provider_index", Workspace),
    skip("neon_shared_projects", "the install's own shards"),
    rows("outbound_mail_cases", Workspace),
    rows("outbound_mail_events", Workspace),
    rows("outbound_mail_policies", Workspace),
    rows("panel_custom_domains", Workspace),
    rows("panel_erasure_ledger", Workspace),
    rows("panel_key_registry", Workspace),
    rows("panel_project_registry", Workspace),
    rows("panel_schedule_registry", Workspace),
    rows("panel_share_registry", Workspace),
    rows("panel_usage_monthly", Workspace),
    skip("partner_contracts", PARTNERS),
    skip("partner_credit_grants", PARTNERS),
    skip("partner_licence_packages", PARTNERS),
    skip("partner_members", PARTNERS),
    skip("partner_statement_lines", PARTNERS),
    skip("partner_statements", PARTNERS),
    skip("partner_territories", PARTNERS),
    skip("partner_workspace_requests", PARTNERS),
    skip("partners", PARTNERS),
    rows("payroll_usage_events", Workspace),
    skip(
        "peppol_participant_index",
        "a Peppol registration is made with the install's own access point account",
    ),
    skip("personal_accounts", "the consumer product is retired"),
    skip(
        "personal_addresses",
        "logins of accounts at the install's own identity provider",
    ),
    rows("phone_number_registry", Org),
    skip(
        "plans",
        "the install's own plans: the workspace keeps its plan where this install has it",
    ),
    rows("postpeer_post_index", Org),
    rows("presentation_links", Workspace),
    rows("reach_routes", WorkspaceOrOrg),
    rows("reach_warmup_mailboxes", WorkspaceOrOrg),
    skip(
        "reach_warmup_messages",
        "the warm-up network's log; the mailboxes warm up again",
    ),
    rows("sign_link_registry", WorkspaceOrOrg),
    rows("storefront_hosts", Workspace),
    rows("storefront_key_registry", Workspace),
    skip("system_settings", "the install's own settings"),
    skip("telephony_number_pricing", PRICES),
    skip("telephony_service_rates", PRICES),
    rows("telnyx_porting_order_index", Org),
    rows("usage_meters", Workspace),
    skip(
        "user_app_dev_sessions",
        "`weld app dev` sessions: the developer starts one again",
    ),
    skip(
        "user_workspaces",
        "members belong to the identity provider: an import invites them again by email",
    ),
    skip(
        "users",
        "accounts belong to the install's identity provider",
    ),
    rows("widget_registry", Workspace),
    rows("workflow_webhook_registry", Workspace),
    rows("workspace_app_access", Workspace),
    rows("workspace_credits", Workspace),
    skip("workspace_database_moves", "the install's own moves"),
    rows("workspace_due_index", Workspace),
    skip(
        "workspace_invitations",
        "invitations of the old install don't open here; an import sends new ones",
    ),
    skip("workspace_licence_changes", PARTNERS),
    skip("workspace_licences", PARTNERS),
    rows("workspace_seat_snapshots", Workspace),
    rows("workspace_sso", WorkspaceOrOrg),
    rows("workspace_usage", Workspace),
];

/// Columns of the workspace row the install owns: where its database is and
/// whether it is ready. An import clears them and provisions anew.
pub(crate) const PLACEMENT_COLUMNS: &[&str] = &[
    "neon_project_id",
    "neon_database_name",
    "shared_project_id",
    "neon_branch_id",
    "neon_role_name",
    "neon_region",
    "database_url",
    "database_provisioned_at",
    "provisioning_error",
];

/// The rule for `table`, if there is one.
#[cfg(test)]
fn rule(table: &str) -> Option<Rule> {
    MASTER
        .iter()
        .find(|entry| entry.name == table)
        .map(|entry| entry.rule)
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};

    use super::*;

    fn schema() -> BTreeMap<String, BTreeSet<String>> {
        weldsuite_schema::master::tables()
            .into_iter()
            .map(|table| {
                (
                    table.ddl.name.to_owned(),
                    table
                        .columns
                        .iter()
                        .map(|column| column.name.to_owned())
                        .collect(),
                )
            })
            .collect()
    }

    #[test]
    fn every_master_table_has_one_rule_and_its_columns_exist() {
        let schema = schema();
        let ruled: BTreeSet<&str> = MASTER.iter().map(|entry| entry.name).collect();
        assert_eq!(ruled.len(), MASTER.len(), "a table listed twice");
        let missing: Vec<&String> = schema
            .keys()
            .filter(|table| !ruled.contains(table.as_str()))
            .collect();
        assert!(
            missing.is_empty(),
            "master tables without a rule: {missing:?}"
        );
        for entry in MASTER {
            let columns = schema
                .get(entry.name)
                .unwrap_or_else(|| panic!("{} is not a master table", entry.name));
            if let Rule::Rows(filter) | Rule::Shared(filter) = entry.rule {
                for column in filter.columns() {
                    assert!(
                        columns.contains(*column),
                        "{}: no column {column}",
                        entry.name
                    );
                }
            }
        }
        for column in PLACEMENT_COLUMNS {
            assert!(
                schema["workspaces"].contains(*column),
                "workspaces.{column}"
            );
        }
    }

    #[test]
    fn filters_inline_the_references() {
        assert_eq!(
            Filter::WorkspaceOrOrg.sql("array['ws_1']::text[]"),
            "workspace_id = any(array['ws_1']::text[]) or clerk_org_id = any(array['ws_1']::text[])"
        );
        assert_eq!(
            rule("users"),
            Some(Rule::Skip(
                "accounts belong to the install's identity provider"
            ))
        );
        assert_eq!(rule("workspaces"), Some(Rule::Rows(Filter::Id)));
        assert_eq!(rule("nothing"), None);
    }
}
