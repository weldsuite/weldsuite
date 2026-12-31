//! The `analytics` subscriber (ADR EVT-023; plan
//! `weldsuite-documentation/plans/app-analytics.md`, "History in the
//! lakehouse"): every app's entity events, from the hub into
//! `analytics.entity_events_v1`. The app analytics pages read the tenant
//! database for how things are now; this table is what they read for how
//! things were (a pipeline last quarter), which the tenant database can't
//! tell and the hub keeps for seven days only.
//!
//! It is the lakehouse writer (`super::lake_writer`) on one more feed: the
//! hub's subjects (`entity-events.>`), durable consumer `analytics` (its id
//! in the subscriber registry), dead letters on the hub's
//! (`entity-events-dlq.analytics.<entityType>.<action>`), one replica at a
//! time under a lease in Valkey, a commit per 64 MB or 5 minutes. A first
//! start reads the hub from its oldest message, so the history begins with
//! the week the hub still holds.
//!
//! One event is one row: its id, workspace, app, entity type and id,
//! action, time, actor and source, and the reportable fields of its `data`
//! and `changes` as JSON text, as `weldsuite_events::history` keeps them: an
//! allow-list of statuses, stages, types, ids, amounts in minor units,
//! quantities, timestamps and flags. Names, e-mail addresses and other free
//! text never get in, so the table needs no per-person erasure.
//!
//! The hub names a workspace by its Clerk org id where it has one
//! (`weldsuite_events::EventContext`); the row keeps `workspaces.id`, read
//! from the master database when a session starts (Clerk is retired: no
//! org id is new).
//!
//! Upkeep is `weldsuite cron panel-maintenance`'s and `panel-compact`'s:
//! compaction, snapshot expiry, orphan files, and a deleted workspace's
//! partitions dropped. Nothing else is ever cut: the history is kept as long
//! as the workspace exists.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::history;
use weldsuite_lakehouse::{AnalyticsTable, LakeTable};
use weldsuite_schema::master::workspaces;
use weldsuite_subscribers::HubEvent;

use super::config::{ANALYTICS, ConsumeConfig};
use super::lake_writer::{Feed, Writer};

/// The hub's feed of the history table.
pub(crate) fn feed(config: &ConsumeConfig) -> Feed {
    Feed {
        writer: Writer::Analytics,
        table: LakeTable::Analytics(AnalyticsTable::EntityEvents),
        stream: config.stream.clone(),
        subject: format!("{}.>", config.subject_prefix),
        durable: ANALYTICS.to_owned(),
        dead_letter_subject: format!("{}-dlq.{ANALYTICS}", config.subject_prefix),
    }
}

/// Clerk org id → `workspaces.id`, for every workspace that has one
/// (deleted ones too: their events may still be on the hub).
pub(crate) async fn workspace_ids(master: &PgPool) -> Result<HashMap<String, String>, String> {
    let rows: Vec<(String, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::ClerkOrgId])
        .filter(workspaces::Column::ClerkOrgId.is_not_null())
        .into_tuple()
        .all(&orm(master))
        .await
        .map_err(|error| format!("the workspaces' org ids: {error}"))?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, org)| Some((org?, id)))
        .collect())
}

/// A hub message's row of `analytics.entity_events_v1`, or why it has
/// none (the message then goes to the dead letters). `workspaces` maps Clerk
/// org ids to `workspaces.id`; an id it doesn't know is kept as it came.
pub(crate) fn row_of(
    payload: &[u8],
    workspaces: &HashMap<String, String>,
) -> Result<Value, String> {
    let event =
        HubEvent::parse(payload).map_err(|error| format!("the event is not JSON: {error}"))?;
    for (name, value) in [
        ("id", &event.id),
        ("entityType", &event.entity_type),
        ("entityId", &event.entity_id),
        ("action", &event.action),
        ("metadata.workspaceId", &event.metadata.workspace_id),
        ("metadata.timestamp", &event.metadata.timestamp),
    ] {
        if value.is_empty() {
            return Err(format!("the event has no {name}"));
        }
    }
    if OffsetDateTime::parse(&event.metadata.timestamp, &Rfc3339).is_err() {
        return Err(format!(
            "the event's timestamp is not RFC 3339: {}",
            event.metadata.timestamp
        ));
    }
    let workspace = workspaces
        .get(&event.metadata.workspace_id)
        .unwrap_or(&event.metadata.workspace_id);
    let changes: Option<Value> = event
        .changes_raw
        .as_ref()
        .and_then(|raw| serde_json::from_str(raw.get()).ok());
    let data = event.data_value();
    let kept = history::reportable(&event.entity_type, &data, changes.as_ref());
    let text = |map: &serde_json::Map<String, Value>| {
        serde_json::to_string(map).unwrap_or_else(|_| "{}".to_owned())
    };
    Ok(json!({
        "event_id": event.id,
        "workspace_id": workspace,
        "app": history::app_of_record(&event.entity_type, &data),
        "entity_type": event.entity_type,
        "entity_id": event.entity_id,
        "action": event.action,
        "occurred_at": event.metadata.timestamp,
        "actor_id": event.metadata.user_id.filter(|id| !id.is_empty()),
        "source": event.metadata.source.filter(|source| !source.is_empty()),
        "data": text(&kept.data),
        "changes": kept.changes.as_ref().map(text),
    }))
}

#[cfg(test)]
mod tests {
    use weldsuite_lakehouse::{check_row, rows_to_batch};

    use super::*;

    fn message(event: &Value) -> Vec<u8> {
        serde_json::to_vec(event).expect("json")
    }

    fn opportunity_won() -> Value {
        json!({
            "id": "evt_0123456789abcdef",
            "eventType": "opportunity:updated",
            "entityType": "opportunity",
            "entityId": "opp_lz3k9q2ab4x7c1d2",
            "action": "updated",
            "data": {
                "id": "opp_lz3k9q2ab4x7c1d2",
                "name": "Big deal with Jan",
                "contactEmail": "jan@example.com",
                "status": "won",
                "amount": "1250.50",
                "currency": "EUR",
                "ownerId": "user_2NfXa8b9c0d1e2f3",
                "notes": "Called Jan on Monday",
            },
            "changes": {
                "status": { "old": "open", "new": "won" },
                "name": { "old": "Deal", "new": "Big deal with Jan" },
            },
            "accessUserIds": ["user_2NfXa8b9c0d1e2f3"],
            "metadata": {
                "workspaceId": "org_2abc",
                "userId": "user_2NfXa8b9c0d1e2f3",
                "timestamp": "2026-12-18T09:30:00.000Z",
                "source": "web",
            },
        })
    }

    #[test]
    fn an_event_becomes_a_row_with_its_reportable_fields_only() {
        let workspaces = HashMap::from([("org_2abc".to_owned(), "ws_lz3k9q2ab4x7".to_owned())]);
        let mut row = row_of(&message(&opportunity_won()), &workspaces).expect("a row");
        let text = row.to_string();
        let parse = |value: &Value| -> Value {
            serde_json::from_str(value.as_str().expect("JSON text")).expect("JSON")
        };
        assert_eq!(
            parse(&row["data"]),
            json!({
                "id": "opp_lz3k9q2ab4x7c1d2",
                "status": "won",
                "amount_minor": 125_050,
                "currency": "EUR",
                "owner_id": "user_2NfXa8b9c0d1e2f3",
            })
        );
        assert_eq!(
            parse(&row["changes"]),
            json!({ "status": { "old": "open", "new": "won" } })
        );
        row["data"] = Value::Null;
        row["changes"] = Value::Null;
        assert_eq!(
            row,
            json!({
                "event_id": "evt_0123456789abcdef",
                "workspace_id": "ws_lz3k9q2ab4x7",
                "app": "weldcrm",
                "entity_type": "opportunity",
                "entity_id": "opp_lz3k9q2ab4x7c1d2",
                "action": "updated",
                "occurred_at": "2026-12-18T09:30:00.000Z",
                "actor_id": "user_2NfXa8b9c0d1e2f3",
                "source": "web",
                "data": null,
                "changes": null,
            })
        );
        // Nothing of the name, the address or the notes, anywhere.
        assert!(
            !text.contains("Jan") && !text.contains("example.com"),
            "{text}"
        );
    }

    #[test]
    fn the_row_fits_the_history_table() {
        let schema = LakeTable::Analytics(AnalyticsTable::EntityEvents)
            .arrow_schema()
            .expect("the schema");
        let mut event = opportunity_won();
        let first = row_of(&message(&event), &HashMap::new()).expect("a row");
        // A system event, created: no actor, no changes.
        event["metadata"]["userId"] = Value::Null;
        event["metadata"]["source"] = json!("system");
        event["action"] = json!("created");
        event.as_object_mut().expect("an object").remove("changes");
        let second = row_of(&message(&event), &HashMap::new()).expect("a row");
        assert_eq!(second["actor_id"], Value::Null);
        assert_eq!(second["changes"], Value::Null);
        assert_eq!(
            second["workspace_id"], "org_2abc",
            "an unknown org id stays"
        );
        for row in [&first, &second] {
            check_row(&schema, row).expect("fits");
        }
        let batch = rows_to_batch(&schema, &[first, second]).expect("a batch");
        assert_eq!(batch.num_rows(), 2);
    }

    #[test]
    fn a_message_that_is_no_event_has_no_row() {
        let none = HashMap::new();
        assert!(row_of(b"not json", &none).is_err());
        assert!(row_of(b"[1]", &none).is_err());
        for (path, value) in [
            ("id", json!("")),
            ("entityType", json!("")),
            ("entityId", json!("")),
            ("action", json!("")),
        ] {
            let mut event = opportunity_won();
            event[path] = value;
            let error = row_of(&message(&event), &none).expect_err("refused");
            assert!(error.contains("has no"), "{error}");
        }
        // A field of the wrong type: the message doesn't parse.
        let mut event = opportunity_won();
        event["entityId"] = Value::Null;
        assert!(row_of(&message(&event), &none).is_err());
        event = opportunity_won();
        event["metadata"]["workspaceId"] = json!("");
        assert!(row_of(&message(&event), &none).is_err());
        event = opportunity_won();
        event["metadata"]["timestamp"] = json!("yesterday");
        let error = row_of(&message(&event), &none).expect_err("refused");
        assert!(error.contains("RFC 3339"), "{error}");
    }

    #[test]
    fn the_feed_is_the_hub_under_the_registry_s_name() {
        let config = super::super::config::ConsumeConfig::from_lookup(|name| match name {
            "DATABASE_URL_MASTER" => Some("postgres://master".to_owned()),
            "NATS_URL" => Some("nats://nats:4222".to_owned()),
            _ => None,
        })
        .expect("valid");
        let feed = feed(&config);
        assert_eq!(feed.stream, "ENTITY_EVENTS");
        assert_eq!(feed.subject, "entity-events.>");
        assert_eq!(feed.durable, "analytics");
        assert_eq!(feed.table.to_string(), "analytics.entity_events_v1");
        let spec = super::super::lake_writer::spec(
            &feed,
            &super::super::lake_writer::WriterSettings::default(),
        );
        assert_eq!(
            weldsuite_adapters_oss::dead_letter_subject(&spec, "entity-events.opportunity.updated"),
            "entity-events-dlq.analytics.opportunity.updated"
        );
        assert!(
            weldsuite_subscribers::SUBSCRIBERS
                .iter()
                .any(|sub| sub.id == ANALYTICS && sub.ported)
        );
    }
}
