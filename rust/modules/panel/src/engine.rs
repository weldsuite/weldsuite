//! The analytics SQL engine the report routes run the compiler's statements
//! on (plan `weldpanel-eu.md`, "Querying"): the `AnalyticsSql` port and its
//! Basin SQL adapter.
//!
//! - Production (the Kubernetes editions): DataFusion over the install's
//!   Iceberg tables (`weldsuite-lakehouse`, ADR EVT-019), set on
//!   [`crate::PanelState::sql`] by the server when the panel store is
//!   configured (`S3_BUCKET_PANEL`). Without it queries answer 503, as
//!   panel-api does without its Basin settings.
//! - Conformance: [`BasinSql`], panel-api's Basin SQL REST client
//!   (`@weldsuite/worker-kit/basin`'s `basinSql`) built from the test's env
//!   (`R2_SQL_API_TOKEN`, `CF_ACCOUNT_ID`, `PANEL_BASIN_BUCKET`) and sent
//!   through the request's outbound HTTP (the harness's bridge), so the
//!   test's fake Basin answers the Rust server's SQL and both backends'
//!   calls are compared.
//!
//! Both answer rows as Basin SQL's REST API does (objects keyed by column),
//! so the compiler reads them alike.
//!
//! A statement over a range that ended a while ago (the compiler's settled
//! statements, `PanelSqlExecutor::execute_settled`) is answered from the
//! cache when [`Engine`] has one ([`SettledCache`]): its rows are kept until
//! the next nightly upkeep starts (02:30 UTC), which may change old data
//! (erasure, retention); an erased id changes the statement's text, and so
//! its key, as soon as it is requested.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
pub use weldsuite_panel_domain::query::{EngineError, PanelSqlQuery, PanelSqlResult};
use weldsuite_panel_domain::query::{PanelSqlExecutor, QUERY_CONCURRENCY};
use weldsuite_ports::{BoxFuture, DynCache, HttpRequest, OutboundHttp};

/// Runs one SQL statement of the compiler (read-only, already scoped to the
/// workspace and project by the compiler).
pub trait AnalyticsSql: Send + Sync {
    /// The rows (objects keyed by column, as Basin SQL answers) and the bytes
    /// scanned when the engine reports them. An error is the engine failing:
    /// the route answers 502.
    fn execute(&self, query: PanelSqlQuery) -> BoxFuture<'_, Result<PanelSqlResult, EngineError>>;

    /// How many of one report's statements to send at once
    /// (`PanelSqlExecutor::parallelism`).
    fn parallelism(&self) -> usize {
        QUERY_CONCURRENCY
    }
}

/// Report answers counted by where they came from: `layer` is `report`
/// (the whole spec, two minutes) or `statement` (a settled statement, until
/// the night), `outcome` is `hit`, `miss` or `error` (the cache failed).
pub const QUERY_CACHE_METRIC: &str = "weldsuite_panel_query_cache_total";

/// A settled statement's rows above this size are not kept.
const SETTLED_MAX_BYTES: usize = 512 * 1024;

/// The nightly upkeep's start (UTC): settled answers are kept until then.
const NIGHTLY_FROM_MS: i64 = (2 * 60 + 30) * 60_000;

const DAY_MS: i64 = 86_400_000;

/// Where one workspace's settled statements are kept.
#[derive(Clone)]
pub(crate) struct SettledCache {
    pub(crate) cache: Arc<dyn DynCache>,
    pub(crate) workspace_id: String,
    /// The test's clock, else the real one.
    pub(crate) now: Option<i64>,
}

impl SettledCache {
    fn key(&self, sql: &str) -> String {
        let digest = Sha256::digest(sql.as_bytes());
        format!("panel:s:{}:{}", self.workspace_id, hex::encode(digest))
    }

    /// Until the next 02:30 UTC; `None` when that is under a minute away.
    fn ttl(&self) -> Option<Duration> {
        let now = self
            .now
            .unwrap_or_else(weldsuite_panel_domain::js::now_millis);
        ttl_until_nightly(now)
    }
}

/// From `now_ms` to the next nightly start; `None` under a minute.
fn ttl_until_nightly(now_ms: i64) -> Option<Duration> {
    let today = now_ms.div_euclid(DAY_MS) * DAY_MS + NIGHTLY_FROM_MS;
    let next = if today > now_ms {
        today
    } else {
        today + DAY_MS
    };
    let ms = u64::try_from(next - now_ms).ok()?;
    (ms >= 60_000).then(|| Duration::from_millis(ms))
}

pub(crate) fn count_cache(layer: &'static str, outcome: &'static str) {
    metrics::counter!(QUERY_CACHE_METRIC, "layer" => layer, "outcome" => outcome).increment(1);
}

/// An engine as the compiler's executor, with the cache for settled
/// statements when the request has one.
pub(crate) struct Engine(
    pub(crate) Arc<dyn AnalyticsSql>,
    pub(crate) Option<SettledCache>,
);

impl PanelSqlExecutor for Engine {
    fn execute(
        &self,
        query: PanelSqlQuery,
    ) -> impl Future<Output = Result<PanelSqlResult, EngineError>> + Send {
        self.0.execute(query)
    }

    fn execute_settled(
        &self,
        query: PanelSqlQuery,
    ) -> impl Future<Output = Result<PanelSqlResult, EngineError>> + Send {
        let engine = self.0.clone();
        let settled = self.1.clone();
        async move {
            let Some(settled) = settled else {
                return engine.execute(query).await;
            };
            let key = settled.key(&query.sql);
            match settled.cache.get_boxed(&key).await {
                Ok(Some(text)) => {
                    if let Ok(rows) = serde_json::from_str::<Vec<Value>>(&text) {
                        count_cache("statement", "hit");
                        return Ok(PanelSqlResult {
                            rows,
                            bytes_scanned: None,
                        });
                    }
                    count_cache("statement", "miss");
                }
                Ok(None) => count_cache("statement", "miss"),
                Err(error) => {
                    count_cache("statement", "error");
                    tracing::warn!(%error, "[panel-api] statement cache read failed");
                }
            }
            let result = engine.execute(query).await?;
            if let Some(ttl) = settled.ttl()
                && let Ok(text) = serde_json::to_string(&result.rows)
                && text.len() <= SETTLED_MAX_BYTES
                && let Err(error) = settled.cache.put_boxed(&key, &text, Some(ttl)).await
            {
                tracing::warn!(%error, "[panel-api] statement cache write failed");
            }
            Ok(result)
        }
    }

    fn parallelism(&self) -> usize {
        self.0.parallelism()
    }
}

/// Basin SQL over REST (Cloudflare's R2 SQL), as `basinSql` calls it.
pub struct BasinSql {
    http: OutboundHttp,
    token: String,
    account_id: String,
    bucket: String,
}

impl std::fmt::Debug for BasinSql {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BasinSql")
            .field("account_id", &self.account_id)
            .field("bucket", &self.bucket)
            .finish_non_exhaustive()
    }
}

impl BasinSql {
    pub fn new(http: OutboundHttp, token: String, account_id: String, bucket: String) -> Self {
        Self {
            http,
            token,
            account_id,
            bucket,
        }
    }

    /// `basinEndpoint(config)`.
    pub fn endpoint(&self) -> String {
        format!(
            "https://api.sql.cloudflarestorage.com/api/v1/accounts/{}/r2-sql/query/{}",
            self.account_id, self.bucket
        )
    }
}

impl AnalyticsSql for BasinSql {
    fn execute(&self, query: PanelSqlQuery) -> BoxFuture<'_, Result<PanelSqlResult, EngineError>> {
        Box::pin(async move {
            let request =
                HttpRequest::json("POST", self.endpoint(), &json!({ "query": query.sql }))
                    .header("authorization", format!("Bearer {}", self.token));
            let response = self
                .http
                .send(request)
                .await
                .map_err(|error| -> EngineError { Box::new(error) })?;
            let text = String::from_utf8_lossy(&response.body).into_owned();
            if !(200..300).contains(&response.status) {
                return Err(format!("R2 SQL API error {}: {text}", response.status).into());
            }
            let raw: Value =
                serde_json::from_str(&text).map_err(|error| -> EngineError { Box::new(error) })?;
            Ok(basin_result(&raw))
        })
    }
}

/// `{ result: { rows, metrics: { bytes_scanned } } }`: the rows (none when
/// absent) and the bytes scanned when it is a finite number.
fn basin_result(raw: &Value) -> PanelSqlResult {
    let result = &raw["result"];
    PanelSqlResult {
        rows: result["rows"].as_array().cloned().unwrap_or_default(),
        bytes_scanned: result["metrics"]["bytes_scanned"]
            .as_f64()
            .filter(|bytes| bytes.is_finite()),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use weldsuite_ports::{DynOutboundHttp, HttpResponse, PortError};

    use super::*;

    /// A fake Basin: keeps what was sent, answers `status` and `body`.
    struct Fake {
        sent: Mutex<Vec<HttpRequest>>,
        status: u16,
        body: String,
    }

    impl DynOutboundHttp for Fake {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            self.sent.lock().expect("lock").push(request);
            Box::pin(std::future::ready(Ok(HttpResponse::new(
                self.status,
                self.body.clone().into_bytes(),
            ))))
        }
    }

    fn basin(status: u16, body: &str) -> (Arc<Fake>, BasinSql) {
        let fake = Arc::new(Fake {
            sent: Mutex::default(),
            status,
            body: body.to_owned(),
        });
        let sql = BasinSql::new(
            OutboundHttp(fake.clone()),
            "tok".into(),
            "acc".into(),
            "bucket".into(),
        );
        (fake, sql)
    }

    fn query() -> PanelSqlQuery {
        PanelSqlQuery {
            name: "web.totals".into(),
            sql: "SELECT 1 AS n".into(),
            columns: vec!["n".into()],
        }
    }

    #[tokio::test]
    async fn posts_the_sql_as_basin_sql_takes_it() {
        let (fake, sql) = basin(
            200,
            r#"{"result":{"rows":[{"n":1}],"metrics":{"bytes_scanned":2048}}}"#,
        );
        let result = sql.execute(query()).await.expect("rows");
        assert_eq!(result.rows, vec![json!({ "n": 1 })]);
        assert_eq!(result.bytes_scanned, Some(2048.0));
        let sent = fake.sent.lock().expect("lock");
        assert_eq!(sent[0].method, "POST");
        assert_eq!(
            sent[0].url,
            "https://api.sql.cloudflarestorage.com/api/v1/accounts/acc/r2-sql/query/bucket"
        );
        assert!(
            sent[0]
                .headers
                .contains(&("authorization".to_owned(), "Bearer tok".to_owned()))
        );
        let body: Value =
            serde_json::from_slice(sent[0].body.as_deref().expect("a body")).expect("json");
        assert_eq!(body, json!({ "query": "SELECT 1 AS n" }));
    }

    #[tokio::test]
    async fn fails_with_the_apis_message_and_reads_a_bare_answer() {
        let (_, sql) = basin(500, "boom");
        let error = sql.execute(query()).await.expect_err("a failure");
        assert_eq!(error.to_string(), "R2 SQL API error 500: boom");
        let (_, sql) = basin(200, r#"{"result":{"metrics":{"bytes_scanned":"x"}}}"#);
        let result = sql.execute(query()).await.expect("rows");
        assert_eq!(result.rows, Vec::<Value>::new());
        assert_eq!(result.bytes_scanned, None);
    }

    #[test]
    fn settled_answers_are_kept_until_the_next_nightly_start() {
        let at = |text: &str| weldsuite_panel_domain::js::parse_iso(text).expect("an instant");
        assert_eq!(
            ttl_until_nightly(at("2026-12-15T14:00:00.000Z")),
            Some(Duration::from_mins(12 * 60 + 30))
        );
        assert_eq!(
            ttl_until_nightly(at("2026-12-15T01:00:00.000Z")),
            Some(Duration::from_mins(90))
        );
        assert_eq!(ttl_until_nightly(at("2026-12-15T02:29:30.000Z")), None);
    }

    /// Counts the statements it runs, answering one row.
    struct Counting(Mutex<u32>);

    impl AnalyticsSql for Counting {
        fn execute(
            &self,
            _query: PanelSqlQuery,
        ) -> BoxFuture<'_, Result<PanelSqlResult, EngineError>> {
            *self.0.lock().expect("lock") += 1;
            Box::pin(std::future::ready(Ok(PanelSqlResult {
                rows: vec![json!({ "n": 1 })],
                bytes_scanned: None,
            })))
        }
    }

    #[tokio::test]
    async fn a_settled_statement_runs_once_and_others_every_time() {
        let counting = Arc::new(Counting(Mutex::new(0)));
        let cache: Arc<dyn DynCache> = Arc::new(weldsuite_ports::MemoryCache::new());
        let engine = Engine(
            counting.clone(),
            Some(SettledCache {
                cache: cache.clone(),
                workspace_id: "ws_1".into(),
                now: weldsuite_panel_domain::js::parse_iso("2026-12-15T14:00:00.000Z"),
            }),
        );
        let statement = || PanelSqlQuery {
            name: "web.summary.previous".into(),
            sql: "SELECT 1 AS n".into(),
            columns: vec!["n".into()],
        };
        for _ in 0..2 {
            let result = engine.execute_settled(statement()).await.expect("rows");
            assert_eq!(result.rows, [json!({ "n": 1 })]);
        }
        assert_eq!(*counting.0.lock().expect("lock"), 1);
        engine.execute(statement()).await.expect("rows");
        assert_eq!(*counting.0.lock().expect("lock"), 2);

        // Another workspace's same statement is its own.
        let other = Engine(
            counting.clone(),
            Some(SettledCache {
                cache,
                workspace_id: "ws_2".into(),
                now: None,
            }),
        );
        other.execute_settled(statement()).await.expect("rows");
        assert_eq!(*counting.0.lock().expect("lock"), 3);
    }
}
