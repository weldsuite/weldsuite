//! `merge-vulndb`'s settings, from the environment.
//!
//! | Variable | Default | |
//! |---|---|---|
//! | `MERGE_VULNDB_DATA_DIR` | `/data` | snapshots live here (a volume) |
//! | `MERGE_VULNDB_TOKEN` | unset | bearer token for every route but `/v1/health`; `/v1/import` needs one |
//! | `MERGE_VULNDB_LISTEN` | `0.0.0.0:8080` | |
//! | `MERGE_VULNDB_REFRESH` | `true` | `false` for air-gapped installs |
//! | `MERGE_VULNDB_REFRESH_INTERVAL_SECONDS` | `3600` | |
//! | `MERGE_VULNDB_ECOSYSTEMS` | all eight | OSV names, comma separated (tests) |
//! | `MERGE_VULNDB_LICENCE_BUNDLE_URL` | unset | gzip JSON lines, see `licences.rs` |
//! | `MERGE_VULNDB_OSV_SCANNER` | `osv-scanner` | the binary |
//! | `MERGE_VULNDB_MATCH_CONCURRENCY` | `1` | OSV-Scanner runs at once (each loads the databases) |
//! | `MERGE_VULNDB_MATCH_TIMEOUT_SECONDS` | `600` | |
//! | `MERGE_VULNDB_EUVD` | `true` | `false` skips ENISA's EUVD |
//! | `MERGE_VULNDB_EUVD_BACKFILL_DAYS` | `365` | how far back the first EUVD fetch goes |
//! | `MERGE_VULNDB_EUVD_MAX_PAGES` | `300` | EUVD requests per refresh (the backfill continues next time) |
//! | `MERGE_VULNDB_MAX_IMPORT_BYTES` | 16 GiB | the largest bundle `/v1/import` takes |
//!
//! Source URLs can be overridden for tests (`MERGE_VULNDB_OSV_BASE_URL`,
//! `MERGE_VULNDB_EPSS_URL`, `MERGE_VULNDB_KEV_URL`, `MERGE_VULNDB_EUVD_URL`);
//! `MERGE_VULNDB_OSV_ALLOW_UNHASHED=true` accepts a mirror without
//! `x-goog-hash` headers.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use weldsuite_merge_scan::Ecosystem;

pub(super) const DEFAULT_OSV_BASE: &str = "https://osv-vulnerabilities.storage.googleapis.com";
pub(super) const DEFAULT_EPSS_URL: &str =
    "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz";
pub(super) const DEFAULT_KEV_URL: &str =
    "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
pub(super) const DEFAULT_EUVD_URL: &str = "https://euvdservices.enisa.europa.eu";

#[derive(Debug, Clone)]
pub(super) struct Config {
    pub(super) data_dir: PathBuf,
    pub(super) token: Option<String>,
    pub(super) listen: SocketAddr,
    pub(super) refresh: bool,
    pub(super) refresh_interval: Duration,
    pub(super) ecosystems: Vec<Ecosystem>,
    pub(super) osv_base: String,
    pub(super) osv_allow_unhashed: bool,
    pub(super) epss_url: String,
    pub(super) kev_url: String,
    /// `None` when EUVD is switched off.
    pub(super) euvd_url: Option<String>,
    pub(super) euvd_backfill_days: u32,
    pub(super) euvd_max_pages: u32,
    pub(super) euvd_page_delay: Duration,
    pub(super) licence_url: Option<String>,
    pub(super) osv_scanner: String,
    pub(super) match_concurrency: usize,
    pub(super) match_timeout: Duration,
    pub(super) max_import_bytes: u64,
}

fn truthy(raw: Option<&str>, default: bool) -> bool {
    match raw.map(|v| v.trim().to_ascii_lowercase()) {
        None => default,
        Some(v) if v.is_empty() => default,
        Some(v) => !matches!(v.as_str(), "false" | "0" | "no" | "off"),
    }
}

impl Config {
    pub(super) fn from_env() -> Result<Self, String> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub(super) fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let nonempty = |name: &str| {
            get(name)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        let number = |name: &str, default: u64| -> Result<u64, String> {
            match nonempty(name) {
                None => Ok(default),
                Some(raw) => raw
                    .parse::<u64>()
                    .map_err(|_| format!("{name} must be a number, got {raw:?}")),
            }
        };

        let ecosystems = match nonempty("MERGE_VULNDB_ECOSYSTEMS") {
            None => Ecosystem::ALL.to_vec(),
            Some(raw) => {
                let mut out = Vec::new();
                for name in raw.split(',').map(str::trim).filter(|n| !n.is_empty()) {
                    let ecosystem = Ecosystem::from_osv_name(name).ok_or_else(|| {
                        format!("MERGE_VULNDB_ECOSYSTEMS: {name:?} is not one of the mirrored ecosystems")
                    })?;
                    if !out.contains(&ecosystem) {
                        out.push(ecosystem);
                    }
                }
                if out.is_empty() {
                    return Err("MERGE_VULNDB_ECOSYSTEMS is empty".to_owned());
                }
                out
            }
        };
        let listen = nonempty("MERGE_VULNDB_LISTEN")
            .unwrap_or_else(|| "0.0.0.0:8080".to_owned())
            .parse::<SocketAddr>()
            .map_err(|error| format!("MERGE_VULNDB_LISTEN: {error}"))?;
        let euvd_enabled = truthy(get("MERGE_VULNDB_EUVD").as_deref(), true);
        let euvd_base =
            nonempty("MERGE_VULNDB_EUVD_URL").unwrap_or_else(|| DEFAULT_EUVD_URL.to_owned());
        let match_concurrency = usize::try_from(number("MERGE_VULNDB_MATCH_CONCURRENCY", 1)?)
            .unwrap_or(1)
            .max(1);

        Ok(Self {
            data_dir: PathBuf::from(
                nonempty("MERGE_VULNDB_DATA_DIR").unwrap_or_else(|| "/data".to_owned()),
            ),
            token: nonempty("MERGE_VULNDB_TOKEN"),
            listen,
            refresh: truthy(get("MERGE_VULNDB_REFRESH").as_deref(), true),
            refresh_interval: Duration::from_secs(
                number("MERGE_VULNDB_REFRESH_INTERVAL_SECONDS", 3600)?.max(60),
            ),
            ecosystems,
            osv_base: nonempty("MERGE_VULNDB_OSV_BASE_URL")
                .unwrap_or_else(|| DEFAULT_OSV_BASE.to_owned())
                .trim_end_matches('/')
                .to_owned(),
            osv_allow_unhashed: truthy(get("MERGE_VULNDB_OSV_ALLOW_UNHASHED").as_deref(), false),
            epss_url: nonempty("MERGE_VULNDB_EPSS_URL")
                .unwrap_or_else(|| DEFAULT_EPSS_URL.to_owned()),
            kev_url: nonempty("MERGE_VULNDB_KEV_URL").unwrap_or_else(|| DEFAULT_KEV_URL.to_owned()),
            euvd_url: euvd_enabled.then(|| euvd_base.trim_end_matches('/').to_owned()),
            euvd_backfill_days: u32::try_from(number("MERGE_VULNDB_EUVD_BACKFILL_DAYS", 365)?)
                .unwrap_or(365),
            euvd_max_pages: u32::try_from(number("MERGE_VULNDB_EUVD_MAX_PAGES", 300)?)
                .unwrap_or(300),
            euvd_page_delay: Duration::from_millis(150),
            licence_url: nonempty("MERGE_VULNDB_LICENCE_BUNDLE_URL"),
            osv_scanner: nonempty("MERGE_VULNDB_OSV_SCANNER")
                .unwrap_or_else(|| "osv-scanner".to_owned()),
            match_concurrency,
            match_timeout: Duration::from_secs(
                number("MERGE_VULNDB_MATCH_TIMEOUT_SECONDS", 600)?.max(10),
            ),
            max_import_bytes: number("MERGE_VULNDB_MAX_IMPORT_BYTES", 16 << 30)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn config(pairs: &[(&str, &str)]) -> Result<Config, String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        Config::from_lookup(|name| map.get(name).cloned())
    }

    #[test]
    fn defaults() {
        let config = config(&[]).expect("defaults");
        assert_eq!(config.data_dir, PathBuf::from("/data"));
        assert!(config.refresh);
        assert_eq!(config.refresh_interval, Duration::from_secs(3600));
        assert_eq!(config.ecosystems.len(), 8);
        assert!(config.token.is_none());
        assert!(config.euvd_url.is_some());
        assert!(config.licence_url.is_none());
        assert_eq!(config.listen.port(), 8080);
    }

    #[test]
    fn overrides_and_errors() {
        let config = config(&[
            ("MERGE_VULNDB_ECOSYSTEMS", "crates.io, Packagist"),
            ("MERGE_VULNDB_REFRESH", "false"),
            ("MERGE_VULNDB_EUVD", "off"),
            ("MERGE_VULNDB_TOKEN", " secret "),
        ])
        .expect("config");
        assert_eq!(
            config.ecosystems,
            vec![Ecosystem::Cargo, Ecosystem::Packagist]
        );
        assert!(!config.refresh);
        assert!(config.euvd_url.is_none());
        assert_eq!(config.token.as_deref(), Some("secret"));
        assert!(self::config(&[("MERGE_VULNDB_ECOSYSTEMS", "Ubuntu")]).is_err());
        assert!(self::config(&[("MERGE_VULNDB_REFRESH_INTERVAL_SECONDS", "soon")]).is_err());
        assert!(self::config(&[("MERGE_VULNDB_LISTEN", "nowhere")]).is_err());
    }

    #[test]
    fn refresh_interval_has_a_floor() {
        let config = config(&[("MERGE_VULNDB_REFRESH_INTERVAL_SECONDS", "1")]).expect("config");
        assert_eq!(config.refresh_interval, Duration::from_secs(60));
    }
}
