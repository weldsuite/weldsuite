//! Deliveries into a seeded mailbox, on the real schema.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

mod draft_answers;
mod follow_ups;
mod keyword_labels;
mod muted_threads;
mod support;
