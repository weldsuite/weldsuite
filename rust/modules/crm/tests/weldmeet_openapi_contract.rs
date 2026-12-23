//! The contacts the native WeldMeet apps read (`/api/people`: the People
//! tab, where a call starts, and a contact's page with its companies and
//! status: `listPeople`, `getPerson`, `listPersonCompanies`,
//! `listCustomerStatuses`; the notes, activities and deals on its tabs, each
//! opened on its own page: `getActivity`, `getOpportunity`, and the company
//! page, `getCompany`), held against the file they generate their
//! client from (`apps/mobile-shared/openapi/weldmeet.yaml`). The file's
//! meeting operations are checked in
//! `rust/modules/meet/tests/openapi_contract.rs`; the one here, through the
//! CRM router as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). Change the file with the routes, as
//! `apps/mobile-shared/README.md` ("Changing the contract") says.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's contacts are on their own domain, its companies and status carry
//! its name; all are cleaned at its start and its end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_READ, ACTIVITIES_SCOPE_ALL, COMPANIES_READ, COMPANIES_SCOPE_ALL, CUSTOMERS_READ,
    OPPORTUNITIES_READ, OPPORTUNITIES_SCOPE_ALL, PEOPLE_READ, PEOPLE_SCOPE_ALL,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ORG: &str = "org_meet_native_people";
const USER: &str = "user_meet_native_people";

/// The operations of weldmeet.yaml checked here.
const PEOPLE_OPERATIONS: &[&str] = &[
    "listPeople",
    "getPerson",
    "listPersonCompanies",
    "listCustomerStatuses",
    "listActivities",
    "listOpportunities",
    "getActivity",
    "getOpportunity",
    "getCompany",
];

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

/// `/api/people` behind the session, tenant and permission layers, for a
/// member who may read every contact.
fn app(db: PgPool) -> Router {
    let state = CrmState {
        services: CrmServices {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
        lookup: weldsuite_crm::CompanyLookup::default(),
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [
            PEOPLE_READ,
            PEOPLE_SCOPE_ALL,
            COMPANIES_READ,
            COMPANIES_SCOPE_ALL,
            CUSTOMERS_READ,
            ACTIVITIES_READ,
            ACTIVITIES_SCOPE_ALL,
            OPPORTUNITIES_READ,
            OPPORTUNITIES_SCOPE_ALL,
        ]
        .map(str::to_owned)
        .to_vec(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_crm::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_meet_native_people".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_meet_native_people".to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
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

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 2).expect("tenant pool"))
}

/// Drop what an earlier run left, links first.
async fn clean(db: &PgPool) {
    sqlx::raw_sql(
        "delete from crm_activities where id like 'act_meet_oc_%'; \
         delete from crm_opportunities where id like 'opp_meet_oc_%'; \
         delete from person_companies where id like 'pc_meet_oc_%'; \
         delete from people where email like '%@people.meet-contract.test'; \
         delete from companies where name like 'Meet Contract %'; \
         delete from crm_customer_statuses where slug = 'meet_partner';",
    )
    .execute(db)
    .await
    .expect("clean");
}

/// A contact with every field set, at two companies (one link without a
/// role), one with none, and the workspace's own status.
const PEOPLE_FIXTURES: &str = r#"
insert into people (id, first_name, last_name, full_name, display_name, title, department, email, direct_phone, mobile_phone, avatar_url, linkedin_url, primary_address, owner_id, account_manager_id, status, lifecycle_stage, preferred_language, tags, notes) values
    ('per_meet_oc_grace', 'Grace', 'Hopper', 'Grace Hopper', 'Grace Hopper', 'Rear admiral', 'Navy', 'grace@people.meet-contract.test', '+31 20 123 4567', '+31 6 1234 5678', 'https://example.test/grace.png', 'https://www.linkedin.com/in/grace-hopper-meet', '{"street": "Damrak", "houseNumber": "1", "postalCode": "1012 LG", "city": "Amsterdam", "country": "NL"}'::jsonb, 'user_meet_native_people', 'user_meet_native_manager', 'meet_partner', 'customer', 'nl', '["champion", "navy"]'::jsonb, 'Met at the conference'),
    ('per_meet_oc_bare', null, null, null, 'bare@people.meet-contract.test', null, null, 'bare@people.meet-contract.test', null, null, null, null, null, null, null, 'active', null, null, null, null);
insert into companies (id, name, display_name, industry) values
    ('cmp_meet_oc_acme', 'Meet Contract Acme', 'Meet Contract Acme', 'Aerospace'),
    ('cmp_meet_oc_globex', 'Meet Contract Globex', 'Meet Contract Globex', null);
insert into person_companies (id, person_id, company_id, role, is_primary) values
    ('pc_meet_oc_acme', 'per_meet_oc_grace', 'cmp_meet_oc_acme', 'Rear admiral', true),
    ('pc_meet_oc_globex', 'per_meet_oc_grace', 'cmp_meet_oc_globex', null, false);
insert into crm_customer_statuses (id, name, slug, color, sort_order) values
    ('cst_meet_oc_partner', 'Meet Contract Partner', 'meet_partner', '#8b5cf6', 0);
"#;

/// The contact's notes, calls and deals.
const TAB_FIXTURES: &str = r#"
insert into crm_activities (id, type, subject, description, person_id, contact_id, assigned_to_id, status) values
    ('act_meet_oc_note', 'note', 'Meet Contract note', '<p>Met at the conference.</p>', 'per_meet_oc_grace', 'per_meet_oc_grace', 'user_meet_native_people', 'completed'),
    ('act_meet_oc_call', 'call', 'Meet Contract call', null, 'per_meet_oc_grace', null, 'user_meet_native_people', 'completed');
insert into crm_opportunities (id, name, customer_id, person_ids, amount, stage, owner_id, status) values
    ('opp_meet_oc_renewal', 'Meet Contract renewal', 'cmp_meet_oc_acme', '["per_meet_oc_grace"]'::jsonb, 1250, 'qualified', 'user_meet_native_people', 'open');
"#;

/// `listPeople`, `getPerson`, `listPersonCompanies`,
/// `listCustomerStatuses`, `listActivities` and `listOpportunities` of
/// weldmeet.yaml: a contact with every field set
/// (and two company links, one without a role) and one with none, listed
/// whole and found by searching, read one by one, with the workspace's own
/// status, and the contact's notes, calls and deals.
#[tokio::test]
async fn people_answer_what_the_native_meet_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    clean(&db).await;
    sqlx::raw_sql(PEOPLE_FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    sqlx::raw_sql(TAB_FIXTURES)
        .execute(&db)
        .await
        .expect("activity and deal fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldmeet");

    contract
        .success(&app, "listPeople", &[], &[("limit", "10")], None)
        .await;
    let found = contract
        .success(
            &app,
            "listPeople",
            &[],
            &[("search", "people.meet-contract"), ("limit", "10")],
            None,
        )
        .await;
    let people = found["data"].as_array().expect("a list");
    for id in ["per_meet_oc_grace", "per_meet_oc_bare"] {
        assert!(
            people.iter().any(|p| p["id"] == id),
            "{id} is not in {found}"
        );
    }
    let first = contract
        .success(
            &app,
            "listPeople",
            &[],
            &[("search", "people.meet-contract"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(first["pagination"]["hasMore"], true, "{first}");
    let cursor = first["pagination"]["cursor"]
        .as_str()
        .expect("a cursor")
        .to_owned();
    contract
        .success(
            &app,
            "listPeople",
            &[],
            &[
                ("search", "people.meet-contract"),
                ("limit", "1"),
                ("cursor", cursor.as_str()),
            ],
            None,
        )
        .await;

    for person in ["per_meet_oc_grace", "per_meet_oc_bare"] {
        let one = contract
            .success(&app, "getPerson", &[("personId", person)], &[], None)
            .await;
        assert_eq!(one["data"]["id"], person, "{one}");
        if person == "per_meet_oc_grace" {
            assert_eq!(one["data"]["department"], "Navy", "{one}");
            assert_eq!(one["data"]["primaryAddress"]["city"], "Amsterdam", "{one}");
            assert_eq!(one["data"]["tags"][0], "champion", "{one}");
        }
        let links = contract
            .success(
                &app,
                "listPersonCompanies",
                &[("personId", person)],
                &[],
                None,
            )
            .await;
        let count = links["data"].as_array().map_or(0, Vec::len);
        assert_eq!(count, if person == "per_meet_oc_grace" { 2 } else { 0 });
    }
    let statuses = contract
        .success(&app, "listCustomerStatuses", &[], &[], None)
        .await;
    assert!(
        statuses["data"]
            .as_array()
            .is_some_and(|all| all.iter().any(|s| s["slug"] == "meet_partner")),
        "{statuses}"
    );

    tabs_and_their_records(&app, &contract).await;

    clean(&db).await;
    contract.finish_only(PEOPLE_OPERATIONS);
}

/// The contact's tabs (activity, notes, deals), and the page each of their
/// rows opens, with the company page.
async fn tabs_and_their_records(app: &Router, contract: &Contract) {
    let activity = contract
        .success(
            app,
            "listActivities",
            &[],
            &[("personId", "per_meet_oc_grace"), ("limit", "10")],
            None,
        )
        .await;
    assert!(
        activity["data"]
            .as_array()
            .is_some_and(|all| all.iter().any(|a| a["id"] == "act_meet_oc_call")),
        "{activity}"
    );
    let notes = contract
        .success(
            app,
            "listActivities",
            &[],
            &[
                ("type", "note"),
                ("contactId", "per_meet_oc_grace"),
                ("limit", "10"),
            ],
            None,
        )
        .await;
    assert!(
        notes["data"]
            .as_array()
            .is_some_and(|all| all.iter().any(|a| a["id"] == "act_meet_oc_note")),
        "{notes}"
    );
    let deals = contract
        .success(
            app,
            "listOpportunities",
            &[],
            &[("personId", "per_meet_oc_grace"), ("limit", "10")],
            None,
        )
        .await;
    assert!(
        deals["data"]
            .as_array()
            .is_some_and(|all| all.iter().any(|d| d["id"] == "opp_meet_oc_renewal")),
        "{deals}"
    );

    // A row of the tabs opens its record's page.
    for id in ["act_meet_oc_note", "act_meet_oc_call"] {
        let one = contract
            .success(app, "getActivity", &[("activityId", id)], &[], None)
            .await;
        assert_eq!(one["data"]["id"], id, "{one}");
    }
    let deal = contract
        .success(
            app,
            "getOpportunity",
            &[("opportunityId", "opp_meet_oc_renewal")],
            &[],
            None,
        )
        .await;
    assert_eq!(deal["data"]["stage"], "qualified", "{deal}");
    for id in ["cmp_meet_oc_acme", "cmp_meet_oc_globex"] {
        let company = contract
            .success(app, "getCompany", &[("companyId", id)], &[], None)
            .await;
        assert_eq!(company["data"]["id"], id, "{company}");
    }
}
