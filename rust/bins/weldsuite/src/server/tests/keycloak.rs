//! A customer's own provider end to end (`IDENTITY_PROVIDER=oidc`, self-hosted
//! plan E3): Keycloak with the realm in `tests/fixtures/keycloak-realm.json`
//! signs people in, its access tokens are verified through discovery in
//! membership mode, and WeldSuite keeps the workspace and its members in the
//! master database. Onboarding creates a workspace, an invitation binds to
//! the verified address it was sent to, a member gets in, and someone else or
//! an unverified address is refused.
//!
//! Runs when `WELDSUITE_TEST_KEYCLOAK_URL` (Keycloak's base URL, with the
//! realm imported), `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (the schemas built from the migrations) are set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "the test reads the rows it checks, and sets the workspace up, in SQL"
)]

use weldsuite_adapters_oss::{
    INVITATION_EMAIL_MISMATCH, INVITATION_EMAIL_UNVERIFIED, OidcIdentity, OidcIdentityOptions,
};
use weldsuite_ports::{Identity, JobRequest, Jobs, MemoryProvisioner, PortError};

use super::*;

const REALM: &str = "weldsuite";
const CLIENT: &str = "weldsuite-platform";
const AUDIENCE: &str = "weldsuite-api";
const PASSWORD: &str = "weldsuite-ci";

/// Starts nothing: the workspace waits for its database, which the test gives
/// it.
struct HeldJobs;

impl Jobs for HeldJobs {
    fn start(&self, _request: JobRequest) -> impl Future<Output = Result<(), PortError>> + Send {
        std::future::ready(Ok(()))
    }
}

/// An access token for `username`, from the realm's direct grant.
async fn token(keycloak: &str, username: &str) -> String {
    let response = reqwest::Client::new()
        .post(format!(
            "{keycloak}/realms/{REALM}/protocol/openid-connect/token"
        ))
        .header("content-type", "application/x-www-form-urlencoded")
        .body(format!(
            "grant_type=password&client_id={CLIENT}&username={username}&password={PASSWORD}&scope=openid%20profile%20email"
        ))
        .send()
        .await
        .expect("Keycloak answers");
    let status = response.status();
    let body = response.text().await.expect("body");
    // The status and Keycloak's error, not who asked: the caller's line in the
    // panic's backtrace says which sign-in failed.
    assert!(status.is_success(), "token request: {status} {body}");
    let body: Value = serde_json::from_str(&body).expect("json");
    body["access_token"]
        .as_str()
        .expect("an access token")
        .to_owned()
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, String) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let body = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (status, String::from_utf8(body.to_vec()).expect("utf-8"))
}

fn post(path: &str, token: &str, body: &Value) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri(path)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request")
}

fn get_as(path: &str, token: &str, workspace: Option<&str>) -> Request<Body> {
    let request = Request::builder()
        .uri(path)
        .header("Authorization", format!("Bearer {token}"));
    let request = match workspace {
        Some(workspace) => request.header("X-Weld-Workspace", workspace),
        None => request,
    };
    request.body(Body::empty()).expect("request")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one workspace's start, in order
async fn keycloak_signs_people_in_and_weldsuite_keeps_the_members() {
    let (Ok(keycloak), Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_KEYCLOAK_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_KEYCLOAK_URL / _MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let keycloak = keycloak.trim_end_matches('/').to_owned();
    let master = weldsuite_db::master_pool(&master_url, 4).expect("master");
    // The plan signup puts a workspace on.
    sqlx::query(
        "insert into plans (id, name, slug, max_users, monthly_credits)
         values ('plan_kc_free', 'Free', 'free', 5, 100)
         on conflict do nothing",
    )
    .execute(&master)
    .await
    .expect("plan");

    // The server as IDENTITY_PROVIDER=oidc makes it: membership mode, the
    // keys found through Keycloak's discovery document.
    let mut state = state();
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        Keyring::default(),
        WorkspaceConfig::default(),
    ));
    state.workspaces = Arc::clone(&workspaces);
    state.workspace_header = Some(weldsuite_db::WorkspaceSelector::new(
        workspaces as Arc<dyn weldsuite_db::MembershipLookup>,
    ));
    let settings = weldsuite_auth::OidcSettings {
        workspace_source: weldsuite_auth::WorkspaceSource::Header,
        ..weldsuite_auth::OidcSettings::new(
            format!("{keycloak}/realms/{REALM}"),
            vec![AUDIENCE.to_owned()],
        )
    };
    state.verifier = Arc::new(SessionVerifier::oidc(settings).expect("verifier"));
    let oidc = Arc::new(OidcIdentity::new(
        OidcIdentityOptions::default(),
        master.clone(),
    ));
    state.infra.identity = Some(Arc::clone(&oidc) as Arc<dyn Identity>);
    state.infra.oidc_identity = Some(oidc);
    state.infra.provisioner = Some(Arc::new(MemoryProvisioner::new()));
    state.infra.jobs = Arc::new(HeldJobs);
    let app = router(state);

    let owner = token(&keycloak, "owner").await;
    let nia = token(&keycloak, "nia").await;
    let late = token(&keycloak, "late").await;
    let stranger = token(&keycloak, "stranger").await;

    // Onboarding: the workspace is WeldSuite's own, its creator its admin.
    let name = format!("Keycloak Acme {}", std::process::id());
    let (status, body) = send(
        &app,
        post(
            "/api/onboarding/create-workspace",
            &owner,
            &json!({ "name": name, "selectedApps": ["crm"] }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let created: Value = serde_json::from_str(&body).expect("json");
    let created = &created["data"];
    assert_eq!(created["success"], true, "{body}");
    let workspace = created["workspaceId"]
        .as_str()
        .expect("workspace")
        .to_owned();
    let organization = created["organizationId"]
        .as_str()
        .expect("organization")
        .to_owned();
    let (owner_email, role): (String, String) = sqlx::query_as(
        "select u.email, uw.role from user_workspaces uw join users u on u.id = uw.user_id
         where uw.workspace_id = $1",
    )
    .bind(&workspace)
    .fetch_one(&master)
    .await
    .expect("one member");
    assert_eq!(
        (owner_email.as_str(), role.as_str()),
        ("owner@acme.test", "org:admin"),
        "the owner's users row came from their token"
    );

    // What the held job does: the workspace has its database, with the owner in
    // it. Inviting reads there what the inviter may do.
    let tenant = weldsuite_db::master_pool(&tenant_url, 2).expect("tenant");
    let owner_id: String =
        sqlx::query_scalar("select user_id from user_workspaces where workspace_id = $1")
            .bind(&workspace)
            .fetch_one(&master)
            .await
            .expect("the owner's id");
    sqlx::query(
        "insert into workspace_members (id, user_id, email, role, status)
         values ($1, $2, $3, 'OWNER', 'ACTIVE')",
    )
    .bind(weldsuite_kit::generate_id("mbr"))
    .bind(&owner_id)
    .bind(&owner_email)
    .execute(&tenant)
    .await
    .expect("the owner's member row");
    sqlx::query("update workspaces set database_url = $2 where id = $1")
        .bind(&workspace)
        .bind(&tenant_url)
        .execute(&master)
        .await
        .expect("the workspace's database");

    // The owner invites Nia and Lars; WeldSuite keeps the invitations.
    let (status, body) = send(
        &app,
        post(
            "/api/onboarding/invitations",
            &owner,
            &json!({
                "organizationId": organization,
                "invites": [
                    { "email": "nia@acme.test", "role": "member" },
                    { "email": "late@acme.test", "role": "member" },
                ],
            }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains(r#""sent":2"#), "{body}");
    let invitation = |email: &'static str| {
        let master = master.clone();
        let workspace = workspace.clone();
        async move {
            sqlx::query_scalar::<_, String>(
                "select id from workspace_invitations
                 where workspace_id = $1 and email_normalized = $2 and status = 'pending'",
            )
            .bind(&workspace)
            .bind(email)
            .fetch_one(&master)
            .await
            .expect("invited")
        }
    };
    let for_nia = invitation("nia@acme.test").await;
    let for_late = invitation("late@acme.test").await;
    let accept = |token: &str, invitation: &str| {
        post(
            "/api/invitations/accept",
            token,
            &json!({ "token": invitation }),
        )
    };

    // Someone else, with a verified address of their own: refused.
    let (status, body) = send(&app, accept(&stranger, &for_nia)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert!(body.contains(INVITATION_EMAIL_MISMATCH), "{body}");
    // The invited address, which Keycloak didn't verify: refused.
    let (status, body) = send(&app, accept(&late, &for_late)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert!(body.contains(INVITATION_EMAIL_UNVERIFIED), "{body}");
    // The invited address, verified: a member.
    let (status, body) = send(&app, accept(&nia, &for_nia)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains(&workspace), "{body}");
    let members: i64 =
        sqlx::query_scalar("select count(*) from user_workspaces where workspace_id = $1")
            .bind(&workspace)
            .fetch_one(&master)
            .await
            .expect("members");
    assert_eq!(members, 2);

    // Nia's workspace list names it; the stranger's and Lars's don't.
    let (status, body) = send(&app, get_as("/api/workspaces", &nia, None)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains(&workspace), "{body}");
    for outsider in [&stranger, &late] {
        let (status, body) = send(&app, get_as("/api/workspaces", outsider, None)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(!body.contains(&workspace), "{body}");
    }

    // A member gets past the membership check, on to the workspace's database;
    // anyone else is stopped there.
    let (status, body) = send(&app, get_as("/api/me/permissions", &nia, Some(&workspace))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for outsider in [&stranger, &late] {
        let (status, body) = send(
            &app,
            get_as("/api/me/permissions", outsider, Some(&workspace)),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert!(body.contains("not a member of this workspace"), "{body}");
    }

    // A token from another realm's key, or none, never gets in.
    let (status, _) = send(&app, get_as("/api/workspaces", "not-a-token", None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Other tests share both databases.
    sqlx::query("delete from workspace_members where user_id = $1")
        .bind(&owner_id)
        .execute(&tenant)
        .await
        .expect("cleanup");
    sqlx::query("update workspaces set database_url = null where id = $1")
        .bind(&workspace)
        .execute(&master)
        .await
        .expect("cleanup");
}
