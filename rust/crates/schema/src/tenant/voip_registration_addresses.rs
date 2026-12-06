//! `voip_registration_addresses` (`vrad_`): an address of a registration
//! identity, where the workspace's phone numbers are registered (DIDWW
//! `addresses`). A local number needs one in its area, so a workspace may
//! have several.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "voip_registration_addresses")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `voip_registration_identities.id`.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "identityId")]
    pub identity_id: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provider")]
    pub provider: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerAddressId")]
    pub provider_address_id: String,
    #[sea_orm(column_type = "String(StringLen::N(5))")]
    #[serde(rename = "countryCode")]
    pub country_code: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "address")]
    pub address: String,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "cityName")]
    pub city_name: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "postalCode")]
    pub postal_code: String,
    /// The carrier's city and area the address lies in, for numbers whose
    /// registration needs an address in their own city or area.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerCityId")]
    pub provider_city_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerAreaId")]
    pub provider_area_id: Option<String>,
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

const fn asc(expression: &'static str) -> IndexColumn {
    IndexColumn {
        expression,
        is_expression: false,
        asc: true,
    }
}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "voip_registration_addresses",
    columns: &[
        column("provider", DdlDefault::Sql("'didww'")),
        column("created_at", DdlDefault::Sql("now()")),
        column("updated_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "voip_registration_addresses_identity_idx",
            columns: &[asc("identity_id")],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_registration_addresses_country_idx",
            columns: &[asc("country_code")],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "voip_registration_addresses_provider_id_unique",
        columns: &["provider", "provider_address_id"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
