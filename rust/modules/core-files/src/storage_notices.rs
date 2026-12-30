//! Tells people that their workspace's storage fills up, and turns deferring
//! new mail on and off ([`weldsuite_core_domain::storage_notice`] has the
//! rules): `weldsuite cron storage-notices`, hourly.
//!
//! Each run first takes in the workspaces that came onto a plan for private
//! people since the last one, then looks at those whose look is due in
//! master's due index: only their databases are opened. A workspace on a plan
//! for work is there only while it is filling up, put there by an upload.

use std::sync::Arc;

use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect, QueryTrait,
};
use serde::Serialize;
use time::{Duration, OffsetDateTime};
use weldsuite_core_domain::storage_notice::{
    LOOK_KIND, Notice, StorageState, load_state, look_again, look_again_at_work, save_state,
};
use weldsuite_core_domain::storage_quota::{StoredKinds, storage_limit, stored_kinds};
use weldsuite_db::due_index::{insert_due, run_sweep};
use weldsuite_db::{PgPool, orm, plan_is_personal, utc_timestamp};
use weldsuite_emails::workspace::{StorageKind, WorkspaceStorage, storage};
use weldsuite_emails::{
    EmailBrand, EmailLocale, SystemEmail, send_system_email, workspace_app_url,
};
use weldsuite_i18n::Locale;
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_ports::DynSystemMail;
use weldsuite_schema::master::{plans, workspace_due_index, workspaces};
use weldsuite_schema::tenant::{
    pending_uploads, user_preferences, workspace_members, workspace_settings,
};

use crate::TenantDatabases;

/// Workspaces taken in and looked at per run; the rest wait for the next.
const BATCH: u64 = 500;

/// A workspace that could not be looked at is tried again after this.
const RETRY_AFTER: Duration = Duration::hours(1);

/// Where there is something to delete.
const MAKE_SPACE_PATH: &str = "/welddrive";
/// Where a workspace on a plan for work sees its storage and buys more.
const MORE_SPACE_PATH: &str = "/settings/billing";

type SweepError = Box<dyn std::error::Error + Send + Sync>;

/// What a run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct StorageNoticesReport {
    /// Workspaces that are looked at from now on.
    pub added: usize,
    pub due: usize,
    pub processed: usize,
    pub failed: usize,
}

/// What the job needs.
pub struct StorageNotices {
    pub master: PgPool,
    pub tenants: TenantDatabases,
    pub notifier: Notifier,
    /// Without it, or without the platform's address, members are only told
    /// in the app.
    pub mail: Option<Arc<dyn DynSystemMail>>,
    pub app_url: Option<String>,
}

impl std::fmt::Debug for StorageNotices {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StorageNotices")
            .field("mail", &self.mail.is_some())
            .field("app_url", &self.app_url)
            .finish_non_exhaustive()
    }
}

struct Workspace {
    id: String,
    name: String,
    clerk_org_id: Option<String>,
    /// On a plan for private people, not one for work.
    personal: bool,
}

impl Workspace {
    fn path(&self) -> &'static str {
        if self.personal {
            MAKE_SPACE_PATH
        } else {
            MORE_SPACE_PATH
        }
    }
}

/// Someone to tell, in their language.
struct Member {
    user_id: String,
    email: Option<String>,
    language: Option<String>,
}

impl StorageNotices {
    /// One run at `now`. One workspace's failure never stops the others.
    pub async fn run(&self, now: OffsetDateTime) -> Result<StorageNoticesReport, DbErr> {
        let added = self.take_in(now).await?;
        let limit = i64::try_from(BATCH).unwrap_or(i64::MAX);
        let result = run_sweep(
            &self.master,
            LOOK_KIND,
            now,
            limit,
            Some(RETRY_AFTER),
            |workspace_id, now| async move { self.look(&workspace_id, now).await },
        )
        .await;
        Ok(StorageNoticesReport {
            added,
            due: result.due,
            processed: result.processed,
            failed: result.failed,
        })
    }

    /// Gives every workspace on a plan for private people its first look.
    async fn take_in(&self, now: OffsetDateTime) -> Result<usize, DbErr> {
        let db = orm(&self.master);
        let personal: Vec<String> = plans::Entity::find()
            .select_only()
            .columns([plans::Column::Id, plans::Column::Features])
            .into_tuple::<(String, Option<serde_json::Value>)>()
            .all(&db)
            .await?
            .into_iter()
            .filter(|(_, features)| plan_is_personal(features.as_ref()))
            .map(|(id, _)| id)
            .collect();
        if personal.is_empty() {
            return Ok(0);
        }
        let known = workspace_due_index::Entity::find()
            .select_only()
            .column(workspace_due_index::Column::WorkspaceId)
            .filter(workspace_due_index::Column::Kind.eq(LOOK_KIND))
            .into_query();
        let new: Vec<String> = workspaces::Entity::find()
            .select_only()
            .column(workspaces::Column::Id)
            .filter(workspaces::Column::PlanId.is_in(personal))
            .filter(workspaces::Column::DeletedAt.is_null())
            .filter(workspaces::Column::Id.not_in_subquery(known))
            .limit(BATCH)
            .into_tuple()
            .all(&db)
            .await?;
        for workspace_id in &new {
            insert_due(&self.master, LOOK_KIND, workspace_id, now).await?;
        }
        Ok(new.len())
    }

    /// Looks at one workspace; when to look again, `None` for never.
    async fn look(
        &self,
        workspace_id: &str,
        now: OffsetDateTime,
    ) -> Result<Option<OffsetDateTime>, SweepError> {
        let before = load_state(&self.master, workspace_id).await?;
        let Some(workspace) = self.workspace(workspace_id).await? else {
            self.forget(workspace_id, &before, now).await?;
            return Ok(None);
        };
        let limit = storage_limit(&self.master, workspace_id).await?;
        let Some(limit) = limit.filter(|limit| *limit > 0) else {
            self.forget(workspace_id, &before, now).await?;
            return Ok(workspace.personal.then(|| now + Duration::days(1)));
        };
        let tenant = (self.tenants)(workspace_id.to_owned()).await?;
        let kinds = {
            let mut conn = tenant.acquire().await?;
            stored_kinds(&mut conn).await?
        };
        let used = kinds.bytes().total();
        let mut after = before.next(used, limit, now);
        if !workspace.personal {
            after = after.at_work();
        }
        let notice = before.notice(&after);
        let holds_mail = after.deferred && !before.deferred;
        if notice.is_some() || holds_mail {
            let members = members(&tenant, workspace.personal).await?;
            if let Some(notice) = notice {
                let sizes = Sizes { used, limit, kinds };
                if self.email(&workspace, &members, notice, &sizes).await {
                    let text = notice_text(notice);
                    self.notify(&tenant, &workspace, &members, text, &sizes)
                        .await;
                } else {
                    // Nobody was reached: told again at the next look.
                    after.told_filling = before.told_filling;
                    after.told_almost_full = before.told_almost_full;
                }
            }
            if holds_mail {
                let sizes = Sizes { used, limit, kinds };
                self.notify(&tenant, &workspace, &members, "mailDeferred", &sizes)
                    .await;
            }
        }
        save_state(&self.master, workspace_id, &before, &after, now).await?;
        if workspace.personal {
            return Ok(Some(look_again(used, limit, now)));
        }
        // An upload brings the look forward before its bytes arrive: not let
        // go until it did, or this would be the only look at it.
        let arriving = pending_uploads::Entity::find()
            .filter(pending_uploads::Column::ExpiresAt.gt(utc_timestamp(now)))
            .count(&orm(&tenant))
            .await?;
        Ok(look_again_at_work(used, limit, now)
            .or_else(|| (arriving > 0).then(|| now + Duration::hours(1))))
    }

    async fn forget(
        &self,
        workspace_id: &str,
        before: &StorageState,
        now: OffsetDateTime,
    ) -> Result<(), DbErr> {
        let nothing = StorageState::default();
        save_state(&self.master, workspace_id, before, &nothing, now).await
    }

    /// The workspace, when it is there and has a plan.
    async fn workspace(&self, workspace_id: &str) -> Result<Option<Workspace>, DbErr> {
        let db = orm(&self.master);
        let row: Option<(String, Option<String>, Option<String>)> =
            workspaces::Entity::find_by_id(workspace_id.to_owned())
                .select_only()
                .columns([
                    workspaces::Column::Name,
                    workspaces::Column::ClerkOrgId,
                    workspaces::Column::PlanId,
                ])
                .filter(workspaces::Column::DeletedAt.is_null())
                .into_tuple()
                .one(&db)
                .await?;
        let Some((name, clerk_org_id, Some(plan_id))) = row else {
            return Ok(None);
        };
        let features: Option<Option<serde_json::Value>> = plans::Entity::find_by_id(plan_id)
            .select_only()
            .column(plans::Column::Features)
            .into_tuple()
            .one(&db)
            .await?;
        Ok(Some(Workspace {
            id: workspace_id.to_owned(),
            name,
            clerk_org_id: clerk_org_id.filter(|org| !org.is_empty()),
            personal: plan_is_personal(features.flatten().as_ref()),
        }))
    }

    /// Emails `members`. `false` when nothing went out and it is worth
    /// trying again: an address that is refused is not.
    async fn email(
        &self,
        workspace: &Workspace,
        members: &[Member],
        notice: Notice,
        sizes: &Sizes,
    ) -> bool {
        let (Some(mail), Some(app_url)) = (&self.mail, self.app_url.as_deref()) else {
            tracing::warn!(
                workspace_id = workspace.id,
                "storage notices: no mail or no platform address, told in the app only"
            );
            return true;
        };
        let url = workspace_app_url(app_url, workspace.clerk_org_id.as_deref(), workspace.path());
        let (mut done, mut failed) = (false, false);
        for member in members {
            let Some(email) = member.email.as_deref().filter(|e| !e.trim().is_empty()) else {
                continue;
            };
            let locale = EmailLocale::resolve([member.language.as_deref()]);
            let message = match message(workspace, notice, sizes, locale, &url) {
                Ok((rendered, brand)) => SystemEmail::to(rendered, brand, email),
                Err(error) => {
                    tracing::error!(%error, "storage notices: the email can't be written");
                    return true;
                }
            };
            match send_system_email(mail.as_ref(), message).await {
                Ok(sent) => {
                    done = true;
                    if !sent.rejected.is_empty() {
                        tracing::warn!(
                            workspace_id = workspace.id,
                            "storage notices: an email was refused"
                        );
                    }
                }
                Err(error) => {
                    failed = true;
                    tracing::warn!(%error, workspace_id = workspace.id, "storage notices: an email was not sent");
                }
            }
        }
        done || !failed
    }

    /// Tells `members` in the app: `drive.storage.<text>`.
    async fn notify(
        &self,
        tenant: &PgPool,
        workspace: &Workspace,
        members: &[Member],
        text: &str,
        sizes: &Sizes,
    ) {
        // The realtime hub: the organization id, else `workspaces.id`.
        let hub = workspace.clerk_org_id.as_ref().unwrap_or(&workspace.id);
        for member in members {
            let locale = Locale::resolve([member.language.as_deref()]);
            let used = size_text(locale, sizes.used);
            let limit = size_text(locale, sizes.limit);
            let args = [("used", used.as_str()), ("limit", limit.as_str())];
            let line = |part: &str| {
                weldsuite_i18n::tf(locale, &format!("drive.storage.{text}.{part}"), &args)
            };
            let notification = NewNotification {
                workspace_id: hub.clone(),
                clerk_org_id: workspace.clerk_org_id.clone(),
                user_id: member.user_id.clone(),
                title: line("title"),
                body: line("body"),
                category: "system".to_owned(),
                notification_type: "storage".to_owned(),
                entity_type: "workspace".to_owned(),
                entity_id: workspace.id.clone(),
                action_url: workspace.path().to_owned(),
                severity: "warning".to_owned(),
                actor_type: Some("system".to_owned()),
                // The notice has an email of its own.
                exclude_email: true,
                ..NewNotification::default()
            };
            if let Err(error) = create_and_deliver(tenant, &self.notifier, &notification).await {
                tracing::warn!(%error, workspace_id = workspace.id, "storage notices: not told in the app");
            }
        }
    }
}

/// What a workspace uses, in bytes.
struct Sizes {
    used: i64,
    limit: i64,
    kinds: StoredKinds,
}

impl Sizes {
    /// What takes the space, the most first; what takes next to nothing is
    /// left out.
    fn largest(&self) -> Vec<(StorageKind, i64)> {
        let mut kinds = vec![
            (StorageKind::Mail, self.kinds.mail),
            (StorageKind::Photos, self.kinds.photos),
            (StorageKind::Videos, self.kinds.videos),
            (StorageKind::Other, self.kinds.other),
        ];
        kinds.retain(|(_, bytes)| *bytes >= MB);
        kinds.sort_by_key(|(_, bytes)| std::cmp::Reverse(*bytes));
        kinds
    }
}

fn notice_text(notice: Notice) -> &'static str {
    match notice {
        Notice::Filling => "filling",
        Notice::AlmostFull => "almostFull",
    }
}

fn message(
    workspace: &Workspace,
    notice: Notice,
    sizes: &Sizes,
    locale: EmailLocale,
    url: &str,
) -> Result<(weldsuite_emails::RenderedEmail, EmailBrand), weldsuite_emails::EmailError> {
    let numbers = Locale::resolve([Some(locale.as_str())]);
    let brand = EmailBrand::WeldSuite { module: None };
    let almost_full = notice == Notice::AlmostFull;
    let kinds = if almost_full {
        sizes.largest()
    } else {
        Vec::new()
    };
    let rendered = storage(
        locale,
        &brand,
        &WorkspaceStorage {
            workspace_name: workspace.name.clone(),
            almost_full,
            work: !workspace.personal,
            used: size_text(numbers, sizes.used),
            limit: size_text(numbers, sizes.limit),
            kinds: kinds
                .into_iter()
                .map(|(kind, bytes)| (kind.name(locale), size_text(numbers, bytes)))
                .collect(),
            url: url.to_owned(),
        },
    )?;
    Ok((rendered, brand))
}

const MB: i64 = 1024 * 1024;
const GB: i64 = 1024 * MB;

/// `4.8 GB` (`4,8 GB` in Dutch), `5 GB`, `512 MB`: rounded down, so what is
/// not full yet never reads as full.
fn size_text(locale: Locale, bytes: i64) -> String {
    if bytes < GB {
        return format!("{} MB", bytes / MB);
    }
    let whole = weldsuite_i18n::format::integer(locale, bytes / GB);
    match (bytes % GB) * 10 / GB {
        0 => format!("{whole} GB"),
        tenth => {
            let (_, decimal) = weldsuite_i18n::format::separators(locale);
            format!("{whole}{decimal}{tenth} GB")
        }
    }
}

/// The active members, each with their own language, else the workspace's:
/// `everyone`, or the owners and admins, who can buy storage.
async fn members(tenant: &PgPool, everyone: bool) -> Result<Vec<Member>, DbErr> {
    let db = orm(tenant);
    let mut people = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::UserId,
            workspace_members::Column::Email,
        ])
        .filter(workspace_members::Column::Status.eq("ACTIVE"))
        .filter(workspace_members::Column::MemberType.ne("agent"))
        .filter(workspace_members::Column::DeletedAt.is_null())
        .filter(workspace_members::Column::UserId.ne(""));
    if !everyone {
        people = people.filter(workspace_members::Column::Role.is_in(["OWNER", "ADMIN"]));
    }
    let people: Vec<(String, Option<String>)> = people.into_tuple().all(&db).await?;
    let own: Vec<(String, String)> = user_preferences::Entity::find()
        .select_only()
        .columns([
            user_preferences::Column::UserId,
            user_preferences::Column::Language,
        ])
        .into_tuple()
        .all(&db)
        .await?;
    let shared: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    let shared = shared.flatten();
    Ok(people
        .into_iter()
        .map(|(user_id, email)| Member {
            language: own
                .iter()
                .find(|(user, _)| *user == user_id)
                .map(|(_, language)| language.clone())
                .or_else(|| shared.clone()),
            user_id,
            email,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_read_as_the_app_writes_them() {
        let dutch = Locale::parse("nl").expect("nl");
        assert_eq!(size_text(Locale::default(), 5 * GB), "5 GB");
        assert_eq!(size_text(Locale::default(), 5 * GB - 1), "4.9 GB");
        assert_eq!(size_text(dutch, 5 * GB - 1), "4,9 GB");
        assert_eq!(size_text(dutch, 2048 * GB), "2.048 GB");
        assert_eq!(size_text(dutch, 512 * MB), "512 MB");
    }

    #[test]
    fn what_takes_the_most_space_comes_first() {
        let sizes = Sizes {
            used: 0,
            limit: 0,
            kinds: StoredKinds {
                mail: 3 * MB,
                photos: 0,
                videos: 9 * MB,
                other: 10,
            },
        };
        assert_eq!(
            sizes.largest(),
            [(StorageKind::Videos, 9 * MB), (StorageKind::Mail, 3 * MB)]
        );
    }

    #[test]
    fn every_notice_has_its_text() {
        for text in ["filling", "almostFull", "mailDeferred"] {
            for part in ["title", "body"] {
                let key = format!("drive.storage.{text}.{part}");
                assert!(
                    weldsuite_i18n::lookup(Locale::default(), &key).is_some(),
                    "{key}"
                );
            }
        }
    }
}
