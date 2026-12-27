//! Scheduled sends (`services/mail/scheduled.ts` and the
//! `SendScheduledEmailWorkflow`): where a scheduled message's delivery run
//! starts ([`ScheduledRuns`], the `SEND_SCHEDULED_EMAIL` Workflow binding on
//! Global), the delivery job itself ([`SendScheduledEmailJob`], a delayed
//! job named `mail.send-scheduled-email`), and the send-now path both share.
//!
//! A run is keyed by its instance id (the message id, or a suffixed one after
//! a reschedule) and the message row records the current one in
//! `trigger_run_id`: a run whose key is no longer the row's skips, which is
//! how a cancelled or rescheduled run ends here (the jobs port has no
//! terminate).

use std::sync::Arc;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::Deserialize;
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_mail_domain::labels::{labels_of, labels_value, remove_labels};
use weldsuite_mail_domain::messages::iso;
use weldsuite_mail_domain::outbound::clock::{now_ms, parse_iso};
use weldsuite_mail_domain::send::{
    SendAttachmentInput, SendDeps, SendError, SendInput, SendOptions, SendResult, send_and_persist,
};
use weldsuite_mail_domain::variables::CrmAccess;
use weldsuite_ports::{BoxFuture, DynJobs, Job, JobContext, JobError, JobRequest, StepRetry};
use weldsuite_schema::tenant::{mail_attachments, mail_messages};

use crate::MailState;
use crate::routes::mail_messages::message_json;
use crate::send::SendContext;

/// The delivery job's name (`SendScheduledEmailWorkflow`).
pub const SEND_SCHEDULED_EMAIL_JOB: &str = "mail.send-scheduled-email";

/// Starts and stops scheduled-send runs (the `SEND_SCHEDULED_EMAIL` binding).
pub trait ScheduledRuns: Send + Sync {
    /// `binding.create({ id, params })`: the run's instance id.
    fn create<'a>(
        &'a self,
        id: &'a str,
        params: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>>;

    /// `(await binding.get(id)).terminate()`, best effort.
    fn terminate<'a>(&'a self, id: &'a str) -> BoxFuture<'a, ()>;
}

/// The request's runs (conformance: the test's binding, or none).
#[derive(Clone)]
pub struct RequestScheduledRuns(pub Option<Arc<dyn ScheduledRuns>>);

/// Runs on the deployment's jobs: a delayed `mail.send-scheduled-email`.
pub struct JobsScheduledRuns {
    pub jobs: Arc<dyn DynJobs>,
}

impl ScheduledRuns for JobsScheduledRuns {
    fn create<'a>(
        &'a self,
        id: &'a str,
        params: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let mut request = JobRequest::new(SEND_SCHEDULED_EMAIL_JOB, id, params)
                .map_err(|error| error.to_string())?;
            if let Some(ms) = params["scheduledFor"].as_str().and_then(parse_iso)
                && let Ok(ms) = u64::try_from(ms)
            {
                request = request
                    .starting_at(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms));
            }
            self.jobs
                .start_boxed(request)
                .await
                .map_err(|error| error.to_string())?;
            Ok(id.to_owned())
        })
    }

    /// A run that is no longer the row's skips on its own.
    fn terminate<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(std::future::ready(()))
    }
}

/// A scheduled row as the send paths read it.
#[derive(Debug, Clone)]
pub(crate) struct ScheduledRow {
    pub(crate) id: String,
    pub(crate) account_id: String,
    pub(crate) send_status: Option<String>,
    pub(crate) trigger_run_id: Option<String>,
    pub(crate) scheduled_for: Option<String>,
    pub(crate) row: Value,
}

/// A live message row (`loadScheduled`).
pub(crate) async fn load_scheduled(db: &PgPool, id: &str) -> Result<Option<ScheduledRow>, DbErr> {
    let row = mail_messages::Entity::find_by_id(id)
        .filter(mail_messages::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(message_json)
        .transpose()?;
    Ok(row.map(|row| ScheduledRow {
        id: row["id"].as_str().unwrap_or_default().to_owned(),
        account_id: row["accountId"].as_str().unwrap_or_default().to_owned(),
        send_status: row["sendStatus"].as_str().map(str::to_owned),
        trigger_run_id: row["triggerRunId"].as_str().map(str::to_owned),
        scheduled_for: row["scheduledFor"].as_str().map(str::to_owned),
        row,
    }))
}

/// How long a claim ([`claim`]) holds: a send takes seconds, so an older one
/// was cut off (a restart) and the message may be sent again.
const CLAIM_MS: i64 = 10 * 60 * 1000;

/// Who is sending a scheduled message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Sending {
    /// Someone pressed Send now.
    Now,
    /// Its delivery job, at the scheduled time.
    Job,
}

impl Sending {
    fn mark(self) -> &'static str {
        match self {
            Self::Now => "#now:",
            Self::Job => "#job:",
        }
    }
}

/// `trigger_run_id` while a message goes out: the run it had, who sends it
/// and since when. The run stays readable, so an interrupted Send now doesn't
/// cost the message its delivery at the scheduled time.
fn claimed_run(run: Option<&str>, by: Sending, now: i64) -> String {
    format!("{}{}{now}", split_run(run).0, by.mark())
}

/// A stored `trigger_run_id` as the run itself and the claim on it.
fn split_run(run: Option<&str>) -> (&str, Option<(Sending, i64)>) {
    let run = run.unwrap_or_default();
    for by in [Sending::Now, Sending::Job] {
        if let Some((base, since)) = run.split_once(by.mark()) {
            return (base, Some((by, since.parse().unwrap_or(0))));
        }
    }
    (run, None)
}

/// The delivery run a message has, whoever is sending it.
pub(crate) fn delivery_run(run: Option<&str>) -> Option<&str> {
    Some(split_run(run).0).filter(|run| !run.is_empty())
}

/// Whether the message is on its way out right now.
pub(crate) fn is_being_sent(run: Option<&str>, now: i64) -> bool {
    split_run(run)
        .1
        .is_some_and(|(_, since)| now - since < CLAIM_MS)
}

/// Whether the job `key` is to send a message whose stored run is `run`: it
/// is the message's current run, and nobody pressed Send now meanwhile. A
/// claim of the job's own is one of its earlier attempts.
fn job_may_send(run: Option<&str>, key: &str, now: i64) -> bool {
    let (base, claim) = split_run(run);
    (base.is_empty() || base == key)
        && !(is_being_sent(run, now) && claim.is_some_and(|(by, _)| by == Sending::Now))
}

/// Take the message to send it: one sender wins, so a second click on Send
/// now, or the job at the same moment, doesn't send it again. False when it
/// changed since `message` was read (sent, cancelled, rescheduled, or taken
/// by another sender).
pub(crate) async fn claim(db: &PgPool, message: &ScheduledRow, by: Sending) -> Result<bool, DbErr> {
    use mail_messages::Column;
    let run = claimed_run(message.trigger_run_id.as_deref(), by, now_ms());
    let unchanged = match &message.trigger_run_id {
        Some(run) => Column::TriggerRunId.eq(run),
        None => Column::TriggerRunId.is_null(),
    };
    let done = mail_messages::Entity::update_many()
        .col_expr(Column::TriggerRunId, Expr::value(run))
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
        .filter(Column::Id.eq(&message.id))
        .filter(Column::DeletedAt.is_null())
        .filter(Column::SendStatus.eq("scheduled"))
        .filter(unchanged)
        .exec(&orm(db))
        .await?;
    Ok(done.rows_affected == 1)
}

/// `applyScheduledPatch`: the scheduled fields a step changes.
#[derive(Debug, Default)]
#[allow(clippy::option_option)] // unchanged, cleared or set, like the TypeScript patch
pub(crate) struct ScheduledPatch {
    pub(crate) send_status: Option<&'static str>,
    /// `Some(None)` clears it.
    pub(crate) scheduled_for: Option<Option<String>>,
    pub(crate) trigger_run_id: Option<Option<String>>,
    pub(crate) sent_at: Option<String>,
    pub(crate) external_message_id: Option<String>,
    pub(crate) drop_scheduled_label: bool,
    pub(crate) soft_delete: bool,
    pub(crate) delivery: Option<(&'static str, String)>,
}

/// An ISO time (`toISOString()`) as the `timestamp` column holds it, as
/// `$n::timestamp` read it.
fn timestamp(text: &str) -> Result<PrimitiveDateTime, DbErr> {
    OffsetDateTime::parse(text, &Rfc3339)
        .map(utc_timestamp)
        .map_err(|error| DbErr::Type(format!("invalid timestamp {text:?}: {error}")))
}

pub(crate) async fn apply_scheduled_patch(
    db: &PgPool,
    id: &str,
    patch: ScheduledPatch,
) -> Result<bool, DbErr> {
    use mail_messages::Column;
    let labels: Option<Option<Value>> = mail_messages::Entity::find_by_id(id)
        .select_only()
        .column(Column::Labels)
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some(labels) = labels else {
        return Ok(false);
    };
    let labels = patch.drop_scheduled_label.then(|| {
        labels_value(&remove_labels(
            &labels_of(labels.as_ref()),
            &["SCHEDULED".to_owned()],
        ))
    });
    let now = utc_now();
    let mut update =
        mail_messages::Entity::update_many().col_expr(Column::UpdatedAt, Expr::value(now));
    if let Some(status) = patch.send_status {
        update = update.col_expr(Column::SendStatus, Expr::value(status));
    }
    if let Some(at) = patch.scheduled_for {
        let at = at.as_deref().map(timestamp).transpose()?;
        update = update.col_expr(Column::ScheduledFor, Expr::value(at));
    }
    if let Some(run) = patch.trigger_run_id {
        update = update.col_expr(Column::TriggerRunId, Expr::value(run));
    }
    if let Some(sent_at) = patch.sent_at {
        update = update.col_expr(Column::SentDate, Expr::value(timestamp(&sent_at)?));
    }
    if let Some(external) = patch.external_message_id {
        update = update.col_expr(Column::ExternalMessageId, Expr::value(external));
    }
    if let Some((status, detail)) = patch.delivery {
        update = update
            .col_expr(Column::DeliveryStatus, Expr::value(status))
            .col_expr(Column::DeliveryDetail, Expr::value(detail))
            .col_expr(Column::DeliveryUpdatedAt, Expr::value(now));
    }
    if let Some(labels) = labels {
        update = update.col_expr(Column::Labels, Expr::value(labels));
    }
    if patch.soft_delete {
        update = update.col_expr(Column::DeletedAt, Expr::value(now));
    }
    update.filter(Column::Id.eq(id)).exec(&orm(db)).await?;
    Ok(true)
}

/// A database error in the send path: `sendAndPersist`'s internal error.
#[allow(clippy::needless_pass_by_value)] // a `map_err` callback
fn internal(error: DbErr) -> SendError {
    SendError::Internal(error.to_string())
}

/// The key on a scheduled message's `from` that says it was scheduled to go
/// out as an email group (ADR MAIL-017). A message scheduled as the mailbox
/// itself has no such key, and goes out from the mailbox's address at the send
/// time, even when that address changed in between.
pub(crate) const SEND_AS_GROUP: &str = "sendAsGroup";

/// The address to send a scheduled message as: the stored group address when
/// it was scheduled as a group (the send checks the group's rules again), else
/// none, for the mailbox itself.
fn scheduled_from_address(from: &Value) -> Option<String> {
    if from[SEND_AS_GROUP].as_bool() != Some(true) {
        return None;
    }
    from["email"].as_str().map(str::to_owned)
}

/// The `Reply-To` a message was scheduled with (`{ "email" }`), so the mail
/// that goes out carries the header its stored copy shows.
fn scheduled_reply_to(reply_to: &Value) -> Option<String> {
    reply_to["email"]
        .as_str()
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .map(str::to_owned)
}

/// The addresses of a recipient column.
fn addresses(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.get("email").and_then(Value::as_str))
        .filter(|e| !e.is_empty())
        .map(str::to_owned)
        .collect()
}

/// A stored attachment: file name, content type, size, storage path.
type StoredFile = (String, Option<String>, i32, Option<String>);

/// The message's live attachments that are in storage, to send again.
async fn stored_attachments(db: &PgPool, id: &str) -> Result<Vec<SendAttachmentInput>, DbErr> {
    let rows: Vec<StoredFile> = mail_attachments::Entity::find()
        .select_only()
        .columns([
            mail_attachments::Column::FileName,
            mail_attachments::Column::ContentType,
            mail_attachments::Column::Size,
            mail_attachments::Column::StoragePath,
        ])
        .filter(mail_attachments::Column::MessageId.eq(id))
        .filter(mail_attachments::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(filename, content_type, size, path)| {
            path.filter(|p| !p.is_empty())
                .map(|file_key| SendAttachmentInput {
                    filename,
                    content_type,
                    size: i64::from(size),
                    file_key,
                })
        })
        .collect())
}

/// `sendScheduledNow`'s send: the stored message through `sendAndPersist`,
/// then the scheduled row becomes the sent copy. On a partial send the
/// scheduled row goes; on any other failure it is left as it was for the
/// caller to restore or fail. The caller has claimed it ([`claim`]). Once the
/// mail is out this answers `Ok` whatever happens to its rows: an error would
/// have the caller send it again.
pub(crate) async fn deliver(
    deps: &SendDeps<'_>,
    org: &str,
    user_id: &str,
    message: &ScheduledRow,
    crm_access: &CrmAccess,
) -> Result<SendResult, SendError> {
    let attachments = stored_attachments(deps.db, &message.id)
        .await
        .map_err(internal)?;
    let row = &message.row;
    let cc = addresses(&row["cc"]);
    let bcc = addresses(&row["bcc"]);
    let references = row["references"].as_array().map(|items| {
        items
            .iter()
            .filter_map(|r| r.as_str().map(str::to_owned))
            .collect::<Vec<_>>()
    });
    let mut input = SendInput {
        to: addresses(&row["to"]),
        cc: (!cc.is_empty()).then_some(cc),
        bcc: (!bcc.is_empty()).then_some(bcc),
        subject: row["subject"].as_str().map(str::to_owned),
        body: row["textBody"].as_str().map(str::to_owned),
        html_body: row["htmlBody"].as_str().map(str::to_owned),
        reply_to: scheduled_reply_to(&row["replyTo"]),
        in_reply_to: row["inReplyTo"].as_str().map(str::to_owned),
        references,
        attachments,
        idempotency_key: None,
        from_address: scheduled_from_address(&row["from"]),
    };
    // The compose variables, filled when the mail goes out (TASK-74); the CRM
    // ones only from a person the sender may read.
    weldsuite_mail_domain::variables::fill_send_input(deps.db, &mut input, crm_access)
        .await
        .map_err(internal)?;
    let options = SendOptions {
        source: Some("scheduled".to_owned()),
        ..SendOptions::default()
    };
    match send_and_persist(deps, org, user_id, &message.account_id, &input, &options).await {
        Ok(result) => {
            if let Err(error) = keep_sent_row(deps.db, message, &result).await {
                tracing::error!(%error, message = %message.id, "[mail-scheduled] sent, but not recorded");
            }
            Ok(result)
        }
        Err(error) => {
            if matches!(&error, SendError::Mail { code, .. } if code == "PARTIALLY_SENT") {
                apply_scheduled_patch(
                    deps.db,
                    &message.id,
                    ScheduledPatch {
                        send_status: Some("cancelled"),
                        scheduled_for: Some(None),
                        trigger_run_id: Some(None),
                        soft_delete: true,
                        ..ScheduledPatch::default()
                    },
                )
                .await
                .map_err(internal)?;
            }
            Err(error)
        }
    }
}

/// The stored row becomes the canonical sent copy, first of all; then the
/// second copy `sendAndPersist` recorded goes.
async fn keep_sent_row(
    db: &PgPool,
    message: &ScheduledRow,
    result: &SendResult,
) -> Result<(), DbErr> {
    apply_scheduled_patch(
        db,
        &message.id,
        ScheduledPatch {
            send_status: Some("sent"),
            scheduled_for: Some(None),
            sent_at: Some(iso(OffsetDateTime::now_utc())),
            external_message_id: Some(result.external_message_id.clone()),
            trigger_run_id: Some(None),
            drop_scheduled_label: true,
            ..ScheduledPatch::default()
        },
    )
    .await?;
    mail_attachments::Entity::delete_many()
        .filter(mail_attachments::Column::MessageId.eq(&result.message_id))
        .exec(&orm(db))
        .await?;
    mail_messages::Entity::delete_many()
        .filter(mail_messages::Column::Id.eq(&result.message_id))
        .filter(mail_messages::Column::AccountId.eq(&message.account_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// A workspace's tenant database for the delivery job.
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// `SendScheduledEmailParams`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_field_names)] // `SendScheduledEmailParams`, named as TypeScript names them
struct Params {
    /// The Clerk org id the schedule was made under.
    workspace_id: String,
    user_id: String,
    message_id: String,
}

/// The WeldCRM people the user who scheduled a mail may read now: its send
/// fills the compose variables only from one of them (TASK-74). A permission
/// lookup that fails answers none, so the variables stay as written.
async fn crm_access_of(db: &PgPool, user_id: &str) -> CrmAccess {
    use weldsuite_catalogs::permission_keys::{PEOPLE_READ, PEOPLE_SCOPE_ALL};
    if user_id.is_empty() || user_id == "system" {
        return CrmAccess::None;
    }
    let queries = weldsuite_db::TenantPermissionQueries::new(db.clone());
    match weldsuite_permissions::resolve_effective_permissions(&queries, user_id).await {
        Ok(resolved) => CrmAccess::new(
            weldsuite_permissions::has_app_permission(&resolved, PEOPLE_READ, None),
            weldsuite_permissions::has_app_permission(&resolved, PEOPLE_SCOPE_ALL, None),
            user_id,
        ),
        Err(_) => CrmAccess::None,
    }
}

/// `SendScheduledEmailWorkflow`: at the scheduled time (the job starts
/// then), send the stored message unless it was cancelled, rescheduled or
/// sent meanwhile. A refusal marks it failed.
pub struct SendScheduledEmailJob {
    pub state: MailState,
    pub tenants: TenantDatabases,
}

impl SendScheduledEmailJob {
    async fn send_once(&self, key: &str, params: &Params) -> Result<String, JobError> {
        let db = (self.tenants)(params.workspace_id.clone())
            .await
            .map_err(JobError::Failed)?;
        let fail = |error: DbErr| JobError::Failed(error.to_string());
        let Some(message) = load_scheduled(&db, &params.message_id)
            .await
            .map_err(fail)?
        else {
            return Ok("skipped".to_owned());
        };
        if message.send_status.as_deref() != Some("scheduled")
            || !job_may_send(message.trigger_run_id.as_deref(), key, now_ms())
            || !claim(&db, &message, Sending::Job).await.map_err(fail)?
        {
            return Ok("skipped".to_owned());
        }
        let context = SendContext::for_state(&self.state).with_crm(
            &self.state,
            weldsuite_events::EventContext::new(
                &params.workspace_id,
                &params.user_id,
                weldsuite_events::EventSource::System,
            ),
        );
        let deps = context.deps_for(&db);
        let crm_access = crm_access_of(&db, &params.user_id).await;
        match deliver(
            &deps,
            &params.workspace_id,
            &params.user_id,
            &message,
            &crm_access,
        )
        .await
        {
            Ok(_) => Ok("sent".to_owned()),
            Err(SendError::Mail { code, .. }) if code == "PARTIALLY_SENT" => Ok("sent".to_owned()),
            Err(error) => {
                let detail = match &error {
                    SendError::Mail { message, .. } | SendError::Internal(message) => {
                        message.clone()
                    }
                };
                tracing::warn!(
                    "[SendScheduledEmail] {} failed: {detail}",
                    params.message_id
                );
                apply_scheduled_patch(
                    &db,
                    &params.message_id,
                    ScheduledPatch {
                        send_status: Some("failed"),
                        trigger_run_id: Some(None),
                        delivery: Some(("failed", detail.chars().take(500).collect())),
                        ..ScheduledPatch::default()
                    },
                )
                .await
                .map_err(fail)?;
                Ok("failed".to_owned())
            }
        }
    }
}

impl Job for SendScheduledEmailJob {
    fn name(&self) -> &'static str {
        SEND_SCHEDULED_EMAIL_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let params: Params = serde_json::from_value(payload)?;
            let key = ctx.key().to_owned();
            let outcome: String =
                weldsuite_ports::step(ctx, "send-email", StepRetry::default(), || {
                    self.send_once(&key, &params)
                })
                .await?;
            tracing::info!(message = %params.message_id, outcome, "[SendScheduledEmail] done");
            Ok(())
        })
    }
}

/// The params a run is created with.
pub(crate) fn run_params(
    org: &str,
    user_id: &str,
    message_id: &str,
    account_id: &str,
    scheduled_for: &str,
) -> Value {
    json!({
        "workspaceId": org,
        "userId": user_id,
        "messageId": message_id,
        "accountId": account_id,
        "scheduledFor": scheduled_for,
    })
}

/// `Date.now()`.
pub(crate) fn now_millis() -> i64 {
    now_ms()
}

#[cfg(test)]
mod tests {
    use super::{
        CLAIM_MS, SEND_AS_GROUP, Sending, claimed_run, is_being_sent, job_may_send,
        scheduled_from_address, scheduled_reply_to,
    };
    use serde_json::json;

    #[test]
    fn a_message_scheduled_as_a_group_goes_out_as_that_group() {
        let from = json!({ "email": "info@acme.nl", "name": "Info", SEND_AS_GROUP: true });
        assert_eq!(
            scheduled_from_address(&from).as_deref(),
            Some("info@acme.nl")
        );
    }

    #[test]
    fn a_message_scheduled_as_the_mailbox_goes_out_from_its_current_address() {
        // The stored address may be the mailbox's old one: it is not asked for.
        assert_eq!(
            scheduled_from_address(&json!({ "email": "old@acme.nl", "name": "Sales" })),
            None
        );
        assert_eq!(
            scheduled_from_address(&json!({ "email": "old@acme.nl", SEND_AS_GROUP: false })),
            None
        );
        assert_eq!(scheduled_from_address(&json!(null)), None);
    }

    #[test]
    fn a_message_being_sent_now_is_not_sent_by_its_job_too() {
        let run = claimed_run(Some("msg_1-r5"), Sending::Now, 1_000);
        assert!(is_being_sent(Some(&run), 2_000));
        assert!(!job_may_send(Some(&run), "msg_1-r5", 2_000));
        // The send was cut off: the job still delivers it, an older run doesn't.
        let later = 1_000 + CLAIM_MS;
        assert!(!is_being_sent(Some(&run), later));
        assert!(job_may_send(Some(&run), "msg_1-r5", later));
        assert!(!job_may_send(Some(&run), "msg_1", later));
    }

    /// Runs when `WELDSUITE_TEST_TENANT_URL` is set (a tenant database).
    #[allow(clippy::disallowed_methods, reason = "test fixtures")]
    #[tokio::test]
    async fn only_one_sender_gets_a_message() {
        use super::{claim, load_scheduled};

        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("test database not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 2).expect("tenant pool");
        sqlx::raw_sql(sqlx::AssertSqlSafe(
            r#"
            delete from mail_messages where account_id = 'mail_schedclaim';
            delete from mail_accounts where id = 'mail_schedclaim';
            insert into mail_accounts (id, name, email, is_shared, assigned_user_ids)
              values ('mail_schedclaim', 'Mine', 'mine@schedclaim.test', false, '[]');
            insert into mail_messages (id, account_id, message_id, thread_id, "from", "to",
                                       subject, sent_date, labels, source, send_status,
                                       scheduled_for, trigger_run_id)
              values ('msg_schedclaim', 'mail_schedclaim', '<later@schedclaim.test>',
                      'thr_schedclaim', '{"email":"mine@schedclaim.test"}', '[]', 'Later',
                      now(), '["SENT","SCHEDULED"]', 'sent', 'scheduled',
                      now() + interval '5 days', 'msg_schedclaim');"#,
        ))
        .execute(&db)
        .await
        .expect("sql");
        let load = || async {
            load_scheduled(&db, "msg_schedclaim")
                .await
                .expect("query")
                .expect("the message")
        };

        // Two clicks that both read the message before either took it.
        let (first, second) = (load().await, load().await);
        assert!(claim(&db, &first, Sending::Now).await.expect("claim"));
        assert!(!claim(&db, &second, Sending::Now).await.expect("claim"));

        let taken = load().await;
        let now = super::now_millis();
        assert!(is_being_sent(taken.trigger_run_id.as_deref(), now));
        assert!(!job_may_send(
            taken.trigger_run_id.as_deref(),
            "msg_schedclaim",
            now
        ));
    }

    #[test]
    fn a_job_goes_on_after_its_own_earlier_attempt() {
        let run = claimed_run(Some("msg_1"), Sending::Job, 1_000);
        assert!(is_being_sent(Some(&run), 2_000));
        assert!(job_may_send(Some(&run), "msg_1", 2_000));
        // Claimed again: still one mark, on the same run.
        assert_eq!(
            claimed_run(Some(&run), Sending::Now, 9_000),
            "msg_1#now:9000"
        );
    }

    #[test]
    fn a_job_sends_only_its_current_run() {
        assert!(job_may_send(Some("msg_1"), "msg_1", 0));
        assert!(job_may_send(None, "msg_1", 0));
        assert!(!job_may_send(Some("msg_1-r5"), "msg_1", 0));
        assert!(!is_being_sent(Some("msg_1"), 0));
    }

    #[test]
    fn a_message_scheduled_with_a_reply_to_goes_out_with_it() {
        assert_eq!(
            scheduled_reply_to(&json!({ "email": "support@acme.nl" })).as_deref(),
            Some("support@acme.nl")
        );
        assert_eq!(scheduled_reply_to(&json!({ "email": "  " })), None);
        assert_eq!(scheduled_reply_to(&json!(null)), None);
    }
}
