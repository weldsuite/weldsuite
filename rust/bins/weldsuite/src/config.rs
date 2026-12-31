//! Configuration, from environment variables only, so the same image runs in
//! every cluster. Secrets come from Kubernetes Secrets mounted as variables;
//! nothing here is ever logged except through [`Config`]'s `Debug`, which
//! hides them.

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::time::Duration;

use weldsuite_db::{Keyring, WorkspaceConfig};

/// Who signs people in: an OIDC provider (WeldID, Zitadel, or the customer's
/// own; ADR SEC-012). The only provider since Clerk sign-in left with the
/// Global edition (ADR OPS-025).
#[derive(Clone, Debug)]
pub(crate) struct AuthConfig {
    pub(crate) settings: weldsuite_auth::OidcSettings,
    /// `OIDC_WEB_CLIENT_ID`: the platform's public PKCE client, told to
    /// the frontends by `/config.json`.
    pub(crate) web_client_id: Option<String>,
    /// `OIDC_MOBILE_CLIENT_ID`: the mobile apps' public native client
    /// (PKCE, `<app scheme>://sso-callback` redirects), told to the
    /// apps by `/config.json`. Without it the apps can't sign in here.
    pub(crate) mobile_client_id: Option<String>,
    /// `OIDC_DESKTOP_CLIENT_ID`: the desktop app's public native client
    /// (PKCE, the loopback redirect `http://127.0.0.1/callback` on any
    /// port, RFC 8252), told to the platform by `/config.json`. Without
    /// it the desktop app signs in inside its window with the web client.
    pub(crate) desktop_client_id: Option<String>,
    /// `OIDC_EXTENSION_CLIENT_ID`: the WeldPass browser extension's public
    /// client (PKCE, `https://<extension id>.chromiumapp.org/` redirects,
    /// ADR PASS-009), told to the extension by `/config.json`. Without it
    /// the extension can't sign in to this server.
    pub(crate) extension_client_id: Option<String>,
    /// `OIDC_SIGN_IN=platform`: the platform shows its own sign-in
    /// screens and this server is the provider's login client behind
    /// them (`/api/sign-in`, ADR SEC-016). Unset or `provider`: the
    /// provider's own pages.
    pub(crate) platform_sign_in: bool,
    /// `OIDC_SCOPES`, `OIDC_AUDIENCE_SCOPE`, `OIDC_ORGANIZATION_SCOPE` and
    /// `OIDC_ACCOUNT_URL`: what `/config.json` tells the clients to ask for,
    /// over the mode's defaults (`public_auth.rs`).
    pub(crate) scopes: crate::public_auth::ScopeSettings,
}

impl AuthConfig {
    /// `AUTH_PROVIDER` may be left unset or be `oidc`; the server does not
    /// start without `OIDC_ISSUER` and `OIDC_AUDIENCE`.
    fn from_lookup(lookup: &impl Fn(&str) -> Option<String>, problems: &mut Vec<String>) -> Self {
        match lookup("AUTH_PROVIDER").as_deref() {
            None | Some("" | "oidc") => {}
            Some("clerk") => problems.push(
                "AUTH_PROVIDER=clerk is no longer supported: sign-in is OIDC only (set OIDC_ISSUER and OIDC_AUDIENCE, and drop AUTH_PROVIDER)"
                    .to_owned(),
            ),
            Some(_) => problems.push("AUTH_PROVIDER must be oidc (or unset)".to_owned()),
        }
        let issuer = lookup("OIDC_ISSUER")
            .filter(|issuer| !issuer.trim().is_empty())
            .unwrap_or_else(|| {
                problems.push(
                    "OIDC_ISSUER is required: sign-in is OIDC only (WeldID's or Zitadel's issuer URL)"
                        .to_owned(),
                );
                String::new()
            });
        let audiences: Vec<String> = lookup("OIDC_AUDIENCE")
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|aud| !aud.is_empty())
            .map(str::to_owned)
            .collect();
        if audiences.is_empty() {
            problems.push("OIDC_AUDIENCE is required: sign-in is OIDC only".to_owned());
        }
        let mut settings = weldsuite_auth::OidcSettings::new(issuer, audiences);
        if let Some(claim) = lookup("OIDC_ORG_CLAIM") {
            settings.org_claim = claim;
        }
        settings.jwks_url = lookup("OIDC_JWKS_URL");
        settings.workspace_source = workspace_source(lookup, problems);
        let scopes = crate::public_auth::ScopeSettings::from_lookup(
            lookup,
            settings.workspace_source,
            problems,
        );
        let platform_sign_in = match lookup("OIDC_SIGN_IN").as_deref() {
            None | Some("" | "provider") => false,
            Some("platform") => true,
            Some(_) => {
                problems.push("OIDC_SIGN_IN must be provider or platform".to_owned());
                false
            }
        };
        let web_client_id = lookup("OIDC_WEB_CLIENT_ID");
        let mobile_client_id = lookup("OIDC_MOBILE_CLIENT_ID");
        let desktop_client_id = lookup("OIDC_DESKTOP_CLIENT_ID");
        let extension_client_id = lookup("OIDC_EXTENSION_CLIENT_ID");
        settings.own_clients = [
            &web_client_id,
            &mobile_client_id,
            &desktop_client_id,
            &extension_client_id,
        ]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
        Self {
            settings,
            web_client_id,
            mobile_client_id,
            desktop_client_id,
            extension_client_id,
            platform_sign_in,
            scopes,
        }
    }
}

/// `OIDC_WORKSPACE_SOURCE`: `claim` or `header` (membership mode). Unset:
/// `header` with WeldID or a customer's own provider (`IDENTITY_PROVIDER=oidc`),
/// whose tokens carry no workspace, else `claim`.
fn workspace_source(
    lookup: &impl Fn(&str) -> Option<String>,
    problems: &mut Vec<String>,
) -> weldsuite_auth::WorkspaceSource {
    let provider = lookup("IDENTITY_PROVIDER");
    let memberships_here = matches!(provider.as_deref(), Some("weldid" | "oidc"));
    match lookup("OIDC_WORKSPACE_SOURCE")
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
    {
        None if memberships_here => weldsuite_auth::WorkspaceSource::Header,
        None => weldsuite_auth::WorkspaceSource::Claim,
        Some(value) => match weldsuite_auth::WorkspaceSource::parse(&value) {
            Some(weldsuite_auth::WorkspaceSource::Claim) if memberships_here => {
                problems.push(format!(
                    "IDENTITY_PROVIDER={} needs OIDC_WORKSPACE_SOURCE=header: its tokens name no workspace, and WeldSuite keeps the memberships",
                    provider.as_deref().unwrap_or_default()
                ));
                weldsuite_auth::WorkspaceSource::Header
            }
            Some(source) => source,
            None => {
                problems.push("OIDC_WORKSPACE_SOURCE must be claim or header".to_owned());
                weldsuite_auth::WorkspaceSource::Claim
            }
        },
    }
}

impl AuthConfig {
    /// The workspace comes from the request's header (membership mode).
    pub(crate) fn workspace_from_header(&self) -> bool {
        self.settings.workspace_source == weldsuite_auth::WorkspaceSource::Header
    }

    /// WeldID authenticates through OIDC and shows its own screens: the
    /// platform's (`/api/sign-in`) are Zitadel's login client.
    fn check_weldid(&self, infra: &InfraConfig, problems: &mut Vec<String>) {
        if infra.weldid.is_some() && self.platform_sign_in {
            problems.push(
                "IDENTITY_PROVIDER=weldid needs OIDC_SIGN_IN=provider: WeldID shows its own sign-in screens, and /api/sign-in is Zitadel's"
                    .to_owned(),
            );
        }
        if infra.oidc_identity.is_some() && self.platform_sign_in {
            problems.push(
                "IDENTITY_PROVIDER=oidc needs OIDC_SIGN_IN=provider: the provider shows its own sign-in screens, and /api/sign-in is Zitadel's"
                    .to_owned(),
            );
        }
    }

    /// The platform's own sign-in screens are served by the provider's
    /// login API: without it there is nothing behind them.
    fn check_sign_in_screens(&self, infra: &InfraConfig, problems: &mut Vec<String>) {
        if self.platform_sign_in
            && infra.identity.is_none()
            && infra.weldid.is_none()
            && infra.oidc_identity.is_none()
        {
            problems.push(
                "OIDC_SIGN_IN=platform needs ZITADEL_API_URL, ZITADEL_SERVICE_TOKEN and ZITADEL_PROJECT_ID"
                    .to_owned(),
            );
        }
    }
}

/// Log lines as JSON (for the cluster's log pipeline) or text (local runs).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LogFormat {
    Json,
    Text,
}

#[derive(Clone)]
pub(crate) struct Config {
    pub(crate) listen: SocketAddr,
    /// `METRICS_ADDR`: where `GET /metrics` listens, apart from the API
    /// (`monitoring.rs`); `None` is off.
    pub(crate) metrics_addr: Option<SocketAddr>,
    /// `ENVIRONMENT`, reported by `/health`.
    pub(crate) environment: String,
    /// `EDITION`, `PUBLIC_ENV` and `MOBILE_MIN_VERSIONS`, for `/config.json`
    /// (`edition.rs`).
    pub(crate) edition: crate::edition::EditionConfig,
    pub(crate) master_database_url: String,
    pub(crate) master_max_connections: u32,
    pub(crate) keyring: Keyring,
    pub(crate) auth: AuthConfig,
    /// `PERMISSIONS_APP_ENFORCE=true`: refuse per-app denials instead of
    /// logging them.
    pub(crate) permissions_app_enforce: bool,
    pub(crate) workspaces: WorkspaceConfig,
    pub(crate) log_format: LogFormat,
    /// How long `/readyz` fails before the server stops accepting
    /// connections, so the Service stops routing to the pod first.
    pub(crate) shutdown_delay: Duration,
    /// `SPA_DIR`: the platform's built SPA, served for every path the API
    /// doesn't answer (`spa.rs`). Unset: the API only.
    pub(crate) spa_dir: Option<PathBuf>,
    /// `HELPDESK_WIDGET_DIR`: WeldDesk's helpdesk widget, the built iframe
    /// app customers' sites embed (`apps/web/helpdesk-widget`).
    pub(crate) helpdesk_widget_dir: Option<PathBuf>,
    /// `HELPDESK_WIDGET_HOSTS`: the host names, comma-separated, that are
    /// served the widget in place of the platform SPA (`widget.<domain>`,
    /// `spa.rs`). Empty: the widget is served nowhere.
    pub(crate) helpdesk_widget_hosts: Vec<String>,
    pub(crate) infra: InfraConfig,
    /// `SIGN_SESSION_SECRET`: keys WeldSign's signer sessions and the stored
    /// hash of access codes; the same value as the TypeScript workers'.
    pub(crate) sign_session_secret: Option<String>,
    /// `SIGN_PORTAL_URL`: the signer portal's origin; signing links are
    /// `<portal>/r/<token>` (default `https://sign.weldsuite.eu`).
    pub(crate) sign_portal_url: Option<String>,
    /// `PUBLIC_APP_URL`: the platform links in WeldSign's mail go to; unset,
    /// the EU install's hosts for the `ENVIRONMENT`.
    pub(crate) public_app_url: Option<String>,
    /// The origins `/api` answers CORS for besides the first-party list
    /// (`weldsuite_kit::api_cors_with`): the operator's `CORS_ALLOWED_ORIGINS`
    /// (comma-separated exact origins), and the origins of `PUBLIC_URL`,
    /// `PUBLIC_APP_URL` and `PRESENT_PORTAL_PUBLIC_URL`, the install's own
    /// pages.
    pub(crate) cors_extra_origins: Vec<String>,
    /// Settings still on a default that names Global (`global_defaults`),
    /// one sentence each: logged at start, and for `weldsuite doctor`.
    pub(crate) global_defaults: Vec<String>,
    /// `PROJECT_PORTAL_URL`: the WeldFlow client portal's origin, for the links in the
    /// portal invitation and in status reports emailed to client contacts.
    pub(crate) project_portal_url: Option<String>,
    /// `SIGN_PORTAL_SECRET`: the key the signer portal sends with every call
    /// to `/public/sign-portal` (ADR FE-017); without it those calls are refused.
    pub(crate) sign_portal_secret: Option<String>,
    /// `COLLAB_ROOMS_URLS`: the collab-rooms pods (WeldDocs and WeldSheets'
    /// rooms, `rust/docs/collab-rooms.md`), comma separated; empty: no live
    /// editing (the room routes answer 503).
    pub(crate) collab_rooms_urls: Vec<String>,
    /// `COLLAB_ROOMS_SECRET`: the `x-internal-secret` between this server
    /// and the collab-rooms pods, both ways.
    pub(crate) collab_rooms_secret: Option<String>,
    /// `MAIL_INBOUND_SECRET`: the key Haraka sends with the `RCPT TO` check
    /// (`/internal/mail-inbound/recipients`, MAIL-010); without it the check
    /// is refused (503) and Haraka defers every recipient.
    pub(crate) mail_inbound_secret: Option<String>,
    /// `S3_PUBLIC_URL`: the public bucket's own URL (the workers'
    /// `R2_PUBLIC_URL`), for Drive rows that store only a key.
    pub(crate) files_public_url: Option<String>,
    /// `S3_PUBLIC_VIA_SERVER=true`: this server serves the public bucket's
    /// objects at `/api/storage/public/<key>` (for an object store with no
    /// public endpoint of its own; the chart then points `S3_PUBLIC_URL` there).
    pub(crate) files_public_via_server: bool,
    /// `STORAGE_SIGNING_KEY`: signs the files cookie and signed URLs that
    /// open private objects; the same value as app-api's.
    pub(crate) storage_signing_key: Option<String>,
    /// `PLATFORM_URL`: the platform's origin, for the links in the emails
    /// the sign-in screens have the identity provider send (verify an
    /// address, reset a password). Unset: the provider's own pages.
    pub(crate) platform_url: Option<String>,
    /// `REALTIME_*`: the WebSocket gateway (`realtime.rs`).
    pub(crate) realtime: weldsuite_realtime::GatewayConfig,
    /// `TRUSTED_PROXIES`: how many proxies in front of the server append
    /// to `X-Forwarded-For` (1, the ingress controller; 2 with a CDN the
    /// ingress trusts). The client's address is that many entries from the
    /// right; anything to its left came from the client.
    pub(crate) trusted_proxies: usize,
    /// `AI_*` and the providers' keys (`weldsuite_ai::config`): the install
    /// provider, the opt-ins workspaces may enable, fallback and billing.
    pub(crate) ai: weldsuite_ai::AiConfig,
    /// `SANDBOX_*` and `SEARXNG_URL` (`weldsuite_sandbox::config`): WeldAgent's
    /// sandbox pods and web search; `None` without `SANDBOX_ENABLED=true`.
    pub(crate) sandbox: Option<weldsuite_sandbox::SandboxConfig>,
    /// `MERGE_SCANNER_*`, `MERGE_VULNDB_*`, `MERGE_SECRET_FINGERPRINT_KEY`,
    /// `MERGE_SECURITY_MAX_*` and `MERGE_SCAN_MAX_*`: WeldMerge's security
    /// scanning (`crate::merge_security`).
    pub(crate) merge_security: crate::merge_security::MergeSecurityConfig,
}

/// Where feature flag values come from (`FEATURE_FLAGS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FlagSourceKind {
    /// Every flag at its catalog default, as the workers without Flagship.
    Defaults,
    /// The master database's flag overrides (`MasterDbFlagSource`).
    MasterDb,
}

/// The open-source services behind the ports (ADR OPS-013). Each is optional:
/// without it the server runs, and the side effect it carries is skipped with
/// a warning, as the workers do without the binding.
#[derive(Clone)]
pub(crate) struct InfraConfig {
    /// `VALKEY_URL`: cache and realtime publish.
    pub(crate) valkey_url: Option<String>,
    pub(crate) valkey_cache_prefix: String,
    /// The WebSocket gateway subscribes under the same prefix.
    pub(crate) valkey_realtime_prefix: String,
    /// `NATS_URL`: the entity-event stream.
    pub(crate) nats_url: Option<String>,
    pub(crate) nats_user: Option<(String, String)>,
    pub(crate) nats_token: Option<String>,
    pub(crate) nats_stream: String,
    pub(crate) nats_subject_prefix: String,
    /// WeldPanel's events stream and subject prefix
    /// (`NATS_PANEL_EVENTS_STREAM`, `NATS_PANEL_EVENTS_SUBJECT`), and how long
    /// it keeps rows (`NATS_PANEL_EVENTS_MAX_AGE_DAYS`, 0 = no age limit).
    pub(crate) nats_panel_stream: String,
    pub(crate) nats_panel_subject: String,
    pub(crate) nats_panel_max_age_days: u64,
    /// WeldPanel's other rows' stream (`NATS_PANEL_STATE_STREAM`, default
    /// `PANEL_STATE`), kept as long as the events.
    pub(crate) nats_panel_state_stream: String,
    /// `S3_BUCKET_PANEL`: WeldPanel's store (`crate::panel_store`); unset,
    /// WeldPanel analytics is off.
    pub(crate) panel: Option<crate::panel_store::PanelStoreConfig>,
    /// `NATS_ENSURE_STREAMS=true`: create or update the stream at start.
    pub(crate) nats_ensure_streams: bool,
    pub(crate) flags: FlagSourceKind,
    pub(crate) flags_refresh: Duration,
    /// `TEST_FIXTURES_TOKEN`: unlocks `X-Test-Flags` outside production.
    pub(crate) test_fixtures_token: Option<String>,
    /// `S3_ENDPOINT` and friends: object storage for the private (and the
    /// legacy public) bucket.
    pub(crate) files: Option<FilesConfig>,
    /// `SMTP_URL`: the relay system mail goes through (`smtp://…`,
    /// `smtps://…`). Unset: mail is skipped, as the workers without the
    /// `SEND_EMAIL` binding.
    pub(crate) smtp_url: Option<String>,
    /// `SYSTEM_EMAIL_FROM`: send from this address instead of
    /// `notifications@mail.weldsuite.eu` (a relay that only takes its own domain).
    pub(crate) system_email_from: Option<String>,
    pub(crate) jobs: JobsConfig,
    /// `ZITADEL_API_URL` and friends: the identity provider's management
    /// API (onboarding, team routes, the identity sync). Unset: no identity
    /// provider. Always `None` with
    /// `IDENTITY_PROVIDER=weldid`.
    pub(crate) identity: Option<IdentityConfig>,
    /// `IDENTITY_PROVIDER=weldid` and `WELDID_*`: WeldID's admin API, with
    /// WeldSuite's own memberships (membership mode).
    pub(crate) weldid: Option<WeldIdConfig>,
    /// `IDENTITY_PROVIDER=oidc`: a customer's own provider (Keycloak, Entra
    /// ID, Authentik, …) that only signs people in, with WeldSuite's own
    /// memberships (membership mode).
    pub(crate) oidc_identity: Option<OidcIdentityConfig>,
    /// `TENANT_SHARDS`: the CloudNativePG shards new workspace databases go
    /// on. Unset: no provisioning, so no new workspaces.
    pub(crate) tenant_shards: Option<Vec<weldsuite_adapters_oss::CnpgShard>>,
    /// `TENANT_REGION`: the shards' region (default `default`).
    pub(crate) tenant_region: Option<String>,
    /// `FIELD_ENCRYPTION_AAD_WRITES=true`: seal new database URLs as v3.
    pub(crate) aad_writes: bool,
}

/// The Zitadel management API (`crates/adapters-oss/src/zitadel.rs`).
#[derive(Clone)]
pub(crate) struct IdentityConfig {
    /// `ZITADEL_API_URL`.
    pub(crate) api_url: String,
    /// `ZITADEL_SERVICE_TOKEN`: a service user's personal access token.
    pub(crate) token: String,
    /// `ZITADEL_LOGIN_TOKEN`: the token of a service user with only the
    /// `IAM_LOGIN_CLIENT` role, for the sign-in screens (`/api/sign-in`).
    /// Unset: `token`, whose user then needs that role as well.
    pub(crate) login_token: Option<String>,
    /// `ZITADEL_PROJECT_ID`.
    pub(crate) project_id: String,
    /// `ZITADEL_INVITE_URL_TEMPLATE`.
    pub(crate) invite_url_template: Option<String>,
    /// `OIDC_SIGN_IN=platform`: invitees accept on the platform's `/invite`
    /// (unless `invite_url_template` says otherwise), not on Zitadel's page.
    pub(crate) accept_on_platform: bool,
    /// `ZITADEL_HOST`: the `Host` header when `api_url` is in-cluster.
    pub(crate) host: Option<String>,
}

impl fmt::Debug for IdentityConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IdentityConfig")
            .field("api_url", &self.api_url)
            .field("project_id", &self.project_id)
            .field("host", &self.host)
            .finish_non_exhaustive()
    }
}

impl IdentityConfig {
    fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let set = |name: &str| lookup(name).filter(|value| !value.trim().is_empty());
        let (api_url, token, project_id) = (
            set("ZITADEL_API_URL"),
            set("ZITADEL_SERVICE_TOKEN"),
            set("ZITADEL_PROJECT_ID"),
        );
        match (api_url, token, project_id) {
            (Some(api_url), Some(token), Some(project_id)) => Some(Self {
                api_url,
                token,
                login_token: set("ZITADEL_LOGIN_TOKEN"),
                project_id,
                invite_url_template: set("ZITADEL_INVITE_URL_TEMPLATE"),
                // Set once the sign-in configuration is read.
                accept_on_platform: false,
                host: set("ZITADEL_HOST"),
            }),
            (None, None, None) => None,
            _ => {
                problems.push(
                    "ZITADEL_API_URL, ZITADEL_SERVICE_TOKEN and ZITADEL_PROJECT_ID go together"
                        .to_owned(),
                );
                None
            }
        }
    }
}

/// WeldID's admin API (`crates/adapters-oss/src/weldid.rs`).
#[derive(Clone)]
pub(crate) struct WeldIdConfig {
    /// `OIDC_ISSUER`: WeldID's platform issuer.
    pub(crate) issuer: String,
    /// `WELDID_ADMIN_URL`: the admin API's in-cluster address.
    pub(crate) admin_url: String,
    /// `WELDID_CLIENT_ID`: the `private_key_jwt` client for the admin API.
    pub(crate) client_id: String,
    /// `WELDID_CLIENT_KEY`: its ES256 private key (PEM). Secret.
    pub(crate) client_key: String,
}

impl fmt::Debug for WeldIdConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WeldIdConfig")
            .field("issuer", &self.issuer)
            .field("admin_url", &self.admin_url)
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}

/// A customer's own OIDC provider in membership mode
/// (`crates/adapters-oss/src/oidc_identity.rs`): nothing to call, only how to
/// read its tokens.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OidcIdentityConfig {
    /// `OIDC_EMAIL_VERIFIED_CLAIM`: the claim saying the token's `email` is
    /// verified (default `email_verified`; Entra ID: `xms_edov`). An
    /// invitation binds only to a verified address.
    pub(crate) email_verified_claim: String,
}

/// `IDENTITY_PROVIDER`: `zitadel`, `weldid`, `oidc`, or unset (Zitadel when
/// `ZITADEL_*` is set, as before there was a choice). The Zitadel settings,
/// WeldID's and a customer's own provider's, of which at most one is used.
fn identity_providers(
    lookup: &impl Fn(&str) -> Option<String>,
    problems: &mut Vec<String>,
) -> (
    Option<IdentityConfig>,
    Option<WeldIdConfig>,
    Option<OidcIdentityConfig>,
) {
    let set = |name: &str| lookup(name).filter(|value| !value.trim().is_empty());
    match set("IDENTITY_PROVIDER").as_deref() {
        None => {
            if set("WELDID_ADMIN_URL").is_some() {
                problems
                    .push("WELDID_ADMIN_URL is set but IDENTITY_PROVIDER is not weldid".to_owned());
            }
            (IdentityConfig::from_lookup(lookup, problems), None, None)
        }
        Some("oidc") => {
            if set("WELDID_ADMIN_URL").is_some() {
                problems
                    .push("WELDID_ADMIN_URL is set but IDENTITY_PROVIDER is not weldid".to_owned());
            }
            if set("ZITADEL_API_URL").is_some() {
                tracing::warn!("IDENTITY_PROVIDER=oidc: the ZITADEL_* settings are ignored");
            }
            let oidc = OidcIdentityConfig {
                email_verified_claim: set("OIDC_EMAIL_VERIFIED_CLAIM").map_or_else(
                    || weldsuite_adapters_oss::DEFAULT_EMAIL_VERIFIED_CLAIM.to_owned(),
                    |claim| claim.trim().to_owned(),
                ),
            };
            (None, None, Some(oidc))
        }
        Some("zitadel") => {
            let zitadel = IdentityConfig::from_lookup(lookup, problems);
            if zitadel.is_none() {
                problems.push(
                    "IDENTITY_PROVIDER=zitadel needs ZITADEL_API_URL, ZITADEL_SERVICE_TOKEN and ZITADEL_PROJECT_ID"
                        .to_owned(),
                );
            }
            (zitadel, None, None)
        }
        Some("weldid") => {
            let mut required = |name: &str| {
                set(name).unwrap_or_else(|| {
                    problems.push(format!("{name} is required with IDENTITY_PROVIDER=weldid"));
                    String::new()
                })
            };
            let weldid = WeldIdConfig {
                issuer: required("OIDC_ISSUER"),
                admin_url: required("WELDID_ADMIN_URL"),
                client_id: required("WELDID_CLIENT_ID"),
                client_key: required("WELDID_CLIENT_KEY"),
            };
            if set("ZITADEL_API_URL").is_some() {
                tracing::warn!("IDENTITY_PROVIDER=weldid: the ZITADEL_* settings are ignored");
            }
            (None, Some(weldid), None)
        }
        Some(_) => {
            problems.push("IDENTITY_PROVIDER must be zitadel, weldid or oidc".to_owned());
            (None, None, None)
        }
    }
}

/// Durable jobs: on Restate when `RESTATE_INGRESS_URL` is set, else in the
/// server process (`InProcessJobs`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct JobsConfig {
    /// `RESTATE_INGRESS_URL`: where jobs are started, `http://restate:8080`.
    pub(crate) restate_ingress_url: Option<String>,
    /// `RESTATE_ADMIN_URL`: where the endpoint is registered at start,
    /// `http://restate:9070`. Unset: registered by hand.
    pub(crate) restate_admin_url: Option<String>,
    /// `RESTATE_DEPLOYMENT_URI`: how Restate reaches the jobs endpoint, the
    /// jobs Service, `http://weldsuite-jobs:9080`.
    pub(crate) restate_deployment_uri: Option<String>,
    /// `JOBS_PORT`: the port the Restate service endpoint listens on (9080).
    pub(crate) port: u16,
}

impl JobsConfig {
    fn from_lookup(lookup: &impl Fn(&str) -> Option<String>, problems: &mut Vec<String>) -> Self {
        let port = match lookup("JOBS_PORT") {
            None => 9080,
            Some(port) => port.parse().unwrap_or_else(|_| {
                problems.push("JOBS_PORT must be a port number".to_owned());
                9080
            }),
        };
        let config = Self {
            restate_ingress_url: lookup("RESTATE_INGRESS_URL").filter(|s| !s.is_empty()),
            restate_admin_url: lookup("RESTATE_ADMIN_URL").filter(|s| !s.is_empty()),
            restate_deployment_uri: lookup("RESTATE_DEPLOYMENT_URI").filter(|s| !s.is_empty()),
            port,
        };
        if config.restate_admin_url.is_some() != config.restate_deployment_uri.is_some() {
            problems.push("RESTATE_ADMIN_URL and RESTATE_DEPLOYMENT_URI go together".to_owned());
        }
        if config.restate_admin_url.is_some() && config.restate_ingress_url.is_none() {
            problems.push("RESTATE_ADMIN_URL needs RESTATE_INGRESS_URL".to_owned());
        }
        config
    }
}

/// The S3 buckets behind the file stores (the workers' R2 `PRIVATE_STORAGE`
/// and `STORAGE`). One endpoint and key pair for both.
#[derive(Clone, Debug)]
pub(crate) struct FilesConfig {
    /// `S3_BUCKET_PRIVATE` on `S3_ENDPOINT`.
    pub(crate) private: weldsuite_adapters_oss::S3Options,
    /// `S3_BUCKET_PUBLIC`: read for objects stored before the private bucket.
    pub(crate) public_bucket: Option<String>,
    /// `S3_ENSURE_BUCKETS=true`: create the buckets at start when the store
    /// doesn't have them (the object store a self-hosted chart bundles).
    pub(crate) ensure_buckets: bool,
}

impl FilesConfig {
    /// `S3_ENDPOINT` unset is no object storage; set, the bucket and keys must
    /// be too.
    pub(crate) fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let endpoint = lookup("S3_ENDPOINT")?;
        let mut required = |name: &str| {
            let value = lookup(name);
            if value.is_none() {
                problems.push(format!("{name} is required with S3_ENDPOINT"));
            }
            value.unwrap_or_default()
        };
        let bucket = required("S3_BUCKET_PRIVATE");
        let access_key_id = required("S3_ACCESS_KEY_ID");
        let secret_access_key = required("S3_SECRET_ACCESS_KEY");
        let path_style = match lookup("S3_FORCE_PATH_STYLE").as_deref() {
            None | Some("false") => false,
            Some("true") => true,
            Some(_) => {
                problems.push("S3_FORCE_PATH_STYLE must be true or false".to_owned());
                false
            }
        };
        let ensure_buckets = match lookup("S3_ENSURE_BUCKETS").as_deref() {
            None | Some("false") => false,
            Some("true") => true,
            Some(_) => {
                problems.push("S3_ENSURE_BUCKETS must be true or false".to_owned());
                false
            }
        };
        Some(Self {
            private: weldsuite_adapters_oss::S3Options {
                endpoint,
                region: lookup("S3_REGION").unwrap_or_else(|| "us-east-1".to_owned()),
                bucket,
                access_key_id,
                secret_access_key,
                path_style,
            },
            public_bucket: lookup("S3_BUCKET_PUBLIC"),
            ensure_buckets,
        })
    }

    /// The legacy public bucket's settings, if there is one.
    pub(crate) fn public(&self) -> Option<weldsuite_adapters_oss::S3Options> {
        self.public_bucket
            .as_ref()
            .map(|bucket| weldsuite_adapters_oss::S3Options {
                bucket: bucket.clone(),
                ..self.private.clone()
            })
    }
}

impl fmt::Debug for InfraConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InfraConfig")
            .field("valkey", &self.valkey_url.as_ref().map(|_| "<set>"))
            .field("nats", &self.nats_url.as_ref().map(|_| "<set>"))
            .field("nats_stream", &self.nats_stream)
            .field("flags", &self.flags)
            .field("files", &self.files)
            .field("panel", &self.panel)
            .field("jobs", &self.jobs)
            .field("smtp", &self.smtp_url.as_ref().map(|_| "<set>"))
            .field("system_email_from", &self.system_email_from)
            .field("identity", &self.identity)
            .field("weldid", &self.weldid)
            .field("tenant_shards", &self.tenant_shards)
            .field("aad_writes", &self.aad_writes)
            .finish_non_exhaustive()
    }
}

impl InfraConfig {
    fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
        refresh_seconds: u64,
    ) -> Self {
        let flags = match lookup("FEATURE_FLAGS").as_deref() {
            None | Some("defaults") => FlagSourceKind::Defaults,
            Some("master-db") => FlagSourceKind::MasterDb,
            Some(_) => {
                problems.push("FEATURE_FLAGS must be defaults or master-db".to_owned());
                FlagSourceKind::Defaults
            }
        };
        let nats_user = match (lookup("NATS_USER"), lookup("NATS_PASSWORD")) {
            (Some(user), Some(password)) => Some((user, password)),
            (None, None) => None,
            _ => {
                problems.push("NATS_USER and NATS_PASSWORD go together".to_owned());
                None
            }
        };
        let (identity, weldid, oidc_identity) = identity_providers(lookup, problems);
        Self {
            valkey_url: lookup("VALKEY_URL"),
            valkey_cache_prefix: lookup("VALKEY_CACHE_PREFIX")
                .unwrap_or_else(|| "cache:".to_owned()),
            valkey_realtime_prefix: lookup("VALKEY_REALTIME_PREFIX")
                .unwrap_or_else(|| "realtime:".to_owned()),
            nats_url: lookup("NATS_URL"),
            nats_user,
            nats_token: lookup("NATS_TOKEN"),
            nats_stream: lookup("NATS_ENTITY_EVENTS_STREAM")
                .unwrap_or_else(|| weldsuite_adapters_oss::DEFAULT_ENTITY_EVENTS_STREAM.to_owned()),
            nats_subject_prefix: lookup("NATS_ENTITY_EVENTS_SUBJECT")
                .unwrap_or_else(|| weldsuite_events::DEFAULT_SUBJECT_PREFIX.to_owned()),
            nats_panel_stream: lookup("NATS_PANEL_EVENTS_STREAM")
                .unwrap_or_else(|| weldsuite_adapters_oss::DEFAULT_PANEL_EVENTS_STREAM.to_owned()),
            nats_panel_subject: lookup("NATS_PANEL_EVENTS_SUBJECT")
                .unwrap_or_else(|| weldsuite_adapters_oss::DEFAULT_PANEL_EVENTS_SUBJECT.to_owned()),
            nats_panel_max_age_days: lookup("NATS_PANEL_EVENTS_MAX_AGE_DAYS")
                .and_then(|days| days.parse().ok())
                .unwrap_or(0),
            nats_panel_state_stream: lookup("NATS_PANEL_STATE_STREAM")
                .unwrap_or_else(|| weldsuite_adapters_oss::DEFAULT_PANEL_STATE_STREAM.to_owned()),
            panel: crate::panel_store::PanelStoreConfig::from_lookup(lookup, problems),
            nats_ensure_streams: lookup("NATS_ENSURE_STREAMS").as_deref() == Some("true"),
            flags,
            flags_refresh: Duration::from_secs(refresh_seconds),
            test_fixtures_token: lookup("TEST_FIXTURES_TOKEN"),
            files: FilesConfig::from_lookup(lookup, problems),
            jobs: JobsConfig::from_lookup(lookup, problems),
            smtp_url: lookup("SMTP_URL").filter(|url| !url.trim().is_empty()),
            system_email_from: lookup("SYSTEM_EMAIL_FROM").filter(|from| !from.trim().is_empty()),
            identity,
            weldid,
            oidc_identity,
            tenant_shards: lookup("TENANT_SHARDS")
                .filter(|shards| !shards.trim().is_empty())
                .and_then(|shards| {
                    weldsuite_adapters_oss::CnpgShard::parse_list(&shards)
                        .map_err(|error| problems.push(format!("TENANT_SHARDS: {error}")))
                        .ok()
                }),
            tenant_region: lookup("TENANT_REGION").filter(|region| !region.trim().is_empty()),
            aad_writes: lookup("FIELD_ENCRYPTION_AAD_WRITES").as_deref() == Some("true"),
        }
    }
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("listen", &self.listen)
            .field("metrics_addr", &self.metrics_addr)
            .field("environment", &self.environment)
            .field("edition", &self.edition)
            .field("master_max_connections", &self.master_max_connections)
            .field("keyring", &self.keyring)
            .field("auth", &self.auth)
            .field("permissions_app_enforce", &self.permissions_app_enforce)
            .field("workspaces", &self.workspaces)
            .field("log_format", &self.log_format)
            .field("shutdown_delay", &self.shutdown_delay)
            .field("spa_dir", &self.spa_dir)
            .field("infra", &self.infra)
            .field("realtime", &self.realtime)
            .field("ai", &self.ai)
            .finish_non_exhaustive()
    }
}

/// Every problem found, so one failed start lists them all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ConfigError(pub(crate) Vec<String>);

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid configuration: {}", self.0.join("; "))
    }
}

impl std::error::Error for ConfigError {}

impl Config {
    pub(crate) fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(env_value)
    }

    /// `lookup` reads a variable; injectable for tests.
    #[allow(
        clippy::too_many_lines,
        reason = "one variable after the other, as ConsumeConfig::from_lookup"
    )]
    pub(crate) fn from_lookup(
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<Self, ConfigError> {
        let mut problems = Vec::new();
        let number = |problems: &mut Vec<String>, name: &str, default: u64| -> u64 {
            match lookup(name) {
                None => default,
                Some(raw) => raw.parse().unwrap_or_else(|_| {
                    problems.push(format!("{name} must be a whole number"));
                    default
                }),
            }
        };

        let port = number(&mut problems, "PORT", 8080);
        let master_max_connections = number(&mut problems, "DATABASE_MASTER_MAX_CONNECTIONS", 10);
        let tenant_max_connections = number(&mut problems, "TENANT_POOL_MAX_CONNECTIONS", 1);
        let max_tenant_pools = number(&mut problems, "TENANT_POOLS_MAX", 2000);
        let cache_ttl = number(&mut problems, "WORKSPACE_CACHE_TTL_SECONDS", 300);
        let shutdown_delay = number(&mut problems, "SHUTDOWN_DELAY_SECONDS", 5);
        let flags_refresh = number(&mut problems, "FEATURE_FLAGS_REFRESH_SECONDS", 30);
        let trusted_proxies = number(&mut problems, "TRUSTED_PROXIES", 1);
        if trusted_proxies == 0 {
            problems.push("TRUSTED_PROXIES must be at least 1".to_owned());
        }
        let mut infra = InfraConfig::from_lookup(&lookup, &mut problems, flags_refresh);
        let realtime = weldsuite_realtime::GatewayConfig::from_lookup(&lookup, &mut problems);
        let metrics_addr = crate::monitoring::listen_addr(
            lookup(crate::monitoring::METRICS_ADDR).as_deref(),
            &mut problems,
        );

        let host: IpAddr = match lookup("HOST") {
            None => IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            Some(raw) => raw.parse().unwrap_or_else(|_| {
                problems.push("HOST must be an IP address".to_owned());
                IpAddr::V4(Ipv4Addr::UNSPECIFIED)
            }),
        };
        let port = u16::try_from(port).unwrap_or_else(|_| {
            problems.push("PORT must be at most 65535".to_owned());
            8080
        });

        let master_database_url = lookup("DATABASE_URL_MASTER").unwrap_or_else(|| {
            problems.push("DATABASE_URL_MASTER is required".to_owned());
            String::new()
        });

        let keyring = Keyring {
            v1: lookup("DATABASE_ENCRYPTION_KEY"),
            v2: lookup("DATABASE_ENCRYPTION_KEY_V2"),
        };

        let auth = AuthConfig::from_lookup(&lookup, &mut problems);
        auth.check_sign_in_screens(&infra, &mut problems);
        auth.check_weldid(&infra, &mut problems);
        if let Some(identity) = &mut infra.identity {
            // The platform's own sign-in screens take invitations too.
            identity.accept_on_platform = auth.platform_sign_in;
        }
        let ai = weldsuite_ai::AiConfig::from_lookup(&lookup, &mut problems);
        let mut edition = crate::edition::EditionConfig::from_lookup(&lookup, &mut problems);
        edition.call_voice_agent &= ai.speaks();
        edition.ai = ai.describe();
        let sandbox = weldsuite_sandbox::SandboxConfig::from_lookup(&lookup, &mut problems);
        edition.sandbox = sandbox.is_some();
        let merge_security =
            crate::merge_security::MergeSecurityConfig::from_lookup(&lookup, &mut problems);
        // Only WeldID manages SSO connections on Kubernetes (ADR SEC-019).
        edition.sso_connections = infra.weldid.is_some();

        let log_format = match lookup("LOG_FORMAT").as_deref() {
            None | Some("json") => LogFormat::Json,
            Some("text") => LogFormat::Text,
            Some(_) => {
                problems.push("LOG_FORMAT must be json or text".to_owned());
                LogFormat::Json
            }
        };

        let helpdesk_widget_dir = lookup("HELPDESK_WIDGET_DIR").map(PathBuf::from);
        let helpdesk_widget_hosts: Vec<String> = lookup("HELPDESK_WIDGET_HOSTS")
            .map(|hosts| {
                hosts
                    .split(',')
                    .map(crate::spa::host_name)
                    .filter(|host| !host.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        for host in &helpdesk_widget_hosts {
            if host.contains(['/', ':', ' ']) {
                problems.push(format!(
                    "HELPDESK_WIDGET_HOSTS: {host} is not a host name (no scheme, port or path)"
                ));
            }
        }
        if !helpdesk_widget_hosts.is_empty() && helpdesk_widget_dir.is_none() {
            problems.push(
                "HELPDESK_WIDGET_HOSTS needs HELPDESK_WIDGET_DIR, the widget's build".to_owned(),
            );
        }
        let cors_extra_origins = cors_extra_origins(&lookup, &mut problems);

        if !problems.is_empty() {
            return Err(ConfigError(problems));
        }

        Ok(Self {
            listen: SocketAddr::new(host, port),
            metrics_addr,
            environment: lookup("ENVIRONMENT").unwrap_or_else(|| "development".to_owned()),
            edition,
            master_database_url,
            master_max_connections: saturate(master_max_connections),
            keyring,
            auth,
            permissions_app_enforce: lookup("PERMISSIONS_APP_ENFORCE").as_deref() == Some("true"),
            workspaces: WorkspaceConfig {
                cache_ttl: Duration::from_secs(cache_ttl),
                tenant_max_connections: saturate(tenant_max_connections),
                max_tenant_pools: usize::try_from(max_tenant_pools).unwrap_or(usize::MAX),
                ..WorkspaceConfig::default()
            },
            log_format,
            shutdown_delay: Duration::from_secs(shutdown_delay),
            spa_dir: lookup("SPA_DIR").map(PathBuf::from),
            helpdesk_widget_dir,
            helpdesk_widget_hosts,
            infra,
            sign_session_secret: lookup("SIGN_SESSION_SECRET").filter(|s| !s.is_empty()),
            sign_portal_url: lookup("SIGN_PORTAL_URL").filter(|s| !s.is_empty()),
            public_app_url: lookup("PUBLIC_APP_URL").filter(|s| !s.trim().is_empty()),
            cors_extra_origins,
            global_defaults: global_defaults(&lookup),
            project_portal_url: lookup("PROJECT_PORTAL_URL").filter(|s| !s.is_empty()),
            sign_portal_secret: lookup("SIGN_PORTAL_SECRET").filter(|s| !s.is_empty()),
            collab_rooms_urls: lookup("COLLAB_ROOMS_URLS")
                .map(|urls| {
                    urls.split(',')
                        .map(str::trim)
                        .filter(|url| !url.is_empty())
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default(),
            collab_rooms_secret: lookup("COLLAB_ROOMS_SECRET").filter(|s| !s.is_empty()),
            mail_inbound_secret: lookup("MAIL_INBOUND_SECRET").filter(|s| !s.is_empty()),
            files_public_url: lookup("S3_PUBLIC_URL").filter(|s| !s.is_empty()),
            files_public_via_server: lookup("S3_PUBLIC_VIA_SERVER").as_deref() == Some("true"),
            storage_signing_key: lookup("STORAGE_SIGNING_KEY").filter(|s| !s.is_empty()),
            platform_url: lookup("PLATFORM_URL").filter(|s| !s.trim().is_empty()),
            realtime,
            trusted_proxies: usize::try_from(trusted_proxies.max(1)).unwrap_or(usize::MAX),
            ai,
            sandbox,
            merge_security,
        })
    }
}

/// A variable as `serve` and `consume` read it: empty counts as unset,
/// except `METRICS_ADDR`, where empty turns the metrics listener off.
pub(crate) fn env_value(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.is_empty() || name == crate::monitoring::METRICS_ADDR)
}

/// `Config::cors_extra_origins`. An entry of `CORS_ALLOWED_ORIGINS` that is
/// not an exact http(s) origin is a problem: a path or a wildcard would
/// never match, or match more than the operator meant.
fn cors_extra_origins(
    lookup: &impl Fn(&str) -> Option<String>,
    problems: &mut Vec<String>,
) -> Vec<String> {
    let mut origins: Vec<String> = Vec::new();
    let mut add = |origin: String| {
        if !origins.contains(&origin) {
            origins.push(origin);
        }
    };
    for raw in lookup("CORS_ALLOWED_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|raw| !raw.is_empty())
    {
        match http_origin(raw).filter(|origin| origin == raw.trim_end_matches('/')) {
            Some(origin) if !raw.contains('*') => add(origin),
            _ => problems.push(format!(
                "CORS_ALLOWED_ORIGINS: {raw} is not an exact origin such as \
                 https://intranet.example.com (scheme and host, no path or wildcard)"
            )),
        }
    }
    for name in ["PUBLIC_URL", "PUBLIC_APP_URL", "PRESENT_PORTAL_PUBLIC_URL"] {
        if let Some(origin) = lookup(name).as_deref().and_then(http_origin) {
            add(origin);
        }
    }
    origins
}

/// `url`'s origin when it is an http(s) URL.
fn http_origin(url: &str) -> Option<String> {
    let url = url::Url::parse(url.trim()).ok()?;
    matches!(url.scheme(), "https" | "http").then(|| url.origin().ascii_serialization())
}

fn saturate(value: u64) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

/// The URL settings that name the install's own host: the platform, `/api`,
/// `/v1`, the integration webhooks and the WeldPanel collector are all served
/// there. The chart sets each to `config.publicUrl` (`PUBLIC_URL`) unless
/// `extraEnv` names it (`weldsuite.publicUrlEnv` in `_helpers.tpl`); unset,
/// the modules fall back to the hosted EU install's `*.weldsuite.eu` hosts,
/// and to Global's `*.weldsuite.org` aliases for the OAuth redirects and
/// webhooks registered with a provider there.
pub(crate) const PUBLIC_URL_SETTINGS: &[&str] = &[
    "PUBLIC_APP_URL",
    "APP_URL",
    "PLATFORM_URL",
    "APP_API_PUBLIC_URL",
    "PUBLIC_API_URL",
    "CONNECT_API_URL",
    "CONNECTOR_WEBHOOK_BASE_URL",
    "WEBHOOK_BASE_URL",
    "PANEL_COLLECTOR_URL",
];

/// The settings still on a default that assumes the Global edition, one
/// sentence each with the setting that fixes it. Not problems: the server
/// starts (the kind test runs on Global's defaults on purpose), but an
/// EU or self-hosted install should have none.
pub(crate) fn global_defaults(lookup: &impl Fn(&str) -> Option<String>) -> Vec<String> {
    let set = |name: &str| lookup(name).is_some_and(|value| !value.trim().is_empty());
    let mut out = Vec::new();
    let unset: Vec<&str> = PUBLIC_URL_SETTINGS
        .iter()
        .copied()
        .filter(|name| !set(name))
        .collect();
    if !set("PUBLIC_URL") && unset.len() == PUBLIC_URL_SETTINGS.len() {
        out.push(
            "PUBLIC_URL is not set: links in mail name the hosted EU install's *.weldsuite.eu \
             hosts, OAuth redirects and webhook registrations Global's *.weldsuite.org aliases \
             (chart config.publicUrl)"
                .to_owned(),
        );
    } else if !unset.is_empty() {
        out.push(format!(
            "{} not set: those links name the hosted EU install's hosts (*.weldsuite.eu, or \
             Global's *.weldsuite.org aliases for OAuth redirects and webhooks; the chart sets \
             them from config.publicUrl)",
            match unset.as_slice() {
                [one] => format!("{one} is"),
                many => format!("{} are", many.join(", ")),
            }
        ));
    }
    if set("S3_ENDPOINT") && !set("S3_PUBLIC_URL") {
        out.push(
            "S3_PUBLIC_URL is not set: public object links (avatars, logos, published documents) \
             name Global's test bucket host (chart config.files.publicUrl)"
                .to_owned(),
        );
    }
    if set("SMTP_URL") && !set("SYSTEM_EMAIL_FROM") {
        out.push(
            "SYSTEM_EMAIL_FROM is not set: system mail is sent from \
             notifications@mail.weldsuite.eu, which a relay may refuse and receivers may treat \
             as spoofed (chart config.mail.from)"
                .to_owned(),
        );
    }
    for (name, links, host, value) in [
        (
            "SIGN_PORTAL_URL",
            "WeldSign's signing links",
            "sign.weldsuite.eu",
            "config.sign.portalUrl",
        ),
        (
            "FORMS_PORTAL_URL",
            "WeldForms' form and invitation links",
            "forms.weldsuite.eu",
            "config.forms.portalUrl",
        ),
    ] {
        if !set(name) {
            out.push(format!(
                "{name} is not set: {links} open the hosted EU install's {host} (chart {value}, \
                 or the portal's own ingress)"
            ));
        }
    }
    if !weldsuite_video_rooms::configured(lookup) {
        out.push(
            "no video service is configured (LiveKit's URL and key pair): WeldMeet is hidden \
             (chart config.video)"
                .to_owned(),
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn config(vars: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let vars: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        Config::from_lookup(|name| vars.get(name).cloned())
    }

    #[test]
    fn defaults_and_required_values() {
        let config = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ])
        .expect("valid");
        assert_eq!(config.listen.to_string(), "0.0.0.0:8080");
        assert_eq!(config.log_format, LogFormat::Json);
        assert!(!config.permissions_app_enforce);
        assert_eq!(config.trusted_proxies, 1);
        assert_eq!(config.auth.settings.issuer, "https://idp.example");
        assert_eq!(config.auth.settings.audiences, ["weldsuite"]);
        assert!(!format!("{config:?}").contains("postgres://master"));
    }

    #[test]
    fn metrics_listen_apart_from_the_api_unless_off() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ];
        let with = |value: Option<&'static str>| {
            let mut vars = base.to_vec();
            vars.extend(value.map(|value| ("METRICS_ADDR", value)));
            config(&vars)
        };
        let metrics = with(None).expect("valid").metrics_addr;
        assert_eq!(
            metrics.map(|addr| addr.to_string()).as_deref(),
            Some("0.0.0.0:9464")
        );
        assert_ne!(metrics, Some(with(None).expect("valid").listen));
        for off in ["off", ""] {
            assert_eq!(
                with(Some(off)).expect("valid").metrics_addr,
                None,
                "{off:?}"
            );
        }
        let error = with(Some("everywhere")).expect_err("invalid");
        assert!(error.to_string().contains("METRICS_ADDR"), "{error}");
    }

    #[test]
    fn lists_every_problem() {
        // PORT, DATABASE_URL_MASTER, OIDC_ISSUER, OIDC_AUDIENCE and LOG_FORMAT.
        let error = config(&[("PORT", "eighty"), ("LOG_FORMAT", "xml")]).expect_err("invalid");
        assert_eq!(error.0.len(), 5, "{error}");
    }

    #[test]
    fn the_helpdesk_widget_is_served_on_the_hosts_named_for_it() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ];
        let without = config(&base).expect("valid");
        assert_eq!(without.helpdesk_widget_hosts, Vec::<String>::new());
        assert_eq!(without.helpdesk_widget_dir, None);

        let mut vars = base.to_vec();
        vars.extend([
            ("HELPDESK_WIDGET_DIR", "/srv/helpdesk-widget"),
            (
                "HELPDESK_WIDGET_HOSTS",
                " Widget.Example.org., ,widget.example.net",
            ),
        ]);
        let with = config(&vars).expect("valid");
        assert_eq!(
            with.helpdesk_widget_dir.as_deref(),
            Some(std::path::Path::new("/srv/helpdesk-widget"))
        );
        assert_eq!(
            with.helpdesk_widget_hosts,
            ["widget.example.org", "widget.example.net"]
        );

        // Hosts without a build, and URLs in place of host names.
        let mut vars = base.to_vec();
        vars.push((
            "HELPDESK_WIDGET_HOSTS",
            "https://widget.example.org,widget.example.org:443",
        ));
        let error = config(&vars).expect_err("invalid");
        assert_eq!(error.0.len(), 3, "{error}");
        assert!(
            error
                .0
                .iter()
                .any(|p| p.contains("needs HELPDESK_WIDGET_DIR"))
        );
        assert!(
            error
                .0
                .iter()
                .any(|p| p.contains("https://widget.example.org is not a host name"))
        );
    }

    #[test]
    fn mail_is_optional_and_its_url_stays_out_of_logs() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ];
        assert!(config(&base).expect("valid").infra.smtp_url.is_none());
        let mut vars = base.to_vec();
        vars.extend([
            ("SMTP_URL", "smtp://user:hunter2@relay:587?tls=required"),
            ("SYSTEM_EMAIL_FROM", "mail@eu.example"),
        ]);
        let config = config(&vars).expect("valid");
        assert_eq!(
            config.infra.system_email_from.as_deref(),
            Some("mail@eu.example")
        );
        assert!(!format!("{config:?}").contains("hunter2"));
    }

    #[test]
    fn object_storage_is_optional_but_complete() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ];
        assert!(config(&base).expect("valid").infra.files.is_none());

        let mut vars = base.to_vec();
        vars.extend([
            ("S3_ENDPOINT", "http://s3:9000"),
            ("S3_BUCKET_PRIVATE", "weldsuite-private"),
            ("S3_BUCKET_PUBLIC", "weldsuite-public"),
            ("S3_ACCESS_KEY_ID", "key"),
            ("S3_SECRET_ACCESS_KEY", "very-secret"),
            ("S3_FORCE_PATH_STYLE", "true"),
        ]);
        let config = config(&vars).expect("valid");
        let files = config.infra.files.as_ref().expect("files");
        assert!(files.private.path_style);
        assert_eq!(files.private.region, "us-east-1");
        assert_eq!(
            files.public().map(|p| p.bucket).as_deref(),
            Some("weldsuite-public")
        );
        assert!(!format!("{config:?}").contains("very-secret"));

        let mut incomplete = base.to_vec();
        incomplete.extend([
            ("S3_ENDPOINT", "http://s3:9000"),
            ("S3_FORCE_PATH_STYLE", "yes"),
        ]);
        let error = super::Config::from_lookup(|name| {
            incomplete
                .iter()
                .find(|(k, _)| *k == name)
                .map(|(_, v)| (*v).to_owned())
        })
        .expect_err("incomplete");
        assert_eq!(error.0.len(), 4, "{error}");
    }

    #[test]
    fn a_server_without_oidc_settings_does_not_start() {
        let error = config(&[("DATABASE_URL_MASTER", "postgres://master")])
            .expect_err("no sign-in settings");
        assert_eq!(error.0.len(), 2, "{error}");
        assert!(error.0.iter().all(|problem| problem.contains("OIDC_")));

        // Clerk sign-in is gone: its key is no way to start, and naming it
        // says so.
        let error = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "clerk"),
            ("CLERK_JWT_KEY", "-----BEGIN PUBLIC KEY-----"),
        ])
        .expect_err("clerk is gone");
        assert!(
            error.0[0].contains("AUTH_PROVIDER=clerk is no longer supported"),
            "{error}"
        );
    }

    #[test]
    fn oidc_needs_an_issuer_and_audience() {
        let oidc = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "oidc"),
            ("OIDC_ISSUER", "https://auth.eu.example"),
            ("OIDC_AUDIENCE", "300000000000000100, 300000000000000200"),
            ("OIDC_WEB_CLIENT_ID", "300000000000000300"),
            ("OIDC_MOBILE_CLIENT_ID", "300000000000000400"),
            ("OIDC_DESKTOP_CLIENT_ID", "300000000000000500"),
            ("OIDC_EXTENSION_CLIENT_ID", "300000000000000600"),
        ])
        .expect("valid");
        let AuthConfig {
            settings,
            web_client_id,
            mobile_client_id,
            desktop_client_id,
            extension_client_id,
            platform_sign_in,
            scopes,
        } = &oidc.auth;
        assert_eq!(
            scopes,
            &crate::public_auth::ScopeSettings::default(),
            "the mode's scopes by default"
        );
        assert!(!platform_sign_in, "the provider's own pages by default");
        assert_eq!(settings.issuer, "https://auth.eu.example");
        assert_eq!(
            settings.audiences,
            ["300000000000000100", "300000000000000200"]
        );
        assert_eq!(settings.org_claim, weldsuite_auth::ZITADEL_ORG_CLAIM);
        assert_eq!(settings.jwks_url, None);
        assert_eq!(web_client_id.as_deref(), Some("300000000000000300"));
        assert_eq!(mobile_client_id.as_deref(), Some("300000000000000400"));
        assert_eq!(desktop_client_id.as_deref(), Some("300000000000000500"));
        assert_eq!(extension_client_id.as_deref(), Some("300000000000000600"));

        let error = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "oidc"),
        ])
        .expect_err("incomplete");
        assert_eq!(error.0.len(), 2, "{error}");
        assert!(error.0.iter().all(|problem| problem.contains("OIDC_")));

        let error = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "saml"),
        ])
        .expect_err("unknown provider");
        assert!(error.0[0].contains("AUTH_PROVIDER"));

        let claim = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "oidc"),
            ("OIDC_ISSUER", "https://auth.eu.example"),
            ("OIDC_AUDIENCE", "p"),
            ("OIDC_ORG_CLAIM", "urn:zitadel:iam:org:project:roles"),
            ("OIDC_JWKS_URL", "http://zitadel:8080/oauth/v2/keys"),
        ])
        .expect("valid");
        assert_eq!(
            claim.auth.settings.org_claim,
            "urn:zitadel:iam:org:project:roles"
        );
        assert!(claim.auth.settings.jwks_url.is_some());
    }

    #[test]
    fn the_platforms_own_sign_in_screens_need_the_providers_login_api() {
        let oidc = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "oidc"),
            ("OIDC_ISSUER", "https://auth.eu.example"),
            ("OIDC_AUDIENCE", "300000000000000100"),
            ("OIDC_SIGN_IN", "platform"),
        ];
        let error = config(&oidc).expect_err("no login API");
        assert!(error.0[0].contains("OIDC_SIGN_IN=platform"), "{error}");

        let mut vars = oidc.to_vec();
        vars.extend([
            ("ZITADEL_API_URL", "http://zitadel:8080"),
            ("ZITADEL_SERVICE_TOKEN", "service"),
            ("ZITADEL_PROJECT_ID", "300000000000000100"),
            ("ZITADEL_LOGIN_TOKEN", "login"),
            ("PLATFORM_URL", "https://app.eu.example"),
        ]);
        let config_with = config(&vars).expect("valid");
        assert!(config_with.auth.platform_sign_in);
        let identity = config_with.infra.identity.expect("identity");
        assert_eq!(identity.login_token.as_deref(), Some("login"));
        assert!(
            identity.accept_on_platform,
            "invitations accepted there too"
        );
        assert_eq!(
            config_with.platform_url.as_deref(),
            Some("https://app.eu.example")
        );

        let mut vars = oidc.to_vec();
        vars[4] = ("OIDC_SIGN_IN", "embedded");
        let error = config(&vars).expect_err("unknown value");
        assert!(error.0[0].contains("OIDC_SIGN_IN must be"), "{error}");
    }

    const WELDID: [(&str, &str); 8] = [
        ("DATABASE_URL_MASTER", "postgres://master"),
        ("AUTH_PROVIDER", "oidc"),
        ("OIDC_ISSUER", "https://auth.eu.example"),
        ("OIDC_AUDIENCE", "weldsuite-api"),
        ("IDENTITY_PROVIDER", "weldid"),
        ("WELDID_ADMIN_URL", "http://weldid.weldid.svc:8080"),
        ("WELDID_CLIENT_ID", "weldsuite-backend"),
        (
            "WELDID_CLIENT_KEY",
            // Split, so secret scanners don't read the fake PEM as a key.
            concat!(
                "-----BEGIN ",
                "PRIVATE KEY-----\\nnot-a-key\\n-----END ",
                "PRIVATE KEY-----"
            ),
        ),
    ];

    #[test]
    fn weldid_is_membership_mode_with_its_own_screens() {
        let mut vars = WELDID.to_vec();
        // Left over from Zitadel: ignored, never both.
        vars.extend([
            ("ZITADEL_API_URL", "http://zitadel:8080"),
            ("ZITADEL_SERVICE_TOKEN", "service"),
            ("ZITADEL_PROJECT_ID", "300000000000000100"),
        ]);
        let parsed = config(&vars).expect("valid");
        let weldid = parsed.infra.weldid.as_ref().expect("weldid");
        assert_eq!(weldid.issuer, "https://auth.eu.example");
        assert_eq!(weldid.admin_url, "http://weldid.weldid.svc:8080");
        assert_eq!(weldid.client_id, "weldsuite-backend");
        assert!(parsed.infra.identity.is_none());
        assert!(parsed.auth.workspace_from_header(), "header by default");
        assert!(
            parsed.edition.sso_connections,
            "WeldID manages SSO connections"
        );
        assert!(!format!("{parsed:?}").contains("not-a-key"));

        let with = |extra: (&'static str, &'static str)| {
            let mut vars = WELDID.to_vec();
            vars.push(extra);
            config(&vars)
        };
        let error = with(("OIDC_SIGN_IN", "platform")).expect_err("Zitadel's screens");
        assert!(
            error.0.iter().any(|p| p.contains("OIDC_SIGN_IN=provider")),
            "{error}"
        );
        assert_eq!(error.0.len(), 1, "{error}");
        let error = with(("OIDC_WORKSPACE_SOURCE", "claim")).expect_err("no claim");
        assert!(
            error.0[0].contains("OIDC_WORKSPACE_SOURCE=header"),
            "{error}"
        );
        assert!(
            with(("OIDC_WORKSPACE_SOURCE", "header"))
                .expect("valid")
                .auth
                .workspace_from_header()
        );

        let incomplete: Vec<_> = WELDID
            .iter()
            .copied()
            .filter(|(name, _)| *name != "WELDID_CLIENT_KEY")
            .collect();
        let error = config(&incomplete).expect_err("no key");
        assert_eq!(
            error.0,
            ["WELDID_CLIENT_KEY is required with IDENTITY_PROVIDER=weldid"]
        );
    }

    #[test]
    fn a_customers_own_provider_is_membership_mode_with_its_own_screens() {
        let vars = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://keycloak.example/realms/acme"),
            ("OIDC_AUDIENCE", "weldsuite"),
            ("IDENTITY_PROVIDER", "oidc"),
        ];
        let parsed = config(&vars).expect("valid");
        let oidc = parsed.infra.oidc_identity.as_ref().expect("oidc");
        assert_eq!(oidc.email_verified_claim, "email_verified");
        assert!(parsed.infra.identity.is_none() && parsed.infra.weldid.is_none());
        assert!(parsed.auth.workspace_from_header(), "header by default");
        assert!(
            !parsed.edition.sso_connections,
            "only WeldID manages SSO connections"
        );

        let with = |extra: &[(&'static str, &'static str)]| {
            let mut all = vars.to_vec();
            all.extend_from_slice(extra);
            config(&all)
        };
        // Microsoft Entra ID says so in an optional claim of its own.
        let entra = with(&[("OIDC_EMAIL_VERIFIED_CLAIM", "xms_edov")]).expect("valid");
        assert_eq!(
            entra
                .infra
                .oidc_identity
                .expect("oidc")
                .email_verified_claim,
            "xms_edov"
        );
        let error = with(&[("OIDC_SIGN_IN", "platform")]).expect_err("Zitadel's screens");
        assert_eq!(
            error.0,
            [
                "IDENTITY_PROVIDER=oidc needs OIDC_SIGN_IN=provider: the provider shows its own sign-in screens, and /api/sign-in is Zitadel's"
            ]
        );
        let error = with(&[("OIDC_WORKSPACE_SOURCE", "claim")]).expect_err("no claim");
        assert!(
            error.0[0].starts_with("IDENTITY_PROVIDER=oidc needs OIDC_WORKSPACE_SOURCE=header"),
            "{error}"
        );
        let error = with(&[("WELDID_ADMIN_URL", "http://weldid:8080")]).expect_err("not WeldID");
        assert_eq!(
            error.0,
            ["WELDID_ADMIN_URL is set but IDENTITY_PROVIDER is not weldid"]
        );
    }

    #[test]
    fn the_identity_provider_and_workspace_source_are_checked() {
        let oidc = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("AUTH_PROVIDER", "oidc"),
            ("OIDC_ISSUER", "https://auth.example"),
            ("OIDC_AUDIENCE", "api"),
        ];
        let with = |extra: &[(&'static str, &'static str)]| {
            let mut vars = oidc.to_vec();
            vars.extend_from_slice(extra);
            config(&vars)
        };
        // Today's install: claim mode, Zitadel when its settings are there.
        let plain = with(&[]).expect("valid");
        assert!(!plain.auth.workspace_from_header());
        assert!(plain.infra.identity.is_none() && plain.infra.weldid.is_none());
        // A customer's own provider in membership mode.
        let byo = with(&[("OIDC_WORKSPACE_SOURCE", "header")]).expect("valid");
        assert!(byo.auth.workspace_from_header());
        assert!(byo.infra.weldid.is_none());

        for (extra, problem) in [
            (
                &[("OIDC_WORKSPACE_SOURCE", "token")][..],
                "OIDC_WORKSPACE_SOURCE must be claim or header",
            ),
            (
                &[("IDENTITY_PROVIDER", "keycloak")][..],
                "IDENTITY_PROVIDER must be zitadel, weldid or oidc",
            ),
            (
                &[("IDENTITY_PROVIDER", "zitadel")][..],
                "IDENTITY_PROVIDER=zitadel needs ZITADEL_API_URL",
            ),
            (
                &[("WELDID_ADMIN_URL", "http://weldid:8080")][..],
                "WELDID_ADMIN_URL is set but IDENTITY_PROVIDER is not weldid",
            ),
        ] {
            let error = with(extra).expect_err(problem);
            assert!(error.0.iter().any(|p| p.starts_with(problem)), "{error}");
        }
        let zitadel = with(&[
            ("IDENTITY_PROVIDER", "zitadel"),
            ("ZITADEL_API_URL", "http://zitadel:8080"),
            ("ZITADEL_SERVICE_TOKEN", "service"),
            ("ZITADEL_PROJECT_ID", "300000000000000100"),
        ])
        .expect("valid");
        assert!(zitadel.infra.identity.is_some() && zitadel.infra.weldid.is_none());
    }

    #[test]
    fn jobs_run_in_process_unless_restate_is_set() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
        ];
        let jobs = config(&base).expect("valid").infra.jobs;
        assert_eq!(jobs.restate_ingress_url, None);
        assert_eq!(jobs.port, 9080);

        let mut vars = base.to_vec();
        vars.extend([
            ("RESTATE_INGRESS_URL", "http://restate:8080"),
            ("RESTATE_ADMIN_URL", "http://restate:9070"),
            ("RESTATE_DEPLOYMENT_URI", "http://weldsuite-jobs:9080"),
            ("JOBS_PORT", "9180"),
        ]);
        let jobs = config(&vars).expect("valid").infra.jobs;
        assert_eq!(
            jobs.restate_admin_url.as_deref(),
            Some("http://restate:9070")
        );
        assert_eq!(jobs.port, 9180);

        let mut vars = base.to_vec();
        vars.push(("RESTATE_ADMIN_URL", "http://restate:9070"));
        let error = config(&vars).expect_err("invalid");
        assert!(error.0.iter().any(|p| p.contains("RESTATE_DEPLOYMENT_URI")));
        assert!(error.0.iter().any(|p| p.contains("RESTATE_INGRESS_URL")));
    }

    fn defaults(vars: &[(&str, &str)]) -> Vec<String> {
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        global_defaults(&lookup)
    }

    #[test]
    fn names_every_global_default_still_in_use() {
        let all = defaults(&[
            ("S3_ENDPOINT", "http://s3:9000"),
            ("SMTP_URL", "smtp://relay:25"),
        ]);
        for start in [
            "PUBLIC_URL is not set",
            "S3_PUBLIC_URL is not set",
            "SYSTEM_EMAIL_FROM is not set",
            "SIGN_PORTAL_URL is not set",
            "FORMS_PORTAL_URL is not set",
            "no video service",
        ] {
            assert!(
                all.iter().any(|line| line.starts_with(start)),
                "{start}: {all:?}"
            );
        }
        // Without S3 or SMTP there is nothing to say about them: only the
        // public URL, the two portals and the video service are left.
        assert_eq!(defaults(&[]).len(), 4);
    }

    #[test]
    fn a_configured_install_has_no_global_defaults() {
        let mut vars = vec![
            ("AUTH_PROVIDER", "oidc"),
            ("PUBLIC_URL", "https://weldsuite.example.com"),
            ("S3_ENDPOINT", "http://s3:9000"),
            ("S3_PUBLIC_URL", "https://files.weldsuite.example.com"),
            ("SMTP_URL", "smtp://relay:25"),
            ("SYSTEM_EMAIL_FROM", "WeldSuite <noreply@example.com>"),
            ("SIGN_PORTAL_URL", "https://sign.weldsuite.example.com"),
            ("FORMS_PORTAL_URL", "https://forms.weldsuite.example.com"),
            ("LIVEKIT_URL", "wss://lk.example.com"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
        ];
        vars.extend(
            PUBLIC_URL_SETTINGS
                .iter()
                .map(|name| (*name, "https://weldsuite.example.com")),
        );
        assert_eq!(defaults(&vars), Vec::<String>::new());
    }

    #[test]
    fn lists_the_url_settings_public_url_left_unset() {
        // PUBLIC_URL without the chart: the settings it would have filled.
        let lines = defaults(&[
            ("AUTH_PROVIDER", "oidc"),
            ("PUBLIC_URL", "https://weldsuite.example.com"),
            ("PLATFORM_URL", "https://weldsuite.example.com"),
        ]);
        let urls = lines
            .iter()
            .find(|line| line.contains("are not set"))
            .expect("listed");
        assert!(
            urls.starts_with("PUBLIC_APP_URL, APP_URL, APP_API_PUBLIC_URL"),
            "{urls}"
        );
        assert!(!urls.contains("PLATFORM_URL"), "{urls}");
    }

    #[test]
    fn cors_takes_the_installs_own_origins_and_exact_extra_ones() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
            ("PUBLIC_URL", "https://weldsuite.example.com/"),
            ("PUBLIC_APP_URL", "https://weldsuite.example.com"),
            ("PRESENT_PORTAL_PUBLIC_URL", "https://present.example.com/j"),
        ];
        let mut vars = base.to_vec();
        vars.push((
            "CORS_ALLOWED_ORIGINS",
            " https://intranet.example.com , http://localhost:8443/",
        ));
        assert_eq!(
            config(&vars).expect("valid").cors_extra_origins,
            [
                "https://intranet.example.com",
                "http://localhost:8443",
                "https://weldsuite.example.com",
                "https://present.example.com",
            ]
        );
        for bad in [
            "https://intranet.example.com/app",
            "https://*.example.com",
            "intranet.example.com",
            "ftp://files.example.com",
        ] {
            let mut vars = base.to_vec();
            vars.push(("CORS_ALLOWED_ORIGINS", bad));
            let error = config(&vars).expect_err(bad);
            assert!(
                error
                    .0
                    .iter()
                    .any(|p| p.starts_with("CORS_ALLOWED_ORIGINS")),
                "{bad}: {error:?}"
            );
        }
    }

    #[test]
    fn reads_the_public_app_url() {
        let config = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("OIDC_ISSUER", "https://idp.example"),
            ("OIDC_AUDIENCE", "weldsuite"),
            ("PUBLIC_APP_URL", "https://weldsuite.example.com"),
        ])
        .expect("valid");
        assert_eq!(
            config.public_app_url.as_deref(),
            Some("https://weldsuite.example.com")
        );
        assert!(!config.global_defaults.is_empty(), "no video");
    }
}
