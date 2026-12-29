//! Stage conversion: of the deals that entered a pipeline stage in the
//! range, the share that moved on from it by now.
//!
//! A deal's row only holds the stage it is on, so its way through the
//! pipeline is read from the tenant's audit log (`audit_logs`), where each
//! `created` and `stage_changed` event of a deal is kept. The pipeline board
//! reads how long a deal has been on its stage from the same rows
//! (`GET /api/opportunities/time-in-stage`).

use std::cmp::Ordering;
use std::collections::HashMap;

use async_trait::async_trait;
use jiff::Timestamp;
use sea_orm::sea_query::{Query, SelectStatement};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::Value;
use time::PrimitiveDateTime;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{audit_logs, crm_opportunities, crm_pipeline_stages};

use super::deals::FILTERS;
use super::{
    CrmAnalytics, Item, RatioTally, Records, Tally, access, answer, empty, filter, moment, naive,
    within,
};

pub(crate) const STAGE_CONVERSION: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    buckets: &[],
    dimensions: &["stage"],
    filters: FILTERS,
    ..MetricSpec::count(
        "crm.stage_conversion",
        "crm.stageConversion",
        "Of the deals that entered a pipeline stage in the range, the share that has moved on to a later stage or was won by now; per stage, in pipeline order (a recent range reads low until its deals have had time to move).",
    )
};

/// A deal, as the metric reads it.
#[derive(Debug, Clone, FromQueryResult)]
struct Deal {
    id: String,
    stage_id: Option<String>,
    stage: String,
    status: String,
    created_at: PrimitiveDateTime,
}

/// A `created` or `stage_changed` row of the audit log.
#[derive(Debug, Clone, FromQueryResult)]
struct Logged {
    entity_id: String,
    action: String,
    data: Option<Value>,
    created_at: PrimitiveDateTime,
}

/// A pipeline stage, deleted ones included: deals went through them.
#[derive(Debug, Clone, PartialEq, Eq, FromQueryResult)]
struct Stage {
    id: String,
    pipeline: Option<String>,
    position: i32,
    is_won: Option<bool>,
    is_lost: Option<bool>,
}

impl Stage {
    fn closed(&self) -> bool {
        self.is_won == Some(true) || self.is_lost == Some(true)
    }
}

type Stages = HashMap<String, Stage>;

/// A deal's arrival on a stage.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    stage: String,
    at: Timestamp,
}

/// A stage key: the `stageId`, else the older `stage` text.
fn stage_key(stage_id: Option<&str>, stage: Option<&str>) -> Option<String> {
    [stage_id, stage]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|key| !key.is_empty())
        .map(str::to_owned)
}

/// The stage an event says the deal is on.
fn logged_stage(data: Option<&Value>) -> Option<String> {
    let data = data?;
    stage_key(data["stageId"].as_str(), data["stage"].as_str())
}

/// The stages a deal arrived on, oldest first, from its `log` (oldest
/// first). It arrives on its first stage when it is created: the stage it is
/// on when it never moved, else the one its `created` event names. That stage
/// is unknown, and left out, for a moved deal whose log starts later, and for
/// one whose `created` event names only a stage text no pipeline has: until
/// 2026-12-27 the event left out the `stageId`, and its text was the column's
/// default (`prospecting`) for a deal made on the board.
fn entries(deal: &Deal, log: &[Logged], stages: &Stages) -> Vec<Entry> {
    let moves = log.iter().filter(|row| row.action == "stage_changed");
    let on_board = deal.stage_id.as_deref().is_some_and(|id| !id.is_empty());
    let first = if moves.clone().next().is_none() {
        stage_key(deal.stage_id.as_deref(), Some(&deal.stage))
    } else {
        log.iter()
            .find(|row| row.action == "created")
            .and_then(|row| logged_stage(row.data.as_ref()))
            .filter(|stage| stages.contains_key(stage) || !on_board)
    };
    let first = first.map(|stage| Entry {
        stage,
        at: moment(deal.created_at),
    });
    let later = moves.filter_map(|row| {
        Some(Entry {
            stage: logged_stage(row.data.as_ref())?,
            at: moment(row.created_at),
        })
    });
    first.into_iter().chain(later).collect()
}

/// Whether arriving on `next` is a step forward from `stage`: a won stage,
/// or a later open one. A stage kept as text only (no row in the pipeline)
/// comes before every stage that has a place. Stages of two pipelines have
/// no order.
fn forward(stages: &Stages, stage: &str, next: &str) -> bool {
    let (from, to) = (stages.get(stage), stages.get(next));
    let Some(to) = to else { return false };
    if to.is_won == Some(true) {
        return true;
    }
    if to.closed() {
        return false;
    }
    from.is_none_or(|from| from.pipeline == to.pipeline && to.position > from.position)
}

/// The open stages a deal entered from `start` to `end`, each once (at its
/// first arrival in the range), and whether the deal moved on from it since.
fn conversions(
    deal: &Deal,
    log: &[Logged],
    stages: &Stages,
    (start, end): (Timestamp, Timestamp),
) -> Vec<(Entry, bool)> {
    let entries = entries(deal, log, stages);
    let mut found: Vec<(Entry, bool)> = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let counted = found.iter().any(|(seen, _)| seen.stage == entry.stage);
        let closed = stages.get(&entry.stage).is_some_and(Stage::closed);
        if counted || closed || entry.at < start || entry.at >= end {
            continue;
        }
        let moved_on = deal.status == "won"
            || entries[index + 1..]
                .iter()
                .any(|next| forward(stages, &entry.stage, &next.stage));
        found.push((entry.clone(), moved_on));
    }
    found
}

/// Pipeline order: a pipeline's stages together, by position; the stages
/// without a place last, by name.
fn pipeline_order(stages: &Stages, a: &str, b: &str) -> Ordering {
    let place = |key: &str| {
        stages
            .get(key)
            .map(|stage| (stage.pipeline.clone(), stage.position))
    };
    match (place(a), place(b)) {
        (Some(a), Some(b)) => a.cmp(&b),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
    .then_with(|| a.cmp(b))
}

/// The ids of the deals the caller sees, with the metric's filters, as a
/// subquery; `None` when they see none.
fn seen(ctx: &CrmAnalytics, query: &MetricQuery<'_>) -> Option<Condition> {
    let rows = ctx.rows(Records::Deals, query.scope);
    let mut condition = access::visible(Records::Deals, &rows)?;
    if let Some(pipeline) = filter(query, "pipelineId") {
        condition = condition.add(crm_opportunities::Column::Pipeline.eq(pipeline));
    }
    if let Some(owner) = filter(query, "ownerId") {
        condition = condition.add(crm_opportunities::Column::OwnerId.eq(owner));
    }
    Some(condition)
}

fn deal_ids(seen: Condition) -> SelectStatement {
    Query::select()
        .column(crm_opportunities::Column::Id)
        .from(crm_opportunities::Entity)
        .cond_where(seen)
        .take()
}

/// The deals of `seen` created or moved in the period, each with its log.
async fn moving(
    db: &PgPool,
    seen: Condition,
    start: PrimitiveDateTime,
    end: PrimitiveDateTime,
) -> Result<Vec<(Deal, Vec<Logged>)>, DbErr> {
    use crm_opportunities::Column;
    let moved = Query::select()
        .column(audit_logs::Column::EntityId)
        .from(audit_logs::Entity)
        .cond_where(
            within(audit_logs::Column::CreatedAt, start, end)
                .add(audit_logs::Column::EntityType.eq("opportunity"))
                .add(audit_logs::Column::Action.eq("stage_changed")),
        )
        .take();
    let entered = Condition::any()
        .add(within(Column::CreatedAt, start, end))
        .add(Column::Id.in_subquery(moved));
    let in_period = seen.add(entered);
    let deals = crm_opportunities::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::StageId,
            Column::Stage,
            Column::Status,
            Column::CreatedAt,
        ])
        .filter(in_period.clone())
        .into_model::<Deal>()
        .all(&orm(db))
        .await?;
    if deals.is_empty() {
        return Ok(Vec::new());
    }
    let rows = audit_logs::Entity::find()
        .select_only()
        .columns([
            audit_logs::Column::EntityId,
            audit_logs::Column::Action,
            audit_logs::Column::Data,
            audit_logs::Column::CreatedAt,
        ])
        .filter(audit_logs::Column::EntityType.eq("opportunity"))
        .filter(audit_logs::Column::Action.is_in(["created", "stage_changed"]))
        .filter(audit_logs::Column::EntityId.in_subquery(deal_ids(in_period)))
        .order_by_asc(audit_logs::Column::CreatedAt)
        .into_model::<Logged>()
        .all(&orm(db))
        .await?;
    let mut logs: HashMap<String, Vec<Logged>> = HashMap::new();
    for row in rows {
        logs.entry(row.entity_id.clone()).or_default().push(row);
    }
    Ok(deals
        .into_iter()
        .map(|deal| {
            let log = logs.remove(&deal.id).unwrap_or_default();
            (deal, log)
        })
        .collect())
}

async fn all_stages(db: &PgPool) -> Result<Stages, DbErr> {
    use crm_pipeline_stages::Column;
    let rows = crm_pipeline_stages::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Pipeline,
            Column::Position,
            Column::IsWon,
            Column::IsLost,
        ])
        .into_model::<Stage>()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|stage| (stage.id.clone(), stage))
        .collect())
}

pub(crate) struct StageConversion;

#[async_trait]
impl Metric<CrmAnalytics> for StageConversion {
    fn spec(&self) -> &'static MetricSpec {
        &STAGE_CONVERSION
    }

    /// A cohort, as lead conversion is: the arrivals in the period, and how
    /// many of them moved on since, so the share stays between 0 and 1.
    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(seen) = seen(ctx, query) else {
            return Ok(empty(&STAGE_CONVERSION, query));
        };
        let period = (query.period.start, query.period.end);
        let deals = moving(&ctx.db, seen, naive(period.0), naive(period.1)).await?;
        if deals.is_empty() {
            return Ok(empty(&STAGE_CONVERSION, query));
        }
        let stages = all_stages(&ctx.db).await?;
        let items: Vec<Item<RatioTally>> = deals
            .iter()
            .flat_map(|(deal, log)| conversions(deal, log, &stages, period))
            .map(|(entry, moved_on)| Item {
                at: entry.at,
                key: query.dimension().map(|_| entry.stage),
                tally: RatioTally {
                    numerator: i64::from(moved_on),
                    denominator: 1,
                },
            })
            .collect();
        Ok(in_pipeline_order(query, &stages, items, &ctx.db).await?)
    }
}

/// The answer with its rows in pipeline order instead of the largest first:
/// the first `limit` stages, the rest together as `other`.
async fn in_pipeline_order(
    query: &MetricQuery<'_>,
    stages: &Stages,
    items: Vec<Item<RatioTally>>,
    db: &PgPool,
) -> Result<MetricAnswer, DbErr> {
    if query.dimension().is_none() {
        return answer(db, query, items).await;
    }
    let mut keys: Vec<String> = items.iter().filter_map(|item| item.key.clone()).collect();
    keys.sort_by(|a, b| pipeline_order(stages, a, b));
    keys.dedup();
    let past: Vec<String> = keys.split_off(query.limit.min(keys.len()));
    let (kept, rest): (Vec<_>, Vec<_>) = items
        .into_iter()
        .partition(|item| item.key.as_ref().is_some_and(|key| keys.contains(key)));
    let add = |items: &[Item<RatioTally>]| {
        items.iter().fold(RatioTally::default(), |total, item| {
            total.merged(&item.tally)
        })
    };
    let rest_tally = add(&rest);
    let total = add(&kept).merged(&rest_tally);
    let mut answered = answer(db, query, kept).await?;
    if let Some(rows) = &mut answered.rows {
        rows.sort_by(|a, b| pipeline_order(stages, &a.key, &b.key));
    }
    answered.total = total.value();
    answered.other = (!past.is_empty()).then(|| rest_tally.value());
    Ok(answered)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn at(text: &str) -> Timestamp {
        format!("2026-{text}T12:00:00Z").parse().expect("a moment")
    }

    fn stage(id: &str, pipeline: &str, position: i32, closed: Option<&str>) -> (String, Stage) {
        (
            id.to_owned(),
            Stage {
                id: id.to_owned(),
                pipeline: Some(pipeline.to_owned()),
                position,
                is_won: Some(closed == Some("won")),
                is_lost: Some(closed == Some("lost")),
            },
        )
    }

    fn stages() -> Stages {
        [
            stage("lead", "pl_1", 0, None),
            stage("offer", "pl_1", 1, None),
            stage("deal", "pl_1", 2, None),
            stage("won", "pl_1", 3, Some("won")),
            stage("lost", "pl_1", 4, Some("lost")),
            stage("other", "pl_2", 9, None),
        ]
        .into()
    }

    fn deal(stage: &str, status: &str) -> Deal {
        Deal {
            id: "opp_1".to_owned(),
            stage_id: Some(stage.to_owned()),
            stage: stage.to_owned(),
            status: status.to_owned(),
            created_at: naive(at("03-02")),
        }
    }

    fn logged(action: &str, stage: &str, day: &str) -> Logged {
        Logged {
            entity_id: "opp_1".to_owned(),
            action: action.to_owned(),
            data: Some(json!({ "stageId": stage })),
            created_at: naive(at(day)),
        }
    }

    /// Each stage counted in March and whether the deal moved on.
    fn march(deal: &Deal, log: &[Logged]) -> Vec<(String, bool)> {
        conversions(deal, log, &stages(), (at("03-01"), at("04-01")))
            .into_iter()
            .map(|(entry, moved_on)| (entry.stage, moved_on))
            .collect()
    }

    fn row(stage: &str, moved_on: bool) -> (String, bool) {
        (stage.to_owned(), moved_on)
    }

    #[test]
    fn a_deal_moves_on_when_it_reaches_a_later_stage() {
        assert_eq!(march(&deal("lead", "open"), &[]), [row("lead", false)]);
        // It moved on in April: by now, not by the end of the range. The
        // arrival in April itself is not of this range.
        let log = [
            logged("created", "lead", "03-02"),
            logged("stage_changed", "offer", "03-10"),
            logged("stage_changed", "deal", "04-10"),
        ];
        assert_eq!(
            march(&deal("deal", "open"), &log),
            [row("lead", true), row("offer", true)]
        );
    }

    #[test]
    fn won_moves_on_and_lost_does_not() {
        let created = logged("created", "lead", "03-02");
        let won = [created.clone(), logged("stage_changed", "won", "03-10")];
        assert_eq!(march(&deal("won", "won"), &won), [row("lead", true)]);
        let lost = [created, logged("stage_changed", "lost", "03-10")];
        assert_eq!(march(&deal("lost", "lost"), &lost), [row("lead", false)]);
        // Won without a won stage to move to.
        assert_eq!(march(&deal("offer", "won"), &[]), [row("offer", true)]);
    }

    #[test]
    fn back_and_forth_counts_each_stage_once() {
        let log = [
            logged("created", "offer", "03-02"),
            logged("stage_changed", "lead", "03-05"),
            logged("stage_changed", "offer", "03-08"),
        ];
        assert_eq!(
            march(&deal("offer", "open"), &log),
            [row("offer", false), row("lead", true)]
        );
        // Another pipeline is not a later stage.
        let log = [
            logged("created", "lead", "03-02"),
            logged("stage_changed", "other", "03-05"),
        ];
        assert_eq!(
            march(&deal("other", "open"), &log),
            [row("lead", false), row("other", false)]
        );
    }

    #[test]
    fn an_unknown_first_stage_is_left_out_and_a_text_stage_comes_first() {
        let log = [logged("stage_changed", "offer", "03-10")];
        assert_eq!(march(&deal("offer", "open"), &log), [row("offer", false)]);
        let log = [
            logged("created", "prospecting", "03-02"),
            logged("stage_changed", "lead", "03-10"),
        ];
        // A board deal's event with the default text: its stage is unknown.
        assert_eq!(march(&deal("lead", "open"), &log), [row("lead", false)]);
        let mut text_only = deal("lead", "open");
        text_only.stage_id = None;
        assert_eq!(
            march(&text_only, &log),
            [row("prospecting", true), row("lead", false)]
        );
    }

    #[test]
    fn stages_are_in_pipeline_order() {
        let stages = stages();
        let mut keys = ["prospecting", "other", "deal", "lead", "offer"];
        keys.sort_by(|a, b| pipeline_order(&stages, a, b));
        assert_eq!(keys, ["lead", "offer", "deal", "other", "prospecting"]);
    }
}
