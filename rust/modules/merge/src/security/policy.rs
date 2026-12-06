//! The workspace policy as the scan reads it (`merge_security_settings`, or
//! the defaults), and the [`weldsuite_merge_scan::ScanRequest`] built from it.
//!
//! `disabled_rules` semantics: the entries are rule and check ids the pod
//! leaves out. [`weldsuite_merge_scan::kind::DEFAULT_OFF_RULES`] (audit rules
//! that flag patterns, not weaknesses) are off for every workspace; a
//! workspace turns one back on by listing it with a leading `+`
//! (`+javascript_dos_rule-non-literal-regexp`). A `+` entry is never sent to
//! the pod as a disabled rule.

use std::collections::BTreeMap;

use sea_orm::{DbErr, EntityTrait};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_merge_scan::kind::DEFAULT_OFF_RULES;
use weldsuite_merge_scan::{Kind, ScanMode, ScanRequest, Severity};
use weldsuite_schema::tenant::merge_security_settings;

use crate::db::{Row, json_row};

/// The default SLA in days, per severity (low has none).
pub(crate) const DEFAULT_SLA_DAYS: [(Severity, u32); 3] = [
    (Severity::Critical, 7),
    (Severity::High, 30),
    (Severity::Medium, 90),
];

/// `licence_mode`.
pub(crate) const LICENCE_MODES: [&str; 2] = ["report", "fail"];

/// What a workspace's settings say, read tolerantly (a column that is not
/// what it should be reads as its default).
#[derive(Debug, Clone, PartialEq)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "one flag per settings column"
)]
pub(crate) struct Policy {
    pub(crate) pr_scans: bool,
    pub(crate) pr_fail_severity: Severity,
    pub(crate) fail_on_error: bool,
    pub(crate) scan_fork_pull_requests: bool,
    pub(crate) ignore_dev_dependencies_in_pr: bool,
    pub(crate) all_repositories: bool,
    pub(crate) enabled_kinds: Vec<Kind>,
    pub(crate) ignore_paths: Vec<String>,
    pub(crate) disabled_rules: Vec<String>,
    pub(crate) licence_allow: Vec<String>,
    pub(crate) licence_deny: Vec<String>,
    pub(crate) licence_fail: bool,
    pub(crate) auto_issue_severity: Option<Severity>,
    pub(crate) auto_issue_team_id: Option<String>,
    pub(crate) sla_days: BTreeMap<Severity, u32>,
    pub(crate) store_snippets: bool,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            pr_scans: true,
            pr_fail_severity: Severity::High,
            fail_on_error: false,
            scan_fork_pull_requests: true,
            ignore_dev_dependencies_in_pr: false,
            all_repositories: false,
            enabled_kinds: Kind::ALL.to_vec(),
            ignore_paths: Vec::new(),
            disabled_rules: Vec::new(),
            licence_allow: Vec::new(),
            licence_deny: Vec::new(),
            licence_fail: false,
            auto_issue_severity: None,
            auto_issue_team_id: None,
            sla_days: DEFAULT_SLA_DAYS.into_iter().collect(),
            store_snippets: true,
        }
    }
}

fn strings(row: &Row, key: &str) -> Option<Vec<String>> {
    let list = row.get(key)?.as_array()?;
    Some(
        list.iter()
            .filter_map(|item| item.as_str().map(str::to_owned))
            .collect(),
    )
}

fn flag(row: &Row, key: &str, default: bool) -> bool {
    row.get(key).and_then(Value::as_bool).unwrap_or(default)
}

impl Policy {
    /// The policy a settings row (as the entity serialises it) holds.
    pub(crate) fn from_row(row: &Row) -> Self {
        let defaults = Self::default();
        let kinds = strings(row, "enabledKinds").map(|kinds| {
            kinds
                .iter()
                .filter_map(|kind| Kind::parse(kind))
                .collect::<Vec<_>>()
        });
        let sla_days = match row.get("slaDays").and_then(Value::as_object) {
            Some(map) => map
                .iter()
                .filter_map(|(severity, days)| {
                    let severity = Severity::parse(severity)?;
                    let days = u32::try_from(days.as_u64()?).ok()?;
                    (days > 0).then_some((severity, days))
                })
                .collect(),
            None => defaults.sla_days.clone(),
        };
        Self {
            pr_scans: flag(row, "prScans", defaults.pr_scans),
            pr_fail_severity: row
                .get("prFailSeverity")
                .and_then(Value::as_str)
                .and_then(Severity::parse)
                .unwrap_or(defaults.pr_fail_severity),
            fail_on_error: flag(row, "failOnError", defaults.fail_on_error),
            scan_fork_pull_requests: flag(
                row,
                "scanForkPullRequests",
                defaults.scan_fork_pull_requests,
            ),
            ignore_dev_dependencies_in_pr: flag(
                row,
                "ignoreDevDependenciesInPr",
                defaults.ignore_dev_dependencies_in_pr,
            ),
            all_repositories: flag(row, "allRepositories", defaults.all_repositories),
            enabled_kinds: kinds.unwrap_or(defaults.enabled_kinds),
            ignore_paths: strings(row, "ignorePaths").unwrap_or_default(),
            disabled_rules: strings(row, "disabledRules").unwrap_or_default(),
            licence_allow: strings(row, "licenceAllow").unwrap_or_default(),
            licence_deny: strings(row, "licenceDeny").unwrap_or_default(),
            licence_fail: row.get("licenceMode").and_then(Value::as_str) == Some("fail"),
            auto_issue_severity: row
                .get("autoIssueSeverity")
                .and_then(Value::as_str)
                .and_then(Severity::parse),
            auto_issue_team_id: row
                .get("autoIssueTeamId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            sla_days,
            store_snippets: flag(row, "storeSnippets", defaults.store_snippets),
        }
    }

    /// The workspace's policy: its settings row, or the defaults.
    pub(crate) async fn load(db: &PgPool) -> Result<Self, DbErr> {
        Ok(match settings_row(db).await? {
            Some(row) => Self::from_row(&row),
            None => Self::default(),
        })
    }

    pub(crate) fn wants(&self, kind: Kind) -> bool {
        self.enabled_kinds.contains(&kind)
    }

    /// The rule ids the pod leaves out: the default-off audit rules, unless
    /// re-enabled with `+<id>`, and the workspace's own entries.
    pub(crate) fn pod_disabled_rules(&self) -> Vec<String> {
        let mut rules: Vec<String> = DEFAULT_OFF_RULES
            .iter()
            .filter(|rule| {
                !self
                    .disabled_rules
                    .iter()
                    .any(|entry| entry.strip_prefix('+') == Some(**rule))
            })
            .map(|rule| (*rule).to_owned())
            .collect();
        for entry in &self.disabled_rules {
            if !entry.starts_with('+') && !rules.contains(entry) {
                rules.push(entry.clone());
            }
        }
        rules
    }

    /// What to ask the pod for. `kinds` are the policy's, narrowed to what
    /// the mode can do (a manifests-only scan has no code to look at).
    /// `secret_key` is the workspace's key
    /// ([`weldsuite_merge_scan::fingerprint::workspace_secret_key`]); without
    /// one no secret scan runs.
    pub(crate) fn scan_request(
        &self,
        scan_id: &str,
        secret_key: Option<&str>,
        mode: ScanMode,
        targets: Option<Vec<String>>,
        secrets_in_snapshot: bool,
    ) -> ScanRequest {
        let kinds: Vec<Kind> = self
            .enabled_kinds
            .iter()
            .copied()
            .filter(|kind| match mode {
                ScanMode::Full => true,
                ScanMode::ManifestsOnly => kind.needs_inventory(),
            })
            .filter(|kind| *kind != Kind::Secret || secret_key.is_some())
            .collect();
        ScanRequest {
            scan_id: scan_id.to_owned(),
            kinds,
            mode,
            ignore_paths: self.ignore_paths.clone(),
            disabled_rules: self.pod_disabled_rules(),
            secret_key: secret_key.unwrap_or_default().to_owned(),
            targets,
            secrets_in_snapshot,
            store_snippets: self.store_snippets,
        }
    }

    /// When a finding first seen at `from` is due, from the SLA days of its
    /// severity (`None`: no SLA for it).
    pub(crate) fn sla_due(
        &self,
        severity: Severity,
        from: OffsetDateTime,
    ) -> Option<OffsetDateTime> {
        let days = *self.sla_days.get(&severity)?;
        Some(from + time::Duration::days(i64::from(days)))
    }
}

/// The workspace's one settings row, as the entity serialises it.
pub(crate) async fn settings_row(db: &PgPool) -> Result<Option<Row>, DbErr> {
    merge_security_settings::Entity::find()
        .one(&orm(db))
        .await?
        .map(|row| json_row(serde_json::to_value(row)))
        .transpose()
}

/// `GET /security/settings` while there is no row: the defaults, in the
/// row's shape (`id`, `createdAt` and `updatedAt` are null).
pub(crate) fn defaults_json() -> Value {
    let defaults = Policy::default();
    let sla: BTreeMap<&str, u32> = defaults
        .sla_days
        .iter()
        .map(|(severity, days)| (severity.as_str(), *days))
        .collect();
    json!({
        "id": null,
        "prScans": defaults.pr_scans,
        "prFailSeverity": defaults.pr_fail_severity.as_str(),
        "failOnError": defaults.fail_on_error,
        "scanForkPullRequests": defaults.scan_fork_pull_requests,
        "ignoreDevDependenciesInPr": defaults.ignore_dev_dependencies_in_pr,
        "allRepositories": defaults.all_repositories,
        "enabledKinds": defaults.enabled_kinds.iter().map(|kind| kind.as_str()).collect::<Vec<_>>(),
        "ignorePaths": [],
        "disabledRules": [],
        "licenceAllow": [],
        "licenceDeny": [],
        "licenceMode": "report",
        "autoIssueSeverity": null,
        "autoIssueTeamId": null,
        "slaDays": sla,
        "storeSnippets": defaults.store_snippets,
        "updatedByUserId": null,
        "createdAt": null,
        "updatedAt": null,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_are_the_plans() {
        let policy = Policy::default();
        assert!(policy.pr_scans);
        assert_eq!(policy.pr_fail_severity, Severity::High);
        assert!(!policy.fail_on_error);
        assert_eq!(policy.enabled_kinds.len(), 5);
        assert_eq!(policy.sla_days.get(&Severity::Critical), Some(&7));
        assert_eq!(policy.sla_days.get(&Severity::Low), None);
        assert_eq!(Policy::from_row(&defaults_json()), policy);
    }

    #[test]
    fn a_row_is_read_and_a_broken_column_reads_as_the_default() {
        let row = json!({
            "prFailSeverity": "critical",
            "failOnError": true,
            "enabledKinds": ["dependency", "bogus"],
            "licenceMode": "fail",
            "licenceDeny": ["GPL-3.0-only"],
            "autoIssueSeverity": "high",
            "slaDays": { "critical": 3, "low": 0, "bogus": 5 },
            "storeSnippets": "yes",
        });
        let policy = Policy::from_row(&row);
        assert_eq!(policy.pr_fail_severity, Severity::Critical);
        assert!(policy.fail_on_error);
        assert_eq!(policy.enabled_kinds, vec![Kind::Dependency]);
        assert!(policy.licence_fail);
        assert_eq!(policy.licence_deny, vec!["GPL-3.0-only".to_owned()]);
        assert_eq!(policy.auto_issue_severity, Some(Severity::High));
        assert_eq!(policy.sla_days.len(), 1);
        assert!(policy.store_snippets);
    }

    #[test]
    fn default_off_rules_are_sent_unless_re_enabled_with_a_plus() {
        let mut policy = Policy::default();
        let off = policy.pod_disabled_rules();
        for rule in DEFAULT_OFF_RULES {
            assert!(off.iter().any(|r| r == rule));
        }
        policy.disabled_rules = vec![format!("+{}", DEFAULT_OFF_RULES[0]), "my-rule".to_owned()];
        let off = policy.pod_disabled_rules();
        assert!(!off.iter().any(|r| r == DEFAULT_OFF_RULES[0]));
        assert!(off.iter().any(|r| r == DEFAULT_OFF_RULES[1]));
        assert!(off.iter().any(|r| r == "my-rule"));
        assert!(!off.iter().any(|r| r.starts_with('+')));
    }

    #[test]
    fn the_request_narrows_to_the_mode_and_the_key() {
        let policy = Policy::default();
        let full = policy.scan_request("msc_1", Some("ab"), ScanMode::Full, None, true);
        assert_eq!(full.kinds.len(), 5);
        assert_eq!(full.secret_key, "ab");
        let no_key = policy.scan_request("msc_1", None, ScanMode::Full, None, true);
        assert!(!no_key.kinds.contains(&Kind::Secret));
        let manifests =
            policy.scan_request("msc_1", Some("ab"), ScanMode::ManifestsOnly, None, true);
        assert_eq!(manifests.kinds, vec![Kind::Dependency, Kind::Licence]);
        let pr = policy.scan_request(
            "msc_1",
            Some("ab"),
            ScanMode::Full,
            Some(vec!["a.rs".to_owned()]),
            false,
        );
        assert!(!pr.secrets_in_snapshot);
        assert_eq!(pr.targets, Some(vec!["a.rs".to_owned()]));
    }

    #[test]
    fn sla_dates_follow_the_severity() {
        let policy = Policy::default();
        let from = OffsetDateTime::UNIX_EPOCH;
        assert_eq!(
            policy.sla_due(Severity::Critical, from),
            Some(from + time::Duration::days(7))
        );
        assert_eq!(policy.sla_due(Severity::Low, from), None);
        assert_eq!(policy.sla_due(Severity::Unknown, from), None);
    }
}
