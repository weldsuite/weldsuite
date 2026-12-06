//! `merge_dependencies` (`mdp_`): a repository's default-branch dependency
//! inventory, replaced as a set by each full scan. One row per manifest and
//! purl; `dependency_key` is the SHA-256 of both, so the unique index stays
//! small whatever a path or purl holds.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "merge_dependencies")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "repositoryId")]
    pub repository_id: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "dependencyKey")]
    pub dependency_key: String,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "manifestPath")]
    pub manifest_path: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "ecosystem")]
    pub ecosystem: String,
    #[sea_orm(column_type = "String(StringLen::N(300))")]
    #[serde(rename = "name")]
    pub name: String,
    #[sea_orm(column_type = "String(StringLen::N(300))")]
    #[serde(rename = "version")]
    pub version: String,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "purl")]
    pub purl: String,
    #[serde(rename = "direct")]
    pub direct: Option<bool>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "scope")]
    pub scope: String,
    #[serde(rename = "fromRange")]
    pub from_range: bool,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "licences")]
    pub licences: Json,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "licenceSource")]
    pub licence_source: Option<String>,
    #[serde(rename = "firstSeenAt", with = "crate::js::timestamptz")]
    pub first_seen_at: TimeDateTimeWithTimeZone,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "lastSeenScanId")]
    pub last_seen_scan_id: String,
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

const fn column(name: &'static str, default: DdlDefault) -> DdlColumn {
    DdlColumn {
        name,
        sql_type: None,
        default: Some(default),
        generated: None,
        default_fn: false,
        on_update: false,
    }
}

const fn asc(expression: &'static str) -> IndexColumn {
    IndexColumn {
        expression,
        is_expression: false,
        asc: true,
    }
}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "merge_dependencies",
    columns: &[
        column("scope", DdlDefault::Sql("'unknown'")),
        column("from_range", DdlDefault::Bool(false)),
        column("licences", DdlDefault::Sql("'[]'::jsonb")),
        column("first_seen_at", DdlDefault::Sql("now()")),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "merge_dependencies_key_idx",
            columns: &[asc("repository_id"), asc("dependency_key")],
            unique: true,
            method: "btree",
            filter: Some("\"merge_dependencies\".\"deleted_at\" IS NULL"),
        },
        Index {
            name: "merge_dependencies_purl_idx",
            columns: &[asc("ecosystem"), asc("name")],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
