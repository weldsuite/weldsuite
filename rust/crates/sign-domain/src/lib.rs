//! WeldSign's rules that more than its module needs. Module crates never
//! depend on each other, so what the public API, MCP and WeldAgent read of
//! WeldSign lives here.
//!
//! - [`analytics`]: the metrics of WeldSign's Analytics overview (ADR
//!   EVT-023, `weldsuite-documentation/plans/app-analytics.md`, phase 6).

pub mod analytics;
