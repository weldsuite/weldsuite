//! The infrastructure the backend talks to, as traits (ports), so a module
//! never names Valkey, NATS or a Cloudflare binding. The Kubernetes editions
//! plug in the open-source adapters of `weldsuite-adapters-oss`; tests plug in
//! the in-memory doubles here, which record what was sent so the conformance
//! suite can diff side effects between the TypeScript and Rust backends.
//!
//! | Port | Replaces (TypeScript workers) | Double |
//! |---|---|---|
//! | [`Cache`] | the `WORKSPACE_CACHE` KV namespace | [`MemoryCache`] |
//! | [`EventBus`] | the `ENTITY_EVENTS` hub queue | [`RecordingEventBus`] |
//! | [`RealtimePublisher`] | `RealtimePublisher` over the `REALTIME` service binding (`@weldsuite/realtime/server`) | [`RecordingRealtime`] |
//! | [`FileStore`] | the `PRIVATE_STORAGE` and `STORAGE` R2 buckets (`@weldsuite/worker-kit/storage`) | [`MemoryFileStore`] |
//! | [`SystemMail`] | the `SEND_EMAIL` binding behind `@weldsuite/emails` (`workerTransport`) | [`RecordingSystemMail`] |
//! | [`FlagSource`] | the Cloudflare Flagship binding (`@weldsuite/feature-flags/server`) | [`StaticFlags`] |
//! | [`Identity`] | Clerk's Backend API (`api.clerk.com/v1`, `@clerk/backend`), ADR SEC-012 | [`MemoryIdentity`] |
//! | [`SignInProvider`] | Clerk's sign-in, which Global's browser calls itself (`@clerk/clerk-react`), ADR SEC-016 | [`MemorySignIn`] |
//! | [`MailTransport`] | customer mail over the `SEND_EMAIL` binding (`@weldsuite/worker-email`), ADR MAIL-010 | [`RecordingMailTransport`] |
//! | [`LedgerStore`] | the `OutboundLedger` / `OutboundPlatformBudget` Durable Objects' storage (MAIL-006) | [`MemoryLedgerStore`] |
//! | [`DatabaseProvisioner`] | Neon provisioning (`@weldsuite/neon-provisioning`, workspace worker) | [`MemoryProvisioner`] |
//! | [`BatchHandler`] | a Cloudflare Queues consumer (`queue(batch)`, `ack()`, `retry()`) | (call `handle` directly) |
//! | [`Embeddings`] | Workers AI embeddings through the AI Gateway (`@weldsuite/ai`) | [`FakeEmbeddings`] |
//! | [`ImapConnector`] | `@weldsuite/imap` over `cloudflare:sockets` (the WeldReach warmup network) | [`MemoryImap`] |
//! | [`SsoDirectory`] | Clerk's SAML connections (ADR SEC-010); on Kubernetes WeldID's SSO connections (SEC-019) | [`MemorySsoDirectory`] |
//! | [`WorkspaceSelections`] | Clerk's organization picker at OAuth consent; on Kubernetes WeldID's tenant selection for MCP clients (SEC-019) | (a test's own) |
//! | [`VirusScanner`] | nothing (Global never scanned attachments); clamd on Kubernetes | [`FakeScanner`] |
//! | [`CountryLookup`] | Cloudflare's `request.cf.country`; on Kubernetes the IP geo database WeldPanel loads | [`StaticCountries`] |
//!
//! Every port is a trait with native `async fn`-style methods
//! (`impl Future + Send`). Those are not object safe, so each also has a
//! `Dyn*` twin with boxed futures, implemented for every port, for state that
//! picks its adapter at runtime: `Arc<dyn DynCache>` and friends implement the
//! port trait again. [`Identity`] and [`DatabaseProvisioner`] are object safe
//! from the start (see their modules).

use std::fmt;
use std::pin::Pin;

pub mod cache;
pub mod call_rooms;
pub mod call_worker;
pub mod collab;
pub mod consume;
pub mod database;
pub mod embeddings;
pub mod events;
pub mod files;
pub mod flags;
pub mod geo;
pub mod identity;
pub mod imap;
pub mod in_process_jobs;
pub mod jobs;
pub mod ledger_store;
pub mod mail;
pub mod multipart;
pub mod outbound;
pub mod presence;
pub mod private_files;
pub mod realtime;
pub mod sign_in;
pub mod sso;
pub mod transport;
pub mod video_rooms;
pub mod virus_scan;
pub mod workspace_selection;

pub use cache::{Cache, CacheExt, DynCache, MemoryCache, RequestCache};
pub use collab::{CollabError, CollabRooms, RequestCollab};
pub use consume::{BatchHandler, Delivery, Disposition};
pub use database::{
    DatabaseProvisioner, DatabaseUrl, MemoryProvisioner, Placement, ProvisionCall, ProvisionError,
    ProvisionRequest, ProvisionedDatabase, Teardown,
};
pub use embeddings::{Embeddings, FakeEmbeddings};
pub use events::{BusMessage, DynEventBus, EventBus, RecordingEventBus};
pub use files::{
    ByteRange, ByteStream, DynFileStore, FileStore, FileStores, ListedObject, MemoryFileStore,
    ObjectInfo, OpenedObject, PutOptions, RangedObject, StorageBuckets, Stored, StoredObject,
    byte_stream, get_stored, is_safe_key, open_requested, open_stored, unsafe_key,
};
pub use flags::{DefaultFlags, DynFlagSource, FlagContext, FlagSource, FlagSourceExt, StaticFlags};
pub use geo::{CountryLookup, StaticCountries};
pub use identity::{
    ChangeEvent, FeedEvent, FeedPage, Identity, IdentityCall, IdentityChange, IdentityError,
    IdentityProvider, IdentityResult, Invitation, InvitationEmail, InvitationMailer, ListPage,
    Listing, MemberUser, Membership, MemoryIdentity, NewInvitation, NewMembership, NewOrganization,
    Organization, OrganizationChanges, OrganizationRef, Session, User, UserChanges, UserProfile,
    merge_metadata, with_identity,
};
pub use imap::{
    ImapConfig, ImapConnector, ImapError, ImapErrorKind, ImapSession, MailboxInfo, MemoryImap,
    MemoryMessage, MessageHead, SelectResult, SpecialUse,
};
pub use in_process_jobs::InProcessJobs;
pub use jobs::{
    DynJobs, JOB_DURATION_METRIC, JOB_RUNS_METRIC, Job, JobContext, JobError, JobRegistry,
    JobRequest, Jobs, NoopJob, PENDING_SIGNAL_TTL, StepFn, StepRetry, record_job_run, run_job,
    step,
};
pub use ledger_store::{LedgerChanges, LedgerSnapshot, LedgerStore, MemoryLedgerStore};
pub use mail::{
    DynSystemMail, MailAttachment, Mailbox, OutgoingMail, RecordingSystemMail, SentMail, SystemMail,
};
pub use multipart::{MultipartStore, PartUpload, UnfinishedUpload, UploadedPart, put_streamed};
pub use outbound::{
    DynOutboundHttp, HttpBodyStream, HttpRequest, HttpResponse, HttpStreamResponse, OutboundHttp,
    body_from_bytes, is_public_ip,
};
pub use presence::{DynPresence, PresenceReader};
pub use private_files::{FileLink, KeyAccess, SplitStore, key_access, map_file_links};
pub use realtime::{
    DynRealtimePublisher, LivePresence, RealtimeMessage, RealtimePublisher, RecordingRealtime, Room,
};
pub use sign_in::{
    AuthMethods, AuthRequest, CodeDelivery, CodeFormat, CodeKind, LinkTemplate, MemorySignIn,
    MemoryUser, NewUser, PasswordRules, Prompt, SessionRef, SessionState, SignInError,
    SignInProvider, SignInResult, SignInSettings, SignInUser, UserStatus,
};
pub use sso::{
    MemorySsoDirectory, NewSsoConnection, SamlCertificate, SamlDetails, SamlMetadata,
    SsoConnection, SsoConnectionChanges, SsoDirectory, SsoDomain, SsoDomainStatus, SsoProtocol,
};
pub use transport::{
    Envelope, MailTransport, RecordingMailTransport, SentEnvelope, TransportFailure,
};
pub use virus_scan::{EICAR, FakeScanner, ScanVerdict, VirusScanner};
pub use workspace_selection::{
    WorkspaceSelectionDecision, WorkspaceSelectionRequest, WorkspaceSelections,
};

/// A boxed, sendable future: what the `Dyn*` port traits return.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Why a port call failed. Adapters wrap their client's error; callers mostly
/// log it, since every side effect behind a port is best effort for the
/// request that caused it.
#[derive(Debug)]
pub enum PortError {
    /// A value could not be turned into JSON or back.
    Json(serde_json::Error),
    /// The backing service refused or could not be reached.
    Backend(Box<dyn std::error::Error + Send + Sync>),
}

impl PortError {
    /// Wraps any adapter error.
    pub fn backend(error: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> Self {
        Self::Backend(error.into())
    }
}

impl fmt::Display for PortError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Json(error) => write!(f, "json: {error}"),
            Self::Backend(error) => write!(f, "backend: {error}"),
        }
    }
}

impl std::error::Error for PortError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Json(error) => Some(error),
            Self::Backend(error) => Some(error.as_ref()),
        }
    }
}

impl From<serde_json::Error> for PortError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}
