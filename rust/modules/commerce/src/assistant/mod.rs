//! `/api/commerce-assistant`: WeldCommerce "AI first". What needs a person now
//! (Today), the questions behind it, what a fixed rule did without asking,
//! and what the assistant may do.
//!
//! Everything here is computed from the orders and the catalogue when it is asked; only
//! settings, answers and what was done are stored
//! (`weldsuite_core_domain::app_assistant`). A model never decides: it reads
//! someone's own words or a document and answers with a proposal, and every
//! number comes from the database.

use std::sync::Arc;

use axum::Router;
use weldsuite_core_domain::app_assistant::{Limit, Shape, Task};
use weldsuite_db::PgPool;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::CommerceState;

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

/// What WeldCommerce's assistant can be told.
pub(crate) static SHAPE: Shape = Shape {
    app: "weldcommerce",
    tasks: &[
        // Send a customer whose payment failed one new link to pay.
        Task {
            key: "paymentLinks",
            auto: true,
        },
        // Let an order of a company that always paid on time through its approval,
        // up to `overLimit` percent above its threshold.
        Task {
            key: "goodCustomers",
            auto: false,
        },
        // Answer shoppers in the online store, from the shop's own products.
        Task {
            key: "shopAssistant",
            auto: false,
        },
    ],
    limits: &[
        // Percent.
        Limit {
            key: "overLimit",
            default: 10.0,
            max: 50.0,
        },
    ],
    areas: &["orders", "products", "shop"],
    fallback_days: 1,
};

pub(crate) fn routes<Q>(_gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
}
