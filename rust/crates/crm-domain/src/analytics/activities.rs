//! The activity metric (`crm_activities`): the calls, meetings, e-mails
//! and tasks completed, per assignee.

use async_trait::async_trait;
use sea_orm::{ColumnTrait, EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::AnalyticsError;
use weldsuite_analytics::MetricSpec;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_schema::tenant::crm_activities::{Column, Entity};

use super::{
    CountTally, CrmAnalytics, Item, Records, access, answer, empty, filter, first_set,
    first_set_within, moment, naive,
};

pub(crate) const ACTIVITIES_COMPLETED: MetricSpec = MetricSpec {
    dimensions: &["owner", "type"],
    filters: &["type", "ownerId"],
    ..MetricSpec::count(
        "crm.activities_completed",
        "crm.activitiesCompleted",
        "How many activities (calls, meetings, e-mails, tasks) were completed in the range, by their start time, else due date, else the day they were created; per assignee.",
    )
};

/// The columns the metric reads.
#[derive(Debug, Clone, FromQueryResult)]
struct Activity {
    assigned_to_id: String,
    #[sea_orm(from_alias = "type")]
    type_: String,
    created_at: PrimitiveDateTime,
    due_date: Option<PrimitiveDateTime>,
    start_time: Option<PrimitiveDateTime>,
}

impl Activity {
    /// Its date: its start time, else its due date, else when it was
    /// created (an activity has no completion time).
    fn on(&self) -> jiff::Timestamp {
        first_set(&[self.start_time, self.due_date, Some(self.created_at)])
            .unwrap_or_else(|| moment(self.created_at))
    }

    fn key(&self, dimension: Option<&str>) -> Option<String> {
        match dimension? {
            "owner" => Some(self.assigned_to_id.clone()),
            "type" => Some(self.type_.clone()),
            _ => None,
        }
    }
}

pub(crate) struct ActivitiesCompleted;

#[async_trait]
impl Metric<CrmAnalytics> for ActivitiesCompleted {
    fn spec(&self) -> &'static MetricSpec {
        &ACTIVITIES_COMPLETED
    }

    /// Completed activities placed on their own date (decided with the
    /// app's owner, 2026-12-19): planned and cancelled ones are no work
    /// done.
    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let rows = ctx.rows(Records::Activities, query.scope);
        let Some(visible) = access::visible(Records::Activities, &rows) else {
            return Ok(empty(&ACTIVITIES_COMPLETED, query));
        };
        let mut find = Entity::find()
            .select_only()
            .columns([
                Column::AssignedToId,
                Column::Type,
                Column::CreatedAt,
                Column::DueDate,
                Column::StartTime,
            ])
            .filter(visible)
            .filter(Column::Status.eq("completed"))
            .filter(first_set_within(
                &[Column::StartTime, Column::DueDate, Column::CreatedAt],
                naive(query.period.start),
                naive(query.period.end),
            ));
        if let Some(kind) = filter(query, "type") {
            find = find.filter(Column::Type.eq(kind));
        }
        if let Some(owner) = filter(query, "ownerId") {
            find = find.filter(Column::AssignedToId.eq(owner));
        }
        let activities = find
            .into_model::<Activity>()
            .all(&weldsuite_db::orm(&ctx.db))
            .await?;
        let dimension = query.dimension();
        let items = activities
            .iter()
            .map(|activity| Item {
                at: activity.on(),
                key: activity.key(dimension),
                tally: CountTally(1),
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> PrimitiveDateTime {
        naive(text.parse().expect("a moment"))
    }

    #[test]
    fn an_activity_falls_on_its_start_then_due_then_created_date() {
        let mut activity = Activity {
            assigned_to_id: "usr_1".to_owned(),
            type_: "call".to_owned(),
            created_at: at("2026-03-01T09:00:00Z"),
            due_date: Some(at("2026-03-05T00:00:00Z")),
            start_time: Some(at("2026-03-04T14:30:00Z")),
        };
        assert_eq!(activity.on().to_string(), "2026-03-04T14:30:00Z");
        activity.start_time = None;
        assert_eq!(activity.on().to_string(), "2026-03-05T00:00:00Z");
        activity.due_date = None;
        assert_eq!(activity.on().to_string(), "2026-03-01T09:00:00Z");
        assert_eq!(activity.key(Some("type")).as_deref(), Some("call"));
        assert_eq!(activity.key(Some("owner")).as_deref(), Some("usr_1"));
    }
}
