//! The meetings the native WeldCRM apps show on a company or person (the
//! Meetings tab, `listMeetings` in `apps/mobile-shared/openapi/weldcrm.yaml`),
//! through `/api/meetings` as the server mounts it, on the real tenant
//! schema (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`; WeldMeet's own file
//! in `tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's meetings have ids of their own, replaced at its start and
//! removed at its end.

use std::sync::Arc;

use axum::Router;
use serde_json::Value;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_meet::{MeetState, MeetWorkflows};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_openapi_contract_crm_meet";
const COMPANY: &str = "comp_contract_crm_meet";
const PERSON: &str = "pers_contract_crm_meet";

const CLEAN: &str = "delete from meetings where id like 'meet_contract_crm_%';";

/// The salesperson's meetings with the company: a scheduled one with the
/// person among its attendees (and a teammate without a name), a past one
/// with the person as a CRM contact and no times; a meeting with someone
/// else; and a teammate's meeting with the company, which a salesperson
/// without `meetings:scope:all` doesn't see.
const FIXTURES: &str = r#"
insert into meetings (id, title, organizer_id, attendees, meeting_type, status, access_type,
    scheduled_start, scheduled_end, created_at, updated_at) values
    ('meet_contract_crm_a', 'Native CRM renewal call', 'user_openapi_contract_crm_meet',
     '[{"counterpartyId": "comp_contract_crm_meet", "personId": "pers_contract_crm_meet", "name": "Grace Customer", "email": "grace@crm-meet.native-contract.test"},
       {"userId": "user_openapi_contract_crm_meet_b", "name": null, "email": "teammate@crm-meet-own.native-contract.test"}]'::jsonb,
     'video', 'scheduled', 'workspace', now() + interval '1 day', now() + interval '1 day 30 minutes',
     now() - interval '1 hour', now() - interval '1 hour'),
    ('meet_contract_crm_b', 'Native CRM kick-off', 'user_openapi_contract_crm_meet',
     '[{"counterpartyId": "comp_contract_crm_meet", "contactId": "pers_contract_crm_meet"}]'::jsonb,
     'video', 'ended', 'workspace', null, null,
     now() - interval '10 days', now() - interval '10 days'),
    ('meet_contract_crm_c', 'Native CRM other company', 'user_openapi_contract_crm_meet',
     '[{"counterpartyId": "comp_contract_crm_meet_other", "name": "Someone Else"}]'::jsonb,
     'video', 'ended', 'workspace', null, null,
     now() - interval '2 hours', now() - interval '2 hours'),
    ('meet_contract_crm_d', 'Native CRM teammate call', 'user_openapi_contract_crm_meet_b',
     '[{"counterpartyId": "comp_contract_crm_meet"}]'::jsonb,
     'video', 'ended', 'workspace', null, null,
     now() - interval '3 hours', now() - interval '3 hours');
"#;

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// `/api` with WeldMeet's routes behind the session, tenant and permission
/// layers, for a salesperson who reads their own meetings. No video rooms,
/// recordings or cache: listing needs none.
fn app(db: PgPool) -> Router {
    let state = MeetState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        realtime: None,
        video: None,
        http: None,
        outbound: OutboundBindings::default(),
        files: None,
        recordings: None,
        workflows: MeetWorkflows::default(),
        tenants: None,
        livekit: None,
        ai: None,
        trusted_proxies: 1,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: vec!["meetings:read".to_owned(), "companies:read".to_owned()],
        role: "MEMBER".to_owned(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_meet::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_crm_meet".to_owned()),
                    session_id: "sess_openapi_contract_crm_meet".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_meet".to_owned(),
                    clerk_org_id: Some("org_openapi_contract_crm_meet".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["id"].as_str())
        .collect()
}

/// A company's meetings, newest first (the caller's own), the next page,
/// and a person's meetings, by `personId` or `contactId`.
#[tokio::test]
async fn record_meetings_are_what_the_weldcrm_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldcrm");

    let company = contract
        .success(
            &app,
            "listMeetings",
            &[],
            &[("counterpartyId", COMPANY), ("limit", "50")],
            None,
        )
        .await;
    assert_eq!(
        ids(&company),
        ["meet_contract_crm_a", "meet_contract_crm_b"],
        "{company}"
    );
    let first = contract
        .success(
            &app,
            "listMeetings",
            &[],
            &[("counterpartyId", COMPANY), ("limit", "1")],
            None,
        )
        .await;
    let cursor = first["pagination"]["cursor"]
        .as_str()
        .unwrap_or_else(|| panic!("no cursor: {first}"));
    let next = contract
        .success(
            &app,
            "listMeetings",
            &[],
            &[
                ("counterpartyId", COMPANY),
                ("cursor", cursor),
                ("limit", "1"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&next), ["meet_contract_crm_b"], "{next}");

    let person = contract
        .success(
            &app,
            "listMeetings",
            &[],
            &[("personId", PERSON), ("limit", "50")],
            None,
        )
        .await;
    assert_eq!(
        ids(&person),
        ["meet_contract_crm_a", "meet_contract_crm_b"],
        "{person}"
    );

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(&["listMeetings"]);
}
