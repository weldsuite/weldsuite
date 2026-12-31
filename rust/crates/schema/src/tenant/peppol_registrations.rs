//! `peppol_registrations`.
//!
//! A legal entity on the Peppol network: the participant id it receives under
//! and its account at the access point.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "peppol_registrations")]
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
    #[serde(rename = "deletedAt", with = "crate::js::timestamptz::option")]
    pub deleted_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "entityId")]
    pub entity_id: String,
    /// `scheme:value`, such as `0106:12345678`.
    #[sea_orm(column_type = "String(StringLen::N(80))")]
    #[serde(rename = "participantId")]
    pub participant_id: String,
    /// The access point (`e-invoice.be`).
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "provider")]
    pub provider: String,
    /// The company at the access point.
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "providerRef")]
    pub provider_ref: Option<String>,
    /// The key of that company at the access point, sealed.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "apiKeyEncrypted")]
    pub api_key_encrypted: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "webhookId")]
    pub webhook_id: Option<String>,
    /// What the access point signs its calls with, sealed.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "webhookSecretEncrypted")]
    pub webhook_secret_encrypted: Option<String>,
    /// `pending`, `active`, `failed` or `removed`.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "error")]
    pub error: Option<String>,
    #[serde(rename = "registeredAt", with = "crate::js::timestamptz::option")]
    pub registered_at: Option<TimeDateTimeWithTimeZone>,
    /// Until when the access point's inbox was read.
    #[serde(rename = "receivedCheckedAt", with = "crate::js::timestamptz::option")]
    pub received_checked_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "peppol_registrations",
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
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'pending'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[Index {
        name: "peppol_registrations_entity_uidx",
        columns: &[IndexColumn {
            expression: "entity_id",
            is_expression: false,
            asc: true,
        }],
        unique: true,
        method: "btree",
        filter: Some("\"peppol_registrations\".\"deleted_at\" IS NULL"),
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
