//! Our catalog (`pg_catalog.rs`), the writer's fenced append, commits whose
//! answer is lost, and the nightly upkeep's whole-table operations: erasure
//! across the four tables, retention over every workspace, and the orphan
//! sweep.

use arrow_array::{Array, Int64Array, RecordBatch};
use iceberg::{Catalog, ErrorKind, MetadataLocation, NamespaceIdent, TableCreation, TableIdent};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use super::fixture::{TestLake, events, file_url, fixture, test_lake, test_pool};
use crate::pg_catalog::{CommitFault, is_commit_unknown};
use crate::{
    AnalyticsTable, Erasure, Lakehouse, LakehouseConfig, LakehouseError, ListedFile, PanelTable,
    SwapOutcome, rows_to_batch, sizes_by_workspace,
};

async fn count(lake: &TestLake, sql: &str) -> i64 {
    let result = lake
        .engine()
        .query(sql)
        .await
        .unwrap_or_else(|error| panic!("{sql}: {error}"));
    result.batches[0]
        .column(0)
        .as_any()
        .downcast_ref::<Int64Array>()
        .expect("a count")
        .value(0)
}

async fn batch(lake: &Lakehouse, table: PanelTable, rows: &[Value]) -> RecordBatch {
    let schema = lake.arrow_schema(table).await.expect("a schema");
    rows_to_batch(&schema, rows).expect("a batch")
}

/// The names of a namespace's tables, sorted.
async fn table_names(catalog: &impl Catalog, namespace: &NamespaceIdent) -> Vec<String> {
    let mut names: Vec<String> = catalog
        .list_tables(namespace)
        .await
        .expect("tables")
        .into_iter()
        .map(|table| table.name().to_owned())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn the_catalog_keeps_namespaces_and_tables_and_swaps_only_from_the_current_metadata() {
    let lake = test_lake!();
    let catalog = lake.lake.catalog();
    let panel = NamespaceIdent::new("panel".to_owned());
    let analytics = NamespaceIdent::new("analytics".to_owned());
    // In name order.
    assert_eq!(
        catalog.list_namespaces(None).await.expect("namespaces"),
        [analytics.clone(), panel.clone()]
    );
    let history: Vec<String> = catalog
        .list_tables(&analytics)
        .await
        .expect("tables")
        .into_iter()
        .map(|table| table.name().to_owned())
        .collect();
    assert_eq!(history, ["entity_events_v1"]);
    let again = catalog
        .create_namespace(&panel, HashMap::new())
        .await
        .expect_err("it exists");
    assert_eq!(again.kind(), ErrorKind::NamespaceAlreadyExists);
    catalog
        .update_namespace(
            &panel,
            HashMap::from([("owner".to_owned(), "weldpanel".to_owned())]),
        )
        .await
        .expect("properties");
    let properties = catalog.get_namespace(&panel).await.expect("the namespace");
    assert_eq!(
        properties.properties().get("owner").map(String::as_str),
        Some("weldpanel")
    );
    assert_eq!(
        table_names(catalog, &panel).await,
        [
            "bot_events_v1",
            "events_v1",
            "groups_v1",
            "identities_v1",
            "people_v1",
            "replay_chunks_v1"
        ]
    );
    let made_again = catalog
        .create_table(&panel, PanelTable::Events.creation().expect("a creation"))
        .await
        .expect_err("it exists");
    assert_eq!(made_again.kind(), ErrorKind::TableAlreadyExists);
    let missing = catalog
        .load_table(&TableIdent::new(panel.clone(), "nope".to_owned()))
        .await
        .expect_err("no table");
    assert_eq!(missing.kind(), ErrorKind::TableNotFound);
    assert!(
        catalog
            .drop_namespace(&panel)
            .await
            .is_err_and(|error| error.to_string().contains("still has tables"))
    );

    // The commit is a compare-and-swap on the current metadata location.
    let ident = PanelTable::Events.ident();
    let current = catalog
        .metadata_location(&ident)
        .await
        .expect("a location")
        .expect("the table");
    let next = MetadataLocation::from_str_checked(&current).to_string();
    assert!(matches!(
        catalog
            .swap_metadata(&ident, "s3://elsewhere/metadata.json", &next)
            .await,
        SwapOutcome::Lost
    ));
    assert!(matches!(
        catalog.swap_metadata(&ident, &current, &current).await,
        SwapOutcome::Swapped
    ));

    // A second catalog name on the same database sees none of it.
    let pool = test_pool().await.expect("the database");
    let other = Lakehouse::new(
        pool,
        &LakehouseConfig {
            catalog_name: format!("test_{}", uuid::Uuid::new_v4().simple()),
            warehouse: file_url(&lake.dir().join("other")),
            storage: HashMap::new(),
        },
    )
    .expect("a catalog");
    let theirs = other
        .catalog()
        .list_namespaces(None)
        .await
        .expect("namespaces");
    assert!(theirs.is_empty(), "{theirs:?}");
}

/// The `MetadataLocation` parser, so the test can name the next version.
trait NextVersion {
    fn from_str_checked(text: &str) -> MetadataLocation;
}

impl NextVersion for MetadataLocation {
    fn from_str_checked(text: &str) -> MetadataLocation {
        use std::str::FromStr;
        MetadataLocation::from_str(text)
            .expect("a metadata location")
            .with_next_version()
    }
}

#[tokio::test]
async fn a_table_another_writer_committed_to_is_not_appended_to() {
    let lake = test_lake!();
    let rows = events();
    let first = batch(&lake.lake, PanelTable::Events, &rows[..10]).await;
    let outcome = lake
        .lake
        .append_after(PanelTable::Events, std::slice::from_ref(&first), 10, None)
        .await
        .expect("an append")
        .expect("a commit");
    assert!(!outcome.data_files.is_empty(), "{outcome:?}");
    assert_eq!(
        lake.lake
            .last_stream_seq(PanelTable::Events)
            .await
            .expect("seq"),
        Some(10)
    );
    // A writer that still believes the table is at nothing (it lost the
    // lease while paused) commits nothing, and leaves no files behind.
    let stale = lake
        .lake
        .append_after(PanelTable::Events, &[first], 12, None)
        .await
        .expect_err("fenced");
    assert!(matches!(stale, LakehouseError::Conflict(_)), "{stale}");
    let next = batch(&lake.lake, PanelTable::Events, &rows[10..20]).await;
    lake.lake
        .append_after(PanelTable::Events, &[next], 20, Some(10))
        .await
        .expect("an append")
        .expect("a commit");
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        20
    );
    assert_eq!(
        lake.lake
            .last_stream_seq(PanelTable::Events)
            .await
            .expect("seq"),
        Some(20)
    );
    // Empty is no commit.
    let empty = rows_to_batch(
        &lake
            .lake
            .arrow_schema(PanelTable::Events)
            .await
            .expect("a schema"),
        &[],
    )
    .expect("an empty batch");
    assert!(
        lake.lake
            .append_after(PanelTable::Events, &[empty], 21, Some(20))
            .await
            .expect("nothing")
            .is_none()
    );
    // The fenced attempt's data files were deleted.
    let referenced = lake
        .lake
        .referenced_files(PanelTable::Events)
        .await
        .expect("references");
    let data = files_under(lake.dir(), "events_v1/data");
    assert!(
        data.iter().all(|path| referenced.contains(path)),
        "unreferenced data files: {data:?}"
    );
}

#[tokio::test]
async fn an_append_without_a_sequence_leaves_the_writer_s_in_place() {
    let lake = test_lake!();
    let table = AnalyticsTable::EntityEvents;
    let row = |event: &str, action: &str| {
        serde_json::json!({
            "event_id": event,
            "workspace_id": "ws_1",
            "app": "weldcrm",
            "entity_type": "opportunity",
            "entity_id": "opp_1",
            "action": action,
            "occurred_at": "2026-12-19T10:00:00.000Z",
            "actor_id": null,
            "source": "system",
            "data": "{}",
            "changes": null,
        })
    };
    let schema = lake.lake.arrow_schema(table).await.expect("a schema");
    let writer = |rows: &[Value]| rows_to_batch(&schema, rows).expect("a batch");
    lake.lake
        .append_after(table, &[writer(&[row("evt_1", "created")])], 10, None)
        .await
        .expect("an append")
        .expect("a commit");
    // The history's starting snapshot appends between two of the
    // subscriber's commits, with no sequence of its own.
    lake.lake
        .append_rows(
            table,
            &[row("snapshot:opportunity:opp_1", "snapshot")],
            None,
        )
        .await
        .expect("an append")
        .expect("a commit");
    assert_eq!(
        lake.lake.last_stream_seq(table).await.expect("seq"),
        Some(10)
    );
    // The subscriber's next commit is not fenced by it.
    lake.lake
        .append_after(table, &[writer(&[row("evt_2", "updated")])], 11, Some(10))
        .await
        .expect("not fenced")
        .expect("a commit");
    assert_eq!(
        lake.lake.last_stream_seq(table).await.expect("seq"),
        Some(11)
    );
    let sizes = sizes_by_workspace(&lake.lake, table).await.expect("sizes");
    assert_eq!(sizes["ws_1"].rows, 3);
}

/// Makes the catalog's next commit fail as `fault` does, and (with
/// `settle_fails`) every read that would settle it.
fn fail_next_commit(lake: &Lakehouse, fault: CommitFault, settle_fails: bool) {
    let mut faults = lake.catalog().faults();
    faults.commit = Some(fault);
    faults.settle_fails = settle_fails;
}

fn settle_again(lake: &Lakehouse) {
    lake.catalog().faults().settle_fails = false;
}

/// The files under `<table>/<sub>` the table's metadata doesn't name.
async fn unreferenced(lake: &TestLake, table: PanelTable, sub: &str) -> Vec<String> {
    let referenced = lake.lake.referenced_files(table).await.expect("references");
    files_under(lake.dir(), &format!("{}/{sub}", table.name()))
        .into_iter()
        .filter(|path| !referenced.contains(path))
        .collect()
}

#[tokio::test]
async fn an_append_whose_answer_is_lost_after_it_landed_is_committed() {
    let lake = test_lake!();
    let rows = events();
    let first = batch(&lake.lake, PanelTable::Events, &rows[..10]).await;
    lake.lake
        .append_after(PanelTable::Events, &[first], 10, None)
        .await
        .expect("an append")
        .expect("a commit");

    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, false);
    let second = batch(&lake.lake, PanelTable::Events, &rows[10..20]).await;
    let outcome = lake
        .lake
        .append_after(PanelTable::Events, &[second], 20, Some(10))
        .await
        .expect("landed: committed")
        .expect("a commit");
    assert_eq!(
        lake.lake
            .last_stream_seq(PanelTable::Events)
            .await
            .expect("seq"),
        Some(20)
    );
    // Its data files are all there, and the table reads.
    let table = lake.lake.load(PanelTable::Events).await.expect("events");
    for path in &outcome.data_files {
        assert!(
            table.file_io().exists(path).await.expect("exists"),
            "{path}"
        );
    }
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        20
    );
    // The writer goes on from there.
    let third = batch(&lake.lake, PanelTable::Events, &rows[20..30]).await;
    lake.lake
        .append_after(PanelTable::Events, &[third], 30, Some(20))
        .await
        .expect("an append")
        .expect("a commit");
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        30
    );
}

#[tokio::test]
async fn an_append_that_did_not_land_cleans_up_and_can_be_retried() {
    let lake = test_lake!();
    let rows = events();
    let first = batch(&lake.lake, PanelTable::Events, &rows[..10]).await;
    lake.lake
        .append_after(PanelTable::Events, &[first], 10, None)
        .await
        .expect("an append")
        .expect("a commit");
    let second = batch(&lake.lake, PanelTable::Events, &rows[10..20]).await;
    let metadata_before = files_under(lake.dir(), "events_v1/metadata")
        .into_iter()
        .filter(|path| path.ends_with(".metadata.json"))
        .count();
    for fault in [
        CommitFault::ConnectionDrops,
        CommitFault::AnswerLostNotLanded,
    ] {
        fail_next_commit(&lake.lake, fault, false);
        let error = lake
            .lake
            .append_after(
                PanelTable::Events,
                std::slice::from_ref(&second),
                20,
                Some(10),
            )
            .await
            .expect_err("not committed");
        assert!(
            !matches!(
                error,
                LakehouseError::Conflict(_) | LakehouseError::CommitUnknown(_)
            ),
            "{fault:?}: {error}"
        );
        assert_eq!(
            lake.lake
                .last_stream_seq(PanelTable::Events)
                .await
                .expect("seq"),
            Some(10),
            "{fault:?}"
        );
        // What it wrote is gone: its data files and its metadata file.
        let strays = unreferenced(&lake, PanelTable::Events, "data").await;
        assert!(strays.is_empty(), "{fault:?}: {strays:?}");
        let metadata_after = files_under(lake.dir(), "events_v1/metadata")
            .into_iter()
            .filter(|path| path.ends_with(".metadata.json"))
            .count();
        assert_eq!(metadata_after, metadata_before, "{fault:?}");
    }
    // The writer's retry commits.
    lake.lake
        .append_after(PanelTable::Events, &[second], 20, Some(10))
        .await
        .expect("an append")
        .expect("a commit");
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        20
    );
}

#[tokio::test]
async fn an_append_whose_outcome_is_unknown_deletes_nothing() {
    let lake = test_lake!();
    let rows = events();
    let first = batch(&lake.lake, PanelTable::Events, &rows[..10]).await;
    lake.lake
        .append_after(PanelTable::Events, &[first], 10, None)
        .await
        .expect("an append")
        .expect("a commit");

    // It landed, and nothing could tell.
    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, true);
    let second = batch(&lake.lake, PanelTable::Events, &rows[10..20]).await;
    let error = lake
        .lake
        .append_after(PanelTable::Events, &[second], 20, Some(10))
        .await
        .expect_err("unknown");
    assert!(matches!(error, LakehouseError::CommitUnknown(_)), "{error}");
    settle_again(&lake.lake);
    // The table holds it, and every file it names is there.
    assert_eq!(
        lake.lake
            .last_stream_seq(PanelTable::Events)
            .await
            .expect("seq"),
        Some(20)
    );
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        20
    );

    // It didn't land, and nothing could tell: the table is as it was, and
    // the files stay for the orphan sweep.
    fail_next_commit(&lake.lake, CommitFault::AnswerLostNotLanded, true);
    let third = batch(&lake.lake, PanelTable::Events, &rows[20..30]).await;
    let error = lake
        .lake
        .append_after(PanelTable::Events, &[third], 30, Some(20))
        .await
        .expect_err("unknown");
    assert!(matches!(error, LakehouseError::CommitUnknown(_)), "{error}");
    settle_again(&lake.lake);
    assert_eq!(
        lake.lake
            .last_stream_seq(PanelTable::Events)
            .await
            .expect("seq"),
        Some(20)
    );
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        20
    );
    let kept = unreferenced(&lake, PanelTable::Events, "data").await;
    assert!(
        !kept.is_empty(),
        "the unknown commit's data files: {kept:?}"
    );
}

/// The rows as small files of `events_v1`, eight rows each.
async fn small_files(lake: &Lakehouse, rows: &[Value]) {
    for chunk in rows.chunks(8) {
        lake.append_rows(PanelTable::Events, chunk, Some(1))
            .await
            .expect("an append");
    }
}

/// The table's current metadata file.
async fn metadata_file(lake: &Lakehouse, table: PanelTable) -> String {
    lake.catalog()
        .metadata_location(&table.ident())
        .await
        .expect("a location")
        .expect("the table")
}

#[tokio::test]
async fn a_replace_whose_answer_is_lost_is_committed_cleaned_or_kept() {
    let lake = test_lake!();
    let day: Vec<Value> = events()
        .into_iter()
        .filter(|row| {
            row["workspace_id"] == "ws_1"
                && row["ts"]
                    .as_str()
                    .is_some_and(|ts| ts.starts_with("2026-11-01"))
        })
        .collect();
    let nov_1 = Some(20_758);
    let rows = i64::try_from(day.len()).expect("rows");

    // Landed: the compaction is committed.
    small_files(&lake.lake, &day).await;
    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, false);
    lake.lake
        .compact_partition(PanelTable::Events, "ws_1", nov_1)
        .await
        .expect("landed: committed")
        .expect("a compaction");
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        rows
    );

    // Not landed: an error, the table as it was, the new files gone.
    small_files(&lake.lake, &day).await;
    let before = lake.lake.load(PanelTable::Events).await.expect("events");
    fail_next_commit(&lake.lake, CommitFault::AnswerLostNotLanded, false);
    let error = lake
        .lake
        .compact_partition(PanelTable::Events, "ws_1", nov_1)
        .await
        .expect_err("not committed");
    assert!(matches!(error, LakehouseError::Catalog(_)), "{error}");
    let after = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_eq!(after.metadata_location(), before.metadata_location());
    let strays = unreferenced(&lake, PanelTable::Events, "data").await;
    assert!(strays.is_empty(), "{strays:?}");

    // Landed, and nothing could tell: an error, and the table reads (its
    // new files were kept).
    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, true);
    let error = lake
        .lake
        .compact_partition(PanelTable::Events, "ws_1", nov_1)
        .await
        .expect_err("unknown");
    assert!(matches!(error, LakehouseError::CommitUnknown(_)), "{error}");
    settle_again(&lake.lake);
    let compacted = lake.lake.load(PanelTable::Events).await.expect("events");
    assert_ne!(compacted.metadata_location(), before.metadata_location());
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        rows * 2
    );
}

#[tokio::test]
async fn a_lost_answer_is_settled_by_where_the_table_points_and_its_history() {
    let lake = test_lake!();
    let catalog = lake.lake.catalog();
    let ident = PanelTable::Events.ident();
    let a = metadata_file(&lake.lake, PanelTable::Events).await;
    let rows = events();
    lake.lake
        .append_rows(PanelTable::Events, &rows[..5], Some(5))
        .await
        .expect("an append");
    let b = metadata_file(&lake.lake, PanelTable::Events).await;
    lake.lake
        .append_rows(PanelTable::Events, &rows[5..10], Some(10))
        .await
        .expect("an append");
    let c = metadata_file(&lake.lake, PanelTable::Events).await;
    let never = "file:/nowhere/00009-never.metadata.json";
    // (expected, new) → whether it landed.
    let cases: [(Option<&str>, &str, Option<bool>); 6] = [
        // The table points at it.
        (Some(&b), &c, Some(true)),
        (None, &c, Some(true)),
        // It still points at what the commit expected.
        (Some(&c), never, Some(false)),
        // A later commit came on top of it.
        (Some(&a), &b, Some(true)),
        // A later commit came on top of what it expected instead.
        (Some(&b), never, Some(false)),
        // Neither is in the history.
        (Some("file:/old"), never, None),
    ];
    for (expected, new, want) in cases {
        let got = catalog
            .landed(&ident, expected, new)
            .await
            .expect("an answer");
        assert_eq!(got, want, "{expected:?} → {new}");
    }
}

#[tokio::test]
async fn a_table_whose_creation_lost_its_answer_is_settled_too() {
    let lake = test_lake!();
    let catalog = lake.lake.catalog();
    let panel = NamespaceIdent::new("panel".to_owned());
    let creation = |name: &str| TableCreation {
        name: name.to_owned(),
        ..PanelTable::Events.creation().expect("a creation")
    };
    let ident = |name: &str| TableIdent::new(panel.clone(), name.to_owned());

    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, false);
    catalog
        .create_table(&panel, creation("landed"))
        .await
        .expect("landed: made");
    catalog
        .load_table(&ident("landed"))
        .await
        .expect("it loads");

    // Failed before its COMMIT: not made, its metadata file deleted.
    fail_next_commit(&lake.lake, CommitFault::ConnectionDrops, false);
    catalog
        .create_table(&panel, creation("lost"))
        .await
        .expect_err("not made");
    assert!(!catalog.table_exists(&ident("lost")).await.expect("exists"));
    let left = files_under(lake.dir(), "lost");
    assert!(left.is_empty(), "{left:?}");

    // Its COMMIT's answer lost and no row there: an insert still in flight
    // can't be waited for, so that is unknown, and the file stays (the
    // orphan sweep of the table made next takes it).
    fail_next_commit(&lake.lake, CommitFault::AnswerLostNotLanded, false);
    let error = catalog
        .create_table(&panel, creation("gone"))
        .await
        .expect_err("unknown");
    assert!(is_commit_unknown(&error), "{error}");
    assert!(!catalog.table_exists(&ident("gone")).await.expect("exists"));
    assert_eq!(files_under(lake.dir(), "gone").len(), 1);
    catalog
        .create_table(&panel, creation("gone"))
        .await
        .expect("made again");

    fail_next_commit(&lake.lake, CommitFault::AnswerLostLanded, true);
    let error = catalog
        .create_table(&panel, creation("unknown"))
        .await
        .expect_err("unknown");
    assert!(is_commit_unknown(&error), "{error}");
    settle_again(&lake.lake);
    // Its metadata file was kept: the table it made loads.
    catalog
        .load_table(&ident("unknown"))
        .await
        .expect("it loads");
}

#[tokio::test]
#[allow(clippy::too_many_lines)] // one scenario, in order
async fn erasing_people_removes_their_rows_from_the_four_tables_in_their_project_only() {
    let lake = test_lake!();
    // ws_1's visitors also appear in a second project of the workspace.
    for (table, rows) in fixture() {
        let other: Vec<Value> = rows
            .iter()
            .filter(|row| row["workspace_id"] == "ws_1")
            .map(|row| {
                let mut row = row.clone();
                row["project_id"] = Value::from("pnp_9");
                if let Some(id) = row.get("event_id").and_then(Value::as_str) {
                    row["event_id"] = Value::from(format!("{id}-9"));
                }
                row
            })
            .collect();
        let all: Vec<Value> = rows.into_iter().chain(other).collect();
        lake.lake
            .append_rows(table, &all, Some(1))
            .await
            .expect("seed");
    }
    let in_project = |table: &str, project: &str, condition: &str| {
        format!(
            "SELECT count(*) FROM panel.{table} WHERE workspace_id = 'ws_1' AND project_id = '{project}' AND {condition}"
        )
    };
    let person =
        "(distinct_id IN ('u-1', 'a-1') OR anon_id IN ('u-1', 'a-1') OR user_id IN ('u-1', 'a-1'))";
    let sessions = "session_id IN (SELECT DISTINCT session_id FROM panel.events_v1 WHERE workspace_id = 'ws_1' AND project_id = 'pnp_1' AND (distinct_id IN ('u-1', 'a-1') OR anon_id IN ('u-1', 'a-1') OR user_id IN ('u-1', 'a-1')))";
    let events_before = count(&lake, &in_project("events_v1", "pnp_1", person)).await;
    let chunks_before = count(&lake, &in_project("replay_chunks_v1", "pnp_1", sessions)).await;
    let other_before = count(&lake, &in_project("events_v1", "pnp_9", person)).await;
    let other_chunks = count(&lake, &in_project("replay_chunks_v1", "pnp_9", "true")).await;
    assert!(events_before > 0 && chunks_before > 0 && other_before > 0);

    let erasure = Erasure {
        workspace_id: "ws_1".to_owned(),
        ids_by_project: BTreeMap::from([(
            "pnp_1".to_owned(),
            HashSet::from(["u-1".to_owned(), "a-1".to_owned()]),
        )]),
    };
    let counts = lake.lake.erase_people(&erasure).await.expect("an erasure");
    assert_eq!(counts.events, u64::try_from(events_before).expect("rows"));
    assert_eq!(
        counts.replay_chunks,
        u64::try_from(chunks_before).expect("rows")
    );
    assert_eq!(counts.people, 2);
    assert_eq!(counts.identities, 1);

    assert_eq!(
        count(&lake, &in_project("events_v1", "pnp_1", person)).await,
        0
    );
    assert_eq!(
        count(&lake, &in_project("people_v1", "pnp_1", "user_id = 'u-1'")).await,
        0
    );
    assert_eq!(
        count(
            &lake,
            &in_project(
                "identities_v1",
                "pnp_1",
                "(anon_id = 'a-1' OR user_id = 'u-1')"
            )
        )
        .await,
        0
    );
    // The other project's rows of the same ids stay, and so do ws_2's.
    assert_eq!(
        count(&lake, &in_project("events_v1", "pnp_9", person)).await,
        other_before
    );
    assert_eq!(
        count(&lake, &in_project("replay_chunks_v1", "pnp_9", "true")).await,
        other_chunks
    );
    assert!(
        count(
            &lake,
            &format!(
                "SELECT count(*) FROM panel.events_v1 WHERE workspace_id = 'ws_2' AND {person}"
            )
        )
        .await
            > 0
    );
    // Groups aren't personal.
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.groups_v1").await,
        6
    );
    // Again: nothing left.
    assert_eq!(
        lake.lake.erase_people(&erasure).await.expect("nothing"),
        crate::ErasureCounts::default()
    );
}

#[tokio::test]
async fn retention_drops_each_workspace_s_days_before_its_own_cutoff_in_one_commit() {
    let lake = test_lake!();
    lake.seed().await;
    let before = count(&lake, "SELECT count(*) FROM panel.events_v1").await;
    let nov_2 = 20_759;
    // ws_1 keeps from Nov 2, ws_2 from Nov 3, anything else everything.
    let cutoff = |workspace: &str| match workspace {
        "ws_1" => Some(nov_2),
        "ws_2" => Some(nov_2 + 1),
        _ => None,
    };
    let (outcome, rows) = lake
        .lake
        .drop_expired_days(PanelTable::Events, &cutoff)
        .await
        .expect("retention")
        .expect("days to drop");
    assert_eq!(outcome.attempts, 1);
    // A day is 24 events per workspace.
    assert_eq!(rows, 24 * 3);
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        before - 72
    );
    assert!(
        lake.lake
            .drop_expired_days(PanelTable::Events, &cutoff)
            .await
            .expect("nothing")
            .is_none()
    );
    assert!(
        lake.lake
            .drop_expired_days(PanelTable::People, &cutoff)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn the_orphan_sweep_deletes_only_old_unreferenced_files_under_the_table() {
    let lake = test_lake!();
    lake.seed().await;
    let table = lake.lake.load(PanelTable::Events).await.expect("events");
    // What a crashed writer leaves: a data file and a metadata file no
    // commit names, and a file of another table.
    let panel = lake.dir().join("warehouse").join("panel");
    let strays = [
        panel.join("events_v1/data/workspace_id=ws_1/stray.parquet"),
        panel.join("events_v1/metadata/99999-stray.metadata.json"),
        panel.join("people_v1/stray.parquet"),
    ];
    for path in &strays {
        std::fs::create_dir_all(path.parent().expect("a folder")).expect("a folder");
        std::fs::write(path, "stray").expect("a stray file");
    }
    let [stray_data, stray_meta, elsewhere] = strays.map(|path| file_url(&path));
    assert!(
        stray_data.starts_with(table.metadata().location()),
        "{stray_data} is not under {}",
        table.metadata().location()
    );
    let referenced = lake
        .lake
        .referenced_files(PanelTable::Events)
        .await
        .expect("references");
    let mut listed: Vec<ListedFile> = files_under(lake.dir(), "events_v1")
        .into_iter()
        .map(|path| ListedFile {
            path,
            modified_ms: Some(0),
        })
        .collect();
    listed.push(ListedFile {
        path: elsewhere.clone(),
        modified_ms: Some(0),
    });
    let now = 4_102_444_800_000;
    // A young stray stays.
    let young: Vec<ListedFile> = listed
        .iter()
        .map(|file| ListedFile {
            modified_ms: Some(now),
            ..file.clone()
        })
        .collect();
    let sweep = lake
        .lake
        .sweep_orphans(PanelTable::Events, &young, now)
        .await
        .expect("a sweep");
    assert!(sweep.orphans.is_empty(), "{sweep:?}");

    let sweep = lake
        .lake
        .sweep_orphans(PanelTable::Events, &listed, now)
        .await
        .expect("a sweep");
    assert_eq!(sweep.orphans, [stray_data.clone(), stray_meta.clone()]);
    assert_eq!(sweep.referenced, referenced.len());
    for path in [&stray_data, &stray_meta] {
        assert!(!table.file_io().exists(path).await.expect("exists"));
    }
    assert!(table.file_io().exists(&elsewhere).await.expect("exists"));
    // Every referenced file is still there and the table still reads.
    for path in &referenced {
        assert!(
            table.file_io().exists(path).await.expect("exists"),
            "{path}"
        );
    }
    assert_eq!(
        count(&lake, "SELECT count(*) FROM panel.events_v1").await,
        i64::try_from(events().len()).expect("rows")
    );
}

/// Every file under `<dir>/warehouse/panel/<sub>`, as `file:` paths the way
/// the table names them.
fn files_under(dir: &Path, sub: &str) -> Vec<String> {
    let root = dir.join("warehouse").join("panel");
    let mut out = Vec::new();
    let mut stack = vec![root.join(sub)];
    while let Some(at) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&at) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else {
                out.push(file_url(&path));
            }
        }
    }
    out.sort();
    out
}
