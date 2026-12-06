//! WeldMerge security scanning: dependency (SCA), secret, code (SAST), IaC
//! and licence findings per repository, from scans of the default branch and
//! of pull requests that run in isolated scanner pods (ADRs MERGE-007 to
//! MERGE-010; plan `weldsuite-documentation/plans/weldmerge-security-scanning.md`).
//!
//! - [`scans`] starts scans ([`scans::enqueue`]) and serves them; [`job`]
//!   is `merge.scan`: fetch ([`source`]), scan in a pod
//!   ([`services::Scanner`]), validate, match against `merge-vulndb`
//!   ([`matching`]), persist ([`persist`]), report on the pull request
//!   ([`report`]).
//! - [`rematch`] is `merge.rematch` and the `merge_security` due-index sweep.
//! - [`triggers`] turns provider pushes and pull requests into scans.
//! - [`findings`], [`dependencies`], [`overview`], [`settings`] and
//!   [`pull_request`] are the routes; [`across`] links findings to the rest
//!   of WeldSuite (issues, WeldChat, AI).
//!
//! Every route here answers 404 while the `weldmerge-security` flag is off.

pub(crate) mod across;
pub(crate) mod across_tools;
pub(crate) mod across_triage;
pub(crate) mod analysis;
pub(crate) mod candidate;
pub(crate) mod dependencies;
pub(crate) mod dto;
pub(crate) mod findings;
pub(crate) mod job;
pub(crate) mod licence;
pub(crate) mod matching;
pub mod model;
pub(crate) mod overview;
pub(crate) mod persist;
pub(crate) mod pod;
pub(crate) mod policy;
pub(crate) mod pull_request;
pub(crate) mod rematch;
pub(crate) mod report;
pub(crate) mod sbom_store;
pub(crate) mod scans;
pub mod services;
pub(crate) mod settings;
pub(crate) mod source;
pub(crate) mod triggers;

use std::sync::Arc;

use axum::Router;
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use weldsuite_catalogs::flags::WELDMERGE_SECURITY;
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::JobRegistry;

use crate::MergeState;

pub use rematch::run_security_sweep;
pub use services::{
    DUE_KIND, ScanPoll, Scanner, ScannerError, ScannerSession, SecurityLimits, SecurityServices,
    SnapshotStats, Vulndb,
};

/// Whether the caller's workspace has the `weldmerge-security` flag on.
pub(crate) async fn flag_on(extensions: &http::Extensions) -> bool {
    match extensions.get::<weldsuite_pipeline::Flags>() {
        Some(flags) => flags.is_on(WELDMERGE_SECURITY).await,
        None => false,
    }
}

/// Without `weldmerge-security`, every security path is a 404, as if the
/// endpoints did not exist.
async fn require_security_flag(request: Request, next: Next) -> Response {
    if !flag_on(request.extensions()).await {
        return ApiError::not_found("Route", None).into_response();
    }
    next.run(request).await
}

/// The security routes, relative to `/api/merge`. Each part registers its
/// own paths with their permissions.
pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    overview::routes(gate)
        .merge(findings::routes(gate))
        .merge(scans::routes(gate))
        .merge(dependencies::routes(gate))
        .merge(settings::routes(gate))
        .merge(pull_request::routes(gate))
        .merge(across::routes(gate))
        .layer(axum::middleware::from_fn(require_security_flag))
}

/// Registers `merge.scan` and `merge.rematch` in the process's job registry
/// (the server, `consume` and whatever runs the Restate handlers).
pub fn register_jobs(registry: &JobRegistry, state: &MergeState) {
    job::register(registry, state);
    rematch::register(registry, state);
}
