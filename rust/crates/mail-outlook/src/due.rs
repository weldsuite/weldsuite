//! The catch-up: every connected mailbox is read a few times a day, for a
//! notification that never came, and to renew the subscription in time. The
//! master `workspace_due_index` says which workspaces have one; no other
//! database is opened.

use time::{Duration, OffsetDateTime};
use weldsuite_db::PgPool;
use weldsuite_db::due_index::{SweepResult, mark_due, run_sweep};
use weldsuite_mail_inbound::context::TenantDbs;
use weldsuite_ports::DynEventBus;

use crate::account::connected_mailboxes;
use crate::sync::{SyncRequest, request_sync};

/// The `workspace_due_index` kind.
pub const OUTLOOK_MAIL_KIND: &str = "outlook_mail";

/// Between two catch-ups: where Graph tells of every mailbox's new mail, and
/// where it doesn't for one (this server has no address Graph can reach, or
/// Graph refused the subscription), so that this is how its mail comes in.
const WITH_NOTIFICATIONS: Duration = Duration::hours(6);
const WITHOUT_NOTIFICATIONS: Duration = Duration::minutes(15);

fn interval(notified: bool) -> Duration {
    if notified {
        WITH_NOTIFICATIONS
    } else {
        WITHOUT_NOTIFICATIONS
    }
}

/// The workspace has a connected mailbox from now on. The first catch-up is
/// soon: it finds out whether Graph took the subscription.
pub async fn schedule(master: &PgPool, workspace_id: &str) {
    let at = OffsetDateTime::now_utc() + WITHOUT_NOTIFICATIONS;
    mark_due(master, OUTLOOK_MAIL_KIND, workspace_id, at).await;
}

/// One tick: asks for a read of each mailbox of the due workspaces. A
/// workspace without one leaves the index.
pub async fn run(
    master: &PgPool,
    tenants: &dyn TenantDbs,
    bus: &dyn DynEventBus,
    subject: &str,
    now: OffsetDateTime,
) -> SweepResult {
    run_sweep(
        master,
        OUTLOOK_MAIL_KIND,
        now,
        200,
        Some(Duration::minutes(30)),
        |workspace_id: String, _| async move {
            let db = tenants
                .tenant_db(&workspace_id)
                .await
                .map_err(|error| error.to_string())?;
            let mailboxes = connected_mailboxes(&db, now)
                .await
                .map_err(|e| e.to_string())?;
            let notified = mailboxes.iter().all(|(_, notified)| *notified);
            let next = (!mailboxes.is_empty()).then(|| now + interval(notified));
            for (account_id, _) in mailboxes {
                let request = SyncRequest {
                    workspace_id: workspace_id.clone(),
                    account_id,
                };
                request_sync(bus, subject, request)
                    .await
                    .map_err(|error| error.to_string())?;
            }
            Ok::<_, String>(next)
        },
    )
    .await
}
