//! The daily usage check behind the `WeldCRM` Inbox (ADR CRM-010): which
//! companies and people used the customer's product much more or much less
//! in the last week than they usually do. It runs from the schedule registry
//! (kind [`usage::SCHEDULE_KIND`], one row per project), counts every
//! customer in one read of the event table, and hands what moved to
//! [`usage::record`], which owns the signals.
//!
//! Whole weeks are compared with whole weeks: the last seven complete days
//! against every seven-day stretch of the 28 days before. Each stretch holds
//! every weekday once, so a customer who works Monday to Friday isn't "down"
//! every weekend. A week is out of the ordinary when it leaves the alerts'
//! band ([`anomaly_band`]) and is [`MIN_CHANGE`] percent from the median.
//!
//! No consent means no profile and no group (ADR PANEL-006), so it can't
//! lead to a signal.

use serde_json::Value;
use time::OffsetDateTime;
use weldsuite_crm_domain::signals::store::DUE_KIND;
use weldsuite_crm_domain::signals::usage::{self, Customer, Found, Moved};
use weldsuite_crm_domain::signals::{Kind, load_settings};
use weldsuite_db::due_index::mark_due;
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_panel_domain::query::plan_retention::event_retention_days;
use weldsuite_panel_domain::query::scope::{ScopeOptions, events_scope, group_key_expr};
use weldsuite_panel_domain::query::time::{ResolvedRange, TimeBounds, resolve_range};
use weldsuite_panel_domain::query::{PanelQueryContext, PanelSqlQuery};
use weldsuite_panel_domain::schemas::DateRange;
use weldsuite_panel_domain::{js, query};
use weldsuite_schema::tenant::panel_projects;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::orm;

use super::anomaly::anomaly_band;
use super::schedule::{DAY, HOUR};
use super::scheduled::{ScheduleDeps, WorkspaceHandle};
use crate::crm_links::{ProfileId, linkable_group_types, record_of};
use crate::groups::FEED_EXCLUDED;
use crate::project_state::{PanelProjectState, ProjectRef};
use crate::recordings::{number_of, text_of};

/// The days looked back at before the last week.
const BASELINE_DAYS: usize = 28;
const WEEK: usize = 7;
const DAYS: usize = BASELINE_DAYS + WEEK;
/// Percent from the usual week before it is worth a signal.
const MIN_CHANGE: f64 = 25.0;
/// Events in the 28 days: fewer, and three clicks instead of one is +200%.
const MIN_EVENTS: f64 = 20.0;
/// Customers of one kind read per check, the busiest first.
const MAX_CUSTOMERS: usize = 5000;
/// Customers out of their range that are looked up in `WeldCRM`.
const MAX_LOOKUPS: usize = 300;
/// A project with nothing to watch waits for [`usage::wake`].
const PARKED: i64 = 3650 * DAY;

/// How far the last week is from the usual one, in percent; `None` when it
/// is in the usual range or there is too little to compare with. `days` are
/// the events per day, oldest first.
fn change_of(days: &[f64]) -> Option<i64> {
    let (baseline, week) = days.split_at_checked(BASELINE_DAYS)?;
    if baseline.iter().sum::<f64>() < MIN_EVENTS {
        return None;
    }
    // Before someone's first event there was nothing to be usual.
    let first = baseline.iter().position(|n| *n > 0.0)?;
    let weeks: Vec<f64> = baseline[first..]
        .windows(WEEK)
        .map(|days| days.iter().sum())
        .collect();
    let band = anomaly_band(&weeks, "medium").filter(|band| band.median > 0.0)?;
    let week: f64 = week.iter().sum();
    let percent = (week - band.median) / band.median * 100.0;
    let usual = week <= band.upper && week >= band.lower;
    if usual || percent.abs() < MIN_CHANGE {
        return None;
    }
    // At least -100; upwards a cast saturates.
    #[allow(clippy::cast_possible_truncation)]
    let percent = percent.round() as i64;
    Some(percent)
}

/// What the customers are counted by.
#[derive(Debug, Clone, Copy)]
enum By<'a> {
    Group(&'a str),
    Person,
}

/// One row per customer with their events per day (`d0` the oldest).
fn counts_query(ctx: &PanelQueryContext, by: By<'_>, end: i64) -> Result<PanelSqlQuery, String> {
    let start = end - days_ms(DAYS);
    let range: ResolvedRange = resolve_range(
        &DateRange::Custom {
            from: js::iso_day(start),
            to: js::iso_day(end - DAY),
        },
        "UTC",
        ctx,
    )
    .map_err(|error| error.to_string())?;
    let bounds = TimeBounds {
        from: start,
        to: end,
    };
    let scope = events_scope(ctx, &range, bounds, ScopeOptions::default())
        .map_err(|error| error.to_string())?;
    let (key, only) = match by {
        By::Group(group_type) => {
            let key = group_key_expr(group_type).map_err(|error| error.to_string())?;
            let only = format!("COALESCE({key}, '') <> ''");
            (key, only)
        }
        // Someone who never identified has no profile to match.
        By::Person => (scope.person.clone(), "i.user_id IS NOT NULL".to_owned()),
    };
    let excluded = FEED_EXCLUDED.map(|name| format!("'{name}'")).join(", ");
    let mut columns = vec!["customer".to_owned()];
    let mut selected = vec![format!("{key} AS customer")];
    for day in 0..DAYS {
        let from = query::sql::ts(start + days_ms(day));
        let to = query::sql::ts(start + days_ms(day + 1));
        selected.push(format!(
            "SUM(CASE WHEN e.ts >= {from} AND e.ts < {to} THEN 1 ELSE 0 END) AS d{day}"
        ));
        columns.push(format!("d{day}"));
    }
    Ok(PanelSqlQuery {
        name: "crm_signals.usage".to_owned(),
        sql: format!(
            "SELECT {} FROM {} {} GROUP BY {key} HAVING COUNT(*) >= {MIN_EVENTS} ORDER BY COUNT(*) DESC LIMIT {MAX_CUSTOMERS}",
            selected.join(", "),
            scope.from,
            scope.where_sql(&[only, format!("e.name NOT IN ({excluded})")]),
        ),
        columns,
    })
}

fn days_ms(days: usize) -> i64 {
    i64::try_from(days).unwrap_or(i64::MAX).saturating_mul(DAY)
}

/// The customer of a row and their change, if any.
fn moved_in(row: &Value) -> Option<(String, i64)> {
    let days: Vec<f64> = (0..DAYS)
        .map(|day| number_of(row.get(format!("d{day}"))))
        .collect();
    Some((text_of(row.get("customer")), change_of(&days)?))
}

/// What the check needs of one project.
struct Check<'a> {
    deps: &'a ScheduleDeps,
    ws: &'a WorkspaceHandle,
    state: &'a dyn PanelProjectState,
    project_id: &'a str,
    ctx: PanelQueryContext,
    /// The midnight (UTC) the last week ends at.
    end: i64,
}

impl Check<'_> {
    /// The customers of one kind that moved, and whether that is all of them.
    async fn moved(&self, by: By<'_>) -> Result<(Vec<Moved>, bool), String> {
        let Some(sql) = &self.deps.sql else {
            return Err("Analytics queries are not configured here".to_owned());
        };
        let rows = sql
            .execute(counts_query(&self.ctx, by, self.end)?)
            .await
            .map_err(|error| error.to_string())?
            .rows;
        let mut moved: Vec<(String, i64)> = rows.iter().filter_map(moved_in).collect();
        let all = rows.len() < MAX_CUSTOMERS && moved.len() <= MAX_LOOKUPS;
        moved.sort_by_key(|(_, percent)| std::cmp::Reverse(percent.abs()));
        moved.truncate(MAX_LOOKUPS);

        let mut out = Vec::new();
        for (key, percent) in moved {
            let profile = match by {
                By::Group(group_type) => ProfileId::group(self.project_id, group_type, &key),
                // Less usage says nothing about a person.
                By::Person if percent < 0 => continue,
                By::Person => ProfileId::person(self.project_id, &key),
            };
            let record = record_of(&self.ws.db, &self.ws.workspace_id, self.state, &profile)
                .await
                .map_err(|error| format!("{error:?}"))?;
            if let Some(record) = record {
                let customer = match by {
                    By::Group(_) => Customer::Company(record.id),
                    By::Person => Customer::Person(record.id),
                };
                out.push(Moved { customer, percent });
            }
        }
        Ok((out, all))
    }
}

/// Runs a project's check and says when the next one is. `None` drops the
/// row: the project is gone.
pub(super) async fn run(
    deps: &ScheduleDeps,
    ws: &WorkspaceHandle,
    project_id: &str,
    now: i64,
) -> Result<Option<i64>, String> {
    let live = panel_projects::Entity::find_by_id(project_id.to_owned())
        .select_only()
        .column(panel_projects::Column::Id)
        .filter(panel_projects::Column::DeletedAt.is_null())
        .into_tuple::<String>()
        .one(&orm(&ws.db))
        .await
        .map_err(|error| error.to_string())?;
    if live.is_none() {
        return Ok(None);
    }
    let settings = load_settings(&ws.db)
        .await
        .map_err(|error| format!("{error:?}"))?;
    let up = settings.shows(Kind::UsageUp);
    let group_types = if up || settings.shows(Kind::UsageDown) {
        linkable_group_types(&ws.db, &ws.workspace_id, project_id)
            .await
            .map_err(|error| error.to_string())?
    } else {
        Vec::new()
    };
    let people = up && settings.usage_people;
    if group_types.is_empty() && !people {
        return Ok(Some(now + PARKED));
    }
    match check(deps, ws, project_id, &settings, &group_types, people, now).await {
        Ok(()) => Ok(Some(now + DAY)),
        // Not every ten minutes: each try opens the workspace's database.
        Err(error) => {
            tracing::error!(project = project_id, %error, "[panel-api] usage check failed");
            Ok(Some(now + HOUR))
        }
    }
}

async fn check(
    deps: &ScheduleDeps,
    ws: &WorkspaceHandle,
    project_id: &str,
    settings: &weldsuite_crm_domain::signals::Settings,
    group_types: &[String],
    people: bool,
    now: i64,
) -> Result<(), String> {
    let Some(state) = deps.project_state.as_deref() else {
        return Err("People are not configured here".to_owned());
    };
    let project = ProjectRef {
        workspace_id: &ws.workspace_id,
        project_id,
    };
    let text = |error: weldsuite_ports::PortError| error.to_string();
    let erased_ids = state.erased_ids(project).await.map_err(text)?;
    let has_identified_users = people && state.has_identified_users(project).await.map_err(text)?;
    let bot_ids = crate::bot_marks::load_bot_ids(&ws.db, project_id)
        .await
        .map_err(|error| error.to_string())?;
    let check = Check {
        deps,
        ws,
        state,
        project_id,
        ctx: PanelQueryContext {
            workspace_id: ws.workspace_id.clone(),
            project_id: project_id.to_owned(),
            // The check reads 35 days, which every plan keeps.
            retention_days: f64::from(
                i32::try_from(event_retention_days(None)).unwrap_or(i32::MAX),
            ),
            has_identified_users,
            erased_ids,
            bot_ids,
            now: Some(now),
            ..PanelQueryContext::default()
        },
        end: now.div_euclid(DAY) * DAY,
    };

    let mut found = Found {
        moved: Vec::new(),
        complete: true,
    };
    for group_type in group_types {
        let (moved, all) = check.moved(By::Group(group_type)).await?;
        found.moved.extend(moved);
        found.complete &= all;
    }
    if has_identified_users {
        found.moved.extend(check.moved(By::Person).await?.0);
    }

    let at = OffsetDateTime::from_unix_timestamp(now.div_euclid(1000))
        .map_err(|error| error.to_string())?;
    let changes = usage::record(&ws.db, project_id, settings, found, at)
        .await
        .map_err(|error| format!("{error:?}"))?;
    let context = EventContext::new(ws.clerk_org_id.clone(), "system", EventSource::System);
    for change in changes {
        if change.created {
            mark_due(
                &deps.master,
                DUE_KIND,
                &ws.workspace_id,
                change.row.expires_at,
            )
            .await;
        }
        publish_entity_event(
            &deps.events,
            &context,
            change.event(),
            &change.row.id,
            &change.event_data(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 28 days of `usual`, repeated weekly from a Monday, then `last`.
    fn days(usual: [f64; 7], last: [f64; 7]) -> Vec<f64> {
        let mut days: Vec<f64> = usual.iter().copied().cycle().take(BASELINE_DAYS).collect();
        days.extend(last);
        days
    }

    const OFFICE: [f64; 7] = [20.0, 22.0, 18.0, 21.0, 19.0, 0.0, 0.0];

    #[test]
    fn a_quiet_weekend_is_not_a_change() {
        assert_eq!(change_of(&days(OFFICE, OFFICE)), None);
        // Up 20%: out of a band this narrow, but not worth a signal.
        assert_eq!(change_of(&days(OFFICE, OFFICE.map(|n| n * 1.2))), None);
    }

    #[test]
    fn a_week_well_above_or_below_the_usual_is() {
        assert_eq!(change_of(&days(OFFICE, OFFICE.map(|n| n * 1.5))), Some(50));
        assert_eq!(change_of(&days(OFFICE, OFFICE.map(|n| n * 0.5))), Some(-50));
        assert_eq!(change_of(&days(OFFICE, [0.0; 7])), Some(-100));
    }

    #[test]
    fn a_customer_whose_weeks_always_differ_needs_more() {
        let mut busy = Vec::new();
        for level in [2.0, 9.0, 3.0, 10.0] {
            busy.extend([level; 7]);
        }
        busy.extend([12.0; 7]);
        assert_eq!(change_of(&busy), None);
    }

    #[test]
    fn too_little_to_compare_with_says_nothing() {
        // One event a week becomes ten.
        let few = [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
        assert_eq!(change_of(&days(few, few.map(|n| n * 10.0))), None);
        // New ten days ago.
        let mut new = vec![0.0; 25];
        new.extend([10.0; 3]);
        new.extend([40.0; 7]);
        assert_eq!(change_of(&new), None);
        assert_eq!(change_of(&[]), None);
    }

    #[test]
    fn the_query_counts_whole_days_per_customer() {
        let end = js::parse_iso("2026-12-27T00:00:00.000Z").expect("iso");
        let ctx = PanelQueryContext {
            workspace_id: "ws_a".to_owned(),
            project_id: "pnp_a".to_owned(),
            retention_days: 366.0,
            has_identified_users: true,
            erased_ids: vec!["gone".to_owned()],
            now: Some(end + HOUR),
            ..PanelQueryContext::default()
        };
        let query = counts_query(&ctx, By::Group("company"), end).expect("query");
        assert_eq!(query.columns.len(), DAYS + 1);
        assert!(query.sql.contains("workspace_id = 'ws_a'"), "{}", query.sql);
        assert!(query.sql.contains("NOT IN ('gone')"), "{}", query.sql);
        assert!(
            query
                .sql
                .contains("e.ts >= TIMESTAMP '2026-11-22 00:00:00'")
        );
        assert!(query.sql.contains("e.ts < TIMESTAMP '2026-12-27 00:00:00'"));
        let people = counts_query(&ctx, By::Person, end).expect("query").sql;
        assert!(people.contains("i.user_id IS NOT NULL"), "{people}");
        assert!(counts_query(&ctx, By::Group("no'pe"), end).is_err());
    }
}
