//! WeldAds' analytics (ADR EVT-023): the metrics of its Analytics overview,
//! on the shared `weldsuite-analytics` crate, read live from the tenant
//! database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `ads.campaigns_created` | Campaigns made in the range |
//! | `ads.active_campaigns` | Campaigns that are active right now |
//! | `ads.daily_budget` | What the active campaigns may spend a day |
//! | `ads.lifetime_budget` | What the active campaigns may spend in all |
//!
//! They count the campaigns the campaign list shows: live ones, on an ad
//! account. There is no spend, impression or click here: WeldAds has no
//! connection to an ad platform that would report them
//! (`ad_campaigns.metrics` is never written), and an empty number would read
//! as nothing spent.
//!
//! Budgets are whole minor units of the campaign's currency (its account's
//! without one, else EUR). Everyone who may open WeldAds sees every
//! campaign; a caller without `ad_campaigns:read` gets none of these
//! numbers. A workspace's campaigns are few enough to tally here.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::labels::{name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{Item, Tally, group, moment};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MoneyTally, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{ad_accounts as accounts, ad_campaigns as campaigns};

/// WeldAds as an analytics app: `weldads:analytics:read`, metrics `ads.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldads", "ads");

/// The overview page at `/weldads/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        ACTIVE_CAMPAIGNS.id,
        DAILY_BUDGET.id,
        LIFETIME_BUDGET.id,
        CAMPAIGNS_CREATED.id,
    ],
    series: &[CAMPAIGNS_CREATED.id],
    breakdowns: &[
        (DAILY_BUDGET.id, "account"),
        (LIFETIME_BUDGET.id, "account"),
        (ACTIVE_CAMPAIGNS.id, "account"),
        (ACTIVE_CAMPAIGNS.id, "objective"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["account", "objective"];
const FILTERS: &[&str] = &["adAccountId"];

const CAMPAIGNS_CREATED: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "ads.campaigns_created",
        "ads.campaignsCreated",
        "How many ad campaigns were made in WeldAds in the range, whatever their status; deleted ones are left out.",
    )
};

const ACTIVE_CAMPAIGNS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "ads.active_campaigns",
        "ads.activeCampaigns",
        "How many ad campaigns have the status active right now, whatever the range.",
    )
};

const DAILY_BUDGET: MetricSpec = MetricSpec {
    id: "ads.daily_budget",
    label_key: "ads.dailyBudget",
    description: "The daily budgets of the active ad campaigns together right now, per currency; it is what they may spend, not what they spent.",
    kind: MetricKind::Money,
    ..ACTIVE_CAMPAIGNS
};

const LIFETIME_BUDGET: MetricSpec = MetricSpec {
    id: "ads.lifetime_budget",
    label_key: "ads.lifetimeBudget",
    description: "The lifetime budgets of the active ad campaigns together right now, per currency; it is what they may spend, not what they spent.",
    ..DAILY_BUDGET
};

/// What the ads metrics read with.
#[derive(Debug, Clone)]
pub struct AdsAnalytics {
    pub db: PgPool,
    /// Whether the caller may read campaigns (`ad_campaigns:read`); without
    /// it every metric is refused.
    pub campaigns: bool,
}

/// The caller of an ads metric: the campaign list shows every campaign.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<AdsAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(AdsMetric::CampaignsCreated),
            Box::new(AdsMetric::ActiveCampaigns),
            Box::new(AdsMetric::DailyBudget),
            Box::new(AdsMetric::LifetimeBudget),
        ],
    )
    .expect("WeldAds' analytics catalogue is valid")
});

#[async_trait]
impl AppContext for AdsAnalytics {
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
        let first: Option<Option<PrimitiveDateTime>> = campaigns::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(campaigns::Column::CreatedAt)))
            .filter(campaigns::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&self.db))
            .await?;
        Ok(first
            .flatten()
            .map(|at| moment(at).to_zoned(zone.clone()).date()))
    }
}

/// A campaign as the metrics count it.
#[derive(Debug, Clone)]
struct Campaign {
    created: Timestamp,
    account: String,
    objective: Option<String>,
    active: bool,
    currency: String,
    daily: Option<i32>,
    lifetime: Option<i32>,
}

type CampaignRow = (
    PrimitiveDateTime,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<i32>,
    Option<i32>,
);

impl Campaign {
    fn read(
        (created, account, objective, status, currency, account_currency, daily, lifetime): CampaignRow,
    ) -> Self {
        let named = |currency: Option<String>| currency.filter(|code| !code.trim().is_empty());
        Self {
            created: moment(created),
            account,
            objective,
            active: status.is_some_and(|status| status.eq_ignore_ascii_case("active")),
            currency: named(currency)
                .or_else(|| named(account_currency))
                .unwrap_or_else(|| "EUR".to_owned()),
            daily,
            lifetime,
        }
    }

    fn item<T>(&self, dimension: Option<&str>, tally: T) -> Item<T> {
        Item {
            at: self.created,
            key: match dimension {
                Some("account") => Some(self.account.clone()),
                Some("objective") => self
                    .objective
                    .clone()
                    .filter(|objective| !objective.trim().is_empty()),
                _ => None,
            },
            tally,
        }
    }

    fn budget(&self, minor: Option<i32>) -> MoneyTally {
        let mut tally = MoneyTally::default();
        if let Some(minor) = minor {
            tally.add(&self.currency, i64::from(minor));
        }
        tally
    }
}

/// The campaigns the campaign list shows, of the query's account if it
/// names one.
async fn listed(db: &PgPool, query: &MetricQuery<'_>) -> Result<Vec<Campaign>, DbErr> {
    let account: RelationDef = campaigns::Entity::belongs_to(accounts::Entity)
        .from(campaigns::Column::AdAccountId)
        .to(accounts::Column::Id)
        .into();
    let mut find = campaigns::Entity::find()
        .select_only()
        .columns([
            campaigns::Column::CreatedAt,
            campaigns::Column::AdAccountId,
            campaigns::Column::Objective,
            campaigns::Column::Status,
            campaigns::Column::Currency,
        ])
        .column_as(accounts::Column::Currency, "account_currency")
        .columns([
            campaigns::Column::DailyBudget,
            campaigns::Column::LifetimeBudget,
        ])
        .join(JoinType::InnerJoin, account)
        .filter(campaigns::Column::DeletedAt.is_null());
    if let Some(id) = query
        .filter("adAccountId")
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        find = find.filter(campaigns::Column::AdAccountId.eq(id));
    }
    let rows: Vec<CampaignRow> = find.into_tuple().all(&orm(db)).await?;
    Ok(rows.into_iter().map(Campaign::read).collect())
}

/// The active campaigns, each counted as `tally` says.
fn active<T: Tally>(
    query: &MetricQuery<'_>,
    campaigns: &[Campaign],
    tally: impl Fn(&Campaign) -> T,
) -> MetricAnswer {
    let items = campaigns
        .iter()
        .filter(|campaign| campaign.active)
        .map(|campaign| campaign.item(query.dimension(), tally(campaign)))
        .collect();
    group(query, items)
}

#[derive(Debug, Clone, Copy)]
enum AdsMetric {
    CampaignsCreated,
    ActiveCampaigns,
    DailyBudget,
    LifetimeBudget,
}

#[async_trait]
impl Metric<AdsAnalytics> for AdsMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::CampaignsCreated => &CAMPAIGNS_CREATED,
            Self::ActiveCampaigns => &ACTIVE_CAMPAIGNS,
            Self::DailyBudget => &DAILY_BUDGET,
            Self::LifetimeBudget => &LIFETIME_BUDGET,
        }
    }

    async fn compute(
        &self,
        ctx: &AdsAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.campaigns {
            return Err(AnalyticsError::Forbidden);
        }
        let campaigns = listed(&ctx.db, query).await?;
        let mut answer = match self {
            Self::CampaignsCreated => {
                let items = campaigns
                    .iter()
                    .filter(|campaign| {
                        query.period.start <= campaign.created
                            && campaign.created < query.period.end
                    })
                    .map(|campaign| campaign.item(query.dimension(), CountTally(1)))
                    .collect();
                group(query, items)
            }
            Self::ActiveCampaigns => active(query, &campaigns, |_| CountTally(1)),
            Self::DailyBudget => active(query, &campaigns, |row| row.budget(row.daily)),
            Self::LifetimeBudget => active(query, &campaigns, |row| row.budget(row.lifetime)),
        };
        if query.dimension() == Some("account") {
            let (id, name) = (accounts::Column::Id, accounts::Column::Name);
            name_rows::<accounts::Entity>(&ctx.db, id, name, &mut answer).await?;
        } else {
            name_unset(&mut answer);
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = AdsAnalytics::catalogue();
        assert_eq!(catalogue.len(), 4);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 1);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_filter("adAccountId"), "{}", spec.id);
        }
    }
}
