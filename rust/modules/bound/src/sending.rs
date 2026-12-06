//! /campaigns/:id/checks, /test, /schedule, /unschedule, /pause, /resume, /cancel, /campaigns/audience-count and GET /sending.
//!
//! Scheduling and the state changes are `weldsuite_bound_domain::send`'s;
//! these handlers check the permission, read the body, publish the entity
//! event after the write and answer `{ data }`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderMap, StatusCode};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_bound_domain::audience::{self, Audience};
use weldsuite_bound_domain::checks::{self, CheckContext, Locale};
use weldsuite_bound_domain::policy::{self, Tier};
use weldsuite_bound_domain::quota;
use weldsuite_bound_domain::send::{self, StateError, TestError, campaign_event_data};
use weldsuite_catalogs::entity_events::{
    BOUND_CAMPAIGN_CANCELLED, BOUND_CAMPAIGN_PAUSED, BOUND_CAMPAIGN_SCHEDULED,
    BOUND_CAMPAIGN_UPDATED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{user_workspaces, users};
use weldsuite_schema::tenant::bound_campaigns;

use crate::{BoundState, Caller, Refusal, answer, validate};

/// Test sends per request.
const MAX_TEST_EMAILS: usize = 5;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_CAMPAIGNS_READ]);
    let update = || gate.require([perm::BOUND_CAMPAIGNS_UPDATE]);
    let send_gate = || gate.require([perm::BOUND_SEND_CREATE]);
    Router::new()
        .route(
            "/campaigns/audience-count",
            post(audience_count).route_layer(read()),
        )
        .route(
            "/campaigns/{id}/checks",
            get(read_checks).route_layer(read()),
        )
        .route(
            "/campaigns/{id}/test",
            post(test_send).route_layer(update()),
        )
        .route(
            "/campaigns/{id}/schedule",
            post(schedule).route_layer(send_gate()),
        )
        .route(
            "/campaigns/{id}/unschedule",
            post(unschedule).route_layer(send_gate()),
        )
        .route(
            "/campaigns/{id}/pause",
            post(pause).route_layer(send_gate()),
        )
        .route(
            "/campaigns/{id}/resume",
            post(resume).route_layer(send_gate()),
        )
        .route(
            "/campaigns/{id}/cancel",
            post(cancel).route_layer(send_gate()),
        )
        .route(
            "/sending",
            get(read_sending).route_layer(gate.require([perm::BOUND_SETTINGS_READ])),
        )
}

#[allow(clippy::result_large_err, reason = "the Err is the ready response")]
fn master_of(state: &BoundState, caller: &Caller) -> Result<PgPool, Refusal> {
    caller
        .master(state)
        .ok_or_else(|| ApiError::unavailable("Sending is not available on this server").into())
}

/// What the checks and the state changes read about the workspace.
struct Setup {
    master: PgPool,
    workspace_name: String,
    sending_enabled: bool,
}

async fn setup(state: &BoundState, caller: &Caller) -> Result<Setup, Refusal> {
    let master = master_of(state, caller)?;
    let workspace_name = send::workspace_name(&master, &caller.workspace_id).await?;
    Ok(Setup {
        master,
        workspace_name,
        sending_enabled: caller.sending_enabled().await,
    })
}

fn context<'a>(state: &'a BoundState, caller: &'a Caller, setup: &'a Setup) -> CheckContext<'a> {
    CheckContext {
        tenant: &caller.db,
        master: &setup.master,
        workspace_id: &caller.workspace_id,
        workspace_name: &setup.workspace_name,
        config: &state.env,
        sending_enabled: setup.sending_enabled,
        now: OffsetDateTime::now_utc(),
    }
}

/// The language of the request's `Accept-Language`, English without one. The
/// error middleware leaves `details` alone, so the check messages are written
/// in it here.
pub(crate) fn locale_of(headers: &HeaderMap) -> Locale {
    headers
        .get(http::header::ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .and_then(Locale::from_accept_language)
        .unwrap_or_default()
}

fn refuse(error: StateError, locale: Locale) -> Refusal {
    match error {
        StateError::NotFound => Refusal::not_found("Campaign", ""),
        StateError::Wrong(status) => ApiError::conflict(format!(
            "The campaign is {status}: this is not possible now"
        ))
        .into(),
        StateError::ChecksFailed(report) => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CHECKS_FAILED",
            "The campaign is not ready to send",
        )
        .with_details(report.localized(locale))
        .into(),
        StateError::NeedsStaff => ApiError::forbidden()
            .with_message("This campaign was paused again: contact support to resume it")
            .into(),
        StateError::Suspended => ApiError::forbidden()
            .with_message("Sending is suspended for this workspace: contact support")
            .into(),
        StateError::Db(error) => Refusal::Database(error),
    }
}

async fn existing(caller: &Caller, id: &str) -> Result<bound_campaigns::Model, Refusal> {
    bound_campaigns::Entity::find_by_id(id.to_owned())
        .filter(bound_campaigns::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?
        .ok_or_else(|| Refusal::not_found("Campaign", id))
}

// ---------------------------------------------------------------------------
// Audience and checks
// ---------------------------------------------------------------------------

async fn audience_count(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(count_audience(&state, &caller, &headers, &body).await)
}

async fn count_audience(
    _state: &BoundState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    let audience = validate(headers, body, |issues, fields| {
        let topic_id = issues
            .text_with(
                fields,
                "topicId",
                Presence::Required,
                Text::trimmed(Some(1), Some(30)),
            )
            .into_option()
            .unwrap_or_default();
        let mut lists = |key: &str| {
            issues
                .list(
                    fields,
                    key,
                    Presence::Nullish,
                    None,
                    Some(100),
                    |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(30))),
                )
                .into_option()
                .unwrap_or_default()
        };
        let list_ids = lists("listIds");
        let exclude_list_ids = lists("excludeListIds");
        Audience {
            topic_id,
            list_ids,
            exclude_list_ids,
        }
    })?;
    match audience::count(&caller.db, &audience).await {
        Ok(count) => Ok(Data(json!({ "count": count })).into_response()),
        Err(DbErr::Custom(message)) => Err(ApiError::bad_request(message).into()),
        Err(error) => Err(error.into()),
    }
}

async fn read_checks(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    answer(run_checks(&state, &caller, &id, locale_of(&headers)).await)
}

async fn run_checks(
    state: &BoundState,
    caller: &Caller,
    id: &str,
    locale: Locale,
) -> Result<Response, Refusal> {
    let campaign = existing(caller, id).await?;
    let setup = setup(state, caller).await?;
    let evaluation = checks::run(&context(state, caller, &setup), &campaign).await?;
    Ok(Data(evaluation.report.localized(locale)).into_response())
}

// ---------------------------------------------------------------------------
// Test sends
// ---------------------------------------------------------------------------

async fn test_send(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(send_tests(&state, &caller, &id, &headers, &body).await)
}

/// The addresses of the workspace's active members, lower case.
async fn member_emails(master: &PgPool, workspace_id: &str) -> Result<Vec<String>, DbErr> {
    let db = orm(master);
    let user_ids: Vec<String> = user_workspaces::Entity::find()
        .select_only()
        .column(user_workspaces::Column::UserId)
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .into_tuple()
        .all(&db)
        .await?;
    if user_ids.is_empty() {
        return Ok(Vec::new());
    }
    let emails: Vec<String> = users::Entity::find()
        .select_only()
        .column(users::Column::Email)
        .filter(users::Column::Id.is_in(user_ids))
        .into_tuple()
        .all(&db)
        .await?;
    Ok(emails
        .into_iter()
        .map(|email| email.trim().to_lowercase())
        .collect())
}

async fn send_tests(
    state: &BoundState,
    caller: &Caller,
    id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let emails = validate(headers, body, |issues, fields| {
        let emails = issues
            .list(
                fields,
                "emails",
                Presence::Required,
                Some(1),
                Some(MAX_TEST_EMAILS),
                |issues, item| issues.item_text(item, Text::trimmed(Some(3), Some(320))),
            )
            .into_option()
            .unwrap_or_default();
        emails
            .into_iter()
            .map(|email| email.to_lowercase())
            .collect::<Vec<_>>()
    })?;
    let campaign = existing(caller, id).await?;
    let setup = setup(state, caller).await?;
    let Some(transport) = state.env.transport.as_ref() else {
        return Err(ApiError::unavailable("Sending is not set up on this installation").into());
    };
    let members = member_emails(&setup.master, &caller.workspace_id).await?;
    let strangers: Vec<&String> = emails.iter().filter(|e| !members.contains(e)).collect();
    if !strangers.is_empty() {
        return Err(
            ApiError::bad_request("Test emails can only go to members of this workspace")
                .with_details(json!({ "emails": strangers }))
                .into(),
        );
    }
    let ctx = context(state, caller, &setup);
    let mut sent = Vec::new();
    let mut failed = Vec::new();
    for email in &emails {
        match send::send_test(&ctx, transport.as_ref(), &campaign, email).await {
            Ok(()) => sent.push(email.clone()),
            Err(TestError::NotReady(message)) => {
                return Err(ApiError::bad_request(message).into());
            }
            Err(TestError::Db(error)) => return Err(Refusal::Database(error)),
            Err(TestError::Submit(error)) => {
                tracing::warn!(%error, "[bound] a test send failed");
                failed.push(json!({ "email": email, "error": error.to_string() }));
            }
        }
    }
    Ok(Data(json!({ "sent": sent, "failed": failed })).into_response())
}

// ---------------------------------------------------------------------------
// State changes
// ---------------------------------------------------------------------------

fn changed(
    caller: &Caller,
    state: &BoundState,
    event: weldsuite_catalogs::entity_events::EventName,
    campaign: &bound_campaigns::Model,
) -> Response {
    caller.publish(state, event, &campaign.id, &campaign_event_data(campaign));
    Data(campaign_view(campaign)).into_response()
}

/// The campaign as the API answers it (no content).
fn campaign_view(campaign: &bound_campaigns::Model) -> Value {
    campaign_event_data(campaign)
}

/// `{ "scheduledAt": ISO | null }`; no body is "now".
fn scheduled_at(headers: &HeaderMap, body: &Bytes) -> Result<Option<OffsetDateTime>, Refusal> {
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(None);
    }
    validate(headers, body, |issues, fields| {
        let text = issues
            .text_with(
                fields,
                "scheduledAt",
                Presence::Nullish,
                Text::trimmed(Some(1), Some(64)),
            )
            .into_option();
        match text {
            None => None,
            Some(text) => {
                if let Ok(at) = OffsetDateTime::parse(&text, &Rfc3339) {
                    Some(at)
                } else {
                    issues.custom(
                        "scheduledAt",
                        "Use a date and time like 2026-12-24T09:00:00Z",
                    );
                    None
                }
            }
        }
    })
}

async fn schedule(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(schedule_campaign(&state, &caller, &id, &headers, &body).await)
}

async fn schedule_campaign(
    state: &BoundState,
    caller: &Caller,
    id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let at = scheduled_at(headers, body)?;
    existing(caller, id).await?;
    let setup = setup(state, caller).await?;
    let campaign = send::schedule(&context(state, caller, &setup), id, at)
        .await
        .map_err(|error| refuse(error, locale_of(headers)))?;
    Ok(changed(caller, state, BOUND_CAMPAIGN_SCHEDULED, &campaign))
}

async fn unschedule(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let campaign = send::unschedule(&caller.db, &id)
                .await
                .map_err(|error| refuse(error, Locale::EN))?;
            Ok(changed(&caller, &state, BOUND_CAMPAIGN_UPDATED, &campaign))
        }
        .await,
    )
}

async fn pause(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let campaign = send::pause(&caller.db, &id)
                .await
                .map_err(|error| refuse(error, Locale::EN))?;
            Ok(changed(&caller, &state, BOUND_CAMPAIGN_PAUSED, &campaign))
        }
        .await,
    )
}

async fn resume(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let master = master_of(&state, &caller)?;
            let campaign = send::resume(&caller.db, &master, &caller.workspace_id, &id, false)
                .await
                .map_err(|error| refuse(error, Locale::EN))?;
            Ok(changed(&caller, &state, BOUND_CAMPAIGN_UPDATED, &campaign))
        }
        .await,
    )
}

async fn cancel(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let campaign = send::cancel(&caller.db, &id)
                .await
                .map_err(|error| refuse(error, Locale::EN))?;
            Ok(changed(
                &caller,
                &state,
                BOUND_CAMPAIGN_CANCELLED,
                &campaign,
            ))
        }
        .await,
    )
}

// ---------------------------------------------------------------------------
// GET /sending
// ---------------------------------------------------------------------------

async fn read_sending(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
) -> Response {
    answer(sending_status(&state, &caller, locale_of(&headers)).await)
}

async fn sending_status(
    state: &BoundState,
    caller: &Caller,
    locale: Locale,
) -> Result<Response, Refusal> {
    let master = master_of(state, caller)?;
    let now = OffsetDateTime::now_utc();
    let row = policy::load(&master, &caller.workspace_id).await?;
    let tier = Tier::of_row(&row.tier);
    let quota = quota::quota(&master, &caller.db, &caller.workspace_id, now).await?;
    let today = now.to_offset(time::UtcOffset::UTC).date();
    let sent_today = if row.sent_day == Some(today) {
        row.sent_today
    } else {
        0
    };
    Ok(Data(json!({
        "tier": tier.as_str(),
        "dailyLimit": policy::effective_daily_limit(tier, row.daily_limit_override),
        "sentToday": sent_today,
        "paused": row.paused_at.is_some(),
        "pauseReason": row
            .pause_reason
            .as_deref()
            .map(|stored| policy::reason_text(locale, stored)),
        "poolConfigured": state.env.transport.is_some(),
        "linkDomain": state.env.link_domain,
        "monthlyAllowance": quota.allowance.monthly,
        "sentThisMonth": quota.used,
    }))
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_body_schedules_now() {
        let headers = HeaderMap::new();
        assert_eq!(scheduled_at(&headers, &Bytes::new()).ok().flatten(), None);
        assert_eq!(
            scheduled_at(&headers, &Bytes::from_static(b"  "))
                .ok()
                .flatten(),
            None
        );
    }

    #[test]
    fn a_failed_check_answers_422_with_the_report() {
        let report = checks::CheckReport {
            ok: false,
            checks: vec![checks::Check {
                key: "subject",
                ok: false,
                message: "Write a subject line".to_owned(),
                msg: None,
            }],
        };
        let Refusal::Response(response) = refuse(StateError::ChecksFailed(report), Locale::EN)
        else {
            panic!("a response");
        };
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[test]
    fn a_wrong_status_is_a_conflict() {
        let Refusal::Response(response) = refuse(StateError::Wrong("sent".to_owned()), Locale::EN)
        else {
            panic!("a response");
        };
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }
}
