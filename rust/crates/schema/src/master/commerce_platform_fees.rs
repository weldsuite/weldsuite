//! `commerce_platform_fees`: WeldSuite's transaction fee on WeldCommerce
//! storefront payments (ADR COM-015), one row per paid storefront payment
//! that carries one. The tenant's `commerce_payments` row says what the fee
//! is; this row is the master copy the monthly fee invoice, the WeldCommerce
//! payments tab and staff reports read, so none of them opens a tenant.
//! `weldsuite_core_domain::storefront_fee` writes it.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "commerce_platform_fees")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `workspaces.id`.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    /// The tenant's `commerce_payments.id`.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "paymentId")]
    pub payment_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "orderId")]
    pub order_id: String,
    /// Mollie's id of the payment (`tr_…`).
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "providerPaymentId")]
    pub provider_payment_id: Option<String>,
    /// `application_fee` (Mollie Connect: Mollie pays it to WeldSuite) or
    /// `wallet` (a pasted API key: taken in tokens when the payment is paid).
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "method")]
    pub method: String,
    /// `shadow` (what it would have been), `test` (a test payment),
    /// `collected`, `charged`, `waived` (the wallet couldn't pay all of it)
    /// or `returned` (all of it given back on refunds).
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(3))")]
    #[serde(rename = "currency")]
    pub currency: String,
    /// The payment's amount, in cents.
    #[serde(rename = "paymentMinor")]
    pub payment_minor: i64,
    /// The part of the payment the fee is taken on: excluding VAT.
    #[serde(rename = "baseMinor")]
    pub base_minor: i64,
    /// The plan's `storefrontFeeBasisPoints` when the fee was recorded (the
    /// fee itself was fixed when the payment was created).
    #[serde(rename = "basisPoints")]
    pub basis_points: i32,
    /// The fee, in cents.
    #[serde(rename = "feeMinor")]
    pub fee_minor: i64,
    /// What was taken: by Mollie, or in tokens (a token is a cent).
    #[serde(rename = "chargedMinor")]
    pub charged_minor: i64,
    /// What an empty wallet couldn't pay, written off (ADR BILL-019).
    #[serde(rename = "waivedMinor")]
    pub waived_minor: i64,
    /// What refunds gave back, as tokens.
    #[serde(rename = "returnedMinor")]
    pub returned_minor: i64,
    /// What of `returned_minor` a monthly fee invoice has netted already.
    #[serde(rename = "returnedInvoicedMinor")]
    pub returned_invoiced_minor: i64,
    #[serde(rename = "testmode")]
    pub testmode: bool,
    /// The UTC calendar month the payment was paid in, `2026-12`.
    #[sea_orm(column_type = "String(StringLen::N(7))")]
    #[serde(rename = "period")]
    pub period: String,
    #[serde(rename = "paidAt", with = "crate::js::timestamptz")]
    pub paid_at: TimeDateTimeWithTimeZone,
    /// The `billing_payments` row whose invoice bills this fee.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "invoiceChargeId")]
    pub invoice_charge_id: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

const fn zero(name: &'static str) -> DdlColumn {
    DdlColumn {
        name,
        sql_type: None,
        default: Some(DdlDefault::Number("0")),
        generated: None,
        default_fn: false,
        on_update: false,
    }
}

const fn now(name: &'static str) -> DdlColumn {
    DdlColumn {
        name,
        sql_type: None,
        default: Some(DdlDefault::Sql("now()")),
        generated: None,
        default_fn: false,
        on_update: false,
    }
}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "commerce_platform_fees",
    columns: &[
        zero("charged_minor"),
        zero("waived_minor"),
        zero("returned_minor"),
        zero("returned_invoiced_minor"),
        DdlColumn {
            name: "testmode",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        now("created_at"),
        now("updated_at"),
    ],
    primary_key: None,
    indexes: &[
        // One fee per payment: recording it again changes nothing.
        Index {
            name: "commerce_platform_fees_payment_uidx",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "payment_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        // The payments tab's month.
        Index {
            name: "commerce_platform_fees_workspace_period_idx",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "period",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        // The monthly fee invoice reads only what it hasn't billed yet.
        Index {
            name: "commerce_platform_fees_to_invoice_idx",
            columns: &[IndexColumn {
                expression: "workspace_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: Some(
                "\"commerce_platform_fees\".\"method\" = 'application_fee' AND \"commerce_platform_fees\".\"status\" IN ('collected', 'returned') AND (\"commerce_platform_fees\".\"invoice_charge_id\" IS NULL OR \"commerce_platform_fees\".\"returned_minor\" > \"commerce_platform_fees\".\"returned_invoiced_minor\")",
            ),
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
