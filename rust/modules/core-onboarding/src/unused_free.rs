//! The clean-up of unused workspaces on the free plan of private people
//! (`personal-free`): one nobody has used for a year is deleted, after two
//! emails to its members, 60 and 14 days before.
//!
//! Part of the daily `workspace-deletion` cron, and off until
//! `UNUSED_FREE_DELETION` says otherwise: off, it only counts what is due.
//!
//! When a workspace was last used is in the master's due index
//! ([`weldsuite_db::unused_free`]), so nothing opens tenant databases to find
//! the unused ones. A workspace's own database is opened once per warning, for
//! the language to write it in.
//!
//! Two rows of the due index hold where a workspace is. **Next look**
//! ([`KIND`]) is what the sweep lists, **deletion** ([`DELETE_KIND`]) is the
//! date its members were told:
//!
//! | Next look is due, and the deletion is | |
//! |---|---|
//! | missing, or before the next look | first warning; deletion in 60 days, next look 14 days before it |
//! | after the next look | last warning; next look on the deletion's date, which is at least 14 days away |
//! | on the same moment | deleted |
//!
//! A use moves the next look 10 months on, past any deletion, which is how one
//! visit calls it off. Every step stores the next look only if nobody did
//! that meanwhile, and a workspace whose warning can't be delivered isn't
//! deleted: the warning is tried again the next day. A workspace that was
//! already unused for years when this is turned on gets both warnings first,
//! like any other.
//!
//! Deleting is what `sweep_scheduled_deletions` does with a workspace past its
//! date: the organization goes, the workspace is marked deleted, and the
//! teardown and the object purge take it from there.

use std::sync::Arc;

use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, FromQueryResult, JoinType, PaginatorTrait, QueryFilter,
    QuerySelect, QueryTrait,
};
use serde::Serialize;
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use weldsuite_core_domain::plan_limits::PERSONAL_FREE_SLUG;
use weldsuite_db::due_index::{DueRow, list_due, read_due, set_due, settle};
use weldsuite_db::unused_free::{DELETE_KIND, FIRST_WARNING_DAYS, KIND, LAST_WARNING_DAYS};
use weldsuite_db::{PgPool, orm};
use weldsuite_emails::workspace::{WorkspaceUnused, unused};
use weldsuite_emails::{EmailBrand, EmailLocale, SystemEmail, format_date, send_system_email};
use weldsuite_ports::{DynSystemMail, Identity};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{plans, user_workspaces, users, workspace_due_index, workspaces};
use weldsuite_schema::tenant::workspace_settings;

use crate::TenantDatabases;
use crate::onboard::PERSONAL_AUDIENCE;
use crate::sweeps::delete_one;

/// Workspaces handled per run; the rest wait for the next day.
const BATCH_LIMIT: i64 = 200;

/// A workspace that could not be handled is looked at again after this.
const RETRY_AFTER: Duration = Duration::days(1);

type SweepError = Box<dyn std::error::Error + Send + Sync>;

/// What a run did.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedFreeReport {
    /// Whether the clean-up is on. Off, only `due` is filled in.
    pub enabled: bool,
    /// Workspaces whose next step is due, in this run or a later one.
    pub due: u64,
    pub warned: usize,
    pub warned_last: usize,
    pub deleted: usize,
    /// No longer on the free plan of private people, or used meanwhile.
    pub skipped: usize,
    /// Tried again the next day.
    pub postponed: usize,
}

/// What became of one workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Warned,
    WarnedLast,
    Deleted,
    Skipped,
    Postponed,
}

/// What the clean-up needs.
pub struct UnusedFreeSweep {
    pub master: PgPool,
    pub identity: Arc<dyn Identity>,
    /// Without it nobody can be warned, so nothing is deleted.
    pub mail: Option<Arc<dyn DynSystemMail>>,
    pub tenants: TenantDatabases,
    /// The platform's address, where people sign in.
    pub app_url: Option<String>,
    /// `UNUSED_FREE_DELETION`.
    pub enabled: bool,
}

impl std::fmt::Debug for UnusedFreeSweep {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UnusedFreeSweep")
            .field("mail", &self.mail.is_some())
            .field("app_url", &self.app_url)
            .field("enabled", &self.enabled)
            .finish_non_exhaustive()
    }
}

/// A listed workspace, as far as the clean-up looks at it.
#[derive(Debug, FromQueryResult)]
struct Candidate {
    id: String,
    name: String,
    clerk_org_id: Option<String>,
    scheduled_deletion_at: Option<time::PrimitiveDateTime>,
}

impl UnusedFreeSweep {
    /// One run at `now`. One workspace's failure never stops the others.
    pub async fn run(&self, now: OffsetDateTime) -> Result<UnusedFreeReport, DbErr> {
        let mut report = UnusedFreeReport {
            enabled: self.enabled,
            due: count_due(&self.master, now).await?,
            ..UnusedFreeReport::default()
        };
        if !self.enabled {
            return Ok(report);
        }
        for row in list_due(&self.master, KIND, now, BATCH_LIMIT).await? {
            let step = match self.step(&row, now).await {
                Ok(step) => step,
                Err(error) => {
                    tracing::error!(%error, workspace_id = row.workspace_id, "unused free workspaces: failed");
                    self.postpone(&row, now).await;
                    Step::Postponed
                }
            };
            match step {
                Step::Warned => report.warned += 1,
                Step::WarnedLast => report.warned_last += 1,
                Step::Deleted => report.deleted += 1,
                Step::Skipped => report.skipped += 1,
                Step::Postponed => report.postponed += 1,
            }
        }
        Ok(report)
    }

    async fn step(&self, row: &DueRow, now: OffsetDateTime) -> Result<Step, SweepError> {
        let Some(workspace) = candidate(&self.master, &row.workspace_id).await? else {
            // Back on the free plan later, it is tracked again from then.
            settle(&self.master, KIND, row, None).await?;
            self.forget_deletion(&row.workspace_id).await?;
            return Ok(Step::Skipped);
        };
        // Somebody asked for its deletion already: that date stands. If they
        // take it back, the clean-up is here still.
        if workspace.scheduled_deletion_at.is_some() {
            settle(&self.master, KIND, row, Some(now + RETRY_AFTER)).await?;
            return Ok(Step::Skipped);
        }
        let deletion = read_due(&self.master, DELETE_KIND, &row.workspace_id).await?;
        match deletion.map(|deletion| deletion.next_due_at) {
            Some(at) if at == row.next_due_at => self.delete(row, &workspace, now).await,
            Some(at) if at > row.next_due_at => {
                let at = at.max(now + Duration::days(LAST_WARNING_DAYS));
                self.warn(row, &workspace, at, true, now).await
            }
            _ => {
                let at = now + Duration::days(FIRST_WARNING_DAYS);
                self.warn(row, &workspace, at, false, now).await
            }
        }
    }

    /// Tells the members, then stores the deletion and the next look at it. The
    /// deletion's date is only stored once they were told.
    async fn warn(
        &self,
        row: &DueRow,
        workspace: &Candidate,
        delete_at: OffsetDateTime,
        last: bool,
        now: OffsetDateTime,
    ) -> Result<Step, SweepError> {
        if !self.tell(workspace, delete_at, last).await? {
            self.postpone(row, now).await;
            return Ok(Step::Postponed);
        }
        let next = if last {
            delete_at
        } else {
            delete_at - Duration::days(LAST_WARNING_DAYS)
        };
        if !settle(&self.master, KIND, row, Some(next)).await? {
            return Ok(Step::Skipped);
        }
        // Not stored, the next look finds no date and starts over with the
        // first warning.
        set_due(&self.master, DELETE_KIND, &workspace.id, delete_at).await;
        Ok(if last { Step::WarnedLast } else { Step::Warned })
    }

    async fn delete(
        &self,
        row: &DueRow,
        workspace: &Candidate,
        now: OffsetDateTime,
    ) -> Result<Step, SweepError> {
        // Claimed first: a use since the row was listed keeps the workspace.
        // The row stays until the workspace is gone, a day on, so a use while
        // the deletion fails is still noted and calls it off.
        let again = now + RETRY_AFTER;
        if !settle(&self.master, KIND, row, Some(again)).await? {
            return Ok(Step::Skipped);
        }
        let org = workspace
            .clerk_org_id
            .as_deref()
            .filter(|org| !org.is_empty());
        match delete_one(&self.master, &self.identity, &workspace.id, org).await {
            Ok(true) => {
                self.forget(&workspace.id).await?;
                tracing::info!(workspace_id = workspace.id, "unused free workspace deleted");
                return Ok(Step::Deleted);
            }
            // Its database is being moved.
            Ok(false) => {}
            Err(error) => {
                tracing::error!(%error, workspace_id = workspace.id, "unused free workspaces: not deleted");
            }
        }
        // The two rows meet again then, unless a use moved the other one.
        set_due(&self.master, DELETE_KIND, &workspace.id, again).await;
        Ok(Step::Postponed)
    }

    /// Emails every member; whether one of them could be reached.
    async fn tell(
        &self,
        workspace: &Candidate,
        delete_at: OffsetDateTime,
        last: bool,
    ) -> Result<bool, SweepError> {
        let (Some(mail), Some(app_url)) = (&self.mail, self.app_url.as_deref()) else {
            tracing::warn!(
                workspace_id = workspace.id,
                "unused free workspaces: no mail or no platform address, nobody is warned"
            );
            return Ok(false);
        };
        let people = member_emails(&self.master, &workspace.id).await?;
        if people.is_empty() {
            tracing::warn!(
                workspace_id = workspace.id,
                "unused free workspaces: nobody to warn"
            );
            return Ok(false);
        }
        let language = self.language(&workspace.id).await;
        let locale = EmailLocale::resolve([language.as_deref()]);
        let brand = EmailBrand::WeldSuite { module: None };
        let rendered = unused(
            locale,
            &brand,
            &WorkspaceUnused {
                workspace_name: workspace.name.clone(),
                date: format_date(&delete_at.format(&Rfc3339)?, locale, "Europe/Amsterdam")?,
                last,
                url: app_url.to_owned(),
            },
        )?;
        let mut reached = false;
        for email in people {
            let message = SystemEmail::to(rendered.clone(), brand.clone(), &email);
            match send_system_email(mail.as_ref(), message).await {
                Ok(sent) if sent.rejected.is_empty() => reached = true,
                Ok(_) => tracing::warn!(
                    workspace_id = workspace.id,
                    "unused free workspaces: a warning was refused"
                ),
                Err(error) => {
                    tracing::warn!(%error, workspace_id = workspace.id, "unused free workspaces: a warning was not sent");
                }
            }
        }
        Ok(reached)
    }

    /// The workspace's language, from its own database; `None` (English) when
    /// it can't be read.
    async fn language(&self, workspace_id: &str) -> Option<String> {
        let read = async {
            let db = (self.tenants)(workspace_id.to_owned()).await?;
            workspace_settings::Entity::find()
                .select_only()
                .column(workspace_settings::Column::Language)
                .filter(workspace_settings::Column::DeletedAt.is_null())
                .into_tuple::<Option<String>>()
                .one(&orm(&db))
                .await
                .map(Option::flatten)
                .map_err(|error| error.to_string())
        };
        read.await.unwrap_or_else(|error| {
            tracing::warn!(error, workspace_id, "unused free workspaces: no language");
            None
        })
    }

    /// Looks at the workspace again a day later. A deletion it was told about
    /// keeps its date.
    async fn postpone(&self, row: &DueRow, now: OffsetDateTime) {
        let again = async {
            let deletion = read_due(&self.master, DELETE_KIND, &row.workspace_id).await?;
            let mut next = now + RETRY_AFTER;
            if let Some(deletion) = deletion {
                // Two rows on the same moment mean the last warning went out.
                // A retry keeps that as it is: both move, or neither meets
                // the other.
                if deletion.next_due_at == row.next_due_at {
                    set_due(&self.master, DELETE_KIND, &row.workspace_id, next).await;
                } else if deletion.next_due_at > row.next_due_at {
                    next = next.min(deletion.next_due_at - Duration::seconds(1));
                }
            }
            settle(&self.master, KIND, row, Some(next)).await
        };
        if let Err(error) = again.await {
            tracing::warn!(%error, workspace_id = row.workspace_id, "unused free workspaces: could not postpone");
        }
    }

    /// Drops both rows of a workspace that is gone.
    async fn forget(&self, workspace_id: &str) -> Result<(), DbErr> {
        workspace_due_index::Entity::delete_many()
            .filter(workspace_due_index::Column::Kind.is_in([KIND, DELETE_KIND]))
            .filter(workspace_due_index::Column::WorkspaceId.eq(workspace_id))
            .exec(&orm(&self.master))
            .await
            .map(drop)
    }

    async fn forget_deletion(&self, workspace_id: &str) -> Result<(), DbErr> {
        workspace_due_index::Entity::delete_by_id((DELETE_KIND.to_owned(), workspace_id.to_owned()))
            .exec(&orm(&self.master))
            .await
            .map(drop)
    }
}

async fn count_due(master: &PgPool, now: OffsetDateTime) -> Result<u64, DbErr> {
    workspace_due_index::Entity::find()
        .filter(workspace_due_index::Column::Kind.eq(KIND))
        .filter(workspace_due_index::Column::NextDueAt.lte(now))
        .count(&orm(master))
        .await
}

/// The workspace, when the clean-up is for it: a private person's, on their
/// free plan, not deleted, not billed by a partner and not given for free by
/// WeldSuite.
async fn candidate(master: &PgPool, workspace_id: &str) -> Result<Option<Candidate>, DbErr> {
    let free_plans = plans::Entity::find()
        .select_only()
        .column(plans::Column::Id)
        .filter(plans::Column::Slug.eq(PERSONAL_FREE_SLUG))
        .into_query();
    workspaces::Entity::find_by_id(workspace_id.to_owned())
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::Name,
            workspaces::Column::ClerkOrgId,
            workspaces::Column::ScheduledDeletionAt,
        ])
        .filter(workspaces::Column::Audience.eq(PERSONAL_AUDIENCE))
        .filter(workspaces::Column::PlanId.in_subquery(free_plans))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::CompGrantedAt.is_null())
        .filter(workspaces::Column::PartnerId.is_null())
        .into_model()
        .one(&orm(master))
        .await
}

/// The addresses of the workspace's active members.
async fn member_emails(master: &PgPool, workspace_id: &str) -> Result<Vec<String>, DbErr> {
    let emails: Vec<String> = user_workspaces::Entity::find()
        .select_only()
        .column(users::Column::Email)
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(users::Entity)
                .from(user_workspaces::Column::UserId)
                .to(users::Column::Id)
                .into(),
        )
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(emails
        .into_iter()
        .filter(|email| !email.trim().is_empty())
        .collect())
}
