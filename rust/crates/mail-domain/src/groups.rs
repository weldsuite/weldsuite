//! Email groups (WeldMail): an address that delivers each message into the
//! mailboxes of its members, and that members may send as.
//!
//! A group's address sits in the master `mail_account_registry` like a
//! mailbox's, under the group's id, so inbound mail finds the workspace. The
//! id prefix is what tells a group row from a mailbox row; use
//! [`is_group_account_id`] rather than the literal.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::mail_groups;

/// The prefix of a group id (`generate_id("mgrp")`), and so of the
/// `account_id` of its registry row.
pub const GROUP_ID_PREFIX: &str = "mgrp";

/// Whether a registry `account_id` is a group's id rather than a mailbox's
/// (or a helpdesk or accounting inbox's).
#[must_use]
pub fn is_group_account_id(account_id: &str) -> bool {
    account_id
        .strip_prefix(GROUP_ID_PREFIX)
        .is_some_and(|rest| rest.starts_with('_'))
}

/// The ids in a group's `member_account_ids`, in order, once each.
#[must_use]
pub fn member_ids(value: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if !out.iter().any(|seen| seen == id) {
            out.push(id.to_owned());
        }
    }
    out
}

/// A group as send-as and delivery need it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub email: String,
    pub allow_send_as: bool,
    pub is_active: bool,
    pub member_account_ids: Vec<String>,
}

impl From<mail_groups::Model> for Group {
    fn from(row: mail_groups::Model) -> Self {
        Self {
            id: row.id,
            name: row.name,
            email: row.email,
            allow_send_as: row.allow_send_as,
            is_active: row.is_active,
            member_account_ids: member_ids(&row.member_account_ids),
        }
    }
}

/// Whether the mailbox `account_id` may send as `group`: the group is
/// active, lets its members send, and lists the mailbox.
#[must_use]
pub fn may_send_as(group: &Group, account_id: &str) -> bool {
    group.is_active
        && group.allow_send_as
        && group.member_account_ids.iter().any(|id| id == account_id)
}

/// The address a send asks to go out from, when it is another one than the
/// mailbox's own: trimmed and lower-cased. Absent, blank or the mailbox's own
/// address means the mailbox itself (`None`).
#[must_use]
pub fn requested_from(mailbox_email: &str, from_address: Option<&str>) -> Option<String> {
    let wanted = from_address?.trim().to_lowercase();
    if wanted.is_empty() || wanted == mailbox_email.trim().to_lowercase() {
        return None;
    }
    Some(wanted)
}

/// The live group with `email`, active or not.
///
/// # Errors
///
/// The database error.
pub async fn live_group_by_email(db: &PgPool, email: &str) -> Result<Option<Group>, DbErr> {
    let row = mail_groups::Entity::find()
        .filter(mail_groups::Column::Email.eq(email.trim().to_lowercase()))
        .filter(mail_groups::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    Ok(row.map(Group::from))
}

/// The live group `id`, active or not.
///
/// # Errors
///
/// The database error.
pub async fn live_group_by_id(db: &PgPool, id: &str) -> Result<Option<Group>, DbErr> {
    let row = mail_groups::Entity::find_by_id(id.to_owned())
        .filter(mail_groups::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    Ok(row.map(Group::from))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group(active: bool, allow: bool, members: &[&str]) -> Group {
        Group {
            id: "mgrp_1".to_owned(),
            name: "Info".to_owned(),
            email: "info@acme.test".to_owned(),
            allow_send_as: allow,
            is_active: active,
            member_account_ids: members.iter().map(|m| (*m).to_owned()).collect(),
        }
    }

    #[test]
    fn a_group_id_is_told_from_a_mailbox_id() {
        assert!(is_group_account_id("mgrp_abc123"));
        assert!(!is_group_account_id("mail_abc123"));
        assert!(!is_group_account_id("helpdesk_mail_x"));
        assert!(!is_group_account_id("acct_inbox_ws_1"));
        assert!(!is_group_account_id("mgrpx"));
        assert!(!is_group_account_id(""));
    }

    #[test]
    fn a_new_group_id_carries_the_prefix() {
        assert!(is_group_account_id(&weldsuite_kit::generate_id(
            GROUP_ID_PREFIX
        )));
    }

    #[test]
    fn member_ids_are_read_once_each() {
        let value = serde_json::json!(["mail_a", "mail_b", "mail_a", 7]);
        assert_eq!(member_ids(&value), ["mail_a", "mail_b"]);
        assert_eq!(member_ids(&Value::Null), Vec::<String>::new());
    }

    #[test]
    fn only_an_active_member_group_that_allows_it_may_be_sent_as() {
        assert!(may_send_as(&group(true, true, &["mail_a"]), "mail_a"));
        assert!(!may_send_as(&group(true, true, &["mail_a"]), "mail_b"));
        assert!(!may_send_as(&group(true, false, &["mail_a"]), "mail_a"));
        assert!(!may_send_as(&group(false, true, &["mail_a"]), "mail_a"));
    }

    #[test]
    fn the_own_address_is_no_send_as_request() {
        assert_eq!(requested_from("me@acme.test", None), None);
        assert_eq!(requested_from("me@acme.test", Some("  ")), None);
        assert_eq!(requested_from("Me@Acme.test", Some("me@acme.TEST")), None);
        assert_eq!(
            requested_from("me@acme.test", Some(" Info@Acme.test ")),
            Some("info@acme.test".to_owned())
        );
    }
}
