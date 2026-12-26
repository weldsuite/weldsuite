//! WeldPanel's public collector over HTTP (panel-ingest's routes): token
//! lookup, consent and cookieless visitors, the wire limits, the per-IP
//! rate limits, the quota state, what is written to the events stream
//! (`panel.events.v1.<ws>`) and the recording chunk index
//! (`panel.replays.v1.<ws>`), the server-side ingest with secret keys, the
//! script bundles, and the CORS every route answers with (the public share
//! routes beside it included).
//!
//! The collector never opens a tenant database: projects and keys are put
//! in the cache as the project routes write them. The tests that read the
//! master registry, or create a project through the routes, run when
//! `WELDSUITE_TEST_TENANT_URL` and `WELDSUITE_TEST_MASTER_URL` are set and
//! return early otherwise.
//!
//! What the collector's project state publishes (`panel.ops.v1.<ws>`) is
//! the server binary's adapter (`panel_project::collector`), covered with
//! the applier in `consume/panel_state.rs`; here the calls it receives are
//! checked.

#![allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    clippy::assert_is_empty,
    reason = "test fixtures are written in SQL; each test is a scenario read top to bottom; `assert!(…is_empty())` reads as the rule"
)]

#[path = "../common/mod.rs"]
mod common;

mod bots;
mod config;
mod cors;
mod events;
mod harness;
mod recordings;
mod scripts;
mod server;
