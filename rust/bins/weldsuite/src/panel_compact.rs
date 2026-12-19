//! `weldsuite cron panel-compact` (every 15 minutes): the lakehouse's
//! daytime table upkeep on the Kubernetes editions, WeldPanel's tables (ADR
//! EVT-019) and the app analytics history (ADR EVT-023), so reports don't
//! wait for the night to read few files. The writers commit each table
//! every few minutes, one small file per partition it has rows for and one
//! manifest per commit; by evening a day's partition is a few hundred files
//! and a scan reads a few hundred manifests. In order, each step on its own
//! (one that fails is reported and the next runs):
//!
//! 1. **Compaction** of the partitions of today and yesterday (UTC) of
//!    the tables partitioned by day (`events_v1`, `replay_chunks_v1`,
//!    `entity_events_v1`), and of every workspace's partition
//!    of the other tables, that have [`CompactSettings::min_small_files`]
//!    small files or more, in commits of at most
//!    `weldsuite_lakehouse::COMPACT_BATCH_BYTES` of them.
//! 2. **Manifest merging** where a table's snapshot has gathered enough
//!    small manifests (`weldsuite_lakehouse::MIN_MANIFESTS_TO_MERGE`).
//! 3. **Snapshot expiry**: snapshots older than an hour, keeping the newest
//!    ten and any that was current in the last ten minutes (a query may
//!    still read it), and the files only they used.
//!
//! Erasure, retention, the full compaction and the orphan sweep stay in the
//! nightly `panel-maintenance` (`crate::panel_maintenance`), whose window
//! (02:30 to 05:00 UTC) this job leaves alone. Two runs of this job never
//! overlap (`concurrencyPolicy: Forbid` in the chart); a commit that races
//! another (the writer's appends) starts over on the new state.

use std::collections::BTreeMap;
use std::time::Duration;

use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_lakehouse::{LakeTable, Lakehouse};

/// The daytime upkeep's knobs.
#[derive(Debug, Clone)]
pub(crate) struct CompactSettings {
    /// A partition is compacted from this many small files on.
    pub(crate) min_small_files: usize,
    /// Snapshots older than this are expired…
    pub(crate) snapshot_age: Duration,
    /// …keeping at least this many…
    pub(crate) retain_snapshots: usize,
    /// …and every snapshot that was current this recently.
    pub(crate) superseded_grace: Duration,
}

impl Default for CompactSettings {
    fn default() -> Self {
        Self {
            min_small_files: 4,
            snapshot_age: Duration::from_hours(1),
            retain_snapshots: 10,
            superseded_grace: Duration::from_mins(10),
        }
    }
}

/// The nightly upkeep's window (UTC): it starts at 02:45 and may take two
/// hours.
const NIGHTLY_WINDOW: (u8, u8) = (2, 5);

/// Whether `now` falls in the nightly run's window, from 02:30 to 05:00 UTC.
pub(crate) fn in_nightly_window(now: OffsetDateTime) -> bool {
    let (from, to) = NIGHTLY_WINDOW;
    let hour = now.hour();
    (hour == from && now.minute() >= 30) || (hour > from && hour < to)
}

/// Days since 1970 (UTC), as the tables' `day(ts)` partitions count them.
fn day_of(now: OffsetDateTime) -> i32 {
    i32::try_from(now.unix_timestamp().div_euclid(86_400)).unwrap_or(i32::MAX)
}

fn millis(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

/// One run; the report the job prints.
pub(crate) async fn run(
    lake: &Lakehouse,
    now: OffsetDateTime,
    settings: &CompactSettings,
) -> Value {
    if in_nightly_window(now) {
        return json!({ "skipped": "the nightly upkeep's window (02:30 to 05:00 UTC)" });
    }
    let mut errors: Vec<String> = Vec::new();

    // 1. Compaction.
    let today = day_of(now);
    let recent = |_: &str, day: Option<i32>| day.is_none_or(|day| day == today || day == today - 1);
    let mut compacted = BTreeMap::new();
    for table in LakeTable::ALL {
        match lake
            .compact_small_files(table, recent, settings.min_small_files)
            .await
        {
            Ok(outcome) => {
                if outcome.commits > 0 {
                    compacted.insert(
                        table.name(),
                        json!({
                            "partitions": outcome.partitions,
                            "removedFiles": outcome.removed_files,
                            "addedFiles": outcome.added_files,
                            "commits": outcome.commits,
                        }),
                    );
                }
                errors.extend(outcome.errors);
            }
            Err(error) => errors.push(format!("compacting {}: {error}", table.name())),
        }
    }

    // 2. Manifest merging.
    let mut merged = Vec::new();
    for table in LakeTable::ALL {
        match lake.merge_manifests(table).await {
            Ok(Some(_)) => merged.push(table.name()),
            Ok(None) => {}
            Err(error) => errors.push(format!(
                "merging the manifests of {}: {error}",
                table.name()
            )),
        }
    }

    // 3. Snapshot expiry.
    let older_than_ms = millis(now - settings.snapshot_age);
    let superseded_before_ms = millis(now - settings.superseded_grace);
    let mut expired_snapshots = 0_usize;
    let mut deleted_files = 0_usize;
    for table in LakeTable::ALL {
        match lake
            .expire_settled_snapshots(
                table,
                older_than_ms,
                superseded_before_ms,
                settings.retain_snapshots,
            )
            .await
        {
            Ok(outcome) => {
                expired_snapshots += outcome.expired_snapshots;
                deleted_files += outcome.deleted_files.len();
            }
            Err(error) => errors.push(format!("expiring {}: {error}", table.name())),
        }
    }

    json!({
        "compacted": compacted,
        "mergedManifests": merged,
        "expiredSnapshots": expired_snapshots,
        "deletedFiles": deleted_files,
        "errors": errors,
    })
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use weldsuite_lakehouse::{MIN_MANIFESTS_TO_MERGE, PanelTable};

    use super::*;
    use crate::panel_test_support::{ScratchPanel, event};

    #[test]
    fn leaves_the_nightly_window_alone() {
        assert!(!in_nightly_window(datetime!(2026-12-15 02:29 UTC)));
        assert!(in_nightly_window(datetime!(2026-12-15 02:30 UTC)));
        assert!(in_nightly_window(datetime!(2026-12-15 04:59 UTC)));
        assert!(!in_nightly_window(datetime!(2026-12-15 05:00 UTC)));
        assert!(!in_nightly_window(datetime!(2026-12-15 14:00 UTC)));
    }

    #[test]
    fn counts_days_as_the_partitions_do() {
        assert_eq!(day_of(datetime!(1970-01-02 00:00 UTC)), 1);
        // The lakehouse tests' `NOV_1`.
        assert_eq!(day_of(datetime!(2026-11-01 00:00 UTC)), 20_758);
        assert_eq!(day_of(datetime!(2026-12-15 23:59 UTC)), 20_802);
    }

    /// A day of appends, one small file and one manifest each, comes out of
    /// a run as one file per partition and a handful of manifests, with
    /// every row still there; yesterday's partitions count, older ones
    /// wait for the night.
    #[tokio::test]
    async fn compacts_today_merges_manifests_and_keeps_the_rows() {
        let Some(scratch) = ScratchPanel::new().await else {
            return;
        };
        let lake = &scratch.lake;
        let appends = MIN_MANIFESTS_TO_MERGE + 4;
        for n in 0..appends {
            let rows = [
                event(
                    "ws_1",
                    "pnp_1",
                    &format!("t-{n}"),
                    "a-1",
                    "s-1",
                    "2026-12-15T10:00:00.000Z",
                ),
                event(
                    "ws_1",
                    "pnp_1",
                    &format!("y-{n}"),
                    "a-1",
                    "s-1",
                    "2026-12-14T10:00:00.000Z",
                ),
                event(
                    "ws_1",
                    "pnp_1",
                    &format!("o-{n}"),
                    "a-1",
                    "s-1",
                    "2026-12-01T10:00:00.000Z",
                ),
            ];
            lake.append_rows(PanelTable::Events, &rows, None)
                .await
                .expect("an append");
        }
        let before = lake
            .live_data_files(PanelTable::Events)
            .await
            .expect("files")
            .len();
        assert_eq!(before, appends * 3);

        let report = run(
            lake,
            datetime!(2026-12-15 14:00 UTC),
            &CompactSettings::default(),
        )
        .await;
        assert_eq!(report["errors"], json!([]), "{report}");
        assert_eq!(
            report["compacted"]["events_v1"]["partitions"], 2,
            "{report}"
        );
        assert_eq!(
            report["compacted"]["events_v1"]["removedFiles"],
            appends * 2,
            "{report}"
        );

        let files = lake
            .live_data_files(PanelTable::Events)
            .await
            .expect("files");
        // Today and yesterday: one file each; the 1st of December untouched.
        assert_eq!(files.len(), 2 + appends, "{report}");
        let table = lake.load(PanelTable::Events).await.expect("the table");
        let snapshot = table.metadata().current_snapshot().expect("a snapshot");
        let manifests = table
            .manifest_list_reader(snapshot)
            .load()
            .await
            .expect("the manifest list");
        assert!(
            manifests.entries().len() < MIN_MANIFESTS_TO_MERGE,
            "{} manifests after the run: {report}",
            manifests.entries().len()
        );
        assert_eq!(scratch.rows(PanelTable::Events).await, appends as u64 * 3);
        scratch.finish().await;
    }
}
