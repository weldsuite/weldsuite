//! WeldSlides' AI routes (`POST /generate`, `POST /:id/ai`), on `weldsuite_ai`
//! (feature `slides`). What each action asks the model and how its answer
//! becomes ops or a new deck come from the slides engine (`aiRequest`,
//! `aiApply`, `generateRequest`, `generateApply`), so Rust never parses a
//! deck; this asks the model in between and commits the op through the deck
//! room, then publishes `presentation:updated` itself (the room skips it for
//! server editors).

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde_json::{Map, Value, json};
use weldsuite_ai::{AiCall, ChatRequest, Feature, Task, Tier};
use weldsuite_catalogs::entity_events::PRESENTATION_UPDATED;
use weldsuite_core_domain::drive_access::DriveRole;
use weldsuite_kit::{ApiError, Created, Data};

use crate::present::{failure, load_settings, object_body};
use crate::records::{default_brand_kit, room_name};
use crate::routes::{
    editable_deck, editable_folder, engine_checkpoint, live_json, live_snapshot, save_new_deck,
};
use crate::{Caller, Refusal, SlidesState, answer};

const ACTIONS: [&str; 6] = ["rewrite", "shorten", "expand", "notes", "design", "slides"];

/// An engine refusal as the route answers it: nothing to work on is a 400, an
/// answer the deck would not take a 422.
fn refused(reason: &str) -> Response {
    match reason {
        "invalid_answer" | "invalid_spec" => failure(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_answer",
            "The AI did not give a usable answer, try again",
        ),
        "no_text" => failure(
            StatusCode::BAD_REQUEST,
            "no_text",
            "There is no text to work on",
        ),
        _ => failure(
            StatusCode::BAD_REQUEST,
            "no_slides",
            "There are no slides to work on",
        ),
    }
}

fn not_configured() -> Response {
    failure(
        StatusCode::SERVICE_UNAVAILABLE,
        "AI_NOT_CONFIGURED",
        "AI is not available in this edition of WeldSuite.",
    )
}

/// The AI of the install, when it is on.
fn ai_of(state: &SlidesState) -> Option<weldsuite_ai::Ai> {
    state.present.ai.clone().filter(weldsuite_ai::Ai::enabled)
}

fn call_for(state: &SlidesState, caller: &Caller, action: &str) -> AiCall {
    AiCall::new(
        &caller.workspace_id,
        Feature::Slides,
        Task::Draft,
        Tier::Quality,
    )
    .user(&caller.user_id)
    .tenant(caller.db.clone())
    .master(caller.master(state))
    .op(format!("slides_{action}"))
}

/// The keys the schema knows, of a text field or a list.
fn pick(fields: &Map<String, Value>, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| {
                fields
                    .get(*key)
                    .map(|value| ((*key).to_owned(), value.clone()))
            })
            .collect(),
    )
}

// ── POST /:id/ai ────────────────────────────────────────────────────────────

pub(crate) async fn assist(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    answer(
        async {
            let deck = editable_deck(&caller, &id).await?;
            let fields = object_body(&body)?;
            let Some(action) = fields
                .get("action")
                .and_then(Value::as_str)
                .filter(|action| ACTIONS.contains(action))
            else {
                return Err(ApiError::bad_request("action is not one of the AI actions").into());
            };
            let input = pick(
                &fields,
                &["action", "slideIds", "elementIds", "instruction"],
            );
            let live = live_snapshot(&state, &caller, &deck).await?;
            let text = live_json(&live);
            let request = caller
                .engine(&state, "aiRequest", json!([text, input]))
                .await?;
            if request["ok"] != json!(true) {
                return Ok(refused(request["reason"].as_str().unwrap_or_default()));
            }
            let Some(ai) = ai_of(&state) else {
                return Ok(not_configured());
            };
            let call = call_for(&state, &caller, action);
            if let Err(error) = ai.assert_credits(&call).await {
                return Ok(error.into_api_error().into_response());
            }
            let chat = ChatRequest::system_user(
                request["system"].as_str().unwrap_or_default().to_owned(),
                request["prompt"].as_str().unwrap_or_default().to_owned(),
            );
            let response = match ai.chat(&call, chat).await {
                Ok(response) => response,
                Err(error) => return Ok(error.into_api_error().into_response()),
            };
            let applied = caller
                .engine(&state, "aiApply", json!([text, input, response.text]))
                .await?;
            if applied["ok"] != json!(true) {
                return Ok(refused(applied["reason"].as_str().unwrap_or_default()));
            }
            let slides = applied["slides"].clone();
            let revision = live["revision"].clone();
            if applied["op"].is_null() {
                return Ok(Data(json!({ "revision": revision, "slideIds": [] })).into_response());
            }
            let written = caller
                .room(
                    &state,
                    &room_name(&caller.workspace_id, &deck.id),
                    "applyOps",
                    json!([
                        deck.room_meta(&caller.workspace_id),
                        applied["op"],
                        caller.user_id
                    ]),
                )
                .await?;
            if written["committed"] != json!(true) {
                return Err(ApiError::conflict("The presentation changed, try again").into());
            }
            caller.publish(&state, PRESENTATION_UPDATED, &deck.id, &deck.event_data());
            Ok(
                Data(json!({ "revision": written["revision"], "slideIds": slides }))
                    .into_response(),
            )
        }
        .await,
    )
}

// ── POST /generate ──────────────────────────────────────────────────────────

pub(crate) async fn generate(
    State(state): State<SlidesState>,
    caller: Caller,
    body: Bytes,
) -> Response {
    answer(
        async {
            if caller.read_only {
                return Err(Refusal::forbidden("This workspace is read-only"));
            }
            let fields = object_body(&body)?;
            let prompt = fields
                .get("prompt")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|prompt| !prompt.is_empty() && prompt.chars().count() <= 4000)
                .ok_or_else(|| ApiError::bad_request("prompt must be 1 to 4000 characters"))?
                .to_owned();
            let mut sources = Vec::new();
            for source in fields
                .get("sources")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .take(10)
            {
                let Some(text) = source["text"].as_str() else {
                    return Err(ApiError::bad_request(
                        "Sources must carry their text; documents and files are not read yet",
                    )
                    .into());
                };
                let name = source["id"].as_str().unwrap_or("Pasted text");
                sources.push(json!({ "name": name, "text": text }));
            }
            let folder_id = fields.get("folderId").and_then(Value::as_str);
            let folder = editable_folder(&caller, folder_id).await?;
            let input = pick(&fields, &["slides", "language"]);
            let mut input = input;
            input["prompt"] = json!(prompt);
            let request = caller
                .engine(&state, "generateRequest", json!([input, sources]))
                .await?;
            let Some(ai) = ai_of(&state) else {
                return Ok(not_configured());
            };
            let call = call_for(&state, &caller, "generate");
            if let Err(error) = ai.assert_credits(&call).await {
                return Ok(error.into_api_error().into_response());
            }
            let chat = ChatRequest::system_user(
                request["system"].as_str().unwrap_or_default().to_owned(),
                request["prompt"].as_str().unwrap_or_default().to_owned(),
            );
            let response = match ai.chat(&call, chat).await {
                Ok(response) => response,
                Err(error) => return Ok(error.into_api_error().into_response()),
            };
            let settings = load_settings(&caller.db).await?;
            let mut options =
                json!({ "width": settings.default_width, "height": settings.default_height });
            if let Some(kit) = default_brand_kit(&caller.db).await? {
                options["brandKit"] = kit;
            }
            let made = caller
                .engine(&state, "generateApply", json!([response.text, options]))
                .await?;
            if made["ok"] != json!(true) {
                return Ok(refused("invalid_answer"));
            }
            let checkpoint = engine_checkpoint(&made)?;
            let name = made["title"]
                .as_str()
                .filter(|title| !title.is_empty())
                .map_or_else(|| prompt.chars().take(60).collect(), str::to_owned);
            let name: String = name.chars().take(255).collect();
            let created = save_new_deck(&state, &caller, name, folder, checkpoint).await?;
            Ok(
                Created(created.summary(DriveRole::Owner, caller.may_update(), None))
                    .into_response(),
            )
        }
        .await,
    )
}
