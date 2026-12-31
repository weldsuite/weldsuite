//! `/reports`: the saved reports.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder,
};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{
    ANALYTICS_REPORT_CREATED, ANALYTICS_REPORT_DELETED, ANALYTICS_REPORT_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::{analytics_charts, analytics_reports};

use crate::charts::{chart_copy, chart_json, report_charts};
use crate::input::{copy_title, read_report};
use crate::{APP, Caller, Failure, InsightsState, Reply, json_error, reply, validate};

pub(crate) const REPORT_OWNER_ONLY: &str =
    "Only the report owner or a workspace admin can change this report";

/// The live WeldInsights report with this id.
fn live_report(report_id: &str) -> Condition {
    use analytics_reports::Column;
    Condition::all()
        .add(Column::Id.eq(report_id))
        .add(Column::App.eq(APP))
        .add(Column::DeletedAt.is_null())
}

pub(crate) async fn load_report(
    db: &PgPool,
    report_id: &str,
) -> Result<analytics_reports::Model, Failure> {
    let report = analytics_reports::Entity::find()
        .filter(live_report(report_id))
        .one(&orm(db))
        .await?;
    report.ok_or_else(|| ApiError::not_found("Report", Some(report_id)).into())
}

/// The report, once the caller may change it.
pub(crate) async fn modifiable_report(
    caller: &Caller,
    report_id: &str,
) -> Result<analytics_reports::Model, Failure> {
    let report = load_report(&caller.db, report_id).await?;
    if !caller.may_change(report.created_by_id.as_deref()) {
        return Err(ApiError::forbidden().with_message(REPORT_OWNER_ONLY).into());
    }
    Ok(report)
}

/// `insightReportSchema`.
fn report_json(caller: &Caller, report: &analytics_reports::Model) -> Result<Value, DbErr> {
    let mut row = serde_json::to_value(report).map_err(json_error)?;
    if let Value::Object(fields) = &mut row {
        fields.remove("app");
        fields.remove("deletedAt");
        let can_edit = caller.can_edit(report.created_by_id.as_deref());
        fields.insert("canEdit".to_owned(), Value::Bool(can_edit));
    }
    Ok(row)
}

pub(crate) async fn list(caller: Caller) -> Response {
    reply(listing(&caller).await, "Failed to fetch reports")
}

async fn listing(caller: &Caller) -> Reply {
    use analytics_reports::Column;
    let reports = analytics_reports::Entity::find()
        .filter(Column::App.eq(APP))
        .filter(Column::DeletedAt.is_null())
        .order_by_desc(Column::UpdatedAt)
        .all(&orm(&caller.db))
        .await?;
    let rows = reports
        .iter()
        .map(|report| report_json(caller, report))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Data(rows).into_response())
}

pub(crate) async fn detail(caller: Caller, Path(report_id): Path<String>) -> Response {
    reply(
        detail_of(&caller, &report_id).await,
        "Failed to fetch report",
    )
}

async fn detail_of(caller: &Caller, report_id: &str) -> Reply {
    let report = load_report(&caller.db, report_id).await?;
    let charts = report_charts(&caller.db, report_id)
        .await?
        .iter()
        .map(chart_json)
        .collect::<Result<Vec<_>, _>>()?;
    let report = report_json(caller, &report)?;
    Ok(Data(json!({ "report": report, "charts": charts })).into_response())
}

pub(crate) async fn create(
    State(state): State<InsightsState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        create_from(&state, &caller, &headers, &body).await,
        "Failed to create report",
    )
}

async fn create_from(
    state: &InsightsState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Reply {
    let input = validate(headers, body, |issues, fields| {
        read_report(issues, fields, false)
    })?;
    caller.require_builder(state).await?;
    let id = generate_id("rpt");
    let title = input.title.unwrap_or_default();
    let now = utc_now();
    analytics_reports::Entity::insert(analytics_reports::ActiveModel {
        id: Set(id.clone()),
        app: Set(APP.to_owned()),
        title: Set(title.clone()),
        description: Set(input.description.filter(|text| !text.is_empty())),
        created_by_id: Set(Some(caller.user_id.clone())),
        chart_count: Set(0),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&orm(&caller.db))
    .await?;
    caller.publish(
        state,
        ANALYTICS_REPORT_CREATED,
        &id,
        &json!({ "id": id, "app": APP, "title": title }),
    );
    Ok(Created(json!({ "id": id })).into_response())
}

pub(crate) async fn update(
    State(state): State<InsightsState>,
    caller: Caller,
    Path(report_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        update_from(&state, &caller, &report_id, &headers, &body).await,
        "Failed to update report",
    )
}

async fn update_from(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Reply {
    use analytics_reports::Column;
    let input = validate(headers, body, |issues, fields| {
        read_report(issues, fields, true)
    })?;
    modifiable_report(caller, report_id).await?;
    let mut event = json!({ "id": report_id, "app": APP });
    let mut update = analytics_reports::Entity::update_many()
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()));
    if let Some(title) = input.title {
        event["title"] = Value::String(title.clone());
        update = update.col_expr(Column::Title, Expr::value(title));
    }
    if let Some(description) = input.description {
        event["description"] = Value::String(description.clone());
        let stored = Some(description).filter(|text| !text.is_empty());
        update = update.col_expr(Column::Description, Expr::value(stored));
    }
    update
        .filter(live_report(report_id))
        .exec(&orm(&caller.db))
        .await?;
    caller.publish(state, ANALYTICS_REPORT_UPDATED, report_id, &event);
    Ok(Data(json!({ "id": report_id })).into_response())
}

pub(crate) async fn remove(
    State(state): State<InsightsState>,
    caller: Caller,
    Path(report_id): Path<String>,
) -> Response {
    reply(
        remove_of(&state, &caller, &report_id).await,
        "Failed to delete report",
    )
}

async fn remove_of(state: &InsightsState, caller: &Caller, report_id: &str) -> Reply {
    use analytics_reports::Column;
    modifiable_report(caller, report_id).await?;
    let now = utc_now();
    analytics_reports::Entity::update_many()
        .col_expr(Column::DeletedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(live_report(report_id))
        .exec(&orm(&caller.db))
        .await?;
    caller.publish(
        state,
        ANALYTICS_REPORT_DELETED,
        report_id,
        &json!({ "id": report_id, "app": APP }),
    );
    Ok(NoContent.into_response())
}

pub(crate) async fn duplicate(
    State(state): State<InsightsState>,
    caller: Caller,
    Path(report_id): Path<String>,
) -> Response {
    reply(
        duplicate_of(&state, &caller, &report_id).await,
        "Failed to duplicate report",
    )
}

/// The copy is the caller's, with its charts where they were.
async fn duplicate_of(state: &InsightsState, caller: &Caller, report_id: &str) -> Reply {
    let db = &caller.db;
    let source = load_report(db, report_id).await?;
    caller.require_builder(state).await?;
    let charts = report_charts(db, report_id).await?;
    let id = generate_id("rpt");
    let now = utc_now();
    analytics_reports::Entity::insert(analytics_reports::ActiveModel {
        id: Set(id.clone()),
        app: Set(APP.to_owned()),
        title: Set(copy_title(&source.title)),
        description: Set(source.description),
        created_by_id: Set(Some(caller.user_id.clone())),
        chart_count: Set(i32::try_from(charts.len()).unwrap_or(i32::MAX)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    if !charts.is_empty() {
        let copies = charts.into_iter().map(|chart| {
            let (title, layout, sort_index) =
                (chart.title.clone(), chart.layout.clone(), chart.sort_index);
            chart_copy(
                chart,
                generate_id("cht"),
                &id,
                title,
                layout,
                sort_index,
                now,
            )
        });
        analytics_charts::Entity::insert_many(copies)
            .exec_without_returning(&orm(db))
            .await?;
    }
    caller.publish(
        state,
        ANALYTICS_REPORT_CREATED,
        &id,
        &json!({ "id": id, "app": APP, "duplicatedFrom": report_id }),
    );
    Ok(Created(json!({ "id": id })).into_response())
}
