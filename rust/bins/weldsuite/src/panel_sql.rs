//! WeldPanel's analytics engine in the serve role (ADR EVT-019): the
//! compiler's SQL run by DataFusion over the install's Iceberg tables
//! (`weldsuite-lakehouse`), in the panel bucket from the panel store
//! config (`S3_BUCKET_PANEL`, `panel_store.rs`) with the catalog on the
//! master database. Rows come back as Basin SQL answers them on Global
//! (`weldsuite_lakehouse::json_rows`), so the report code reads them alike.
//!
//! An install without the panel store has no engine, and reports answer
//! 503 as panel-api does without its Basin settings.
//!
//! Limits come from `PANEL_QUERY_*` (`crate::panel_store`); one report sends
//! at most one statement fewer than the pod runs at once, so another
//! report always finds a slot. Each statement is timed into
//! `weldsuite_panel_statement_duration_seconds{statement,outcome}` (its
//! name, like `web.summary`; never its SQL), and one slower than
//! [`SLOW_STATEMENT`] is logged with its name, time and rows.

use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;
use weldsuite_db::PgPool;
use weldsuite_lakehouse::{Lakehouse, LakehouseError, QueryEngine, QueryLimits};
use weldsuite_panel::AnalyticsSql;
use weldsuite_panel::engine::{EngineError, PanelSqlQuery, PanelSqlResult};
use weldsuite_ports::BoxFuture;

use crate::panel_store::PanelStoreConfig;

/// Seconds a report's statement took, waiting for a slot included.
pub(crate) const STATEMENT_DURATION: &str = "weldsuite_panel_statement_duration_seconds";

/// A statement this slow is logged.
const SLOW_STATEMENT: Duration = Duration::from_secs(2);

/// The statement's name as a metric label: the compiler's names (`web.summary`,
/// `funnel.steps`, `explain.d3`) are few; anything else is `other`.
fn statement_label(name: &str) -> &str {
    let known = !name.is_empty()
        && name.len() <= 48
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'));
    if known { name } else { "other" }
}

/// DataFusion over the panel store.
pub(crate) struct LakehouseSql {
    lake: Lakehouse,
    engine: QueryEngine,
    /// The tables exist (made on the first query of a new install, as the
    /// writer and the maintenance job make them).
    tables: OnceCell<()>,
}

impl LakehouseSql {
    pub(crate) fn new(lake: Lakehouse, limits: QueryLimits) -> Self {
        Self {
            engine: QueryEngine::new(&lake, limits),
            lake,
            tables: OnceCell::new(),
        }
    }

    async fn rows(&self, sql: &str) -> Result<PanelSqlResult, LakehouseError> {
        self.tables
            .get_or_try_init(|| self.lake.ensure_tables())
            .await?;
        let result = self.engine.query(sql).await?;
        Ok(PanelSqlResult {
            rows: result.json_rows()?,
            // DataFusion reports no scanned bytes per query.
            bytes_scanned: None,
        })
    }
}

impl AnalyticsSql for LakehouseSql {
    fn execute(&self, query: PanelSqlQuery) -> BoxFuture<'_, Result<PanelSqlResult, EngineError>> {
        Box::pin(async move {
            let started = Instant::now();
            let result = self.rows(&query.sql).await;
            let elapsed = started.elapsed();
            let outcome = match &result {
                Ok(_) => "ok",
                Err(LakehouseError::Timeout) => "timeout",
                Err(_) => "error",
            };
            let statement = statement_label(&query.name).to_owned();
            metrics::histogram!(STATEMENT_DURATION, "statement" => statement, "outcome" => outcome)
                .record(elapsed.as_secs_f64());
            if elapsed >= SLOW_STATEMENT {
                tracing::warn!(
                    name = %query.name,
                    elapsed_ms = u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX),
                    rows = result.as_ref().map_or(0, |rows| rows.rows.len()),
                    outcome,
                    "panel: slow statement"
                );
            }
            result.map_err(|error| {
                tracing::warn!(name = %query.name, %error, "panel: a statement failed");
                Box::new(error) as EngineError
            })
        })
    }

    fn parallelism(&self) -> usize {
        self.engine.limits().concurrent.saturating_sub(1).max(1)
    }
}

/// The serve role's engine: on the panel store when the install has one.
/// Must be called inside the runtime.
pub(crate) fn engine(
    config: Option<&PanelStoreConfig>,
    master: &PgPool,
) -> Result<Option<Arc<dyn AnalyticsSql>>, LakehouseError> {
    let Some(config) = config else {
        tracing::info!("S3_BUCKET_PANEL is not set: WeldPanel reports answer 503");
        return Ok(None);
    };
    let lake = config.lakehouse(master.clone())?;
    Ok(Some(
        Arc::new(LakehouseSql::new(lake, config.query.clone())) as Arc<dyn AnalyticsSql>,
    ))
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use weldsuite_lakehouse::PanelTable;

    use super::*;
    use crate::panel_test_support::{ScratchPanel, event};

    /// Rows read through the engine are Basin's JSON: numbers, text, ISO
    /// timestamps and nulls as the report code expects them.
    #[tokio::test]
    async fn answers_rows_as_basin_sql_does() {
        let Some(scratch) = ScratchPanel::new().await else {
            return;
        };
        let rows = [
            event(
                "ws_1",
                "pnp_1",
                "e-1",
                "a-1",
                "s-1",
                "2026-11-14T10:00:00.000Z",
            ),
            event(
                "ws_1",
                "pnp_1",
                "e-2",
                "a-1",
                "s-1",
                "2026-11-14T10:05:00.000Z",
            ),
        ];
        scratch
            .lake
            .append_rows(PanelTable::Events, &rows, None)
            .await
            .expect("an append");
        let sql = LakehouseSql::new(scratch.lake.clone(), QueryLimits::default());
        let result = sql
            .execute(PanelSqlQuery {
                name: "test".into(),
                sql: "SELECT e.session_id AS session_id, COUNT(*) AS n, MIN(e.ts) AS started, \
                      MAX(e.user_id) AS user_id FROM panel.events_v1 e \
                      WHERE e.workspace_id = 'ws_1' AND e.project_id = 'pnp_1' GROUP BY e.session_id"
                    .into(),
                columns: vec![
                    "session_id".into(),
                    "n".into(),
                    "started".into(),
                    "user_id".into(),
                ],
            })
            .await
            .expect("rows");
        assert_eq!(
            result.rows,
            [
                json!({ "session_id": "s-1", "n": 2, "started": "2026-11-14T10:00:00Z", "user_id": null })
            ]
        );
        assert_eq!(result.bytes_scanned, None);
        scratch.finish().await;
    }

    #[test]
    fn labels_statements_by_their_compiler_name_only() {
        assert_eq!(statement_label("web.summary"), "web.summary");
        assert_eq!(statement_label("explain.d3"), "explain.d3");
        assert_eq!(statement_label("export_events"), "export_events");
        assert_eq!(statement_label("SELECT 1"), "other");
        assert_eq!(statement_label(""), "other");
    }

    /// One report leaves a slot to the others; a pod with one slot still
    /// runs statements one by one.
    #[tokio::test]
    async fn a_report_takes_one_slot_fewer_than_the_pod_has() {
        // Nothing is sent: the pool connects on first use.
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .expect("a lazy pool");
        let lake = Lakehouse::new(
            pool,
            &weldsuite_lakehouse::LakehouseConfig {
                catalog_name: "test".into(),
                warehouse: "file:/nowhere".into(),
                storage: std::collections::HashMap::new(),
            },
        )
        .expect("a store");
        for (slots, share) in [(4, 3), (2, 1), (1, 1)] {
            let sql = LakehouseSql::new(
                lake.clone(),
                QueryLimits {
                    concurrent: slots,
                    ..QueryLimits::default()
                },
            );
            assert_eq!(sql.parallelism(), share, "{slots} slots");
        }
    }
}
