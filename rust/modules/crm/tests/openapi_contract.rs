//! What the native WeldCRM apps read and change, held against the file they
//! generate their client from (`apps/mobile-shared/openapi/weldcrm.yaml`):
//! every CRM operation in it (companies, people and their links, activities
//! and notes, pipelines and deals, the workspace's statuses, lists and
//! sequences), sent as the file describes it through the CRM router as the
//! server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). A change to these routes that would
//! break the apps fails here; change the file with it, as
//! `apps/mobile-shared/README.md` ("Changing the contract") says.
//!
//! The file's other operations are checked where their routes live:
//! `modules/core-team/tests/openapi_contract_weldcrm.rs` (members, workspace
//! settings), `modules/core-objects/tests/weldcrm_openapi_contract.rs`
//! (custom fields), `modules/core-platform/tests/openapi_contract_weldcrm.rs`
//! (a record's history), `modules/core-files/tests/weldcrm_openapi_contract.rs`
//! (its files), `modules/flow/tests/weldcrm_openapi_contract.rs` (its tasks)
//! and the `weldcrm_openapi_contract.rs` tests of mail, call, meet and chat.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's records are named `Native CRM …` (people on their own mail
//! domain), its sequence and member have ids of their own; all of it is
//! replaced at its start and removed at its end. Sequences run without the
//! job runner here: launching and resuming only set the statuses.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_CREATE, ACTIVITIES_DELETE, ACTIVITIES_READ, ACTIVITIES_SCOPE_ALL, ACTIVITIES_UPDATE,
    COMPANIES_CREATE, COMPANIES_DELETE, COMPANIES_READ, COMPANIES_SCOPE_ALL, COMPANIES_UPDATE,
    CONTACTS_CREATE, CONTACTS_READ, CONTACTS_UPDATE, CUSTOMERS_READ, OPPORTUNITIES_CREATE,
    OPPORTUNITIES_DELETE, OPPORTUNITIES_READ, OPPORTUNITIES_SCOPE_ALL, OPPORTUNITIES_UPDATE,
    PEOPLE_CREATE, PEOPLE_DELETE, PEOPLE_READ, PEOPLE_SCOPE_ALL, PEOPLE_UPDATE, PIPELINES_CREATE,
    PIPELINES_READ, SETTINGS_MANAGE,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::{Contract, Endpoint};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const ORG: &str = "org_native_crm";
const USER: &str = "user_native_crm";
/// The test's sequence (a `workflows` row tagged `__type:sequence`).
const SEQUENCE: &str = "wf_native_crm_seq";

/// The operations of weldcrm.yaml checked here.
const CRM_OPERATIONS: &[&str] = &[
    "listPeople",
    "createPerson",
    "getPerson",
    "updatePerson",
    "deletePerson",
    "archivePerson",
    "unarchivePerson",
    "listPersonCompanies",
    "listCompanies",
    "createCompany",
    "getCompany",
    "updateCompany",
    "deleteCompany",
    "archiveCompany",
    "unarchiveCompany",
    "listCompanyPeople",
    "createPersonCompany",
    "updatePersonCompany",
    "deletePersonCompany",
    "listActivities",
    "createActivity",
    "getActivity",
    "updateActivity",
    "deleteActivity",
    "listPipelines",
    "listPipelineStages",
    "listOpportunities",
    "createOpportunity",
    "getOpportunity",
    "updateOpportunity",
    "deleteOpportunity",
    "listCustomerStatuses",
    "listLists",
    "createList",
    "getList",
    "updateList",
    "deleteList",
    "listListMembers",
    "addListMembers",
    "removeListMember",
    "listSequences",
    "getSequence",
    "listSequenceEnrollments",
    "enrollInSequence",
    "launchSequence",
    "pauseSequence",
    "resumeSequence",
    "pauseSequenceEnrollment",
    "resumeSequenceEnrollment",
    "unenrollFromSequence",
];

/// What an earlier run left, children first; then the caller as a member
/// (a new record's owner is the caller, who must be one).
const CLEAN: &str = "
delete from sequence_enrollments where sequence_id = 'wf_native_crm_seq';
delete from workflows where id = 'wf_native_crm_seq';
delete from list_members where list_id in (select id from lists where name like 'Native CRM %');
delete from lists where name like 'Native CRM %';
delete from crm_activities where subject like 'Native CRM %';
delete from crm_opportunities where name like 'Native CRM %';
delete from crm_pipeline_stages where name like 'Native CRM %'
    or pipeline in (select id from crm_pipelines where name like 'Native CRM %');
delete from crm_pipelines where name like 'Native CRM %';
delete from crm_customer_statuses where name like 'Native CRM %';
delete from person_companies
    where person_id in (select id from people where email like '%@crm.native-contract.test')
    or company_id in (select id from companies where name like 'Native CRM %');
delete from people where email like '%@crm.native-contract.test';
delete from companies where name like 'Native CRM %';
delete from workspace_members where id = 'wm_native_crm' or user_id = 'user_native_crm';
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_native_crm', 'user_native_crm', 'owner@crm.native-contract.test', 'Cora Owner',
     'ADMIN', 'ACTIVE', 'INTERNAL');
";

/// A draft sequence with one send step that is set up, so it can launch.
const SEQUENCE_FIXTURE: &str = r#"
insert into workflows (id, name, description, status, steps, tags, created_by) values
    ('wf_native_crm_seq', 'Native CRM onboarding', 'Welcome new customers', 'draft',
     '[{"id":"step_native_crm_1","type":"send_email","name":"Welcome","config":{"to":"{{person.email}}","subject":"Welcome","body":"Hello and welcome."}}]'::jsonb,
     '["__type:sequence"]'::jsonb, 'user_native_crm');
"#;

/// The CRM router behind the session, tenant and permission layers, for a
/// member who may read and change every record, deal, list and sequence.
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
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: [
            PEOPLE_READ,
            PEOPLE_CREATE,
            PEOPLE_UPDATE,
            PEOPLE_DELETE,
            PEOPLE_SCOPE_ALL,
            COMPANIES_READ,
            COMPANIES_CREATE,
            COMPANIES_UPDATE,
            COMPANIES_DELETE,
            COMPANIES_SCOPE_ALL,
            CONTACTS_READ,
            CONTACTS_CREATE,
            CONTACTS_UPDATE,
            ACTIVITIES_READ,
            ACTIVITIES_CREATE,
            ACTIVITIES_UPDATE,
            ACTIVITIES_DELETE,
            ACTIVITIES_SCOPE_ALL,
            OPPORTUNITIES_READ,
            OPPORTUNITIES_CREATE,
            OPPORTUNITIES_UPDATE,
            OPPORTUNITIES_DELETE,
            OPPORTUNITIES_SCOPE_ALL,
            PIPELINES_READ,
            PIPELINES_CREATE,
            CUSTOMERS_READ,
            SETTINGS_MANAGE,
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
                    session_id: "sess_native_crm".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_native_crm".to_owned(),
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

/// The router and the file, and what the steps share.
struct Crm {
    app: Router,
    contract: Contract,
}

impl Crm {
    /// `operation` as the file describes it, which must succeed.
    async fn ok(
        &self,
        operation: &str,
        path: &[(&str, &str)],
        query: &[(&str, &str)],
        body: Option<Value>,
    ) -> Value {
        self.contract
            .success(&self.app, operation, path, query, body.as_ref())
            .await
    }

    /// A setup call the apps don't make (a pipeline, a stage, a status), so
    /// the lists the apps read have the test's rows in them.
    async fn create(&self, uri: &str, body: &Value) -> String {
        let endpoint = Endpoint {
            method: "POST".to_owned(),
            uri: uri.to_owned(),
        };
        let answer = self.contract.send(&self.app, &endpoint, Some(body)).await;
        assert!(
            (200..300).contains(&answer.status),
            "POST {uri} answered {}: {:?}",
            answer.status,
            answer.body
        );
        answer.body.as_ref().map(id).expect("an id")
    }
}

fn id(body: &Value) -> String {
    body["data"]["id"].as_str().expect("an id").to_owned()
}

/// Whether the list (`{ data: [...] }`) has a row with `id`, under `key`.
fn lists(body: &Value, key: &str, id: &str) -> bool {
    body["data"]
        .as_array()
        .is_some_and(|rows| rows.iter().any(|row| row[key] == id))
}

/// The two companies and the person the other steps use: added, found,
/// read, changed, linked (the person's primary company is the first one; a
/// second link is made primary and dropped), archived and back.
#[allow(clippy::too_many_lines)] // one record screen after the other
async fn records(crm: &Crm) -> (String, String, String) {
    crm.ok("listCompanies", &[], &[("limit", "10")], None).await;
    let acme = id(&crm
        .ok(
            "createCompany",
            &[],
            &[],
            Some(json!({
                "name": "Native CRM Acme",
                "industry": "Software",
                "website": "https://acme.example.com",
                "email": "hello@crm.native-contract.test",
                "phone": "+31 20 123 4567",
                "employeeCount": "11-50",
                "isLead": false,
            })),
        )
        .await);
    let globex = id(&crm
        .ok(
            "createCompany",
            &[],
            &[],
            Some(json!({ "name": "Native CRM Globex", "isLead": true })),
        )
        .await);
    let found = crm
        .ok(
            "listCompanies",
            &[],
            &[("search", "Native"), ("isLead", "true"), ("limit", "10")],
            None,
        )
        .await;
    assert!(lists(&found, "id", &globex), "{found}");
    crm.ok("getCompany", &[("id", acme.as_str())], &[], None)
        .await;
    crm.ok(
        "updateCompany",
        &[("id", acme.as_str())],
        &[],
        Some(json!({
            "description": "Builds rockets",
            "vatNumber": "NL123456789B01",
            "lifecycleStage": "customer",
            "tags": ["key-account"],
            "isSupplier": true,
            "primaryAddress": { "street": "Damrak", "houseNumber": "1", "postalCode": "1012 LG", "city": "Amsterdam", "country": "NL" },
        })),
    )
    .await;
    crm.ok("archiveCompany", &[("id", globex.as_str())], &[], None)
        .await;
    crm.ok("unarchiveCompany", &[("id", globex.as_str())], &[], None)
        .await;

    crm.ok("listPeople", &[], &[("limit", "10")], None).await;
    let person = id(&crm
        .ok(
            "createPerson",
            &[],
            &[],
            Some(json!({
                "firstName": "Grace",
                "lastName": "Native",
                "title": "CTO",
                "email": "grace@crm.native-contract.test",
                "directPhone": "+31 20 765 4321",
                "isLead": true,
                "companyIds": [acme],
                "primaryCompanyId": acme,
            })),
        )
        .await);
    let found = crm
        .ok(
            "listPeople",
            &[],
            &[
                ("search", "grace"),
                ("companyId", acme.as_str()),
                ("isLead", "true"),
                ("inCrm", "true"),
                ("limit", "10"),
            ],
            None,
        )
        .await;
    assert!(lists(&found, "id", &person), "{found}");
    crm.ok("getPerson", &[("id", person.as_str())], &[], None)
        .await;
    crm.ok(
        "updatePerson",
        &[("id", person.as_str())],
        &[],
        Some(json!({
            "department": "Engineering",
            "mobilePhone": "+31 6 1234 5678",
            "linkedinUrl": "https://www.linkedin.com/in/grace-native",
            "lifecycleStage": "sales_qualified",
            "preferredLanguage": "nl",
            "tags": ["champion"],
            "notes": "Met at the conference",
            "primaryAddress": { "city": "Utrecht", "country": "NL" },
        })),
    )
    .await;
    crm.ok("archivePerson", &[("id", person.as_str())], &[], None)
        .await;
    crm.ok("unarchivePerson", &[("id", person.as_str())], &[], None)
        .await;

    let theirs = crm
        .ok("listPersonCompanies", &[("id", person.as_str())], &[], None)
        .await;
    assert!(lists(&theirs, "companyId", &acme), "{theirs}");
    let link = id(&crm
        .ok(
            "createPersonCompany",
            &[],
            &[],
            Some(json!({ "personId": person, "companyId": globex, "role": "Advisor", "isPrimary": false })),
        )
        .await);
    crm.ok(
        "updatePersonCompany",
        &[("id", link.as_str())],
        &[],
        Some(json!({ "role": "Board member", "isPrimary": true })),
    )
    .await;
    let people = crm
        .ok("listCompanyPeople", &[("id", globex.as_str())], &[], None)
        .await;
    assert!(lists(&people, "personId", &person), "{people}");
    crm.ok("deletePersonCompany", &[("id", link.as_str())], &[], None)
        .await;
    (acme, globex, person)
}

/// A note on the company and a call with the person: logged, listed per
/// record, read, the note edited and pinned, the call deleted.
async fn activities(crm: &Crm, company: &str, person: &str) {
    crm.ok(
        "listActivities",
        &[],
        &[("customerId", company), ("limit", "10")],
        None,
    )
    .await;
    let note = id(&crm
        .ok(
            "createActivity",
            &[],
            &[],
            Some(json!({
                "type": "note",
                "subject": "Native CRM kick-off",
                "description": "<p>Kick-off went <b>well</b>.</p>",
                "relatedTo": "company",
                "relatedToId": company,
                "relatedToName": "Native CRM Acme",
                "customerId": company,
            })),
        )
        .await);
    let call = id(&crm
        .ok(
            "createActivity",
            &[],
            &[],
            Some(json!({
                "type": "call",
                "subject": "Native CRM intro call",
                "status": "completed",
                "personId": person,
                "contactId": person,
            })),
        )
        .await);
    let theirs = crm
        .ok(
            "listActivities",
            &[],
            &[("personId", person), ("type", "call"), ("limit", "10")],
            None,
        )
        .await;
    assert!(lists(&theirs, "id", &call), "{theirs}");
    crm.ok("getActivity", &[("id", note.as_str())], &[], None)
        .await;
    crm.ok(
        "updateActivity",
        &[("id", note.as_str())],
        &[],
        Some(json!({
            "subject": "Native CRM kick-off (edited)",
            "description": "<p>Edited.</p>",
            "isFavorite": true,
        })),
    )
    .await;
    crm.ok("getActivity", &[("id", note.as_str())], &[], None)
        .await;
    crm.ok("deleteActivity", &[("id", call.as_str())], &[], None)
        .await;
}

/// A pipeline with a stage and a status of the test's own (made through
/// routes the apps don't call), as the deal form lists them: the pipeline
/// and its stage.
async fn pipeline(crm: &Crm) -> (String, String) {
    let pipeline = crm
        .create(
            "/api/pipelines",
            &json!({ "name": "Native CRM sales", "color": "#3b82f6" }),
        )
        .await;
    let stage = crm
        .create(
            "/api/pipeline-stages",
            &json!({
                "name": "Native CRM qualified",
                "position": 0,
                "probability": 20,
                "color": "#22c55e",
                "pipeline": pipeline,
            }),
        )
        .await;
    crm.create(
        "/api/customer-statuses",
        &json!({ "name": "Native CRM partner", "slug": "native_crm_partner", "color": "#8b5cf6" }),
    )
    .await;
    let pipelines = crm
        .ok("listPipelines", &[], &[("limit", "100")], None)
        .await;
    assert!(lists(&pipelines, "id", &pipeline), "{pipelines}");
    let stages = crm
        .ok(
            "listPipelineStages",
            &[],
            &[("pipeline", pipeline.as_str()), ("limit", "200")],
            None,
        )
        .await;
    assert!(lists(&stages, "id", &stage), "{stages}");
    crm.ok("listCustomerStatuses", &[], &[], None).await;
    (pipeline, stage)
}

/// A deal on the test's pipeline: listed, added, found, read, changed and
/// deleted.
async fn deals(crm: &Crm, company: &str, person: &str) {
    let (pipeline, stage) = pipeline(crm).await;
    crm.ok(
        "listOpportunities",
        &[],
        &[("customerId", company), ("limit", "10")],
        None,
    )
    .await;
    let deal = id(&crm
        .ok(
            "createOpportunity",
            &[],
            &[],
            Some(json!({
                "name": "Native CRM renewal",
                "customerId": company,
                "primaryContactId": person,
                "description": "The yearly renewal",
                "amount": "1250.00",
                "currency": "EUR",
                "stageId": stage,
                "stage": "qualified",
                "probability": 20,
                "pipeline": pipeline,
                "closeDate": "2026-12-31",
            })),
        )
        .await);
    let found = crm
        .ok(
            "listOpportunities",
            &[],
            &[
                ("pipeline", pipeline.as_str()),
                ("search", "renewal"),
                ("limit", "10"),
            ],
            None,
        )
        .await;
    assert!(lists(&found, "id", &deal), "{found}");
    crm.ok(
        "listOpportunities",
        &[],
        &[("personId", person), ("limit", "10")],
        None,
    )
    .await;
    crm.ok("getOpportunity", &[("id", deal.as_str())], &[], None)
        .await;
    crm.ok(
        "updateOpportunity",
        &[("id", deal.as_str())],
        &[],
        Some(json!({
            "amount": "1500.00",
            "probability": 40,
            "closeDate": "2027-01-15",
            "nextStep": "Send the quote",
            "tags": ["renewal"],
        })),
    )
    .await;
    crm.ok("getOpportunity", &[("id", deal.as_str())], &[], None)
        .await;
    crm.ok("deleteOpportunity", &[("id", deal.as_str())], &[], None)
        .await;
}

/// A list of companies and one of people: made, found, read, renamed,
/// filled, listed with their records, a member taken out, one list deleted.
async fn crm_lists(crm: &Crm, acme: &str, globex: &str, person: &str) {
    let companies = id(&crm
        .ok(
            "createList",
            &[],
            &[],
            Some(json!({ "name": "Native CRM prospects", "kind": "company", "type": "static" })),
        )
        .await);
    let people = id(&crm
        .ok(
            "createList",
            &[],
            &[],
            Some(json!({ "name": "Native CRM champions", "kind": "person" })),
        )
        .await);
    let found = crm
        .ok(
            "listLists",
            &[],
            &[("search", "Native"), ("kind", "company"), ("limit", "10")],
            None,
        )
        .await;
    assert!(lists(&found, "id", &companies), "{found}");
    crm.ok("getList", &[("id", companies.as_str())], &[], None)
        .await;
    crm.ok(
        "updateList",
        &[("id", companies.as_str())],
        &[],
        Some(json!({ "name": "Native CRM prospects 2027" })),
    )
    .await;
    let added = crm
        .ok(
            "addListMembers",
            &[("id", companies.as_str())],
            &[],
            Some(json!({ "entityIds": [acme, globex] })),
        )
        .await;
    assert_eq!(added["data"]["added"], 2, "{added}");
    crm.ok(
        "addListMembers",
        &[("id", people.as_str())],
        &[],
        Some(json!({ "entityIds": [person] })),
    )
    .await;
    let members = crm
        .ok("listListMembers", &[("id", companies.as_str())], &[], None)
        .await;
    assert!(lists(&members, "entityId", globex), "{members}");
    crm.ok("listListMembers", &[("id", people.as_str())], &[], None)
        .await;
    crm.ok(
        "removeListMember",
        &[("id", companies.as_str()), ("entityId", globex)],
        &[],
        None,
    )
    .await;
    crm.ok("getList", &[("id", companies.as_str())], &[], None)
        .await;
    crm.ok("deleteList", &[("id", people.as_str())], &[], None)
        .await;
}

/// The person through the sequence: found, enrolled, launched, held on
/// their own, the sequence paused and resumed, the person resumed, then
/// taken out.
async fn sequences(crm: &Crm, person: &str) {
    let found = crm
        .ok(
            "listSequences",
            &[],
            &[("search", "Native"), ("limit", "10")],
            None,
        )
        .await;
    assert!(lists(&found, "id", SEQUENCE), "{found}");
    crm.ok("getSequence", &[("id", SEQUENCE)], &[], None).await;
    let enrolled = crm
        .ok(
            "enrollInSequence",
            &[("id", SEQUENCE)],
            &[],
            Some(json!({ "personIds": [person] })),
        )
        .await;
    assert_eq!(enrolled["data"]["enrolled"], 1, "{enrolled}");
    let enrollments = crm
        .ok(
            "listSequenceEnrollments",
            &[("id", SEQUENCE)],
            &[("limit", "10")],
            None,
        )
        .await;
    let enrollment = enrollments["data"][0]["id"]
        .as_str()
        .unwrap_or_else(|| panic!("an enrollment: {enrollments}"))
        .to_owned();
    let launched = crm
        .ok("launchSequence", &[("id", SEQUENCE)], &[], None)
        .await;
    assert_eq!(launched["data"]["activated"], 1, "{launched}");
    let held = [("id", SEQUENCE), ("enrollmentId", enrollment.as_str())];
    crm.ok("pauseSequenceEnrollment", &held, &[], None).await;
    crm.ok("pauseSequence", &[("id", SEQUENCE)], &[], None)
        .await;
    crm.ok("resumeSequence", &[("id", SEQUENCE)], &[], None)
        .await;
    crm.ok("resumeSequenceEnrollment", &held, &[], None).await;
    let active = crm
        .ok(
            "listSequenceEnrollments",
            &[("id", SEQUENCE)],
            &[("status", "active"), ("search", "grace"), ("limit", "10")],
            None,
        )
        .await;
    assert!(lists(&active, "id", &enrollment), "{active}");
    crm.ok(
        "unenrollFromSequence",
        &[("enrollmentId", enrollment.as_str())],
        &[],
        None,
    )
    .await;
}

/// Every CRM operation of weldcrm.yaml, screen by screen as the apps use
/// them; the records are deleted last.
#[tokio::test]
async fn weldcrm_answers_what_the_native_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(SEQUENCE_FIXTURE)
        .execute(&db)
        .await
        .expect("the sequence");
    let crm = Crm {
        app: app(db.clone()),
        contract: Contract::load("weldcrm"),
    };

    let (acme, globex, person) = records(&crm).await;
    activities(&crm, &acme, &person).await;
    deals(&crm, &acme, &person).await;
    crm_lists(&crm, &acme, &globex, &person).await;
    sequences(&crm, &person).await;

    crm.ok("deletePerson", &[("id", person.as_str())], &[], None)
        .await;
    crm.ok("deleteCompany", &[("id", globex.as_str())], &[], None)
        .await;
    crm.ok("deleteCompany", &[("id", acme.as_str())], &[], None)
        .await;

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    crm.contract.finish_only(CRM_OPERATIONS);
}
