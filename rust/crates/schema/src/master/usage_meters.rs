//! `usage_meters`: the meter engine's counts (ADR BILL-017), one row per
//! workspace, meter and UTC calendar month. `weldsuite_core_domain::meters`
//! writes it; `GET /api/billing/limits` reads it, and the billing renewals
//! job sends the 80% and 100% warnings it stamps.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "usage_meters")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(255))"
    )]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    /// The meter's key in `rust/catalogs/plan-limits.json` (`workflow_runs`, …).
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(40))"
    )]
    #[serde(rename = "meter")]
    pub meter: String,
    /// The UTC calendar month, `2026-12`.
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(7))"
    )]
    #[serde(rename = "period")]
    pub period: String,
    /// Uses counted this month.
    #[serde(rename = "used")]
    pub used: i64,
    /// Blocks past the allowance paid for this month.
    #[serde(rename = "blocksCharged")]
    pub blocks_charged: i32,
    /// The tokens those blocks cost.
    #[serde(rename = "tokensCharged")]
    pub tokens_charged: i64,
    /// Use crossed 80% of the allowance: the billing owners' warning is due.
    #[serde(rename = "warn80DueAt", with = "crate::js::timestamptz::option")]
    pub warn_80_due_at: Option<TimeDateTimeWithTimeZone>,
    /// Use reached the allowance: the billing owners' warning is due.
    #[serde(rename = "warn100DueAt", with = "crate::js::timestamptz::option")]
    pub warn_100_due_at: Option<TimeDateTimeWithTimeZone>,
    /// The 80% warning went out (once a month).
    #[serde(rename = "warned80At", with = "crate::js::timestamptz::option")]
    pub warned_80_at: Option<TimeDateTimeWithTimeZone>,
    /// The 100% warning went out (once a month).
    #[serde(rename = "warned100At", with = "crate::js::timestamptz::option")]
    pub warned_100_at: Option<TimeDateTimeWithTimeZone>,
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
    name: "usage_meters",
    columns: &[
        DdlColumn {
            name: "used",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "blocks_charged",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "tokens_charged",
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
    primary_key: Some(DdlPrimaryKey {
        name: "usage_meters_workspace_id_meter_period_pk",
        columns: &["workspace_id", "meter", "period"],
    }),
    // The billing renewals job reads only the rows with a warning due.
    indexes: &[Index {
        name: "usage_meters_warning_due_idx",
        columns: &[IndexColumn {
            expression: "workspace_id",
            is_expression: false,
            asc: true,
        }],
        unique: false,
        method: "btree",
        filter: Some(
            "\"usage_meters\".\"warn_80_due_at\" IS NOT NULL OR \"usage_meters\".\"warn_100_due_at\" IS NOT NULL",
        ),
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
