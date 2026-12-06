//! `voip_phone_numbers`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "voip_phone_numbers")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provider")]
    pub provider: String,
    #[sea_orm(column_type = "String(StringLen::N(50))")]
    #[serde(rename = "phoneNumber")]
    pub phone_number: String,
    #[sea_orm(column_type = "String(StringLen::N(50))")]
    #[serde(rename = "formattedNumber")]
    pub formatted_number: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(5))")]
    #[serde(rename = "countryCode")]
    pub country_code: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "numberType")]
    pub number_type: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "providerPhoneNumberId")]
    pub provider_phone_number_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "providerConnectionId")]
    pub provider_connection_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "assignedUserId")]
    pub assigned_user_id: Option<String>,
    #[serde(rename = "assignedAt", with = "crate::js::timestamp::option")]
    pub assigned_at: Option<TimeDateTime>,
    #[serde(rename = "isDefault")]
    pub is_default: Option<bool>,
    #[serde(rename = "allowInbound")]
    pub allow_inbound: Option<bool>,
    #[serde(rename = "allowOutbound")]
    pub allow_outbound: Option<bool>,
    #[serde(rename = "enableRecording")]
    pub enable_recording: Option<bool>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "displayName")]
    pub display_name: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "description")]
    pub description: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "sipTrunkId")]
    pub sip_trunk_id: Option<String>,
    #[serde(rename = "callerIdVerifiedAt", with = "crate::js::timestamp::option")]
    pub caller_id_verified_at: Option<TimeDateTime>,
    #[serde(rename = "deletedAt", with = "crate::js::timestamp::option")]
    pub deleted_at: Option<TimeDateTime>,
    /// The carrier's order that bought the number (DIDWW `orders`).
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerOrderId")]
    pub provider_order_id: Option<String>,
    /// The carrier's registration requirement for the number's group
    /// (DIDWW `address_requirements`), when the number needs registering.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerRequirementId")]
    pub provider_requirement_id: Option<String>,
    /// `voip_registration_identities.id` the number is registered to.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "registrationIdentityId")]
    pub registration_identity_id: Option<String>,
    /// `voip_registration_addresses.id` the number is registered at.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "registrationAddressId")]
    pub registration_address_id: Option<String>,
    /// The carrier's latest verification of that registration (DIDWW
    /// `address_verifications`).
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "verificationId")]
    pub verification_id: Option<String>,
    /// `pending`, `approved` or `rejected`; empty when none is needed.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "verificationStatus")]
    pub verification_status: Option<String>,
    /// The carrier's reasons for a rejection (a JSON array of strings).
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "verificationRejectReasons")]
    pub verification_reject_reasons: Option<Json>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "verificationRejectComment")]
    pub verification_reject_comment: Option<String>,
    #[serde(
        rename = "verificationSubmittedAt",
        with = "crate::js::timestamp::option"
    )]
    pub verification_submitted_at: Option<TimeDateTime>,
    /// The carrier's emergency calling service the number is on (DIDWW
    /// `emergency_calling_services`).
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "emergencyServiceId")]
    pub emergency_service_id: Option<String>,
    /// The carrier's latest emergency verification (DIDWW
    /// `emergency_verifications`).
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "emergencyVerificationId")]
    pub emergency_verification_id: Option<String>,
    /// `pending`, `approved` or `rejected`; empty when not registered.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "emergencyStatus")]
    pub emergency_status: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "voip_phone_numbers",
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
            name: "provider",
            sql_type: None,
            default: Some(DdlDefault::Sql("'telnyx'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "number_type",
            sql_type: None,
            default: Some(DdlDefault::Sql("'local'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'active'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "is_default",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "allow_inbound",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "allow_outbound",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "enable_recording",
            sql_type: None,
            default: Some(DdlDefault::Bool(true)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "voip_phone_numbers_sip_trunk_idx",
            columns: &[IndexColumn {
                expression: "sip_trunk_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_phone_numbers_user_idx",
            columns: &[IndexColumn {
                expression: "assigned_user_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_phone_numbers_status_idx",
            columns: &[IndexColumn {
                expression: "status",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_phone_numbers_country_idx",
            columns: &[IndexColumn {
                expression: "country_code",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_phone_numbers_provider_id_idx",
            columns: &[IndexColumn {
                expression: "provider_phone_number_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "voip_phone_numbers_provider_idx",
            columns: &[IndexColumn {
                expression: "provider",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[Unique {
        name: "voip_phone_numbers_phone_number_unique",
        columns: &["phone_number"],
        nulls_not_distinct: false,
    }],
    checks: &[],
};
