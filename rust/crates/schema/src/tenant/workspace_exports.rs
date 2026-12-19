//! `workspace_exports`: an owner's export of all of the workspace's data
//! (Settings → Data export). One row per export: who asked, where the job
//! is, and once it is ready what it holds and until when it can be
//! downloaded. The dump itself is in the private bucket under `folder`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "workspace_exports")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `pending`, `running`, `ready`, `failed` or `expired`.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    /// The user who asked for it, who gets the email.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "requestedBy")]
    pub requested_by: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "requestedByName")]
    pub requested_by_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(320))")]
    #[serde(rename = "requestedByEmail")]
    pub requested_by_email: Option<String>,
    /// The requester's language for the email (`en`, `nl`, …).
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "locale")]
    pub locale: Option<String>,
    /// Where the dump is: a prefix in the private bucket.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "folder")]
    pub folder: Option<String>,
    #[serde(rename = "tables")]
    pub tables: Option<i32>,
    #[serde(rename = "rows")]
    pub rows: Option<i64>,
    #[serde(rename = "files")]
    pub files: Option<i32>,
    #[serde(rename = "bytes")]
    pub bytes: Option<i64>,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "error")]
    pub error: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
    #[serde(rename = "startedAt", with = "crate::js::timestamp::option")]
    pub started_at: Option<TimeDateTime>,
    #[serde(rename = "completedAt", with = "crate::js::timestamp::option")]
    pub completed_at: Option<TimeDateTime>,
    #[serde(rename = "expiresAt", with = "crate::js::timestamp::option")]
    pub expires_at: Option<TimeDateTime>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "workspace_exports",
    columns: &[
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'pending'")),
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
    indexes: &[Index {
        name: "workspace_exports_created_idx",
        columns: &[IndexColumn {
            expression: "created_at",
            is_expression: false,
            asc: true,
        }],
        unique: false,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
