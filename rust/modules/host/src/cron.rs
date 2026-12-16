//! The daily 04:00 UTC auto-renew sweep (`weldsuite cron domain-auto-renew`,
//! ADR HOST-009): each Realtime Register domain with auto-renew on is
//! charged a year's renewal on the workspace's Mollie mandate from
//! [`RENEW_WINDOW`] before it expires, and renewed at the registrar once
//! the charge is paid (at once for a card, from Mollie's webhook for a
//! direct debit). Without a mandate, or when the charge is refused, the
//! workspace's admins are warned once per expiry to renew it by hand; a
//! refused charge is tried again daily, up to [`MAX_RENEWAL_ATTEMPTS`]
//! times. A domain is no longer tried [`RENEW_GRACE`] after it expired.
//!
//! It also finishes paid registrations that Mollie's webhook retries left
//! waiting (the DNS host or the registrar was unreachable): each is read
//! back from Mollie and registered, or marked `registration_failed` for
//! staff once the registrar's refusal is final. A webhook marks the
//! workspace due, and it stays due daily while one waits.
//!
//! The sweep opens only the workspaces the master `workspace_due_index`
//! (kind `domain_renew`) lists as due, never every tenant: writes to
//! `/api/domains*` mark a workspace due, and each run stores when it is
//! next due (the earliest renewal window, or tomorrow while a renewal is
//! under way). At most [`MAX_DOMAINS_PER_RUN`] domains are charged per run.

use std::sync::Mutex;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_schema::tenant::domains;
use weldsuite_schema::tenant::enums::{HostDomainRegistrationStatus, HostDomainStatus};

use crate::domains::{
    MAX_RENEWAL_ATTEMPTS, RENEW_GRACE, RENEW_WINDOW, RENEWAL_RETRY, RenewError, RenewOutcome,
    Warning, charge_and_renew, metadata_number, metadata_text, poll_renewal,
    refresh_domain_payment, renewal_for, retry_paid_registrations, warn_admins,
};
use crate::registrar::RealtimeRegistrar;
use crate::{HostState, Providers, renew_due};

/// The most domains one run charges (`MAX_RENEWALS_PER_RUN`).
pub(crate) const MAX_DOMAINS_PER_RUN: u64 = 40;
/// The most due workspaces one run lists.
const MAX_WORKSPACES_PER_RUN: i64 = 1000;

/// What one run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct AutoRenewResult {
    pub workspaces_scanned: u64,
    pub workspaces_failed: u64,
    pub domains_scanned: u64,
    /// Renewals charged (paid at once or still being collected).
    pub invoiced: u64,
    pub renewed: u64,
    pub pending: u64,
    pub failed: u64,
    pub skipped: u64,
}

impl AutoRenewResult {
    /// `{ workspacesScanned, … }`.
    pub fn to_json(&self) -> Value {
        json!({
            "workspacesScanned": self.workspaces_scanned,
            "workspacesFailed": self.workspaces_failed,
            "domainsScanned": self.domains_scanned,
            "invoiced": self.invoiced,
            "renewed": self.renewed,
            "pending": self.pending,
            "failed": self.failed,
            "skipped": self.skipped,
        })
    }
}

/// Where a domain stands in its renewal, for the sweep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// Its renewal window hasn't opened: look again then.
    NotYet(PrimitiveDateTime),
    /// Past the registrar's grace period, or given up on: nothing to do.
    Done,
    /// The registrar's renewal process is running: poll it.
    PollRegistrar,
    /// A charge is being collected: read it back.
    PollCharge,
    /// Charge it now.
    Charge,
    /// Wait for the next try.
    Wait,
}

/// What the sweep does with a domain due by `now`.
fn step_of(row: &domains::Model, now: PrimitiveDateTime) -> Step {
    let Some(expires) = row.expires_at else {
        return Step::Done;
    };
    if expires + RENEW_GRACE < now {
        return Step::Done;
    }
    let opens = expires - RENEW_WINDOW;
    if opens > now {
        return Step::NotYet(opens);
    }
    if row.registration_status == Some(HostDomainRegistrationStatus::PendingRenewal) {
        return Step::PollRegistrar;
    }
    let metadata = row.metadata.as_ref();
    if metadata_text(metadata, "renewalFor") != Some(renewal_for(row).as_str()) {
        return Step::Charge;
    }
    match metadata_text(metadata, "renewalStatus") {
        // Renewed for this expiry (the registrar kept the date), or paid and
        // refused by the registrar: staff take it from here.
        Some("renewed" | "registrar_failed") => Step::Done,
        Some("pending") => Step::PollCharge,
        Some("renewing") => Step::Wait,
        // Cut off before the charge's answer was stored: asked again a day
        // later, under the same order, so it is never charged twice.
        Some("charging") if tried_recently(metadata, now) => Step::Wait,
        Some("no_mandate" | "charging") => Step::Charge,
        _ => {
            let attempts = metadata_number(metadata, "renewalAttempts").unwrap_or(0);
            if attempts >= MAX_RENEWAL_ATTEMPTS {
                Step::Done
            } else if tried_recently(metadata, now) {
                Step::Wait
            } else {
                Step::Charge
            }
        }
    }
}

/// Whether the last charge was tried less than [`RENEWAL_RETRY`] ago.
fn tried_recently(metadata: Option<&Value>, now: PrimitiveDateTime) -> bool {
    metadata_text(metadata, "renewalTriedAt")
        .and_then(|at| OffsetDateTime::parse(at, &Rfc3339).ok())
        .map(utc_timestamp)
        .is_some_and(|tried| tried + RENEWAL_RETRY > now)
}

/// The sweep's run: each due workspace's domains. Leaves the index alone
/// where the install can't renew (no plan billing, master database or
/// Realtime Register).
pub async fn run_domain_auto_renew(state: &HostState, now: OffsetDateTime) -> AutoRenewResult {
    let Some(master) = state.master.clone() else {
        tracing::warn!("[DomainAutoRenew] no master database — skipping");
        return AutoRenewResult::default();
    };
    if state.billing.is_none() {
        tracing::warn!("[DomainAutoRenew] plan billing is not configured — skipping");
        return AutoRenewResult::default();
    }
    let Some(rtr) = Providers::new(None, state.http.clone()).rtr else {
        tracing::warn!("[DomainAutoRenew] Realtime Register is not configured — skipping");
        return AutoRenewResult::default();
    };
    let result = Mutex::new(AutoRenewResult::default());
    let counters = &result;
    let rtr = &rtr;
    let master_pool = &master;
    let sweep = weldsuite_db::due_index::run_sweep(
        &master,
        renew_due::KIND,
        now,
        MAX_WORKSPACES_PER_RUN,
        Some(RENEWAL_RETRY),
        |workspace_id, now| async move {
            renew_workspace(state, master_pool, rtr, &workspace_id, now, counters).await
        },
    )
    .await;
    let mut result = result
        .into_inner()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    result.workspaces_scanned = sweep.due as u64;
    result.workspaces_failed = sweep.failed as u64;
    tracing::info!(result = %result.to_json(), "[DomainAutoRenew] done");
    result
}

fn count(counters: &Mutex<AutoRenewResult>, bump: impl FnOnce(&mut AutoRenewResult)) {
    let mut guard = counters
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    bump(&mut guard);
}

fn charged_so_far(counters: &Mutex<AutoRenewResult>) -> u64 {
    counters
        .lock()
        .map_or(MAX_DOMAINS_PER_RUN, |guard| guard.invoiced + guard.failed)
}

/// One workspace: when it is next due, or `Err` to retry it later.
async fn renew_workspace(
    state: &HostState,
    master: &PgPool,
    rtr: &RealtimeRegistrar,
    workspace_id: &str,
    now: OffsetDateTime,
    counters: &Mutex<AutoRenewResult>,
) -> Result<Option<OffsetDateTime>, String> {
    let tenants = state
        .tenants
        .as_ref()
        .ok_or_else(|| "no tenant databases".to_owned())?;
    let (db, workspace_id) = tenants(workspace_id.to_owned()).await?;
    let rows = domains::Entity::find()
        .filter(domains::Column::DeletedAt.is_null())
        .filter(domains::Column::Registrar.eq("realtimeregister"))
        .filter(domains::Column::AutoRenew.eq(true))
        .filter(
            domains::Column::Status.is_in([HostDomainStatus::Active, HostDomainStatus::Expired]),
        )
        .filter(domains::Column::ExpiresAt.is_not_null())
        .order_by_asc(domains::Column::ExpiresAt)
        .all(&orm(&db))
        .await
        .map_err(|error| error.to_string())?;
    let at = utc_timestamp(now);
    let retry = at + RENEWAL_RETRY;
    let mut next: Option<PrimitiveDateTime> = None;
    let mut sooner = |candidate: PrimitiveDateTime| {
        next = Some(next.map_or(candidate, |current| current.min(candidate)));
    };
    for row in rows {
        let step = step_of(&row, at);
        match step {
            Step::NotYet(opens) => {
                sooner(opens);
                continue;
            }
            Step::Done => continue,
            _ => {}
        }
        count(counters, |r| r.domains_scanned += 1);
        match step {
            Step::PollRegistrar => {
                if let Err(error) = poll_renewal(&db, rtr, &row.id).await {
                    tracing::warn!(%error, domain = %row.full_domain, "[DomainAutoRenew] renewal poll failed");
                }
                count(counters, |r| r.pending += 1);
                sooner(retry);
            }
            Step::PollCharge => {
                if let Some(payment_id) = metadata_text(row.metadata.as_ref(), "renewalChargeId")
                    && let Err(error) =
                        refresh_domain_payment(state, &db, &workspace_id, payment_id).await
                {
                    tracing::warn!(%error, domain = %row.full_domain, "[DomainAutoRenew] renewal charge not read back");
                }
                count(counters, |r| r.pending += 1);
                sooner(retry);
            }
            Step::Wait => {
                count(counters, |r| r.skipped += 1);
                sooner(retry);
            }
            Step::Charge if charged_so_far(counters) >= MAX_DOMAINS_PER_RUN => {
                // The next run picks it up.
                sooner(at);
            }
            Step::Charge => {
                charge(state, &db, &workspace_id, master, rtr, &row, counters).await?;
                sooner(retry);
            }
            Step::NotYet(_) | Step::Done => {}
        }
    }
    // Paid registrations Mollie's webhook retries left waiting.
    match retry_paid_registrations(state, &db, &workspace_id).await {
        Ok(0) => {}
        Ok(waiting) => {
            count(counters, |r| r.pending += waiting as u64);
            sooner(retry);
        }
        Err(error) => {
            tracing::warn!(%error, "[DomainAutoRenew] paid registrations not read");
            sooner(retry);
        }
    }
    Ok(next.map(PrimitiveDateTime::assume_utc))
}

/// Charges one domain's renewal; warns the admins when it can't be.
async fn charge(
    state: &HostState,
    db: &PgPool,
    workspace_id: &str,
    master: &PgPool,
    rtr: &RealtimeRegistrar,
    row: &domains::Model,
    counters: &Mutex<AutoRenewResult>,
) -> Result<(), String> {
    let charged = charge_and_renew(
        state,
        db,
        workspace_id,
        master,
        rtr,
        row,
        None,
        state.http.clone(),
    )
    .await;
    match charged {
        Ok(RenewOutcome::Renewed) => count(counters, |r| {
            r.invoiced += 1;
            r.renewed += 1;
        }),
        Ok(RenewOutcome::Renewing | RenewOutcome::Pending) => count(counters, |r| {
            r.invoiced += 1;
            r.pending += 1;
        }),
        Ok(RenewOutcome::Skipped) => count(counters, |r| r.skipped += 1),
        Ok(RenewOutcome::NoMandate) => {
            warn_admins(state, db, workspace_id, row, Warning::NoPaymentMethod).await;
            count(counters, |r| r.skipped += 1);
        }
        Ok(RenewOutcome::Refused) => {
            warn_admins(state, db, workspace_id, row, Warning::Refused).await;
            count(counters, |r| r.failed += 1);
        }
        Ok(RenewOutcome::Failed) => count(counters, |r| {
            r.invoiced += 1;
            r.failed += 1;
        }),
        Err(RenewError::NoPrice) => {
            tracing::error!(domain = %row.full_domain, tld = %row.tld, "[DomainAutoRenew] no renewal price for the TLD");
            count(counters, |r| r.failed += 1);
        }
        Err(RenewError::Refusal(refusal)) => {
            // Billing details missing, a partner workspace, or Mollie down.
            tracing::warn!(status = %refusal.status(), domain = %row.full_domain, "[DomainAutoRenew] renewal not charged");
            warn_admins(state, db, workspace_id, row, Warning::Refused).await;
            count(counters, |r| r.failed += 1);
        }
        Err(RenewError::Db(error)) => return Err(error.to_string()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    fn row(expires: Option<PrimitiveDateTime>, metadata: Option<Value>) -> domains::Model {
        domains::Model {
            id: "dom_1".to_owned(),
            name: "example".to_owned(),
            tld: "com".to_owned(),
            full_domain: "example.com".to_owned(),
            status: HostDomainStatus::Active,
            registration_status: Some(HostDomainRegistrationStatus::Registered),
            registrar: Some("realtimeregister".to_owned()),
            external_registrar_id: None,
            registrar_status: None,
            registrar_synced_at: None,
            workflow_url: None,
            rtr_registrant_handle: None,
            rtr_process_id: None,
            registered_at: None,
            expires_at: expires,
            renewed_at: None,
            nameservers: None,
            custom_nameservers: None,
            nameserver_verified: None,
            nameserver_verification_pending: None,
            nameserver_verification_token: None,
            auto_renew: Some(true),
            privacy_protection: None,
            locked: None,
            ssl_enabled: None,
            email_forwarding_enabled: None,
            stripe_session_id: None,
            auth_code: None,
            auth_code_expires_at: None,
            registrant_contact: None,
            admin_contact: None,
            tech_contact: None,
            billing_contact: None,
            notes: None,
            metadata,
            created_at: datetime!(2025-01-01 0:00),
            updated_at: datetime!(2025-01-01 0:00),
            deleted_at: None,
        }
    }

    const NOW: PrimitiveDateTime = datetime!(2026-12-16 4:00);

    #[test]
    fn a_domain_is_charged_from_two_weeks_before_it_expires() {
        let later = row(Some(datetime!(2027-03-01 0:00)), None);
        assert_eq!(
            step_of(&later, NOW),
            Step::NotYet(datetime!(2027-02-15 0:00))
        );
        let soon = row(Some(datetime!(2026-12-20 0:00)), None);
        assert_eq!(step_of(&soon, NOW), Step::Charge);
        // Within the registrar's grace period.
        let lapsed = row(Some(datetime!(2026-12-12 0:00)), None);
        assert_eq!(step_of(&lapsed, NOW), Step::Charge);
        let gone = row(Some(datetime!(2026-12-01 0:00)), None);
        assert_eq!(step_of(&gone, NOW), Step::Done);
        assert_eq!(step_of(&row(None, None), NOW), Step::Done);
    }

    #[test]
    fn a_renewal_is_charged_once_per_expiry() {
        let expires = Some(datetime!(2026-12-20 0:00));
        let renewed = row(
            expires,
            Some(json!({ "renewalFor": "2026-12-20", "renewalStatus": "renewed" })),
        );
        assert_eq!(step_of(&renewed, NOW), Step::Done);
        let pending = row(
            expires,
            Some(json!({ "renewalFor": "2026-12-20", "renewalStatus": "pending" })),
        );
        assert_eq!(step_of(&pending, NOW), Step::PollCharge);
        // An earlier year's renewal doesn't count.
        let last_year = row(
            expires,
            Some(json!({ "renewalFor": "2025-12-20", "renewalStatus": "renewed" })),
        );
        assert_eq!(step_of(&last_year, NOW), Step::Charge);
    }

    #[test]
    fn a_refused_charge_is_tried_daily_up_to_the_limit() {
        let expires = Some(datetime!(2026-12-20 0:00));
        let tried = |attempts: i64, at: &str| {
            row(
                expires,
                Some(json!({
                    "renewalFor": "2026-12-20",
                    "renewalStatus": "refused",
                    "renewalAttempts": attempts,
                    "renewalTriedAt": at,
                })),
            )
        };
        assert_eq!(
            step_of(&tried(1, "2026-12-16T01:00:00.000Z"), NOW),
            Step::Wait
        );
        assert_eq!(
            step_of(&tried(1, "2026-12-15T01:00:00.000Z"), NOW),
            Step::Charge
        );
        assert_eq!(
            step_of(&tried(3, "2026-12-14T01:00:00.000Z"), NOW),
            Step::Done
        );
    }

    #[test]
    fn an_interrupted_charge_is_asked_again_a_day_later() {
        let charging = |at: &str| {
            row(
                Some(datetime!(2026-12-20 0:00)),
                Some(json!({
                    "renewalFor": "2026-12-20",
                    "renewalStatus": "charging",
                    "renewalAttempts": 3,
                    "renewalTriedAt": at,
                })),
            )
        };
        assert_eq!(
            step_of(&charging("2026-12-16T03:00:00.000Z"), NOW),
            Step::Wait
        );
        // Past the attempts limit too: it is the same attempt, asked again.
        assert_eq!(
            step_of(&charging("2026-12-15T03:00:00.000Z"), NOW),
            Step::Charge
        );
    }

    #[test]
    fn a_running_registrar_process_is_polled() {
        let mut renewing = row(Some(datetime!(2026-12-20 0:00)), None);
        renewing.registration_status = Some(HostDomainRegistrationStatus::PendingRenewal);
        assert_eq!(step_of(&renewing, NOW), Step::PollRegistrar);
    }

    #[test]
    fn the_result_keeps_its_shape() {
        assert_eq!(AutoRenewResult::default().to_json()["workspacesScanned"], 0);
    }
}
