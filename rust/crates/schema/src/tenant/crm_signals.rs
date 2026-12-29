//! `crm_signals`: something that happened around a person or a company, with
//! a suggested next step, as the `WeldCRM` Inbox lists it (ADR CRM-010).
//! Written only through `weldsuite_crm_domain::signals`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "crm_signals")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(30))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    /// What happened, a key of the catalogue in `weldsuite_crm_domain::signals`.
    #[sea_orm(column_type = "String(StringLen::N(32))")]
    #[serde(rename = "kind")]
    pub kind: String,
    /// The company it is about; this or `person_id` is set.
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "companyId")]
    pub company_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "personId")]
    pub person_id: Option<String>,
    /// The record behind it: `invoice`, `sign_envelope`, `reach_message`, `desk_conversation`.
    #[sea_orm(column_type = "String(StringLen::N(32))")]
    #[serde(rename = "sourceType")]
    pub source_type: String,
    #[sea_orm(column_type = "String(StringLen::N(64))")]
    #[serde(rename = "sourceId")]
    pub source_id: String,
    /// Kind and source: one open signal per key, so a repeated event updates it.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "dedupeKey")]
    pub dedupe_key: String,
    /// Only what the sentence needs and the source record doesn't hold; no text, no event names.
    #[sea_orm(column_type = "JsonBinary")]
    #[serde(rename = "facts")]
    pub facts: Json,
    /// `open`, `acted`, `dismissed`, `closed` (by itself) or `expired`.
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "status")]
    pub status: String,
    /// What a member did: `email`, `task`, `call` or `open`.
    #[sea_orm(column_type = "String(StringLen::N(16))")]
    #[serde(rename = "action")]
    pub action: Option<String>,
    /// The member who acted or dismissed.
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "handledBy")]
    pub handled_by: Option<String>,
    /// When it stopped being open.
    #[serde(rename = "handledAt", with = "crate::js::timestamptz::option")]
    pub handled_at: Option<TimeDateTimeWithTimeZone>,
    /// Hidden from the list until then.
    #[serde(rename = "snoozedUntil", with = "crate::js::timestamptz::option")]
    pub snoozed_until: Option<TimeDateTimeWithTimeZone>,
    #[serde(rename = "raisedAt", with = "crate::js::timestamptz")]
    pub raised_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "expiresAt", with = "crate::js::timestamptz")]
    pub expires_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "createdAt", with = "crate::js::timestamptz")]
    pub created_at: TimeDateTimeWithTimeZone,
    #[serde(rename = "updatedAt", with = "crate::js::timestamptz")]
    pub updated_at: TimeDateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// The filter of the unique index on open signals; an upsert names it again.
pub const OPEN: &str = "\"crm_signals\".\"status\" = 'open'";

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "crm_signals",
    columns: &[
        DdlColumn {
            name: "facts",
            sql_type: None,
            default: Some(DdlDefault::Sql("'{}'::jsonb")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'open'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "raised_at",
            sql_type: None,
            default: Some(DdlDefault::Sql("now()")),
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
        // One open signal per key.
        Index {
            name: "crm_signals_open_uidx",
            columns: &[IndexColumn {
                expression: "dedupe_key",
                is_expression: false,
                asc: true,
            }],
            unique: true,
            method: "btree",
            filter: Some(OPEN),
        },
        // A dismissed key stays quiet for a while.
        Index {
            name: "crm_signals_dedupe_key_idx",
            columns: &[
                IndexColumn {
                    expression: "dedupe_key",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "handled_at",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        // The list, newest first.
        Index {
            name: "crm_signals_status_idx",
            columns: &[
                IndexColumn {
                    expression: "status",
                    is_expression: false,
                    asc: true,
                },
                IndexColumn {
                    expression: "raised_at",
                    is_expression: false,
                    asc: true,
                },
            ],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "crm_signals_company_id_idx",
            columns: &[IndexColumn {
                expression: "company_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "crm_signals_person_id_idx",
            columns: &[IndexColumn {
                expression: "person_id",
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
    checks: &[Check {
        name: "crm_signals_record_check",
        expression: "\"crm_signals\".\"company_id\" is not null or \"crm_signals\".\"person_id\" is not null",
    }],
};
