//! `user_app_tokens`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "user_app_tokens")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "installId")]
    pub install_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "appId")]
    pub app_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "tokenHash")]
    pub token_hash: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "tokenPrefix")]
    pub token_prefix: String,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "tokenType")]
    pub token_type: String,
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "scopes")]
    pub scopes: Option<Json>,
    /// The member a session token acts for: the app gateway mints one per
    /// member, and external-api caps the token's scopes by what that member
    /// may do and attributes its writes to them. `None` for an install token
    /// (the app's own server-to-server access) and older session tokens.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "actingUserId")]
    pub acting_user_id: Option<String>,
    #[serde(rename = "expiresAt", with = "crate::js::timestamptz::option")]
    pub expires_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "lastUsedAt", with = "crate::js::timestamptz::option")]
    pub last_used_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "revokedAt", with = "crate::js::timestamptz::option")]
    pub revoked_at: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "user_app_tokens",
    columns: &[
        DdlColumn {
            name: "token_type",
            sql_type: None,
            default: Some(DdlDefault::Sql("'install'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "scopes",
            sql_type: None,
            default: Some(DdlDefault::Sql("'[]'::jsonb")),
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
    ],
    primary_key: None,
    indexes: &[
        Index {
            name: "user_app_tokens_token_hash_idx",
            columns: &[IndexColumn {
                expression: "token_hash",
                is_expression: false,
                asc: true,
            }],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "user_app_tokens_install_id_idx",
            columns: &[IndexColumn {
                expression: "install_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "user_app_tokens_workspace_id_idx",
            columns: &[IndexColumn {
                expression: "workspace_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[ForeignKey {
        name: "user_app_tokens_install_id_user_app_installs_id_fk",
        columns: &["install_id"],
        references: "user_app_installs",
        referenced_columns: &["id"],
        on_delete: "cascade",
        on_update: "no action",
    }],
    uniques: &[],
    checks: &[],
};
