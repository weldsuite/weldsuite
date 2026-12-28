//! WeldCRM's analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 3): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `crm.won_value`, `crm.deals_won` | Deals won, closed in the range |
//! | `crm.deals_lost` | Deals lost, closed in the range |
//! | `crm.win_rate` | Won out of won and lost, closed in the range |
//! | `crm.average_deal_size` | The mean value of the deals won, per currency |
//! | `crm.sales_cycle` | From a won deal's creation to its close |
//! | `crm.open_pipeline_value` | The open deals right now, whatever the range |
//! | `crm.stage_conversion` | Of the deals that entered a stage in the range, the share that moved on by now |
//! | `crm.new_leads` | Leads created in the range |
//! | `crm.lead_conversion_rate` | Of the leads created in the range, the share converted by now |
//! | `crm.activities_completed` | Completed activities, placed on their date |
//!
//! A deal **closes** on its actual close date; one that has none (created
//! as won or lost, or imported) on its expected close date, else on the day
//! it was created. An activity's **date** is its start time, else its due
//! date, else the day it was created. A deal or lead without a currency is
//! in euros, as a new deal is.
//!
//! **Numbers follow access** ([`access`]): a number counts only the deals,
//! leads and activities the caller's CRM lists show them: live ones, and
//! without `opportunities:scope:all` (`leads:scope:all`,
//! `activities:scope:all`) only their own. The list endpoints build their
//! condition with the same functions.
//!
//! Rows are read with the columns a metric needs and grouped here, in the
//! workspace's time zone: the buckets and ranges are the shared crate's, so
//! a day ends at local midnight.

pub mod access;
mod activities;
pub mod charts;
mod deals;
mod labels;
mod leads;
mod stages;

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::metric::{MetricAnswer, MetricQuery, OverviewLayout};
pub(crate) use weldsuite_analytics::tally::{
    CountTally, DurationTally, Item, MeanTally, MoneyTally, RatioTally, Tally, empty, first_set,
    first_set_within, group, moment, naive, within,
};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AppContext, Catalogue, MetricKind, MetricSpec, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{crm_activities, crm_leads, crm_opportunities};

/// WeldCRM as an analytics app: `weldcrm:analytics:read`, metrics `crm.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldcrm", "crm");

/// The overview page at `/weldcrm/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        deals::WON_VALUE.id,
        deals::DEALS_WON.id,
        deals::WIN_RATE.id,
        deals::AVERAGE_DEAL_SIZE.id,
        deals::OPEN_PIPELINE_VALUE.id,
        deals::SALES_CYCLE.id,
        leads::NEW_LEADS.id,
        leads::LEAD_CONVERSION_RATE.id,
    ],
    // The page draws the deals won and lost in one chart.
    series: &[
        deals::WON_VALUE.id,
        deals::DEALS_WON.id,
        deals::DEALS_LOST.id,
        leads::NEW_LEADS.id,
    ],
    breakdowns: &[
        (deals::OPEN_PIPELINE_VALUE.id, "stage"),
        (stages::STAGE_CONVERSION.id, "stage"),
        (deals::OPEN_PIPELINE_VALUE.id, "owner"),
        (deals::WON_VALUE.id, "owner"),
        (activities::ACTIVITIES_COMPLETED.id, "owner"),
    ],
    breakdown_limit: 10,
};

/// The filter every metric on the overview takes: one owner's records (an
/// activity's assignee).
pub const OWNER_FILTER: &str = "ownerId";

/// The record types a CRM number counts, each with its own `scope:all`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Records {
    /// `crm_opportunities`, owned by `owner_id` (`opportunities:scope:all`).
    Deals,
    /// `crm_leads`, owned by `owner_id` (`leads:scope:all`).
    Leads,
    /// `crm_activities`, assigned by `assigned_to_id` (`activities:scope:all`).
    Activities,
}

/// Which record types the caller sees all of (their `scope:all`
/// permissions); of the others, only their own.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SeeAll {
    pub deals: bool,
    pub leads: bool,
    pub activities: bool,
}

impl SeeAll {
    pub fn of(self, records: Records) -> bool {
        match records {
            Records::Deals => self.deals,
            Records::Leads => self.leads,
            Records::Activities => self.activities,
        }
    }

    /// Every record type.
    pub fn everything(self) -> bool {
        self.deals && self.leads && self.activities
    }

    /// Which `records` the caller in `scope` sees: all of a type they have
    /// `scope:all` for, else the scope's own rows.
    pub fn rows(self, records: Records, scope: &AccessScope) -> RowAccess {
        if scope.sees_nothing() {
            return RowAccess::Nothing;
        }
        if self.of(records) {
            return RowAccess::All;
        }
        scope.rows.clone()
    }
}

/// What the CRM metrics read with: the tenant database and which record
/// types the caller sees all of.
#[derive(Debug, Clone)]
pub struct CrmAnalytics {
    pub db: PgPool,
    pub see_all: SeeAll,
}

impl CrmAnalytics {
    pub fn new(db: PgPool, see_all: SeeAll) -> Self {
        Self { db, see_all }
    }

    /// The caller of a CRM metric: everything when they see all of every
    /// record type, else their own (each metric widens it to all of a type
    /// they have `scope:all` for, [`CrmAnalytics::rows`]).
    pub fn scope(
        workspace_id: impl Into<String>,
        user_id: Option<String>,
        via: Via,
        see_all: SeeAll,
    ) -> AccessScope {
        AccessScope::owner_scoped(workspace_id, user_id, via, see_all.everything())
    }

    /// Which `records` a metric of `scope` counts.
    pub fn rows(&self, records: Records, scope: &AccessScope) -> RowAccess {
        self.see_all.rows(records, scope)
    }
}

static CATALOGUE: LazyLock<Catalogue<CrmAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(deals::WonValue),
            Box::new(deals::DealsWon),
            Box::new(deals::DealsLost),
            Box::new(deals::WinRate),
            Box::new(deals::AverageDealSize),
            Box::new(deals::OpenPipelineValue),
            Box::new(deals::SalesCycle),
            Box::new(stages::StageConversion),
            Box::new(leads::NewLeads),
            Box::new(leads::LeadConversionRate),
            Box::new(activities::ActivitiesCompleted),
        ],
    )
    .expect("WeldCRM's analytics catalogue is valid")
});

/// WeldCRM's metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<CrmAnalytics> {
    &CATALOGUE
}

/// What the shared serving code asks of the app
/// ([`weldsuite_analytics::Served`]).
#[async_trait]
impl AppContext for CrmAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        catalogue()
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        earliest_day(&self.db, zone).await
    }
}

/// The first day of the CRM's oldest live deal, lead or activity in `zone`,
/// where `all_time` starts; `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let db = orm(db);
    let mut first: Option<PrimitiveDateTime> = None;
    let mut keep = |at: Option<PrimitiveDateTime>| {
        if let Some(at) = at {
            first = Some(first.map_or(at, |first| first.min(at)));
        }
    };
    keep(
        crm_opportunities::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_opportunities::Column::CreatedAt)))
            .filter(crm_opportunities::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    keep(
        crm_leads::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_leads::Column::CreatedAt)))
            .filter(crm_leads::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    keep(
        crm_activities::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_activities::Column::CreatedAt)))
            .filter(crm_activities::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    Ok(first.map(|at| moment(at).to_zoned(zone.clone()).date()))
}

// ── answers ─────────────────────────────────────────────────────────────────

/// Groups `items` as `query` asks ([`group`]), with each kept row's name
/// looked up.
pub(crate) async fn answer<T: Tally>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    items: Vec<Item<T>>,
) -> Result<MetricAnswer, DbErr> {
    let mut answer = group(query, items);
    if let Some(dimension) = query.dimension() {
        let names = labels::labels(db, dimension, &answer.row_keys()).await?;
        answer.relabel(&names);
    }
    Ok(answer)
}

/// A filter's value as given, trimmed; `None` when empty.
pub(crate) fn filter<'a>(query: &'a MetricQuery<'_>, key: &str) -> Option<&'a str> {
    query
        .filter(key)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// The currency of an amount: its own, else euros (a deal's default).
pub(crate) fn currency(code: Option<&str>) -> String {
    code.map(str::trim)
        .filter(|code| !code.is_empty())
        .map_or_else(|| "EUR".to_owned(), str::to_ascii_uppercase)
}

/// A metric's spec, for the metric kinds that hold money.
pub(crate) const fn money(spec: MetricSpec) -> MetricSpec {
    MetricSpec {
        kind: MetricKind::Money,
        ..spec
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 11);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            [
                "crm.won_value",
                "crm.deals_won",
                "crm.win_rate",
                "crm.new_leads"
            ]
        );
        // The page's owner filter narrows every number on it.
        let shown = LAYOUT
            .kpis
            .iter()
            .chain(LAYOUT.series)
            .chain(LAYOUT.breakdowns.iter().map(|(id, _)| id));
        for id in shown {
            let spec = catalogue.get(id).expect("a metric").spec();
            assert!(spec.takes_filter(OWNER_FILTER), "{id}");
        }
        // The open pipeline is now, whatever the range: never compared.
        let open = catalogue
            .get("crm.open_pipeline_value")
            .expect("open pipeline")
            .spec();
        assert!(!open.compare && open.buckets.is_empty());
        assert_eq!(APP.permission(), "weldcrm:analytics:read");
    }

    #[test]
    fn rows_widen_per_record_type() {
        let deals_only = SeeAll {
            deals: true,
            leads: false,
            activities: false,
        };
        let scope =
            CrmAnalytics::scope("ws_1", Some("usr_1".to_owned()), Via::Platform, deals_only);
        assert_eq!(deals_only.rows(Records::Deals, &scope), RowAccess::All);
        assert_eq!(
            deals_only.rows(Records::Leads, &scope),
            RowAccess::OwnedBy("usr_1".to_owned())
        );
        let keyless = CrmAnalytics::scope("ws_1", None, Via::ApiKey, deals_only);
        assert_eq!(
            deals_only.rows(Records::Deals, &keyless),
            RowAccess::Nothing
        );
        let everything = SeeAll {
            deals: true,
            leads: true,
            activities: true,
        };
        assert!(CrmAnalytics::scope("ws_1", None, Via::ApiKey, everything).sees_all());
        assert!(access::visible(Records::Leads, &RowAccess::Within(BTreeSet::new())).is_none());
    }

    #[test]
    fn an_amount_without_a_currency_is_in_euros() {
        assert_eq!(currency(None), "EUR");
        assert_eq!(currency(Some(" usd ")), "USD");
    }
}
