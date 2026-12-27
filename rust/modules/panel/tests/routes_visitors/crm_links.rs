//! `/api/panel/crm-links` (ADR PANEL-017): a tracked user's or group's
//! WeldCRM record, linking it by hand, turning its automatic match down and
//! clearing either, and the activity of a WeldCRM person's users and a
//! company's groups.
//!
//! Every change publishes `panel_crm_link:*` with ids only: the user id and
//! the group key never go on the bus (ADR EVT-005).

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_db::PgPool;

use crate::canned::session_row;
use crate::common::{
    ALL, TestApp, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel, person,
    read,
};

/// What linking users needs: the profile, and seeing and changing every
/// WeldCRM person.
const LINK_PEOPLE: &[&str] = &[
    keys::PANEL_PEOPLE_READ,
    keys::PANEL_PEOPLE_DELETE,
    keys::PEOPLE_READ,
    keys::PEOPLE_SCOPE_ALL,
    keys::PEOPLE_UPDATE,
];

fn profile_query(project_id: &str, key: &str) -> String {
    format!("/panel/crm-links/profile?projectId={project_id}&kind=person&key={key}")
}

fn group_query(project_id: &str, key: &str) -> String {
    format!(
        "/panel/crm-links/profile?projectId={project_id}&kind=group&groupType=company&key={key}"
    )
}

pub(crate) async fn crm_person(
    db: &PgPool,
    name: &str,
    email: &str,
    owner: Option<&str>,
) -> String {
    let id = fresh("per_");
    sqlx::query(
        "insert into people (id, display_name, email, owner_id, in_crm) values ($1, $2, $3, $4, true)",
    )
    .bind(&id)
    .bind(name)
    .bind(email)
    .bind(owner)
    .execute(db)
    .await
    .expect("a WeldCRM person");
    id
}

pub(crate) async fn crm_company(db: &PgPool, name: &str, website: &str) -> String {
    let id = fresh("cmp_");
    sqlx::query("insert into companies (id, name, display_name, website) values ($1, $2, $2, $3)")
        .bind(&id)
        .bind(name)
        .bind(website)
        .execute(db)
        .await
        .expect("a WeldCRM company");
    id
}

/// A group as the project state holds it, which the forward match reads.
fn state_group(key: &str, domain: &str) -> weldsuite_panel::project_state::Group {
    let mut properties = serde_json::Map::new();
    properties.insert("domain".to_owned(), json!(domain));
    weldsuite_panel::project_state::Group {
        group_type: "company".to_owned(),
        group_key: key.to_owned(),
        properties,
        first_seen: "2026-11-01T10:00:00.000Z".to_owned(),
        last_seen: "2026-11-27T10:00:00.000Z".to_owned(),
    }
}

/// Makes `project_id` the oldest project. The WeldCRM lookups read a
/// workspace's oldest `MAX_PROJECTS` projects, and the tests share one tenant
/// database that other tests (and earlier runs) fill with projects.
async fn make_oldest(db: &PgPool, project_id: &str) {
    sqlx::query(
        "update panel_projects set created_at = (select min(created_at) from panel_projects) - interval '1 second' where id = $1",
    )
    .bind(project_id)
    .execute(db)
    .await
    .expect("an old project");
}

/// A WeldCRM person's users in `project_id`: the tests share one tenant
/// database, whose other projects the lookup also reads.
fn in_project<'a>(usage: &'a Value, project_id: &str) -> Vec<&'a Value> {
    usage["people"]
        .as_array()
        .expect("people")
        .iter()
        .filter(|entry| entry["projectId"] == project_id)
        .collect()
}

async fn link_rows(db: &PgPool, project_id: &str) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "select panel_key, crm_id, status from panel_crm_links where project_id = $1 order by panel_key",
    )
    .bind(project_id)
    .fetch_all(db)
    .await
    .expect("link rows")
}

/// The `panel_crm_link:*` events, after checking none carries `secret`.
async fn link_events(app: &TestApp, action: &str, secret: &str) -> Vec<Value> {
    let events: Vec<Value> = app
        .events()
        .await
        .into_iter()
        .filter(|e| e["eventType"] == format!("panel_crm_link:{action}"))
        .collect();
    for event in &events {
        assert!(
            !event.to_string().contains(secret),
            "visitor data on the bus: {event}"
        );
    }
    events
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    let body = json!({ "projectId": "pnp_1", "kind": "person", "key": "u-1", "crmId": "per_1" });
    let cases: [(&str, &str, Option<&Value>, Vec<&str>); 7] = [
        (
            "GET",
            "/panel/crm-links/profile?projectId=pnp_1&kind=person&key=u-1",
            None,
            vec![keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ],
        ),
        (
            "PUT",
            "/panel/crm-links/profile",
            Some(&body),
            vec![keys::PANEL_PEOPLE_READ],
        ),
        // Changing a link also needs the WeldCRM record's update permission.
        (
            "PUT",
            "/panel/crm-links/profile",
            Some(&body),
            vec![keys::PEOPLE_UPDATE],
        ),
        (
            "POST",
            "/panel/crm-links/profile/reject",
            Some(&body),
            vec![keys::PEOPLE_UPDATE],
        ),
        // The WeldCRM tabs open with either permission, so only without both.
        (
            "GET",
            "/panel/crm-links/people/per_1",
            None,
            vec![keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ],
        ),
        (
            "GET",
            "/panel/crm-links/people/per_1/usage",
            None,
            vec![keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ],
        ),
        (
            "GET",
            "/panel/crm-links/companies/cmp_1",
            None,
            vec![keys::PANEL_PEOPLE_READ, keys::COMPANIES_READ],
        ),
    ];
    let everything: Vec<&str> = ALL
        .iter()
        .chain(LINK_PEOPLE)
        .chain(&[keys::COMPANIES_READ, keys::COMPANIES_UPDATE])
        .copied()
        .collect();
    for (method, path, body, missing) in cases {
        let granted: Vec<&str> = everything
            .iter()
            .copied()
            .filter(|p| !missing.contains(p))
            .collect();
        let app = panel(lazy_pool()).permissions(&granted).build();
        let (status, answer) = app.call(method, path, body).await;
        assert_error(status, &answer, StatusCode::FORBIDDEN, "FORBIDDEN");
        let published = app.events().await;
        assert!(published.is_empty(), "{published:?}");
    }

    // DELETE without `people:update` is refused before anything is read.
    let app = panel(lazy_pool())
        .permissions(&[keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ])
        .build();
    let (status, answer) = app
        .delete("/panel/crm-links/profile?projectId=pnp_1&kind=person&key=u-1")
        .await;
    assert_error(status, &answer, StatusCode::FORBIDDEN, "FORBIDDEN");
}

#[tokio::test]
async fn profiles_are_validated_before_anything_is_read() {
    let app = panel(lazy_pool()).permissions(LINK_PEOPLE).build();
    let (status, body) = app
        .get("/panel/crm-links/profile?projectId=pnp_1&kind=group&key=acme")
        .await;
    assert_invalid(status, &body, &["groupType"]);
    let (status, body) = app
        .get("/panel/crm-links/profile?projectId=pnp_1&kind=person&groupType=company&key=u-1")
        .await;
    assert_invalid(status, &body, &["groupType"]);
    let (status, body) = app
        .get("/panel/crm-links/profile?projectId=pnp_1&kind=visitor&key=u-1")
        .await;
    assert_invalid(status, &body, &["kind"]);
    let (status, body) = app
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": "pnp_1", "kind": "person", "key": "u-1" }),
        )
        .await;
    assert_invalid(status, &body, &["crmId"]);
    let (status, body) = app.get("/panel/crm-links/companies/cmp_1?days=3").await;
    assert_invalid(status, &body, &["days"]);
}

#[tokio::test]
async fn a_user_is_matched_by_email_linked_turned_down_cleared_and_erased() {
    let Some((db, master)) = databases() else {
        return;
    };
    // `ALL` for the project it makes; the link routes need `LINK_PEOPLE`.
    let permissions: Vec<&str> = ALL.iter().chain(LINK_PEOPLE).copied().collect();
    let app = panel(db.clone())
        .master(master)
        .permissions(&permissions)
        .build();
    let (project_id, _) = app.website(&fresh("Links ")).await;
    make_oldest(&db, &project_id).await;
    let email = format!("{}@example.com", fresh("ada"));
    let ada = crm_person(&db, "Ada", &email.to_uppercase(), None).await;
    let other = crm_person(&db, "Ada (old)", &fresh("x@example.com"), None).await;
    app.project_state.with(|data| {
        data.people = vec![person("u-ada", Some(&email), &["a-1"])];
    });

    // An anonymous id finds its user; the same email (any case) is the match.
    let link = read(&app, &profile_query(&project_id, "a-1")).await;
    assert_eq!(link["record"]["id"], ada.as_str(), "{link}");
    assert_eq!(link["record"]["kind"], "person");
    assert_eq!(link["source"], "email");
    assert_eq!(link["rejected"], Value::Null);
    assert_eq!(link["canEdit"], true);
    let usage = read(&app, &format!("/panel/crm-links/people/{ada}")).await;
    let found = in_project(&usage, &project_id);
    assert_eq!(found.len(), 1, "{usage}");
    assert_eq!(found[0]["person"]["userId"], "u-ada");
    assert_eq!(found[0]["source"], "email");

    // Linked by hand to another person: the match no longer counts.
    let (status, linked) = app
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": project_id, "kind": "person", "key": "u-ada", "crmId": other }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    assert_eq!(linked["data"]["record"]["id"], other.as_str());
    assert_eq!(linked["data"]["source"], "manual");
    let created = link_events(&app, "created", "u-ada").await;
    assert_eq!(created.len(), 1, "{created:?}");
    assert_eq!(created[0]["data"]["crmId"], other.as_str());
    let usage = read(&app, &format!("/panel/crm-links/people/{ada}")).await;
    assert!(in_project(&usage, &project_id).is_empty(), "{usage}");
    let usage = read(&app, &format!("/panel/crm-links/people/{other}")).await;
    let found = in_project(&usage, &project_id);
    assert_eq!(found.len(), 1, "{usage}");
    assert_eq!(found[0]["source"], "manual");

    // Turned down: no record, the match named as rejected.
    let (status, rejected) = app
        .post(
            "/panel/crm-links/profile/reject",
            &json!({ "projectId": project_id, "kind": "person", "key": "u-ada", "crmId": ada }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{rejected}");
    assert_eq!(rejected["data"]["record"], Value::Null);
    assert_eq!(rejected["data"]["rejected"]["id"], ada.as_str());
    assert_eq!(link_events(&app, "updated", "u-ada").await.len(), 1);
    let usage = read(&app, &format!("/panel/crm-links/people/{ada}")).await;
    assert!(in_project(&usage, &project_id).is_empty(), "{usage}");

    // Cleared: the match is back.
    let (status, _) = app.delete(&profile_query(&project_id, "u-ada")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(link_events(&app, "deleted", "u-ada").await.len(), 1);
    let link = read(&app, &profile_query(&project_id, "u-ada")).await;
    assert_eq!(link["record"]["id"], ada.as_str());
    assert_eq!(link_rows(&db, &project_id).await, vec![]);

    // A record the member cannot see can't be linked.
    let hidden = crm_person(&db, "Hidden", &fresh("h@example.com"), Some("someone_else")).await;
    let own = panel(db.clone())
        .like(&app)
        .permissions(&[
            keys::PANEL_PEOPLE_READ,
            keys::PEOPLE_READ,
            keys::PEOPLE_UPDATE,
        ])
        .build();
    let (status, body) = own
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": project_id, "kind": "person", "key": "u-ada", "crmId": hidden }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    // Nor is someone else's person a match they are shown.
    let link = read(&own, &profile_query(&project_id, "u-ada")).await;
    assert_eq!(link["record"], Value::Null, "{link}");

    // Erasing the user removes their row.
    let (status, _) = app
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": project_id, "kind": "person", "key": "u-ada", "crmId": other }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(link_rows(&db, &project_id).await.len(), 1);
    let (status, body) = app
        .delete(&format!("/panel/people/u-ada?projectId={project_id}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(link_rows(&db, &project_id).await, vec![]);
}

#[tokio::test]
async fn a_company_finds_its_groups_by_the_match_property_and_by_hand() {
    let Some((db, master)) = databases() else {
        return;
    };
    let permissions: Vec<&str> = ALL
        .iter()
        .copied()
        .chain([
            keys::COMPANIES_READ,
            keys::COMPANIES_SCOPE_ALL,
            keys::COMPANIES_UPDATE,
        ])
        .collect();
    let app = panel(db.clone())
        .master(master)
        .permissions(&permissions)
        .build();
    let (project_id, _) = app.website(&fresh("Groups ")).await;
    make_oldest(&db, &project_id).await;
    let (status, created) = app
        .post(
            "/panel/group-types",
            &json!({ "projectId": project_id, "groupType": "company", "nameSingular": "Account", "namePlural": "Accounts", "crmMatchProperty": "domain" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");

    let domain = format!("{}.example", fresh("acme"));
    let acme = crm_company(&db, "Acme", &format!("https://www.{domain}/")).await;
    let globex = crm_company(
        &db,
        "Globex",
        &format!("https://{}.example", fresh("globex")),
    )
    .await;
    let groups = [("acme-1", domain.as_str()), ("acme-2", "nobody.example")];
    app.project_state.with(|data| {
        data.groups = groups
            .iter()
            .map(|(key, value)| state_group(key, value))
            .collect();
    });
    for (key, value) in groups {
        sqlx::query(
            "insert into panel_groups (id, workspace_id, project_id, group_type, group_key, properties, first_seen, last_seen) \
             values ($1, $2, $3, 'company', $4, $5, now(), now())",
        )
        .bind(fresh("pngr_"))
        .bind(&app.workspace_id)
        .bind(&project_id)
        .bind(key)
        .bind(json!({ "domain": value }))
        .execute(&db)
        .await
        .expect("a group row");
    }

    // The match property's domain finds the company.
    let link = read(&app, &group_query(&project_id, "acme-1")).await;
    assert_eq!(link["record"]["id"], acme.as_str(), "{link}");
    assert_eq!(link["source"], "property");
    let usage = read(&app, &format!("/panel/crm-links/companies/{acme}?days=30")).await;
    assert_eq!(usage["days"], 30);
    let groups = usage["groups"].as_array().expect("groups");
    assert_eq!(groups.len(), 1, "{usage}");
    assert_eq!(groups[0]["group"]["groupKey"], "acme-1");
    assert_eq!(groups[0]["typeName"], "Account");
    assert_eq!(groups[0]["source"], "property");

    // A group linked by hand joins its company; turning a match down drops it.
    let (status, linked) = app
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": project_id, "kind": "group", "groupType": "company", "key": "acme-2", "crmId": acme }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    let (status, _) = app
        .post(
            "/panel/crm-links/profile/reject",
            &json!({ "projectId": project_id, "kind": "group", "groupType": "company", "key": "acme-1", "crmId": acme }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let usage = read(&app, &format!("/panel/crm-links/companies/{acme}")).await;
    let keys: Vec<&str> = usage["groups"]
        .as_array()
        .expect("groups")
        .iter()
        .filter_map(|g| g["group"]["groupKey"].as_str())
        .collect();
    assert_eq!(keys, vec!["acme-2"], "{usage}");
    assert!(link_events(&app, "created", "acme-").await.len() >= 2);
    let usage = read(&app, &format!("/panel/crm-links/companies/{globex}")).await;
    assert_eq!(usage["groups"], json!([]), "{usage}");

    // Deleting a group deletes its row.
    app.project_state.with(|data| {
        data.groups = vec![state_group("acme-2", "nobody.example")];
    });
    let (status, _) = app
        .delete(&format!(
            "/panel/groups/company/acme-2?projectId={project_id}"
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let rows = link_rows(&db, &project_id).await;
    assert_eq!(
        rows,
        vec![("acme-1".to_owned(), acme.clone(), "rejected".to_owned())]
    );
}

/// The usage statements' canned rows, and one recorded visit.
fn usage_rows(app: &TestApp) {
    app.engine.answer_with(|query| {
        Ok(match query.name.as_str() {
            "usage.days" => vec![
                json!({ "day": "2026-11-26T00:00:00", "n": 4 }),
                json!({ "day": "2026-11-27T00:00:00", "n": 12 }),
            ],
            "usage.totals" => vec![json!({ "n": 16, "sessions": 3 })],
            "usage.pages" => vec![json!({ "name": "/pricing", "n": 7 })],
            "usage.events" => vec![json!({ "name": "Invoice sent", "n": 2 })],
            "sessions.list" => vec![session_row("s-1", "u-ada", Some("u-ada"))],
            "sessions.chunks" => vec![json!({ "session_id": "s-1", "chunks": 2 })],
            _ => Vec::new(),
        })
    });
}

#[tokio::test]
async fn a_persons_usage_has_their_days_totals_and_visits() {
    let Some((db, master)) = databases() else {
        return;
    };
    let permissions: Vec<&str> = ALL.iter().chain(LINK_PEOPLE).copied().collect();
    let app = panel(db.clone())
        .master(master)
        .permissions(&permissions)
        .build();
    let (project_id, _) = app.website(&fresh("Usage ")).await;
    make_oldest(&db, &project_id).await;
    let email = format!("{}@example.com", fresh("ada"));
    let ada = crm_person(&db, "Ada", &email, None).await;
    app.project_state.with(|data| {
        data.people = vec![person("u-ada", Some(&email), &["a-1"])];
    });
    usage_rows(&app);

    let path = format!("/panel/crm-links/people/{ada}/usage?timezone=Europe/Amsterdam");
    let usage = read(&app, &path).await;
    let found = in_project(&usage, &project_id);
    assert_eq!(found.len(), 1, "{usage}");
    let entry = found[0];
    assert_eq!(entry["source"], "email");
    assert_eq!(entry["person"]["userId"], "u-ada");
    assert_eq!(
        entry["days"],
        json!([{ "day": "2026-11-26", "events": 4 }, { "day": "2026-11-27", "events": 12 }])
    );
    assert_eq!(entry["eventCount"], 16);
    assert_eq!(entry["sessionCount"], 3);
    assert_eq!(
        entry["topPages"],
        json!([{ "path": "/pricing", "count": 7 }])
    );
    assert_eq!(
        entry["topEvents"],
        json!([{ "name": "Invoice sent", "count": 2 }])
    );
    assert_eq!(
        entry["visits"],
        json!([{
            "sessionId": "s-1",
            "startedAt": "2026-11-27T10:00:00.000Z",
            "durationSeconds": 330,
            "pageviews": 3,
            "entryPage": "/",
            "hasRecording": true,
        }])
    );

    // Without the recordings permission the visit stays, its recording is not told.
    let own = panel(db.clone())
        .like(&app)
        .permissions(&[keys::PEOPLE_READ, keys::PEOPLE_SCOPE_ALL])
        .build();
    usage_rows(&own);
    let usage = read(&own, &path).await;
    let found = in_project(&usage, &project_id);
    assert_eq!(found[0]["visits"][0]["sessionId"], "s-1", "{usage}");
    assert_eq!(found[0]["visits"][0]["hasRecording"], false, "{usage}");

    // A time zone that doesn't exist is the caller's mistake.
    let (status, body) = app
        .get(&format!(
            "/panel/crm-links/people/{ada}/usage?timezone=Mars/Base"
        ))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // An engine that fails is an error, never an empty chart.
    app.engine
        .answer_with(|_| Err("the engine is down".to_owned()));
    let (status, body) = app.get(&path).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");

    // Someone else's person is not found.
    let hidden = crm_person(&db, "Hidden", &fresh("h@example.com"), Some("someone_else")).await;
    let limited = panel(db.clone())
        .like(&app)
        .permissions(&[keys::PANEL_PEOPLE_READ, keys::PEOPLE_READ])
        .build();
    let (status, body) = limited
        .get(&format!("/panel/crm-links/people/{hidden}/usage"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
