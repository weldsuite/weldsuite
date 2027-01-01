//! `partners`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "partners")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "name")]
    pub name: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "legalName")]
    pub legal_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(2))")]
    #[serde(rename = "country")]
    pub country: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "taxId")]
    pub tax_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "billingEmail")]
    pub billing_email: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "supportEmail")]
    pub support_email: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "supportUrl")]
    pub support_url: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "websiteUrl")]
    pub website_url: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "logoUrl")]
    pub logo_url: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "stripeCustomerId")]
    pub stripe_customer_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[serde(rename = "statusChangedAt", with = "crate::js::timestamptz::option")]
    pub status_changed_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "dunningPausedUntil", with = "crate::js::timestamptz::option")]
    pub dunning_paused_until: Option<TimeDateTimeWithTimeZone>,
    /// Who collects from the partner's customers, as the partner chose:
    /// `weldsuite` or `partner`; `None` until it has.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "collects")]
    pub collects: Option<String>,
    /// WeldSuite approved this partner to collect itself.
    #[serde(rename = "mayCollect")]
    pub may_collect: bool,
    #[serde(rename = "collectRequestedAt", with = "crate::js::timestamptz::option")]
    pub collect_requested_at: Option<TimeDateTimeWithTimeZone>,
    /// The IBAN payouts go to.
    #[sea_orm(column_type = "String(StringLen::N(34))")]
    #[serde(rename = "payoutAccount")]
    pub payout_account: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(40))")]
    #[serde(rename = "supportPhone")]
    pub support_phone: Option<String>,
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
    name: "partners",
    columns: &[
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'active'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "may_collect",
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
        name: "partners_status_idx",
        columns: &[IndexColumn {
            expression: "status",
            is_expression: false,
            asc: true,
        }],
        unique: false,
        method: "btree",
        filter: None,
    }],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
