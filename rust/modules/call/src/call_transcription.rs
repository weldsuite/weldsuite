//! A recorded call's transcript and summary (ADR CALL-005, CALL-012; phase 5
//! of `weldsuite-documentation/plans/telephony-didww-livekit.md`), made by
//! the durable job [`CALL_TRANSCRIPTION_JOB`] after the call:
//!
//! 1. the recording is read from the private bucket in chunks of about four
//!    megabytes, cut on MP3 frame boundaries (`weldsuite_ai::mp3`, as
//!    WeldMeet's recordings are), and each chunk is sent to the install's
//!    transcription model through `weldsuite_ai` (feature `call`, ADR AI-012;
//!    Voxtral on the EU edition);
//! 2. the transcript goes into the one transcript store
//!    (`crm_transcriptions` and `crm_transcript_segments`, keyed by the
//!    call's id), the call's `transcription_id` and `transcription_status`
//!    with it;
//! 3. a Markdown summary of it goes onto the call (`ai_summary`), which the
//!    call page shows. A summary that fails leaves the transcript.
//!
//! The crate charges every model call to the workspace's credit wallet as AI
//! usage, under a ledger key of the run and the chunk, so a retried step is
//! never charged twice. A recording starts its transcription by itself
//! (`call_recordings`); `POST /api/call-intelligence/calls/:id/transcription`
//! starts one again. Both check the wallet first.
//!
//! The recording mixes both sides of the call into one track, so the
//! transcript has one speaker.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use weldsuite_ai::{Ai, AiCall, Audio, ChatRequest, Feature, LedgerTag, Task, Tier, mp3};
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource, publish_entity_event};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Created, generate_id};
use weldsuite_ports::{
    BoxFuture, ByteRange, DynFileStore, Job, JobContext, JobError, JobRequest, StepRetry, step,
};
use weldsuite_schema::tenant::{
    crm_transcript_segments as segments, crm_transcriptions as transcriptions, voip_calls,
};

use crate::call_recordings::{can_record, recording_key};
use crate::{CallState, Caller, TenantDatabases, internal, validate};

/// The job's name.
pub const CALL_TRANSCRIPTION_JOB: &str = "call.transcription";

/// Bytes of MP3 per transcription request (about four to eight minutes).
const CHUNK_BYTES: u64 = 4 * 1024 * 1024;

/// The transcript handed to the summarizer.
const SUMMARY_MAX_TRANSCRIPT_CHARS: usize = 140_000;

const SUMMARY_SYSTEM_PROMPT: &str = "You write summaries of business phone calls from a transcript.
Write in the language the transcript is spoken in.
Use Markdown with these sections when there is something to say: a short overview (2-3 sentences), \"Key points\", \"Agreements\", \"Follow-up\" (with who does it when the call says so).
The transcript does not tell the two sides apart; do not guess who said what. Only state what the transcript supports. Do not invent names, numbers or agreements.";

/// One chunk's model call, the bytes read again on each attempt.
const CHUNK_RETRIES: StepRetry = StepRetry::exponential(3, Duration::from_secs(20));
/// The summary's model call.
const SUMMARY_RETRIES: StepRetry = StepRetry::exponential(2, Duration::from_secs(30));
/// A database write.
const DB_RETRIES: StepRetry = StepRetry::exponential(3, Duration::from_secs(5));

/// What a failed run records; the details are logged.
const FAILED_MESSAGE: &str = "The call could not be transcribed";

/// One run, as it is started.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallTranscriptionRun {
    /// `workspaces.id`: the tenant database and the AI call's workspace.
    pub workspace_id: String,
    /// The Clerk org the workspace's entity events are keyed by, if any.
    pub clerk_org_id: Option<String>,
    /// Who the usage is booked to: who asked, or the call's own member.
    pub user_id: String,
    pub call_id: String,
    /// The transcription row (`crm_transcriptions.id`).
    pub transcription_id: String,
    /// The recording's object key in the private bucket.
    pub key: String,
    /// The language spoken, when the member said; else the model detects it.
    pub language: Option<String>,
    /// This run, so a run after a failure is one of its own.
    pub run_id: String,
}

impl CallTranscriptionRun {
    /// The jobs key: one run per start.
    pub fn job_key(&self) -> String {
        format!("{}-{}", self.call_id, self.run_id)
    }

    /// The wallet ledger's key for a model call of the run.
    fn ledger_key(&self, what: &str) -> String {
        format!("call-transcript:{}:{}:{what}", self.call_id, self.run_id)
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

/// The AI call a call's transcription or summary makes: the route's credit
/// check and the job's model calls alike.
fn ai_call(
    workspace_id: &str,
    user_id: &str,
    tenant: PgPool,
    master: Option<PgPool>,
    task: Task,
) -> AiCall {
    AiCall::new(workspace_id, Feature::Call, task, Tier::Free)
        .user(user_id)
        .tenant(tenant)
        .master(master)
}

/// The install's AI, when it can run.
fn ai_of(state: &CallState) -> Option<Ai> {
    state.ai.clone().filter(Ai::enabled)
}

/// Whether this server transcribes calls: it records them, it has an AI
/// provider and it runs jobs (`call-transcription` in `/config.json`).
pub(crate) fn can_transcribe(state: &CallState) -> bool {
    can_record(state) && ai_of(state).is_some() && state.jobs.is_some()
}

/// The call's transcription row, `pending` again (or new), and the call
/// marked with it; its id.
async fn mark_pending(db: &PgPool, call_id: &str, language: Option<&str>) -> Result<String, DbErr> {
    let db = &orm(db);
    let now = utc_now();
    let existing: Option<String> = transcriptions::Entity::find()
        .select_only()
        .column(transcriptions::Column::Id)
        .filter(transcriptions::Column::ActivityId.eq(call_id))
        .into_tuple()
        .one(db)
        .await?;
    let language = language.map(|l| l.chars().take(10).collect::<String>());
    let id = if let Some(id) = existing {
        transcriptions::Entity::update_many()
            .col_expr(transcriptions::Column::Status, Expr::value("pending"))
            .col_expr(
                transcriptions::Column::ErrorMessage,
                Expr::value(Option::<String>::None),
            )
            .col_expr(transcriptions::Column::Language, Expr::value(language))
            .col_expr(
                transcriptions::Column::ProcessingStartedAt,
                Expr::value(Option::<time::PrimitiveDateTime>::None),
            )
            .col_expr(
                transcriptions::Column::ProcessingCompletedAt,
                Expr::value(Option::<time::PrimitiveDateTime>::None),
            )
            .col_expr(transcriptions::Column::UpdatedAt, Expr::value(now))
            .filter(transcriptions::Column::Id.eq(&id))
            .exec(db)
            .await?;
        id
    } else {
        let id = generate_id("trans");
        transcriptions::Entity::insert(transcriptions::ActiveModel {
            id: Set(id.clone()),
            activity_id: Set(call_id.to_owned()),
            status: Set("pending".to_owned()),
            language: Set(language),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(db)
        .await?;
        id
    };
    set_call_status(db, call_id, Some(&id), "pending").await?;
    Ok(id)
}

async fn set_call_status(
    db: &sea_orm::DatabaseConnection,
    call_id: &str,
    transcription_id: Option<&str>,
    status: &str,
) -> Result<(), DbErr> {
    let mut update = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::TranscriptionStatus, Expr::value(status))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()));
    if let Some(id) = transcription_id {
        update = update.col_expr(voip_calls::Column::TranscriptionId, Expr::value(id));
    }
    update
        .filter(voip_calls::Column::Id.eq(call_id))
        .exec(db)
        .await?;
    Ok(())
}

/// A deleted call's transcript: its rows and their segments.
pub(crate) async fn delete(db: &PgPool, call_id: &str) -> Result<(), DbErr> {
    let db = &orm(db);
    let ids: Vec<String> = transcriptions::Entity::find()
        .select_only()
        .column(transcriptions::Column::Id)
        .filter(transcriptions::Column::ActivityId.eq(call_id))
        .into_tuple()
        .all(db)
        .await?;
    if ids.is_empty() {
        return Ok(());
    }
    segments::Entity::delete_many()
        .filter(segments::Column::TranscriptionId.is_in(ids.clone()))
        .exec(db)
        .await?;
    transcriptions::Entity::delete_many()
        .filter(transcriptions::Column::Id.is_in(ids))
        .exec(db)
        .await?;
    Ok(())
}

/// The run, failed: the row and the call say so.
async fn mark_failed(db: &PgPool, run: &CallTranscriptionRun) -> Result<(), DbErr> {
    let db = &orm(db);
    transcriptions::Entity::update_many()
        .col_expr(transcriptions::Column::Status, Expr::value("failed"))
        .col_expr(
            transcriptions::Column::ErrorMessage,
            Expr::value(FAILED_MESSAGE),
        )
        .col_expr(transcriptions::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(transcriptions::Column::Id.eq(&run.transcription_id))
        .exec(db)
        .await?;
    set_call_status(db, &run.call_id, None, "failed").await
}

/// Mark the call's transcription pending and start the job; the row is
/// failed again when the job can't start.
async fn begin(
    state: &CallState,
    db: &PgPool,
    mut run: CallTranscriptionRun,
) -> Result<CallTranscriptionRun, String> {
    let Some(jobs) = state.jobs.clone() else {
        return Err("no jobs".to_owned());
    };
    run.transcription_id = mark_pending(db, &run.call_id, run.language.as_deref())
        .await
        .map_err(|error| error.to_string())?;
    let request = JobRequest {
        name: CALL_TRANSCRIPTION_JOB.to_owned(),
        key: run.job_key(),
        payload: serde_json::to_value(&run).map_err(|error| error.to_string())?,
        delay: None,
    };
    if let Err(error) = jobs.start_boxed(request).await {
        if let Err(error) = mark_failed(db, &run).await {
            tracing::error!(%error, call = run.call_id, "[call-api/transcription] marking the run failed");
        }
        return Err(error.to_string());
    }
    publish_entity_event(
        &state.events,
        &run.event_context(),
        CALL_UPDATED,
        &run.call_id,
        &json!({ "id": run.call_id, "transcriptionStatus": "pending" }),
    );
    Ok(run)
}

/// After a recording is stored: its transcript, when the server can make one,
/// the call was answered and the wallet holds enough. Booked to the call's
/// member.
pub(crate) async fn start_after_recording(
    state: &CallState,
    workspace_id: &str,
    db: &PgPool,
    call: &voip_calls::Model,
    key: &str,
) -> Result<(), String> {
    let Some(ai) = ai_of(state) else {
        return Ok(());
    };
    if !can_transcribe(state) || call.answered_at.is_none() {
        return Ok(());
    }
    let check = ai_call(
        workspace_id,
        &call.user_id,
        db.clone(),
        state.master.clone(),
        Task::Transcribe,
    );
    if let Err(error) = ai.assert_credits(&check).await {
        tracing::info!(%error, call = call.id, "[call-api/transcription] not started");
        return Ok(());
    }
    let clerk_org_id = match &state.master {
        Some(master) => clerk_org_of(master, workspace_id).await,
        None => None,
    };
    begin(
        state,
        db,
        CallTranscriptionRun {
            workspace_id: workspace_id.to_owned(),
            clerk_org_id,
            user_id: call.user_id.clone(),
            call_id: call.id.clone(),
            transcription_id: String::new(),
            key: key.to_owned(),
            language: None,
            run_id: generate_id("ctr"),
        },
    )
    .await
    .map(|_| ())
}

/// The Clerk org a workspace's events are keyed by, if it has one.
async fn clerk_org_of(master: &PgPool, workspace_id: &str) -> Option<String> {
    use weldsuite_schema::master::workspaces;
    workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::ClerkOrgId)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple::<Option<String>>()
        .one(&orm(master))
        .await
        .ok()
        .flatten()
        .flatten()
        .filter(|org| !org.is_empty())
}

const CALL_DENIED: &str = "You do not have access to this call";

/// `POST /api/call-intelligence/calls/:id/transcription` (`{ language? }`):
/// transcribe the call's recording, again when it has been. 201 `{ id }`
/// once the run starts; 503 where calls aren't transcribed, 422 for a call
/// with no recording, 409 while a run is going, 402 for an empty wallet.
pub(crate) async fn create(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let language = match validate(&headers, &body, |issues, fields| {
        issues
            .text_with(
                fields,
                "language",
                Presence::Optional,
                Text::length(None, Some(10)),
            )
            .into_option()
    }) {
        Ok(language) => language.filter(|l| !l.trim().is_empty()),
        Err(response) => return *response,
    };
    let call = match voip_calls::Entity::find()
        .filter(voip_calls::Column::Id.eq(&id))
        .one(&orm(&caller.db))
        .await
    {
        Ok(Some(call)) => call,
        Ok(None) => return ApiError::not_found("VoIP call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to create transcription"),
    };
    if caller.scope().is_some_and(|scope| scope != call.user_id) {
        return ApiError::forbidden()
            .with_message(CALL_DENIED)
            .into_response();
    }
    let Some(ai) = ai_of(&state).filter(|_| can_transcribe(&state)) else {
        return ApiError::unavailable("Transcription is not configured").into_response();
    };
    let key = recording_key(&caller.workspace_id, &id);
    if call.recording_storage_key.as_deref() != Some(key.as_str()) {
        return ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "NO_RECORDING",
            "This call has no recording to transcribe",
        )
        .into_response();
    }
    if matches!(
        call.transcription_status.as_deref(),
        Some("pending" | "processing")
    ) {
        return ApiError::conflict("This call is already being transcribed").into_response();
    }
    let check = ai_call(
        &caller.workspace_id,
        &caller.user_id,
        caller.db.clone(),
        caller.master(&state),
        Task::Transcribe,
    );
    if let Err(error) = ai.assert_credits(&check).await {
        return error.into_api_error().into_response();
    }
    let run = CallTranscriptionRun {
        workspace_id: caller.workspace_id.clone(),
        clerk_org_id: caller.clerk_org_id.clone().filter(|o| !o.is_empty()),
        user_id: caller.user_id.clone(),
        call_id: id.clone(),
        transcription_id: String::new(),
        key,
        language,
        run_id: generate_id("ctr"),
    };
    match begin(&state, &caller.db, run).await {
        Ok(run) => {
            Created(json!({ "id": run.transcription_id, "status": "pending" })).into_response()
        }
        Err(error) => internal(&error, "Failed to create transcription"),
    }
}

/// What one chunk's request heard.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Heard {
    /// `(start, end, text)` in seconds from the chunk's start.
    segments: Vec<(f64, f64, String)>,
    duration_seconds: f64,
    provider: Option<String>,
    model: Option<String>,
}

/// One transcript segment, offset to the recording's start.
#[derive(Debug, Clone, PartialEq)]
struct Segment {
    text: String,
    start: f64,
    end: f64,
}

/// The transcript's segments from the chunks, in order, each offset by the
/// audio before it.
fn assemble(chunks: &[Heard]) -> Vec<Segment> {
    let mut segments = Vec::new();
    let mut offset = 0.0;
    for chunk in chunks {
        for (start, end, text) in &chunk.segments {
            let text = text.trim();
            if text.is_empty() {
                continue;
            }
            segments.push(Segment {
                text: text.to_owned(),
                start: offset + start,
                end: offset + end,
            });
        }
        offset += chunk.duration_seconds;
    }
    segments
}

/// `HH:MM:SS` of a segment's start.
fn timestamp(seconds: f64) -> String {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let total = seconds.max(0.0).floor() as u64;
    format!(
        "{:02}:{:02}:{:02}",
        total / 3600,
        (total % 3600) / 60,
        total % 60
    )
}

/// A JSON number as Postgres reads it into a `real` column.
fn real(value: f64) -> f32 {
    value.to_string().parse().unwrap_or(f32::NAN)
}

/// One `[HH:MM:SS] text` line per segment, for the summarizer.
fn transcript_text(segments: &[Segment]) -> String {
    segments
        .iter()
        .map(|segment| format!("[{}] {}", timestamp(segment.start), segment.text))
        .collect::<Vec<_>>()
        .join("\n")
}

/// The transcript stored: the row `completed` with its text, its segments
/// replaced, and the call marked.
async fn save_transcript(
    db: &PgPool,
    run: &CallTranscriptionRun,
    chunks: &[Heard],
) -> Result<(), DbErr> {
    let segments_heard = assemble(chunks);
    let full_text = segments_heard
        .iter()
        .map(|segment| segment.text.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    let word_count = i32::try_from(full_text.split_whitespace().count()).unwrap_or(i32::MAX);
    let served = chunks.iter().find(|chunk| chunk.provider.is_some());
    let seconds: f64 = chunks.iter().map(|chunk| chunk.duration_seconds).sum();
    let now = utc_now();
    let db = &orm(db);
    transcriptions::Entity::update_many()
        .col_expr(transcriptions::Column::Status, Expr::value("completed"))
        .col_expr(transcriptions::Column::FullText, Expr::value(full_text))
        .col_expr(
            transcriptions::Column::Provider,
            Expr::value(served.and_then(|chunk| chunk.provider.clone())),
        )
        .col_expr(
            transcriptions::Column::Model,
            Expr::value(served.and_then(|chunk| chunk.model.clone())),
        )
        .col_expr(transcriptions::Column::WordCount, Expr::value(word_count))
        .col_expr(
            transcriptions::Column::SpeakerCount,
            Expr::value(i32::from(!segments_heard.is_empty())),
        )
        .col_expr(
            transcriptions::Column::ErrorMessage,
            Expr::value(Option::<String>::None),
        )
        .col_expr(
            transcriptions::Column::ProcessingCompletedAt,
            Expr::value(now),
        )
        .col_expr(
            transcriptions::Column::Metadata,
            Expr::value(json!({ "source": "call-recording", "durationSeconds": seconds })),
        )
        .col_expr(transcriptions::Column::UpdatedAt, Expr::value(now))
        .filter(transcriptions::Column::Id.eq(&run.transcription_id))
        .exec(db)
        .await?;
    segments::Entity::delete_many()
        .filter(segments::Column::TranscriptionId.eq(&run.transcription_id))
        .exec(db)
        .await?;
    let rows: Vec<segments::ActiveModel> = segments_heard
        .iter()
        .enumerate()
        .map(|(index, segment)| segments::ActiveModel {
            id: Set(generate_id("seg")),
            transcription_id: Set(run.transcription_id.clone()),
            speaker_id: Set(0),
            speaker_label: Set(Some("Speaker".to_owned())),
            speaker_name: Set(None),
            text: Set(segment.text.clone()),
            start_time: Set(real(segment.start)),
            end_time: Set(real(segment.end)),
            timestamp: Set(Some(timestamp(segment.start))),
            sequence_number: Set(i32::try_from(index).unwrap_or(i32::MAX)),
            words: Set(None),
            created_at: Set(now),
            ..Default::default()
        })
        .collect();
    for batch in rows.chunks(100) {
        segments::Entity::insert_many(batch.to_vec())
            .exec_without_returning(db)
            .await?;
    }
    set_call_status(db, &run.call_id, Some(&run.transcription_id), "completed").await
}

/// The job: transcribe the call's recording, store the transcript, then
/// summarize it.
pub struct CallTranscriptionJob {
    pub tenants: TenantDatabases,
    /// The private bucket the recordings are in.
    pub store: Arc<dyn DynFileStore>,
    /// The install's AI.
    pub ai: Ai,
    /// The master database: the credit wallet.
    pub master: Option<PgPool>,
    pub events: EntityEventPublisher,
}

impl std::fmt::Debug for CallTranscriptionJob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CallTranscriptionJob")
    }
}

fn failed(error: impl std::fmt::Display) -> JobError {
    JobError::failed(error)
}

impl Job for CallTranscriptionJob {
    fn name(&self) -> &'static str {
        CALL_TRANSCRIPTION_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: serde_json::Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let run: CallTranscriptionRun = serde_json::from_value(payload)?;
            match self.transcribe(ctx, &run).await {
                Ok(()) => {}
                Err(error) => {
                    tracing::error!(call = %run.call_id, %error, "[call-api/transcription] transcription failed");
                    match self.db(&run).await {
                        Ok(db) => {
                            if let Err(error) = mark_failed(&db, &run).await {
                                tracing::error!(%error, call = %run.call_id, "[call-api/transcription] marking the run failed");
                            }
                        }
                        Err(error) => tracing::error!(%error, "[call-api/transcription] no tenant"),
                    }
                    self.publish(&run, "failed");
                    return Err(error);
                }
            }
            self.publish(&run, "completed");
            // The summary is a bonus: the transcript is stored either way.
            if let Err(error) = self.summarize(ctx, &run).await {
                tracing::warn!(call = %run.call_id, %error, "[call-api/transcription] the summary failed");
            }
            Ok(())
        })
    }
}

impl CallTranscriptionJob {
    async fn db(&self, run: &CallTranscriptionRun) -> Result<PgPool, JobError> {
        (self.tenants)(run.workspace_id.clone())
            .await
            .map_err(failed)
    }

    fn publish(&self, run: &CallTranscriptionRun, status: &str) {
        publish_entity_event(
            &self.events,
            &run.event_context(),
            CALL_UPDATED,
            &run.call_id,
            &json!({ "id": run.call_id, "transcriptionStatus": status }),
        );
    }

    fn call(&self, run: &CallTranscriptionRun, db: PgPool, task: Task, what: &str) -> AiCall {
        ai_call(
            &run.workspace_id,
            &run.user_id,
            db,
            self.master.clone(),
            task,
        )
        .reference(run.call_id.clone())
        .ledger(LedgerTag {
            reference_type: "ai".to_owned(),
            idempotency_key: Some(run.ledger_key(what)),
            label: "AI".to_owned(),
        })
    }

    async fn transcribe(
        &self,
        ctx: &dyn JobContext,
        run: &CallTranscriptionRun,
    ) -> Result<(), JobError> {
        if !self.ai.enabled() {
            return Err(JobError::failed("AI is not configured"));
        }
        // 1. The recording's size, and the row `processing`.
        let size: u64 = step(ctx, "processing", DB_RETRIES, || async move {
            let info = self
                .store
                .head_boxed(&run.key)
                .await
                .map_err(failed)?
                .ok_or_else(|| JobError::failed("The call's recording is missing from storage"))?;
            let db = self.db(run).await?;
            let db = orm(&db);
            transcriptions::Entity::update_many()
                .col_expr(transcriptions::Column::Status, Expr::value("processing"))
                .col_expr(
                    transcriptions::Column::ProcessingStartedAt,
                    Expr::value(utc_now()),
                )
                .col_expr(transcriptions::Column::UpdatedAt, Expr::value(utc_now()))
                .filter(transcriptions::Column::Id.eq(&run.transcription_id))
                .exec(&db)
                .await
                .map_err(failed)?;
            set_call_status(&db, &run.call_id, None, "processing")
                .await
                .map_err(failed)?;
            Ok(info.size)
        })
        .await?;
        if size == 0 {
            return Err(JobError::failed("The call's recording is empty"));
        }
        self.publish(run, "processing");

        // 2. Each chunk through the model.
        let mut chunks = Vec::new();
        for index in 0..mp3::chunk_count(size, CHUNK_BYTES) {
            let name = format!("transcribe-{index}");
            let heard: Heard = step(ctx, &name, CHUNK_RETRIES, || async move {
                self.transcribe_chunk(run, size, index).await
            })
            .await?;
            chunks.push(heard);
        }

        // 3. The transcript into the store.
        let chunks = &chunks;
        step(ctx, "store-transcript", DB_RETRIES, || async move {
            let db = self.db(run).await?;
            save_transcript(&db, run, chunks).await.map_err(failed)?;
            Ok(())
        })
        .await
    }

    async fn transcribe_chunk(
        &self,
        run: &CallTranscriptionRun,
        size: u64,
        index: u64,
    ) -> Result<Heard, JobError> {
        let window = mp3::chunk_window(size, CHUNK_BYTES, index);
        let object = self
            .store
            .get_range_boxed(
                &run.key,
                ByteRange::From {
                    offset: window.offset,
                    length: Some(window.length),
                },
            )
            .await
            .map_err(failed)?
            .ok_or_else(|| JobError::failed("The call's recording is missing from storage"))?;
        let clip = mp3::align_chunk(&object.bytes, CHUNK_BYTES, index, window.is_last);
        if clip.is_empty() {
            return Ok(Heard::default());
        }
        let duration_seconds = mp3::duration_seconds(clip);
        let db = self.db(run).await?;
        let call = self.call(run, db, Task::Transcribe, &index.to_string());
        let heard = self
            .ai
            .transcribe(
                &call,
                Audio {
                    mime: "audio/mpeg".to_owned(),
                    name: format!("{index}-call-{}.mp3", run.call_id),
                    data: clip.to_vec(),
                    language: run.language.clone(),
                },
            )
            .await
            .map_err(failed)?;
        let mut segments = heard.segments;
        let whole = heard.text.trim();
        if segments.is_empty() && !whole.is_empty() {
            // A provider that gives no segments: the chunk as one.
            segments.push((0.0, duration_seconds, whole.to_owned()));
        }
        Ok(Heard {
            segments,
            duration_seconds,
            provider: Some(heard.served.provider.as_str().to_owned()),
            model: Some(heard.served.model),
        })
    }

    /// The summary of the stored transcript, onto the call.
    async fn summarize(
        &self,
        ctx: &dyn JobContext,
        run: &CallTranscriptionRun,
    ) -> Result<(), JobError> {
        let text: String = step(ctx, "load-transcript", DB_RETRIES, || async move {
            let db = self.db(run).await?;
            let rows: Vec<(String, f32, f32)> = segments::Entity::find()
                .select_only()
                .columns([
                    segments::Column::Text,
                    segments::Column::StartTime,
                    segments::Column::EndTime,
                ])
                .filter(segments::Column::TranscriptionId.eq(&run.transcription_id))
                .order_by_asc(segments::Column::SequenceNumber)
                .into_tuple()
                .all(&orm(&db))
                .await
                .map_err(failed)?;
            let segments: Vec<Segment> = rows
                .into_iter()
                .map(|(text, start, end)| Segment {
                    text,
                    start: f64::from(start),
                    end: f64::from(end),
                })
                .collect();
            Ok(transcript_text(&segments))
        })
        .await?;
        if text.trim().is_empty() {
            return Ok(());
        }
        let text = &text;
        let summary: String = step(ctx, "summarize", SUMMARY_RETRIES, || async move {
            let clipped: String = text.chars().take(SUMMARY_MAX_TRANSCRIPT_CHARS).collect();
            let db = self.db(run).await?;
            let call = self.call(run, db, Task::Summarize, "summary");
            let answer = self
                .ai
                .chat(
                    &call,
                    ChatRequest::system_user(
                        SUMMARY_SYSTEM_PROMPT,
                        format!("Transcript:\n\n{clipped}"),
                    ),
                )
                .await
                .map_err(failed)?;
            let summary = answer.text.trim();
            if summary.is_empty() {
                return Err(JobError::failed("The model returned an empty summary"));
            }
            Ok(summary.to_owned())
        })
        .await?;
        let summary = &summary;
        step(ctx, "store-summary", DB_RETRIES, || async move {
            let db = self.db(run).await?;
            voip_calls::Entity::update_many()
                .col_expr(voip_calls::Column::AiSummary, Expr::value(summary))
                .col_expr(voip_calls::Column::AiAnalyzedAt, Expr::value(utc_now()))
                .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
                .filter(voip_calls::Column::Id.eq(&run.call_id))
                .exec(&orm(&db))
                .await
                .map_err(failed)?;
            Ok(())
        })
        .await?;
        publish_entity_event(
            &self.events,
            &run.event_context(),
            CALL_UPDATED,
            &run.call_id,
            &json!({ "id": run.call_id, "aiSummary": true }),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heard(segments: &[(f64, f64, &str)], seconds: f64) -> Heard {
        Heard {
            segments: segments
                .iter()
                .map(|(start, end, text)| (*start, *end, (*text).to_owned()))
                .collect(),
            duration_seconds: seconds,
            provider: Some("mistral".to_owned()),
            model: Some("voxtral-mini-latest".to_owned()),
        }
    }

    #[test]
    fn chunks_line_up_on_the_recording() {
        let segments = assemble(&[
            heard(&[(0.0, 4.0, " Hello. "), (4.0, 6.0, "  ")], 300.0),
            heard(&[(1.5, 3.0, "Goodbye.")], 20.0),
        ]);
        assert_eq!(
            segments,
            vec![
                Segment {
                    text: "Hello.".to_owned(),
                    start: 0.0,
                    end: 4.0
                },
                Segment {
                    text: "Goodbye.".to_owned(),
                    start: 301.5,
                    end: 303.0
                },
            ]
        );
        assert_eq!(
            transcript_text(&segments),
            "[00:00:00] Hello.\n[00:05:01] Goodbye."
        );
    }

    #[test]
    fn timestamps_count_hours() {
        assert_eq!(timestamp(0.0), "00:00:00");
        assert_eq!(timestamp(3_725.9), "01:02:05");
        assert_eq!(timestamp(-3.0), "00:00:00");
    }

    #[test]
    fn a_run_survives_the_job_queue() {
        let run = CallTranscriptionRun {
            workspace_id: "ws_1".to_owned(),
            clerk_org_id: None,
            user_id: "user_1".to_owned(),
            call_id: "vcall_1".to_owned(),
            transcription_id: "trans_1".to_owned(),
            key: "workspaces/ws_1/call-recordings/vcall_1.mp3".to_owned(),
            language: Some("nl".to_owned()),
            run_id: "ctr_1".to_owned(),
        };
        let value = serde_json::to_value(&run).expect("json");
        assert_eq!(value["callId"], "vcall_1");
        assert_eq!(
            serde_json::from_value::<CallTranscriptionRun>(value).expect("back"),
            run
        );
        assert_eq!(run.job_key(), "vcall_1-ctr_1");
        assert_eq!(run.ledger_key("2"), "call-transcript:vcall_1:ctr_1:2");
    }
}
