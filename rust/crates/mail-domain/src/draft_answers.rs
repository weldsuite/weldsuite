//! Draft answers: the reply `WeldMail` writes ahead for a new message that
//! asks something, in a mailbox that switched them on
//! ([`crate::ai_writing::AccountContext::draft_answers`]). Made on delivery
//! (`mail-inbound`'s `draft_answer`), kept with the message it answers and
//! never sent by itself: a member sends it, changes it or removes it.

use std::collections::HashMap;

use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Value, json};
use time::{Duration, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{mail_accounts, mail_drafts, mail_messages};

use crate::labels::INBOX;

/// Where the draft is kept in the message's `customFields`: `{ subject, body,
/// createdAt, ai }`.
pub const KEY: &str = "draftAnswer";

/// How long a draft stays on Home, and how many of them it gets.
const WAITING_DAYS: i64 = 7;
const WAITING_MOST: usize = 5;
/// The newest messages looked at; those answered meanwhile fall out.
const WAITING_READ: u64 = 25;

/// A message with a draft answer, as Home lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitingDraft {
    pub message_id: String,
    pub account_id: String,
    pub from: Value,
    pub subject: Option<String>,
}

/// Takes the draft away.
pub async fn remove(db: &PgPool, message_id: &str) -> Result<(), DbErr> {
    let column = mail_messages::Column::CustomFields;
    mail_messages::Entity::update_many()
        .col_expr(
            column,
            Expr::cust_with_exprs("$1 - $2::text", [Expr::col(column), Expr::value(KEY)]),
        )
        .filter(mail_messages::Column::Id.eq(message_id))
        .filter(has_draft())
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// `custom_fields -> 'draftAnswer'` is an object.
fn has_draft() -> Expr {
    Expr::cust_with_exprs(
        "jsonb_typeof($1 -> $2::text) = 'object'",
        [
            Expr::col((mail_messages::Entity, mail_messages::Column::CustomFields)),
            Expr::value(KEY),
        ],
    )
}

/// Whether the message is still in the inbox (no rule moved or deleted it,
/// its thread isn't muted).
pub async fn is_in_inbox(db: &PgPool, message_id: &str) -> Result<bool, DbErr> {
    let found: Option<String> = mail_messages::Entity::find_by_id(message_id.to_owned())
        .select_only()
        .column(mail_messages::Column::Id)
        .filter(mail_messages::Column::DeletedAt.is_null())
        .filter(in_inbox())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(found.is_some())
}

/// `labels @> '["INBOX"]'`.
fn in_inbox() -> Expr {
    PgExpr::contains(
        Expr::col((mail_messages::Entity, mail_messages::Column::Labels)),
        Expr::value(json!([INBOX])),
    )
}

#[derive(FromQueryResult)]
struct Candidate {
    id: String,
    account_id: String,
    message_id: String,
    thread_id: Option<String>,
    from: Value,
    subject: Option<String>,
    sent_date: PrimitiveDateTime,
}

/// When the last message of each candidate's conversation was sent, by
/// mailbox and thread.
async fn newest_in_threads(
    db: &PgPool,
    candidates: &[Candidate],
) -> Result<HashMap<(String, Option<String>), PrimitiveDateTime>, DbErr> {
    use mail_messages::Column;
    let threads: Vec<String> = candidates
        .iter()
        .filter_map(|c| c.thread_id.clone())
        .collect();
    let newest: Vec<(String, Option<String>, Option<PrimitiveDateTime>)> =
        mail_messages::Entity::find()
            .select_only()
            .columns([Column::AccountId, Column::ThreadId])
            .column_as(Column::SentDate.max(), "newest")
            .filter(Column::ThreadId.is_in(threads))
            .filter(Column::DeletedAt.is_null())
            .group_by(Column::AccountId)
            .group_by(Column::ThreadId)
            .into_tuple()
            .all(&orm(db))
            .await?;
    Ok(newest
        .into_iter()
        .filter_map(|(account, thread, at)| at.map(|at| ((account, thread), at)))
        .collect())
}

/// The drafts waiting in `account_ids`, newest first: of the last week, still
/// in the inbox, the last message of its conversation, with no reply being
/// written to it, in a mailbox that has them on.
pub async fn waiting(
    db: &PgPool,
    account_ids: &[String],
    now: PrimitiveDateTime,
) -> Result<Vec<WaitingDraft>, DbErr> {
    use mail_messages::Column;
    if account_ids.is_empty() {
        return Ok(Vec::new());
    }
    let conn = orm(db);
    let on: Vec<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Id)
        .filter(mail_accounts::Column::Id.is_in(account_ids.iter().cloned()))
        .filter(PgExpr::contains(
            Expr::col(mail_accounts::Column::AiSettings),
            Expr::value(json!({ "draftAnswers": true })),
        ))
        .into_tuple()
        .all(&conn)
        .await?;
    if on.is_empty() {
        return Ok(Vec::new());
    }
    let candidates = mail_messages::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::AccountId,
            Column::MessageId,
            Column::ThreadId,
            Column::From,
            Column::Subject,
            Column::SentDate,
        ])
        .filter(Column::AccountId.is_in(on))
        .filter(Column::SentDate.gte(now - Duration::days(WAITING_DAYS)))
        .filter(Column::DeletedAt.is_null())
        .filter(in_inbox())
        .filter(has_draft())
        .order_by_desc(Column::SentDate)
        .limit(WAITING_READ)
        .into_model::<Candidate>()
        .all(&conn)
        .await?;
    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let newest = newest_in_threads(db, &candidates).await?;
    let being_answered: Vec<(String, Option<String>)> = mail_drafts::Entity::find()
        .select_only()
        .columns([
            mail_drafts::Column::AccountId,
            mail_drafts::Column::InReplyTo,
        ])
        .filter(
            Condition::all()
                .add(
                    mail_drafts::Column::InReplyTo
                        .is_in(candidates.iter().map(|c| c.message_id.clone())),
                )
                .add(mail_drafts::Column::DeletedAt.is_null()),
        )
        .into_tuple()
        .all(&conn)
        .await?;

    Ok(candidates
        .into_iter()
        .filter(|c| {
            let is_last = newest
                .get(&(c.account_id.clone(), c.thread_id.clone()))
                .is_none_or(|at| *at <= c.sent_date);
            is_last
                && !being_answered.iter().any(|(account, in_reply_to)| {
                    *account == c.account_id && in_reply_to.as_deref() == Some(&c.message_id)
                })
        })
        .take(WAITING_MOST)
        .map(|c| WaitingDraft {
            message_id: c.id,
            account_id: c.account_id,
            from: c.from,
            subject: c.subject,
        })
        .collect())
}
