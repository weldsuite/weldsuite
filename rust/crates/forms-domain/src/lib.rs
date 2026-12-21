//! WeldForms' rules that more than its module needs. Module crates never
//! depend on each other, so what the public API, MCP and WeldAgent read of
//! WeldForms lives here.
//!
//! - [`analytics`]: the metrics of WeldForms' Analytics overview (ADR
//!   EVT-023, `weldsuite-documentation/plans/app-analytics.md`, phase 6),
//!   with the rule for which forms' responses a member may read.

pub mod analytics;
