//! `photo_album_items`: which photos are in which album.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "photo_album_items")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "albumId")]
    pub album_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fileId")]
    pub file_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "addedBy")]
    pub added_by: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "photo_album_items",
    columns: &[DdlColumn {
        name: "created_at",
        sql_type: None,
        default: Some(DdlDefault::Sql("now()")),
        generated: None,
        default_fn: false,
        on_update: false,
    }],
    primary_key: None,
    indexes: &[
        Index {
            name: "photo_album_items_album_file_idx",
            columns: &[
                IndexColumn {
                    expression: "album_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "file_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "photo_album_items_file_idx",
            columns: &[IndexColumn {
                expression: "file_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[
        ForeignKey {
            name: "photo_album_items_album_id_photo_albums_id_fk",
            columns: &["album_id"],
            references: "photo_albums",
            referenced_columns: &["id"],
            on_delete: "cascade",
            on_update: "no action",
        },
        ForeignKey {
            name: "photo_album_items_file_id_photos_file_id_fk",
            columns: &["file_id"],
            references: "photos",
            referenced_columns: &["file_id"],
            on_delete: "cascade",
            on_update: "no action",
        },
    ],
    uniques: &[],
    checks: &[],
};
