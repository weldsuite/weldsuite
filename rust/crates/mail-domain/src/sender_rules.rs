//! The mail rules WeldMail keeps for one sender: Block sender's, which sends
//! the address's mail to Spam (`mark_as_spam`), and Not spam's, which keeps
//! the inbound spam scorer from sending it there (`never_spam`). Each has a
//! single `from equals <address>` condition.
//!
//! "Not spam" (a message moved from Spam back to the inbox, by any route)
//! makes the allow rule for the senders of the mail it moved, and removes
//! their block rule: the reader's latest word wins. The inbound pipeline
//! honours the allow rule unless the message failed DMARC or poses as a
//! brand (`weldsuite-mail-inbound`, `score_inbound_spam`; ADR MAIL-018).

use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::enums::{MailRuleMatchType, MailRuleScope};
use weldsuite_schema::tenant::{mail_accounts, mail_messages, mail_rules};

use crate::labels::thread_key_of;

/// The rule action that keeps the spam scorer from sending mail to Spam.
pub const NEVER_SPAM: &str = "never_spam";
/// The rule action that sends mail to Spam.
pub const MARK_AS_SPAM: &str = "mark_as_spam";

/// The most senders one "Not spam" remembers. Moving a whole Spam folder back
/// at once is a clean-up more often than a list of trusted senders, and every
/// rule is matched against every message the mailbox receives.
pub const MAX_SENDERS: usize = 20;

/// Whether a rule's `conditions` and `actions` make it the `action` rule for
/// `sender` alone: one condition, `from equals sender` (any casing), and
/// every action `action`. A rule a person wrote with more to it is theirs.
pub fn is_sender_rule(conditions: &Value, actions: &Value, sender: &str, action: &str) -> bool {
    let [condition] = conditions.as_array().map(Vec::as_slice).unwrap_or_default() else {
        return false;
    };
    let actions = actions.as_array().map(Vec::as_slice).unwrap_or_default();
    condition["field"] == "from"
        && condition["operator"] == "equals"
        && condition["value"]
            .as_str()
            .is_some_and(|value| value.trim().eq_ignore_ascii_case(sender))
        && !actions.is_empty()
        && actions.iter().all(|a| a["type"] == action)
}

/// The From addresses of `rows` (a message's `from` and whether it is
/// spam), lower-cased and in order, without `own` (the mailbox's address),
/// at most [`MAX_SENDERS`].
fn senders_of(rows: Vec<(Value, Option<bool>)>, own: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (from, is_spam) in rows {
        if is_spam != Some(true) {
            continue;
        }
        let Some(email) = from.get("email").and_then(Value::as_str) else {
            continue;
        };
        let email = email.trim().to_lowercase();
        if !email.contains('@')
            || own.is_some_and(|own| own.eq_ignore_ascii_case(&email))
            || out.contains(&email)
        {
            continue;
        }
        out.push(email);
        if out.len() == MAX_SENDERS {
            break;
        }
    }
    out
}

/// The mailbox's own address.
async fn own_address(db: &PgPool, account_id: &str) -> Result<Option<String>, DbErr> {
    mail_accounts::Entity::find_by_id(account_id.to_owned())
        .select_only()
        .column(mail_accounts::Column::Email)
        .into_tuple()
        .one(&orm(db))
        .await
}

/// The senders of the messages among `ids` that are in Spam now, in the
/// mailbox `account_id` ([`senders_of`]). Read before a move out of Spam.
pub async fn spam_senders(
    db: &PgPool,
    account_id: &str,
    ids: &[String],
) -> Result<Vec<String>, DbErr> {
    use mail_messages::Column;
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows: Vec<(Value, Option<bool>)> = mail_messages::Entity::find()
        .select_only()
        .columns([Column::From, Column::IsSpam])
        .filter(Column::AccountId.eq(account_id))
        .filter(Column::Id.is_in(ids.iter().cloned()))
        .filter(Column::IsSpam.eq(true))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let own = own_address(db, account_id).await?;
    Ok(senders_of(rows, own.as_deref()))
}

/// [`spam_senders`] for the messages of the thread `thread_key`
/// (`coalesce(thread_id, id)`).
pub async fn spam_senders_in_thread(
    db: &PgPool,
    account_id: &str,
    thread_key: &str,
) -> Result<Vec<String>, DbErr> {
    use mail_messages::Column;
    let rows: Vec<(Value, Option<bool>)> = mail_messages::Entity::find()
        .select_only()
        .columns([Column::From, Column::IsSpam])
        .filter(Column::AccountId.eq(account_id))
        .filter(sea_orm::ExprTrait::eq(thread_key_of(), thread_key))
        .filter(Column::IsSpam.eq(true))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let own = own_address(db, account_id).await?;
    Ok(senders_of(rows, own.as_deref()))
}

/// What [`remember_not_spam`] changed, as rows.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NotSpamRules {
    /// The allow rules it made.
    pub created: Vec<mail_rules::Model>,
    /// The block rules it removed (soft-deleted).
    pub removed: Vec<mail_rules::Model>,
}

/// "Not spam" on mail from `senders` in the mailbox `account_id`: an allow
/// rule (`never_spam`) for each sender that has none, and each sender's
/// block rule removed. The caller publishes the rules' entity events.
pub async fn remember_not_spam(
    db: &PgPool,
    account_id: &str,
    senders: &[String],
    now: OffsetDateTime,
) -> Result<NotSpamRules, DbErr> {
    let mut out = NotSpamRules::default();
    if senders.is_empty() {
        return Ok(out);
    }
    let conn = orm(db);
    let rules = mail_rules::Entity::find()
        .filter(mail_rules::Column::AccountId.eq(account_id))
        .filter(mail_rules::Column::DeletedAt.is_null())
        .all(&conn)
        .await?;
    let at = utc_timestamp(now);
    for sender in senders.iter().take(MAX_SENDERS) {
        let allowed = rules.iter().any(|rule| {
            rule.is_active && is_sender_rule(&rule.conditions, &rule.actions, sender, NEVER_SPAM)
        });
        if !allowed {
            let id = generate_id("rule");
            let row = mail_rules::ActiveModel {
                id: Set(id.clone()),
                account_id: Set(account_id.to_owned()),
                name: Set(format!("Not spam: {sender}")),
                conditions: Set(
                    json!([{ "field": "from", "operator": "equals", "value": sender }]),
                ),
                match_type: Set(MailRuleMatchType::All),
                actions: Set(json!([{ "type": NEVER_SPAM }])),
                is_active: Set(true),
                stop_processing: Set(Some(false)),
                priority: Set(Some(0)),
                apply_to_existing: Set(Some(false)),
                scope: Set(Some(MailRuleScope::Incoming)),
                created_at: Set(at),
                updated_at: Set(at),
                ..Default::default()
            };
            mail_rules::Entity::insert(row)
                .exec_without_returning(&conn)
                .await?;
            if let Some(created) = mail_rules::Entity::find_by_id(id).one(&conn).await? {
                out.created.push(created);
            }
        }
        for rule in rules
            .iter()
            .filter(|rule| is_sender_rule(&rule.conditions, &rule.actions, sender, MARK_AS_SPAM))
        {
            mail_rules::Entity::update_many()
                .col_expr(mail_rules::Column::DeletedAt, Expr::value(at))
                .col_expr(mail_rules::Column::UpdatedAt, Expr::value(at))
                .filter(mail_rules::Column::Id.eq(&rule.id))
                .filter(mail_rules::Column::AccountId.eq(account_id))
                .exec(&conn)
                .await?;
            out.removed.push(rule.clone());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sender_rules_are_one_address_and_one_kind_of_action() {
        let from = |value: &str| json!([{ "field": "from", "operator": "equals", "value": value }]);
        let block = json!([{ "type": "mark_as_spam" }]);
        let allow = json!([{ "type": "never_spam" }]);
        assert!(is_sender_rule(
            &from("Alice@Example.com"),
            &block,
            "alice@example.com",
            MARK_AS_SPAM
        ));
        assert!(is_sender_rule(
            &from("alice@example.com"),
            &allow,
            "alice@example.com",
            NEVER_SPAM
        ));
        assert!(!is_sender_rule(
            &from("alice@example.com"),
            &allow,
            "alice@example.com",
            MARK_AS_SPAM
        ));
        assert!(!is_sender_rule(
            &from("bob@example.com"),
            &block,
            "alice@example.com",
            MARK_AS_SPAM
        ));
        // A rule a person wrote with more to it is left alone.
        let more = json!([{ "type": "mark_as_spam" }, { "type": "flag" }]);
        assert!(!is_sender_rule(
            &from("alice@example.com"),
            &more,
            "alice@example.com",
            MARK_AS_SPAM
        ));
        let two = json!([
            { "field": "from", "operator": "equals", "value": "alice@example.com" },
            { "field": "subject", "operator": "contains", "value": "invoice" }
        ]);
        assert!(!is_sender_rule(
            &two,
            &block,
            "alice@example.com",
            MARK_AS_SPAM
        ));
        let contains =
            json!([{ "field": "from", "operator": "contains", "value": "alice@example.com" }]);
        assert!(!is_sender_rule(
            &contains,
            &block,
            "alice@example.com",
            MARK_AS_SPAM
        ));
    }

    #[test]
    fn spam_senders_are_unique_and_never_the_mailbox() {
        let from = |email: &str| json!({ "email": email, "name": null });
        let rows = vec![
            (from("Alice@Example.com"), Some(true)),
            (from("alice@example.com"), Some(true)),
            (from("me@mailbox.test"), Some(true)),
            (from("bob@example.com"), Some(false)),
            (json!({ "name": "No address" }), Some(true)),
            (from("carol@example.com"), Some(true)),
        ];
        assert_eq!(
            senders_of(rows, Some("Me@Mailbox.test")),
            ["alice@example.com", "carol@example.com"]
        );
        let many: Vec<(Value, Option<bool>)> = (0..30)
            .map(|i| (from(&format!("s{i}@example.com")), Some(true)))
            .collect();
        assert_eq!(senders_of(many, None).len(), MAX_SENDERS);
    }
}
