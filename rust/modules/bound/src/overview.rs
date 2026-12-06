//! `GET /api/bound/overview`: subscribers per topic, campaign counts, the last
//! 30 days and the recent campaigns.
//!
//! The last 30 days add up the counters of the campaigns that started in
//! them: a campaign's opens that come in later still count for the campaign,
//! which keeps this a read of a handful of rows, not of every send.

use std::sync::Arc;

use axum::Router;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_bound_domain::consent::{self, SUBSCRIBED};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::Data;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{bound_campaigns, bound_subscriptions, bound_topics};

use crate::contacts::shared::to_json;
use crate::{BoundState, Caller, answer};

/// Campaigns on the overview.
const RECENT: u64 = 5;

/// The last 30 days' campaign sums: submitted, delivered, opened, clicked,
/// unsubscribed and complained.
type Sums = (
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
);

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/overview",
        get(overview).route_layer(gate.require([perm::BOUND_CAMPAIGNS_READ])),
    )
}

/// A campaign as the lists show it: without its rendered snapshot.
pub(crate) fn campaign_summary(row: &bound_campaigns::Model) -> Value {
    let mut value = to_json(row);
    if let Value::Object(fields) = &mut value {
        fields.remove("html");
        fields.remove("textContent");
    }
    value
}

async fn overview(caller: Caller) -> Response {
    answer(
        async {
            consent::ensure_defaults(&caller.db).await?;
            let db = orm(&caller.db);

            let topics = bound_topics::Entity::find()
                .filter(bound_topics::Column::ArchivedAt.is_null())
                .order_by_asc(bound_topics::Column::Position)
                .order_by_asc(bound_topics::Column::CreatedAt)
                .order_by_asc(bound_topics::Column::Id)
                .all(&db)
                .await?;
            let counts: Vec<(String, i64)> = bound_subscriptions::Entity::find()
                .select_only()
                .column(bound_subscriptions::Column::TopicId)
                .expr(Expr::cust("count(*)"))
                .filter(bound_subscriptions::Column::Status.eq(SUBSCRIBED))
                .group_by(bound_subscriptions::Column::TopicId)
                .into_tuple()
                .all(&db)
                .await?;
            let subscribed_by_topic: Vec<Value> = topics
                .iter()
                .map(|topic| {
                    let count = counts
                        .iter()
                        .find(|(id, _)| id == &topic.id)
                        .map_or(0, |(_, count)| *count);
                    json!({ "topicId": topic.id, "name": topic.name, "count": count })
                })
                .collect();

            let by_status: Vec<(String, i64)> = bound_campaigns::Entity::find()
                .select_only()
                .column(bound_campaigns::Column::Status)
                .expr(Expr::cust("count(*)"))
                .filter(bound_campaigns::Column::DeletedAt.is_null())
                .group_by(bound_campaigns::Column::Status)
                .into_tuple()
                .all(&db)
                .await?;
            let status = |name: &str| {
                by_status
                    .iter()
                    .find(|(status, _)| status == name)
                    .map_or(0, |(_, count)| *count)
            };

            let since = OffsetDateTime::now_utc() - Duration::days(30);
            let sums: Option<Sums> = bound_campaigns::Entity::find()
                .select_only()
                .expr(bound_campaigns::Column::SubmittedCount.sum())
                .expr(bound_campaigns::Column::DeliveredCount.sum())
                .expr(bound_campaigns::Column::OpenedCount.sum())
                .expr(bound_campaigns::Column::ClickedCount.sum())
                .expr(bound_campaigns::Column::UnsubscribedCount.sum())
                .expr(bound_campaigns::Column::ComplainedCount.sum())
                .filter(bound_campaigns::Column::DeletedAt.is_null())
                .filter(bound_campaigns::Column::StartedAt.gte(since))
                .into_tuple()
                .one(&db)
                .await?;
            let (sent, delivered, opened, clicked, unsubscribed, complained) = sums
                .map(|(a, b, c, d, e, f)| {
                    (
                        a.unwrap_or(0),
                        b.unwrap_or(0),
                        c.unwrap_or(0),
                        d.unwrap_or(0),
                        e.unwrap_or(0),
                        f.unwrap_or(0),
                    )
                })
                .unwrap_or_default();

            let recent = bound_campaigns::Entity::find()
                .filter(bound_campaigns::Column::DeletedAt.is_null())
                .order_by_desc(bound_campaigns::Column::UpdatedAt)
                .order_by_desc(bound_campaigns::Column::Id)
                .limit(RECENT)
                .all(&db)
                .await?;

            Ok(Data(json!({
                "subscribedByTopic": subscribed_by_topic,
                "campaigns": {
                    "draft": status("draft"),
                    "scheduled": status("scheduled"),
                    "sending": status("sending"),
                    "sent": status("sent"),
                },
                "last30Days": {
                    "sent": sent,
                    "delivered": delivered,
                    "opened": opened,
                    "clicked": clicked,
                    "unsubscribed": unsubscribed,
                    "complained": complained,
                },
                "recentCampaigns": recent.iter().map(campaign_summary).collect::<Vec<_>>(),
            }))
            .into_response())
        }
        .await,
    )
}
