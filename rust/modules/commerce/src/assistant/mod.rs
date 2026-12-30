//! `/api/commerce-assistant`: WeldCommerce "AI first". What needs a person now
//! (Today), the questions behind it, what a fixed rule did without asking,
//! and what the assistant may do.
//!
//! Everything here is computed from the orders and the catalogue when it is
//! asked; only settings, answers and what was done are stored
//! (`weldsuite_core_domain::app_assistant`). A model never decides: it reads
//! someone's own words or a document and answers with a proposal, and every
//! number comes from the database.

mod ask;
mod catalog;
mod done;
mod files;
mod money_basis;
mod new_products;
mod offers;
mod order_ideas;
mod orders;
mod products;
mod questions;
pub(crate) mod rules;
mod sales;
mod settings;
pub(crate) mod shopper;
mod store_ideas;
mod text;
mod today;
mod words;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use http::request::Parts;
use http::{HeaderMap, StatusCode};
use sea_orm::{DbErr, EntityTrait, QueryOrder, QuerySelect};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use weldsuite_ai::{AiCall, AiError, ChatRequest, Feature, Task as AiTask, Tier};
use weldsuite_core_domain::app_assistant::{Limit, Settings, Shape, Task};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::commerce_settings;

use crate::wire::invalid;
use crate::{Caller, CommerceState, Refusal};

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

impl<S: Send + Sync> FromRequestParts<S> for Services {
    type Rejection = std::convert::Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        _: &S,
    ) -> impl std::future::Future<Output = Result<Self, Self::Rejection>> + Send {
        std::future::ready(Ok(parts
            .extensions
            .get::<Self>()
            .cloned()
            .unwrap_or_default()))
    }
}

impl Services {
    /// Whether words and documents can be read.
    pub(crate) fn enabled(&self) -> bool {
        self.ai.as_ref().is_some_and(weldsuite_ai::Ai::enabled)
    }

    /// The AI of this server and the call a workspace pays for, after the
    /// credit check.
    ///
    /// # Errors
    /// 503 without AI, 402 without credits.
    pub(crate) async fn call(
        &self,
        workspace_id: &str,
        user_id: Option<&str>,
        tenant: &PgPool,
        task: AiTask,
        op: &str,
    ) -> Result<(&weldsuite_ai::Ai, AiCall), Refusal> {
        let ai = self
            .ai
            .as_ref()
            .filter(|ai| ai.enabled())
            .ok_or_else(|| Refusal::from(AiError::Unavailable.into_api_error()))?;
        let mut call = AiCall::new(workspace_id, Feature::Commerce, task, Tier::Quality)
            .tenant(tenant.clone())
            .op(op);
        if let Some(user) = user_id {
            call = call.user(user);
        }
        call = call.master(self.master.clone());
        ai.assert_credits(&call)
            .await
            .map_err(|error| Refusal::from(error.into_api_error()))?;
        Ok((ai, call))
    }

    /// One structured answer of the model.
    ///
    /// # Errors
    /// 503, 402, or the provider's error as the API answers it.
    pub(crate) async fn json(
        &self,
        caller: &Caller,
        task: AiTask,
        op: &str,
        request: ChatRequest,
    ) -> Result<Value, Refusal> {
        let (ai, call) = self
            .call(
                &caller.workspace_id,
                Some(&caller.user_id),
                &caller.db,
                task,
                op,
            )
            .await?;
        let answer = ai
            .chat(&call, request)
            .await
            .map_err(|error| Refusal::from(error.into_api_error()))?;
        Ok(answer.object.unwrap_or(Value::Null))
    }
}

/// The language a model writes in: the asked BCP 47 tag, else English. Only
/// tag characters, so nothing else gets into a prompt this way.
pub(crate) fn language(locale: Option<&str>) -> String {
    let tag: String = locale
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(10)
        .collect();
    if tag.is_empty() { "en".to_owned() } else { tag }
}

/// A `YYYY-MM-DD` date.
pub(crate) fn date_of(date: &str) -> Option<time::Date> {
    let mut parts = date.split('-').map(str::parse::<i32>);
    let (year, month, day) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    if parts.next().is_some() {
        return None;
    }
    let month = time::Month::try_from(u8::try_from(month).ok()?).ok()?;
    time::Date::from_calendar_date(year, month, u8::try_from(day).ok()?).ok()
}

/// The model answered with something that cannot be used.
pub(crate) fn unusable() -> Refusal {
    Refusal::from(ApiError::new(
        StatusCode::BAD_GATEWAY,
        "AI_UNUSABLE",
        "The assistant could not do that. Try again, or do it yourself",
    ))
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

pub(crate) const APP: &str = "weldcommerce";

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .merge(settings::routes(gate))
        .merge(today::routes(gate))
        .merge(orders::routes(gate))
        .merge(questions::routes(gate))
        .merge(words::routes(gate))
        .merge(done::routes(gate))
        .merge(order_ideas::routes(gate))
        .merge(new_products::routes(gate))
        .merge(products::routes(gate))
        .merge(offers::routes(gate))
        .merge(store_ideas::routes(gate))
        .merge(ask::routes(gate))
}

/// The settings of this workspace.
pub(crate) async fn settings(db: &PgPool) -> Result<Settings, DbErr> {
    weldsuite_core_domain::app_assistant::load(&orm(db), &SHAPE).await
}

/// The shop's currency.
pub(crate) async fn currency(db: &PgPool) -> Result<String, DbErr> {
    let code: Option<Option<String>> = commerce_settings::Entity::find()
        .select_only()
        .column(commerce_settings::Column::DefaultCurrency)
        .order_by_asc(commerce_settings::Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(code.flatten().unwrap_or_else(|| "EUR".to_owned()))
}

/// The workspace's time zone name (IANA).
pub(crate) async fn time_zone(db: &PgPool) -> Result<String, DbErr> {
    let zone = weldsuite_analytics::zone::workspace_time_zone(db).await?;
    Ok(weldsuite_analytics::zone::zone_name(&zone).to_owned())
}

/// A request body as `T`; an empty one is `{}`.
///
/// # Errors
/// 400 for bad JSON or a body that is not a `T`.
pub(crate) fn body<T: DeserializeOwned>(headers: &HeaderMap, bytes: &Bytes) -> Result<T, Refusal> {
    let value: Value = if bytes.iter().all(u8::is_ascii_whitespace) {
        json!({})
    } else {
        let content_type = headers
            .get(http::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok());
        weldsuite_kit::validation::json_body(content_type, bytes).map_err(|bad| {
            Refusal::Response(Box::new(axum::response::IntoResponse::into_response(bad)))
        })?
    };
    serde_json::from_value(value).map_err(|_| invalid("body", "The request is not valid"))
}

/// Something that is no longer the way it was when it was asked.
pub(crate) fn gone() -> Refusal {
    Refusal::from(ApiError::new(
        StatusCode::CONFLICT,
        "NOT_PENDING",
        "This question is no longer open",
    ))
}
