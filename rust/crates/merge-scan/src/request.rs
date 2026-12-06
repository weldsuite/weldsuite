//! What the server asks a scanner pod to do (`POST /v1/scan`).

use serde::{Deserialize, Serialize};

use crate::kind::Kind;

/// How much of the repository the pod got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanMode {
    /// The whole snapshot.
    #[default]
    Full,
    /// Only manifests and lockfiles (a repository over the snapshot caps):
    /// dependencies and licences only.
    ManifestsOnly,
}

impl ScanMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::ManifestsOnly => "manifests_only",
        }
    }
}

/// One scan, as the pod runs it. Built by the server from the workspace's
/// policy and the trigger; the pod trusts it (it comes over the token-checked
/// agent port from the server only).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRequest {
    /// `merge_scans.id`, echoed in the results.
    pub scan_id: String,
    /// What to look for. `dependency` and `licence` run SCALIBR, `secret`
    /// Betterleaks, `code` Opengrep, `config` Trivy.
    pub kinds: Vec<Kind>,
    #[serde(default)]
    pub mode: ScanMode,
    /// The policy's globs ([`crate::paths::glob_match`]); matching files are
    /// left out of every scanner.
    #[serde(default)]
    pub ignore_paths: Vec<String>,
    /// Rule and check ids to leave out (the policy's `disabled_rules` plus
    /// [`crate::kind::DEFAULT_OFF_RULES`]).
    #[serde(default)]
    pub disabled_rules: Vec<String>,
    /// The key secrets are hashed under ([`crate::fingerprint::workspace_secret_key`]).
    pub secret_key: String,
    /// Only these snapshot paths for code and config findings (a pull
    /// request's changed files); `None` scans everything.
    #[serde(default)]
    pub targets: Option<Vec<String>>,
    /// Look for secrets in the snapshot. Pull request scans set it false:
    /// their secrets come from the diff (`PUT /v1/diff`), which the pod scans
    /// whenever one was uploaded.
    #[serde(default = "yes")]
    pub secrets_in_snapshot: bool,
    /// Keep up to [`crate::results::MAX_SNIPPET_LINES`] lines of matched code
    /// on code and config findings (the policy's `store_snippets`). Never for
    /// secrets.
    #[serde(default = "yes")]
    pub store_snippets: bool,
}

fn yes() -> bool {
    true
}

impl ScanRequest {
    pub fn wants(&self, kind: Kind) -> bool {
        self.kinds.contains(&kind)
    }

    /// Whether SCALIBR runs.
    pub fn wants_inventory(&self) -> bool {
        self.kinds.iter().any(|kind| kind.needs_inventory())
    }

    /// Whether a rule or check is turned off.
    pub fn rule_disabled(&self, rule_id: &str) -> bool {
        self.disabled_rules.iter().any(|rule| rule == rule_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_wire_shape_with_defaults() {
        let request: ScanRequest = serde_json::from_str(
            r#"{"scanId":"msc_1","kinds":["dependency","secret"],"secretKey":"ab"}"#,
        )
        .expect("request");
        assert_eq!(request.mode, ScanMode::Full);
        assert!(request.secrets_in_snapshot);
        assert!(request.store_snippets);
        assert!(request.wants_inventory());
        assert!(!request.wants(Kind::Code));
        assert_eq!(request.targets, None);
        let wire = serde_json::to_value(&request).expect("json");
        assert_eq!(wire["scanId"], "msc_1");
        assert_eq!(wire["mode"], "full");
        assert_eq!(wire["secretsInSnapshot"], true);
    }
}
