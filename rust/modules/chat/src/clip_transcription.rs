//! A voice or video clip's transcript (`POST /api/chat-clips/:channelId`),
//! made by the durable job [`CLIP_TRANSCRIPTION_JOB`]: the clip's file is
//! read from the public store (where `POST /api/chat-messages/upload` put
//! it), sent to the install's transcription model through `weldsuite_ai`
//! (feature `chat`, ADR AI-012; Voxtral on the EU edition), and the
//! transcript is written onto the clip attachment of its message:
//! `completed` with `fullText` and `segments`, or `failed` with
//! `errorMessage`. Each write tells the channel (`clip:transcript:updated`)
//! and publishes `chat_message:updated`.
//!
//! The crate charges the model call to the workspace's credit wallet per
//! second of audio, under a ledger key of the run
//! (`chat-clip:<message>:<attachment>:<run>`), so a retried step is never
//! charged twice. The route checks the wallet before it starts a run.

use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use weldsuite_ai::{Ai, AiCall, Audio, Feature, Task, Tier};
use weldsuite_catalogs::entity_events::CHAT_MESSAGE_UPDATED;
use weldsuite_chat_domain::Realtime;
use weldsuite_chat_domain::publish::object;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource, publish_entity_event};
use weldsuite_ports::{
    BoxFuture, DynFileStore, DynRealtimePublisher, Job, JobContext, JobError, StepRetry, step,
};
use weldsuite_schema::tenant::chat_messages;

use crate::pins::TenantDatabases;

/// The job's name.
pub const CLIP_TRANSCRIPTION_JOB: &str = "chat.clip-transcription";

/// The largest clip the job sends: the upload's own limit.
pub(crate) const MAX_CLIP_BYTES: usize = 50 * 1024 * 1024;

/// The model call, with the clip read again on each attempt.
const TRANSCRIBE_RETRIES: StepRetry = StepRetry::exponential(3, Duration::from_secs(20));
/// The transcript's write.
const DB_RETRIES: StepRetry = StepRetry::exponential(3, Duration::from_secs(5));

/// What a failed run records on the clip; the details are logged.
const FAILED_MESSAGE: &str = "The clip could not be transcribed";

/// One run, as the route starts it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipRun {
    /// `workspaces.id`: the tenant database and the AI call's workspace.
    pub workspace_id: String,
    /// The Clerk org the workspace's entity events are keyed by, if any.
    pub clerk_org_id: Option<String>,
    /// Who asked.
    pub user_id: String,
    pub channel_id: String,
    pub message_id: String,
    pub attachment_id: String,
    /// The clip's object key in the public store.
    pub file_key: String,
    /// Its type without parameters (`audio/webm`).
    pub mime_type: String,
    pub file_name: String,
    /// This run, so a retry after a failure is a run of its own.
    pub run_id: String,
}

impl ClipRun {
    /// The jobs key: one run per request.
    pub fn job_key(&self) -> String {
        format!("{}-{}-{}", self.message_id, self.attachment_id, self.run_id)
    }

    /// The wallet ledger's key for the run's model call.
    fn ledger_key(&self) -> String {
        format!(
            "chat-clip:{}:{}:{}",
            self.message_id, self.attachment_id, self.run_id
        )
    }

    fn event_context(&self) -> EventContext {
        EventContext::from_ids(
            &self.workspace_id,
            self.clerk_org_id.as_deref(),
            &self.user_id,
        )
        .with_source(EventSource::System)
    }
}

/// The AI call a clip's transcription makes, for the route's credit check
/// and the job's model call alike.
pub(crate) fn clip_call(
    workspace_id: &str,
    user_id: &str,
    tenant: PgPool,
    master: Option<PgPool>,
) -> AiCall {
    AiCall::new(workspace_id, Feature::Chat, Task::Transcribe, Tier::Free)
        .user(user_id)
        .tenant(tenant)
        .master(master)
}

/// The clip's object key in the public store: its URL under the store's
/// public address, inside this workspace's chat files
/// (`workspaces/<org>/chat/…`, as the upload writes them). A URL anywhere
/// else is not this workspace's upload and is never read.
pub(crate) fn clip_key(url: &str, public_url: &str, org: &str) -> Option<String> {
    let base = public_url.trim_end_matches('/');
    if base.is_empty() || org.is_empty() {
        return None;
    }
    // A native app posts back the signed link its upload was answered with,
    // on whichever origin it reached. Only the key in it is used.
    let key = match url.split_once("/api/storage/private/") {
        Some((_, signed)) => signed.split('?').next()?,
        None => url.strip_prefix(base)?.strip_prefix('/')?,
    };
    let safe = key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'));
    let traversal = key
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == "..");
    let inside = key
        .strip_prefix(&format!("workspaces/{org}/chat/"))
        .is_some_and(|rest| !rest.is_empty());
    (safe && !traversal && inside).then(|| key.to_owned())
}

/// The clip's media type without parameters (`audio/webm;codecs=opus` →
/// `audio/webm`), when it is audio or video.
pub(crate) fn clip_mime(mime_type: &str) -> Option<String> {
    let base = mime_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    (base.starts_with("audio/") || base.starts_with("video/")).then_some(base)
}

/// `MM:SS` (`H:MM:SS` from an hour) of a segment's start.
fn clock(seconds: f64) -> String {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let total = seconds.max(0.0).floor() as u64;
    let (hours, minutes, seconds) = (total / 3600, (total % 3600) / 60, total % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

/// Seconds to the millisecond, as a JSON number.
fn seconds_value(seconds: f64) -> Value {
    weldsuite_chat_domain::text::js_number((seconds * 1000.0).round() / 1000.0)
}

/// What the model heard.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Heard {
    pub(crate) text: String,
    /// `(start, end, text)` in seconds from the clip's start.
    pub(crate) segments: Vec<(f64, f64, String)>,
}

/// The `completed` transcript (`ChatClipTranscript`).
pub(crate) fn completed_transcript(heard: &Heard) -> Value {
    let segments: Vec<Value> = heard
        .segments
        .iter()
        .filter(|(_, _, text)| !text.trim().is_empty())
        .map(|(start, end, text)| {
            json!({
                "text": text.trim(),
                "startTime": seconds_value(*start),
                "endTime": seconds_value(*end),
                "timestamp": clock(*start),
            })
        })
        .collect();
    let whole = heard.text.trim();
    let full_text = if whole.is_empty() {
        heard
            .segments
            .iter()
            .map(|(_, _, text)| text.trim())
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        whole.to_owned()
    };
    json!({ "status": "completed", "fullText": full_text, "segments": segments })
}

/// The `failed` transcript.
pub(crate) fn failed_transcript() -> Value {
    json!({ "status": "failed", "errorMessage": FAILED_MESSAGE })
}

/// The message's attachments, when it is live in the channel.
pub(crate) async fn attachments_of(
    db: &PgPool,
    channel_id: &str,
    message_id: &str,
) -> Result<Option<Vec<Value>>, DbErr> {
    let row: Option<Option<Value>> = chat_messages::Entity::find()
        .select_only()
        .column(chat_messages::Column::Attachments)
        .filter(chat_messages::Column::Id.eq(message_id))
        .filter(chat_messages::Column::ChannelId.eq(channel_id))
        .filter(chat_messages::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row.map(|attachments| {
        attachments
            .and_then(|a| a.as_array().cloned())
            .unwrap_or_default()
    }))
}

/// The index of the clip `attachment_id` among `attachments`.
pub(crate) fn clip_index(attachments: &[Value], attachment_id: &str) -> Option<usize> {
    attachments.iter().position(|a| {
        a["id"].as_str() == Some(attachment_id)
            && a.as_object()
                .is_some_and(|fields| fields.contains_key("clipType"))
    })
}

/// Writes `attachments` back onto the message.
pub(crate) async fn save_attachments(
    db: &PgPool,
    message_id: &str,
    attachments: Vec<Value>,
) -> Result<(), DbErr> {
    chat_messages::Entity::update_many()
        .col_expr(
            chat_messages::Column::Attachments,
            Expr::value(Value::Array(attachments)),
        )
        .col_expr(chat_messages::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(chat_messages::Column::Id.eq(message_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Sets the clip's transcript; `false` when the message or the clip is gone.
pub(crate) async fn set_transcript(
    db: &PgPool,
    channel_id: &str,
    message_id: &str,
    attachment_id: &str,
    transcript: &Value,
) -> Result<bool, DbErr> {
    let Some(mut attachments) = attachments_of(db, channel_id, message_id).await? else {
        return Ok(false);
    };
    let Some(index) = clip_index(&attachments, attachment_id) else {
        return Ok(false);
    };
    if let Some(Value::Object(clip)) = attachments.get_mut(index) {
        clip.insert("transcript".to_owned(), transcript.clone());
    }
    save_attachments(db, message_id, attachments).await?;
    Ok(true)
}

/// Tells the channel about the clip's new transcript
/// (`clip:transcript:updated`, which the platform's message cache follows)
/// and publishes `chat_message:updated`.
pub(crate) async fn announce(
    realtime: &Realtime,
    events: &EntityEventPublisher,
    context: &EventContext,
    channel_id: &str,
    message_id: &str,
    attachment_id: &str,
    transcript: &Value,
) {
    let data: Map<String, Value> = object([
        ("messageId", Some(Value::from(message_id))),
        ("attachmentId", Some(Value::from(attachment_id))),
        ("transcript", Some(transcript.clone())),
    ]);
    realtime.clip_transcript_updated(channel_id, data).await;
    publish_entity_event(
        events,
        context,
        CHAT_MESSAGE_UPDATED,
        message_id,
        &json!({ "id": message_id, "channelId": channel_id }),
    );
}

/// The job: transcribe the clip, store the transcript (or the failure).
pub struct ClipTranscriptionJob {
    pub tenants: TenantDatabases,
    /// The public store the clips are uploaded to.
    pub store: Arc<dyn DynFileStore>,
    /// The install's AI.
    pub ai: Ai,
    /// The master database: the credit wallet.
    pub master: Option<PgPool>,
    pub events: EntityEventPublisher,
    pub realtime: Option<Arc<dyn DynRealtimePublisher>>,
}

impl std::fmt::Debug for ClipTranscriptionJob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ClipTranscriptionJob")
    }
}

fn failed(error: impl std::fmt::Display) -> JobError {
    JobError::failed(error)
}

impl Job for ClipTranscriptionJob {
    fn name(&self) -> &'static str {
        CLIP_TRANSCRIPTION_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let run: ClipRun = serde_json::from_value(payload)?;
            match self.transcribe(ctx, &run).await {
                Ok(()) => Ok(()),
                Err(error) => {
                    tracing::error!(
                        message = %run.message_id,
                        attachment = %run.attachment_id,
                        %error,
                        "[chat-clips] transcription failed"
                    );
                    self.record(&run, &failed_transcript()).await;
                    Err(error)
                }
            }
        })
    }
}

impl ClipTranscriptionJob {
    async fn db(&self, run: &ClipRun) -> Result<PgPool, JobError> {
        (self.tenants)(run.workspace_id.clone())
            .await
            .map_err(failed)
    }

    async fn transcribe(&self, ctx: &dyn JobContext, run: &ClipRun) -> Result<(), JobError> {
        if !self.ai.enabled() {
            return Err(JobError::failed("AI is not configured"));
        }
        // 1. The model call, the file read again on each attempt (it is not
        //    journaled; the transcript is).
        let heard: Heard = step(ctx, "transcribe", TRANSCRIBE_RETRIES, || async move {
            let object = self
                .store
                .get_boxed(&run.file_key)
                .await
                .map_err(failed)?
                .ok_or_else(|| JobError::failed("The clip's file is missing from storage"))?;
            if object.bytes.is_empty() {
                return Err(JobError::failed("The clip's file is empty"));
            }
            if object.bytes.len() > MAX_CLIP_BYTES {
                return Err(JobError::failed("The clip's file is too large"));
            }
            let db = self.db(run).await?;
            let call = clip_call(&run.workspace_id, &run.user_id, db, self.master.clone())
                .reference(run.message_id.clone())
                .ledger(weldsuite_ai::LedgerTag {
                    reference_type: "ai".to_owned(),
                    idempotency_key: Some(run.ledger_key()),
                    label: "AI".to_owned(),
                });
            let answer = self
                .ai
                .transcribe(
                    &call,
                    Audio {
                        mime: run.mime_type.clone(),
                        name: run.file_name.clone(),
                        data: object.bytes,
                        language: None,
                    },
                )
                .await
                .map_err(failed)?;
            Ok(Heard {
                text: answer.text,
                segments: answer.segments,
            })
        })
        .await?;

        // 2. The transcript onto the clip, and the news.
        let transcript = completed_transcript(&heard);
        let transcript = &transcript;
        step(ctx, "store-transcript", DB_RETRIES, || async move {
            let db = self.db(run).await?;
            let stored = set_transcript(
                &db,
                &run.channel_id,
                &run.message_id,
                &run.attachment_id,
                transcript,
            )
            .await
            .map_err(failed)?;
            if stored {
                self.announce(run, transcript).await;
            } else {
                tracing::info!(
                    message = %run.message_id,
                    "[chat-clips] the clip is gone; transcript dropped"
                );
            }
            Ok(())
        })
        .await
    }

    async fn announce(&self, run: &ClipRun, transcript: &Value) {
        announce(
            &Realtime::new(self.realtime.clone()),
            &self.events,
            &run.event_context(),
            &run.channel_id,
            &run.message_id,
            &run.attachment_id,
            transcript,
        )
        .await;
    }

    /// Records a failure on the clip. Never fails.
    async fn record(&self, run: &ClipRun, transcript: &Value) {
        let recorded = async {
            let db = self.db(run).await?;
            set_transcript(
                &db,
                &run.channel_id,
                &run.message_id,
                &run.attachment_id,
                transcript,
            )
            .await
            .map_err(failed)
        }
        .await;
        match recorded {
            Ok(true) => self.announce(run, transcript).await,
            Ok(false) => {}
            Err(error) => tracing::error!(
                message = %run.message_id,
                %error,
                "[chat-clips] could not record the failed transcription"
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PUBLIC: &str = "https://files.weldsuite.eu";

    #[test]
    fn a_clip_is_read_only_from_this_workspaces_chat_files() {
        let url = format!("{PUBLIC}/workspaces/org_1/chat/ch_1/files/abc/voice-1.webm");
        assert_eq!(
            clip_key(&url, &format!("{PUBLIC}/"), "org_1").as_deref(),
            Some("workspaces/org_1/chat/ch_1/files/abc/voice-1.webm")
        );
        assert_eq!(
            clip_key(
                "https://app.example/api/storage/private/workspaces/org_1/chat/ch/files/a/v.webm?exp=1&sig=x",
                PUBLIC,
                "org_1"
            )
            .as_deref(),
            Some("workspaces/org_1/chat/ch/files/a/v.webm")
        );
        // Another workspace's upload, another host, a traversal, odd bytes.
        for url in [
            format!("{PUBLIC}/workspaces/org_2/chat/ch_1/files/abc/voice-1.webm"),
            "https://elsewhere.example/workspaces/org_1/chat/ch/f.webm".to_owned(),
            format!("{PUBLIC}/workspaces/org_1/chat/../../org_2/chat/f.webm"),
            format!("{PUBLIC}/workspaces/org_1/chat//f.webm"),
            format!("{PUBLIC}/workspaces/org_1/chat/f%2e.webm"),
            format!("{PUBLIC}/workspaces/org_1/chat/"),
            format!("{PUBLIC}workspaces/org_1/chat/f.webm"),
        ] {
            assert_eq!(clip_key(&url, PUBLIC, "org_1"), None, "{url}");
        }
        assert_eq!(
            clip_key(&format!("{PUBLIC}/workspaces//chat/f"), PUBLIC, ""),
            None
        );
    }

    #[test]
    fn the_media_type_loses_its_parameters_and_must_be_audio_or_video() {
        assert_eq!(
            clip_mime("audio/webm;codecs=opus").as_deref(),
            Some("audio/webm")
        );
        assert_eq!(clip_mime("Video/MP4").as_deref(), Some("video/mp4"));
        assert_eq!(clip_mime("application/pdf"), None);
        assert_eq!(clip_mime(""), None);
    }

    #[test]
    fn a_transcript_has_the_text_and_timed_segments() {
        let heard = Heard {
            text: " Hallo daar. Tot morgen. ".to_owned(),
            segments: vec![
                (0.0, 1.234_56, " Hallo daar.".to_owned()),
                (1.5, 3.0, "   ".to_owned()),
                (65.25, 67.0, "Tot morgen.".to_owned()),
            ],
        };
        assert_eq!(
            completed_transcript(&heard),
            json!({
                "status": "completed",
                "fullText": "Hallo daar. Tot morgen.",
                "segments": [
                    { "text": "Hallo daar.", "startTime": 0, "endTime": 1.235, "timestamp": "00:00" },
                    { "text": "Tot morgen.", "startTime": 65.25, "endTime": 67, "timestamp": "01:05" },
                ],
            })
        );
        // No whole text: the segments joined.
        let pieces = Heard {
            text: String::new(),
            segments: vec![(0.0, 1.0, "a".to_owned()), (1.0, 2.0, "b".to_owned())],
        };
        assert_eq!(completed_transcript(&pieces)["fullText"], "a b");
        assert_eq!(clock(3_725.0), "1:02:05");
    }

    #[test]
    fn a_run_has_its_own_job_and_ledger_keys() {
        let run = ClipRun {
            workspace_id: "ws_1".to_owned(),
            clerk_org_id: None,
            user_id: "user_1".to_owned(),
            channel_id: "ch_1".to_owned(),
            message_id: "msg_1".to_owned(),
            attachment_id: "chatfile_1".to_owned(),
            file_key: "workspaces/ws_1/chat/ch_1/files/a/voice.webm".to_owned(),
            mime_type: "audio/webm".to_owned(),
            file_name: "voice.webm".to_owned(),
            run_id: "ctr_1".to_owned(),
        };
        assert_eq!(run.job_key(), "msg_1-chatfile_1-ctr_1");
        assert_eq!(run.ledger_key(), "chat-clip:msg_1:chatfile_1:ctr_1");
        let payload = serde_json::to_value(&run).expect("payload");
        assert_eq!(payload["fileKey"], json!(run.file_key));
        assert_eq!(
            serde_json::from_value::<ClipRun>(payload).expect("round trip"),
            run
        );
    }
}
