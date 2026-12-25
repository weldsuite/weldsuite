//! The first mailbox of somebody who signed up with one of our own addresses
//! (`weldsuite_core_domain::personal_addresses`): made with their first
//! workspace, which is for themselves.

use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_core_domain::personal_addresses;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error, utc_timestamp};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{mail_account_registry as registry, workspaces};
use weldsuite_schema::tenant::enums::{MailAccountStatus, MailAuthType, MailProvider};
use weldsuite_schema::tenant::mail_accounts;

use crate::labels::seed_system_labels;

/// The workspace `email`'s mail goes to, while it exists.
async fn delivered_to(master: &PgPool, email: &str) -> Result<Option<String>, DbErr> {
    let db = orm(master);
    let workspace: Option<Option<String>> = registry::Entity::find()
        .select_only()
        .column(registry::Column::WorkspaceId)
        .filter(registry::Column::Email.eq(email))
        .filter(registry::Column::IsActive.eq(true))
        .into_tuple()
        .one(&db)
        .await?;
    let Some(workspace) = workspace.flatten() else {
        return Ok(None);
    };
    workspaces::Entity::find_by_id(workspace)
        .select_only()
        .column(workspaces::Column::Id)
        .filter(workspaces::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await
}

/// The address `user_id` signs in with while it has no mailbox: they have
/// one of ours, and no workspace that takes its mail.
///
/// # Errors
///
/// When the database can't be read.
pub async fn waiting_address(master: &PgPool, user_id: &str) -> Result<Option<String>, DbErr> {
    let Some(email) = personal_addresses::of_user(master, user_id).await? else {
        return Ok(None);
    };
    let delivered = delivered_to(master, &email).await?;
    Ok(delivered.is_none().then_some(email))
}

/// The mailbox of `user_id`'s address in their new workspace, theirs alone;
/// its id, or `None` when it has a workspace already or there is no such
/// address. Can be run again after it failed halfway.
///
/// # Errors
///
/// When a database can't be written.
pub async fn create(
    master: &PgPool,
    tenant: &PgPool,
    workspace_id: &str,
    user_id: &str,
    name: Option<&str>,
    now: OffsetDateTime,
) -> Result<Option<String>, DbErr> {
    let Some(email) = waiting_address(master, user_id).await? else {
        return Ok(None);
    };
    let at = utc_timestamp(now);
    let account = account(tenant, &email, user_id, name, at).await?;
    register(master, &email, workspace_id, &account, at).await?;
    Ok(Some(account))
}

/// The mailbox's row and labels, unless an earlier run made them.
async fn account(
    tenant: &PgPool,
    email: &str,
    user_id: &str,
    name: Option<&str>,
    at: PrimitiveDateTime,
) -> Result<String, DbErr> {
    let existing: Option<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Id)
        .filter(mail_accounts::Column::Email.eq(email))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(tenant))
        .await?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let name = name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(email);
    let id = generate_id("mail");
    let mut tx = tenant.begin().await.map_err(orm_error)?;
    {
        let db = OrmConn::new(&mut tx);
        mail_accounts::Entity::insert(mail_accounts::ActiveModel {
            id: Set(id.clone()),
            name: Set(name.to_owned()),
            email: Set(email.to_owned()),
            display_name: Set(Some(name.to_owned())),
            provider: Set(MailProvider::Custom),
            auth_type: Set(MailAuthType::ApiKey),
            status: Set(MailAccountStatus::Active),
            sync_enabled: Set(false),
            is_default: Set(Some(true)),
            is_shared: Set(Some(false)),
            assigned_user_ids: Set(Some(json!([user_id]))),
            created_at: Set(at),
            updated_at: Set(at),
            ..Default::default()
        })
        .exec_without_returning(&db)
        .await?;
        seed_system_labels(&db, &id, at).await?;
    }
    tx.commit().await.map_err(orm_error)?;
    Ok(id)
}

/// Where the MX delivers the address: a row left by a deleted workspace is
/// pointed at this one.
async fn register(
    master: &PgPool,
    email: &str,
    workspace_id: &str,
    account_id: &str,
    at: PrimitiveDateTime,
) -> Result<(), DbErr> {
    use sea_orm::sea_query::Expr;
    let db = orm(master);
    let moved = registry::Entity::update_many()
        .col_expr(registry::Column::WorkspaceId, Expr::value(workspace_id))
        .col_expr(registry::Column::TenantKind, Expr::value("workspace"))
        .col_expr(
            registry::Column::PersonalAccountId,
            Expr::value(Option::<String>::None),
        )
        .col_expr(registry::Column::AccountId, Expr::value(account_id))
        .col_expr(registry::Column::IsActive, Expr::value(true))
        .col_expr(registry::Column::UpdatedAt, Expr::value(at))
        .filter(registry::Column::Email.eq(email))
        .exec(&db)
        .await?;
    if moved.rows_affected > 0 {
        return Ok(());
    }
    registry::Entity::insert(registry::ActiveModel {
        id: Set(generate_id("reg")),
        email: Set(email.to_owned()),
        tenant_kind: Set("workspace".to_owned()),
        workspace_id: Set(Some(workspace_id.to_owned())),
        account_id: Set(account_id.to_owned()),
        is_active: Set(true),
        ..Default::default()
    })
    .exec_without_returning(&db)
    .await
    .map(drop)
}
