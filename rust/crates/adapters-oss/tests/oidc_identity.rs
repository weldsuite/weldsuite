//! The adapter for a customer's own OIDC provider (`IDENTITY_PROVIDER=oidc`)
//! against a real Postgres when `WELDSUITE_TEST_DATABASE_URL` points at a
//! throwaway database (otherwise each test returns early): people recorded
//! from their tokens, and invitations that bind only to the caller's own
//! verified address.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};

use serde_json::{Map, Value, json};
use weldsuite_adapters_oss::{
    INVITATION_EMAIL_MISMATCH, INVITATION_EMAIL_UNVERIFIED, OidcIdentity, OidcIdentityOptions,
};
use weldsuite_ports::{
    BoxFuture, Identity, IdentityError, InvitationEmail, InvitationMailer, ListPage, NewInvitation,
    NewMembership, PortError, UserChanges,
};

/// The database tests reset the same tables: one at a time.
static DATABASE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The master tables the adapter reads, as the master migrations make them.
const SCHEMA: &str = "
drop table if exists workspace_invitations, user_workspaces, workspaces, users cascade;
drop type if exists membership_status;
create type membership_status as enum ('ACTIVE', 'PENDING');
create table users (
    id varchar(255) primary key,
    email varchar(255) not null,
    first_name varchar(255),
    last_name varchar(255),
    image_url varchar(500),
    is_active boolean not null default true,
    created_at timestamp not null default now(),
    updated_at timestamp not null default now()
);
create table workspaces (
    id varchar(255) primary key,
    clerk_org_id varchar(255) unique,
    name varchar(255) not null,
    slug varchar(255) not null unique,
    deleted_at timestamp
);
create table user_workspaces (
    id varchar(30) primary key,
    user_id varchar(255) not null references users (id),
    workspace_id varchar(255) not null references workspaces (id) on delete cascade,
    clerk_membership_id varchar(255),
    role varchar(50) not null default 'org:member',
    status membership_status not null default 'ACTIVE',
    invited_by varchar(255),
    invited_at timestamp,
    joined_at timestamp,
    created_at timestamp not null default now(),
    updated_at timestamp not null default now()
);
create unique index user_workspaces_user_workspace_idx on user_workspaces (user_id, workspace_id);
create table workspace_invitations (
    id varchar(30) primary key,
    workspace_id varchar(255) not null references workspaces (id) on delete cascade,
    email varchar(320) not null,
    email_normalized varchar(320) not null,
    role varchar(50) not null,
    public_metadata jsonb not null default '{}'::jsonb,
    status varchar(20) not null default 'pending',
    invited_by varchar(255) references users (id) on delete set null,
    accepted_by varchar(255) references users (id) on delete set null,
    created_at timestamp with time zone not null default now(),
    expires_at timestamp with time zone not null,
    accepted_at timestamp with time zone,
    revoked_at timestamp with time zone,
    constraint workspace_invitations_status_check check (status in ('pending', 'accepted', 'revoked'))
);
create unique index workspace_invitations_pending_email_uidx
    on workspace_invitations (workspace_id, email_normalized) where status = 'pending';
insert into users (id, email, first_name, last_name) values
    ('kc-owner', 'owner@acme.test', 'Olga', 'Owner');
insert into workspaces (id, clerk_org_id, name, slug) values
    ('ws_acme', null, 'Acme', 'acme');
insert into user_workspaces (id, user_id, workspace_id, role, created_at) values
    ('uw_1', 'kc-owner', 'ws_acme', 'org:admin', '2026-01-01T00:00:00');
";

#[derive(Default)]
struct Outbox(Mutex<Vec<InvitationEmail>>);

impl InvitationMailer for Outbox {
    fn send<'a>(&'a self, email: &'a InvitationEmail) -> BoxFuture<'a, Result<(), PortError>> {
        self.0.lock().expect("lock").push(email.clone());
        Box::pin(async { Ok(()) })
    }
}

fn refusal(error: &IdentityError) -> (Option<u16>, Option<&str>) {
    (error.status(), error.code())
}

fn claims(value: &Value) -> Map<String, Value> {
    value.as_object().expect("an object").clone()
}

/// A fresh schema and the adapter on it, or `None` without a test database.
async fn setup(
    mailer: Option<Arc<dyn InvitationMailer>>,
) -> Option<(OidcIdentity, weldsuite_db::PgPool)> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_DATABASE_URL") else {
        eprintln!("WELDSUITE_TEST_DATABASE_URL is not set; skipping");
        return None;
    };
    let master = weldsuite_db::master_pool(&url, 4).expect("pool");
    sqlx::raw_sql(SCHEMA)
        .execute(&master)
        .await
        .expect("schema");
    let identity = OidcIdentity::new(
        OidcIdentityOptions {
            invitation_mailer: mailer,
            ..OidcIdentityOptions::default()
        },
        master.clone(),
    );
    Some((identity, master))
}

async fn user_row(
    master: &weldsuite_db::PgPool,
    id: &str,
) -> Option<(String, Option<String>, Option<String>)> {
    sqlx::query_as("select email, first_name, last_name from users where id = $1")
        .bind(id)
        .fetch_optional(master)
        .await
        .expect("read")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one person's account, in order
async fn a_signed_in_person_is_recorded_from_their_token() {
    let _one_at_a_time = DATABASE.lock().await;
    let Some((identity, master)) = setup(None).await else {
        return;
    };

    // Nobody knows them until they sign in.
    assert!(
        identity
            .user_profile("kc-ana")
            .await
            .expect_err("unknown")
            .is_not_found()
    );
    let ana = identity.person(
        "kc-ana",
        &claims(&json!({
            "email": "ana@acme.test",
            "email_verified": true,
            "given_name": "Ana",
            "family_name": "Alvarez",
        })),
    );
    // The caller's own profile stands in for the row not written yet.
    let as_ana = identity.for_caller(ana.clone());
    let profile = as_ana.user_profile("kc-ana").await.expect("the caller");
    assert_eq!(profile.primary_email(), Some("ana@acme.test"));

    identity.record_sign_in(&ana).await.expect("recorded");
    assert_eq!(
        user_row(&master, "kc-ana").await,
        Some((
            "ana@acme.test".to_owned(),
            Some("Ana".to_owned()),
            Some("Alvarez".to_owned())
        ))
    );
    let profile = identity.user_profile("kc-ana").await.expect("recorded");
    assert_eq!(profile.first_name.as_deref(), Some("Ana"));

    // A name changed in WeldSuite stays; the address follows the token's.
    identity
        .update_user(
            "kc-ana",
            &UserChanges {
                first_name: Some("Anita".to_owned()),
                last_name: None,
            },
        )
        .await
        .expect("renamed");
    let moved = identity.person(
        "kc-ana",
        &claims(&json!({
            "email": "ana@new.acme.test",
            "email_verified": true,
            "given_name": "Ana",
            "family_name": "Alvarez",
        })),
    );
    identity.record_sign_in(&moved).await.expect("recorded");
    assert_eq!(
        user_row(&master, "kc-ana").await,
        Some((
            "ana@new.acme.test".to_owned(),
            Some("Anita".to_owned()),
            Some("Alvarez".to_owned())
        ))
    );

    // Ana deletes her WeldSuite account (the route clears the row); the
    // provider still signs her in, and she starts afresh from her token.
    identity
        .delete_user("kc-ana")
        .await
        .expect("nothing at the provider");
    sqlx::query(
        "update users set is_active = false, email = 'kc-ana@deleted.weldsuite.org',
         first_name = null, last_name = null where id = 'kc-ana'",
    )
    .execute(&master)
    .await
    .expect("deleted");
    identity.record_sign_in(&moved).await.expect("back");
    assert_eq!(
        user_row(&master, "kc-ana").await,
        Some((
            "ana@new.acme.test".to_owned(),
            Some("Ana".to_owned()),
            Some("Alvarez".to_owned())
        ))
    );
    let active: bool = sqlx::query_scalar("select is_active from users where id = 'kc-ana'")
        .fetch_one(&master)
        .await
        .expect("read");
    assert!(active);

    assert!(
        identity
            .update_user(
                "kc-nobody",
                &UserChanges {
                    first_name: Some("No".to_owned()),
                    last_name: None,
                },
            )
            .await
            .expect_err("no row")
            .is_not_found()
    );
    // No directory to search, no account to delete, no feed to read.
    assert_eq!(
        identity
            .users_by_email("owner@acme.test", 10)
            .await
            .expect("answered"),
        Vec::<weldsuite_ports::User>::new()
    );
    assert!(matches!(
        identity.events_after(None, 10).await,
        Err(IdentityError::Unavailable(_))
    ));
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one scenario, in order
async fn invitations_bind_to_the_callers_verified_address() {
    let _one_at_a_time = DATABASE.lock().await;
    let outbox = Arc::new(Outbox::default());
    let Some((identity, master)) =
        setup(Some(Arc::clone(&outbox) as Arc<dyn InvitationMailer>)).await
    else {
        return;
    };
    let invite = |email: &str| NewInvitation {
        email_address: email.to_owned(),
        role: "org:member".to_owned(),
        redirect_url: Some("https://app.example.test/invite".to_owned()),
        invited_by: Some("kc-owner".to_owned()),
        ..NewInvitation::default()
    };

    // WeldSuite sends the invitation itself.
    let invited = identity
        .invite("ws_acme", &invite("nia@acme.test"))
        .await
        .expect("invited");
    let sent = outbox.0.lock().expect("lock").clone();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].to, "nia@acme.test");
    assert_eq!(sent[0].inviter_name.as_deref(), Some("Olga Owner"));

    // Without the caller's token the address can't be checked.
    let blind = identity
        .accept_invitation(&invited.id, "kc-nia")
        .await
        .expect_err("no token");
    assert_eq!(
        refusal(&blind),
        (Some(403), Some(INVITATION_EMAIL_UNVERIFIED))
    );
    // Nor for someone else than the caller.
    let as_owner = identity.for_caller(identity.person(
        "kc-owner",
        &claims(&json!({ "email": "nia@acme.test", "email_verified": true })),
    ));
    let impersonated = as_owner
        .accept_invitation(&invited.id, "kc-nia")
        .await
        .expect_err("not the caller");
    assert_eq!(
        refusal(&impersonated),
        (Some(403), Some(INVITATION_EMAIL_UNVERIFIED))
    );

    // The right address, but the provider didn't verify it.
    let unverified = identity.for_caller(identity.person(
        "kc-nia",
        &claims(&json!({ "email": "nia@acme.test", "email_verified": false })),
    ));
    let refused = unverified
        .accept_invitation(&invited.id, "kc-nia")
        .await
        .expect_err("unverified");
    assert_eq!(
        refusal(&refused),
        (Some(403), Some(INVITATION_EMAIL_UNVERIFIED))
    );

    // A verified address, but another one.
    let stranger = identity.for_caller(identity.person(
        "kc-stranger",
        &claims(&json!({ "email": "stranger@else.test", "email_verified": true })),
    ));
    let refused = stranger
        .accept_invitation(&invited.id, "kc-stranger")
        .await
        .expect_err("another address");
    assert_eq!(
        refusal(&refused),
        (Some(403), Some(INVITATION_EMAIL_MISMATCH))
    );

    // The invited address, verified, in any case: a member, whose users row
    // comes from the token when no sign-in recorded it yet.
    let nia = identity.for_caller(identity.person(
        "kc-nia",
        &claims(&json!({
            "email": "Nia@Acme.test",
            "email_verified": "true",
            "given_name": "Nia",
            "family_name": "New",
        })),
    ));
    let membership = nia
        .accept_invitation(&invited.id, "kc-nia")
        .await
        .expect("accepted")
        .expect("a membership");
    assert_eq!(membership.role, "org:member");
    assert_eq!(membership.user.identifier, "Nia@Acme.test");
    assert_eq!(membership.user.first_name.as_deref(), Some("Nia"));
    assert_eq!(membership.organization.expect("organization").id, "ws_acme");
    assert_eq!(
        user_row(&master, "kc-nia").await,
        Some((
            "Nia@Acme.test".to_owned(),
            Some("Nia".to_owned()),
            Some("New".to_owned())
        ))
    );
    let memberships = identity
        .user_memberships("kc-nia", 10)
        .await
        .expect("listed");
    assert_eq!(memberships.len(), 1);
    // Used once.
    assert!(
        nia.accept_invitation(&invited.id, "kc-nia")
            .await
            .expect_err("accepted already")
            .is_not_found()
    );

    // A membership hangs from a users row: someone who never signed in can
    // only be invited.
    let member = |user_id: &str| NewMembership {
        user_id: user_id.to_owned(),
        role: "org:member".to_owned(),
        public_metadata: None,
    };
    assert!(
        identity
            .add_membership("ws_acme", &member("kc-quiet"))
            .await
            .expect_err("never signed in")
            .is_not_found()
    );
    // A deleted account comes back with its caller's token.
    sqlx::query(
        "update users set is_active = false, email = 'kc-stranger@deleted.weldsuite.org'
         where id = 'kc-stranger'",
    )
    .execute(&master)
    .await
    .expect("deleted");
    let added = stranger
        .add_membership("ws_acme", &member("kc-stranger"))
        .await
        .expect("the caller's own token");
    assert_eq!(added.user.user_id, "kc-stranger");
    let (email, active): (String, bool) =
        sqlx::query_as("select email, is_active from users where id = 'kc-stranger'")
            .fetch_one(&master)
            .await
            .expect("read");
    assert_eq!((email.as_str(), active), ("stranger@else.test", true));
    let listed = identity
        .memberships("ws_acme", ListPage::limit(10))
        .await
        .expect("listed");
    assert_eq!(listed.total_count, Some(3));
}
