//! `/api/knowledge/assistant`: WeldKnow "AI first" (ADR KNOW-007). It answers
//! from the pages, notices what changed elsewhere and proposes to change a
//! page or to write one, and asks what it can't decide.
//!
//! - A model only proposes. A question is answered by a person, unless the
//!   workspace switched that task to "on my own" in Settings; a quote has to
//!   be in what was read and a line on the page, or the proposal is dropped.
//! - It looks for someone when they open Today ([`look`]), with what that
//!   person may see, and what it finds is theirs until they answer or pass
//!   it on. Nothing runs on a timer.
//! - Questions, answers and what was done are rows of `activity_logs`
//!   (`weldsuite_core_domain::app_assistant` for the parts every app shares).
//! - An answer names the pages it came from, or says there is no page.

mod ask;
mod done;
mod look;
mod materials;
mod numbered;
mod questions;
mod settings;
mod tell;
mod today;
mod write;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use http::request::Parts;
use serde::de::DeserializeOwned;
use serde_json::Value;
use weldsuite_ai::{Ai, AiCall, AiError, ChatRequest, Feature, Task as AiTask, Tier};
use weldsuite_core_domain::app_assistant::{Shape, Task};
use weldsuite_db::PgPool;
use weldsuite_kit::validation::json_body;
use weldsuite_kit::{ApiError, Data};
use weldsuite_know_domain::retrieval::{self, Meaning};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::{Caller, KnowState, Refusal};

/// What the assistant needs beyond the module's state, on its routes as an
/// `Extension`. Without AI the parts that write or answer say 503; the rest
/// works.
#[derive(Clone, Default)]
pub struct Services {
    pub ai: Option<Ai>,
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
pub(crate) const APP: &str = "weldknow";

/// What WeldKnow's assistant can be told.
pub(crate) static SHAPE: Shape = Shape {
    app: APP,
    tasks: &[
        // Answer the team from the pages each person may open.
        Task {
            key: "answerTeam",
            auto: true,
        },
        // A colleague's phone number or e-mail address that changed.
        Task {
            key: "keepFacts",
            auto: true,
        },
        // Change what a page says, after a meeting or a solved ticket.
        Task {
            key: "changePages",
            auto: false,
        },
        // Write a page from finished projects and solved tickets.
        Task {
            key: "writePages",
            auto: false,
        },
    ],
    limits: &[],
    areas: &["work", "customers", "office"],
    fallback_days: 3,
};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<KnowState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .merge(settings::routes(gate))
        .merge(today::routes(gate))
        .merge(look::routes(gate))
        .merge(questions::routes(gate))
        .merge(tell::routes(gate))
        .merge(ask::routes(gate))
        .merge(done::routes(gate))
}

/// Who is asking, with the assistant's services.
pub(crate) struct Ctx {
    pub(crate) caller: Caller,
    services: Services,
}

impl Ctx {
    pub(crate) fn db(&self) -> &PgPool {
        &self.caller.db
    }

    pub(crate) fn user(&self) -> &str {
        &self.caller.user_id
    }

    pub(crate) fn has_ai(&self) -> bool {
        self.services.ai.as_ref().is_some_and(Ai::enabled)
    }

    fn call(&self, feature: Feature, task: AiTask, tier: Tier, op: &str) -> AiCall {
        AiCall::new(self.caller.workspace_id.as_str(), feature, task, tier)
            .user(self.user())
            .tenant(self.caller.db.clone())
            .master(self.services.master.clone())
            .op(op)
    }

    /// The structured answer of a model, or the refusal of an install without
    /// AI or a workspace without credits.
    pub(crate) async fn ask_model(
        &self,
        task: AiTask,
        op: &str,
        system: &str,
        prompt: String,
        schema: Value,
        max_tokens: u32,
    ) -> Result<Value, Refusal> {
        let failed = |error: AiError| Refusal::from(error.into_api_error());
        let Some(ai) = self.services.ai.as_ref().filter(|ai| ai.enabled()) else {
            return Err(failed(AiError::Unavailable));
        };
        let call = self.call(Feature::Know, task, Tier::Quality, op);
        ai.assert_credits(&call).await.map_err(failed)?;
        let request = ChatRequest::system_user(system, prompt)
            .schema("response", schema)
            .max_tokens(max_tokens);
        let answer = ai.chat(&call, request).await.map_err(failed)?;
        answer
            .object
            .ok_or_else(|| failed(AiError::Invalid("the answer has no JSON".to_owned())))
    }

    /// `text` as a vector, when the install can make one.
    pub(crate) async fn meaning(&self, text: &str) -> Option<Meaning> {
        let ai = self.services.ai.as_ref()?;
        let call = self.call(
            Feature::SearchIndex,
            AiTask::Embed,
            Tier::Free,
            "know_search",
        );
        retrieval::meaning(ai, &call, text).await
    }
}

/// Behind the same layers as [`Caller`].
impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let caller = Caller::from_request_parts(parts, state).await?;
        let services = parts.extensions.get::<Services>().cloned();
        Ok(Self {
            caller,
            services: services.unwrap_or_default(),
        })
    }
}

/// `{ data }`, or the refusal.
fn answer(result: Result<Value, Refusal>, failed: &'static str) -> Response {
    match result {
        Ok(value) => Data(value).into_response(),
        Err(refusal) => refusal.respond(failed),
    }
}

/// A request body; `{}` when none was sent.
fn body<T: DeserializeOwned>(bytes: &Bytes) -> Result<T, Refusal> {
    let bytes: &[u8] = if bytes.is_empty() { b"{}" } else { bytes };
    json_body(Some("application/json"), bytes)
        .ok()
        .and_then(|tree| serde_json::from_value(tree).ok())
        .ok_or_else(|| Refusal::bad_request("Invalid request body"))
}

/// The language a model writes in: a code such as `nl` or `pt-BR`.
fn language(locale: Option<&str>) -> String {
    let code: String = locale
        .unwrap_or("en")
        .chars()
        .take_while(|c| c.is_ascii_alphabetic() || *c == '-')
        .take(10)
        .collect();
    if code.is_empty() {
        "en".to_owned()
    } else {
        code
    }
}

/// `text` trimmed and cut to `length` characters.
fn short(text: &str, length: usize) -> String {
    text.trim().chars().take(length).collect()
}

/// A text field of a model's answer; `None` when it is empty.
fn said(object: &Value, key: &str, length: usize) -> Option<String> {
    object[key]
        .as_str()
        .map(|text| short(text, length))
        .filter(|text| !text.is_empty())
}
