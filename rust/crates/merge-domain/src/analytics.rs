//! WeldMerge's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `merge.opened` | Pull requests opened in the range |
//! | `merge.merged` | Pull requests merged in the range |
//! | `merge.time_to_merge` | From opening to merging, for those |
//! | `merge.open_pull_requests` | Pull requests open right now |
//! | `merge.issues_completed` | Issues completed in the range |
//! | `merge.issue_time` | From starting to completing an issue, for those |
//! | `merge.open_issues` | Issues not completed or cancelled right now |
//!
//! They count what the lists show: pull requests of the repositories that
//! are connected, dated by the provider, and live issues. Everyone who may
//! read pull requests sees every one, and the same for issues
//! ([`MergeAnalytics`]'s flags). Only what was synced is known: pull
//! requests from before a repository was connected may be missing.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef, Select,
};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, durations, first_day, summed};
use weldsuite_analytics::labels::{name_members, name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::within_zoned;
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, RowAccess, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    merge_issues as issues, merge_pull_requests as pulls, merge_repositories as repositories,
    merge_teams as teams,
};

/// WeldMerge as an analytics app: `weldmerge:analytics:read`, metrics
/// `merge.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldmerge", "merge");

/// The overview page at `/weldmerge/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        MERGED.id,
        TIME_TO_MERGE.id,
        OPEN_PULL_REQUESTS.id,
        ISSUES_COMPLETED.id,
        ISSUE_TIME.id,
        OPEN_ISSUES.id,
    ],
    series: &[OPENED.id, MERGED.id, TIME_TO_MERGE.id, ISSUES_COMPLETED.id],
    breakdowns: &[
        (MERGED.id, "repository"),
        (MERGED.id, "author"),
        (TIME_TO_MERGE.id, "repository"),
        (ISSUES_COMPLETED.id, "assignee"),
        (OPEN_ISSUES.id, "team"),
    ],
    breakdown_limit: 10,
};

const OF_PULLS: &[&str] = &["repository", "author"];
const OF_ISSUES: &[&str] = &["team", "assignee"];

const OPENED: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_PULLS,
    ..MetricSpec::count(
        "merge.opened",
        "merge.opened",
        "How many pull requests were opened in the connected repositories in the range, drafts included.",
    )
};

const MERGED: MetricSpec = MetricSpec {
    dimensions: OF_PULLS,
    headline: true,
    ..MetricSpec::count(
        "merge.merged",
        "merge.merged",
        "How many pull requests were merged in the connected repositories in the range, by the day each was merged.",
    )
};

const TIME_TO_MERGE: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    dimensions: OF_PULLS,
    headline: true,
    ..MetricSpec::count(
        "merge.time_to_merge",
        "merge.timeToMerge",
        "How long the pull requests merged in the range took from being opened to being merged (median and average).",
    )
};

const OPEN_PULL_REQUESTS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: OF_PULLS,
    compare: false,
    ..MetricSpec::count(
        "merge.open_pull_requests",
        "merge.openPullRequests",
        "How many pull requests are open in the connected repositories right now, drafts included, whatever the range.",
    )
};

const ISSUES_COMPLETED: MetricSpec = MetricSpec {
    dimensions: OF_ISSUES,
    headline: true,
    ..MetricSpec::count(
        "merge.issues_completed",
        "merge.issuesCompleted",
        "How many issues were completed in the range, by the day each was completed.",
    )
};

const ISSUE_TIME: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    dimensions: OF_ISSUES,
    headline: true,
    ..MetricSpec::count(
        "merge.issue_time",
        "merge.issueTime",
        "How long the issues completed in the range took from being started to being completed (median and average); issues that were never started are left out.",
    )
};

const OPEN_ISSUES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: OF_ISSUES,
    compare: false,
    ..MetricSpec::count(
        "merge.open_issues",
        "merge.openIssues",
        "How many issues are not completed or cancelled right now, the backlog included, whatever the range.",
    )
};

/// What the merge metrics read with.
#[derive(Debug, Clone)]
pub struct MergeAnalytics {
    pub db: PgPool,
    /// Whether the caller may read pull requests
    /// (`merge_pull_requests:read`).
    pub pull_requests: bool,
    /// Whether they may read issues (`merge_issues:read`).
    pub issues: bool,
}

/// The caller of a merge metric: the lists show every record.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<MergeAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(MergeMetric::Opened),
            Box::new(MergeMetric::Merged),
            Box::new(MergeMetric::TimeToMerge),
            Box::new(MergeMetric::OpenPullRequests),
            Box::new(MergeMetric::IssuesCompleted),
            Box::new(MergeMetric::IssueTime),
            Box::new(MergeMetric::OpenIssues),
        ],
    )
    .expect("WeldMerge's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for MergeAnalytics {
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
        let pulls = first_day(&self.db, listed_pulls(), PULL_OPENED, zone).await?;
        let issues = first_day(&self.db, live_issues(), ISSUE_CREATED, zone).await?;
        Ok(pulls.into_iter().chain(issues).min())
    }
}

const PULL_OPENED: At = At::Zoned(r#""merge_pull_requests"."provider_created_at""#);
const PULL_MERGED: At = At::Zoned(r#""merge_pull_requests"."merged_at""#);
const ISSUE_CREATED: At = At::Zoned(r#""merge_issues"."created_at""#);
const ISSUE_COMPLETED: At = At::Zoned(r#""merge_issues"."completed_at""#);

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "repository" => r#""merge_pull_requests"."repository_id""#,
        "author" => r#""merge_pull_requests"."author_login""#,
        "team" => r#""merge_issues"."team_id""#,
        "assignee" => r#""merge_issues"."assignee_user_id""#,
        _ => return None,
    }))
}

/// The pull requests of the repositories that are still connected.
fn listed_pulls() -> Select<pulls::Entity> {
    let repository: RelationDef = pulls::Entity::belongs_to(repositories::Entity)
        .from(pulls::Column::RepositoryId)
        .to(repositories::Column::Id)
        .into();
    pulls::Entity::find()
        .join(JoinType::InnerJoin, repository)
        .filter(repositories::Column::DeletedAt.is_null())
}

fn live_issues() -> Select<issues::Entity> {
    issues::Entity::find().filter(issues::Column::DeletedAt.is_null())
}

fn seconds(from: &str, to: &str) -> Expr {
    Expr::cust(format!("extract(epoch from {to} - {from})::bigint"))
}

#[derive(Debug, Clone, Copy)]
enum MergeMetric {
    Opened,
    Merged,
    TimeToMerge,
    OpenPullRequests,
    IssuesCompleted,
    IssueTime,
    OpenIssues,
}

impl MergeMetric {
    fn may_read(self, ctx: &MergeAnalytics) -> bool {
        match self {
            Self::Opened | Self::Merged | Self::TimeToMerge | Self::OpenPullRequests => {
                ctx.pull_requests
            }
            Self::IssuesCompleted | Self::IssueTime | Self::OpenIssues => ctx.issues,
        }
    }

    async fn counted(self, db: &PgPool, query: &MetricQuery<'_>) -> Result<MetricAnswer, DbErr> {
        let merged = || listed_pulls().filter(within_zoned(pulls::Column::MergedAt, query));
        let completed = || live_issues().filter(within_zoned(issues::Column::CompletedAt, query));
        match self {
            Self::Opened => {
                let find =
                    listed_pulls().filter(within_zoned(pulls::Column::ProviderCreatedAt, query));
                let rows = Measure::rows(PULL_OPENED, key);
                summed::<_, CountTally>(db, query, find, rows).await
            }
            Self::Merged => {
                let rows = Measure::rows(PULL_MERGED, key);
                summed::<_, CountTally>(db, query, merged(), rows).await
            }
            Self::TimeToMerge => {
                let took = seconds(
                    r#""merge_pull_requests"."provider_created_at""#,
                    r#""merge_pull_requests"."merged_at""#,
                );
                durations(db, query, merged(), PULL_MERGED, key, took).await
            }
            Self::OpenPullRequests => {
                let find = listed_pulls().filter(pulls::Column::State.eq("open"));
                let rows = Measure::rows(PULL_OPENED, key);
                summed::<_, CountTally>(db, query, find, rows).await
            }
            Self::IssuesCompleted => {
                let rows = Measure::rows(ISSUE_COMPLETED, key);
                summed::<_, CountTally>(db, query, completed(), rows).await
            }
            Self::IssueTime => {
                let took = seconds(
                    r#""merge_issues"."started_at""#,
                    r#""merge_issues"."completed_at""#,
                );
                let find = completed().filter(issues::Column::StartedAt.is_not_null());
                durations(db, query, find, ISSUE_COMPLETED, key, took).await
            }
            Self::OpenIssues => {
                let find = live_issues()
                    .filter(issues::Column::CompletedAt.is_null())
                    .filter(issues::Column::CanceledAt.is_null());
                let rows = Measure::rows(ISSUE_CREATED, key);
                summed::<_, CountTally>(db, query, find, rows).await
            }
        }
    }
}

#[async_trait]
impl Metric<MergeAnalytics> for MergeMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Opened => &OPENED,
            Self::Merged => &MERGED,
            Self::TimeToMerge => &TIME_TO_MERGE,
            Self::OpenPullRequests => &OPEN_PULL_REQUESTS,
            Self::IssuesCompleted => &ISSUES_COMPLETED,
            Self::IssueTime => &ISSUE_TIME,
            Self::OpenIssues => &OPEN_ISSUES,
        }
    }

    async fn compute(
        &self,
        ctx: &MergeAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !self.may_read(ctx) {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let mut answer = self.counted(db, query).await?;
        match query.dimension() {
            Some("repository") => {
                let (id, name) = (repositories::Column::Id, repositories::Column::FullName);
                name_rows::<repositories::Entity>(db, id, name, &mut answer).await?;
            }
            Some("team") => {
                let (id, name) = (teams::Column::Id, teams::Column::Name);
                name_rows::<teams::Entity>(db, id, name, &mut answer).await?;
            }
            Some("assignee") => name_members(db, &mut answer).await?,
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
        let catalogue = MergeAnalytics::catalogue();
        assert_eq!(catalogue.len(), 7);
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
