//! `/reports/{id}/charts`: a report's charts.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{
    ANALYTICS_CHART_CREATED, ANALYTICS_CHART_DELETED, ANALYTICS_CHART_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::{analytics_charts, analytics_reports};

use crate::input::{ChartInput, check_chart, copy_title, present_layout, read_chart, read_layouts};
use crate::metrics::{asker, grants};
use crate::reports::modifiable_report;
use crate::{APP, Caller, Failure, InsightsState, Reply, json_error, reply, validate};

/// The report's live charts.
fn live_charts(report_id: &str) -> sea_orm::Select<analytics_charts::Entity> {
    analytics_charts::Entity::find()
        .filter(analytics_charts::Column::ReportId.eq(report_id))
        .filter(analytics_charts::Column::App.eq(APP))
        .filter(analytics_charts::Column::DeletedAt.is_null())
}

/// The report's live charts, in the order they were added.
pub(crate) async fn report_charts(
    db: &PgPool,
    report_id: &str,
) -> Result<Vec<analytics_charts::Model>, DbErr> {
    live_charts(report_id)
        .order_by_asc(analytics_charts::Column::SortIndex)
        .order_by_asc(analytics_charts::Column::CreatedAt)
        .all(&orm(db))
        .await
}

async fn load_chart(
    db: &PgPool,
    report_id: &str,
    chart_id: &str,
) -> Result<analytics_charts::Model, Failure> {
    let chart = live_charts(report_id)
        .filter(analytics_charts::Column::Id.eq(chart_id))
        .one(&orm(db))
        .await?;
    chart.ok_or_else(|| ApiError::not_found("Chart", Some(chart_id)).into())
}

/// `insightChartSchema`.
pub(crate) fn chart_json(chart: &analytics_charts::Model) -> Result<Value, DbErr> {
    let mut row = serde_json::to_value(chart).map_err(json_error)?;
    if let Value::Object(fields) = &mut row {
        for key in [
            "app",
            "createdAt",
            "updatedAt",
            "deletedAt",
            "aggregation",
            "sortIndex",
        ] {
            fields.remove(key);
        }
        for (key, fallback) in [
            ("timeRange", "last_30_days"),
            ("groupBy", "none"),
            ("sortOrder", "asc"),
        ] {
            if fields.get(key).is_none_or(Value::is_null) {
                fields.insert(key.to_owned(), Value::String(fallback.to_owned()));
            }
        }
        fields.insert("layout".to_owned(), present_layout(&chart.layout));
    }
    Ok(row)
}

/// A copy of a chart into `report_id`, with its title and place as given.
pub(crate) fn chart_copy(
    chart: analytics_charts::Model,
    id: String,
    report_id: &str,
    title: String,
    layout: Value,
    sort_index: i32,
    now: PrimitiveDateTime,
) -> analytics_charts::ActiveModel {
    analytics_charts::ActiveModel {
        id: Set(id),
        report_id: Set(report_id.to_owned()),
        app: Set(APP.to_owned()),
        title: Set(title),
        description: Set(chart.description),
        chart_type: Set(chart.chart_type),
        entity_: Set(chart.entity_),
        metric: Set(chart.metric),
        color: Set(chart.color),
        smooth_curve: Set(chart.smooth_curve),
        fill_area: Set(chart.fill_area),
        show_data_labels: Set(chart.show_data_labels),
        show_legend: Set(chart.show_legend),
        time_range: Set(chart.time_range),
        group_by: Set(chart.group_by),
        aggregation: Set(chart.aggregation),
        sort_order: Set(chart.sort_order),
        limit: Set(chart.limit),
        compare_with: Set(chart.compare_with),
        layout: Set(layout),
        sort_index: Set(sort_index),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
}

/// How many live charts the report has.
async fn chart_count(db: &PgPool, report_id: &str) -> Result<i32, DbErr> {
    let count = live_charts(report_id).count(&orm(db)).await?;
    Ok(i32::try_from(count).unwrap_or(i32::MAX))
}

/// The report changed with its charts: its time, and how many it has.
async fn touch_report(db: &PgPool, report_id: &str, now: PrimitiveDateTime) -> Result<(), DbErr> {
    use analytics_reports::Column;
    let count = chart_count(db, report_id).await?;
    analytics_reports::Entity::update_many()
        .col_expr(Column::ChartCount, Expr::value(count))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::Id.eq(report_id))
        .filter(Column::App.eq(APP))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// The plan builds reports, and the chart asks for something the caller may
/// read.
async fn may_build(
    state: &InsightsState,
    caller: &Caller,
    entity: &str,
    metric: &str,
    group_by: &str,
    time_range: &str,
) -> Result<(), Failure> {
    caller.require_builder(state).await?;
    let grants = grants(caller);
    let asker = asker(caller, &grants);
    check_chart(entity, metric, group_by, time_range, |app| {
        asker.may_read(app)
    })?;
    Ok(())
}

fn chart_event(chart_id: &str, report_id: &str) -> Value {
    json!({ "id": chart_id, "reportId": report_id, "app": APP })
}

pub(crate) async fn create(
    State(state): State<InsightsState>,
    caller: Caller,
    Path(report_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        create_from(&state, &caller, &report_id, &headers, &body).await,
        "Failed to create chart",
    )
}

async fn create_from(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Reply {
    let input: ChartInput = validate(headers, body, read_chart)?;
    modifiable_report(caller, report_id).await?;
    may_build(
        state,
        caller,
        &input.entity,
        &input.metric,
        &input.group_by,
        &input.time_range,
    )
    .await?;
    let db = &caller.db;
    let sort_index = chart_count(db, report_id).await?;
    let id = generate_id("cht");
    let now = utc_now();
    analytics_charts::Entity::insert(analytics_charts::ActiveModel {
        id: Set(id.clone()),
        report_id: Set(report_id.to_owned()),
        app: Set(APP.to_owned()),
        title: Set(input.title),
        description: Set(input.description.filter(|text| !text.is_empty())),
        chart_type: Set(input.chart_type),
        entity_: Set(input.entity),
        metric: Set(input.metric),
        color: Set(input.color),
        smooth_curve: Set(input.smooth_curve),
        fill_area: Set(input.fill_area),
        show_data_labels: Set(input.show_data_labels),
        show_legend: Set(input.show_legend),
        time_range: Set(Some(input.time_range)),
        group_by: Set(Some(input.group_by)),
        sort_order: Set(Some(input.sort_order)),
        limit: Set(input.limit),
        compare_with: Set(input.compare_with),
        // JSON `null`: nobody has arranged it yet.
        layout: Set(Value::Null),
        sort_index: Set(sort_index),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    touch_report(db, report_id, now).await?;
    caller.publish(
        state,
        ANALYTICS_CHART_CREATED,
        &id,
        &chart_event(&id, report_id),
    );
    Ok(Created(json!({ "id": id })).into_response())
}

pub(crate) async fn update(
    State(state): State<InsightsState>,
    caller: Caller,
    Path((report_id, chart_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        update_from(&state, &caller, &report_id, &chart_id, &headers, &body).await,
        "Failed to update chart",
    )
}

/// Replaces everything but where the chart sits.
async fn update_from(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    chart_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Reply {
    use analytics_charts::Column;
    let input: ChartInput = validate(headers, body, read_chart)?;
    modifiable_report(caller, report_id).await?;
    let db = &caller.db;
    load_chart(db, report_id, chart_id).await?;
    may_build(
        state,
        caller,
        &input.entity,
        &input.metric,
        &input.group_by,
        &input.time_range,
    )
    .await?;
    let now = utc_now();
    let description = input.description.filter(|text| !text.is_empty());
    analytics_charts::Entity::update_many()
        .col_expr(Column::Title, Expr::value(input.title))
        .col_expr(Column::Description, Expr::value(description))
        .col_expr(Column::ChartType, Expr::value(input.chart_type))
        .col_expr(Column::Entity, Expr::value(input.entity))
        .col_expr(Column::Metric, Expr::value(input.metric))
        .col_expr(Column::Color, Expr::value(input.color))
        .col_expr(Column::SmoothCurve, Expr::value(input.smooth_curve))
        .col_expr(Column::FillArea, Expr::value(input.fill_area))
        .col_expr(Column::ShowDataLabels, Expr::value(input.show_data_labels))
        .col_expr(Column::ShowLegend, Expr::value(input.show_legend))
        .col_expr(Column::TimeRange, Expr::value(Some(input.time_range)))
        .col_expr(Column::GroupBy, Expr::value(Some(input.group_by)))
        .col_expr(Column::SortOrder, Expr::value(Some(input.sort_order)))
        .col_expr(Column::Limit, Expr::value(input.limit))
        .col_expr(Column::CompareWith, Expr::value(input.compare_with))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::Id.eq(chart_id))
        .filter(Column::ReportId.eq(report_id))
        .filter(Column::App.eq(APP))
        .filter(Column::DeletedAt.is_null())
        .exec(&orm(db))
        .await?;
    touch_report(db, report_id, now).await?;
    caller.publish(
        state,
        ANALYTICS_CHART_UPDATED,
        chart_id,
        &chart_event(chart_id, report_id),
    );
    Ok(Data(json!({ "id": chart_id })).into_response())
}

pub(crate) async fn remove(
    State(state): State<InsightsState>,
    caller: Caller,
    Path((report_id, chart_id)): Path<(String, String)>,
) -> Response {
    reply(
        remove_of(&state, &caller, &report_id, &chart_id).await,
        "Failed to delete chart",
    )
}

async fn remove_of(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    chart_id: &str,
) -> Reply {
    use analytics_charts::Column;
    modifiable_report(caller, report_id).await?;
    let db = &caller.db;
    load_chart(db, report_id, chart_id).await?;
    let now = utc_now();
    analytics_charts::Entity::update_many()
        .col_expr(Column::DeletedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::Id.eq(chart_id))
        .filter(Column::ReportId.eq(report_id))
        .filter(Column::App.eq(APP))
        .filter(Column::DeletedAt.is_null())
        .exec(&orm(db))
        .await?;
    touch_report(db, report_id, now).await?;
    caller.publish(
        state,
        ANALYTICS_CHART_DELETED,
        chart_id,
        &chart_event(chart_id, report_id),
    );
    Ok(NoContent.into_response())
}

pub(crate) async fn duplicate(
    State(state): State<InsightsState>,
    caller: Caller,
    Path((report_id, chart_id)): Path<(String, String)>,
) -> Response {
    reply(
        duplicate_of(&state, &caller, &report_id, &chart_id).await,
        "Failed to duplicate chart",
    )
}

async fn duplicate_of(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    chart_id: &str,
) -> Reply {
    modifiable_report(caller, report_id).await?;
    let db = &caller.db;
    let original = load_chart(db, report_id, chart_id).await?;
    may_build(
        state,
        caller,
        &original.entity_,
        &original.metric,
        original.group_by.as_deref().unwrap_or("none"),
        original.time_range.as_deref().unwrap_or("last_30_days"),
    )
    .await?;
    let sort_index = chart_count(db, report_id).await?;
    let now = utc_now();
    let title = copy_title(&original.title);
    // The copy is not arranged yet.
    let id = generate_id("cht");
    let copy = chart_copy(
        original,
        id.clone(),
        report_id,
        title,
        Value::Null,
        sort_index,
        now,
    );
    analytics_charts::Entity::insert(copy)
        .exec_without_returning(&orm(db))
        .await?;
    touch_report(db, report_id, now).await?;
    let mut event = chart_event(&id, report_id);
    event["duplicatedFrom"] = Value::String(chart_id.to_owned());
    caller.publish(state, ANALYTICS_CHART_CREATED, &id, &event);
    Ok(Created(json!({ "id": id })).into_response())
}

pub(crate) async fn arrange(
    State(state): State<InsightsState>,
    caller: Caller,
    Path(report_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        arrange_from(&state, &caller, &report_id, &headers, &body).await,
        "Failed to update chart layouts",
    )
}

/// Saves where the charts sit; `updated` counts the report's charts among
/// those named.
async fn arrange_from(
    state: &InsightsState,
    caller: &Caller,
    report_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Reply {
    use analytics_charts::Column;
    let places = validate(headers, body, read_layouts)?;
    modifiable_report(caller, report_id).await?;
    let db = &caller.db;
    let now = utc_now();
    let mut moved = Vec::new();
    for (chart_id, layout) in places {
        let result = analytics_charts::Entity::update_many()
            .col_expr(Column::Layout, Expr::value(layout))
            .col_expr(Column::UpdatedAt, Expr::value(now))
            .filter(Column::Id.eq(chart_id.as_str()))
            .filter(Column::ReportId.eq(report_id))
            .filter(Column::App.eq(APP))
            .filter(Column::DeletedAt.is_null())
            .exec(&orm(db))
            .await?;
        if result.rows_affected > 0 {
            moved.push(chart_id);
        }
    }
    if !moved.is_empty() {
        touch_report(db, report_id, now).await?;
    }
    for chart_id in &moved {
        caller.publish(
            state,
            ANALYTICS_CHART_UPDATED,
            chart_id,
            &chart_event(chart_id, report_id),
        );
    }
    Ok(Data(json!({ "updated": moved.len() })).into_response())
}
