//! `personal_addresses`.
//!
//! The addresses private people chose at sign-up on the deployment's own
//! domain (`name@weldmail.com`): each is somebody's login and their first
//! mailbox. An address is claimed here before its account and its workspace
//! exist. The row of an account is never deleted, so its address is never
//! handed to somebody else.
//!
//! - `user_id` set: that account's login, with the hash of its recovery code.
//! - `user_id` null, `held_until` set: a sign-up is under way; free again
//!   after that moment.
//! - both null: blocked, nobody can claim it.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "personal_addresses")]
pub struct Model {
    /// Lower case.
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(255))"
    )]
    #[serde(rename = "email")]
    pub email: String,
    /// The address without the dots, dashes and underscores of its name:
    /// `anna.devries` and `annadevries` are the same address to a person.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "sameAs")]
    pub same_as: String,
    /// The identity provider's account.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "userId")]
    pub user_id: Option<String>,
    /// SHA-256 of the recovery code, hex. The code has 125 random bits.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "recoveryCodeHash", skip_serializing)]
    pub recovery_code_hash: Option<String>,
    #[serde(rename = "heldUntil", with = "crate::js::timestamptz::option")]
    pub held_until: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "personal_addresses",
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
    uniques: &[
        Unique {
            name: "personal_addresses_same_as_unique",
            columns: &["same_as"],
            nulls_not_distinct: false,
        },
        Unique {
            name: "personal_addresses_user_id_unique",
            columns: &["user_id"],
            nulls_not_distinct: false,
        },
    ],
    checks: &[],
};
