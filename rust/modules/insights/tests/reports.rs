//! Reports and their charts through the WeldInsights router: who may change
//! what, what the plan allows, and the events it publishes.
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: every test looks at its
//! own rows.

use serde_json::{Value, json};
use weldsuite_analytics::AnalyticsAllowances;
use weldsuite_insights::{InsightsState, Plans};
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

fn api(person: &Person, events: &Events, builds: bool) -> Api {
    let state = InsightsState {
        events: events.publisher(),
        plans: Plans::Fixed(AnalyticsAllowances {
            history_months: None,
            report_builder: builds,
            scheduled_reports: builds,
            exports: builds,
        }),
    };
    person.calls(weldsuite_insights::router(state, &gate()))
}

fn chart() -> Value {
    json!({
        "title": "Won",
        "chartType": "number",
        "entity": "weldcrm",
        "metric": "crm.won_value",
        "timeRange": "last_30_days",
        "groupBy": "none",
        "sortOrder": "desc",
        "limit": null,
        "compareWith": "previous_period",
        "color": "#3b82f6",
        "smoothCurve": true,
        "fillArea": true,
        "showDataLabels": false,
        "showLegend": true,
    })
}

#[tokio::test]
async fn a_report_is_built_arranged_copied_and_deleted() {
    let Some(db) = tenant_db() else { return };
    let events = Events::new();
    let admin = Person::new(&db).with_role("ADMIN");
    let api = api(&admin, &events, true);

    let id = id_of(&api.create("/reports", json!({ "title": " Sales " })).await);
    let report = format!("/reports/{id}");
    let charts = format!("{report}/charts");
    let chart_id = id_of(&api.create(&charts, chart()).await);

    let detail = api.get(&report).await;
    assert_eq!(detail["report"]["title"], "Sales");
    assert_eq!(detail["report"]["chartCount"], 1);
    assert_eq!(detail["report"]["canEdit"], true);
    assert_eq!(detail["charts"][0]["entity"], "weldcrm");
    assert_eq!(detail["charts"][0]["layout"], Value::Null);

    let place = json!({ "x": 0, "y": 0, "w": 6, "h": 4, "minW": 3 });
    let layouts = json!({ "layouts": [{ "chartId": chart_id, "layout": place }] });
    let arranged = api.patch(&format!("{charts}/layouts"), layouts).await;
    assert_eq!(arranged["updated"], 1);
    assert_eq!(api.get(&report).await["charts"][0]["layout"], place);

    // A duplicated chart is not arranged yet; a duplicated report is.
    let one = format!("{charts}/{chart_id}");
    let copy_id = id_of(&api.create(&format!("{one}/duplicate"), json!({})).await);
    let detail = api.get(&report).await;
    assert_eq!(detail["charts"][1]["id"], copy_id);
    assert_eq!(detail["charts"][1]["title"], "Won (Copy)");
    assert_eq!(detail["charts"][1]["layout"], Value::Null);

    let copy = id_of(&api.create(&format!("{report}/duplicate"), json!({})).await);
    let copy = api.get(&format!("/reports/{copy}")).await;
    assert_eq!(copy["report"]["title"], "Sales (Copy)");
    assert_eq!(copy["report"]["chartCount"], 2);
    assert_eq!(copy["charts"][0]["layout"], place);

    api.delete(&one).await;
    assert_eq!(api.get(&report).await["report"]["chartCount"], 1);
    api.delete(&report).await;
    api.expect(404, "GET", &report, Value::Null).await;

    assert_eq!(
        events.names().await,
        [
            "analytics_chart.created",
            "analytics_chart.created",
            "analytics_chart.deleted",
            "analytics_chart.updated",
            "analytics_report.created",
            "analytics_report.created",
            "analytics_report.deleted",
        ]
    );
}

#[tokio::test]
async fn only_the_maker_or_a_manager_changes_a_report() {
    let Some(db) = tenant_db() else { return };
    let events = Events::new();
    let maker = Person::new(&db).with_role("MEMBER");
    let other = maker.colleague().with_role("MEMBER");
    let viewer = maker.colleague().with_role("VIEWER");
    let admin = maker.colleague().with_role("ADMIN");

    let made = api(&maker, &events, true)
        .create("/reports", json!({ "title": "Mine" }))
        .await;
    let report = format!("/reports/{}", id_of(&made));

    let theirs = api(&other, &events, true);
    assert_eq!(theirs.get(&report).await["report"]["canEdit"], false);
    let rename = json!({ "title": "Theirs" });
    theirs.expect(403, "PUT", &report, rename.clone()).await;
    theirs.expect(403, "DELETE", &report, Value::Null).await;

    let reading = api(&viewer, &events, true);
    assert_eq!(reading.get(&report).await["report"]["canEdit"], false);
    reading
        .refuses(&[("POST", "/reports"), ("PUT", report.as_str())])
        .await;

    let managing = api(&admin, &events, true);
    assert_eq!(managing.get(&report).await["report"]["canEdit"], true);
    managing.expect(200, "PUT", &report, rename).await;
    managing.delete(&report).await;
}

#[tokio::test]
async fn building_needs_the_plan() {
    let Some(db) = tenant_db() else { return };
    let events = Events::new();
    let admin = Person::new(&db).with_role("ADMIN");
    let paid = api(&admin, &events, true);
    let id = id_of(&paid.create("/reports", json!({ "title": "Kept" })).await);
    let report = format!("/reports/{id}");
    let charts = format!("{report}/charts");

    let free = api(&admin, &events, false);
    for (path, body) in [
        ("/reports".to_owned(), json!({ "title": "New" })),
        (format!("{report}/duplicate"), json!({})),
        (charts, chart()),
    ] {
        let refused = free.expect(403, "POST", &path, body).await;
        assert_eq!(refused["error"]["code"], "PLAN_REQUIRED");
    }
    // Reading, renaming and deleting stay.
    free.get(&report).await;
    free.expect(200, "PUT", &report, json!({ "title": "Renamed" }))
        .await;
    free.delete(&report).await;
}

#[tokio::test]
async fn a_chart_needs_its_apps_analytics() {
    let Some(db) = tenant_db() else { return };
    let events = Events::new();
    let person = Person::new(&db).holding(&[
        "weldinsights:dashboards:read",
        "weldinsights:dashboards:create",
        "weldinsights:dashboards:update",
    ]);
    let api = api(&person, &events, true);
    let id = id_of(&api.create("/reports", json!({ "title": "No CRM" })).await);
    let charts = format!("/reports/{id}/charts");
    api.expect(403, "POST", &charts, chart()).await;
}
