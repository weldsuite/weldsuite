//! `free_phone_numbers`.
//!
//! The mobile numbers people proved with a texted code to start on the free
//! plan of private people with an address of ours instead of an email
//! address: one number, one person. The number itself is not stored, only a
//! keyed hash of it. The row goes when the person's account is deleted.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "free_phone_numbers")]
pub struct Model {
    /// HMAC-SHA256 of the number, hex, with the server's own key.
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(64))"
    )]
    #[serde(rename = "numberHash", skip_serializing)]
    pub number_hash: String,
    /// The identity provider's account.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "free_phone_numbers",
    columns: &[DdlColumn {
        name: "created_at",
        sql_type: None,
        default: Some(DdlDefault::Sql("now()")),
        generated: None,
        default_fn: false,
        on_update: false,
    }],
    primary_key: None,
    indexes: &[],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "free_phone_numbers_user_id_unique",
        columns: &["user_id"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
