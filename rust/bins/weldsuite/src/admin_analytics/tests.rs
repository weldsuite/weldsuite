use std::sync::Mutex;

use sea_orm::ActiveValue::Set;
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_analytics::snapshot::Record;
use weldsuite_lakehouse::{AnalyticsTable, LakeTable, rows_to_batch, sizes_by_workspace};
use weldsuite_schema::tenant::crm_customer_statuses;

use super::*;
use crate::panel_test_support::{ScratchPanel, ScratchTenant, unique};

/// `snapshot <workspace> [flags]`, as `weldsuite admin analytics` passes it.
fn parse(line: &str) -> Result<AnalyticsCommand, String> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let mut flags: Vec<(String, String)> = Vec::new();
    let mut rest = words.iter().skip(2);
    while let Some(flag) = rest.next() {
        let value = if *flag == "--again" {
            String::new()
        } else {
            rest.next().map(|v| (*v).to_owned()).unwrap_or_default()
        };
        flags.push(((*flag).to_owned(), value));
    }
    let mut take = |name: &str| {
        flags
            .iter()
            .position(|(flag, _)| flag == name)
            .map(|at| flags.remove(at).1)
    };
    AnalyticsCommand::parse(words.first().copied(), words.get(1).copied(), &mut take)
}

fn refusal(line: &str) -> String {
    parse(line).expect_err(line)
}

#[test]
fn snapshot_takes_its_types_again_and_its_throttle() {
    let command = parse(
        "snapshot acme --types opportunity,lead,opportunity --again --page-size 200 --pause-ms 0",
    )
    .expect("parses");
    assert_eq!(
        command,
        AnalyticsCommand::Snapshot {
            workspace: "acme".to_owned(),
            types: vec!["opportunity".to_owned(), "lead".to_owned()],
            again: true,
            throttle: Throttle {
                page_size: 200,
                pause: Duration::ZERO,
                commit_rows: COMMIT_ROWS,
            },
        }
    );
    assert!(command.writes());
    assert_eq!(
        parse("snapshot ws_1").expect("parses"),
        AnalyticsCommand::Snapshot {
            workspace: "ws_1".to_owned(),
            types: Vec::new(),
            again: false,
            throttle: Throttle::default(),
        }
    );
}

#[test]
fn snapshot_refuses_what_it_cannot_write() {
    assert!(refusal("snapshot").contains("name the workspace"));
    assert!(refusal("rebuild acme").contains("unknown analytics action"));
    assert!(refusal("snapshot acme --types contact").contains("snapshotted as person"));
    assert!(refusal("snapshot acme --types workspace_settings").contains("settings"));
    assert!(refusal("snapshot acme --types nonsense").contains("not an entity type"));
    assert!(refusal("snapshot acme --page-size 0").contains("--page-size"));
    assert!(refusal("snapshot acme --page-size 10001").contains("--page-size"));
    assert!(refusal("snapshot acme --pause-ms soon").contains("--pause-ms"));
}

#[test]
fn a_type_with_several_tables_is_named_once() {
    let tables: Vec<&'static SnapshotTable> = snapshot::tables_of("voip_registration")
        .into_iter()
        .chain(snapshot::tables_of("opportunity"))
        .collect();
    assert_eq!(tables.len(), 4);
    assert_eq!(types_of(&tables), ["voip_registration", "opportunity"]);
}

#[test]
fn snapshot_rows_fit_the_history_table() {
    let schema = LakeTable::Analytics(AnalyticsTable::EntityEvents)
        .arrow_schema()
        .expect("the schema");
    let read_at = weldsuite_events::iso_timestamp(OffsetDateTime::now_utc());
    let rows: Vec<Value> = [
        (
            "opportunity",
            json!({ "id": "opp_1", "status": "open", "amount": "12.50", "currency": "EUR" }),
        ),
        (
            "hr_employee",
            json!({ "id": "hre_1", "status": "active", "salary": "5000.00" }),
        ),
        ("customer_status", Value::Null),
    ]
    .into_iter()
    .map(|(entity_type, fields)| {
        let record = Record {
            id: format!("{entity_type}_1"),
            fields,
        };
        snapshot::history_row("ws_1", entity_type, &record, &read_at)
    })
    .collect();
    let batch = rows_to_batch(&schema, &rows).expect("rows that fit");
    assert_eq!(batch.num_rows(), 3);
}

/// Where a test's rows go: kept per commit, or refused.
#[derive(Default)]
struct Recorded {
    commits: Mutex<Vec<Vec<Value>>>,
    down: bool,
}

impl HistorySink for Recorded {
    fn append(&self, rows: &[Value]) -> impl Future<Output = Result<(), String>> {
        if self.down {
            return std::future::ready(Err("the store is down".to_owned()));
        }
        self.commits.lock().expect("the list").push(rows.to_vec());
        std::future::ready(Ok(()))
    }
}

/// Customer statuses of the test's own, the last one deleted.
async fn add_statuses(db: &impl ConnectionTrait, count: usize) -> Vec<String> {
    let now = OffsetDateTime::now_utc();
    let now = PrimitiveDateTime::new(now.date(), now.time());
    let mut ids = Vec::new();
    for i in 0..count {
        let id = unique("ccs_");
        crm_customer_statuses::ActiveModel {
            id: Set(id.clone()),
            created_at: Set(now),
            updated_at: Set(now),
            deleted_at: Set((i + 1 == count).then_some(now)),
            name: Set(format!("Status {i}")),
            slug: Set(id.clone()),
            color: Set("blue".to_owned()),
            sort_order: Set(i32::try_from(i).unwrap_or_default()),
        }
        .insert(db)
        .await
        .expect("a status");
        ids.push(id);
    }
    ids
}

async fn remove_statuses(db: &impl ConnectionTrait, ids: Vec<String>) {
    crm_customer_statuses::Entity::delete_many()
        .filter(crm_customer_statuses::Column::Id.is_in(ids))
        .exec(db)
        .await
        .expect("removed");
}

const QUICK: Throttle = Throttle {
    page_size: 2,
    pause: Duration::ZERO,
    commit_rows: 2,
};

#[tokio::test]
async fn a_snapshot_writes_each_live_record_once_and_finishes_each_type() {
    let Some(tenant) = ScratchTenant::new().await else {
        return;
    };
    let db = weldsuite_db::orm(&tenant.pool);
    let ids = add_statuses(&db, 4).await;
    let tables: Vec<&'static SnapshotTable> = snapshot::tables_of("customer_status")
        .into_iter()
        .chain(snapshot::tables_of("voip_registration"))
        .collect();
    let sink = Recorded::default();

    let progress = write_snapshot(&db, &sink, "ws_1", &tables, QUICK)
        .await
        .expect("written");

    assert_eq!(progress.done, ["customer_status", "voip_registration"]);
    let commits = sink.commits.into_inner().expect("the list");
    assert!(commits.iter().all(|rows| !rows.is_empty()));
    assert_eq!(
        progress.commits,
        u32::try_from(commits.len()).unwrap_or_default()
    );
    let rows: Vec<Value> = commits.into_iter().flatten().collect();
    assert_eq!(
        u64::try_from(rows.len()).unwrap_or_default(),
        progress.total()
    );
    for id in &ids[..3] {
        let mine: Vec<&Value> = rows
            .iter()
            .filter(|row| row["entity_id"] == id.as_str())
            .collect();
        assert_eq!(mine.len(), 1, "{id} once");
        let row = mine[0];
        assert_eq!(row["event_id"], format!("snapshot:customer_status:{id}"));
        assert_eq!(row["entity_type"], "customer_status");
        assert_eq!(row["action"], "snapshot");
        assert_eq!(row["workspace_id"], "ws_1");
        let data: Value =
            serde_json::from_str(row["data"].as_str().expect("JSON text")).expect("JSON");
        assert_eq!(data["id"], id.as_str());
        for never in ["name", "slug", "color"] {
            assert!(data.get(never).is_none(), "{never} is not read: {data}");
        }
    }
    assert!(
        !rows.iter().any(|row| row["entity_id"] == ids[3].as_str()),
        "a deleted record has no row"
    );
    let schema = LakeTable::Analytics(AnalyticsTable::EntityEvents)
        .arrow_schema()
        .expect("the schema");
    rows_to_batch(&schema, &rows).expect("rows that fit");

    remove_statuses(&db, ids).await;
    tenant.finish().await;
}

#[tokio::test]
async fn a_snapshot_that_cannot_commit_finishes_nothing() {
    let Some(tenant) = ScratchTenant::new().await else {
        return;
    };
    let db = weldsuite_db::orm(&tenant.pool);
    let ids = add_statuses(&db, 2).await;
    let sink = Recorded {
        down: true,
        ..Recorded::default()
    };

    let (progress, error) = write_snapshot(
        &db,
        &sink,
        "ws_1",
        &snapshot::tables_of("customer_status"),
        QUICK,
    )
    .await
    .expect_err("the store is down");

    assert!(progress.done.is_empty(), "{progress:?}");
    assert_eq!(progress.total(), 0);
    assert!(error.contains("the store is down"), "{error}");
    remove_statuses(&db, ids).await;
    tenant.finish().await;
}

#[tokio::test]
async fn snapshot_rows_land_in_the_history_and_the_writer_s_sequence_stays() {
    let Some(panel) = ScratchPanel::new().await else {
        return;
    };
    let Some(tenant) = ScratchTenant::new().await else {
        panel.finish().await;
        return;
    };
    let db = weldsuite_db::orm(&tenant.pool);
    let ids = add_statuses(&db, 3).await;
    let table = AnalyticsTable::EntityEvents;
    let workspace = unique("ws_snap");
    // The subscriber's commit, with its stream sequence.
    let schema = panel.lake.arrow_schema(table).await.expect("the schema");
    let event = snapshot::history_row(
        &workspace,
        "customer_status",
        &Record {
            id: ids[0].clone(),
            fields: json!({ "id": ids[0] }),
        },
        "2026-12-19T10:00:00.000Z",
    );
    let batch = rows_to_batch(&schema, &[event]).expect("a batch");
    panel
        .lake
        .append_after(table, &[batch], 7, None)
        .await
        .expect("an append")
        .expect("a commit");

    let progress = write_snapshot(
        &db,
        &panel.lake,
        &workspace,
        &snapshot::tables_of("customer_status"),
        QUICK,
    )
    .await
    .expect("written");

    assert_eq!(progress.done, ["customer_status"]);
    assert!(progress.total() >= 2, "{progress:?}");
    assert_eq!(
        panel
            .lake
            .last_stream_seq(table)
            .await
            .expect("the sequence"),
        Some(7)
    );
    let sizes = sizes_by_workspace(&panel.lake, table).await.expect("sizes");
    assert_eq!(
        sizes.get(&workspace).map(|size| size.rows),
        Some(progress.total() + 1)
    );
    remove_statuses(&db, ids).await;
    tenant.finish().await;
    panel.finish().await;
}
