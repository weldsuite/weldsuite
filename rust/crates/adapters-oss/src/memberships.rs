//! WeldSuite's own workspaces, memberships and invitations behind the
//! `Identity` port: membership mode (ADR SEC-012, self-hosted plan E1). The
//! provider only authenticates people; who belongs to which workspace, with
//! which role, and who is invited is kept in WeldSuite's master database.
//! Both adapters for such a provider share this: WeldID's
//! ([`crate::WeldIdIdentity`]) and any OIDC provider's
//! ([`crate::OidcIdentity`]). They differ only in where they learn who a
//! person is: WeldID's admin API, or the person's own token.
//!
//! | Port call | Served by |
//! |---|---|
//! | `organization`, `memberships`, `user_memberships`, `add_membership`, `set_membership_role`, `remove_membership` | the master `workspaces`, `user_workspaces`, `users` |
//! | `create_organization` | nothing at the provider: a new organization id (`org_…`) for `workspaces.clerk_org_id`, after checking the slug is free |
//! | `update_organization` | nothing: the routes write `workspaces` themselves, and the membership cap is WeldSuite's own seat check |
//! | `delete_organization` | the workspace's `user_workspaces` rows (the route marks the workspace deleted; the `workspace-teardown` sweep drops its database) |
//! | `invitations`, `invitation`, `invite`, `revoke_invitation`, `find_invitation` | the master `workspace_invitations`: one pending invitation per address and workspace, open [`INVITATION_DAYS`] days. `invite` emails it in WeldSuite's template (the platform's `/invite` with `invitation_id`) |
//! | `accept_invitation` | the invitee's address must be verified and the invited one; then `user_workspaces` gets the membership in the statement that marks the invitation accepted |
//!
//! An organization reference (`org`) is what the session layer puts in
//! `org_id`: a workspace's `clerk_org_id`, else its `id`; both are accepted.

use std::sync::Arc;

use aws_lc_rs::rand::{SecureRandom, SystemRandom};
use sea_orm::sea_query::{Alias, Expr, Func, OnConflict, Query};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, FromQueryResult,
    JoinType, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Select,
};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use unicode_normalization::UnicodeNormalization;
use weldsuite_db::{OrmConn, PgPool, is_unique_violation, orm, orm_error, utc_now};
use weldsuite_ports::{
    IdentityError, IdentityResult, Invitation, InvitationEmail, InvitationMailer, ListPage,
    Listing, MemberUser, Membership, NewInvitation, NewMembership, NewOrganization, Organization,
    OrganizationRef, UserProfile,
};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{user_workspaces, users, workspace_invitations, workspaces};

use crate::zitadel::person_name;

/// How long an invitation stays open. Resending makes a new one.
pub const INVITATION_DAYS: i32 = 14;

/// The refusal codes of `Identity::accept_invitation`.
pub const INVITATION_EXPIRED: &str = "invitation_expired";
pub const INVITATION_EMAIL_MISMATCH: &str = "invitation_email_mismatch";
pub const INVITATION_EMAIL_UNVERIFIED: &str = "invitation_email_unverified";

pub(crate) fn not_found() -> IdentityError {
    IdentityError::Rejected {
        status: 404,
        code: Some("not_found".to_owned()),
        message: None,
        body: None,
    }
}

pub(crate) fn database(error: &DbErr) -> IdentityError {
    IdentityError::Unavailable(format!("master database: {error}"))
}

pub(crate) fn refused(status: u16, code: &str, message: &str) -> IdentityError {
    IdentityError::Rejected {
        status,
        code: Some(code.to_owned()),
        message: Some(message.to_owned()),
        body: None,
    }
}

/// An address as WeldID compares them: NFKC, then lowercase, trimmed.
pub(crate) fn normalize_email(email: &str) -> String {
    email.trim().nfkc().collect::<String>().to_lowercase()
}

/// `inv_` and 26 Crockford base32 characters of 128 random bits: the
/// invitation's id and the token in its link.
fn invitation_id() -> IdentityResult<String> {
    const ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
    let mut bytes = [0_u8; 17];
    SystemRandom::new()
        .fill(&mut bytes[..16])
        .map_err(|_| IdentityError::Unavailable("no randomness for an invitation id".into()))?;
    // 26 groups of 5 bits from the 128 (the last group is zero-padded).
    let mut id = String::from("inv_");
    for group in 0..26 {
        let bit = group * 5;
        let pair = (u16::from(bytes[bit / 8]) << 8) | u16::from(bytes[bit / 8 + 1]);
        let index = (pair >> (11 - bit % 8)) & 0x1f;
        id.push(char::from(ALPHABET[usize::from(index)]));
    }
    Ok(id)
}

/// The invitation link: the platform's `/invite` (`redirect_url`) with the
/// invitation, the invited address and the workspace's name added.
fn accept_link(redirect_url: &str, id: &str, email: &str, workspace_name: &str) -> Option<String> {
    let mut url = reqwest::Url::parse(redirect_url).ok()?;
    url.query_pairs_mut()
        .append_pair("invitation_id", id)
        .append_pair("email", email)
        .append_pair("org_name", workspace_name);
    Some(url.into())
}

/// `(extract(epoch from <column>) * 1000)::bigint`: milliseconds since the
/// epoch of a moment Postgres holds to the microsecond, rounded half away
/// from zero as Postgres casts `numeric` to `bigint`.
fn epoch_ms(at: OffsetDateTime) -> i64 {
    let micros = at.unix_timestamp() * 1_000_000 + i64::from(at.microsecond());
    if micros >= 0 {
        (micros + 500) / 1000
    } else {
        (micros - 500) / 1000
    }
}

/// The same for a `timestamp` column, whose epoch is taken as UTC.
fn timestamp_epoch_ms(at: PrimitiveDateTime) -> i64 {
    epoch_ms(at.assume_utc())
}

/// `coalesce(w.clerk_org_id, w.id)`: the organization id the session layer
/// knows a workspace by.
fn organization_id() -> Expr {
    Func::coalesce([
        Expr::col((workspaces::Entity, workspaces::Column::ClerkOrgId)),
        Expr::col((workspaces::Entity, workspaces::Column::Id)),
    ])
    .into()
}

/// A workspace as the organization calls see it.
#[derive(FromQueryResult)]
pub(crate) struct WorkspaceRow {
    pub(crate) id: String,
    pub(crate) org: String,
    pub(crate) name: String,
    pub(crate) slug: Option<String>,
}

/// A membership with its user and workspace.
#[derive(FromQueryResult)]
struct MemberRow {
    id: String,
    role: String,
    created_at: PrimitiveDateTime,
    user_id: String,
    email: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    image_url: Option<String>,
    org: String,
    org_name: String,
    org_slug: Option<String>,
}

/// Active memberships (`user_workspaces`) with their workspace and, when
/// WeldSuite has it, their user, oldest first.
fn active_members() -> Select<user_workspaces::Entity> {
    use user_workspaces::Column;
    user_workspaces::Entity::find()
        .select_only()
        .columns([Column::Id, Column::Role, Column::CreatedAt, Column::UserId])
        .column_as(users::Column::Email, "email")
        .column_as(users::Column::FirstName, "first_name")
        .column_as(users::Column::LastName, "last_name")
        .column_as(users::Column::ImageUrl, "image_url")
        .column_as(organization_id(), "org")
        .column_as(workspaces::Column::Name, "org_name")
        .column_as(workspaces::Column::Slug, "org_slug")
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(workspaces::Entity)
                .from(Column::WorkspaceId)
                .to(workspaces::Column::Id)
                .into(),
        )
        .join(
            JoinType::LeftJoin,
            user_workspaces::Entity::belongs_to(users::Entity)
                .from(Column::UserId)
                .to(users::Column::Id)
                .into(),
        )
        .filter(Column::Status.eq(MembershipStatus::ACTIVE))
        .order_by_asc(Column::CreatedAt)
        .order_by_asc(Column::Id)
}

impl MemberRow {
    fn into_membership(self, with_organization: bool) -> Membership {
        Membership {
            id: self.id,
            role: self.role,
            created_at: Some(timestamp_epoch_ms(self.created_at)),
            // Not kept: a guest is marked in the tenant database.
            public_metadata: Value::Null,
            user: MemberUser {
                user_id: self.user_id,
                first_name: self.first_name,
                last_name: self.last_name,
                identifier: self.email.unwrap_or_default(),
                image_url: self.image_url,
            },
            organization: with_organization.then(|| OrganizationRef {
                id: self.org,
                name: self.org_name,
                slug: self.org_slug.unwrap_or_default(),
            }),
        }
    }
}

/// Who accepts an invitation, as the adapter learned it: their profile, and
/// their address when the provider verified it.
pub(crate) struct Invitee {
    pub(crate) profile: UserProfile,
    pub(crate) verified_email: Option<String>,
}

/// WeldSuite's own workspaces, memberships and invitations (see the module
/// docs).
pub(crate) struct MasterMemberships {
    master: PgPool,
    mailer: Option<Arc<dyn InvitationMailer>>,
    /// The adapter's name in log lines (`weldid`, `oidc`).
    provider: &'static str,
}

impl MasterMemberships {
    pub(crate) fn new(
        master: PgPool,
        mailer: Option<Arc<dyn InvitationMailer>>,
        provider: &'static str,
    ) -> Self {
        Self {
            master,
            mailer,
            provider,
        }
    }

    pub(crate) fn master(&self) -> &PgPool {
        &self.master
    }

    /// The workspace `org` names (its organization id or its id); a deleted
    /// one only when `deleted` asks.
    async fn workspace(&self, org: &str, deleted: bool) -> IdentityResult<Option<WorkspaceRow>> {
        use sea_orm::ExprTrait as _;
        use workspaces::Column;
        let mut query = workspaces::Entity::find()
            .select_only()
            .column(Column::Id)
            .column_as(organization_id(), "org")
            .columns([Column::Name, Column::Slug])
            .filter(
                Condition::any()
                    .add(Column::Id.eq(org))
                    .add(Column::ClerkOrgId.eq(org)),
            );
        if !deleted {
            query = query.filter(Column::DeletedAt.is_null());
        }
        // The workspace whose id it is before one whose organization id it is.
        query
            .order_by_desc(Expr::col((workspaces::Entity, Column::Id)).eq(org))
            .into_model()
            .one(&orm(&self.master))
            .await
            .map_err(|error| database(&error))
    }

    pub(crate) async fn live_workspace(&self, org: &str) -> IdentityResult<WorkspaceRow> {
        self.workspace(org, false).await?.ok_or_else(not_found)
    }

    pub(crate) async fn organization(&self, org: &str) -> IdentityResult<Organization> {
        let workspace = self.live_workspace(org).await?;
        Ok(Organization {
            id: workspace.org,
            name: workspace.name,
            slug: workspace.slug,
            // The seat limit is WeldSuite's own check, not a provider cap.
            max_memberships: None,
            public_metadata: Value::Null,
            private_metadata: Value::Null,
        })
    }

    pub(crate) async fn update_organization(&self, org: &str) -> IdentityResult<()> {
        // The routes wrote `workspaces` already; nothing is kept elsewhere.
        self.live_workspace(org).await.map(drop)
    }

    pub(crate) async fn delete_organization(&self, org: &str) -> IdentityResult<()> {
        let workspace = self.workspace(org, true).await?.ok_or_else(not_found)?;
        user_workspaces::Entity::delete_many()
            .filter(user_workspaces::Column::WorkspaceId.eq(workspace.id.as_str()))
            .exec(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        tracing::info!(
            provider = self.provider,
            workspace_id = workspace.id,
            "the workspace's memberships are removed"
        );
        Ok(())
    }

    pub(crate) async fn memberships(
        &self,
        org: &str,
        page: ListPage,
    ) -> IdentityResult<Listing<Membership>> {
        use user_workspaces::Column;
        let workspace = self.live_workspace(org).await?;
        let db = orm(&self.master);
        let rows: Vec<MemberRow> = active_members()
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .limit(page.limit.map(u64::from))
            .offset(u64::from(page.offset.unwrap_or(0)))
            .into_model()
            .all(&db)
            .await
            .map_err(|error| database(&error))?;
        let total = user_workspaces::Entity::find()
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .filter(Column::Status.eq(MembershipStatus::ACTIVE))
            .count(&db)
            .await
            .map_err(|error| database(&error))?;
        Ok(Listing {
            data: rows
                .into_iter()
                .map(|row| row.into_membership(false))
                .collect(),
            total_count: Some(total),
        })
    }

    pub(crate) async fn user_memberships(
        &self,
        user_id: &str,
        limit: u32,
    ) -> IdentityResult<Vec<Membership>> {
        let rows: Vec<MemberRow> = active_members()
            .filter(user_workspaces::Column::UserId.eq(user_id))
            .filter(workspaces::Column::DeletedAt.is_null())
            .limit(u64::from(limit))
            .into_model()
            .all(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        Ok(rows
            .into_iter()
            .map(|row| row.into_membership(true))
            .collect())
    }

    /// Whether WeldSuite has a `users` row for this user.
    pub(crate) async fn user_known(&self, user_id: &str) -> IdentityResult<bool> {
        let known: Option<String> = users::Entity::find_by_id(user_id.to_owned())
            .select_only()
            .column(users::Column::Id)
            .into_tuple()
            .one(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        Ok(known.is_some())
    }

    /// The master `users` row a membership hangs from, from `profile`; an
    /// existing row is kept as it is.
    pub(crate) async fn insert_user(
        &self,
        user_id: &str,
        profile: &UserProfile,
    ) -> IdentityResult<()> {
        users::Entity::insert(users::ActiveModel {
            id: Set(user_id.to_owned()),
            email: Set(profile.primary_email().unwrap_or_default().to_owned()),
            first_name: Set(profile.first_name.clone()),
            last_name: Set(profile.last_name.clone()),
            image_url: Set(profile.image_url.clone()),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::column(users::Column::Id)
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&orm(&self.master))
        .await
        .map_err(|error| database(&error))
        .map(drop)
    }

    /// The membership, made (or reactivated) once the workspace is live and
    /// the user isn't an active member yet; `ensure_user` makes sure the
    /// user has a `users` row first.
    pub(crate) async fn add_membership<F, Fut>(
        &self,
        org: &str,
        membership: &NewMembership,
        ensure_user: F,
    ) -> IdentityResult<Membership>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = IdentityResult<()>>,
    {
        use user_workspaces::Column;
        let workspace = self.live_workspace(org).await?;
        let status: Option<MembershipStatus> = user_workspaces::Entity::find()
            .select_only()
            .column(Column::Status)
            .filter(Column::UserId.eq(membership.user_id.as_str()))
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .into_tuple()
            .one(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        if status == Some(MembershipStatus::ACTIVE) {
            return Err(IdentityError::Rejected {
                status: 400,
                code: Some("already_a_member_in_organization".to_owned()),
                message: None,
                body: None,
            });
        }
        ensure_user().await?;
        let excluded = |column: Column| Expr::col((Alias::new("excluded"), column));
        let current = |column: Column| Expr::col((user_workspaces::Entity, column));
        let rejoin = OnConflict::columns([Column::UserId, Column::WorkspaceId])
            .update_column(Column::Role)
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
        let id = user_workspaces::Entity::insert(user_workspaces::ActiveModel {
            id: Set(weldsuite_kit::generate_id("uw")),
            user_id: Set(membership.user_id.clone()),
            workspace_id: Set(workspace.id.clone()),
            role: Set(membership.role.clone()),
            status: Set(MembershipStatus::ACTIVE),
            joined_at: Set(Some(utc_now())),
            ..Default::default()
        })
        .on_conflict(rejoin)
        .exec_with_returning(&orm(&self.master))
        .await
        .map_err(|error| database(&error))?
        .id;
        Ok(Membership {
            id,
            role: membership.role.clone(),
            created_at: None,
            public_metadata: membership.public_metadata.clone().unwrap_or(Value::Null),
            user: MemberUser {
                user_id: membership.user_id.clone(),
                ..MemberUser::default()
            },
            organization: None,
        })
    }

    pub(crate) async fn set_membership_role(
        &self,
        org: &str,
        user_id: &str,
        role: &str,
    ) -> IdentityResult<()> {
        use user_workspaces::Column;
        let workspace = self.live_workspace(org).await?;
        let changed = user_workspaces::Entity::update_many()
            .col_expr(Column::Role, Expr::value(role))
            .col_expr(Column::UpdatedAt, Expr::current_timestamp())
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .filter(Column::UserId.eq(user_id))
            .filter(Column::Status.eq(MembershipStatus::ACTIVE))
            .exec(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        if changed.rows_affected == 0 {
            return Err(not_found());
        }
        Ok(())
    }

    pub(crate) async fn remove_membership(&self, org: &str, user_id: &str) -> IdentityResult<()> {
        use user_workspaces::Column;
        let workspace = self.live_workspace(org).await?;
        let removed = user_workspaces::Entity::delete_many()
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .filter(Column::UserId.eq(user_id))
            .exec(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        if removed.rows_affected == 0 {
            return Err(not_found());
        }
        Ok(())
    }

    /// No provider organization: a fresh id for `workspaces.clerk_org_id`,
    /// once the slug (when one is asked for) is free. Onboarding writes the
    /// workspace and its creator's membership itself.
    pub(crate) async fn create_organization(
        &self,
        organization: &NewOrganization,
    ) -> IdentityResult<Organization> {
        if let Some(slug) = &organization.slug {
            let taken: Option<String> = workspaces::Entity::find()
                .select_only()
                .column(workspaces::Column::Id)
                .filter(workspaces::Column::Slug.eq(slug.as_str()))
                .into_tuple()
                .one(&orm(&self.master))
                .await
                .map_err(|error| database(&error))?;
            if taken.is_some() {
                return Err(IdentityError::Rejected {
                    status: 422,
                    code: Some("form_identifier_exists".to_owned()),
                    message: Some("That slug is taken.".to_owned()),
                    body: None,
                });
            }
        }
        Ok(Organization {
            id: weldsuite_kit::generate_id("org"),
            name: organization.name.clone(),
            slug: organization.slug.clone(),
            max_memberships: None,
            public_metadata: organization.public_metadata.clone().unwrap_or(Value::Null),
            private_metadata: organization.private_metadata.clone().unwrap_or(Value::Null),
        })
    }

    // ── invitations (master `workspace_invitations`) ───────────────────

    pub(crate) async fn invitations(
        &self,
        org: &str,
        status: Option<&str>,
        page: ListPage,
    ) -> IdentityResult<Listing<Invitation>> {
        use sea_orm::ExprTrait as _;
        use workspace_invitations::Column;
        let workspace = self.live_workspace(org).await?;
        let mut filter = Condition::all().add(Column::WorkspaceId.eq(workspace.id.as_str()));
        if let Some(status) = status {
            filter = filter.add(invitation_status().eq(status));
        }
        let db = orm(&self.master);
        let rows: Vec<InvitationRow> = invitation_rows()
            .filter(filter.clone())
            .order_by_desc(Column::CreatedAt)
            .order_by_asc(Column::Id)
            .limit(page.limit.map(u64::from))
            .offset(u64::from(page.offset.unwrap_or(0)))
            .into_model()
            .all(&db)
            .await
            .map_err(|error| database(&error))?;
        let total = workspace_invitations::Entity::find()
            .filter(filter)
            .count(&db)
            .await
            .map_err(|error| database(&error))?;
        Ok(Listing {
            data: rows
                .into_iter()
                .map(InvitationRow::into_invitation)
                .collect(),
            total_count: Some(total),
        })
    }

    pub(crate) async fn invitation(
        &self,
        org: &str,
        invitation_id: &str,
    ) -> IdentityResult<Invitation> {
        use workspace_invitations::Column;
        let workspace = self.live_workspace(org).await?;
        let row: Option<InvitationRow> = invitation_rows()
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .filter(Column::Id.eq(invitation_id))
            .into_model()
            .one(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        row.map(InvitationRow::into_invitation)
            .ok_or_else(not_found)
    }

    /// Records the invitation, then emails it. An expired invitation to the
    /// same address is revoked first, so it doesn't block a new one; a
    /// pending one is a `duplicate_record` refusal (the route's conflict).
    pub(crate) async fn invite(
        &self,
        org: &str,
        invitation: &NewInvitation,
    ) -> IdentityResult<Invitation> {
        let workspace = self.live_workspace(org).await?;
        let email = invitation.email_address.trim();
        if email.is_empty() {
            return Err(refused(
                422,
                "form_param_missing",
                "An email address is required.",
            ));
        }
        let normalized = normalize_email(email);
        let id = invitation_id()?;
        let mut tx = self
            .master
            .begin()
            .await
            .map_err(|error| database(&orm_error(error)))?;
        let inserted = {
            let db = OrmConn::new(&mut tx);
            revoke_expired(&db, &workspace.id, &normalized)
                .await
                .map_err(|error| database(&error))?;
            let new = NewInvitationRow {
                id: &id,
                workspace_id: &workspace.id,
                email,
                normalized: &normalized,
                invitation,
            };
            insert_invitation(&db, &new).await
        };
        let row = match inserted {
            Ok(row) => row,
            Err(error) if is_unique_violation(&error) => {
                return Err(refused(
                    422,
                    "duplicate_record",
                    "An invitation for this email address is already pending.",
                ));
            }
            Err(error) => return Err(database(&error)),
        };
        tx.commit()
            .await
            .map_err(|error| database(&orm_error(error)))?;
        self.send_invitation_email(&workspace, invitation, &row)
            .await;
        Ok(row.into_invitation())
    }

    /// WeldSuite's invitation email; a failure is logged, the invitation
    /// stays (resending sends it again).
    async fn send_invitation_email(
        &self,
        workspace: &WorkspaceRow,
        invitation: &NewInvitation,
        row: &InvitationRow,
    ) {
        let Some(mailer) = &self.mailer else {
            tracing::warn!(
                provider = self.provider,
                "no invitation mailer, the invitation is not emailed"
            );
            return;
        };
        let Some(accept_url) = invitation
            .redirect_url
            .as_deref()
            .and_then(|url| accept_link(url, &row.id, &row.email, &workspace.name))
        else {
            tracing::error!(
                provider = self.provider,
                "no invitation link (redirect_url), the invitation is not emailed"
            );
            return;
        };
        let (inviter_name, inviter_email) = self.inviter(invitation).await;
        let message = InvitationEmail {
            to: row.email.clone(),
            inviter_name,
            inviter_email,
            workspace_name: Some(workspace.name.clone()).filter(|name| !name.is_empty()),
            role: row.role.clone(),
            accept_url,
        };
        if let Err(error) = mailer.send(&message).await {
            tracing::error!(%error, provider = self.provider, "invitation email not sent");
        }
    }

    /// The inviter's name and address for the email, from WeldSuite's
    /// `users` (a name in `invitedByName` metadata before the address).
    async fn inviter(&self, invitation: &NewInvitation) -> (Option<String>, Option<String>) {
        let named = invitation
            .public_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("invitedByName"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_owned);
        let Some(user_id) = invitation
            .invited_by
            .as_deref()
            .or(invitation.inviter_user_id.as_deref())
        else {
            return (named, None);
        };
        let found: Result<Option<Inviter>, DbErr> = users::Entity::find_by_id(user_id.to_owned())
            .select_only()
            .columns([
                users::Column::FirstName,
                users::Column::LastName,
                users::Column::Email,
            ])
            .into_tuple()
            .one(&orm(&self.master))
            .await;
        match found {
            Ok(Some((first, last, email))) => {
                let email = email.filter(|email| !email.is_empty());
                let name = person_name(first.as_deref(), last.as_deref());
                (name.or(named).or_else(|| email.clone()), email)
            }
            Ok(None) => (named, None),
            Err(error) => {
                tracing::warn!(%error, provider = self.provider, "inviter not read for the invitation");
                (named, None)
            }
        }
    }

    pub(crate) async fn revoke_invitation(
        &self,
        org: &str,
        invitation_id: &str,
    ) -> IdentityResult<()> {
        use workspace_invitations::Column;
        let workspace = self.live_workspace(org).await?;
        let revoked = workspace_invitations::Entity::update_many()
            .col_expr(Column::Status, Expr::value("revoked"))
            .col_expr(Column::RevokedAt, Expr::current_timestamp())
            .filter(Column::WorkspaceId.eq(workspace.id.as_str()))
            .filter(Column::Id.eq(invitation_id))
            .filter(Column::Status.eq("pending"))
            .exec(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        if revoked.rows_affected == 0 {
            return Err(not_found());
        }
        Ok(())
    }

    pub(crate) async fn find_invitation(
        &self,
        invitation_id: &str,
    ) -> IdentityResult<(OrganizationRef, Invitation)> {
        let found: Option<FoundInvitation> = invitation_rows()
            .column_as(organization_id(), "org")
            .column_as(workspaces::Column::Name, "org_name")
            .column_as(workspaces::Column::Slug, "org_slug")
            .join(JoinType::InnerJoin, live_workspace_of_invitation())
            .filter(workspaces::Column::DeletedAt.is_null())
            .filter(workspace_invitations::Column::Id.eq(invitation_id))
            .into_model()
            .one(&orm(&self.master))
            .await
            .map_err(|error| database(&error))?;
        let found = found.ok_or_else(not_found)?;
        Ok((
            OrganizationRef {
                id: found.org,
                name: found.org_name,
                slug: found.org_slug.unwrap_or_default(),
            },
            found.invitation.into_invitation(),
        ))
    }

    /// Membership mode's acceptance: the invitation must be pending and
    /// unexpired, its workspace live, and the invitee's address (`invitee`,
    /// asked only once the invitation checks out) verified and the invited
    /// one. The membership is made in the same statement that marks the
    /// invitation accepted, so two acceptances can't both win. An active
    /// member keeps their role.
    pub(crate) async fn accept_invitation<F, Fut>(
        &self,
        invitation_id: &str,
        user_id: &str,
        invitee: F,
    ) -> IdentityResult<Membership>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = IdentityResult<Invitee>>,
    {
        let state = self
            .invitation_state(invitation_id)
            .await
            .map_err(|error| database(&error))?;
        let Some((status, expired, invited_address, workspace_id)) = state else {
            return Err(not_found());
        };
        if status != "pending" {
            return Err(not_found());
        }
        if expired {
            return Err(refused(
                410,
                INVITATION_EXPIRED,
                "This invitation has expired.",
            ));
        }
        let Invitee {
            profile,
            verified_email,
        } = invitee().await?;
        let Some(email) = verified_email else {
            return Err(refused(
                403,
                INVITATION_EMAIL_UNVERIFIED,
                "Verify your email address before accepting the invitation.",
            ));
        };
        if normalize_email(&email) != invited_address {
            return Err(refused(
                403,
                INVITATION_EMAIL_MISMATCH,
                "This invitation is for another email address.",
            ));
        }
        if !self.user_known(user_id).await? {
            self.insert_user(user_id, &profile).await?;
        }
        let joined = self
            .claim_invitation(invitation_id, user_id)
            .await
            .map_err(|error| database(&error))?;
        // Accepted, revoked or expired in the meantime.
        let (id, role, created_at) = joined.ok_or_else(not_found)?;
        let workspace = self.live_workspace(&workspace_id).await?;
        tracing::info!(
            provider = self.provider,
            workspace_id,
            "an invitation was accepted"
        );
        Ok(Membership {
            id,
            role,
            created_at,
            public_metadata: Value::Null,
            user: MemberUser {
                user_id: user_id.to_owned(),
                first_name: profile.first_name,
                last_name: profile.last_name,
                identifier: email,
                image_url: profile.image_url,
            },
            organization: Some(OrganizationRef {
                id: workspace.org,
                name: workspace.name,
                slug: workspace.slug.unwrap_or_default(),
            }),
        })
    }

    /// The invitation's status, whether it has expired (`expires_at <= now()`),
    /// its address and its workspace, when the workspace is live.
    async fn invitation_state(
        &self,
        invitation_id: &str,
    ) -> Result<Option<(String, bool, String, String)>, DbErr> {
        use sea_orm::ExprTrait as _;
        use workspace_invitations::Column;
        workspace_invitations::Entity::find()
            .select_only()
            .column(Column::Status)
            .column_as(
                Expr::col((workspace_invitations::Entity, Column::ExpiresAt))
                    .lte(Expr::current_timestamp()),
                "expired",
            )
            .columns([Column::EmailNormalized, Column::WorkspaceId])
            .join(JoinType::InnerJoin, live_workspace_of_invitation())
            .filter(workspaces::Column::DeletedAt.is_null())
            .filter(Column::Id.eq(invitation_id))
            .into_tuple()
            .one(&orm(&self.master))
            .await
    }

    /// Marks the invitation accepted and makes (or reactivates) the membership
    /// from it, in one statement: `None` when it was no longer pending and
    /// unexpired. An active member keeps their role.
    #[allow(
        clippy::disallowed_methods,
        reason = "a claim: the invitation is marked accepted and the membership written \
                  in one statement, so two acceptances can't both win"
    )]
    async fn claim_invitation(
        &self,
        invitation_id: &str,
        user_id: &str,
    ) -> Result<Option<(String, String, Option<i64>)>, DbErr> {
        sqlx::query_as(
            "with accepted as (
               update workspace_invitations
                  set status = 'accepted', accepted_by = $2, accepted_at = now()
                where id = $1 and status = 'pending' and expires_at > now()
               returning workspace_id, role, invited_by, created_at
             )
             insert into user_workspaces
                  (id, user_id, workspace_id, role, status, invited_by, invited_at, joined_at)
             select $3, $2, a.workspace_id, a.role, 'ACTIVE'::membership_status,
                    a.invited_by, a.created_at, now()
               from accepted a
             on conflict (user_id, workspace_id) do update
                set role = case when user_workspaces.status = 'ACTIVE'
                                then user_workspaces.role else excluded.role end,
                    status = 'ACTIVE',
                    invited_by = coalesce(user_workspaces.invited_by, excluded.invited_by),
                    invited_at = coalesce(user_workspaces.invited_at, excluded.invited_at),
                    joined_at = coalesce(user_workspaces.joined_at, excluded.joined_at),
                    updated_at = now()
             returning id, role, (extract(epoch from created_at) * 1000)::bigint",
        )
        .bind(invitation_id)
        .bind(user_id)
        .bind(weldsuite_kit::generate_id("uw"))
        .fetch_optional(&self.master)
        .await
        .map_err(orm_error)
    }
}

/// Expired invitations to the address in the workspace, still `pending`,
/// become `revoked`, so they don't block a new one.
async fn revoke_expired(
    db: &OrmConn<'_>,
    workspace_id: &str,
    normalized: &str,
) -> Result<(), DbErr> {
    use sea_orm::ExprTrait as _;
    use workspace_invitations::Column;
    workspace_invitations::Entity::update_many()
        .col_expr(Column::Status, Expr::value("revoked"))
        .col_expr(Column::RevokedAt, Expr::current_timestamp())
        .filter(Column::WorkspaceId.eq(workspace_id))
        .filter(Column::EmailNormalized.eq(normalized))
        .filter(Column::Status.eq("pending"))
        .filter(
            Expr::col((workspace_invitations::Entity, Column::ExpiresAt))
                .lte(Expr::current_timestamp()),
        )
        .exec(db)
        .await
        .map(drop)
}

/// What [`insert_invitation`] writes.
struct NewInvitationRow<'a> {
    id: &'a str,
    workspace_id: &'a str,
    email: &'a str,
    normalized: &'a str,
    invitation: &'a NewInvitation,
}

/// The new invitation, `pending`, open [`INVITATION_DAYS`] days from the
/// database's `now()`; `invited_by` only when WeldSuite knows that user.
async fn insert_invitation(
    db: &OrmConn<'_>,
    new: &NewInvitationRow<'_>,
) -> Result<InvitationRow, DbErr> {
    use sea_orm::ExprTrait as _;
    use workspace_invitations::Column;
    let inviter = new
        .invitation
        .invited_by
        .as_deref()
        .or(new.invitation.inviter_user_id.as_deref());
    // `(select id from users where id = $7)`: null for a user WeldSuite
    // doesn't know, or none.
    let known_inviter = match inviter {
        Some(inviter) => Query::select()
            .column(users::Column::Id)
            .from(users::Entity)
            .and_where(users::Column::Id.eq(inviter))
            .to_owned()
            .into(),
        None => Expr::val(Option::<String>::None),
    };
    // `now() + make_interval(days => $8)`.
    let expires_at = Expr::current_timestamp().add(Func::cust("make_interval").args([
        Expr::val(0),
        Expr::val(0),
        Expr::val(0),
        Expr::val(INVITATION_DAYS),
    ]));
    let mut insert = Query::insert();
    insert
        .into_table(workspace_invitations::Entity)
        .columns([
            Column::Id,
            Column::WorkspaceId,
            Column::Email,
            Column::EmailNormalized,
            Column::Role,
            Column::PublicMetadata,
            Column::InvitedBy,
            Column::ExpiresAt,
        ])
        .values([
            Expr::val(new.id),
            Expr::val(new.workspace_id),
            Expr::val(new.email),
            Expr::val(new.normalized),
            Expr::val(new.invitation.role.as_str()),
            Expr::val(
                new.invitation
                    .public_metadata
                    .clone()
                    .unwrap_or_else(|| json!({})),
            ),
            known_inviter,
            expires_at,
        ])
        .map_err(|error| DbErr::Custom(error.to_string()))?
        .returning_all();
    let row = db
        .query_one(&insert)
        .await?
        .ok_or(DbErr::RecordNotInserted)?;
    // A new invitation is `pending` and open for days, so its status reads
    // as stored (the list's `expired` doesn't apply yet).
    InvitationRow::from_query_result(&row, "")
}

/// An inviter's first name, last name and address in `users`.
type Inviter = (Option<String>, Option<String>, Option<String>);

/// `pending` reads as `expired` once its time is up; never stored so.
fn invitation_status() -> Expr {
    use sea_orm::ExprTrait as _;
    use workspace_invitations::Column;
    let column = |column: Column| Expr::col((workspace_invitations::Entity, column));
    Expr::case(
        column(Column::Status)
            .eq("pending")
            .and(column(Column::ExpiresAt).lte(Expr::current_timestamp())),
        Expr::val("expired"),
    )
    .finally(column(Column::Status))
    .into()
}

/// The `workspace_invitations` columns [`InvitationRow`] reads, the status as
/// [`invitation_status`] says.
fn invitation_rows() -> Select<workspace_invitations::Entity> {
    use workspace_invitations::Column;
    workspace_invitations::Entity::find()
        .select_only()
        .columns([Column::Id, Column::Email, Column::Role])
        .column_as(invitation_status(), "status")
        .columns([
            Column::PublicMetadata,
            Column::CreatedAt,
            Column::ExpiresAt,
            Column::InvitedBy,
        ])
}

/// `join workspaces w on w.id = i.workspace_id` (the callers add
/// `w.deleted_at is null`).
fn live_workspace_of_invitation() -> sea_orm::RelationDef {
    workspace_invitations::Entity::belongs_to(workspaces::Entity)
        .from(workspace_invitations::Column::WorkspaceId)
        .to(workspaces::Column::Id)
        .into()
}

/// An invitation and its workspace, for `Identity::find_invitation`.
#[derive(FromQueryResult)]
struct FoundInvitation {
    #[sea_orm(nested)]
    invitation: InvitationRow,
    org: String,
    org_name: String,
    org_slug: Option<String>,
}

/// A `workspace_invitations` row as the port's calls see it.
#[derive(FromQueryResult)]
struct InvitationRow {
    id: String,
    email: String,
    role: String,
    status: String,
    public_metadata: Value,
    created_at: OffsetDateTime,
    expires_at: OffsetDateTime,
    invited_by: Option<String>,
}

impl InvitationRow {
    fn into_invitation(self) -> Invitation {
        Invitation {
            id: self.id,
            email_address: self.email,
            role: self.role,
            status: self.status,
            public_metadata: self.public_metadata,
            created_at: Some(epoch_ms(self.created_at)),
            expires_at: Some(epoch_ms(self.expires_at)),
            invited_by: self.invited_by,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_milliseconds_round_as_postgres_casts_numeric() {
        let at = |nanos: i128| OffsetDateTime::from_unix_timestamp_nanos(nanos).expect("valid");
        assert_eq!(epoch_ms(at(1_700_000_000_123_456_000)), 1_700_000_000_123);
        assert_eq!(epoch_ms(at(1_500_000)), 2);
        assert_eq!(epoch_ms(at(1_499_000)), 1);
        assert_eq!(epoch_ms(at(-1_500_000)), -2);
        assert_eq!(epoch_ms(at(-1_499_000)), -1);
        assert_eq!(epoch_ms(at(-500_000)), -1);
        assert_eq!(
            timestamp_epoch_ms(time::macros::datetime!(2024-01-02 03:04:05.6785)),
            1_704_164_645_679
        );
    }

    #[test]
    fn invitation_ids_carry_128_random_bits() {
        let ids: std::collections::HashSet<String> =
            (0..1000).map(|_| invitation_id().expect("id")).collect();
        assert_eq!(ids.len(), 1000);
        for id in &ids {
            let token = id.strip_prefix("inv_").expect("prefix");
            assert_eq!(token.len(), 26, "{id}");
            assert!(
                token
                    .bytes()
                    .all(|b| b"0123456789abcdefghjkmnpqrstvwxyz".contains(&b)),
                "{id}"
            );
        }
        // Every one of the 26 characters varies (the last holds 3 bits).
        for position in 0..26 {
            let seen: std::collections::HashSet<u8> =
                ids.iter().map(|id| id.as_bytes()[4 + position]).collect();
            assert!(seen.len() > 4, "position {position}: {seen:?}");
        }
    }

    #[test]
    fn addresses_compare_as_weldid_compares_them() {
        assert_eq!(normalize_email("  Ann@Acme.TEST "), "ann@acme.test");
        // NFKC: full-width letters are the ASCII ones.
        assert_eq!(normalize_email("ＡＮＮ@acme.test"), "ann@acme.test");
    }

    #[test]
    fn the_link_keeps_the_platforms_query_and_adds_the_invitation() {
        assert_eq!(
            accept_link(
                "https://app.example.test/invite?org_id=org_1",
                "inv_x",
                "a+b@acme.test",
                "Acme & Co"
            )
            .as_deref(),
            Some(
                "https://app.example.test/invite?org_id=org_1&invitation_id=inv_x&email=a%2Bb%40acme.test&org_name=Acme+%26+Co"
            )
        );
        assert_eq!(accept_link("not a url", "inv_x", "a@b.test", "A"), None);
    }
}
