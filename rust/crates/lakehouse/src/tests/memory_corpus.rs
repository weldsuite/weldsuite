//! The web report's statements of the compiler's SQL corpus over the
//! fixture in memory: planned and run in the engine's own session (its
//! rules, the JSON functions, read-only SQL), the six tables registered as
//! `MemTable`s with the tables' Arrow schemas. No catalog and no Iceberg, so
//! it needs no Postgres and runs everywhere; `corpus.rs` runs every
//! statement over the Iceberg tables. `PANEL_SQL_CORPUS_FILTER` picks other
//! statements by label (empty: all of them).

use std::collections::HashMap;
use std::sync::Arc;

use datafusion::catalog::{MemorySchemaProvider, SchemaProvider};
use datafusion::datasource::MemTable;
use iceberg::arrow::schema_to_arrow_schema;
use serde_json::{Value, json};
use weldsuite_panel_domain::query::PanelQueryContext;
use weldsuite_panel_domain::query::person_usage::{person_usage_queries, person_usage_range};
use weldsuite_panel_domain::query::time::bucket_label;
use weldsuite_panel_domain::schemas::Interval;

use super::corpus::{corpus_path, statements};
use super::fixture::fixture;
use crate::{Lakehouse, LakehouseConfig, QueryEngine, QueryLimits, rows_to_batch};

/// An engine whose catalog is never asked (its pool connects on first use).
fn engine() -> QueryEngine {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .expect("a lazy pool");
    let lake = Lakehouse::new(
        pool,
        &LakehouseConfig {
            catalog_name: "memory".into(),
            warehouse: "file:/nowhere".into(),
            storage: HashMap::new(),
        },
    )
    .expect("a store");
    // MemTable plans sort in one partition; DataFusion's sorts reserve
    // memory up front, which the funnels' many sorts run out of in the
    // default pool even over the fixture.
    QueryEngine::new(
        &lake,
        QueryLimits {
            memory_bytes: 2 * 1024 * 1024 * 1024,
            ..QueryLimits::default()
        },
    )
}

fn tables() -> Arc<dyn SchemaProvider> {
    let schema = MemorySchemaProvider::new();
    for (table, rows) in fixture() {
        let arrow = Arc::new(
            schema_to_arrow_schema(&table.schema().expect("the table's schema"))
                .expect("its Arrow schema"),
        );
        let batch = rows_to_batch(&arrow, &rows).expect("the fixture's rows");
        let memory = MemTable::try_new(arrow, vec![vec![batch]]).expect("a memory table");
        schema
            .register_table(table.name().to_owned(), Arc::new(memory))
            .expect("registered");
    }
    Arc::new(schema)
}

#[tokio::test]
async fn the_web_statements_of_the_corpus_run_over_the_fixture_in_memory() {
    let path = corpus_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        eprintln!("skipped: no SQL corpus at {}", path.display());
        return;
    };
    let corpus: Value = serde_json::from_str(&text).expect("the corpus is JSON");
    let mut statements = statements(&corpus);
    assert!(!statements.is_empty(), "the corpus has no statements");
    let filter = std::env::var("PANEL_SQL_CORPUS_FILTER").unwrap_or_else(|_| "/web.".to_owned());
    statements.retain(|statement| statement.label.contains(&filter));
    assert!(
        !statements.is_empty(),
        "no statement's label has {filter:?}"
    );
    let engine = engine();
    let tables = tables();
    let mut failures = Vec::new();
    for statement in &statements {
        match engine.query_over(tables.clone(), &statement.sql).await {
            Ok(result) => {
                if !statement.columns.is_empty() && result.columns != statement.columns {
                    failures.push(format!(
                        "{}: columns {:?}, want {:?}",
                        statement.label, result.columns, statement.columns
                    ));
                }
            }
            Err(error) => failures.push(format!(
                "{}: {}",
                statement.label,
                error
                    .to_string()
                    .lines()
                    .take(6)
                    .collect::<Vec<_>>()
                    .join(" / ")
            )),
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} statements failed in memory:\n{}",
        failures.len(),
        statements.len(),
        failures.join("\n")
    );
}

/// The web report's breakdowns in one statement give each panel the rows
/// its own statement gives: the same values and counts, a dimension that
/// leaves out rows without a value included.
#[tokio::test]
async fn the_combined_breakdowns_match_one_statement_per_panel() {
    let engine = engine();
    let tables = tables();
    let scope = "FROM panel.events_v1 e WHERE e.workspace_id = 'ws_1' AND e.project_id = 'pnp_1' \
                 AND e.name = '$pageview'";
    let exprs = [
        ("COALESCE(e.country, '(unknown)')", false),
        ("e.utm_source", true),
        ("COALESCE(e.browser, '(unknown)')", false),
        ("e.path", false),
    ];
    let columns: Vec<String> = exprs
        .iter()
        .enumerate()
        .map(|(i, (expr, _))| format!("{expr} AS d{i}"))
        .collect();
    let case = |pick: &dyn Fn(usize) -> String| {
        let arms: Vec<String> = (0..exprs.len())
            .map(|i| format!("WHEN GROUPING(d{i}) = 0 THEN {}", pick(i)))
            .collect();
        format!("CASE {} END", arms.join(" "))
    };
    let sets: Vec<String> = (0..exprs.len()).map(|i| format!("(d{i})")).collect();
    let combined = format!(
        "SELECT dimension, value, visitors, events FROM (SELECT dimension, value, visitors, events, \
         ROW_NUMBER() OVER (PARTITION BY dimension ORDER BY visitors DESC, events DESC) AS rn \
         FROM (SELECT {} AS dimension, {} AS value, COUNT(DISTINCT p) AS visitors, \
         COUNT(*) AS events FROM (SELECT {}, e.distinct_id AS p {scope}) d \
         GROUP BY GROUPING SETS ({})) g WHERE NOT (dimension IN (1) AND value IS NULL)) r \
         WHERE rn <= 50 ORDER BY dimension, rn",
        case(&|i| i.to_string()),
        case(&|i| format!("d{i}")),
        columns.join(", "),
        sets.join(", "),
    );
    let rows = engine
        .query_over(tables.clone(), &combined)
        .await
        .expect("the combined statement")
        .json_rows()
        .expect("rows");
    assert!(!rows.is_empty(), "the fixture has page views");
    for (i, (expr, not_null)) in exprs.iter().enumerate() {
        let filter = if *not_null {
            format!(" AND {expr} IS NOT NULL")
        } else {
            String::new()
        };
        let single = format!(
            "SELECT {expr} AS value, COUNT(DISTINCT e.distinct_id) AS visitors, COUNT(*) AS events \
             {scope}{filter} GROUP BY {expr} ORDER BY value"
        );
        let mut want: Vec<Value> = engine
            .query_over(tables.clone(), &single)
            .await
            .expect("one panel's statement")
            .json_rows()
            .expect("rows");
        let mut got: Vec<Value> = rows
            .iter()
            .filter(|row| row["dimension"] == i)
            .map(|row| {
                serde_json::json!({
                    "value": row["value"],
                    "visitors": row["visitors"],
                    "events": row["events"],
                })
            })
            .collect();
        let key = |row: &Value| row["value"].to_string();
        want.sort_by_key(key);
        got.sort_by_key(key);
        assert_eq!(got, want, "dimension {i}: {expr}");
    }
}

/// The WeldCRM person's usage statements count what one identified user did:
/// their anonymous events too, nobody else's, and not what the script sends
/// by itself, in days of the viewer's time zone.
#[tokio::test]
async fn a_persons_usage_counts_their_own_activity_per_day() {
    let engine = engine();
    let tables = tables();
    let ctx = PanelQueryContext {
        workspace_id: "ws_1".to_owned(),
        project_id: "pnp_1".to_owned(),
        retention_days: 365.0,
        has_identified_users: true,
        // 2026-11-04T12:00:00Z
        now: Some(1_793_793_600_000),
        ..PanelQueryContext::default()
    };
    // 14 hours east: events of 10:00 UTC fall on the next day.
    let range = person_usage_range(&ctx, "Pacific/Kiritimati").expect("a range");
    let mut answers = Vec::new();
    for query in person_usage_queries(&ctx, &range, "u-1").expect("the statements") {
        let rows = engine
            .query_over(tables.clone(), &query.sql)
            .await
            .unwrap_or_else(|error| panic!("{}: {error}", query.name))
            .json_rows()
            .expect("rows");
        answers.push(rows);
    }
    let days: Vec<(String, i64)> = answers[0]
        .iter()
        .map(|row| {
            (
                bucket_label(row.get("day"), Interval::Day),
                row["n"].as_i64().expect("a count"),
            )
        })
        .collect();
    let day = |day: &str| (day.to_owned(), 5);
    assert_eq!(
        days,
        [day("2026-11-02"), day("2026-11-03"), day("2026-11-04")]
    );
    assert_eq!(answers[1], [json!({ "n": 15, "sessions": 3 })]);
    assert_eq!(
        answers[2],
        [
            json!({ "name": "/", "n": 3 }),
            json!({ "name": "/pricing", "n": 3 })
        ]
    );
    assert_eq!(
        answers[3],
        [
            json!({ "name": "purchase", "n": 3 }),
            json!({ "name": "signup", "n": 3 })
        ]
    );
}
