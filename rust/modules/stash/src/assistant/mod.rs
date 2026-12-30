//! `/api/stash-assistant`: WeldStash "AI first". What needs a person now
//! (Today), the questions behind it, what a fixed rule did without asking,
//! and what the assistant may do.
//!
//! Everything here is computed from the stock and the orders when it is asked; only
//! settings, answers and what was done are stored
//! (`weldsuite_core_domain::app_assistant`). A model never decides: it reads
//! someone's own words or a document and answers with a proposal, and every
//! number comes from the database.

use std::sync::Arc;

use axum::Router;
use weldsuite_core_domain::app_assistant::{Limit, Shape, Task};
use weldsuite_db::PgPool;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::StashState;

/// What the assistant needs beyond the module's state, on its routes as an
/// `Extension`. Without it (or without `ai`) the parts that read someone's
/// own words answer 503; the rest works.
#[derive(Clone, Default)]
pub struct Services {
    pub ai: Option<weldsuite_ai::Ai>,
    /// The master database: the credit wallet AI calls are charged to.
    pub master: Option<PgPool>,
}

impl std::fmt::Debug for Services {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Services")
            .field("ai", &self.ai.is_some())
            .field("master", &self.master.is_some())
            .finish()
    }
}

/// What WeldStash's assistant can be told.
pub(crate) static SHAPE: Shape = Shape {
    app: "weldstash",
    tasks: &[
        // Book a count difference worth `countValue` or less.
        Task {
            key: "smallCounts",
            auto: true,
        },
        // Pick the stock that expires first.
        Task {
            key: "oldestFirst",
            auto: false,
        },
    ],
    limits: &[
        // In the workspace currency, per product and count.
        Limit {
            key: "countValue",
            default: 10.0,
            max: 1000.0,
        },
    ],
    areas: &["stock", "buying", "shipping"],
    fallback_days: 2,
};

pub(crate) fn routes<Q>(_gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
}
