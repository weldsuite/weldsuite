//! Company lookup: fill in a new company from a public register.
//!
//! - **The Netherlands, KvK** ([`kvk`]): searching (Zoeken) is free, and is
//!   all that is used by default: a pick is filled in from the search hit.
//!   The details of a company (Basisprofiel, or the Vestigingsprofiel of a
//!   branch) cost WeldSuite €0.02 a call, so they are off until
//!   `KVK_DAILY_LIMIT` gives each workspace a number of paid calls a day. An
//!   answer is then cached for a week across workspaces (it is public
//!   register data), so the same company is paid for once. Without
//!   `KVK_API_KEY` the KvK lookup is off and says so.
//! - **The EU, VIES** ([`vat`]): a VAT number's validity and, where the
//!   member state discloses them, the name and address.
//!
//! The counters and the KvK cache live on the shared cache (Valkey). Without
//! one, lookups still work, uncached and uncounted.

pub mod kvk;
pub mod vat;

use std::sync::Arc;
use std::time::Duration;

use weldsuite_db::PgPool;
use weldsuite_ports::{Cache, CacheExt, DynCache, OutboundHttp};

pub use kvk::{KvkConfig, KvkMatch, KvkQuery, is_branch_number, is_kvk_number};
pub use vat::VatCheck;

/// Paid KvK calls per workspace per day: none, unless `KVK_DAILY_LIMIT` says so.
pub const DEFAULT_DAILY_PROFILE_LIMIT: i64 = 0;
/// Free KvK searches per workspace per day (KvK allows 100 a second for the
/// whole install, which one workspace's script should not use up).
pub const DAILY_SEARCH_LIMIT: i64 = 2_000;
/// VIES checks per workspace per day.
pub const DAILY_VAT_LIMIT: i64 = 500;

const SEARCH_TTL: Duration = Duration::from_hours(24);
const PROFILE_TTL: Duration = Duration::from_hours(7 * 24);
/// A day's counter outlives the day, whatever the time zone.
const COUNTER_TTL: Duration = Duration::from_hours(48);

/// An address, in the shape a company's `primaryAddress` stores.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanyAddress {
    pub line1: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line2: Option<String>,
    pub street: Option<String>,
    pub house_number: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    /// ISO 3166-1 alpha-2.
    pub country: Option<String>,
}

impl CompanyAddress {
    fn is_empty(&self) -> bool {
        self.line1.is_none() && self.postal_code.is_none() && self.city.is_none()
    }
}

/// One SBI activity of a KvK registration.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SbiActivity {
    pub code: String,
    pub description: String,
    pub main: bool,
}

/// What a register knows about a company, named as the company fields are.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanyDetails {
    /// `kvk`.
    pub source: String,
    pub name: String,
    pub trading_name: Option<String>,
    /// The KvK number.
    pub registration_number: Option<String>,
    /// The KvK branch (vestiging) number.
    pub branch_number: Option<String>,
    pub vat_number: Option<String>,
    /// `Besloten vennootschap`, … (KvK's wording).
    pub legal_form: Option<String>,
    /// The main SBI activity's description, at most 100 characters.
    pub industry: Option<String>,
    pub sbi_activities: Vec<SbiActivity>,
    pub website: Option<String>,
    pub employee_count: Option<String>,
    /// `YYYY-MM-DD`.
    pub foundation_date: Option<String>,
    pub address: Option<CompanyAddress>,
}

/// A search's answer. `available: false` means KvK is not set up on this
/// install, so the form shows no KvK search at all.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KvkSearch {
    pub available: bool,
    /// Whether [`CompanyLookup::kvk_details`] may be asked for a hit.
    pub details: bool,
    pub results: Vec<KvkMatch>,
}

/// Why a lookup gave no answer.
#[derive(Debug)]
pub enum LookupError {
    /// `KVK_API_KEY` is not set.
    NotConfigured,
    /// The paid KvK details are switched off (`KVK_DAILY_LIMIT` unset or 0).
    DetailsOff,
    /// The workspace used up today's lookups.
    Limited,
    /// The register could not be reached or answered with an error.
    Unavailable(String),
    Db(sea_orm::DbErr),
}

impl From<sea_orm::DbErr> for LookupError {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Db(error)
    }
}

/// The lookups, with their outbound client, settings and counters.
#[derive(Clone, Default)]
pub struct CompanyLookup {
    pub http: Option<OutboundHttp>,
    pub kvk: Option<KvkConfig>,
    pub cache: Option<Arc<dyn DynCache>>,
    pub daily_profile_limit: i64,
}

impl std::fmt::Debug for CompanyLookup {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CompanyLookup")
            .field("kvk", &self.kvk)
            .field("cache", &self.cache.is_some())
            .field("daily_profile_limit", &self.daily_profile_limit)
            .finish_non_exhaustive()
    }
}

/// The day a counter counts, in UTC (`2026-12-23`).
fn today() -> String {
    time::OffsetDateTime::now_utc().date().to_string()
}

impl CompanyLookup {
    /// `KVK_API_KEY`, `KVK_API_URL` (default production) and
    /// `KVK_DAILY_LIMIT` (default 0: no paid calls) from `env`.
    pub fn from_env(
        env: impl Fn(&str) -> Option<String>,
        http: Option<OutboundHttp>,
        cache: Option<Arc<dyn DynCache>>,
    ) -> Self {
        let kvk = env("KVK_API_KEY")
            .map(|key| key.trim().to_owned())
            .filter(|key| !key.is_empty())
            .map(|api_key| KvkConfig {
                base_url: env("KVK_API_URL")
                    .map(|url| url.trim().trim_end_matches('/').to_owned())
                    .filter(|url| !url.is_empty())
                    .unwrap_or_else(|| kvk::DEFAULT_KVK_API_URL.to_owned()),
                api_key,
            });
        let daily_profile_limit = env("KVK_DAILY_LIMIT")
            .and_then(|v| v.trim().parse::<i64>().ok())
            .filter(|n| *n >= 0)
            .unwrap_or(DEFAULT_DAILY_PROFILE_LIMIT);
        Self {
            http,
            kvk,
            cache,
            daily_profile_limit,
        }
    }

    /// Whether the KvK lookup is set up.
    pub fn kvk_available(&self) -> bool {
        self.kvk.is_some() && self.http.is_some()
    }

    /// Whether the paid KvK details may be used.
    fn details_available(&self) -> bool {
        self.kvk_available() && self.daily_profile_limit > 0
    }

    fn kvk_parts(&self) -> Result<(&OutboundHttp, &KvkConfig), LookupError> {
        match (&self.http, &self.kvk) {
            (Some(http), Some(config)) => Ok((http, config)),
            _ => Err(LookupError::NotConfigured),
        }
    }

    /// Counts one use of `what` for `workspace_id` today; `Limited` past
    /// `max` (the refused use is given back, so a flood doesn't grow the
    /// counter). A cache that fails lets the call through, logged.
    async fn count(&self, what: &str, workspace_id: &str, max: i64) -> Result<(), LookupError> {
        let Some(cache) = &self.cache else {
            return Ok(());
        };
        let key = format!("lookup:quota:{what}:{workspace_id}:{}", today());
        match cache.increment(&key, 1, Some(COUNTER_TTL)).await {
            Ok(used) if used > max => {
                if let Err(error) = cache.increment(&key, -1, Some(COUNTER_TTL)).await {
                    tracing::warn!(?error, "[company-lookup] could not give back a refused use");
                }
                Err(LookupError::Limited)
            }
            Ok(_) => Ok(()),
            Err(error) => {
                tracing::warn!(?error, "[company-lookup] counter unavailable");
                Ok(())
            }
        }
    }

    async fn cached<T: serde::de::DeserializeOwned>(&self, key: &str) -> Option<T> {
        let cache = self.cache.as_ref()?;
        match cache.get_json::<T>(key).await {
            Ok(value) => value,
            Err(error) => {
                tracing::warn!(?error, key, "[company-lookup] cache read failed");
                None
            }
        }
    }

    async fn remember<T: serde::Serialize + Sync>(&self, key: &str, value: &T, ttl: Duration) {
        if let Some(cache) = &self.cache
            && let Err(error) = cache.put_json(key, value, Some(ttl)).await
        {
            tracing::warn!(?error, key, "[company-lookup] cache write failed");
        }
    }

    /// The KvK hits for `query` (free). `available: false` without a key;
    /// no hits for a query too short to search.
    pub async fn kvk_search(
        &self,
        workspace_id: &str,
        query: &str,
    ) -> Result<KvkSearch, LookupError> {
        let Ok((http, config)) = self.kvk_parts() else {
            return Ok(KvkSearch {
                available: false,
                details: false,
                results: Vec::new(),
            });
        };
        let Some(query) = KvkQuery::parse(query) else {
            return Ok(KvkSearch {
                available: true,
                details: self.details_available(),
                results: Vec::new(),
            });
        };
        let key = format!("lookup:kvk:search:v1:{}", query.cache_part());
        if let Some(results) = self.cached::<Vec<KvkMatch>>(&key).await {
            return Ok(KvkSearch {
                available: true,
                details: self.details_available(),
                results,
            });
        }
        self.count("kvk-search", workspace_id, DAILY_SEARCH_LIMIT)
            .await?;
        let results = kvk::search(http, config, &query).await?;
        self.remember(&key, &results, SEARCH_TTL).await;
        Ok(KvkSearch {
            available: true,
            details: self.details_available(),
            results,
        })
    }

    /// The details of `kvk_number` (its Basisprofiel), or of its branch
    /// `branch_number` (the Vestigingsprofiel). A paid call unless cached;
    /// `None` when KvK doesn't know the number. With the paid calls off it
    /// asks KvK nothing: the counter alone would let calls through while the
    /// cache is down.
    pub async fn kvk_details(
        &self,
        workspace_id: &str,
        kvk_number: &str,
        branch_number: Option<&str>,
    ) -> Result<Option<CompanyDetails>, LookupError> {
        let (http, config) = self.kvk_parts()?;
        if !self.details_available() {
            return Err(LookupError::DetailsOff);
        }
        let key = format!(
            "lookup:kvk:profile:v1:{kvk_number}:{}",
            branch_number.unwrap_or("-")
        );
        if let Some(details) = self.cached::<CompanyDetails>(&key).await {
            return Ok(Some(details));
        }
        self.count("kvk-profile", workspace_id, self.daily_profile_limit)
            .await?;
        let details = kvk::profile(http, config, kvk_number, branch_number).await?;
        if let Some(details) = &details {
            self.remember(&key, details, PROFILE_TTL).await;
        }
        Ok(details)
    }

    /// An EU VAT number against VIES, through the workspace's VIES cache in
    /// `db` (its tenant database).
    pub async fn vat_check(
        &self,
        db: &PgPool,
        workspace_id: &str,
        vat_number: &str,
    ) -> Result<VatCheck, LookupError> {
        self.count("vat", workspace_id, DAILY_VAT_LIMIT).await?;
        let result =
            weldsuite_books_domain::vies::check_vat_number(db, self.http.as_ref(), vat_number)
                .await?;
        Ok(VatCheck::from_vies(result))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use weldsuite_ports::{
        BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, MemoryCache, PortError,
    };

    use super::*;

    /// Answers every request with `body`, and remembers the URLs.
    struct FakeKvk {
        status: u16,
        body: String,
        urls: Mutex<Vec<String>>,
    }

    impl DynOutboundHttp for FakeKvk {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            assert!(
                request
                    .headers
                    .iter()
                    .any(|(name, value)| name == "apikey" && value == "test-key")
            );
            self.urls
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .push(request.url);
            let response = HttpResponse::new(self.status, self.body.clone().into_bytes());
            Box::pin(async move { Ok(response) })
        }
    }

    fn lookup(fake: &Arc<FakeKvk>, limit: &str) -> CompanyLookup {
        let env = |name: &str| match name {
            "KVK_API_KEY" => Some("test-key".to_owned()),
            "KVK_API_URL" => Some("https://kvk.test/api/".to_owned()),
            "KVK_DAILY_LIMIT" => Some(limit.to_owned()),
            _ => None,
        };
        let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::default());
        CompanyLookup::from_env(
            env,
            Some(OutboundHttp(Arc::clone(fake) as Arc<dyn DynOutboundHttp>)),
            Some(cache),
        )
    }

    fn fake(status: u16, body: &str) -> Arc<FakeKvk> {
        Arc::new(FakeKvk {
            status,
            body: body.to_owned(),
            urls: Mutex::new(Vec::new()),
        })
    }

    fn calls(fake: &FakeKvk) -> Vec<String> {
        fake.urls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    #[tokio::test]
    async fn without_a_key_kvk_is_unavailable() {
        let lookup = CompanyLookup::from_env(|_| None, None, None);
        assert!(!lookup.kvk_available());
        let search = lookup.kvk_search("ws_1", "Acme").await.expect("search");
        assert!(!search.available);
        assert!(matches!(
            lookup.kvk_details("ws_1", "68750110", None).await,
            Err(LookupError::NotConfigured)
        ));
    }

    #[tokio::test]
    async fn the_paid_details_are_off_unless_a_limit_is_set() {
        let fake = fake(
            200,
            r#"{"resultaten":[{"kvkNummer":"68750110","naam":"Test BV Donald"}]}"#,
        );
        for limit in [None, Some("0"), Some("many")] {
            let lookup = CompanyLookup::from_env(
                |name| match name {
                    "KVK_API_KEY" => Some("test-key".to_owned()),
                    "KVK_DAILY_LIMIT" => limit.map(str::to_owned),
                    _ => None,
                },
                Some(OutboundHttp(Arc::clone(&fake) as Arc<dyn DynOutboundHttp>)),
                // No cache, so nothing is counted either.
                None,
            );
            let search = lookup.kvk_search("ws_1", "Donald").await.expect("search");
            assert!(search.available && !search.details);
            assert_eq!(search.results.len(), 1);
            for branch in [None, Some("000038509504")] {
                assert!(matches!(
                    lookup.kvk_details("ws_1", "68750110", branch).await,
                    Err(LookupError::DetailsOff)
                ));
            }
        }
        let urls = calls(&fake);
        assert_eq!(urls.len(), 3);
        assert!(urls.iter().all(|url| url.contains("/v2/zoeken?")));
    }

    #[tokio::test]
    async fn searches_and_caches() {
        let fake = fake(
            200,
            r#"{"resultaten":[{"kvkNummer":"68750110","naam":"Test BV Donald","type":"rechtspersoon"}]}"#,
        );
        let lookup = lookup(&fake, "100");
        let first = lookup.kvk_search("ws_1", "Donald").await.expect("search");
        assert!(first.available && first.details);
        assert_eq!(first.results.len(), 1);
        let again = lookup.kvk_search("ws_2", "donald").await.expect("search");
        assert_eq!(again, first);
        let urls = calls(&fake);
        assert_eq!(
            urls,
            ["https://kvk.test/api/v2/zoeken?resultatenPerPagina=10&naam=Donald"]
        );
    }

    #[tokio::test]
    async fn a_short_query_calls_nothing() {
        let fake = fake(200, "{}");
        let search = lookup(&fake, "100")
            .kvk_search("ws_1", "a")
            .await
            .expect("search");
        assert!(search.available && search.results.is_empty());
        assert_eq!(calls(&fake).len(), 0);
    }

    #[tokio::test]
    async fn not_found_is_no_hits_and_no_details() {
        let fake = fake(
            404,
            r#"{"fout":[{"code":"IPD5200","omschrijving":"Geen resultaten"}]}"#,
        );
        let lookup = lookup(&fake, "100");
        let search = lookup.kvk_search("ws_1", "Nobody").await.expect("search");
        assert_eq!(search.results.len(), 0);
        assert_eq!(
            lookup
                .kvk_details("ws_1", "12345678", None)
                .await
                .expect("details"),
            None
        );
    }

    #[tokio::test]
    async fn details_pick_the_profile_and_stop_at_the_daily_limit() {
        let fake = fake(200, r#"{"kvkNummer":"68750110","naam":"Test BV Donald"}"#);
        let lookup = lookup(&fake, "1");
        let details = lookup
            .kvk_details("ws_1", "68750110", None)
            .await
            .expect("details")
            .expect("found");
        assert_eq!(details.name, "Test BV Donald");
        // Cached: free, and not counted.
        assert!(lookup.kvk_details("ws_1", "68750110", None).await.is_ok());
        // A second company is over the limit of 1 for this workspace…
        assert!(matches!(
            lookup.kvk_details("ws_1", "69599084", None).await,
            Err(LookupError::Limited)
        ));
        // …but not for another one, and a branch asks the Vestigingsprofiel.
        assert!(
            lookup
                .kvk_details("ws_2", "69599068", Some("000038509504"))
                .await
                .is_ok()
        );
        assert_eq!(
            calls(&fake),
            [
                "https://kvk.test/api/v1/basisprofielen/68750110",
                "https://kvk.test/api/v1/vestigingsprofielen/000038509504",
            ]
        );
    }

    #[tokio::test]
    async fn an_error_from_kvk_is_unavailable() {
        let fake = fake(500, "oops");
        assert!(matches!(
            lookup(&fake, "100")
                .kvk_details("ws_1", "68750110", None)
                .await,
            Err(LookupError::Unavailable(_))
        ));
    }
}
