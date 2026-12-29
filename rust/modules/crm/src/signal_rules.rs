//! `/api/crm-signals/rules`: the rules a workspace writes itself for the
//! WeldCRM Inbox (ADR CRM-012), on [`weldsuite_crm_domain::signals::rules`].
//!
//! Whoever may see the Inbox reads them, since its rows and filter name them;
//! changing them takes `settings:manage`. A saved rule is checked at once, so
//! its author sees what it finds, and then once a day.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::CRM_SETTINGS_UPDATED;
use weldsuite_crm_domain::signals::rules::{self, MAX_DAYS, MAX_RULES, Record, Rule, Trigger};
use weldsuite_crm_domain::signals::store::{self, Change};
use weldsuite_crm_domain::signals::{Action, load_settings, save_rules};
use weldsuite_db::due_index::mark_due;
use weldsuite_kit::validation::{Issues, Number, Presence};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};

use crate::{Answer, Caller, CrmState, answer, validate};

const LOG: &str = "crm-inbox-rules";
/// A rule suggests one of these; "open the record" is always there.
const ACTIONS: &[&str] = &["email", "task", "call"];
const MAX_AMOUNT: f64 = 1e12;

/// The rule a body describes. `None` only beside an issue.
fn read_rule(issues: &mut Issues, fields: &Map<String, Value>, id: &str) -> Option<Rule> {
    let name = issues
        .text(fields, "name", Presence::Required, Some(1), Some(80))
        .into_option();
    let enabled = issues
        .boolean(fields, "enabled", Presence::Optional)
        .into_option();
    let trigger = issues
        .choice(fields, "trigger", Presence::Required, Trigger::NAMES)
        .into_option();
    #[allow(clippy::cast_precision_loss)] // 365
    let days = issues
        .whole_number(
            fields,
            "days",
            Presence::Required,
            Number {
                min: Some(1.0),
                max: Some(MAX_DAYS as f64),
                ..Number::default()
            },
        )
        .into_option();
    let action = issues
        .choice(fields, "action", Presence::Required, ACTIONS)
        .into_option();
    let record = issues
        .choice(fields, "record", Presence::Nullish, &["company", "person"])
        .into_option();
    let min_amount = issues
        .whole_number(
            fields,
            "minAmount",
            Presence::Nullish,
            Number {
                min: Some(0.0),
                max: Some(MAX_AMOUNT),
                ..Number::default()
            },
        )
        .into_option();
    let mut optional = |key: &str, max: usize| {
        issues
            .text(fields, key, Presence::Nullish, None, Some(max))
            .into_option()
            .map(|text| text.trim().to_owned())
            .filter(|text| !text.is_empty())
    };
    let rule = Rule {
        field_id: optional("fieldId", 30),
        company_status: optional("companyStatus", 30),
        pipeline_id: optional("pipelineId", 30),
        subject: optional("subject", 200),
        body: optional("body", 5000),
        id: id.to_owned(),
        name: name?.trim().to_owned(),
        enabled: enabled.unwrap_or(true),
        trigger: Trigger::parse(&trigger?)?,
        days: days?,
        record: record
            .and_then(|record| Record::parse(&record))
            .unwrap_or(Record::Company),
        min_amount,
        action: Action::parse(&action?)?,
    };
    Some(rule.normalized())
}

/// The body's rule, with what only the database knows checked.
async fn rule_of(caller: &Caller, headers: &HeaderMap, body: &Bytes, id: &str) -> Answer<Rule> {
    let mut rule = validate(headers, body, |issues, fields| {
        read_rule(issues, fields, id)
    })?
    .ok_or_else(ApiError::internal)?;
    if rule.name.is_empty() {
        return Err(ApiError::bad_request("Give the rule a name").into());
    }
    if rule.trigger == Trigger::DateNear {
        let record = match &rule.field_id {
            Some(field) => rules::record_of_date_field(&caller.db, field).await?,
            None => None,
        };
        let Some(record) = record else {
            return Err(
                ApiError::bad_request("Choose a date field of companies, people or deals").into(),
            );
        };
        rule.record = record;
        rule = rule.normalized();
    }
    Ok(rule)
}

/// Stores the rules and tells the platform the Inbox's settings changed.
async fn store_rules(state: &CrmState, caller: &Caller, next: Vec<Rule>) -> Answer<()> {
    let row_id = save_rules(&caller.db, next, &generate_id("ws")).await?;
    caller.publish(
        state,
        CRM_SETTINGS_UPDATED,
        &row_id,
        &json!({ "id": row_id, "section": "inboxRules" }),
    );
    Ok(())
}

fn publish(state: &CrmState, caller: &Caller, changes: &[Change]) {
    for change in changes {
        caller.publish(state, change.event(), &change.row.id, &change.event_data());
    }
}

/// Looks at a saved rule right away, and has the daily check come by.
async fn apply(state: &CrmState, caller: &Caller, rule: &Rule, now: OffsetDateTime) -> Answer<()> {
    if rule.enabled
        && let Some(master) = caller.master.as_ref().or(state.master.as_ref())
    {
        let workspace = &caller.workspace_id;
        mark_due(master, rules::DUE_KIND, workspace, now).await;
        mark_due(master, store::DUE_KIND, workspace, now).await;
    }
    let changes = rules::check_one(&caller.db, rule, now).await?;
    publish(state, caller, &changes);
    Ok(())
}

/// `GET /api/crm-signals/rules`.
pub(crate) async fn list(caller: Caller) -> Response {
    let result = async {
        let rules = load_settings(&caller.db).await?.rules;
        let rows: Vec<Value> = rules.iter().map(Rule::to_json).collect();
        Ok(Data(rows).into_response())
    }
    .await;
    answer(result, LOG, "Failed to list the Inbox rules")
}

/// `POST /api/crm-signals/rules/preview`: how many records a rule would be
/// about now, before it is saved.
pub(crate) async fn preview(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    let result = async {
        let rule = rule_of(&caller, &headers, &body, "preview").await?;
        let matches = rules::count(&caller.db, &rule, OffsetDateTime::now_utc()).await?;
        Ok(Data(json!({ "matches": matches, "shown": rules::MAX_WAITING })).into_response())
    }
    .await;
    answer(result, LOG, "Failed to try out the Inbox rule")
}

/// `POST /api/crm-signals/rules`.
pub(crate) async fn create(
    State(state): State<CrmState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let rule = rule_of(&caller, &headers, &body, &generate_id("crul")).await?;
        let mut next = load_settings(&caller.db).await?.rules;
        if next.len() >= MAX_RULES {
            return Err(ApiError::conflict("The Inbox can have at most 20 rules").into());
        }
        next.push(rule.clone());
        store_rules(&state, &caller, next).await?;
        apply(&state, &caller, &rule, OffsetDateTime::now_utc()).await?;
        Ok(Created(rule.to_json()).into_response())
    }
    .await;
    answer(result, LOG, "Failed to save the Inbox rule")
}

/// `PUT /api/crm-signals/rules/:id`: the whole rule. What it watches stays,
/// since its open signals were raised for that.
pub(crate) async fn update(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let mut next = load_settings(&caller.db).await?.rules;
        let Some(stored) = next.iter_mut().find(|rule| rule.id == id) else {
            return Err(ApiError::not_found("Inbox rule", Some(&id)).into());
        };
        // A rule whose date field was deleted can still be switched off.
        let off = validate(&headers, &body, |issues, fields| {
            read_rule(issues, fields, &id)
        })?
        .is_some_and(|rule| !rule.enabled && rule.field_id == stored.field_id);
        let rule = if off && stored.trigger == Trigger::DateNear {
            Rule {
                enabled: false,
                ..stored.clone()
            }
        } else {
            rule_of(&caller, &headers, &body, &id).await?
        };
        if !rule.watches_like(stored) {
            return Err(ApiError::bad_request(
                "What a rule looks for can't be changed. Add a new rule instead",
            )
            .into());
        }
        *stored = rule.clone();
        store_rules(&state, &caller, next).await?;
        apply(&state, &caller, &rule, OffsetDateTime::now_utc()).await?;
        Ok(Data(rule.to_json()).into_response())
    }
    .await;
    answer(result, LOG, "Failed to save the Inbox rule")
}

/// `DELETE /api/crm-signals/rules/:id`: its open signals leave the Inbox;
/// what members handled stays under Done.
pub(crate) async fn remove(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let mut next = load_settings(&caller.db).await?.rules;
        let before = next.len();
        next.retain(|rule| rule.id != id);
        if next.len() == before {
            return Err(ApiError::not_found("Inbox rule", Some(&id)).into());
        }
        store_rules(&state, &caller, next).await?;
        let changes = rules::stop(&caller.db, &id, OffsetDateTime::now_utc()).await?;
        publish(&state, &caller, &changes);
        Ok(NoContent.into_response())
    }
    .await;
    answer(result, LOG, "Failed to delete the Inbox rule")
}
