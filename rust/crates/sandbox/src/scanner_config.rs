//! `MERGE_SCANNER_*` and `MERGE_SCAN_MAX_*`: WeldMerge's scanner pods, read
//! once per process with the server's other settings (`rust/bins/weldsuite`
//! `config.rs`). The Helm chart writes them from its `scanner` section.
//!
//! The scanner profile is the sandbox's with other numbers: its own
//! namespace, a bigger disk and a shorter life, and **no egress at all** (the
//! isolation probe expects nothing reachable, not even the public internet).
//! Without `MERGE_SCANNER_IMAGE` there are no scanner pods: scans fail with
//! `scanner_unavailable` and the reads keep working.

use std::collections::BTreeMap;
use std::time::Duration;

use serde_json::Value;

use crate::config::{CA_FILE, Limits, METADATA_PROBE, TOKEN_FILE, is_quantity};

/// The namespace the scanner pods live in, unless `MERGE_SCANNER_NAMESPACE`
/// says otherwise.
pub const DEFAULT_NAMESPACE: &str = "weldsuite-scanner";

/// A pod's resolver. Kubernetes wants one with `dnsPolicy: None`; the pod has
/// no network to ask it, and never learns the cluster's.
pub const NO_DNS: &str = "127.0.0.1";

/// What a scanner pod must not reach, besides the cloud metadata service and
/// the Kubernetes API: a public resolver's DNS and HTTPS port.
const PUBLIC_PROBES: [&str; 2] = ["9.9.9.9:53", "1.1.1.1:443"];

/// The snapshot caps (`MERGE_SCAN_MAX_ARCHIVE_BYTES`, `…_EXTRACTED_BYTES`,
/// `…_FILES`): checked by the server while it streams and by the agent in the
/// pod while it extracts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SnapshotCaps {
    pub max_archive_bytes: u64,
    pub max_extracted_bytes: u64,
    pub max_files: u64,
}

impl Default for SnapshotCaps {
    fn default() -> Self {
        Self {
            max_archive_bytes: 1 << 30,
            max_extracted_bytes: 4 << 30,
            max_files: 300_000,
        }
    }
}

/// A positive whole number from the environment, `default` when unset.
pub fn positive_u64(
    lookup: &impl Fn(&str) -> Option<String>,
    problems: &mut Vec<String>,
    name: &str,
    default: u64,
) -> u64 {
    match lookup(name)
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
    {
        None => default,
        Some(raw) => raw
            .parse::<u64>()
            .ok()
            .filter(|n| *n > 0)
            .unwrap_or_else(|| {
                problems.push(format!("{name} must be a whole number above 0"));
                default
            }),
    }
}

impl SnapshotCaps {
    /// The caps from `MERGE_SCAN_MAX_*`, each wrong one a problem.
    pub fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Self {
        let defaults = Self::default();
        Self {
            max_archive_bytes: positive_u64(
                lookup,
                problems,
                "MERGE_SCAN_MAX_ARCHIVE_BYTES",
                defaults.max_archive_bytes,
            ),
            max_extracted_bytes: positive_u64(
                lookup,
                problems,
                "MERGE_SCAN_MAX_EXTRACTED_BYTES",
                defaults.max_extracted_bytes,
            ),
            max_files: positive_u64(lookup, problems, "MERGE_SCAN_MAX_FILES", defaults.max_files),
        }
    }
}

/// The install's scanner pods.
#[derive(Clone, PartialEq)]
pub struct ScannerConfig {
    /// `MERGE_SCANNER_NAMESPACE`.
    pub namespace: String,
    /// `MERGE_SCANNER_IMAGE`: the scanner image, by digest on a real
    /// install (the namespace's admission policy admits only that).
    pub image: String,
    /// `MERGE_SCANNER_IMAGE_PULL_SECRET`: a pull secret in the scanner
    /// namespace.
    pub image_pull_secret: Option<String>,
    /// `MERGE_SCANNER_RUNTIME_CLASS` (default `gvisor`); `None` only with
    /// `none`, for a development cluster.
    pub runtime_class: Option<String>,
    /// `MERGE_SCANNER_CPU` (2), `MERGE_SCANNER_CPU_REQUEST`,
    /// `MERGE_SCANNER_MEMORY` (2Gi) and `MERGE_SCANNER_DISK` (8Gi, the
    /// `/scratch` volume).
    pub limits: Limits,
    /// `MERGE_SCANNER_IDLE_TIMEOUT_SECONDS`: the agent exits after this long
    /// without a request.
    pub idle_timeout: Duration,
    /// `MERGE_SCANNER_MAX_LIFETIME_SECONDS` (1200): `activeDeadlineSeconds`.
    pub max_lifetime: Duration,
    /// `MERGE_SCANNER_START_TIMEOUT_SECONDS`: how long a new pod may take to
    /// answer.
    pub start_timeout: Duration,
    /// `MERGE_SCANNER_MAX_PER_WORKSPACE` (2): running pods per workspace.
    pub max_per_workspace: usize,
    /// `MERGE_SCANNER_MAX_TOTAL`: running pods on the install.
    pub max_total: usize,
    /// `MERGE_SCANNER_TOKEN_SECRET`, else `SANDBOX_TOKEN_SECRET`: derives each
    /// pod's token ([`crate::scanner::scanner_token`]).
    pub token_secret: String,
    /// `MERGE_SCANNER_NODE_SELECTOR`: a JSON object of labels the pods' nodes
    /// carry.
    pub node_selector: BTreeMap<String, String>,
    /// `MERGE_SCANNER_TOLERATIONS`: a JSON array of tolerations.
    pub tolerations: Value,
    /// What the isolation check tries to reach from inside a new pod
    /// (`host:port`): the metadata service, the Kubernetes API, a public
    /// resolver and `MERGE_SCANNER_EGRESS_PROBES`. Any answer is a pod that
    /// is not isolated.
    pub egress_probes: Vec<String>,
    /// `MERGE_SCANNER_REQUIRE_ISOLATION` (default true): refuse to scan until
    /// the isolation check passed. `false` only on a development cluster.
    pub require_isolation: bool,
    /// The Kubernetes API: `MERGE_SCANNER_KUBE_API_URL`, else the
    /// sandbox's, else the in-cluster `KUBERNETES_SERVICE_HOST` and port.
    pub kube_api_url: String,
    pub kube_token_file: String,
    pub kube_ca_file: String,
    /// `MERGE_SCAN_MAX_*`.
    pub caps: SnapshotCaps,
}

impl std::fmt::Debug for ScannerConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ScannerConfig")
            .field("namespace", &self.namespace)
            .field("image", &self.image)
            .field("runtime_class", &self.runtime_class)
            .field("limits", &self.limits)
            .field("max_lifetime", &self.max_lifetime)
            .field("max_per_workspace", &self.max_per_workspace)
            .field("max_total", &self.max_total)
            .field("require_isolation", &self.require_isolation)
            .field("kube_api_url", &self.kube_api_url)
            .finish_non_exhaustive()
    }
}

/// A Kubernetes quantity in bytes (`8Gi`, `512Mi`, `1.5G`); `None` for CPU
/// units and what isn't one.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a quantity under 1e15 times a factor under 1.1e12, rounded up, is kept below u64::MAX"
)]
pub(crate) fn quantity_bytes(raw: &str) -> Option<u64> {
    let digits = raw.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let factor: f64 = match &raw[digits.len()..] {
        "" => 1.0,
        "k" => 1e3,
        "M" => 1e6,
        "G" => 1e9,
        "T" => 1e12,
        "Ki" => 1024.0,
        "Mi" => 1024.0 * 1024.0,
        "Gi" => 1024.0 * 1024.0 * 1024.0,
        "Ti" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    let value: f64 = digits.parse().ok()?;
    if !(0.0..1e15).contains(&value) {
        return None;
    }
    Some((value * factor).ceil().min(1e18) as u64)
}

impl ScannerConfig {
    /// The scanner pods, when `MERGE_SCANNER_IMAGE` is set; each wrong
    /// setting is one problem, so the server refuses to start on them.
    #[allow(clippy::too_many_lines)] // one block per setting
    pub fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let get = |name: &str| {
            lookup(name)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        let image = get("MERGE_SCANNER_IMAGE")?;
        let mut seconds = |name: &str, default: u64, min: u64| -> Duration {
            match get(name) {
                None => Duration::from_secs(default),
                Some(raw) => match raw.parse::<u64>() {
                    Ok(value) if value >= min => Duration::from_secs(value),
                    _ => {
                        problems.push(format!(
                            "{name} must be a whole number of seconds, at least {min}"
                        ));
                        Duration::from_secs(default)
                    }
                },
            }
        };
        let idle_timeout = seconds("MERGE_SCANNER_IDLE_TIMEOUT_SECONDS", 300, 30);
        let max_lifetime = seconds("MERGE_SCANNER_MAX_LIFETIME_SECONDS", 1200, 120);
        let start_timeout = seconds("MERGE_SCANNER_START_TIMEOUT_SECONDS", 120, 10);
        let mut count = |name: &str, default: usize| -> usize {
            match get(name) {
                None => default,
                Some(raw) => raw
                    .parse::<usize>()
                    .ok()
                    .filter(|n| *n > 0)
                    .unwrap_or_else(|| {
                        problems.push(format!("{name} must be a whole number above 0"));
                        default
                    }),
            }
        };
        let max_per_workspace = count("MERGE_SCANNER_MAX_PER_WORKSPACE", 2);
        let max_total = count("MERGE_SCANNER_MAX_TOTAL", 8);

        let token_secret = get("MERGE_SCANNER_TOKEN_SECRET")
            .or_else(|| get("SANDBOX_TOKEN_SECRET"))
            .unwrap_or_default();
        if token_secret.len() < 32 {
            problems.push(
                "MERGE_SCANNER_TOKEN_SECRET (or SANDBOX_TOKEN_SECRET) is required with \
                 MERGE_SCANNER_IMAGE (at least 32 characters, the same on every replica)"
                    .to_owned(),
            );
        }
        let defaults = Limits {
            cpu: "2".to_owned(),
            cpu_request: "500m".to_owned(),
            memory: "2Gi".to_owned(),
            disk: "8Gi".to_owned(),
        };
        let mut quantity = |name: &str, default: &str| -> String {
            let value = get(name).unwrap_or_else(|| default.to_owned());
            if !is_quantity(&value) {
                problems.push(format!(
                    "{name} must be a Kubernetes quantity (such as 1, 500m, 2Gi)"
                ));
            }
            value
        };
        let limits = Limits {
            cpu: quantity("MERGE_SCANNER_CPU", &defaults.cpu),
            cpu_request: quantity("MERGE_SCANNER_CPU_REQUEST", &defaults.cpu_request),
            memory: quantity("MERGE_SCANNER_MEMORY", &defaults.memory),
            disk: quantity("MERGE_SCANNER_DISK", &defaults.disk),
        };
        let runtime_class = match get("MERGE_SCANNER_RUNTIME_CLASS").as_deref() {
            None => Some(crate::config::DEFAULT_RUNTIME_CLASS.to_owned()),
            Some("none") => None,
            Some(name) => Some(name.to_owned()),
        };
        let node_selector = match get("MERGE_SCANNER_NODE_SELECTOR") {
            None => BTreeMap::new(),
            Some(raw) => {
                serde_json::from_str::<BTreeMap<String, String>>(&raw).unwrap_or_else(|_| {
                    problems.push(
                        "MERGE_SCANNER_NODE_SELECTOR must be a JSON object of strings".to_owned(),
                    );
                    BTreeMap::new()
                })
            }
        };
        let tolerations = match get("MERGE_SCANNER_TOLERATIONS") {
            None => Value::Array(Vec::new()),
            Some(raw) => {
                if let Ok(list @ Value::Array(_)) = serde_json::from_str::<Value>(&raw) {
                    list
                } else {
                    problems.push("MERGE_SCANNER_TOLERATIONS must be a JSON array".to_owned());
                    Value::Array(Vec::new())
                }
            }
        };

        let service = get("KUBERNETES_SERVICE_HOST").map(|host| {
            let port = get("KUBERNETES_SERVICE_PORT_HTTPS")
                .or_else(|| get("KUBERNETES_SERVICE_PORT"))
                .unwrap_or_else(|| "443".to_owned());
            let host = if host.contains(':') {
                format!("[{host}]")
            } else {
                host
            };
            (host, port)
        });
        let kube_api_url = get("MERGE_SCANNER_KUBE_API_URL")
            .or_else(|| get("SANDBOX_KUBE_API_URL"))
            .or_else(|| {
                service
                    .as_ref()
                    .map(|(host, port)| format!("https://{host}:{port}"))
            })
            .unwrap_or_else(|| {
                problems.push(
                    "MERGE_SCANNER_IMAGE needs the Kubernetes API: run in the cluster \
                     (KUBERNETES_SERVICE_HOST) or set MERGE_SCANNER_KUBE_API_URL"
                        .to_owned(),
                );
                String::new()
            });
        let mut egress_probes = vec![METADATA_PROBE.to_owned()];
        if let Some((host, port)) = &service {
            egress_probes.push(format!("{host}:{port}"));
        }
        egress_probes.extend(PUBLIC_PROBES.iter().map(|probe| (*probe).to_owned()));
        for probe in get("MERGE_SCANNER_EGRESS_PROBES")
            .iter()
            .flat_map(|raw| raw.split(','))
            .map(str::trim)
            .filter(|probe| !probe.is_empty())
        {
            if probe
                .rsplit_once(':')
                .is_none_or(|(_, port)| port.parse::<u16>().is_err())
            {
                problems.push(format!(
                    "MERGE_SCANNER_EGRESS_PROBES: {probe} is not host:port"
                ));
            } else if !egress_probes.iter().any(|known| known == probe) {
                egress_probes.push(probe.to_owned());
            }
        }
        let require_isolation = match get("MERGE_SCANNER_REQUIRE_ISOLATION").as_deref() {
            None | Some("true") => true,
            Some("false") => false,
            Some(_) => {
                problems.push("MERGE_SCANNER_REQUIRE_ISOLATION must be true or false".to_owned());
                true
            }
        };
        let caps = SnapshotCaps::from_lookup(lookup, problems);

        Some(Self {
            namespace: get("MERGE_SCANNER_NAMESPACE")
                .unwrap_or_else(|| DEFAULT_NAMESPACE.to_owned()),
            image,
            image_pull_secret: get("MERGE_SCANNER_IMAGE_PULL_SECRET"),
            runtime_class,
            limits,
            idle_timeout,
            max_lifetime,
            start_timeout,
            max_per_workspace,
            max_total,
            token_secret,
            node_selector,
            tolerations,
            egress_probes,
            require_isolation,
            kube_api_url,
            kube_token_file: get("MERGE_SCANNER_KUBE_TOKEN_FILE")
                .or_else(|| get("SANDBOX_KUBE_TOKEN_FILE"))
                .unwrap_or_else(|| TOKEN_FILE.to_owned()),
            kube_ca_file: get("MERGE_SCANNER_KUBE_CA_FILE")
                .or_else(|| get("SANDBOX_KUBE_CA_FILE"))
                .unwrap_or_else(|| CA_FILE.to_owned()),
            caps,
        })
    }

    /// The scanner image's version for the rescan check: its digest when the
    /// reference pins one, else the whole reference (a tag).
    pub fn image_version(&self) -> String {
        self.image
            .rsplit_once('@')
            .map_or_else(|| self.image.clone(), |(_, digest)| digest.to_owned())
    }

    /// A configuration for tests: every default, the fake cluster's API and
    /// a random token secret.
    pub fn for_tests() -> Self {
        Self {
            namespace: DEFAULT_NAMESPACE.to_owned(),
            image: "ghcr.io/weldsuite/weldsuite-scanner@sha256:0123".to_owned(),
            image_pull_secret: None,
            runtime_class: Some(crate::config::DEFAULT_RUNTIME_CLASS.to_owned()),
            limits: Limits {
                cpu: "2".to_owned(),
                cpu_request: "500m".to_owned(),
                memory: "2Gi".to_owned(),
                disk: "8Gi".to_owned(),
            },
            idle_timeout: Duration::from_mins(5),
            max_lifetime: Duration::from_mins(20),
            start_timeout: Duration::from_secs(30),
            max_per_workspace: 2,
            max_total: 8,
            token_secret: crate::token::random_secret(),
            node_selector: BTreeMap::new(),
            tolerations: Value::Array(Vec::new()),
            egress_probes: vec![
                METADATA_PROBE.to_owned(),
                "10.96.0.1:443".to_owned(),
                PUBLIC_PROBES[0].to_owned(),
                PUBLIC_PROBES[1].to_owned(),
            ],
            require_isolation: true,
            kube_api_url: "https://10.96.0.1:443".to_owned(),
            kube_token_file: TOKEN_FILE.to_owned(),
            kube_ca_file: CA_FILE.to_owned(),
            caps: SnapshotCaps::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(vars: &[(&str, &str)]) -> (Option<ScannerConfig>, Vec<String>) {
        let mut problems = Vec::new();
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        let config = ScannerConfig::from_lookup(&lookup, &mut problems);
        (config, problems)
    }

    const ON: [(&str, &str); 4] = [
        (
            "MERGE_SCANNER_IMAGE",
            "ghcr.io/weldsuite/weldsuite-scanner@sha256:abcd",
        ),
        (
            "MERGE_SCANNER_TOKEN_SECRET",
            "abcdefghijklmnopqrstuvwxyz0123456789",
        ),
        ("KUBERNETES_SERVICE_HOST", "10.96.0.1"),
        ("KUBERNETES_SERVICE_PORT", "443"),
    ];

    #[test]
    fn off_without_an_image() {
        let (config, problems) = read(&[("MERGE_SCANNER_MAX_TOTAL", "x")]);
        assert!(config.is_none());
        assert_eq!(problems.len(), 0);
    }

    #[test]
    fn the_plans_defaults() {
        let (config, problems) = read(&ON);
        assert!(problems.is_empty(), "{problems:?}");
        let config = config.expect("on");
        assert_eq!(config.namespace, "weldsuite-scanner");
        assert_eq!(config.runtime_class.as_deref(), Some("gvisor"));
        assert_eq!(config.limits.cpu, "2");
        assert_eq!(config.limits.memory, "2Gi");
        assert_eq!(config.limits.disk, "8Gi");
        assert_eq!(config.max_lifetime, Duration::from_mins(20));
        assert_eq!(config.max_per_workspace, 2);
        assert!(config.require_isolation);
        assert_eq!(config.kube_api_url, "https://10.96.0.1:443");
        assert_eq!(config.caps, SnapshotCaps::default());
        assert_eq!(
            config.egress_probes,
            [
                "169.254.169.254:80",
                "10.96.0.1:443",
                "9.9.9.9:53",
                "1.1.1.1:443"
            ]
        );
        assert_eq!(config.image_version(), "sha256:abcd");
        assert!(!format!("{config:?}").contains("abcdefghijklmnop"));
    }

    #[test]
    fn falls_back_to_the_sandbox_secret_and_api() {
        let vars = [
            ("MERGE_SCANNER_IMAGE", "scanner:1"),
            (
                "SANDBOX_TOKEN_SECRET",
                "abcdefghijklmnopqrstuvwxyz0123456789",
            ),
            ("SANDBOX_KUBE_API_URL", "https://kube.example:6443"),
        ];
        let (config, problems) = read(&vars);
        assert!(problems.is_empty(), "{problems:?}");
        let config = config.expect("on");
        assert_eq!(config.kube_api_url, "https://kube.example:6443");
        assert_eq!(config.image_version(), "scanner:1");
    }

    #[test]
    fn checks_every_setting() {
        let (_, problems) = read(&[("MERGE_SCANNER_IMAGE", "scanner:1")]);
        // The secret and the API.
        assert_eq!(problems.len(), 2, "{problems:?}");
        let mut vars = ON.to_vec();
        vars.extend([
            ("MERGE_SCANNER_MEMORY", "lots"),
            ("MERGE_SCANNER_MAX_LIFETIME_SECONDS", "5"),
            ("MERGE_SCANNER_MAX_TOTAL", "0"),
            ("MERGE_SCANNER_NODE_SELECTOR", "[1]"),
            ("MERGE_SCANNER_TOLERATIONS", "{}"),
            ("MERGE_SCANNER_EGRESS_PROBES", "10.0.0.5:5432, nope"),
            ("MERGE_SCANNER_REQUIRE_ISOLATION", "maybe"),
            ("MERGE_SCAN_MAX_FILES", "-1"),
            ("MERGE_SCANNER_RUNTIME_CLASS", "none"),
        ]);
        let (config, problems) = read(&vars);
        assert_eq!(problems.len(), 8, "{problems:?}");
        let config = config.expect("on");
        assert_eq!(config.runtime_class, None);
        assert!(config.egress_probes.contains(&"10.0.0.5:5432".to_owned()));
        // A wrong setting falls back to the safe default.
        assert!(config.require_isolation);
    }

    #[test]
    fn quantities_in_bytes() {
        assert_eq!(quantity_bytes("8Gi"), Some(8 * 1024 * 1024 * 1024));
        assert_eq!(quantity_bytes("512Mi"), Some(512 * 1024 * 1024));
        assert_eq!(quantity_bytes("1.5k"), Some(1500));
        assert_eq!(quantity_bytes("100"), Some(100));
        assert_eq!(quantity_bytes("2Xi"), None);
    }
}
