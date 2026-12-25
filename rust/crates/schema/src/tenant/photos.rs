//! `photos`: what WeldPhotos knows of a photo or video. The original
//! is a `files` row (`entity_type` `photo`), which holds its name, size,
//! object and whether it is in the trash.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "photos")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(255))"
    )]
    /// The `files` row, and the id of the photo.
    #[serde(rename = "fileId")]
    pub file_id: String,
    /// Who uploaded it. It is theirs alone until they put it in a shared
    /// album.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "ownerId")]
    pub owner_id: String,
    /// `photo` or `video`.
    #[sea_orm(column_type = "String(StringLen::N(10))")]
    #[serde(rename = "kind")]
    pub kind: String,
    /// When it was taken, by the clock of the camera: no time zone.
    #[serde(rename = "takenAt", with = "crate::js::timestamp")]
    pub taken_at: TimeDateTime,
    #[serde(rename = "width")]
    pub width: Option<i32>,
    #[serde(rename = "height")]
    pub height: Option<i32>,
    /// A video's length.
    #[serde(rename = "durationMs")]
    pub duration_ms: Option<i32>,
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "camera")]
    pub camera: Option<String>,
    #[serde(rename = "latitude")]
    pub latitude: Option<f64>,
    #[serde(rename = "longitude")]
    pub longitude: Option<f64>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "description")]
    pub description: Option<String>,
    #[serde(rename = "isFavorite")]
    pub is_favorite: bool,
    /// Tells whether its owner already has the same file.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "fingerprint")]
    pub fingerprint: Option<String>,
    /// The object of the small picture in the timeline.
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "thumbKey")]
    pub thumb_key: Option<String>,
    /// The object of the screen-sized picture in the viewer.
    #[sea_orm(column_type = "String(StringLen::N(1000))")]
    #[serde(rename = "previewKey")]
    pub preview_key: Option<String>,
    /// What the two pictures take together; counted as storage.
    #[serde(rename = "previewBytes")]
    pub preview_bytes: i32,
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
    name: "photos",
    columns: &[
        DdlColumn {
            name: "is_favorite",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "preview_bytes",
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
    primary_key: None,
    indexes: &[
        Index {
            name: "photos_owner_taken_idx",
            columns: &[
                IndexColumn {
                    expression: "owner_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "taken_at",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "file_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "photos_owner_fingerprint_idx",
            columns: &[
                IndexColumn {
                    expression: "owner_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "fingerprint",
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
        name: "photos_file_id_files_id_fk",
        columns: &["file_id"],
        references: "files",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
