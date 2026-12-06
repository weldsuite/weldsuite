//! Finding kinds and severities, and how each tool's levels map onto them
//! (the plan's "Severity and prioritisation").

use serde::{Deserialize, Serialize};

/// What a finding is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// A vulnerable dependency (SCA).
    Dependency,
    /// A leaked secret.
    Secret,
    /// Insecure code (SAST).
    Code,
    /// Misconfigured infrastructure-as-code.
    Config,
    /// A dependency licence the workspace doesn't allow.
    Licence,
}

impl Kind {
    pub const ALL: [Self; 5] = [
        Self::Dependency,
        Self::Secret,
        Self::Code,
        Self::Config,
        Self::Licence,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dependency => "dependency",
            Self::Secret => "secret",
            Self::Code => "code",
            Self::Config => "config",
            Self::Licence => "licence",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == raw)
    }

    /// Whether the kind needs the dependency inventory (SCALIBR).
    pub fn needs_inventory(self) -> bool {
        matches!(self, Self::Dependency | Self::Licence)
    }
}

impl std::fmt::Display for Kind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// How bad a finding is. Ordered: `Unknown < Low < Medium < High < Critical`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Unknown,
    Low,
    Medium,
    High,
    Critical,
}

impl Severity {
    /// Most severe first, as lists and counts show them.
    pub const DESCENDING: [Self; 5] = [
        Self::Critical,
        Self::High,
        Self::Medium,
        Self::Low,
        Self::Unknown,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Critical => "critical",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        Self::DESCENDING
            .into_iter()
            .find(|severity| severity.as_str().eq_ignore_ascii_case(raw.trim()))
    }

    /// A sort key, higher is worse (`Unknown` 0 … `Critical` 4).
    pub fn rank(self) -> u8 {
        match self {
            Self::Unknown => 0,
            Self::Low => 1,
            Self::Medium => 2,
            Self::High => 3,
            Self::Critical => 4,
        }
    }

    /// At or above `threshold`.
    pub fn at_least(self, threshold: Self) -> bool {
        self >= threshold
    }

    /// From a CVSS v4 or v3.1 base score: critical ≥ 9, high ≥ 7, medium ≥ 4,
    /// low > 0; `Unknown` for 0, a negative or a non-number.
    pub fn from_cvss(score: f64) -> Self {
        if !score.is_finite() || score <= 0.0 {
            Self::Unknown
        } else if score >= 9.0 {
            Self::Critical
        } else if score >= 7.0 {
            Self::High
        } else if score >= 4.0 {
            Self::Medium
        } else {
            Self::Low
        }
    }

    /// From a GitHub advisory's `database_specific.severity` (`CRITICAL`,
    /// `HIGH`, `MODERATE`, `LOW`).
    pub fn from_ghsa(raw: &str) -> Self {
        match raw.trim().to_ascii_uppercase().as_str() {
            "CRITICAL" => Self::Critical,
            "HIGH" => Self::High,
            "MODERATE" | "MEDIUM" => Self::Medium,
            "LOW" => Self::Low,
            _ => Self::Unknown,
        }
    }

    /// From an Opengrep rule's level: `ERROR` high, `WARNING` medium, `INFO`
    /// low.
    pub fn from_opengrep(raw: &str) -> Self {
        match raw.trim().to_ascii_uppercase().as_str() {
            "ERROR" | "HIGH" | "CRITICAL" => Self::High,
            "WARNING" | "MEDIUM" => Self::Medium,
            "INFO" | "LOW" | "INVENTORY" | "EXPERIMENT" => Self::Low,
            _ => Self::Unknown,
        }
    }

    /// From Trivy's own levels (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`,
    /// `UNKNOWN`).
    pub fn from_trivy(raw: &str) -> Self {
        Self::parse(raw).unwrap_or(Self::Unknown)
    }

    /// The lower of the two.
    #[must_use]
    pub fn capped_at(self, cap: Self) -> Self {
        self.min(cap)
    }

    /// The higher of the two.
    #[must_use]
    pub fn raised_to(self, floor: Self) -> Self {
        self.max(floor)
    }
}

impl std::fmt::Display for Severity {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The severity a dependency finding counts at for pull request checks and
/// automatic issues: known-exploited raises it to at least `High`, a version
/// read from a range (no lockfile) caps it at `Medium`.
pub fn gating_severity(severity: Severity, known_exploited: bool, from_range: bool) -> Severity {
    let raised = if known_exploited {
        severity.raised_to(Severity::High)
    } else {
        severity
    };
    if from_range {
        raised.capped_at(Severity::Medium)
    } else {
        raised
    }
}

/// The severity a secret starts at: `High`, or `Low` in a test-like or docs
/// path (`crate::paths::is_test_like`, `crate::paths::is_docs`).
pub fn secret_severity(path: &str) -> Severity {
    if crate::paths::is_test_like(path) || crate::paths::is_docs(path) {
        Severity::Low
    } else {
        Severity::High
    }
}

/// Rules that are off unless a workspace turns them on: audit rules that
/// flag patterns, not weaknesses (phase 0 found two of them made up 329 of
/// 382 findings on this monorepo).
pub const DEFAULT_OFF_RULES: &[&str] = &[
    "javascript_dos_rule-non-literal-regexp",
    "javascript_pathtraversal_rule-non-literal-fs-filename",
    "javascript_require_rule-non-literal-require",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_round_trip() {
        for kind in Kind::ALL {
            assert_eq!(Kind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(Kind::parse("sast"), None);
        assert!(Kind::Licence.needs_inventory());
        assert!(!Kind::Secret.needs_inventory());
    }

    #[test]
    fn severities_order_and_map() {
        assert!(Severity::Critical > Severity::High);
        assert!(Severity::Low > Severity::Unknown);
        assert_eq!(Severity::from_cvss(9.8), Severity::Critical);
        assert_eq!(Severity::from_cvss(7.0), Severity::High);
        assert_eq!(Severity::from_cvss(4.0), Severity::Medium);
        assert_eq!(Severity::from_cvss(0.1), Severity::Low);
        assert_eq!(Severity::from_cvss(0.0), Severity::Unknown);
        assert_eq!(Severity::from_cvss(f64::NAN), Severity::Unknown);
        assert_eq!(Severity::from_ghsa("MODERATE"), Severity::Medium);
        assert_eq!(Severity::from_opengrep("ERROR"), Severity::High);
        assert_eq!(Severity::from_opengrep("WARNING"), Severity::Medium);
        assert_eq!(Severity::from_trivy("CRITICAL"), Severity::Critical);
        assert_eq!(Severity::from_trivy("weird"), Severity::Unknown);
        assert_eq!(Severity::parse(" High "), Some(Severity::High));
    }

    #[test]
    fn gating_raises_kev_and_caps_ranges() {
        assert_eq!(
            gating_severity(Severity::Medium, true, false),
            Severity::High
        );
        assert_eq!(
            gating_severity(Severity::Critical, false, true),
            Severity::Medium
        );
        assert_eq!(
            gating_severity(Severity::Critical, true, true),
            Severity::Medium
        );
        assert_eq!(gating_severity(Severity::Low, false, false), Severity::Low);
    }

    #[test]
    fn secrets_in_tests_and_docs_start_low() {
        assert_eq!(secret_severity("src/config.rs"), Severity::High);
        assert_eq!(secret_severity("tests/fixtures/key.pem"), Severity::Low);
        assert_eq!(secret_severity("docs/api.md"), Severity::Low);
    }
}
