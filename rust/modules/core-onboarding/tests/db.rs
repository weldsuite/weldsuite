//! Onboarding's service, provisioning job, identity sync and sweeps against
//! the real schema (built from the journaled migrations by
//! `scripts/rust-test-db.ts`), with the in-memory identity provider and a
//! provisioner that hands out the test's tenant database.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! are set; otherwise every test returns early. The tests share one tenant
//! database, so the ones that write its singletons run in one test.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use time::macros::datetime;
use tokio_util::task::TaskTracker;
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_core_onboarding::{
    FEED_WATERMARK_KEY, IdentitySync, OnboardingState, PROVISION_JOB, PartnerState, ProvisionJob,
    ProvisionPayload, ResalePlans, SyncReport, TenantDatabases, WATERMARK_KEY, WorkspaceService,
    sweep_scheduled_deletions, sweep_unfinished_teardowns,
};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_events::EntityEventPublisher;
use weldsuite_kit::ApiError;
use weldsuite_ports::{
    BoxFuture, DatabaseProvisioner, DatabaseUrl, DynJobs, Identity, IdentityCall, IdentityChange,
    Job, JobContext, JobError, JobRequest, Jobs, MemberUser, Membership, MemoryIdentity,
    Organization, Placement, PortError, ProvisionError, ProvisionRequest, ProvisionedDatabase,
    StepFn, StepRetry, Teardown, UserProfile,
};

/// The tests that set up the one tenant database, one at a time.
static TENANT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn databases() -> Option<(PgPool, PgPool, String)> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some((
        master_pool(&master, 4).expect("master"),
        master_pool(&tenant, 4).expect("tenant"),
        tenant,
    ))
}

/// Runs each step once, as a job's first attempt does.
struct Once;

impl JobContext for Once {
    fn key(&self) -> &'static str {
        "test"
    }

    fn run_step<'s>(
        &'s self,
        _name: &'s str,
        _retry: StepRetry,
        step: &'s StepFn<'s>,
    ) -> BoxFuture<'s, Result<Value, JobError>> {
        step()
    }
}

/// Records the jobs started.
#[derive(Default)]
struct RecordedJobs(Mutex<Vec<JobRequest>>);

impl Jobs for RecordedJobs {
    fn start(&self, request: JobRequest) -> impl Future<Output = Result<(), PortError>> + Send {
        self.0.lock().expect("lock").push(request);
        std::future::ready(Ok(()))
    }
}

/// Places every workspace on the test's tenant database (a plain URL, as
/// the kind smoke test stores it), or fails when told to.
struct TestProvisioner {
    master: PgPool,
    url: String,
    fail: Mutex<Option<String>>,
}

impl DatabaseProvisioner for TestProvisioner {
    fn provision<'a>(
        &'a self,
        request: &'a ProvisionRequest,
    ) -> BoxFuture<'a, Result<ProvisionedDatabase, ProvisionError>> {
        Box::pin(async move {
            if let Some(message) = self.fail.lock().expect("lock").take() {
                return Err(ProvisionError::Shard(message.into()));
            }
            let ws = &request.workspace_id;
            sqlx::query(
                "update workspaces set neon_project_id = 'cnpg:test', neon_role_name = $2,
                        neon_database_name = $3, database_url = $4 where id = $1",
            )
            .bind(ws)
            .bind(format!("role_{ws}"))
            .bind(format!("ws_{ws}"))
            .bind(&self.url)
            .execute(&self.master)
            .await
            .map_err(|error| ProvisionError::Master(error.into()))?;
            Ok(ProvisionedDatabase {
                workspace_id: ws.clone(),
                placement: placement(ws),
                database_url: DatabaseUrl::new(self.url.clone()),
                created: true,
                migrations_applied: 3,
                schema_version: None,
            })
        })
    }

    fn teardown<'a>(
        &'a self,
        workspace_id: &'a str,
    ) -> BoxFuture<'a, Result<Teardown, ProvisionError>> {
        Box::pin(async move {
            sqlx::query("update workspaces set neon_project_id = null where id = $1")
                .bind(workspace_id)
                .execute(&self.master)
                .await
                .map_err(|error| ProvisionError::Master(error.into()))?;
            Ok(Teardown::Dropped(placement(workspace_id)))
        })
    }
}

fn placement(ws: &str) -> Placement {
    Placement {
        shard_id: "nsp_test".to_owned(),
        shard_name: "test".to_owned(),
        database_name: format!("ws_{ws}"),
        role_name: format!("role_{ws}"),
    }
}

fn tenants(tenant: &PgPool) -> TenantDatabases {
    let tenant = tenant.clone();
    Arc::new(move |_| {
        let tenant = tenant.clone();
        Box::pin(async move { Ok(tenant) })
    })
}

fn profile(id: &str, email: &str, first: &str) -> UserProfile {
    UserProfile {
        id: id.to_owned(),
        email_addresses: vec![("e1".to_owned(), email.to_owned())],
        primary_email_address_id: Some("e1".to_owned()),
        first_name: Some(first.to_owned()),
        last_name: Some("Silva".to_owned()),
        image_url: None,
    }
}

/// The plan signup puts a workspace on (slug `free`): this test's own, or the
/// one another test's run already left in a shared master database.
async fn free_plan(master: &PgPool) -> String {
    sqlx::query(
        "insert into plans (id, name, slug, max_users, monthly_credits)
         values ('plan_onb_free', 'Free', 'free', 1, 100)
         on conflict do nothing",
    )
    .execute(master)
    .await
    .expect("plan");
    sqlx::query_scalar("select id from plans where slug = 'free'")
        .fetch_one(master)
        .await
        .expect("free plan")
}

async fn workspace_row(master: &PgPool, ws: &str) -> Value {
    sqlx::query_scalar("select to_jsonb(w) from workspaces w where id = $1")
        .bind(ws)
        .fetch_one(master)
        .await
        .expect("workspace")
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one identity provider: its organization ids restart at 1 per test
async fn signup_creates_the_organization_the_workspace_and_starts_provisioning() {
    let Some((master, _, _)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let plan = free_plan(&master).await;
    // The in-memory provider numbers its organizations from 1 on every run.
    sqlx::query("delete from workspaces where name like 'Acme %'")
        .execute(&master)
        .await
        .expect("clean");
    let user = format!("user_onbsvc_{}", std::process::id());
    let identity =
        Arc::new(MemoryIdentity::new().with_profile(profile(&user, "ana@acme.test", "Ana")));
    let jobs = Arc::new(RecordedJobs::default());
    let service = WorkspaceService::new(
        master.clone(),
        Arc::clone(&identity) as Arc<dyn Identity>,
        Arc::clone(&jobs) as Arc<dyn DynJobs>,
        None,
    )
    .without_concurrency_pause();
    let name = format!("Acme {}", std::process::id());
    let input = json!({
        "clerkUserId": user,
        "workspaceName": name,
        "firstName": "Ana",
        "selectedApps": ["crm"],
        "country": "NL",
        "initialMember": { "email": "ana@acme.test", "name": "Ana Silva" },
    });
    let first = service.onboard(&input).await;
    assert!(first.success, "{first:?}");
    assert!(!first.ready);
    let org = first.clerk_org_id.clone().expect("org");
    let ws = first.workspace_id.clone().expect("workspace");

    let created = identity.organization_now(&org).expect("org");
    assert_eq!(created.name, name);
    assert_eq!(
        created.public_metadata,
        json!({ "country": "NL", "selectedApps": ["crm"] })
    );
    let row = workspace_row(&master, &ws).await;
    assert_eq!(row["clerk_org_id"], json!(org));
    assert_eq!(row["plan_id"], json!(plan));
    assert_eq!(row["provisioning_status"], json!("pending"));
    assert_eq!(
        row["slug"],
        created.slug.clone().map_or(Value::Null, Value::String)
    );
    // The caller's master rows are written now, not a minute later.
    let membership: (String, String) = sqlx::query_as(
        "select role, status::text from user_workspaces where user_id = $1 and workspace_id = $2",
    )
    .bind(&user)
    .bind(&ws)
    .fetch_one(&master)
    .await
    .expect("membership");
    assert_eq!(membership, ("org:admin".to_owned(), "ACTIVE".to_owned()));
    let email: String = sqlx::query_scalar("select email from users where id = $1")
        .bind(&user)
        .fetch_one(&master)
        .await
        .expect("user");
    assert_eq!(email, "ana@acme.test");

    let started = jobs.0.lock().expect("lock").clone();
    assert_eq!(started.len(), 1);
    assert_eq!(started[0].name, PROVISION_JOB);
    assert_eq!(started[0].key, format!("provision-{ws}"));
    let payload: ProvisionPayload =
        serde_json::from_value(started[0].payload.clone()).expect("payload");
    assert_eq!(payload.initial_member_user_id, user);
    assert_eq!(payload.selected_apps, Some(vec!["crm".to_owned()]));

    // A second submit reuses the organization (signup dedupe) and starts
    // provisioning again under a key of its own.
    let again = service.onboard(&input).await;
    assert_eq!(again.workspace_id.as_deref(), Some(ws.as_str()));
    assert_eq!(again.clerk_org_id.as_deref(), Some(org.as_str()));
    let started = jobs.0.lock().expect("lock").clone();
    assert_eq!(started.len(), 2);
    assert!(started[1].key.starts_with(&format!("provision-{ws}-")));
    assert_eq!(
        identity
            .calls()
            .iter()
            .filter(|call| matches!(call, IdentityCall::CreateOrganization(_)))
            .count(),
        1
    );

    // Invalid input answers like the RPC's schema check.
    let invalid = service.onboard(&json!({ "clerkUserId": user })).await;
    assert_eq!(invalid.error.as_deref(), Some("Validation failed"));

    // Where plans are billed (ADR BILL-020) a new workspace starts on no
    // plan, needs a paid one, and is deleted in 30 days unless a trial starts.
    let trial_user = format!("user_onbtrial_{}", std::process::id());
    let trial_service = WorkspaceService::new(
        master.clone(),
        Arc::clone(&identity) as Arc<dyn Identity>,
        Arc::clone(&jobs) as Arc<dyn DynJobs>,
        None,
    )
    .without_concurrency_pause()
    .requiring_a_trial(true);
    let trial = trial_service
        .onboard(&json!({
            "clerkUserId": trial_user,
            "workspaceName": format!("Acme Trial {}", std::process::id()),
            "initialMember": { "email": "bo@acme.test", "name": "Bo" },
        }))
        .await;
    assert!(trial.success, "{trial:?}");
    let trial_ws = trial.workspace_id.expect("workspace");
    let row = workspace_row(&master, &trial_ws).await;
    assert_eq!(row["plan_id"], Value::Null);
    assert_eq!(row["paid_plan_required"], json!(true));
    let days: i32 = sqlx::query_scalar(
        "select extract(day from scheduled_deletion_at - (now() at time zone 'utc'))::int
           from workspaces where id = $1",
    )
    .bind(&trial_ws)
    .fetch_one(&master)
    .await
    .expect("deletion");
    assert!((29..=30).contains(&days), "deleted in {days} days");
    assert_eq!(row["audience"], Value::Null, "for work unless told");

    // "For myself": marked as a private person's, waiting for a trial too.
    let personal = trial_service
        .onboard(&json!({
            "clerkUserId": format!("user_onbpersonal_{}", std::process::id()),
            "workspaceName": format!("Bo Jansen {}", std::process::id()),
            "initialMember": { "email": "bo@home.test", "name": "Bo Jansen" },
            "audience": "personal",
        }))
        .await;
    assert!(personal.success, "{personal:?}");
    let row = workspace_row(&master, &personal.workspace_id.expect("workspace")).await;
    assert_eq!(row["audience"], json!("personal"));
    assert_eq!(row["plan_id"], Value::Null);
    assert_eq!(row["paid_plan_required"], json!(true));

    // The same person adds workspaces under one login ("Create Workspace").
    additional_workspaces(&master, &identity, trial_service, &trial_user, &trial_ws).await;
}

/// `POST /create-workspace` by `user`, who has the workspace `first` for work.
async fn additional_workspaces(
    master: &PgPool,
    identity: &Arc<MemoryIdentity>,
    service: WorkspaceService,
    user: &str,
    first: &str,
) {
    let app: Router = weldsuite_core_onboarding::router(OnboardingState {
        invite_rules: None,
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: master.clone(),
        tenants: Arc::new(|_| Box::pin(async { Err("not used".to_owned()) })),
        identity: Some(Arc::clone(identity) as Arc<dyn Identity>),
        mail: None,
        workspace_service: Some(Arc::new(service)),
        board_offered: false,
        slides_offered: false,
        geoip: None,
        trusted_proxies: 0,
    })
    .layer(axum::Extension(AuthContext {
        user_id: user.to_owned(),
        org_id: None,
        session_id: String::new(),
        factor_verification_age: None,
    }));
    let create = |name: &str, audience: Option<&str>| {
        let mut body = json!({ "name": format!("{name} {}", std::process::id()) });
        if let Some(audience) = audience {
            body["audience"] = json!(audience);
        }
        let request = Request::post("/create-workspace")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .expect("request");
        let app = app.clone();
        async move {
            let response = app.oneshot(request).await.expect("response");
            let status = response.status();
            let bytes = to_bytes(response.into_body(), usize::MAX)
                .await
                .expect("body");
            let body: Value = serde_json::from_slice(&bytes).expect("json");
            (status, body)
        }
    };

    sqlx::query("delete from plans where id = 'plan_onb_family'")
        .execute(master)
        .await
        .expect("clean");
    // The database is shared with other crates' tests, which leave plans for
    // private people behind: off sale while this looks at having none.
    let others: Vec<String> = sqlx::query_scalar(
        "update plans set is_active = false
          where is_active and features->>'audience' = 'personal' returning id",
    )
    .fetch_all(master)
    .await
    .expect("off sale");
    let (status, _) = create("Acme Early", Some("personal")).await;
    sqlx::query("update plans set is_active = true where id = any($1)")
        .bind(&others)
        .execute(master)
        .await
        .expect("back on sale");
    assert_eq!(status, StatusCode::BAD_REQUEST, "no such plan on sale");
    let (status, _) = create("Acme Odd", Some("family")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "work or personal");

    sqlx::query(
        r#"insert into plans (id, name, slug, is_active, features)
           values ('plan_onb_family', 'Family', 'onb-family', true, '{"audience": "personal"}')"#,
    )
    .execute(master)
    .await
    .expect("plan");
    for (name, audience, stored) in [
        ("Acme Home", Some("personal"), json!("personal")),
        ("Acme Second", Some("work"), Value::Null),
        ("Acme Third", None, Value::Null),
    ] {
        let (status, body) = create(name, audience).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let id = body["data"]["workspaceId"].as_str().expect("workspace");
        assert_ne!(id, first, "a workspace of its own");
        let row = workspace_row(master, id).await;
        assert_eq!(row["audience"], stored, "{name}");
        assert_eq!(row["plan_id"], Value::Null, "its own plan is still to pick");
        assert_eq!(row["paid_plan_required"], json!(true));
    }
    let row = workspace_row(master, first).await;
    assert_eq!(row["audience"], Value::Null, "the first one is untouched");
    sqlx::query("delete from plans where id = 'plan_onb_family'")
        .execute(master)
        .await
        .expect("clean");
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one workspace's life, in order
async fn provisioning_the_sync_and_the_sweeps() {
    let Some((master, tenant, tenant_url)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let _alone = TENANT.lock().await;
    let plan = free_plan(&master).await;
    let suffix = std::process::id();
    let ws = format!("ws_onbjob_{suffix}");
    let org = format!("org_onbjob_{suffix}");
    let user = format!("user_onbjob_{suffix}");
    sqlx::raw_sql(
        "delete from workspace_members; delete from workspace_installed_apps;
         delete from task_digest_settings;",
    )
    .execute(&tenant)
    .await
    .ok();
    sqlx::query("delete from system_settings where key = $1")
        .bind(WATERMARK_KEY)
        .execute(&master)
        .await
        .expect("watermark");
    sqlx::query(
        "insert into workspaces (id, clerk_org_id, name, slug, plan_id) values ($1, $2, 'Job Co', $3, $4)",
    )
    .bind(&ws)
    .bind(&org)
    .bind(format!("job-co-{suffix}"))
    .bind(&plan)
    .execute(&master)
    .await
    .expect("workspace");

    let provisioner = Arc::new(TestProvisioner {
        master: master.clone(),
        url: tenant_url.clone(),
        fail: Mutex::new(Some("shard down".to_owned())),
    });
    let identity = Arc::new(
        MemoryIdentity::new()
            .with_organization(Organization {
                id: org.clone(),
                name: "Job Co".to_owned(),
                slug: Some(format!("job-co-{suffix}")),
                ..Organization::default()
            })
            .with_profile(profile(&user, "owner@job.test", "Olga")),
    );
    let job = ProvisionJob::new(
        master.clone(),
        Arc::clone(&provisioner) as Arc<dyn DatabaseProvisioner>,
        tenants(&tenant),
        Some(Arc::clone(&identity) as Arc<dyn Identity>),
    );
    let payload = serde_json::to_value(ProvisionPayload {
        workspace_id: ws.clone(),
        workspace_name: Some("Job Co".to_owned()),
        initial_member_user_id: user.clone(),
        owner_invite: None,
        initial_member: Some(weldsuite_core_onboarding::InitialMember {
            email: Some("owner@job.test".to_owned()),
            name: Some("Olga Silva".to_owned()),
            picture: None,
        }),
        selected_apps: Some(vec!["crm".to_owned(), "helpdesk".to_owned()]),
        slug: None,
        seed_sample_data: None,
    })
    .expect("payload");

    // A failed run marks the workspace failed, with the reason.
    assert!(job.run(&Once, payload.clone()).await.is_err());
    let row = workspace_row(&master, &ws).await;
    assert_eq!(row["provisioning_status"], json!("failed"));
    assert!(
        row["provisioning_error"]
            .as_str()
            .is_some_and(|e| e.contains("shard down"))
    );

    // The retry finishes: ready, the owner, the apps, the digest, credits.
    job.run(&Once, payload.clone()).await.expect("provisioned");
    let row = workspace_row(&master, &ws).await;
    assert_eq!(row["provisioning_status"], json!("ready"));
    assert_eq!(row["provisioning_error"], Value::Null);
    assert!(row["database_provisioned_at"].is_string());
    let owner: (String, String, String) =
        sqlx::query_as("select role, status, email from workspace_members where user_id = $1")
            .bind(&user)
            .fetch_one(&tenant)
            .await
            .expect("owner");
    assert_eq!(
        owner,
        (
            "OWNER".to_owned(),
            "ACTIVE".to_owned(),
            "owner@job.test".to_owned()
        )
    );
    let apps: Vec<String> =
        sqlx::query_scalar("select app_code from workspace_installed_apps order by app_code")
            .fetch_all(&tenant)
            .await
            .expect("apps");
    assert_eq!(apps, ["crm", "helpdesk"]);
    let timezone: String =
        sqlx::query_scalar("select timezone from digest_schedules where workspace_id = $1")
            .bind(&ws)
            .fetch_one(&master)
            .await
            .expect("digest");
    assert_eq!(timezone, "Europe/Amsterdam");
    let wallet: (i32, i32) = sqlx::query_as(
        "select current_balance, monthly_allocation from workspace_credits where workspace_id = $1",
    )
    .bind(&ws)
    .fetch_one(&master)
    .await
    .expect("credits");
    assert_eq!(wallet, (100, 100));

    // Running it again changes nothing twice (no second owner, allocation).
    job.run(&Once, payload).await.expect("again");
    let counts: (i64, i64) = sqlx::query_as(
        "select (select count(*) from credit_transactions where workspace_id = $1),
                (select current_balance from workspace_credits where workspace_id = $1)::bigint",
    )
    .bind(&ws)
    .fetch_one(&master)
    .await
    .expect("counts");
    assert_eq!(counts, (1, 100));

    // ── the identity sync ──
    // A teammate joined (their membership), the owner renamed themselves,
    // the organization was renamed.
    let mate = format!("user_onbmate_{suffix}");
    let identity = sync_identity(&org, &user, &mate, suffix);
    let sync = IdentitySync::new(
        master.clone(),
        Arc::clone(&identity) as Arc<dyn Identity>,
        tenants(&tenant),
        Some(Arc::clone(&provisioner) as Arc<dyn DatabaseProvisioner>),
    );
    identity.record_change(
        "2026-10-29T10:00:00.000001Z",
        IdentityChange::User {
            user_id: user.clone(),
            removed: false,
        },
    );
    identity.record_change(
        "2026-10-29T10:00:01Z",
        IdentityChange::Membership {
            org: org.clone(),
            user_id: mate.clone(),
        },
    );
    identity.record_change(
        "2026-10-29T10:00:02Z",
        IdentityChange::Organization {
            org: org.clone(),
            removed: false,
        },
    );
    // The owner's account, with a picture uploaded in WeldSuite (ADR SEC-020).
    // The workspace was inserted directly, so the sync would otherwise be the
    // first to write the row.
    let uploaded =
        format!("https://storage.test/workspaces/{org}/avatars/{user}_1767225600000.png");
    sqlx::query(
        "insert into users (id, email, image_url) values ($1, 'owner@job.test', $2)
         on conflict (id) do update set image_url = excluded.image_url",
    )
    .bind(&user)
    .bind(&uploaded)
    .execute(&master)
    .await
    .expect("uploaded picture");
    let report = sync.run().await.expect("sync");
    assert_eq!(
        report,
        SyncReport {
            changes: 3,
            users: 1,
            organizations: 1,
            memberships: 2,
            failed: 0,
            watermark: Some("2026-10-29T10:00:02Z".to_owned()),
        }
    );
    let renamed: String = sqlx::query_scalar("select name from workspaces where id = $1")
        .bind(&ws)
        .fetch_one(&master)
        .await
        .expect("name");
    assert_eq!(renamed, "Job Co Renamed");
    let owner: (String, Option<String>) =
        sqlx::query_as("select role, name from workspace_members where user_id = $1")
            .bind(&user)
            .fetch_one(&tenant)
            .await
            .expect("owner");
    // The owner stays OWNER whatever role the provider has.
    assert_eq!(owner, ("OWNER".to_owned(), Some("Olga Petrova".to_owned())));
    // The picture uploaded in WeldSuite wins over the provider's avatar.
    let picture: Option<String> = sqlx::query_scalar("select image_url from users where id = $1")
        .bind(&user)
        .fetch_one(&master)
        .await
        .expect("picture");
    assert_eq!(picture.as_deref(), Some(uploaded.as_str()));
    let mate_row: (String, String) =
        sqlx::query_as("select role, status from workspace_members where user_id = $1")
            .bind(&mate)
            .fetch_one(&tenant)
            .await
            .expect("teammate");
    assert_eq!(mate_row, ("MEMBER".to_owned(), "ACTIVE".to_owned()));
    let master_rows: i64 =
        sqlx::query_scalar("select count(*) from user_workspaces where workspace_id = $1")
            .bind(&ws)
            .fetch_one(&master)
            .await
            .expect("memberships");
    assert_eq!(master_rows, 2);
    // Nothing new: the watermark stays, the last change is read again.
    let quiet = sync.run().await.expect("again");
    assert_eq!(quiet.watermark.as_deref(), Some("2026-10-29T10:00:02Z"));

    // The teammate leaves; then the organization is deleted.
    identity.remove_user(&mate);
    identity.record_change(
        "2026-10-29T10:00:03Z",
        IdentityChange::Membership {
            org: org.clone(),
            user_id: mate.clone(),
        },
    );
    sync.run().await.expect("left");
    let left: Option<String> =
        sqlx::query_scalar("select deleted_at::text from workspace_members where user_id = $1")
            .bind(&mate)
            .fetch_one(&tenant)
            .await
            .expect("left");
    assert!(left.is_some());

    // ── the identity sync on WeldID's event feed ──
    // The owner changed their address and name at WeldID; a ghost account
    // (a member here) was deleted there; a session revocation needs nothing.
    let ghost = format!("user_onbghost_{suffix}");
    sqlx::query("delete from system_settings where key = $1")
        .bind(FEED_WATERMARK_KEY)
        .execute(&master)
        .await
        .expect("feed watermark");
    sqlx::query("insert into users (id, email) values ($1, 'ghost@x.test')")
        .bind(&ghost)
        .execute(&master)
        .await
        .expect("ghost user");
    sqlx::query(
        "insert into user_workspaces (id, user_id, workspace_id, role, status)
         values ($1, $2, $3, 'org:member', 'ACTIVE')",
    )
    .bind(format!("uw_ghost_{suffix}"))
    .bind(&ghost)
    .bind(&ws)
    .execute(&master)
    .await
    .expect("ghost membership");
    sqlx::query(
        "insert into workspace_members (id, user_id, email, role, status)
         values ($1, $2, 'ghost@x.test', 'MEMBER', 'ACTIVE')",
    )
    .bind(format!("mbr_ghost_{suffix}"))
    .bind(&ghost)
    .execute(&tenant)
    .await
    .expect("ghost member");
    let weldid = Arc::new(MemoryIdentity::new().with_profile(UserProfile {
        last_name: Some("Novak".to_owned()),
        ..profile(&user, "olga@new.test", "Olga")
    }));
    weldid.record_event("user.email_changed", &user);
    weldid.record_event("session.revoked", &user);
    weldid.record_event("user.deleted", &ghost);
    let feed_sync = IdentitySync::new(
        master.clone(),
        Arc::clone(&weldid) as Arc<dyn Identity>,
        tenants(&tenant),
        None,
    );
    let report = feed_sync.run_feed().await.expect("feed sync");
    assert_eq!(
        report,
        SyncReport {
            changes: 3,
            users: 2,
            organizations: 0,
            memberships: 0,
            failed: 0,
            watermark: Some("3".to_owned()),
        }
    );
    let owner_now: (String, Option<String>) =
        sqlx::query_as("select email, last_name from users where id = $1")
            .bind(&user)
            .fetch_one(&master)
            .await
            .expect("owner");
    assert_eq!(
        owner_now,
        ("olga@new.test".to_owned(), Some("Novak".to_owned()))
    );
    let owner_member: (Option<String>, Option<String>) =
        sqlx::query_as("select email, name from workspace_members where user_id = $1")
            .bind(&user)
            .fetch_one(&tenant)
            .await
            .expect("owner member");
    assert_eq!(
        owner_member,
        (
            Some("olga@new.test".to_owned()),
            Some("Olga Novak".to_owned())
        )
    );
    let ghost_now: (bool, i64) = sqlx::query_as(
        "select u.is_active, (select count(*) from user_workspaces where user_id = u.id)
           from users u where u.id = $1",
    )
    .bind(&ghost)
    .fetch_one(&master)
    .await
    .expect("ghost");
    assert_eq!(ghost_now, (false, 0));
    let ghost_member: Option<String> =
        sqlx::query_scalar("select deleted_at::text from workspace_members where user_id = $1")
            .bind(&ghost)
            .fetch_one(&tenant)
            .await
            .expect("ghost member");
    assert!(ghost_member.is_some());
    // Nothing new: the feed's watermark stays where it was.
    let quiet = feed_sync.run_feed().await.expect("again");
    assert_eq!((quiet.changes, quiet.watermark.as_deref()), (0, Some("3")));
    let stored: Value = sqlx::query_scalar("select value from system_settings where key = $1")
        .bind(FEED_WATERMARK_KEY)
        .fetch_one(&master)
        .await
        .expect("stored");
    assert_eq!(stored, json!("3"));

    identity
        .delete_organization(&org)
        .await
        .expect("org deleted");
    identity.record_change(
        "2026-10-29T10:00:04Z",
        IdentityChange::Organization {
            org: org.clone(),
            removed: true,
        },
    );
    sync.run().await.expect("deleted");
    let row = workspace_row(&master, &ws).await;
    assert_eq!(row["is_active"], json!(false));
    assert!(row["deleted_at"].is_string());
    assert_eq!(
        row["neon_project_id"],
        Value::Null,
        "the database was torn down"
    );

    // ── the sweeps ──
    // The teardown sweep retries an unfinished teardown past its margin.
    sqlx::query("update workspaces set neon_project_id = 'cnpg:test', deleted_at = now() - interval '3 days' where id = $1")
        .bind(&ws)
        .execute(&master)
        .await
        .expect("unfinished");
    let swept = sweep_unfinished_teardowns(
        &master,
        &(Arc::clone(&provisioner) as Arc<dyn DatabaseProvisioner>),
        Duration::from_hours(48),
    )
    .await;
    assert!(swept.succeeded >= 1, "{swept:?}");
    assert_eq!(
        workspace_row(&master, &ws).await["neon_project_id"],
        Value::Null
    );

    // The deletion sweep deletes the organization of a workspace past its
    // scheduled date, and stamps it.
    let due = format!("ws_onbdue_{suffix}");
    let due_org = format!("org_onbdue_{suffix}");
    sqlx::query(
        "insert into workspaces (id, clerk_org_id, name, slug, scheduled_deletion_at)
         values ($1, $2, 'Due Co', $3, now() - interval '1 day')",
    )
    .bind(&due)
    .bind(&due_org)
    .bind(format!("due-co-{suffix}"))
    .execute(&master)
    .await
    .expect("due");
    // A workspace with no organization is marked deleted all the same.
    let orgless = format!("ws_onbnoorg_{suffix}");
    sqlx::query(
        "insert into workspaces (id, clerk_org_id, name, slug, scheduled_deletion_at)
         values ($1, null, 'No Org Co', $2, now() - interval '1 day')",
    )
    .bind(&orgless)
    .bind(format!("no-org-co-{suffix}"))
    .execute(&master)
    .await
    .expect("orgless");
    let deletions =
        sweep_scheduled_deletions(&master, &(Arc::clone(&identity) as Arc<dyn Identity>))
            .await
            .expect("sweep");
    assert!(deletions.succeeded >= 2, "{deletions:?}");
    assert!(
        identity
            .calls()
            .contains(&IdentityCall::DeleteOrganization(due_org.clone()))
    );
    for id in [&due, &orgless] {
        let row = workspace_row(&master, id).await;
        assert_eq!(row["is_active"], json!(false), "{id}");
        assert!(row["deleted_at"].is_string(), "{id}");
    }
}

/// The provider after the workspace exists: the owner (renamed) and a
/// teammate, the organization renamed.
fn sync_identity(org: &str, owner: &str, mate: &str, suffix: u32) -> Arc<MemoryIdentity> {
    let member = |user_id: &str, role: &str, email: &str, first: &str| Membership {
        id: format!("mem_{user_id}"),
        role: role.to_owned(),
        user: MemberUser {
            user_id: user_id.to_owned(),
            first_name: Some(first.to_owned()),
            last_name: Some("Petrova".to_owned()),
            identifier: email.to_owned(),
            image_url: None,
        },
        ..Membership::default()
    };
    let mut renamed = profile(owner, "owner@job.test", "Olga");
    renamed.last_name = Some("Petrova".to_owned());
    // The provider has its own avatar for the owner, who uploaded another in
    // WeldSuite: the upload has to survive the sync.
    renamed.image_url = Some("https://provider.test/olga.png".to_owned());
    Arc::new(
        MemoryIdentity::new()
            .with_organization(Organization {
                id: org.to_owned(),
                name: "Job Co Renamed".to_owned(),
                slug: Some(format!("job-co-{suffix}")),
                ..Organization::default()
            })
            .with_membership(org, member(owner, "org:member", "owner@job.test", "Olga"))
            .with_membership(org, member(mate, "org:member", "mate@job.test", "Max"))
            .with_profile(renamed)
            .with_profile(profile(mate, "mate@job.test", "Max")),
    )
}

/// The purge of deleted workspaces' objects, on the master alone: a
/// workspace deleted past the margin is enqueued and loses its objects in
/// every bucket under both its refs, then waits for its final pass; one
/// deleted inside the margin, one being moved and one alive whose id the
/// deleted one's is a prefix of keep theirs.
#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)]
async fn deleted_workspaces_lose_their_objects() {
    use weldsuite_core_onboarding::{
        OBJECT_PURGE_KIND, PURGE_WINDOW, PurgeBucket, sweep_deleted_workspace_objects,
    };
    use weldsuite_ports::{DynFileStore, FileStore as _, MemoryFileStore, PutOptions};

    let Some((master, _, _)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let suffix = std::process::id();
    let gone = format!("ws_purge{suffix}");
    let gone_org = format!("org_purge{suffix}");
    let neighbour = format!("ws_purge{suffix}x");
    let fresh = format!("ws_purgefresh{suffix}");
    let moving = format!("ws_purgemove{suffix}");
    let now = time::OffsetDateTime::now_utc();
    let margin = Duration::from_hours(48);
    let ago = |hours: i64| {
        let at = now - time::Duration::hours(hours);
        time::PrimitiveDateTime::new(at.date(), at.time())
    };
    for (id, org, deleted) in [
        (&gone, Some(gone_org.clone()), Some(ago(72))),
        (&neighbour, None, None),
        (&fresh, None, Some(ago(1))),
        (&moving, None, Some(ago(72))),
    ] {
        sqlx::query(
            "insert into workspaces (id, clerk_org_id, name, slug, deleted_at, is_active)
             values ($1, $2, $1, $1, $3, $4)",
        )
        .bind(id)
        .bind(org)
        .bind(deleted)
        .bind(deleted.is_none())
        .execute(&master)
        .await
        .expect("workspace");
    }
    sqlx::query(
        "insert into workspace_database_moves
             (id, workspace_id, kind, status, requested_target, source_neon_project_id,
              source_neon_branch_id, source_database_name, source_role_name, started_by)
         values ($1, $2, 'shard_to_dedicated', 'copying', 'dedicated', 'p', 'b', 'd', 'r', 'ops')",
    )
    .bind(format!("mv_purge{suffix}"))
    .bind(&moving)
    .execute(&master)
    .await
    .expect("move");

    let store = |keys: Vec<String>| async move {
        let store = Arc::new(MemoryFileStore::default());
        for key in keys {
            store
                .put(&key, b"x".to_vec(), &PutOptions::default())
                .await
                .expect("put");
        }
        store
    };
    let private = store(vec![
        format!("workspaces/{gone}/sign/doc.pdf"),
        format!("workspaces/{gone}/a/b.png"),
        format!("workspaces/{gone_org}/files/c.txt"),
        format!("workspaces/{neighbour}/sign/doc.pdf"),
        format!("workspaces/{fresh}/d.txt"),
        format!("workspaces/{moving}/e.txt"),
    ])
    .await;
    let public = store(vec![
        format!("workspaces/{gone_org}/logo.png"),
        format!("workspaces/{neighbour}/logo.png"),
    ])
    .await;
    let buckets = [
        PurgeBucket::files("private", Arc::clone(&private) as Arc<dyn DynFileStore>),
        PurgeBucket::files("public", Arc::clone(&public) as Arc<dyn DynFileStore>),
    ];

    let due_at = |workspace: String| {
        let master = master.clone();
        async move {
            sqlx::query_scalar::<_, time::OffsetDateTime>(
                "select next_due_at from workspace_due_index where kind = $1 and workspace_id = $2",
            )
            .bind(OBJECT_PURGE_KIND)
            .bind(workspace)
            .fetch_optional(&master)
            .await
            .expect("due row")
        }
    };

    let result = sweep_deleted_workspace_objects(&master, &buckets, margin, now).await;
    assert!(result.purged >= 1 && result.objects >= 4, "{result:?}");
    assert!(result.deferred >= 1, "{result:?}");
    let mut left = private.keys();
    left.extend(public.keys());
    left.sort();
    let mut expected = vec![
        format!("workspaces/{neighbour}/sign/doc.pdf"),
        format!("workspaces/{fresh}/d.txt"),
        format!("workspaces/{moving}/e.txt"),
        format!("workspaces/{neighbour}/logo.png"),
    ];
    expected.sort();
    assert_eq!(left, expected);
    // The purged workspace's final pass comes when it leaves the window;
    // the one being moved is looked at again; the one inside the margin and
    // the one alive have no row.
    let leaves = due_at(gone.clone()).await.expect("final pass booked");
    let deleted_at = now - time::Duration::hours(72);
    assert!((leaves - (deleted_at + margin + PURGE_WINDOW)).abs() < time::Duration::seconds(1));
    let retry = due_at(moving.clone()).await.expect("deferred");
    assert!(retry > now);
    assert_eq!(due_at(fresh.clone()).await, None);
    assert_eq!(due_at(neighbour.clone()).await, None);

    // Run again: nothing new for these workspaces, nothing else touched.
    sweep_deleted_workspace_objects(&master, &buckets, margin, now).await;
    assert_eq!(due_at(gone.clone()).await, Some(leaves));
    assert_eq!(private.keys().len() + public.keys().len(), 4);

    // The final pass: a straggler written since goes, and so does the row;
    // the enqueue doesn't take the workspace again.
    private
        .put(
            &format!("workspaces/{gone}/late.txt"),
            b"x".to_vec(),
            &PutOptions::default(),
        )
        .await
        .expect("put");
    let later = leaves + time::Duration::minutes(1);
    let last = sweep_deleted_workspace_objects(&master, &buckets, margin, later).await;
    assert!(last.objects >= 1, "{last:?}");
    assert!(
        !private
            .keys()
            .contains(&format!("workspaces/{gone}/late.txt"))
    );
    assert_eq!(due_at(gone.clone()).await, None);
    sweep_deleted_workspace_objects(&master, &buckets, margin, later).await;
    assert_eq!(due_at(gone).await, None);
    assert!(
        private
            .keys()
            .contains(&format!("workspaces/{neighbour}/sign/doc.pdf"))
    );

    sqlx::query("delete from workspace_database_moves where workspace_id = $1")
        .bind(&moving)
        .execute(&master)
        .await
        .expect("cleanup");
}

/// Somebody who signed up with one of our own addresses: their first
/// workspace is for themselves and has its mailbox, once.
#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // two workspaces of one person, in order
async fn a_login_on_our_own_domain_gets_its_mailbox_with_the_first_workspace() {
    let Some((master, tenant, url)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let _alone = TENANT.lock().await;
    let user = format!("user_onbaddr_{}", std::process::id());
    let name = format!("anna.onb{}", std::process::id());
    let email = format!("{name}@onb-own.test");
    sqlx::query("insert into personal_addresses (email, same_as, user_id) values ($1, $2, $3)")
        .bind(&email)
        .bind(email.replacen('.', "", 1))
        .bind(&user)
        .execute(&master)
        .await
        .expect("address");
    let identity: Arc<dyn Identity> =
        // Organization ids no test running beside this one has.
        Arc::new(
            MemoryIdentity::new()
                .numbering_from(1_000_000)
                .with_profile(profile(&user, &email, "Anna")),
        );
    let jobs = Arc::new(RecordedJobs::default());
    let service = WorkspaceService::new(
        master.clone(),
        Arc::clone(&identity),
        Arc::clone(&jobs) as Arc<dyn DynJobs>,
        None,
    )
    .without_concurrency_pause()
    .requiring_a_trial(true);
    let provision = ProvisionJob::new(
        master.clone(),
        Arc::new(TestProvisioner {
            master: master.clone(),
            url,
            fail: Mutex::new(None),
        }),
        tenants(&tenant),
        Some(Arc::clone(&identity)),
    );
    // Onboards and provisions; the workspace's audience.
    let start = async |label: &str| {
        let started = service
            .onboard(&json!({
                "clerkUserId": user,
                "workspaceName": format!("Onbaddr {label} {}", std::process::id()),
                "initialMember": { "email": email, "name": "Anna de Vries" },
                "createNewOrg": true,
                "audience": "work",
            }))
            .await;
        assert!(started.success, "{started:?}");
        let payload = {
            let jobs = jobs.0.lock().expect("lock");
            jobs.last().expect("a job").payload.clone()
        };
        // A second run of the job changes nothing.
        for _ in 0..2 {
            provision
                .run(&Once, payload.clone())
                .await
                .expect("provisioned");
        }
        let ws = started.workspace_id.expect("workspace");
        let audience = workspace_row(&master, &ws).await["audience"].clone();
        (ws, audience)
    };
    let delivered = async || -> (Option<String>, String, bool) {
        sqlx::query_as(
            "select workspace_id, account_id, is_active from mail_account_registry where email = $1",
        )
        .bind(&email)
        .fetch_one(&master)
        .await
        .expect("one row")
    };

    let (first, audience) = start("first").await;
    assert_eq!(audience, json!("personal"), "whatever was answered");
    let (workspace, account, active) = delivered().await;
    assert_eq!((workspace.as_deref(), active), (Some(first.as_str()), true));
    let mailbox = sqlx::query_as::<_, (String, String, Value, Option<bool>, Option<bool>)>(
        "select id, name, assigned_user_ids, is_default, is_shared from mail_accounts where email = $1",
    )
    .bind(&email)
    .fetch_all(&tenant)
    .await
    .expect("mailbox");
    assert_eq!(
        mailbox,
        [(
            account.clone(),
            "Anna de Vries".to_owned(),
            json!([user]),
            Some(true),
            Some(false)
        )]
    );
    let labels: i64 = sqlx::query_scalar("select count(*) from mail_labels where account_id = $1")
        .bind(&account)
        .fetch_one(&tenant)
        .await
        .expect("labels");
    assert_eq!(labels, 11);

    // With a mailbox, the next one is what they say it is.
    let (_, audience) = start("second").await;
    assert_eq!(audience, Value::Null);
    assert_eq!(delivered().await.0.as_deref(), Some(first.as_str()));

    // Their own workspace is gone: the address goes along to the next.
    sqlx::query("update workspaces set deleted_at = now() where id = $1")
        .bind(&first)
        .execute(&master)
        .await
        .expect("deleted");
    let (third, audience) = start("third").await;
    assert_eq!(audience, json!("personal"));
    assert_eq!(delivered().await.0.as_deref(), Some(third.as_str()));

    for sql in [
        "delete from mail_account_registry where email = $1",
        "delete from personal_addresses where email = $1",
    ] {
        sqlx::query(sql)
            .bind(&email)
            .execute(&master)
            .await
            .expect("clean");
    }
    for sql in [
        "delete from mail_labels where account_id in (select id from mail_accounts where email = $1)",
        "delete from mail_accounts where email = $1",
    ] {
        sqlx::query(sql)
            .bind(&email)
            .execute(&tenant)
            .await
            .expect("clean");
    }
}

/// Billing as the partner routes see it: what was asked of it, and whether a
/// subscription runs.
#[derive(Default)]
struct RecordedResale {
    asked: Mutex<Vec<(String, String, i64)>>,
    running: Mutex<bool>,
}

impl ResalePlans for RecordedResale {
    fn change<'a>(
        &'a self,
        workspace_id: &'a str,
        plan_id: &'a str,
        unit_amount: i64,
    ) -> BoxFuture<'a, Result<bool, ApiError>> {
        self.asked.lock().expect("lock").push((
            workspace_id.to_owned(),
            plan_id.to_owned(),
            unit_amount,
        ));
        let running = *self.running.lock().expect("lock");
        Box::pin(async move { Ok(running) })
    }
}

/// A call of the partner API: the status and the body.
async fn call(
    app: &Router,
    user: &str,
    partner: &str,
    method: &str,
    path: &str,
    body: Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-partner-id", partner)
        .header("content-type", "application/json")
        .extension(AuthContext {
            user_id: user.to_owned(),
            org_id: None,
            session_id: String::new(),
            factor_verification_age: None,
        })
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&bytes).expect("json"))
}

/// Two partners, their people and a plan each may sell.
async fn seed_partners(master: &PgPool) {
    for statement in [
        "delete from workspaces where partner_id in ('ptr_one', 'ptr_two')",
        "delete from workspace_licence_changes where partner_id in ('ptr_one', 'ptr_two')",
        "delete from workspace_licences where partner_id in ('ptr_one', 'ptr_two')",
        "delete from partner_workspace_requests where partner_id in ('ptr_one', 'ptr_two')",
        "delete from partner_members where partner_id in ('ptr_one', 'ptr_two')",
        "delete from partners where id in ('ptr_one', 'ptr_two')",
        "delete from plans where id in ('plan_ptr_business', 'plan_ptr_family')",
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, max_users, monthly_credits, features, sort_order)
         values ('plan_ptr_business', 'Partner Business', 'ptr-business', 40, 384, 'EUR', 50, 100, '{\"limits\": {\"apps\": [\"weldcrm\", \"weldmail\"]}}', 1),
                ('plan_ptr_family', 'Partner Family', 'ptr-family', 10, 100, 'EUR', 5, 0, '{\"flatPrice\": true, \"audience\": \"personal\"}', 2)",
        "insert into users (id, email, first_name, last_name) values
           ('user_ptr_sanne', 'sanne@one.test', 'Sanne', 'Visser'),
           ('user_ptr_lien', 'lien@one.test', 'Lien', null),
           ('user_ptr_other', 'other@two.test', 'Otto', null),
           ('user_ptr_els', 'els@linde.test', 'Els', 'Verhoeven') on conflict do nothing",
        "insert into partners (id, name, country, billing_email, may_collect) values
           ('ptr_one', 'Brightdesk IT', 'NL', 'billing@one.test', false),
           ('ptr_two', 'Other IT', 'BE', 'billing@two.test', false)",
        "insert into partner_members (id, partner_id, user_id, email, role, accepted_at) values
           ('ptm_sanne', 'ptr_one', 'user_ptr_sanne', 'sanne@one.test', 'owner', now()),
           ('ptm_lien', 'ptr_one', 'user_ptr_lien', 'lien@one.test', 'billing', now()),
           ('ptm_other', 'ptr_two', 'user_ptr_other', 'other@two.test', 'owner', now())",
        "insert into partner_workspace_requests (id, partner_id, requester_email, company_name, country_code)
         values ('pwr_linde', 'ptr_one', 'els@linde.test', 'Bakkerij De Linde', 'NL')",
    ] {
        sqlx::query(statement)
            .execute(master)
            .await
            .unwrap_or_else(|error| panic!("{statement}: {error}"));
    }
}

const SANNE: &str = "user_ptr_sanne";
const LIEN: &str = "user_ptr_lien";
const OTHER: &str = "user_ptr_other";

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one partner, from choosing who collects to a paused customer
async fn a_partner_makes_and_runs_workspaces_for_its_customers() {
    let Some((master, tenant, url)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    let _alone = TENANT.lock().await;
    seed_partners(&master).await;
    // Organization ids no test running beside this one has.
    let identity = Arc::new(MemoryIdentity::new().numbering_from(2_000_000));
    let jobs = Arc::new(RecordedJobs::default());
    let resale = Arc::new(RecordedResale::default());
    let service = WorkspaceService::new(
        master.clone(),
        Arc::clone(&identity) as Arc<dyn Identity>,
        Arc::clone(&jobs) as Arc<dyn DynJobs>,
        None,
    )
    .requiring_a_trial(true);
    let app: Router = weldsuite_core_onboarding::partner_router(PartnerState {
        master: master.clone(),
        identity: Some(Arc::clone(&identity) as Arc<dyn Identity>),
        workspace_service: Some(Arc::new(service)),
        mail: None,
        cache: None,
        resale: Some(Arc::clone(&resale) as Arc<dyn ResalePlans>),
    });
    let new = |name: &str, price: i64| {
        json!({ "name": name, "ownerEmail": " Els@Linde.test ", "plan": "ptr-business",
                "users": 6, "price": price })
    };

    // 1. Who may do what: members of this partner only, owners set it up.
    let (status, me) = call(&app, SANNE, "", "GET", "/me", Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["data"][0]["partnerId"], "ptr_one");
    for partner in ["ptr_one", "ptr_nobody"] {
        let (status, body) = call(&app, OTHER, partner, "GET", "/workspaces", Value::Null).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["error"]["code"], "NOT_A_PARTNER");
    }
    let (_, account) = call(&app, SANNE, "ptr_one", "GET", "/account", Value::Null).await;
    let account = &account["data"];
    assert_eq!(account["collects"], Value::Null);
    assert_eq!(account["keepPercent"].as_f64(), Some(25.0));
    assert_eq!(account["me"]["name"], "Sanne Visser");
    let plan = account["plans"]
        .as_array()
        .expect("plans")
        .iter()
        .find(|plan| plan["slug"] == "ptr-business")
        .expect("the business plan");
    assert_eq!(plan["price"], 4000);
    assert_eq!(plan["minimum"], 3200, "a month of the yearly price");
    assert!(
        !account["plans"].to_string().contains("ptr-family"),
        "no plan for private people"
    );
    let (status, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "POST",
        "/workspaces",
        new("Early", 4000),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "CHOOSE_WHO_COLLECTS");
    let choose = |who: &str| json!({ "collects": who });
    let (status, _) = call(
        &app,
        LIEN,
        "ptr_one",
        "PATCH",
        "/account",
        choose("weldsuite"),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "only an owner");

    // 2. Collecting itself takes WeldSuite's approval; until then WeldSuite
    // collects. The account for payouts comes back masked.
    let (status, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "PATCH",
        "/account",
        choose("partner"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["collects"], "weldsuite");
    assert_eq!(body["data"]["collectRequested"], true);
    let (_, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "PATCH",
        "/account",
        choose("weldsuite"),
    )
    .await;
    assert_eq!(body["data"]["collectRequested"], false, "taken back");
    let bank = json!({ "payoutAccount": "NL91 ABNA 0417 1643 01" });
    let (status, _) = call(&app, SANNE, "ptr_one", "PATCH", "/account", bank).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let bank = json!({ "payoutAccount": "nl91 abna 0417 1643 00", "supportPhone": "020 000 0000" });
    let (_, body) = call(&app, SANNE, "ptr_one", "PATCH", "/account", bank).await;
    assert_eq!(body["data"]["payoutAccount"], "NL•• •••• •••• 00");
    assert_eq!(body["data"]["supportPhone"], "020 000 0000");

    // 3. WeldSuite collects: a workspace nobody belongs to yet, without a
    // plan until its owner starts one, on the partner's terms.
    let (status, body) = call(
        &app,
        LIEN,
        "ptr_one",
        "POST",
        "/workspaces",
        new("Linde", 4000),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "POST",
        "/workspaces",
        new("Linde", 3199),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "BELOW_MINIMUM");
    let mut input = new("Bakkerij De Linde", 4500);
    input["requestId"] = json!("pwr_linde");
    let (status, body) = call(&app, SANNE, "ptr_one", "POST", "/workspaces", input.clone()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let made = &body["data"];
    let linde = made["id"].as_str().expect("id").to_owned();
    assert_eq!(made["status"], "invited");
    assert_eq!(made["ownerEmail"], "els@linde.test");
    assert_eq!(made["plan"], "ptr-business");
    assert_eq!((&made["users"], &made["price"]), (&json!(6), &json!(4500)));
    let row = workspace_row(&master, &linde).await;
    assert_eq!(row["partner_id"], "ptr_one");
    assert_eq!(row["billing_mode"], "direct");
    assert_eq!(row["plan_id"], Value::Null);
    assert_eq!(row["paid_plan_required"], true);
    assert!(row["scheduled_deletion_at"].is_string());
    let (_, body) = call(&app, SANNE, "ptr_one", "GET", "/requests", Value::Null).await;
    assert_eq!(body["data"], json!([]), "answered");
    input["name"] = json!("Another");
    let (status, _) = call(&app, SANNE, "ptr_one", "POST", "/workspaces", input).await;
    assert_eq!(status, StatusCode::CONFLICT, "a request has one workspace");
    let again = new("Bakkerij De Linde", 4500);
    let (status, body) = call(&app, SANNE, "ptr_one", "POST", "/workspaces", again).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "MADE_ALREADY");

    // 4. Provisioning puts nobody in it and invites the owner once.
    let provisioner = Arc::new(TestProvisioner {
        master: master.clone(),
        url,
        fail: Mutex::new(None),
    });
    let members = || async {
        sqlx::query_scalar::<_, i64>("select count(*) from workspace_members where user_id = ''")
            .fetch_one(&tenant)
            .await
            .expect("members")
    };
    let job = ProvisionJob::new(
        master.clone(),
        provisioner as Arc<dyn DatabaseProvisioner>,
        tenants(&tenant),
        Some(Arc::clone(&identity) as Arc<dyn Identity>),
    );
    let started: Vec<JobRequest> = std::mem::take(&mut *jobs.0.lock().expect("lock"));
    assert_eq!(started.len(), 1);
    for _ in 0..2 {
        job.run(&Once, started[0].payload.clone())
            .await
            .expect("provisioned");
    }
    assert_eq!(members().await, 0);
    let org = row["clerk_org_id"].as_str().expect("org").to_owned();
    let pending = || async {
        identity
            .invitations(&org, Some("pending"), weldsuite_ports::ListPage::limit(10))
            .await
            .expect("invitations")
            .data
    };
    let invited = pending().await;
    assert_eq!(invited.len(), 1, "{invited:?}");
    assert_eq!(invited[0].email_address, "els@linde.test");
    assert_eq!(invited[0].role, "org:admin");

    // 5. A new invitation takes the last one's place, not every second.
    let path = format!("/workspaces/{linde}/invitation");
    let (status, body) = call(&app, SANNE, "ptr_one", "POST", &path, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let after = pending().await;
    assert_eq!(after.len(), 1);
    assert_ne!(after[0].id, invited[0].id);
    let (status, _) = call(&app, SANNE, "ptr_one", "POST", &path, Value::Null).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    // 6. A price of the partner's goes through billing; another partner
    // can't see the workspace, the customer buys its own users, and nobody
    // pauses what WeldSuite charges for.
    let path = format!("/workspaces/{linde}");
    let price = json!({ "price": 3600 });
    let (status, _) = call(&app, OTHER, "ptr_two", "PATCH", &path, price.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, body) = call(&app, SANNE, "ptr_one", "PATCH", &path, price).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["price"], 3600);
    assert_eq!(
        *resale.asked.lock().expect("lock"),
        [(linde.clone(), "plan_ptr_business".to_owned(), 3600)]
    );
    let (status, _) = call(
        &app,
        SANNE,
        "ptr_one",
        "PATCH",
        &path,
        json!({ "users": 9 }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let pause = json!({ "paused": true });
    let status_path = format!("{path}/status");
    let (status, _) = call(&app, SANNE, "ptr_one", "POST", &status_path, pause.clone()).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, body) = call(
        &app,
        LIEN,
        "ptr_one",
        "GET",
        &format!("{path}/activity"),
        Value::Null,
    )
    .await;
    let told: Vec<&str> = body["data"]
        .as_array()
        .expect("activity")
        .iter()
        .filter_map(|entry| entry["text"].as_str())
        .collect();
    assert_eq!(
        told,
        [
            "Sanne Visser changed the price to €36.00 per user",
            "Sanne Visser sent the invitation again",
            "Sanne Visser created the workspace",
        ]
    );
    let (status, body) = call(
        &app,
        OTHER,
        "ptr_two",
        "GET",
        &format!("{path}/activity"),
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // 7. The owner joined.
    sqlx::query(
        "insert into user_workspaces (id, user_id, workspace_id, role, status, joined_at)
         values ($1, 'user_ptr_els', $2, 'org:admin', 'ACTIVE', now())",
    )
    .bind(format!("uw_{linde}"))
    .bind(&linde)
    .execute(&master)
    .await
    .expect("joined");
    let (_, body) = call(&app, SANNE, "ptr_one", "GET", "/workspaces", Value::Null).await;
    assert_eq!(body["data"][0]["ownerName"], "Els Verhoeven");
    assert_eq!(body["data"][0]["status"], "active");
    let (status, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "PATCH",
        "/account",
        choose("partner"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "asked, not switched: {body}");
    sqlx::query("update partners set may_collect = true where id in ('ptr_one', 'ptr_two')")
        .execute(&master)
        .await
        .expect("approved");
    let (status, body) = call(
        &app,
        SANNE,
        "ptr_one",
        "PATCH",
        "/account",
        choose("partner"),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "it has customers: {body}");

    // 8. The other partner collects itself: the licence decides from the
    // start, and it changes users and pauses.
    let (_, body) = call(
        &app,
        OTHER,
        "ptr_two",
        "PATCH",
        "/account",
        choose("partner"),
    )
    .await;
    assert_eq!(body["data"]["collects"], "partner");
    let (status, body) = call(
        &app,
        OTHER,
        "ptr_two",
        "POST",
        "/workspaces",
        new("Kade", 3200),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let kade = body["data"]["id"].as_str().expect("id").to_owned();
    let row = workspace_row(&master, &kade).await;
    assert_eq!(row["billing_mode"], "partner");
    assert_eq!(row["plan_id"], "plan_ptr_business");
    assert_eq!(row["paid_plan_required"], false);
    assert_eq!(row["scheduled_deletion_at"], Value::Null);
    let path = format!("/workspaces/{kade}");
    let more = json!({ "users": 9 });
    let (status, body) = call(&app, OTHER, "ptr_two", "PATCH", &path, more).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["users"], 9);
    assert_eq!(
        resale.asked.lock().expect("lock").len(),
        1,
        "not billed by WeldSuite"
    );
    let status_path = format!("{path}/status");
    let (_, body) = call(&app, OTHER, "ptr_two", "POST", &status_path, pause).await;
    assert_eq!(body["data"]["status"], "paused");
    let licence: (String, Value, i32) = sqlx::query_as(
        "select status, allowed_apps, max_seats from workspace_licences where workspace_id = $1",
    )
    .bind(&kade)
    .fetch_one(&master)
    .await
    .expect("licence");
    assert_eq!(
        licence,
        ("suspended".to_owned(), json!(["weldcrm", "weldmail"]), 9)
    );

    // A partner that never chose, with customers it bills itself: nor can it
    // switch, and staying as it is needs no more than the approval.
    sqlx::query("update partners set collects = null where id = 'ptr_two'")
        .execute(&master)
        .await
        .expect("not chosen");
    let (status, body) = call(
        &app,
        OTHER,
        "ptr_two",
        "PATCH",
        "/account",
        choose("weldsuite"),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    let (_, body) = call(
        &app,
        OTHER,
        "ptr_two",
        "PATCH",
        "/account",
        choose("partner"),
    )
    .await;
    assert_eq!(body["data"]["collects"], "partner");

    // 9. A suspended partner looks, and changes nothing.
    sqlx::query("update partners set status = 'suspended' where id = 'ptr_two'")
        .execute(&master)
        .await
        .expect("suspended");
    let start = json!({ "paused": false });
    let (status, _) = call(&app, OTHER, "ptr_two", "POST", &status_path, start).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(&app, OTHER, "ptr_two", "GET", "/workspaces", Value::Null).await;
    assert_eq!(status, StatusCode::OK);
}

/// Two partners in November 2026: `ptr_payout`, whose customers pay
/// `WeldSuite`, and `ptr_invoice`, who collects itself.
async fn seed_money(master: &PgPool) {
    for statement in [
        "delete from billing_payments where workspace_id like 'ws_ptrm_%'",
        "delete from billing_invoices where workspace_id like 'ws_ptrm_%'",
        "delete from user_workspaces where workspace_id like 'ws_ptrm_%'",
        "delete from workspaces where id like 'ws_ptrm_%'",
        "delete from workspace_licence_changes where workspace_id like 'ws_ptrm_%'",
        "delete from workspace_licences where workspace_id like 'ws_ptrm_%'",
        "delete from partner_credit_grants where partner_id in ('ptr_payout', 'ptr_invoice')",
        "delete from credit_transactions where workspace_id like 'ws_ptrm_%'",
        "delete from workspace_credits where workspace_id like 'ws_ptrm_%'",
        "delete from partner_statements where partner_id in ('ptr_payout', 'ptr_invoice')",
        "delete from partner_members where partner_id in ('ptr_payout', 'ptr_invoice')",
        "delete from partners where id in ('ptr_payout', 'ptr_invoice')",
        "delete from plans where id = 'plan_ptrm'",
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, sort_order)
         values ('plan_ptrm', 'Money Business', 'ptrm-business', 40, 384, 'EUR', 1)",
        "insert into users (id, email) values ('user_ptrm', 'money@one.test') on conflict do nothing",
        "insert into partners (id, name, country, billing_email, collects, may_collect) values
           ('ptr_payout', 'Payout IT', 'NL', 'b@payout.test', 'weldsuite', false),
           ('ptr_invoice', 'Invoice IT', 'BE', 'b@invoice.test', 'partner', true)",
        "insert into partner_members (id, partner_id, user_id, email, role, accepted_at) values
           ('ptm_payout', 'ptr_payout', 'user_ptrm', 'money@one.test', 'owner', now()),
           ('ptm_invoice', 'ptr_invoice', 'user_ptrm', 'money@one.test', 'owner', now())",
        "insert into workspaces (id, clerk_org_id, name, slug, partner_id, billing_mode, purchased_seats, subscription_status, deleted_at) values
           ('ws_ptrm_paid', 'org_ptrm_1', 'A paid', 'ptrm-1', 'ptr_payout', 'direct', 3, 'active', null),
           ('ws_ptrm_late', 'org_ptrm_2', 'B late', 'ptrm-2', 'ptr_payout', 'direct', 2, 'past_due', null),
           ('ws_ptrm_whole', 'org_ptrm_3', 'C whole', 'ptrm-3', 'ptr_invoice', 'partner', 0, null, null),
           ('ws_ptrm_grew', 'org_ptrm_4', 'D grew', 'ptrm-4', 'ptr_invoice', 'partner', 0, null, null),
           ('ws_ptrm_asked', 'org_ptrm_5', 'E invited', 'ptrm-5', 'ptr_invoice', 'partner', 0, null, null),
           ('ws_ptrm_gone', 'org_ptrm_6', 'F gone', 'ptrm-6', 'ptr_invoice', 'partner', 0, null, '2026-11-03 12:00')",
        "insert into workspace_licences (id, workspace_id, partner_id, allowed_apps, feature_plan_id, max_seats, resale_pricing, created_at)
         select 'wsl_' || id, id, partner_id, '[]', 'plan_ptrm', 2, '{\"type\": \"per_seat\", \"currency\": \"EUR\", \"amount\": 3000}', '2026-10-20Z'
         from workspaces where id like 'ws_ptrm_%'",
        "insert into user_workspaces (id, user_id, workspace_id, role, status, joined_at) values
           ('uw_ptrm_3', 'user_ptrm', 'ws_ptrm_whole', 'OWNER', 'ACTIVE', '2026-10-31 20:00'),
           ('uw_ptrm_4', 'user_ptrm', 'ws_ptrm_grew', 'OWNER', 'ACTIVE', '2026-11-11 08:00')",
        "insert into workspace_licence_changes (id, workspace_id, partner_id, changed_by_type, snapshot, changed_at) values
           ('wlc_ptrm_1', 'ws_ptrm_grew', 'ptr_invoice', 'partner', '{\"ownerEmail\": \"a@b.test\", \"terms\": {\"plan\": \"ptrm-business\", \"users\": 1, \"price\": 3000}}', '2026-10-20Z'),
           ('wlc_ptrm_2', 'ws_ptrm_grew', 'ptr_invoice', 'partner', '{\"terms\": {\"plan\": \"ptrm-business\", \"users\": 2, \"price\": 3000}}', '2026-11-21 10:00Z')",
        "insert into billing_invoices (id, workspace_id, provider, provider_invoice_id, status, paid_at, lines) values
           ('binv_ptrm_1', 'ws_ptrm_paid', 'weldbooks', 'pi_ptrm_1', 'paid', '2026-11-10 10:00', '[{\"kind\": \"plan\", \"amount\": 9000}, {\"kind\": \"domain\", \"amount\": 1200}]')",
        "insert into billing_payments (id, workspace_id, provider, invoice_id, amount, currency, status, paid_at) values
           ('bpy_ptrm_1', 'ws_ptrm_paid', 'mollie', 'binv_ptrm_1', 12342, 'EUR', 'succeeded', '2026-11-10 10:00')",
    ] {
        sqlx::query(statement)
            .execute(master)
            .await
            .unwrap_or_else(|error| panic!("{statement}: {error}"));
    }
}

/// A partner's statements: the month, and the three totals.
async fn closed(master: &PgPool, partner: &str) -> Vec<(String, String, String, String)> {
    sqlx::query_as(
        "select to_char(period_start at time zone 'UTC', 'YYYY-MM'), total_resale::text, total_due::text, total_margin::text
         from partner_statements where partner_id = $1 order by period_start",
    )
    .bind(partner)
    .fetch_all(master)
    .await
    .expect("statements")
}

#[tokio::test(flavor = "multi_thread")]
async fn a_month_closes_with_what_a_partner_is_paid_or_owes() {
    let Some((master, _, _)) = databases() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return;
    };
    seed_money(&master).await;
    let row = |month: &str, resale: &str, due: &str, margin: &str| {
        (
            month.to_owned(),
            resale.to_owned(),
            due.to_owned(),
            margin.to_owned(),
        )
    };
    let close = async |at: time::OffsetDateTime| {
        let report = weldsuite_core_onboarding::close_months(&master, at)
            .await
            .expect("closed");
        assert_eq!(report.failed, 0);
    };

    // 1. November, twice: one statement each. Of the payout, the plan alone.
    // The invoice: 60 for a whole month, 1 user for 10 days and 2 for 10
    // (10 + 20), nothing for the one nobody joined, 3 days of the deleted one.
    // October's day of the first is caught up on.
    close(datetime!(2026-12-01 00:05 UTC)).await;
    close(datetime!(2026-12-01 01:05 UTC)).await;
    assert_eq!(
        closed(&master, "ptr_payout").await,
        [row("2026-11", "90.00", "67.50", "22.50")]
    );
    let october = "25.17"; // 1 of 31 days, and 12 of the deleted one
    assert_eq!(
        closed(&master, "ptr_invoice").await,
        [
            row("2026-10", october, "18.87", "6.30"),
            row("2026-11", "96.00", "72.00", "24.00")
        ]
    );

    // 2. Half of it is refunded: the next payout is lower, or waits.
    sqlx::query("update billing_payments set refunded_amount = 6171 where id = 'bpy_ptrm_1'")
        .execute(&master)
        .await
        .expect("refunded");
    close(datetime!(2027-01-01 00:05 UTC)).await;
    assert_eq!(closed(&master, "ptr_payout").await.len(), 1, "it waits");
    for statement in [
        "insert into billing_invoices (id, workspace_id, provider, provider_invoice_id, status, paid_at, lines) values
           ('binv_ptrm_2', 'ws_ptrm_paid', 'weldbooks', 'pi_ptrm_2', 'paid', '2027-01-10 10:00', '[{\"kind\": \"plan\", \"amount\": 9000}]')",
        "insert into billing_payments (id, workspace_id, provider, invoice_id, amount, currency, status, paid_at) values
           ('bpy_ptrm_2', 'ws_ptrm_paid', 'mollie', 'binv_ptrm_2', 10890, 'EUR', 'succeeded', '2027-01-10 10:00')",
    ] {
        sqlx::query(statement).execute(&master).await.expect("paid");
    }
    close(datetime!(2027-02-01 00:05 UTC)).await;
    assert_eq!(
        closed(&master, "ptr_payout").await[1],
        row("2027-01", "45.00", "33.75", "11.25")
    );

    // 3. What the portal shows.
    let app: Router = weldsuite_core_onboarding::partner_router(PartnerState {
        master: master.clone(),
        identity: None,
        workspace_service: None,
        mail: None,
        cache: None,
        resale: None,
    });
    let money = async |partner: &str| {
        let (status, body) = call(&app, "user_ptrm", partner, "GET", "/money", Value::Null).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["data"].clone()
    };
    let payout = money("ptr_payout").await;
    let late = payout["lines"]
        .as_array()
        .and_then(|lines| lines.iter().find(|line| line["name"] == "B late"))
        .expect("late");
    assert_eq!((&late["paid"], &late["part"]), (&json!(false), &json!(0)));
    assert_eq!(late["amount"], 6000);
    let first = &payout["earlier"][1];
    assert_eq!(first["month"], "2026-11-01");
    assert_eq!(
        (&first["status"], &first["total"]),
        (&json!("due"), &json!(2723))
    );
    assert!(
        first["date"]
            .as_str()
            .expect("date")
            .starts_with("2026-12-05")
    );

    let invoice = money("ptr_invoice").await;
    let lines = invoice["lines"].as_array().expect("lines");
    assert_eq!(lines.len(), 2, "{invoice}");
    assert_eq!(invoice["amount"], 12_000);
    assert_eq!(
        (&invoice["part"], &invoice["vat"]),
        (&json!(9000), &json!(0))
    );
    assert_eq!(lines[0]["plan"], "ptrm-business");

    credits_are_settled(&master, &app).await;
}

/// Extra credits: once per key, on the invoice, and never more than a payout
/// covers.
async fn credits_are_settled(master: &PgPool, app: &Router) {
    let add = async |partner: &str, workspace: &str, key: &str, credits: i64| {
        let request = Request::builder()
            .method("POST")
            .uri(format!("/workspaces/{workspace}/credits"))
            .header("x-partner-id", partner)
            .header("idempotency-key", key)
            .extension(AuthContext {
                user_id: "user_ptrm".to_owned(),
                org_id: None,
                session_id: String::new(),
                factor_verification_age: None,
            })
            .body(Body::from(json!({ "credits": credits }).to_string()))
            .expect("request");
        let response = app.clone().oneshot(request).await.expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let body: Value = serde_json::from_slice(&bytes).expect("json");
        (status, body)
    };
    for _ in 0..2 {
        let (status, body) = add("ptr_invoice", "ws_ptrm_whole", "one", 2000).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["creditsLeft"], 2000, "once");
    }
    let (status, _) = add("ptr_invoice", "ws_ptrm_whole", "odd", 1500).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = add("ptr_invoice", "ws_ptrm_paid", "two", 1000).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "another partner's customer");
    let (_, body) = call(
        app,
        "user_ptrm",
        "ptr_invoice",
        "GET",
        "/money",
        Value::Null,
    )
    .await;
    assert_eq!(body["data"]["part"], 9000 + 2000);
    assert_eq!(body["data"]["lines"][0]["credits"], 2000);

    // Nothing was paid this month, whichever it is: no payout to take it from,
    // and no credits.
    for statement in [
        "delete from partner_statements where partner_id = 'ptr_payout'",
        "delete from billing_payments where workspace_id = 'ws_ptrm_paid'",
        "delete from billing_invoices where workspace_id = 'ws_ptrm_paid'",
    ] {
        sqlx::query(statement)
            .execute(master)
            .await
            .expect("cleared");
    }
    let (status, body) = add("ptr_payout", "ws_ptrm_paid", "one", 1000).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "PAYOUT_TOO_LOW");
    let given: i64 = sqlx::query_scalar(
        "select count(*) from credit_transactions where workspace_id = 'ws_ptrm_paid'",
    )
    .fetch_one(master)
    .await
    .expect("ledger");
    assert_eq!(given, 0);
    for statement in [
        "insert into billing_invoices (id, workspace_id, provider, provider_invoice_id, status, paid_at, lines) values
           ('binv_ptrm_3', 'ws_ptrm_paid', 'weldbooks', 'pi_ptrm_3', 'paid', now() at time zone 'UTC', '[{\"kind\": \"plan\", \"amount\": 9000}]')",
        "insert into billing_payments (id, workspace_id, provider, invoice_id, amount, currency, status) values
           ('bpy_ptrm_3', 'ws_ptrm_paid', 'mollie', 'binv_ptrm_3', 10890, 'EUR', 'succeeded')",
    ] {
        sqlx::query(statement).execute(master).await.expect("paid");
    }
    let before = weldsuite_db::utc_now();
    let (status, body) = add("ptr_payout", "ws_ptrm_late", "one", 1000).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // The month closes with it, under a customer who paid nothing.
    let month = before
        .replace_day(1)
        .expect("first")
        .replace_time(time::Time::MIDNIGHT);
    let next = (month + time::Duration::days(32))
        .replace_day(1)
        .expect("first");
    weldsuite_core_onboarding::close_months(master, (next + time::Duration::hours(1)).assume_utc())
        .await
        .expect("closed");
    let line: (String, String, String) = sqlx::query_as(
        "select resale::text, extra_credits_amount::text, margin::text from partner_statement_lines
         where workspace_id = 'ws_ptrm_late'",
    )
    .fetch_one(master)
    .await
    .expect("line");
    assert_eq!(
        line,
        ("0.00".to_owned(), "10.00".to_owned(), "-10.00".to_owned())
    );
}
