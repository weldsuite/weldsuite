//! What an inbound call to a WeldDesk phone number starts from: its route,
//! who is calling and the menu choice a key stands for. The flow itself is
//! `inbound_flow`.

use serde_json::Value;
use weldsuite_db::PgPool;

use crate::crm;
use crate::desk_phone_options::{self, MenuChoice};

/// `matchCallerSafe(db, fromNumber)`: who is calling, or nobody when the
/// CRM cannot be asked.
pub(crate) async fn match_caller_safe(db: &PgPool, from_number: &str) -> crm::Caller {
    match crm::match_caller(db, from_number).await {
        Ok(caller) => caller,
        Err(error) => {
            tracing::error!(%error, "[call-inbound] CRM caller match failed");
            crm::Caller::default()
        }
    }
}

/// A number's inbound route (`PhoneRouteRow`), as the call's first event
/// reads it.
#[derive(Debug, Clone, Default)]
pub(crate) struct Route {
    pub(crate) action: String,
    pub(crate) voice_agent_id: Option<String>,
    pub(crate) forward_to_e164: Option<String>,
    pub(crate) options: Option<Value>,
}

/// The menu choice a finished gather ends in: the key pressed when it is on
/// the menu, else the fallback choice. `(choice, fallback)`; `fallback` says
/// the caller made no valid choice, whether or not a fallback is set (no
/// choice at all hangs the call up).
pub(crate) fn pick_choice<'a>(
    menu: &'a desk_phone_options::Menu,
    status: Option<&str>,
    digits: Option<&str>,
) -> (Option<&'a MenuChoice>, bool) {
    let pressed = match (status, digits) {
        (Some("valid"), Some(digits)) if !digits.is_empty() => menu.choice(digits),
        _ => None,
    };
    let fallback = pressed.is_none();
    let choice = pressed.or_else(|| {
        menu.fallback_digit
            .as_deref()
            .filter(|digit| !digit.is_empty())
            .and_then(|digit| menu.choice(digit))
    });
    (choice, fallback)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn menu() -> desk_phone_options::Menu {
        let choice = |digit: &str, action: &str| MenuChoice {
            digit: digit.to_owned(),
            action: action.to_owned(),
            ..MenuChoice::default()
        };
        desk_phone_options::Menu {
            choices: vec![choice("1", "agents"), choice("2", "voicemail")],
            fallback_digit: Some("2".to_owned()),
            ..desk_phone_options::Menu::default()
        }
    }

    #[test]
    fn a_pressed_key_on_the_menu_is_the_choice_and_anything_else_the_fallback() {
        let menu = menu();
        let (choice, fallback) = pick_choice(&menu, Some("valid"), Some("1"));
        assert_eq!(choice.map(|c| c.action.as_str()), Some("agents"));
        assert!(!fallback);
        for (status, digits) in [
            (Some("valid"), Some("9")),
            (Some("timeout"), None),
            (Some("invalid"), None),
            (None, None),
        ] {
            let (choice, fallback) = pick_choice(&menu, status, digits);
            assert_eq!(choice.map(|c| c.action.as_str()), Some("voicemail"));
            assert!(fallback);
        }
        let bare = desk_phone_options::Menu {
            fallback_digit: None,
            ..menu
        };
        assert_eq!(pick_choice(&bare, Some("timeout"), None), (None, true));
    }
}
