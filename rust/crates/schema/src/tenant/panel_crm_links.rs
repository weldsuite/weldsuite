//! `panel_crm_links`: the links people made between a tracked profile and a
//! WeldCRM record (ADR PANEL-017). At most one row per profile: a user
//! (`panel_kind` `person`, `group_type` empty, `panel_key` the user id) or a
//! group (`group`, its type and key). `status` `linked` names the profile's
//! WeldCRM record (a person for a user, a company for a group); `rejected`
//! names the record its automatic match found and someone turned down.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "panel_crm_links")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "workspaceId")]
    pub workspace_id: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "projectId")]
    pub project_id: String,
    /// `person` (a tracked user) or `group`.
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "panelKind")]
    pub panel_kind: String,
    /// The group's type; empty for a user.
    #[sea_orm(column_type = "String(StringLen::N(32))")]
    #[serde(rename = "groupType")]
    pub group_type: String,
    /// The user id, or the group key.
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "panelKey")]
    pub panel_key: String,
    /// `person` for a user, `company` for a group.
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "crmKind")]
    pub crm_kind: String,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "crmId")]
    pub crm_id: String,
    /// `linked` or `rejected`.
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "status")]
    pub status: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "createdBy")]
    pub created_by: String,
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
    name: "panel_crm_links",
    columns: &[
        DdlColumn {
            name: "group_type",
            sql_type: None,
            default: Some(DdlDefault::Sql("''")),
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
            name: "panel_crm_links_profile_idx",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "project_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "panel_kind",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "group_type",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "panel_key",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: true,
            method: "btree",
            filter: None,
        },
        Index {
            name: "panel_crm_links_record_idx",
            columns: &[
                IndexColumn {
                    expression: "workspace_id",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "crm_kind",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "crm_id",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[],
    uniques: &[],
    checks: &[
        Check {
            name: "panel_crm_links_kinds_check",
            expression: "(\"panel_crm_links\".\"panel_kind\" = 'person' and \"panel_crm_links\".\"crm_kind\" = 'person' and \"panel_crm_links\".\"group_type\" = '') or (\"panel_crm_links\".\"panel_kind\" = 'group' and \"panel_crm_links\".\"crm_kind\" = 'company' and \"panel_crm_links\".\"group_type\" <> '')",
        },
        Check {
            name: "panel_crm_links_status_check",
            expression: "\"panel_crm_links\".\"status\" in ('linked', 'rejected')",
        },
    ],
};
