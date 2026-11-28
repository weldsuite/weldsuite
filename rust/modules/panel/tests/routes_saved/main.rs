//! WeldPanel's saved objects through the panel routers: dashboards (with
//! their tiles, layout and templates), cohorts, annotations, comments, group
//! types, path rules and metric trees. For each: the permission every route
//! checks, panel-api's validation, the answers, who may change what, and the
//! entity events.
//!
//! The refusals and the validation run without a database; the rest on the
//! real tenant and master schemas when `WELDSUITE_TEST_TENANT_URL` and
//! `WELDSUITE_TEST_MASTER_URL` are set, and returns early otherwise.

#![allow(
    clippy::too_many_lines,
    clippy::assert_is_empty,
    reason = "each test is a scenario read top to bottom; `assert!(…is_empty())` reads as the rule"
)]

#[path = "../common/mod.rs"]
mod common;

mod annotations;
mod cohorts;
mod comments;
mod dashboards;
mod group_types;
mod metric_trees;
mod path_rules;
mod support;
