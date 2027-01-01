//! Workspace signup and provisioning (P4 sub-phase 4a): app-api's
//! `/api/onboarding` routes (`apps/workers/app-api/src/routes/onboarding`),
//! and what the workspace worker does behind them on Global, here in the
//! one process:
//!
//! | Piece | TypeScript | Here |
//! |---|---|---|
//! | the 13 routes, and `GET /country` (Rust only) | `routes/onboarding/index.ts` | [`router`] |
//! | the onboard service (`WORKSPACE_WORKER.onboard`) | `workspace-worker/src/routes/onboard.ts` (`runOnboard`) | [`WorkspaceService`] |
//! | provisioning | `ProvisionWorkspaceWorkflow` | [`ProvisionJob`] (`workspace.provision`, on the Jobs port) |
//! | Clerk's webhooks | `workspace-worker/src/routes/webhooks/clerk.ts` | [`IdentitySync`] (`weldsuite cron identity-sync`) |
//! | scheduled deletion, teardown retry | `services/deletion-sweep.ts`, `services/teardown-sweep.ts` | [`sweep_scheduled_deletions`], [`sweep_unfinished_teardowns`] |
//! | unused free workspaces of private people | (none: Rust only) | [`UnusedFreeSweep`] |
//! | a deleted workspace's objects | (none: Global kept them) | [`sweep_deleted_workspace_objects`] |
//!
//! The routes need a session but no workspace (app-api mounts them above its
//! `/api/*` guard): the caller is creating one.
//!
//! The routes that create a workspace answer as app-api does without the
//! `WORKSPACE_WORKER` binding (500 "Workspace service not configured")
//! when the state has no [`WorkspaceService`]: the conformance build, and a
//! server without an identity provider or tenant shards.

mod caller;
mod onboard;
mod partner;
mod provision;
mod purge;
mod routes;
mod slug;
mod sweeps;
mod sync;
mod territory;
mod unused_free;

use std::sync::Arc;

use axum::Router;
use weldsuite_db::PgPool;
use weldsuite_events::EntityEventPublisher;
use weldsuite_kit::ApiError;
use weldsuite_ports::{BoxFuture, CountryLookup, DynSystemMail, Identity};

pub use caller::OnboardingCaller;
pub use onboard::{InitialMember, OnboardOutcome, WorkspaceService};
pub use partner::{ClosedMonths, PartnerState, ResalePlans, close_months};
pub use provision::{OwnerInvite, PROVISION_JOB, ProvisionJob, ProvisionPayload};
pub use purge::{
    APP_ROOTS, FILE_ROOTS, LeftBehind, MAIL_ROOTS, OBJECT_PURGE_KIND, ObjectPurgeResult, Owner,
    PURGE_BATCH_LIMIT, PURGE_WINDOW, PurgeBucket, objects_left_behind, purge_objects,
    sweep_deleted_workspace_objects,
};
pub use routes::is_workspace_admin;
pub use slug::{slugify_workspace_name, with_random_suffix};
pub use sweeps::{
    DeletionSweepResult, TEARDOWN_BATCH_LIMIT, TEARDOWN_RETRY_AFTER, TeardownSweepResult,
    sweep_scheduled_deletions, sweep_unfinished_teardowns,
};
pub use sync::{
    FEED_WATERMARK_KEY, FeedAction, IdentitySync, SSO_SIGNED_IN, SsoJoin, SyncReport,
    WATERMARK_KEY, feed_action, feed_actions, sso_joins,
};

pub use unused_free::{UnusedFreeReport, UnusedFreeSweep};

/// Who sends `POST /invitations`, and into which workspace.
#[derive(Debug, Clone)]
pub struct Inviter {
    pub tenant: PgPool,
    /// The workspace as the request names it.
    pub org: String,
    pub user_id: String,
}

/// What `POST /api/team-members/invite` checks, which `POST /invitations`
/// holds its invitations to. Another module's: the server wires it in.
pub trait InviteRules: Send + Sync {
    /// `team:create`, and holding every permission of `role` (`ADMIN` or
    /// `MEMBER`).
    fn may_invite<'a>(
        &'a self,
        inviter: &'a Inviter,
        role: &'a str,
    ) -> BoxFuture<'a, Result<(), ApiError>>;

    /// Why `email` doesn't fit in the workspace's seats; `None` with room.
    fn seat_refusal<'a>(
        &'a self,
        inviter: &'a Inviter,
        email: &'a str,
    ) -> BoxFuture<'a, Option<String>>;
}

/// A workspace's tenant database, by `workspaces.id` or its organization id
/// (jobs and crons run outside any request).
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// What the routes share, cloned from the app state.
#[derive(Clone)]
pub struct OnboardingState {
    /// Fire-and-forget work (the reseller's email) runs on its tracker.
    pub events: EntityEventPublisher,
    pub master: PgPool,
    /// `getTenantDbForWorkspace`, for `/finalize`.
    pub tenants: TenantDatabases,
    /// The identity provider; `None` answers as the workers do when Clerk
    /// cannot be reached.
    pub identity: Option<Arc<dyn Identity>>,
    /// The reseller's "new workspace request" email.
    pub mail: Option<Arc<dyn DynSystemMail>>,
    /// Creates workspaces; `None` answers 500 "Workspace service not
    /// configured", as app-api without its `WORKSPACE_WORKER` binding.
    pub workspace_service: Option<Arc<WorkspaceService>>,
    /// WeldBoard is served here: `board` is ported and its rooms (the
    /// collab-rooms service) are configured. The workers list it in the
    /// fallback catalog only with their `BOARD_API` binding.
    pub board_offered: bool,
    /// The same for WeldSlides: `slides` is ported and its rooms are configured.
    pub slides_offered: bool,
    /// The pod's IP geo database, for `GET /country` when no proxy in front
    /// names the caller's country; `None` without one.
    pub geoip: Option<Arc<dyn CountryLookup>>,
    /// `TRUSTED_PROXIES`: which `X-Forwarded-For` hop is the caller's.
    pub trusted_proxies: usize,
    /// The member invitation checks; `None` sends no invitation.
    pub invite_rules: Option<Arc<dyn InviteRules>>,
}

impl std::fmt::Debug for OnboardingState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OnboardingState")
            .field("identity", &self.identity.is_some())
            .field("mail", &self.mail.is_some())
            .field("workspace_service", &self.workspace_service.is_some())
            .field("geoip", &self.geoip.is_some())
            .finish_non_exhaustive()
    }
}

/// `/api/partner`, the partner portal's API. Behind the session layer only,
/// like [`router`]: it is about the user's partner, not a workspace.
pub fn partner_router<S>(state: PartnerState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    partner::router().with_state(state)
}

/// `/api/onboarding`: behind the session layer only.
pub fn router<S>(state: OnboardingState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    routes::router().with_state(state)
}
