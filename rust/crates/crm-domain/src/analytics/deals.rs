//! The deal metrics (`crm_opportunities`): won value and count, lost count,
//! win rate, average deal size and sales cycle over the deals closed in the
//! range, and the open pipeline right now. Stage conversion is in
//! [`stages`](super::stages).

use async_trait::async_trait;
use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, FromQueryResult, QueryFilter, QuerySelect, Select};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::{DAY_WEEK_MONTH, Polarity};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::money::minor_units;
use weldsuite_analytics::{AnalyticsError, Bucket, MetricKind, MetricSpec};
use weldsuite_schema::tenant::crm_opportunities::{Column, Entity};

use super::access;
use super::labels::DEFAULT_PIPELINE;
use super::{
    CountTally, CrmAnalytics, DurationTally, Item, MeanTally, MoneyTally, RatioTally, Records,
    answer, currency, empty, filter, first_set, first_set_within, moment, money, naive,
};

/// The buckets a series of closed deals takes.
const CLOSED_BUCKETS: &[Bucket] = &[
    Bucket::Day,
    Bucket::Week,
    Bucket::Month,
    Bucket::Quarter,
    Bucket::Year,
];

/// A deal metric's dimensions: its owner and its pipeline.
const DIMENSIONS: &[&str] = &["owner", "pipeline"];

/// A deal metric's filters: one pipeline, one owner.
pub(super) const FILTERS: &[&str] = &["pipelineId", "ownerId"];

pub(crate) const WON_VALUE: MetricSpec = MetricSpec {
    buckets: CLOSED_BUCKETS,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..money(MetricSpec::count(
        "crm.won_value",
        "crm.wonValue",
        "The total value of the deals won in the range, by the day each closed, per currency.",
    ))
};

pub(crate) const DEALS_WON: MetricSpec = MetricSpec {
    buckets: CLOSED_BUCKETS,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "crm.deals_won",
        "crm.dealsWon",
        "How many deals were won in the range, by the day each closed.",
    )
};

pub(crate) const DEALS_LOST: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    buckets: CLOSED_BUCKETS,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "crm.deals_lost",
        "crm.dealsLost",
        "How many deals were lost in the range, by the day each closed.",
    )
};

pub(crate) const WIN_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    buckets: DAY_WEEK_MONTH,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "crm.win_rate",
        "crm.winRate",
        "The share of deals won out of the deals won or lost in the range.",
    )
};

pub(crate) const AVERAGE_DEAL_SIZE: MetricSpec = MetricSpec {
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..money(MetricSpec::count(
        "crm.average_deal_size",
        "crm.averageDealSize",
        "The mean value of the deals won in the range, per currency.",
    ))
};

pub(crate) const SALES_CYCLE: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "crm.sales_cycle",
        "crm.salesCycle",
        "How long the deals won in the range took, from being created to being won (median and average).",
    )
};

pub(crate) const OPEN_PIPELINE_VALUE: MetricSpec = MetricSpec {
    buckets: &[],
    dimensions: &["stage", "owner", "pipeline"],
    filters: FILTERS,
    compare: false,
    ..money(MetricSpec::count(
        "crm.open_pipeline_value",
        "crm.openPipelineValue",
        "The total value of the deals open right now, per currency; the same whatever the range.",
    ))
};

/// The columns a deal metric reads.
#[derive(Debug, Clone, FromQueryResult)]
struct Deal {
    owner_id: String,
    pipeline: Option<String>,
    stage_id: Option<String>,
    stage: String,
    amount: BigDecimal,
    currency: Option<String>,
    status: String,
    created_at: PrimitiveDateTime,
    close_date: Option<PrimitiveDateTime>,
    actual_close_date: Option<PrimitiveDateTime>,
}

impl Deal {
    /// When it closed: its actual close date, else its expected one, else
    /// when it was created.
    fn closed_on(&self) -> jiff::Timestamp {
        first_set(&[
            self.actual_close_date,
            self.close_date,
            Some(self.created_at),
        ])
        .unwrap_or_else(|| moment(self.created_at))
    }

    /// Its group in `dimension`.
    fn key(&self, dimension: Option<&str>) -> Option<String> {
        let set = |value: &Option<String>| value.clone().filter(|value| !value.trim().is_empty());
        match dimension? {
            "owner" => Some(self.owner_id.clone()),
            "pipeline" => Some(set(&self.pipeline).unwrap_or_else(|| DEFAULT_PIPELINE.to_owned())),
            "stage" => Some(set(&self.stage_id).unwrap_or_else(|| self.stage.clone())),
            _ => None,
        }
    }

    fn currency(&self) -> String {
        currency(self.currency.as_deref())
    }

    /// Its amount in its currency's minor units.
    fn minor(&self) -> i64 {
        minor_units(&self.amount, &self.currency()).unwrap_or_default()
    }

    fn money(&self) -> MoneyTally {
        let mut tally = MoneyTally::default();
        tally.add(&self.currency(), self.minor());
        tally
    }

    /// Seconds from being created to closing, never below zero.
    fn cycle_seconds(&self) -> i64 {
        (self.closed_on().as_second() - moment(self.created_at).as_second()).max(0)
    }
}

/// The deals the caller sees, with the metric's filters; `None` when they
/// see none.
fn find(ctx: &CrmAnalytics, query: &MetricQuery<'_>) -> Option<Select<Entity>> {
    let rows = ctx.rows(Records::Deals, query.scope);
    let mut find = Entity::find()
        .select_only()
        .columns([
            Column::OwnerId,
            Column::Pipeline,
            Column::StageId,
            Column::Stage,
            Column::Amount,
            Column::Currency,
            Column::Status,
            Column::CreatedAt,
            Column::CloseDate,
            Column::ActualCloseDate,
        ])
        .filter(access::visible(Records::Deals, &rows)?);
    if let Some(pipeline) = filter(query, "pipelineId") {
        find = find.filter(Column::Pipeline.eq(pipeline));
    }
    if let Some(owner) = filter(query, "ownerId") {
        find = find.filter(Column::OwnerId.eq(owner));
    }
    Some(find)
}

/// The deals with one of `statuses` that closed in the query's period.
async fn closed(
    ctx: &CrmAnalytics,
    query: &MetricQuery<'_>,
    statuses: &[&str],
) -> Result<Option<Vec<Deal>>, DbErr> {
    let Some(find) = find(ctx, query) else {
        return Ok(None);
    };
    let (start, end) = (naive(query.period.start), naive(query.period.end));
    let deals = find
        .filter(Column::Status.is_in(statuses.iter().copied()))
        .filter(first_set_within(
            &[
                Column::ActualCloseDate,
                Column::CloseDate,
                Column::CreatedAt,
            ],
            start,
            end,
        ))
        .into_model::<Deal>()
        .all(&weldsuite_db::orm(&ctx.db))
        .await?;
    Ok(Some(deals))
}

/// The answer of a metric over the deals with `status` that closed in the
/// period, each adding `tally`.
async fn over_closed<T: super::Tally>(
    ctx: &CrmAnalytics,
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    status: &str,
    tally: impl Fn(&Deal) -> T,
) -> Result<MetricAnswer, AnalyticsError> {
    let Some(deals) = closed(ctx, query, &[status]).await? else {
        return Ok(empty(spec, query));
    };
    let dimension = query.dimension();
    let items = deals
        .iter()
        .map(|deal| Item {
            at: deal.closed_on(),
            key: deal.key(dimension),
            tally: tally(deal),
        })
        .collect();
    Ok(answer(&ctx.db, query, items).await?)
}

pub(crate) struct WonValue;

#[async_trait]
impl Metric<CrmAnalytics> for WonValue {
    fn spec(&self) -> &'static MetricSpec {
        &WON_VALUE
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_closed(ctx, query, &WON_VALUE, "won", Deal::money).await
    }
}

pub(crate) struct DealsWon;

#[async_trait]
impl Metric<CrmAnalytics> for DealsWon {
    fn spec(&self) -> &'static MetricSpec {
        &DEALS_WON
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_closed(ctx, query, &DEALS_WON, "won", |_| CountTally(1)).await
    }
}

pub(crate) struct DealsLost;

#[async_trait]
impl Metric<CrmAnalytics> for DealsLost {
    fn spec(&self) -> &'static MetricSpec {
        &DEALS_LOST
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_closed(ctx, query, &DEALS_LOST, "lost", |_| CountTally(1)).await
    }
}

pub(crate) struct AverageDealSize;

#[async_trait]
impl Metric<CrmAnalytics> for AverageDealSize {
    fn spec(&self) -> &'static MetricSpec {
        &AVERAGE_DEAL_SIZE
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_closed(ctx, query, &AVERAGE_DEAL_SIZE, "won", |deal| {
            let mut tally = MeanTally::default();
            tally.add(&deal.currency(), deal.minor());
            tally
        })
        .await
    }
}

pub(crate) struct SalesCycle;

#[async_trait]
impl Metric<CrmAnalytics> for SalesCycle {
    fn spec(&self) -> &'static MetricSpec {
        &SALES_CYCLE
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        over_closed(ctx, query, &SALES_CYCLE, "won", |deal| {
            DurationTally(vec![deal.cycle_seconds()])
        })
        .await
    }
}

pub(crate) struct WinRate;

#[async_trait]
impl Metric<CrmAnalytics> for WinRate {
    fn spec(&self) -> &'static MetricSpec {
        &WIN_RATE
    }

    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(deals) = closed(ctx, query, &["won", "lost"]).await? else {
            return Ok(empty(&WIN_RATE, query));
        };
        let dimension = query.dimension();
        let items = deals
            .iter()
            .map(|deal| Item {
                at: deal.closed_on(),
                key: deal.key(dimension),
                tally: RatioTally {
                    numerator: i64::from(deal.status == "won"),
                    denominator: 1,
                },
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

pub(crate) struct OpenPipelineValue;

#[async_trait]
impl Metric<CrmAnalytics> for OpenPipelineValue {
    fn spec(&self) -> &'static MetricSpec {
        &OPEN_PIPELINE_VALUE
    }

    /// The deals open now, whatever the period: the tenant database holds
    /// no past state, and an estimate from close dates would be off for
    /// every deal whose amount, stage or owner changed (decided with the
    /// app's owner, 2026-12-19). History metrics bring the trend.
    async fn compute(
        &self,
        ctx: &CrmAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(find) = find(ctx, query) else {
            return Ok(empty(&OPEN_PIPELINE_VALUE, query));
        };
        let deals = find
            .filter(Column::Status.eq("open"))
            .into_model::<Deal>()
            .all(&weldsuite_db::orm(&ctx.db))
            .await?;
        let dimension = query.dimension();
        let items = deals
            .iter()
            .map(|deal| Item {
                at: query.now,
                key: deal.key(dimension),
                tally: deal.money(),
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    /// A tenant `timestamp` from `YYYY-MM-DD HH:MM` (UTC).
    fn datetime(text: &str) -> PrimitiveDateTime {
        naive(
            format!("{}:00Z", text.replace(' ', "T"))
                .parse()
                .expect("a moment"),
        )
    }

    fn deal(status: &str) -> Deal {
        Deal {
            owner_id: "usr_1".to_owned(),
            pipeline: None,
            stage_id: None,
            stage: "proposal".to_owned(),
            amount: BigDecimal::from_str("1250.505").expect("an amount"),
            currency: None,
            status: status.to_owned(),
            created_at: datetime("2026-03-01 09:00"),
            close_date: Some(datetime("2026-03-20 00:00")),
            actual_close_date: None,
        }
    }

    #[test]
    fn a_deal_closes_on_its_first_known_date() {
        let mut won = deal("won");
        assert_eq!(won.closed_on().to_string(), "2026-03-20T00:00:00Z");
        won.actual_close_date = Some(datetime("2026-03-10 12:00"));
        assert_eq!(won.closed_on().to_string(), "2026-03-10T12:00:00Z");
        assert_eq!(won.cycle_seconds(), 9 * 86_400 + 3 * 3_600);
        won.actual_close_date = None;
        won.close_date = None;
        assert_eq!(won.closed_on().to_string(), "2026-03-01T09:00:00Z");
        // A close date before the deal existed is no negative cycle.
        won.actual_close_date = Some(datetime("2026-02-01 00:00"));
        assert_eq!(won.cycle_seconds(), 0);
    }

    #[test]
    fn deals_group_and_count_in_their_currency() {
        let mut won = deal("won");
        assert_eq!(won.key(Some("owner")).as_deref(), Some("usr_1"));
        assert_eq!(won.key(Some("pipeline")).as_deref(), Some("default"));
        assert_eq!(won.key(Some("stage")).as_deref(), Some("proposal"));
        won.stage_id = Some("stg_1".to_owned());
        assert_eq!(won.key(Some("stage")).as_deref(), Some("stg_1"));
        assert_eq!(won.key(None), None);
        assert_eq!((won.currency(), won.minor()), ("EUR".to_owned(), 125_051));
        won.currency = Some("jpy".to_owned());
        assert_eq!((won.currency(), won.minor()), ("JPY".to_owned(), 1_251));
    }

    #[test]
    fn specs_describe_what_they_count() {
        for spec in [
            &WON_VALUE,
            &DEALS_WON,
            &DEALS_LOST,
            &WIN_RATE,
            &AVERAGE_DEAL_SIZE,
            &SALES_CYCLE,
            &OPEN_PIPELINE_VALUE,
        ] {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_filter("pipelineId") && spec.takes_dimension("owner"));
        }
        assert_eq!(WON_VALUE.kind, MetricKind::Money);
        assert_eq!(SALES_CYCLE.polarity, Polarity::LowerIsBetter);
        assert!(OPEN_PIPELINE_VALUE.takes_dimension("stage"));
    }
}
