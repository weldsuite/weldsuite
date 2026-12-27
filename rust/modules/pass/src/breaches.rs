//! Leaked passwords: whether a saved password is in Have I Been Pwned's list
//! of passwords from known data breaches (ADR PASS-014).
//!
//! The list is asked by range (k-anonymity): only the first five characters
//! of a password's SHA-1 hash leave the server, and the answer holds every
//! leaked hash that starts with them. The comparison happens here. Nothing
//! about the answer is stored: a "leaked" mark on a row would tell a reader
//! of a dump that the password is in a public list.
//!
//! The service is outside the EU, so on the EU edition it is asked only for
//! a workspace that switched it on (ADR OPS-026). A self-hosted install asks
//! it only with `WELDPASS_BREACH_CHECK=true`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use futures_util::stream;
use sha1::{Digest, Sha1};
use tokio::time::{Instant, timeout_at};
use weldsuite_db::PgPool;
use weldsuite_outside_eu::{OutsideEuError, ServiceId};

use crate::envelope::RootKeyring;
use crate::password_items::open_logins;
use crate::password_vaults::{open_password_vault, vault_readers};
use crate::{HttpTransport, OutboundRequest, PassError, PassResult, PassState};

/// The range API; the first five characters of the hash follow.
const RANGE_URL: &str = "https://api.pwnedpasswords.com/range/";
/// How many characters of the hash are sent.
const PREFIX: usize = 5;
/// How many ranges are asked for at the same time.
const CONCURRENCY: usize = 16;
/// How long one range may take.
const RANGE_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a request's check may take; what isn't answered by then counts
/// as not checked.
pub(crate) const REQUEST_BUDGET: Duration = Duration::from_secs(15);

/// A password's SHA-1, in upper-case hex as the service writes it. It lives
/// in memory for one check and is never stored or logged.
pub(crate) type Hash = String;

pub(crate) fn hash_of(password: &str) -> Hash {
    hex::encode_upper(Sha1::digest(password.as_bytes()))
}

/// What a check found.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Leaks {
    /// How often each leaked password was seen in breaches, by hash.
    pub(crate) seen: HashMap<Hash, u64>,
    /// Whether every password was checked; false when a range didn't answer.
    pub(crate) complete: bool,
}

/// Whether this workspace's passwords may be checked.
pub(crate) async fn allowed(state: &PassState, db: &PgPool) -> PassResult<bool> {
    if !weldsuite_outside_eu::enforced() {
        return Ok(state.breach_check);
    }
    match weldsuite_outside_eu::require(db, ServiceId::HaveIBeenPwned).await {
        Ok(()) => Ok(true),
        Err(OutsideEuError::Off(_)) => Ok(false),
        Err(OutsideEuError::Database(error)) => Err(error.into()),
    }
}

/// The hashes of `hashes` that are in the list, asked by range.
pub(crate) async fn check(
    http: &Arc<dyn HttpTransport>,
    hashes: &HashSet<Hash>,
    budget: Duration,
) -> Leaks {
    let mut ranges: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for hash in hashes {
        let (prefix, suffix) = hash.split_at(PREFIX);
        ranges
            .entry(prefix.to_owned())
            .or_default()
            .push(suffix.to_owned());
    }
    let deadline = Instant::now() + budget;
    let mut leaks = Leaks {
        seen: HashMap::new(),
        complete: true,
    };
    let mut answers = stream::iter(ranges)
        .map(|(prefix, suffixes)| async move {
            let body = timeout_at(deadline, range(http, &prefix))
                .await
                .ok()
                .flatten();
            (prefix, suffixes, body)
        })
        .buffer_unordered(CONCURRENCY);
    while let Some((prefix, suffixes, body)) = answers.next().await {
        let Some(body) = body else {
            leaks.complete = false;
            continue;
        };
        for (suffix, count) in body.lines().filter_map(parse_line) {
            if let Some(found) = suffixes.iter().find(|s| s.eq_ignore_ascii_case(suffix)) {
                leaks.seen.insert(format!("{prefix}{found}"), count);
            }
        }
    }
    leaks
}

/// `SUFFIX:COUNT`. A count of 0 is padding, not a leak.
fn parse_line(line: &str) -> Option<(&str, u64)> {
    let (suffix, count) = line.trim().split_once(':')?;
    let count = count.trim().parse().ok()?;
    (count > 0).then_some((suffix, count))
}

/// One range's lines, or `None` when it didn't answer.
async fn range(http: &Arc<dyn HttpTransport>, prefix: &str) -> Option<String> {
    let answer = http
        .send(OutboundRequest {
            method: "GET".to_owned(),
            url: format!("{RANGE_URL}{prefix}"),
            headers: vec![
                // The answer's size then doesn't give the range away.
                ("Add-Padding".to_owned(), "true".to_owned()),
                ("User-Agent".to_owned(), "WeldPass".to_owned()),
            ],
            body: None,
            timeout: Some(RANGE_TIMEOUT),
        })
        .await;
    // The prefix is left out of the log: it is part of a password's hash.
    match answer {
        Ok(response) if response.status == 200 => Some(response.text()),
        Ok(response) => {
            tracing::warn!(status = response.status, "[weldpass] leak check refused");
            None
        }
        Err(error) => {
            tracing::warn!(?error, "[weldpass] leak check failed");
            None
        }
    }
}

/// A workspace's leaked passwords, as counts: never which login, or whose.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct WorkspaceLeaks {
    /// Logins with a leaked password that each teammate can open, for every
    /// teammate who can open a login with a password.
    pub(crate) by_member: BTreeMap<String, usize>,
    /// Logins with a password.
    pub(crate) checked: usize,
    /// Those whose password leaked.
    pub(crate) leaked: usize,
    pub(crate) complete: bool,
}

impl WorkspaceLeaks {
    pub(crate) fn affected(&self) -> usize {
        self.by_member.values().filter(|count| **count > 0).count()
    }
}

/// Check every vault of the workspace, one vault open at a time. Only hashes
/// outlive a vault, until the check is done. A vault that can't be opened is
/// logged and left out, and the result is then not complete.
pub(crate) async fn check_workspace(
    db: &PgPool,
    org: Option<&str>,
    keyring: &RootKeyring,
    http: &Arc<dyn HttpTransport>,
    budget: Duration,
) -> PassResult<WorkspaceLeaks> {
    let mut opened: Vec<(Vec<String>, Vec<Hash>)> = Vec::new();
    let mut complete = true;
    for (vault, readers) in vault_readers(db, org).await? {
        match vault_hashes(db, keyring, &vault).await {
            Ok(hashes) => opened.push((readers, hashes)),
            Err(PassError::Envelope(error)) => {
                tracing::error!(%error, vault, "[weldpass] leak check: vault skipped");
                complete = false;
            }
            Err(error) => return Err(error),
        }
    }
    let hashes: HashSet<Hash> = opened.iter().flat_map(|(_, h)| h).cloned().collect();
    let leaks = check(http, &hashes, budget).await;

    let mut result = WorkspaceLeaks {
        complete: complete && leaks.complete,
        ..WorkspaceLeaks::default()
    };
    for (readers, hashes) in &opened {
        if hashes.is_empty() {
            continue;
        }
        let leaked = hashes
            .iter()
            .filter(|h| leaks.seen.contains_key(*h))
            .count();
        result.checked += hashes.len();
        result.leaked += leaked;
        for reader in readers {
            *result.by_member.entry(reader.clone()).or_default() += leaked;
        }
    }
    Ok(result)
}

/// The hashes of one vault's passwords, one per login.
async fn vault_hashes(db: &PgPool, keyring: &RootKeyring, vault: &str) -> PassResult<Vec<Hash>> {
    let key = open_password_vault(db, keyring, vault).await?;
    let logins = open_logins(db, &[(vault.to_owned(), key)]).await?;
    Ok(logins
        .iter()
        .filter(|(_, password)| !password.is_empty())
        .map(|(_, password)| hash_of(password))
        .collect())
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use weldsuite_ports::BoxFuture;

    use super::*;
    use crate::{OutboundResponse, TransportError};

    /// Knows some leaked passwords, and keeps the requests it got.
    pub(crate) struct FakeRanges {
        pub(crate) leaked: Vec<(&'static str, u64)>,
        pub(crate) down: bool,
        pub(crate) requests: Mutex<Vec<OutboundRequest>>,
    }

    impl FakeRanges {
        pub(crate) fn new(leaked: &[(&'static str, u64)]) -> Arc<Self> {
            Arc::new(Self {
                leaked: leaked.to_vec(),
                down: false,
                requests: Mutex::default(),
            })
        }
    }

    impl HttpTransport for FakeRanges {
        fn send(
            &self,
            request: OutboundRequest,
        ) -> BoxFuture<'_, Result<OutboundResponse, TransportError>> {
            let prefix = request.url.trim_start_matches(RANGE_URL).to_owned();
            self.requests.lock().expect("requests").push(request);
            let mut lines = vec![format!("{}:0", "0".repeat(35))];
            for (password, count) in &self.leaked {
                let hash = hash_of(password);
                if hash.starts_with(&prefix) {
                    lines.push(format!("{}:{count}", &hash[PREFIX..]));
                }
            }
            let status = if self.down { 503 } else { 200 };
            Box::pin(async move {
                Ok(OutboundResponse {
                    status,
                    headers: Vec::new(),
                    body: lines.join("\r\n").into_bytes(),
                })
            })
        }
    }

    fn hashes(passwords: &[&str]) -> HashSet<Hash> {
        passwords.iter().map(|p| hash_of(p)).collect()
    }

    #[tokio::test]
    async fn finds_leaked_passwords_and_sends_five_characters() {
        let fake = FakeRanges::new(&[("password123", 2_254_650)]);
        let http: Arc<dyn HttpTransport> = fake.clone();
        let leaks = check(
            &http,
            &hashes(&["password123", "gT7#kQ!w29zLpX"]),
            REQUEST_BUDGET,
        )
        .await;
        assert!(leaks.complete);
        assert_eq!(
            leaks.seen,
            HashMap::from([(hash_of("password123"), 2_254_650)])
        );

        let requests = fake.requests.lock().expect("requests");
        assert_eq!(requests.len(), 2);
        for request in requests.iter() {
            let sent = request
                .url
                .strip_prefix(RANGE_URL)
                .expect("the range route");
            assert_eq!(sent.len(), 5);
            assert_eq!(request.body, None);
            assert!(
                request
                    .headers
                    .contains(&("Add-Padding".to_owned(), "true".to_owned()))
            );
        }
        // SHA-1("password123") = CBFDAC6008F9CAB4083784CBD1874F76618D2A97.
        assert!(requests.iter().any(|r| r.url.ends_with("/CBFDA")));
    }

    #[tokio::test]
    async fn an_outage_is_not_a_clean_answer() {
        let http: Arc<dyn HttpTransport> = Arc::new(FakeRanges {
            leaked: vec![("password123", 1)],
            down: true,
            requests: Mutex::default(),
        });
        let leaks = check(&http, &hashes(&["password123"]), REQUEST_BUDGET).await;
        assert!(!leaks.complete);
        assert!(leaks.seen.is_empty());
    }

    #[test]
    fn padding_is_not_a_leak() {
        assert_eq!(parse_line("ABC:0"), None);
        assert_eq!(parse_line("ABC:12\r"), Some(("ABC", 12)));
        assert_eq!(parse_line("nonsense"), None);
    }
}
