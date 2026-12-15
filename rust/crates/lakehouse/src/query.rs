//! Querying: DataFusion over the five tables, registered as schema `panel`
//! (so SQL says `panel.events_v1`), with `datafusion-functions-json`
//! (`json_get_str`, …), read-only SQL, and per-query limits: a memory pool,
//! a timeout, and a cap on queries running at once in the process.
//!
//! Tables are kept loaded between queries. At most every `metadata_ttl` one
//! catalog query asks where each table's metadata is now; a table whose
//! metadata file is the same is reused as it is, with the manifests its
//! scans already read, and only a table that changed is loaded again (the
//! changed ones at once). One query refreshes while the others go on with
//! the tables they have; a refresh that fails keeps them and is tried again
//! by the next query.
//!
//! Metrics: `weldsuite_panel_query_wait_seconds` (time waiting for a slot),
//! `weldsuite_panel_queries_running`, `weldsuite_panel_table_loads_total`
//! and, from each loaded table's current snapshot, its health:
//! `weldsuite_panel_table_data_files`, `…_manifests`, `…_snapshots` and
//! `…_bytes`, by `table`.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use arrow_array::RecordBatch;
use datafusion::catalog::{MemorySchemaProvider, SchemaProvider, TableProvider};
use datafusion::execution::runtime_env::RuntimeEnvBuilder;
use datafusion::execution::session_state::SessionStateBuilder;
use datafusion::prelude::{SQLOptions, SessionConfig, SessionContext};
use futures_util::future::try_join_all;
use iceberg::NamespaceIdent;
use iceberg::table::Table;
use iceberg_datafusion::IcebergStaticTableProvider;
use tokio::sync::{Mutex, Semaphore};

use crate::catalog::Lakehouse;
use crate::error::{LakehouseError, Result};
use crate::in_subquery::InSubqueryMarks;
use crate::like_escape::LikeEscapeToBackslash;
use crate::tables::{NAMESPACE, PanelTable};

/// Seconds a query waited for a slot (`QueryLimits::concurrent`).
pub const QUERY_WAIT_METRIC: &str = "weldsuite_panel_query_wait_seconds";
/// Queries running now.
pub const QUERIES_RUNNING_METRIC: &str = "weldsuite_panel_queries_running";
/// Tables loaded because their metadata changed, by `table`.
pub const TABLE_LOADS_METRIC: &str = "weldsuite_panel_table_loads_total";
/// Live data files in a table's current snapshot, by `table`.
pub const TABLE_DATA_FILES_METRIC: &str = "weldsuite_panel_table_data_files";
/// Manifests a scan of the table's current snapshot reads, by `table`.
pub const TABLE_MANIFESTS_METRIC: &str = "weldsuite_panel_table_manifests";
/// Snapshots the table's metadata keeps, by `table`.
pub const TABLE_SNAPSHOTS_METRIC: &str = "weldsuite_panel_table_snapshots";
/// Bytes of live data files, by `table`.
pub const TABLE_BYTES_METRIC: &str = "weldsuite_panel_table_bytes";

/// Limits on queries.
#[derive(Debug, Clone)]
pub struct QueryLimits {
    /// Memory one query may hold (hash tables, sorts, aggregates); past it
    /// the query fails (or spills, where DataFusion can).
    pub memory_bytes: usize,
    /// How long one query may run.
    pub timeout: Duration,
    /// Queries running at once in this process.
    pub concurrent: usize,
    /// DataFusion's parallelism per query.
    pub target_partitions: usize,
    /// How long loaded table metadata is reused.
    pub metadata_ttl: Duration,
}

impl Default for QueryLimits {
    fn default() -> Self {
        Self {
            memory_bytes: 256 * 1024 * 1024,
            timeout: Duration::from_secs(30),
            concurrent: 4,
            target_partitions: 4,
            metadata_ttl: Duration::from_secs(5),
        }
    }
}

/// What a query returned.
#[derive(Debug, Clone)]
pub struct QueryResult {
    /// The result's column names, in order.
    pub columns: Vec<String>,
    /// The rows.
    pub batches: Vec<RecordBatch>,
}

/// Runs WeldPanel's SQL.
pub struct QueryEngine {
    lake: Lakehouse,
    limits: QueryLimits,
    running: Semaphore,
    /// The loaded tables, swapped whole by a refresh.
    loaded: RwLock<Option<Arc<Loaded>>>,
    /// One refresh at a time.
    refreshing: Mutex<()>,
}

/// How old loaded tables may be when a query uses them without asking the
/// catalog: while another query refreshes them, or when the refresh failed.
/// Each was current when last checked, and expiry spares a snapshot for 10
/// minutes after it is replaced (`panel-compact`, `panel-maintenance`), so
/// a minute plus a query's timeout stays well inside that. Older tables may
/// point at snapshots whose files are deleted: the query waits for the
/// refresh instead, or fails with it.
const STALE_AT_MOST: Duration = Duration::from_mins(1);

/// The tables as last loaded.
struct Loaded {
    /// When the catalog was last asked.
    checked: Instant,
    /// Each table's metadata file and provider, by name.
    tables: HashMap<&'static str, (String, Arc<dyn TableProvider>)>,
    schema: Arc<dyn SchemaProvider>,
}

impl std::fmt::Debug for QueryEngine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QueryEngine")
            .field("limits", &self.limits)
            .finish_non_exhaustive()
    }
}

impl QueryEngine {
    /// An engine over the store's `panel` tables.
    pub fn new(lake: &Lakehouse, limits: QueryLimits) -> Self {
        Self {
            running: Semaphore::new(limits.concurrent.max(1)),
            lake: lake.clone(),
            limits,
            loaded: RwLock::new(None),
            refreshing: Mutex::new(()),
        }
    }

    /// The limits it runs with.
    pub fn limits(&self) -> &QueryLimits {
        &self.limits
    }

    /// Forgets the loaded tables (tests, after a commit).
    pub async fn refresh(&self) {
        let _refreshing = self.refreshing.lock().await;
        *self
            .loaded
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    }

    fn current(&self) -> Option<Arc<Loaded>> {
        self.loaded
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    fn fresh(&self) -> Option<Arc<dyn SchemaProvider>> {
        self.current()
            .filter(|loaded| loaded.checked.elapsed() < self.limits.metadata_ttl)
            .map(|loaded| loaded.schema.clone())
    }

    /// The loaded tables when they are recent enough to use without a
    /// refresh ([`STALE_AT_MOST`]).
    fn recent(&self) -> Option<Arc<Loaded>> {
        self.current()
            .filter(|loaded| loaded.checked.elapsed() < STALE_AT_MOST)
    }

    /// The `panel` schema: each table at its current snapshot, checked at
    /// most every `metadata_ttl`.
    async fn tables(&self) -> Result<Arc<dyn SchemaProvider>> {
        if let Some(schema) = self.fresh() {
            return Ok(schema);
        }
        let _refreshing = match self.refreshing.try_lock() {
            Ok(guard) => guard,
            // Another query is refreshing: go on with what is loaded if it
            // was checked a moment ago, else wait for that refresh.
            Err(_) => match self.recent() {
                Some(loaded) => return Ok(loaded.schema.clone()),
                None => self.refreshing.lock().await,
            },
        };
        if let Some(schema) = self.fresh() {
            return Ok(schema);
        }
        let previous = self.current();
        match self.reload(previous.as_deref()).await {
            Ok(loaded) => {
                let schema = loaded.schema.clone();
                *self
                    .loaded
                    .write()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Arc::new(loaded));
                Ok(schema)
            }
            Err(error) => {
                match previous.filter(|previous| previous.checked.elapsed() < STALE_AT_MOST) {
                    Some(previous) => {
                        tracing::warn!(%error, "panel tables: refresh failed; using the loaded ones");
                        Ok(previous.schema.clone())
                    }
                    None => Err(error),
                }
            }
        }
    }

    /// Asks the catalog where each table is and loads the ones that moved.
    async fn reload(&self, previous: Option<&Loaded>) -> Result<Loaded> {
        let catalog = self.lake.catalog();
        let locations = catalog
            .metadata_locations(&NamespaceIdent::new(NAMESPACE.to_owned()))
            .await?;
        let loads = PanelTable::ALL.iter().map(|&table| {
            let kept = previous.and_then(|previous| previous.tables.get(table.name()));
            let location = locations.get(table.name()).cloned();
            async move {
                let Some(location) = location else {
                    return Err(LakehouseError::Iceberg(iceberg::Error::new(
                        iceberg::ErrorKind::TableNotFound,
                        format!("no such table: {}", table.ident()),
                    )));
                };
                if let Some((kept_location, provider)) = kept
                    && *kept_location == location
                {
                    return Ok((table.name(), (location, provider.clone())));
                }
                let loaded = catalog.load_table_at(&table.ident(), &location).await?;
                metrics::counter!(TABLE_LOADS_METRIC, "table" => table.name()).increment(1);
                record_health(table, &loaded).await;
                let provider: Arc<dyn TableProvider> =
                    Arc::new(IcebergStaticTableProvider::try_new_from_table(loaded).await?);
                Ok((table.name(), (location, provider)))
            }
        });
        let tables: HashMap<_, _> = try_join_all(loads).await?.into_iter().collect();
        let schema = Arc::new(MemorySchemaProvider::new());
        for (name, (_, provider)) in &tables {
            schema.register_table((*name).to_owned(), provider.clone())?;
        }
        Ok(Loaded {
            checked: Instant::now(),
            tables,
            schema,
        })
    }

    /// A session for one query: its own memory pool, the JSON functions and
    /// the `panel` schema.
    pub async fn session(&self) -> Result<SessionContext> {
        self.session_over(self.tables().await?)
    }

    /// [`Self::session`] over `tables` as the `panel` schema.
    fn session_over(&self, tables: Arc<dyn SchemaProvider>) -> Result<SessionContext> {
        let mut config = SessionConfig::new()
            .with_target_partitions(self.limits.target_partitions.max(1))
            .with_information_schema(false);
        // DataFusion 54's leaf-expression pushdown (moving `json_get_*` calls
        // below joins as `__datafusion_extracted_N` columns) breaks plans with
        // joins: "optimize_projections failed … No field named e.path". Off.
        config
            .options_mut()
            .optimizer
            .enable_leaf_expression_pushdown = false;
        let runtime = RuntimeEnvBuilder::new()
            .with_memory_limit(self.limits.memory_bytes, 1.0)
            .build_arc()?;
        let state = SessionStateBuilder::new()
            .with_config(config)
            .with_runtime_env(runtime)
            .with_default_features()
            // The cohort filters' `IN (SELECT …)` where DataFusion 54 can't run it.
            .with_analyzer_rule(Arc::new(InSubqueryMarks))
            .with_optimizer_rule(Arc::new(LikeEscapeToBackslash))
            .build();
        let mut ctx = SessionContext::new_with_state(state);
        datafusion_functions_json::register_all(&mut ctx)?;
        let default_catalog = ctx
            .copied_config()
            .options()
            .catalog
            .default_catalog
            .clone();
        let catalog = ctx
            .catalog(&default_catalog)
            .ok_or_else(|| LakehouseError::Rows(format!("no default catalog {default_catalog}")))?;
        catalog.register_schema(NAMESPACE, tables)?;
        Ok(ctx)
    }

    /// Plans and runs one read-only statement, within the limits.
    pub async fn query(&self, sql: &str) -> Result<QueryResult> {
        let waiting = Instant::now();
        let _permit = self
            .running
            .acquire()
            .await
            .map_err(|_| LakehouseError::Timeout)?;
        metrics::histogram!(QUERY_WAIT_METRIC).record(waiting.elapsed().as_secs_f64());
        let _running = Running::start();
        let ctx = self.session().await?;
        self.run(&ctx, sql).await
    }

    /// One statement over `tables` instead of the loaded tables (tests: the
    /// fixture in memory).
    #[cfg(test)]
    pub(crate) async fn query_over(
        &self,
        tables: Arc<dyn SchemaProvider>,
        sql: &str,
    ) -> Result<QueryResult> {
        let ctx = self.session_over(tables)?;
        self.run(&ctx, sql).await
    }

    /// Plans and runs `sql` in `ctx`: read-only, within the timeout.
    async fn run(&self, ctx: &SessionContext, sql: &str) -> Result<QueryResult> {
        let options = SQLOptions::new()
            .with_allow_ddl(false)
            .with_allow_dml(false)
            .with_allow_statements(false);
        let run = async {
            let frame = ctx.sql_with_options(sql, options).await?;
            let columns = frame
                .schema()
                .fields()
                .iter()
                .map(|field| field.name().clone())
                .collect();
            let batches = frame.collect().await?;
            Ok::<_, LakehouseError>(QueryResult { columns, batches })
        };
        tokio::time::timeout(self.limits.timeout, run)
            .await
            .map_err(|_| LakehouseError::Timeout)?
    }
}

/// [`QUERIES_RUNNING_METRIC`] up while it lives.
struct Running;

impl Running {
    fn start() -> Self {
        metrics::gauge!(QUERIES_RUNNING_METRIC).increment(1.0);
        Self
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        metrics::gauge!(QUERIES_RUNNING_METRIC).decrement(1.0);
    }
}

/// The table's health gauges, from its current snapshot: the summary's
/// totals and the manifest list (read through the metadata cache, where the
/// first scan finds it).
#[allow(clippy::cast_precision_loss)] // counts far below 2^52
async fn record_health(table: PanelTable, loaded: &Table) {
    let metadata = loaded.metadata();
    let name = table.name();
    metrics::gauge!(TABLE_SNAPSHOTS_METRIC, "table" => name).set(metadata.snapshots().len() as f64);
    let Some(snapshot) = metadata.current_snapshot() else {
        return;
    };
    let total = |key: &str| {
        snapshot
            .summary()
            .additional_properties
            .get(key)
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or_default() as f64
    };
    metrics::gauge!(TABLE_DATA_FILES_METRIC, "table" => name).set(total("total-data-files"));
    metrics::gauge!(TABLE_BYTES_METRIC, "table" => name).set(total("total-files-size"));
    match loaded.manifest_list_reader(snapshot).load().await {
        Ok(list) => {
            metrics::gauge!(TABLE_MANIFESTS_METRIC, "table" => name)
                .set(list.entries().len() as f64);
        }
        Err(error) => tracing::debug!(%error, table = name, "panel tables: no manifest count"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LakehouseConfig;

    /// An engine whose catalog can't be reached: a refresh fails at once.
    fn unreachable() -> QueryEngine {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(200))
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .expect("a lazy pool");
        let lake = Lakehouse::new(
            pool,
            &LakehouseConfig {
                catalog_name: "unreachable".into(),
                warehouse: "file:/nowhere".into(),
                storage: HashMap::new(),
            },
        )
        .expect("a store");
        QueryEngine::new(&lake, QueryLimits::default())
    }

    /// Sets the loaded tables as checked `ago`.
    fn loaded_ago(engine: &QueryEngine, ago: Duration) {
        let checked = Instant::now()
            .checked_sub(ago)
            .expect("the clock goes back that far");
        *engine
            .loaded
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Arc::new(Loaded {
            checked,
            tables: HashMap::new(),
            schema: Arc::new(MemorySchemaProvider::new()),
        }));
    }

    #[tokio::test]
    async fn old_tables_wait_for_the_refresh_another_query_runs() {
        let engine = unreachable();
        loaded_ago(&engine, Duration::from_mins(2));
        let refreshing = engine.refreshing.lock().await;
        let waited = tokio::time::timeout(Duration::from_millis(100), engine.tables()).await;
        assert!(
            waited.is_err(),
            "answered from tables checked two minutes ago"
        );
        drop(refreshing);
        // Its own refresh fails: an error, not the old tables.
        assert!(engine.tables().await.is_err());
    }

    #[tokio::test]
    async fn recent_tables_serve_while_another_query_refreshes_or_after_it_failed() {
        let engine = unreachable();
        loaded_ago(&engine, Duration::from_secs(10));
        let refreshing = engine.refreshing.lock().await;
        let answered = tokio::time::timeout(Duration::from_millis(100), engine.tables()).await;
        assert!(answered.is_ok_and(|tables| tables.is_ok()));
        drop(refreshing);
        assert!(engine.tables().await.is_ok());
    }
}
