//! WeldBooks reports and US compliance: books-api's accounting reports,
//! dashboard, XAF export, fixed assets, form 1099 and payroll imports
//! (`apps/workers/books-api/src/routes/`), on the shared rules of
//! `weldsuite-books-domain` (the report ledger in `reports_basis`, posting,
//! payroll). The plan is `rust/modules/books/PORTING.md`.
//!
//! Paths, bodies, status codes, messages and entity events are the
//! TypeScript worker's; its tests run against this crate in the `books:
//! reports` conformance suite (`rust/conformance/suites.json`).

mod annual_reports;
mod cash;
mod dashboard;
mod exports;
mod fixed_assets;
mod forecast;
mod form_1099;
mod ordered;
mod payroll;
mod reports;
mod rows;
mod todo;

use std::sync::Arc;

/// The open deposits with the Chamber of Commerce of a workspace, read once
/// (`weldsuite cron digipoort-status`).
pub use annual_reports::{AnnualReportPoll, poll_open_annual_reports};
use axum::Router;
pub use fixed_assets::{
    EntityRun as DepreciationRun, last_completed_month_end, run_monthly_depreciation,
};
pub use weldsuite_books_domain::http::BooksState;
use weldsuite_legal_entities::{LegalEntityApp, LegalEntityContextOptions, legal_entity_context};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

/// The routers, by `/api` prefix (`app.route(prefix, routes)` in
/// books-api's `src/index.ts`).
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
        ("/accounting-reports", reports::router(state.clone(), gate)),
        (
            "/annual-reports",
            annual_reports::router(state.clone(), gate),
        ),
        (
            "/accounting-dashboard",
            dashboard::router(state.clone(), gate),
        ),
        ("/accounting-exports", exports::router(state.clone(), gate)),
        // Rust only (edition feature `books-assistant`): what the bank does next.
        (
            "/accounting-forecast",
            forecast::router(state.clone(), gate),
        ),
        // Rust only (edition feature `books-todo`): what needs processing.
        ("/accounting-todo", todo::router(state.clone(), gate)),
        ("/fixed-assets", fixed_assets::router(state.clone(), gate)),
        ("/form-1099", form_1099::router(state.clone(), gate)),
        ("/payroll", payroll::router(state.clone(), gate)),
    ]
    .into_iter()
    .map(|(prefix, router)| (prefix, router.layer(context.clone())))
    .collect()
}
