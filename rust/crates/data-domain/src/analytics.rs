//! WeldData's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `data.leads_saved` | Leads saved to a list in the range |
//! | `data.converted` | Leads converted to WeldCRM in the range |
//! | `data.conversion_rate` | Converted leads out of those saved in the range |
//! | `data.enrichments` | Enrichments that found an answer in the range |
//! | `data.credits` | Credits the enrichments of the range used |
//!
//! They count the leads the lists show: live ones, on a list that is not
//! deleted. Everyone who may read leads sees every list; a caller without
//! `prospects:read` gets none of these numbers.
//!
//! A cell holds its last run only, so an enrichment that ran again counts
//! once, on the day of the last run and with that run's credits.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef, Select,
};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, first_day, summed};
use weldsuite_analytics::labels::{name_members, name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::within_period;
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, RatioTally, RowAccess, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    welddata_cells as cells, welddata_leads as leads, welddata_lists as lists,
};

/// WeldData as an analytics app: `welddata:analytics:read`, metrics `data.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("welddata", "data");

/// The overview page at `/welddata/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        LEADS_SAVED.id,
        CONVERTED.id,
        CONVERSION_RATE.id,
        ENRICHMENTS.id,
        CREDITS.id,
    ],
    series: &[LEADS_SAVED.id, CONVERTED.id, ENRICHMENTS.id, CREDITS.id],
    breakdowns: &[
        (LEADS_SAVED.id, "list"),
        (LEADS_SAVED.id, "member"),
        (CONVERSION_RATE.id, "list"),
        (LEADS_SAVED.id, "industry"),
        (CREDITS.id, "list"),
    ],
    breakdown_limit: 10,
};

const OF_LEADS: &[&str] = &["list", "member", "lead_kind", "industry"];
const OF_CELLS: &[&str] = &["list"];

const LEADS_SAVED: MetricSpec = MetricSpec {
    dimensions: OF_LEADS,
    headline: true,
    ..MetricSpec::count(
        "data.leads_saved",
        "data.leadsSaved",
        "How many leads were saved to a list in the range, people and companies; leads removed since are left out.",
    )
};

const CONVERTED: MetricSpec = MetricSpec {
    dimensions: OF_LEADS,
    headline: true,
    ..MetricSpec::count(
        "data.converted",
        "data.converted",
        "How many saved leads were converted to WeldCRM in the range, by the day each was converted.",
    )
};

const CONVERSION_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    dimensions: OF_LEADS,
    headline: true,
    ..MetricSpec::count(
        "data.conversion_rate",
        "data.conversionRate",
        "The share of the leads saved in the range that have been converted to WeldCRM since.",
    )
};

const ENRICHMENTS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_CELLS,
    ..MetricSpec::count(
        "data.enrichments",
        "data.enrichments",
        "How many enrichments of saved leads finished without an error in the range; one that ran again counts once, on its last day.",
    )
};

const CREDITS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_CELLS,
    headline: true,
    ..MetricSpec::count(
        "data.credits",
        "data.credits",
        "How many credits the enrichments that ran in the range used, counting the last run of each.",
    )
};

/// What the data metrics read with.
#[derive(Debug, Clone)]
pub struct DataAnalytics {
    pub db: PgPool,
    /// Whether the caller may read leads (`prospects:read`); without it
    /// every metric is refused.
    pub leads: bool,
}

/// The caller of a data metric: the lists show every lead.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<DataAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(DataMetric::LeadsSaved),
            Box::new(DataMetric::Converted),
            Box::new(DataMetric::ConversionRate),
            Box::new(DataMetric::Enrichments),
            Box::new(DataMetric::Credits),
        ],
    )
    .expect("WeldData's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for DataAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        &CATALOGUE
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        first_day(&self.db, live_leads(), SAVED, zone).await
    }
}

const SAVED: At = At::Naive(r#""welddata_leads"."created_at""#);
const CONVERTED_AT: At = At::Naive(r#""welddata_leads"."converted_at""#);
const RAN: At = At::Naive(r#""welddata_cells"."ran_at""#);

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "list" => r#""welddata_leads"."list_id""#,
        "member" => r#""welddata_leads"."added_by""#,
        "lead_kind" => r#""welddata_leads"."kind""#,
        "industry" => r#""welddata_leads"."industry""#,
        _ => return None,
    }))
}

/// Deleting a list deletes its leads, so live leads are on a live list.
fn live_leads() -> Select<leads::Entity> {
    leads::Entity::find().filter(leads::Column::DeletedAt.is_null())
}

/// The cells of live leads that ran in the period.
fn ran(query: &MetricQuery<'_>) -> Select<cells::Entity> {
    let lead: RelationDef = cells::Entity::belongs_to(leads::Entity)
        .from(cells::Column::LeadId)
        .to(leads::Column::Id)
        .into();
    cells::Entity::find()
        .join(JoinType::InnerJoin, lead)
        .filter(leads::Column::DeletedAt.is_null())
        .filter(within_period(cells::Column::RanAt, query))
}

#[derive(Debug, Clone, Copy)]
enum DataMetric {
    LeadsSaved,
    Converted,
    ConversionRate,
    Enrichments,
    Credits,
}

#[async_trait]
impl Metric<DataAnalytics> for DataMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::LeadsSaved => &LEADS_SAVED,
            Self::Converted => &CONVERTED,
            Self::ConversionRate => &CONVERSION_RATE,
            Self::Enrichments => &ENRICHMENTS,
            Self::Credits => &CREDITS,
        }
    }

    async fn compute(
        &self,
        ctx: &DataAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.leads {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let saved = || live_leads().filter(within_period(leads::Column::CreatedAt, query));
        let mut answer = match self {
            Self::LeadsSaved => {
                let rows = Measure::rows(SAVED, key);
                summed::<_, CountTally>(db, query, saved(), rows).await?
            }
            Self::Converted => {
                let find = live_leads()
                    .filter(leads::Column::ConvertedStatus.eq("converted"))
                    .filter(within_period(leads::Column::ConvertedAt, query));
                let rows = Measure::rows(CONVERTED_AT, key);
                summed::<_, CountTally>(db, query, find, rows).await?
            }
            Self::ConversionRate => {
                let converted =
                    r#"count(*) filter (where "welddata_leads"."converted_status" = 'converted')"#;
                let share = Measure {
                    part: Some(Expr::cust(converted)),
                    ..Measure::rows(SAVED, key)
                };
                summed::<_, RatioTally>(db, query, saved(), share).await?
            }
            Self::Enrichments => {
                let find = ran(query).filter(cells::Column::Status.eq("done"));
                let rows = Measure::rows(RAN, key);
                summed::<_, CountTally>(db, query, find, rows).await?
            }
            Self::Credits => {
                let used = r#"coalesce(sum("welddata_cells"."credits_used"), 0)::bigint"#;
                let credits = Measure {
                    count: Expr::cust(used),
                    ..Measure::rows(RAN, key)
                };
                summed::<_, CountTally>(db, query, ran(query), credits).await?
            }
        };
        match query.dimension() {
            Some("list") => {
                let (id, name) = (lists::Column::Id, lists::Column::Name);
                name_rows::<lists::Entity>(db, id, name, &mut answer).await?;
            }
            Some("member") => name_members(db, &mut answer).await?,
            _ => name_unset(&mut answer),
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = DataAnalytics::catalogue();
        assert_eq!(catalogue.len(), 5);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 4);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            for dimension in spec.dimensions {
                assert!(key(dimension).is_some(), "{} {dimension}", spec.id);
            }
        }
        assert!(key("unknown").is_none());
    }
}
