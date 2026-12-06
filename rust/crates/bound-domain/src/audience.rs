//! A campaign's audience: subscribed to its topic, in any of its lists (no
//! lists: the whole topic), not in its excluded lists, not suppressed.
//!
//! Lists are CRM lists (static, smart and company lists) evaluated by
//! `weldsuite_crm_domain::list_filters`; a list that is gone or whose rules
//! no longer validate fails the query (a campaign never widens to the whole
//! topic because of a bad list).

use sea_orm::sea_query::{Expr, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::Value;
use weldsuite_crm_domain::list_filters::list_person_condition;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{bound_subscriptions as subs, people};

/// Who a campaign is for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Audience {
    pub topic_id: String,
    pub list_ids: Vec<String>,
    pub exclude_list_ids: Vec<String>,
}

impl Audience {
    /// From a campaign's `topic_id` and its `audience` jsonb
    /// (`{"listIds":[],"excludeListIds":[]}`).
    #[must_use]
    pub fn from_campaign(topic_id: &str, audience: &Value) -> Self {
        let ids = |key: &str| -> Vec<String> {
            audience
                .get(key)
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default()
        };
        Self {
            topic_id: topic_id.to_owned(),
            list_ids: ids("listIds"),
            exclude_list_ids: ids("excludeListIds"),
        }
    }
}

/// The SQL that keeps suppressed addresses out: `bound_suppressions` keeps
/// the SHA-256 (hex) of the normalised address, so the subscription's email
/// is hashed the same way (`trim`, `lower`) in the query.
const NOT_SUPPRESSED: &str = "NOT EXISTS (SELECT 1 FROM bound_suppressions s WHERE s.email_hash = \
     encode(sha256(convert_to(lower(btrim(\"bound_subscriptions\".\"email\")), 'UTF8')), 'hex'))";

fn people_in(condition: Condition) -> SelectStatement {
    Query::select()
        .column(people::Column::Id)
        .from(people::Entity)
        .cond_where(condition)
        .to_owned()
}

async fn list_condition(crm: &PgPool, list_id: &str) -> Result<Condition, DbErr> {
    list_person_condition(crm, list_id)
        .await
        .map_err(|error| DbErr::Custom(error.message()))
}

/// The condition on `bound_subscriptions` the audience stands for.
///
/// # Errors
/// A list does not exist or its rules are invalid (`DbErr::Custom` with the
/// message), or the database failed.
pub async fn condition(db: &PgPool, audience: &Audience) -> Result<Condition, DbErr> {
    let mut all = Condition::all()
        .add(subs::Column::TopicId.eq(audience.topic_id.as_str()))
        .add(subs::Column::Status.eq("subscribed"))
        .add(Expr::cust(NOT_SUPPRESSED));
    if !audience.list_ids.is_empty() {
        let mut any = Condition::any();
        for list_id in &audience.list_ids {
            let members = list_condition(db, list_id).await?;
            any = any.add(subs::Column::PersonId.in_subquery(people_in(members)));
        }
        all = all.add(any);
    }
    for list_id in &audience.exclude_list_ids {
        let members = list_condition(db, list_id).await?;
        all = all.add(subs::Column::PersonId.not_in_subquery(people_in(members)));
    }
    Ok(all)
}

/// How many people the campaign would go to.
///
/// # Errors
/// See [`condition`].
pub async fn count(db: &PgPool, audience: &Audience) -> Result<u64, DbErr> {
    let filter = condition(db, audience).await?;
    subs::Entity::find().filter(filter).count(&orm(db)).await
}

/// The next page of recipients: subscriptions after `after` (a subscription
/// id) in id order, at most `limit`. Keyset paging, so a long audience is
/// frozen in constant memory.
///
/// # Errors
/// See [`condition`].
pub async fn page(
    db: &PgPool,
    audience: &Audience,
    after: Option<&str>,
    limit: u64,
) -> Result<Vec<subs::Model>, DbErr> {
    let mut filter = condition(db, audience).await?;
    if let Some(after) = after {
        filter = filter.add(subs::Column::Id.gt(after));
    }
    subs::Entity::find()
        .filter(filter)
        .order_by_asc(subs::Column::Id)
        .limit(limit)
        .all(&orm(db))
        .await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_audience_is_read_from_the_campaign() {
        let audience = Audience::from_campaign(
            "btop_1",
            &json!({ "listIds": ["l1", "l2"], "excludeListIds": ["l3"] }),
        );
        assert_eq!(audience.topic_id, "btop_1");
        assert_eq!(audience.list_ids, ["l1", "l2"]);
        assert_eq!(audience.exclude_list_ids, ["l3"]);
        let empty = Audience::from_campaign("btop_1", &json!({}));
        assert!(empty.list_ids.is_empty() && empty.exclude_list_ids.is_empty());
    }

    #[test]
    fn the_suppression_filter_hashes_like_email_hash() {
        // `email_hash` is sha256(trim + lowercase) as hex.
        assert!(NOT_SUPPRESSED.contains("sha256"));
        assert!(NOT_SUPPRESSED.contains("lower(btrim("));
        assert!(NOT_SUPPRESSED.contains("'hex'"));
    }
}
