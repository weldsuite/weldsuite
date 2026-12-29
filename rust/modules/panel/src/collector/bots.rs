//! Bots: which batches of `POST /e` come from one, and what is kept of them
//! (ADR PANEL-018).
//!
//! A batch is a bot's when, in this order:
//!
//! 1. someone marked its visitor by hand ([`BotMark`]; a "not a bot" mark
//!    ends the check);
//! 2. its user agent names a crawler or a headless browser;
//! 3. the browser says it is automated (`navigator.webdriver`);
//! 4. its visitor sends events faster than a person can
//!    ([`EVENTS_PER_MINUTE`]), remembered for a day;
//! 5. it comes from a data centre and its visitor never clicked anything.
//!    Neither is enough alone: people browse through VPNs in data centres,
//!    and plenty of people read a page and leave.
//!
//! Its events then go to `panel.bot_events_v1`, not to `events_v1`: no
//! report, person, live view or recording has them, and they are not
//! counted as usage. They are kept 30 days, without the URL's query, the
//! title or any property, and at most [`ROWS_PER_DAY`] a project a day.
//! `botFilter: false` in the project's settings turns all of it off.

use std::collections::BTreeSet;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use regex::Regex;
use serde_json::{Value, json};
use weldsuite_ports::{Cache, DynCache, PortError};

use super::geoip::AsnLookup;
use super::rows::consented_anon_id;
use super::user_agent::is_bot_user_agent;
use super::visitor::utc_date;
use super::wire::EventBatch;
use super::{Accepted, RequestCollector, log_failure};
use crate::bot_marks::{BotMark, marks_of};
use crate::domain::ProjectRecord;

/// More events than this from one visitor in a minute is no person. The SDK
/// sends a handful a page and one per click.
const EVENTS_PER_MINUTE: i64 = 600;

/// The most bot events kept of one project a day: they cost the workspace
/// nothing, so a flood of them must not cost the install much either.
const ROWS_PER_DAY: i64 = 100_000;

/// How long a visitor stays known as a bot by its rate, as someone who
/// clicked, and a session as a bot's.
const REMEMBERED: Duration = Duration::from_hours(24);

/// Why a batch is a bot's (`bot_events_v1.reason`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BotReason {
    Crawler,
    Headless,
    Datacenter,
    Rate,
    Manual,
}

impl BotReason {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Crawler => "crawler",
            Self::Headless => "headless",
            Self::Datacenter => "datacenter",
            Self::Rate => "rate",
            Self::Manual => "manual",
        }
    }
}

/// A batch found to be a bot's: why, and what it calls itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Bot {
    pub(crate) reason: BotReason,
    pub(crate) name: Option<String>,
}

/// Whether the project filters bots (`botFilter`, on unless turned off).
pub(crate) fn filters_bots(project: &ProjectRecord) -> bool {
    project.settings.get("botFilter") != Some(&Value::Bool(false))
}

/// Browsers driven by a program, which say so.
static HEADLESS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        "(?i-u)headless|phantomjs|selenium|puppeteer|playwright|lighthouse|pagespeed|wkhtmltopdf",
    )
    .expect("a valid pattern")
});

/// The product a bot's user agent names (`Googlebot`, `facebookexternalhit`,
/// `HeadlessChrome`, `python-requests`).
static BOT_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i-u)[a-z0-9_.-]*(?:bot|crawl|spider|slurp|headless|lighthouse|pagespeed|pingdom|uptime|",
        r"statuscake|gtmetrix|externalhit|preview|embedly|python|aiohttp|curl|wget|libwww|",
        r"go-http-client|java|httpclient|axios|node-fetch|scrapy|phantomjs|selenium|puppeteer|",
        r"playwright|wkhtmltopdf)[a-z0-9_-]*"
    ))
    .expect("a valid pattern")
});
const MAX_NAME: usize = 60;

/// The bot a user agent names, if it names one.
pub(crate) fn bot_of_user_agent(user_agent: &str) -> Option<Bot> {
    let headless = HEADLESS.is_match(user_agent);
    if !headless && !is_bot_user_agent(user_agent) {
        return None;
    }
    Some(Bot {
        reason: if headless {
            BotReason::Headless
        } else {
            BotReason::Crawler
        },
        name: BOT_NAME
            .find(user_agent)
            .map(|name| name.as_str().chars().take(MAX_NAME).collect()),
    })
}

/// Hosting companies whose addresses are servers, by autonomous system.
/// Left out on purpose, because people's own traffic comes from them:
/// Cloudflare (13335), Akamai (36183, 20940) and Fastly (54113), which carry
/// iCloud Private Relay and WARP, and networks mostly known for VPN exits.
const HOSTING_NETWORKS: [u32; 32] = [
    16_509, 14_618, // Amazon Web Services
    396_982, 15_169, // Google Cloud, Google
    8_075, 8_068,  // Microsoft Azure
    14_061, // DigitalOcean
    16_276, // OVHcloud
    24_940, 213_230, 212_317, // Hetzner
    63_949,  // Linode
    20_473,  // Vultr
    51_167, 40_021, // Contabo
    12_876, // Scaleway
    31_898, // Oracle Cloud
    45_102, 37_963, // Alibaba Cloud
    132_203, 45_090, // Tencent Cloud
    136_907, 55_990, // Huawei Cloud
    60_781, 28_753, 30_633,  // Leaseweb
    36_351,  // IBM Cloud
    47_583,  // Hostinger
    8_560,   // IONOS
    197_540, // netcup
    53_667,  // FranTech
    36_352,  // ColoCrossing
];

fn from_data_center(networks: Option<&dyn AsnLookup>, ip: &str) -> bool {
    let (Some(networks), Ok(address)) = (networks, ip.parse()) else {
        return false;
    };
    networks
        .asn(address)
        .is_some_and(|asn| HOSTING_NETWORKS.contains(&asn))
}

/// Events only someone pointing at the page causes.
fn has_interaction(batch: &EventBatch) -> bool {
    batch.events.iter().any(|event| {
        matches!(
            event.name.as_str(),
            "$autocapture" | "$rageclick" | "$deadclick" | "$excessivescroll"
        )
    })
}

/// Every id the batch's visitor goes by: the user id and the browser's id
/// with consent, else the day's cookieless one.
fn visitor_ids(batch: &EventBatch, cookieless_id: Option<&str>) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    for event in &batch.events {
        match consented_anon_id(batch, event) {
            Some(anon) => {
                ids.insert(anon.to_owned());
                ids.extend(event.user_id.clone().filter(|id| !id.is_empty()));
            }
            None => ids.extend(cookieless_id.map(str::to_owned)),
        }
    }
    ids
}

/// The hand-made mark on any of `ids`; "not a bot" wins over "bot".
fn marked(marks: &[BotMark], ids: &BTreeSet<String>) -> Option<bool> {
    marks
        .iter()
        .filter(|mark| mark.ids().any(|id| ids.contains(id)))
        .map(|mark| mark.bot)
        .min()
}

fn rate_key(project_id: &str, visitor: &str, minute: i64) -> String {
    format!("panel:bot-rate:{project_id}:{visitor}:{minute}")
}
fn fast_key(project_id: &str, visitor: &str) -> String {
    format!("panel:bot-fast:{project_id}:{visitor}")
}
fn clicked_key(project_id: &str, visitor: &str) -> String {
    format!("panel:clicked:{project_id}:{visitor}")
}
fn session_key(project_id: &str, session_id: &str) -> String {
    format!("panel:bot-session:{project_id}:{session_id}")
}

/// What the check reads besides the batch.
pub(crate) struct Signals<'a> {
    pub(crate) cache: Option<&'a Arc<dyn DynCache>>,
    pub(crate) networks: Option<&'a dyn AsnLookup>,
    pub(crate) cookieless_id: Option<&'a str>,
}

/// Whether the batch is a bot's. A signal that can't be read (the cache is
/// down) is left out: a person must not turn into a bot by our failure.
pub(crate) async fn classify(accepted: &Accepted, signals: &Signals<'_>) -> Option<Bot> {
    let Accepted { project, batch, .. } = accepted;
    if !filters_bots(project) {
        return None;
    }
    let ids = visitor_ids(batch, signals.cookieless_id);
    match marked(&marks_of(&project.settings), &ids) {
        Some(true) => {
            return Some(Bot {
                reason: BotReason::Manual,
                name: None,
            });
        }
        Some(false) => {
            if let Some(cache) = signals.cache {
                let sessions = batch
                    .events
                    .iter()
                    .filter_map(|event| event.session_id.as_deref());
                remember_sessions(cache, project, sessions.collect(), NO_BOT).await;
            }
            return None;
        }
        None => {}
    }
    if let Some(bot) = bot_of_user_agent(&accepted.user_agent) {
        return Some(bot);
    }
    if batch.automated {
        return Some(Bot {
            reason: BotReason::Headless,
            name: None,
        });
    }
    let cache = signals.cache?;
    let bot = |reason| Some(Bot { reason, name: None });
    match too_fast(cache, accepted, &ids).await {
        Ok(true) => return bot(BotReason::Rate),
        Ok(false) => {}
        Err(error) => log_failure("Event rate check", project, &error),
    }
    match server_without_clicks(cache, signals.networks, accepted, &ids).await {
        Ok(true) => return bot(BotReason::Datacenter),
        Ok(false) => {}
        Err(error) => log_failure("Data centre check", project, &error),
    }
    None
}

/// Whether one of `ids` sent more than [`EVENTS_PER_MINUTE`] this minute, or
/// did in the last day.
async fn too_fast(
    cache: &Arc<dyn DynCache>,
    accepted: &Accepted,
    ids: &BTreeSet<String>,
) -> Result<bool, PortError> {
    let project_id = &accepted.project.project_id;
    let minute = accepted.received_at.div_euclid(60_000);
    let count = i64::try_from(accepted.batch.events.len()).unwrap_or(i64::MAX);
    for id in ids {
        let fast = fast_key(project_id, id);
        if cache.get(&fast).await?.is_some() {
            return Ok(true);
        }
        let sent = cache
            .increment(
                &rate_key(project_id, id, minute),
                count,
                Some(Duration::from_secs(120)),
            )
            .await?;
        if sent > EVENTS_PER_MINUTE {
            cache.put(&fast, "1", Some(REMEMBERED)).await?;
            return Ok(true);
        }
    }
    Ok(false)
}

/// Whether the batch comes from a data centre and none of `ids` has clicked
/// in the last day. Not asked of a visitor who signed in, of an app, or
/// where clicks aren't collected (`autocapture` off).
async fn server_without_clicks(
    cache: &Arc<dyn DynCache>,
    networks: Option<&dyn AsnLookup>,
    accepted: &Accepted,
    ids: &BTreeSet<String>,
) -> Result<bool, PortError> {
    let Accepted { project, batch, .. } = accepted;
    let signed_in = batch.consent && batch.events.iter().any(|event| event.user_id.is_some());
    let clicks_collected = project.settings.get("autocapture") != Some(&Value::Bool(false));
    if batch.lib != "web"
        || signed_in
        || !clicks_collected
        || !from_data_center(networks, &accepted.ip)
    {
        return Ok(false);
    }
    if has_interaction(batch) {
        for id in ids {
            cache
                .put(&clicked_key(&project.project_id, id), "1", Some(REMEMBERED))
                .await?;
        }
        return Ok(false);
    }
    for id in ids {
        if cache
            .get(&clicked_key(&project.project_id, id))
            .await?
            .is_some()
        {
            return Ok(false);
        }
    }
    Ok(true)
}

/// What is remembered of a session: a bot's, or marked by hand as no bot's.
const BOT: &str = "1";
const NO_BOT: &str = "0";

/// Remembers what `sessions` are, for their recordings.
async fn remember_sessions(
    cache: &Arc<dyn DynCache>,
    project: &ProjectRecord,
    sessions: BTreeSet<&str>,
    what: &str,
) {
    for session in sessions {
        let key = session_key(&project.project_id, session);
        if let Err(error) = cache.put(&key, what, Some(REMEMBERED)).await {
            log_failure("Bot session marker", project, &error);
        }
    }
}

/// Whether a recording's chunk is a bot's. What the session's events were
/// found to be decides, as only they name the visitor, and with it a "not a
/// bot" mark; of a session not known yet, the user agent does.
pub(crate) async fn is_bot_recording(
    cache: Option<&Arc<dyn DynCache>>,
    project: &ProjectRecord,
    session_id: &str,
    user_agent: &str,
) -> bool {
    if !filters_bots(project) {
        return false;
    }
    let known = match cache {
        Some(cache) => cache
            .get(&session_key(&project.project_id, session_id))
            .await
            .unwrap_or_else(|error| {
                log_failure("Bot session lookup", project, &error);
                None
            }),
        None => None,
    };
    known.map_or_else(
        || bot_of_user_agent(user_agent).is_some(),
        |known| known != NO_BOT,
    )
}

/// A `bot_events_v1` row of an `events_v1` row: who, when, which page and
/// what kind of device, and why it is a bot's.
fn bot_row(row: &Value, bot: &Bot) -> Value {
    let kept = |key: &str| row.get(key).cloned().unwrap_or(Value::Null);
    json!({
        "event_id": kept("event_id"),
        "workspace_id": kept("workspace_id"),
        "project_id": kept("project_id"),
        "name": kept("name"),
        "ts": kept("ts"),
        "received_at": kept("received_at"),
        "distinct_id": kept("distinct_id"),
        "anon_id": kept("anon_id"),
        "user_id": kept("user_id"),
        "session_id": kept("session_id"),
        "host": kept("host"),
        "path": kept("path"),
        "country": kept("country"),
        "device_type": kept("device_type"),
        "browser": kept("browser"),
        "os": kept("os"),
        "reason": bot.reason.as_str(),
        "bot_name": bot.name,
    })
}

/// Keeps a bot's events apart: the rows to the bots stream and its sessions
/// remembered, and nothing else.
pub(crate) async fn store(
    project: &ProjectRecord,
    rows: &[Value],
    bot: &Bot,
    ports: &RequestCollector,
    cache: Option<&Arc<dyn DynCache>>,
    now: i64,
) {
    if rows.is_empty() {
        return;
    }
    if let Some(cache) = cache {
        let sessions: BTreeSet<&str> = rows
            .iter()
            .filter_map(|row| row.get("session_id").and_then(Value::as_str))
            .collect();
        remember_sessions(cache, project, sessions, BOT).await;
        let kept_today = cache
            .increment(
                &format!("panel:bot-rows:{}:{}", project.project_id, utc_date(now)),
                i64::try_from(rows.len()).unwrap_or(i64::MAX),
                Some(Duration::from_hours(48)),
            )
            .await;
        match kept_today {
            Ok(kept) if kept > ROWS_PER_DAY => return,
            Ok(_) => {}
            Err(error) => {
                log_failure("Bot event count", project, &error);
                return;
            }
        }
    }
    let Some(sink) = &ports.bots else {
        super::warn_once(
            "binding:PANEL_BOTS",
            "No bots stream: bots' events are filtered but not kept",
        );
        return;
    };
    let rows: Vec<Value> = rows.iter().map(|row| bot_row(row, bot)).collect();
    if let Err(error) = sink.send(&rows).await {
        log_failure("Bot event write", project, &error);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_bot_and_tells_crawlers_from_headless_browsers() {
        let bot = |user_agent: &str| {
            bot_of_user_agent(user_agent).map(|bot| (bot.reason, bot.name.unwrap_or_default()))
        };
        for (user_agent, reason, name) in [
            (
                "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
                BotReason::Crawler,
                "Googlebot",
            ),
            (
                "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
                BotReason::Crawler,
                "GPTBot",
            ),
            (
                "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
                BotReason::Crawler,
                "facebookexternalhit",
            ),
            (
                "python-requests/2.32.3",
                BotReason::Crawler,
                "python-requests",
            ),
            (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36",
                BotReason::Headless,
                "HeadlessChrome",
            ),
        ] {
            assert_eq!(bot(user_agent), Some((reason, name.to_owned())));
        }
        assert_eq!(
            bot(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
            ),
            None
        );
        assert_eq!(bot(""), None);
    }

    #[test]
    fn a_not_a_bot_mark_wins() {
        let mark = |id: &str, bot| BotMark {
            id: id.to_owned(),
            bot,
            also: vec![format!("{id}-other")],
            at: String::new(),
        };
        let ids = |ids: &[&str]| ids.iter().map(|id| (*id).to_owned()).collect();
        let marks = [mark("a", true), mark("b", false)];
        assert_eq!(marked(&marks, &ids(&["a"])), Some(true));
        assert_eq!(marked(&marks, &ids(&["a-other"])), Some(true));
        assert_eq!(marked(&marks, &ids(&["a", "b"])), Some(false));
        assert_eq!(marked(&marks, &ids(&["c"])), None);
    }

    /// Every address is in the network.
    struct Network(u32);

    impl AsnLookup for Network {
        fn asn(&self, _address: std::net::IpAddr) -> Option<u32> {
            Some(self.0)
        }
    }

    /// A batch of `events` from an ordinary browser.
    fn accepted(events: &Value, settings: &Value) -> Accepted {
        let body = json!({
            "token": "wpk_x",
            "sent_at": "2026-12-26T10:00:00.000Z",
            "lib": "web",
            "lib_version": "1.0.0",
            "consent": true,
            "events": events,
        });
        let record = json!({
            "v": 1, "projectId": "pnp_1", "workspaceId": "ws_1", "status": "active",
            "allowedDomains": [], "settings": settings,
        });
        Accepted {
            project: ProjectRecord::parse(Some(&record.to_string())).expect("a project"),
            batch: super::super::wire::parse_event_batch(
                &serde_json::from_str(&body.to_string()).expect("a body"),
            )
            .expect("a batch"),
            received_at: 1_798_279_200_000,
            ip: "198.51.100.9".to_owned(),
            user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/141.0.0.0 Safari/537.36".to_owned(),
            geo: super::super::rows::Geo::default(),
        }
    }

    fn events(count: usize, extra: &Value) -> Value {
        (0..count)
            .map(|n| {
                let mut event = json!({
                    "event_id": format!("evt-{n:08}"),
                    "name": "$pageview",
                    "ts": "2026-12-26T10:00:00.000Z",
                    "anon_id": "a-1",
                    "url": "https://example.com/",
                });
                for (key, value) in extra.as_object().into_iter().flatten() {
                    event[key] = value.clone();
                }
                event
            })
            .collect()
    }

    async fn reason(
        cache: &Arc<dyn DynCache>,
        network: u32,
        accepted: &Accepted,
    ) -> Option<&'static str> {
        let signals = Signals {
            cache: Some(cache),
            networks: Some(&Network(network)),
            cookieless_id: None,
        };
        classify(accepted, &signals)
            .await
            .map(|bot| bot.reason.as_str())
    }

    fn cache() -> Arc<dyn DynCache> {
        Arc::new(weldsuite_ports::MemoryCache::default())
    }

    #[tokio::test]
    async fn a_server_that_never_clicks_is_a_bot() {
        const AMAZON: u32 = 16_509;
        const HOME: u32 = 1_136;
        let none = json!({});
        let view = accepted(&events(1, &none), &none);
        assert_eq!(reason(&cache(), AMAZON, &view).await, Some("datacenter"));
        assert_eq!(reason(&cache(), HOME, &view).await, None);
        // Someone on a VPN, once they clicked, also on the pages after it.
        let click = accepted(&events(1, &json!({ "name": "$rageclick" })), &none);
        let clicked = cache();
        assert_eq!(reason(&clicked, AMAZON, &click).await, None);
        assert_eq!(reason(&clicked, AMAZON, &view).await, None);
        // Someone signed in, and a project that doesn't collect clicks.
        let signed_in = accepted(&events(1, &json!({ "user_id": "u-1" })), &none);
        assert_eq!(reason(&cache(), AMAZON, &signed_in).await, None);
        let no_clicks = accepted(&events(1, &none), &json!({ "autocapture": false }));
        assert_eq!(reason(&cache(), AMAZON, &no_clicks).await, None);
        // The filter is off.
        let off = accepted(&events(1, &none), &json!({ "botFilter": false }));
        assert_eq!(reason(&cache(), AMAZON, &off).await, None);
    }

    #[tokio::test]
    async fn faster_than_a_person_is_a_bot_for_the_day() {
        let none = json!({});
        let cache = cache();
        let burst = accepted(&events(100, &none), &none);
        for _ in 0..6 {
            assert_eq!(reason(&cache, 0, &burst).await, None);
        }
        assert_eq!(reason(&cache, 0, &burst).await, Some("rate"));
        let mut later = accepted(&events(1, &none), &none);
        later.received_at += 60 * 60 * 1000;
        assert_eq!(reason(&cache, 0, &later).await, Some("rate"));
        let someone_else = accepted(&events(1, &json!({ "anon_id": "a-2" })), &none);
        assert_eq!(reason(&cache, 0, &someone_else).await, None);
    }

    #[test]
    fn relays_of_people_s_own_traffic_are_no_data_centre() {
        for relay in [13_335, 36_183, 20_940, 54_113] {
            assert!(!HOSTING_NETWORKS.contains(&relay), "{relay}");
        }
    }
}
