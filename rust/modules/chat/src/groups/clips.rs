//! `/api/chat-clips` (`routes/chat-clips/index.ts`): a voice or video
//! clip's transcript, kept on the clip attachment of its message and made
//! by [`crate::ClipTranscriptionJob`].

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{patch, post};
use http::HeaderMap;
use serde_json::{Map, Value, json};
use weldsuite_ai::Ai;
use weldsuite_catalogs::entity_events::CHAT_MESSAGE_UPDATED;
use weldsuite_chat_domain::can_access_channel;
use weldsuite_chat_domain::publish::object;
use weldsuite_kit::validation::{Field, Presence};
use weldsuite_kit::{ApiError, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::JobRequest;

use crate::ChatState;
use crate::access::{Caller, ChatError, ChatResult, answer, validate};
use crate::clip_transcription::{
    CLIP_TRANSCRIPTION_JOB, ClipRun, announce, attachments_of, clip_call, clip_index, clip_key,
    clip_mime, save_attachments,
};
use crate::groups::channels::read_transcript;

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<ChatState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/{id}",
            post(transcribe).route_layer(gate.require(["messages:create"])),
        )
        .route(
            "/{id}/{message_id}/transcript",
            patch(update_transcript).route_layer(gate.require(["messages:update"])),
        )
}

/// The message's attachments and the index of the clip `attachment_id`.
async fn clip_of(
    caller: &Caller,
    channel_id: &str,
    message_id: &str,
    attachment_id: &str,
) -> ChatResult<(Vec<Value>, usize)> {
    if !can_access_channel(&caller.db, channel_id, &caller.user_id, None).await? {
        return Err(ChatError::forbidden(
            "You do not have access to this channel",
        ));
    }
    let Some(attachments) = attachments_of(&caller.db, channel_id, message_id).await? else {
        return Err(ChatError::not_found("Message", Some(message_id)));
    };
    let Some(index) = clip_index(&attachments, attachment_id) else {
        return Err(ChatError::not_found("Clip attachment", Some(attachment_id)));
    };
    Ok((attachments, index))
}

/// `POST /:channelId`: transcribe a clip. The clip is marked `processing`
/// and a [`ClipTranscriptionJob`](crate::ClipTranscriptionJob) run makes the
/// transcript; the channel hears of each change. 503 when the install has no
/// AI, no jobs or no file store (the platform hides the button then:
/// `chat-clip-transcription`), 409 while one runs or once it is made (a
/// failed one may be retried), 402 when the wallet is empty.
async fn transcribe(
    State(state): State<ChatState>,
    caller: Caller,
    Path(channel_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, body| {
        let message = issues
            .string(body, "messageId", true, None, None)
            .unwrap_or_default();
        let attachment = issues
            .string(body, "attachmentId", true, None, None)
            .unwrap_or_default();
        (message, attachment)
    });
    let (message_id, attachment_id) = match input {
        Ok(input) => input,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let (mut attachments, index) = clip_of(&caller, &channel_id, &message_id, &attachment_id).await?;
        let ai = state.ai.clone().filter(Ai::enabled);
        let public_url = caller
            .env(&state, "R2_PUBLIC_URL")
            .filter(|url| !url.is_empty())
            .map(str::to_owned);
        let (Some(ai), Some(jobs), Some(public_url), Some(_)) =
            (ai, state.jobs.clone(), public_url, caller.public_store(&state))
        else {
            return Err(ChatError::api(ApiError::unavailable(
                "Transcription is not configured",
            )));
        };
        let clip = &attachments[index];
        match clip["transcript"]["status"].as_str() {
            Some("pending" | "processing") => {
                return Err(ChatError::conflict("This clip is already being transcribed"));
            }
            Some("completed") => {
                return Err(ChatError::conflict("This clip already has a transcript"));
            }
            _ => {}
        }
        // The upload's own folder for this workspace (`POST /upload`).
        let org = caller
            .clerk_org_id
            .clone()
            .filter(|o| !o.is_empty())
            .or_else(|| caller.org_id.clone().filter(|o| !o.is_empty()))
            .unwrap_or_default();
        let file_key = clip["url"]
            .as_str()
            .and_then(|url| clip_key(url, &public_url, &org));
        let mime_type = clip["mimeType"].as_str().and_then(clip_mime);
        let (Some(file_key), Some(mime_type)) = (file_key, mime_type) else {
            return Err(ChatError::bad_request(
                "This clip's file is not stored in this workspace",
            ));
        };
        let call = clip_call(
            &caller.workspace_id,
            &caller.user_id,
            caller.db.clone(),
            caller.master().cloned(),
        );
        ai.assert_credits(&call)
            .await
            .map_err(|error| ChatError::api(error.into_api_error()))?;
        let run = ClipRun {
            workspace_id: caller.workspace_id.clone(),
            clerk_org_id: caller.clerk_org_id.clone().filter(|o| !o.is_empty()),
            user_id: caller.user_id.clone(),
            channel_id: channel_id.clone(),
            message_id: message_id.clone(),
            attachment_id: attachment_id.clone(),
            file_key,
            mime_type,
            file_name: clip["fileName"].as_str().unwrap_or("clip").to_owned(),
            run_id: generate_id("ctr"),
        };
        let request = JobRequest {
            name: CLIP_TRANSCRIPTION_JOB.to_owned(),
            key: run.job_key(),
            payload: serde_json::to_value(&run).map_err(|error| {
                tracing::error!(%error, "[app-api/chat-clips] payload");
                ChatError::api(ApiError::internal())
            })?,
            delay: None,
        };
        // Marked, and announced, before the run starts: a run that ends at once
        // stores and announces its result after this, so neither the stored
        // transcript nor what clients show goes back to processing.
        let realtime = Caller::realtime(&state);
        let processing = json!({ "status": "processing" });
        let previous = attachments[index].get("transcript").cloned();
        if let Some(Value::Object(clip)) = attachments.get_mut(index) {
            clip.insert("transcript".to_owned(), processing.clone());
        }
        save_attachments(&caller.db, &message_id, attachments.clone()).await?;
        announce(
            &realtime,
            &state.events,
            &caller.events,
            &channel_id,
            &message_id,
            &attachment_id,
            &processing,
        )
        .await;
        if let Err(error) = jobs.start_boxed(request).await {
            tracing::error!(%error, "[app-api/chat-clips] could not start the transcription");
            if let Some(Value::Object(clip)) = attachments.get_mut(index) {
                match &previous {
                    Some(previous) => clip.insert("transcript".to_owned(), previous.clone()),
                    None => clip.remove("transcript"),
                };
            }
            save_attachments(&caller.db, &message_id, attachments).await?;
            // `null`: the clip has no transcript again.
            announce(
                &realtime,
                &state.events,
                &caller.events,
                &channel_id,
                &message_id,
                &attachment_id,
                &previous.unwrap_or(Value::Null),
            )
            .await;
            return Err(ChatError::api(ApiError::unavailable(
                "Transcription is not configured",
            )));
        }
        Ok(Data(json!({ "messageId": message_id, "attachmentId": attachment_id, "status": "processing" }))
            .into_response())
    }
    .await;
    answer(result, "Failed to trigger transcription")
}

/// `PATCH /:channelId/:messageId/transcript`: the transcript, from the
/// transcription callback.
async fn update_transcript(
    State(state): State<ChatState>,
    caller: Caller,
    Path((channel_id, message_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, body| {
        let attachment = issues
            .string(body, "attachmentId", true, None, None)
            .unwrap_or_default();
        let transcript =
            match issues.nested(body, "transcript", Presence::Required, read_transcript) {
                Field::Set(transcript) => transcript,
                _ => Value::Null,
            };
        (attachment, transcript)
    });
    let (attachment_id, transcript) = match input {
        Ok(input) => input,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let (mut attachments, index) = clip_of(&caller, &channel_id, &message_id, &attachment_id).await?;
        if let Some(Value::Object(clip)) = attachments.get_mut(index) {
            clip.insert("transcript".to_owned(), transcript.clone());
        }
        save_attachments(&caller.db, &message_id, attachments).await?;
        let data: Map<String, Value> = object([
            ("messageId", Some(Value::from(message_id.as_str()))),
            ("attachmentId", Some(Value::from(attachment_id.as_str()))),
            ("transcript", Some(transcript.clone())),
        ]);
        Caller::realtime(&state).clip_transcript_updated(&channel_id, data).await;
        caller.publish(
            &state,
            CHAT_MESSAGE_UPDATED,
            &message_id,
            &json!({ "id": message_id, "channelId": channel_id }),
        );
        Ok(Data(json!({ "messageId": message_id, "attachmentId": attachment_id, "transcript": transcript }))
            .into_response())
    }
    .await;
    answer(result, "Failed to update transcript")
}
