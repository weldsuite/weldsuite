//! Reading something takes its notifications off the member's phones.
//!
//! The `notifications` rows say what was notified and what is still unread.
//! Whoever reads a chat, an email or the bell marks its rows
//! ([`mark_read`]), and only rows that change are pushed
//! ([`clear_phones`]): opening the same chat again sends nothing. A phone the
//! push didn't reach asks for what was read when its app opens
//! ([`read_among`]).

use sea_orm::sea_query::{Expr, Query};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QuerySelect, QueryTrait,
};
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};
use weldsuite_schema::tenant::notifications::{Column, Entity};

use crate::{Notifier, channel_preferences, orm, push, to_millis};

/// The most ids one push names (22 characters each, in Apple's and Google's
/// 4 KB).
const IDS_PER_PUSH: usize = 100;
/// A phone hardly shows a notification older than this, so reading an old
/// one pushes nothing.
const SHOWN_FOR: Duration = Duration::days(7);

/// A notification that was just read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadNotification {
    pub id: String,
    pub user_id: String,
    pub category: String,
    pub created_at: OffsetDateTime,
}

/// What to take off one member's phones: one category's notifications, the
/// newest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneClear {
    pub user_id: String,
    pub category: String,
    pub ids: Vec<String>,
}

/// Marks the unread, live notifications `about` something read, and returns
/// them. `about` names whose they are, unless it means everyone's.
pub async fn mark_read(db: &PgPool, about: Condition) -> Result<Vec<ReadNotification>, DbErr> {
    let mut update = Entity::update_many()
        .col_expr(
            Column::ReadAt,
            Expr::value(to_millis(OffsetDateTime::now_utc())),
        )
        .col_expr(Column::IsRead, Expr::value(true))
        .filter(Column::IsRead.eq(false))
        .filter(Column::DeletedAt.is_null())
        .filter(about)
        .into_query();
    update.returning(Query::returning().columns([
        Column::Id,
        Column::UserId,
        Column::Category,
        Column::CreatedAt,
    ]));
    orm(db)
        .query_all(&update)
        .await?
        .iter()
        .map(|row| {
            Ok(ReadNotification {
                id: row.try_get_by_index(0)?,
                user_id: row.try_get_by_index(1)?,
                category: row.try_get_by_index(2)?,
                created_at: row.try_get_by_index(3)?,
            })
        })
        .collect()
}

/// `read` per member and category, without what is too old to be on a phone.
pub fn phone_clears(mut read: Vec<ReadNotification>, now: OffsetDateTime) -> Vec<PhoneClear> {
    read.retain(|row| now - row.created_at < SHOWN_FOR);
    read.sort_by_key(|row| std::cmp::Reverse(row.created_at));
    let mut clears: Vec<PhoneClear> = Vec::new();
    for row in read {
        let known = clears
            .iter_mut()
            .find(|clear| clear.user_id == row.user_id && clear.category == row.category);
        match known {
            Some(clear) => clear.ids.push(row.id),
            None => clears.push(PhoneClear {
                user_id: row.user_id,
                category: row.category,
                ids: vec![row.id],
            }),
        }
    }
    clears
}

/// Take `read` off the phones it is on. The badge goes once nothing of the
/// category is unread. Never fails.
pub async fn clear_phones(db: &PgPool, notifier: &Notifier, read: Vec<ReadNotification>) {
    for clear in phone_clears(read, OffsetDateTime::now_utc()) {
        let badge = async {
            // WeldMail's badge counts the inbox, which the bell doesn't know.
            if clear.category == "mail" {
                return None;
            }
            match unread_pushes(db, &clear).await {
                Ok(0) => Some(0),
                Ok(_) => None,
                Err(error) => {
                    tracing::error!(%error, "[Notifications] Counting unread pushes failed");
                    None
                }
            }
        };
        clear_phone(db, notifier, &clear, badge).await;
    }
}

/// One [`PhoneClear`], with the iOS badge `badge` comes to (`None` leaves
/// it). Never fails.
pub async fn clear_phone(
    db: &PgPool,
    notifier: &Notifier,
    clear: &PhoneClear,
    badge: impl Future<Output = Option<i64>> + Send,
) {
    let run = async {
        if !channel_preferences(db, &clear.user_id, &clear.category)
            .await?
            .push
        {
            return Ok::<(), DbErr>(());
        }
        let ids = &clear.ids[..clear.ids.len().min(IDS_PER_PUSH)];
        push::deliver_clear(db, notifier, &clear.user_id, &clear.category, ids, badge).await
    };
    if let Err(error) = run.await {
        tracing::error!(%error, "[Notifications] Clearing read notifications failed");
    }
}

/// How many of the category's recent pushes the member has yet to read.
async fn unread_pushes(db: &PgPool, clear: &PhoneClear) -> Result<u64, DbErr> {
    Entity::find()
        .filter(Column::UserId.eq(&clear.user_id))
        .filter(Column::Category.eq(&clear.category))
        .filter(Column::IsRead.eq(false))
        .filter(Column::DeliveredPush.eq(true))
        .filter(Column::DeletedAt.is_null())
        .filter(Column::CreatedAt.gt(to_millis(OffsetDateTime::now_utc() - SHOWN_FOR)))
        .count(&orm(db))
        .await
}

/// The ones of `ids` the member has read (or removed): what a phone that
/// still shows them can take away.
pub async fn read_among(db: &PgPool, user_id: &str, ids: &[String]) -> Result<Vec<String>, DbErr> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::UserId.eq(user_id))
        .filter(Column::Id.is_in(ids))
        .filter(
            Condition::any()
                .add(Column::IsRead.eq(true))
                .add(Column::DeletedAt.is_not_null()),
        )
        .into_tuple()
        .all(&orm(db))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(id: &str, user: &str, category: &str, at: OffsetDateTime) -> ReadNotification {
        ReadNotification {
            id: id.to_owned(),
            user_id: user.to_owned(),
            category: category.to_owned(),
            created_at: at,
        }
    }

    #[test]
    fn what_was_read_is_cleared_per_member_and_app_newest_first() {
        let now = OffsetDateTime::UNIX_EPOCH + Duration::days(20_000);
        let ago = |minutes: i64| now - Duration::minutes(minutes);
        let clears = phone_clears(
            vec![
                read("n_1", "ann", "weldchat", ago(9)),
                read("n_2", "ann", "weldchat", ago(3)),
                read("n_3", "bob", "weldchat", ago(4)),
                read("n_4", "ann", "mail", ago(5)),
                read("n_old", "ann", "mail", now - Duration::days(8)),
            ],
            now,
        );
        let clear = |user: &str, category: &str, ids: &[&str]| PhoneClear {
            user_id: user.to_owned(),
            category: category.to_owned(),
            ids: ids.iter().map(|id| (*id).to_owned()).collect(),
        };
        assert_eq!(
            clears,
            [
                clear("ann", "weldchat", &["n_2", "n_1"]),
                clear("bob", "weldchat", &["n_3"]),
                clear("ann", "mail", &["n_4"]),
            ]
        );
    }
}
