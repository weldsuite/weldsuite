//! `bound_campaigns`.
//!
//! A WeldBound email campaign: audience, content, schedule, the rendered snapshot taken at schedule time, and the delivery counters.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_campaigns")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "name")]
    pub name: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "topicId")]
    pub topic_id: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "audience")]
    pub audience: Json,
    #[sea_orm(column_type = "String(StringLen::N(998))")]
    #[serde(rename = "subject")]
    pub subject: String,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "preheader")]
    pub preheader: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fromName")]
    pub from_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fromEmail")]
    pub from_email: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "replyTo")]
    pub reply_to: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "templateId")]
    pub template_id: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "document")]
    pub document: Option<Json>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "html")]
    pub html: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "textContent")]
    pub text_content: Option<String>,
    #[serde(rename = "trackOpens")]
    pub track_opens: bool,
    #[serde(rename = "trackClicks")]
    pub track_clicks: bool,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "utm")]
    pub utm: Option<Json>,
    #[serde(rename = "scheduledAt", with = "crate::js::timestamptz::option")]
    pub scheduled_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "startedAt", with = "crate::js::timestamptz::option")]
    pub started_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "finishedAt", with = "crate::js::timestamptz::option")]
    pub finished_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "pausedAt", with = "crate::js::timestamptz::option")]
    pub paused_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "pauseReason")]
    pub pause_reason: Option<String>,
    #[serde(rename = "resumeCount")]
    pub resume_count: i32,
    #[serde(rename = "recipientsTotal")]
    pub recipients_total: i32,
    #[serde(rename = "submittedCount")]
    pub submitted_count: i32,
    #[serde(rename = "deliveredCount")]
    pub delivered_count: i32,
    #[serde(rename = "bouncedCount")]
    pub bounced_count: i32,
    #[serde(rename = "softBouncedCount")]
    pub soft_bounced_count: i32,
    #[serde(rename = "failedCount")]
    pub failed_count: i32,
    #[serde(rename = "skippedCount")]
    pub skipped_count: i32,
    #[serde(rename = "openedCount")]
    pub opened_count: i32,
    #[serde(rename = "openTotal")]
    pub open_total: i32,
    #[serde(rename = "clickedCount")]
    pub clicked_count: i32,
    #[serde(rename = "clickTotal")]
    pub click_total: i32,
    #[serde(rename = "machineClickTotal")]
    pub machine_click_total: i32,
    #[serde(rename = "unsubscribedCount")]
    pub unsubscribed_count: i32,
    #[serde(rename = "complainedCount")]
    pub complained_count: i32,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "updatedBy")]
    pub updated_by: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "deletedAt", with = "crate::js::timestamptz::option")]
    pub deleted_at: Option<TimeDateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "bound_campaigns",
    columns: &[
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'draft'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "audience",
            sql_type: None,
            default: Some(DdlDefault::Sql(
                "'{\"listIds\":[],\"excludeListIds\":[]}'::jsonb",
            )),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "subject",
            sql_type: None,
            default: Some(DdlDefault::Sql("''")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "track_opens",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "track_clicks",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "resume_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "recipients_total",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "submitted_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "delivered_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "bounced_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "soft_bounced_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "failed_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "skipped_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "opened_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "open_total",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "clicked_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "click_total",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "machine_click_total",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "unsubscribed_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "complained_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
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
            name: "bound_campaigns_status_idx",
            columns: &[IndexColumn {
                expression: "status",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "bound_campaigns_scheduled_at_idx",
            columns: &[IndexColumn {
                expression: "scheduled_at",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
