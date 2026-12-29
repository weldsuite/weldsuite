//! `/api/crm-settings`: WeldCRM's workspace settings. Rust only (the EU and
//! self-hosted editions): Global's crm-api has no such route, and the
//! platform hides the tab there (`crm-auto-add` in
//! `GLOBAL_UNAVAILABLE_FEATURES`).
//!
//! They are auto-add ([`weldsuite_crm_domain::auto_add`]) and the kinds of
//! signal the Inbox shows ([`weldsuite_crm_domain::signals`]):
//! `{ autoAdd: { enabled, createCompanies, sources: { email, meetings,
//! helpdesk, signatures, forms, bookings, panel } }, signals: { kinds:
//! { invoice_overdue, … }, usagePeople } }`. A PUT changes only the keys it gives.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::CRM_SETTINGS_UPDATED;
use weldsuite_crm_domain::auto_add::{self, Patch, Settings};
use weldsuite_crm_domain::signals::usage::{self, Wake};
use weldsuite_crm_domain::signals::{self, Kind};
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_kit::{Data, generate_id};

use crate::{Caller, CrmState, answer, validate};

const LOG: &str = "crm-settings";

fn view(auto_add: &Settings, signals: &signals::Settings) -> Value {
    json!({ "autoAdd": auto_add.to_json(), "signals": signals.to_json() })
}

/// The PUT body's `signals`: the kinds it gives, and usage of people.
fn signals_patch_of(
    issues: &mut Issues,
    fields: &serde_json::Map<String, Value>,
) -> signals::Patch {
    issues
        .nested(fields, "signals", Presence::Optional, |issues, section| {
            let usage_people = issues
                .boolean(section, "usagePeople", Presence::Optional)
                .into_option();
            let kinds = issues
                .nested(section, "kinds", Presence::Optional, |issues, kinds| {
                    Kind::ALL
                        .into_iter()
                        .filter_map(|kind| {
                            issues
                                .boolean(kinds, kind.as_str(), Presence::Optional)
                                .into_option()
                                .map(|on| (kind, on))
                        })
                        .collect()
                })
                .into_option()
                .unwrap_or_default();
            signals::Patch {
                kinds,
                usage_people,
            }
        })
        .into_option()
        .unwrap_or_default()
}

/// The PUT body's `autoAdd`; a body without it changes nothing.
fn patch_of(issues: &mut Issues, fields: &serde_json::Map<String, Value>) -> Patch {
    issues
        .nested(fields, "autoAdd", Presence::Optional, |issues, auto_add| {
            let flag = |issues: &mut Issues, key: &str| {
                issues
                    .boolean(auto_add, key, Presence::Optional)
                    .into_option()
            };
            let enabled = flag(issues, "enabled");
            let create_companies = flag(issues, "createCompanies");
            let sources = issues
                .nested(
                    auto_add,
                    "sources",
                    Presence::Optional,
                    |issues, sources| {
                        let source = |issues: &mut Issues, key: &str| {
                            issues
                                .boolean(sources, key, Presence::Optional)
                                .into_option()
                        };
                        Patch {
                            email: source(issues, "email"),
                            meetings: source(issues, "meetings"),
                            helpdesk: source(issues, "helpdesk"),
                            signatures: source(issues, "signatures"),
                            forms: source(issues, "forms"),
                            bookings: source(issues, "bookings"),
                            panel: source(issues, "panel"),
                            ..Patch::default()
                        }
                    },
                )
                .into_option()
                .unwrap_or_default();
            Patch {
                enabled,
                create_companies,
                ..sources
            }
        })
        .into_option()
        .unwrap_or_default()
}

/// `GET /api/crm-settings`.
pub(crate) async fn read(caller: Caller) -> Response {
    let result = async {
        let settings = auto_add::load_settings(&caller.db).await?;
        let shown = signals::load_settings(&caller.db).await?;
        Ok(Data(view(&settings, &shown)).into_response())
    }
    .await;
    answer(result, LOG, "Failed to fetch CRM settings")
}

/// `PUT /api/crm-settings`: the settings after the change.
pub(crate) async fn update(
    State(state): State<CrmState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let (patch, shown) = validate(&headers, &body, |issues, fields| {
            (patch_of(issues, fields), signals_patch_of(issues, fields))
        })?;
        let (settings, row_id) =
            auto_add::save_settings(&caller.db, &patch, &generate_id("ws")).await?;
        let shown = if shown.is_empty() {
            signals::load_settings(&caller.db).await?
        } else {
            let saved = signals::save_settings(&caller.db, &shown, &row_id).await?.0;
            // The usage check may have had nothing to look at until now.
            if let Some(master) = caller.master.as_ref().or(state.master.as_ref()) {
                let workspace = Wake::Workspace(&caller.workspace_id);
                usage::wake(master, workspace, OffsetDateTime::now_utc()).await;
            }
            saved
        };
        let data = view(&settings, &shown);
        caller.publish(&state, CRM_SETTINGS_UPDATED, &row_id, &data);
        Ok(Data(data).into_response())
    }
    .await;
    answer(result, LOG, "Failed to update CRM settings")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_patch(body: &Value) -> Result<Patch, ()> {
        let mut issues = Issues::default();
        let patch = issues
            .object(body)
            .map(|fields| patch_of(&mut issues, fields));
        issues.finish().map_err(|_| ())?;
        patch.ok_or(())
    }

    #[test]
    fn a_patch_takes_only_the_keys_given() {
        assert_eq!(read_patch(&json!({})), Ok(Patch::default()));
        assert_eq!(
            read_patch(
                &json!({ "autoAdd": { "enabled": true, "sources": { "helpdesk": false } } })
            ),
            Ok(Patch {
                enabled: Some(true),
                helpdesk: Some(false),
                ..Patch::default()
            })
        );
    }

    #[test]
    fn a_signals_patch_takes_the_kinds_given() {
        let read = |body: &Value| {
            let mut issues = Issues::default();
            let patch = issues
                .object(body)
                .map(|fields| signals_patch_of(&mut issues, fields));
            issues.finish().is_ok().then_some(patch).flatten()
        };
        assert_eq!(read(&json!({})), Some(signals::Patch::default()));
        assert_eq!(
            read(&json!({ "signals": { "kinds": { "support_late": false } } })),
            Some(signals::Patch {
                kinds: vec![(Kind::SupportLate, false)],
                usage_people: None,
            })
        );
        assert_eq!(
            read(&json!({ "signals": { "usagePeople": true } })).and_then(|p| p.usage_people),
            Some(true)
        );
        assert_eq!(
            read(&json!({ "signals": { "kinds": { "support_late": 0 } } })),
            None
        );
    }

    #[test]
    fn a_patch_takes_every_source() {
        for source in auto_add::Source::ALL {
            let body = json!({ "autoAdd": { "sources": { source.key(): true } } });
            let patch = read_patch(&body).expect("a valid patch");
            assert_ne!(patch, Patch::default(), "{}", source.key());
            let on = Settings::default().merged(&Patch {
                enabled: Some(true),
                ..patch
            });
            assert!(on.covers(source), "{}", source.key());
        }
    }

    #[test]
    fn a_patch_refuses_what_is_not_a_boolean() {
        assert!(read_patch(&json!({ "autoAdd": { "enabled": "yes" } })).is_err());
        assert!(read_patch(&json!({ "autoAdd": { "sources": { "email": 1 } } })).is_err());
        assert!(read_patch(&json!({ "autoAdd": true })).is_err());
    }
}
