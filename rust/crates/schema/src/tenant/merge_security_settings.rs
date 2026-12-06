//! `merge_security_settings`: the workspace's WeldMerge security policy, one
//! row (Settings → Apps → WeldMerge → Security).

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "merge_security_settings")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "prScans")]
    pub pr_scans: bool,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "prFailSeverity")]
    pub pr_fail_severity: String,
    #[serde(rename = "failOnError")]
    pub fail_on_error: bool,
    #[serde(rename = "scanForkPullRequests")]
    pub scan_fork_pull_requests: bool,
    #[serde(rename = "ignoreDevDependenciesInPr")]
    pub ignore_dev_dependencies_in_pr: bool,
    #[serde(rename = "allRepositories")]
    pub all_repositories: bool,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "enabledKinds")]
    pub enabled_kinds: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "ignorePaths")]
    pub ignore_paths: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "disabledRules")]
    pub disabled_rules: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "licenceAllow")]
    pub licence_allow: Json,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "licenceDeny")]
    pub licence_deny: Json,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "licenceMode")]
    pub licence_mode: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "autoIssueSeverity")]
    pub auto_issue_severity: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "autoIssueTeamId")]
    pub auto_issue_team_id: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "slaDays")]
    pub sla_days: Json,
    #[serde(rename = "storeSnippets")]
    pub store_snippets: bool,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "updatedByUserId")]
    pub updated_by_user_id: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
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

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "merge_security_settings",
    columns: &[
        column("pr_scans", DdlDefault::Bool(true)),
        column("pr_fail_severity", DdlDefault::Sql("'high'")),
        column("fail_on_error", DdlDefault::Bool(false)),
        column("scan_fork_pull_requests", DdlDefault::Bool(true)),
        column("ignore_dev_dependencies_in_pr", DdlDefault::Bool(false)),
        column("all_repositories", DdlDefault::Bool(false)),
        column(
            "enabled_kinds",
            DdlDefault::Sql("'[\"dependency\",\"secret\",\"code\",\"config\",\"licence\"]'::jsonb"),
        ),
        column("ignore_paths", DdlDefault::Sql("'[]'::jsonb")),
        column("disabled_rules", DdlDefault::Sql("'[]'::jsonb")),
        column("licence_allow", DdlDefault::Sql("'[]'::jsonb")),
        column("licence_deny", DdlDefault::Sql("'[]'::jsonb")),
        column("licence_mode", DdlDefault::Sql("'report'")),
        column(
            "sla_days",
            DdlDefault::Sql("'{\"critical\":7,\"high\":30,\"medium\":90}'::jsonb"),
        ),
        column("store_snippets", DdlDefault::Bool(true)),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
