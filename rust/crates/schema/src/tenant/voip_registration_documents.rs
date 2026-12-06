//! `voip_registration_documents` (`vrdoc_`): a document given for a
//! registration identity or address: an identity or address proof (DIDWW
//! `proofs`) or a supporting document on the carrier's template (DIDWW
//! `permanent_supporting_documents`). The browser encrypts the file for the
//! carrier; WeldSuite keeps only its name, type and the carrier's ids, never
//! the document.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "voip_registration_documents")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `voip_registration_identities.id`, for an identity proof or a
    /// supporting document.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "identityId")]
    pub identity_id: Option<String>,
    /// `voip_registration_addresses.id`, for an address proof.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "addressId")]
    pub address_id: Option<String>,
    /// `proof` or `supporting_document`.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "kind")]
    pub kind: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provider")]
    pub provider: String,
    /// The carrier's proof or supporting document.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerDocumentId")]
    pub provider_document_id: String,
    /// The carrier's encrypted file behind it.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "providerFileId")]
    pub provider_file_id: Option<String>,
    /// The carrier's proof type or supporting document template.
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "documentTypeId")]
    pub document_type_id: String,
    /// Its name as the carrier gave it ("Passport", "Utility Bill", …).
    #[sea_orm(column_type = "String(StringLen::N(200))")]
    #[serde(rename = "documentTypeName")]
    pub document_type_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "fileName")]
    pub file_name: Option<String>,
    #[serde(rename = "expiresAt", with = "crate::js::timestamp::option")]
    pub expires_at: Option<TimeDateTime>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdByUserId")]
    pub created_by_user_id: String,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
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
    name: "voip_registration_documents",
    columns: &[
        column("provider", DdlDefault::Sql("'didww'")),
        column("created_at", DdlDefault::Sql("now()")),
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "voip_registration_documents_identity_idx",
            columns: &[asc("identity_id")],
            unique: false,
            method: "btree",
            filter: Some("\"voip_registration_documents\".\"identity_id\" IS NOT NULL"),
        },
        Index {
            name: "voip_registration_documents_address_idx",
            columns: &[asc("address_id")],
            unique: false,
            method: "btree",
            filter: Some("\"voip_registration_documents\".\"address_id\" IS NOT NULL"),
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[Check {
        name: "voip_registration_documents_one_owner_check",
        expression: "num_nonnulls(\"voip_registration_documents\".\"identity_id\", \"voip_registration_documents\".\"address_id\") = 1",
    }],
};
