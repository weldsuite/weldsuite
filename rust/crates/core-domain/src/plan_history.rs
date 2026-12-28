//! How far back a plan shows a workspace's history (`limits.historyDays` in
//! the plan row, ADR BILL-017): the audit log, workflow runs, chat messages
//! and the saved versions of documents.
//!
//! - **Nothing is deleted.** A list or a search leaves out what is older than
//!   the plan shows, so a larger plan brings it back at once.
//! - **Lists only.** What has its own address (a run, a version, a message a
//!   link points at) still opens, and pinned messages, comments on a record
//!   and workflow runs that are still waiting stay listed.
//! - **Unstated is unlimited** on a paid plan and takes Free's value on an
//!   unpaid one, like every limit. A plan for private people shows what its
//!   own row says.
//! - **Failure.** A plan that can't be read shows everything, and it is
//!   logged.
//!
//! A workspace's limits are kept for a minute: chat reads them on every page.

use std::collections::BTreeMap;
use std::convert::Infallible;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use axum::extract::FromRequestParts;
use http::request::Parts;
use sea_orm::ColumnTrait;
use sea_orm::sea_query::Expr;
use time::PrimitiveDateTime;
use weldsuite_db::{MasterDb, PgPool, Tenant, utc_now};

use crate::plan_catalogue::load_own_allowances;

/// A history a plan may shorten: a key of `PLAN_HISTORIES` in
/// `@weldsuite/app-api-client/schemas/plan-limits`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum History {
    AuditLog,
    /// Workflow runs and the errors they logged.
    WorkflowRuns,
    Chat,
    /// Saved versions of docs, sheets, slides and boards.
    Versions,
}

impl History {
    pub const ALL: [Self; 4] = [
        Self::AuditLog,
        Self::WorkflowRuns,
        Self::Chat,
        Self::Versions,
    ];

    /// The history's key in `rust/catalogs/plan-limits.json`.
    pub const fn key(self) -> &'static str {
        match self {
            Self::AuditLog => "audit_log",
            Self::WorkflowRuns => "workflow_runs",
            Self::Chat => "chat",
            Self::Versions => "versions",
        }
    }
}

type Days = Arc<BTreeMap<String, i64>>;

static LOADED: LazyLock<moka::sync::Cache<String, Days>> = LazyLock::new(|| {
    moka::sync::Cache::builder()
        .max_capacity(10_000)
        .time_to_live(Duration::from_mins(1))
        .build()
});

/// The days of history the caller's plan shows. As an extractor it reads the
/// databases the tenant layer put on the request; without them everything
/// shows.
#[derive(Debug, Clone, Default)]
pub struct PlanHistory {
    days: Days,
}

impl PlanHistory {
    /// The limits of a workspace (`workspaces.id`).
    pub async fn load(master: &PgPool, workspace_id: &str) -> Self {
        if let Some(days) = LOADED.get(workspace_id) {
            return Self { days };
        }
        match load_own_allowances(master, workspace_id).await {
            Ok((_, allowances)) => {
                let days = Arc::new(allowances.history_days);
                LOADED.insert(workspace_id.to_owned(), Arc::clone(&days));
                Self { days }
            }
            Err(error) => {
                tracing::warn!(%error, workspace = workspace_id, "[plan-history] not read; all of it shows");
                Self::default()
            }
        }
    }

    /// The oldest moment `history` shows; `None` shows all of it.
    pub fn since(&self, history: History) -> Option<PrimitiveDateTime> {
        let days = *self.days.get(history.key())?;
        utc_now().checked_sub(time::Duration::seconds(days.saturating_mul(86_400)))
    }

    /// The condition that keeps `at` within what `history` shows; `None`
    /// when all of it does.
    pub fn shown(&self, history: History, at: impl ColumnTrait) -> Option<Expr> {
        self.since(history).map(|since| at.gte(since))
    }
}

impl<S: Send + Sync> FromRequestParts<S> for PlanHistory {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let master = parts.extensions.get::<MasterDb>().cloned();
        let tenant = parts.extensions.get::<Tenant>();
        let workspace_id = tenant.map(|tenant| tenant.workspace_id.clone());
        Ok(match (master, workspace_id) {
            (Some(master), Some(workspace_id)) => Self::load(&master.0, &workspace_id).await,
            _ => Self::default(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan_catalogue::history_keys;

    #[test]
    fn every_history_is_in_the_catalogue() {
        let keys: Vec<&str> = History::ALL.map(History::key).to_vec();
        assert_eq!(history_keys(), keys);
    }

    #[test]
    fn a_limit_shows_its_days_and_no_limit_all() {
        let history = PlanHistory {
            days: Arc::new(BTreeMap::from([
                ("audit_log".to_owned(), 7),
                ("versions".to_owned(), i64::MAX),
            ])),
        };
        let since = history.since(History::AuditLog).expect("limited");
        let age = utc_now() - since;
        assert_eq!(age.whole_days(), 7);
        assert_eq!(history.since(History::Chat), None);
        // Further back than time goes is everything.
        assert_eq!(history.since(History::Versions), None);
        assert_eq!(PlanHistory::default().since(History::AuditLog), None);
    }
}
