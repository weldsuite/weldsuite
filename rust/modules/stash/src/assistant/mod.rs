//! `/api/stash-assistant`: WeldStash "AI first". What needs a person now
//! (Today), the questions behind it, what a fixed rule did without asking,
//! and what the assistant may do.
//!
//! Everything here is computed from the stock and the orders when it is asked; only
//! settings, answers and what was done are stored
//! (`weldsuite_core_domain::app_assistant`). A model never decides: it reads
//! someone's own words or a document and answers with a proposal, and every
//! number comes from the database.

mod ask;
mod buying;
mod counts;
mod data;
mod done;
mod packing;
mod questions;
mod receiving;
mod rounds;
mod settings;
mod stock;
mod today;
mod warehouse;
mod words;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use http::request::Parts;
use serde::de::DeserializeOwned;
use serde_json::Value;
use weldsuite_ai::{AiCall, Feature, Task as AiTask, Tier};
use weldsuite_core_domain::app_assistant::{Limit, Shape, Task};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_kit::validation::json_body;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};

use crate::{Caller, Refusal, StashState};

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

/// The app's code in the settings and the activity log.
pub(crate) const APP: &str = "weldstash";

/// What WeldStash's assistant can be told.
pub(crate) static SHAPE: Shape = Shape {
    app: APP,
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

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .merge(settings::routes(gate))
        .merge(done::routes(gate))
        .merge(today::routes(gate))
        .merge(questions::routes(gate))
        .merge(words::routes(gate))
        .merge(buying::routes(gate))
        .merge(stock::routes(gate))
        .merge(rounds::routes(gate))
        .merge(packing::routes(gate))
        .merge(warehouse::routes(gate))
        .merge(counts::routes(gate))
        .merge(receiving::routes(gate))
        .merge(ask::routes(gate))
}

/// Who is asking, with what they may see and the assistant's services.
pub(crate) struct Ctx {
    pub(crate) caller: Caller,
    pub(crate) services: Services,
    pub(crate) workspace_id: String,
    permissions: Permissions,
}

impl Ctx {
    pub(crate) fn can(&self, key: &str) -> bool {
        self.permissions.has_any(&[key])
    }

    /// The 403 for something the route's own permission does not cover.
    pub(crate) fn must(&self, key: &str) -> Result<(), Refusal> {
        if self.can(key) {
            return Ok(());
        }
        Err(ApiError::forbidden().into())
    }

    pub(crate) fn db(&self) -> &PgPool {
        &self.caller.db
    }

    /// An AI call for `task`, or the 503 of an install without AI.
    pub(crate) fn ai(&self, task: AiTask, op: &str) -> Result<(weldsuite_ai::Ai, AiCall), Refusal> {
        let Some(ai) = self.services.ai.clone() else {
            return Err(Refusal::from(
                weldsuite_ai::AiError::Unavailable.into_api_error(),
            ));
        };
        let call = AiCall::new(
            self.workspace_id.as_str(),
            Feature::Stash,
            task,
            Tier::Quality,
        )
        .user(self.caller.user_id.as_str())
        .tenant(self.caller.db.clone())
        .master(self.services.master.clone())
        .op(op);
        Ok((ai, call))
    }
}

/// Behind the same layers as [`Caller`].
impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let caller = Caller::from_request_parts(parts, state).await?;
        let permissions = parts.extensions.get::<Permissions>().cloned();
        let tenant = parts.extensions.get::<Tenant>();
        let (Some(permissions), Some(tenant)) = (permissions, tenant) else {
            return Err(ApiError::internal());
        };
        Ok(Self {
            workspace_id: tenant.workspace_id.clone(),
            services: parts
                .extensions
                .get::<Services>()
                .cloned()
                .unwrap_or_default(),
            caller,
            permissions,
        })
    }
}

/// `{ data }`, or the refusal (a failed statement is a 500 with `failed`).
pub(crate) fn answer(result: Result<Value, Refusal>, failed: &str) -> Response {
    match result {
        Ok(value) => Data(value).into_response(),
        Err(refusal) => refusal.respond(failed),
    }
}

/// A request body; `{}` when none was sent. Read the way the kit reads every
/// route's body: an untyped tree first (axum's limit caps the bytes), then
/// `T` from that tree.
pub(crate) fn body<T: DeserializeOwned>(bytes: &Bytes) -> Result<T, Refusal> {
    let bytes: &[u8] = if bytes.is_empty() { b"{}" } else { bytes };
    json_body(Some("application/json"), bytes)
        .ok()
        .and_then(|tree| serde_json::from_value(tree).ok())
        .ok_or_else(|| invalid("Invalid request body"))
}

/// A 400 with a message a person can act on. A free function, like
/// [`conflict`], so the message is listed for translation.
pub(crate) fn invalid(message: &str) -> Refusal {
    ApiError::bad_request(message).into()
}

/// A refusal of the app settings, the Done log or the ledger that the person
/// can fix with another try.
pub(crate) fn conflict(message: &str) -> Refusal {
    ApiError::conflict(message).into()
}
