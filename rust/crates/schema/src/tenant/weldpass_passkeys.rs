//! `weldpass_passkeys`: the passkeys WeldPass keeps on logins (ADR PASS-013).
//! The server makes each key pair and signs with it; the private key is the
//! PKCS#8 document sealed under the vault's key and never leaves the server.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "weldpass_passkeys")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// `workspaces.id` (`ws_…`, ADR SEC-011).
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "vaultId")]
    pub vault_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "itemId")]
    pub item_id: String,
    /// base64url, no padding.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "credentialId")]
    pub credential_id: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "rpId")]
    pub rp_id: String,
    /// base64url, no padding.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "userHandle")]
    pub user_handle: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "userName")]
    pub user_name: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "userDisplayName")]
    pub user_display_name: Option<String>,
    /// COSE algorithm: -7 (ES256).
    #[serde(rename = "algorithm")]
    pub algorithm: i32,
    /// The PKCS#8 private key in PASS-001's three layers, as
    /// `<wrapped DEK>;<sealed key>`: the key sealed under a fresh DEK (AAD
    /// `weldpass:passkey:<vault>:<item>:<id>`), the DEK under the vault key
    /// (AAD `weldpass:passkey-dek:…`), each `<version>:<iv-hex>:<ciphertext-hex>`.
    #[sea_orm(column_type = "Text")]
    #[serde(skip)]
    pub private_key: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "lastUsedAt", with = "crate::js::timestamptz::option")]
    pub last_used_at: Option<TimeDateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "weldpass_passkeys",
    columns: &[DdlColumn {
        name: "created_at",
        sql_type: None,
        default: Some(DdlDefault::Sql("now()")),
        generated: None,
        default_fn: false,
        on_update: false,
    }],
    primary_key: None,
    indexes: &[
        Index {
            name: "weldpass_passkeys_credential_uq",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "credential_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "weldpass_passkeys_rp_idx",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "rp_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "weldpass_passkeys_item_idx",
            columns: &[IndexColumn {
                expression: "item_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[],
};
