//! `presentation_poll_responses`.
//!
//! An audience answer to a poll during a show; one per respondent and poll, changed in place.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "presentation_poll_responses")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "showId")]
    pub show_id: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "pollId")]
    pub poll_id: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "slideId")]
    pub slide_id: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "respondentHash")]
    pub respondent_hash: String,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "displayName")]
    pub display_name: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "answer")]
    pub answer: Json,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "presentation_poll_responses",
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
    ],
    primary_key: None,
    indexes: &[Index {
        name: "presentation_poll_responses_respondent_idx",
        columns: &[
            IndexColumn {
                expression: "show_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "poll_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "respondent_hash",
                is_expression: false,
                asc: true,
            },
        ],
        unique: true,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[ForeignKey {
        name: "presentation_poll_responses_show_id_presentation_shows_id_fk",
        columns: &["show_id"],
        references: "presentation_shows",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
