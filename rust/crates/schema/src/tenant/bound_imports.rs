//! `bound_imports`.
//!
//! One CSV import of contacts into WeldBound topics, with the sender's consent attestation and the row counts.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_imports")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "topicIds")]
    pub topic_ids: Json,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "listId")]
    pub list_id: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "attestation")]
    pub attestation: String,
    #[serde(rename = "consentCollectedAt", with = "crate::js::timestamptz::option")]
    pub consent_collected_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "totalRows")]
    pub total_rows: i32,
    #[serde(rename = "createdCount")]
    pub created_count: i32,
    #[serde(rename = "updatedCount")]
    pub updated_count: i32,
    #[serde(rename = "skippedCount")]
    pub skipped_count: i32,
    #[serde(rename = "errorCount")]
    pub error_count: i32,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "errors")]
    pub errors: Option<Json>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "completedAt", with = "crate::js::timestamptz::option")]
    pub completed_at: Option<TimeDateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "bound_imports",
    columns: &[
        DdlColumn {
            name: "total_rows",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "created_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "updated_count",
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
            name: "error_count",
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
    ],
    primary_key: None,
    indexes: &[],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
