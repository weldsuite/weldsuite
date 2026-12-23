//! `project_change_requests`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "project_change_requests")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "number")]
    pub number: i32,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "title")]
    pub title: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "description")]
    pub description: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "requestedBy")]
    pub requested_by: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "requestedByName")]
    pub requested_by_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "Decimal(Some((18, 2)))")]
    #[serde(
        rename = "costDelta",
        serialize_with = "crate::js::Numeric::<2>::serialize_option"
    )]
    pub cost_delta: Option<BigDecimal>,
    /// How many hours the change adds to (or, negative, takes from) the
    /// project's budgeted hours once approved.
    #[sea_orm(column_type = "Decimal(Some((18, 2)))")]
    #[serde(
        rename = "hoursDelta",
        serialize_with = "crate::js::Numeric::<2>::serialize_option"
    )]
    pub hours_delta: Option<BigDecimal>,
    #[serde(rename = "scheduleDeltaDays")]
    pub schedule_delta_days: Option<i32>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "planChanges")]
    pub plan_changes: Option<Json>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "scopeChanges")]
    pub scope_changes: Option<Json>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "route")]
    pub route: Option<String>,
    #[serde(rename = "submittedAt", with = "crate::js::timestamptz::option")]
    pub submitted_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "decidedAt", with = "crate::js::timestamptz::option")]
    pub decided_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "baselineId")]
    pub baseline_id: Option<String>,
    #[serde(rename = "clientVisible")]
    pub client_visible: bool,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: String,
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

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "project_change_requests",
    columns: &[
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'draft'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "client_visible",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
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
    indexes: &[
        Index {
            name: "project_change_requests_project_number_idx",
            columns: &[
                IndexColumn {
                    expression: "project_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "number",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "project_change_requests_project_status_idx",
            columns: &[
                IndexColumn {
                    expression: "project_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "status",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[ForeignKey {
        name: "project_change_requests_project_id_projects_id_fk",
        columns: &["project_id"],
        references: "projects",
        referenced_columns: &["id"],
        on_delete: "no action",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[
        Check {
            name: "project_change_requests_status_check",
            expression: "\"project_change_requests\".\"status\" in ('draft', 'assessing', 'awaiting_approval', 'approved', 'rejected', 'implemented', 'withdrawn')",
        },
        Check {
            name: "project_change_requests_route_check",
            expression: "\"project_change_requests\".\"route\" is null or \"project_change_requests\".\"route\" in ('manager', 'board')",
        },
    ],
};
