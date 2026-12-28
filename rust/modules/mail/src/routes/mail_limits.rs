//! How many mail addresses and shared mailboxes a plan allows
//! (`limits.counts` of the plan row, [`weldsuite_core_domain::plan_counts`]),
//! checked when one is made. A plan for private people is always held to
//! them; a plan for work once the install enforces the count.
//!
//! - **Addresses** (`mail_accounts`) are the live mailboxes and email groups,
//!   shared ones included.
//! - **Shared mailboxes** (`shared_mailboxes`) are those of the whole
//!   workspace, or assigned to more than one person.
//!
//! A workspace over a limit (its plan became smaller) keeps what it has and
//! adds nothing.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_core_domain::plan_counts::{Count, PlanCounts, counts_enforce, refusal};
use weldsuite_db::orm;
use weldsuite_mail_domain::access::AccountAccess;
use weldsuite_schema::tenant::{mail_accounts, mail_groups};

use crate::util::{MailError, MailResult, strings};
use crate::{Caller, MailState};

/// The workspace's count limits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MailLimits(PlanCounts);

/// Whether more than one person has the mailbox.
pub(crate) fn is_shared_mailbox(access: &AccountAccess) -> bool {
    access.is_shared || access.assigned_user_ids.len() > 1
}

impl MailLimits {
    /// The caller's limits; `None` without a master database.
    pub(crate) async fn load(state: &MailState, caller: &Caller) -> MailResult<Option<Self>> {
        let Some(master) = caller.bindings.master(state) else {
            return Ok(None);
        };
        Ok(Some(Self(
            PlanCounts::load(&master, &caller.workspace_id).await?,
        )))
    }

    /// A plan for private people, whose `mail_accounts` limit covers every
    /// address; a plan for work limits the free addresses by itself
    /// (`mail_weldmail`).
    pub(crate) fn is_private(&self) -> bool {
        self.0.private
    }

    /// The most addresses the plan allows; `None` is unlimited.
    pub(crate) fn addresses(&self) -> Option<i64> {
        self.0.limit(Count::MailAccounts)
    }

    /// 403 `PLAN_LIMIT_REACHED` when the plan has no room for one more.
    fn check(&self, count: Count, used: i64) -> MailResult<()> {
        match self.0.stops(count, used, counts_enforce()) {
            Some(limit) => Err(MailError::api(refusal(count, limit))),
            None => Ok(()),
        }
    }

    /// Refuses one more address past the limit.
    pub(crate) async fn room_for_address(&self, caller: &Caller) -> MailResult<()> {
        if self.addresses().is_none() {
            return Ok(());
        }
        let db = orm(&caller.db);
        let mailboxes = mail_accounts::Entity::find()
            .filter(mail_accounts::Column::DeletedAt.is_null())
            .count(&db)
            .await?;
        let groups = mail_groups::Entity::find()
            .filter(mail_groups::Column::DeletedAt.is_null())
            .count(&db)
            .await?;
        self.check(
            Count::MailAccounts,
            i64::try_from(mailboxes + groups).unwrap_or(i64::MAX),
        )
    }

    /// Refuses `access` on the mailbox `id` (or a new one) when that makes a
    /// shared mailbox past the limit.
    pub(crate) async fn room_for_access(
        &self,
        caller: &Caller,
        id: Option<&str>,
        access: &AccountAccess,
    ) -> MailResult<()> {
        if self.0.limit(Count::SharedMailboxes).is_none() || !is_shared_mailbox(access) {
            return Ok(());
        }
        self.check(Count::SharedMailboxes, shared_mailboxes(caller, id).await?)
    }
}

/// The live shared mailboxes other than `except`.
async fn shared_mailboxes(caller: &Caller, except: Option<&str>) -> Result<i64, DbErr> {
    let rows: Vec<(String, Option<bool>, Option<Value>)> = mail_accounts::Entity::find()
        .select_only()
        .columns([
            mail_accounts::Column::Id,
            mail_accounts::Column::IsShared,
            mail_accounts::Column::AssignedUserIds,
        ])
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let shared = rows
        .into_iter()
        .filter(|(id, _, _)| Some(id.as_str()) != except)
        .filter(|(_, is_shared, assigned)| {
            is_shared_mailbox(&AccountAccess {
                is_shared: is_shared.unwrap_or(false),
                assigned_user_ids: assigned.as_ref().map(strings).unwrap_or_default(),
            })
        })
        .count();
    Ok(i64::try_from(shared).unwrap_or(i64::MAX))
}
