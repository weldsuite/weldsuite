//! Blocklist monitoring: is this node's IPv4, or one of its sending domains,
//! on a DNS blocklist? Operator alerts only (a `PrometheusRule` on the metrics
//! below); nothing reaches a workspace.
//!
//! Every [`ListDef`] in [`LISTS`] is one list: its zone, what it lists (IPs
//! or domains) and the answer codes that mean "listed". Adding a list (say
//! Barracuda, which needs a registered resolver IP) is one more entry.
//!
//! An answer is classified ([`classify`]) as:
//!
//! - [`Verdict::Clear`]: NXDOMAIN or an empty answer.
//! - [`Verdict::Listed`]: an address in the list's documented listing range.
//! - [`Verdict::Unchecked`]: anything else: a timeout, SERVFAIL, an address
//!   outside the listing range (Spamhaus' `127.255.255.x` refusals for a
//!   public resolver, a rate limit or a bad key; a list's error codes; a
//!   resolver that rewrites NXDOMAIN). Never "listed", and never "clear".
//!
//! Spamhaus is checked only with a DQS key (`MTA_SPAMHAUS_DQS_KEY`): its
//! public mirrors refuse shared resolvers. Without one, sending domains are
//! not checked at all ([`Checker::domains_checked`]).
//!
//! The lookups go through the MTA's own resolver (`MTA_RESOLVER`), so an
//! operator can point them at a resolver of their own: DNSBLs rate limit
//! and refuse big shared ones.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::net::Ipv4Addr;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio_util::sync::CancellationToken;

use crate::BoxFuture;
use crate::dns::{DnsError, Resolver};
use crate::monitoring::{
    BLOCKLIST_DQS_METRIC, BLOCKLIST_LAST_CHECK_METRIC, BLOCKLIST_LISTED_METRIC,
    BLOCKLIST_UNCHECKED_METRIC,
};

/// Settings of the checker (`MTA_BLOCKLIST_INTERVAL`, `MTA_SPAMHAUS_DQS_KEY`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    /// Time between rounds; `None`: no monitoring (`off`).
    pub interval: Option<Duration>,
    pub spamhaus_dqs_key: Option<String>,
}

/// Six hours.
pub const DEFAULT_INTERVAL: Duration = Duration::from_hours(6);
/// The first round waits this long after start-up (the node is busy then).
pub const START_DELAY: Duration = Duration::from_secs(120);

/// What a list lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Ip,
    Domain,
}

impl Kind {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Ip => "ip",
            Self::Domain => "domain",
        }
    }
}

/// Where a list's zone is.
#[derive(Debug, Clone, Copy)]
enum Zone {
    /// Public and keyless.
    Public(&'static str),
    /// `<key>.<suffix>`: Spamhaus' Data Query Service.
    Dqs(&'static str),
}

/// An inclusive range of answer addresses.
type Range = (Ipv4Addr, Ipv4Addr);

const fn ip(a: u8, b: u8, c: u8, d: u8) -> Ipv4Addr {
    Ipv4Addr::new(a, b, c, d)
}

/// One blocklist.
#[derive(Debug, Clone, Copy)]
pub struct ListDef {
    /// The `list` label.
    pub id: &'static str,
    pub kind: Kind,
    zone: Zone,
    /// The answers that mean "listed"; every other answer is a refusal or an
    /// error.
    listed: &'static [Range],
    /// Where to ask for a delisting (ALERTS.md and the log carry it).
    pub delisting: &'static str,
}

/// The catalog. Return codes as each list documents them.
pub const LISTS: &[ListDef] = &[
    ListDef {
        id: "spamcop",
        kind: Kind::Ip,
        zone: Zone::Public("bl.spamcop.net"),
        listed: &[(ip(127, 0, 0, 2), ip(127, 0, 0, 2))],
        delisting: "https://www.spamcop.net/bl.shtml",
    },
    ListDef {
        id: "uceprotect1",
        kind: Kind::Ip,
        zone: Zone::Public("dnsbl-1.uceprotect.net"),
        listed: &[(ip(127, 0, 0, 2), ip(127, 0, 0, 2))],
        delisting: "https://www.uceprotect.net/en/rblcheck.php",
    },
    ListDef {
        id: "psbl",
        kind: Kind::Ip,
        zone: Zone::Public("psbl.surriel.com"),
        listed: &[(ip(127, 0, 0, 2), ip(127, 0, 0, 2))],
        delisting: "https://psbl.org/remove",
    },
    // 127.0.0.2 is a listing; 127.0.0.10 to .12 are the worst three
    // reputation grades. The neutral and good grades are not listings.
    ListDef {
        id: "mailspike",
        kind: Kind::Ip,
        zone: Zone::Public("bl.mailspike.net"),
        listed: &[
            (ip(127, 0, 0, 2), ip(127, 0, 0, 2)),
            (ip(127, 0, 0, 10), ip(127, 0, 0, 12)),
        ],
        delisting: "https://mailspike.org/remove.html",
    },
    // ZEN: SBL (.2, .3), XBL (.4 to .7), SBL DROP (.9), PBL (.10, .11).
    // 127.255.255.252/.254/.255 are refusals (bad query, public resolver,
    // rate limit) and fall outside the range.
    ListDef {
        id: "spamhaus_zen",
        kind: Kind::Ip,
        zone: Zone::Dqs("zen.dq.spamhaus.net"),
        listed: &[(ip(127, 0, 0, 2), ip(127, 0, 0, 11))],
        delisting: "https://check.spamhaus.org/",
    },
    // DBL: 127.0.1.2 to .6 and the abused-legit variants .102 to .106;
    // 127.0.1.255 ("IP queries are not allowed") and 127.255.255.x are not
    // listings.
    ListDef {
        id: "spamhaus_dbl",
        kind: Kind::Domain,
        zone: Zone::Dqs("dbl.dq.spamhaus.net"),
        listed: &[
            (ip(127, 0, 1, 2), ip(127, 0, 1, 6)),
            (ip(127, 0, 1, 102), ip(127, 0, 1, 106)),
        ],
        delisting: "https://check.spamhaus.org/",
    },
];

impl ListDef {
    /// The zone, or `None` when it needs a DQS key that is not set.
    fn zone(&self, dqs_key: Option<&str>) -> Option<String> {
        match self.zone {
            Zone::Public(zone) => Some(zone.to_owned()),
            Zone::Dqs(suffix) => dqs_key.map(|key| format!("{key}.{suffix}")),
        }
    }

    /// The name to look up for `target`, or `None` when this list does not
    /// apply: another kind of target, or no DQS key.
    pub fn query_name(&self, target: &Target, dqs_key: Option<&str>) -> Option<String> {
        if self.kind != target.kind() {
            return None;
        }
        let zone = self.zone(dqs_key)?;
        Some(match target {
            Target::Ip(ip) => format!("{}.{zone}", reverse(*ip)),
            Target::Domain(domain) => format!("{domain}.{zone}"),
        })
    }

    fn lists(&self, answer: Ipv4Addr) -> bool {
        self.listed
            .iter()
            .any(|(low, high)| (*low..=*high).contains(&answer))
    }
}

/// `1.2.3.4` as `4.3.2.1`.
pub fn reverse(ip: Ipv4Addr) -> String {
    let [a, b, c, d] = ip.octets();
    format!("{d}.{c}.{b}.{a}")
}

/// What is checked.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Target {
    Ip(Ipv4Addr),
    /// Lowercase, no trailing dot.
    Domain(String),
}

impl Target {
    pub fn domain(name: &str) -> Self {
        Self::Domain(name.trim().trim_end_matches('.').to_ascii_lowercase())
    }

    pub const fn kind(&self) -> Kind {
        match self {
            Self::Ip(_) => Kind::Ip,
            Self::Domain(_) => Kind::Domain,
        }
    }
}

impl std::fmt::Display for Target {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ip(ip) => ip.fmt(f),
            Self::Domain(domain) => f.write_str(domain),
        }
    }
}

/// The outcome of one lookup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Clear,
    /// Listed, with the answer address.
    Listed(Ipv4Addr),
    /// No verdict, and why.
    Unchecked(String),
}

impl Verdict {
    fn state(&self) -> State {
        match self {
            Self::Clear => State::Clear,
            Self::Listed(_) => State::Listed,
            Self::Unchecked(_) => State::Unchecked,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Clear,
    Listed,
    Unchecked,
}

/// What a lookup answered, as a verdict for `list`.
pub fn classify(list: &ListDef, answer: &Result<Vec<Ipv4Addr>, DnsError>) -> Verdict {
    match answer {
        Err(error) => Verdict::Unchecked(error.to_string()),
        Ok(addresses) if addresses.is_empty() => Verdict::Clear,
        Ok(addresses) => addresses.iter().find(|a| list.lists(**a)).map_or_else(
            || {
                let seen: Vec<String> = addresses.iter().map(ToString::to_string).collect();
                Verdict::Unchecked(format!("unexpected answer {}", seen.join(",")))
            },
            |a| Verdict::Listed(*a),
        ),
    }
}

/// A DNS client that answers A lookups (the MTA's [`Resolver`]; a fake in
/// tests). A name that does not exist is `Ok(vec![])`.
pub trait Lookup: Send + Sync {
    fn a_records<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<Vec<Ipv4Addr>, DnsError>>;
}

impl Lookup for Resolver {
    fn a_records<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<Vec<Ipv4Addr>, DnsError>> {
        Box::pin(self.ipv4(name))
    }
}

/// Where the targets of a round come from.
pub trait Targets: Send + Sync {
    fn targets(&self) -> BoxFuture<'_, RoundTargets>;
}

/// A round's targets, and whether the sending domains among them are all of
/// them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoundTargets {
    pub targets: Vec<Target>,
    /// False when the MTA's database could not list the sending domains: the
    /// domains an earlier round knew are then kept, marked not checked,
    /// instead of being forgotten as removed.
    pub domains_complete: bool,
}

/// This node's targets: its source IPv4, the sending domains of its pools
/// (registered in the MTA's own database; one with no pools signs for any)
/// and the bounce domain. Nothing from a tenant database.
pub struct NodeTargets {
    pub store: crate::store::Store,
    pub source_ip: Option<Ipv4Addr>,
    pub bounce_domain: Option<String>,
    /// Empty: every registered domain.
    pub pools: Vec<String>,
}

impl NodeTargets {
    pub async fn collect(&self) -> RoundTargets {
        let mut targets = Vec::new();
        if let Some(ip) = self.source_ip {
            targets.push(Target::Ip(ip));
        }
        let mut domains: Vec<Target> = self
            .bounce_domain
            .iter()
            .map(|d| Target::domain(d))
            .collect();
        let domains_complete = match self.store.domains().await {
            Ok(rows) => {
                domains.extend(
                    rows.iter()
                        .filter(|row| {
                            self.pools.is_empty()
                                || row.pools.is_empty()
                                || row.pools.iter().any(|p| self.pools.contains(p))
                        })
                        .map(|row| Target::domain(&row.domain)),
                );
                true
            }
            Err(error) => {
                tracing::warn!(%error, "blocklists: could not list the sending domains");
                false
            }
        };
        for domain in domains {
            if !targets.contains(&domain) {
                targets.push(domain);
            }
        }
        RoundTargets {
            targets,
            domains_complete,
        }
    }
}

impl Targets for NodeTargets {
    fn targets(&self) -> BoxFuture<'_, RoundTargets> {
        Box::pin(self.collect())
    }
}

/// One answer of a round.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finding {
    pub target: Target,
    pub list: &'static str,
    pub verdict: Verdict,
}

type Key = (Target, &'static str);

/// Runs rounds, remembers the last verdicts (for the transition logs) and
/// records the metrics. State is in memory only: a restart logs every
/// current listing again.
pub struct Checker {
    lookup: Arc<dyn Lookup>,
    pool: String,
    dqs_key: Option<String>,
    lists: &'static [ListDef],
    last: Mutex<HashMap<Key, State>>,
}

impl Checker {
    pub fn new(lookup: Arc<dyn Lookup>, pool: &str, dqs_key: Option<String>) -> Self {
        Self::with_lists(lookup, pool, dqs_key, LISTS)
    }

    pub fn with_lists(
        lookup: Arc<dyn Lookup>,
        pool: &str,
        dqs_key: Option<String>,
        lists: &'static [ListDef],
    ) -> Self {
        Self {
            lookup,
            pool: pool.to_owned(),
            dqs_key,
            lists,
            last: Mutex::new(HashMap::new()),
        }
    }

    /// Whether sending domains are checked at all (a list for them applies).
    pub fn domains_checked(&self) -> bool {
        self.lists
            .iter()
            .any(|list| list.kind == Kind::Domain && list.zone(self.dqs_key.as_deref()).is_some())
    }

    /// Checks every target against every list that applies to it; `targets`
    /// is the whole set, so a target an earlier round had is forgotten.
    pub async fn round(&self, targets: &[Target]) -> Vec<Finding> {
        self.round_with(targets, true).await
    }

    /// [`Self::round`], where `domains_complete` false (the sending domains
    /// could not be listed) keeps the domains an earlier round had instead of
    /// forgetting them.
    pub async fn round_with(&self, targets: &[Target], domains_complete: bool) -> Vec<Finding> {
        metrics::gauge!(BLOCKLIST_DQS_METRIC, "pool" => self.pool.clone())
            .set(f64::from(u8::from(self.dqs_key.is_some())));
        let mut findings = Vec::new();
        for target in targets {
            for list in self.lists {
                let Some(name) = list.query_name(target, self.dqs_key.as_deref()) else {
                    continue;
                };
                let answer = self.lookup.a_records(&name).await;
                let verdict = classify(list, &answer);
                self.record(target, list, &verdict);
                findings.push(Finding {
                    target: target.clone(),
                    list: list.id,
                    verdict,
                });
            }
        }
        self.forget_missing(&findings, domains_complete);
        metrics::gauge!(BLOCKLIST_LAST_CHECK_METRIC, "pool" => self.pool.clone())
            .set(unix_seconds());
        findings
    }

    fn series(&self, target: &Target, list: &str) -> [(&'static str, String); 4] {
        [
            ("pool", self.pool.clone()),
            ("kind", target.kind().label().to_owned()),
            ("target", target.to_string()),
            ("list", list.to_owned()),
        ]
    }

    fn set_gauges(&self, target: &Target, list: &str, listed: Option<bool>, unchecked: bool) {
        let labels = self
            .series(target, list)
            .map(|(k, v)| metrics::Label::new(k, v));
        // A list that gave no verdict keeps the last known listing.
        if let Some(listed) = listed {
            metrics::gauge!(BLOCKLIST_LISTED_METRIC, labels.to_vec())
                .set(f64::from(u8::from(listed)));
        }
        metrics::gauge!(BLOCKLIST_UNCHECKED_METRIC, labels.to_vec())
            .set(f64::from(u8::from(unchecked)));
    }

    fn record(&self, target: &Target, list: &ListDef, verdict: &Verdict) {
        match verdict {
            Verdict::Clear => self.set_gauges(target, list.id, Some(false), false),
            Verdict::Listed(_) => self.set_gauges(target, list.id, Some(true), false),
            Verdict::Unchecked(_) => self.set_gauges(target, list.id, None, true),
        }
        let previous = self
            .last
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert((target.clone(), list.id), verdict.state());
        match (previous, verdict) {
            (Some(State::Listed), Verdict::Listed(_)) => {}
            (_, Verdict::Listed(code)) => tracing::warn!(
                pool = %self.pool, kind = target.kind().label(), %target, list = list.id,
                answer = %code, delisting = list.delisting,
                "blocklisted: mail from here may land in spam or be refused"
            ),
            (Some(State::Listed), Verdict::Clear) => tracing::info!(
                pool = %self.pool, kind = target.kind().label(), %target, list = list.id,
                "delisted"
            ),
            (previous, Verdict::Unchecked(reason)) if previous != Some(State::Unchecked) => {
                tracing::warn!(
                    pool = %self.pool, kind = target.kind().label(), %target, list = list.id,
                    %reason, "blocklist not checked"
                );
            }
            _ => {}
        }
    }

    /// Targets that left (a domain removed): their series go quiet instead of
    /// holding a stale value forever. With `domains_complete` false a missing
    /// domain may still be there: it keeps its last verdict (a listing stays
    /// listed, and isn't logged as new when it shows up again) and is marked
    /// not checked.
    fn forget_missing(&self, findings: &[Finding], domains_complete: bool) {
        let seen: std::collections::HashSet<Key> = findings
            .iter()
            .map(|f| (f.target.clone(), f.list))
            .collect();
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let gone: Vec<Key> = last
            .keys()
            .filter(|key| !seen.contains(*key))
            .cloned()
            .collect();
        for key in gone {
            if !domains_complete && key.0.kind() == Kind::Domain {
                self.set_gauges(&key.0, key.1, None, true);
                continue;
            }
            last.remove(&key);
            self.set_gauges(&key.0, key.1, Some(false), false);
        }
    }

    /// Rounds until `shutdown`: after [`START_DELAY`], then every
    /// `interval` give or take a tenth.
    pub async fn run(self, targets: impl Targets, interval: Duration, shutdown: CancellationToken) {
        tracing::info!(
            interval_secs = interval.as_secs(),
            domains = self.domains_checked(),
            "blocklist monitoring on"
        );
        let mut wait = START_DELAY;
        loop {
            tokio::select! {
                () = shutdown.cancelled() => return,
                () = tokio::time::sleep(wait) => {}
            }
            tokio::select! {
                () = shutdown.cancelled() => return,
                findings = async {
                    let round = targets.targets().await;
                    self.round_with(&round.targets, round.domains_complete).await
                } => {
                    let listed = findings
                        .iter()
                        .filter(|f| matches!(f.verdict, Verdict::Listed(_)))
                        .count();
                    tracing::info!(checks = findings.len(), listed, "blocklist round done");
                }
            }
            wait = jittered(interval);
        }
    }
}

/// `interval` give or take a tenth.
fn jittered(interval: Duration) -> Duration {
    let mut bytes = [0u8; 2];
    let _ = aws_lc_rs::rand::fill(&mut bytes);
    let share = f64::from(u16::from_be_bytes(bytes)) / f64::from(u16::MAX); // 0..=1
    interval.mul_f64(0.9 + 0.2 * share)
}

#[allow(
    clippy::cast_precision_loss,
    reason = "seconds since the epoch fit f64's mantissa"
)]
fn unix_seconds() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs() as f64)
}

/// A table of findings for `weldsuite mta blocklists`.
pub fn table(findings: &[Finding]) -> String {
    let mut out = String::new();
    for f in findings {
        let verdict = match &f.verdict {
            Verdict::Clear => "clear".to_owned(),
            Verdict::Listed(code) => format!("LISTED ({code})"),
            Verdict::Unchecked(reason) => format!("not checked: {reason}"),
        };
        let _ = writeln!(
            out,
            "{:<6} {:<40} {:<14} {verdict}",
            f.target.kind().label(),
            f.target.to_string(),
            f.list
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn list(id: &str) -> &'static ListDef {
        LISTS.iter().find(|l| l.id == id).expect("list")
    }

    #[test]
    fn reverses_an_ip() {
        assert_eq!(reverse(Ipv4Addr::new(203, 0, 113, 7)), "7.113.0.203");
    }

    #[test]
    fn builds_query_names_per_list() {
        let ip = Target::Ip(Ipv4Addr::new(203, 0, 113, 7));
        let domain = Target::domain("Mail.Example.EU.");
        assert_eq!(
            list("spamcop").query_name(&ip, None).as_deref(),
            Some("7.113.0.203.bl.spamcop.net")
        );
        assert_eq!(
            list("uceprotect1").query_name(&ip, None).as_deref(),
            Some("7.113.0.203.dnsbl-1.uceprotect.net")
        );
        assert_eq!(
            list("psbl").query_name(&ip, None).as_deref(),
            Some("7.113.0.203.psbl.surriel.com")
        );
        assert_eq!(
            list("mailspike").query_name(&ip, None).as_deref(),
            Some("7.113.0.203.bl.mailspike.net")
        );
        // Spamhaus needs the key.
        assert_eq!(list("spamhaus_zen").query_name(&ip, None), None);
        assert_eq!(list("spamhaus_dbl").query_name(&domain, None), None);
        assert_eq!(
            list("spamhaus_zen").query_name(&ip, Some("k3y")).as_deref(),
            Some("7.113.0.203.k3y.zen.dq.spamhaus.net")
        );
        assert_eq!(
            list("spamhaus_dbl")
                .query_name(&domain, Some("k3y"))
                .as_deref(),
            Some("mail.example.eu.k3y.dbl.dq.spamhaus.net")
        );
        // A list asks only about its own kind of target.
        assert_eq!(list("spamcop").query_name(&domain, None), None);
        assert_eq!(list("spamhaus_dbl").query_name(&ip, Some("k3y")), None);
    }

    fn answer(list: &str, addresses: &[[u8; 4]]) -> Verdict {
        classify(
            self::list(list),
            &Ok(addresses.iter().map(|a| Ipv4Addr::from(*a)).collect()),
        )
    }

    #[test]
    fn classifies_answers() {
        assert_eq!(answer("spamcop", &[]), Verdict::Clear);
        assert_eq!(
            answer("spamcop", &[[127, 0, 0, 2]]),
            Verdict::Listed(Ipv4Addr::new(127, 0, 0, 2))
        );
        // Mailspike: bad grades list, neutral ones do not.
        assert!(matches!(
            answer("mailspike", &[[127, 0, 0, 11]]),
            Verdict::Listed(_)
        ));
        assert!(matches!(
            answer("mailspike", &[[127, 0, 0, 14]]),
            Verdict::Unchecked(_)
        ));
        // Spamhaus: SBL/XBL/PBL list; the 127.255.255.x refusals do not.
        assert!(matches!(
            answer("spamhaus_zen", &[[127, 0, 0, 4]]),
            Verdict::Listed(_)
        ));
        for refusal in [252, 254, 255] {
            assert!(
                matches!(
                    answer("spamhaus_zen", &[[127, 255, 255, refusal]]),
                    Verdict::Unchecked(_)
                ),
                "{refusal}"
            );
        }
        assert!(matches!(
            answer("spamhaus_dbl", &[[127, 0, 1, 2]]),
            Verdict::Listed(_)
        ));
        assert!(matches!(
            answer("spamhaus_dbl", &[[127, 0, 1, 255]]),
            Verdict::Unchecked(_)
        ));
        // An address outside 127/8 (a resolver rewriting NXDOMAIN).
        assert!(matches!(
            answer("psbl", &[[203, 0, 113, 9]]),
            Verdict::Unchecked(_)
        ));
        // Listed wins over a stray other answer.
        assert!(matches!(
            answer("spamcop", &[[127, 0, 0, 9], [127, 0, 0, 2]]),
            Verdict::Listed(_)
        ));
        // Errors are no verdict.
        for error in [
            DnsError::Temporary("timed out".into()),
            DnsError::Temporary("resolver answered rcode 2".into()),
        ] {
            assert!(matches!(
                classify(list("spamcop"), &Err(error)),
                Verdict::Unchecked(_)
            ));
        }
    }

    /// Answers from a table the test changes between rounds.
    #[derive(Default)]
    struct Fake(Mutex<HashMap<String, Result<Vec<Ipv4Addr>, DnsError>>>);

    impl Fake {
        fn set(&self, name: &str, answer: Result<Vec<Ipv4Addr>, DnsError>) {
            self.0.lock().expect("lock").insert(name.to_owned(), answer);
        }
    }

    impl Lookup for Fake {
        fn a_records<'a>(
            &'a self,
            name: &'a str,
        ) -> BoxFuture<'a, Result<Vec<Ipv4Addr>, DnsError>> {
            let answer = self
                .0
                .lock()
                .expect("lock")
                .get(name)
                .cloned()
                .unwrap_or(Ok(Vec::new()));
            Box::pin(async move { answer })
        }
    }

    fn verdict_of(findings: &[Finding], list: &str, target: &Target) -> Verdict {
        findings
            .iter()
            .find(|f| f.list == list && &f.target == target)
            .expect("finding")
            .verdict
            .clone()
    }

    #[tokio::test]
    async fn follows_a_listing_and_its_delisting() {
        let fake = Arc::new(Fake::default());
        let checker = Checker::new(Arc::clone(&fake) as Arc<dyn Lookup>, "customer", None);
        assert!(!checker.domains_checked());
        let ip = Target::Ip(Ipv4Addr::new(203, 0, 113, 7));
        let domain = Target::domain("example.eu");
        let targets = [ip.clone(), domain.clone()];

        let findings = checker.round(&targets).await;
        // Four IP lists; no list for the domain without a DQS key.
        assert_eq!(findings.len(), 4);
        assert!(findings.iter().all(|f| f.verdict == Verdict::Clear));

        fake.set(
            "7.113.0.203.psbl.surriel.com",
            Ok(vec![Ipv4Addr::new(127, 0, 0, 2)]),
        );
        fake.set(
            "7.113.0.203.bl.spamcop.net",
            Err(DnsError::Temporary("timed out".into())),
        );
        let findings = checker.round(&targets).await;
        assert_eq!(
            verdict_of(&findings, "psbl", &ip),
            Verdict::Listed(Ipv4Addr::new(127, 0, 0, 2))
        );
        assert!(matches!(
            verdict_of(&findings, "spamcop", &ip),
            Verdict::Unchecked(_)
        ));
        assert_eq!(verdict_of(&findings, "mailspike", &ip), Verdict::Clear);
        assert_eq!(
            checker.last.lock().expect("lock")[&(ip.clone(), "psbl")],
            State::Listed
        );

        // Delisted.
        fake.set("7.113.0.203.psbl.surriel.com", Ok(Vec::new()));
        fake.set("7.113.0.203.bl.spamcop.net", Ok(Vec::new()));
        let findings = checker.round(&targets).await;
        assert!(findings.iter().all(|f| f.verdict == Verdict::Clear));
        assert_eq!(
            checker.last.lock().expect("lock")[&(ip, "psbl")],
            State::Clear
        );
    }

    #[tokio::test]
    async fn checks_domains_only_with_a_key_and_forgets_removed_targets() {
        let fake = Arc::new(Fake::default());
        let checker = Checker::new(
            Arc::clone(&fake) as Arc<dyn Lookup>,
            "customer",
            Some("k3y".into()),
        );
        assert!(checker.domains_checked());
        let domain = Target::domain("example.eu");
        fake.set(
            "example.eu.k3y.dbl.dq.spamhaus.net",
            Ok(vec![Ipv4Addr::new(127, 0, 1, 2)]),
        );
        let findings = checker.round(std::slice::from_ref(&domain)).await;
        assert_eq!(findings.len(), 1);
        assert_eq!(
            verdict_of(&findings, "spamhaus_dbl", &domain),
            Verdict::Listed(Ipv4Addr::new(127, 0, 1, 2))
        );
        // The domain is gone from the pool.
        let findings = checker.round(&[]).await;
        assert_eq!(findings.len(), 0);
        assert!(checker.last.lock().expect("lock").is_empty());
    }

    #[tokio::test]
    async fn keeps_known_domains_when_the_domain_list_fails() {
        let fake = Arc::new(Fake::default());
        let checker = Checker::new(
            Arc::clone(&fake) as Arc<dyn Lookup>,
            "customer",
            Some("k3y".into()),
        );
        let domain = Target::domain("example.eu");
        fake.set(
            "example.eu.k3y.dbl.dq.spamhaus.net",
            Ok(vec![Ipv4Addr::new(127, 0, 1, 2)]),
        );
        checker.round(std::slice::from_ref(&domain)).await;
        // The MTA's database could not list the domains this round.
        let findings = checker.round_with(&[], false).await;
        assert_eq!(findings.len(), 0);
        assert_eq!(
            checker.last.lock().expect("lock")[&(domain.clone(), "spamhaus_dbl")],
            State::Listed
        );
        // Listed again next round: still the same listing, not a new one.
        checker.round(std::slice::from_ref(&domain)).await;
        assert_eq!(
            checker.last.lock().expect("lock")[&(domain.clone(), "spamhaus_dbl")],
            State::Listed
        );
        // A complete list without it: removed.
        checker.round_with(&[], true).await;
        assert!(checker.last.lock().expect("lock").is_empty());
    }

    #[test]
    fn jitter_stays_within_a_tenth() {
        let interval = Duration::from_hours(6);
        for _ in 0..50 {
            let waited = jittered(interval);
            assert!(waited >= interval.mul_f64(0.9) && waited <= interval.mul_f64(1.1));
        }
    }
}
