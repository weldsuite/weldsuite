//! WeldConnect's code catalogs (`rust/catalogs/weldconnect.json`, written by
//! `pnpm rust:catalogs`, read through
//! [`weldsuite_connect_domain::workflow_catalog`]): the built-in workflow
//! templates resolved per locale, and the editor's action, trigger and
//! entity-event pickers.

use serde_json::Value;
use weldsuite_connect_domain::workflow_catalog::{catalog, list};

/// `toTemplateLocale(value)`: the language of `nl-NL`, `NL_be`, … when the
/// catalog has built-in templates in it; `en` otherwise.
pub(crate) fn template_locale(value: Option<&str>) -> &'static str {
    let locale = weldsuite_i18n::Locale::resolve([value]).as_str();
    let has_templates = catalog()
        .get("templates")
        .is_some_and(|templates| templates.get(locale).is_some());
    if has_templates { locale } else { "en" }
}

/// The built-in templates (`ResolvedBuiltInTemplate`) in `locale`.
pub(crate) fn templates(locale: &str) -> &'static [Value] {
    catalog()
        .get("templates")
        .and_then(|t| t.get(locale))
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// `/api/workflow-dashboard/action-types`' list.
pub(crate) fn action_types() -> &'static [Value] {
    list("actionTypes")
}

/// `/api/workflow-dashboard/trigger-types`' list.
pub(crate) fn trigger_types() -> &'static [Value] {
    list("triggerTypes")
}

/// `/api/workflow-dashboard/entity-events`' list.
pub(crate) fn entity_events() -> &'static [Value] {
    list("entityEvents")
}

#[cfg(test)]
mod tests {
    use super::entity_events;

    /// Nothing in the backend emits these: a workflow on one of them never ran.
    #[test]
    fn the_editor_offers_no_event_that_never_happens() {
        for (entity, dead) in [
            ("opportunity", "archived"),
            ("project", "archived"),
            ("ticket", "archived"),
            ("ticket", "escalated"),
            ("ticket", "resolved"),
            ("invoice", "sent"),
        ] {
            let offered = entity_events()
                .iter()
                .filter(|e| e["entityType"] == entity)
                .flat_map(|e| e["events"].as_array().into_iter().flatten())
                .any(|event| event["id"] == dead);
            assert!(!offered, "{entity}:{dead}");
        }
    }
}
