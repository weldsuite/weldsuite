//! `drive_links`.
//!
//! A WeldDrive file's public link: anyone with it opens the file without
//! signing in. One per file. The link's token (the id and a MAC under the
//! server's key) is never stored; the master `drive_link_registry` maps the
//! id to the workspace for a visitor's request. The password is a PBKDF2
//! hash.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "drive_links")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fileId")]
    pub file_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "passwordHash")]
    pub password_hash: Option<String>,
    #[serde(rename = "allowDownload")]
    pub allow_download: bool,
    #[serde(rename = "expiresAt", with = "crate::js::timestamptz::option")]
    pub expires_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "viewCount")]
    pub view_count: i32,
    #[serde(rename = "downloadCount")]
    pub download_count: i32,
    #[serde(rename = "lastViewedAt", with = "crate::js::timestamptz::option")]
    pub last_viewed_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdById")]
    pub created_by_id: Option<String>,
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
    name: "drive_links",
    columns: &[
        DdlColumn {
            name: "allow_download",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "view_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "download_count",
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
    indexes: &[Index {
        name: "drive_links_file_idx",
        columns: &[IndexColumn {
            expression: "file_id",
            is_expression: false,
            asc: true,
        }],
        unique: true,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[ForeignKey {
        name: "drive_links_file_id_files_id_fk",
        columns: &["file_id"],
        references: "files",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
