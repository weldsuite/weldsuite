//! `photo_albums`: the albums of WeldPhotos.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "photo_albums")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "ownerId")]
    pub owner_id: String,
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "name")]
    pub name: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "description")]
    pub description: Option<String>,
    /// Who sees it besides its owner: `private` (nobody), `people` (those in
    /// `photo_album_shares`) or `workspace` (every member).
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "access")]
    pub access: String,
    /// Whoever sees it may add photos of their own.
    #[serde(rename = "othersCanAdd")]
    pub others_can_add: bool,
    /// The photo on its cover; empty for the newest one in it.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "coverFileId")]
    pub cover_file_id: Option<String>,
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
    name: "photo_albums",
    columns: &[
        DdlColumn {
            name: "access",
            sql_type: None,
            default: Some(DdlDefault::Sql("'private'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "others_can_add",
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
    indexes: &[Index {
        name: "photo_albums_owner_idx",
        columns: &[IndexColumn {
            expression: "owner_id",
            is_expression: false,
            asc: true,
        }],
        unique: false,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[ForeignKey {
        name: "photo_albums_cover_file_id_photos_file_id_fk",
        columns: &["cover_file_id"],
        references: "photos",
        referenced_columns: &["file_id"],
        on_delete: "set null",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
