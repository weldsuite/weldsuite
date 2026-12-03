//! `weldpass_item_templates`: a workspace's own WeldPass item templates (ADR
//! PASS-012). A template is a base item type and the custom fields an item
//! made from it starts with, without values: nothing in it is secret, so it
//! is stored in the clear. The built-in templates ship with the clients and
//! have no rows. An item copies the fields when it is made and keeps the
//! template's id, so editing or deleting a template changes no item.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "weldpass_item_templates")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `workspaces.id` (`ws_…`).
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "name")]
    pub name: String,
    /// A lucide icon name; `None` for the base type's icon.
    #[sea_orm(column_type = "String(StringLen::N(50))")]
    #[serde(rename = "icon")]
    pub icon: Option<String>,
    /// The item type it makes: `login`, `note` or `card`.
    #[sea_orm(column_name = "type", column_type = "String(StringLen::N(20))")]
    #[serde(rename = "type")]
    pub type_: String,
    /// `[{ id, label, kind }]`, in order.
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "fields")]
    pub fields: Json,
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
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "weldpass_item_templates",
    columns: &[
        DdlColumn {
            name: "fields",
            sql_type: None,
            default: Some(DdlDefault::Sql("'[]'::jsonb")),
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
    indexes: &[Index {
        // One name per workspace, whatever its case: the picker lists them
        // by name.
        name: "weldpass_item_templates_name_uidx",
        columns: &[
            IndexColumn {
                expression: "workspace_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "lower(\"name\"::text)",
                is_expression: true,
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
