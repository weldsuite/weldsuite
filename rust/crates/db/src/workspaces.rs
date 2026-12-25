//! Workspace → tenant database (`worker-kit/src/db.ts`).
//!
//! A request names its workspace by either identifier, `workspaces.id` or the
//! Clerk org id. On Kubernetes installs, which sign in through OIDC (ADR
//! SEC-012), `workspaces.clerk_org_id` holds the identity provider's
//! organization id instead (Zitadel's), so the session's organization
//! resolves the same way; a provider claim carrying `workspaces.id` itself
//! (set by a Zitadel Action, say) resolves too. The column keeps its name
//! until a migration renames it. One master-DB query reads the row, its licence, its partner
//! and whether a database move blocks writes; the stored `database_url` is
//! opened with the keyring. The result is cached in process for
//! [`WorkspaceConfig::cache_ttl`] (the workers cache it in KV for the same
//! 300 seconds), and each workspace gets a small, lazily connected pool that
//! is reused across requests and evicted least-recently-used.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use sea_orm::sea_query::{self, Expr, Query};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter,
    QuerySelect, Select,
};
use serde_json::Value;
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_schema::master::{
    partners, plans, workspace_database_moves, workspace_licences, workspaces,
};

use crate::orm::{db_error_text, orm, orm_error};

use crate::crypto::{DecryptError, Keyring, resolve_database_url};
use crate::install_licence::InstallLicence;
use crate::personal::{PERSONAL_APPLICATION_NAME, plan_is_personal};
use crate::plan_apps::{apps_on_plan, is_first_party};
use crate::restrictions::{
    ReadOnlyReason, RestrictionInput, WorkspaceRestrictions, compute_workspace_restrictions,
};

/// Move statuses during which writes are refused
/// (`WRITE_BLOCKING_DATABASE_MOVE_STATUSES`).
pub const WRITE_BLOCKING_DATABASE_MOVE_STATUSES: [&str; 6] = [
    "soft_locked",
    "locked",
    "copying",
    "verifying",
    "switching",
    "cancelling",
];

/// How long a workspace limited to its plan's apps is reused, at most: an
/// upgrade opens its new apps this soon on every pod.
const PLAN_LIMITED_CACHE_TTL: Duration = Duration::from_secs(15);

/// One master query: the row by either identifier, its licence, its partner,
/// its plan's features and whether a database move blocks writes.
fn select_workspace(reference: &str) -> Select<workspaces::Entity> {
    let moving = Query::select()
        .expr(Expr::val(1))
        .from(workspace_database_moves::Entity)
        .and_where(sea_query::ExprTrait::equals(
            Expr::col((
                workspace_database_moves::Entity,
                workspace_database_moves::Column::WorkspaceId,
            )),
            (workspaces::Entity, workspaces::Column::Id),
        ))
        .and_where(sea_query::ExprTrait::is_in(
            Expr::col((
                workspace_database_moves::Entity,
                workspace_database_moves::Column::Status,
            )),
            WRITE_BLOCKING_DATABASE_MOVE_STATUSES,
        ))
        .to_owned();
    workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::ClerkOrgId,
            workspaces::Column::DatabaseUrl,
            workspaces::Column::IsActive,
            workspaces::Column::BillingMode,
        ])
        .column_as(workspace_licences::Column::Status, "licence_status")
        .column_as(workspace_licences::Column::AllowedApps, "licence_apps")
        .column_as(partners::Column::Status, "partner_status")
        .column_as(plans::Column::Features, "plan_features")
        .column_as(Expr::exists(moving), "database_move_in_progress")
        .join(
            JoinType::LeftJoin,
            workspaces::Entity::belongs_to(plans::Entity)
                .from(workspaces::Column::PlanId)
                .to(plans::Column::Id)
                .into(),
        )
        .join(
            JoinType::LeftJoin,
            workspaces::Entity::belongs_to(workspace_licences::Entity)
                .from(workspaces::Column::Id)
                .to(workspace_licences::Column::WorkspaceId)
                .into(),
        )
        .join(
            JoinType::LeftJoin,
            workspaces::Entity::belongs_to(partners::Entity)
                .from(workspaces::Column::PartnerId)
                .to(partners::Column::Id)
                .into(),
        )
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .limit(1)
}

/// Tuning for [`Workspaces`].
///
/// The pool defaults come from spike S4 (`rust/docs/spikes.md`): one process
/// with 2,000 workspace databases behind `PgBouncer` in transaction mode, 300
/// of them active. The pooler keeps server connections per database, so every
/// connection a tenant pool can open is a server connection the pooler may
/// have to log in for; and a pool cap below the number of busy workspaces
/// makes the LRU evict pools that are still in use.
///
/// The pooler must support protocol-level prepared statements
/// (`PgBouncer` 1.21 or newer with `max_prepared_statements` > 0; 200 is the
/// default from 1.24, and what CloudNativePG's Pooler runs): sqlx prepares
/// every query with binds, and without that support a transaction-mode pooler
/// hands a statement to a backend that never saw it, which fails or, for
/// unnamed statements, returns another query's rows (spike S3).
#[derive(Debug, Clone)]
pub struct WorkspaceConfig {
    /// How long a resolved workspace is reused before the master DB is read
    /// again; bounds how late a suspension or licence change takes effect.
    pub cache_ttl: Duration,
    /// Connections per tenant pool. Default 1: with more, concurrent requests
    /// of one workspace hold several pooler server connections, the pooler's
    /// server budget runs out across databases and requests wait on constant
    /// re-logins (at 5 always, at 2 in some runs). The cost of 1 is that a
    /// workspace's queries queue behind each other within a pod, so one slow
    /// query delays the next request of the same workspace.
    pub tenant_max_connections: u32,
    /// Tenant pools kept open at once; the least recently used is closed.
    /// Default 2,000: it has to cover every workspace a pod serves, since an
    /// evicted pool that is still in use reconnects on its next request.
    pub max_tenant_pools: usize,
    /// How long a request waits for a tenant connection.
    pub acquire_timeout: Duration,
    /// Idle tenant connections are closed after this.
    pub idle_timeout: Duration,
}

impl Default for WorkspaceConfig {
    fn default() -> Self {
        Self {
            cache_ttl: Duration::from_secs(300),
            tenant_max_connections: 1,
            max_tenant_pools: 2_000,
            acquire_timeout: Duration::from_secs(5),
            idle_timeout: Duration::from_secs(300),
        }
    }
}

/// Why a workspace could not be resolved. Never contains a connection string.
#[derive(Debug)]
pub enum WorkspaceError {
    NotFound,
    /// The row has no `database_url`.
    NoDatabase,
    Decrypt(DecryptError),
    /// A database URL that is not a usable Postgres URL.
    BadDatabaseUrl,
    Database(DbErr),
}

impl fmt::Display for WorkspaceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => f.write_str("workspace not found"),
            Self::NoDatabase => f.write_str("no database configured for the workspace"),
            Self::Decrypt(error) => write!(f, "cannot open the workspace database URL: {error}"),
            Self::BadDatabaseUrl => f.write_str("the database URL is not a Postgres URL"),
            Self::Database(error) => write!(f, "master database: {}", db_error_text(error)),
        }
    }
}

impl std::error::Error for WorkspaceError {}

impl From<DbErr> for WorkspaceError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<sqlx::Error> for WorkspaceError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(orm_error(error))
    }
}

/// A resolved workspace with its tenant database: what the request
/// extensions carry for handlers (`tenantDb`, `workspaceId`, `clerkOrgId`,
/// `licensedApps`, `readOnly`, `readOnlyReason` on the Hono context).
#[derive(Debug, Clone)]
pub struct Tenant {
    /// `workspaces.id`.
    pub workspace_id: String,
    /// The identity provider's organization id: Clerk's in Global, Zitadel's
    /// (or the customer's provider's) on Kubernetes.
    pub clerk_org_id: Option<String>,
    pub db: PgPool,
    pub suspended: bool,
    pub restrictions: WorkspaceRestrictions,
}

impl Tenant {
    pub fn licensed_apps(&self) -> Option<&[String]> {
        self.restrictions.licensed_apps.as_deref()
    }

    /// Whether the workspace's plan leaves out this app of WeldSuite's (any
    /// spelling of its code). A partner's licence is not a plan.
    pub fn plan_excludes(&self, code: &str) -> bool {
        self.restrictions.plan_limited
            && is_first_party(code)
            && self
                .licensed_apps()
                .is_some_and(|apps| !crate::includes_app(apps, code))
    }

    pub fn read_only_reason(&self) -> Option<ReadOnlyReason> {
        self.restrictions.read_only_reason
    }
}

/// One workspace as the master DB described it.
struct Resolved {
    id: String,
    clerk_org_id: Option<String>,
    database_url: String,
    suspended: bool,
    restrictions: WorkspaceRestrictions,
    /// On a plan for private people ([`crate::is_personal_workspace`]).
    personal: bool,
}

struct TenantPool {
    database_url: String,
    personal: bool,
    pool: PgPool,
    last_used: Instant,
}

/// A pool's connections, or several pools' summed (saturating).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PoolUsage {
    /// Open and waiting to be acquired.
    pub idle: u32,
    /// Open and acquired.
    pub in_use: u32,
    /// The most the pool opens.
    pub max: u32,
}

impl PoolUsage {
    /// A snapshot of `pool`: its counts move while it is taken, so `in_use`
    /// is the open connections less the idle ones, never below zero.
    pub fn of(pool: &PgPool) -> Self {
        let open = pool.size();
        let idle = u32::try_from(pool.num_idle()).unwrap_or(u32::MAX).min(open);
        Self {
            idle,
            in_use: open - idle,
            max: pool.options().get_max_connections(),
        }
    }

    #[must_use]
    pub fn plus(self, other: Self) -> Self {
        Self {
            idle: self.idle.saturating_add(other.idle),
            in_use: self.in_use.saturating_add(other.in_use),
            max: self.max.saturating_add(other.max),
        }
    }
}

/// [`Workspaces::pool_usage`]: the master pool, and the tenant pools summed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WorkspacePools {
    pub master: PoolUsage,
    pub tenants: PoolUsage,
}

/// Resolves workspaces and hands out tenant pools. One per process.
pub struct Workspaces {
    master: PgPool,
    keyring: Keyring,
    config: WorkspaceConfig,
    /// The install's licence (ADR OPS-028); off (community, never read)
    /// unless [`Workspaces::with_install_licence`] set one.
    install: Arc<InstallLicence>,
    resolved: Mutex<HashMap<String, (Instant, Arc<Resolved>)>>,
    pools: Mutex<HashMap<String, TenantPool>>,
    /// When [`Workspaces::note_use`] last wrote a workspace's use.
    uses: Arc<Mutex<HashMap<String, Instant>>>,
}

impl fmt::Debug for Workspaces {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Workspaces")
            .field("keyring", &self.keyring)
            .field("config", &self.config)
            .field("install", &self.install)
            .finish_non_exhaustive()
    }
}

/// Cap on cached resolutions; past it the cache starts over.
const MAX_CACHED: usize = 10_000;

/// How often one process writes that a workspace was used.
const USE_NOTED_EVERY: Duration = Duration::from_hours(6);

impl Workspaces {
    pub fn new(master: PgPool, keyring: Keyring, config: WorkspaceConfig) -> Self {
        Self {
            master,
            keyring,
            config,
            install: Arc::new(InstallLicence::off()),
            resolved: Mutex::new(HashMap::new()),
            pools: Mutex::new(HashMap::new()),
            uses: Arc::default(),
        }
    }

    /// Resolves workspaces under the install's licence: its apps and, past
    /// its grace, read-only apply to every workspace.
    #[must_use]
    pub fn with_install_licence(mut self, install: Arc<InstallLicence>) -> Self {
        self.install = install;
        self
    }

    /// The install's licence.
    pub fn install_licence(&self) -> &Arc<InstallLicence> {
        &self.install
    }

    /// The master database pool.
    pub fn master(&self) -> &PgPool {
        &self.master
    }

    /// The keys tenant database URLs are encrypted with
    /// (`DATABASE_ENCRYPTION_KEY`), for work that connects to a tenant
    /// database on its own (an owner's data export).
    pub fn keyring(&self) -> &Keyring {
        &self.keyring
    }

    /// `select 1` on the master database, for readiness.
    #[allow(
        clippy::disallowed_methods,
        reason = "a connectivity probe, not a query of any table"
    )]
    pub async fn ping_master(&self) -> Result<(), sqlx::Error> {
        sqlx::query("select 1")
            .execute(&self.master)
            .await
            .map(|_| ())
    }

    /// The connections of the master pool and of every tenant pool open in
    /// this process, summed: what the pool metrics sample. Never per
    /// workspace.
    pub fn pool_usage(&self) -> WorkspacePools {
        let pools = self.pools.lock().unwrap_or_else(PoisonError::into_inner);
        WorkspacePools {
            master: PoolUsage::of(&self.master),
            tenants: pools
                .values()
                .map(|tenant| PoolUsage::of(&tenant.pool))
                .fold(PoolUsage::default(), PoolUsage::plus),
        }
    }

    /// The workspace `reference` names (its id or Clerk org id) with its
    /// tenant pool.
    pub async fn tenant(&self, reference: &str) -> Result<Tenant, WorkspaceError> {
        let resolved = if let Some(resolved) = self.cached(reference) {
            resolved
        } else {
            let resolved = Arc::new(self.resolve(reference).await?);
            let mut cache = self.resolved.lock().unwrap_or_else(PoisonError::into_inner);
            if cache.len() >= MAX_CACHED {
                cache.clear();
            }
            cache.insert(
                reference.to_owned(),
                (Instant::now(), Arc::clone(&resolved)),
            );
            resolved
        };
        Ok(Tenant {
            workspace_id: resolved.id.clone(),
            clerk_org_id: resolved.clerk_org_id.clone(),
            db: self.pool_for(&resolved)?,
            suspended: resolved.suspended,
            restrictions: resolved.restrictions.clone(),
        })
    }

    /// Somebody's request reached the workspace (its [`Tenant::workspace_id`]).
    /// Written to the master database, in the background and at most every
    /// [`USE_NOTED_EVERY`]: an unused free workspace of a private person is
    /// deleted ([`crate::unused_free`]). For every workspace, whatever its
    /// plan says: the write finds nothing where none is tracked, and a use
    /// left out here would count towards a deletion. Not for jobs, which
    /// nobody asked for.
    pub fn note_use(&self, workspace_id: &str) {
        let workspace_id = workspace_id.to_owned();
        {
            let mut uses = self.uses.lock().unwrap_or_else(PoisonError::into_inner);
            if uses
                .get(&workspace_id)
                .is_some_and(|at| at.elapsed() < USE_NOTED_EVERY)
            {
                return;
            }
            if uses.len() >= MAX_CACHED {
                uses.clear();
            }
            uses.insert(workspace_id.clone(), Instant::now());
        }
        let master = self.master.clone();
        let uses = Arc::clone(&self.uses);
        tokio::spawn(async move {
            let now = time::OffsetDateTime::now_utc();
            if let Err(error) = crate::unused_free::note_use(&master, &workspace_id, now).await {
                tracing::warn!(%error, workspace = workspace_id, "the workspace's use was not noted");
                // The next request tries again: one visit has to be enough.
                uses.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&workspace_id);
            }
        });
    }

    /// Drop cached resolutions, so the next request reads the master DB
    /// again (`forgetWorkspaceContext`): after a database move, or when a
    /// tenant database refused the cached credentials.
    pub fn forget(&self, references: &[&str]) {
        let mut cache = self.resolved.lock().unwrap_or_else(PoisonError::into_inner);
        for reference in references {
            cache.remove(*reference);
        }
    }

    fn cached(&self, reference: &str) -> Option<Arc<Resolved>> {
        let cache = self.resolved.lock().unwrap_or_else(PoisonError::into_inner);
        cache
            .get(reference)
            .filter(|(at, resolved)| {
                let ttl = if resolved.restrictions.plan_limited {
                    self.config.cache_ttl.min(PLAN_LIMITED_CACHE_TTL)
                } else {
                    self.config.cache_ttl
                };
                at.elapsed() < ttl
            })
            .map(|(_, resolved)| Arc::clone(resolved))
    }

    async fn resolve(&self, reference: &str) -> Result<Resolved, WorkspaceError> {
        let row: Option<WorkspaceRow> = select_workspace(reference)
            .into_model()
            .one(&orm(&self.master))
            .await?;
        let row = row.ok_or(WorkspaceError::NotFound)?;
        let stored = row
            .database_url
            .as_deref()
            .ok_or(WorkspaceError::NoDatabase)?;
        // The AAD of a v3 value is the row's own id, never the reference.
        let database_url = resolve_database_url(stored, &row.id, &self.keyring)
            .map_err(WorkspaceError::Decrypt)?;
        let licence_apps = string_array(row.licence_apps.as_ref());
        let plan_apps = if row.billing_mode.as_deref() == Some("partner") {
            None
        } else {
            apps_on_plan(&self.master, &row.id, row.plan_features.as_ref()).await?
        };
        let install = self
            .install
            .current(&self.master)
            .await
            .ceiling(time::OffsetDateTime::now_utc());
        let restrictions = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: row.billing_mode.as_deref(),
            licence: row
                .licence_status
                .as_deref()
                .map(|status| (status, licence_apps.as_slice())),
            partner_status: row.partner_status.as_deref(),
            plan_apps: plan_apps.as_deref(),
            database_move_in_progress: row.database_move_in_progress,
            install: install.as_ref(),
        });
        Ok(Resolved {
            id: row.id,
            clerk_org_id: row.clerk_org_id,
            database_url,
            suspended: !row.is_active,
            restrictions,
            personal: plan_is_personal(row.plan_features.as_ref()),
        })
    }

    /// The workspace's pool, opened on first use and replaced when its
    /// database URL changed (a move or a rotated password), or when it moved
    /// between a plan for private people and a business plan.
    fn pool_for(&self, resolved: &Resolved) -> Result<PgPool, WorkspaceError> {
        let mut pools = self.pools.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(existing) = pools.get_mut(&resolved.id)
            && existing.database_url == resolved.database_url
            && existing.personal == resolved.personal
        {
            existing.last_used = Instant::now();
            return Ok(existing.pool.clone());
        }

        if !pools.contains_key(&resolved.id)
            && pools.len() >= self.config.max_tenant_pools
            && let Some(oldest) = pools
                .iter()
                .min_by_key(|(_, pool)| pool.last_used)
                .map(|(id, _)| id.clone())
        {
            pools.remove(&oldest);
        }

        let mut options: PgConnectOptions = resolved
            .database_url
            .parse()
            .map_err(|_| WorkspaceError::BadDatabaseUrl)?;
        if resolved.personal {
            options = options.application_name(PERSONAL_APPLICATION_NAME);
        }
        let pool = PgPoolOptions::new()
            .max_connections(self.config.tenant_max_connections)
            .min_connections(0)
            .acquire_timeout(self.config.acquire_timeout)
            .idle_timeout(Some(self.config.idle_timeout))
            .connect_lazy_with(options);
        // An evicted or replaced pool is dropped, never closed: `close()` would
        // fail the next query of a request still holding a clone. Requests
        // finish on it, and it is freed when the last clone goes.
        pools.insert(
            resolved.id.clone(),
            TenantPool {
                database_url: resolved.database_url.clone(),
                personal: resolved.personal,
                pool: pool.clone(),
                last_used: Instant::now(),
            },
        );
        Ok(pool)
    }
}

/// The master database pool. Lazy: nothing connects until the first query,
/// so a pod starts (and reports not ready) while the database comes up.
pub fn master_pool(url: &str, max_connections: u32) -> Result<PgPool, WorkspaceError> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy(url)
        .map_err(|_| WorkspaceError::BadDatabaseUrl)
}

/// The strings of a JSON array; anything else is empty.
pub(crate) fn string_array(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

#[derive(FromQueryResult)]
struct WorkspaceRow {
    id: String,
    clerk_org_id: Option<String>,
    database_url: Option<String>,
    is_active: bool,
    billing_mode: Option<String>,
    licence_status: Option<String>,
    licence_apps: Option<Value>,
    partner_status: Option<String>,
    plan_features: Option<Value>,
    database_move_in_progress: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The pool defaults are the ones spike S4 measured (rust/docs/spikes.md);
    /// change them with a new measurement, not by feel.
    #[test]
    fn pool_defaults_follow_the_s4_spike() {
        let config = WorkspaceConfig::default();
        assert_eq!(config.tenant_max_connections, 1);
        assert_eq!(config.max_tenant_pools, 2_000);
        assert_eq!(config.idle_timeout, Duration::from_secs(300));
    }

    #[tokio::test]
    async fn pool_usage_counts_connections_not_workspaces() {
        let master = master_pool("postgres://weldsuite:x@127.0.0.1:1/master", 7).expect("lazy");
        let workspaces = Workspaces::new(master, Keyring::default(), WorkspaceConfig::default());
        let usage = workspaces.pool_usage();
        assert_eq!(
            usage.master,
            PoolUsage {
                idle: 0,
                in_use: 0,
                max: 7
            }
        );
        assert_eq!(usage.tenants, PoolUsage::default());

        let one = PoolUsage {
            idle: 2,
            in_use: 1,
            max: 5,
        };
        let full = PoolUsage {
            idle: 1,
            in_use: u32::MAX,
            max: 1,
        };
        assert_eq!(
            one.plus(full),
            PoolUsage {
                idle: 3,
                in_use: u32::MAX,
                max: 6
            }
        );
    }
}
