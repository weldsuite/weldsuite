//! How many mail addresses and shared mailboxes a plan for private people
//! allows (`limits.counts` of the plan row), checked when one is made. A plan
//! for work isn't held to its counts yet, so [`MailLimits::load`] finds none.
//!
//! - **Addresses** (`mail_accounts`) are the live mailboxes and email groups,
//!   shared ones included.
//! - **Shared mailboxes** (`shared_mailboxes`) are those of the whole
//!   workspace, or assigned to more than one person.
//!
//! A workspace over a limit (its plan became smaller) keeps what it has and
//! adds nothing.

use http::StatusCode;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_core_domain::plan_catalogue::load_private_allowances;
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::access::AccountAccess;
use weldsuite_schema::tenant::{mail_accounts, mail_groups};

use crate::util::{MailError, MailResult, strings};
use crate::{Caller, MailState};

/// The limits of a plan for private people; `None` is unlimited.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MailLimits {
    pub(crate) addresses: Option<i64>,
    pub(crate) shared: Option<i64>,
}

/// Whether more than one person has the mailbox.
pub(crate) fn is_shared_mailbox(access: &AccountAccess) -> bool {
    access.is_shared || access.assigned_user_ids.len() > 1
}

/// 403 `PLAN_LIMIT_REACHED`, naming the count and its limit.
fn reached(count: &str, limit: i64, message: String) -> MailError {
    MailError::api(
        ApiError::new(StatusCode::FORBIDDEN, "PLAN_LIMIT_REACHED", message)
            .with_details(json!({ "count": count, "limit": limit })),
    )
}

impl MailLimits {
    /// The caller's limits; `None` on a plan for work.
    pub(crate) async fn load(state: &MailState, caller: &Caller) -> MailResult<Option<Self>> {
        let Some(master) = caller.bindings.master(state) else {
            return Ok(None);
        };
        let allowances = load_private_allowances(&master, &caller.workspace_id).await?;
        Ok(allowances.map(|allowances| {
            let limit = |key: &str| allowances.counts.get(key).copied();
            Self {
                addresses: limit("mail_accounts"),
                shared: limit("shared_mailboxes"),
            }
        }))
    }

    /// Refuses one more address past the limit.
    pub(crate) async fn room_for_address(&self, caller: &Caller) -> MailResult<()> {
        let Some(limit) = self.addresses else {
            return Ok(());
        };
        let db = orm(&caller.db);
        let mailboxes = mail_accounts::Entity::find()
            .filter(mail_accounts::Column::DeletedAt.is_null())
            .count(&db)
            .await?;
        let groups = mail_groups::Entity::find()
            .filter(mail_groups::Column::DeletedAt.is_null())
            .count(&db)
            .await?;
        if i64::try_from(mailboxes + groups).unwrap_or(i64::MAX) < limit {
            return Ok(());
        }
        Err(reached(
            "mail_accounts",
            limit,
            format!(
                "Your plan's limit for email addresses is {limit}. Delete one or choose a larger plan to add another."
            ),
        ))
    }

    /// Refuses `access` on the mailbox `id` (or a new one) when that makes a
    /// shared mailbox past the limit.
    pub(crate) async fn room_for_access(
        &self,
        caller: &Caller,
        id: Option<&str>,
        access: &AccountAccess,
    ) -> MailResult<()> {
        let Some(limit) = self.shared.filter(|_| is_shared_mailbox(access)) else {
            return Ok(());
        };
        if limit == 0 {
            return Err(reached(
                "shared_mailboxes",
                limit,
                "Shared mailboxes aren't included in your plan.".to_owned(),
            ));
        }
        if shared_mailboxes(caller, id).await? < limit {
            return Ok(());
        }
        Err(reached(
            "shared_mailboxes",
            limit,
            format!(
                "Your plan's limit for shared mailboxes is {limit}. Make another one private first."
            ),
        ))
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
