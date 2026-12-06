//! `merge_scans` (`msc_`): one WeldMerge security scan of a repository, a
//! pull request or a rematch of a stored SBOM.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "merge_scans")]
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
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "pullRequestId")]
    pub pull_request_id: Option<String>,
    #[sea_orm(column_name = "ref", column_type = "String(StringLen::N(500))")]
    #[serde(rename = "ref")]
    pub ref_: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "commitSha")]
    pub commit_sha: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "baseSha")]
    pub base_sha: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "trigger")]
    pub trigger: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "mode")]
    pub mode: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "requestedByUserId")]
    pub requested_by_user_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "errorCode")]
    pub error_code: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "errorMessage")]
    pub error_message: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "scanners")]
    pub scanners: Json,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "vulndbVersion")]
    pub vulndb_version: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "sbomFileId")]
    pub sbom_file_id: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "counts")]
    pub counts: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "introduced")]
    pub introduced: Option<Json>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "notes")]
    pub notes: Json,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "conclusion")]
    pub conclusion: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "checkExternalId")]
    pub check_external_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "commentExternalId")]
    pub comment_external_id: Option<String>,
    #[serde(rename = "queuedAt", with = "crate::js::timestamptz")]
    pub queued_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "startedAt", with = "crate::js::timestamptz::option")]
    pub started_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "finishedAt", with = "crate::js::timestamptz::option")]
    pub finished_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "bytesScanned")]
    pub bytes_scanned: Option<i64>,
    #[serde(rename = "filesScanned")]
    pub files_scanned: Option<i32>,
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

const fn desc(expression: &'static str) -> IndexColumn {
    IndexColumn {
        expression,
        is_expression: false,
        asc: false,
    }
}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "merge_scans",
    columns: &[
        column("mode", DdlDefault::Sql("'full'")),
        column("status", DdlDefault::Sql("'queued'")),
        column("scanners", DdlDefault::Sql("'{}'::jsonb")),
        column("counts", DdlDefault::Sql("'{}'::jsonb")),
        column("notes", DdlDefault::Sql("'{}'::jsonb")),
        column("queued_at", DdlDefault::Sql("now()")),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "merge_scans_repository_created_idx",
            columns: &[asc("repository_id"), desc("created_at")],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "merge_scans_pull_request_created_idx",
            columns: &[asc("pull_request_id"), desc("created_at")],
            unique: false,
            method: "btree",
            filter: Some("\"merge_scans\".\"pull_request_id\" IS NOT NULL"),
        },
        Index {
            name: "merge_scans_status_idx",
            columns: &[asc("status")],
            unique: false,
            method: "btree",
            filter: Some("\"merge_scans\".\"status\" IN ('queued', 'running')"),
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
