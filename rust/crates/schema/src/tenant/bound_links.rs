//! `bound_links`.
//!
//! One tracked link of a campaign, numbered in document order, with its click totals.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_links")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "campaignId")]
    pub campaign_id: String,
    #[serde(rename = "idx")]
    pub idx: i32,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "url")]
    pub url: String,
    #[serde(rename = "clickTotal")]
    pub click_total: i32,
    #[serde(rename = "clickUnique")]
    pub click_unique: i32,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "bound_links",
    columns: &[
        DdlColumn {
            name: "click_total",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "click_unique",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "bound_links_campaign_idx_unique",
        columns: &["campaign_id", "idx"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
