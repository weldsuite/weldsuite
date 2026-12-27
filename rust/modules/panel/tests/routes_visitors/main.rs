//! The visitor routes through the panel router: `/api/panel/people` (with
//! GDPR erasure), `/api/panel/crm-links` (their WeldCRM records),
//! `/api/panel/sessions` (one recording, its chunks, favourites and AI
//! summary) and `/api/panel/live`. Profiles and the live view come from
//! the fake project state, activity and chunk manifests from the fake
//! engine's canned rows, chunk bytes from the in-memory replays
//! bucket.
//!
//! Visitor data never goes on the entity bus (ADR EVT-005): the tests check
//! that erasing a person and (un)favouriting a recording publish nothing.
//!
//! The refusals run without a database; the rest on the real tenant and
//! master schemas when `WELDSUITE_TEST_TENANT_URL` and
//! `WELDSUITE_TEST_MASTER_URL` are set, and returns early otherwise.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures and assertions read and write rows in SQL"
)]
// Each test is a scenario, read top to bottom.
#![allow(clippy::too_many_lines)]

#[path = "../common/mod.rs"]
mod common;

mod canned;
mod crm_links;
mod live;
mod people;
mod sessions;
mod usage_signals;
