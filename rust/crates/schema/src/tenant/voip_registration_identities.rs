//! `voip_registration_identities` (`vrid_`): a person or a company the
//! workspace registers its phone numbers to, as the carrier's regulation asks
//! (DIDWW `identities`). Only what the purchase screens list is kept here;
//! the other fields (ID number, birth date, VAT number, …) stay at the
//! carrier and are read from it when the identity is edited.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "voip_registration_identities")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provider")]
    pub provider: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerIdentityId")]
    pub provider_identity_id: String,
    /// `personal` or `business`.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "identityType")]
    pub identity_type: String,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "firstName")]
    pub first_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "lastName")]
    pub last_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "companyName")]
    pub company_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(5))")]
    #[serde(rename = "countryCode")]
    pub country_code: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdByUserId")]
    pub created_by_user_id: String,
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

const fn column(name: &'static str, default: DdlDefault) -> DdlColumn {
    DdlColumn {
        name,
        sql_type: None,
        default: Some(default),
        generated: None,
        default_fn: false,
        on_update: false,
    }
}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "voip_registration_identities",
    columns: &[
        column("provider", DdlDefault::Sql("'didww'")),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "voip_registration_identities_provider_id_unique",
        columns: &["provider", "provider_identity_id"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};

