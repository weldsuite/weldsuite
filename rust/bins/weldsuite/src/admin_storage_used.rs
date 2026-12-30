//! `weldsuite admin storage used`: what each workspace keeps against its
//! plan's storage limit, counted as an upload counts it
//! (`weldsuite_core_domain::storage_quota`). A storage limit has no
//! counting-only mode, so `--gb-per-seat` shows who a limit would stop before
//! it is on the plan (`scripts/pricing/README.md`).
//!
//! Reads only. It opens each workspace's database, one at a time; staff run
//! it by hand and no cron calls it (AGENTS.md, "Never wake tenant databases
//! on a timer").

use std::collections::BTreeMap;
use std::fmt::Write as _;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_core_domain::storage_quota::{StoredBytes, planned_storage_limit, stored_bytes};
use weldsuite_db::{Workspaces, orm};
use weldsuite_schema::master::plans;
use weldsuite_staff_domain::{StaffError, StaffResult};

use crate::admin_storage::targets;

/// `storage used`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct UsedCommand {
    /// One workspace; every one without it.
    workspace: Option<String>,
    /// GB per seat by plan slug, in place of what the plan states.
    planned: BTreeMap<String, i64>,
}

impl UsedCommand {
    pub(crate) fn parse(
        workspace: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let planned = take("--gb-per-seat")
            .iter()
            .flat_map(|list| list.split(','))
            .map(|pair| {
                pair.split_once('=')
                    .and_then(|(plan, gb)| Some((plan.trim(), gb.trim().parse::<i64>().ok()?)))
                    .filter(|(plan, gb)| !plan.is_empty() && *gb >= 0)
                    .map(|(plan, gb)| (plan.to_owned(), gb))
                    .ok_or_else(|| format!("--gb-per-seat takes <plan>=<gb>, not {pair}"))
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            workspace: workspace.map(str::to_owned),
            planned,
        })
    }

    /// Refuses a planned limit for a plan that doesn't exist: a typo would
    /// otherwise read as nobody being over.
    async fn check_plans(&self, master: &PgPool) -> StaffResult<()> {
        let known: Vec<String> = plans::Entity::find()
            .select_only()
            .column(plans::Column::Slug)
            .filter(plans::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm(master))
            .await?;
        match self.planned.keys().find(|slug| !known.contains(slug)) {
            Some(slug) => Err(StaffError::Refused(format!("There is no plan {slug}."))),
            None => Ok(()),
        }
    }

    pub(crate) async fn execute(&self, master: &PgPool, json: bool) -> StaffResult<String> {
        self.check_plans(master).await?;
        let config = crate::config::Config::from_env()
            .map_err(|error| StaffError::Refused(format!("The server's settings: {error}")))?;
        let tenants = Workspaces::new(master.clone(), config.keyring, config.workspaces);
        let mut lines = Vec::new();
        let mut failures = Vec::new();
        for id in targets(master, self.workspace.as_deref()).await? {
            match count(master, &tenants, &id, &self.planned).await {
                Ok(line) => lines.push(line),
                Err(error) => failures.push((id.clone(), error)),
            }
            // One database at a time.
            tenants.forget(&[&id]);
        }
        Ok(report(lines, &failures, json))
    }
}

/// One workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Line {
    id: String,
    plan: Option<String>,
    stored: StoredBytes,
    /// In bytes; `None` is no limit.
    limit: Option<i64>,
}

impl Line {
    fn over(&self) -> bool {
        self.limit.is_some_and(|limit| self.stored.total() > limit)
    }
}

/// `1.5 GB`, as the limits count (1 GB is 1024 MB).
fn shown(bytes: i64) -> String {
    let tenths = bytes.saturating_mul(10) / (1024 * 1024 * 1024);
    format!("{}.{} GB", tenths / 10, tenths % 10)
}

/// Most used first.
fn report(mut lines: Vec<Line>, failures: &[(String, String)], json: bool) -> String {
    lines.sort_by(|a, b| {
        b.stored
            .total()
            .cmp(&a.stored.total())
            .then_with(|| a.id.cmp(&b.id))
    });
    let over = lines.iter().filter(|line| line.over()).count();
    if json {
        return crate::admin::pretty(&json!({
            "over": over,
            "workspaces": lines
                .iter()
                .map(|line| json!({
                    "id": line.id,
                    "plan": line.plan,
                    "fileBytes": line.stored.files,
                    "mailBytes": line.stored.mail,
                    "limitBytes": line.limit,
                    "over": line.over(),
                }))
                .collect::<Vec<Value>>(),
            "failed": failures
                .iter()
                .map(|(id, error)| json!({ "id": id, "error": error }))
                .collect::<Vec<Value>>(),
        }));
    }
    let mut out = String::new();
    for line in &lines {
        let _ = writeln!(
            out,
            "{} ({}): {} of {}{}",
            line.id,
            line.plan.as_deref().unwrap_or("no plan"),
            shown(line.stored.total()),
            line.limit.map_or_else(|| "no limit".to_owned(), shown),
            if line.over() { "  OVER" } else { "" },
        );
    }
    for (id, error) in failures {
        let _ = writeln!(out, "{id}: not counted: {error}");
    }
    let _ = writeln!(
        out,
        "{over} of {} workspaces over their limit, {} not counted.",
        lines.len(),
        failures.len(),
    );
    out
}

async fn count(
    master: &PgPool,
    tenants: &Workspaces,
    id: &str,
    planned: &BTreeMap<String, i64>,
) -> Result<Line, String> {
    let (plan, limit) = planned_storage_limit(master, id, planned)
        .await
        .map_err(|error| error.to_string())?;
    let tenant = tenants
        .tenant(id)
        .await
        .map_err(|error| error.to_string())?;
    let mut conn = tenant
        .db
        .acquire()
        .await
        .map_err(|error| error.to_string())?;
    let stored = stored_bytes(&mut conn)
        .await
        .map_err(|error| error.to_string())?;
    Ok(Line {
        id: id.to_owned(),
        plan,
        stored,
        limit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const GB: i64 = 1024 * 1024 * 1024;

    fn line(id: &str, gb: i64, limit: Option<i64>) -> Line {
        Line {
            id: id.to_owned(),
            plan: Some("starter".to_owned()),
            stored: StoredBytes {
                files: gb * GB,
                mail: GB / 2,
            },
            limit: limit.map(|limit| limit * GB),
        }
    }

    #[test]
    fn a_planned_limit_is_read_per_plan() {
        let parse = |list: &str| UsedCommand::parse(None, &mut |_| Some(list.to_owned()));
        let command = parse("starter=250, business-plus=1024").expect("planned");
        assert_eq!(command.planned["starter"], 250);
        assert_eq!(command.planned["business-plus"], 1024);
        for wrong in ["starter", "=5", "starter=much", "starter=-1", ""] {
            assert!(parse(wrong).is_err(), "{wrong}");
        }
        assert_eq!(
            UsedCommand::parse(None, &mut |_| None),
            Ok(UsedCommand::default())
        );
    }

    #[test]
    fn most_used_first_and_marked_over() {
        let lines = vec![
            line("ws_a", 250, None),
            line("ws_b", 250, Some(250)),
            line("ws_c", 900, Some(1000)),
        ];
        let failures = [("ws_d".to_owned(), "no database".to_owned())];
        assert_eq!(
            report(lines.clone(), &failures, false)
                .lines()
                .collect::<Vec<_>>(),
            [
                "ws_c (starter): 900.5 GB of 1000.0 GB",
                "ws_a (starter): 250.5 GB of no limit",
                "ws_b (starter): 250.5 GB of 250.0 GB  OVER",
                "ws_d: not counted: no database",
                "1 of 3 workspaces over their limit, 1 not counted.",
            ]
        );
        let json: Value = serde_json::from_str(&report(lines, &failures, true)).expect("json");
        assert_eq!(json["over"], json!(1));
        assert_eq!(json["workspaces"][1]["limitBytes"], Value::Null);
    }

    #[tokio::test]
    async fn a_plan_that_does_not_exist_is_refused() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&url, 1).expect("master pool");
        let command = UsedCommand::parse(None, &mut |_| Some("no-such-plan=1".to_owned()));
        let refused = command.expect("parsed").execute(&master, false).await;
        let message = refused.expect_err("refused").to_string();
        assert!(message.contains("no-such-plan"), "{message}");
    }
}
