//! Who receives the mail of an address: the master `mail_account_registry`,
//! which inbound mail is routed by.
//!
//! An address belongs to one workspace at a time. It registers one that is
//! free: without a row, with a row that is switched off, or with a row of its
//! own ([`register`]). While another workspace (or a personal account) holds
//! the address, the row stays as it is.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter};
use sea_orm::{PaginatorTrait, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::mail_account_registry::{self as registry, Column};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::enums::MailDomainDnsStatus;
use weldsuite_schema::tenant::mail_domains;

/// Registers `email` for the workspace's mailbox `account_id`, or points the
/// workspace's own row at it. `false`, with nothing written, while somebody
/// else holds the address.
///
/// # Errors
///
/// The master database fails.
pub async fn register(
    master: &PgPool,
    email: &str,
    workspace_id: &str,
    account_id: &str,
    at: PrimitiveDateTime,
) -> Result<bool, DbErr> {
    let free_or_own = Condition::any()
        .add(Column::IsActive.eq(false))
        .add(Column::WorkspaceId.eq(workspace_id));
    let written = registry::Entity::insert(registry::ActiveModel {
        id: Set(generate_id("reg")),
        email: Set(email.to_owned()),
        tenant_kind: Set("workspace".to_owned()),
        workspace_id: Set(Some(workspace_id.to_owned())),
        account_id: Set(account_id.to_owned()),
        is_active: Set(true),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(Column::Email)
            .value(Column::TenantKind, Expr::value("workspace"))
            .value(Column::WorkspaceId, Expr::value(workspace_id))
            .value(
                Column::PersonalAccountId,
                Expr::value(Option::<String>::None),
            )
            .value(Column::AccountId, Expr::value(account_id))
            .value(Column::IsActive, Expr::value(true))
            .value(Column::UpdatedAt, Expr::value(at))
            .action_cond_where(free_or_own)
            .to_owned(),
    )
    .exec_without_returning(&orm(master))
    .await?;
    Ok(written > 0)
}

/// Whether another workspace, or a personal account, receives `email`.
///
/// # Errors
///
/// The master database fails.
pub async fn held_elsewhere(
    master: &PgPool,
    email: &str,
    workspace_id: &str,
) -> Result<bool, DbErr> {
    let held = registry::Entity::find()
        .filter(Column::Email.eq(email.to_lowercase()))
        .filter(Column::IsActive.eq(true))
        .filter(
            Condition::any()
                .add(Column::WorkspaceId.is_null())
                .add(Column::WorkspaceId.ne(workspace_id)),
        )
        .count(&orm(master))
        .await?;
    Ok(held > 0)
}

/// The mailbox, group or inbox of the workspace that receives `email` now.
///
/// # Errors
///
/// The master database fails.
pub async fn own_account(
    master: &PgPool,
    email: &str,
    workspace_id: &str,
) -> Result<Option<String>, DbErr> {
    registry::Entity::find()
        .select_only()
        .column(Column::AccountId)
        .filter(Column::Email.eq(email.to_lowercase()))
        .filter(Column::IsActive.eq(true))
        .filter(Column::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(&orm(master))
        .await
}

/// Whether the workspace receives mail on `domain` (lower case): its own
/// subdomain of the deployment's WeldMail domain (`apex`), or a custom domain
/// it verified.
///
/// # Errors
///
/// A database fails.
pub async fn receives_on(
    master: &PgPool,
    tenant: &PgPool,
    workspace_id: &str,
    apex: Option<&str>,
    domain: &str,
) -> Result<bool, DbErr> {
    if let Some(slug) = workspace_label(apex, domain) {
        let own = workspaces::Entity::find_by_id(workspace_id)
            .filter(workspaces::Column::Slug.eq(slug))
            .count(&orm(master))
            .await?;
        return Ok(own > 0);
    }
    let verified: Option<String> = mail_domains::Entity::find()
        .select_only()
        .column(mail_domains::Column::Id)
        .filter(mail_domains::Column::DomainName.eq(domain))
        .filter(mail_domains::Column::DnsStatus.eq(MailDomainDnsStatus::Verified))
        .filter(mail_domains::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(tenant))
        .await?;
    Ok(verified.is_some())
}

/// The workspace part of an address domain on the deployment's own domain:
/// `acme` of `acme.weldmail.eu`; empty for the domain itself. `None` for any
/// other domain.
fn workspace_label<'a>(apex: Option<&str>, domain: &'a str) -> Option<&'a str> {
    let apex = apex.map(str::trim).filter(|apex| !apex.is_empty())?;
    let apex = apex.to_lowercase();
    let label = domain.strip_suffix(apex.as_str())?;
    if label.is_empty() {
        return Some(label);
    }
    label.strip_suffix('.')
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::disallowed_methods,
        reason = "test fixtures are written in SQL"
    )]

    use super::*;

    #[test]
    fn a_workspace_has_one_subdomain_of_the_weldmail_domain() {
        let eu = Some("WeldMail.eu");
        assert_eq!(workspace_label(eu, "acme.weldmail.eu"), Some("acme"));
        assert_eq!(workspace_label(eu, "a.b.weldmail.eu"), Some("a.b"));
        assert_eq!(workspace_label(eu, "weldmail.eu"), Some(""));
        assert_eq!(workspace_label(eu, "notweldmail.eu"), None);
        assert_eq!(workspace_label(eu, "acme.test"), None);
        assert_eq!(workspace_label(None, "acme.weldmail.eu"), None);
        assert_eq!(workspace_label(Some(" "), "acme.test"), None);
    }

    #[tokio::test]
    async fn an_address_belongs_to_one_workspace_at_a_time() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL is not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&url, 2).expect("a pool");
        // Their registrations go with the workspaces.
        let clean = "delete from workspaces where id in ('ws_maddr1', 'ws_maddr2')";
        sqlx::raw_sql(clean).execute(&master).await.expect("clean");
        sqlx::raw_sql(
            "insert into workspaces (id, name, slug) values
             ('ws_maddr1', 'ws_maddr1', 'ws-maddr1'), ('ws_maddr2', 'ws_maddr2', 'ws-maddr2')",
        )
        .execute(&master)
        .await
        .expect("the workspaces");
        let at = weldsuite_db::utc_now();
        let claim = async |workspace: &str, account: &str| {
            register(&master, "info@maddr.test", workspace, account, at)
                .await
                .expect("register")
        };
        let holder = async || -> (Option<String>, String, bool) {
            sqlx::query_as(
                "select workspace_id, account_id, is_active from mail_account_registry
                 where email = 'info@maddr.test'",
            )
            .fetch_one(&master)
            .await
            .expect("a row")
        };

        assert!(claim("ws_maddr1", "mail_1").await);
        assert!(
            !held_elsewhere(&master, "info@maddr.test", "ws_maddr1")
                .await
                .expect("held")
        );
        assert!(
            held_elsewhere(&master, "Info@maddr.test", "ws_maddr2")
                .await
                .expect("held")
        );

        // Another workspace can't register it; the row stays as it is.
        assert!(!claim("ws_maddr2", "mail_2").await);
        assert_eq!(
            holder().await,
            (Some("ws_maddr1".to_owned()), "mail_1".to_owned(), true)
        );
        // Its own workspace points it at another mailbox.
        assert!(claim("ws_maddr1", "mail_3").await);
        assert_eq!(holder().await.1, "mail_3");

        // Switched off, it is free.
        sqlx::raw_sql(
            "update mail_account_registry set is_active = false where email = 'info@maddr.test'",
        )
        .execute(&master)
        .await
        .expect("switch off");
        assert!(claim("ws_maddr2", "mail_2").await);
        assert_eq!(
            holder().await,
            (Some("ws_maddr2".to_owned()), "mail_2".to_owned(), true)
        );
        sqlx::raw_sql(clean).execute(&master).await.expect("clean");
    }
}
