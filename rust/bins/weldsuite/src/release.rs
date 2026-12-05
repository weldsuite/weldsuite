//! What this process is: the release the Helm chart installed it as, the
//! image tag, the commit it was built from, and the version that follows from
//! them. `weldsuite version`, `/version`, `/health`, `/config.json` and
//! `weldsuite migrate`'s install state (`crate::install_state`) read it here.
//!
//! - **The release** is `WELDSUITE_RELEASE`, which the chart sets to its own
//!   version: `X.Y.Z` for a release chart (`oci://ghcr.io/weldsuite/releases`,
//!   whose appVersion is the same `X.Y.Z`), `X.Y.Z-main.N` for a main build's
//!   chart. EU production's watch reads that `-main.N` from `/version`
//!   (`eu-production-watch.yml`), so it stays the chart version.
//! - **The build** is `WELDSUITE_BUILD`, the image tag the chart installs.
//! - **The commit** is stamped at build time: `WELDSUITE_COMMIT` at compile
//!   time when the build sets it, else the image's `WELDSUITE_COMMIT`
//!   (`rust/Dockerfile` sets it in the last stage from the `WELDSUITE_COMMIT`
//!   build argument, so a new commit doesn't invalidate the cached Rust layer).
//!
//! A binary outside the chart (`cargo run`, `docker run`) has no release:
//! its version is the crate's, `0.0.0`.

use std::sync::LazyLock;

/// A setting, trimmed; `None` when unset or blank.
fn read(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

static RELEASE: LazyLock<Option<String>> = LazyLock::new(|| read("WELDSUITE_RELEASE"));
static BUILD: LazyLock<Option<String>> = LazyLock::new(|| read("WELDSUITE_BUILD"));
static COMMIT: LazyLock<Option<String>> = LazyLock::new(|| {
    option_env!("WELDSUITE_COMMIT")
        .map(str::trim)
        .filter(|commit| !commit.is_empty())
        .map(str::to_owned)
        .or_else(|| read("WELDSUITE_COMMIT"))
});

/// The chart release (`WELDSUITE_RELEASE`), when the chart installed it.
pub(crate) fn release() -> Option<&'static str> {
    RELEASE.as_deref()
}

/// The image tag the chart installed (`WELDSUITE_BUILD`).
pub(crate) fn build() -> Option<&'static str> {
    BUILD.as_deref()
}

/// The commit this binary was built from.
pub(crate) fn commit() -> Option<&'static str> {
    COMMIT.as_deref()
}

/// The release, or the crate's version for a build outside the chart.
pub(crate) fn version() -> &'static str {
    release().unwrap_or(env!("CARGO_PKG_VERSION"))
}

/// `weldsuite 1.2.0 (commit 0123456789ab, build sha-0123456789ab)`.
pub(crate) fn describe() -> String {
    describe_with(version(), commit(), build())
}

fn describe_with(version: &str, commit: Option<&str>, build: Option<&str>) -> String {
    let mut parts = Vec::new();
    if let Some(commit) = commit {
        parts.push(format!("commit {}", commit.get(..12).unwrap_or(commit)));
    }
    if let Some(build) = build {
        parts.push(format!("build {build}"));
    }
    if parts.is_empty() {
        format!("weldsuite {version}")
    } else {
        format!("weldsuite {version} ({})", parts.join(", "))
    }
}

/// A release version, `X.Y.Z` and nothing else: a main build's
/// `X.Y.Z-main.N`, an image tag or a dev build is not one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Version {
    pub(crate) major: u64,
    pub(crate) minor: u64,
    pub(crate) patch: u64,
}

impl Version {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        let mut parts = text.trim().split('.');
        let mut number = || -> Option<u64> {
            let part = parts.next()?;
            // No sign, no leading zero (semver), digits only.
            let digits = !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
            (digits && (part == "0" || !part.starts_with('0')))
                .then(|| part.parse().ok())
                .flatten()
        };
        let version = Self {
            major: number()?,
            minor: number()?,
            patch: number()?,
        };
        parts.next().is_none().then_some(version)
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_release_versions_only() {
        assert_eq!(
            Version::parse("1.12.0"),
            Some(Version {
                major: 1,
                minor: 12,
                patch: 0
            })
        );
        assert_eq!(
            Version::parse(" 0.1.0 ").map(|v| v.to_string()).as_deref(),
            Some("0.1.0")
        );
        for not_a_release in [
            "0.1.0-main.42",
            "sha-0123456789ab",
            "1.2",
            "1.2.3.4",
            "01.2.3",
            "1.-2.3",
            "+1.2.3",
            "",
            "v1.2.3",
        ] {
            assert_eq!(Version::parse(not_a_release), None, "{not_a_release}");
        }
    }

    #[test]
    fn describes_what_it_knows() {
        assert_eq!(describe_with("0.0.0", None, None), "weldsuite 0.0.0");
        assert_eq!(
            describe_with(
                "1.2.0",
                Some("0123456789abcdef0123456789abcdef01234567"),
                Some("sha-0123456789ab")
            ),
            "weldsuite 1.2.0 (commit 0123456789ab, build sha-0123456789ab)"
        );
        assert_eq!(
            describe_with("0.0.0", Some("abc"), None),
            "weldsuite 0.0.0 (commit abc)"
        );
    }
}
