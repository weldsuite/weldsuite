//! `user_app_versions`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "user_app_versions")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "appId")]
    pub app_id: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "version")]
    pub version: String,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "manifest")]
    pub manifest: Option<Json>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "requestedScopes")]
    pub requested_scopes: Option<Json>,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "bundleKey")]
    pub bundle_key: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "entrypoint")]
    pub entrypoint: String,
    #[serde(rename = "bundleSize")]
    pub bundle_size: i32,
    #[serde(rename = "fileCount")]
    pub file_count: i32,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "changelog")]
    pub changelog: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: String,
    #[serde(rename = "publishedAt", with = "crate::js::timestamptz::option")]
    pub published_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    /// The commit a connected repository's workflow deployed.
    #[sea_orm(column_type = "String(StringLen::N(40))")]
    #[serde(rename = "gitCommit")]
    pub git_commit: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "user_app_versions",
    columns: &[
        DdlColumn {
            name: "requested_scopes",
            sql_type: None,
            default: Some(DdlDefault::Sql("'[]'::jsonb")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "entrypoint",
            sql_type: None,
            default: Some(DdlDefault::Sql("'index.html'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "bundle_size",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "file_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'draft'")),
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
    indexes: &[
        Index {
            name: "user_app_versions_app_version_idx",
            columns: &[
                IndexColumn {
                    expression: "app_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "version",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "user_app_versions_app_id_idx",
            columns: &[IndexColumn {
                expression: "app_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[ForeignKey {
        name: "user_app_versions_app_id_user_apps_id_fk",
        columns: &["app_id"],
        references: "user_apps",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
