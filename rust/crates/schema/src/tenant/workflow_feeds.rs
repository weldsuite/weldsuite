//! `workflow_feeds`: what the last check of each RSS or Atom feed trigger
//! saw (`weldsuite cron workflow-polls`), one row per trigger.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "workflow_feeds")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "workflowId")]
    pub workflow_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "triggerId")]
    pub trigger_id: String,
    /// The feed the row is about; another URL on the trigger starts over.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "url")]
    pub url: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "etag")]
    pub etag: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "lastModified")]
    pub last_modified: Option<String>,
    /// Item key to content hash. Null until the first successful check, which
    /// records what is there and starts nothing.
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "seen")]
    pub seen: Option<Json>,
    #[serde(rename = "lastCheckedAt", with = "crate::js::timestamp::option")]
    pub last_checked_at: Option<TimeDateTime>,
    #[serde(rename = "lastSuccessAt", with = "crate::js::timestamp::option")]
    pub last_success_at: Option<TimeDateTime>,
    /// Why the last check failed, as a code; null after a success.
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "lastError")]
    pub last_error: Option<String>,
    /// Failed checks in a row: the wait before the next one grows with it.
    #[serde(rename = "failureCount")]
    pub failure_count: i32,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "workflow_feeds",
    columns: &[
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
        DdlColumn {
            name: "failure_count",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[Index {
        name: "workflow_feeds_workflow_trigger_uidx",
        columns: &[
            IndexColumn {
                expression: "workflow_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "trigger_id",
                is_expression: false,
                asc: true,
            },
        ],
        unique: true,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
