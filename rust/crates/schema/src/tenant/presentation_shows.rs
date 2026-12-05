//! `presentation_shows`.
//!
//! One time a deck was presented to an audience or in a meeting, with the poll manifest captured at the start.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "presentation_shows")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "presentationId")]
    pub presentation_id: String,
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "kind")]
    pub kind: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "meetingSessionId")]
    pub meeting_session_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "joinCode")]
    pub join_code: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "position")]
    pub position: Option<Json>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "polls")]
    pub polls: Option<Json>,
    #[serde(rename = "peakAudience")]
    pub peak_audience: i32,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "startedById")]
    pub started_by_id: Option<String>,
    #[serde(rename = "startedAt", with = "crate::js::timestamptz")]
    pub started_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "endedAt", with = "crate::js::timestamptz::option")]
    pub ended_at: Option<TimeDateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "presentation_shows",
    columns: &[
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'live'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "peak_audience",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "started_at",
            sql_type: None,
            default: Some(DdlDefault::Sql("now()")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[Index {
        name: "presentation_shows_presentation_idx",
        columns: &[
            IndexColumn {
                expression: "presentation_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "started_at",
                is_expression: false,
                asc: true,
            },
        ],
        unique: false,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[ForeignKey {
        name: "presentation_shows_presentation_id_presentations_id_fk",
        columns: &["presentation_id"],
        references: "presentations",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
