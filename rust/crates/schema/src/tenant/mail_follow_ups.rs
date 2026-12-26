//! `mail_follow_ups`: "remind me if nobody replies" on a sent mail.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "mail_follow_ups")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "accountId")]
    pub account_id: String,
    /// The sent mail the reminder was set on.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "messageId")]
    pub message_id: String,
    /// Its thread: `coalesce(thread_id, id)` of the message.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "threadKey")]
    pub thread_key: String,
    /// Who asked, and is told when it comes due.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "remindAt", with = "crate::js::timestamp")]
    pub remind_at: TimeDateTime,
    /// When it came due with no reply; the thread is listed under it.
    #[serde(rename = "firedAt", with = "crate::js::timestamp::option")]
    pub fired_at: Option<TimeDateTime>,
    /// When a reply, or the user, made it moot.
    #[serde(rename = "cancelledAt", with = "crate::js::timestamp::option")]
    pub cancelled_at: Option<TimeDateTime>,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// A reminder that has neither come due nor been cancelled.
const OPEN: &str =
    "\"mail_follow_ups\".\"fired_at\" IS NULL AND \"mail_follow_ups\".\"cancelled_at\" IS NULL";

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "mail_follow_ups",
    columns: &[
        DdlColumn {
            name: "created_at",
            sql_type: None,
            default: Some(DdlDefault::Sql("now()")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "updated_at",
            sql_type: None,
            default: Some(DdlDefault::Sql("now()")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[
        // One open reminder per person and thread: setting it again moves it.
        Index {
            name: "mail_follow_ups_open_uidx",
            columns: &[
                IndexColumn {
                    expression: "account_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "thread_key",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "user_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: Some(OPEN),
        },
        Index {
            name: "mail_follow_ups_due_idx",
            columns: &[IndexColumn {
                expression: "remind_at",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: Some(OPEN),
        },
        // The inbox order reads what came due, per mailbox and thread.
        Index {
            name: "mail_follow_ups_fired_idx",
            columns: &[
                IndexColumn {
                    expression: "account_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "thread_key",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: Some("\"mail_follow_ups\".\"fired_at\" IS NOT NULL"),
        },
        Index {
            name: "mail_follow_ups_message_id_idx",
            columns: &[IndexColumn {
                expression: "message_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[ForeignKey {
        name: "mail_follow_ups_message_id_mail_messages_id_fk",
        columns: &["message_id"],
        references: "mail_messages",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
