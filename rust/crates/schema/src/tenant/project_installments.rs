//! `project_installments`: the invoice schedule of a fixed-price project (ADR BOOKS-018).

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "project_installments")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "projectId")]
    pub project_id: String,
    /// The legal entity that invoices it.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "entityId")]
    pub entity_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "name")]
    pub name: String,
    /// What it bills: this, or [`Self::percentage`] of the project's price.
    #[sea_orm(column_type = "Decimal(Some((15, 2)))")]
    #[serde(
        rename = "amount",
        serialize_with = "crate::js::Numeric::<2>::serialize_option"
    )]
    pub amount: Option<BigDecimal>,
    #[sea_orm(column_type = "Decimal(Some((5, 2)))")]
    #[serde(
        rename = "percentage",
        serialize_with = "crate::js::Numeric::<2>::serialize_option"
    )]
    pub percentage: Option<BigDecimal>,
    /// When it is due: on this day, or when [`Self::milestone_id`] is completed.
    #[serde(rename = "dueOn", with = "crate::js::date::option")]
    pub due_on: Option<TimeDate>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "milestoneId")]
    pub milestone_id: Option<String>,
    /// The invoice (and its line) that bills it, as on `time_entries`.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "invoiceId")]
    pub invoice_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "invoiceItemId")]
    pub invoice_item_id: Option<String>,
    /// What it came to when it was invoiced.
    #[sea_orm(column_type = "Decimal(Some((15, 2)))")]
    #[serde(
        rename = "invoicedAmount",
        serialize_with = "crate::js::Numeric::<2>::serialize_option"
    )]
    pub invoiced_amount: Option<BigDecimal>,
    /// When it was put on an invoice, kept when that draft is deleted: an
    /// installment is drafted by itself only once.
    #[serde(rename = "draftedAt", with = "crate::js::timestamp::option")]
    pub drafted_at: Option<TimeDateTime>,
    /// Why it was due but could not be drafted.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "blockedReason")]
    pub blocked_reason: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
    #[serde(rename = "deletedAt", with = "crate::js::timestamp::option")]
    pub deleted_at: Option<TimeDateTime>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "project_installments",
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
    indexes: &[
        Index {
            name: "project_installments_project_idx",
            columns: &[IndexColumn {
                expression: "project_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "project_installments_milestone_idx",
            columns: &[IndexColumn {
                expression: "milestone_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "project_installments_due_idx",
            columns: &[IndexColumn {
                expression: "due_on",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "project_installments_invoice_idx",
            columns: &[IndexColumn {
                expression: "invoice_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[ForeignKey {
        name: "project_installments_project_id_projects_id_fk",
        columns: &["project_id"],
        references: "projects",
        referenced_columns: &["id"],
        on_delete: "no action",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[
        Check {
            name: "project_installments_value_check",
            expression: "num_nonnulls(\"project_installments\".\"amount\", \"project_installments\".\"percentage\") = 1",
        },
        Check {
            name: "project_installments_trigger_check",
            expression: "num_nonnulls(\"project_installments\".\"due_on\", \"project_installments\".\"milestone_id\") = 1",
        },
    ],
};
