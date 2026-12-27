//! How one tracked user uses the product, for the WeldCRM person's "Product
//! usage" tab (ADR PANEL-017): events per day, the totals, the most viewed
//! pages and the most used events. Like every statement they are built on
//! [`events_scope`].

use super::context::PanelQueryContext;
use super::paths::cleaned_path_sql;
use super::rows::PanelSqlQuery;
use super::scope::{ScopeOptions, events_scope};
use super::sql::{QueryResult, in_list, lit};
use super::time::{ResolvedRange, add_days, bucket_sql, local_day, query_now, resolve_range};
use crate::schemas::{DateRange, Interval};

/// 26 weeks: what the tab's squares show.
pub const PERSON_USAGE_DAYS: i64 = 182;
/// Pages and events listed.
const TOP_ROWS: usize = 5;

/// What the script sends by itself, not something the person did.
const NOT_ACTIVITY: [&str; 3] = ["$pageleave", "$identify", "$webvitals"];

/// The last [`PERSON_USAGE_DAYS`] days in `timezone`, today included, within
/// the plan's retention.
pub fn person_usage_range(ctx: &PanelQueryContext, timezone: &str) -> QueryResult<ResolvedRange> {
    let today = local_day(query_now(ctx), timezone)?;
    resolve_range(
        &DateRange::Custom {
            from: add_days(&today, 1 - PERSON_USAGE_DAYS)?,
            to: today,
        },
        timezone,
        ctx,
    )
}

/// `usage.days`, `usage.totals`, `usage.pages` and `usage.events` of
/// `user_id`, in that order.
pub fn person_usage_queries(
    ctx: &PanelQueryContext,
    range: &ResolvedRange,
    user_id: &str,
) -> QueryResult<Vec<PanelSqlQuery>> {
    let scope = events_scope(ctx, range, range.bounds(), ScopeOptions::default())?;
    let from = &scope.from;
    let person_is = format!("{} = {}", scope.person, lit(user_id)?);
    let activity = scope.where_sql(&[
        person_is.clone(),
        format!("e.name NOT IN {}", in_list(&NOT_ACTIVITY)?),
    ]);
    let pageviews = scope.where_sql(&[
        person_is.as_str(),
        "e.name = '$pageview'",
        "e.path IS NOT NULL",
    ]);
    // Tracked by the customer's own code; `$…` names are the script's.
    let custom = scope.where_sql(&[person_is.as_str(), "e.name NOT LIKE '$%'"]);
    let day = bucket_sql("e.ts", Interval::Day, range.offset_minutes);
    let path = cleaned_path_sql(ctx, None, "e.path")?;
    let top = |name: &str, value: &str, where_: &str| {
        PanelSqlQuery::new(
            name,
            format!(
                "SELECT {value} AS name, COUNT(*) AS n FROM {from} {where_} \
                 GROUP BY {value} ORDER BY COUNT(*) DESC, {value} ASC LIMIT {TOP_ROWS}"
            ),
            &["name", "n"],
        )
    };
    Ok(vec![
        PanelSqlQuery::new(
            "usage.days",
            format!(
                "SELECT {day} AS day, COUNT(*) AS n FROM {from} {activity} GROUP BY {day} ORDER BY {day} ASC LIMIT {}",
                // A clock change can add a day at the start.
                PERSON_USAGE_DAYS + 1
            ),
            &["day", "n"],
        ),
        PanelSqlQuery::new(
            "usage.totals",
            format!(
                "SELECT COUNT(*) AS n, COUNT(DISTINCT e.session_id) AS sessions FROM {from} {activity}"
            ),
            &["n", "sessions"],
        ),
        top("usage.pages", &path, &pageviews),
        top("usage.events", "e.name", &custom),
    ])
}
