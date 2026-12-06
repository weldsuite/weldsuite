//! `bound_subscriptions`.
//!
//! One person's subscription status to one topic, with the consent evidence and the double opt-in token.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_subscriptions")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "personId")]
    pub person_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "topicId")]
    pub topic_id: String,
    #[sea_orm(column_type = "String(StringLen::N(320))")]
    #[serde(rename = "email")]
    pub email: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "source")]
    pub source: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "sourceId")]
    pub source_id: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "consentText")]
    pub consent_text: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "ip")]
    pub ip: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "userAgent")]
    pub user_agent: Option<String>,
    #[serde(rename = "requestedAt", with = "crate::js::timestamptz")]
    pub requested_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "confirmedAt", with = "crate::js::timestamptz::option")]
    pub confirmed_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "unsubscribedAt", with = "crate::js::timestamptz::option")]
    pub unsubscribed_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "unsubscribeReason")]
    pub unsubscribe_reason: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "confirmTokenHash")]
    pub confirm_token_hash: Option<String>,
    #[serde(rename = "confirmExpiresAt", with = "crate::js::timestamptz::option")]
    pub confirm_expires_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "lastSentAt", with = "crate::js::timestamptz::option")]
    pub last_sent_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "lastOpenedAt", with = "crate::js::timestamptz::option")]
    pub last_opened_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "lastClickedAt", with = "crate::js::timestamptz::option")]
    pub last_clicked_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "bound_subscriptions",
    columns: &[
        DdlColumn {
            name: "requested_at",
            sql_type: None,
            default: Some(DdlDefault::Sql("now()")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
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
        Index {
            name: "bound_subscriptions_topic_status_idx",
            columns: &[
                IndexColumn {
                    expression: "topic_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "status",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "bound_subscriptions_email_idx",
            columns: &[IndexColumn {
                expression: "email",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "bound_subscriptions_confirm_token_unique",
            columns: &[IndexColumn {
                expression: "confirm_token_hash",
                is_expression: false,
                asc: true,
            }],
            unique: true,
            method: "btree",
            filter: Some("\"bound_subscriptions\".\"confirm_token_hash\" IS NOT NULL"),
        },
    ],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "bound_subscriptions_person_topic_unique",
        columns: &["person_id", "topic_id"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
