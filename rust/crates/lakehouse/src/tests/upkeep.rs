//! The daytime upkeep (the `panel-compact` job): small files compacted per
//! partition, small manifests merged, expiry that spares the snapshots a
//! query may still be reading; and the query engine loading a table again
//! only after it changed.

use std::collections::HashSet;
use std::time::Duration;

use iceberg::spec::Operation;
use iceberg::table::Table;

use super::fixture::{TestLake, events, test_lake};
use super::lake::{NOV_1, count, rows_of, strings};
use crate::maintenance::live_files;
use crate::{MIN_MANIFESTS_TO_MERGE, PanelTable, StoreRequests, partitions};

const IDS: &str =
    "SELECT event_id FROM panel.events_v1 WHERE workspace_id = 'ws_1' ORDER BY event_id";

/// One commit per `size` rows of `ws_1`'s events on `day`.
async fn append_day(lake: &TestLake, day: &str, size: usize) -> usize {
    let rows = rows_of(&events(), "ws_1", day);
    for chunk in rows.chunks(size) {
        lake.lake
            .append_rows(PanelTable::Events, chunk, None)
            .await
            .expect("a small file");
    }
    rows.len().div_ceil(size)
}

async fn manifests(table: &Table) -> usize {
    let snapshot = table.metadata().current_snapshot().expect("a snapshot");
    table
        .manifest_list_reader(snapshot)
        .load()
        .await
        .expect("the manifest list")
        .entries()
        .len()
}

async fn file_paths(table: &Table) -> HashSet<String> {
    live_files(table)
        .await
        .expect("files")
        .iter()
        .map(|file| file.file_path().to_owned())
        .collect()
}

fn reads(requests: StoreRequests) -> u64 {
    requests.get + requests.head + requests.cached
}

#[tokio::test]
async fn merging_manifests_keeps_every_live_file_and_its_rows() {
    let lake = test_lake!();
    let commits = append_day(&lake, "2026-11-01", 1).await;
    assert!(commits >= MIN_MANIFESTS_TO_MERGE, "{commits} commits");
    let before = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_eq!(manifests(&before).await, commits);
    let rows = strings(&lake, IDS).await;

    lake.lake
        .merge_manifests(PanelTable::Events)
        .await
        .expect("a merge")
        .expect("small manifests to merge");
    let after = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_eq!(manifests(&after).await, 1);
    assert_eq!(file_paths(&after).await, file_paths(&before).await);
    assert_eq!(strings(&lake, IDS).await, rows);
    assert_eq!(
        after
            .metadata()
            .current_snapshot()
            .expect("a snapshot")
            .summary()
            .operation,
        Operation::Replace
    );
    // One manifest left: nothing more to merge.
    assert!(
        lake.lake
            .merge_manifests(PanelTable::Events)
            .await
            .expect("nothing")
            .is_none()
    );
}

#[tokio::test]
async fn compaction_rewrites_only_the_wanted_partitions_with_enough_small_files() {
    let lake = test_lake!();
    let first = append_day(&lake, "2026-11-01", 4).await;
    let second = append_day(&lake, "2026-11-02", 4).await;
    assert!(first > 2 && second > 2);
    let rows = strings(&lake, IDS).await;

    let nothing = lake
        .lake
        .compact_small_files(PanelTable::Events, |_, _| true, 1000)
        .await
        .expect("a pass");
    assert_eq!((nothing.partitions, nothing.commits), (0, 0));

    let done = lake
        .lake
        .compact_small_files(
            PanelTable::Events,
            |workspace, day| workspace == "ws_1" && day == Some(NOV_1),
            2,
        )
        .await
        .expect("a compaction");
    assert!(done.errors.is_empty(), "{:?}", done.errors);
    assert_eq!(done.partitions, 1);
    assert_eq!(done.removed_files, first);
    assert_eq!(done.added_files, 1);
    assert_eq!(done.commits, 1);
    let groups = partitions(&lake.lake, PanelTable::Events)
        .await
        .expect("partitions");
    assert_eq!(groups[&("ws_1".to_owned(), Some(NOV_1))].len(), 1);
    assert_eq!(groups[&("ws_1".to_owned(), Some(NOV_1 + 1))].len(), second);
    assert_eq!(strings(&lake, IDS).await, rows);
}

#[tokio::test]
async fn expiry_keeps_the_snapshots_a_running_query_may_still_be_on() {
    let lake = test_lake!();
    let rows = rows_of(&events(), "ws_1", "2026-11-01");
    for chunk in rows.chunks(rows.len().div_ceil(3)) {
        lake.lake
            .append_rows(PanelTable::Events, chunk, None)
            .await
            .expect("a commit");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let table = lake.lake.load(PanelTable::Events).await.expect("events");
    let mut stamps: Vec<i64> = table
        .metadata()
        .snapshots()
        .map(|snapshot| snapshot.timestamp_ms())
        .collect();
    stamps.sort_unstable();
    assert_eq!(stamps.len(), 3);
    let future = 4_102_444_800_000; // 2100-01-01: everything is older.

    // A query that loaded the table just before the last commit may still
    // be on the second snapshot: only the first goes.
    let outcome = lake
        .lake
        .expire_settled_snapshots(PanelTable::Events, future, stamps[2], 1)
        .await
        .expect("expiry");
    assert_eq!(outcome.expired_snapshots, 1);
    let after = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_eq!(after.metadata().snapshots().len(), 2);

    // Nothing committed since: only the current one stays.
    let outcome = lake
        .lake
        .expire_settled_snapshots(PanelTable::Events, future, stamps[2] + 1, 1)
        .await
        .expect("expiry");
    assert_eq!(outcome.expired_snapshots, 1);
    let after = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_eq!(after.metadata().snapshots().len(), 1);
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        i64::try_from(rows.len()).expect("a count")
    );
}

#[tokio::test]
async fn the_engine_loads_a_table_again_only_after_it_changed() {
    let lake = test_lake!();
    lake.seed().await;
    let engine = lake.engine();
    let start = lake.lake.catalog().store_requests();
    engine.query("SELECT 1").await.expect("a query");
    let cold = lake.lake.catalog().store_requests();
    assert!(
        reads(cold) > reads(start),
        "the first query loads the tables"
    );

    engine.query("SELECT 1").await.expect("a query");
    assert_eq!(
        reads(lake.lake.catalog().store_requests()),
        reads(cold),
        "nothing changed, nothing read"
    );

    let rows = rows_of(&events(), "ws_1", "2026-11-01");
    lake.lake
        .append_rows(PanelTable::Events, &rows[..1], None)
        .await
        .expect("a commit");
    let appended = lake.lake.catalog().store_requests();
    engine.query("SELECT 1").await.expect("a query");
    let warm = reads(lake.lake.catalog().store_requests()) - reads(appended);
    assert!(warm > 0, "the changed table is loaded again");
    assert!(
        warm < reads(cold) - reads(start),
        "{warm} reads to load one table again, {} for all of them",
        reads(cold) - reads(start)
    );

    // And it answers from the new commit, as a new engine does.
    let sql = "SELECT count(*) FROM panel.events_v1";
    let result = engine.query(sql).await.expect("a query");
    let seen = result.batches[0]
        .column(0)
        .as_any()
        .downcast_ref::<arrow_array::Int64Array>()
        .expect("a count")
        .value(0);
    assert_eq!(seen, count(&lake, sql).await);
}

#[tokio::test]
async fn compacting_cuts_what_a_cold_query_sends_to_the_store() {
    let lake = test_lake!();
    append_day(&lake, "2026-11-01", 1).await;
    let sql = "SELECT count(DISTINCT event_id) FROM panel.events_v1 WHERE workspace_id = 'ws_1'";

    // `count` plans on a new engine: a pod that just started.
    let start = lake.lake.catalog().store_requests();
    let distinct = count(&lake, sql).await;
    let small = lake.lake.catalog().store_requests().sent() - start.sent();

    let compacted = lake
        .lake
        .compact_small_files(PanelTable::Events, |_, _| true, 2)
        .await
        .expect("a compaction");
    assert_eq!(compacted.partitions, 1);
    lake.lake
        .merge_manifests(PanelTable::Events)
        .await
        .expect("a merge");

    let start = lake.lake.catalog().store_requests();
    assert_eq!(count(&lake, sql).await, distinct);
    let after = lake.lake.catalog().store_requests().sent() - start.sent();
    assert!(
        after * 4 < small,
        "{small} requests over the small files, {after} after compacting"
    );
}
