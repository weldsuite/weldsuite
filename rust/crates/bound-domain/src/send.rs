//! The send pipeline (ADR BOUND-007): scheduling, the campaign's state
//! changes, test sends, and the worker the `bound-send` consumer runs for one
//! workspace.
//!
//! Scheduling runs the checks, stores the rendered snapshot (`html`,
//! `text_content` and the `bound_links`) and marks the workspace due in the
//! master due index (kind `bound_send`). The `bound-send-sweep` cron lists the
//! due workspaces from the index only and queues one message each; the
//! worker ([`run_workspace`]) then opens that tenant: it moves due campaigns
//! to `sending`, freezes the audience into `bound_sends` once, and submits
//! the queued sends in batches within the workspace's daily limit and monthly
//! allowance (the `campaign_emails` meter, counted per batch before it goes).
//!
//! At most once per recipient: a send is claimed (`queued` to `submitting`)
//! by one conditional update before the message is built, and marked
//! `submitted` after the MTA took it. A crash in between leaves
//! `submitting`, which is never sent again; it becomes `unknown` when the
//! campaign finishes. One tick runs per workspace at a time (an advisory
//! lock on the master database), so the limits are never spent twice and a
//! `submitting` row at the finish is always one a crashed tick left.

use std::collections::HashMap;
use std::time::{Duration as StdDuration, Instant};

use sea_orm::sea_query::{Alias, Expr, Func, OnConflict, Query};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, ExprTrait as _,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::Value;
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::{BOUND_CAMPAIGN_PAUSED, BOUND_CAMPAIGN_SENT};
use weldsuite_core_domain::meters::LimitReason;
use weldsuite_db::due_index;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::{
    bound_campaigns as campaigns, bound_links as links, bound_sends as sends,
    bound_subscriptions as subs, bound_suppressions as suppressions, people,
};

use crate::audience::{self, Audience};
use crate::checks::{self, CheckContext, CheckReport, Sender};
use crate::config::BoundConfig;
use crate::delivery;
use crate::document::Document;
use crate::email::email_hash;
use crate::merge::{CampaignVars, ContactVars, MergeContext, WorkspaceVars};
use crate::personalize::{
    Personalizer, RecipientLinks, Utm, personalize_subject, untracked_clicks,
};
use crate::policy::{self, Tier};
use crate::quota;
use crate::render::{Rendered, render};
use crate::submit::{MarketingTransport, OutgoingMessage, SubmitError};
use crate::tokens::{TokenKind, Urls, sign};

/// The due-index kind.
pub const DUE_KIND: &str = "bound_send";
/// The `JetStream` subject, stream and durable consumer of the send queue.
pub const SEND_SUBJECT: &str = "bound.send";
pub const SEND_STREAM: &str = "BOUND_SEND";
pub const SEND_CONSUMER: &str = "bound-send";

/// Sends submitted between two looks at the campaign's state.
pub const BATCH: i64 = 50;
/// Audience rows frozen per insert.
const FREEZE_PAGE: u64 = 1_000;
/// The advisory-lock class of a workspace's tick; the second key is the
/// hash of the workspace id.
const TICK_LOCK_CLASS: i32 = 0x0B0D_5E4D;
/// When another tick of the workspace holds the lock: look again shortly.
const LOCKED_RECHECK: Duration = Duration::minutes(1);
/// Retry delay when the MTA cannot be reached.
const UNAVAILABLE_RETRY: Duration = Duration::minutes(5);
/// The recheck when sending is switched off.
const OFF_RECHECK: Duration = Duration::minutes(5);

// ---------------------------------------------------------------------------
// State changes
// ---------------------------------------------------------------------------

/// Why a campaign's state could not be changed.
#[derive(Debug)]
pub enum StateError {
    NotFound,
    /// The campaign is in a status this change does not apply to.
    Wrong(String),
    /// The checks that failed.
    ChecksFailed(CheckReport),
    /// A member already resumed this auto-paused campaign: staff must.
    NeedsStaff,
    /// The workspace is suspended.
    Suspended,
    Db(DbErr),
}

impl From<DbErr> for StateError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

/// The campaign as an entity event's data: the row without its content.
#[must_use]
pub fn campaign_event_data(campaign: &campaigns::Model) -> Value {
    let mut data = serde_json::to_value(campaign).unwrap_or(Value::Null);
    if let Some(map) = data.as_object_mut() {
        for key in ["html", "textContent", "document"] {
            map.remove(key);
        }
    }
    data
}

async fn find(db: &PgPool, campaign_id: &str) -> Result<campaigns::Model, StateError> {
    campaigns::Entity::find_by_id(campaign_id.to_owned())
        .filter(campaigns::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or(StateError::NotFound)
}

/// Runs the checks, stores the snapshot and schedules the campaign for `at`
/// (now when `None` or in the past).
///
/// # Errors
/// [`StateError::Wrong`] unless the campaign is a draft,
/// [`StateError::ChecksFailed`] while a check fails.
pub async fn schedule(
    ctx: &CheckContext<'_>,
    campaign_id: &str,
    at: Option<OffsetDateTime>,
) -> Result<campaigns::Model, StateError> {
    let campaign = find(ctx.tenant, campaign_id).await?;
    if campaign.status != "draft" {
        return Err(StateError::Wrong(campaign.status));
    }
    let evaluation = checks::run(ctx, &campaign).await?;
    if !evaluation.report.ok {
        return Err(StateError::ChecksFailed(evaluation.report));
    }
    let Some(rendered) = evaluation.rendered else {
        return Err(StateError::Db(DbErr::Custom(
            "the checks passed without a rendered message".to_owned(),
        )));
    };
    let when = at.filter(|at| *at > ctx.now).unwrap_or(ctx.now);
    let db = orm(ctx.tenant);
    links::Entity::delete_many()
        .filter(links::Column::CampaignId.eq(campaign_id))
        .exec(&db)
        .await?;
    if !rendered.links.is_empty() {
        let rows = rendered
            .links
            .iter()
            .enumerate()
            .map(|(idx, url)| links::ActiveModel {
                id: Set(generate_id("blnk")),
                campaign_id: Set(campaign_id.to_owned()),
                idx: Set(i32::try_from(idx).unwrap_or(i32::MAX)),
                url: Set(url.clone()),
                click_total: Set(0),
                click_unique: Set(0),
            });
        links::Entity::insert_many(rows)
            .exec_without_returning(&db)
            .await?;
    }
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("scheduled"))
        .col_expr(campaigns::Column::ScheduledAt, Expr::value(when))
        .col_expr(campaigns::Column::Html, Expr::value(rendered.html))
        .col_expr(campaigns::Column::TextContent, Expr::value(rendered.text))
        .col_expr(campaigns::Column::RecipientsTotal, Expr::value(0_i32))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(ctx.now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("draft"))
        .exec(&db)
        .await?;
    if moved.rows_affected == 0 {
        return Err(StateError::Wrong("scheduled".to_owned()));
    }
    due_index::mark_due(ctx.master, DUE_KIND, ctx.workspace_id, when).await;
    find(ctx.tenant, campaign_id).await
}

/// `scheduled` back to `draft`.
///
/// # Errors
/// [`StateError::Wrong`] unless the campaign is scheduled and not started.
pub async fn unschedule(db: &PgPool, campaign_id: &str) -> Result<campaigns::Model, StateError> {
    let campaign = find(db, campaign_id).await?;
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("draft"))
        .col_expr(
            campaigns::Column::ScheduledAt,
            Expr::value(Option::<OffsetDateTime>::None),
        )
        .col_expr(
            campaigns::Column::UpdatedAt,
            Expr::value(OffsetDateTime::now_utc()),
        )
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("scheduled"))
        .exec(&orm(db))
        .await?;
    if moved.rows_affected == 0 {
        return Err(StateError::Wrong(campaign.status));
    }
    find(db, campaign_id).await
}

/// A member's pause: `scheduled` or `sending` to `paused`, reason `manual`
/// (a stored code; `policy::reason_text` writes it out).
///
/// # Errors
/// [`StateError::Wrong`] when the campaign is neither.
pub async fn pause(db: &PgPool, campaign_id: &str) -> Result<campaigns::Model, StateError> {
    let campaign = find(db, campaign_id).await?;
    let now = OffsetDateTime::now_utc();
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("paused"))
        .col_expr(campaigns::Column::PausedAt, Expr::value(now))
        .col_expr(
            campaigns::Column::PauseReason,
            Expr::value(policy::MANUAL_PAUSE),
        )
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.is_in(["scheduled", "sending"]))
        .exec(&orm(db))
        .await?;
    if moved.rows_affected == 0 {
        return Err(StateError::Wrong(campaign.status));
    }
    find(db, campaign_id).await
}

/// Resumes a paused campaign. A campaign the policy paused may be resumed
/// once by a member (`staff` false) and after that only by staff.
///
/// # Errors
/// [`StateError::Wrong`] unless paused, [`StateError::NeedsStaff`],
/// [`StateError::ChecksFailed`] when the sender's checks fail,
/// [`StateError::Suspended`].
pub async fn resume(
    db: &PgPool,
    master: &PgPool,
    workspace_id: &str,
    campaign_id: &str,
    staff: bool,
) -> Result<campaigns::Model, StateError> {
    let campaign = find(db, campaign_id).await?;
    if campaign.status != "paused" {
        return Err(StateError::Wrong(campaign.status));
    }
    let auto = policy::is_auto_pause(campaign.pause_reason.as_deref());
    if auto && !staff && campaign.resume_count >= policy::MEMBER_RESUMES {
        return Err(StateError::NeedsStaff);
    }
    // The sender may have changed while the campaign was paused (its own
    // fields, or the settings it falls back to): check it again.
    let settings = weldsuite_schema::tenant::bound_settings::Entity::find()
        .one(&orm(db))
        .await?;
    let sender = checks::sender_of(&campaign, settings.as_ref());
    let sender_checks = checks::sender_checks(db, sender.as_ref()).await?;
    if sender_checks.iter().any(|check| !check.ok) {
        return Err(StateError::ChecksFailed(CheckReport::new(sender_checks)));
    }
    let row = policy::load(master, workspace_id).await?;
    if Tier::of_row(&row.tier) == Tier::Suspended {
        return Err(StateError::Suspended);
    }
    let now = OffsetDateTime::now_utc();
    let next = if campaign.started_at.is_some() {
        "sending"
    } else {
        "scheduled"
    };
    let resumes = campaign.resume_count + i32::from(auto);
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value(next))
        .col_expr(
            campaigns::Column::PausedAt,
            Expr::value(Option::<OffsetDateTime>::None),
        )
        .col_expr(
            campaigns::Column::PauseReason,
            Expr::value(Option::<String>::None),
        )
        .col_expr(campaigns::Column::ResumeCount, Expr::value(resumes))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("paused"))
        .exec(&orm(db))
        .await?;
    if moved.rows_affected == 0 {
        return Err(StateError::Wrong("resumed".to_owned()));
    }
    due_index::mark_due(master, DUE_KIND, workspace_id, now).await;
    find(db, campaign_id).await
}

/// Cancels a scheduled, sending or paused campaign; its queued sends are
/// skipped.
///
/// # Errors
/// [`StateError::Wrong`] for any other status.
pub async fn cancel(db: &PgPool, campaign_id: &str) -> Result<campaigns::Model, StateError> {
    let campaign = find(db, campaign_id).await?;
    let conn = orm(db);
    let now = OffsetDateTime::now_utc();
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("cancelled"))
        .col_expr(campaigns::Column::FinishedAt, Expr::value(now))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.is_in(["scheduled", "sending", "paused"]))
        .exec(&conn)
        .await?;
    if moved.rows_affected == 0 {
        return Err(StateError::Wrong(campaign.status));
    }
    let skipped = sends::Entity::update_many()
        .col_expr(sends::Column::Status, Expr::value("skipped"))
        .col_expr(sends::Column::SkipReason, Expr::value("cancelled"))
        .col_expr(sends::Column::UpdatedAt, Expr::value(now))
        .filter(sends::Column::CampaignId.eq(campaign_id))
        .filter(sends::Column::Status.eq("queued"))
        .exec(&conn)
        .await?;
    if skipped.rows_affected > 0 {
        let count = i32::try_from(skipped.rows_affected).unwrap_or(i32::MAX);
        campaigns::Entity::update_many()
            .col_expr(
                campaigns::Column::SkippedCount,
                Expr::col(campaigns::Column::SkippedCount).add(count),
            )
            .filter(campaigns::Column::Id.eq(campaign_id))
            .exec(&conn)
            .await?;
    }
    find(db, campaign_id).await
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/// The extra headers of a campaign message, in order (BOUND-004, BOUND-006):
/// the https one-click `List-Unsubscribe` only (no mailbox handles a mailto),
/// `List-Unsubscribe-Post`, `Precedence`, `Feedback-ID` and the MTA tag.
#[must_use]
pub fn campaign_headers(
    urls: &Urls,
    workspace_id: &str,
    campaign_id: &str,
    send_id: &str,
    unsubscribe_token: &str,
) -> Vec<(String, String)> {
    vec![
        (
            "List-Unsubscribe".to_owned(),
            format!("<{}>", urls.list_unsubscribe(unsubscribe_token)),
        ),
        (
            "List-Unsubscribe-Post".to_owned(),
            "List-Unsubscribe=One-Click".to_owned(),
        ),
        ("Precedence".to_owned(), "bulk".to_owned()),
        (
            "Feedback-ID".to_owned(),
            format!("{campaign_id}:{workspace_id}:marketing:weldsuite"),
        ),
        (
            "X-WeldSuite-Tag".to_owned(),
            format!("bound.{workspace_id}.{send_id}"),
        ),
    ]
}

fn utm_of(campaign: &campaigns::Model) -> Option<Utm> {
    let value = campaign.utm.as_ref()?.as_object()?;
    let field = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    let utm = Utm {
        source: field("source"),
        medium: field("medium"),
        campaign: field("campaign"),
        content: field("content"),
        term: field("term"),
    };
    (utm != Utm::default()).then_some(utm)
}

/// The recipient's links: signed click tokens per link (or the plain URLs
/// with UTM when click tracking is off), the unsubscribe, preferences and
/// web-view pages, and the open pixel when open tracking is on.
fn recipient_links(
    campaign: &campaigns::Model,
    rendered: &Rendered,
    urls: &Urls,
    key: &[u8],
    workspace_id: &str,
    send_id: &str,
) -> (RecipientLinks, String) {
    let unsubscribe = sign(key, TokenKind::Unsubscribe, workspace_id, send_id, None);
    let clicks = if campaign.track_clicks {
        (0..rendered.links.len())
            .map(|idx| {
                let token = sign(
                    key,
                    TokenKind::Click,
                    workspace_id,
                    send_id,
                    u32::try_from(idx).ok(),
                );
                urls.click(&token)
            })
            .collect()
    } else {
        untracked_clicks(&rendered.links, utm_of(campaign).as_ref())
    };
    let links = RecipientLinks {
        clicks,
        unsubscribe: urls.unsubscribe_page(&unsubscribe),
        preferences: urls.preferences_page(&unsubscribe),
        web_view: urls.web_view(&sign(key, TokenKind::WebView, workspace_id, send_id, None)),
        open_pixel: campaign
            .track_opens
            .then(|| urls.open(&sign(key, TokenKind::Open, workspace_id, send_id, None))),
    };
    (links, unsubscribe)
}

/// The campaign's rendered snapshot as stored by [`schedule`].
async fn snapshot(db: &PgPool, campaign: &campaigns::Model) -> Result<Option<Rendered>, DbErr> {
    let (Some(html), Some(text)) = (&campaign.html, &campaign.text_content) else {
        return Ok(None);
    };
    let rows = links::Entity::find()
        .filter(links::Column::CampaignId.eq(campaign.id.as_str()))
        .order_by_asc(links::Column::Idx)
        .all(&orm(db))
        .await?;
    Ok(Some(Rendered {
        html: html.clone(),
        text: text.clone(),
        links: rows.into_iter().map(|row| row.url).collect(),
        warnings: Vec::new(),
    }))
}

/// Why a test send failed.
#[derive(Debug)]
pub enum TestError {
    /// The campaign has no sender or no valid content.
    NotReady(String),
    Submit(SubmitError),
    Db(DbErr),
}

/// Sends the campaign to `to`, with sample merge values and links that go
/// nowhere, from the sender the campaign would use; the subject starts with
/// `[Test] `. Not counted. Tag `bound.<workspace id>.test`.
///
/// # Errors
/// [`TestError::NotReady`] without a sender or valid content.
pub async fn send_test(
    ctx: &CheckContext<'_>,
    transport: &dyn MarketingTransport,
    campaign: &campaigns::Model,
    to: &str,
) -> Result<(), TestError> {
    let settings = weldsuite_schema::tenant::bound_settings::Entity::find()
        .one(&orm(ctx.tenant))
        .await
        .map_err(TestError::Db)?;
    let sender = checks::sender_of(campaign, settings.as_ref())
        .ok_or_else(|| TestError::NotReady("The campaign has no sender address".to_owned()))?;
    let value = campaign
        .document
        .clone()
        .ok_or_else(|| TestError::NotReady("The campaign has no content yet".to_owned()))?;
    let mut document: Document = serde_json::from_value(value)
        .map_err(|_| TestError::NotReady("The content is not a valid document".to_owned()))?;
    document.sanitize();
    let rendered = render(&checks::render_input(
        &document,
        campaign,
        settings.as_ref(),
    ))
    .map_err(|error| TestError::NotReady(error.to_string()))?;
    let merge = MergeContext::sample(ctx.workspace_name, &campaign.subject);
    let personalizer =
        Personalizer::new(&rendered).map_err(|error| TestError::NotReady(error.to_string()))?;
    let (html, text) = personalizer
        .render(&merge, &RecipientLinks::sample(rendered.links.len()))
        .map_err(|error| TestError::NotReady(error.to_string()))?;
    let subject = personalize_subject(&campaign.subject, &merge)
        .map_err(|error| TestError::NotReady(error.to_string()))?;
    let message = OutgoingMessage {
        from_name: sender.name,
        from_email: sender.email,
        reply_to: sender.reply_to,
        to: to.to_owned(),
        subject: format!("[Test] {subject}"),
        html,
        text,
        headers: vec![(
            "X-WeldSuite-Tag".to_owned(),
            format!("bound.{}.test", ctx.workspace_id),
        )],
    };
    transport
        .submit(&message)
        .await
        .map_err(TestError::Submit)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------

/// What one tick of a workspace's worker needs.
pub struct TickDeps<'a> {
    pub tenant: &'a PgPool,
    pub master: &'a PgPool,
    pub workspace_id: &'a str,
    pub config: &'a BoundConfig,
    /// The `weldbound-sending` flag.
    pub sending_enabled: bool,
    pub events: &'a EntityEventPublisher,
    /// The system context of the workspace's entity events.
    pub event_ctx: &'a EventContext,
    pub now: OffsetDateTime,
    /// How long the tick may submit before it yields.
    pub budget: StdDuration,
}

/// What the tick did and when to look again.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Tick {
    /// The next time this workspace has work (`None`: nothing left).
    pub next_due: Option<OffsetDateTime>,
    pub submitted: u64,
    pub finished: u32,
}

/// Tomorrow 00:05 UTC.
#[must_use]
pub fn tomorrow(now: OffsetDateTime) -> OffsetDateTime {
    let day = now.to_offset(time::UtcOffset::UTC).date();
    let next = day.next_day().unwrap_or(day);
    next.midnight().assume_utc() + Duration::minutes(5)
}

enum Flow {
    /// The campaign is done for now (finished, paused, cancelled).
    Done,
    /// Today's limit is used up.
    DayLimit,
    /// The month's allowance is used up (the campaign paused with this
    /// reason).
    QuotaOut(&'static str),
    /// The MTA could not be reached: try again later.
    Unavailable,
    /// The tick's time is up: continue next tick.
    Budget,
}

/// What is left of today's limit; `None` is unlimited.
struct DayRoom(Option<i64>);

impl DayRoom {
    /// The size of the next batch.
    fn batch(&self) -> i64 {
        self.0.map_or(BATCH, |left| Ord::min(left, BATCH))
    }

    fn spend(&mut self, count: i64) {
        self.0 = self.0.map(|left| Ord::max(left - count, 0));
    }
}

/// Everything the tick resolved once.
struct Run<'a> {
    deps: &'a TickDeps<'a>,
    transport: &'a dyn MarketingTransport,
    urls: Urls,
    key: &'a [u8],
    workspace_name: String,
    deadline: Instant,
}

/// The workspace's name, for merge tags.
///
/// # Errors
/// The master database failed.
pub async fn workspace_name(master: &PgPool, workspace_id: &str) -> Result<String, DbErr> {
    let name: Option<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Name)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(name.unwrap_or_default())
}

/// One workspace's tick: start the due campaigns and submit what the limits
/// allow. Only one tick of a workspace runs at a time: each spends from its
/// own reading of the daily limit and the allowance, so two at once could
/// send up to twice as much. A tick that finds the workspace's lock taken
/// does nothing and looks again in a minute.
///
/// # Errors
/// A database failed (the queue retries the message; nothing is sent twice).
pub async fn run_workspace(deps: &TickDeps<'_>) -> Result<Tick, DbErr> {
    let mut lock = deps.master.begin().await.map_err(orm_error)?;
    if !try_tick_lock(&OrmConn::new(&mut lock), deps.workspace_id).await? {
        return Ok(Tick {
            next_due: Some(deps.now + LOCKED_RECHECK),
            ..Tick::default()
        });
    }
    let result = run_locked(deps).await;
    // Nothing was written in the lock's transaction; ending it frees the lock.
    if let Err(error) = lock.rollback().await {
        tracing::warn!(%error, workspace_id = deps.workspace_id, "[bound-send] could not end the tick's lock");
    }
    result
}

/// `select pg_try_advisory_xact_lock(TICK_LOCK_CLASS, hashtext(workspace))`:
/// whether this transaction got the workspace's tick lock (held until it
/// ends).
async fn try_tick_lock(db: &OrmConn<'_>, workspace_id: &str) -> Result<bool, DbErr> {
    let mut select = Query::select();
    select.expr_as(
        Func::cust("pg_try_advisory_xact_lock")
            .arg(TICK_LOCK_CLASS)
            .arg(Func::cust("hashtext").arg(workspace_id)),
        Alias::new("mine"),
    );
    let row = db
        .query_one(&select)
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("pg_try_advisory_xact_lock".to_owned()))?;
    row.try_get("", "mine")
}

async fn run_locked(deps: &TickDeps<'_>) -> Result<Tick, DbErr> {
    let now = deps.now;
    let mut tick = Tick::default();
    let (Some(transport), Some(link_domain), Some(key)) = (
        deps.config.transport.as_ref(),
        deps.config.link_domain.as_deref(),
        deps.config.link_key.as_deref(),
    ) else {
        tracing::warn!(
            workspace_id = deps.workspace_id,
            "[bound-send] sending is not configured"
        );
        tick.next_due = Some(now + OFF_RECHECK);
        return Ok(tick);
    };
    if !deps.sending_enabled {
        tick.next_due = Some(now + OFF_RECHECK);
        return Ok(tick);
    }
    let run = Run {
        deps,
        transport: transport.as_ref(),
        urls: Urls::new(link_domain),
        key: key.as_bytes(),
        workspace_name: workspace_name(deps.master, deps.workspace_id).await?,
        deadline: Instant::now() + deps.budget,
    };
    let policy_row = policy::load(deps.master, deps.workspace_id).await?;
    let mut day = DayRoom(policy::remaining_today(
        &policy_row,
        now.to_offset(time::UtcOffset::UTC).date(),
    ));
    let conn = orm(deps.tenant);
    let due = campaigns::Entity::find()
        .filter(campaigns::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(campaigns::Column::Status.eq("sending"))
                .add(
                    Condition::all()
                        .add(campaigns::Column::Status.eq("scheduled"))
                        .add(campaigns::Column::ScheduledAt.lte(now)),
                ),
        )
        .order_by_asc(campaigns::Column::ScheduledAt)
        .order_by_asc(campaigns::Column::Id)
        .all(&conn)
        .await?;
    let mut wake: Option<OffsetDateTime> = None;
    let mut due = due.into_iter();
    while let Some(campaign) = due.next() {
        let flow = send_campaign(&run, campaign, &mut day, &mut tick).await?;
        match flow {
            Flow::Done => {}
            Flow::DayLimit => {
                wake = Some(tomorrow(now));
                break;
            }
            Flow::QuotaOut(reason) => {
                // The allowance is the workspace's: every other campaign that
                // is due waits for it too, paused with the same reason (a
                // member resumes it next month), instead of hanging on in
                // `scheduled` or `sending`.
                for rest in due.by_ref() {
                    pause_campaign(deps, &rest.id, reason).await?;
                }
                break;
            }
            Flow::Unavailable => {
                wake = Some(now + UNAVAILABLE_RETRY);
                break;
            }
            Flow::Budget => {
                wake = Some(now);
                break;
            }
        }
    }
    // Campaigns scheduled for later keep the workspace due at their time.
    let later: Option<Option<OffsetDateTime>> = campaigns::Entity::find()
        .select_only()
        .column_as(campaigns::Column::ScheduledAt.min(), "next")
        .filter(campaigns::Column::DeletedAt.is_null())
        .filter(campaigns::Column::Status.eq("scheduled"))
        .filter(campaigns::Column::ScheduledAt.gt(now))
        .into_tuple()
        .one(&conn)
        .await?;
    tick.next_due = [wake, later.flatten()].into_iter().flatten().min();
    Ok(tick)
}

/// What a sending campaign needs before its first batch: a sender that still
/// passes, the frozen audience and the stored message. `None` when the
/// campaign was paused or failed instead.
async fn ready_to_send(
    deps: &TickDeps<'_>,
    campaign: &campaigns::Model,
) -> Result<Option<(Sender, Rendered, Personalizer)>, DbErr> {
    let settings = weldsuite_schema::tenant::bound_settings::Entity::find()
        .one(&orm(deps.tenant))
        .await?;
    let Some(sender) = checks::sender_of(campaign, settings.as_ref()) else {
        fail_campaign(deps, &campaign.id, policy::FAILURE_NO_SENDER).await?;
        return Ok(None);
    };
    // The sender may have changed since the checks ran (the campaign while
    // paused, or the settings it falls back to): its domain must still be
    // this workspace's and ready for campaigns, or the campaign pauses.
    let sender_ready = checks::sender_checks(deps.tenant, Some(&sender))
        .await?
        .iter()
        .filter(|check| check.key != "dmarc")
        .all(|check| check.ok);
    if !sender_ready {
        pause_campaign(deps, &campaign.id, policy::SENDER_PAUSE).await?;
        return Ok(None);
    }
    if campaign.recipients_total == 0 {
        match freeze(deps.tenant, campaign).await {
            Ok(()) => {}
            // A list deleted, or rules that no longer hold, since scheduling.
            Err(DbErr::Custom(detail)) => {
                fail_campaign(deps, &campaign.id, &policy::failure_audience(&detail)).await?;
                return Ok(None);
            }
            Err(error) => return Err(error),
        }
    }
    let Some(rendered) = snapshot(deps.tenant, campaign).await? else {
        fail_campaign(deps, &campaign.id, policy::FAILURE_NO_MESSAGE).await?;
        return Ok(None);
    };
    match Personalizer::new(&rendered) {
        Ok(personalizer) => Ok(Some((sender, rendered, personalizer))),
        Err(error) => {
            fail_campaign(deps, &campaign.id, &policy::failure_personalize(&error.0)).await?;
            Ok(None)
        }
    }
}

async fn send_campaign(
    run: &Run<'_>,
    campaign: campaigns::Model,
    day: &mut DayRoom,
    tick: &mut Tick,
) -> Result<Flow, DbErr> {
    let deps = run.deps;
    let conn = orm(deps.tenant);
    let now = deps.now;
    if campaign.status == "scheduled" {
        let claimed = campaigns::Entity::update_many()
            .col_expr(campaigns::Column::Status, Expr::value("sending"))
            .col_expr(campaigns::Column::StartedAt, Expr::value(now))
            .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
            .filter(campaigns::Column::Id.eq(campaign.id.as_str()))
            .filter(campaigns::Column::Status.eq("scheduled"))
            .exec(&conn)
            .await?;
        if claimed.rows_affected == 0 {
            return Ok(Flow::Done);
        }
    }
    let Some(campaign) = campaigns::Entity::find_by_id(campaign.id.clone())
        .one(&conn)
        .await?
    else {
        return Ok(Flow::Done);
    };
    if campaign.status != "sending" {
        return Ok(Flow::Done);
    }
    let Some((sender, rendered, personalizer)) = ready_to_send(deps, &campaign).await? else {
        return Ok(Flow::Done);
    };
    loop {
        // Pause and cancel stop the loop between batches.
        let status: Option<String> = campaigns::Entity::find_by_id(campaign.id.clone())
            .select_only()
            .column(campaigns::Column::Status)
            .into_tuple()
            .one(&conn)
            .await?;
        if status.as_deref() != Some("sending") {
            return Ok(Flow::Done);
        }
        let fetch = day.batch();
        let mut queued = sends::Entity::find()
            .filter(sends::Column::CampaignId.eq(campaign.id.as_str()))
            .filter(sends::Column::Status.eq("queued"))
            .order_by_asc(sends::Column::Id)
            .limit(u64::try_from(Ord::max(fetch, 1)).unwrap_or(1))
            .all(&conn)
            .await?;
        if queued.is_empty() {
            finish(deps, &campaign.id).await?;
            tick.finished += 1;
            return Ok(Flow::Done);
        }
        if fetch == 0 {
            return Ok(Flow::DayLimit);
        }
        let wanted = i64::try_from(queued.len()).unwrap_or(i64::MAX);
        let taken = match quota::take(deps.master, deps.workspace_id, &queued[0].id, wanted).await {
            Ok(taken) => taken,
            Err(limit) => {
                let reason = match limit {
                    LimitReason::PlanStops => policy::QUOTA_PAUSE,
                    LimitReason::WalletEmpty => policy::CREDITS_PAUSE,
                };
                pause_campaign(deps, &campaign.id, reason).await?;
                return Ok(Flow::QuotaOut(reason));
            }
        };
        queued.truncate(usize::try_from(taken.count).unwrap_or(usize::MAX));
        let mut batch = BatchResult::default();
        let outcome = process_batch(
            run,
            &campaign,
            &rendered,
            &personalizer,
            &sender,
            queued,
            &mut batch,
        )
        .await;
        // Also when the batch broke off: what it sent stays counted, the rest
        // is given back.
        let submitted = i64::try_from(batch.submitted).unwrap_or(i64::MAX);
        taken
            .settle(deps.master, deps.workspace_id, submitted)
            .await;
        outcome?;
        day.spend(submitted);
        tick.submitted += batch.submitted;
        if batch.unavailable {
            return Ok(Flow::Unavailable);
        }
        if Instant::now() >= run.deadline {
            return Ok(Flow::Budget);
        }
    }
}

#[derive(Default)]
struct BatchResult {
    submitted: u64,
    unavailable: bool,
}

#[allow(
    clippy::too_many_lines,
    reason = "claim, build, submit and record, in the order a send must happen"
)]
async fn process_batch(
    run: &Run<'_>,
    campaign: &campaigns::Model,
    rendered: &Rendered,
    personalizer: &Personalizer,
    sender: &Sender,
    queued: Vec<sends::Model>,
    result: &mut BatchResult,
) -> Result<(), DbErr> {
    let deps = run.deps;
    let conn = orm(deps.tenant);
    let now = OffsetDateTime::now_utc();
    let subscription_ids: Vec<String> = queued
        .iter()
        .map(|send| send.subscription_id.clone())
        .collect();
    let person_ids: Vec<String> = queued.iter().map(|send| send.person_id.clone()).collect();
    let hashes: Vec<String> = queued.iter().map(|send| email_hash(&send.email)).collect();
    let subscriptions: HashMap<String, subs::Model> = subs::Entity::find()
        .filter(subs::Column::Id.is_in(subscription_ids))
        .all(&conn)
        .await?
        .into_iter()
        .map(|row| (row.id.clone(), row))
        .collect();
    let names: HashMap<String, (Option<String>, Option<String>)> = people::Entity::find()
        .select_only()
        .columns([
            people::Column::Id,
            people::Column::FirstName,
            people::Column::LastName,
        ])
        .filter(people::Column::Id.is_in(person_ids))
        .into_tuple::<(String, Option<String>, Option<String>)>()
        .all(&conn)
        .await?
        .into_iter()
        .map(|(id, first, last)| (id, (first, last)))
        .collect();
    let suppressed: std::collections::HashSet<String> = suppressions::Entity::find()
        .select_only()
        .column(suppressions::Column::EmailHash)
        .filter(suppressions::Column::EmailHash.is_in(hashes))
        .into_tuple::<String>()
        .all(&conn)
        .await?
        .into_iter()
        .collect();

    let (mut failed, mut skipped) = (0_i32, 0_i32);
    let mut sent_subscriptions = Vec::new();
    for send in queued {
        // Claim: only one worker moves a send out of `queued`.
        let claimed = sends::Entity::update_many()
            .col_expr(sends::Column::Status, Expr::value("submitting"))
            .col_expr(sends::Column::UpdatedAt, Expr::value(now))
            .filter(sends::Column::Id.eq(send.id.as_str()))
            .filter(sends::Column::Status.eq("queued"))
            .exec(&conn)
            .await?;
        if claimed.rows_affected == 0 {
            continue;
        }
        let subscription = subscriptions.get(&send.subscription_id);
        let skip = match subscription {
            None => Some("subscription_gone"),
            Some(row) if row.status != "subscribed" => Some("not_subscribed"),
            Some(_) if suppressed.contains(&email_hash(&send.email)) => Some("suppressed"),
            Some(_) => None,
        };
        if let Some(reason) = skip {
            mark(&conn, &send.id, "skipped", Some(reason), None, None).await?;
            skipped += 1;
            continue;
        }
        let (first, last) = names.get(&send.person_id).cloned().unwrap_or_default();
        let merge = MergeContext {
            contact: ContactVars {
                first_name: first.unwrap_or_default(),
                last_name: last.unwrap_or_default(),
                email: send.email.clone(),
                company: String::new(),
            },
            workspace: WorkspaceVars {
                name: run.workspace_name.clone(),
            },
            campaign: CampaignVars {
                subject: campaign.subject.clone(),
            },
        };
        let (links, unsubscribe) = recipient_links(
            campaign,
            rendered,
            &run.urls,
            run.key,
            deps.workspace_id,
            &send.id,
        );
        let built = personalizer
            .render(&merge, &links)
            .and_then(|(html, text)| {
                personalize_subject(&campaign.subject, &merge).map(|subject| (html, text, subject))
            });
        let (html, text, subject) = match built {
            Ok(parts) => parts,
            Err(error) => {
                mark(
                    &conn,
                    &send.id,
                    "failed",
                    None,
                    Some(&error.to_string()),
                    None,
                )
                .await?;
                failed += 1;
                continue;
            }
        };
        let message = OutgoingMessage {
            from_name: sender.name.clone(),
            from_email: sender.email.clone(),
            reply_to: sender.reply_to.clone(),
            to: send.email.clone(),
            subject,
            html,
            text,
            headers: campaign_headers(
                &run.urls,
                deps.workspace_id,
                &campaign.id,
                &send.id,
                &unsubscribe,
            ),
        };
        match run.transport.submit(&message).await {
            Ok(queue_id) => {
                if let Err(error) = mark(
                    &conn,
                    &send.id,
                    "submitted",
                    None,
                    None,
                    queue_id.as_deref(),
                )
                .await
                {
                    // The MTA has it; the row stays `submitting` and is never sent again.
                    tracing::error!(%error, send_id = send.id, "[bound-send] could not record a submission");
                }
                sent_subscriptions.push(send.subscription_id.clone());
                result.submitted += 1;
            }
            Err(SubmitError::Rejected(error)) => {
                mark(&conn, &send.id, "failed", None, Some(&error), None).await?;
                failed += 1;
            }
            Err(SubmitError::Unavailable(error)) => {
                tracing::warn!(%error, workspace_id = deps.workspace_id, "[bound-send] the MTA is unavailable");
                // Not accepted: back to the queue for the next try.
                mark(&conn, &send.id, "queued", None, None, None).await?;
                result.unavailable = true;
                break;
            }
        }
    }
    let submitted = i32::try_from(result.submitted).unwrap_or(i32::MAX);
    if submitted + failed + skipped > 0 {
        campaigns::Entity::update_many()
            .col_expr(
                campaigns::Column::SubmittedCount,
                Expr::col(campaigns::Column::SubmittedCount).add(submitted),
            )
            .col_expr(
                campaigns::Column::FailedCount,
                Expr::col(campaigns::Column::FailedCount).add(failed),
            )
            .col_expr(
                campaigns::Column::SkippedCount,
                Expr::col(campaigns::Column::SkippedCount).add(skipped),
            )
            .filter(campaigns::Column::Id.eq(campaign.id.as_str()))
            .exec(&conn)
            .await?;
    }
    if !sent_subscriptions.is_empty() {
        subs::Entity::update_many()
            .col_expr(subs::Column::LastSentAt, Expr::value(now))
            .filter(subs::Column::Id.is_in(sent_subscriptions))
            .exec(&conn)
            .await?;
    }
    if result.submitted > 0 {
        let today = now.to_offset(time::UtcOffset::UTC).date();
        policy::record_sent(
            deps.master,
            deps.workspace_id,
            i64::try_from(result.submitted).unwrap_or(i64::MAX),
            today,
        )
        .await?;
    }
    Ok(())
}

/// One send's new state.
async fn mark(
    conn: &sea_orm::DatabaseConnection,
    send_id: &str,
    status: &str,
    skip_reason: Option<&str>,
    error: Option<&str>,
    queue_id: Option<&str>,
) -> Result<(), DbErr> {
    let now = OffsetDateTime::now_utc();
    let mut update = sends::Entity::update_many()
        .col_expr(sends::Column::Status, Expr::value(status.to_owned()))
        .col_expr(sends::Column::UpdatedAt, Expr::value(now));
    if let Some(reason) = skip_reason {
        update = update.col_expr(sends::Column::SkipReason, Expr::value(reason.to_owned()));
    }
    if let Some(error) = error {
        let clipped: String = error.chars().take(500).collect();
        update = update.col_expr(sends::Column::Error, Expr::value(clipped));
    }
    if status == "submitted" {
        update = update
            .col_expr(sends::Column::SubmittedAt, Expr::value(now))
            .col_expr(
                sends::Column::MtaMessageId,
                Expr::value(queue_id.map(str::to_owned)),
            );
    }
    update
        .filter(sends::Column::Id.eq(send_id))
        .exec(conn)
        .await?;
    Ok(())
}

/// Freezes the audience into `bound_sends` (unique per campaign and person,
/// so a repeat adds nothing) and records the recipient count.
async fn freeze(tenant: &PgPool, campaign: &campaigns::Model) -> Result<(), DbErr> {
    let conn = orm(tenant);
    if let Some(topic_id) = campaign.topic_id.as_deref() {
        let audience = Audience::from_campaign(topic_id, &campaign.audience);
        let mut after: Option<String> = None;
        loop {
            let page = audience::page(tenant, &audience, after.as_deref(), FREEZE_PAGE).await?;
            let Some(last) = page.last() else { break };
            after = Some(last.id.clone());
            let now = OffsetDateTime::now_utc();
            let rows = page.iter().map(|sub| sends::ActiveModel {
                id: Set(generate_id("bsnd")),
                campaign_id: Set(campaign.id.clone()),
                person_id: Set(sub.person_id.clone()),
                subscription_id: Set(sub.id.clone()),
                email: Set(sub.email.clone()),
                status: Set("queued".to_owned()),
                open_count: Set(0),
                click_count: Set(0),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            });
            sends::Entity::insert_many(rows)
                .on_conflict(OnConflict::new().do_nothing().to_owned())
                .exec_without_returning(&conn)
                .await?;
            if u64::try_from(page.len()).unwrap_or(0) < FREEZE_PAGE {
                break;
            }
        }
    }
    let total = sends::Entity::find()
        .filter(sends::Column::CampaignId.eq(campaign.id.as_str()))
        .count(&conn)
        .await?;
    campaigns::Entity::update_many()
        .col_expr(
            campaigns::Column::RecipientsTotal,
            Expr::value(i32::try_from(total).unwrap_or(i32::MAX)),
        )
        .filter(campaigns::Column::Id.eq(campaign.id.as_str()))
        .exec(&conn)
        .await?;
    Ok(())
}

async fn fail_campaign(deps: &TickDeps<'_>, campaign_id: &str, reason: &str) -> Result<(), DbErr> {
    tracing::error!(
        workspace_id = deps.workspace_id,
        campaign_id,
        reason,
        "[bound-send] campaign failed"
    );
    let now = OffsetDateTime::now_utc();
    campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("failed"))
        .col_expr(campaigns::Column::FinishedAt, Expr::value(now))
        .col_expr(
            campaigns::Column::PauseReason,
            Expr::value(reason.chars().take(255).collect::<String>()),
        )
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("sending"))
        .exec(&orm(deps.tenant))
        .await?;
    Ok(())
}

/// The worker's pause of a scheduled or sending campaign, with a stored
/// reason code (`policy::QUOTA_PAUSE`, `policy::CREDITS_PAUSE`,
/// `policy::SENDER_PAUSE`).
async fn pause_campaign(deps: &TickDeps<'_>, campaign_id: &str, reason: &str) -> Result<(), DbErr> {
    let now = OffsetDateTime::now_utc();
    let conn = orm(deps.tenant);
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("paused"))
        .col_expr(campaigns::Column::PausedAt, Expr::value(now))
        .col_expr(campaigns::Column::PauseReason, Expr::value(reason))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.is_in(["scheduled", "sending"]))
        .exec(&conn)
        .await?;
    if moved.rows_affected > 0
        && let Some(campaign) = campaigns::Entity::find_by_id(campaign_id.to_owned())
            .one(&conn)
            .await?
    {
        publish_entity_event(
            deps.events,
            deps.event_ctx,
            BOUND_CAMPAIGN_PAUSED,
            campaign_id,
            &campaign_event_data(&campaign),
        );
    }
    Ok(())
}

/// Everything is submitted: the campaign is `sent`, its leftovers settle,
/// and the policy's bookkeeping runs. A send still `submitting` here was
/// claimed by a tick that stopped before it recorded the outcome (this tick
/// holds the workspace's lock, and records each of its own), so it becomes
/// `unknown`, however recent.
async fn finish(deps: &TickDeps<'_>, campaign_id: &str) -> Result<(), DbErr> {
    let conn = orm(deps.tenant);
    let now = OffsetDateTime::now_utc();
    sends::Entity::update_many()
        .col_expr(sends::Column::Status, Expr::value("unknown"))
        .col_expr(sends::Column::UpdatedAt, Expr::value(now))
        .filter(sends::Column::CampaignId.eq(campaign_id))
        .filter(sends::Column::Status.eq("submitting"))
        .exec(&conn)
        .await?;
    let moved = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("sent"))
        .col_expr(campaigns::Column::FinishedAt, Expr::value(now))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("sending"))
        .exec(&conn)
        .await?;
    if moved.rows_affected == 0 {
        return Ok(());
    }
    let Some(campaign) = campaigns::Entity::find_by_id(campaign_id.to_owned())
        .one(&conn)
        .await?
    else {
        return Ok(());
    };
    publish_entity_event(
        deps.events,
        deps.event_ctx,
        BOUND_CAMPAIGN_SENT,
        campaign_id,
        &campaign_event_data(&campaign),
    );
    policy::campaign_finished(
        deps.master,
        deps.workspace_id,
        i64::from(campaign.submitted_count),
        i64::from(campaign.bounced_count),
        i64::from(campaign.complained_count),
    )
    .await?;
    delivery::check_workspace_health(deps.tenant, deps.master, deps.workspace_id, now).await?;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn headers_follow_the_spec_in_order() {
        let urls = Urls::new("links.example.eu");
        let headers = campaign_headers(&urls, "ws_1", "bcmp_1", "bsnd_1", "tok");
        let names: Vec<&str> = headers.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            names,
            [
                "List-Unsubscribe",
                "List-Unsubscribe-Post",
                "Precedence",
                "Feedback-ID",
                "X-WeldSuite-Tag"
            ]
        );
        assert_eq!(
            headers[0].1,
            "<https://links.example.eu/public/bound/l/tok>"
        );
        assert!(!headers[0].1.contains("mailto"));
        assert_eq!(headers[1].1, "List-Unsubscribe=One-Click");
        assert_eq!(headers[3].1, "bcmp_1:ws_1:marketing:weldsuite");
        assert_eq!(headers[4].1, "bound.ws_1.bsnd_1");
    }

    #[test]
    fn the_limit_hit_resumes_tomorrow_just_after_midnight() {
        assert_eq!(
            tomorrow(datetime!(2026-12-06 14:30 UTC)),
            datetime!(2026-12-07 00:05 UTC)
        );
        assert_eq!(
            tomorrow(datetime!(2026-12-31 23:59 UTC)),
            datetime!(2027-01-01 00:05 UTC)
        );
    }

    #[test]
    fn what_is_left_of_the_day_caps_a_batch() {
        let mut day = DayRoom(Some(BATCH + 7));
        assert_eq!(day.batch(), BATCH);
        day.spend(BATCH);
        assert_eq!(day.batch(), 7);
        day.spend(BATCH);
        assert_eq!(day.batch(), 0);
        assert_eq!(DayRoom(None).batch(), BATCH);
    }

    #[test]
    fn utm_comes_from_the_campaign() {
        let mut campaign = crate::checks::tests_support::campaign();
        assert_eq!(utm_of(&campaign), None);
        campaign.utm = Some(
            serde_json::json!({ "source": "newsletter", "medium": " ", "campaign": "launch" }),
        );
        let utm = utm_of(&campaign).unwrap();
        assert_eq!(utm.source.as_deref(), Some("newsletter"));
        assert_eq!(utm.medium, None);
        assert_eq!(utm.campaign.as_deref(), Some("launch"));
    }
}
