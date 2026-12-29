//! `GET /api/project-analytics/projects/:id/flow?from=&to=` (EU and
//! self-hosted only): how a project's work flows over a period, for teams on
//! a Kanban or Hybrid approach.
//!
//! - **Cycle time**: per item finished in the period, the days from first in
//!   progress to done, with the 50th and 85th percentile.
//! - **Cumulative flow**: per day, how many items were in each board stage.
//!
//! Items are the project's live top-level tasks without its epics and
//! features. Their past comes from the audit log (`project_task` entries that
//! changed the status or the stage), replayed by
//! [`weldsuite_flow_domain::flow_metrics`]. Days are UTC days.

use std::collections::HashMap;

use axum::extract::{Path, RawQuery};
use axum::response::{IntoResponse, Response};
use sea_orm::sea_query::{Expr, Func, Query as SubQuery};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_flow_domain::agile::{EPIC, FEATURE};
use weldsuite_flow_domain::flow_metrics::{
    DAY_MS, FlowItem, FlowStage, ItemChange, MAX_PERIOD_DAYS, cumulative_flow, cycle_summary,
    day_text, days_between, finished,
};
use weldsuite_flow_domain::js::{iso_from_millis, js_date_millis, number_value};
use weldsuite_flow_domain::stage::normalize_task_status;
use weldsuite_kit::Data;
use weldsuite_schema::tenant::audit_logs::{self, Column as Audit};
use weldsuite_schema::tenant::tasks::{self, Column as Task};

use crate::{Caller, Query, Refusal, Reply, reply};

const PROJECT_DENIED: &str = "You are not a member of this project";
const INVALID_DAY: &str = "from and to must be days written as YYYY-MM-DD";
const PERIOD_REVERSED: &str = "The end of the period must not be before its start";
const PERIOD_TOO_LONG: &str = "The period may cover at most 366 days";
/// The period without `from`: the last 30 days, today included.
const DEFAULT_DAYS: i64 = 30;

pub(crate) async fn report(
    caller: Caller,
    Path(project_id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Response {
    let q = Query::parse(raw.as_deref());
    reply(
        flow_report(&caller, &project_id, &q).await,
        "Failed to load the flow report",
    )
}

/// `YYYY-MM-DD` as days since 1970-01-01.
fn day_number(text: &str) -> Option<i64> {
    let day = js_date_millis(text)?.div_euclid(DAY_MS);
    (day_text(day) == text).then_some(day)
}

/// The period asked for, as day numbers. It ends today at the latest.
fn period(q: &Query, today: i64) -> Result<(i64, i64), Refusal> {
    let day = |key: &str| {
        q.present(key)
            .map(|text| day_number(text).ok_or_else(|| Refusal::bad_request(INVALID_DAY)))
            .transpose()
    };
    let to = day("to")?.unwrap_or(today).min(today);
    let from = day("from")?.unwrap_or(to - (DEFAULT_DAYS - 1));
    if to < from {
        return Err(Refusal::bad_request(PERIOD_REVERSED));
    }
    if to - from >= MAX_PERIOD_DAYS {
        return Err(Refusal::bad_request(PERIOD_TOO_LONG));
    }
    Ok((from, to))
}

fn millis(at: PrimitiveDateTime) -> i64 {
    i64::try_from(at.assume_utc().unix_timestamp_nanos() / 1_000_000).unwrap_or(0)
}

/// The project's items: live, top level, no epics or features.
fn is_item(project_id: &str) -> Condition {
    Condition::all()
        .add(Task::ProjectId.eq(project_id))
        .add(Task::ParentTaskId.is_null())
        .add(Task::DeletedAt.is_null())
        .add(
            Condition::any()
                .add(Task::Type.is_null())
                .add(Task::Type.is_not_in([EPIC, FEATURE])),
        )
}

/// What the report names an item by.
struct Label {
    number: Option<i32>,
    title: String,
    kind: Option<String>,
}

type ItemRow = (
    String,
    Option<i32>,
    String,
    Option<String>,
    String,
    Option<String>,
    PrimitiveDateTime,
    Option<PrimitiveDateTime>,
);

async fn items(
    db: &PgPool,
    project_id: &str,
) -> Result<(Vec<FlowItem>, HashMap<String, Label>), DbErr> {
    let rows: Vec<ItemRow> = tasks::Entity::find()
        .select_only()
        .columns([
            Task::Id,
            Task::Number,
            Task::Title,
            Task::Type,
            Task::Status,
            Task::StageId,
            Task::CreatedAt,
            Task::CompletedDate,
        ])
        .filter(is_item(project_id))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut history = history(db, project_id).await?;
    let mut labels = HashMap::new();
    let items = rows
        .into_iter()
        .map(
            |(id, number, title, kind, status, stage_id, created, completed)| {
                labels.insert(
                    id.clone(),
                    Label {
                        number,
                        title,
                        kind,
                    },
                );
                FlowItem {
                    changes: history.remove(&id).unwrap_or_default(),
                    id,
                    created_ms: millis(created),
                    status,
                    stage_id,
                    completed_ms: completed.map(millis),
                }
            },
        )
        .collect();
    Ok((items, labels))
}

/// The status and stage changes of the project's items, oldest first.
async fn history(db: &PgPool, project_id: &str) -> Result<HashMap<String, Vec<ItemChange>>, DbErr> {
    let of_project = SubQuery::select()
        .column(Task::Id)
        .from(tasks::Entity)
        .cond_where(is_item(project_id))
        .to_owned();
    let moved = Func::cust("jsonb_exists_any")
        .arg(Expr::col((audit_logs::Entity, Audit::Changes)))
        .arg(Expr::val(vec!["status".to_owned(), "stageId".to_owned()]));
    let rows: Vec<(String, PrimitiveDateTime, Option<Value>)> = audit_logs::Entity::find()
        .select_only()
        .columns([Audit::EntityId, Audit::CreatedAt, Audit::Changes])
        .filter(Audit::EntityType.eq("project_task"))
        .filter(Audit::EntityId.in_subquery(of_project))
        .filter(Expr::from(moved))
        .order_by_asc(Audit::CreatedAt)
        .order_by_asc(Audit::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut by_item: HashMap<String, Vec<ItemChange>> = HashMap::new();
    for (id, at, changes) in rows {
        if let Some(change) = changes.and_then(|c| ItemChange::read(millis(at), &c)) {
            by_item.entry(id).or_default().push(change);
        }
    }
    Ok(by_item)
}

/// The items finished in the period, by completion, and their summary.
fn cycle_time(
    items: &[FlowItem],
    labels: &HashMap<String, Label>,
    (from, to): (i64, i64),
) -> Value {
    let mut without_start = 0;
    let mut done: Vec<(i64, i64, &str)> = Vec::new();
    for item in items {
        let Some(times) = finished(item) else {
            continue;
        };
        if !(from..=to).contains(&times.done_ms.div_euclid(DAY_MS)) {
            continue;
        }
        match times.started_ms {
            Some(started) => done.push((times.done_ms, started, &item.id)),
            None => without_start += 1,
        }
    }
    done.sort_unstable();
    let days: Vec<f64> = done
        .iter()
        .map(|(ended, started, _)| days_between(*started, *ended))
        .collect();
    let listed: Vec<Value> = done
        .iter()
        .zip(&days)
        .filter_map(|((ended, started, id), days)| {
            let label = labels.get(*id)?;
            Some(json!({
                "id": id,
                "number": label.number,
                "title": label.title,
                "type": label.kind,
                "startedAt": iso_from_millis(*started),
                "completedAt": iso_from_millis(*ended),
                "days": number_value(*days),
            }))
        })
        .collect();
    json!({
        "summary": cycle_summary(&days),
        "withoutStart": without_start,
        "items": listed,
    })
}

async fn flow_report(caller: &Caller, project_id: &str, q: &Query) -> Reply {
    if !caller.can_access(project_id).await? {
        return Err(Refusal::forbidden(PROJECT_DENIED));
    }
    let now_ms = caller.now_ms();
    let (from, to) = period(q, now_ms.div_euclid(DAY_MS))?;
    let db = &caller.db;
    let board = crate::stages::board_stages(db, project_id).await?;
    let stages: Vec<FlowStage> = board
        .iter()
        .map(|stage| FlowStage {
            id: stage["id"].as_str().unwrap_or_default().to_owned(),
            status: normalize_task_status(stage["systemStatus"].as_str().unwrap_or_default()),
        })
        .collect();
    let (items, labels) = items(db, project_id).await?;
    let days: Vec<Value> = cumulative_flow(&items, &stages, (from, to), now_ms)
        .into_iter()
        .zip(from..)
        .map(|(counts, day)| json!({ "date": day_text(day), "counts": counts }))
        .collect();
    let stages: Vec<Value> = board
        .iter()
        .map(|stage| {
            json!({
                "id": stage["id"],
                "name": stage["name"],
                "color": stage["color"],
                "status": stage["systemStatus"],
            })
        })
        .collect();
    Ok(Data(json!({
        "from": day_text(from),
        "to": day_text(to),
        "cycleTime": cycle_time(&items, &labels, (from, to)),
        "cumulativeFlow": { "stages": stages, "days": days },
    }))
    .into_response())
}
