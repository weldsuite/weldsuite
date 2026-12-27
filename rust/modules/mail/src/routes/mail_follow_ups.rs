//! `/api/mail-follow-ups`: "remind me if nobody replies" on a sent mail
//! ([`weldsuite_mail_domain::follow_ups`]). Setting one points the
//! workspace's due index at its time, for the sweep
//! ([`crate::cron::follow_ups`]).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use http::HeaderMap;
use serde_json::Value;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{EMAIL_FOLLOW_UP_CANCELLED, EMAIL_FOLLOW_UP_CREATED};
use weldsuite_catalogs::permission_keys::{MESSAGES_CREATE, MESSAGES_READ, MESSAGES_UPDATE};
use weldsuite_kit::validation::{Format, Presence, Text};
use weldsuite_kit::{Created, Data, NoContent};
use weldsuite_mail_domain::access::check_account_access;
use weldsuite_mail_domain::follow_ups::{
    FOLLOW_UP_KIND, MAX_AHEAD, cancel_follow_up, event_data, find_message, follow_up_json,
    set_follow_up, thread_follow_up,
};
use weldsuite_mail_domain::outbound::clock::parse_iso;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::routes::mail_labels::NO_ACCESS;
use crate::util::{MailError, answer, validate, validate_query};
use crate::{Caller, MailState};

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    // Whoever may send mail may be reminded of it.
    let write = || gate.require([MESSAGES_CREATE, MESSAGES_UPDATE]);
    Router::new()
        .route(
            "/mail-follow-ups",
            get(of_thread).route_layer(gate.require([MESSAGES_READ])),
        )
        .route("/mail-follow-ups", post(create).route_layer(write()))
        .route("/mail-follow-ups/{id}", delete(cancel).route_layer(write()))
        .with_state(state)
}

/// `GET /?accountId=&threadId=`: the caller's open reminder on a thread, or
/// null.
async fn of_thread(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    let input = validate_query(raw.as_deref(), |issues, q| {
        let mut text = |key| {
            issues
                .text(q, key, Presence::Required, Some(1), Some(255))
                .into_option()
                .unwrap_or_default()
        };
        (text("accountId"), text("threadId"))
    });
    let (account, thread) = match input {
        Ok(input) => input,
        Err(error) => return error.respond(""),
    };
    let result = async {
        if !check_account_access(&caller.db, &account, &caller.user_id).await? {
            return Err(MailError::forbidden(NO_ACCESS));
        }
        let found = thread_follow_up(&caller.db, &account, &thread, &caller.user_id).await?;
        let found = found.as_ref().map(follow_up_json).transpose()?;
        Ok(Data(found.unwrap_or(Value::Null)).into_response())
    }
    .await;
    answer(result, "Failed to read the reminder")
}

/// `POST /`: `{ messageId, remindAt }`. The caller's open reminder on the
/// thread, if there is one, moves to this mail and time.
async fn create(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, body| {
        let message = issues
            .text(body, "messageId", Presence::Required, Some(1), Some(30))
            .into_option()
            .unwrap_or_default();
        let remind_at = issues
            .text_with(
                body,
                "remindAt",
                Presence::Required,
                Text {
                    format: Some(Format::Datetime),
                    ..Text::default()
                },
            )
            .into_option()
            .and_then(|at| parse_iso(&at))
            .unwrap_or_default();
        (message, remind_at)
    });
    let (message_id, remind_at) = match input {
        Ok(input) => input,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let Some((message, sent)) = find_message(&caller.db, &message_id).await? else {
            return Err(MailError::not_found("Message", None));
        };
        if !check_account_access(&caller.db, &message.account_id, &caller.user_id).await? {
            return Err(MailError::forbidden(NO_ACCESS));
        }
        if !sent {
            return Err(MailError::bad_request(
                "A reminder can only be set on mail you sent",
            ));
        }
        let now = OffsetDateTime::now_utc();
        let remind_at =
            OffsetDateTime::from_unix_timestamp_nanos(i128::from(remind_at) * 1_000_000)
                .unwrap_or(OffsetDateTime::UNIX_EPOCH);
        if remind_at <= now {
            return Err(MailError::bad_request(
                "Reminder time must be in the future",
            ));
        }
        if remind_at > now + MAX_AHEAD {
            return Err(MailError::bad_request(
                "Reminder time must be within a year",
            ));
        }
        if message.goes_out_at.is_some_and(|at| remind_at <= at) {
            return Err(MailError::bad_request(
                "Reminder time must be after the email is sent",
            ));
        }
        let row = set_follow_up(&caller.db, &message, &caller.user_id, remind_at, now).await?;
        if let Some(master) = caller.bindings.master(&state) {
            weldsuite_db::due_index::mark_due(
                &master,
                FOLLOW_UP_KIND,
                &caller.workspace_id,
                remind_at,
            )
            .await;
        }
        caller.publish(&state, EMAIL_FOLLOW_UP_CREATED, &row.id, &event_data(&row));
        Ok(Created(follow_up_json(&row)?).into_response())
    }
    .await;
    answer(result, "Failed to set the reminder")
}

/// `DELETE /:id`: the caller's own open reminder.
async fn cancel(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let now = OffsetDateTime::now_utc();
        let Some(row) = cancel_follow_up(&caller.db, &id, &caller.user_id, now).await? else {
            return Err(MailError::not_found("Reminder", None));
        };
        caller.publish(
            &state,
            EMAIL_FOLLOW_UP_CANCELLED,
            &row.id,
            &event_data(&row),
        );
        Ok(NoContent.into_response())
    }
    .await;
    answer(result, "Failed to remove the reminder")
}

#[cfg(test)]
mod tests;
