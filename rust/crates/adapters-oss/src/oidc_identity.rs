//! Any OIDC provider behind the `Identity` port, in membership mode
//! (`IDENTITY_PROVIDER=oidc`, self-hosted plan E1, ADR SEC-012): Keycloak,
//! Microsoft Entra ID, Authentik, or another provider the customer runs. The
//! provider only authenticates, and has no API WeldSuite calls: workspaces,
//! memberships and invitations are WeldSuite's own (`memberships.rs`), and
//! what WeldSuite knows about a person comes from their tokens.
//!
//! | Port call | Served by |
//! |---|---|
//! | organizations, memberships and invitations | the master database, as `memberships.rs` keeps them; invitations are emailed in WeldSuite's template |
//! | `accept_invitation` | there, with the caller's address from their own token ([`OidcIdentity::for_caller`]): the verification claim ([`OidcIdentityOptions::email_verified_claim`]) must be `true` and the address the invited one. Without the caller's token: refused as unverified |
//! | `user_profile` | the master `users` row the sign-in recorded ([`OidcIdentity::record_sign_in`]), else the caller's token |
//! | `update_user` | that row's name |
//! | `add_membership` | needs that row: someone who never signed in can only be invited |
//! | `users_by_email` | nobody: no directory to search, and a token's address proves nothing unless verified, so a guest is invited and binds by a verified address like anyone else |
//! | `update_user_metadata`, `update_organization_metadata`, `delete_user` | nothing: the account at the provider is the customer's, and the routes clear WeldSuite's side themselves |
//! | `sessions`, `changes_since`, `events_after` | unavailable: the provider keeps the sessions, and there is no feed to sync (the identity sync does nothing) |
//!
//! The membership cap is WeldSuite's own seat check, as with WeldID.

use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::fmt;
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex, PoisonError};

use sea_orm::sea_query::{Alias, Expr, Func, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, EntityTrait, ExprTrait as _, QueryFilter, QuerySelect,
};
use serde_json::{Map, Value};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::{
    BoxFuture, Identity, IdentityResult, Invitation, InvitationMailer, ListPage, Listing,
    Membership, NewInvitation, NewMembership, NewOrganization, Organization, OrganizationChanges,
    OrganizationRef, User, UserChanges, UserProfile,
};
use weldsuite_schema::master::users;

use crate::memberships::{
    INVITATION_EMAIL_UNVERIFIED, Invitee, MasterMemberships, database, not_found, refused,
};

/// The claim that says the provider verified `email`, unless configured.
pub const DEFAULT_EMAIL_VERIFIED_CLAIM: &str = "email_verified";

/// How many people a server remembers having recorded (see
/// [`OidcIdentity::record_sign_in`]); past that it starts over.
const RECORDED_PEOPLE: usize = 50_000;

/// How the adapter reads tokens and sends invitations.
#[derive(Clone)]
pub struct OidcIdentityOptions {
    /// `OIDC_EMAIL_VERIFIED_CLAIM`: the boolean claim that says the provider
    /// verified the token's `email` (default [`DEFAULT_EMAIL_VERIFIED_CLAIM`];
    /// Microsoft Entra ID sends none, its optional `xms_edov` says the
    /// address's domain is the tenant's own).
    pub email_verified_claim: String,
    /// Sends the invitation email in WeldSuite's template. `None`: the
    /// invitation is kept, and nobody is emailed.
    pub invitation_mailer: Option<Arc<dyn InvitationMailer>>,
}

impl Default for OidcIdentityOptions {
    fn default() -> Self {
        Self {
            email_verified_claim: DEFAULT_EMAIL_VERIFIED_CLAIM.to_owned(),
            invitation_mailer: None,
        }
    }
}

impl fmt::Debug for OidcIdentityOptions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OidcIdentityOptions")
            .field("email_verified_claim", &self.email_verified_claim)
            .field("invitation_mailer", &self.invitation_mailer.is_some())
            .finish()
    }
}

/// A signed-in person as their verified token describes them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TokenPerson {
    /// `sub`.
    pub user_id: String,
    /// `email`.
    pub email: Option<String>,
    /// The verification claim is `true` (and there is an `email`).
    pub email_verified: bool,
    /// `given_name`, else `name`.
    pub first_name: Option<String>,
    /// `family_name`.
    pub last_name: Option<String>,
    /// `picture`.
    pub image_url: Option<String>,
}

impl TokenPerson {
    /// The address, when the provider verified it.
    pub fn verified_email(&self) -> Option<&str> {
        self.email.as_deref().filter(|_| self.email_verified)
    }

    fn profile(&self) -> UserProfile {
        UserProfile {
            id: self.user_id.clone(),
            primary_email_address_id: self.email.as_ref().map(|_| "email".to_owned()),
            email_addresses: self
                .email
                .iter()
                .map(|address| ("email".to_owned(), address.clone()))
                .collect(),
            first_name: self.first_name.clone(),
            last_name: self.last_name.clone(),
            image_url: self.image_url.clone(),
        }
    }

    /// What [`OidcIdentity::record_sign_in`] writes, as a number: the same
    /// person signing in again changes nothing.
    fn fingerprint(&self) -> u64 {
        let mut hasher = DefaultHasher::new();
        (
            &self.email,
            &self.first_name,
            &self.last_name,
            &self.image_url,
        )
            .hash(&mut hasher);
        hasher.finish()
    }
}

/// A non-empty string claim, trimmed.
fn text(claims: &Map<String, Value>, name: &str) -> Option<String> {
    claims
        .get(name)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

/// `true`, or the string `"true"` some providers send.
fn is_true(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(flag)) => flag.eq_ignore_ascii_case("true"),
        _ => false,
    }
}

struct Shared {
    memberships: MasterMemberships,
    email_verified_claim: String,
    /// Who this server recorded, with what ([`TokenPerson::fingerprint`]).
    recorded: Mutex<HashMap<String, u64>>,
}

/// The `Identity` port on a customer's OIDC provider and WeldSuite's own
/// memberships. Cheap to clone; [`OidcIdentity::for_caller`] makes the one a
/// request uses.
#[derive(Clone)]
pub struct OidcIdentity {
    shared: Arc<Shared>,
    /// The person the request is signed in as.
    caller: Option<Arc<TokenPerson>>,
}

impl fmt::Debug for OidcIdentity {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OidcIdentity")
            .field("email_verified_claim", &self.shared.email_verified_claim)
            .field(
                "caller",
                &self.caller.as_ref().map(|person| &person.user_id),
            )
            .finish_non_exhaustive()
    }
}

impl OidcIdentity {
    /// Connects nothing until the first call.
    pub fn new(options: OidcIdentityOptions, master: PgPool) -> Self {
        let claim = options.email_verified_claim.trim();
        Self {
            shared: Arc::new(Shared {
                memberships: MasterMemberships::new(master, options.invitation_mailer, "oidc"),
                email_verified_claim: if claim.is_empty() {
                    DEFAULT_EMAIL_VERIFIED_CLAIM.to_owned()
                } else {
                    claim.to_owned()
                },
                recorded: Mutex::new(HashMap::new()),
            }),
            caller: None,
        }
    }

    /// The person a verified token's claims describe, `sub` being `user_id`.
    pub fn person(&self, user_id: &str, claims: &Map<String, Value>) -> TokenPerson {
        let email = text(claims, "email");
        let given = text(claims, "given_name");
        let family = text(claims, "family_name");
        let email_verified =
            email.is_some() && is_true(claims.get(&self.shared.email_verified_claim));
        TokenPerson {
            user_id: user_id.to_owned(),
            email,
            email_verified,
            // A provider that sends only `name` (Entra ID by default).
            first_name: given
                .clone()
                .or_else(|| family.is_none().then(|| text(claims, "name")).flatten()),
            last_name: family,
            image_url: text(claims, "picture"),
        }
    }

    /// This adapter for a request signed in as `person`: accepting an
    /// invitation takes their verified address, and their profile stands in
    /// for a `users` row not written yet.
    #[must_use]
    pub fn for_caller(&self, person: TokenPerson) -> Self {
        Self {
            shared: Arc::clone(&self.shared),
            caller: Some(Arc::new(person)),
        }
    }

    /// Keep the person's master `users` row in step with their token: the
    /// row is made on their first sign-in; later the address follows the
    /// token's, and a name or picture fills in only where WeldSuite has none
    /// (a name changed in WeldSuite stays). Each server writes once per
    /// person and change, so this is cheap on every request.
    pub async fn record_sign_in(&self, person: &TokenPerson) -> IdentityResult<()> {
        let fingerprint = person.fingerprint();
        if self.recorded(&person.user_id) == Some(fingerprint) {
            return Ok(());
        }
        self.write_person(person).await?;
        self.remember(&person.user_id, fingerprint);
        Ok(())
    }

    /// [`Self::record_sign_in`]'s write, whatever this server remembers. A
    /// deactivated row (the person deleted their WeldSuite account, while
    /// the provider still signs them in) starts afresh from the token, as a
    /// first sign-in would: active again, with the token's address, name and
    /// picture.
    async fn write_person(&self, person: &TokenPerson) -> IdentityResult<()> {
        let excluded = |column: users::Column| Expr::col((Alias::new("excluded"), column));
        let current = |column: users::Column| Expr::col((users::Entity, column));
        let fill = |column: users::Column| -> Expr {
            Expr::case(current(users::Column::IsActive).eq(false), excluded(column))
                .finally(Func::coalesce([current(column), excluded(column)]))
                .into()
        };
        let mut on_conflict = OnConflict::column(users::Column::Id);
        if person.email.is_some() {
            on_conflict.update_column(users::Column::Email);
        }
        on_conflict
            .value(users::Column::FirstName, fill(users::Column::FirstName))
            .value(users::Column::LastName, fill(users::Column::LastName))
            .value(users::Column::ImageUrl, fill(users::Column::ImageUrl))
            .value(users::Column::IsActive, Expr::value(true))
            .value(users::Column::UpdatedAt, Expr::current_timestamp());
        users::Entity::insert(users::ActiveModel {
            id: Set(person.user_id.clone()),
            email: Set(person.email.clone().unwrap_or_default()),
            first_name: Set(person.first_name.clone()),
            last_name: Set(person.last_name.clone()),
            image_url: Set(person.image_url.clone()),
            ..Default::default()
        })
        .on_conflict(on_conflict)
        .exec_without_returning(&orm(self.shared.memberships.master()))
        .await
        .map_err(|error| database(&error))?;
        Ok(())
    }

    /// Write the caller's row before a membership hangs from it (another
    /// server may remember a sign-in from before the account was deleted).
    /// `false`: `user_id` is not the caller.
    async fn write_caller(&self, user_id: &str) -> IdentityResult<bool> {
        let Some(person) = self.caller_is(user_id) else {
            return Ok(false);
        };
        self.write_person(person).await?;
        self.remember(user_id, person.fingerprint());
        Ok(true)
    }

    fn forget(&self, user_id: &str) {
        self.shared
            .recorded
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(user_id);
    }

    fn recorded(&self, user_id: &str) -> Option<u64> {
        self.shared
            .recorded
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(user_id)
            .copied()
    }

    fn remember(&self, user_id: &str, fingerprint: u64) {
        let mut recorded = self
            .shared
            .recorded
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if recorded.len() >= RECORDED_PEOPLE {
            recorded.clear();
        }
        recorded.insert(user_id.to_owned(), fingerprint);
    }

    fn memberships(&self) -> &MasterMemberships {
        &self.shared.memberships
    }

    /// The caller, when the request is signed in as `user_id`.
    fn caller_is(&self, user_id: &str) -> Option<&TokenPerson> {
        self.caller
            .as_deref()
            .filter(|person| person.user_id == user_id)
    }

    async fn user_profile_inner(&self, user_id: &str) -> IdentityResult<UserProfile> {
        type Row = (String, Option<String>, Option<String>, Option<String>);
        let row: Option<Row> = users::Entity::find_by_id(user_id.to_owned())
            .select_only()
            .columns([
                users::Column::Email,
                users::Column::FirstName,
                users::Column::LastName,
                users::Column::ImageUrl,
            ])
            .into_tuple()
            .one(&orm(self.memberships().master()))
            .await
            .map_err(|error| database(&error))?;
        if let Some((email, first_name, last_name, image_url)) = row {
            let email = Some(email).filter(|email| !email.is_empty());
            return Ok(UserProfile {
                id: user_id.to_owned(),
                primary_email_address_id: email.as_ref().map(|_| "email".to_owned()),
                email_addresses: email
                    .into_iter()
                    .map(|address| ("email".to_owned(), address))
                    .collect(),
                first_name,
                last_name,
                image_url,
            });
        }
        self.caller_is(user_id)
            .map(TokenPerson::profile)
            .ok_or_else(not_found)
    }

    async fn update_user_inner(&self, user_id: &str, changes: &UserChanges) -> IdentityResult<()> {
        let mut update = users::Entity::update_many();
        if let Some(first) = &changes.first_name {
            update = update.col_expr(users::Column::FirstName, Expr::value(first.clone()));
        }
        if let Some(last) = &changes.last_name {
            update = update.col_expr(users::Column::LastName, Expr::value(last.clone()));
        }
        if changes.first_name.is_none() && changes.last_name.is_none() {
            return Ok(());
        }
        let written = update
            .col_expr(users::Column::UpdatedAt, Expr::current_timestamp())
            .filter(users::Column::Id.eq(user_id))
            .exec(&orm(self.memberships().master()))
            .await
            .map_err(|error| database(&error))?;
        if written.rows_affected == 0 {
            return Err(not_found());
        }
        Ok(())
    }

    /// A membership hangs from a `users` row: the caller's from their
    /// token, anyone else's only once they signed in.
    async fn ensure_user_row(&self, user_id: &str) -> IdentityResult<()> {
        if self.write_caller(user_id).await? || self.memberships().user_known(user_id).await? {
            return Ok(());
        }
        Err(not_found())
    }

    /// The invitee: the request's own person, whose token says whether the
    /// provider verified the address. Anyone else can't be checked.
    fn invitee(&self, user_id: &str) -> IdentityResult<Invitee> {
        let Some(person) = self.caller_is(user_id) else {
            return Err(refused(
                403,
                INVITATION_EMAIL_UNVERIFIED,
                "Verify your email address before accepting the invitation.",
            ));
        };
        Ok(Invitee {
            profile: person.profile(),
            verified_email: person.verified_email().map(str::to_owned),
        })
    }
}

fn done<'a>() -> BoxFuture<'a, IdentityResult<()>> {
    Box::pin(async { Ok(()) })
}

impl Identity for OidcIdentity {
    fn organization<'a>(&'a self, org: &'a str) -> BoxFuture<'a, IdentityResult<Organization>> {
        Box::pin(self.memberships().organization(org))
    }

    fn update_organization<'a>(
        &'a self,
        org: &'a str,
        _changes: &'a OrganizationChanges,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.memberships().update_organization(org))
    }

    fn delete_organization<'a>(&'a self, org: &'a str) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.memberships().delete_organization(org))
    }

    fn memberships<'a>(
        &'a self,
        org: &'a str,
        page: ListPage,
    ) -> BoxFuture<'a, IdentityResult<Listing<Membership>>> {
        Box::pin(self.memberships().memberships(org, page))
    }

    fn add_membership<'a>(
        &'a self,
        org: &'a str,
        membership: &'a NewMembership,
    ) -> BoxFuture<'a, IdentityResult<Membership>> {
        Box::pin(self.memberships().add_membership(org, membership, || {
            self.ensure_user_row(&membership.user_id)
        }))
    }

    fn set_membership_role<'a>(
        &'a self,
        org: &'a str,
        user_id: &'a str,
        role: &'a str,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.memberships().set_membership_role(org, user_id, role))
    }

    fn remove_membership<'a>(
        &'a self,
        org: &'a str,
        user_id: &'a str,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.memberships().remove_membership(org, user_id))
    }

    fn invitations<'a>(
        &'a self,
        org: &'a str,
        status: Option<&'a str>,
        page: ListPage,
    ) -> BoxFuture<'a, IdentityResult<Listing<Invitation>>> {
        Box::pin(self.memberships().invitations(org, status, page))
    }

    fn invitation<'a>(
        &'a self,
        org: &'a str,
        invitation_id: &'a str,
    ) -> BoxFuture<'a, IdentityResult<Invitation>> {
        Box::pin(self.memberships().invitation(org, invitation_id))
    }

    fn invite<'a>(
        &'a self,
        org: &'a str,
        invitation: &'a NewInvitation,
    ) -> BoxFuture<'a, IdentityResult<Invitation>> {
        Box::pin(self.memberships().invite(org, invitation))
    }

    fn revoke_invitation<'a>(
        &'a self,
        org: &'a str,
        invitation_id: &'a str,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.memberships().revoke_invitation(org, invitation_id))
    }

    fn find_invitation<'a>(
        &'a self,
        invitation_id: &'a str,
    ) -> BoxFuture<'a, IdentityResult<Option<(OrganizationRef, Invitation)>>> {
        Box::pin(async move {
            self.memberships()
                .find_invitation(invitation_id)
                .await
                .map(Some)
        })
    }

    fn accept_invitation<'a>(
        &'a self,
        invitation_id: &'a str,
        user_id: &'a str,
    ) -> BoxFuture<'a, IdentityResult<Option<Membership>>> {
        Box::pin(async move {
            self.write_caller(user_id).await?;
            self.memberships()
                .accept_invitation(invitation_id, user_id, || {
                    std::future::ready(self.invitee(user_id))
                })
                .await
                .map(Some)
        })
    }

    fn users_by_email<'a>(
        &'a self,
        _email: &'a str,
        _limit: u32,
    ) -> BoxFuture<'a, IdentityResult<Vec<User>>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    fn user_memberships<'a>(
        &'a self,
        user_id: &'a str,
        limit: u32,
    ) -> BoxFuture<'a, IdentityResult<Vec<Membership>>> {
        Box::pin(self.memberships().user_memberships(user_id, limit))
    }

    /// The provider's account is the customer's to remove; the route
    /// clears WeldSuite's `users` row and memberships. A later sign-in
    /// writes the row afresh.
    fn delete_user<'a>(&'a self, user_id: &'a str) -> BoxFuture<'a, IdentityResult<()>> {
        self.forget(user_id);
        done()
    }

    fn user_profile<'a>(&'a self, user_id: &'a str) -> BoxFuture<'a, IdentityResult<UserProfile>> {
        Box::pin(self.user_profile_inner(user_id))
    }

    fn update_user<'a>(
        &'a self,
        user_id: &'a str,
        changes: &'a UserChanges,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        Box::pin(self.update_user_inner(user_id, changes))
    }

    /// Not kept: nothing reads a user's metadata back.
    fn update_user_metadata<'a>(
        &'a self,
        _user_id: &'a str,
        _public_metadata: &'a Value,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        done()
    }

    fn create_organization<'a>(
        &'a self,
        organization: &'a NewOrganization,
    ) -> BoxFuture<'a, IdentityResult<Organization>> {
        Box::pin(async move {
            if let Some(creator) = &organization.created_by {
                self.write_caller(creator).await?;
            }
            self.memberships().create_organization(organization).await
        })
    }

    /// Not kept: the onboarding metadata travels in the provisioning job.
    fn update_organization_metadata<'a>(
        &'a self,
        _org: &'a str,
        _public_metadata: Option<&'a Value>,
        _private_metadata: Option<&'a Value>,
    ) -> BoxFuture<'a, IdentityResult<()>> {
        done()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn identity(claim: &str) -> OidcIdentity {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_millis(300))
            .connect_lazy("postgres://weldsuite:x@127.0.0.1:1/master")
            .expect("url");
        OidcIdentity::new(
            OidcIdentityOptions {
                email_verified_claim: claim.to_owned(),
                invitation_mailer: None,
            },
            pool,
        )
    }

    fn claims(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().expect("object")
    }

    #[tokio::test]
    async fn a_person_is_read_from_the_standard_claims() {
        let identity = identity("");
        let person = identity.person(
            "sub-1",
            &claims(&json!({
                "email": " Ann@Acme.test ", "email_verified": true,
                "given_name": "Ann", "family_name": "Smit", "picture": "https://img/1",
            })),
        );
        assert_eq!(
            person,
            TokenPerson {
                user_id: "sub-1".to_owned(),
                email: Some("Ann@Acme.test".to_owned()),
                email_verified: true,
                first_name: Some("Ann".to_owned()),
                last_name: Some("Smit".to_owned()),
                image_url: Some("https://img/1".to_owned()),
            }
        );
        assert_eq!(person.verified_email(), Some("Ann@Acme.test"));
        // Only a name: it is the first name.
        let named = identity.person("sub-2", &claims(&json!({ "name": "Bo Bakker" })));
        assert_eq!(named.first_name.as_deref(), Some("Bo Bakker"));
        assert_eq!(named.last_name, None);
        assert_eq!(named.verified_email(), None);
    }

    #[tokio::test]
    async fn only_the_configured_claim_verifies_the_address() {
        let standard = identity("email_verified");
        for (value, verified) in [
            (json!(true), true),
            (json!("true"), true),
            (json!("TRUE"), true),
            (json!(false), false),
            (json!("false"), false),
            (json!(1), false),
            (Value::Null, false),
        ] {
            let person = standard.person(
                "sub",
                &claims(&json!({ "email": "a@b.test", "email_verified": value })),
            );
            assert_eq!(person.email_verified, verified, "{value}");
        }
        // No address: nothing to verify.
        let bare = standard.person("sub", &claims(&json!({ "email_verified": true })));
        assert!(!bare.email_verified);
        // Entra ID: `xms_edov`, and `email_verified` no longer counts.
        let entra = identity("xms_edov");
        let person = entra.person(
            "sub",
            &claims(&json!({ "email": "a@b.test", "xms_edov": true })),
        );
        assert!(person.email_verified);
        let person = entra.person(
            "sub",
            &claims(&json!({ "email": "a@b.test", "email_verified": true })),
        );
        assert!(!person.email_verified);
    }

    #[tokio::test]
    async fn the_same_person_is_recorded_once_per_change() {
        let identity = identity("");
        let person = TokenPerson {
            user_id: "sub".to_owned(),
            email: Some("a@b.test".to_owned()),
            ..TokenPerson::default()
        };
        identity.remember("sub", person.fingerprint());
        // Seen with these values: no database (which this test hasn't).
        identity.record_sign_in(&person).await.expect("skipped");
        let renamed = TokenPerson {
            first_name: Some("Ann".to_owned()),
            ..person.clone()
        };
        assert_ne!(renamed.fingerprint(), person.fingerprint());
        assert!(identity.record_sign_in(&renamed).await.is_err());
        // Whether the address is verified isn't written.
        let verified = TokenPerson {
            email_verified: true,
            ..person.clone()
        };
        assert_eq!(verified.fingerprint(), person.fingerprint());
    }
}
