//! The services behind the ports, connected at start from [`InfraConfig`]:
//! Valkey for cache and realtime, NATS `JetStream` for entity events, the
//! master database (or the catalog defaults) for feature flags, S3 for files,
//! an SMTP relay for system mail. A service that
//! isn't configured is left out, and what it carries is skipped with a
//! warning, as the workers behave without the binding.

use std::sync::Arc;

use weldsuite_adapters_oss::{
    CnpgOptions, CnpgProvisioner, JetStreamEventBus, MasterDbFlagSource, NatsOptions, OidcIdentity,
    OidcIdentityOptions, S3FileStore, SmtpMail, ValkeyCache, ValkeyRealtime, WeldIdIdentity,
    WeldIdOptions, WeldIdSso, WeldIdWorkspaceSelections, ZitadelIdentity, ZitadelOptions,
    connect_valkey, entity_events_stream_config,
};
use weldsuite_db::{Keyring, PgPool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_ports::{
    DatabaseProvisioner, DefaultFlags, DynCache, DynEventBus, DynFileStore, DynFlagSource, DynJobs,
    DynRealtimePublisher, DynSystemMail, Identity, InProcessJobs, JobRegistry, NoopJob, SplitStore,
    SsoDirectory, WorkspaceSelections,
};

use crate::config::{
    FlagSourceKind, IdentityConfig, InfraConfig, OidcIdentityConfig, WeldIdConfig,
};

type Error = Box<dyn std::error::Error>;

/// What the handlers publish and read through.
#[derive(Clone)]
pub(crate) struct Infra {
    pub(crate) events: EntityEventPublisher,
    pub(crate) realtime: Option<Arc<dyn DynRealtimePublisher>>,
    /// Upload tokens (`/api/storage`); without Valkey they stay in process.
    pub(crate) cache: Option<Arc<dyn DynCache>>,
    pub(crate) flags: Arc<dyn DynFlagSource>,
    /// The private bucket (the workers' `PRIVATE_STORAGE`).
    pub(crate) files: Option<Arc<dyn DynFileStore>>,
    /// The public bucket (`STORAGE`): public uploads (avatars, logos), and
    /// objects stored before the private one existed (`get_stored`).
    /// A private key written here goes to the private bucket (`SplitStore`).
    pub(crate) public_files: Option<Arc<dyn DynFileStore>>,
    /// The public bucket itself, for the file routes: moving a file out of
    /// it deletes only its public copy.
    pub(crate) public_bucket: Option<Arc<dyn DynFileStore>>,
    /// Starts durable jobs (the workers' Workflows): Restate, or in process.
    pub(crate) jobs: Arc<dyn DynJobs>,
    /// The jobs this process runs; modules register theirs once their state
    /// exists. `weldsuite.noop` is always there, for the smoke test.
    pub(crate) job_registry: JobRegistry,
    /// System mail (the workers' `SEND_EMAIL`), from `SYSTEM_EMAIL_FROM` when set.
    pub(crate) mail: Option<Arc<dyn DynSystemMail>>,
    /// The identity provider's management API (Zitadel, or WeldID), when
    /// configured; with a customer's own provider, WeldSuite's own
    /// memberships.
    pub(crate) identity: Option<Arc<dyn Identity>>,
    /// `IDENTITY_PROVIDER=oidc`: the same adapter as `identity`, which the
    /// request layer gives each signed-in caller's token
    /// (`server::oidc_caller`).
    pub(crate) oidc_identity: Option<Arc<OidcIdentity>>,
    /// Enterprise SSO connections at the identity provider: WeldID's, with
    /// `IDENTITY_PROVIDER=weldid` (`/api/sso` in WeldID mode).
    pub(crate) sso: Option<Arc<dyn SsoDirectory>>,
    /// The workspace step of an MCP client's sign-in: WeldID's tenant
    /// selection, with `IDENTITY_PROVIDER=weldid`
    /// (`/api/mcp/workspace-selections`).
    pub(crate) workspace_selections: Option<Arc<dyn WorkspaceSelections>>,
    /// Workspace databases on the CloudNativePG shards, when configured.
    pub(crate) provisioner: Option<Arc<dyn DatabaseProvisioner>>,
    /// The subject prefix of WeldPanel's events stream, on the bus `events` sends to.
    pub(crate) panel_events_subject: String,
    /// WeldPanel's bucket (`S3_BUCKET_PANEL`), where the collector stores
    /// recording chunks and heatmap snapshots; none without it.
    pub(crate) panel_files: Option<Arc<dyn DynFileStore>>,
}

impl std::fmt::Debug for Infra {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Infra")
            .field("events", &self.events)
            .field("realtime", &self.realtime.is_some())
            .field("cache", &self.cache.is_some())
            .field("files", &self.files.is_some())
            .field("public_files", &self.public_files.is_some())
            .field("job_registry", &self.job_registry)
            .field("mail", &self.mail.is_some())
            .field("identity", &self.identity.is_some())
            .field("sso", &self.sso.is_some())
            .field("workspace_selections", &self.workspace_selections.is_some())
            .field("provisioner", &self.provisioner.is_some())
            .finish_non_exhaustive()
    }
}

impl Infra {
    /// Nothing connected: events and realtime skipped, flags at their
    /// defaults. For tests.
    #[cfg(test)]
    pub(crate) fn disconnected(tracker: TaskTracker) -> Self {
        let job_registry = job_registry();
        Self {
            jobs: Arc::new(InProcessJobs::new(job_registry.clone(), tracker.clone())),
            job_registry,
            events: EntityEventPublisher::new(None, tracker),
            realtime: None,
            cache: None,
            files: None,
            public_files: None,
            public_bucket: None,
            mail: None,
            flags: Arc::new(DefaultFlags),
            identity: None,
            oidc_identity: None,
            sso: None,
            workspace_selections: None,
            provisioner: None,
            panel_events_subject: weldsuite_adapters_oss::DEFAULT_PANEL_EVENTS_SUBJECT.to_owned(),
            panel_files: None,
        }
    }
}

/// Valkey's cache and realtime publisher, sharing one connection.
struct Valkey {
    cache: Arc<dyn DynCache>,
    realtime: Arc<dyn DynRealtimePublisher>,
}

async fn valkey(config: &InfraConfig) -> Result<Option<Valkey>, Error> {
    let Some(url) = &config.valkey_url else {
        tracing::warn!("VALKEY_URL is not set: no cache, realtime publishes are skipped");
        return Ok(None);
    };
    let connection = connect_valkey(url).await?;
    Ok(Some(Valkey {
        cache: Arc::new(ValkeyCache::new(
            connection.clone(),
            config.valkey_cache_prefix.clone(),
        )),
        realtime: Arc::new(ValkeyRealtime::new(
            connection,
            config.valkey_realtime_prefix.clone(),
        )),
    }))
}

async fn event_bus(config: &InfraConfig) -> Result<Option<Arc<dyn DynEventBus>>, Error> {
    let Some(url) = &config.nats_url else {
        tracing::warn!("NATS_URL is not set: entity events are skipped");
        return Ok(None);
    };
    let bus = JetStreamEventBus::connect(&NatsOptions {
        url: url.clone(),
        user: config.nats_user.clone(),
        token: config.nats_token.clone(),
        name: Some("weldsuite".to_owned()),
    })
    .await?;
    if config.nats_ensure_streams {
        bus.ensure_stream(entity_events_stream_config(
            &config.nats_stream,
            &config.nats_subject_prefix,
        ))
        .await?;
        // Created here so the collector's publishes find them; `consume`
        // (`panel-writer`) brings an existing one to the configured age.
        let max_age = std::time::Duration::from_secs(config.nats_panel_max_age_days * 24 * 60 * 60);
        bus.ensure_stream(weldsuite_adapters_oss::panel_events_stream_config(
            &config.nats_panel_stream,
            &config.nats_panel_subject,
            max_age,
        ))
        .await?;
        bus.ensure_stream(weldsuite_adapters_oss::panel_state_stream_config(
            &config.nats_panel_state_stream,
            max_age,
        ))
        .await?;
    }
    Ok(Some(Arc::new(bus)))
}

/// The private and public file stores. Nothing is sent until a route uses
/// one, so a wrong key shows up in that route's logs, not at start; except
/// with `S3_ENSURE_BUCKETS`, which checks (and creates) each bucket first.
pub(crate) type FileStores = (Option<Arc<dyn DynFileStore>>, Option<Arc<dyn DynFileStore>>);

/// WeldPanel's bucket (`S3_BUCKET_PANEL`), when configured.
fn panel_files(config: &InfraConfig) -> Result<Option<Arc<dyn DynFileStore>>, Error> {
    Ok(config
        .panel
        .as_ref()
        .map(crate::panel_store::PanelStoreConfig::file_store)
        .transpose()?
        .map(|store| Arc::new(store) as Arc<dyn DynFileStore>))
}

/// The largest object the server reads into memory whole: more than anything
/// but a WeldDrive file (at most 10 GiB) is. A large file is streamed; what
/// needs all of it at once (a mail attachment, OCR, an import) is refused one,
/// instead of taking the pod down.
pub(crate) const WHOLE_READ_LIMIT: u64 = 256 * 1024 * 1024;

/// The private and public file buckets (`S3_BUCKET_PRIVATE`,
/// `S3_BUCKET_PUBLIC`), when configured.
pub(crate) async fn file_stores(config: &InfraConfig) -> Result<FileStores, Error> {
    let Some(files) = &config.files else {
        tracing::warn!("S3_ENDPOINT is not set: no file storage, file routes will fail");
        return Ok((None, None));
    };
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(120))
        .build()?;
    let private =
        S3FileStore::new(&files.private, client.clone())?.with_read_limit(WHOLE_READ_LIMIT);
    let public = files
        .public()
        .map(|options| S3FileStore::new(&options, client))
        .transpose()?
        .map(|store| store.with_read_limit(WHOLE_READ_LIMIT));
    if files.ensure_buckets {
        // WeldPanel's bucket too, on the same store (the bundled RustFS).
        let panel = config
            .panel
            .as_ref()
            .map(crate::panel_store::PanelStoreConfig::file_store)
            .transpose()?;
        for store in std::iter::once(&private)
            .chain(public.as_ref())
            .chain(panel.as_ref())
        {
            if store.ensure_bucket().await? {
                tracing::info!(bucket = store.bucket_name(), "created the bucket");
            }
        }
    }
    Ok((
        Some(Arc::new(private) as Arc<dyn DynFileStore>),
        public.map(|store| Arc::new(store) as Arc<dyn DynFileStore>),
    ))
}

/// The public store the modules get: private keys go to the private bucket.
pub(crate) fn split_public(
    private: Option<&Arc<dyn DynFileStore>>,
    public: Option<&Arc<dyn DynFileStore>>,
) -> Option<Arc<dyn DynFileStore>> {
    let public = public?;
    Some(match private {
        Some(private) => Arc::new(SplitStore::new(Arc::clone(private), Arc::clone(public))),
        None => Arc::clone(public),
    })
}

/// The registry every process starts with.
pub(crate) fn job_registry() -> JobRegistry {
    let registry = JobRegistry::new();
    registry.register(NoopJob);
    registry
}

/// Restate when configured, else jobs run as tasks in this process.
fn jobs(
    config: &InfraConfig,
    registry: &JobRegistry,
    tracker: &TaskTracker,
) -> Result<Arc<dyn DynJobs>, Error> {
    let Some(ingress) = &config.jobs.restate_ingress_url else {
        tracing::warn!(
            "RESTATE_INGRESS_URL is not set: jobs run in this process and a restart loses them"
        );
        return Ok(Arc::new(InProcessJobs::new(
            registry.clone(),
            tracker.clone(),
        )));
    };
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .build()?;
    Ok(Arc::new(weldsuite_adapters_oss::RestateJobs::new(
        ingress, client,
    )))
}

/// The SMTP relay, when `SMTP_URL` is set. It connects on the first send.
pub(crate) fn system_mail(config: &InfraConfig) -> Result<Option<Arc<dyn DynSystemMail>>, Error> {
    let Some(url) = &config.smtp_url else {
        tracing::warn!("SMTP_URL is not set: system mail is skipped");
        return Ok(None);
    };
    let smtp: Arc<dyn DynSystemMail> = Arc::new(SmtpMail::from_url(url)?);
    Ok(Some(weldsuite_emails::WithFromAddress::wrap(
        smtp,
        config.system_email_from.as_deref(),
    )))
}

/// What the identity provider offers through its management API.
pub(crate) struct IdentityPorts {
    pub(crate) identity: Option<Arc<dyn Identity>>,
    /// A customer's own provider (`IDENTITY_PROVIDER=oidc`): `identity`,
    /// concrete.
    pub(crate) oidc_identity: Option<Arc<OidcIdentity>>,
    /// Enterprise SSO connections: only WeldID's.
    pub(crate) sso: Option<Arc<dyn SsoDirectory>>,
    /// The workspace step of MCP sign-ins: only WeldID's.
    pub(crate) workspace_selections: Option<Arc<dyn WorkspaceSelections>>,
}

/// The identity provider's management API: WeldID's with
/// `IDENTITY_PROVIDER=weldid` (memberships in the master database, and the
/// SSO connections over the same admin client), WeldSuite's own memberships
/// with `IDENTITY_PROVIDER=oidc` (the provider has no API to call), else
/// Zitadel's when `ZITADEL_*` is set.
pub(crate) fn identity(
    config: &InfraConfig,
    master: &PgPool,
    mail: Option<&Arc<dyn DynSystemMail>>,
) -> Result<IdentityPorts, Error> {
    if let Some(settings) = &config.weldid {
        let weldid = Arc::new(WeldIdIdentity::new(
            weldid_options(settings, mail),
            master.clone(),
        )?);
        let sso: Arc<dyn SsoDirectory> = Arc::new(WeldIdSso::new(Arc::clone(&weldid)));
        let workspace_selections: Arc<dyn WorkspaceSelections> =
            Arc::new(WeldIdWorkspaceSelections::new(Arc::clone(&weldid)));
        return Ok(IdentityPorts {
            identity: Some(weldid),
            oidc_identity: None,
            sso: Some(sso),
            workspace_selections: Some(workspace_selections),
        });
    }
    if let Some(settings) = &config.oidc_identity {
        let oidc = Arc::new(OidcIdentity::new(
            oidc_identity_options(settings, mail),
            master.clone(),
        ));
        return Ok(IdentityPorts {
            identity: Some(Arc::clone(&oidc) as Arc<dyn Identity>),
            oidc_identity: Some(oidc),
            sso: None,
            workspace_selections: None,
        });
    }
    let Some(settings) = &config.identity else {
        tracing::warn!(
            "no identity provider (ZITADEL_API_URL, or IDENTITY_PROVIDER=weldid or oidc): onboarding and team changes fail"
        );
        return Ok(IdentityPorts {
            identity: None,
            oidc_identity: None,
            sso: None,
            workspace_selections: None,
        });
    };
    let identity = ZitadelIdentity::new(zitadel_options(settings, mail))?;
    Ok(IdentityPorts {
        identity: Some(Arc::new(identity)),
        oidc_identity: None,
        sso: None,
        workspace_selections: None,
    })
}

/// A customer's own provider in membership mode. With system mail,
/// invitations go out in WeldSuite's template (the provider knows no
/// workspaces).
pub(crate) fn oidc_identity_options(
    settings: &OidcIdentityConfig,
    mail: Option<&Arc<dyn DynSystemMail>>,
) -> OidcIdentityOptions {
    OidcIdentityOptions {
        email_verified_claim: settings.email_verified_claim.clone(),
        invitation_mailer: invitation_mailer(mail),
    }
}

/// How to reach WeldID's admin API. With system mail, invitations go out in
/// WeldSuite's template (WeldID sends none: it knows no workspaces).
pub(crate) fn weldid_options(
    settings: &WeldIdConfig,
    mail: Option<&Arc<dyn DynSystemMail>>,
) -> WeldIdOptions {
    WeldIdOptions {
        issuer: settings.issuer.clone(),
        admin_url: settings.admin_url.clone(),
        client_id: settings.client_id.clone(),
        client_key: settings.client_key.clone(),
        token_endpoint: None,
        invitation_mailer: invitation_mailer(mail),
    }
}

/// WeldSuite's invitation email over system mail.
fn invitation_mailer(
    mail: Option<&Arc<dyn DynSystemMail>>,
) -> Option<Arc<dyn weldsuite_ports::InvitationMailer>> {
    mail.map(|mail| {
        Arc::new(weldsuite_emails::workspace::SystemInvitationMailer::new(
            Arc::clone(mail),
        )) as Arc<dyn weldsuite_ports::InvitationMailer>
    })
}

/// How to reach Zitadel's management API. With system mail, invitations go
/// out in WeldSuite's template and Zitadel hands the invite code back.
pub(crate) fn zitadel_options(
    settings: &IdentityConfig,
    mail: Option<&Arc<dyn DynSystemMail>>,
) -> ZitadelOptions {
    ZitadelOptions {
        api_url: settings.api_url.clone(),
        token: settings.token.clone(),
        project_id: settings.project_id.clone(),
        invite_url_template: settings.invite_url_template.clone(),
        accept_on_platform: settings.accept_on_platform,
        application_name: "WeldSuite".to_owned(),
        host: settings.host.clone(),
        invitation_mailer: invitation_mailer(mail),
    }
}

/// The CloudNativePG provisioner, when `TENANT_SHARDS` is set.
pub(crate) fn provisioner(
    config: &InfraConfig,
    master: &PgPool,
    keyring: &Keyring,
) -> Result<Option<Arc<dyn DatabaseProvisioner>>, Error> {
    let Some(shards) = &config.tenant_shards else {
        tracing::warn!("TENANT_SHARDS is not set: no workspace databases can be provisioned");
        return Ok(None);
    };
    let mut options = CnpgOptions::new(shards.clone(), keyring.clone());
    if let Some(region) = &config.tenant_region {
        options.region.clone_from(region);
    }
    options.aad_writes = config.aad_writes;
    Ok(Some(Arc::new(CnpgProvisioner::new(
        master.clone(),
        options,
    )?)))
}

/// Connect what `config` names. Fails when a configured service can't be
/// reached at start, so a misconfigured pod crash-loops visibly instead of
/// dropping events.
pub(crate) async fn connect(
    config: &InfraConfig,
    master: &PgPool,
    keyring: &Keyring,
    tracker: TaskTracker,
) -> Result<Infra, Error> {
    let valkey = valkey(config).await?;
    let bus = event_bus(config).await?;
    let flags: Arc<dyn DynFlagSource> = match config.flags {
        FlagSourceKind::Defaults => Arc::new(DefaultFlags),
        FlagSourceKind::MasterDb => Arc::new(MasterDbFlagSource::new(
            master.clone(),
            config.flags_refresh,
        )),
    };
    let (cache, realtime) = valkey.map_or((None, None), |v| (Some(v.cache), Some(v.realtime)));
    let (files, public_bucket) = file_stores(config).await?;
    let public_files = split_public(files.as_ref(), public_bucket.as_ref());
    let job_registry = job_registry();
    let jobs = jobs(config, &job_registry, &tracker)?;
    let mail = system_mail(config)?;
    let IdentityPorts {
        identity,
        oidc_identity,
        sso,
        workspace_selections,
    } = identity(config, master, mail.as_ref())?;
    let provisioner = provisioner(config, master, keyring)?;
    Ok(Infra {
        jobs,
        job_registry,
        events: EntityEventPublisher::new(bus, tracker)
            .with_subject_prefix(&config.nats_subject_prefix),
        realtime,
        cache,
        flags,
        files,
        public_files,
        public_bucket,
        mail,
        identity,
        oidc_identity,
        sso,
        workspace_selections,
        provisioner,
        panel_events_subject: config.nats_panel_subject.clone(),
        panel_files: panel_files(config)?,
    })
}
