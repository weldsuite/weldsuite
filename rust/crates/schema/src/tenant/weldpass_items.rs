//! `weldpass_items`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "weldpass_items")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "vaultId")]
    pub vault_id: String,
    #[sea_orm(column_name = "type", column_type = "String(StringLen::N(20))")]
    #[serde(rename = "type")]
    pub type_: String,
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "title")]
    pub title: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "subtitle")]
    pub subtitle: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "url")]
    pub url: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "host")]
    pub host: Option<String>,
    #[serde(rename = "hasTotp")]
    pub has_totp: bool,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "ciphertext")]
    pub ciphertext: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "dekWrapped")]
    pub dek_wrapped: String,
    #[serde(rename = "passwordChangedAt", with = "crate::js::timestamptz::option")]
    pub password_changed_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "version")]
    pub version: i32,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "updatedBy")]
    pub updated_by: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "deletedAt", with = "crate::js::timestamptz::option")]
    pub deleted_at: Option<TimeDateTimeWithTimeZone>,
    /// The template the item was made from (ADR PASS-012): a built-in
    /// template's slug or a `weldpass_item_templates` id. Copied from the
    /// sealed document on each write, for the list's icon and filter; the
    /// template may be gone.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "templateId")]
    pub template_id: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "weldpass_items",
    columns: &[
        DdlColumn {
            name: "has_totp",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "version",
            sql_type: None,
            default: Some(DdlDefault::Number("1")),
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
            name: "weldpass_items_vault_idx",
            columns: &[IndexColumn {
                expression: "vault_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "weldpass_items_host_idx",
            columns: &[IndexColumn {
                expression: "host",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
