//! `merge_findings` (`mfd_`): a WeldMerge security finding, one record per
//! repository and fingerprint for the default branch (ADR MERGE-010).

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "merge_findings")]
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
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "kind")]
    pub kind: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "fingerprint")]
    pub fingerprint: String,
    #[sea_orm(column_type = "String(StringLen::N(300))")]
    #[serde(rename = "ruleId")]
    pub rule_id: String,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "aliases")]
    pub aliases: Json,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "title")]
    pub title: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "summary")]
    pub summary: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "severity")]
    pub severity: String,
    #[serde(rename = "severityRank")]
    pub severity_rank: i16,
    #[serde(rename = "cvssScore")]
    pub cvss_score: Option<f64>,
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "cvssVector")]
    pub cvss_vector: Option<String>,
    #[serde(rename = "epss")]
    pub epss: Option<f64>,
    #[serde(rename = "epssPercentile")]
    pub epss_percentile: Option<f64>,
    #[serde(rename = "knownExploited")]
    pub known_exploited: bool,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "purl")]
    pub purl: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(300))")]
    #[serde(rename = "packageName")]
    pub package_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(300))")]
    #[serde(rename = "installedVersion")]
    pub installed_version: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "fixedVersions")]
    pub fixed_versions: Json,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "dependencyId")]
    pub dependency_id: Option<String>,
    #[serde(rename = "fromRange")]
    pub from_range: bool,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "dependencyScope")]
    pub dependency_scope: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "filePath")]
    pub file_path: Option<String>,
    #[serde(rename = "startLine")]
    pub start_line: Option<i32>,
    #[serde(rename = "endLine")]
    pub end_line: Option<i32>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "snippet")]
    pub snippet: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "secretPreview")]
    pub secret_preview: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "secretHmac")]
    pub secret_hmac: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "tags")]
    pub tags: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "details")]
    pub details: Json,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "resolution")]
    pub resolution: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "resolutionNote")]
    pub resolution_note: Option<String>,
    #[serde(rename = "dismissedUntil", with = "crate::js::timestamptz::option")]
    pub dismissed_until: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "triagedByUserId")]
    pub triaged_by_user_id: Option<String>,
    #[serde(rename = "triagedAt", with = "crate::js::timestamptz::option")]
    pub triaged_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "issueId")]
    pub issue_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "introducedByPullRequestId")]
    pub introduced_by_pull_request_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "firstSeenScanId")]
    pub first_seen_scan_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "lastSeenScanId")]
    pub last_seen_scan_id: String,
    #[serde(rename = "firstSeenAt", with = "crate::js::timestamptz")]
    pub first_seen_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "lastSeenAt", with = "crate::js::timestamptz")]
    pub last_seen_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "fixedAt", with = "crate::js::timestamptz::option")]
    pub fixed_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "slaDueAt", with = "crate::js::timestamptz::option")]
    pub sla_due_at: Option<TimeDateTimeWithTimeZone>,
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
    name: "merge_findings",
    columns: &[
        column("aliases", DdlDefault::Sql("'[]'::jsonb")),
        column("severity_rank", DdlDefault::Number("0")),
        column("known_exploited", DdlDefault::Bool(false)),
        column("fixed_versions", DdlDefault::Sql("'[]'::jsonb")),
        column("from_range", DdlDefault::Bool(false)),
        column("tags", DdlDefault::Sql("'[]'::jsonb")),
        column("details", DdlDefault::Sql("'{}'::jsonb")),
        column("status", DdlDefault::Sql("'open'")),
        column("first_seen_at", DdlDefault::Sql("now()")),
        column("last_seen_at", DdlDefault::Sql("now()")),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "merge_findings_fingerprint_idx",
            columns: &[asc("repository_id"), asc("fingerprint")],
            unique: true,
            method: "btree",
            filter: Some("\"merge_findings\".\"deleted_at\" IS NULL"),
        },
        Index {
            name: "merge_findings_repository_status_idx",
            columns: &[asc("repository_id"), asc("status"), desc("severity_rank")],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "merge_findings_status_sla_idx",
            columns: &[asc("status"), asc("sla_due_at")],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "merge_findings_issue_idx",
            columns: &[asc("issue_id")],
            unique: false,
            method: "btree",
            filter: Some("\"merge_findings\".\"issue_id\" IS NOT NULL"),
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
