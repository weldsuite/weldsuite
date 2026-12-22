//! The order import, then what the shop has for bol ([`super::push`]).
//!
//! bol has no "changed since": it lists the orders still open, those changed
//! in the last hour, and those last changed on a given day. A run reads the
//! open ones and whatever covers the time since the last run, and fetches
//! only the orders whose listing differs from the one it saw before. The
//! watermark is when the last clean run started, so a quiet month does not
//! make the next run look back a month.
//!
//! A scheduled run that finds nothing new leaves no sync run behind: bol is
//! asked every fifteen minutes, and that would bury the runs that matter.

use std::collections::HashMap;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use time::{Duration, OffsetDateTime};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::tenant::integration_entity_mappings as mappings;

use super::client::{Bol, Listed, ORDERS_PER_PAGE};
use super::{mapping_types, orders, push};
use crate::clients::{ConnectorError, Kind};
use crate::ingest::{IngestArgs, IngestResult, ingest_records};
use crate::sync::{
    RunEnd, SyncArgs, SyncError, Trigger, finish_sync_run, mark_connection_error,
    settle_connection, start_sync_run,
};

/// Pages read of one list: 2,500 orders.
const MAX_PAGES: u32 = 50;
/// How far back a run looks after a long pause. bol keeps three months.
const MAX_DAYS: i64 = 31;
/// Orders fetched per ingest call, so a failure late in a long first run
/// keeps what came before it.
const BATCH: usize = 25;

/// The lists that cover the time since `since` (none on a first run: only
/// what is open then).
fn windows(since: Option<OffsetDateTime>, now: OffsetDateTime) -> Vec<Listed> {
    let mut out = vec![Listed::Open];
    let Some(since) = since else {
        return out;
    };
    if now - since < Duration::minutes(55) {
        out.push(Listed::LastHour);
        return out;
    }
    // bol's days are Dutch ones, up to two hours ahead of UTC.
    let last = (now + Duration::hours(2)).date();
    let mut day = since.date().max((now - Duration::days(MAX_DAYS)).date());
    while day <= last {
        out.push(Listed::Day(day.to_string()));
        let Some(next) = day.next_day() else {
            break;
        };
        day = next;
    }
    out
}

/// Every order the lists name, each once, in its latest reading.
async fn listed(
    args: &SyncArgs<'_>,
    bol: &Bol,
    windows: &[Listed],
) -> Result<Vec<(String, Value)>, ConnectorError> {
    let mut out: Vec<(String, Value)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for window in windows {
        for page in 1..=MAX_PAGES {
            let orders = bol.orders(args.env.http.as_ref(), window, page).await?;
            let read = orders.len();
            for order in orders {
                let Some(id) = order["orderId"].as_str().map(str::to_owned) else {
                    continue;
                };
                // The open list names only an order's open items, the others
                // all of them: the reading with everything counts.
                if let Some(&known) = at.get(&id) {
                    if *window != Listed::Open {
                        out[known].1 = order;
                    }
                } else {
                    at.insert(id.clone(), out.len());
                    out.push((id, order));
                }
            }
            if read < ORDERS_PER_PAGE {
                break;
            }
            if page == MAX_PAGES {
                tracing::warn!("[connectors/bol] more orders than one run reads");
            }
        }
    }
    Ok(out)
}

/// The checksums of the orders that are already here.
async fn known(
    db: &PgPool,
    connection_id: &str,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, DbErr> {
    let mut out = HashMap::new();
    for chunk in ids.chunks(500) {
        let rows: Vec<(String, Option<String>)> = mappings::Entity::find()
            .select_only()
            .columns([
                mappings::Column::ExternalEntityId,
                mappings::Column::SyncChecksum,
            ])
            .filter(mappings::Column::ConnectionId.eq(connection_id))
            .filter(mappings::Column::ExternalEntityType.eq(mapping_types::ORDER))
            .filter(mappings::Column::ExternalEntityId.is_in(chunk.iter().map(String::as_str)))
            .into_tuple()
            .all(&orm(db))
            .await?;
        out.extend(
            rows.into_iter()
                .filter_map(|(id, sum)| sum.map(|sum| (id, sum))),
        );
    }
    Ok(out)
}

/// A full sync reads every listed order again: forget what was seen of them.
async fn forget(db: &PgPool, connection_id: &str, ids: Vec<String>) -> Result<(), DbErr> {
    for chunk in ids.chunks(500) {
        mappings::Entity::update_many()
            .col_expr(
                mappings::Column::SyncChecksum,
                Expr::value(Option::<String>::None),
            )
            .filter(mappings::Column::ConnectionId.eq(connection_id))
            .filter(mappings::Column::ExternalEntityType.eq(mapping_types::ORDER))
            .filter(mappings::Column::ExternalEntityId.is_in(chunk.iter().map(String::as_str)))
            .exec(&orm(db))
            .await?;
    }
    Ok(())
}

async fn ingest(
    args: &SyncArgs<'_>,
    sync: &Value,
    account: &str,
    records: Vec<Value>,
    applied: &mut IngestResult,
) -> Result<(), DbErr> {
    let text = |key: &str| args.connection[key].as_str();
    let ingested = ingest_records(&IngestArgs {
        db: args.db,
        http: args.env.http.as_ref(),
        events: &args.env.events,
        connection_id: text("id").unwrap_or_default(),
        provider: super::PROVIDER,
        display_name: text("display_name"),
        store_url: Some(account),
        sync,
        records,
        owner_id: args.owner_id,
        workspace_id: args.workspace_id,
        entity_id: None,
        force_deleted: false,
        moneybird_files: None,
        skip_financial_account_ids: &[],
    })
    .await?;
    applied.add(&ingested);
    let room = 5usize.saturating_sub(applied.error_samples.len());
    applied
        .error_samples
        .extend(ingested.error_samples.into_iter().take(room));
    Ok(())
}

/// Fetch and import the changed orders.
async fn import(
    args: &SyncArgs<'_>,
    sync: &Value,
    bol: &Bol,
    changed: &[(String, String)],
    applied: &mut IngestResult,
) -> Result<(), SyncError> {
    for batch in changed.chunks(BATCH) {
        let mut records = Vec::with_capacity(batch.len());
        let mut stopped = None;
        for (id, checksum) in batch {
            match bol.order(args.env.http.as_ref(), id).await {
                Ok(order) => records.push(orders::record(&order, checksum)),
                // Gone between the list and here; nothing to import.
                Err(error) if error.status == 404 => applied.skipped += 1,
                Err(error) => {
                    stopped = Some(error);
                    break;
                }
            }
        }
        if !records.is_empty() {
            ingest(args, sync, &bol.account(), records, applied).await?;
        }
        if let Some(error) = stopped {
            return Err(error.into());
        }
    }
    Ok(())
}

/// One order run. `Ok(false)`: nothing was new and no run was recorded.
async fn run_orders(args: &SyncArgs<'_>, sync: &Value, bol: &Bol) -> Result<(), SyncError> {
    let connection_id = args.connection["id"].as_str().unwrap_or_default();
    let model = sync["model"].as_str().unwrap_or_default();
    let started = OffsetDateTime::now_utc();
    let since = args.connection["sync_watermarks"][model]
        .as_str()
        .and_then(orders::utc)
        .filter(|_| !args.full);
    let windows = if args.full {
        // Everything of the last month, open or not.
        windows(Some(started - Duration::days(MAX_DAYS)), started)
    } else {
        windows(since, started)
    };
    let found = async {
        let listed = listed(args, bol, &windows).await?;
        let ids: Vec<String> = listed.iter().map(|(id, _)| id.clone()).collect();
        if args.full {
            forget(args.db, connection_id, ids.clone()).await?;
        }
        let known = known(args.db, connection_id, ids).await?;
        Ok::<Vec<(String, String)>, SyncError>(
            listed
                .into_iter()
                .map(|(id, order)| {
                    let checksum = orders::listed_checksum(&order);
                    (id, checksum)
                })
                .filter(|(id, checksum)| known.get(id) != Some(checksum))
                .collect(),
        )
    }
    .await;
    let mut applied = IngestResult::default();
    // The run starts where this one did, a little earlier for bol's clock.
    let mark = vec![(
        model.to_owned(),
        Some(iso_timestamp(started - Duration::minutes(2))),
    )];
    if args.trigger == Trigger::Schedule && found.as_ref().is_ok_and(Vec::is_empty) {
        settle_connection(
            &orm(args.db),
            connection_id,
            &RunEnd {
                status: "success",
                applied: &applied,
                error: None,
                watermarks: mark,
            },
            None,
            utc_now(),
        )
        .await?;
        return Ok(());
    }
    let run_id = start_sync_run(
        args.db,
        connection_id,
        sync["syncName"].as_str().unwrap_or_default(),
        model,
        args.trigger.as_str(),
        if args.full {
            "FULL"
        } else if since.is_none() {
            "INITIAL"
        } else {
            "INCREMENTAL"
        },
    )
    .await?;
    let result = match found {
        Ok(changed) => import(args, sync, bol, &changed, &mut applied).await,
        Err(error) => Err(error),
    };
    let failed = applied.failed;
    let end = match &result {
        Ok(()) => RunEnd {
            status: if failed > 0 { "partial" } else { "success" },
            applied: &applied,
            error: (failed > 0).then(|| format!("{failed} record(s) failed to import")),
            // An order that failed is read again: its mapping has no checksum
            // yet, but only a list that still covers it names it.
            watermarks: if failed > 0 { Vec::new() } else { mark },
        },
        Err(error) => {
            let message = error.to_string();
            if matches!(error, SyncError::Connector(e) if e.kind == Kind::Auth) {
                mark_connection_error(args.db, connection_id, "auth_error", &message).await?;
            }
            RunEnd {
                status: "error",
                applied: &applied,
                error: Some(message),
                watermarks: Vec::new(),
            }
        }
    };
    finish_sync_run(args.db, &run_id, connection_id, &end).await?;
    result
}

/// The syncs of a bol connection: the orders, then what bol should know.
///
/// # Errors
/// bol no longer accepts the credentials, or the database failed. Anything
/// else is in the sync run, as for the other connectors.
pub async fn run(args: &SyncArgs<'_>, syncs: &[Value], bol: &Bol) -> Result<(), SyncError> {
    for sync in syncs {
        match run_orders(args, sync, bol).await {
            Ok(()) => {}
            Err(SyncError::Connector(error)) if error.kind != Kind::Auth => {
                // bol is down or busy: sending will not go better.
                return Ok(());
            }
            Err(error) => return Err(error),
        }
    }
    let pushed = push::push(
        args.db,
        args.env,
        args.connection,
        bol,
        &push::Pass {
            trigger: args.trigger.as_str(),
            workspace_id: args.workspace_id,
            user_id: args.owner_id,
            // Someone pressed Sync now: try again what bol refused.
            retry_refused: args.trigger == Trigger::Manual,
        },
    )
    .await;
    match pushed {
        Ok(_) => Ok(()),
        Err(SyncError::Connector(error)) if error.kind != Kind::Auth => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn a_first_run_reads_only_what_is_open() {
        let now = datetime!(2026-12-22 22:30 UTC);
        assert_eq!(windows(None, now), [Listed::Open]);
    }

    #[test]
    fn the_last_hour_covers_a_regular_run() {
        let now = datetime!(2026-12-22 22:30 UTC);
        assert_eq!(
            windows(Some(now - Duration::minutes(17)), now),
            [Listed::Open, Listed::LastHour]
        );
    }

    #[test]
    fn a_longer_pause_is_read_by_day() {
        // Half past ten in the evening in UTC is tomorrow in Dutch time.
        let now = datetime!(2026-12-22 22:30 UTC);
        assert_eq!(
            windows(Some(datetime!(2026-12-21 23:00 UTC)), now),
            [
                Listed::Open,
                Listed::Day("2026-12-21".to_owned()),
                Listed::Day("2026-12-22".to_owned()),
                Listed::Day("2026-12-23".to_owned()),
            ]
        );
        // A connection paused for a year looks back a month.
        assert_eq!(
            windows(Some(datetime!(2025-12-22 10:00 UTC)), now).len(),
            1 + 33
        );
    }
}
