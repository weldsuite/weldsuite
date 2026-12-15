//! The compiler's SQL corpus (`packages/domains/panel/src/query/__corpus__/
//! sql-corpus.json`, written by the TypeScript compiler tests and panel-api's
//! routes): every statement is planned and run through the DataFusion
//! session over the seeded fixture, and its columns compared. The test fails
//! listing every statement that doesn't run, with the error. Without the file
//! it is skipped with a message (`PANEL_SQL_CORPUS` points elsewhere).
//!
//! Every statement runs, the cohort filters (`<person> IN (SELECT …)`)
//! included: `in_subquery.rs` covers the two shapes DataFusion 54 can't
//! plan on its own.

use std::path::PathBuf;

use serde_json::Value;

use super::fixture::test_lake;

pub(super) fn corpus_path() -> PathBuf {
    std::env::var_os("PANEL_SQL_CORPUS").map_or_else(
        || {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../../packages/domains/panel/src/query/__corpus__/sql-corpus.json")
        },
        PathBuf::from,
    )
}

/// One statement of the corpus.
pub(super) struct Statement {
    pub(super) label: String,
    pub(super) sql: String,
    pub(super) columns: Vec<String>,
}

pub(super) fn statements(corpus: &Value) -> Vec<Statement> {
    let mut out = Vec::new();
    for entry in corpus["entries"].as_array().into_iter().flatten() {
        let id = entry["id"].as_str().unwrap_or("?");
        let source = entry["source"].as_str().unwrap_or("?");
        for statement in entry["statements"].as_array().into_iter().flatten() {
            out.push(Statement {
                label: format!(
                    "{source}:{id}/{}",
                    statement["name"].as_str().unwrap_or("?")
                ),
                sql: statement["sql"].as_str().unwrap_or_default().to_owned(),
                columns: statement["columns"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|column| column.as_str().map(str::to_owned))
                    .collect(),
            });
        }
    }
    out
}

#[tokio::test]
async fn every_corpus_statement_runs_on_datafusion() {
    let path = corpus_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        eprintln!(
            "skipped: no SQL corpus at {} (the TypeScript compiler tests write it)",
            path.display()
        );
        return;
    };
    let corpus: Value = serde_json::from_str(&text).expect("the corpus is JSON");
    assert_eq!(corpus["version"], 1, "corpus version");
    let mut statements = statements(&corpus);
    assert!(!statements.is_empty(), "the corpus has no statements");
    // `PANEL_SQL_CORPUS_FILTER=funnel` runs only the statements whose label has it.
    if let Ok(filter) = std::env::var("PANEL_SQL_CORPUS_FILTER") {
        statements.retain(|statement| statement.label.contains(&filter));
    }

    let lake = test_lake!();
    lake.seed().await;
    // The tables don't change: load their metadata once.
    let engine = crate::QueryEngine::new(
        &lake.lake,
        crate::QueryLimits {
            metadata_ttl: std::time::Duration::from_secs(3600),
            ..crate::QueryLimits::default()
        },
    );
    let mut failures = Vec::new();
    let mut column_mismatches = Vec::new();
    let mut with_rows = 0_usize;
    for statement in &statements {
        match engine.query(&statement.sql).await {
            Ok(result) => {
                if result.batches.iter().any(|batch| batch.num_rows() > 0) {
                    with_rows += 1;
                }
                if !statement.columns.is_empty() && result.columns != statement.columns {
                    column_mismatches.push(format!(
                        "{}: columns {:?}, want {:?}",
                        statement.label, result.columns, statement.columns
                    ));
                }
            }
            Err(error) => failures.push(format!(
                "{}: {}\n    {}",
                statement.label,
                error
                    .to_string()
                    .lines()
                    .take(6)
                    .collect::<Vec<_>>()
                    .join(" / "),
                statement.sql
            )),
        }
    }
    eprintln!(
        "corpus: {} statements, {} ran ({} returned rows), {} failed, {} column mismatches",
        statements.len(),
        statements.len() - failures.len(),
        with_rows,
        failures.len(),
        column_mismatches.len()
    );
    for line in &column_mismatches {
        eprintln!("  {line}");
    }
    assert!(
        failures.is_empty() && column_mismatches.is_empty(),
        "{} of {} statements failed, {} column mismatches:\n{}\n{}",
        failures.len(),
        statements.len(),
        column_mismatches.len(),
        failures.join("\n"),
        column_mismatches.join("\n")
    );
}
