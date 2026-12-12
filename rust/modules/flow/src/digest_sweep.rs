//! The daily task digest (Global's `cron/digest-sweep.ts` and
//! `SendDigestWorkflow`, ADR FLOW-007; `weldsuite cron flow-digest-sweep`,
//! hourly at :00): a member's overdue, due-today and due-this-week tasks,
//! emailed at the workspace's send hour in its own time zone (`flow.digest`).
//!
//! The sweep never wakes idle tenant databases (ADR DATA-008): the schedule
//! is mirrored into the master `digest_schedules` table by
//! `PUT /api/digest-settings`, and a tick opens only the workspaces whose
//! digest is owed.
//!
//! The master `workspace_due_index` (kind [`DUE_KIND`]) holds when each
//! workspace's next pass is due, where Global kept a KV registry of retries
//! and a per-member dedupe key (ADR FLOW-009). A pass claims its row first,
//! moving it to the next day's send time, and only then sends: a job that is
//! run twice, or retried after a crash, never sends a digest twice. A pass
//! that sent nothing because it failed (the database could not be opened or
//! read, or every send was refused) makes the row due again, and the next
//! ticks of that local day try once more; so does a tick that was missed. A
//! member whose own digest failed is logged and not retried.

use std::collections::{HashMap, HashSet};

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp};
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::due_index::{self, DueRow};
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_emails::flow::{DigestTask, FlowDigest, digest};
use weldsuite_emails::{
    EmailBrand, EmailLocale, SystemEmail, send_system_email, workspace_app_url,
};
use weldsuite_flow_domain::day_bounds::{DayBounds, day_bounds_in_timezone};
use weldsuite_ports::DynSystemMail;
use weldsuite_schema::master::{digest_schedules, workspaces};
use weldsuite_schema::tenant::{
    notification_preferences, projects, task_digest_settings, tasks, user_preferences,
    workspace_members, workspace_settings,
};

use crate::status_report_sweep::SweepTenants;

/// The due index kind: when a workspace's next digest pass is due.
pub const DUE_KIND: &str = "flow_digest";
/// The platform's origin when `PLATFORM_URL` is not set: the EU install.
pub const DEFAULT_PLATFORM_URL: &str = "https://app.weldsuite.eu";
/// Due rows one tick reads at most; the rest are owed until their day ends,
/// so the next tick sends them.
const DUE_LIMIT: i64 = 1000;
/// Tasks listed per section and kind, so a huge backlog cannot make the
/// email unreadable.
const SECTION_LIMIT: u64 = 25;
/// The statuses of finished tasks (`DONE_STATUSES`).
const DONE_STATUSES: [&str; 2] = ["done", "cancelled"];
/// The accent of a workspace that set no primary colour.
const DEFAULT_ACCENT: &str = "#2563eb";

/// What a tick sends through.
pub struct DigestSweep<'a> {
    pub master: &'a PgPool,
    /// Opens a workspace's tenant database, by its `workspaces.id`: the
    /// database and the reference its platform links use.
    pub tenants: &'a SweepTenants,
    pub mail: &'a dyn DynSystemMail,
    /// `PLATFORM_URL`: the platform's origin, for the links in the digest.
    pub platform_url: &'a str,
}

/// What one tick did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct DigestSweepResult {
    /// Enabled digest schedules.
    pub schedules: usize,
    /// Workspaces whose digest was owed and claimed this tick.
    pub workspaces: usize,
    /// Workspaces whose pass failed; tried again next tick, until their day ends.
    pub failed: usize,
    /// Digests sent.
    pub sent: usize,
    /// Digests that could not be built or sent; not tried again.
    pub undelivered: usize,
}

/// A workspace's digest schedule (`digest_schedules`).
#[derive(Debug, Clone)]
struct Schedule {
    workspace_id: String,
    send_hour: i32,
    timezone: String,
}

/// When a workspace's digest goes out on one local day, in its zone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Window {
    /// The send hour on `now`'s local day: owed from then until midnight.
    today: Timestamp,
    /// The send hour on the next local day: where a pass moves its row.
    tomorrow: Timestamp,
}

/// The instant `hour`:00 begins on `date` in `zone`. An hour a
/// daylight-saving change skips begins when the clocks jump past it (02:00 is
/// 03:00), and an hour it repeats the first time.
fn send_instant(date: Date, hour: i8, zone: &TimeZone) -> Option<Timestamp> {
    date.at(hour, 0, 0, 0)
        .to_zoned(zone.clone())
        .ok()
        .map(|zoned| zoned.timestamp())
}

fn send_window(now: Timestamp, send_hour: i32, zone: &TimeZone) -> Option<Window> {
    let hour = i8::try_from(send_hour)
        .ok()
        .filter(|h| (0..24).contains(h))?;
    let date = now.to_zoned(zone.clone()).date();
    Some(Window {
        today: send_instant(date, hour, zone)?,
        tomorrow: send_instant(date.tomorrow().ok()?, hour, zone)?,
    })
}

/// Whether the send hour began after the previous tick (`before`, an hour
/// earlier) and by this one: how a workspace without a due row yet (its
/// first digest) is found, once a day whatever the clocks do.
fn began(window: Window, before: Timestamp, now: Timestamp) -> bool {
    before < window.today && window.today <= now
}

fn instant(at: OffsetDateTime) -> Option<Timestamp> {
    Timestamp::from_nanosecond(at.unix_timestamp_nanos()).ok()
}

fn offset(at: Timestamp) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp_nanos(at.as_nanosecond()).ok()
}

/// One tick of the digest sweep (`runDigestSweep`).
pub async fn run_digest_sweep(sweep: &DigestSweep<'_>, now: OffsetDateTime) -> DigestSweepResult {
    let mut result = DigestSweepResult::default();
    let Some((at, before)) =
        instant(now).and_then(|at| Some((at, at.checked_sub(SignedDuration::from_hours(1)).ok()?)))
    else {
        return result;
    };
    let schedules = match enabled_schedules(sweep.master).await {
        Ok(schedules) => schedules,
        Err(error) => {
            tracing::error!(%error, "[DigestSweep] digest schedules unavailable; skipping tick");
            return result;
        }
    };
    // Without the claims a pass could be repeated: skip the tick, never
    // send unguarded.
    let due = match due_index::list_due(sweep.master, DUE_KIND, now, DUE_LIMIT).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(%error, "[DigestSweep] due index unavailable; skipping tick");
            return result;
        }
    };
    result.schedules = schedules.len();
    let mut due: HashMap<String, DueRow> = due
        .into_iter()
        .map(|row| (row.workspace_id.clone(), row))
        .collect();

    let mut owed: Vec<&Schedule> = Vec::new();
    for schedule in &schedules {
        let row = due.remove(&schedule.workspace_id);
        let Some(window) = TimeZone::get(&schedule.timezone)
            .ok()
            .and_then(|zone| send_window(at, schedule.send_hour, &zone))
        else {
            tracing::warn!(
                workspace_id = schedule.workspace_id,
                timezone = schedule.timezone,
                send_hour = schedule.send_hour,
                "[DigestSweep] invalid time zone or send hour; skipping"
            );
            continue;
        };
        let claimed = match row {
            // Due, but today's send hour is still to come: wait for it.
            Some(row) if at < window.today => {
                if let Some(today) = offset(window.today) {
                    settle(sweep.master, &row, Some(today)).await;
                }
                false
            }
            Some(row) => claim(sweep.master, &row, window).await,
            None if began(window, before, at) => {
                first_claim(sweep.master, &schedule.workspace_id, window, at).await
            }
            None => false,
        };
        if claimed {
            owed.push(schedule);
        }
    }
    // Rows of workspaces that turned the digest off.
    for row in due.values() {
        settle(sweep.master, row, None).await;
    }
    result.workspaces = owed.len();
    if !owed.is_empty() {
        tracing::info!(
            workspaces = owed.len(),
            schedules = result.schedules,
            "[DigestSweep] digests owed"
        );
    }

    for schedule in owed {
        let id = schedule.workspace_id.as_str();
        match sweep_workspace(sweep, schedule, now).await {
            Ok(counts) => {
                result.sent += counts.sent;
                result.undelivered += counts.failed;
            }
            Err(error) => {
                result.failed += 1;
                tracing::error!(
                    error,
                    workspace_id = id,
                    "[DigestSweep] workspace failed; retried next tick"
                );
                // Owed again: the next ticks of this local day try once more.
                due_index::set_due(sweep.master, DUE_KIND, id, now).await;
            }
        }
    }
    result
}

/// Claim a due row for today's pass: it moves to tomorrow's send hour. False
/// when another write touched the row since it was listed, or the claim
/// failed: the tick leaves the workspace alone rather than risk a repeat.
async fn claim(master: &PgPool, row: &DueRow, window: Window) -> bool {
    let Some(tomorrow) = offset(window.tomorrow) else {
        return false;
    };
    match due_index::settle(master, DUE_KIND, row, Some(tomorrow)).await {
        Ok(applied) => applied,
        Err(error) => {
            tracing::warn!(%error, workspace_id = row.workspace_id, "[DigestSweep] claim failed");
            false
        }
    }
}

/// A workspace whose send hour just began and that has no due row listed:
/// its first digest, unless a pass already claimed today (a row due later).
/// The claim creates the row only where there is none, so of two runs that
/// race to it one sends; a claim that could not be written sends nothing.
async fn first_claim(master: &PgPool, workspace_id: &str, window: Window, at: Timestamp) -> bool {
    match due_index::read_due(master, DUE_KIND, workspace_id).await {
        Ok(None) => {
            let Some(tomorrow) = offset(window.tomorrow) else {
                return false;
            };
            match due_index::insert_due(master, DUE_KIND, workspace_id, tomorrow).await {
                Ok(inserted) => inserted,
                Err(error) => {
                    tracing::warn!(%error, workspace_id, "[DigestSweep] claim failed");
                    false
                }
            }
        }
        // Past the tick's limit: due all the same.
        Ok(Some(row)) if instant(row.next_due_at).is_some_and(|due| due <= at) => {
            claim(master, &row, window).await
        }
        // Claimed today already.
        Ok(Some(_)) => false,
        Err(error) => {
            tracing::warn!(%error, workspace_id, "[DigestSweep] due row unreadable");
            false
        }
    }
}

/// Store a row's next due time (`None` drops it). Best effort: a row a
/// write touched meanwhile is left as that write made it.
async fn settle(master: &PgPool, row: &DueRow, next: Option<OffsetDateTime>) {
    if let Err(error) = due_index::settle(master, DUE_KIND, row, next).await {
        tracing::warn!(%error, workspace_id = row.workspace_id, "[DigestSweep] due row not stored");
    }
}

async fn enabled_schedules(master: &PgPool) -> Result<Vec<Schedule>, DbErr> {
    let rows: Vec<(String, i32, String)> = digest_schedules::Entity::find()
        .select_only()
        .column(digest_schedules::Column::WorkspaceId)
        .column(digest_schedules::Column::SendHour)
        .column(digest_schedules::Column::Timezone)
        .filter(digest_schedules::Column::Enabled.eq(true))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(workspace_id, send_hour, timezone)| Schedule {
            workspace_id,
            send_hour,
            timezone,
        })
        .collect())
}

// ── one workspace ───────────────────────────────────────────────────────────

/// How one workspace's pass went.
#[derive(Debug, Default, Clone, Copy)]
struct Counts {
    sent: usize,
    failed: usize,
}

/// Which tasks the workspace's digest lists (`taskTypes`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct TaskTypes {
    project: bool,
    personal: bool,
}

/// Which sections the workspace's digest has (`sections`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Sections {
    overdue: bool,
    today: bool,
    week: bool,
}

/// A member the digest may go to.
#[derive(Debug, Clone)]
struct Member {
    user_id: String,
    email: String,
    name: Option<String>,
    language: Option<String>,
}

/// What one workspace's digests share.
struct WorkspaceDigest {
    timezone: String,
    name: String,
    brand: EmailBrand,
    language: Option<String>,
    task_types: TaskTypes,
    sections: Sections,
    members: Vec<Member>,
}

/// `query-and-prepare` and `send-email` for every member of one due
/// workspace. Fails (and is tried again) when nothing could be sent: the
/// workspace could not be read, or every send failed.
async fn sweep_workspace(
    sweep: &DigestSweep<'_>,
    schedule: &Schedule,
    now: OffsetDateTime,
) -> Result<Counts, String> {
    let (db, reference) = (sweep.tenants)(schedule.workspace_id.clone()).await?;
    let Some(workspace) = read_workspace(sweep.master, &db, schedule)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Ok(Counts::default());
    };
    let bounds = day_bounds_in_timezone(Some(workspace.timezone.as_str()), millis(now));
    let app_url =
        |path: &str| workspace_app_url(sweep.platform_url, Some(reference.as_str()), path);
    let links = Links {
        tasks: app_url("/weldflow/my-tasks"),
        settings: app_url("/settings/notifications"),
        task: app_url("/weldflow/task/"),
    };
    let date = iso(now);
    let mut counts = Counts::default();
    for member in &workspace.members {
        match send_member(sweep.mail, &db, &workspace, member, &bounds, &links, &date).await {
            Ok(true) => counts.sent += 1,
            Ok(false) => {}
            Err(error) => {
                counts.failed += 1;
                tracing::error!(
                    error,
                    workspace_id = schedule.workspace_id,
                    user_id = member.user_id,
                    "[DigestSweep] member digest failed"
                );
            }
        }
    }
    if counts.sent == 0 && counts.failed > 0 {
        return Err(format!(
            "{} digests failed and none was sent",
            counts.failed
        ));
    }
    if counts.sent > 0 || counts.failed > 0 {
        tracing::info!(
            workspace_id = schedule.workspace_id,
            members = workspace.members.len(),
            sent = counts.sent,
            failed = counts.failed,
            "[DigestSweep] workspace done"
        );
    }
    Ok(counts)
}

/// The platform links of one workspace's digests.
struct Links {
    tasks: String,
    settings: String,
    /// A task's link without its id.
    task: String,
}

/// `workspace_settings`: time zone, language, trading name, logo and colour.
type SettingsRow = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

/// The workspace's settings, branding and members that may get a digest;
/// `None` when the workspace turned its digest off.
async fn read_workspace(
    master: &PgPool,
    db: &PgPool,
    schedule: &Schedule,
) -> Result<Option<WorkspaceDigest>, DbErr> {
    let tenant = orm(db);
    let settings: Option<(bool, Value, Value)> = task_digest_settings::Entity::find()
        .select_only()
        .column(task_digest_settings::Column::Enabled)
        .column(task_digest_settings::Column::TaskTypes)
        .column(task_digest_settings::Column::Sections)
        .into_tuple()
        .one(&tenant)
        .await?;
    let (task_types, sections) = match settings {
        Some((false, _, _)) => return Ok(None),
        Some((true, task_types, sections)) => {
            (parse_task_types(&task_types), parse_sections(&sections))
        }
        None => (parse_task_types(&Value::Null), parse_sections(&Value::Null)),
    };
    if !(task_types.project || task_types.personal)
        || !(sections.overdue || sections.today || sections.week)
    {
        return Ok(None);
    }

    let ws: Option<SettingsRow> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Timezone)
        .column(workspace_settings::Column::Language)
        .column(workspace_settings::Column::TradingName)
        .column(workspace_settings::Column::LogoUrl)
        .column(workspace_settings::Column::PrimaryColor)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&tenant)
        .await?;
    let (timezone, language, trading_name, logo_url, primary_color) =
        ws.unwrap_or((None, None, None, None, None));
    let master_name: Option<String> = match non_empty(trading_name.as_deref()) {
        Some(_) => None,
        None => {
            workspaces::Entity::find()
                .select_only()
                .column(workspaces::Column::Name)
                .filter(workspaces::Column::Id.eq(schedule.workspace_id.as_str()))
                .into_tuple()
                .one(&orm(master))
                .await?
        }
    };
    let name = non_empty(trading_name.as_deref())
        .or_else(|| non_empty(master_name.as_deref()))
        .unwrap_or("WeldSuite")
        .to_owned();
    let timezone = non_empty(timezone.as_deref())
        .or_else(|| non_empty(Some(&schedule.timezone)))
        .unwrap_or("UTC")
        .to_owned();
    let brand = EmailBrand::Workspace {
        name: name.clone(),
        logo_url: non_empty(logo_url.as_deref()).map(str::to_owned),
        accent_color: Some(
            non_empty(primary_color.as_deref())
                .unwrap_or(DEFAULT_ACCENT)
                .to_owned(),
        ),
    };
    Ok(Some(WorkspaceDigest {
        timezone,
        name,
        brand,
        language: non_empty(language.as_deref()).map(str::to_owned),
        task_types,
        sections,
        members: digest_members(db).await?,
    }))
}

/// `taskTypes`, both on when the settings were never saved.
fn parse_task_types(value: &Value) -> TaskTypes {
    let on = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(true);
    TaskTypes {
        project: on("projectTasks"),
        personal: on("personalTasks"),
    }
}

/// `sections`, all on when the settings were never saved.
fn parse_sections(value: &Value) -> Sections {
    let on = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(true);
    Sections {
        overdue: on("overdue"),
        today: on("dueToday"),
        week: on("dueThisWeek"),
    }
}

/// The active members with an email address who did not opt out, with their
/// language.
async fn digest_members(db: &PgPool) -> Result<Vec<Member>, DbErr> {
    let tenant = orm(db);
    let rows: Vec<(String, Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::UserId)
        .column(workspace_members::Column::Email)
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::Status.eq("ACTIVE"))
        .filter(workspace_members::Column::DeletedAt.is_null())
        .order_by_asc(workspace_members::Column::UserId)
        .into_tuple()
        .all(&tenant)
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<&str> = rows.iter().map(|(id, _, _)| id.as_str()).collect();
    let preferences: Vec<(String, bool, Option<Value>)> = notification_preferences::Entity::find()
        .select_only()
        .column(notification_preferences::Column::UserId)
        .column(notification_preferences::Column::DoNotDisturb)
        .column(notification_preferences::Column::ModulePreferences)
        .filter(notification_preferences::Column::UserId.is_in(ids.clone()))
        .into_tuple()
        .all(&tenant)
        .await?;
    let opted_out: HashSet<String> = preferences
        .into_iter()
        .filter(|(_, dnd, modules)| has_opted_out(*dnd, modules.as_ref()))
        .map(|(user_id, _, _)| user_id)
        .collect();
    let languages: HashMap<String, String> = user_preferences::Entity::find()
        .select_only()
        .column(user_preferences::Column::UserId)
        .column(user_preferences::Column::Language)
        .filter(user_preferences::Column::UserId.is_in(ids))
        .filter(user_preferences::Column::DeletedAt.is_null())
        .into_tuple::<(String, String)>()
        .all(&tenant)
        .await?
        .into_iter()
        .collect();
    Ok(rows
        .into_iter()
        .filter(|(user_id, _, _)| !opted_out.contains(user_id))
        .filter_map(|(user_id, email, name)| {
            let email = non_empty(email.as_deref())?.to_owned();
            let language = languages.get(&user_id).cloned();
            Some(Member {
                user_id,
                email,
                name,
                language,
            })
        })
        .collect())
}

/// Whether the member opted out of the digest: do not disturb, or the
/// digest (or its email) turned off in their notification preferences.
fn has_opted_out(do_not_disturb: bool, modules: Option<&Value>) -> bool {
    let off = |key: &str| {
        modules
            .and_then(|m| m.get("digest"))
            .and_then(|d| d.get(key))
            .and_then(Value::as_bool)
            == Some(false)
    };
    do_not_disturb || off("enabled") || off("email")
}

/// `name.split(' ')[0] || name`, the name being the member's or their
/// address's local part.
fn first_name(member: &Member) -> String {
    let name = non_empty(member.name.as_deref())
        .unwrap_or_else(|| member.email.split('@').next().unwrap_or_default());
    match name.split(' ').next() {
        Some(first) if !first.is_empty() => first.to_owned(),
        _ => name.to_owned(),
    }
}

/// One member's digest: `Ok(false)` when nothing is due.
async fn send_member(
    mail: &dyn DynSystemMail,
    db: &PgPool,
    workspace: &WorkspaceDigest,
    member: &Member,
    bounds: &DayBounds,
    links: &Links,
    date: &str,
) -> Result<bool, String> {
    let tasks = digest_tasks(
        db,
        &member.user_id,
        bounds,
        workspace.task_types,
        workspace.sections,
    )
    .await
    .map_err(|error| error.to_string())?;
    if tasks.is_empty() {
        return Ok(false);
    }
    let email_tasks = |rows: Vec<TaskRow>| -> Vec<DigestTask> {
        rows.into_iter()
            .map(|row| DigestTask {
                url: format!("{}{}", links.task, row.id),
                title: row.title,
                personal: row.kind == Kind::Personal,
                project_name: row.project_name,
                due_date: row.due_date,
            })
            .collect()
    };
    let props = FlowDigest {
        first_name: first_name(member),
        workspace_name: workspace.name.clone(),
        overdue: email_tasks(tasks.overdue),
        due_today: email_tasks(tasks.today),
        due_this_week: email_tasks(tasks.week),
        timezone: Some(workspace.timezone.clone()),
        date: date.to_owned(),
        tasks_url: links.tasks.clone(),
        settings_url: links.settings.clone(),
    };
    let locale = EmailLocale::resolve([member.language.as_deref(), workspace.language.as_deref()]);
    let rendered = digest(locale, &workspace.brand, &props).map_err(|error| error.to_string())?;
    let mut email = SystemEmail::to(rendered, workspace.brand.clone(), &member.email);
    email.from_name = Some(workspace.name.clone());
    // Where the member turns the digest off. Not one-click (RFC 8058): the
    // link opens the settings, it does not unsubscribe on a POST.
    email.headers.push((
        "List-Unsubscribe".to_owned(),
        format!("<{}>", links.settings),
    ));
    send_system_email(mail, email)
        .await
        .map_err(|error| error.to_string())?;
    Ok(true)
}

// ── the tasks ───────────────────────────────────────────────────────────────

/// A project task or a personal one (a task without a project).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Project,
    Personal,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TaskRow {
    id: String,
    title: String,
    /// ISO date-time.
    due_date: String,
    project_name: Option<String>,
    kind: Kind,
}

/// A member's digest sections (`DigestTasks`).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct DigestTasks {
    overdue: Vec<TaskRow>,
    today: Vec<TaskRow>,
    week: Vec<TaskRow>,
}

impl DigestTasks {
    fn is_empty(&self) -> bool {
        self.overdue.is_empty() && self.today.is_empty() && self.week.is_empty()
    }
}

/// `queryDigestTasks`: the member's overdue, due-today and due-this-week
/// tasks. The day boundaries are the workspace's local midnights: overdue is
/// before today's, today runs to tomorrow's, this week up to next Monday.
/// Project tasks come before personal ones in each section.
async fn digest_tasks(
    db: &PgPool,
    user_id: &str,
    bounds: &DayBounds,
    task_types: TaskTypes,
    sections: Sections,
) -> Result<DigestTasks, DbErr> {
    let start_of_today = stamp(bounds.start_of_today)?;
    let start_of_tomorrow = stamp(bounds.start_of_tomorrow)?;
    let start_of_next_week = stamp(bounds.start_of_next_week)?;
    let kinds: Vec<Kind> = [
        (task_types.project, Kind::Project),
        (task_types.personal, Kind::Personal),
    ]
    .into_iter()
    .filter_map(|(on, kind)| on.then_some(kind))
    .collect();
    let mut out = DigestTasks::default();
    for (on, list, from, to) in [
        (sections.overdue, &mut out.overdue, None, start_of_today),
        (
            sections.today,
            &mut out.today,
            Some(start_of_today),
            start_of_tomorrow,
        ),
        (
            sections.week,
            &mut out.week,
            Some(start_of_tomorrow),
            start_of_next_week,
        ),
    ] {
        if !on {
            continue;
        }
        for kind in &kinds {
            list.extend(section(db, user_id, *kind, from, to).await?);
        }
    }
    Ok(out)
}

/// `queryDigestSection`: one kind of task due in `[from, to)` (open-ended
/// before when `from` is `None`), soonest first. A task counts for the user
/// when they are its assignee or one of its assignees; a project task counts
/// while its project is not deleted.
async fn section(
    db: &PgPool,
    user_id: &str,
    kind: Kind,
    from: Option<PrimitiveDateTime>,
    to: PrimitiveDateTime,
) -> Result<Vec<TaskRow>, DbErr> {
    let assigned = Condition::any()
        .add(tasks::Column::AssigneeId.eq(user_id))
        .add(PgExpr::contains(
            Expr::col((tasks::Entity, tasks::Column::AssigneeIds)),
            json!([user_id]),
        ));
    let of_kind = match kind {
        Kind::Project => Condition::all()
            .add(tasks::Column::ProjectId.is_not_null())
            .add(projects::Column::DeletedAt.is_null()),
        Kind::Personal => Condition::all().add(tasks::Column::ProjectId.is_null()),
    };
    let window = match from {
        Some(from) => Condition::all()
            .add(tasks::Column::DueDate.gte(from))
            .add(tasks::Column::DueDate.lt(to)),
        None => Condition::all()
            .add(tasks::Column::DueDate.is_not_null())
            .add(tasks::Column::DueDate.lt(to)),
    };
    let rows: Vec<(String, String, Option<PrimitiveDateTime>, Option<String>)> =
        tasks::Entity::find()
            .select_only()
            .column(tasks::Column::Id)
            .column(tasks::Column::Title)
            .column(tasks::Column::DueDate)
            .column(projects::Column::Name)
            .join(JoinType::LeftJoin, project_of_task())
            .filter(assigned)
            .filter(of_kind)
            .filter(window)
            .filter(tasks::Column::Status.is_not_in(DONE_STATUSES))
            .filter(tasks::Column::DeletedAt.is_null())
            .order_by_asc(tasks::Column::DueDate)
            .order_by_asc(tasks::Column::Id)
            .limit(SECTION_LIMIT)
            .into_tuple()
            .all(&orm(db))
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, title, due_date, project_name)| TaskRow {
            id,
            title,
            due_date: due_date.map(|at| iso(at.assume_utc())).unwrap_or_default(),
            project_name: if kind == Kind::Project {
                project_name
            } else {
                None
            },
            kind,
        })
        .collect())
}

/// `tasks.project_id` → `projects.id`.
fn project_of_task() -> sea_orm::RelationDef {
    tasks::Entity::belongs_to(projects::Entity)
        .from(tasks::Column::ProjectId)
        .to(projects::Column::Id)
        .into()
}

// ── helpers ─────────────────────────────────────────────────────────────────

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

fn millis(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or(0)
}

/// An instant as `toISOString()` writes it, near enough for the email to
/// read back ("2026-10-05T06:00:00Z").
fn iso(at: OffsetDateTime) -> String {
    Timestamp::from_nanosecond(at.unix_timestamp_nanos())
        .map(|at| at.to_string())
        .unwrap_or_default()
}

/// A JavaScript millisecond timestamp as the `timestamp` it is compared with.
fn stamp(millis: i64) -> Result<PrimitiveDateTime, DbErr> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(millis) * 1_000_000)
        .map(utc_timestamp)
        .map_err(|error| DbErr::Custom(format!("day boundary {millis}: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(iso: &str) -> Timestamp {
        iso.parse().expect("timestamp")
    }

    fn amsterdam() -> TimeZone {
        TimeZone::get("Europe/Amsterdam").expect("zone")
    }

    /// The send hours whose first digest a tick at `now` sends.
    fn sends_at(now: Timestamp, zone: &TimeZone) -> Vec<i32> {
        let before = now
            .checked_sub(SignedDuration::from_hours(1))
            .expect("before");
        (0..24)
            .filter(|h| send_window(now, *h, zone).is_some_and(|w| began(w, before, now)))
            .collect()
    }

    fn sends(iso: &str, zone: &TimeZone) -> Vec<i32> {
        sends_at(at(iso), zone)
    }

    #[test]
    fn a_tick_sends_the_hour_that_just_began_in_the_workspace_zone() {
        // 06:00 UTC is 08:00 in Amsterdam in October (CEST).
        assert_eq!(sends("2026-10-05T06:00:00Z", &amsterdam()), vec![8]);
        assert_eq!(sends("2026-10-05T06:00:00Z", &TimeZone::UTC), vec![6]);
        // Midnight sends hour 0 only, not the hours of the day before.
        assert_eq!(sends("2026-10-05T00:00:00Z", &TimeZone::UTC), vec![0]);
        // A tick a few minutes late still sends its hour.
        assert_eq!(sends("2026-10-05T06:04:00Z", &TimeZone::UTC), vec![6]);
        // India is half an hour off: its 08:00 hour is sent at 08:30.
        let kolkata = TimeZone::get("Asia/Kolkata").expect("zone");
        assert_eq!(sends("2026-10-05T03:00:00Z", &kolkata), vec![8]);
    }

    #[test]
    fn every_send_hour_is_sent_once_a_day_across_daylight_saving_changes() {
        let zone = amsterdam();
        for day in ["2026-03-29", "2026-10-25", "2026-10-26"] {
            // Every tick of the local day, plus the margin either side.
            let start = at(&format!("{day}T00:00:00Z"))
                .checked_sub(SignedDuration::from_hours(3))
                .expect("start");
            let mut sent: HashMap<i32, usize> = HashMap::new();
            let date: Date = day.parse().expect("date");
            for tick in 0..30 {
                let now = start
                    .checked_add(SignedDuration::from_hours(tick))
                    .expect("tick");
                if now.to_zoned(zone.clone()).date() != date {
                    continue;
                }
                for hour in sends_at(now, &zone) {
                    *sent.entry(hour).or_default() += 1;
                }
            }
            for hour in 0..24 {
                assert_eq!(sent.get(&hour), Some(&1), "{day} hour {hour}");
            }
        }
        // Spring forward: 02:00 does not exist, so it goes out at 03:00 with 03:00's.
        assert_eq!(sends("2026-03-29T01:00:00Z", &zone), vec![2, 3]);
        // Fall back: 02:00 happens twice, and only the first is sent.
        assert_eq!(sends("2026-10-25T00:00:00Z", &zone), vec![2]);
        assert_eq!(sends("2026-10-25T01:00:00Z", &zone), Vec::<i32>::new());
    }

    #[test]
    fn a_claimed_pass_moves_to_the_next_local_send_hour() {
        let w = send_window(at("2026-10-05T09:30:00Z"), 8, &TimeZone::UTC).expect("window");
        assert_eq!(w.today, at("2026-10-05T08:00:00Z"));
        assert_eq!(w.tomorrow, at("2026-10-06T08:00:00Z"));
        // The night the clocks go back, tomorrow's 08:00 is an hour later in UTC.
        let w = send_window(at("2026-10-24T10:00:00Z"), 8, &amsterdam()).expect("window");
        assert_eq!(w.today, at("2026-10-24T06:00:00Z"));
        assert_eq!(w.tomorrow, at("2026-10-25T07:00:00Z"));
        // The window is the local day's: just after midnight in Amsterdam it
        // is already the next day there.
        let w = send_window(at("2026-10-05T22:30:00Z"), 8, &amsterdam()).expect("window");
        assert_eq!(w.today, at("2026-10-06T06:00:00Z"));
        assert!(send_window(at("2026-10-05T09:30:00Z"), 24, &TimeZone::UTC).is_none());
        assert!(send_window(at("2026-10-05T09:30:00Z"), -1, &TimeZone::UTC).is_none());
    }

    #[test]
    fn members_opt_out_with_do_not_disturb_or_the_digest_preferences() {
        assert!(!has_opted_out(false, None));
        assert!(has_opted_out(true, None));
        assert!(!has_opted_out(
            false,
            Some(&json!({ "digest": { "enabled": true, "email": true } }))
        ));
        assert!(has_opted_out(
            false,
            Some(&json!({ "digest": { "enabled": false } }))
        ));
        assert!(has_opted_out(
            false,
            Some(&json!({ "digest": { "email": false } }))
        ));
        // Other modules' preferences don't count.
        assert!(!has_opted_out(
            false,
            Some(&json!({ "projects": { "email": false } }))
        ));
    }

    #[test]
    fn settings_never_saved_list_everything() {
        assert_eq!(
            parse_task_types(&Value::Null),
            TaskTypes {
                project: true,
                personal: true
            }
        );
        assert_eq!(
            parse_sections(&json!({ "overdue": false, "dueToday": true, "dueThisWeek": true })),
            Sections {
                overdue: false,
                today: true,
                week: true
            }
        );
    }

    #[test]
    fn the_greeting_uses_the_first_name_or_the_address() {
        let member = |name: Option<&str>| Member {
            user_id: "user_1".into(),
            email: "sanne.jansen@acme.example".into(),
            name: name.map(str::to_owned),
            language: None,
        };
        assert_eq!(first_name(&member(Some("Sanne Jansen"))), "Sanne");
        assert_eq!(first_name(&member(Some("  "))), "sanne.jansen");
        assert_eq!(first_name(&member(None)), "sanne.jansen");
        assert_eq!(first_name(&member(Some(" Sanne"))), "Sanne");
    }

    /// A task the DB test writes: key, project, assignee, assignees, due,
    /// status, deleted.
    type TaskFixture<'a> = (
        &'a str,
        Option<&'a str>,
        Option<&'a str>,
        Option<Value>,
        &'a str,
        &'a str,
        bool,
    );

    /// The task sections on the real tenant schema
    /// (`WELDSUITE_TEST_TENANT_URL`); skipped without one. Every row is new
    /// and belongs to a user of its own, so a shared database is fine.
    #[tokio::test]
    #[allow(
        clippy::disallowed_methods,
        clippy::too_many_lines,
        reason = "test fixtures are written in SQL"
    )]
    async fn sections_split_the_member_tasks_by_local_day_and_kind() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = weldsuite_db::master_pool(&url, 2).expect("tenant pool");
        let tag = weldsuite_kit::generate_id("").replace('_', "");
        let id = |key: &str| -> String { format!("{key}_{tag}").chars().take(30).collect() };
        let user = id("usr");
        let other = id("oth");
        let live = id("prl");
        let gone = id("prd");
        for (project, deleted) in [(&live, false), (&gone, true)] {
            sqlx::query(
                "insert into projects (id, name, created_at, updated_at, deleted_at) \
                 values ($1, $2, now(), now(), case when $3 then now()::timestamp end)",
            )
            .bind(project)
            .bind(format!("Project {project}"))
            .bind(deleted)
            .execute(&db)
            .await
            .expect("project");
        }
        let rows: [TaskFixture<'_>; 10] = [
            (
                "old",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-01 10:00:00",
                "todo",
                false,
            ),
            (
                "tdy",
                Some(live.as_str()),
                None,
                Some(json!([other, user])),
                "2026-10-05 12:00:00",
                "in_progress",
                false,
            ),
            (
                "per",
                None,
                Some(user.as_str()),
                None,
                "2026-10-05 09:00:00",
                "todo",
                false,
            ),
            (
                "wek",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-08 12:00:00",
                "todo",
                false,
            ),
            // Next Monday is next week.
            (
                "mon",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-12 08:00:00",
                "todo",
                false,
            ),
            (
                "dne",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-05 12:00:00",
                "done",
                false,
            ),
            (
                "del",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-05 12:00:00",
                "todo",
                true,
            ),
            (
                "gon",
                Some(gone.as_str()),
                Some(user.as_str()),
                None,
                "2026-10-05 12:00:00",
                "todo",
                false,
            ),
            (
                "oth",
                Some(live.as_str()),
                Some(other.as_str()),
                None,
                "2026-10-05 12:00:00",
                "todo",
                false,
            ),
            (
                "nod",
                Some(live.as_str()),
                Some(user.as_str()),
                None,
                "",
                "todo",
                false,
            ),
        ];
        for (key, project, assignee, assignees, due, status, deleted) in rows {
            sqlx::query(
                "insert into tasks (id, project_id, title, status, assignee_id, assignee_ids, \
                 due_date, deleted_at, type, position) \
                 values ($1, $2, $3, $4, $5, $6, nullif($7, '')::timestamp, \
                 case when $8 then now()::timestamp end, 'task', 0)",
            )
            .bind(id(key))
            .bind(project)
            .bind(format!("Task {key}"))
            .bind(status)
            .bind(assignee)
            .bind(assignees)
            .bind(due)
            .bind(deleted)
            .execute(&db)
            .await
            .expect("task");
        }
        // Monday 5 October 2026 at 08:00 in Amsterdam.
        let bounds = day_bounds_in_timezone(
            Some("Europe/Amsterdam"),
            at("2026-10-05T06:00:00Z").as_millisecond(),
        );
        let all = TaskTypes {
            project: true,
            personal: true,
        };
        let every = Sections {
            overdue: true,
            today: true,
            week: true,
        };
        let tasks = digest_tasks(&db, &user, &bounds, all, every)
            .await
            .expect("tasks");
        let ids = |rows: &[TaskRow]| rows.iter().map(|r| r.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&tasks.overdue), vec![id("old")]);
        // Project tasks first, then personal ones.
        assert_eq!(ids(&tasks.today), vec![id("tdy"), id("per")]);
        assert_eq!(ids(&tasks.week), vec![id("wek")]);
        assert_eq!(
            tasks.today[0].project_name.as_deref(),
            Some(format!("Project {live}").as_str())
        );
        assert_eq!(tasks.today[1].kind, Kind::Personal);
        assert_eq!(tasks.today[1].project_name, None);
        assert_eq!(tasks.overdue[0].due_date, "2026-10-01T10:00:00Z");

        // The switches leave kinds and sections out.
        let projects_only = TaskTypes {
            project: true,
            personal: false,
        };
        let today_only = Sections {
            overdue: false,
            today: true,
            week: false,
        };
        let tasks = digest_tasks(&db, &user, &bounds, projects_only, today_only)
            .await
            .expect("tasks");
        assert!(tasks.overdue.is_empty() && tasks.week.is_empty());
        assert_eq!(ids(&tasks.today), vec![id("tdy")]);

        // Someone with nothing assigned gets nothing.
        let nobody = digest_tasks(&db, &id("nob"), &bounds, all, every)
            .await
            .expect("tasks");
        assert!(nobody.is_empty());
    }
}
