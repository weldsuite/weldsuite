//! The catalogue through the commerce router: `/api/products` (moved from
//! WeldStash; the "stash: products" conformance suite is its parity check,
//! these tests the smoke), its variants and marketplaces, `/api/categories`
//! and a product's categories.
//!
//! The permission refusals run without a database. The rest runs on the real
//! tenant schema when `WELDSUITE_TEST_TENANT_URL` is set (built by
//! `scripts/rust-test-db.ts`) and returns early otherwise.
#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]
// Each test is a scenario, read top to bottom.
#![allow(clippy::too_many_lines)]

mod categories;
mod harness;
mod marketplaces;
mod permissions;
mod products;
mod variants;
