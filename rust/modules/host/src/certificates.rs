//! The free SSL certificates of customers' own host names, read across apps:
//! WeldForms' form domains, WeldCommerce's shop domains, WeldPanel's
//! collection domains and WeldHost's own forwards. Each app connects its own host names and has
//! cert-manager issue a Let's Encrypt certificate for each
//! (`weldsuite-custom-domains`, ADR PANEL-014); this only reads where they
//! stand.
//!
//! - `GET /api/domains/{id}/certificates` ([`list`]): the workspace's
//!   connected host names at or under a domain, each with its certificate's
//!   status and expiry.
//! - `weldsuite cron certificate-renewals` ([`run_certificate_watch`]):
//!   cert-manager renews by itself; this warns a workspace's admins when a
//!   renewal keeps failing. It reads the master tables and the cluster, and
//!   opens a tenant database only to write a warning.
//!
//! The rows are the apps', in the master database; the certificates are read
//! through the [`CertificateLookup`] port the binary implements per app.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt as _;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
};
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use weldsuite_custom_domains::{HostState as CertificateState, SSL_FAILED, SSL_ISSUING};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::{ApiError, Data};
use weldsuite_notifications::NewNotification;
use weldsuite_ports::BoxFuture;
use weldsuite_schema::master::{
    domain_forwards, forms_custom_domains, panel_custom_domains, storefront_hosts,
};
use weldsuite_schema::tenant::{domains, notifications};

use crate::domains::{notify_admins, workspace_locale};
use crate::{Caller, HostState, internal};

/// How long after a certificate's renewal time a failing renewal is worth a
/// warning: cert-manager retries by itself, and most failures pass.
const RENEWAL_PATIENCE: Duration = Duration::days(2);
/// How long until the same certificate is warned about again.
const WARN_AGAIN: Duration = Duration::days(7);
/// `notification_type` of the warning.
const NOTIFICATION_TYPE: &str = "certificate_renewal";
/// Certificates read at once.
const CONCURRENT_READS: usize = 8;

/// The app a host name is connected to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CertificateApp {
    Forms,
    Commerce,
    Panel,
    /// A forwarded host name ([`crate::forwards`]).
    Forward,
}

impl CertificateApp {
    /// Its app code.
    pub fn code(self) -> &'static str {
        match self {
            Self::Forms => "weldforms",
            Self::Commerce => "weldcommerce",
            Self::Panel => "weldpanel",
            Self::Forward => "weldhost",
        }
    }
}

/// Reads a host name's certificate from the cluster, without changing
/// anything: `Ok(None)` when it has none, or the install doesn't issue
/// certificates for that app.
pub type CertificateLookup = Arc<
    dyn Fn(CertificateApp, String) -> BoxFuture<'static, Result<Option<CertificateState>, String>>
        + Send
        + Sync,
>;

/// A connected host name, from its app's master row.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ConnectedHost {
    app: CertificateApp,
    id: String,
    workspace_id: String,
    hostname: String,
    status: String,
    ssl_status: Option<String>,
    last_error: Option<String>,
    /// The WeldPanel project it collects for, or the WeldHost domain it
    /// forwards.
    parent_id: Option<String>,
}

impl ConnectedHost {
    /// Where its app manages it.
    fn manage_path(&self) -> String {
        match (self.app, &self.parent_id) {
            (CertificateApp::Panel, Some(project)) => format!("/weldpanel/projects/{project}"),
            (CertificateApp::Forward, Some(domain)) => format!("/weldhost/domains/{domain}"),
            (app, _) => format!("/settings/apps/{}", app.code()),
        }
    }
}

impl From<forms_custom_domains::Model> for ConnectedHost {
    fn from(row: forms_custom_domains::Model) -> Self {
        Self {
            app: CertificateApp::Forms,
            id: row.id,
            workspace_id: row.workspace_id,
            hostname: row.hostname,
            status: row.status,
            ssl_status: row.ssl_status,
            last_error: row.last_error,
            parent_id: None,
        }
    }
}

impl From<storefront_hosts::Model> for ConnectedHost {
    fn from(row: storefront_hosts::Model) -> Self {
        Self {
            app: CertificateApp::Commerce,
            id: row.id,
            workspace_id: row.workspace_id,
            hostname: row.hostname,
            status: row.status,
            ssl_status: row.ssl_status,
            last_error: row.last_error,
            parent_id: None,
        }
    }
}

impl From<panel_custom_domains::Model> for ConnectedHost {
    fn from(row: panel_custom_domains::Model) -> Self {
        Self {
            app: CertificateApp::Panel,
            id: row.id,
            workspace_id: row.workspace_id,
            hostname: row.hostname,
            status: row.status,
            ssl_status: row.ssl_status,
            last_error: row.last_error,
            parent_id: Some(row.project_id),
        }
    }
}

impl From<domain_forwards::Model> for ConnectedHost {
    fn from(row: domain_forwards::Model) -> Self {
        Self {
            app: CertificateApp::Forward,
            id: row.id,
            workspace_id: row.workspace_id,
            hostname: row.hostname,
            status: row.status,
            ssl_status: row.ssl_status,
            last_error: row.last_error,
            parent_id: Some(row.domain_id),
        }
    }
}

/// `column` is `domain` or a name under it.
fn at_or_under(column: impl ColumnTrait, domain: &str) -> Condition {
    Condition::any()
        .add(column.eq(domain))
        .add(column.ends_with(format!(".{domain}")))
}

/// A workspace's connected host names at or under `domain`, by name.
async fn connected_hosts(
    master: &PgPool,
    workspace_id: &str,
    domain: &str,
) -> Result<Vec<ConnectedHost>, DbErr> {
    let db = orm(master);
    let forms = forms_custom_domains::Entity::find()
        .filter(forms_custom_domains::Column::WorkspaceId.eq(workspace_id))
        .filter(at_or_under(forms_custom_domains::Column::Hostname, domain))
        .all(&db)
        .await?;
    // A shop's free address is under the install's own wildcard certificate.
    let shops = storefront_hosts::Entity::find()
        .filter(storefront_hosts::Column::WorkspaceId.eq(workspace_id))
        .filter(storefront_hosts::Column::Kind.eq("custom"))
        .filter(at_or_under(storefront_hosts::Column::Hostname, domain))
        .all(&db)
        .await?;
    let panel = panel_custom_domains::Entity::find()
        .filter(panel_custom_domains::Column::WorkspaceId.eq(workspace_id))
        .filter(panel_custom_domains::Column::DeletedAt.is_null())
        .filter(at_or_under(panel_custom_domains::Column::Hostname, domain))
        .all(&db)
        .await?;
    let forwards = domain_forwards::Entity::find()
        .filter(domain_forwards::Column::WorkspaceId.eq(workspace_id))
        .filter(at_or_under(domain_forwards::Column::Hostname, domain))
        .all(&db)
        .await?;
    let mut hosts: Vec<ConnectedHost> = forms
        .into_iter()
        .map(ConnectedHost::from)
        .chain(shops.into_iter().map(ConnectedHost::from))
        .chain(panel.into_iter().map(ConnectedHost::from))
        .chain(forwards.into_iter().map(ConnectedHost::from))
        .collect();
    hosts.sort_by(|a, b| a.hostname.cmp(&b.hostname));
    Ok(hosts)
}

fn parse(at: Option<&String>) -> Option<OffsetDateTime> {
    at.and_then(|at| OffsetDateTime::parse(at, &Rfc3339).ok())
}

/// The status the domain page shows: `pending` (the DNS isn't in place yet),
/// `issuing`, `active`, `renewal_failed` (still valid), `expired` or
/// `failed`. The certificate decides; without one (or when it can't be read)
/// the app's row does.
fn status_of(
    host: &ConnectedHost,
    certificate: Option<&CertificateState>,
    now: OffsetDateTime,
) -> &'static str {
    if let Some(certificate) = certificate {
        if parse(certificate.expires_at.as_ref()).is_some_and(|at| at <= now) {
            return "expired";
        }
        if certificate.renewal_error.is_some() {
            return "renewal_failed";
        }
    }
    let (status, ssl) = match certificate {
        Some(certificate) => (
            certificate.status.as_str(),
            certificate.ssl_status.as_deref(),
        ),
        None => (host.status.as_str(), host.ssl_status.as_deref()),
    };
    match (status, ssl) {
        ("active", _) => "active",
        (_, Some(SSL_FAILED)) | ("failed", _) => "failed",
        (_, Some(SSL_ISSUING)) => "issuing",
        _ => "pending",
    }
}

fn present(
    host: &ConnectedHost,
    certificate: Option<&CertificateState>,
    now: OffsetDateTime,
) -> Value {
    let status = status_of(host, certificate, now);
    let error = match certificate {
        Some(certificate) => certificate
            .renewal_error
            .as_ref()
            .or(certificate.errors.first()),
        None => host.last_error.as_ref(),
    };
    json!({
        "hostname": host.hostname,
        "app": host.app.code(),
        "managePath": host.manage_path(),
        "status": status,
        "expiresAt": parse(certificate.and_then(|c| c.expires_at.as_ref())).map(iso_timestamp),
        "renewsAt": parse(certificate.and_then(|c| c.renews_at.as_ref())).map(iso_timestamp),
        "error": error.filter(|_| status != "active"),
    })
}

/// Each host name with its certificate, in the same order; a read that fails
/// is logged and leaves the host without one.
async fn with_certificates(
    lookup: Option<&CertificateLookup>,
    hosts: Vec<ConnectedHost>,
) -> Vec<(ConnectedHost, Result<Option<CertificateState>, String>)> {
    futures_util::stream::iter(hosts)
        .map(|host| async move {
            let read = match lookup {
                Some(lookup) => lookup(host.app, host.hostname.clone()).await,
                None => Ok(None),
            };
            if let Err(error) = &read {
                tracing::warn!(%error, host = %host.hostname, "[host] a certificate could not be read");
            }
            (host, read)
        })
        .buffered(CONCURRENT_READS)
        .collect()
        .await
}

/// `GET /api/domains/{id}/certificates`.
pub(crate) async fn list(
    State(state): State<HostState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    const FAILED: &str = "Failed to fetch the certificates";
    let domain = match domains::Entity::find_by_id(id.clone())
        .filter(domains::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await
    {
        Ok(Some(domain)) => domain.full_domain.to_lowercase(),
        Ok(None) => return ApiError::not_found("Domain", Some(&id)).into_response(),
        Err(error) => return internal(&error, FAILED),
    };
    let Some(master) = caller.master(&state) else {
        return Data(json!([])).into_response();
    };
    let hosts = match connected_hosts(&master, &caller.workspace_id, &domain).await {
        Ok(hosts) => hosts,
        Err(error) => return internal(&error, FAILED),
    };
    let now = OffsetDateTime::now_utc();
    let rows: Vec<Value> = with_certificates(state.certificates.as_ref(), hosts)
        .await
        .iter()
        .map(|(host, read)| present(host, read.as_ref().ok().and_then(Option::as_ref), now))
        .collect();
    Data(Value::Array(rows)).into_response()
}

// ── The daily check ─────────────────────────────────────────────────────────

/// What one run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CertificateWatchResult {
    /// Live host names looked at.
    pub checked: u64,
    /// Certificates whose renewal keeps failing, or that expired.
    pub failing: u64,
    /// Workspaces' warnings sent (one per certificate a week).
    pub warned: u64,
    /// Certificates that couldn't be read, and warnings that couldn't be sent.
    pub errors: u64,
}

impl CertificateWatchResult {
    pub fn to_json(&self) -> Value {
        json!({
            "checked": self.checked,
            "failing": self.failing,
            "warned": self.warned,
            "errors": self.errors,
        })
    }
}

/// Whether the admins should hear of it: it expired, or its renewal has been
/// failing for [`RENEWAL_PATIENCE`].
fn needs_warning(certificate: &CertificateState, now: OffsetDateTime) -> bool {
    if parse(certificate.expires_at.as_ref()).is_some_and(|at| at <= now) {
        return true;
    }
    certificate.renewal_error.is_some()
        && parse(certificate.renews_at.as_ref()).is_none_or(|at| at + RENEWAL_PATIENCE <= now)
}

/// The host names that are live, of every workspace, from the master
/// database alone.
async fn live_hosts(master: &PgPool) -> Result<Vec<ConnectedHost>, DbErr> {
    let db = orm(master);
    let forms = forms_custom_domains::Entity::find()
        .filter(forms_custom_domains::Column::Status.eq("active"))
        .order_by_asc(forms_custom_domains::Column::Hostname)
        .all(&db)
        .await?;
    let shops = storefront_hosts::Entity::find()
        .filter(storefront_hosts::Column::Kind.eq("custom"))
        .filter(storefront_hosts::Column::Status.eq("active"))
        .order_by_asc(storefront_hosts::Column::Hostname)
        .all(&db)
        .await?;
    let panel = panel_custom_domains::Entity::find()
        .filter(panel_custom_domains::Column::DeletedAt.is_null())
        .filter(panel_custom_domains::Column::Status.eq("active"))
        .order_by_asc(panel_custom_domains::Column::Hostname)
        .all(&db)
        .await?;
    let forwards = domain_forwards::Entity::find()
        .filter(domain_forwards::Column::Status.eq("active"))
        .order_by_asc(domain_forwards::Column::Hostname)
        .all(&db)
        .await?;
    Ok(forms
        .into_iter()
        .map(ConnectedHost::from)
        .chain(shops.into_iter().map(ConnectedHost::from))
        .chain(panel.into_iter().map(ConnectedHost::from))
        .chain(forwards.into_iter().map(ConnectedHost::from))
        .collect())
}

/// One run of `weldsuite cron certificate-renewals`. Nothing where the
/// install issues no certificates.
pub async fn run_certificate_watch(
    state: &HostState,
    now: OffsetDateTime,
) -> Result<CertificateWatchResult, DbErr> {
    let mut result = CertificateWatchResult::default();
    let (Some(master), Some(lookup)) = (&state.master, &state.certificates) else {
        return Ok(result);
    };
    for (host, read) in with_certificates(Some(lookup), live_hosts(master).await?).await {
        result.checked += 1;
        let certificate = match read {
            Ok(Some(certificate)) => certificate,
            Ok(None) => continue,
            Err(_) => {
                result.errors += 1;
                continue;
            }
        };
        if !needs_warning(&certificate, now) {
            continue;
        }
        result.failing += 1;
        match warn(state, &host, &certificate, now).await {
            Ok(true) => result.warned += 1,
            Ok(false) => {}
            Err(error) => {
                result.errors += 1;
                tracing::warn!(%error, host = %host.hostname, "[host] certificate warning not sent");
            }
        }
    }
    tracing::info!(result = %result.to_json(), "[CertificateWatch] done");
    Ok(result)
}

/// Warns the workspace's admins, unless they were in the last
/// [`WARN_AGAIN`]; answers whether it did.
async fn warn(
    state: &HostState,
    host: &ConnectedHost,
    certificate: &CertificateState,
    now: OffsetDateTime,
) -> Result<bool, String> {
    let Some(tenants) = &state.tenants else {
        return Err("no tenant databases".to_owned());
    };
    let (db, workspace_id) = tenants(host.workspace_id.clone()).await?;
    let warned = notifications::Entity::find()
        .filter(notifications::Column::NotificationType.eq(NOTIFICATION_TYPE))
        .filter(notifications::Column::EntityId.eq(host.id.as_str()))
        .filter(notifications::Column::CreatedAt.gt(now - WARN_AGAIN))
        .count(&orm(&db))
        .await
        .map_err(|error| error.to_string())?;
    if warned > 0 {
        return Ok(false);
    }
    let locale = workspace_locale(&db).await;
    let expires = parse(certificate.expires_at.as_ref());
    let date = expires.map_or_else(String::new, |at| at.date().to_string());
    let args = [("host", host.hostname.as_str()), ("date", date.as_str())];
    let (title, body) = if expires.is_some_and(|at| at <= now) {
        (
            "billing.domain.certificate.expiredTitle",
            "billing.domain.certificate.expired",
        )
    } else {
        (
            "billing.domain.certificate.failingTitle",
            "billing.domain.certificate.failing",
        )
    };
    notify_admins(
        state,
        &db,
        &workspace_id,
        &NewNotification {
            title: weldsuite_i18n::tf(locale, title, &args),
            body: weldsuite_i18n::tf(locale, body, &args),
            category: "system".to_owned(),
            notification_type: NOTIFICATION_TYPE.to_owned(),
            entity_type: "certificate".to_owned(),
            entity_id: host.id.clone(),
            action_url: host.manage_path(),
            severity: "warning".to_owned(),
            actor_type: Some("system".to_owned()),
            ..NewNotification::default()
        },
    )
    .await;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    const NOW: OffsetDateTime = datetime!(2027-02-02 12:00 UTC);

    fn host(status: &str, ssl: Option<&str>) -> ConnectedHost {
        ConnectedHost {
            app: CertificateApp::Forms,
            id: "fdom_1".to_owned(),
            workspace_id: "ws_1".to_owned(),
            hostname: "forms.acme.test".to_owned(),
            status: status.to_owned(),
            ssl_status: ssl.map(str::to_owned),
            last_error: Some("Add the TXT record".to_owned()),
            parent_id: None,
        }
    }

    fn certificate(expires: &str, renews: &str, renewal_error: Option<&str>) -> CertificateState {
        CertificateState {
            status: "active".to_owned(),
            ssl_status: Some("active".to_owned()),
            expires_at: Some(expires.to_owned()),
            renews_at: Some(renews.to_owned()),
            renewal_error: renewal_error.map(str::to_owned),
            ..CertificateState::default()
        }
    }

    #[test]
    fn the_row_decides_without_a_certificate() {
        assert_eq!(status_of(&host("pending", None), None, NOW), "pending");
        assert_eq!(
            status_of(&host("pending", Some("issuing")), None, NOW),
            "issuing"
        );
        assert_eq!(
            status_of(&host("failed", Some("failed")), None, NOW),
            "failed"
        );
        assert_eq!(
            status_of(&host("active", Some("active")), None, NOW),
            "active"
        );
        let row = present(&host("pending", None), None, NOW);
        assert_eq!(row["error"], "Add the TXT record");
        assert_eq!(row["expiresAt"], Value::Null);
        assert_eq!(row["managePath"], "/settings/apps/weldforms");
    }

    #[test]
    fn the_certificate_decides_when_there_is_one() {
        let active = host("active", Some("active"));
        let good = certificate("2027-04-01T00:00:00Z", "2027-03-02T00:00:00Z", None);
        let row = present(&active, Some(&good), NOW);
        assert_eq!(row["status"], "active");
        assert_eq!(row["expiresAt"], "2027-04-01T00:00:00.000Z");
        assert_eq!(row["error"], Value::Null);
        assert!(!needs_warning(&good, NOW));

        let expired = certificate("2027-02-01T00:00:00Z", "2027-01-02T00:00:00Z", Some("dns"));
        assert_eq!(status_of(&active, Some(&expired), NOW), "expired");
        assert!(needs_warning(&expired, NOW));
    }

    #[test]
    fn a_failing_renewal_is_warned_about_once_retries_had_their_chance() {
        let active = host("active", Some("active"));
        let fresh = certificate("2027-03-01T00:00:00Z", "2027-02-01T00:00:00Z", Some("dns"));
        let row = present(&active, Some(&fresh), NOW);
        assert_eq!(row["status"], "renewal_failed");
        assert_eq!(row["error"], "dns");
        assert!(!needs_warning(&fresh, NOW));
        let stuck = certificate("2027-03-01T00:00:00Z", "2027-01-30T00:00:00Z", Some("dns"));
        assert!(needs_warning(&stuck, NOW));
    }

    /// Against the master and tenant schemas (`WELDSUITE_TEST_MASTER_URL`,
    /// `WELDSUITE_TEST_TENANT_URL`); skipped without them.
    mod db {
        use std::sync::atomic::{AtomicBool, Ordering};

        use sea_orm::ActiveValue::Set;
        use weldsuite_db::{master_pool, utc_now};
        use weldsuite_events::{EntityEventPublisher, TaskTracker};
        use weldsuite_kit::generate_id;
        use weldsuite_schema::tenant::workspace_members;

        use super::*;

        async fn insert(master: &PgPool, workspace: &str, hostname: &str) -> String {
            let now = utc_now();
            let id = generate_id("fdom");
            forms_custom_domains::Entity::insert(forms_custom_domains::ActiveModel {
                id: Set(id.clone()),
                created_at: Set(now),
                updated_at: Set(now),
                hostname: Set(hostname.to_owned()),
                workspace_id: Set(workspace.to_owned()),
                is_primary: Set(false),
                status: Set("active".to_owned()),
                ssl_status: Set(Some("active".to_owned())),
                verification_token: Set("token".to_owned()),
                last_error: Set(None),
                last_checked_at: Set(None),
                verified_at: Set(Some(now)),
                home_form_public_id: Set(None),
                created_by_user_id: Set(None),
                favicon_url: Set(None),
            })
            .exec(&orm(master))
            .await
            .expect("insert a domain");
            id
        }

        #[tokio::test]
        async fn lists_forwarded_hosts_with_the_domain_that_manages_them() {
            let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
                eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
                return;
            };
            let master = master_pool(&url, 2).expect("master pool");
            let domain = format!("{}.test", generate_id("d").replace('_', "-"));
            let workspace = generate_id("ws");
            let now = utc_now();
            domain_forwards::Entity::insert(domain_forwards::ActiveModel {
                id: Set(generate_id("dfwh")),
                created_at: Set(now),
                updated_at: Set(now),
                forward_id: Set(generate_id("dfwd")),
                workspace_id: Set(workspace.clone()),
                domain_id: Set("dom_1".to_owned()),
                hostname: Set(format!("www.{domain}")),
                target_url: Set("https://new.test/".to_owned()),
                status_code: Set(301),
                keep_path: Set(true),
                status: Set("pending".to_owned()),
                ssl_status: Set(Some("issuing".to_owned())),
                ..Default::default()
            })
            .exec_without_returning(&orm(&master))
            .await
            .expect("insert a forward");
            let found = connected_hosts(&master, &workspace, &domain)
                .await
                .expect("hosts");
            assert_eq!(found.len(), 1);
            let row = present(&found[0], None, NOW);
            assert_eq!(row["hostname"], format!("www.{domain}"));
            assert_eq!(row["app"], "weldhost");
            assert_eq!(row["managePath"], "/weldhost/domains/dom_1");
            assert_eq!(row["status"], "issuing");
        }

        #[tokio::test]
        async fn lists_only_the_workspaces_hosts_under_the_domain() {
            let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
                eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
                return;
            };
            let master = master_pool(&url, 2).expect("master pool");
            let domain = format!("{}.test", generate_id("d").replace('_', "-"));
            let (ours, theirs) = (generate_id("ws"), generate_id("ws"));
            insert(&master, &ours, &domain).await;
            insert(&master, &ours, &format!("forms.{domain}")).await;
            insert(&master, &ours, &format!("not{domain}")).await;
            insert(&master, &theirs, &format!("other.{domain}")).await;
            let found: Vec<String> = connected_hosts(&master, &ours, &domain)
                .await
                .expect("hosts")
                .into_iter()
                .map(|host| host.hostname)
                .collect();
            assert_eq!(found, [domain.clone(), format!("forms.{domain}")]);
        }

        #[tokio::test]
        async fn warns_the_admins_once_a_week_of_a_failing_renewal() {
            let (Ok(master_url), Ok(tenant_url)) = (
                std::env::var("WELDSUITE_TEST_MASTER_URL"),
                std::env::var("WELDSUITE_TEST_TENANT_URL"),
            ) else {
                eprintln!("the test databases are not set; skipping");
                return;
            };
            let master = master_pool(&master_url, 2).expect("master pool");
            let tenant = master_pool(&tenant_url, 2).expect("tenant pool");
            let workspace = generate_id("ws");
            let failing = format!("{}.acme.test", generate_id("h").replace('_', "-"));
            let id = insert(&master, &workspace, &failing).await;
            let admin = generate_id("user");
            workspace_members::Entity::insert(workspace_members::ActiveModel {
                id: Set(generate_id("wm")),
                user_id: Set(admin.clone()),
                role: Set("ADMIN".to_owned()),
                status: Set("ACTIVE".to_owned()),
                ..Default::default()
            })
            .exec_without_returning(&orm(&tenant))
            .await
            .expect("insert an admin");

            let opened = Arc::new(AtomicBool::new(false));
            let seen = Arc::clone(&opened);
            let (db, owner) = (tenant.clone(), workspace.clone());
            let broken = Arc::new(AtomicBool::new(false));
            let is_broken = Arc::clone(&broken);
            let host = failing.clone();
            let state = HostState {
                events: EntityEventPublisher::new(None, TaskTracker::new()),
                cache: None,
                master: Some(master.clone()),
                http: None,
                tenants: Some(Arc::new(move |_| {
                    seen.store(true, Ordering::SeqCst);
                    let answer = (db.clone(), owner.clone());
                    Box::pin(async move { Ok(answer) })
                })),
                billing: None,
                forwarding: None,
                notifier: weldsuite_notifications::Notifier::default(),
                certificates: Some(Arc::new(move |_, hostname| {
                    let error = (hostname == host && is_broken.load(Ordering::SeqCst))
                        .then_some("no such host");
                    Box::pin(async move {
                        Ok(Some(certificate(
                            "2099-03-01T00:00:00Z",
                            "2020-01-01T00:00:00Z",
                            error,
                        )))
                    })
                })),
            };
            let now = OffsetDateTime::now_utc();

            // All well: no tenant database is opened.
            let fine = run_certificate_watch(&state, now).await.expect("run");
            assert!(fine.checked >= 1);
            assert_eq!((fine.failing, fine.warned), (0, 0));
            assert!(!opened.load(Ordering::SeqCst));

            broken.store(true, Ordering::SeqCst);
            let first = run_certificate_watch(&state, now).await.expect("run");
            assert_eq!((first.failing, first.warned, first.errors), (1, 1, 0));
            let again = run_certificate_watch(&state, now).await.expect("run");
            assert_eq!((again.failing, again.warned), (1, 0));
            let sent = notifications::Entity::find()
                .filter(notifications::Column::EntityId.eq(id))
                .filter(notifications::Column::UserId.eq(admin))
                .all(&orm(&tenant))
                .await
                .expect("notifications");
            assert_eq!(sent.len(), 1);
            assert!(sent[0].title.contains(&failing), "{}", sent[0].title);
            assert_eq!(
                sent[0].action_url.as_deref(),
                Some("/settings/apps/weldforms")
            );

            // Leave no live host behind for the other tests' runs.
            forms_custom_domains::Entity::delete_many()
                .filter(forms_custom_domains::Column::WorkspaceId.eq(workspace))
                .exec(&orm(&master))
                .await
                .expect("clean up");
        }
    }
}
