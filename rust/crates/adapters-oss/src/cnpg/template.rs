//! The prepared tenant database: one per shard and schema version, already
//! migrated, that new workspace databases are copied from.
//!
//! Replaying the journal takes thousands of statements, one round trip each.
//! `CREATE DATABASE … TEMPLATE` copies the finished database instead, inside
//! the server, in a fraction of a second.
//!
//! - **Name**: `tenant_tpl_<migrations>_<hash>`, the hash over the journal
//!   (and what the database starts from), so a server only ever copies its
//!   own schema version. While an upgrade rolls out both versions have one.
//! - **Owner of the objects**: a `NOLOGIN` role of the same name. It owns
//!   nothing outside the template, so `REASSIGN OWNED` in a copy hands over
//!   exactly that copy's objects to the workspace's role.
//! - **Ready**: the admin owns the database and nobody can connect to it.
//!   Those are the last two things [`CnpgProvisioner::prepare_shard`] sets,
//!   so a half-built template is never copied; the next run rebuilds it.
//!   (Postgres also refuses to copy a database somebody is connected to.)
//! - **Old ones**: preparing a version drops the templates of journals with
//!   fewer migrations, never those of a newer server.
//!
//! It holds the schema and what the migrations insert, never workspace data.
//! Provisioning doesn't depend on it: without one the journal is applied.

use std::str::FromStr;

use aws_lc_rs::digest;
use sqlx::postgres::PgConnectOptions;
use sqlx::{Connection, PgConnection};
use weldsuite_migrations::{DatabaseOptions, Journal, migrate_connection};
use weldsuite_ports::{Placement, ProvisionError};

use super::{
    CnpgProvisioner, CnpgShard, admin_powers, connect, create_role, drop_locked, execute,
    lock_database, quoted, shard_error, unlock_database,
};

const PREFIX: &str = "tenant_tpl_";
/// One lock for every version, so two servers never build or drop at once.
const LOCK: &str = "weldsuite:tenant-template";

/// The template's database and role name for `journal`, on databases that
/// start from `base` with `extensions`.
fn template_name(journal: &Journal, base: Option<&str>, extensions: &[String]) -> String {
    let mut context = digest::Context::new(&digest::SHA256);
    let mut add = |part: &str| {
        context.update(part.as_bytes());
        context.update(b"\0");
    };
    add(base.unwrap_or_default());
    for extension in extensions {
        add(extension);
    }
    for migration in journal.migrations() {
        add(migration.tag());
        add(&migration.when().to_string());
        add(migration.hash());
    }
    let hash = hex::encode(context.finish());
    format!("{PREFIX}{:05}_{}", journal.migrations().len(), &hash[..16])
}

/// How many migrations a template's journal has, from its name.
fn migrations_of(name: &str) -> Option<usize> {
    name.strip_prefix(PREFIX)?.split_once('_')?.0.parse().ok()
}

/// Whether the template can be copied: finished, and its role's objects can
/// be handed over by this admin.
#[allow(
    clippy::disallowed_methods,
    reason = "database provisioning: DDL and Postgres system catalogues"
)]
async fn is_ready(admin: &mut PgConnection, name: &str) -> Result<bool, ProvisionError> {
    sqlx::query_scalar(
        "select exists (
           select 1 from pg_database d join pg_roles r on r.rolname = d.datname
           where d.datname = $1 and not d.datallowconn
             and pg_get_userbyid(d.datdba) = current_user
             and pg_has_role(r.oid, 'USAGE'))",
    )
    .bind(name)
    .fetch_one(&mut *admin)
    .await
    .map_err(shard_error)
}

/// Every template and template role on the shard.
#[allow(
    clippy::disallowed_methods,
    reason = "database provisioning: DDL and Postgres system catalogues"
)]
async fn templates(admin: &mut PgConnection) -> Result<Vec<String>, ProvisionError> {
    sqlx::query_scalar(
        "select datname::text from pg_database where starts_with(datname::text, $1)
         union
         select rolname::text from pg_roles where starts_with(rolname::text, $1)",
    )
    .bind(PREFIX)
    .fetch_all(&mut *admin)
    .await
    .map_err(shard_error)
}

/// Hand a copy's objects to the workspace's role. `conn` is the admin's, in
/// the copy. Nothing to do in a database that was migrated on its own, or
/// that was handed over before.
#[allow(
    clippy::disallowed_methods,
    reason = "database provisioning: DDL and Postgres system catalogues"
)]
pub(super) async fn hand_over(conn: &mut PgConnection, role: &str) -> Result<(), ProvisionError> {
    let owners: Vec<String> = sqlx::query_scalar(
        "select distinct r.rolname::text
         from pg_shdepend s join pg_roles r on r.oid = s.refobjid
         where s.refclassid = 'pg_authid'::regclass and s.deptype = 'o'
           and s.dbid = (select oid from pg_database where datname = current_database())
           and starts_with(r.rolname::text, $1)",
    )
    .bind(PREFIX)
    .fetch_all(&mut *conn)
    .await
    .map_err(shard_error)?;
    for owner in owners {
        execute(
            conn,
            format!("REASSIGN OWNED BY {} TO {}", quoted(&owner), quoted(role)),
        )
        .await?;
    }
    Ok(())
}

impl CnpgProvisioner {
    fn template(&self) -> String {
        template_name(
            self.journal,
            self.options.template.as_deref(),
            &self.options.extensions,
        )
    }

    /// Create the workspace's database as a copy of this version's template.
    /// `false` when there is none to copy or the copy failed (which leaves
    /// nothing behind): the caller then creates an empty one.
    pub(super) async fn copy_template(
        &self,
        admin: &mut PgConnection,
        placement: &Placement,
    ) -> bool {
        let template = self.template();
        match is_ready(admin, &template).await {
            Ok(true) => {}
            Ok(false) => {
                tracing::info!(template, "no prepared tenant database: migrating a new one");
                return false;
            }
            Err(error) => {
                tracing::warn!(%error, "could not look for the prepared tenant database");
                return false;
            }
        }
        let copied = execute(
            admin,
            format!(
                "CREATE DATABASE {} OWNER {} TEMPLATE {}",
                quoted(&placement.database_name),
                quoted(&placement.role_name),
                quoted(&template)
            ),
        )
        .await;
        if let Err(error) = &copied {
            tracing::warn!(%error, template, "could not copy the prepared tenant database");
        }
        copied.is_ok()
    }

    /// Build this version's template on `shard` unless it is there, and drop
    /// older versions'. Returns whether it was built now.
    pub(super) async fn prepare_shard(&self, shard: &CnpgShard) -> Result<bool, ProvisionError> {
        let options = PgConnectOptions::from_str(&shard.admin_url).map_err(shard_error)?;
        let mut admin = connect(&options).await?;
        lock_database(&mut admin, LOCK).await?;
        let result = self.prepare_locked(&mut admin, &options).await;
        unlock_database(&mut admin, LOCK).await;
        let _ = admin.close().await;
        result
    }

    async fn prepare_locked(
        &self,
        admin: &mut PgConnection,
        options: &PgConnectOptions,
    ) -> Result<bool, ProvisionError> {
        let name = self.template();
        let ready = is_ready(admin, &name).await?;
        if !ready {
            self.build(admin, options, &name).await?;
        }
        drop_older(admin, self.journal.migrations().len()).await?;
        Ok(!ready)
    }

    async fn build(
        &self,
        admin: &mut PgConnection,
        options: &PgConnectOptions,
        name: &str,
    ) -> Result<(), ProvisionError> {
        // What an interrupted run left.
        drop_template(admin, name).await?;
        let powers = admin_powers(admin).await?;
        create_role(admin, &powers, name, "NOLOGIN").await?;
        self.create_empty(admin, name, name).await?;
        self.finish_database(options, name, name).await?;

        let mut conn = connect(&options.clone().database(name)).await?;
        execute(&mut conn, format!("SET ROLE {}", quoted(name))).await?;
        let outcome = migrate_connection(
            &mut conn,
            self.journal,
            DatabaseOptions {
                apply_skipped: true,
                check_only: false,
            },
        )
        .await
        .map_err(|error| ProvisionError::Migrations(Box::new(error)))?;
        conn.close().await.map_err(shard_error)?;
        if let Some(gap) = outcome.journal_gap {
            return Err(ProvisionError::Migrations(gap.into()));
        }

        let database = quoted(name);
        execute(
            admin,
            format!("ALTER DATABASE {database} OWNER TO CURRENT_USER"),
        )
        .await?;
        execute(
            admin,
            format!("ALTER DATABASE {database} ALLOW_CONNECTIONS false"),
        )
        .await
    }
}

async fn drop_template(admin: &mut PgConnection, name: &str) -> Result<(), ProvisionError> {
    let placement = Placement {
        shard_id: String::new(),
        shard_name: String::new(),
        database_name: name.to_owned(),
        role_name: name.to_owned(),
    };
    drop_locked(admin, &placement).await.map(drop)
}

/// Drop the templates of journals with fewer than `migrations`. One that
/// can't go yet (a copy not handed over still holds its role) is left for the
/// next run.
async fn drop_older(admin: &mut PgConnection, migrations: usize) -> Result<(), ProvisionError> {
    for name in templates(admin).await? {
        if migrations_of(&name).is_some_and(|of| of < migrations)
            && let Err(error) = drop_template(admin, &name).await
        {
            tracing::warn!(%error, template = name, "could not drop an old prepared tenant database");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_migrations::{Folder, Migration};

    #[test]
    fn a_template_is_named_after_its_schema() {
        let journal = |sql: &'static str| {
            Journal::new(
                Folder::Tenant,
                vec![
                    Migration::new("0000_a", 1, sql),
                    Migration::new("0001_b", 2, "select 1;"),
                ],
            )
        };
        let name = template_name(&journal("select 1;"), None, &[]);
        assert!(name.starts_with("tenant_tpl_00002_"));
        assert_eq!(name.len(), PREFIX.len() + 5 + 1 + 16);
        assert_eq!(migrations_of(&name), Some(2));
        assert_eq!(name, template_name(&journal("select 1;"), None, &[]));
        assert_ne!(name, template_name(&journal("select 2;"), None, &[]));
        assert_ne!(
            name,
            template_name(&journal("select 1;"), Some("base"), &[])
        );
        assert_ne!(
            name,
            template_name(&journal("select 1;"), None, &["vector".to_owned()])
        );
        assert_eq!(migrations_of("tenants"), None);
        assert_eq!(migrations_of("tenant_tpl_x_y"), None);
    }
}
