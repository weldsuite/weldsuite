//! `peppol_messages`.
//!
//! One row per e-invoice sent or received over Peppol.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "peppol_messages")]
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
    #[serde(rename = "entityId")]
    pub entity_id: String,
    /// `out` or `in`.
    #[sea_orm(column_type = "String(StringLen::N(10))")]
    #[serde(rename = "direction")]
    pub direction: String,
    /// `invoice` or `credit_note`.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "documentType")]
    pub document_type: String,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "documentNumber")]
    pub document_number: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "invoiceId")]
    pub invoice_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "billId")]
    pub bill_id: Option<String>,
    /// The inbox document a received e-invoice became (`documents.id`).
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "documentId")]
    pub document_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(80))")]
    #[serde(rename = "senderId")]
    pub sender_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(80))")]
    #[serde(rename = "receiverId")]
    pub receiver_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "provider")]
    pub provider: String,
    /// The document at the access point.
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "providerMessageId")]
    pub provider_message_id: Option<String>,
    /// Out: `queued`, `sending`, `sent` or `failed`. In: `received` or `failed`.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "error")]
    pub error: Option<String>,
    /// The UBL exactly as it was sent or received.
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "fileKey")]
    pub file_key: Option<String>,
    #[serde(rename = "attempts")]
    pub attempts: i32,
    #[serde(rename = "nextAttemptAt", with = "crate::js::timestamptz::option")]
    pub next_attempt_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "completedAt", with = "crate::js::timestamptz::option")]
    pub completed_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "peppol_messages",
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
            name: "attempts",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "peppol_messages_provider_uidx",
            columns: &[
                IndexColumn {
                    expression: "provider",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "provider_message_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "peppol_messages_entity_idx",
            columns: &[
                IndexColumn {
                    expression: "entity_id",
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
        },
        Index {
            name: "peppol_messages_invoice_idx",
            columns: &[IndexColumn {
                expression: "invoice_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "peppol_messages_document_idx",
            columns: &[IndexColumn {
                expression: "document_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "peppol_messages_due_idx",
            columns: &[
                IndexColumn {
                    expression: "status",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "next_attempt_at",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
