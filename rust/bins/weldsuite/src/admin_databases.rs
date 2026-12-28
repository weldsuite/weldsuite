//! `weldsuite admin storage databases`: how large each workspace's database
//! is, against the fair use of [`FAIR_USE_BYTES_PER_SEAT`]. A report for
//! staff: nothing is refused or charged by it.
//!
//! The sizes come from one statement on the master's connection (the server
//! lists its databases), so no workspace's database is opened (AGENTS.md,
//! "Never wake tenant databases on a timer"). A database on another server
//! is reported as not measured.

use std::collections::HashMap;
use std::fmt::Write as _;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_db::{Keyring, orm, resolve_database_url};
use weldsuite_schema::master::workspaces;
use weldsuite_staff_domain::{StaffError, StaffResult};

use crate::admin_storage::size;

/// What a seat may store in the database before staff look at it.
const FAIR_USE_BYTES_PER_SEAT: i64 = 1_000_000_000;

/// One workspace's database.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Line {
    id: String,
    name: String,
    /// The seats bought, at least one.
    seats: i64,
    bytes: i64,
}

impl Line {
    fn fair_use(&self) -> i64 {
        self.seats.saturating_mul(FAIR_USE_BYTES_PER_SEAT)
    }

    fn above(&self) -> bool {
        self.bytes > self.fair_use()
    }
}

/// The databases of the master's server and their sizes. One this role may
/// not connect to has no size to read.
#[allow(
    clippy::disallowed_methods,
    reason = "pg_database_size: figures of the server, not a table"
)]
async fn sizes(master: &PgPool) -> Result<HashMap<String, i64>, sqlx::Error> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "select datname::text, pg_database_size(oid) from pg_database \
         where not datistemplate and has_database_privilege(oid, 'CONNECT')",
    )
    .fetch_all(master)
    .await?;
    Ok(rows.into_iter().collect())
}

/// The database a workspace's stored connection string names.
fn database_of(stored: &str, workspace_id: &str, keyring: &Keyring) -> Option<String> {
    let url = resolve_database_url(stored, workspace_id, keyring)
        .inspect_err(|error| {
            tracing::warn!(%error, workspace_id, "[admin] connection string not read");
        })
        .ok()?;
    let name = url::Url::parse(&url)
        .ok()?
        .path()
        .trim_start_matches('/')
        .to_owned();
    (!name.is_empty()).then_some(name)
}

/// Largest first, then the workspaces without a measured database.
fn report(mut lines: Vec<Line>, unmeasured: &[String], json: bool) -> String {
    lines.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.id.cmp(&b.id)));
    let total: i64 = lines.iter().map(|line| line.bytes).sum();
    if json {
        return crate::admin::pretty(&json!({
            "bytes": total,
            "workspaces": lines
                .iter()
                .map(|line| json!({
                    "id": line.id,
                    "name": line.name,
                    "seats": line.seats,
                    "bytes": line.bytes,
                    "fairUseBytes": line.fair_use(),
                    "above": line.above(),
                }))
                .collect::<Vec<Value>>(),
            "notMeasured": unmeasured,
        }));
    }
    let shown = |bytes: i64| size(u64::try_from(bytes).unwrap_or(0));
    let mut out = String::new();
    for line in &lines {
        let _ = writeln!(
            out,
            "{} ({}): {} of {} fair use, {} seats{}",
            line.name,
            line.id,
            shown(line.bytes),
            shown(line.fair_use()),
            line.seats,
            if line.above() { "  ABOVE" } else { "" },
        );
    }
    for id in unmeasured {
        let _ = writeln!(out, "{id}: not measured (not on the master's server)");
    }
    let _ = writeln!(
        out,
        "{} in {} databases, {} above fair use.",
        shown(total),
        lines.len(),
        lines.iter().filter(|line| line.above()).count(),
    );
    out
}

/// Reports on every live workspace with a database.
pub(crate) async fn execute(master: &PgPool, json: bool) -> StaffResult<String> {
    let config = crate::config::Config::from_env()
        .map_err(|error| StaffError::Refused(format!("The server's settings: {error}")))?;
    measure(master, &config.keyring, json).await
}

async fn measure(master: &PgPool, keyring: &Keyring, json: bool) -> StaffResult<String> {
    let sizes = sizes(master)
        .await
        .map_err(|error| StaffError::Refused(format!("Reading the sizes: {error}")))?;
    let rows: Vec<(String, String, Option<i32>, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::Name,
            workspaces::Column::PurchasedSeats,
            workspaces::Column::DatabaseUrl,
        ])
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::DatabaseUrl.is_not_null())
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut lines = Vec::new();
    let mut unmeasured = Vec::new();
    for (id, name, seats, stored) in rows {
        let bytes = database_of(&stored.unwrap_or_default(), &id, keyring)
            .and_then(|database| sizes.get(&database).copied());
        match bytes {
            Some(bytes) => lines.push(Line {
                id,
                name,
                seats: i64::from(seats.unwrap_or(1).max(1)),
                bytes,
            }),
            None => unmeasured.push(id),
        }
    }
    unmeasured.sort();
    Ok(report(lines, &unmeasured, json))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, seats: i64, bytes: i64) -> Line {
        Line {
            id: id.to_owned(),
            name: id.to_uppercase(),
            seats,
            bytes,
        }
    }

    #[test]
    fn largest_first_and_marked_above_fair_use() {
        let lines = vec![
            line("ws_a", 3, 1_500_000_000),
            line("ws_b", 1, 1_600_000_000),
        ];
        let text = report(lines.clone(), &["ws_c".to_owned()], false);
        assert_eq!(
            text.lines().collect::<Vec<_>>(),
            [
                "WS_B (ws_b): 1.6 GB of 1.0 GB fair use, 1 seats  ABOVE",
                "WS_A (ws_a): 1.5 GB of 3.0 GB fair use, 3 seats",
                "ws_c: not measured (not on the master's server)",
                "3.1 GB in 2 databases, 1 above fair use.",
            ]
        );
        let json: Value = serde_json::from_str(&report(lines, &[], true)).expect("json");
        assert_eq!(json["workspaces"][0]["above"], json!(true));
        assert_eq!(
            json["workspaces"][1]["fairUseBytes"],
            json!(3_000_000_000_i64)
        );
    }

    #[test]
    fn a_connection_string_names_its_database() {
        let name = |url: &str| database_of(url, "ws_1", &Keyring::default());
        assert_eq!(
            name("postgres://u:p@db:5432/ws_one?sslmode=require").as_deref(),
            Some("ws_one")
        );
        assert_eq!(name("postgres://u:p@db:5432/"), None);
        assert_eq!(name("not sealed"), None);
    }

    #[tokio::test]
    async fn the_server_answers_its_sizes() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&url, 1).expect("master pool");
        let database = database_of(&url, "ws_1", &Keyring::default()).expect("a name");
        let sizes = sizes(&master).await.expect("sizes");
        assert!(sizes[&database] > 0);
        measure(&master, &Keyring::default(), true)
            .await
            .expect("report");
    }
}
