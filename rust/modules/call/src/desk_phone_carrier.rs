//! What an inbound route may say on a number that runs on the media server
//! (provider `didww`, TASK-400), against one on Telnyx. The media server has
//! no text to speech of its own, so a menu there needs its
//! recorded prompt, and `ai_agent` is refused unless the server runs its own
//! AI agents (`inbound_agent`); a forward dials out over the
//! outbound trunk, so its target must be one the rate card allows. The route
//! save (`desk_phone::upsert_route`) runs these on the normalised options.

use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_kit::ApiError;

/// A route or a menu choice the number's provider cannot do; `digit` names
/// the menu choice in `details`.
fn not_supported(digit: Option<&str>) -> Response {
    let error = ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "ROUTE_NOT_SUPPORTED",
        "AI voice agents are not available on this number yet",
    );
    match digit {
        Some(digit) => error.with_details(json!({ "digit": digit })),
        None => error,
    }
    .into_response()
}

fn prompt_required() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "PROMPT_REQUIRED",
        "A menu on this number needs a recorded prompt",
    )
    .into_response()
}

/// The 422 for a forward target the rate card blocks; `digit` names the menu
/// choice, none for the route's own target.
pub(crate) fn destination_blocked(digit: Option<&str>) -> Response {
    let error = ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "DESTINATION_BLOCKED",
        "This destination is not available",
    );
    match digit {
        Some(digit) => error.with_details(json!({ "digit": digit })),
        None => error,
    }
    .into_response()
}

fn choices(options: Option<&Value>) -> impl Iterator<Item = &Value> {
    options
        .and_then(|options| options["menu"]["choices"].as_array())
        .into_iter()
        .flatten()
}

/// The refusals for a number on the media server: `ai_agent` as the route's
/// action or as a menu choice where the server runs no AI agents
/// (`voice_agents`), and a menu without its recorded prompt.
pub(crate) fn check_route(
    action: &str,
    options: Option<&Value>,
    voice_agents: bool,
) -> Result<(), Box<Response>> {
    if action == "ai_agent" && !voice_agents {
        return Err(Box::new(not_supported(None)));
    }
    if action == "menu"
        && !voice_agents
        && let Some(choice) = choices(options).find(|choice| choice["action"] == "ai_agent")
    {
        return Err(Box::new(not_supported(choice["digit"].as_str())));
    }
    if action == "menu" && !has_prompt_clip(options) {
        return Err(Box::new(prompt_required()));
    }
    Ok(())
}

fn has_prompt_clip(options: Option<&Value>) -> bool {
    options
        .and_then(|options| options["menu"]["promptAudioKey"].as_str())
        .is_some_and(|key| !key.is_empty())
}

/// The numbers a route dials out to: `(menu digit, E.164)`, the route's own
/// target first (no digit).
pub(crate) fn forward_targets(
    action: &str,
    forward_to_e164: Option<&str>,
    options: Option<&Value>,
) -> Vec<(Option<String>, String)> {
    let mut targets = Vec::new();
    if action == "forward"
        && let Some(number) = forward_to_e164.filter(|number| !number.is_empty())
    {
        targets.push((None, number.to_owned()));
    }
    if action == "menu" {
        for choice in choices(options).filter(|choice| choice["action"] == "forward") {
            if let Some(number) = choice["forwardToE164"]
                .as_str()
                .filter(|number| !number.is_empty())
            {
                targets.push((
                    choice["digit"].as_str().map(str::to_owned),
                    number.to_owned(),
                ));
            }
        }
    }
    targets
}

/// A Telnyx number keeps no recorded clips: its flows speak text.
pub(crate) fn strip_clips(options: Option<Value>) -> Option<Value> {
    let mut options = options?;
    if let Some(object) = options.as_object_mut() {
        object.remove("greetingAudioKey");
        object.remove("voicemailAudioKey");
        if let Some(menu) = object.get_mut("menu").and_then(Value::as_object_mut) {
            menu.remove("promptAudioKey");
        }
        if object.is_empty() {
            return None;
        }
    }
    Some(options)
}

/// Whether a menu has neither a text nor a recorded prompt (what a number
/// that speaks text cannot do without a text).
pub(crate) fn menu_lacks_text(options: Option<&Value>) -> bool {
    options.is_some_and(|options| {
        options["menu"].is_object() && options["menu"]["prompt"].as_str().is_none_or(str::is_empty)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(response: &Response) -> StatusCode {
        response.status()
    }

    async fn body(response: Response) -> Value {
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        serde_json::from_slice(&bytes).expect("json")
    }

    #[tokio::test]
    async fn a_menu_needs_its_recorded_prompt() {
        let menu = json!({ "menu": { "prompt": "Press 1.", "choices": [
            { "digit": "1", "action": "voicemail" },
        ] } });
        let refused = check_route("menu", Some(&menu), false).expect_err("no clip");
        assert_eq!(code(&refused), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body(*refused).await["error"]["code"], "PROMPT_REQUIRED");
        let clip = json!({ "menu": { "promptAudioKey": "m.wav", "choices": [
            { "digit": "1", "action": "voicemail" },
        ] } });
        assert!(check_route("menu", Some(&clip), false).is_ok());
        // The other actions need no prompt.
        for action in ["agents", "voicemail", "forward", "hangup"] {
            assert!(check_route(action, None, false).is_ok(), "{action}");
        }
    }

    #[tokio::test]
    async fn ai_agents_are_refused_as_route_and_as_choice() {
        let refused = check_route("ai_agent", None, false).expect_err("route");
        let json = body(*refused).await;
        assert_eq!(json["error"]["code"], "ROUTE_NOT_SUPPORTED");
        assert!(json["error"]["details"].is_null());
        let menu = json!({ "menu": { "promptAudioKey": "m.wav", "choices": [
            { "digit": "1", "action": "agents" },
            { "digit": "3", "action": "ai_agent", "voiceAgentId": "dva_1" },
        ] } });
        let refused = check_route("menu", Some(&menu), false).expect_err("choice");
        let json = body(*refused).await;
        assert_eq!(json["error"]["code"], "ROUTE_NOT_SUPPORTED");
        assert_eq!(json["error"]["details"], json!({ "digit": "3" }));
        // A server that runs AI agents takes both.
        assert!(check_route("ai_agent", None, true).is_ok());
        assert!(check_route("menu", Some(&menu), true).is_ok());
    }

    #[test]
    fn forward_targets_are_the_routes_and_the_menus() {
        let menu = json!({ "menu": { "choices": [
            { "digit": "1", "action": "forward", "forwardToE164": "+31201234567" },
            { "digit": "2", "action": "agents" },
            { "digit": "3", "action": "forward", "forwardToE164": "+14155550100" },
        ] } });
        assert_eq!(
            forward_targets("menu", None, Some(&menu)),
            [
                (Some("1".to_owned()), "+31201234567".to_owned()),
                (Some("3".to_owned()), "+14155550100".to_owned()),
            ]
        );
        assert_eq!(
            forward_targets("forward", Some("+31612345678"), None),
            [(None, "+31612345678".to_owned())]
        );
        assert_eq!(forward_targets("forward", None, None), Vec::new());
        assert_eq!(
            forward_targets("agents", Some("+31612345678"), Some(&menu)),
            Vec::new()
        );
    }

    #[test]
    fn a_number_on_telnyx_keeps_no_clips() {
        let options = json!({
            "greeting": "Hi.",
            "greetingAudioKey": "g.wav",
            "voicemailAudioKey": "v.wav",
            "menu": { "prompt": "Pick.", "promptAudioKey": "m.wav", "choices": [] },
        });
        assert_eq!(
            strip_clips(Some(options)),
            Some(json!({ "greeting": "Hi.", "menu": { "prompt": "Pick.", "choices": [] } }))
        );
        assert_eq!(
            strip_clips(Some(json!({ "voicemailAudioKey": "v.wav" }))),
            None
        );
        assert_eq!(strip_clips(None), None);
    }

    #[test]
    fn a_text_menu_needs_its_text() {
        assert!(menu_lacks_text(Some(
            &json!({ "menu": { "promptAudioKey": "m.wav" } })
        )));
        assert!(!menu_lacks_text(Some(
            &json!({ "menu": { "prompt": "Pick." } })
        )));
        assert!(!menu_lacks_text(Some(&json!({ "greeting": "Hi." }))));
        assert!(!menu_lacks_text(None));
    }
}
