//! WeldKnow's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `know.pages_created` | Pages made in the range |
//! | `know.edits` | Versions of pages saved in the range |
//! | `know.pages` | Pages there are right now |
//! | `know.stale_pages` | Pages nobody changed for half a year |
//!
//! - **Numbers follow access**: only the pages of the spaces the caller may
//!   read ([`readable_space_ids`]), their own personal space included.
//!   `knowledge:manage` does not widen it, as it does not open pages. A
//!   caller without `knowledge:read` gets none of these numbers.
//! - Pages in the trash count nowhere, nor do their versions.
//! - **An edit is a saved version**: a page that is being edited saves one at
//!   most every ten minutes, and one for each version somebody names.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::SignedDuration;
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
use weldsuite_analytics::tally::{empty, naive, within_period};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricSpec,
    RowAccess, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    knowledge_page_versions as versions, knowledge_pages as pages, knowledge_spaces as spaces,
};

use crate::KnowError;
use crate::access::readable_space_ids;

/// WeldKnow as an analytics app: `weldknow:analytics:read`, metrics `know.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldknow", "know");

/// The overview page at `/weldknow/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[PAGES_CREATED.id, EDITS.id, PAGES.id, STALE_PAGES.id],
    series: &[PAGES_CREATED.id, EDITS.id],
    breakdowns: &[
        (PAGES.id, "space"),
        (EDITS.id, "space"),
        (EDITS.id, "member"),
        (PAGES_CREATED.id, "member"),
        (STALE_PAGES.id, "space"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["space", "member"];

/// After how many days without a change a page counts as stale.
const STALE_DAYS: i64 = 180;

const PAGES_CREATED: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "know.pages_created",
        "know.pagesCreated",
        "How many pages were made in the range, in the spaces the caller may read; pages in the trash are left out.",
    )
};

const EDITS: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "know.edits",
        "know.edits",
        "How many versions of pages were saved in the range: at most one for every ten minutes a page is edited, and one for each version somebody named.",
    )
};

const PAGES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: DIMENSIONS,
    compare: false,
    ..MetricSpec::count(
        "know.pages",
        "know.pages",
        "How many pages there are right now in the spaces the caller may read, whatever the range; pages in the trash are left out.",
    )
};

const STALE_PAGES: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    buckets: &[],
    dimensions: DIMENSIONS,
    compare: false,
    ..MetricSpec::count(
        "know.stale_pages",
        "know.stalePages",
        "How many pages nobody changed in the last 180 days, counted right now, whatever the range.",
    )
};

/// What the know metrics read with.
#[derive(Debug, Clone)]
pub struct KnowAnalytics {
    pub db: PgPool,
    /// Whether the caller may read pages (`knowledge:read`); without it
    /// every metric is refused.
    pub pages: bool,
}

/// The caller of a know metric: the pages of the spaces they may read. A
/// caller without a user reaches the open teamspaces.
pub async fn scope(
    db: &PgPool,
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
) -> Result<AccessScope, AnalyticsError> {
    let spaces = readable_space_ids(db, user_id.as_deref())
        .await
        .map_err(|error| match error {
            KnowError::Database(error) => AnalyticsError::Database(error),
            // Listing the spaces refuses nobody.
            KnowError::NotFound { .. } | KnowError::Forbidden(_) | KnowError::Conflict(_) => {
                AnalyticsError::Forbidden
            }
        })?;
    let rows = RowAccess::Within(spaces.into_iter().collect());
    Ok(AccessScope::new(workspace_id, user_id, via, rows))
}

static CATALOGUE: LazyLock<Catalogue<KnowAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(KnowMetric::PagesCreated),
            Box::new(KnowMetric::Edits),
            Box::new(KnowMetric::Pages),
            Box::new(KnowMetric::StalePages),
        ],
    )
    .expect("WeldKnow's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for KnowAnalytics {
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
        first_day(&self.db, pages::Entity::find(), CREATED, zone).await
    }
}

const CREATED: At = At::Naive(r#""knowledge_pages"."created_at""#);
const SAVED: At = At::Naive(r#""knowledge_page_versions"."created_at""#);

fn page_key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "space" => r#""knowledge_pages"."space_id""#,
        "member" => r#""knowledge_pages"."created_by""#,
        _ => return None,
    }))
}

fn version_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "member" => Some(Expr::cust(r#""knowledge_page_versions"."created_by_id""#)),
        _ => page_key(dimension),
    }
}

/// The spaces whose pages count, as `query`'s caller reads them.
fn spaces_of<'a>(query: &'a MetricQuery<'_>) -> impl Iterator<Item = &'a str> {
    query
        .scope
        .within()
        .into_iter()
        .flatten()
        .map(String::as_str)
}

/// The live pages of the caller's spaces.
fn live_pages(query: &MetricQuery<'_>) -> Select<pages::Entity> {
    pages::Entity::find()
        .filter(pages::Column::DeletedAt.is_null())
        .filter(pages::Column::SpaceId.is_in(spaces_of(query)))
}

/// The versions saved in the period of the live pages of the caller's
/// spaces.
fn saved_versions(query: &MetricQuery<'_>) -> Select<versions::Entity> {
    let page: RelationDef = versions::Entity::belongs_to(pages::Entity)
        .from(versions::Column::PageId)
        .to(pages::Column::Id)
        .into();
    versions::Entity::find()
        .join(JoinType::InnerJoin, page)
        .filter(within_period(versions::Column::CreatedAt, query))
        .filter(pages::Column::DeletedAt.is_null())
        .filter(pages::Column::SpaceId.is_in(spaces_of(query)))
}

#[derive(Debug, Clone, Copy)]
enum KnowMetric {
    PagesCreated,
    Edits,
    Pages,
    StalePages,
}

#[async_trait]
impl Metric<KnowAnalytics> for KnowMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::PagesCreated => &PAGES_CREATED,
            Self::Edits => &EDITS,
            Self::Pages => &PAGES,
            Self::StalePages => &STALE_PAGES,
        }
    }

    async fn compute(
        &self,
        ctx: &KnowAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.pages {
            return Err(AnalyticsError::Forbidden);
        }
        if query.scope.sees_nothing() {
            return Ok(empty(self.spec(), query));
        }
        let db = &ctx.db;
        let rows = Measure::rows(CREATED, page_key);
        let mut answer = match self {
            Self::PagesCreated => {
                let find = live_pages(query).filter(within_period(pages::Column::CreatedAt, query));
                summed::<_, CountTally>(db, query, find, rows).await?
            }
            Self::Edits => {
                let saved = Measure::rows(SAVED, version_key);
                summed::<_, CountTally>(db, query, saved_versions(query), saved).await?
            }
            Self::Pages => summed::<_, CountTally>(db, query, live_pages(query), rows).await?,
            Self::StalePages => {
                let since = query.now - SignedDuration::from_hours(STALE_DAYS * 24);
                let find = live_pages(query).filter(pages::Column::UpdatedAt.lt(naive(since)));
                summed::<_, CountTally>(db, query, find, rows).await?
            }
        };
        match query.dimension() {
            Some("space") => {
                let (id, name) = (spaces::Column::Id, spaces::Column::Name);
                name_rows::<spaces::Entity>(db, id, name, &mut answer).await?;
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
        let catalogue = KnowAnalytics::catalogue();
        assert_eq!(catalogue.len(), 4);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 2);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
        }
        for dimension in DIMENSIONS {
            assert!(page_key(dimension).is_some(), "{dimension}");
            assert!(version_key(dimension).is_some(), "{dimension}");
        }
        assert!(version_key("unknown").is_none());
        assert!(STALE_PAGES.description.contains(&STALE_DAYS.to_string()));
    }
}
