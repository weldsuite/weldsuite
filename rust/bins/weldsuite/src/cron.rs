//! `weldsuite cron <job>`: one scheduled job, run once, then exit. The Helm
//! chart runs each as a Kubernetes `CronJob` (the workers' Cron Triggers):
//!
//! - `sign-lifecycle` (every 15 minutes): WeldSign's automatic reminders
//!   and expiry (`apps/workers/sign-api/src/cron/lifecycle-sweep.ts`).
//! - `mail-outbound-ledgers` (every 5 minutes): the outbound guard's ledger
//!   alarm (risk score, automatic actions, the platform budget, pruning),
//!   which the `OutboundLedger` Durable Objects ran on their own alarms.
//! - `calendar-replan` (daily, 04:00 UTC): WeldCalendar re-plans
//!   auto-scheduled task events whose start slipped into the past
//!   (`apps/workers/calendar-api/src/cron/calendar-replan.ts`).
//! - `workflow-schedules` (every minute): WeldConnect's scheduled workflow
//!   runs (`apps/workers/workflow-worker/src/cron/schedule-sweep.ts`), started
//!   on Restate (`RESTATE_INGRESS_URL`), where `serve` runs them.
//! - `books-sweep` (daily, 03:00 UTC): WeldBooks' overdue invoices, due
//!   recurring invoices, the day's ECB rates, the US tax reminders and the
//!   fixed assets' depreciation due, in every workspace that used books
//!   (`apps/workers/books-api/src/cron/books-sweep.ts`).
//! - `digipoort-status` (every 5 minutes): the statuses of WeldBooks'
//!   Digipoort deliveries still open (BTW-aangifte, Opgaaf ICP, `KvK`
//!   jaarrekening), for the workspaces the `digipoort_status` due index lists
//!   (marked when a filing is delivered), each on its own backing-off
//!   schedule until the receiving party accepts or rejects it
//!   (`weldsuite_books_tax::poll_open_filings`,
//!   `weldsuite_books_reports::poll_open_annual_reports`). Nothing without a
//!   Digipoort connection (`DIGIPOORT_*`).
//! - `flow-approval-due` (daily, 03:30 UTC): WeldFlow's approval reminders a day before
//!   a review is due and overdue notices to the requester
//!   (`apps/workers/flow-api/src/cron/approval-reminders.ts`).
//! - `flow-file-purge` (daily, 03:30 UTC): WeldFlow's purge of files deleted
//!   more than 30 days ago (`apps/workers/flow-api/src/cron/purge-deleted-files.ts`).
//! - `drive-trash-purge` (daily, 03:40 UTC): `WeldDrive` files and folders
//!   that have been in the trash for more than 30 days, however they got
//!   there, for the workspaces the `drive_trash_purge` due index lists
//!   (`weldsuite_core_domain::drive_trash`).
//! - `mail-trash-purge` (daily, 03:50 UTC): `WeldMail`'s messages that have
//!   been in Trash or Spam, or deleted, for more than 30 days, with their
//!   attachments and raw copies, for the workspaces the `mail_purge` due
//!   index lists (`weldsuite_mail_domain::purge`). A mailbox can keep its
//!   Trash and Spam. Nothing without `S3_BUCKET_MAIL`.
//! - `crm-signals-sweep` (daily, 03:55 UTC): signals in the `WeldCRM` Inbox
//!   that nobody handled in time expire, and handled ones go after 90 days,
//!   for the workspaces the `crm_signals` due index lists. First it runs the
//!   rules workspaces wrote for the Inbox (`crm_inbox_rules`, ADR CRM-012).
//! - `mail-follow-ups` (every minute): `WeldMail`'s "remind me if nobody
//!   replies" reminders that came due, for the workspaces the
//!   `mail_follow_up` due index lists (`weldsuite_mail::cron::follow_ups`).
//! - `outlook-mail` (every 5 minutes): asks for a read of the mailboxes
//!   connected at Outlook, for the workspaces the `outlook_mail` due index
//!   lists (`weldsuite_mail_outlook::due`). Nothing without the Microsoft
//!   app and `NATS_URL`.
//! - `pass-leak-check` (daily, 04:25 UTC): `WeldPass`'s weekly check for
//!   leaked passwords, for the workspaces the `pass_leak_check` due index
//!   lists (`weldsuite_pass::breach_sweep`).
//! - `social-publish` (every minute): `WeldSocial`'s posts whose time has
//!   come, sent to the networks they are planned for, for the workspaces the
//!   `social_publish` due index lists (`weldsuite_social::run_publish`).
//!   Nothing without an app at a network (`SOCIAL_*`).
//! - `forms-reminders` and `forms-digest` (every 15 minutes): WeldForms'
//!   automatic invitation reminders and the daily response digest, for the
//!   workspaces the `forms_reminders` / `forms_digest` due index lists
//!   (`apps/workers/forms-api/src/cron/sweeps.ts`). Nothing while forms is
//!   not served.
//! - `merge-digest-sweep` (hourly, at :00): WeldMerge's daily WeldChat
//!   digests, for the workspaces the `merge_digest` due index lists (each
//!   subscription posts at its own `digest_hour`;
//!   `apps/workers/merge-api/src/cron/digest-sweep.ts`). Nothing while merge is
//!   not served.
//! - `merge-security-sweep` (hourly, at :20): WeldMerge security scanning's
//!   daily rematch of stored SBOMs against a newer `merge-vulndb` snapshot and
//!   the rescan after a scanner image change, for the workspaces the
//!   `merge_security` due index lists (no tenant is opened on a timer). Nothing
//!   while merge is not served or scanning is not configured.
//! - `flow-benefit-measure` (daily, 03:30 UTC): WeldFlow's monthly measuring of
//!   benefits from the metric catalogue, in the workspaces the due index lists
//!   (kind `benefit_measure`, `apps/workers/flow-api/src/cron/benefit-measure.ts`).
//! - `flow-status-reports` (daily, 03:30 UTC): WeldFlow drafts the status reports whose
//!   cadence has come due, in the workspaces the `status_report_due` due index lists
//!   (`apps/workers/flow-api/src/cron/status-report-sweep.ts`).
//! - `flow-digest-sweep` (hourly, at :00): WeldFlow's daily task digest, emailed
//!   to each member at the workspace's send hour in its time zone, for the
//!   workspaces the master `digest_schedules` table and the `flow_digest` due
//!   index say are owed (`apps/workers/flow-api/src/cron/digest-sweep.ts`).
//!   Skipped without `SMTP_URL`.
//! - `flow-finance-snapshot` (daily, 03:45 UTC): WeldFlow's weekly project finance
//!   snapshot, for the workspaces the `finance_snapshot` due index lists
//!   (`apps/workers/flow-api/src/cron/finance-snapshot.ts`).
//! - `domain-auto-renew` (daily, 04:00 UTC): WeldHost's auto-renew sweep
//!   over the due index (kind `domain_renew`, ADR HOST-009): each domain's
//!   renewal is charged on the workspace's Mollie mandate from two weeks
//!   before it expires, and renewed at Realtime Register once paid; the
//!   admins are warned when it can't be. Nothing without plan billing.
//! - `desk-sla-sweep` (every minute): WeldDesk's SLA warnings and breaches
//!   on inbox conversations, for the workspaces the due index lists
//!   (`apps/workers/desk-api/src/cron/sla-sweep.ts`).
//! - `desk-report-sweep` (every minute): WeldDesk's scheduled report emails
//!   that came due, for the workspaces the due index lists (kind
//!   `desk_report`, `apps/workers/desk-api/src/cron/report-schedule-sweep.ts`).
//!   The mail goes out on the customer mail relay behind the outbound guard,
//!   as WeldCalendar's invitations do.
//! - `asset-import-sweep` (every minute): the asset register's device
//!   imports from Microsoft Intune, one bounded step per tick, for the
//!   workspaces the due index lists (kind `asset_import`,
//!   `apps/workers/desk-api/src/cron/asset-import-sweep.ts`; the import
//!   itself is `weldsuite-core-objects`).
//! - `reach-send-sweep` (every minute): WeldReach's send sweep over the
//!   due index (kind `reach_send`, `apps/workers/reach-api/src/cron/send-sweep.ts`).
//!   With `REACH_SEND_QUEUE=nats` it publishes each due workspace on NATS
//!   for the `reach-send` subscriber of `weldsuite consume`; otherwise it
//!   runs each workspace's send tick itself.
//! - `bound-send-sweep` (every minute): WeldBound's send sweep over the
//!   due index (kind `bound_send`; ADR BOUND-003). It publishes each due
//!   workspace on NATS (`BOUND_SEND_QUEUE=nats`) for the `bound-send`
//!   subscriber of `weldsuite consume`; otherwise it runs each workspace's
//!   send tick itself. A tick submits that workspace's campaigns to the
//!   MTA's `marketing` pool.
//! - `billing-renewals` (hourly, at :05): plan billing on Mollie (ADR BILL-014):
//!   the anchors that came, scheduled changes, past-due reminders and ends,
//!   comps that ran out, and invoices the issuer couldn't take yet
//!   (`weldsuite_core_billing::renewals`). Nothing without
//!   `BILLING_PROVIDER=mollie`.
//! - `phone-number-renewals` (hourly, at :10): the month of every bought phone
//!   number charged from the bought tokens, a number they don't cover paused,
//!   and from three days before the month turns a reminder to the billing
//!   owners of the workspaces that are short (`weldsuite_call::renewals`;
//!   master database only, ADR CALL-012). Reminders need plan billing's
//!   settings.
//! - `reach-reply-sweep` (every five minutes): WeldReach's reading of the
//!   replies in the mailboxes workspaces connected, over IMAP, over the due
//!   index (kind `reach_replies`).
//! - `reach-warmup-sweep` (hourly, at :15): WeldReach's warmup progress
//!   over the due index (kind `reach_warmup`, `cron/warmup-sweep.ts`).
//! - `reach-warmup-dispatch` (every minute), `reach-warmup-plan` (every 30
//!   minutes), `reach-warmup-daily` (02:30 UTC): the WeldReach warmup
//!   network (`apps/workers/reach-warmup-worker`; master database only,
//!   kill switch `weldreach-warmup`). With `REACH_WARMUP_QUEUE=nats` the
//!   dispatch publishes the due messages for the `reach-warmup-send` and
//!   `reach-warmup-engage` subscribers of `weldsuite consume`; otherwise it
//!   sends and engages them itself.
//! - `identity-sync` (every minute): the identity provider's changes into
//!   the master and tenant databases (what Clerk's webhooks do on Global;
//!   `weldsuite_core_onboarding::IdentitySync`): Zitadel's event store by
//!   time, or WeldID's outbox after its own watermark (`run_feed`).
//! - `workspace-deletion` (daily): workspaces past their scheduled deletion
//!   (`workspace-worker/src/services/deletion-sweep.ts`), then the unused
//!   workspaces on the free plan of private people, warned by email and
//!   deleted after a year (`weldsuite_core_onboarding::UnusedFreeSweep`, the
//!   master's due index only). The second is off, and only counts them,
//!   until `UNUSED_FREE_DELETION` is `true`.
//! - `workspace-teardown` (hourly): deleted workspaces whose database
//!   teardown never finished (`services/teardown-sweep.ts`), then the
//!   objects of deleted workspaces in the file buckets, WeldMail's bucket
//!   and WeldPanel's recordings, past the same 48-hour margin
//!   (`weldsuite_core_onboarding::sweep_deleted_workspace_objects`, the
//!   master's due index only; `panel-maintenance` drops their table rows).
//! - `storage-upload-sweep` (daily, 02:15 UTC): the pieces of large uploads
//!   nobody finished within the seven days they can be resumed
//!   (`weldsuite_core_files::sweep_unfinished_uploads`). Lists the file
//!   buckets' unfinished multipart uploads; opens no database.
//! - `storage-notices` (hourly, at :40): tells people at 80% and 95% that
//!   their storage fills up: the members on a plan for private people, whose
//!   new mail is also deferred while it is too full, and the owners and admins
//!   on a plan for work, looked at only while it is filling up
//!   (`weldsuite_core_files::StorageNotices`; the due index, kind
//!   `storage_look`).
//! - `panel-usage` (every 5 minutes): settles what WeldPanel's collector
//!   counted in Valkey into `panel_usage_monthly`, with the overage charged
//!   where plans are billed, the quota state the collector reads and the
//!   plan's replay tier in its project records, as the `PanelUsage` Durable
//!   Objects' alarms do on Global
//!   (`weldsuite_panel::usage_sweep`), and mails the owners the usage
//!   notices that come due. Reads the master database and Valkey, a tenant
//!   database only to mail a notice. Nothing without `VALKEY_URL` or while
//!   panel is not served.
//! - `panel-maintenance` (nightly, 02:45 UTC): the lakehouse's upkeep,
//!   WeldPanel's tables and the app analytics history
//!   (`crate::panel_maintenance`): the erasures in `panel_erasure_ledger`
//!   whose rows panel-writer has committed (requested more than
//!   `PANEL_WRITER_FLUSH_SECONDS` plus ten minutes ago, and before the
//!   oldest row it hasn't committed, read from NATS when `NATS_URL` is set),
//!   the rows of workspaces deleted more than 48 hours ago, retention by
//!   plan (WeldPanel's), compaction, snapshot expiry, the orphan sweep and
//!   the history's size per workspace. Nothing without `S3_BUCKET_PANEL`.
//! - `panel-compact` (every 15 minutes): the lakehouse's daytime upkeep
//!   (`crate::panel_compact`): today's and yesterday's small files
//!   compacted, small manifests merged, snapshots older than an hour
//!   expired; skipped in the nightly run's window. Nothing without
//!   `S3_BUCKET_PANEL`.
//! - `panel-schedule` (every 10 minutes): WeldPanel's alerts, scheduled reports
//!   and raw exports that the master `panel_schedule_registry` lists as due,
//!   and the custom collector domains still pending
//!   (`apps/workers/panel-api/src/scheduled.ts`, `crate::panel_monitor`).
//!   Nothing while panel is not served.
//! - `storefront-hosts` (every 10 minutes): WeldCommerce's custom shop
//!   domains still pending (ownership record, routing, certificate), from the
//!   master `storefront_hosts` alone (`crate::storefront`). Nothing while
//!   custom shop domains are off.
//! - `forms-domains` (every 10 minutes): WeldForms' custom form domains
//!   still pending (ownership record, routing, certificate), from the master
//!   `forms_custom_domains` alone (`crate::forms_domains`). Nothing while
//!   custom form domains are off.
//! - `domain-forwards` (every 10 minutes): WeldHost's forwarded host names
//!   still pending (DNS, certificate), from the master `domain_forwards`
//!   alone (`crate::domain_forwards`). Nothing while domain forwarding is
//!   off.
//! - `certificate-renewals` (daily, 06:30 UTC): warns a workspace's admins
//!   when cert-manager can't renew the certificate of one of its own host
//!   names (forms, shops, WeldPanel collection), from the master tables and
//!   the cluster (`weldsuite_host::run_certificate_watch`). Nothing while
//!   custom domains are off.
//! - `sandbox-cleanup` (every 5 minutes): deletes WeldAgent's sandbox pods
//!   that are done: their agent exited when idle, Kubernetes stopped them at
//!   their lifetime, or they never started (`weldsuite_sandbox::Sandboxes::cleanup`).
//!   Nothing without `SANDBOX_ENABLED`.
//! - `stash-replenishment` (hourly, at :20): WeldStash's nightly planning
//!   runs, for the workspaces the `stash_replenishment` due index lists (each
//!   plans at its own `run_hour_utc`;
//!   `weldsuite_stash::replenishment::run_replenishment_sweep`). The runs go
//!   to Restate when it is configured; otherwise they run in this process,
//!   which waits for them. Nothing while stash is not served.
//! - `stash-parcel-tracking` (every 20 minutes): polls PostNL and DHL Parcel
//!   for the parcels whose next check has come, in the workspaces the
//!   `stash_parcel_tracking` due index lists (ADR STASH-013;
//!   `weldsuite_stash::shipping::run_tracking_sweep`). Nothing while stash is
//!   not served.
//! - `mail-attachment-scan` (every 5 minutes): WeldMail's attachments the
//!   virus scanner couldn't take at delivery, for the workspaces the
//!   `mail_attachment_scan` due index lists
//!   (`weldsuite_mail_inbound::rescan`): cleared ones move from the mail
//!   bucket's quarantine to `STORAGE`, infected ones send their message to
//!   Spam. Nothing without `S3_BUCKET_MAIL`, `S3_BUCKET_PUBLIC` and
//!   `CLAMD_ADDRESS`.
//! - `mail-threat-feeds` (hourly, at :35): downloads the threat feeds in
//!   `MAIL_THREAT_FEEDS` into master `mail_threat_indicators`, for
//!   WeldMail's link checks (`weldsuite_mail_domain::threat_feeds`), and
//!   prunes what no feed lists any more. Master database only.
//!
//! A job takes the same environment as `serve`. It prints what it did as one
//! JSON line and exits 0 even when a workspace failed (the due index retries
//! it), as the Cron Trigger does; it exits non-zero only when it can't start.

use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use weldsuite_db::Workspaces;
use weldsuite_ports::{BoxFuture, FileStores};
use weldsuite_sign::{TenantRef, TenantResolver};

use crate::config::Config;

/// Tenant databases through the app's `Workspaces` (id or Clerk org id).
pub(crate) struct WorkspaceTenants(pub(crate) Arc<Workspaces>);

impl TenantResolver for WorkspaceTenants {
    fn tenant<'a>(&'a self, reference: &'a str) -> BoxFuture<'a, Result<TenantRef, String>> {
        Box::pin(async move {
            let tenant = self
                .0
                .tenant(reference)
                .await
                .map_err(|error| error.to_string())?;
            Ok(TenantRef {
                db: tenant.db,
                workspace_id: tenant.workspace_id,
                clerk_org_id: tenant.clerk_org_id,
            })
        })
    }
}

/// WeldForms opens the workspace behind a public link (and its job's) the same way.
impl weldsuite_forms::TenantResolver for WorkspaceTenants {
    fn tenant<'a>(
        &'a self,
        reference: &'a str,
    ) -> BoxFuture<'a, Result<weldsuite_forms::TenantDb, String>> {
        Box::pin(async move {
            let tenant = self
                .0
                .tenant(reference)
                .await
                .map_err(|error| error.to_string())?;
            Ok(weldsuite_forms::TenantDb {
                db: tenant.db,
                workspace_id: tenant.workspace_id,
                clerk_org_id: tenant.clerk_org_id,
                suspended: tenant.suspended,
            })
        })
    }
}

/// Every job `weldsuite cron` runs: the usage text prints this list, and only
/// these names reach the dispatch in [`main`]. A job with an arm there but no
/// entry here never runs (its `CronJob` only prints the usage), so the tests
/// check this list against the arms' job names and the chart's `cron.jobs`.
const JOBS: &[&str] = &[
    "sign-lifecycle",
    "identity-sync",
    "workspace-deletion",
    "workspace-teardown",
    "mail-outbound-ledgers",
    "calendar-replan",
    "flow-file-purge",
    "crm-signals-sweep",
    "drive-trash-purge",
    "mail-trash-purge",
    "mail-follow-ups",
    "outlook-mail",
    "pass-leak-check",
    "flow-approval-due",
    "flow-benefit-measure",
    "flow-status-reports",
    "flow-digest-sweep",
    "flow-finance-snapshot",
    "books-sweep",
    "books-peppol",
    "digipoort-status",
    "domain-auto-renew",
    "desk-sla-sweep",
    "desk-report-sweep",
    "asset-import-sweep",
    "reach-send-sweep",
    "bound-send-sweep",
    "reach-reply-sweep",
    "reach-warmup-sweep",
    "reach-warmup-dispatch",
    "reach-warmup-plan",
    "reach-warmup-daily",
    "bank-feed-due",
    "crm-due",
    "workflow-polls",
    "workflow-schedules",
    "social-publish",
    "connector-catchup",
    "moneybird-push",
    "merge-digest-sweep",
    "merge-security-sweep",
    "forms-reminders",
    "forms-digest",
    "weldagent-routines",
    "sandbox-cleanup",
    "present-links",
    "billing-renewals",
    "phone-number-renewals",
    "panel-usage",
    "panel-maintenance",
    "panel-compact",
    "panel-schedule",
    "stash-replenishment",
    "stash-parcel-tracking",
    "storefront-hosts",
    "forms-domains",
    "domain-forwards",
    "certificate-renewals",
    "mail-attachment-scan",
    "mail-threat-feeds",
    "storage-upload-sweep",
    "storage-notices",
];

/// `weldsuite cron <job>`.
#[allow(clippy::too_many_lines)] // one arm per job
pub(crate) fn main(job: Option<&str>) -> ExitCode {
    let Some(job) = job.filter(|job| JOBS.contains(job)) else {
        eprintln!("usage: weldsuite cron <job>\njobs: {}", JOBS.join(", "));
        return ExitCode::from(2);
    };
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(78); // EX_CONFIG
        }
    };
    let telemetry = crate::telemetry::init(config.log_format, "info");
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            tracing::error!(%error, "cannot start the async runtime");
            return ExitCode::FAILURE;
        }
    };
    let run = async {
        match job {
            "identity-sync" => identity_sync(config).await,
            "workspace-deletion" => workspace_deletion(config).await,
            "workspace-teardown" => workspace_teardown(config).await,
            "mail-outbound-ledgers" => mail_outbound_ledgers(config).await,
            "calendar-replan" => calendar_replan(config).await,
            "flow-file-purge" => flow_file_purge(config).await,
            "drive-trash-purge" => drive_trash_purge(config).await,
            "mail-trash-purge" => Box::pin(mail_trash_purge(config)).await,
            "crm-signals-sweep" => Box::pin(crm_signals_sweep(config)).await,
            "mail-follow-ups" => Box::pin(mail_follow_ups(config)).await,
            "outlook-mail" => Box::pin(outlook_mail(config)).await,
            "pass-leak-check" => Box::pin(pass_leak_check(config)).await,
            "flow-approval-due" => flow_approval_due(config).await,
            "flow-benefit-measure" => flow_benefit_measure(config).await,
            "flow-status-reports" => flow_status_reports(config).await,
            "flow-digest-sweep" => flow_digest_sweep(config).await,
            "flow-finance-snapshot" => flow_finance_snapshot(config).await,
            "social-publish" => Box::pin(social_publish(config)).await,
            "workflow-schedules" => workflow_schedules(config).await,
            "books-sweep" => Box::pin(books_sweep(config)).await,
            "books-peppol" => Box::pin(books_peppol(config)).await,
            "digipoort-status" => digipoort_status(config).await,
            "domain-auto-renew" => Box::pin(domain_auto_renew(config)).await,
            "desk-sla-sweep" => Box::pin(desk_sla_sweep(config)).await,
            "desk-report-sweep" => Box::pin(desk_report_sweep(config)).await,
            "asset-import-sweep" => Box::pin(asset_import_sweep(config)).await,
            "reach-send-sweep" => reach_send_sweep(config).await,
            "bound-send-sweep" => Box::pin(bound_send_sweep(config)).await,
            "reach-reply-sweep" => reach_replies(config).await,
            "reach-warmup-sweep" => reach_warmup(config, job).await,
            "reach-warmup-dispatch" | "reach-warmup-plan" | "reach-warmup-daily" => {
                reach_warmup_network(config, job).await
            }
            "bank-feed-due" => bank_feed_due(config).await,
            "crm-due" => crm_due(config).await,
            "connector-catchup" | "moneybird-push" => connectors(config, job).await,
            "workflow-polls" => workflow_polls(config).await,
            "merge-digest-sweep" => merge_digest_sweep(config).await,
            "merge-security-sweep" => merge_security_sweep(config).await,
            "forms-reminders" | "forms-digest" => Box::pin(forms_sweep(config, job)).await,
            "weldagent-routines" => Box::pin(weldagent_routines(config)).await,
            "sandbox-cleanup" => sandbox_cleanup(config).await,
            "present-links" => present_links(config).await,
            "billing-renewals" => Box::pin(billing_renewals(config)).await,
            "phone-number-renewals" => Box::pin(phone_number_renewals(config)).await,
            "panel-usage" => Box::pin(panel_usage(config)).await,
            "panel-maintenance" => Box::pin(panel_maintenance(config)).await,
            "panel-compact" => Box::pin(panel_compact(config)).await,
            "panel-schedule" => Box::pin(crate::panel_monitor::panel_schedule(config)).await,
            "stash-replenishment" => stash_replenishment(config).await,
            "stash-parcel-tracking" => Box::pin(stash_parcel_tracking(config)).await,
            "storefront-hosts" => Box::pin(crate::storefront::sweep(config)).await,
            "forms-domains" => Box::pin(crate::forms_domains::sweep(config)).await,
            "domain-forwards" => Box::pin(crate::domain_forwards::sweep(config)).await,
            "certificate-renewals" => Box::pin(certificate_renewals(config)).await,
            "mail-attachment-scan" => mail_attachment_scan(config).await,
            "mail-threat-feeds" => mail_threat_feeds(config).await,
            "sign-lifecycle" => sign_lifecycle(config).await,
            "storage-upload-sweep" => storage_upload_sweep(config).await,
            "storage-notices" => storage_notices(config).await,
            // JOBS names a job no arm runs; the tests catch it first.
            other => Err(format!("cron job {other} has no handler").into()),
        }
    };
    let code = match runtime.block_on(run) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, job, "cron job failed to start");
            ExitCode::FAILURE
        }
    };
    telemetry.shutdown();
    code
}

/// `asset-import-sweep`: one step of the due workspaces' device imports.
async fn asset_import_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_core_objects::ImportTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            Ok(weldsuite_core_objects::ImportTenant {
                db: tenant.db,
                clerk_org_id: tenant.clerk_org_id.unwrap_or(tenant.workspace_id),
            })
        })
    });
    let services = weldsuite_core_objects::AssetImportServices {
        events: infra.events.clone(),
        http: crate::routes::asset_import_http(),
        keyring: crate::routes::field_keyring(),
    };
    let now = time::OffsetDateTime::now_utc();
    let result =
        weldsuite_core_objects::run_asset_import_sweep(&master, &tenants, &services, now).await;
    println!(
        "{}",
        serde_json::json!({ "job": "asset-import-sweep", "result": result.to_json() })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `forms-reminders` / `forms-digest`: one tick of WeldForms' sweep;
/// nothing while forms is not served.
async fn forms_sweep(config: Config, job: &str) -> Result<(), Box<dyn std::error::Error>> {
    if !crate::routes::mounts("forms") {
        println!(
            "{}",
            serde_json::json!({ "job": job, "result": { "skipped": "forms is not served" } })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let state = weldsuite_forms::FormsState {
        events: infra.events.clone(),
        master: Some(master.clone()),
        files: infra
            .files
            .clone()
            .map(|private| weldsuite_ports::FileStores {
                private,
                public: infra.public_files.clone(),
            }),
        cache: infra.cache.clone(),
        jobs: None,
        realtime: infra.realtime.clone(),
        mail: infra.mail.clone(),
        http: None,
        tenants: Some(Arc::new(WorkspaceTenants(Arc::clone(&workspaces)))),
        // Reminders count against the workspace like any invitation.
        outbound: crate::routes::mail_outbound_for(&master, &infra.flags)
            .0
            .clone(),
        env: Arc::new(weldsuite_forms::env_from_process()),
        local_cache: Arc::default(),
        // The sweeps call no model.
        ai: None,
        // The reminders' links use the primary domain; no domain is checked here.
        domains: None,
    };
    let now = time::OffsetDateTime::now_utc();
    let request = http::Extensions::new();
    let result = if job == "forms-digest" {
        weldsuite_forms::run_digest_sweep(&state, &request, now).await
    } else {
        weldsuite_forms::run_reminders_sweep(&state, &request, now).await
    };
    println!("{}", serde_json::json!({ "job": job, "result": result }));
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `panel-usage`: settles WeldPanel's usage the collector counted in Valkey
/// (`weldsuite_panel::usage_sweep`). The workspaces come from the master
/// registry; a tenant database is opened only to mail a notice.
async fn panel_usage(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "panel-usage", "result": { "skipped": why } })
        );
    };
    if !crate::routes::mounts("panel") {
        skipped("panel is not served");
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    // The collector counts in Valkey; without it each server counted in its
    // own memory, which no job can read.
    let Some(cache) = infra.cache.clone() else {
        skipped("VALKEY_URL is not set");
        return Ok(());
    };
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let started = std::time::Instant::now();
    let now = i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)?;
    let settle =
        weldsuite_panel::usage_sweep::MasterSettle(weldsuite_panel::usage_settlement::Settlement {
            master: &master,
            cache: Some(&cache),
            now,
            // Overage is charged where plans are billed (`billing`).
            bill: config.edition.plan_billing,
        });
    let notices = infra
        .mail
        .clone()
        .map(|transport| weldsuite_panel::usage_mail::MailNotices {
            transport,
            tenants: Arc::new(WorkspaceTenants(Arc::clone(&workspaces))),
            platform_url: std::env::var("PLATFORM_URL")
                .ok()
                .filter(|url| !url.is_empty()),
        });
    let counted = weldsuite_panel::usage_sweep::counted_workspaces(&master, now).await?;
    let report = weldsuite_panel::usage_sweep::run(
        &weldsuite_panel::usage_sweep::UsageSweep {
            cache: &cache,
            settle: &settle,
            notices: notices
                .as_ref()
                .map(|n| n as &dyn weldsuite_panel::usage_mail::NoticeSender),
            now,
        },
        &counted,
    )
    .await;
    weldsuite_ports::record_job_run("panel.usage", report.failed == 0, started.elapsed());
    println!(
        "{}",
        serde_json::json!({ "job": "panel-usage", "result": report })
    );
    Ok(())
}

/// `panel-compact`: the daytime upkeep of WeldPanel's tables; nothing
/// without the panel bucket. Reads and writes the tables and their catalog
/// on the master database only.
async fn panel_compact(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(store) = config.infra.panel.clone() else {
        println!(
            "{}",
            serde_json::json!({ "job": "panel-compact", "result": { "skipped": "S3_BUCKET_PANEL is not set" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let lake = store.lakehouse(master)?;
    lake.ensure_tables().await?;
    let started = std::time::Instant::now();
    let report = crate::panel_compact::run(
        &lake,
        time::OffsetDateTime::now_utc(),
        &crate::panel_compact::CompactSettings::default(),
    )
    .await;
    let failed = report["errors"]
        .as_array()
        .is_some_and(|errors| !errors.is_empty());
    weldsuite_ports::record_job_run("panel.compact", !failed, started.elapsed());
    let requests = lake.catalog().store_requests();
    println!(
        "{}",
        serde_json::json!({
            "job": "panel-compact",
            "result": report,
            "storeRequests": {
                "get": requests.get,
                "head": requests.head,
                "put": requests.put,
                "delete": requests.delete,
            },
        })
    );
    Ok(())
}

/// `panel-maintenance`: one night's upkeep of WeldPanel's tables; nothing
/// without the panel bucket. Reads the master database, and NATS (when
/// configured) for how far panel-writer is behind before an erasure.
async fn panel_maintenance(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(store) = config.infra.panel.clone() else {
        println!(
            "{}",
            serde_json::json!({ "job": "panel-maintenance", "result": { "skipped": "S3_BUCKET_PANEL is not set" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let lake = store.lakehouse(master.clone())?;
    lake.ensure_tables().await?;
    // The replays bucket inside the panel bucket, for Global's lifecycle rules.
    let replays = weldsuite_panel::PanelBucketReplays::new(
        Arc::new(store.file_store()?) as Arc<dyn weldsuite_ports::DynFileStore>
    );
    let lister = crate::panel_maintenance::S3Lister::new(store)?;
    // The erased ids a rewrite covered leave their project's list: the
    // tenant databases of the workspaces with erasures applied, only.
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let connection = match &config.infra.valkey_url {
        Some(url) => Some(weldsuite_adapters_oss::connect_valkey(url).await?),
        None => None,
    };
    let valkey = connection.map(|connection| {
        crate::panel_project::PanelValkey::new(connection, config.infra.valkey_cache_prefix.clone())
    });
    let projects = crate::panel_project::TenantProjectState {
        pools: Arc::new(crate::panel_project::WorkspaceTenantPools(workspaces)),
        rows: crate::panel_project::rows::RowSink::new(None),
        valkey,
        clock: crate::panel_project::system_clock(),
    };
    // How far panel-writer is behind its feeds, for the erasure's cutoff:
    // NATS as `consume` reaches it. Without NATS nothing writes the tables.
    let lag = config
        .infra
        .nats_url
        .as_ref()
        .map(|url| crate::panel_maintenance::NatsWriterLag {
            nats: weldsuite_adapters_oss::NatsOptions {
                url: url.clone(),
                user: config.infra.nats_user.clone(),
                token: config.infra.nats_token.clone(),
                name: Some("weldsuite-cron".to_owned()),
            },
            streams: crate::panel_store::PanelStreams {
                events: config.infra.nats_panel_stream.clone(),
                events_subject: config.infra.nats_panel_subject.clone(),
                state: config.infra.nats_panel_state_stream.clone(),
                max_age: std::time::Duration::ZERO,
            },
        });
    let settings = crate::panel_maintenance::MaintenanceSettings {
        writer_flush_after: crate::consume::lake_writer::flush_after_from(&|name| {
            std::env::var(name).ok()
        }),
        ..crate::panel_maintenance::MaintenanceSettings::default()
    };
    let started = std::time::Instant::now();
    let report = crate::panel_maintenance::run(
        &master,
        &lake,
        &lister,
        time::OffsetDateTime::now_utc(),
        &settings,
        crate::panel_maintenance::NightPorts {
            projects: Some(&projects),
            replays: Some(&replays),
            lag: lag
                .as_ref()
                .map(|lag| lag as &dyn crate::panel_maintenance::WriterLag),
        },
    )
    .await;
    let failed = report["errors"]
        .as_array()
        .is_some_and(|errors| !errors.is_empty());
    weldsuite_ports::record_job_run("panel.maintenance", !failed, started.elapsed());
    println!(
        "{}",
        serde_json::json!({ "job": "panel-maintenance", "result": report })
    );
    Ok(())
}

/// `billing-renewals`: one run of plan billing's scheduler (ADR BILL-014),
/// on the same ports as `serve`, and the statements of the partners' months
/// that are over (ADR BILL-023): Mollie over the shared client, WeldBooks in
/// the issuer workspace, the identity provider for seat caps, the files
/// bucket for invoice documents and system mail for the billing owners.
async fn billing_renewals(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let settings =
        weldsuite_core_billing::BillingSettings::from_lookup(&|name| std::env::var(name).ok())?;
    let Some(settings) = settings else {
        println!(
            "{}",
            serde_json::json!({ "job": "billing-renewals", "result": { "skipped": "BILLING_PROVIDER is not mollie" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let state = crate::billing::build(
        master,
        workspaces,
        settings,
        infra.identity.clone(),
        infra.files.clone(),
        infra.mail.clone(),
    );
    let report =
        weldsuite_core_billing::renewals::run_renewals(&state, time::OffsetDateTime::now_utc())
            .await;
    println!(
        "{}",
        serde_json::json!({ "job": "billing-renewals", "result": report.to_json() })
    );
    // After the renewals: the charges they settled count in the month.
    match weldsuite_core_onboarding::close_months(&state.master, time::OffsetDateTime::now_utc())
        .await
    {
        Ok(report) => println!(
            "{}",
            serde_json::json!({ "job": "billing-renewals", "partnerMonths": report })
        ),
        Err(error) => tracing::error!(%error, "partner: months not closed"),
    }
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// `phone-number-renewals`: the month of every bought phone number the plan's
/// charge doesn't pay (ADR CALL-014; `billing-renewals` bills those) from the
/// bought tokens (`weldsuite_call::renewals`), and, in the last days of a
/// month, the billing owners of the workspaces whose tokens won't cover the
/// next one. Master database only; reminders need plan billing's mailer.
async fn phone_number_renewals(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let now = weldsuite_db::utc_now();
    let settings =
        weldsuite_core_billing::BillingSettings::from_lookup(&|name| std::env::var(name).ok())?;
    let (plans, billed) = (master.clone(), settings.is_some());
    let plan_pays = move |reference: String| -> weldsuite_ports::BoxFuture<'static, _> {
        let plans = plans.clone();
        Box::pin(async move {
            if !billed {
                return Ok(false);
            }
            weldsuite_core_billing::plan_pays_numbers(&plans, &reference, now.assume_utc())
                .await
                .map_err(|error| error.to_string())
        })
    };
    let report = weldsuite_call::renewals::charge_due(&master, now, &plan_pays).await?;
    let reminders = weldsuite_call::renewals::reminders_due(&master, now, &plan_pays).await?;
    let mut reminded = 0_u32;
    if let (Some(settings), false) = (settings, reminders.is_empty()) {
        let workspaces = Arc::new(Workspaces::new(
            master.clone(),
            config.keyring.clone(),
            config.workspaces.clone(),
        ));
        let tracker = weldsuite_events::TaskTracker::new();
        let infra =
            crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
        let state = crate::billing::build(
            master.clone(),
            workspaces,
            settings,
            infra.identity.clone(),
            infra.files.clone(),
            infra.mail.clone(),
        );
        for reminder in &reminders {
            let sent = weldsuite_core_billing::send_numbers_renewal(
                &state,
                &reminder.workspace_id,
                reminder.tokens,
                reminder.renews_at.assume_utc(),
            )
            .await;
            match sent {
                Ok(true) => {
                    reminded += 1;
                    if let Err(error) =
                        weldsuite_call::renewals::mark_reminded(&master, reminder, now).await
                    {
                        tracing::error!(%error, "phone-number-renewals: recording a reminder failed");
                    }
                }
                Ok(false) => {}
                Err(error) => tracing::error!(
                    ?error,
                    workspace = %reminder.workspace_id,
                    "phone-number-renewals: reminder not sent"
                ),
            }
        }
        tracker.close();
        if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
            .await
            .is_err()
        {
            tracing::warn!("stopped with work still in flight");
        }
    }
    println!(
        "{}",
        serde_json::json!({
            "job": "phone-number-renewals",
            "result": { "numbers": report.to_json(), "reminded": reminded }
        })
    );
    Ok(())
}

/// WeldMerge's state for a cron job: the master database, the event
/// publisher and what the job needs. `with_security` adds the scanning
/// services (the digest has none) and registers `merge.scan` and
/// `merge.rematch` in this process's job registry, which runs them when
/// Restate is not configured.
async fn merge_cron_state(
    config: &Config,
    with_security: bool,
) -> Result<
    (
        weldsuite_merge::MergeState,
        weldsuite_db::PgPool,
        weldsuite_events::TaskTracker,
    ),
    Box<dyn std::error::Error>,
> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_merge::TenantResolver = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())
        })
    });
    let security = if with_security {
        crate::merge_security::build(
            &config.merge_security,
            Arc::clone(&infra.jobs),
            infra.files.clone(),
            Arc::clone(&infra.flags),
        )?
    } else {
        None
    };
    let state = weldsuite_merge::MergeState {
        events: infra.events.clone(),
        env: Arc::new(weldsuite_merge::env_from_process()),
        http: crate::routes::merge_http(),
        tenants: Some(tenants),
        master: Some(master.clone()),
        cache: infra.cache.clone(),
        realtime: infra.realtime.clone(),
        // Push for the WeldChat posts' mentions.
        push_http: crate::routes::shared_outbound(),
        // The cron jobs send no mail.
        mail: weldsuite_mail_domain::outbound::OutboundBindings::default(),
        // Nor write release notes.
        ai: None,
        security,
    };
    if with_security {
        weldsuite_merge::security::register_jobs(&infra.job_registry, &state);
    }
    Ok((state, master, tracker))
}

/// `merge-security-sweep`: WeldMerge security scanning's rematches and
/// rescans of the workspaces the `merge_security` due index lists
/// (`run_security_sweep`: it starts the jobs, and a tenant opens only when it
/// is due). Nothing while merge is not served or scanning is not configured.
async fn merge_security_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "merge-security-sweep", "result": { "skipped": why } })
        );
    };
    if !crate::routes::mounts("merge") {
        skipped("merge is not served");
        return Ok(());
    }
    if config.merge_security.scanner.is_none() && config.merge_security.vulndb_url.is_none() {
        skipped("security scanning is not configured");
        return Ok(());
    }
    let (state, master, tracker) = merge_cron_state(&config, true).await?;
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_merge::security::run_security_sweep(&state, &master, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "merge-security-sweep",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
            },
        })
    );
    // Entity events go out in the background, and in-process jobs (without
    // Restate) run as tasks of this process: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_mins(20), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// `merge-digest-sweep`: WeldMerge's daily WeldChat digests of the due
/// workspaces (`runDigestSweep`); nothing while merge is not served.
async fn merge_digest_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    if !crate::routes::mounts("merge") {
        println!(
            "{}",
            serde_json::json!({ "job": "merge-digest-sweep", "result": { "skipped": "merge is not served" } })
        );
        return Ok(());
    }
    let (state, master, tracker) = merge_cron_state(&config, false).await?;
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_merge::run_digest_sweep(&state, &master, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "merge-digest-sweep",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
            },
        })
    );
    // Entity events and realtime pings go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `weldsuite cron weldagent-routines` (hourly, at :00): WeldAgent's due cron
/// routines (`apps/workers/agent-api/src/cron/weldagent-routines.ts`), in the
/// workspaces the `weldagent_routine` due index lists. Nothing without AI
/// (ADR AI-011 kept it out; it runs only when the install has a provider) or
/// while the agent module is not served.
async fn weldagent_routines(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "weldagent-routines", "result": { "skipped": why } })
        );
    };
    if !crate::routes::mounts("agent") {
        skipped("agent is not served");
        return Ok(());
    }
    let Some(ai) = crate::ai::build(&config.ai, None)? else {
        skipped("AI is not configured");
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tenants = weldsuite_subscribers::WorkspaceTenants::new(workspaces);
    // With Restate the routines run as `weldagent.job`s in `serve`, which has
    // the spreadsheet, board and WeldMerge tools. Without it the run is
    // inline here, with every tool but those (the in-process jobs adapter
    // would only run the job in this process anyway).
    let launcher = if let Some(ingress) = config.infra.jobs.restate_ingress_url.as_ref() {
        weldsuite_agent::launch::RunLauncher::jobs(Arc::new(
            weldsuite_adapters_oss::RestateJobs::new(ingress, reqwest::Client::new()),
        ))
    } else {
        let sandboxes = crate::sandbox::build(config.sandbox.as_ref())?;
        weldsuite_agent::launch::RunLauncher::inline(
            Some(ai),
            weldsuite_agent::run::RunEnv {
                master: Some(master.clone()),
                sandbox: sandboxes.is_some(),
                sandboxes,
                // Push for what the tools notify.
                push_http: crate::routes::shared_outbound(),
                ..weldsuite_agent::run::RunEnv::default()
            },
        )
    };
    let result = weldsuite_agent::routines::run_routine_sweep(
        &master,
        &tenants,
        &launcher,
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "weldagent-routines",
            "result": { "due": result.due, "processed": result.processed, "failed": result.failed },
        })
    );
    Ok(())
}

/// `weldsuite cron storage-upload-sweep`: deletes the pieces of `WeldDrive`
/// uploads nobody finished. Asks only the file buckets.
async fn storage_upload_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let (Some(private), public) = crate::infra::file_stores(&config.infra).await? else {
        println!(
            "{}",
            serde_json::json!({ "job": "storage-upload-sweep", "result": { "skipped": "no file storage" } })
        );
        return Ok(());
    };
    let files = weldsuite_ports::FileStores { private, public };
    let sweep = weldsuite_core_files::sweep_unfinished_uploads(&files).await?;
    println!(
        "{}",
        serde_json::json!({
            "job": "storage-upload-sweep",
            "result": { "dropped": sweep.dropped, "kept": sweep.kept, "failed": sweep.failed },
        })
    );
    if sweep.failed > 0 {
        return Err(format!("{} unfinished uploads could not be deleted", sweep.failed).into());
    }
    Ok(())
}

/// `weldsuite cron storage-notices`: tells people that their workspace's
/// storage fills up.
async fn storage_notices(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let report = weldsuite_core_files::StorageNotices {
        master,
        tenants: Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                workspaces
                    .tenant(&reference)
                    .await
                    .map(|tenant| tenant.db)
                    .map_err(|error| error.to_string())
            })
        }),
        notifier: weldsuite_notifications::Notifier {
            realtime: infra.realtime.clone(),
            ..weldsuite_notifications::Notifier::default()
        },
        mail: infra.mail.clone(),
        app_url: config.public_app_url.clone(),
    }
    .run(time::OffsetDateTime::now_utc())
    .await?;
    println!(
        "{}",
        serde_json::json!({ "job": "storage-notices", "result": report })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// WeldSlides: deletes the expired and revoked join codes and publication links
/// of the master registry. Master only, so no tenant database is opened.
async fn present_links(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let deleted = weldsuite_slides::cleanup_links(&master).await?;
    println!(
        "{}",
        serde_json::json!({ "job": "present-links", "result": { "deleted": deleted } })
    );
    Ok(())
}

/// `weldsuite cron sandbox-cleanup`: deletes WeldAgent's sandbox pods that
/// are done (their agent exited when idle, Kubernetes stopped them at their
/// lifetime, or they never started), and the same for WeldMerge's scanner
/// pods (`MERGE_SCANNER_IMAGE`). Nothing without either.
async fn sandbox_cleanup(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let sandboxes = crate::sandbox::build(config.sandbox.as_ref())?;
    let scanners = config
        .merge_security
        .scanner
        .as_ref()
        .map(crate::merge_security::scanner_pods)
        .transpose()?;
    if sandboxes.is_none() && scanners.is_none() {
        println!(
            "{}",
            serde_json::json!({ "job": "sandbox-cleanup", "result": { "skipped": "no sandbox" } })
        );
        return Ok(());
    }
    let now = time::OffsetDateTime::now_utc();
    let mut result = serde_json::Map::new();
    let mut failed = None;
    if let Some(sandboxes) = &sandboxes {
        match sandboxes.cleanup(now).await {
            Ok(report) => {
                result.insert("sandboxes".to_owned(), report.to_json());
            }
            Err(error) => failed = Some(error),
        }
    }
    if let Some(scanners) = &scanners {
        match scanners.cleanup(now).await {
            Ok(report) => {
                result.insert("scanners".to_owned(), report.to_json());
            }
            Err(error) => failed = Some(error),
        }
    }
    // A sandbox alone keeps its old report shape: flat.
    let result = match (sandboxes.is_some(), scanners.is_some()) {
        (true, false) => result.remove("sandboxes").unwrap_or_default(),
        _ => serde_json::Value::Object(result),
    };
    println!(
        "{}",
        serde_json::json!({ "job": "sandbox-cleanup", "result": result })
    );
    failed.map_or(Ok(()), |error| Err(error.into()))
}

/// `weldsuite cron stash-replenishment`: start the planning run of each
/// workspace the `stash_replenishment` due index lists, with replenishment
/// on (`run_replenishment_sweep`). With Restate the runs are jobs in
/// `serve`; without it they run here, and the job waits for them.
/// `mail-attachment-scan`: one tick of `weldsuite_mail_inbound::rescan`.
async fn mail_attachment_scan(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "mail-attachment-scan", "result": { "skipped": why } })
        );
        Ok(())
    };
    let mut problems = Vec::new();
    let inbound = crate::consume::MailInboundConfig::from_lookup(
        &|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()),
        &mut problems,
    );
    if !problems.is_empty() {
        return Err(problems.join("; ").into());
    }
    let Some(inbound) = inbound else {
        return skipped("S3_BUCKET_MAIL is not set");
    };
    let Some(clamd) = &inbound.clamd else {
        return skipped("CLAMD_ADDRESS is not set");
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?;
    let Some(storage) = inbound.file_store(&client)? else {
        return skipped("S3_BUCKET_PUBLIC is not set");
    };
    let ctx = weldsuite_mail_inbound::rescan::RescanContext {
        master,
        tenants: Arc::new(weldsuite_mail_inbound::WorkspaceDbs(workspaces)),
        scanner: clamd.scanner(),
        mail_storage: Arc::new(weldsuite_adapters_oss::S3FileStore::new(
            &inbound.mail,
            client.clone(),
        )?),
        storage,
        public_url: inbound.public_url.clone(),
    };
    let started = std::time::Instant::now();
    let report =
        weldsuite_mail_inbound::rescan::rescan_due(&ctx, time::OffsetDateTime::now_utc()).await?;
    weldsuite_ports::record_job_run(
        "mail.attachment_scan",
        !report.scanner_unavailable,
        started.elapsed(),
    );
    println!(
        "{}",
        serde_json::json!({ "job": "mail-attachment-scan", "result": {
            "workspaces": report.workspaces,
            "clean": report.clean,
            "infected": report.infected,
            "unscannable": report.unscannable,
            "missing": report.missing,
            "scannerUnavailable": report.scanner_unavailable,
        } })
    );
    Ok(())
}

/// `mail-threat-feeds`: one sync of `weldsuite_mail_domain::threat_feeds`.
async fn mail_threat_feeds(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let feeds = weldsuite_mail_domain::threat_feeds::parse_feeds(
        &std::env::var("MAIL_THREAT_FEEDS").unwrap_or_default(),
    )?;
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let http = weldsuite_ports::OutboundHttp(Arc::new(
        weldsuite_adapters_oss::ReqwestOutbound::new(Duration::from_secs(120))?,
    ));
    let started = std::time::Instant::now();
    let report = weldsuite_mail_domain::threat_feeds::sync_feeds(
        &master,
        &http,
        &feeds,
        time::OffsetDateTime::now_utc(),
    )
    .await?;
    weldsuite_ports::record_job_run(
        "mail.threat_feeds",
        report.failed.is_empty(),
        started.elapsed(),
    );
    println!(
        "{}",
        serde_json::json!({ "job": "mail-threat-feeds", "result": {
            "synced": report.synced.iter().map(|(name, n)| serde_json::json!({ "feed": name, "entries": n })).collect::<Vec<_>>(),
            "failed": report.failed.iter().map(|(name, e)| serde_json::json!({ "feed": name, "error": e })).collect::<Vec<_>>(),
            "pruned": report.pruned,
        } })
    );
    Ok(())
}

async fn stash_replenishment(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    if !crate::routes::mounts("stash") {
        println!(
            "{}",
            serde_json::json!({ "job": "stash-replenishment", "result": { "skipped": "stash is not served" } })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let job_tenants = Arc::clone(&workspaces);
    infra
        .job_registry
        .register(weldsuite_stash::replenishment::ReplenishmentRunJob {
            tenants: Arc::new(move |reference: String| {
                let workspaces = Arc::clone(&job_tenants);
                Box::pin(async move {
                    workspaces
                        .tenant(&reference)
                        .await
                        .map(|tenant| tenant.db)
                        .map_err(|error| error.to_string())
                })
            }),
            events: infra.events.clone(),
            notifier: weldsuite_notifications::Notifier {
                realtime: infra.realtime.clone(),
                ..weldsuite_notifications::Notifier::default()
            },
        });
    let tenants: weldsuite_stash::replenishment::SweepTenants =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                Ok((tenant.db, tenant.clerk_org_id))
            })
        });
    let result = weldsuite_stash::replenishment::run_replenishment_sweep(
        &master,
        &tenants,
        &infra.jobs,
        &infra.events,
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "stash-replenishment",
            "result": { "due": result.due, "processed": result.processed, "failed": result.failed },
        })
    );
    // In-process runs and their events: let them finish, inside the chart's
    // 50-minute deadline.
    tracker.close();
    if tokio::time::timeout(Duration::from_mins(45), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with planning runs still in flight");
    }
    Ok(())
}

/// `weldsuite cron stash-parcel-tracking`: one tick of WeldStash's parcel
/// tracking sweep (ADR STASH-013), for the workspaces the
/// `stash_parcel_tracking` due index lists. Events go out through the
/// infra's publisher; the tick waits for them before it exits.
async fn stash_parcel_tracking(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    if !crate::routes::mounts("stash") {
        println!(
            "{}",
            serde_json::json!({ "job": "stash-parcel-tracking", "result": { "skipped": "stash is not served" } })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(Duration::from_secs(20))
        .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))?;
    let sweep = weldsuite_stash::shipping::TrackingSweep {
        master: master.clone(),
        tenants: Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                Ok((tenant.db, tenant.clerk_org_id))
            })
        }),
        http,
        events: infra.events.clone(),
        env: Arc::new(|name: &str| std::env::var(name).ok()),
    };
    let started = std::time::Instant::now();
    let result =
        weldsuite_stash::shipping::run_tracking_sweep(&sweep, time::OffsetDateTime::now_utc())
            .await;
    weldsuite_ports::record_job_run(
        "stash.parcel_tracking",
        result.failed == 0,
        started.elapsed(),
    );
    println!(
        "{}",
        serde_json::json!({
            "job": "stash-parcel-tracking",
            "result": { "due": result.due, "processed": result.processed, "failed": result.failed },
        })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_mins(5), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with parcel events still in flight");
    }
    Ok(())
}

/// `weldsuite cron certificate-renewals`: warns the admins of the workspaces
/// whose own host names' certificates cert-manager can't renew. A tenant
/// database is opened only to write its warning.
async fn certificate_renewals(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let started = std::time::Instant::now();
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "certificate-renewals", "result": { "skipped": why } })
        );
    };
    if !crate::routes::mounts("host") {
        skipped("host is not served");
        return Ok(());
    }
    let Some(certificates) = crate::routes::host::certificates() else {
        skipped("custom domains are off");
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_host::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| (tenant.db, tenant.workspace_id))
                .map_err(|error| error.to_string())
        })
    });
    let state = weldsuite_host::HostState {
        events: infra.events.clone(),
        cache: None,
        master: Some(master.clone()),
        http: None,
        tenants: Some(tenants),
        billing: None,
        notifier: weldsuite_notifications::Notifier {
            realtime: infra.realtime.clone(),
            ..weldsuite_notifications::Notifier::default()
        },
        // Only reads the certificates.
        forwarding: None,
        certificates: Some(certificates),
    };
    let result =
        weldsuite_host::run_certificate_watch(&state, time::OffsetDateTime::now_utc()).await;
    weldsuite_ports::record_job_run(
        "host.certificates",
        result.as_ref().is_ok_and(|result| result.errors == 0),
        started.elapsed(),
    );
    let result = result?;
    println!(
        "{}",
        serde_json::json!({ "job": "certificate-renewals", "result": result.to_json() })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// `weldsuite cron domain-auto-renew`: WeldHost's auto-renew sweep (ADR
/// HOST-009) for the workspaces the `domain_renew` due index lists: each
/// domain's renewal charged on the workspace's Mollie mandate before it
/// expires, and renewed at Realtime Register once paid. Nothing without
/// plan billing.
async fn domain_auto_renew(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let skipped = |why: &str| {
        println!(
            "{}",
            serde_json::json!({ "job": "domain-auto-renew", "result": { "skipped": why } })
        );
    };
    if !crate::routes::mounts("host") {
        skipped("host is not served");
        return Ok(());
    }
    let Some(settings) =
        weldsuite_core_billing::BillingSettings::from_lookup(&|name| std::env::var(name).ok())?
    else {
        skipped("plan billing is off");
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let billing = crate::billing::build(
        master.clone(),
        Arc::clone(&workspaces),
        settings,
        infra.identity.clone(),
        infra.files.clone(),
        infra.mail.clone(),
    );
    let tenants: weldsuite_host::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| (tenant.db, tenant.workspace_id))
                .map_err(|error| error.to_string())
        })
    });
    let state = weldsuite_host::HostState {
        events: infra.events.clone(),
        cache: infra.cache.clone(),
        master: Some(master.clone()),
        http: crate::routes::host::host_http(),
        tenants: Some(tenants),
        billing: Some(crate::billing::domain_billing(billing)),
        notifier: weldsuite_notifications::Notifier {
            realtime: infra.realtime.clone(),
            ..weldsuite_notifications::Notifier::default()
        },
        // Renewing a domain never touches its forwards.
        forwarding: None,
        certificates: None,
    };
    let result =
        weldsuite_host::run_domain_auto_renew(&state, time::OffsetDateTime::now_utc()).await;
    println!(
        "{}",
        serde_json::json!({ "job": "domain-auto-renew", "result": result.to_json() })
    );
    // The domains' events: let them go out before the job exits.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// `weldsuite cron mail-outbound-ledgers`: every active ledger's alarm, on
/// the same Valkey ledgers (`VALKEY_URL`, `VALKEY_LEDGER_PREFIX`) and quota
/// (`MAIL_DAILY_QUOTA`) as `serve`.
async fn mail_outbound_ledgers(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    use weldsuite_mail_domain::outbound::{LedgerDeps, StoreLedger, clock};
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let read = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let Some(url) = read("VALKEY_URL") else {
        // In-process ledgers die with `serve`: nothing to sweep from here.
        println!(
            "{}",
            serde_json::json!({ "job": "mail-outbound-ledgers", "skipped": "VALKEY_URL is not set" })
        );
        return Ok(());
    };
    let store = weldsuite_adapters_oss::ValkeyLedgerStore::from_url(
        &url,
        read("VALKEY_LEDGER_PREFIX").unwrap_or_else(|| "weldsuite:outbound:".to_owned()),
    )?;
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    // A grey-zone review the alarm queues runs in `serve` (the
    // `mail.outbound-review` job), reached through Restate; without Restate
    // or AI the template stays unclassified.
    let reviews = (config.ai.default_provider.is_some()
        && config.infra.jobs.restate_ingress_url.is_some())
    .then(|| {
        Arc::new(weldsuite_mail::review::JobsReviewQueue {
            jobs: Arc::clone(&infra.jobs),
        }) as Arc<dyn weldsuite_mail_domain::outbound::ReviewQueue>
    });
    let ledger = StoreLedger::new(LedgerDeps {
        store: Arc::new(store),
        master: Some(master),
        flags: Some(Arc::clone(&infra.flags)),
        reviews,
        daily_quota: read("MAIL_DAILY_QUOTA")
            .and_then(|v| v.parse().ok())
            .filter(|q| *q > 0),
        clock: clock::system_clock(),
    });
    let ran = weldsuite_mail::cron::outbound_ledgers(&ledger).await?;
    println!(
        "{}",
        serde_json::json!({ "job": "mail-outbound-ledgers", "ledgers": ran })
    );
    Ok(())
}

async fn sign_lifecycle(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let services = weldsuite_sign::Services {
        events: infra.events.clone(),
        files: infra.files.clone().map(|private| FileStores {
            private,
            public: infra.public_files.clone(),
        }),
        mail: infra.mail.clone(),
        cache: infra.cache.clone(),
        flags: Arc::clone(&infra.flags),
        portal_url: config.sign_portal_url.clone(),
        environment: Some(config.environment.clone()),
        app_url: config.public_app_url.clone(),
        eidas: weldsuite_sign::Eidas::default(),
    };
    let tenants: Arc<dyn TenantResolver> = Arc::new(WorkspaceTenants(workspaces));
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_sign::run_lifecycle_sweep(&master, &tenants, &services, now).await;
    println!(
        "{}",
        serde_json::json!({ "job": "sign-lifecycle", "result": result })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `weldsuite cron workflow-schedules`: one tick of WeldConnect's schedule
/// sweep. The runs it starts go to Restate; without `RESTATE_INGRESS_URL`
/// they would die with this process, so the tick is skipped.
async fn workflow_schedules(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(ingress) = config.infra.jobs.restate_ingress_url.clone() else {
        println!(
            "{}",
            serde_json::json!({ "job": "workflow-schedules", "skipped": "RESTATE_INGRESS_URL is not set" })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let jobs: Arc<dyn weldsuite_ports::DynJobs> = Arc::new(
        weldsuite_adapters_oss::RestateJobs::new(&ingress, reqwest::Client::new()),
    );
    let runs = weldsuite_connect::JobsWorkflowRuns { jobs };
    let tenants: weldsuite_connect::ScheduleTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            // Runs carry the Clerk org id, as Global's schedule index did.
            let run_ref = tenant.clerk_org_id.clone().unwrap_or(tenant.workspace_id);
            Ok((tenant.db, run_ref))
        })
    });
    let result = weldsuite_connect::run_schedule_sweep(
        &master,
        &tenants,
        Some(&runs),
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "workflow-schedules",
            "result": { "due": result.due, "processed": result.processed, "failed": result.failed },
        })
    );
    Ok(())
}

async fn calendar_replan(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_calendar::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let result =
        weldsuite_calendar::run_replan_sweep(&master, &tenants, infra.cache.as_deref(), now).await;
    println!(
        "{}",
        serde_json::json!({ "job": "calendar-replan", "result": result })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `flow-file-purge`: the due workspaces' soft-deleted `WeldFlow` files.
async fn flow_file_purge(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    // Purged objects may sit in either bucket: delete from both.
    let stores: Vec<_> = [infra.public_files.clone(), infra.files.clone()]
        .into_iter()
        .flatten()
        .collect();
    let tenants: weldsuite_flow::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_flow::purge::run_file_purge(&master, &tenants, &stores, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "flow-file-purge",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "rows": tick.purged.rows,
                "objects": tick.purged.objects,
            },
        })
    );
    tracker.close();
    Ok(())
}

/// `drive-trash-purge`: the due workspaces' `WeldDrive` trash of more than 30
/// days.
async fn drive_trash_purge(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    // Purged objects may sit in either bucket: delete from both.
    let (private, public) = crate::infra::file_stores(&config.infra).await?;
    let stores: Vec<_> = [public, private].into_iter().flatten().collect();
    let tenants: weldsuite_core_domain::drive_trash::TenantDatabases =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                workspaces
                    .tenant(&reference)
                    .await
                    .map(|tenant| tenant.db)
                    .map_err(|error| error.to_string())
            })
        });
    let now = time::OffsetDateTime::now_utc();
    let tick =
        weldsuite_core_domain::drive_trash::run_drive_trash_purge(&master, &tenants, &stores, now)
            .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "drive-trash-purge",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "files": tick.purged.files,
                "folders": tick.purged.folders,
                "objects": tick.purged.objects,
            },
        })
    );
    Ok(())
}

/// Where mailboxes keep their objects: the file buckets and WeldMail's own.
/// `None` while the mail bucket is not set: without it the raw messages
/// would stay behind.
pub(crate) async fn mail_objects(
    config: &Config,
) -> Result<Option<weldsuite_mail_domain::purge::MailObjects>, Box<dyn std::error::Error>> {
    let mut problems = Vec::new();
    let inbound = crate::consume::MailInboundConfig::from_lookup(
        &|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()),
        &mut problems,
    );
    if !problems.is_empty() {
        return Err(problems.join("; ").into());
    }
    let Some(inbound) = inbound else {
        return Ok(None);
    };
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?;
    let (private, public) = crate::infra::file_stores(&config.infra).await?;
    Ok(Some(weldsuite_mail_domain::purge::MailObjects {
        files: [private, public].into_iter().flatten().collect(),
        mail: Arc::new(weldsuite_adapters_oss::S3FileStore::new(
            &inbound.mail,
            client,
        )?),
    }))
}

/// `mail-trash-purge`: the due workspaces' mail that has been in Trash or
/// Spam, or deleted, for more than 30 days.
async fn mail_trash_purge(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(objects) = mail_objects(&config).await? else {
        println!(
            "{}",
            serde_json::json!({ "job": "mail-trash-purge", "result": { "skipped": "S3_BUCKET_MAIL is not set" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_mail::cron::purge::SweepTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            let org = tenant.clerk_org_id.clone().unwrap_or(reference);
            Ok((tenant.db, org))
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_mail::cron::purge::run_mail_purge(
        &master,
        &tenants,
        &objects,
        &infra.events,
        now,
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "mail-trash-purge",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "messages": tick.purged.messages,
                "expired": tick.purged.expired,
                "objects": tick.purged.objects,
            },
        })
    );
    tracker.close();
    Ok(())
}

/// `crm-signals-sweep`: the rules workspaces wrote for the Inbox, then the
/// due workspaces' expired and long handled signals.
async fn crm_signals_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    // The rule check waits for each event it publishes.
    let tracker = weldsuite_events::TaskTracker::new();
    let infra = crate::infra::connect(&config.infra, &master, &config.keyring, tracker).await?;
    let tenants: weldsuite_crm::SweepTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let rules = weldsuite_crm::run_rule_check(&master, &tenants, &infra.events, now).await;
    let tick = weldsuite_crm::run_signal_sweep(&master, &tenants, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "crm-signals-sweep",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "expired": tick.expired,
                "deleted": tick.deleted,
                "rules": {
                    "due": rules.sweep.due,
                    "processed": rules.sweep.processed,
                    "failed": rules.sweep.failed,
                    "raised": rules.raised,
                    "closed": rules.closed,
                },
            },
        })
    );
    Ok(())
}

/// `outlook-mail`: the due workspaces' mailboxes connected at Outlook are
/// read by the `mail-inbound` subscriber (ADR MAIL-022).
async fn outlook_mail(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    if crate::routes::outlook_mail().is_none() {
        println!(
            "{}",
            serde_json::json!({ "job": "outlook-mail", "skipped": "no Microsoft app" })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let Some(bus) = infra.events.bus() else {
        println!(
            "{}",
            serde_json::json!({ "job": "outlook-mail", "skipped": "no NATS_URL" })
        );
        return Ok(());
    };
    let subject =
        std::env::var("NATS_MAIL_INBOUND_SUBJECT").unwrap_or_else(|_| "mail.inbound".to_owned());
    let sweep = weldsuite_mail_outlook::due::run(
        &master,
        &weldsuite_mail_inbound::WorkspaceDbs(workspaces),
        bus.as_ref(),
        &subject,
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "outlook-mail",
            "result": {
                "due": sweep.due,
                "processed": sweep.processed,
                "failed": sweep.failed,
            },
        })
    );
    Ok(())
}

/// `mail-follow-ups`: the due workspaces' follow-up reminders on sent mail.
async fn mail_follow_ups(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_mail::cron::purge::SweepTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            let org = tenant.clerk_org_id.clone().unwrap_or(reference);
            Ok((tenant.db, org))
        })
    });
    let notifier = weldsuite_notifications::Notifier {
        realtime: infra.realtime.clone(),
        http: crate::routes::shared_outbound(),
        ..weldsuite_notifications::Notifier::default()
    };
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_mail::cron::follow_ups::run_follow_ups(
        &master,
        &tenants,
        &infra.events,
        &notifier,
        now,
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "mail-follow-ups",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "fired": tick.fired,
            },
        })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `social-publish`: the due workspaces' planned posts, sent to their networks.
async fn social_publish(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let Some(publishing) = crate::routes::social_publishing(&master) else {
        println!(
            "{}",
            serde_json::json!({ "job": "social-publish", "skipped": "no app at a network is set up" })
        );
        return Ok(());
    };
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_social::run_publish(&publishing, &workspaces, &infra.events, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "social-publish",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "postsPublished": tick.published,
                "postsFailed": tick.failed,
            },
        })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `pass-leak-check`: the due workspaces' weekly check for leaked passwords.
async fn pass_leak_check(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_pass::breach_sweep::SweepTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            let org = tenant.clerk_org_id.clone().unwrap_or(reference);
            Ok((tenant.db, org))
        })
    });
    let notifier = weldsuite_notifications::Notifier {
        realtime: infra.realtime.clone(),
        http: crate::routes::shared_outbound(),
        ..weldsuite_notifications::Notifier::default()
    };
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_pass::breach_sweep::run_leak_check(
        &master,
        &tenants,
        &weldsuite_pass::PassState::from_env(),
        &notifier,
        now,
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "pass-leak-check",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "notified": tick.notified,
            },
        })
    );
    // Pushes and realtime messages go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `flow-benefit-measure`: the due workspaces' benefits, measured for the month
/// that just ended.
async fn flow_benefit_measure(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tenants: weldsuite_flow::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let tick = weldsuite_flow::benefit_measure::run_benefit_measure(&master, &tenants, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "flow-benefit-measure",
            "result": {
                "due": tick.sweep.due,
                "processed": tick.sweep.processed,
                "failed": tick.sweep.failed,
                "measured": tick.measured,
            },
        })
    );
    Ok(())
}

/// `flow-status-reports`: the due workspaces' status report drafts.
async fn flow_status_reports(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_flow::status_report_sweep::SweepTenants =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                let org = tenant.clerk_org_id.clone().unwrap_or(reference);
                Ok((tenant.db, org))
            })
        });
    let sinks = weldsuite_flow::status_report_sweep::SweepSinks::new(
        infra.events.clone(),
        infra.realtime.clone(),
    );
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_flow::status_report_sweep::run_status_report_sweep(
        &master, &tenants, &sinks, now,
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "flow-status-reports",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
            },
        })
    );
    tracker.close();
    Ok(())
}

/// `flow-digest-sweep`: the daily task digests owed this hour.
async fn flow_digest_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(mail) = crate::infra::system_mail(&config.infra)? else {
        println!(
            "{}",
            serde_json::json!({ "job": "flow-digest-sweep", "result": { "skipped": "SMTP_URL is not set" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tenants: weldsuite_flow::status_report_sweep::SweepTenants =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                let org = tenant.clerk_org_id.clone().unwrap_or(reference);
                Ok((tenant.db, org))
            })
        });
    let platform_url = std::env::var("PLATFORM_URL")
        .ok()
        .filter(|url| !url.trim().is_empty())
        .unwrap_or_else(|| weldsuite_flow::digest_sweep::DEFAULT_PLATFORM_URL.to_owned());
    let result = weldsuite_flow::digest_sweep::run_digest_sweep(
        &weldsuite_flow::digest_sweep::DigestSweep {
            master: &master,
            tenants: &tenants,
            mail: mail.as_ref(),
            platform_url: &platform_url,
        },
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({ "job": "flow-digest-sweep", "result": result })
    );
    Ok(())
}

/// `flow-finance-snapshot`: the due workspaces' weekly project finance snapshot.
async fn flow_finance_snapshot(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tenants: weldsuite_flow::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let now = time::OffsetDateTime::now_utc();
    let (sweep, snapshots) =
        weldsuite_flow::project_finance::run_finance_snapshots(&master, &tenants, now).await;
    println!(
        "{}",
        serde_json::json!({
            "job": "flow-finance-snapshot",
            "result": {
                "due": sweep.due,
                "processed": sweep.processed,
                "failed": sweep.failed,
                "snapshots": snapshots,
            },
        })
    );
    Ok(())
}

/// `digipoort-status`: the open Digipoort deliveries of the workspaces the
/// `digipoort_status` due index lists, each read once; a workspace is due
/// again when its earliest open delivery is (`next_poll`), and leaves the
/// index once none is open. Settled filings publish their `updated` events
/// as the system.
#[allow(
    clippy::too_many_lines,
    reason = "set-up, the sweep, the publishes and the report, as the other sweeps"
)]
async fn digipoort_status(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(digipoort) = crate::routes::books::digipoort() else {
        println!(
            "{}",
            serde_json::json!({ "job": "digipoort-status", "skipped": "Digipoort is not configured" })
        );
        return Ok(());
    };
    if !crate::routes::mounts("books") {
        println!(
            "{}",
            serde_json::json!({ "job": "digipoort-status", "skipped": "books is not served" })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let events = infra.events.clone();
    let totals = std::sync::Mutex::new((0_usize, 0_usize, 0_usize));
    let result = weldsuite_db::due_index::run_sweep(
        &master,
        weldsuite_digipoort::SWEEP_KIND,
        time::OffsetDateTime::now_utc(),
        200,
        Some(time::Duration::minutes(15)),
        |workspace_id, now| {
            let workspaces = Arc::clone(&workspaces);
            let digipoort = digipoort.clone();
            let events = events.clone();
            let totals = &totals;
            async move {
                let tenant = workspaces
                    .tenant(&workspace_id)
                    .await
                    .map_err(|error| error.to_string())?;
                let tax = weldsuite_books_tax::poll_open_filings(&tenant.db, &digipoort, now)
                    .await
                    .map_err(|error| error.to_string())?;
                let reports =
                    weldsuite_books_reports::poll_open_annual_reports(&tenant.db, &digipoort, now)
                        .await
                        .map_err(|error| error.to_string())?;
                let context = weldsuite_events::EventContext::from_ids(
                    &tenant.workspace_id,
                    tenant.clerk_org_id.as_deref(),
                    "system",
                )
                .with_source(weldsuite_events::EventSource::System);
                let settled = tax.settled.len() + reports.settled.len();
                for (event, id, data) in tax.settled.into_iter().chain(reports.settled) {
                    events
                        .publish_and_wait(
                            &context,
                            weldsuite_events::EntityEvent::new(event, &id, data),
                        )
                        .await;
                }
                if let Ok(mut totals) = totals.lock() {
                    totals.0 += tax.checked + reports.checked;
                    totals.1 += settled;
                    totals.2 += tax.failed + reports.failed;
                }
                let next = match (tax.next_due, reports.next_due) {
                    (Some(a), Some(b)) => Some(a.min(b)),
                    (a, b) => a.or(b),
                };
                Ok::<_, String>(next)
            }
        },
    )
    .await;
    let (checked, settled, failed_reads) = totals.into_inner().unwrap_or_default();
    println!(
        "{}",
        serde_json::json!({
            "job": "digipoort-status",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
                "checked": checked,
                "settled": settled,
                "failedReads": failed_reads,
            },
        })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `books-sweep`: every workspace in the books due index (marked by its
/// books requests), swept as `sweepTenant` does, then due again tomorrow.
async fn books_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let mut books = crate::routes::books::sweep_state(&master, &config.keyring);
    // The tax reminders keep their markers in the cache and publish in-app
    // notifications.
    books.cache = infra.cache.clone();
    books.realtime = infra.realtime.clone();
    // The sweep announces what it changes (`invoice.overdue`, `invoice.reminded`)
    // and e-mails the reminders that send themselves.
    books.events = infra.events.clone();
    {
        books.mail = infra.mail.clone();
    }
    let now = time::OffsetDateTime::now_utc();
    // Due again in a day; a little less, so tomorrow's run at the same hour finds it.
    let next = now + time::Duration::hours(23);
    let totals = std::sync::Mutex::new(crate::routes::books::TenantSweep::default());
    let result = weldsuite_db::due_index::run_sweep(
        &master,
        crate::routes::books::SWEEP_KIND,
        now,
        500,
        Some(time::Duration::hours(1)),
        |workspace_id, now| {
            let workspaces = Arc::clone(&workspaces);
            let books = books.clone();
            let totals = &totals;
            async move {
                let tenant = workspaces
                    .tenant(&workspace_id)
                    .await
                    .map_err(|error| error.to_string())?;
                let swept = crate::routes::books::sweep_tenant(&tenant, &books, now)
                    .await
                    .map_err(|error| error.to_string())?;
                if let Ok(mut totals) = totals.lock() {
                    totals.overdue += swept.overdue;
                    totals.recurring_generated += swept.recurring_generated;
                    totals.recurring_failed += swept.recurring_failed;
                    totals.fx_rates += swept.fx_rates;
                    totals.depreciation_posted += swept.depreciation_posted;
                    totals.depreciation_skipped += swept.depreciation_skipped;
                    totals.reminders_sent += swept.reminders_sent;
                    totals.reminders_failed += swept.reminders_failed;
                    totals.bills_overdue += swept.bills_overdue;
                    totals.payment_reminders_sent += swept.payment_reminders_sent;
                    totals.payment_reminders_failed += swept.payment_reminders_failed;
                    totals.installments_drafted += swept.installments_drafted;
                    totals.installments_blocked += swept.installments_blocked;
                    totals.installments_failed += swept.installments_failed;
                    totals.mollie_settlements += swept.mollie_settlements;
                }
                Ok::<_, String>(Some(next))
            }
        },
    )
    .await;
    let totals = totals.into_inner().unwrap_or_default();
    println!(
        "{}",
        serde_json::json!({
            "job": "books-sweep",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
                "totals": totals.json(),
            },
        })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `books-peppol`: WeldBooks' e-invoices over Peppol of the workspaces that
/// have any due (the master `workspace_due_index`, kind `books-peppol`): the
/// ones to send again or ask after, and received ones the access point's
/// calls did not bring. Then the companies of deleted workspaces leave the
/// network. Nothing without an access point (`PEPPOL_*`).
async fn books_peppol(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    use weldsuite_books_domain::peppol::{access_point, messages::SWEEP_KIND};
    let env = crate::routes::books::books_env();
    if !crate::routes::mounts("books")
        || !access_point::configured(|name| env.get(name).map(String::as_str))
    {
        println!(
            "{}",
            serde_json::json!({ "job": "books-peppol", "skipped": "no Peppol access point" })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let mut books = crate::routes::books::sweep_state(&master, &config.keyring);
    books.realtime = infra.realtime.clone();
    books.events = infra.events.clone();
    books.files = infra
        .files
        .clone()
        .map(|private| weldsuite_ports::FileStores {
            private,
            public: infra.public_files.clone(),
        });
    let now = time::OffsetDateTime::now_utc();
    let totals = std::sync::Mutex::new(weldsuite_books_purchases::PeppolSwept::default());
    let result = weldsuite_db::due_index::run_sweep(
        &master,
        SWEEP_KIND,
        now,
        200,
        Some(time::Duration::minutes(30)),
        |workspace_id, now| {
            let workspaces = Arc::clone(&workspaces);
            let books = books.clone();
            let totals = &totals;
            async move {
                let tenant = workspaces
                    .tenant(&workspace_id)
                    .await
                    .map_err(|error| error.to_string())?;
                let (swept, next) = weldsuite_books_purchases::sweep_peppol(&books, &tenant, now)
                    .await
                    .map_err(|error| error.to_string())?;
                if let Ok(mut totals) = totals.lock() {
                    totals.tried += swept.tried;
                    totals.received += swept.received;
                    totals.failed += swept.failed;
                }
                Ok::<_, String>(next)
            }
        },
    )
    .await;
    let released = weldsuite_books_purchases::release_deleted_peppol(&books, now).await?;
    println!(
        "{}",
        serde_json::json!({
            "job": "books-peppol",
            "result": {
                "due": result.due,
                "processed": result.processed,
                "failed": result.failed,
                "totals": totals.into_inner().unwrap_or_default().to_json(),
                "released": released,
            },
        })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(30), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `flow-approval-due`: the due workspaces' approval reminders and overdue notices.
async fn flow_approval_due(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_flow::approvals::sweep::ApprovalTenants =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                Ok(weldsuite_flow::approvals::sweep::ApprovalTenant {
                    db: tenant.db,
                    clerk_org_id: tenant.clerk_org_id.unwrap_or(tenant.workspace_id),
                })
            })
        });
    let services = weldsuite_flow::approvals::sweep::ApprovalSweepServices {
        events: infra.events.clone(),
        realtime: infra.realtime.clone(),
        mail: infra.mail.clone(),
    };
    let now = time::OffsetDateTime::now_utc();
    let result =
        weldsuite_flow::approvals::sweep::run_approval_reminders(&master, &tenants, &services, now)
            .await;
    println!(
        "{}",
        serde_json::json!({ "job": "flow-approval-due", "result": result.to_json() })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `desk-sla-sweep`: the due workspaces' SLA warnings and breaches.
async fn desk_sla_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_desk::sla_sweep::SlaTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            Ok(weldsuite_desk::sla_sweep::SlaTenant {
                db: tenant.db,
                clerk_org_id: tenant.clerk_org_id.unwrap_or(tenant.workspace_id),
            })
        })
    });
    let services = weldsuite_desk::sla_sweep::SweepServices {
        events: infra.events.clone(),
        realtime: infra.realtime.clone(),
        mail: infra.mail.clone(),
        push_http: crate::routes::shared_outbound(),
        // Escalation notices on email tickets go out like the desk API's replies.
        outbound: {
            crate::routes::mail_outbound_for(&master, &infra.flags)
                .0
                .clone()
        },
        master: Some(master.clone()),
        cache: infra.cache.clone(),
        assignment: Some(crate::routes::desk_assignment_router()),
    };
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_desk::sla_sweep::run_sla_sweep(&master, &tenants, &services, now).await;
    println!(
        "{}",
        serde_json::json!({ "job": "desk-sla-sweep", "result": result.to_json() })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `desk-report-sweep`: the due workspaces' scheduled report emails.
async fn desk_report_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let tenants: weldsuite_desk::sla_sweep::SlaTenants = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            let tenant = workspaces
                .tenant(&reference)
                .await
                .map_err(|error| error.to_string())?;
            Ok(weldsuite_desk::sla_sweep::SlaTenant {
                db: tenant.db,
                clerk_org_id: tenant.clerk_org_id.unwrap_or(tenant.workspace_id),
            })
        })
    });
    let read = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let services = weldsuite_desk::report_sweep::ReportSweepServices {
        // Reports go out like the desk API's replies: the relay, behind the guard.
        outbound: {
            crate::routes::mail_outbound_for(&master, &infra.flags)
                .0
                .clone()
        },
        master: Some(master.clone()),
        cache: infra.cache.clone(),
        environment: read("ENVIRONMENT"),
        public_app_url: read("PUBLIC_APP_URL"),
        from_override: read("SYSTEM_EMAIL_FROM"),
    };
    let now = time::OffsetDateTime::now_utc();
    let result =
        weldsuite_desk::report_sweep::run_report_sweep(&master, &tenants, &services, now).await;
    println!(
        "{}",
        serde_json::json!({ "job": "desk-report-sweep", "result": result.to_json() })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with work still in flight");
    }
    Ok(())
}

/// `bound-send-sweep`: the workspaces with campaigns due. With
/// `BOUND_SEND_QUEUE=nats` it publishes each one for the consume role's
/// `bound-send` subscriber; unset, it runs their send ticks itself.
async fn bound_send_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    match std::env::var("BOUND_SEND_QUEUE").ok().as_deref() {
        Some("nats") => {}
        None | Some("") => return bound_send_inline(&config, master).await,
        Some(other) => {
            return Err(format!("BOUND_SEND_QUEUE must be nats or unset, not {other}").into());
        }
    }
    let Some(url) = &config.infra.nats_url else {
        return Err("BOUND_SEND_QUEUE=nats needs NATS_URL".into());
    };
    let bus =
        weldsuite_adapters_oss::JetStreamEventBus::connect(&weldsuite_adapters_oss::NatsOptions {
            url: url.clone(),
            user: config.infra.nats_user.clone(),
            token: config.infra.nats_token.clone(),
            name: Some("weldsuite-cron".to_owned()),
        })
        .await?;
    bus.ensure_stream(crate::bound::send_stream_config(1))
        .await?;
    let result =
        crate::bound::run_bound_send_sweep(&master, &bus, time::OffsetDateTime::now_utc()).await;
    println!(
        "{}",
        serde_json::json!({ "job": "bound-send-sweep", "queue": "nats", "result": {
            "due": result.due, "processed": result.processed, "failed": result.failed,
        } })
    );
    Ok(())
}

/// `bound-send-sweep` without the queue: each due workspace's send tick in
/// this process.
async fn bound_send_inline(
    config: &Config,
    master: weldsuite_db::PgPool,
) -> Result<(), Box<dyn std::error::Error>> {
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let engine = crate::bound::SendEngine {
        master,
        workspaces,
        events: infra.events.clone(),
        flags: Arc::clone(&infra.flags),
        config: weldsuite_bound::BoundConfig::from_env(),
    };
    let result =
        crate::bound::run_bound_send_inline(&engine, time::OffsetDateTime::now_utc()).await;
    println!(
        "{}",
        serde_json::json!({ "job": "bound-send-sweep", "queue": "inline", "result": {
            "due": result.due, "processed": result.processed, "failed": result.failed,
        } })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

async fn reach_send_sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let now = time::OffsetDateTime::now_utc();
    if std::env::var("REACH_SEND_QUEUE").as_deref() == Ok("nats") {
        let Some(url) = &config.infra.nats_url else {
            return Err("REACH_SEND_QUEUE=nats needs NATS_URL".into());
        };
        let bus = weldsuite_adapters_oss::JetStreamEventBus::connect(
            &weldsuite_adapters_oss::NatsOptions {
                url: url.clone(),
                user: config.infra.nats_user.clone(),
                token: config.infra.nats_token.clone(),
                name: Some("weldsuite-cron".to_owned()),
            },
        )
        .await?;
        bus.ensure_stream(crate::reach::send_stream_config(1))
            .await?;
        let result = weldsuite_reach::send::run_send_sweep(&master, &bus, now).await;
        println!(
            "{}",
            serde_json::json!({ "job": "reach-send-sweep", "queue": "nats", "result": {
                "due": result.due, "processed": result.processed, "failed": result.failed,
            } })
        );
        return Ok(());
    }
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let engine = crate::reach::send_engine(
        master,
        &workspaces,
        config.keyring.clone(),
        infra.events.clone(),
        Arc::clone(&infra.flags),
    );
    let result =
        weldsuite_reach::send::run_send_inline(&engine, &time::OffsetDateTime::now_utc).await;
    println!(
        "{}",
        serde_json::json!({ "job": "reach-send-sweep", "queue": "inline", "result": {
            "due": result.due, "processed": result.processed, "failed": result.failed,
        } })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// The warmup network's three jobs: `reach-warmup-dispatch` (over NATS with
/// `REACH_WARMUP_QUEUE=nats`, else inline), `reach-warmup-plan` and
/// `reach-warmup-daily`.
async fn reach_warmup_network(config: Config, job: &str) -> Result<(), Box<dyn std::error::Error>> {
    use weldsuite_reach::warmup_network::{clock, daily, dispatch, planner};
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    // The daily job refreshes the corpus with the install's AI.
    let ai = if job == "reach-warmup-daily" {
        crate::ai::build(&config.ai, infra.cache.clone())?
    } else {
        None
    };
    let network = crate::reach::warmup_network(master, Arc::clone(&infra.flags), ai)?;
    let now_ms = || {
        weldsuite_reach::weldsuite_reach_domain::epoch_ms(
            weldsuite_reach::weldsuite_reach_domain::now(),
        )
    };
    let mut rng = clock::random_float;
    let result = match job {
        "reach-warmup-plan" => {
            let result = planner::run_planner(&network, now_ms(), &mut rng).await?;
            serde_json::json!({
                "status": result.status, "poolMailboxes": result.pool_mailboxes,
                "poolDomains": result.pool_domains, "started": result.started,
                "loginsRestored": result.logins_restored,
                "mailboxesPlanned": result.mailboxes_planned,
                "messagesPlanned": result.messages_planned,
            })
        }
        "reach-warmup-daily" => {
            let result = daily::run_daily(&network, now_ms()).await;
            serde_json::json!({
                "disabled": result.disabled, "advanced": result.advanced,
                "graduated": result.graduated, "rolledUp": result.rolled_up,
                "autoPaused": result.auto_paused, "resumed": result.resumed,
                "cleaned": result.cleanup.map(|c| c.cleaned),
                "mailboxesVisited": result.cleanup.map(|c| c.mailboxes_visited),
                "rowsDeleted": result.cleanup.map(|c| c.rows_deleted),
                "corpusRefreshed": result.corpus_refreshed,
            })
        }
        _ => {
            let queued = std::env::var("REACH_WARMUP_QUEUE").as_deref() == Ok("nats");
            let bus = if queued {
                let Some(url) = &config.infra.nats_url else {
                    return Err("REACH_WARMUP_QUEUE=nats needs NATS_URL".into());
                };
                let bus = weldsuite_adapters_oss::JetStreamEventBus::connect(
                    &weldsuite_adapters_oss::NatsOptions {
                        url: url.clone(),
                        user: config.infra.nats_user.clone(),
                        token: config.infra.nats_token.clone(),
                        name: Some("weldsuite-cron".to_owned()),
                    },
                )
                .await?;
                bus.ensure_stream(crate::reach::warmup_stream_config(1))
                    .await?;
                Some(bus)
            } else {
                None
            };
            let queue = match &bus {
                Some(bus) => dispatch::WarmupQueue::Nats(bus),
                None => dispatch::WarmupQueue::Inline,
            };
            let result = dispatch::run_dispatch(&network, &queue, &now_ms, &mut rng).await?;
            serde_json::json!({
                "queue": if queued { "nats" } else { "inline" },
                "disabled": result.disabled, "expired": result.expired,
                "sendQueued": result.send_queued, "engageQueued": result.engage_queued,
            })
        }
    };
    println!("{}", serde_json::json!({ "job": job, "result": result }));
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `reach-reply-sweep`.
async fn reach_replies(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let ai = crate::ai::build(&config.ai, infra.cache.clone())?;
    let engine = weldsuite_reach::replies::ReplyEngine {
        master: master.clone(),
        tenants: crate::reach::send_tenants(&workspaces),
        keyring: config.keyring.clone(),
        imap: Arc::new(weldsuite_adapters_oss::AsyncImapConnector::new()?),
        storage: infra.files.clone(),
        events: infra.events.clone(),
        classifier: ai.map(|ai| weldsuite_reach::inbound::classify::ReplyClassifier {
            ai,
            master: Some(master),
        }),
    };
    let swept =
        weldsuite_reach::replies::run_reply_sweep(&engine, time::OffsetDateTime::now_utc()).await;
    println!(
        "{}",
        serde_json::json!({ "job": "reach-reply-sweep", "result": {
            "due": swept.due, "processed": swept.processed, "failed": swept.failed,
        } })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `reach-warmup-sweep`.
async fn reach_warmup(config: Config, job: &str) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let engine = crate::reach::warmup_engine(master, &workspaces, infra.events.clone());
    let swept =
        weldsuite_reach::warmup::run_warmup_sweep(&engine, time::OffsetDateTime::now_utc()).await;
    let result = serde_json::json!({
        "due": swept.due,
        "processed": swept.processed,
        "failed": swept.failed,
    });
    println!("{}", serde_json::json!({ "job": job, "result": result }));
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `bank-feed-due`: WeldBooks' bank feed connections whose next sync is due
/// (the master `bank_feed_connection_index`), synced in this process
/// (integration-sync-worker's `runBankFeedDueSweep`). Nothing while books
/// is not served, as the worker without `BOOKS_INTERNAL`.
async fn bank_feed_due(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let books = crate::routes::integrations::in_process_books(
        &master,
        &config.keyring,
        &workspaces,
        infra.events.clone(),
    );
    let now = time::OffsetDateTime::now_utc();
    let result = weldsuite_integrations::bank_feed_due::run_bank_feed_due_sweep(
        &master,
        books.as_deref(),
        now,
        weldsuite_integrations::bank_feed_due::BANK_FEED_SWEEP_LIMIT,
    )
    .await?;
    println!(
        "{}",
        serde_json::json!({ "job": "bank-feed-due", "result": result.to_json() })
    );
    // Entity events go out in the background: let them finish.
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// `workflow-polls`: WeldConnect's Google Sheets, Gmail, Google Calendar and
/// Airtable poll triggers and its RSS and Atom feeds, of the workspaces that
/// are due (the master `workspace_due_index`, kind `workflow_poll`), each new
/// item dispatched to the matching workflows (integration-webhook-worker's
/// `runIntegrationPolls`). The runs go to Restate; without
/// `RESTATE_INGRESS_URL`, or while connect is not served, the run only logs
/// a skip.
async fn workflow_polls(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(ingress) = config.infra.jobs.restate_ingress_url.clone() else {
        println!(
            "{}",
            serde_json::json!({ "job": "workflow-polls", "skipped": "RESTATE_INGRESS_URL is not set" })
        );
        return Ok(());
    };
    if !crate::routes::mounts("connect") {
        println!(
            "{}",
            serde_json::json!({ "job": "workflow-polls", "skipped": "core is not served" })
        );
        return Ok(());
    }
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let jobs: Arc<dyn weldsuite_ports::DynJobs> = Arc::new(
        weldsuite_adapters_oss::RestateJobs::new(&ingress, reqwest::Client::new()),
    );
    let runs = crate::routes::integrations::execute_workflow(jobs);
    let open: weldsuite_integrations::crm::due::WorkspaceOpener =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                // Runs carry the Clerk org id, as Global's poll index did.
                let org = tenant.clerk_org_id.clone().unwrap_or(tenant.workspace_id);
                Ok((tenant.db, org))
            })
        });
    let read = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
    let google_client = read("GOOGLE_CLIENT_ID").zip(read("GOOGLE_CLIENT_SECRET"));
    let http = crate::routes::shared_outbound();
    // A feed's address is the workspace's choice.
    let feed_http = crate::routes::connect_http();
    let sweep = weldsuite_integrations::workflow_polls::PollSweep {
        open: &open,
        http: http.as_ref(),
        feed_http: feed_http.as_ref(),
        runs: Some(runs.as_ref()),
        keyring: &config.keyring,
        google_client,
    };
    let (result, dispatched) = weldsuite_integrations::workflow_polls::run_workflow_polls(
        &master,
        &sweep,
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "workflow-polls",
            "result": { "due": result.due, "processed": result.processed, "failed": result.failed, "dispatched": dispatched },
        })
    );
    Ok(())
}

/// `crm-due`: CRM connections whose next sync is due (the master
/// `workspace_due_index`, kind `crm_sync`, where Global keeps the D1
/// `crm_sync_index`), synced and their Google watches renewed through the
/// internal integration routes in this process (integration-sync-worker's
/// `runCrmDueSweep`). The syncs run on Restate; without
/// `RESTATE_INGRESS_URL`, or while core is not served, the run only logs a
/// skip.
async fn crm_due(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let Some(ingress) = config.infra.jobs.restate_ingress_url.clone() else {
        println!(
            "{}",
            serde_json::json!({ "job": "crm-due", "skipped": "RESTATE_INGRESS_URL is not set" })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let jobs: Arc<dyn weldsuite_ports::DynJobs> = Arc::new(
        weldsuite_adapters_oss::RestateJobs::new(&ingress, reqwest::Client::new()),
    );
    let integrations =
        crate::routes::cron_core_integrations_state(&infra, &workspaces, &config.environment);
    let Some(binding) = crate::routes::integrations::cron_connect_internal(integrations, jobs)
    else {
        println!(
            "{}",
            serde_json::json!({ "job": "crm-due", "skipped": "core is not served" })
        );
        return Ok(());
    };
    let open: weldsuite_integrations::crm::due::WorkspaceOpener =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&workspaces);
            Box::pin(async move {
                let tenant = workspaces
                    .tenant(&reference)
                    .await
                    .map_err(|error| error.to_string())?;
                // The internal integration routes take the Clerk org id (`X-Workspace-Id`).
                let org = tenant.clerk_org_id.clone().unwrap_or(tenant.workspace_id);
                Ok((tenant.db, org))
            })
        });
    let (result, counts) = weldsuite_integrations::crm::due::run_crm_due_sweep(
        &master,
        &open,
        binding.as_ref(),
        time::OffsetDateTime::now_utc(),
    )
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "crm-due",
            "result": {
                "due": result.due, "processed": result.processed, "failed": result.failed,
                "triggered": counts.triggered, "renewed": counts.renewed, "syncFailed": counts.failed,
            },
        })
    );
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// The store and accounting connectors (integration-sync-worker's
/// `runConnectorCatchupSweep`, integration-webhook-worker's
/// `runMoneybirdPushSweep`), through the internal integration routes in this
/// process; while core is not served the run only logs a skip.
///
/// - `connector-catchup`: the workspaces whose connector catch-up is due
///   (the master `workspace_due_index`, kind `connector_catchup`, where
///   Global keeps the D1 `connector_sync_index`): each due connection probed
///   for changes and caught up when there are any;
/// - `moneybird-push`: the workspaces whose last Moneybird push left work
///   (kind `moneybird_push`), another pass each.
async fn connectors(config: Config, job: &str) -> Result<(), Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let jobs = Arc::clone(&infra.jobs);
    let integrations =
        crate::routes::cron_core_integrations_state(&infra, &workspaces, &config.environment);
    let Some(binding) = crate::routes::integrations::cron_connect_internal(integrations, jobs)
    else {
        println!(
            "{}",
            serde_json::json!({ "job": job, "skipped": "core is not served" })
        );
        return Ok(());
    };
    let now = time::OffsetDateTime::now_utc();
    let result = if job == "moneybird-push" {
        let result = weldsuite_integrations::connectors::run_moneybird_push_sweep(
            &master,
            binding.as_ref(),
            now,
        )
        .await;
        serde_json::json!({ "due": result.due, "processed": result.processed, "failed": result.failed })
    } else {
        let open: weldsuite_integrations::crm::due::WorkspaceOpener =
            Arc::new(move |reference: String| {
                let workspaces = Arc::clone(&workspaces);
                Box::pin(async move {
                    let tenant = workspaces
                        .tenant(&reference)
                        .await
                        .map_err(|error| error.to_string())?;
                    // The internal integration routes take the Clerk org id (`X-Workspace-Id`).
                    let org = tenant.clerk_org_id.clone().unwrap_or(tenant.workspace_id);
                    Ok((tenant.db, org))
                })
            });
        // The probe reads the stored credentials and asks the providers, at
        // the store URLs members typed.
        let env = weldsuite_integrations::connectors::probe_env(
            config.keyring.clone(),
            crate::routes::connect_http(),
            infra.events.clone(),
            weldsuite_integrations::connectors::ExactApp::from_process(),
        );
        let (result, counts) = weldsuite_integrations::connectors::run_connector_catchup_sweep(
            &master,
            &open,
            binding.as_ref(),
            &env,
            now,
        )
        .await;
        serde_json::json!({
            "due": result.due, "processed": result.processed, "failed": result.failed,
            "connections": counts.to_json(),
        })
    };
    println!("{}", serde_json::json!({ "job": job, "result": result }));
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    Ok(())
}

/// The master pool and the identity provider and provisioner, for the
/// workspace jobs.
struct WorkspaceInfra {
    mail: Option<Arc<dyn weldsuite_ports::DynSystemMail>>,
    master: weldsuite_db::PgPool,
    workspaces: Arc<Workspaces>,
    identity: Option<Arc<dyn weldsuite_ports::Identity>>,
    provisioner: Option<Arc<dyn weldsuite_ports::DatabaseProvisioner>>,
}

fn workspace_infra(config: &Config) -> Result<WorkspaceInfra, Box<dyn std::error::Error>> {
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    let mail = crate::infra::system_mail(&config.infra)?;
    let identity = crate::infra::identity(&config.infra, &master, mail.as_ref())?.identity;
    let provisioner = crate::infra::provisioner(&config.infra, &master, &config.keyring)?;
    Ok(WorkspaceInfra {
        mail,
        master,
        workspaces,
        identity,
        provisioner,
    })
}

/// Tenant databases through the app's `Workspaces`, for the onboarding jobs.
fn tenant_databases(workspaces: &Arc<Workspaces>) -> weldsuite_core_onboarding::TenantDatabases {
    let workspaces = Arc::clone(workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

async fn identity_sync(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    // A customer's own provider has no feed to read: what WeldSuite knows of
    // someone comes from their token as they sign in.
    if config.infra.oidc_identity.is_some() {
        println!(
            "{}",
            serde_json::json!({
                "job": "identity-sync",
                "result": { "skipped": "IDENTITY_PROVIDER=oidc has nothing to sync" },
            })
        );
        return Ok(());
    }
    let infra = workspace_infra(&config)?;
    let Some(identity) = infra.identity else {
        return Err(
            "identity-sync needs an identity provider: ZITADEL_API_URL, ZITADEL_SERVICE_TOKEN and ZITADEL_PROJECT_ID, or IDENTITY_PROVIDER=weldid with WELDID_*"
                .into(),
        );
    };
    let sync = weldsuite_core_onboarding::IdentitySync::new(
        infra.master,
        identity,
        tenant_databases(&infra.workspaces),
        infra.provisioner,
    )
    .with_member_limits(config.edition.plan_billing);
    // WeldID's outbox has a watermark of its own; Zitadel's event store is
    // read by time.
    let report = if config.infra.weldid.is_some() {
        sync.run_feed().await
    } else {
        sync.run().await
    }
    .map_err(|error| error.to_string())?;
    println!(
        "{}",
        serde_json::json!({ "job": "identity-sync", "result": report })
    );
    Ok(())
}

async fn workspace_deletion(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let infra = workspace_infra(&config)?;
    let Some(identity) = infra.identity else {
        return Err("workspace-deletion needs an identity provider: ZITADEL_API_URL, ZITADEL_SERVICE_TOKEN and ZITADEL_PROJECT_ID, or IDENTITY_PROVIDER=weldid with WELDID_*, or IDENTITY_PROVIDER=oidc".into());
    };
    let result =
        weldsuite_core_onboarding::sweep_scheduled_deletions(&infra.master, &identity).await?;
    let unused_free = weldsuite_core_onboarding::UnusedFreeSweep {
        tenants: tenant_databases(&infra.workspaces),
        master: infra.master,
        identity,
        mail: infra.mail,
        app_url: config.public_app_url.clone(),
        enabled: unused_free_deletion(std::env::var("UNUSED_FREE_DELETION").ok().as_deref())?,
    }
    .run(time::OffsetDateTime::now_utc())
    .await;
    println!(
        "{}",
        serde_json::json!({
            "job": "workspace-deletion",
            "result": result,
            "unusedFree": match &unused_free {
                Ok(report) => serde_json::json!(report),
                Err(error) => serde_json::json!({ "failed": error.to_string() }),
            },
        })
    );
    unused_free?;
    Ok(())
}

/// `UNUSED_FREE_DELETION`: whether unused workspaces on the free plan of
/// private people are warned and deleted. Only `true` turns it on.
fn unused_free_deletion(value: Option<&str>) -> Result<bool, String> {
    match value.map(str::trim) {
        None | Some("" | "false") => Ok(false),
        Some("true") => Ok(true),
        Some(other) => Err(format!(
            "UNUSED_FREE_DELETION must be true or false, got {other:?}"
        )),
    }
}

/// The database teardown's retries, then the purge of deleted workspaces'
/// objects (`weldsuite_core_onboarding::sweep_deleted_workspace_objects`),
/// each skipped without what it needs.
async fn workspace_teardown(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let infra = workspace_infra(&config)?;
    let result = match &infra.provisioner {
        Some(provisioner) => serde_json::json!(
            weldsuite_core_onboarding::sweep_unfinished_teardowns(
                &infra.master,
                provisioner,
                weldsuite_core_onboarding::TEARDOWN_RETRY_AFTER,
            )
            .await
        ),
        None => serde_json::json!({ "skipped": "TENANT_SHARDS is not set" }),
    };
    // A bucket that can't be set up stops the purge, not the teardown.
    let buckets = purge_buckets(&config).await;
    let objects = match &buckets {
        Ok(buckets) if buckets.is_empty() => {
            serde_json::json!({ "skipped": "no bucket is configured" })
        }
        Ok(buckets) => serde_json::json!(
            weldsuite_core_onboarding::sweep_deleted_workspace_objects(
                &infra.master,
                buckets,
                weldsuite_core_onboarding::TEARDOWN_RETRY_AFTER,
                time::OffsetDateTime::now_utc(),
            )
            .await
        ),
        Err(error) => serde_json::json!({ "failed": error.to_string() }),
    };
    println!(
        "{}",
        serde_json::json!({ "job": "workspace-teardown", "result": result, "objects": objects })
    );
    buckets.map(drop)
}

/// The buckets a workspace's objects sit in: the file buckets under
/// `workspaces/<ref>/` and the modules' own roots, WeldMail's bucket (raw MIME and quarantined
/// attachments, `mail/<ref>/`) and WeldPanel's recordings and heatmap
/// snapshots in the panel bucket (`<tier>/<ref>/`, `snapshots/<ref>/`).
pub(crate) async fn purge_buckets(
    config: &Config,
) -> Result<Vec<weldsuite_core_onboarding::PurgeBucket>, Box<dyn std::error::Error>> {
    use weldsuite_core_onboarding::PurgeBucket;
    let (private, public) = crate::infra::file_stores(&config.infra).await?;
    let mut buckets: Vec<PurgeBucket> = [("private", private), ("public", public)]
        .into_iter()
        .filter_map(|(name, store)| store.map(|store| PurgeBucket::files(name, store)))
        .collect();
    let mut problems = Vec::new();
    let inbound = crate::consume::MailInboundConfig::from_lookup(
        &|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()),
        &mut problems,
    );
    if !problems.is_empty() {
        return Err(problems.join("; ").into());
    }
    if let Some(inbound) = inbound {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(120))
            .build()?;
        buckets.push(PurgeBucket::with_roots(
            "mail",
            Arc::new(weldsuite_adapters_oss::S3FileStore::new(
                &inbound.mail,
                client,
            )?),
            weldsuite_core_onboarding::MAIL_ROOTS,
        ));
    }
    if let Some(panel) = &config.infra.panel {
        let replays = weldsuite_panel::PanelBucketReplays::new(
            Arc::new(panel.file_store()?) as Arc<dyn weldsuite_ports::DynFileStore>
        );
        buckets.push(PurgeBucket::with_roots(
            "panel-replays",
            Arc::new(replays),
            crate::panel_maintenance::REPLAY_ROOTS,
        ));
    }
    Ok(buckets)
}

#[cfg(test)]
mod tests {
    use super::JOBS;

    /// The keys of a values file's `cron.jobs`: four spaces in, under
    /// `  jobs:` under the top-level `cron:`.
    fn values_jobs(values: &str) -> Vec<&str> {
        let mut jobs = Vec::new();
        let (mut in_cron, mut in_jobs) = (false, false);
        for line in values.lines() {
            let key = line.trim_start();
            if key.is_empty() || key.starts_with('#') {
                continue;
            }
            match line.len() - key.len() {
                0 => (in_cron, in_jobs) = (key.starts_with("cron:"), false),
                2 if in_cron => in_jobs = key.starts_with("jobs:"),
                4 if in_jobs => jobs.extend(key.split_once(':').map(|(name, _)| name)),
                _ => {}
            }
        }
        jobs
    }

    /// The job names the dispatch in `main` has an arm for.
    fn dispatched_jobs() -> Vec<&'static str> {
        let source = include_str!("cron.rs");
        let start = source.find("    let run = async {").expect("the dispatch");
        let end = start
            + source[start..]
                .find("            other =>")
                .expect("its last arm");
        source[start..end]
            .lines()
            .filter_map(|line| line.split_once("=>").map(|(pattern, _)| pattern))
            .flat_map(|pattern| pattern.split('"').skip(1).step_by(2))
            .collect()
    }

    #[test]
    fn unused_free_workspaces_are_deleted_only_when_told_to() {
        for off in [None, Some(""), Some("false")] {
            assert_eq!(super::unused_free_deletion(off), Ok(false), "{off:?}");
        }
        assert_eq!(super::unused_free_deletion(Some("true")), Ok(true));
        assert!(super::unused_free_deletion(Some("1")).is_err());
    }

    #[test]
    fn every_listed_job_has_an_arm_and_every_arm_is_listed() {
        let mut listed = JOBS.to_vec();
        listed.sort_unstable();
        let mut dispatched = dispatched_jobs();
        dispatched.sort_unstable();
        assert_eq!(listed, dispatched);
    }

    /// A `CronJob` runs `weldsuite cron <its cron.jobs key>`; one the binary
    /// doesn't list fails on every run with the usage text.
    #[test]
    fn chart_jobs_are_known() {
        for (file, values) in [
            (
                "helm/weldsuite/values.yaml",
                include_str!("../../../deploy/helm/weldsuite/values.yaml"),
            ),
            (
                "helm/weldsuite/ci/test-values.yaml",
                include_str!("../../../deploy/helm/weldsuite/ci/test-values.yaml"),
            ),
            (
                "flux/apps/eu/values/weldsuite.yaml",
                include_str!("../../../deploy/flux/apps/eu/values/weldsuite.yaml"),
            ),
        ] {
            let jobs = values_jobs(values);
            assert!(!jobs.is_empty(), "{file}: no cron.jobs");
            for job in jobs {
                assert!(
                    JOBS.contains(&job),
                    "{file}: cron.jobs.{job} is not a `weldsuite cron` job (cron::JOBS)"
                );
            }
        }
    }
}
