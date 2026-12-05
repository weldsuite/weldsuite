//! The public API's and the MCP server's rate limits (ADR API-019): requests
//! a minute per workspace, from the plan catalogue's `apiRequestsPerMinute`
//! ([`crate::plan_catalogue`], ADR BILL-017), counted once for API keys, app
//! tokens and MCP sessions together; and the limits on `/v1/oauth/token`,
//! which comes before any workspace is known: attempts a minute per address,
//! and failed credential checks a minute per client from one address. `weldsuite-external-api` and `weldsuite-mcp` both use
//! it, so it lives here rather than in either module.
//!
//! The counters are fixed one-minute windows on the cache's atomic counters
//! (Valkey, exact across pods). Without a cache, or when a counter cannot be
//! reached, nothing is refused: one process could only count its own share.

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use http::{HeaderMap, HeaderValue};
use serde::{Deserialize, Serialize};
use weldsuite_db::PgPool;
use weldsuite_kit::portal::tokens::sha256_hex;
use weldsuite_ports::DynCache;

use crate::plan_catalogue::{PlanAllowances, load_plan_allowances};
use crate::plan_limits::WorkspacePlan;

/// The window every counter here uses.
pub const RATE_WINDOW_SECONDS: u64 = 60;

/// How long a workspace's [`PlanRate`] is cached: a plan change bites within
/// five minutes.
const PLAN_CACHE_TTL: Duration = Duration::from_secs(300);

/// Failed credential checks a minute per OAuth client and calling address.
pub const TOKEN_FAILURES_PER_CLIENT: i64 = 10;
/// Token requests a minute per calling address.
pub const TOKEN_REQUESTS_PER_ADDRESS: i64 = 30;

/// What the limits read from a workspace's plan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRate {
    /// `plans.slug`; `None` on no plan.
    pub slug: Option<String>,
    /// Requests a minute on the API and MCP together; `None` is unlimited.
    pub requests_per_minute: Option<i64>,
}

impl PlanRate {
    fn of(plan: &WorkspacePlan, allowances: &PlanAllowances) -> Self {
        Self {
            slug: plan.slug.clone(),
            requests_per_minute: allowances.api_requests_per_minute,
        }
    }
}

/// The workspace's [`PlanRate`], cached under `extapi:plan:<workspace>`. A
/// plan row that doesn't state `apiRequestsPerMinute` is unlimited on a paid
/// plan and takes the Free row's value on an unpaid one (the catalogue's
/// rule). A plan that cannot be read is not limited, and not cached, as a
/// counter that cannot be reached refuses nothing either.
pub async fn plan_rate(
    master: &PgPool,
    cache: Option<&Arc<dyn DynCache>>,
    workspace_id: &str,
) -> PlanRate {
    let cache_key = format!("extapi:plan:{workspace_id}");
    if let Some(rate) = cached_rate(cache, &cache_key).await {
        return rate;
    }
    match load_plan_allowances(master, workspace_id).await {
        Ok((plan, allowances)) => {
            let rate = PlanRate::of(&plan, &allowances);
            remember_rate(cache, &cache_key, &rate).await;
            rate
        }
        Err(error) => {
            tracing::warn!(%error, "api-rate-limit: workspace plan not read; not rate limited");
            PlanRate {
                slug: None,
                requests_per_minute: None,
            }
        }
    }
}

async fn cached_rate(cache: Option<&Arc<dyn DynCache>>, key: &str) -> Option<PlanRate> {
    let raw = cache?.get_boxed(key).await.ok()??;
    serde_json::from_str(&raw).ok()
}

async fn remember_rate(cache: Option<&Arc<dyn DynCache>>, key: &str, rate: &PlanRate) {
    let (Some(cache), Ok(raw)) = (cache, serde_json::to_string(rate)) else {
        return;
    };
    if let Err(error) = cache.put_boxed(key, &raw, Some(PLAN_CACHE_TTL)).await {
        tracing::warn!(%error, "api-rate-limit: cache write failed");
    }
}

/// One request counted against its window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateVerdict {
    pub allowed: bool,
    pub limit: i64,
    /// What is left of the window after this request.
    pub remaining: i64,
    /// When the window ends, in seconds since the epoch (`X-RateLimit-Reset`).
    pub reset: u64,
    /// Seconds until then, at least 1 (`Retry-After`).
    pub retry_after: u64,
}

impl RateVerdict {
    /// The verdict on the `count`th request of the window `now` falls in.
    fn new(count: i64, limit: i64, now: u64) -> Self {
        let reset = (now / RATE_WINDOW_SECONDS + 1) * RATE_WINDOW_SECONDS;
        Self {
            allowed: count <= limit,
            limit,
            remaining: limit.saturating_sub(count).max(0),
            reset,
            retry_after: reset.saturating_sub(now).max(1),
        }
    }

    /// `X-RateLimit-Limit`, `-Remaining` and `-Reset`, and `Retry-After`
    /// on a refusal.
    pub fn apply(&self, headers: &mut HeaderMap) {
        headers.insert("x-ratelimit-limit", HeaderValue::from(self.limit));
        headers.insert("x-ratelimit-remaining", HeaderValue::from(self.remaining));
        headers.insert("x-ratelimit-reset", HeaderValue::from(self.reset));
        if !self.allowed {
            headers.insert(
                http::header::RETRY_AFTER,
                HeaderValue::from(self.retry_after),
            );
        }
    }
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

/// The counter of a workspace's window, shared by the API and MCP.
fn workspace_counter(workspace_id: &str, window: u64) -> String {
    format!("extapi:rl:{workspace_id}:{window}")
}

/// Counts one hit on `name`'s current window. `None` when it was not
/// counted: no cache, or the counter failed (logged).
async fn hit(
    cache: Option<&Arc<dyn DynCache>>,
    name: impl Fn(u64) -> String,
    limit: i64,
    now: u64,
) -> Option<RateVerdict> {
    let cache = cache?;
    let key = name(now / RATE_WINDOW_SECONDS);
    match cache
        .increment_boxed(&key, 1, Some(Duration::from_secs(RATE_WINDOW_SECONDS * 2)))
        .await
    {
        Ok(count) => Some(RateVerdict::new(count, limit, now)),
        Err(error) => {
            tracing::warn!(%error, "api-rate-limit: counter unavailable");
            None
        }
    }
}

/// Counts one request of `workspace_id` against `limit` requests a minute
/// (`None`: unlimited, so not counted).
pub async fn count_workspace_request(
    cache: Option<&Arc<dyn DynCache>>,
    workspace_id: &str,
    limit: Option<i64>,
) -> Option<RateVerdict> {
    let limit = limit?;
    hit(
        cache,
        |window| workspace_counter(workspace_id, window),
        limit,
        now_seconds(),
    )
    .await
}

/// The counter of a client's failed credential checks from one address.
/// Both are the caller's text, so they are hashed into a key of fixed length.
/// It is per address as well because a `client_id` is not a secret: failures
/// sent from elsewhere must not lock the client's own backend out. A request
/// without an address shares the client's empty-address counter.
fn failure_counter(client_id: &str, address: Option<&str>, window: u64) -> String {
    let digest = sha256_hex(&format!("{client_id}\n{}", address.unwrap_or_default()));
    format!("extapi:oauth:fail:{}:{window}", &digest[..32])
}

fn address_counter(address: &str, window: u64) -> String {
    format!("extapi:oauth:ip:{address}:{window}")
}

/// The current count of `name`'s window, without counting. `None` when it
/// could not be read: no cache, or the cache failed (logged).
async fn peek(
    cache: Option<&Arc<dyn DynCache>>,
    name: impl Fn(u64) -> String,
    now: u64,
) -> Option<i64> {
    match cache?.get_boxed(&name(now / RATE_WINDOW_SECONDS)).await {
        Ok(raw) => Some(raw.and_then(|raw| raw.parse().ok()).unwrap_or(0)),
        Err(error) => {
            tracing::warn!(%error, "api-rate-limit: counter unavailable");
            None
        }
    }
}

/// Admits one `/v1/oauth/token` request before its credentials are checked:
/// counts it against its address's minute (every attempt), and reads, without
/// counting, the failed checks its client made from that address this
/// minute. The refusal when either is used up, else `None`. A successful
/// request never counts against its client.
pub async fn admit_token_request(
    cache: Option<&Arc<dyn DynCache>>,
    client_id: &str,
    address: Option<&str>,
) -> Option<RateVerdict> {
    admit_token_request_at(cache, client_id, address, now_seconds()).await
}

/// [`admit_token_request`] at `now` (seconds since the epoch).
async fn admit_token_request_at(
    cache: Option<&Arc<dyn DynCache>>,
    client_id: &str,
    address: Option<&str>,
    now: u64,
) -> Option<RateVerdict> {
    if let Some(address) = address {
        let verdict = hit(
            cache,
            |window| address_counter(address, window),
            TOKEN_REQUESTS_PER_ADDRESS,
            now,
        )
        .await;
        if let Some(refused) = verdict.filter(|verdict| !verdict.allowed) {
            return Some(refused);
        }
    }
    let failures = peek(
        cache,
        |window| failure_counter(client_id, address, window),
        now,
    )
    .await?;
    // This attempt would be the next failure.
    Some(RateVerdict::new(
        failures.saturating_add(1),
        TOKEN_FAILURES_PER_CLIENT,
        now,
    ))
    .filter(|verdict| !verdict.allowed)
}

/// Counts one failed credential check (`invalid_client`) against its
/// client's minute from its address.
pub async fn count_failed_token_request(
    cache: Option<&Arc<dyn DynCache>>,
    client_id: &str,
    address: Option<&str>,
) {
    count_failed_token_request_at(cache, client_id, address, now_seconds()).await;
}

/// [`count_failed_token_request`] at `now` (seconds since the epoch).
async fn count_failed_token_request_at(
    cache: Option<&Arc<dyn DynCache>>,
    client_id: &str,
    address: Option<&str>,
    now: u64,
) {
    hit(
        cache,
        |window| failure_counter(client_id, address, window),
        TOKEN_FAILURES_PER_CLIENT,
        now,
    )
    .await;
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::plan_catalogue::PlanLimits;

    #[test]
    fn verdicts_count_down_to_the_limit() {
        // 30 seconds into the window that starts at 1,200.
        let first = RateVerdict::new(1, 300, 1_230);
        assert!(first.allowed);
        assert_eq!(first.remaining, 299);
        assert_eq!(first.reset, 1_260);
        assert_eq!(first.retry_after, 30);
        let last = RateVerdict::new(300, 300, 1_230);
        assert!(last.allowed);
        assert_eq!(last.remaining, 0);
        let over = RateVerdict::new(301, 300, 1_259);
        assert!(!over.allowed);
        assert_eq!(over.remaining, 0);
        assert_eq!(over.retry_after, 1);
    }

    #[test]
    fn refusals_carry_retry_after() {
        let mut headers = HeaderMap::new();
        RateVerdict::new(61, 60, 1_230).apply(&mut headers);
        let text = |name: &str| {
            headers
                .get(name)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned)
        };
        assert_eq!(text("x-ratelimit-limit").as_deref(), Some("60"));
        assert_eq!(text("x-ratelimit-remaining").as_deref(), Some("0"));
        assert_eq!(text("x-ratelimit-reset").as_deref(), Some("1260"));
        assert_eq!(text("retry-after").as_deref(), Some("30"));

        let mut allowed = HeaderMap::new();
        RateVerdict::new(1, 60, 1_230).apply(&mut allowed);
        assert!(allowed.get("retry-after").is_none());
    }

    #[test]
    fn counters_are_per_workspace_client_and_address() {
        assert_eq!(workspace_counter("ws_1", 20), "extapi:rl:ws_1:20");
        assert_eq!(
            address_counter("203.0.113.9", 20),
            "extapi:oauth:ip:203.0.113.9:20"
        );
        let client = failure_counter("uac_client", Some("203.0.113.9"), 20);
        assert!(client.starts_with("extapi:oauth:fail:"));
        assert_eq!(client.len(), "extapi:oauth:fail:".len() + 32 + ":20".len());
        assert_ne!(
            client,
            failure_counter("uac_other", Some("203.0.113.9"), 20)
        );
        assert_ne!(
            client,
            failure_counter("uac_client", Some("198.51.100.7"), 20)
        );
        assert_ne!(client, failure_counter("uac_client", None, 20));
    }

    fn memory_cache() -> Arc<dyn DynCache> {
        Arc::new(weldsuite_ports::MemoryCache::new())
    }

    #[tokio::test]
    async fn workspace_requests_share_one_minute() {
        let cache = memory_cache();
        // The API and MCP count on the same key: two callers, one budget.
        for _ in 0..3 {
            let verdict = count_workspace_request(Some(&cache), "ws_1", Some(3))
                .await
                .expect("counted");
            assert!(verdict.allowed);
        }
        let over = count_workspace_request(Some(&cache), "ws_1", Some(3))
            .await
            .expect("counted");
        assert!(!over.allowed);
        // Another workspace keeps its own minute.
        let other = count_workspace_request(Some(&cache), "ws_2", Some(3))
            .await
            .expect("counted");
        assert!(other.allowed);
    }

    /// One token request at 1,230 that fails its credential check.
    async fn fail(cache: &Arc<dyn DynCache>, client: &str, address: &str) -> Option<RateVerdict> {
        let refused = admit_token_request_at(Some(cache), client, Some(address), 1_230).await;
        if refused.is_none() {
            count_failed_token_request_at(Some(cache), client, Some(address), 1_230).await;
        }
        refused
    }

    #[tokio::test]
    async fn failed_checks_stop_a_client_after_ten_from_one_address() {
        let cache = memory_cache();
        for _ in 0..TOKEN_FAILURES_PER_CLIENT {
            assert_eq!(fail(&cache, "wac_one", "203.0.113.9").await, None);
        }
        let refused = fail(&cache, "wac_one", "203.0.113.9")
            .await
            .expect("the 11th attempt after ten failures is refused");
        assert_eq!(refused.limit, TOKEN_FAILURES_PER_CLIENT);
        assert_eq!(refused.retry_after, 30);
        // TASK-44 review: a `client_id` is not a secret, so failures from
        // another address don't lock the client's own backend out.
        assert_eq!(
            admit_token_request_at(Some(&cache), "wac_one", Some("198.51.100.7"), 1_230).await,
            None
        );
        // The next window starts again.
        assert_eq!(
            admit_token_request_at(Some(&cache), "wac_one", Some("203.0.113.9"), 1_260).await,
            None
        );
    }

    #[tokio::test]
    async fn successful_requests_never_count_against_their_client() {
        let cache = memory_cache();
        // Twenty good requests from one address: under the address's 30, and
        // none of them a failure.
        for _ in 0..20 {
            assert_eq!(
                admit_token_request_at(Some(&cache), "wac_one", Some("203.0.113.9"), 1_230).await,
                None
            );
        }
    }

    #[tokio::test]
    async fn token_requests_stop_after_thirty_per_address() {
        let cache = memory_cache();
        for attempt in 0..TOKEN_REQUESTS_PER_ADDRESS {
            let client = format!("wac_{attempt}");
            assert_eq!(
                admit_token_request_at(Some(&cache), &client, Some("203.0.113.9"), 1_230).await,
                None
            );
        }
        let refused = admit_token_request_at(Some(&cache), "wac_new", Some("203.0.113.9"), 1_230)
            .await
            .expect("the 31st from one address is refused");
        assert_eq!(refused.limit, TOKEN_REQUESTS_PER_ADDRESS);
    }

    #[tokio::test]
    async fn nothing_is_refused_without_a_counter() {
        count_failed_token_request_at(None, "wac_one", Some("203.0.113.9"), 1_230).await;
        assert_eq!(
            admit_token_request_at(None, "wac_one", Some("203.0.113.9"), 1_230).await,
            None
        );
        assert_eq!(count_workspace_request(None, "ws_1", Some(1)).await, None);
        assert_eq!(
            count_workspace_request(Some(&memory_cache()), "ws_1", None).await,
            None
        );
    }

    /// A plan row as `scripts/pricing/2026-12-eu-plan-limits.sql` writes it
    /// (only the key read here).
    fn row(slug: &str, paid: bool, requests_per_minute: &Value) -> WorkspacePlan {
        WorkspacePlan {
            slug: Some(slug.to_owned()),
            paid,
            features: json!({ "limits": { "apiRequestsPerMinute": requests_per_minute } }),
            ..WorkspacePlan::none()
        }
    }

    /// What a workspace on `plan` may make a minute, by the catalogue's rule.
    fn rate(plan: &WorkspacePlan, free: &WorkspacePlan) -> PlanRate {
        let own = PlanLimits::from_features(&plan.features);
        let free = PlanLimits::from_features(&free.features);
        PlanRate::of(plan, &own.resolve(plan.paid, &free))
    }

    /// TASK-44: before, the API gave Starter 60 (its slug read as `free`) and
    /// Business 300, and MCP gave both 60 (its table named `starter` and
    /// `professional`). Both now read the plan row.
    #[test]
    fn plan_rates_read_the_plan_row() {
        let free = row("free", false, &json!(60));
        let limit = |plan: &WorkspacePlan| rate(plan, &free).requests_per_minute;
        assert_eq!(limit(&free), Some(60));
        assert_eq!(limit(&row("starter", true, &json!(300))), Some(300));
        assert_eq!(limit(&row("business", true, &json!(1_000))), Some(1_000));
        assert_eq!(limit(&row("enterprise", true, &json!(5_000))), Some(5_000));
        assert_eq!(
            rate(&row("starter", true, &json!(300)), &free)
                .slug
                .as_deref(),
            Some("starter")
        );
    }

    #[test]
    fn plan_rates_follow_the_catalogue_for_what_a_row_leaves_out() {
        let free = row("free", false, &json!(60));
        let unstated = |slug: &str, paid: bool| WorkspacePlan {
            slug: Some(slug.to_owned()),
            paid,
            ..WorkspacePlan::none()
        };
        // `null` is unlimited.
        let unlimited = row("enterprise", true, &Value::Null);
        assert_eq!(rate(&unlimited, &free).requests_per_minute, None);
        // A paid row that doesn't say is unlimited; an unpaid one takes Free's.
        assert_eq!(
            rate(&unstated("business", true), &free).requests_per_minute,
            None
        );
        assert_eq!(
            rate(&unstated("trial", false), &free).requests_per_minute,
            Some(60)
        );
        assert_eq!(
            rate(&WorkspacePlan::none(), &free).requests_per_minute,
            Some(60)
        );
    }
}
