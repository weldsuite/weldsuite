//! `bound_sends`.
//!
//! One recipient of a campaign: its delivery status, bounce and engagement counters.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_sends")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "campaignId")]
    pub campaign_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "personId")]
    pub person_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "subscriptionId")]
    pub subscription_id: String,
    #[sea_orm(column_type = "String(StringLen::N(320))")]
    #[serde(rename = "email")]
    pub email: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(40))")]
    #[serde(rename = "skipReason")]
    pub skip_reason: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "mtaMessageId")]
    pub mta_message_id: Option<String>,
    #[serde(rename = "submittedAt", with = "crate::js::timestamptz::option")]
    pub submitted_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "deliveredAt", with = "crate::js::timestamptz::option")]
    pub delivered_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "bouncedAt", with = "crate::js::timestamptz::option")]
    pub bounced_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(10))")]
    #[serde(rename = "bounceKind")]
    pub bounce_kind: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "error")]
    pub error: Option<String>,
    #[serde(rename = "firstOpenedAt", with = "crate::js::timestamptz::option")]
    pub first_opened_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "openCount")]
    pub open_count: i32,
    #[serde(rename = "firstClickedAt", with = "crate::js::timestamptz::option")]
    pub first_clicked_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "clickCount")]
    pub click_count: i32,
    #[serde(rename = "unsubscribedAt", with = "crate::js::timestamptz::option")]
    pub unsubscribed_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "complainedAt", with = "crate::js::timestamptz::option")]
    pub complained_at: Option<TimeDateTimeWithTimeZone>,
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
    name: "bound_sends",
    columns: &[
        DdlColumn {
            name: "open_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "click_count",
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
            name: "bound_sends_campaign_status_idx",
            columns: &[
                IndexColumn {
                    expression: "campaign_id",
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
            name: "bound_sends_person_idx",
            columns: &[IndexColumn {
                expression: "person_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "bound_sends_campaign_person_unique",
        columns: &["campaign_id", "person_id"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
