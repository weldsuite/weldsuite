//! WeldPanel's analytics routes through the panel router: `/api/panel/query`,
//! `/api/panel/lexicon`, `/api/panel/insights/explain` and
//! `/api/panel/metric-tree-values`. The permission each route checks,
//! panel-api's validation, what answers without the engine or the project
//! state, the answers from canned engine rows, the result cache, and that
//! every statement is scoped to the caller's workspace and project.
//!
//! The refusals run without a database; the rest on the real tenant and
//! master schemas when `WELDSUITE_TEST_TENANT_URL` and
//! `WELDSUITE_TEST_MASTER_URL` are set, and returns early otherwise.

// Each test is a scenario, read top to bottom.
#![allow(clippy::too_many_lines)]

#[path = "../common/mod.rs"]
mod common;

mod explain;
mod lexicon;
mod metric_tree_values;
mod query;

use serde_json::{Value, json};

use crate::common::{FakeEngine, TestApp};

/// A one-series trends spec over the last seven days.
pub(crate) fn trends(project_id: &str, event: &str) -> Value {
    json!({
        "kind": "trends",
        "projectId": project_id,
        "dateRange": { "preset": "7d" },
        "series": [{ "event": event }],
    })
}

/// Answers the trends statements: a total of `total` for every series.
pub(crate) fn answer_trends(engine: &FakeEngine, total: u64) {
    engine.answer_with(move |query| {
        Ok(match query.name.as_str() {
            "trends.totals" => vec![json!({ "s0_v": total, "s0_u": total })],
            _ => Vec::new(),
        })
    });
}

/// Every statement the engine was sent names the app's workspace and
/// `project_id`, and no other.
#[track_caller]
pub(crate) fn assert_scoped(app: &TestApp, project_id: &str) {
    let queries = app.engine.queries();
    assert!(!queries.is_empty(), "no statement was run");
    for query in queries {
        assert!(
            query
                .sql
                .contains(&format!("workspace_id = '{}'", app.workspace_id)),
            "{}: not scoped to the workspace: {}",
            query.name,
            query.sql
        );
        assert!(
            query.sql.contains(&format!("project_id = '{project_id}'")),
            "{}: not scoped to the project: {}",
            query.name,
            query.sql
        );
    }
}
