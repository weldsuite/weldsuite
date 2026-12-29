//! WeldBooks banking (area 3 of `rust/modules/books/PORTING.md`): the
//! `/api/<object>` routes of books-api's banking groups
//! (`apps/workers/books-api/src/routes/bank-*`, `reconciliation-rules`), on
//! the shared rules of `weldsuite-books-domain` (bank accounts, matching,
//! the bank feeds).
//!
//! Paths, bodies, status codes, messages and entity events are the
//! TypeScript worker's; its tests run against this crate in the `books:
//! banking` conformance suite (`rust/conformance/suites.json`).

mod assistant;
#[cfg(test)]
mod assistant_tests;
mod bank_accounts;
mod bank_connections;
mod bank_deposits;
mod bank_line_links;
mod bank_links;
mod bank_processing;
mod bank_reconciliations;
mod bank_transactions;
mod common;
mod csv_format;
mod import;
mod parsers;
#[cfg(test)]
mod processing_tests;
mod receipt_idea;
mod reconciliation_rules;
mod rule_suggestions;

use std::sync::Arc;

use axum::Router;
pub use weldsuite_books_domain::http::BooksState;
use weldsuite_legal_entities::{LegalEntityApp, LegalEntityContextOptions, legal_entity_context};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

/// The routers, by `/api` prefix (`app.route(prefix, routes)` in
/// books-api's `src/index.ts`), to nest under `/api` behind the session,
/// tenant database, licence and flag layers.
pub fn routers<S, Q>(
    state: &BooksState,
    gate: &Arc<PermissionGate<Q>>,
) -> Vec<(&'static str, Router<S>)>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    // Which legal entity the request is about, and per-entity access
    // (books-api's `legalEntityContext({ app: 'weldbooks', scoped: true })`
    // on `/api/*`): outside every route's gates and record guards.
    let context = legal_entity_context(
        gate,
        LegalEntityContextOptions::new()
            .app(LegalEntityApp::Weldbooks)
            .scoped(),
    );
    vec![
        // Rust only (edition feature `books-assistant`): the lines to book as
        // questions with an answer ready, and what was booked without asking.
        (
            "/accounting-assistant",
            assistant::router(state.clone(), gate),
        ),
        ("/bank-accounts", bank_accounts::router(state.clone(), gate)),
        (
            "/bank-connections",
            bank_connections::router(state.clone(), gate),
        ),
        (
            "/bank-transactions",
            bank_transactions::router(state.clone(), gate),
        ),
        ("/bank-deposits", bank_deposits::router(state.clone(), gate)),
        (
            "/bank-reconciliations",
            bank_reconciliations::router(state.clone(), gate),
        ),
        (
            "/reconciliation-rules",
            reconciliation_rules::router(state.clone(), gate),
        ),
    ]
    .into_iter()
    .map(|(prefix, router)| (prefix, router.layer(context.clone())))
    .collect()
}
