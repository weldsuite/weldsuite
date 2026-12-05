//! `presentation_publications`.
//!
//! A deck published to the workspace or to anyone with the link. The token and password hashes are in the master registry only.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "presentation_publications")]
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
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "presentationId")]
    pub presentation_id: String,
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "access")]
    pub access: String,
    #[serde(rename = "updateAutomatically")]
    pub update_automatically: bool,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "versionId")]
    pub version_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "snapshotKey")]
    pub snapshot_key: Option<String>,
    #[serde(rename = "expiresAt", with = "crate::js::timestamptz::option")]
    pub expires_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdById")]
    pub created_by_id: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "presentation_publications",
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
            name: "access",
            sql_type: None,
            default: Some(DdlDefault::Sql("'workspace'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "update_automatically",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[Index {
        name: "presentation_publications_presentation_idx",
        columns: &[IndexColumn {
            expression: "presentation_id",
            is_expression: false,
            asc: true,
        }],
        unique: true,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[ForeignKey {
        name: "presentation_publications_presentation_id_presentations_id_fk",
        columns: &["presentation_id"],
        references: "presentations",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
