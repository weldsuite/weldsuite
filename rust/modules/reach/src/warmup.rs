//! reach-api's hourly cron (`cron/warmup-sweep.ts`, `services/warmup.ts`)
//! as `weldsuite cron reach-warmup-sweep`.
//!
//! The warmup sweep visits only the workspaces the master due index lists
//! (kind `reach_warmup`): it reads how far the warmup network has warmed
//! each mailbox (the master pool) and moves it along (`warming` -> `active`
//! through the health gate), ramps an active mailbox's daily cap, takes a
//! mailbox out of use when the network cannot log in to it or its placement
//! drops, and pauses mailboxes whose WeldHost domain lapsed. Each visit
//! stores when the workspace next needs one.

use std::collections::HashMap;
use std::sync::Arc;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    EventName, REACH_MAILBOX_SUSPENDED, REACH_MAILBOX_UPDATED,
};
use weldsuite_db::due_index::{self, SweepResult};
use weldsuite_db::orm;
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_reach_domain::access::{utc_day_start, utc_tomorrow};
use weldsuite_reach_domain::mailboxes::{has_login_error, without_credentials};
use weldsuite_reach_domain::schemas::{WELDREACH_APP_CODE, sending};
use weldsuite_reach_domain::warmup::gate;
use weldsuite_reach_domain::warmup_pool::{self, PoolView};
use weldsuite_reach_domain::{ReachResult, epoch_ms, int, iso, parse_iso, text};
use weldsuite_schema::tenant::{domains as host_domains, reach_domains, reach_mailboxes};

use crate::mailboxes::patch_mailbox;
use crate::{db_error, row_json};

/// The due-index kind.
pub const WARMUP_DUE_KIND: &str = "reach_warmup";
/// A workspace that failed is retried after this.
const RETRY_AFTER: time::Duration = time::Duration::hours(6);
/// Workspaces per run (`MAX_WORKSPACES_PER_RUN`); the rest stay due.
pub const MAX_WORKSPACES_PER_RUN: i64 = 40;

const LOGIN_FAILED: &str = "login_failed";
const LOW_INBOX_RATE: &str = "low_inbox_rate";
const DOMAIN_INACTIVE: &str = "domain_inactive";
const LOGIN_FAILED_MESSAGE: &str = "The warmup network could not sign in to this mailbox. Check the mailbox login at your provider.";

/// A workspace's tenant, by `workspaces.id` or Clerk org id.
pub struct WarmupTenant {
    pub db: PgPool,
    pub workspace_id: String,
    pub clerk_org_id: Option<String>,
}

pub type WarmupTenants = Arc<
    dyn Fn(String) -> weldsuite_ports::BoxFuture<'static, Result<WarmupTenant, String>>
        + Send
        + Sync,
>;

/// What the cron needs.
pub struct WarmupEngine {
    pub master: PgPool,
    pub tenants: WarmupTenants,
    pub events: EntityEventPublisher,
}

/// One workspace's pass (`WorkspaceWarmupDeps`).
struct Pass<'a> {
    engine: &'a WarmupEngine,
    db: &'a PgPool,
    clerk_org_id: String,
    now: OffsetDateTime,
    domains: HashMap<String, Value>,
    hosts: HashMap<String, Value>,
    pool: HashMap<String, PoolView>,
}

/// `runWarmupSweep(env, deps)`.
pub async fn run_warmup_sweep(engine: &WarmupEngine, now: OffsetDateTime) -> SweepResult {
    let result = due_index::run_sweep(
        &engine.master,
        WARMUP_DUE_KIND,
        now,
        MAX_WORKSPACES_PER_RUN,
        Some(RETRY_AFTER),
        |workspace, at| async move { visit(engine, &workspace, at).await },
    )
    .await;
    if result.due > 0 || result.failed > 0 {
        tracing::info!(
            due = result.due,
            processed = result.processed,
            failed = result.failed,
            "[ReachWarmupSweep]"
        );
    }
    result
}

async fn visit(
    engine: &WarmupEngine,
    workspace: &str,
    at: OffsetDateTime,
) -> Result<Option<OffsetDateTime>, String> {
    // Master read only: a workspace that lost access costs no tenant wake-up.
    let access = weldsuite_pipeline::read_app_access(&engine.master, workspace, WELDREACH_APP_CODE)
        .await
        .map_err(|e| e.to_string())?;
    if access.status == "suspended" {
        return Ok(Some(utc_tomorrow(at)));
    }
    if access.status != "approved" || access.workspace_id.is_none() {
        return Ok(None);
    }
    let tenant = (engine.tenants)(workspace.to_owned()).await?;
    process_workspace(engine, &tenant, at)
        .await
        .map_err(|e| e.message)
}

/// `processWorkspaceWarmup(deps)`: when the workspace next needs a visit.
async fn process_workspace(
    engine: &WarmupEngine,
    tenant: &WarmupTenant,
    now: OffsetDateTime,
) -> ReachResult<Option<OffsetDateTime>> {
    let db = &tenant.db;
    let mailboxes = reach_mailboxes::Entity::find()
        .filter(reach_mailboxes::Column::DeletedAt.is_null())
        .filter(reach_mailboxes::Column::Status.is_in(["warming", "active", "paused", "error"]))
        // Mailboxes provisioned at Mailpool are not used.
        .filter(reach_mailboxes::Column::MailpoolMailboxId.is_null())
        .all(&orm(db))
        .await
        .map_err(db_error)?;
    if mailboxes.is_empty() {
        return Ok(None);
    }
    let mailboxes = mailboxes
        .into_iter()
        .map(row_json)
        .collect::<ReachResult<Vec<Value>>>()?;
    let domain_ids: Vec<String> = weldsuite_reach_domain::unique(
        &mailboxes
            .iter()
            .map(|m| text(m, "domainId").unwrap_or_default().to_owned())
            .collect::<Vec<_>>(),
    );
    let domains = reach_domains::Entity::find()
        .filter(reach_domains::Column::Id.is_in(&domain_ids))
        .all(&orm(db))
        .await
        .map_err(db_error)?
        .into_iter()
        .map(row_json)
        .collect::<ReachResult<Vec<Value>>>()?;
    let host_ids: Vec<String> = weldsuite_reach_domain::unique(
        &domains
            .iter()
            .map(|d| text(d, "hostDomainId").unwrap_or_default().to_owned())
            .collect::<Vec<_>>(),
    );
    let hosts: Vec<Value> = if host_ids.is_empty() {
        Vec::new()
    } else {
        host_domains::Entity::find()
            .filter(host_domains::Column::Id.is_in(&host_ids))
            .all(&orm(db))
            .await
            .map_err(db_error)?
            .into_iter()
            .map(row_json)
            .collect::<ReachResult<Vec<Value>>>()?
    };
    let clerk_org_id = tenant
        .clerk_org_id
        .clone()
        .unwrap_or_else(|| tenant.workspace_id.clone());
    // One master read per workspace; a failure fails the visit.
    let pool = warmup_pool::read_pool(&engine.master, &clerk_org_id).await?;
    let pass = Pass {
        engine,
        db,
        clerk_org_id,
        now,
        domains: domains
            .into_iter()
            .map(|d| (text(&d, "id").unwrap_or_default().to_owned(), d))
            .collect(),
        hosts: hosts
            .into_iter()
            .map(|h| (text(&h, "id").unwrap_or_default().to_owned(), h))
            .collect(),
        pool: pool
            .into_iter()
            .map(|p| (p.tenant_mailbox_id.clone(), p))
            .collect(),
    };
    let mut done = Vec::with_capacity(mailboxes.len());
    for mailbox in mailboxes {
        match advance_mailbox(&pass, &mailbox).await {
            Ok(row) => done.push(row),
            Err(error) => {
                // One mailbox's trouble must not stop the rest.
                tracing::error!(error = %error.message, mailbox = text(&mailbox, "id"), "[reach-warmup] mailbox failed");
                done.push(mailbox);
            }
        }
    }
    Ok(next_visit(&done, &pass))
}

/// `hostLapsed(host, now)`.
fn host_lapsed(host: Option<&Value>, now: OffsetDateTime) -> bool {
    let Some(host) = host else {
        return true;
    };
    if host.get("deletedAt").is_some_and(|v| !v.is_null()) || text(host, "status") != Some("active")
    {
        return true;
    }
    text(host, "expiresAt")
        .and_then(parse_iso)
        .is_some_and(|expires| epoch_ms(expires) <= epoch_ms(now))
}

async fn advance_mailbox(pass: &Pass<'_>, mailbox: &Value) -> ReachResult<Value> {
    let id = text(mailbox, "id").unwrap_or_default();
    let domain = pass
        .domains
        .get(text(mailbox, "domainId").unwrap_or_default());
    let lapsed = domain.is_some_and(|d| {
        host_lapsed(
            pass.hosts.get(text(d, "hostDomainId").unwrap_or_default()),
            pass.now,
        )
    });
    let pool = pass.pool.get(id);
    let status = text(mailbox, "status").unwrap_or_default();
    if status == "error" {
        return advance_login_error(pass, mailbox, pool).await;
    }
    if lapsed && status != "paused" {
        warmup_pool::pause(&pass.engine.master, &pass.clerk_org_id, id, DOMAIN_INACTIVE).await?;
        return save(
            pass,
            mailbox,
            json!({ "status": "paused", "pausedReason": DOMAIN_INACTIVE }),
            REACH_MAILBOX_UPDATED,
        )
        .await;
    }
    if status == "paused" {
        let unusable = lapsed || domain.and_then(|d| text(d, "status")) != Some("active");
        return advance_paused(pass, mailbox, pool, unusable).await;
    }
    match status {
        "warming" | "active" => advance_from_pool(pass, mailbox, pool).await,
        _ => Ok(mailbox.clone()),
    }
}

/// `save(deps, mailbox, patch, action)`: persist, and publish when the
/// status changed.
async fn save(
    pass: &Pass<'_>,
    mailbox: &Value,
    patch: Value,
    event: EventName,
) -> ReachResult<Value> {
    let Some(patch) = patch.as_object().filter(|patch| !patch.is_empty()) else {
        return Ok(mailbox.clone());
    };
    let row = patch_mailbox(
        pass.db,
        text(mailbox, "id").unwrap_or_default(),
        patch,
        pass.now,
    )
    .await?;
    let row = row.unwrap_or_else(|| mailbox.clone());
    if text(&row, "status") != text(mailbox, "status") {
        let context = EventContext::new(pass.clerk_org_id.as_str(), "system", EventSource::System);
        pass.engine.events.publish(
            &context,
            EntityEvent::new(
                event,
                text(&row, "id").unwrap_or_default(),
                without_credentials(&row),
            ),
        );
    }
    Ok(row)
}

/// `resumeStatusFor(mailbox)`.
fn resume_status_for(mailbox: &Value) -> &'static str {
    match gate(
        int(mailbox, "warmupDay"),
        mailbox.get("warmupInboxRate").and_then(Value::as_f64),
        false,
    ) {
        None => "active",
        Some(_) => "warming",
    }
}

fn pool_is_running(pool: &PoolView) -> bool {
    matches!(pool.status.as_str(), "warming" | "maintaining" | "waiting")
}

async fn advance_paused(
    pass: &Pass<'_>,
    mailbox: &Value,
    pool: Option<&PoolView>,
    domain_unusable: bool,
) -> ReachResult<Value> {
    if domain_unusable {
        return Ok(mailbox.clone());
    }
    let id = text(mailbox, "id").unwrap_or_default();
    match text(mailbox, "pausedReason") {
        Some(DOMAIN_INACTIVE) => {
            warmup_pool::resume(&pass.engine.master, &pass.clerk_org_id, id).await?;
            save(
                pass,
                mailbox,
                json!({ "status": resume_status_for(mailbox), "pausedReason": null }),
                REACH_MAILBOX_UPDATED,
            )
            .await
        }
        Some(LOW_INBOX_RATE) if pool.is_some_and(pool_is_running) => {
            let warming = save(
                pass,
                mailbox,
                json!({ "status": "warming", "pausedReason": null }),
                REACH_MAILBOX_UPDATED,
            )
            .await?;
            advance_from_pool(pass, &warming, pool).await
        }
        _ => Ok(mailbox.clone()),
    }
}

async fn advance_login_error(
    pass: &Pass<'_>,
    mailbox: &Value,
    pool: Option<&PoolView>,
) -> ReachResult<Value> {
    let Some(pool) = pool else {
        return Ok(mailbox.clone());
    };
    if text(mailbox, "pausedReason") != Some(LOGIN_FAILED)
        || pool.status == "error"
        || has_login_error(pool)
    {
        return Ok(mailbox.clone());
    }
    let warming = save(
        pass,
        mailbox,
        json!({ "status": "warming", "pausedReason": null, "lastError": null }),
        REACH_MAILBOX_UPDATED,
    )
    .await?;
    advance_from_pool(pass, &warming, Some(pool)).await
}

/// `roundRate(rate)`: four decimals (`Math.round(rate * 10000) / 10000`).
fn round_rate(rate: Option<f64>) -> Option<f64> {
    rate.map(|r| (r * 10_000.0 + 0.5).floor() / 10_000.0)
}

fn inbox_rate_of(pool: &PoolView) -> Option<f64> {
    pool.stats
        .as_ref()
        .and_then(|s| s.get("inboxRate3d"))
        .and_then(Value::as_f64)
}

/// `poolSyncPatch(mailbox, pool)`: only where they differ.
fn pool_sync_patch(mailbox: &Value, pool: &PoolView) -> Map<String, Value> {
    let mut patch = Map::new();
    let rate = round_rate(inbox_rate_of(pool));
    if int(mailbox, "warmupDay") != pool.ramp_day {
        patch.insert("warmupDay".to_owned(), json!(pool.ramp_day));
    }
    if text(mailbox, "warmupStatus") != Some(pool.status.as_str()) {
        patch.insert("warmupStatus".to_owned(), json!(pool.status));
    }
    if mailbox.get("warmupInboxRate").and_then(Value::as_f64) != rate {
        patch.insert("warmupInboxRate".to_owned(), json!(rate));
    }
    patch
}

/// `rampPatch(mailbox, now)`.
fn ramp_patch(mailbox: &Value, now: OffsetDateTime) -> Map<String, Value> {
    let cap = int(mailbox, "dailyCap");
    let current = int(mailbox, "rampCurrent");
    let mut ramp = current;
    let ramped_today = text(mailbox, "rampUpdatedAt")
        .and_then(parse_iso)
        .is_some_and(|at| epoch_ms(at) >= epoch_ms(utc_day_start(now)));
    if ramp > cap {
        ramp = cap;
    } else if ramp < cap && !ramped_today {
        ramp = cap.min(ramp + sending::RAMP_STEP);
    }
    let mut patch = Map::new();
    if ramp != current {
        patch.insert("rampCurrent".to_owned(), json!(ramp));
        patch.insert("rampUpdatedAt".to_owned(), json!(iso(now)));
    }
    patch
}

fn merged(mut a: Map<String, Value>, b: Value) -> Value {
    if let Value::Object(b) = b {
        a.extend(b);
    }
    Value::Object(a)
}

async fn advance_from_pool(
    pass: &Pass<'_>,
    mailbox: &Value,
    pool: Option<&PoolView>,
) -> ReachResult<Value> {
    let active = text(mailbox, "status") == Some("active");
    let Some(pool) = pool else {
        tracing::warn!(
            mailbox = text(mailbox, "id"),
            "[reach-warmup] mailbox is not in the warmup pool"
        );
        if active {
            return save(
                pass,
                mailbox,
                Value::Object(ramp_patch(mailbox, pass.now)),
                REACH_MAILBOX_UPDATED,
            )
            .await;
        }
        return Ok(mailbox.clone());
    };
    let sync = pool_sync_patch(mailbox, pool);
    let failing = |reason: &str| pool.paused_reason.as_deref() == Some(reason);
    if pool.status == "error" && failing(LOGIN_FAILED) {
        let patch = merged(
            sync,
            json!({ "status": "error", "pausedReason": LOGIN_FAILED, "lastError": LOGIN_FAILED_MESSAGE }),
        );
        return save(pass, mailbox, patch, REACH_MAILBOX_SUSPENDED).await;
    }
    if pool.status == "paused" && failing(LOW_INBOX_RATE) {
        let patch = merged(
            sync,
            json!({ "status": "paused", "pausedReason": LOW_INBOX_RATE }),
        );
        return save(pass, mailbox, patch, REACH_MAILBOX_UPDATED).await;
    }
    if active {
        let patch = merged(sync, Value::Object(ramp_patch(mailbox, pass.now)));
        return save(pass, mailbox, patch, REACH_MAILBOX_UPDATED).await;
    }
    if gate(pool.ramp_day, inbox_rate_of(pool), has_login_error(pool)).is_some() {
        return save(pass, mailbox, Value::Object(sync), REACH_MAILBOX_UPDATED).await;
    }
    let patch = merged(
        sync,
        json!({
            "status": "active",
            "rampCurrent": sending::RAMP_START.min(int(mailbox, "dailyCap")),
            "rampUpdatedAt": iso(pass.now),
        }),
    );
    save(pass, mailbox, patch, REACH_MAILBOX_UPDATED).await
}

/// `nextVisit(mailboxes, ctx, now)`.
fn next_visit(mailboxes: &[Value], pass: &Pass<'_>) -> Option<OffsetDateTime> {
    let tomorrow = utc_tomorrow(pass.now);
    let mut next: Option<OffsetDateTime> = None;
    let mut consider = |at: OffsetDateTime| {
        if next.is_none_or(|current| at < current) {
            next = Some(at);
        }
    };
    for m in mailboxes {
        let status = text(m, "status").unwrap_or_default();
        let reason = text(m, "pausedReason");
        let progressing = status == "warming"
            || (status == "active" && int(m, "rampCurrent") < int(m, "dailyCap"))
            || (status == "paused" && matches!(reason, Some(DOMAIN_INACTIVE | LOW_INBOX_RATE)))
            || (status == "error" && reason == Some(LOGIN_FAILED));
        if progressing {
            consider(tomorrow);
        }
        if matches!(status, "active" | "warming") {
            let expires = pass
                .domains
                .get(text(m, "domainId").unwrap_or_default())
                .and_then(|d| pass.hosts.get(text(d, "hostDomainId").unwrap_or_default()))
                .and_then(|h| text(h, "expiresAt"))
                .and_then(parse_iso);
            if let Some(expires) = expires
                && epoch_ms(expires) > epoch_ms(pass.now)
            {
                consider(expires);
            }
        }
    }
    next
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ramps_once_a_day_up_to_the_cap() {
        let now = parse_iso("2026-10-12T10:00:00.000Z").expect("now");
        let m = json!({ "dailyCap": 30, "rampCurrent": 10, "rampUpdatedAt": "2026-10-11T09:00:00.000Z" });
        assert_eq!(ramp_patch(&m, now).get("rampCurrent"), Some(&json!(15)));
        let today = json!({ "dailyCap": 30, "rampCurrent": 10, "rampUpdatedAt": "2026-10-12T01:00:00.000Z" });
        assert!(ramp_patch(&today, now).is_empty());
        let over = json!({ "dailyCap": 20, "rampCurrent": 25, "rampUpdatedAt": null });
        assert_eq!(ramp_patch(&over, now).get("rampCurrent"), Some(&json!(20)));
        assert_eq!(round_rate(Some(0.876_54)), Some(0.8765));
    }
}
