//! The onboard service: the workspace worker's `runOnboard`
//! (`apps/workers/workspace-worker/src/routes/onboard.ts`), in process.
//!
//! 1. A best-effort lock in the cache against double submits.
//! 2. Unless a new organization is asked for, reuse the caller's first
//!    organization (signup dedupe): rename it and refresh its metadata.
//! 3. Otherwise create the organization with a slug of the workspace's name
//!    (a slug refusal is retried with a random suffix, then without one);
//!    the identity provider makes the caller its first admin.
//! 4. The workspace row (or the existing one): where plans are billed, with
//!    no plan, a paid plan required and its deletion scheduled
//!    [`UNSTARTED_TRIAL_DAYS`] days out, until a billing manager starts a
//!    trial (ADR BILL-020, `weldsuite_core_billing::trial`); elsewhere on
//!    the Free plan, with the plan's seat cap on the organization. And,
//!    unlike Global, the caller's
//!    `users` and `user_workspaces` rows inline: Clerk's webhooks write them
//!    there, the identity sync here, a minute later, so the first request
//!    after signup would otherwise find no membership.
//! 5. Start the `workspace.provision` job ([`crate::ProvisionJob`]). There
//!    is no warm pool (a CloudNativePG database takes seconds), so a new
//!    workspace is never `ready` at once: the client polls
//!    `/database-status`.
//!
//! Skipped from Global: the `{slug}.weldmail.com` mail domain (Cloudflare).

use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::{Alias, Expr, Func, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error, utc_now};
use weldsuite_mail_domain::personal_mailbox;
use weldsuite_ports::{
    Cache, DynCache, DynJobs, Identity, JobRequest, Jobs, NewOrganization, OrganizationChanges,
};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{plans, user_workspaces, users, workspaces};

use crate::partner::{PartnerWorkspace, answer_request, record_change};
use crate::provision::{OwnerInvite, PROVISION_JOB, ProvisionPayload};
use crate::routes::invitation_redirect_url;
use crate::slug::{
    pick_new_org_slug, resolve_unique_slug, slugify_workspace_name, with_random_suffix,
};

/// The plan a new workspace starts on where plans aren't billed
/// (`DEFAULT_PLAN_SLUG`).
pub(crate) const DEFAULT_PLAN_SLUG: &str = "free";

/// How long a new workspace that has to start a trial waits for one before
/// it is deleted (ADR BILL-020), as a trial that ends unpaid does.
pub(crate) const UNSTARTED_TRIAL_DAYS: i64 = 30;

const ORG_FAILED: &str = "Failed to create organization. Please try again or contact support.";
const SOMETHING_WRONG: &str =
    "Something went wrong while setting up your workspace. Please try again or contact support.";

/// `workspaces.audience` of a workspace for private people.
pub(crate) const PERSONAL_AUDIENCE: &str = "personal";

/// Who a new workspace is for: the answer to "For work" or "For myself".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Audience {
    Work,
    Personal,
}

impl Audience {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        match text {
            "work" => Some(Self::Work),
            PERSONAL_AUDIENCE => Some(Self::Personal),
            _ => None,
        }
    }

    /// `workspaces.audience`: null for work.
    fn stored(self) -> Option<String> {
        (self == Self::Personal).then(|| PERSONAL_AUDIENCE.to_owned())
    }
}

/// The workspace's first member (`initialMember`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialMember {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<String>,
}

/// The parts of [`ad_source`], as the platform's `lib/ad-source.ts` sends them.
const AD_SOURCE_KEYS: [&str; 5] = ["source", "medium", "campaign", "content", "term"];

/// The longest part of an ad source that is kept.
const AD_SOURCE_MAX_CHARS: usize = 100;

/// `adSource` of `POST /complete`: the ad that brought the person, from the
/// address they signed up with. Only its known parts, as short text; `None`
/// without any. It comes from a link anybody can write, so what doesn't fit
/// is dropped and never fails a sign-up.
pub(crate) fn ad_source(input: Option<&Value>) -> Option<Value> {
    let input = input?.as_object()?;
    let parts: Map<String, Value> = AD_SOURCE_KEYS
        .into_iter()
        .filter_map(|key| {
            let text = input.get(key)?.as_str()?.trim();
            let text: String = text.chars().take(AD_SOURCE_MAX_CHARS).collect();
            (!text.is_empty()).then(|| (key.to_owned(), json!(text)))
        })
        .collect();
    (!parts.is_empty()).then_some(Value::Object(parts))
}

/// `onboardSchema`, read from the loose object app-api builds.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct OnboardInput {
    pub(crate) clerk_user_id: String,
    pub(crate) workspace_name: String,
    pub(crate) region: Option<String>,
    pub(crate) organization_type: Option<String>,
    pub(crate) organization_size: Option<String>,
    pub(crate) referral_source: Option<String>,
    pub(crate) ad_source: Option<Value>,
    pub(crate) country: Option<String>,
    pub(crate) selected_apps: Option<Vec<String>>,
    pub(crate) initial_member: Option<InitialMember>,
    pub(crate) create_new_org: bool,
    pub(crate) seed_sample_data: Option<bool>,
    /// `None` when it wasn't asked: a new workspace is for work, and an
    /// existing one stays as it is.
    pub(crate) audience: Option<Audience>,
}

impl OnboardInput {
    /// `onboardSchema.safeParse(input)`; `None` is "Validation failed".
    /// `firstName`, `lastName`, `productUpdates` and `role` are checked like
    /// the schema checks them, and not used further (nor are they there).
    pub(crate) fn parse(input: &Value) -> Option<Self> {
        let fields = input.as_object()?;
        let text = |key: &str| -> Result<Option<String>, ()> {
            match fields.get(key) {
                None => Ok(None),
                Some(Value::String(s)) => Ok(Some(s.clone())),
                Some(_) => Err(()),
            }
        };
        let flag = |key: &str| -> Result<Option<bool>, ()> {
            match fields.get(key) {
                None => Ok(None),
                Some(Value::Bool(b)) => Ok(Some(*b)),
                Some(_) => Err(()),
            }
        };
        let clerk_user_id = text("clerkUserId").ok()??;
        let workspace_name = text("workspaceName").ok()??;
        if clerk_user_id.is_empty() || workspace_name.is_empty() {
            return None;
        }
        for key in ["firstName", "lastName", "role"] {
            text(key).ok()?;
        }
        flag("productUpdates").ok()?;
        let selected_apps = match fields.get("selectedApps") {
            None => None,
            Some(Value::Array(items)) => Some(
                items
                    .iter()
                    .map(|item| item.as_str().map(str::to_owned))
                    .collect::<Option<Vec<_>>>()?,
            ),
            Some(_) => return None,
        };
        let initial_member = match fields.get("initialMember") {
            None => None,
            Some(Value::Object(member)) => {
                let part = |key: &str| match member.get(key) {
                    None => Some(None),
                    Some(Value::String(s)) => Some(Some(s.clone())),
                    Some(_) => None,
                };
                Some(InitialMember {
                    email: part("email")?,
                    name: part("name")?,
                    picture: part("picture")?,
                })
            }
            Some(_) => return None,
        };
        let audience = match text("audience").ok()? {
            Some(audience) => Some(Audience::parse(&audience)?),
            None => None,
        };
        Some(Self {
            clerk_user_id,
            workspace_name,
            region: text("region").ok()?,
            organization_type: text("organizationType").ok()?,
            organization_size: text("organizationSize").ok()?,
            referral_source: text("referralSource").ok()?,
            ad_source: ad_source(fields.get("adSource")),
            country: text("country").ok()?,
            selected_apps,
            initial_member,
            create_new_org: flag("createNewOrg").ok()?.unwrap_or(false),
            seed_sample_data: flag("seedSampleData").ok()?,
            audience,
        })
    }

    /// The organization's public metadata: the fields that were sent
    /// (`JSON.stringify` drops the others).
    fn org_metadata(&self) -> Value {
        let mut metadata = Map::new();
        for (key, value) in [
            ("region", &self.region),
            ("country", &self.country),
            ("organizationType", &self.organization_type),
            ("organizationSize", &self.organization_size),
            ("referralSource", &self.referral_source),
        ] {
            if let Some(value) = value {
                metadata.insert(key.to_owned(), json!(value));
            }
        }
        if let Some(source) = &self.ad_source {
            metadata.insert("adSource".to_owned(), source.clone());
        }
        if let Some(apps) = &self.selected_apps {
            metadata.insert("selectedApps".to_owned(), json!(apps));
        }
        Value::Object(metadata)
    }
}

/// `OnboardResult`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OnboardOutcome {
    pub success: bool,
    pub workspace_id: Option<String>,
    pub clerk_org_id: Option<String>,
    pub already_provisioned: bool,
    pub ready: bool,
    pub error: Option<String>,
}

impl OnboardOutcome {
    fn failed(error: &str) -> Self {
        Self {
            error: Some(error.to_owned()),
            ..Self::default()
        }
    }
}

/// Creates workspaces: see the module docs.
pub struct WorkspaceService {
    master: PgPool,
    identity: Arc<dyn Identity>,
    jobs: Arc<dyn DynJobs>,
    cache: Option<Arc<dyn DynCache>>,
    /// How long a concurrent onboarding is given to register its
    /// organization (1.5 s, as the workers wait).
    concurrency_pause: Duration,
    /// Plans are billed here (`BILLING_PROVIDER=mollie`): a new workspace
    /// starts without a plan and has to start a trial (ADR BILL-020).
    trial_required: bool,
}

impl std::fmt::Debug for WorkspaceService {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WorkspaceService").finish_non_exhaustive()
    }
}

/// Why a step failed: logged, answered with [`SOMETHING_WRONG`].
type Failure = Box<dyn std::error::Error + Send + Sync>;

/// The organization's workspace: `id, neon_project_id, neon_role_name,
/// database_provisioned_at`.
type WorkspaceRow = (
    String,
    Option<String>,
    Option<String>,
    Option<PrimitiveDateTime>,
);

impl WorkspaceService {
    pub fn new(
        master: PgPool,
        identity: Arc<dyn Identity>,
        jobs: Arc<dyn DynJobs>,
        cache: Option<Arc<dyn DynCache>>,
    ) -> Self {
        Self {
            master,
            identity,
            jobs,
            cache,
            concurrency_pause: Duration::from_millis(1500),
            trial_required: false,
        }
    }

    /// Where plans are billed: new workspaces start without a plan and have
    /// to start a trial of a paid one, instead of starting on Free.
    #[must_use]
    pub fn requiring_a_trial(mut self, required: bool) -> Self {
        self.trial_required = required;
        self
    }

    /// Whether a new workspace has to start a trial ([`Self::requiring_a_trial`]).
    pub(crate) fn requires_a_trial(&self) -> bool {
        self.trial_required
    }

    /// No pause before the dedupe (tests).
    #[must_use]
    pub fn without_concurrency_pause(mut self) -> Self {
        self.concurrency_pause = Duration::ZERO;
        self
    }

    /// `WORKSPACE_WORKER.onboard(input)`.
    pub async fn onboard(&self, input: &Value) -> OnboardOutcome {
        let Some(mut data) = OnboardInput::parse(input) else {
            tracing::error!("onboard: validation failed");
            return OnboardOutcome::failed("Validation failed");
        };
        // Somebody whose login is one of our own addresses gets its mailbox
        // with this workspace: it is their own, whatever was answered.
        match personal_mailbox::waiting_address(&self.master, &data.clerk_user_id).await {
            Ok(Some(_)) => data.audience = Some(Audience::Personal),
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, "onboard: could not read the caller's address");
                return OnboardOutcome::failed(SOMETHING_WRONG);
            }
        }
        let lock_key = format!("onboard:inflight:{}", data.clerk_user_id);
        let held = self.acquire_lock(&lock_key).await;
        let outcome = match self.run(&data).await {
            Ok(outcome) => outcome,
            Err(error) => {
                tracing::error!(%error, "onboard: failed");
                OnboardOutcome::failed(SOMETHING_WRONG)
            }
        };
        if held && let Some(cache) = &self.cache {
            let _ = cache.delete(&lock_key).await;
        }
        outcome
    }

    /// `acquireOnboardLock`: fails open.
    async fn acquire_lock(&self, key: &str) -> bool {
        let Some(cache) = &self.cache else {
            return false;
        };
        match cache.get(key).await {
            Ok(Some(_)) => {
                tracing::warn!("onboard: concurrent onboarding; waiting before dedupe");
                tokio::time::sleep(self.concurrency_pause).await;
                false
            }
            Ok(None) => cache
                .put(key, "1", Some(Duration::from_secs(120)))
                .await
                .is_ok(),
            Err(error) => {
                tracing::warn!(%error, "onboard: concurrency guard unavailable (proceeding)");
                false
            }
        }
    }

    async fn run(&self, data: &OnboardInput) -> Result<OnboardOutcome, Failure> {
        if !data.create_new_org
            && let Ok(memberships) = self.identity.user_memberships(&data.clerk_user_id, 1).await
            && let Some(existing) = memberships
                .into_iter()
                .find_map(|m| m.organization.map(|o| (o, m.role)))
        {
            let (org, role) = existing;
            self.update_existing_org(data, &org.id).await;
            return self
                .upsert_and_provision(data, &org.id, &org.slug, &role)
                .await;
        }

        let Some((org, org_slug)) = self
            .create_organization(
                &data.workspace_name,
                Some(&data.clerk_user_id),
                &data.org_metadata(),
            )
            .await?
        else {
            return Ok(OnboardOutcome::failed(ORG_FAILED));
        };
        self.upsert_and_provision(data, &org, &org_slug, "org:admin")
            .await
    }

    /// A new organization with a slug of `name` (a slug refusal is retried
    /// with a random suffix, then without one): its id and slug. `None` when
    /// the provider refused, which is logged.
    async fn create_organization(
        &self,
        name: &str,
        created_by: Option<&str>,
        metadata: &Value,
    ) -> Result<Option<(String, String)>, Failure> {
        let slug = pick_new_org_slug(&self.master, name).await?;
        for attempt in [Some(slug.clone()), Some(with_random_suffix(&slug)), None] {
            let request = NewOrganization {
                name: name.to_owned(),
                slug: attempt.clone(),
                created_by: created_by.map(str::to_owned),
                public_metadata: Some(metadata.clone()),
                private_metadata: None,
            };
            match self.identity.create_organization(&request).await {
                Ok(org) => {
                    let slug = org.slug.or(attempt).unwrap_or_default();
                    return Ok(Some((org.id, slug)));
                }
                Err(error) if attempt.is_some() && error.is_slug_error() => {
                    tracing::warn!(%error, "onboard: the provider refused the slug, retrying");
                }
                Err(error) => {
                    tracing::error!(%error, "onboard: failed to create the organization");
                    return Ok(None);
                }
            }
        }
        Ok(None)
    }

    /// A workspace a partner makes for its customer: nobody is a member until
    /// the owner accepts the invitation the provisioning job sends. Where
    /// WeldSuite collects, the owner starts the plan themselves, as in any
    /// new workspace, at the partner's price
    /// (`weldsuite_core_billing::resale`). `None` when the provider made no
    /// organization.
    pub(crate) async fn create_for_partner(
        &self,
        new: &PartnerWorkspace<'_>,
    ) -> Result<Option<String>, Failure> {
        let metadata = json!({ "country": new.country });
        let Some((org, org_slug)) = self.create_organization(new.name, None, &metadata).await?
        else {
            return Ok(None);
        };
        let workspace_id = match self.write_for_partner(new, &org, &org_slug).await {
            Ok(id) => id,
            Err(error) => {
                if let Err(error) = self.identity.delete_organization(&org).await {
                    tracing::warn!(%error, org, "partner: an organization without a workspace stays");
                }
                return Err(error.into());
            }
        };
        self.provision_for_partner(new, &workspace_id, &org, false)
            .await?;
        Ok(Some(workspace_id))
    }

    /// The workspace, its licence and the first line of its history, together.
    async fn write_for_partner(
        &self,
        new: &PartnerWorkspace<'_>,
        org: &str,
        org_slug: &str,
    ) -> Result<String, DbErr> {
        let workspace_id = weldsuite_kit::generate_id("ws");
        let base = if org_slug.is_empty() {
            slugify_workspace_name(new.name)
        } else {
            org_slug.to_owned()
        };
        let slug = resolve_unique_slug(&self.master, &base, &workspace_id).await?;
        let partner_pays = new.terms.collects_itself;
        let deletion = (!partner_pays && self.trial_required)
            .then(|| utc_now() + time::Duration::days(UNSTARTED_TRIAL_DAYS));
        let mut tx = self.master.begin().await.map_err(orm_error)?;
        {
            let db = OrmConn::new(&mut tx);
            workspaces::Entity::insert(workspaces::ActiveModel {
                id: Set(workspace_id.clone()),
                clerk_org_id: Set(Some(org.to_owned())),
                name: Set(new.name.to_owned()),
                slug: Set(slug),
                plan_id: Set(partner_pays.then(|| new.terms.plan_id().to_owned())),
                is_active: Set(true),
                paid_plan_required: Set(!partner_pays && self.trial_required),
                scheduled_deletion_at: Set(deletion),
                partner_id: Set(Some(new.partner_id.to_owned())),
                billing_mode: Set(if partner_pays { "partner" } else { "direct" }.to_owned()),
                ..Default::default()
            })
            .exec_without_returning(&db)
            .await?;
            new.terms
                .insert(&db, new.partner_id, &workspace_id, new.user_id)
                .await?;
            record_change(
                &db,
                new.partner_id,
                &workspace_id,
                new.user_id,
                "created the workspace",
                json!({ "ownerEmail": new.owner_email, "terms": new.terms.snapshot() }),
            )
            .await?;
            if let Some(request) = new.request_id {
                answer_request(&db, new.partner_id, request, &workspace_id).await?;
            }
        }
        tx.commit().await.map_err(orm_error)?;
        Ok(workspace_id)
    }

    /// Starts the provisioning job of a workspace a partner made; `retry`
    /// after a run that failed.
    pub(crate) async fn provision_for_partner(
        &self,
        new: &PartnerWorkspace<'_>,
        workspace_id: &str,
        org: &str,
        retry: bool,
    ) -> Result<(), Failure> {
        let payload = ProvisionPayload {
            workspace_id: workspace_id.to_owned(),
            workspace_name: Some(new.name.to_owned()),
            initial_member_user_id: String::new(),
            owner_invite: Some(OwnerInvite {
                email: new.owner_email.to_owned(),
                redirect_url: invitation_redirect_url(|name| std::env::var(name).ok(), org),
                invited_by_name: new.partner_name.to_owned(),
            }),
            initial_member: None,
            selected_apps: Some(new.terms.first_apps()),
            slug: None,
            seed_sample_data: None,
        };
        self.start_job(&payload, retry).await
    }

    /// `updateExistingClerkOrg`: the name, then the metadata (merged).
    /// Failures are logged; onboarding goes on.
    async fn update_existing_org(&self, data: &OnboardInput, org: &str) {
        let rename = OrganizationChanges {
            name: Some(data.workspace_name.clone()),
            ..OrganizationChanges::default()
        };
        if let Err(error) = self.identity.update_organization(org, &rename).await {
            tracing::warn!(%error, "onboard: could not rename the organization");
        }
        let metadata = data.org_metadata();
        if let Err(error) = self
            .identity
            .update_organization_metadata(org, Some(&metadata), None)
            .await
        {
            tracing::error!(%error, "onboard: could not update the organization's metadata");
        }
    }

    /// `upsertAndProvision`.
    async fn upsert_and_provision(
        &self,
        data: &OnboardInput,
        org: &str,
        org_slug: &str,
        role: &str,
    ) -> Result<OnboardOutcome, Failure> {
        let master = orm(&self.master);
        let existing: Option<WorkspaceRow> = workspaces::Entity::find()
            .select_only()
            .columns([
                workspaces::Column::Id,
                workspaces::Column::NeonProjectId,
                workspaces::Column::NeonRoleName,
                workspaces::Column::DatabaseProvisionedAt,
            ])
            .filter(workspaces::Column::ClerkOrgId.eq(org))
            .into_tuple()
            .one(&master)
            .await?;
        // A row that never finished provisioning starts it again (recovery).
        let workspace_id = if let Some((id, project, role_name, provisioned_at)) = existing {
            if project.is_some() && role_name.is_some() && provisioned_at.is_some() {
                self.record_membership(data, &id, role).await;
                return Ok(OnboardOutcome {
                    success: true,
                    workspace_id: Some(id),
                    clerk_org_id: Some(org.to_owned()),
                    already_provisioned: true,
                    ready: true,
                    error: None,
                });
            }
            let mut update = workspaces::Entity::update_many()
                .col_expr(
                    workspaces::Column::Name,
                    Expr::value(data.workspace_name.as_str()),
                )
                .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp());
            if let Some(audience) = data.audience {
                update =
                    update.col_expr(workspaces::Column::Audience, Expr::value(audience.stored()));
            }
            update
                .filter(workspaces::Column::Id.eq(&id))
                .exec(&master)
                .await?;
            (id, true)
        } else {
            (self.create_workspace_row(data, org, org_slug).await?, false)
        };
        let (workspace_id, restart) = workspace_id;
        self.record_membership(data, &workspace_id, role).await;
        self.start_provisioning(data, &workspace_id, org_slug, restart)
            .await?;
        Ok(OnboardOutcome {
            success: true,
            workspace_id: Some(workspace_id),
            clerk_org_id: Some(org.to_owned()),
            already_provisioned: false,
            ready: false,
            error: None,
        })
    }

    /// `createWorkspaceRow`. Where plans are billed: no plan, a paid plan
    /// required, and deleted in [`UNSTARTED_TRIAL_DAYS`] days unless a trial
    /// starts (starting one clears it). Elsewhere: on the Free plan, with the
    /// plan's seat cap synced to the organization (in the background,
    /// failures logged).
    async fn create_workspace_row(
        &self,
        data: &OnboardInput,
        org: &str,
        org_slug: &str,
    ) -> Result<String, Failure> {
        let master = orm(&self.master);
        let plan: Option<(String, Option<i32>)> = if self.trial_required {
            None
        } else {
            plans::Entity::find()
                .select_only()
                .columns([plans::Column::Id, plans::Column::MaxUsers])
                .filter(plans::Column::Slug.eq(DEFAULT_PLAN_SLUG))
                .filter(plans::Column::DeletedAt.is_null())
                .into_tuple()
                .one(&master)
                .await?
        };
        let deletion = self
            .trial_required
            .then(|| utc_now() + time::Duration::days(UNSTARTED_TRIAL_DAYS));
        let workspace_id = weldsuite_kit::generate_id("ws");
        let base = if org_slug.is_empty() {
            slugify_workspace_name(&data.workspace_name)
        } else {
            org_slug.to_owned()
        };
        let slug = resolve_unique_slug(&self.master, &base, &workspace_id).await?;
        workspaces::Entity::insert(workspaces::ActiveModel {
            id: Set(workspace_id.clone()),
            clerk_org_id: Set(Some(org.to_owned())),
            name: Set(data.workspace_name.clone()),
            slug: Set(slug),
            plan_id: Set(plan.as_ref().map(|(id, _)| id.clone())),
            is_active: Set(true),
            paid_plan_required: Set(self.trial_required),
            scheduled_deletion_at: Set(deletion),
            audience: Set(data.audience.and_then(Audience::stored)),
            ..Default::default()
        })
        .exec_without_returning(&master)
        .await?;
        tracing::info!(
            workspace_id,
            org,
            trial_required = self.trial_required,
            "onboard: created the workspace"
        );
        if let Some(max) = plan.and_then(|(_, max)| max).filter(|max| *max > 0) {
            let identity = Arc::clone(&self.identity);
            let org = org.to_owned();
            tokio::spawn(async move {
                let cap = OrganizationChanges {
                    max_memberships: Some(i64::from(max)),
                    ..OrganizationChanges::default()
                };
                if let Err(error) = identity.update_organization(&org, &cap).await {
                    tracing::warn!(%error, "onboard: could not set the seat cap (non-blocking)");
                }
            });
        }
        Ok(workspace_id)
    }

    /// The caller's master rows, written now instead of by the identity
    /// sync: `users` (from the provider's profile, else what onboarding
    /// knows) and `user_workspaces`. Failures are logged: the sync writes
    /// them a minute later.
    async fn record_membership(&self, data: &OnboardInput, workspace_id: &str, role: &str) {
        let profile = self.identity.user_profile(&data.clerk_user_id).await.ok();
        let member = data.initial_member.clone().unwrap_or_default();
        let email = profile
            .as_ref()
            .and_then(|p| p.primary_email().map(str::to_owned))
            .or(member.email)
            .unwrap_or_default();
        let written = async {
            users::Entity::insert(users::ActiveModel {
                id: Set(data.clerk_user_id.clone()),
                email: Set(email),
                first_name: Set(profile.as_ref().and_then(|p| p.first_name.clone())),
                last_name: Set(profile.as_ref().and_then(|p| p.last_name.clone())),
                image_url: Set(profile
                    .as_ref()
                    .and_then(|p| p.image_url.clone())
                    .or(member.picture)),
                ..Default::default()
            })
            .on_conflict(
                OnConflict::column(users::Column::Id)
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(&orm(&self.master))
            .await?;
            upsert_user_workspace(&self.master, &data.clerk_user_id, workspace_id, None, role).await
        };
        if let Err(error) = written.await {
            tracing::warn!(%error, workspace_id, "onboard: could not record the membership yet");
        }
    }

    /// Start (or restart) the provisioning job. A failure to start is
    /// recorded as `failed` so the onboarding screen offers a retry.
    pub(crate) async fn start_provisioning(
        &self,
        data: &OnboardInput,
        workspace_id: &str,
        slug: &str,
        retry: bool,
    ) -> Result<(), Failure> {
        let payload = ProvisionPayload {
            workspace_id: workspace_id.to_owned(),
            workspace_name: Some(data.workspace_name.clone()),
            initial_member_user_id: data.clerk_user_id.clone(),
            owner_invite: None,
            initial_member: data.initial_member.clone(),
            selected_apps: data.selected_apps.clone(),
            slug: Some(slug.to_owned()).filter(|s| !s.is_empty()),
            seed_sample_data: data.seed_sample_data,
        };
        self.start_job(&payload, retry).await
    }

    async fn start_job(&self, payload: &ProvisionPayload, retry: bool) -> Result<(), Failure> {
        let workspace_id = payload.workspace_id.as_str();
        // One run per key: the first start is keyed by the workspace; a retry
        // after a failed run needs a key of its own.
        let key = if retry {
            format!(
                "provision-{workspace_id}-{}",
                time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000
            )
        } else {
            format!("provision-{workspace_id}")
        };
        let started = match JobRequest::new(PROVISION_JOB, key, payload) {
            Ok(request) => self.jobs.start(request).await,
            Err(error) => Err(error),
        };
        if let Err(error) = started {
            let message: String = format!("{error}").chars().take(1000).collect();
            tracing::error!(%error, workspace_id, "onboard: provisioning failed to start");
            workspaces::Entity::update_many()
                .col_expr(
                    workspaces::Column::ProvisioningStatus,
                    Expr::value("failed"),
                )
                .col_expr(workspaces::Column::ProvisioningError, Expr::value(message))
                .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
                .filter(workspaces::Column::Id.eq(workspace_id))
                .exec(&orm(&self.master))
                .await?;
        }
        Ok(())
    }
}

/// `upsertMasterUserWorkspace`: the master membership row, active. An
/// existing row keeps its membership id when none is given, and its
/// `joined_at`.
pub(crate) async fn upsert_user_workspace(
    master: &PgPool,
    user_id: &str,
    workspace_id: &str,
    membership_id: Option<&str>,
    role: &str,
) -> Result<(), DbErr> {
    use user_workspaces::Column;
    let excluded = |column: Column| Expr::col((Alias::new("excluded"), column));
    let current = |column: Column| Expr::col((user_workspaces::Entity, column));
    let merge = OnConflict::columns([Column::UserId, Column::WorkspaceId])
        .value(
            Column::ClerkMembershipId,
            Func::coalesce([
                excluded(Column::ClerkMembershipId),
                current(Column::ClerkMembershipId),
            ]),
        )
        .value(Column::Role, excluded(Column::Role))
        // The value as the `membership_status` enum.
        .value(
            Column::Status,
            Column::Status.save_as(Expr::value(MembershipStatus::ACTIVE)),
        )
        .value(
            Column::JoinedAt,
            Func::coalesce([current(Column::JoinedAt), excluded(Column::JoinedAt)]),
        )
        .value(Column::UpdatedAt, Expr::current_timestamp())
        .to_owned();
    user_workspaces::Entity::insert(user_workspaces::ActiveModel {
        id: Set(weldsuite_kit::generate_id("uw")),
        user_id: Set(user_id.to_owned()),
        workspace_id: Set(workspace_id.to_owned()),
        clerk_membership_id: Set(membership_id.map(str::to_owned)),
        role: Set(role.to_owned()),
        status: Set(MembershipStatus::ACTIVE),
        joined_at: Set(Some(utc_now())),
        ..Default::default()
    })
    .on_conflict(merge)
    .exec_without_returning(&orm(master))
    .await
    .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_ad_source_keeps_its_known_parts_and_never_fails_the_sign_up() {
        let parse = |source: Value| {
            OnboardInput::parse(&json!({
                "clerkUserId": "user_1",
                "workspaceName": "Acme",
                "adSource": source,
            }))
            .expect("valid")
            .org_metadata()
        };
        assert_eq!(
            parse(
                json!({ "source": " google ", "campaign": "crm-nl", "term": "", "medium": 3, "x": "y" })
            ),
            json!({ "adSource": { "source": "google", "campaign": "crm-nl" } })
        );
        assert_eq!(
            parse(json!({ "campaign": "é".repeat(300) }))["adSource"]["campaign"],
            json!("é".repeat(AD_SOURCE_MAX_CHARS))
        );
        for nothing in [json!("google"), json!({}), json!({ "x": "y" }), Value::Null] {
            assert_eq!(parse(nothing), json!({}));
        }
    }

    #[test]
    fn the_input_follows_the_onboard_schema() {
        let parsed = OnboardInput::parse(&json!({
            "clerkUserId": "user_1",
            "workspaceName": "Acme",
            "firstName": "Ana",
            "selectedApps": ["crm"],
            "initialMember": { "email": "a@b.test", "name": "Ana" },
            "createNewOrg": true,
        }))
        .expect("valid");
        assert!(parsed.create_new_org);
        assert_eq!(parsed.selected_apps, Some(vec!["crm".to_owned()]));
        assert_eq!(parsed.org_metadata(), json!({ "selectedApps": ["crm"] }));
        assert_eq!(parsed.audience, None);
        for (text, audience, stored) in [
            ("work", Audience::Work, None),
            ("personal", Audience::Personal, Some("personal".to_owned())),
        ] {
            let parsed = OnboardInput::parse(&json!({
                "clerkUserId": "u", "workspaceName": "A", "audience": text,
            }))
            .expect("valid");
            assert_eq!(parsed.audience, Some(audience));
            assert_eq!(audience.stored(), stored);
        }
        for invalid in [
            json!(null),
            json!({ "clerkUserId": "u", "workspaceName": "" }),
            json!({ "clerkUserId": "u" }),
            json!({ "clerkUserId": "u", "workspaceName": "A", "region": 1 }),
            json!({ "clerkUserId": "u", "workspaceName": "A", "selectedApps": [1] }),
            json!({ "clerkUserId": "u", "workspaceName": "A", "productUpdates": "yes" }),
            json!({ "clerkUserId": "u", "workspaceName": "A", "audience": "family" }),
        ] {
            assert_eq!(OnboardInput::parse(&invalid), None, "{invalid}");
        }
    }
}
