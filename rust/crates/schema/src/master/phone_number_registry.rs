//! `phone_number_registry`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "phone_number_registry")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(50))"
    )]
    #[serde(rename = "phoneNumber")]
    pub phone_number: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "clerkOrgId")]
    pub clerk_org_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "voipPhoneNumberId")]
    pub voip_phone_number_id: String,
    #[serde(rename = "isActive")]
    pub is_active: bool,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
    /// The carrier the number was bought from (`didww`); empty for numbers
    /// of a customer's own phone system, which WeldSuite doesn't bill.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provider")]
    pub provider: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(5))")]
    #[serde(rename = "countryCode")]
    pub country_code: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "numberType")]
    pub number_type: Option<String>,
    /// What the number costs a month in tokens (ADR CALL-012); empty for a
    /// number WeldSuite doesn't bill.
    #[serde(rename = "monthlyPriceTokens")]
    pub monthly_price_tokens: Option<i32>,
    /// The start of the first month not paid for yet: the renewal job charges
    /// the month ahead once this has passed.
    #[serde(rename = "paidUntil", with = "crate::js::timestamp::option")]
    pub paid_until: Option<TimeDateTime>,
    /// Set while the month couldn't be paid: the number takes and makes no
    /// calls until a top-up pays it (ADR BILL-019).
    #[serde(rename = "pausedAt", with = "crate::js::timestamp::option")]
    pub paused_at: Option<TimeDateTime>,
    /// When billing admins were last told the bought tokens won't cover the
    /// month ahead, so they're told once per month.
    #[serde(rename = "renewalRemindedAt", with = "crate::js::timestamp::option")]
    pub renewal_reminded_at: Option<TimeDateTime>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "phone_number_registry",
    columns: &[
        DdlColumn {
            name: "is_active",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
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
            name: "phone_number_registry_org_idx",
            columns: &[IndexColumn {
                expression: "clerk_org_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "phone_number_registry_active_idx",
            columns: &[IndexColumn {
                expression: "is_active",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "phone_number_registry_paid_until_idx",
            columns: &[IndexColumn {
                expression: "paid_until",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: Some("\"phone_number_registry\".\"monthly_price_tokens\" IS NOT NULL"),
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
