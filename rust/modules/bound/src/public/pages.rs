//! The portal's pages (`/pages/*`): unsubscribe, preferences and the double
//! opt-in confirmation, as JSON. The portal's Node server calls them with the
//! reader's address, user agent and language; the token is the credential.

use std::collections::HashMap;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use weldsuite_bound_domain::consent::{
    self, ConfirmOutcome, Source, SubscribeOutcome, SubscribeRequest,
};
use weldsuite_bound_domain::email::mask_email;
use weldsuite_bound_domain::engagement;
use weldsuite_bound_domain::tokens::{self, TokenKind};
use weldsuite_catalogs::entity_events::{
    BOUND_SUBSCRIPTION_CONFIRMED, BOUND_SUBSCRIPTION_SUBSCRIBED,
};
use weldsuite_db::{Tenant, orm};
use weldsuite_events::publish_entity_event;
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::{
    bound_campaigns, bound_sends, bound_settings, bound_subscriptions, bound_topics,
};

use super::{
    client_ip, contact_evidence, limited, missing, open_tenant, publish_unsubscribed,
    system_context, verified,
};
use crate::{BoundState, Refusal, answer, validate};

const PAGE_LIMIT_PER_MINUTE: i64 = 60;
const REASON_MAX: usize = 255;

pub(super) fn routes() -> Router<BoundState> {
    Router::new()
        .route(
            "/pages/unsubscribe/{t}",
            get(get_unsubscribe).post(post_unsubscribe),
        )
        .route(
            "/pages/preferences/{t}",
            get(get_preferences).put(put_preferences),
        )
        .route("/pages/confirm/{token}", post(post_confirm))
}

/// The workspace's name from the master registry; empty when unknown.
pub(super) async fn workspace_name(state: &BoundState, tenant: &Tenant) -> String {
    if let Some(master) = &state.master
        && let Ok(Some(row)) = workspaces::Entity::find_by_id(&tenant.workspace_id)
            .one(&orm(master))
            .await
    {
        return row.name;
    }
    String::new()
}

async fn workspace_card(
    state: &BoundState,
    tenant: &Tenant,
    settings: Option<&bound_settings::Model>,
) -> Value {
    let name = workspace_name(state, tenant).await;
    let name = if name.is_empty() {
        settings
            .and_then(|s| s.from_name.clone())
            .unwrap_or_default()
    } else {
        name
    };
    json!({
        "name": name,
        "logoUrl": settings.and_then(|s| s.brand_logo_url.clone()),
        "color": settings.and_then(|s| s.brand_color.clone()),
    })
}

/// Who a page token is for.
struct PageToken {
    tenant: Tenant,
    person_id: String,
    /// The send, for a `u` token.
    send: Option<bound_sends::Model>,
}

async fn page_token(state: &BoundState, token: &str) -> Result<PageToken, Refusal> {
    if let Ok(parts) = verified(state, TokenKind::Unsubscribe, token) {
        let tenant = open_tenant(state, &parts.workspace_id).await?;
        let send = bound_sends::Entity::find_by_id(&parts.id)
            .one(&orm(&tenant.db))
            .await?
            .ok_or_else(missing)?;
        return Ok(PageToken {
            person_id: send.person_id.clone(),
            send: Some(send),
            tenant,
        });
    }
    let parts = verified(state, TokenKind::Preferences, token)?;
    let tenant = open_tenant(state, &parts.workspace_id).await?;
    Ok(PageToken {
        person_id: parts.id,
        send: None,
        tenant,
    })
}

async fn guard(state: &BoundState, headers: &HeaderMap, route: &str) -> Option<Response> {
    let ip = client_ip(headers, state.trusted_proxies);
    limited(
        state,
        &format!("{route}:ip:{}", ip.as_deref().unwrap_or("unknown")),
        PAGE_LIMIT_PER_MINUTE,
        60,
    )
    .await
}

/// The unsubscribe and preferences pages' data.
async fn page_json(state: &BoundState, page: &PageToken) -> Result<Value, Refusal> {
    let conn = orm(&page.tenant.db);
    let subscriptions = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.eq(&page.person_id))
        .all(&conn)
        .await?;
    let email = page
        .send
        .as_ref()
        .map(|send| send.email.clone())
        .or_else(|| subscriptions.first().map(|row| row.email.clone()))
        .ok_or_else(missing)?;
    let status: HashMap<&str, &str> = subscriptions
        .iter()
        .map(|row| (row.topic_id.as_str(), row.status.as_str()))
        .collect();
    let topics = bound_topics::Entity::find()
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .order_by_asc(bound_topics::Column::Position)
        .order_by_asc(bound_topics::Column::Name)
        .all(&conn)
        .await?;
    let settings = bound_settings::Entity::find().one(&conn).await?;
    let campaign_topic_id = match &page.send {
        Some(send) => bound_campaigns::Entity::find_by_id(&send.campaign_id)
            .one(&conn)
            .await?
            .and_then(|campaign| campaign.topic_id),
        None => None,
    };
    let campaign_topic = campaign_topic_id
        .and_then(|id| topics.iter().find(|topic| topic.id == id))
        .map(|topic| json!({ "id": topic.id, "name": topic.name }));
    let listed: Vec<Value> = topics
        .iter()
        .filter(|topic| topic.visible || status.get(topic.id.as_str()) == Some(&"subscribed"))
        .map(|topic| {
            json!({
                "id": topic.id,
                "name": topic.name,
                "description": topic.description,
                "subscribed": status.get(topic.id.as_str()) == Some(&"subscribed"),
            })
        })
        .collect();
    Ok(json!({
        "workspace": workspace_card(state, &page.tenant, settings.as_ref()).await,
        "email": mask_email(&email),
        "locale": settings.as_ref().and_then(|s| s.locale.clone()),
        "topic": campaign_topic,
        "topics": listed,
    }))
}

// -- GET ---------------------------------------------------------------------

async fn get_unsubscribe(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(get_page(&state, &headers, &token, "pages-u").await)
}

async fn get_preferences(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(get_page(&state, &headers, &token, "pages-p").await)
}

async fn get_page(
    state: &BoundState,
    headers: &HeaderMap,
    token: &str,
    route: &str,
) -> Result<Response, Refusal> {
    if let Some(refused) = guard(state, headers, route).await {
        return Ok(refused);
    }
    let page = page_token(state, token).await?;
    Ok(Data(page_json(state, &page).await?).into_response())
}

// -- POST unsubscribe --------------------------------------------------------

/// `{ scope: "topic" | "all", reason? }`.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct UnsubscribeBody {
    pub(super) all: bool,
    pub(super) reason: Option<String>,
}

fn read_unsubscribe(
    issues: &mut Issues,
    fields: &serde_json::Map<String, Value>,
) -> UnsubscribeBody {
    let scope = issues
        .text(fields, "scope", Presence::Required, Some(1), Some(10))
        .into_option()
        .unwrap_or_default();
    if !scope.is_empty() && scope != "topic" && scope != "all" {
        issues.custom("scope", "Scope must be topic or all");
    }
    let reason = issues
        .text_with(
            fields,
            "reason",
            Presence::Nullish,
            Text::trimmed(None, Some(REASON_MAX)),
        )
        .into_option()
        .filter(|reason| !reason.is_empty());
    UnsubscribeBody {
        all: scope == "all",
        reason,
    }
}

async fn post_unsubscribe(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    body: Bytes,
) -> Response {
    answer(unsubscribe(&state, &headers, &token, &body).await)
}

async fn unsubscribe(
    state: &BoundState,
    headers: &HeaderMap,
    token: &str,
    body: &Bytes,
) -> Result<Response, Refusal> {
    if let Some(refused) = guard(state, headers, "pages-unsub").await {
        return Ok(refused);
    }
    let page = page_token(state, token).await?;
    let input = validate(headers, body, read_unsubscribe)?;
    let conn = orm(&page.tenant.db);
    // The topic the email was sent for; a preferences link has none.
    let topic = match &page.send {
        Some(send) if !input.all => bound_campaigns::Entity::find_by_id(&send.campaign_id)
            .one(&conn)
            .await?
            .and_then(|campaign| campaign.topic_id),
        _ => None,
    };
    let evidence = contact_evidence(state, headers, Source::PreferenceCentre, None);
    let changed = consent::unsubscribe(
        &page.tenant.db,
        &page.person_id,
        topic.as_deref(),
        input.reason.as_deref(),
        &evidence,
    )
    .await?;
    if let Some(send) = &page.send {
        engagement::note_unsubscribed(&page.tenant.db, &send.id).await?;
    }
    publish_unsubscribed(state, &page.tenant, &changed);
    Ok(Data(json!({ "status": "unsubscribed" })).into_response())
}

// -- PUT preferences ---------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Choice {
    pub(super) id: String,
    pub(super) subscribed: bool,
}

/// What a preferences save does.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Plan {
    pub(super) unsubscribe: Vec<String>,
    pub(super) resubscribe: Vec<String>,
}

/// Why a preferences save is refused: a topic the person was never
/// subscribed to (or can no longer be, after a hard bounce or a complaint).
#[derive(Debug, PartialEq, Eq)]
pub(super) struct NotAllowed(pub(super) String);

/// The rules of the preference centre. `existing` is the person's
/// `(topic id, status)` rows. Turning a topic off is always fine. Turning one
/// on is only for a topic the person left themselves: a never-subscribed,
/// cleaned or complained topic needs a real opt-in.
pub(super) fn plan_preferences(
    existing: &[(String, String)],
    choices: &[Choice],
) -> Result<Plan, NotAllowed> {
    let status = |topic: &str| {
        existing
            .iter()
            .find(|(id, _)| id == topic)
            .map(|(_, status)| status.as_str())
    };
    let mut plan = Plan::default();
    for choice in choices {
        match (choice.subscribed, status(&choice.id)) {
            (false, Some("subscribed" | "pending")) => plan.unsubscribe.push(choice.id.clone()),
            (true, Some("unsubscribed")) => plan.resubscribe.push(choice.id.clone()),
            (true, Some("subscribed" | "pending")) | (false, _) => {}
            (true, _) => return Err(NotAllowed(choice.id.clone())),
        }
    }
    Ok(plan)
}

fn read_preferences(issues: &mut Issues, fields: &serde_json::Map<String, Value>) -> Vec<Choice> {
    issues
        .list(
            fields,
            "topics",
            Presence::Required,
            None,
            Some(200),
            |issues, item| {
                let object = issues.object(item)?;
                let id = issues.string(object, "id", true, Some(1), Some(30))?;
                let subscribed = issues
                    .boolean(object, "subscribed", Presence::Required)
                    .into_option()?;
                Some(Choice { id, subscribed })
            },
        )
        .into_option()
        .unwrap_or_default()
}

async fn put_preferences(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    body: Bytes,
) -> Response {
    answer(save_preferences(&state, &headers, &token, &body).await)
}

async fn save_preferences(
    state: &BoundState,
    headers: &HeaderMap,
    token: &str,
    body: &Bytes,
) -> Result<Response, Refusal> {
    if let Some(refused) = guard(state, headers, "pages-prefs").await {
        return Ok(refused);
    }
    let page = page_token(state, token).await?;
    let choices = validate(headers, body, read_preferences)?;
    let db = &page.tenant.db;
    let existing_rows = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.eq(&page.person_id))
        .all(&orm(db))
        .await?;
    let email = existing_rows.first().map(|row| row.email.clone());
    let existing: Vec<(String, String)> = existing_rows
        .into_iter()
        .map(|row| (row.topic_id, row.status))
        .collect();
    let plan = plan_preferences(&existing, &choices).map_err(|_| {
        Refusal::from(ApiError::conflict(
            "You can only subscribe again to topics you were subscribed to before",
        ))
    })?;
    let evidence = contact_evidence(state, headers, Source::PreferenceCentre, None);
    for topic in &plan.unsubscribe {
        let changed = consent::unsubscribe(
            db,
            &page.person_id,
            Some(topic),
            Some("preferences"),
            &evidence,
        )
        .await?;
        publish_unsubscribed(state, &page.tenant, &changed);
    }
    if let Some(email) = email {
        let context = system_context(&page.tenant);
        for topic in &plan.resubscribe {
            // Consent was given before: no new confirmation mail.
            let outcome = consent::subscribe(
                db,
                SubscribeRequest {
                    workspace_id: &page.tenant.workspace_id,
                    person_id: &page.person_id,
                    email: &email,
                    topic_id: topic,
                    double_opt_in: false,
                    evidence: &evidence,
                    confirm_token: None,
                },
            )
            .await?;
            if let SubscribeOutcome::Subscribed(row) = outcome {
                publish_entity_event(
                    &state.events,
                    &context,
                    BOUND_SUBSCRIPTION_SUBSCRIBED,
                    &row.id,
                    &consent::subscription_event_data(&row),
                );
            }
        }
    }
    Ok(Data(page_json(state, &page).await?).into_response())
}

// -- POST confirm ------------------------------------------------------------

fn confirmation(
    status: &str,
    workspace: &Value,
    locale: Option<&str>,
    topics: &[Value],
) -> Response {
    Data(json!({
        "status": status,
        "workspace": workspace,
        "locale": locale,
        "topics": topics,
    }))
    .into_response()
}

/// A token that is not one of ours, or whose workspace is gone: `invalid`,
/// with 200, so the page can say so.
fn invalid_confirmation() -> Response {
    Data(json!({ "status": "invalid", "topics": [] })).into_response()
}

async fn post_confirm(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(confirm(&state, &headers, &token).await)
}

async fn confirm(
    state: &BoundState,
    headers: &HeaderMap,
    token: &str,
) -> Result<Response, Refusal> {
    if let Some(refused) = guard(state, headers, "pages-confirm").await {
        return Ok(refused);
    }
    let Some((workspace_id, _)) = tokens::parse_confirm_token(token) else {
        return Ok(invalid_confirmation());
    };
    let tenant = match open_tenant(state, &workspace_id).await {
        Ok(tenant) => tenant,
        Err(Refusal::Response(response)) if response.status() == http::StatusCode::NOT_FOUND => {
            return Ok(invalid_confirmation());
        }
        Err(other) => return Err(other),
    };
    let evidence = contact_evidence(state, headers, Source::Form, Some("double opt-in"));
    let outcome = consent::confirm(&tenant.db, token, &evidence).await?;
    let conn = orm(&tenant.db);
    let settings = bound_settings::Entity::find().one(&conn).await?;
    let workspace = workspace_card(state, &tenant, settings.as_ref()).await;
    let locale = settings.as_ref().and_then(|s| s.locale.clone());
    match outcome {
        ConfirmOutcome::Confirmed(rows) => {
            let context = system_context(&tenant);
            for row in &rows {
                publish_entity_event(
                    &state.events,
                    &context,
                    BOUND_SUBSCRIPTION_CONFIRMED,
                    &row.id,
                    &consent::subscription_event_data(row),
                );
            }
            let topics: Vec<Value> = bound_topics::Entity::find()
                .filter(bound_topics::Column::Id.is_in(rows.iter().map(|row| row.topic_id.clone())))
                .order_by_asc(bound_topics::Column::Position)
                .all(&conn)
                .await?
                .into_iter()
                .map(|topic| json!({ "id": topic.id, "name": topic.name }))
                .collect();
            Ok(confirmation(
                "confirmed",
                &workspace,
                locale.as_deref(),
                &topics,
            ))
        }
        ConfirmOutcome::Expired => Ok(confirmation("expired", &workspace, locale.as_deref(), &[])),
        ConfirmOutcome::Invalid => Ok(confirmation("invalid", &workspace, locale.as_deref(), &[])),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    fn rows(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items
            .iter()
            .map(|(id, status)| ((*id).to_owned(), (*status).to_owned()))
            .collect()
    }

    fn choice(id: &str, subscribed: bool) -> Choice {
        Choice {
            id: id.to_owned(),
            subscribed,
        }
    }

    #[test]
    fn turning_a_topic_off_always_works() {
        let plan = plan_preferences(
            &rows(&[("a", "subscribed"), ("b", "pending"), ("c", "unsubscribed")]),
            &[
                choice("a", false),
                choice("b", false),
                choice("c", false),
                choice("zzz", false),
            ],
        )
        .unwrap();
        assert_eq!(plan.unsubscribe, vec!["a", "b"]);
        assert!(plan.resubscribe.is_empty());
    }

    #[test]
    fn only_a_topic_the_person_left_can_be_turned_back_on() {
        let existing = rows(&[("a", "unsubscribed"), ("b", "subscribed")]);
        let plan = plan_preferences(&existing, &[choice("a", true), choice("b", true)]).unwrap();
        assert_eq!(plan.resubscribe, vec!["a"]);
        assert!(plan.unsubscribe.is_empty());
        // never subscribed
        assert_eq!(
            plan_preferences(&existing, &[choice("new", true)]),
            Err(NotAllowed("new".to_owned()))
        );
        // a hard bounce or a complaint needs a real opt-in
        for status in ["cleaned", "complained"] {
            assert!(plan_preferences(&rows(&[("a", status)]), &[choice("a", true)]).is_err());
        }
    }

    #[test]
    fn unsubscribe_from_everything_is_all_topics_off() {
        let existing = rows(&[("a", "subscribed"), ("b", "subscribed")]);
        let plan = plan_preferences(&existing, &[choice("a", false), choice("b", false)]).unwrap();
        assert_eq!(plan.unsubscribe, vec!["a", "b"]);
    }

    #[test]
    fn the_unsubscribe_body_is_checked() {
        let read = |value: Value| {
            let mut issues = Issues::default();
            let object = value.as_object().unwrap().clone();
            let body = read_unsubscribe(&mut issues, &object);
            (body, issues.finish().is_ok())
        };
        let (body, ok) = read(json!({"scope": "all", "reason": " too_many "}));
        assert!(ok);
        assert_eq!(
            body,
            UnsubscribeBody {
                all: true,
                reason: Some("too_many".to_owned())
            }
        );
        let (body, ok) = read(json!({"scope": "topic"}));
        assert!(ok);
        assert!(!body.all && body.reason.is_none());
        assert!(!read(json!({"scope": "everything"})).1);
        assert!(!read(json!({})).1);
        assert!(!read(json!({"scope": "topic", "reason": "x".repeat(256)})).1);
    }
}
