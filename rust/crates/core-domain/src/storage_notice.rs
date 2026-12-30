//! What happens as a workspace's storage fills up: who is told, and when new
//! mail is turned away for a while. Uploads are [`crate::storage_quota`]'s.
//!
//! On a plan for private people every member is told, and mail can be
//! deferred. On a plan for work the owners and admins are told, and mail
//! always arrives. Such a workspace is first looked at after an upload that
//! leaves it at [`FILLING`]% or more ([`look_soon`]), and no longer once it
//! has space again: one that isn't filling up is never opened for this.
//!
//! | In use | |
//! |---|---|
//! | [`FILLING`]% | a notification and an email, once |
//! | [`ALMOST_FULL`]% | a second email with what takes the space, once |
//! | 100% for [`FULL_FOR`], or [`OVERFULL`]% | new mail is deferred |
//!
//! Deferred is a temporary refusal (4xx) to the sending server, which tries
//! again and tells the sender when it gives up. It ends as soon as less than
//! the limit is in use. Nothing is ever deleted.
//!
//! Where a workspace is in this is kept in master's due index, one row per
//! fact, so that the check for each incoming message reads one row of master
//! and opens no tenant database while all is well:
//!
//! | Kind | Its moment |
//! |---|---|
//! | [`LOOK_KIND`] | when to look at the workspace again |
//! | `storage_told_80`, `storage_told_95` | when its members were told |
//! | `storage_full_since` | since when it has been full |
//! | `storage_mail_deferred` | since when new mail is deferred |

use std::future::Future;
use std::sync::Arc;
use std::time::Duration as CacheTime;

use sea_orm::sea_query::{Expr, ExprTrait};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use time::{Duration, OffsetDateTime};
use weldsuite_db::due_index::{insert_due, read_due};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::DynCache;
use weldsuite_schema::master::workspace_due_index::{self, Column as D};

use crate::storage_quota::{StorageContext, storage_usage};

/// The due index's kind for a workspace's next look.
pub const LOOK_KIND: &str = "storage_look";
const TOLD_FILLING_KIND: &str = "storage_told_80";
const TOLD_ALMOST_FULL_KIND: &str = "storage_told_95";
const FULL_SINCE_KIND: &str = "storage_full_since";
const DEFERRED_KIND: &str = "storage_mail_deferred";

/// Percent of the limit in use at which members are told, first and last.
pub const FILLING: i64 = 80;
pub const ALMOST_FULL: i64 = 95;
/// Percent at which new mail is deferred at once: only mail gets a workspace
/// past its limit.
pub const OVERFULL: i64 = 110;
/// How long a workspace may stay full before new mail is deferred.
pub const FULL_FOR: Duration = Duration::days(30);

/// Use has to drop this many percent below a notice's mark before the notice
/// can be sent again, so use around the mark doesn't repeat it.
const MARGIN: i64 = 5;

/// How long "still full" is believed for incoming mail before the use is
/// added up again: at most this long after space is made, mail arrives again.
const STILL_FULL_FOR: CacheTime = CacheTime::from_mins(1);

/// What to tell the members.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    Filling,
    AlmostFull,
}

/// Where a workspace is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StorageState {
    pub told_filling: bool,
    pub told_almost_full: bool,
    pub full_since: Option<OffsetDateTime>,
    /// New mail is deferred.
    pub deferred: bool,
}

impl StorageState {
    /// The notice that `next` has and this state doesn't. A workspace that
    /// fills up in one go gets the last one only.
    pub fn notice(&self, next: &Self) -> Option<Notice> {
        if next.told_almost_full && !self.told_almost_full {
            Some(Notice::AlmostFull)
        } else if next.told_filling && !self.told_filling {
            Some(Notice::Filling)
        } else {
            None
        }
    }

    /// The same on a plan for work, where new mail is never deferred.
    #[must_use]
    pub fn at_work(self) -> Self {
        Self {
            full_since: None,
            deferred: false,
            ..self
        }
    }

    /// The state at `now`, with `used` of `limit` bytes in use.
    #[must_use]
    pub fn next(&self, used: i64, limit: i64, now: OffsetDateTime) -> Self {
        let told = |before: bool, mark: i64| {
            reaches(used, limit, if before { mark - MARGIN } else { mark })
        };
        let full_since = reaches(used, limit, 100).then(|| self.full_since.unwrap_or(now));
        Self {
            told_filling: told(self.told_filling, FILLING),
            told_almost_full: told(self.told_almost_full, ALMOST_FULL),
            full_since,
            deferred: full_since.is_some_and(|since| {
                self.deferred || reaches(used, limit, OVERFULL) || since + FULL_FOR <= now
            }),
        }
    }
}

/// Whether `used` is at least `percent` of `limit`.
fn reaches(used: i64, limit: i64, percent: i64) -> bool {
    i128::from(used) * 100 >= i128::from(limit) * i128::from(percent)
}

/// When to look at the workspace again: the fuller, the sooner. An upload
/// into one that is filling up brings the look forward ([`look_soon`]); only
/// mail can fill it unseen until then.
pub fn look_again(used: i64, limit: i64, now: OffsetDateTime) -> OffsetDateTime {
    let wait = if reaches(used, limit, ALMOST_FULL - MARGIN) {
        Duration::hours(1)
    } else if reaches(used, limit, 50) {
        Duration::hours(6)
    } else {
        Duration::days(1)
    };
    now + wait
}

/// [`look_again`] on a plan for work: daily while a notice may have to be
/// taken back, else `None`, until an upload fills it up again.
pub fn look_again_at_work(used: i64, limit: i64, now: OffsetDateTime) -> Option<OffsetDateTime> {
    reaches(used, limit, FILLING - MARGIN).then(|| now + Duration::days(1))
}

/// Reads a workspace's state.
pub async fn load_state(master: &PgPool, workspace_id: &str) -> Result<StorageState, DbErr> {
    let rows = workspace_due_index::Entity::find()
        .filter(D::WorkspaceId.eq(workspace_id))
        .filter(D::Kind.is_in([
            TOLD_FILLING_KIND,
            TOLD_ALMOST_FULL_KIND,
            FULL_SINCE_KIND,
            DEFERRED_KIND,
        ]))
        .all(&orm(master))
        .await?;
    let at = |kind: &str| {
        rows.iter()
            .find(|row| row.kind == kind)
            .map(|row| row.next_due_at)
    };
    Ok(StorageState {
        told_filling: at(TOLD_FILLING_KIND).is_some(),
        told_almost_full: at(TOLD_ALMOST_FULL_KIND).is_some(),
        full_since: at(FULL_SINCE_KIND),
        deferred: at(DEFERRED_KIND).is_some(),
    })
}

/// Stores what changed between two states.
pub async fn save_state(
    master: &PgPool,
    workspace_id: &str,
    before: &StorageState,
    after: &StorageState,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let mut over = Vec::new();
    for (kind, was, is) in [
        (TOLD_FILLING_KIND, before.told_filling, after.told_filling),
        (
            TOLD_ALMOST_FULL_KIND,
            before.told_almost_full,
            after.told_almost_full,
        ),
        (
            FULL_SINCE_KIND,
            before.full_since.is_some(),
            after.full_since.is_some(),
        ),
        (DEFERRED_KIND, before.deferred, after.deferred),
    ] {
        match (was, is) {
            (false, true) => {
                insert_due(master, kind, workspace_id, now).await?;
            }
            (true, false) => over.push(kind),
            _ => {}
        }
    }
    if over.is_empty() {
        return Ok(());
    }
    workspace_due_index::Entity::delete_many()
        .filter(D::WorkspaceId.eq(workspace_id))
        .filter(D::Kind.is_in(over))
        .exec(&orm(master))
        .await
        .map(drop)
}

/// An upload left `used` of `limit` bytes in use: a workspace that is filling
/// up is looked at in the next run. Best effort.
pub(crate) async fn look_soon(master: &PgPool, workspace_id: &str, used: i64, limit: i64) {
    if !reaches(used, limit, FILLING) {
        return;
    }
    let moved = workspace_due_index::Entity::update_many()
        .col_expr(D::NextDueAt, Expr::current_timestamp())
        .col_expr(D::UpdatedAt, Expr::current_timestamp())
        .col_expr(D::Version, Expr::col(D::Version).add(1))
        .filter(D::Kind.eq(LOOK_KIND))
        .filter(D::WorkspaceId.eq(workspace_id))
        .filter(Expr::col(D::NextDueAt).gt(Expr::current_timestamp()))
        .exec(&orm(master))
        .await;
    let looked = match moved {
        // Due already, or (on a plan for work) not looked at until now.
        Ok(moved) if moved.rows_affected == 0 => {
            let now = weldsuite_db::utc_now().assume_utc();
            insert_due(master, LOOK_KIND, workspace_id, now)
                .await
                .map(drop)
        }
        Ok(_) => Ok(()),
        Err(error) => Err(error),
    };
    if let Err(error) = looked {
        tracing::warn!(%error, workspace_id, "[storage] the next look wasn't brought forward");
    }
}

/// Whether new mail for the workspace is to be deferred now. One read of
/// master while it isn't; while it is, the use is added up again (at most
/// once per [`STILL_FULL_FOR`]) and deferring ends once there is space.
///
/// `tenant` opens the workspace's own database.
///
/// # Errors
/// When it can't be told; the caller accepts the mail then.
pub async fn mail_deferred<F, Fut>(
    master: &PgPool,
    cache: Option<&Arc<dyn DynCache>>,
    workspace_id: &str,
    tenant: F,
) -> Result<bool, String>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<PgPool, String>>,
{
    let text = |error: DbErr| error.to_string();
    if read_due(master, DEFERRED_KIND, workspace_id)
        .await
        .map_err(text)?
        .is_none()
    {
        return Ok(false);
    }
    let still_full = format!("storage:mail-deferred:{workspace_id}");
    if let Some(cache) = cache
        && let Ok(Some(_)) = cache.get_boxed(&still_full).await
    {
        return Ok(true);
    }
    let tenant = tenant().await?;
    let usage = storage_usage(StorageContext {
        master,
        tenant: &tenant,
        cache,
        workspace_id,
    })
    .await
    .map_err(text)?;
    if usage
        .limit
        .is_some_and(|limit| reaches(usage.stored.total(), limit, 100))
    {
        if let Some(cache) = cache
            && let Err(error) = cache
                .put_boxed(&still_full, "1", Some(STILL_FULL_FOR))
                .await
        {
            tracing::warn!(%error, "[storage] remembering a full mailbox failed");
        }
        return Ok(true);
    }
    // There is space again. The next look tidies up the rest.
    let before = StorageState {
        full_since: Some(OffsetDateTime::UNIX_EPOCH),
        deferred: true,
        ..StorageState::default()
    };
    save_state(
        master,
        workspace_id,
        &before,
        &StorageState::default(),
        weldsuite_db::utc_now().assume_utc(),
    )
    .await
    .map_err(text)?;
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: i64 = 5 * 1024 * 1024 * 1024;
    const DAY: Duration = Duration::days(1);

    fn percent(percent: i64) -> i64 {
        (LIMIT * percent + 99) / 100
    }

    fn at(day: i64) -> OffsetDateTime {
        OffsetDateTime::UNIX_EPOCH + DAY * i32::try_from(day).expect("a day")
    }

    #[test]
    fn each_notice_is_given_once() {
        let empty = StorageState::default();
        assert_eq!(empty.notice(&empty.next(percent(79), LIMIT, at(0))), None);

        let filling = empty.next(percent(80), LIMIT, at(0));
        assert_eq!(empty.notice(&filling), Some(Notice::Filling));
        let more = filling.next(percent(90), LIMIT, at(1));
        assert_eq!(filling.notice(&more), None);

        let almost_full = more.next(percent(95), LIMIT, at(2));
        assert_eq!(more.notice(&almost_full), Some(Notice::AlmostFull));
        assert_eq!(
            almost_full.notice(&almost_full.next(LIMIT, LIMIT, at(3))),
            None
        );
    }

    #[test]
    fn a_workspace_that_fills_up_in_one_go_gets_the_last_notice_only() {
        let empty = StorageState::default();
        let full = empty.next(percent(97), LIMIT, at(0));
        assert_eq!(empty.notice(&full), Some(Notice::AlmostFull));
        assert!(full.told_filling);
        let less = full.next(percent(85), LIMIT, at(1));
        assert_eq!(full.notice(&less), None);
    }

    #[test]
    fn a_notice_comes_again_only_after_the_use_really_dropped() {
        let told = StorageState::default().next(percent(80), LIMIT, at(0));
        let wobble = told.next(percent(78), LIMIT, at(1));
        assert_eq!(wobble.notice(&wobble.next(percent(80), LIMIT, at(2))), None);

        let dropped = wobble.next(percent(60), LIMIT, at(3));
        assert_eq!(dropped, StorageState::default());
        assert_eq!(
            dropped.notice(&dropped.next(percent(80), LIMIT, at(4))),
            Some(Notice::Filling)
        );
    }

    #[test]
    fn mail_is_deferred_after_thirty_full_days() {
        let full = StorageState::default().next(LIMIT, LIMIT, at(0));
        assert_eq!(full.full_since, Some(at(0)));
        assert!(!full.deferred);
        assert!(!full.next(LIMIT, LIMIT, at(29)).deferred);
        assert!(full.next(LIMIT, LIMIT, at(30)).deferred);

        // A day with space starts the thirty days over.
        let space = full.next(LIMIT - 1, LIMIT, at(20));
        assert_eq!(space.full_since, None);
        let again = space.next(LIMIT, LIMIT, at(21));
        assert!(!again.next(LIMIT, LIMIT, at(30)).deferred);
    }

    #[test]
    fn mail_is_deferred_at_once_past_110_percent_until_there_is_space() {
        let over = StorageState::default().next(percent(110), LIMIT, at(0));
        assert!(over.deferred);
        assert!(over.next(percent(105), LIMIT, at(1)).deferred);
        assert!(!over.next(LIMIT - 1, LIMIT, at(1)).deferred);
    }

    #[test]
    fn work_is_told_but_keeps_its_mail_and_is_let_go_once_there_is_space() {
        let empty = StorageState::default();
        let over = empty.next(percent(120), LIMIT, at(0)).at_work();
        assert_eq!(empty.notice(&over), Some(Notice::AlmostFull));
        assert!(!over.deferred);
        assert!(!over.next(LIMIT, LIMIT, at(40)).at_work().deferred);

        let next = |used| look_again_at_work(used, LIMIT, at(0));
        assert_eq!(next(percent(75)), Some(at(1)));
        assert_eq!(next(percent(74)), None);
        // Let go only when both notices can be given again.
        assert_eq!(over.next(percent(74), LIMIT, at(1)).at_work(), empty);
    }

    #[test]
    fn a_fuller_workspace_is_looked_at_sooner() {
        let wait = |used| look_again(used, LIMIT, at(0)) - at(0);
        assert_eq!(wait(0), DAY);
        assert_eq!(wait(percent(50)), Duration::hours(6));
        assert_eq!(wait(percent(120)), Duration::hours(1));
    }
}
