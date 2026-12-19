//! The lead metrics (`crm_leads`, the leads forms, calls, integrations and
//! the API bring in): new leads, and the share of them converted.

use async_trait::async_trait;
use sea_orm::{ColumnTrait, EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec};
use weldsuite_schema::tenant::crm_leads::{Column, Entity};

use super::{
    CountTally, CrmAnalytics, Item, RatioTally, Records, Tally, access, answer, empty, filter,
    moment, naive, within,
};

/// A lead metric's dimensions: where it came from and its owner.
const DIMENSIONS: &[&str] = &["source", "owner"];

/// A lead metric's filters: one source, one owner.
const FILTERS: &[&str] = &["source", "ownerId"];

pub(crate) const NEW_LEADS: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "crm.new_leads",
        "crm.newLeads",
        "How many leads were created in the range.",
    )
};

pub(crate) const LEAD_CONVERSION_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "crm.lead_conversion_rate",
        "crm.leadConversionRate",
        "Of the leads created in the range, the share converted by now (a recent range reads low until its leads mature).",
    )
};

/// The columns a lead metric reads.
#[derive(Debug, Clone, FromQueryResult)]
struct Lead {
    owner_id: Option<String>,
    source: String,
    status: String,
    created_at: PrimitiveDateTime,
    converted_at: Option<PrimitiveDateTime>,
}

impl Lead {
    fn key(&self, dimension: Option<&str>) -> Option<String> {
        match dimension? {
            // A lead nobody owns falls in `none`.
            "owner" => self.owner_id.clone().filter(|owner| !owner.is_empty()),
            "source" => Some(self.source.clone()).filter(|source| !source.trim().is_empty()),
            _ => None,
        }
    }

    /// Converted: marked so, or with a conversion time.
    fn converted(&self) -> bool {
        self.converted_at.is_some() || self.status == "converted"
    }
}

/// The leads the caller sees that were created in the query's period;
/// `None` when they see none.
async fn created(
    ctx: &CrmAnalytics,
    query: &MetricQuery<'_>,
) -> Result<Option<Vec<Lead>>, sea_orm::DbErr> {
    let rows = ctx.rows(Records::Leads, query.scope);
    let Some(visible) = access::visible(Records::Leads, &rows) else {
        return Ok(None);
    };
    let mut find = Entity::find()
        .select_only()
        .columns([
            Column::OwnerId,
            Column::Source,
            Column::Status,
            Column::CreatedAt,
            Column::ConvertedAt,
        ])
        .filter(visible)
        .filter(within(
            Column::CreatedAt,
            naive(query.period.start),
            naive(query.period.end),
        ));
    if let Some(source) = filter(query, "source") {
        find = find.filter(Column::Source.eq(source));
    }
    if let Some(owner) = filter(query, "ownerId") {
        find = find.filter(Column::OwnerId.eq(owner));
    }
    let leads = find
        .into_model::<Lead>()
        .all(&weldsuite_db::orm(&ctx.db))
        .await?;
    Ok(Some(leads))
}

/// The answer of a metric over the leads created in the period.
async fn over_created<T: Tally>(
    ctx: &CrmAnalytics,
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    tally: impl Fn(&Lead) -> T,
) -> Result<MetricAnswer, AnalyticsError> {
    let Some(leads) = created(ctx, query).await? else {
        return Ok(empty(spec, query));
    };
    let dimension = query.dimension();
    let items = leads
        .iter()
        .map(|lead| Item {
            at: moment(lead.created_at),
            key: lead.key(dimension),
            tally: tally(lead),
        })
        .collect();
    Ok(answer(&ctx.db, query, items).await?)
}

pub(crate) struct NewLeads;

#[async_trait]
impl Metric<CrmAnalytics> for NewLeads {
    fn spec(&self) -> &'static MetricSpec {
        &NEW_LEADS
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_created(ctx, query, &NEW_LEADS, |_| CountTally(1)).await
    }
}

pub(crate) struct LeadConversionRate;

#[async_trait]
impl Metric<CrmAnalytics> for LeadConversionRate {
    fn spec(&self) -> &'static MetricSpec {
        &LEAD_CONVERSION_RATE
    }

    /// A cohort: the leads created in the period, and how many of them have
    /// converted since (decided with the app's owner, 2026-12-19), so the
    /// share stays between 0 and 1.
    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_created(ctx, query, &LEAD_CONVERSION_RATE, |lead| RatioTally {
            numerator: i64::from(lead.converted()),
            denominator: 1,
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lead(owner: Option<&str>, status: &str) -> Lead {
        Lead {
            owner_id: owner.map(str::to_owned),
            source: "website".to_owned(),
            status: status.to_owned(),
            created_at: naive("2026-03-01T09:00:00Z".parse().expect("a moment")),
            converted_at: None,
        }
    }

    #[test]
    fn leads_group_by_owner_and_source() {
        assert_eq!(
            lead(Some("usr_1"), "new").key(Some("owner")).as_deref(),
            Some("usr_1")
        );
        assert_eq!(lead(None, "new").key(Some("owner")), None);
        assert_eq!(
            lead(None, "new").key(Some("source")).as_deref(),
            Some("website")
        );
    }

    #[test]
    fn a_lead_is_converted_by_its_status_or_its_time() {
        assert!(!lead(None, "qualified").converted());
        assert!(lead(None, "converted").converted());
        let mut converted = lead(None, "new");
        converted.converted_at = Some(converted.created_at);
        assert!(converted.converted());
    }
}
