//! `bound_consent_events`.
//!
//! The append-only consent log: every request, confirmation, opt-out and erasure, with who did it and the evidence. Keeps a hash of the address only.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "bound_consent_events")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "personId")]
    pub person_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "topicId")]
    pub topic_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "subscriptionId")]
    pub subscription_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "emailHash")]
    pub email_hash: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "action")]
    pub action: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "source")]
    pub source: String,
    #[sea_orm(column_type = "String(StringLen::N(10))")]
    #[serde(rename = "actorType")]
    pub actor_type: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "actorId")]
    pub actor_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "ip")]
    pub ip: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "userAgent")]
    pub user_agent: Option<String>,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "detail")]
    pub detail: Option<Json>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "bound_consent_events",
    columns: &[DdlColumn {
        name: "created_at",
        sql_type: None,
        default: Some(DdlDefault::Sql("now()")),
        generated: None,
        default_fn: false,
        on_update: false,
    }],
    primary_key: None,
    indexes: &[Index {
        name: "bound_consent_events_person_idx",
        columns: &[
            IndexColumn {
                expression: "person_id",
                is_expression: false,
                asc: true,
            },
            IndexColumn {
                expression: "created_at",
                is_expression: false,
                asc: true,
            },
        ],
        unique: false,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
