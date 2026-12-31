//! What a number's inbound route says about ringing, waiting and speaking,
//! with defaults filled in.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{desk_phone_routes, voip_phone_numbers};

/// `DEFAULT_PHONE_LANGUAGE`.
const DEFAULT_LANGUAGE: &str = "en-US";
/// `DESK_PHONE_DEFAULT_RING_SECONDS`.
const DEFAULT_RING_SECONDS: i64 = 25;
/// `DESK_PHONE_DEFAULT_MAX_WAIT_SECONDS`.
const DEFAULT_MAX_WAIT_SECONDS: i64 = 300;

/// `DeskPhoneMenuChoice`: one key of the keypad menu and where it sends the
/// caller.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct MenuChoice {
    pub(crate) digit: String,
    pub(crate) label: Option<String>,
    pub(crate) action: String,
    /// `ai_agent`.
    pub(crate) voice_agent_id: Option<String>,
    /// `agents`.
    pub(crate) department_id: Option<String>,
    /// `forward`.
    pub(crate) forward_to_e164: Option<String>,
}

/// `DeskPhoneMenu`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Menu {
    /// The spoken text; empty when the prompt is a recording.
    pub(crate) prompt: String,
    /// The recorded prompt (numbers on the media server).
    pub(crate) prompt_audio: Option<String>,
    pub(crate) choices: Vec<MenuChoice>,
    pub(crate) fallback_digit: Option<String>,
}

impl Menu {
    /// A stored `options.menu`.
    fn stored(menu: &Value) -> Self {
        let text = |value: &Value| value.as_str().map(str::to_owned);
        Self {
            prompt: text(&menu["prompt"]).unwrap_or_default(),
            prompt_audio: text(&menu["promptAudioKey"]).filter(|key| !key.is_empty()),
            choices: menu["choices"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|choice| MenuChoice {
                    digit: text(&choice["digit"]).unwrap_or_default(),
                    label: text(&choice["label"]),
                    action: text(&choice["action"]).unwrap_or_default(),
                    voice_agent_id: text(&choice["voiceAgentId"]),
                    department_id: text(&choice["departmentId"]),
                    forward_to_e164: text(&choice["forwardToE164"]),
                })
                .collect(),
            fallback_digit: text(&menu["fallbackDigit"]),
        }
    }

    /// `menu.choices.find((c) => c.digit === digit)`.
    pub(crate) fn choice(&self, digit: &str) -> Option<&MenuChoice> {
        self.choices.iter().find(|choice| choice.digit == digit)
    }
}

/// `ResolvedRouteOptions`.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RouteOptions {
    pub(crate) language: String,
    pub(crate) department_id: Option<String>,
    /// The stored number as it is: how long a ring round lasts.
    pub(crate) ring_seconds: Value,
    /// The stored number as it is: how long a caller waits in the queue.
    pub(crate) max_wait_seconds: Value,
    /// `voicemail` or `hangup`.
    pub(crate) when_unanswered: String,
    /// The recorded greeting played before the call rings (media server).
    pub(crate) greeting_audio: Option<String>,
    /// The recorded voicemail prompt, played before the beep (media server).
    pub(crate) voicemail_audio: Option<String>,
    pub(crate) menu: Option<Menu>,
}

/// A stored clip's key, `None` when there is none.
fn audio_key(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|key| !key.is_empty())
        .map(str::to_owned)
}

/// `value ?? fallback` for a stored number.
fn number_or(value: &Value, fallback: i64) -> Value {
    if value.is_null() {
        json!(fallback)
    } else {
        value.clone()
    }
}

/// `resolveRouteOptions(route)` for the route's `options` (`None` without a
/// route).
pub(crate) fn resolve(options: Option<&Value>) -> RouteOptions {
    let o = options.unwrap_or(&Value::Null);
    RouteOptions {
        language: o["language"]
            .as_str()
            .filter(|language| !language.is_empty())
            .unwrap_or(DEFAULT_LANGUAGE)
            .to_owned(),
        department_id: o["departmentId"].as_str().map(str::to_owned),
        ring_seconds: number_or(&o["ringSeconds"], DEFAULT_RING_SECONDS),
        max_wait_seconds: number_or(&o["maxWaitSeconds"], DEFAULT_MAX_WAIT_SECONDS),
        when_unanswered: o["whenUnanswered"]
            .as_str()
            .unwrap_or("voicemail")
            .to_owned(),
        greeting_audio: audio_key(&o["greetingAudioKey"]),
        voicemail_audio: audio_key(&o["voicemailAudioKey"]),
        menu: (!o["menu"].is_null()).then(|| Menu::stored(&o["menu"])),
    }
}

/// `resolveRouteOptions(await loadRouteForNumber(db, toNumber))`: the options
/// of the route of the number a call was dialled on.
pub(crate) async fn for_number(db: &PgPool, to_number: &str) -> Result<RouteOptions, DbErr> {
    let db = orm(db);
    let phone: Option<String> = voip_phone_numbers::Entity::find()
        .select_only()
        .column(voip_phone_numbers::Column::Id)
        .filter(voip_phone_numbers::Column::PhoneNumber.eq(to_number))
        .filter(voip_phone_numbers::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&db)
        .await?;
    let Some(phone) = phone else {
        return Ok(resolve(None));
    };
    let options: Option<Option<Value>> = desk_phone_routes::Entity::find()
        .select_only()
        .column(desk_phone_routes::Column::Options)
        .filter(desk_phone_routes::Column::VoipPhoneNumberId.eq(phone))
        .limit(1)
        .into_tuple()
        .one(&db)
        .await?;
    Ok(resolve(options.flatten().as_ref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_resolve_with_their_defaults() {
        let bare = resolve(None);
        assert_eq!(bare.language, "en-US");
        assert_eq!(bare.ring_seconds, json!(25));
        assert_eq!(bare.max_wait_seconds, json!(300));
        assert_eq!(bare.when_unanswered, "voicemail");
        assert!(bare.menu.is_none());

        let stored = json!({
            "language": "nl-NL",
            "departmentId": "dept_1",
            "ringSeconds": 20,
            "whenUnanswered": "hangup",
            "menu": {
                "prompt": "Pick.",
                "choices": [{ "digit": "1", "label": "Sales", "action": "agents" }],
                "fallbackDigit": "1",
            },
        });
        let resolved = resolve(Some(&stored));
        assert_eq!(resolved.department_id.as_deref(), Some("dept_1"));
        assert_eq!(resolved.ring_seconds, json!(20));
        assert_eq!(resolved.when_unanswered, "hangup");
        let menu = resolved.menu.expect("menu");
        assert_eq!(menu.choice("1").map(|c| c.action.as_str()), Some("agents"));
        assert!(menu.choice("2").is_none());
        assert_eq!(menu.fallback_digit.as_deref(), Some("1"));
    }

    #[test]
    fn recorded_clips_resolve_beside_the_texts() {
        let none = resolve(Some(
            &json!({ "greetingAudioKey": "", "menu": { "prompt": "Pick." } }),
        ));
        assert_eq!(none.greeting_audio, None);
        assert_eq!(none.voicemail_audio, None);
        assert_eq!(none.menu.expect("menu").prompt_audio, None);
        let stored = json!({
            "greetingAudioKey": "g.wav",
            "voicemailAudioKey": "v.wav",
            "menu": { "promptAudioKey": "m.wav", "choices": [] },
        });
        let resolved = resolve(Some(&stored));
        assert_eq!(resolved.greeting_audio.as_deref(), Some("g.wav"));
        assert_eq!(resolved.voicemail_audio.as_deref(), Some("v.wav"));
        let menu = resolved.menu.expect("menu");
        assert_eq!(menu.prompt_audio.as_deref(), Some("m.wav"));
        assert_eq!(menu.prompt, "");
    }
}
