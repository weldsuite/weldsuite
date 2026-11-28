//! `/api/panel/projects` and its secret keys through the panel router: the
//! permission each route checks, panel-api's validation, the answers, the
//! entity events, and what the collector reads (the master registry rows
//! and the cache records `panel:project:<token>` and `panel:key:<hash>`).
//!
//! The refusals run without a database; the rest on the real tenant and
//! master schemas when `WELDSUITE_TEST_TENANT_URL` and
//! `WELDSUITE_TEST_MASTER_URL` are set, and returns early otherwise.

#![allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    clippy::assert_is_empty,
    reason = "test assertions read the registry in SQL; each test is a scenario read top to bottom; `assert!(…is_empty())` reads as the rule"
)]

#[path = "../common/mod.rs"]
mod common;

mod keys;
mod projects;
