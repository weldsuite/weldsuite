//! `workspaces`.

use sea_orm::entity::prelude::*;

#[allow(unused_imports)]
use crate::ddl::{
    Check, Column as DdlColumn, Default as DdlDefault, ForeignKey, Index, IndexColumn,
    PrimaryKey as DdlPrimaryKey, Table, Unique,
};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "workspaces")]
pub struct Model {
    #[sea_orm(
        primary_key,
        auto_increment = false,
        column_type = "String(StringLen::N(255))"
    )]
    #[serde(rename = "id")]
    pub id: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "clerkOrgId")]
    pub clerk_org_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "name")]
    pub name: String,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "slug")]
    pub slug: String,
    #[sea_orm(column_type = "String(StringLen::N(500))")]
    #[serde(rename = "imageUrl")]
    pub image_url: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "planId")]
    pub plan_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "neonProjectId")]
    pub neon_project_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "neonDatabaseName")]
    pub neon_database_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "sharedProjectId")]
    pub shared_project_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "neonBranchId")]
    pub neon_branch_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(100))")]
    #[serde(rename = "neonRoleName")]
    pub neon_role_name: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(50))")]
    #[serde(rename = "neonRegion")]
    pub neon_region: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "databaseUrl")]
    pub database_url: Option<String>,
    #[serde(
        rename = "databaseProvisionedAt",
        with = "crate::js::timestamp::option"
    )]
    pub database_provisioned_at: Option<TimeDateTime>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "provisioningStatus")]
    pub provisioning_status: String,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "provisioningError")]
    pub provisioning_error: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "elasticEmailApiKey")]
    pub elastic_email_api_key: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "stripeCustomerId")]
    pub stripe_customer_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "stripeSubscriptionId")]
    pub stripe_subscription_id: Option<String>,
    #[serde(rename = "purchasedSeats")]
    pub purchased_seats: i32,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "stripePhoneSubscriptionId")]
    pub stripe_phone_subscription_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "stripeAgentsSubscriptionId")]
    pub stripe_agents_subscription_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "subscriptionStatus")]
    pub subscription_status: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(10))")]
    #[serde(rename = "subscriptionCycle")]
    pub subscription_cycle: Option<String>,
    #[serde(
        rename = "subscriptionCurrentPeriodStart",
        with = "crate::js::timestamp::option"
    )]
    pub subscription_current_period_start: Option<TimeDateTime>,
    #[serde(
        rename = "subscriptionCurrentPeriodEnd",
        with = "crate::js::timestamp::option"
    )]
    pub subscription_current_period_end: Option<TimeDateTime>,
    #[serde(rename = "subscriptionCancelAtPeriodEnd")]
    pub subscription_cancel_at_period_end: bool,
    #[serde(rename = "paidPlanRequired")]
    pub paid_plan_required: bool,
    #[serde(rename = "trialExpiredAt", with = "crate::js::timestamp::option")]
    pub trial_expired_at: Option<TimeDateTime>,
    #[serde(rename = "scheduledDeletionAt", with = "crate::js::timestamp::option")]
    pub scheduled_deletion_at: Option<TimeDateTime>,
    #[serde(rename = "deletionRequestedAt", with = "crate::js::timestamp::option")]
    pub deletion_requested_at: Option<TimeDateTime>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "deletionRequestedBy")]
    pub deletion_requested_by: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "deletionReason")]
    pub deletion_reason: Option<String>,
    #[serde(rename = "deletedAt", with = "crate::js::timestamp::option")]
    pub deleted_at: Option<TimeDateTime>,
    #[serde(rename = "compGrantedAt", with = "crate::js::timestamp::option")]
    pub comp_granted_at: Option<TimeDateTime>,
    #[serde(rename = "compEndsAt", with = "crate::js::timestamp::option")]
    pub comp_ends_at: Option<TimeDateTime>,
    #[sea_orm(column_type = "String(StringLen::N(255))")]
    #[serde(rename = "compGrantedBy")]
    pub comp_granted_by: Option<String>,
    #[sea_orm(column_type = "Text")]
    #[serde(rename = "compReason")]
    pub comp_reason: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(30))")]
    #[serde(rename = "partnerId")]
    pub partner_id: Option<String>,
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "billingMode")]
    pub billing_mode: String,
    /// Who the workspace is for: `personal` for private people, null for work.
    /// Set at sign-up, before there is a plan to tell the two apart.
    #[sea_orm(column_type = "String(StringLen::N(20))")]
    #[serde(rename = "audience")]
    pub audience: Option<String>,
    #[serde(rename = "isActive")]
    pub is_active: bool,
    #[serde(
        rename = "onboardingCompletedAt",
        with = "crate::js::timestamp::option"
    )]
    pub onboarding_completed_at: Option<TimeDateTime>,
    #[serde(rename = "createdAt", with = "crate::js::timestamp")]
    pub created_at: TimeDateTime,
    #[serde(rename = "updatedAt", with = "crate::js::timestamp")]
    pub updated_at: TimeDateTime,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

/// What the entity doesn't say about the table: defaults, indexes, constraints.
pub const DDL: Table = Table {
    name: "workspaces",
    columns: &[
        DdlColumn {
            name: "provisioning_status",
            sql_type: None,
            default: Some(DdlDefault::Sql("'pending'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "purchased_seats",
            sql_type: None,
            default: Some(DdlDefault::Number("0")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "subscription_cancel_at_period_end",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "paid_plan_required",
            sql_type: None,
            default: Some(DdlDefault::Bool(false)),
            generated: None,
            default_fn: false,
            on_update: false,
        },
        DdlColumn {
            name: "billing_mode",
            sql_type: None,
            default: Some(DdlDefault::Sql("'direct'")),
            generated: None,
            default_fn: false,
            on_update: false,
        },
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
            name: "workspaces_plan_id_idx",
            columns: &[IndexColumn {
                expression: "plan_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "workspaces_scheduled_deletion_at_idx",
            columns: &[IndexColumn {
                expression: "scheduled_deletion_at",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "workspaces_comp_ends_at_idx",
            columns: &[IndexColumn {
                expression: "comp_ends_at",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
        Index {
            name: "workspaces_partner_id_idx",
            columns: &[IndexColumn {
                expression: "partner_id",
                is_expression: false,
                asc: true,
            }],
            unique: false,
            method: "btree",
            filter: None,
        },
    ],
    foreign_keys: &[
        ForeignKey {
            name: "workspaces_plan_id_plans_id_fk",
            columns: &["plan_id"],
            references: "plans",
            referenced_columns: &["id"],
            on_delete: "no action",
            on_update: "no action",
        },
        ForeignKey {
            name: "workspaces_shared_project_id_neon_shared_projects_id_fk",
            columns: &["shared_project_id"],
            references: "neon_shared_projects",
            referenced_columns: &["id"],
            on_delete: "no action",
            on_update: "no action",
        },
    ],
    uniques: &[
        Unique {
            name: "workspaces_clerk_org_id_unique",
            columns: &["clerk_org_id"],
            nulls_not_distinct: false,
        },
        Unique {
            name: "workspaces_slug_unique",
            columns: &["slug"],
            nulls_not_distinct: false,
        },
    ],
    checks: &[],
};
