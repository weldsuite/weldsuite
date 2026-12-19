use std::collections::{BTreeMap, BTreeSet};

use sea_orm::sea_query::{PostgresQueryBuilder, Query};
use sea_orm::{DbBackend, Value as DbValue};
use serde_json::json;
use weldsuite_catalogs::entity_events;

use super::*;

fn catalog() -> BTreeSet<&'static str> {
    entity_events::ALL
        .iter()
        .map(|(entity_type, _)| *entity_type)
        .collect()
}

#[test]
fn every_catalog_entity_type_is_snapshotted_or_skipped_with_a_reason() {
    let catalog = catalog();
    let mut problems = Vec::new();
    for entity_type in &catalog {
        match (
            !tables_of(entity_type).is_empty(),
            skipped(entity_type).is_some(),
        ) {
            (true, true) => problems.push(format!("{entity_type}: both mapped and skipped")),
            (false, false) => problems.push(format!(
                "{entity_type}: neither mapped (TABLES) nor skipped with a reason (SKIPPED)"
            )),
            _ => {}
        }
    }
    for entity_type in TABLES
        .iter()
        .map(|table| table.entity_type)
        .chain(SKIPPED.iter().map(|(entity_type, _)| *entity_type))
    {
        if !catalog.contains(entity_type) {
            problems.push(format!("{entity_type}: not in the entity event catalog"));
        }
    }
    let mut seen = BTreeSet::new();
    for (entity_type, _) in SKIPPED {
        if !seen.insert(*entity_type) {
            problems.push(format!("{entity_type}: skipped twice"));
        }
    }
    // A type's tables are next to each other, each once: a run finishes a
    // type when it has read its last table.
    let mut finished = BTreeSet::new();
    let mut pairs = BTreeSet::new();
    for (i, table) in TABLES.iter().enumerate() {
        if !pairs.insert((table.entity_type, table.table_name())) {
            problems.push(format!(
                "{} maps {} twice",
                table.entity_type,
                table.table_name()
            ));
        }
        if finished.contains(table.entity_type) {
            problems.push(format!(
                "{}: its tables are not next to each other",
                table.entity_type
            ));
        }
        if TABLES
            .get(i + 1)
            .is_none_or(|next| next.entity_type != table.entity_type)
        {
            finished.insert(table.entity_type);
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn every_table_reads_a_text_id_and_the_columns_its_conditions_name() {
    let schema: BTreeMap<&str, Vec<&str>> = weldsuite_schema::tenant::tables()
        .into_iter()
        .map(|table| {
            (
                table.ddl.name,
                table.columns.iter().map(|column| column.name).collect(),
            )
        })
        .collect();
    for table in TABLES {
        let at = format!("{} ({})", table.entity_type, table.table_name());
        let id = table.columns().into_iter().find(|(name, _)| *name == "id");
        assert!(
            matches!(
                id,
                Some((
                    _,
                    ColumnType::String(_) | ColumnType::Text | ColumnType::Char(_)
                ))
            ),
            "{at}: no text id column"
        );
        for only in table.conditions() {
            assert!(
                table.has_column(only.column()),
                "{at}: no column {}",
                only.column()
            );
            if let Only::In {
                table: other,
                key,
                live,
                ..
            } = only
            {
                let columns = schema
                    .get(other)
                    .unwrap_or_else(|| panic!("{at}: no tenant table {other}"));
                assert!(columns.contains(key), "{at}: {other} has no {key}");
                assert!(
                    !live || columns.contains(&"deleted_at"),
                    "{at}: {other} has no deleted_at"
                );
            }
        }
        assert!(table.read_columns().contains(&"id"), "{at}");
        table
            .select(Some("x_1"), Some(PAGE_SIZE))
            .unwrap_or_else(|error| panic!("{at}: {error}"));
    }
}

#[test]
fn types_that_share_a_table_each_take_their_own_rows() {
    let mut by_table: BTreeMap<&str, Vec<&SnapshotTable>> = BTreeMap::new();
    for table in TABLES {
        by_table.entry(table.table_name()).or_default().push(table);
    }
    for (name, tables) in by_table.into_iter().filter(|(_, tables)| tables.len() > 1) {
        // Two types may take the same rows only when both are published for
        // them (a subset, as `accounting_entity` of `legal_entity`); never
        // twice the same rows, which is an alias.
        let distinct: BTreeSet<String> = tables
            .iter()
            .map(|table| format!("{:?}", table.conditions()))
            .collect();
        assert_eq!(
            distinct.len(),
            tables.len(),
            "{name} is mapped by {:?} with the same conditions: make one an alias",
            tables
                .iter()
                .map(|table| table.entity_type)
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn an_alias_names_a_type_that_is_snapshotted() {
    for (entity_type, skip) in SKIPPED {
        if let Skip::AliasOf(other) = skip {
            assert!(
                !tables_of(other).is_empty(),
                "{entity_type} is an alias of {other}, which is not in TABLES"
            );
        }
        assert!(skip.reason().len() > 20, "{entity_type}: say why");
    }
}

#[test]
fn a_type_can_have_its_records_in_several_tables() {
    let tables: Vec<&str> = tables_of("voip_registration")
        .iter()
        .map(|table| table.table_name())
        .collect();
    assert_eq!(
        tables,
        [
            "voip_registration_identities",
            "voip_registration_addresses",
            "voip_registration_documents"
        ]
    );
}

#[test]
fn no_table_reads_a_name_an_address_or_free_text() {
    const NEVER: &[&str] = &[
        "name",
        "first_name",
        "last_name",
        "full_name",
        "display_name",
        "email",
        "phone",
        "address",
        "street",
        "city",
        "postal_code",
        "subject",
        "title",
        "body",
        "body_html",
        "body_text",
        "description",
        "notes",
        "note",
        "content",
        "message",
        "comment",
        "reason",
        "password_hash",
        "secret",
        "token",
        "api_key",
        "iban",
        "salary",
        "date_of_birth",
        "birth_date",
    ];
    for table in TABLES {
        for column in table.read_columns() {
            assert!(
                !NEVER.contains(&column),
                "{} ({}) reads {column}",
                table.entity_type,
                table.table_name()
            );
        }
    }
}

#[test]
fn a_page_reads_the_reportable_columns_of_live_rows_after_the_last_id() {
    let tables = tables_of("opportunity");
    let [table] = tables.as_slice() else {
        panic!("opportunity has one table: {tables:?}");
    };
    assert_eq!(table.table_name(), "crm_opportunities");
    let columns = table.read_columns();
    for kept in [
        "id",
        "status",
        "amount",
        "currency",
        "owner_id",
        "stage_id",
        "created_at",
    ] {
        assert!(columns.contains(&kept), "{kept} is read");
    }
    for dropped in ["name", "description", "customer_name", "deleted_at_reason"] {
        assert!(!columns.contains(&dropped), "{dropped} is not read");
    }
    let statement = DbBackend::Postgres.build(
        &table
            .select(Some("opp_1"), Some(PAGE_SIZE))
            .expect("a statement"),
    );
    let sql = &statement.sql;
    for part in [
        r#"SELECT "crm_opportunities"."id" AS "id", jsonb_build_object('id', "crm_opportunities"."id","#,
        r#"'amount', CAST("crm_opportunities"."amount" AS text)"#,
        r#"'status', "crm_opportunities"."status""#,
        r#"FROM "crm_opportunities" WHERE "crm_opportunities"."deleted_at" IS NULL AND "crm_opportunities"."id" > $1"#,
        r#"ORDER BY "crm_opportunities"."id" ASC LIMIT $2"#,
    ] {
        assert!(sql.contains(part), "{part}\nnot in\n{sql}");
    }
    assert!(!sql.contains(r#""name""#), "{sql}");
    assert!(!sql.contains(r#""description""#), "{sql}");
    let values = statement.values.expect("values").0;
    assert_eq!(
        values,
        vec![
            DbValue::String(Some("opp_1".to_owned())),
            DbValue::BigUnsigned(Some(PAGE_SIZE))
        ]
    );
    // The whole table, for a count: no order, limit or cursor.
    let all = DbBackend::Postgres.build(&table.select(None, None).expect("a statement"));
    assert!(
        !all.sql.contains(" > $1") && !all.sql.contains("LIMIT"),
        "{}",
        all.sql
    );
}

/// The `where` of `entity_type`'s only table, its values inlined.
fn where_of(entity_type: &str) -> String {
    let tables = tables_of(entity_type);
    let [table] = tables.as_slice() else {
        panic!("{entity_type} has one table: {tables:?}");
    };
    let sql = table
        .select(None, None)
        .expect("a statement")
        .to_string(PostgresQueryBuilder);
    sql.split_once(" WHERE ")
        .map_or_else(String::new, |(_, condition)| condition.to_owned())
}

#[test]
fn conditions_take_one_type_s_rows_of_a_shared_table() {
    for (entity_type, condition) in [
        (
            "payment_batch",
            r#""payment_runs"."deleted_at" IS NULL AND CAST("payment_runs"."method" AS text) = 'sepa'"#,
        ),
        (
            "payment_run",
            r#"("payment_runs"."method" IS NULL OR CAST("payment_runs"."method" AS text) <> 'sepa')"#,
        ),
        (
            "sequence",
            r#"jsonb_exists(CAST("workflows"."tags" AS jsonb), '__type:sequence')"#,
        ),
        (
            "workflow",
            r#"("workflows"."tags" IS NULL OR (NOT jsonb_exists(CAST("workflows"."tags" AS jsonb), '__type:sequence')))"#,
        ),
        (
            "accounting_question",
            r#""chat_messages"."parent_id" IS NULL AND jsonb_exists(CAST("chat_messages"."metadata" AS jsonb), 'question')"#,
        ),
        (
            "accounting_entity",
            r#""entities"."id" IN (SELECT "accounting_entity_settings"."entity_id" FROM "accounting_entity_settings")"#,
        ),
        (
            "doc",
            r#""docs"."file_id" IN (SELECT "files"."id" FROM "files" WHERE "files"."deleted_at" IS NULL)"#,
        ),
    ] {
        let sql = where_of(entity_type);
        assert!(
            sql.contains(condition),
            "{entity_type}: {condition}\nnot in\n{sql}"
        );
    }
    // Every condition reads its type's table.
    for table in TABLES {
        let sql = table
            .select(None, None)
            .expect("a statement")
            .to_string(PostgresQueryBuilder);
        for only in table.conditions() {
            let column = format!(r#""{}"."{}""#, table.table_name(), only.column());
            assert!(
                sql.contains(&column),
                "{}: {column} not in {sql}",
                table.entity_type
            );
        }
    }
}

#[test]
fn records_of_people_and_custom_fields_read_only_ids_times_and_statuses() {
    for entity_type in [
        "hr_employee",
        "hr_absence",
        "hr_leave_request",
        "hr_payslip",
    ] {
        for table in tables_of(entity_type) {
            for column in table.read_columns() {
                let kind = history::field_kind(entity_type, column);
                assert!(
                    matches!(
                        kind,
                        Some(
                            history::FieldKind::Id
                                | history::FieldKind::Ids
                                | history::FieldKind::Time
                        )
                    ) || column == "status"
                        || column == "stage"
                        || column.ends_with("_status")
                        || column.ends_with("_stage"),
                    "{entity_type} reads {column} ({kind:?})"
                );
            }
        }
    }
}

#[test]
fn many_reportable_columns_are_joined_from_several_objects() {
    let names: Vec<String> = (0..120).map(|i| format!("c{i}_count")).collect();
    let fields: Vec<(&str, Expr)> = names
        .iter()
        .map(|name| (name.as_str(), Expr::col(Alias::new(name.as_str()))))
        .collect();
    let sql = Query::select()
        .expr(json_object(&fields))
        .to_string(PostgresQueryBuilder);
    assert_eq!(sql.matches("jsonb_build_object(").count(), 3, "{sql}");
    assert_eq!(sql.matches(" || ").count(), 2, "{sql}");
    assert!(sql.contains("'c119_count', \"c119_count\""), "{sql}");
    let empty = Query::select()
        .expr(json_object(&[]))
        .to_string(PostgresQueryBuilder);
    assert_eq!(empty, "SELECT jsonb_build_object()");
}

#[test]
fn a_record_becomes_a_snapshot_row_with_only_its_reportable_fields() {
    let record = Record {
        id: "opp_lz3k9q2ab4x7c1d2".to_owned(),
        // As a page reads it: Postgres's JSON of the columns.
        fields: json!({
            "id": "opp_lz3k9q2ab4x7c1d2",
            "status": "open",
            "amount": "1250.50",
            "currency": "EUR",
            "owner_id": "user_2NfXa8b9c0d1e2f3",
            "probability": 40,
            "is_won": false,
            "created_at": "2026-11-02T09:30:00.123456+00:00",
            "close_date": "2026-12-31",
            // Never read; and were it, never kept.
            "name": "Big deal with Jan",
            "contact_email": "jan@example.com",
            "stage_id": "Jan Jansen",
        }),
    };
    let row = history_row(
        "ws_lz3k9q2ab4x7",
        "opportunity",
        &record,
        "2026-12-19T10:00:00.000Z",
    );
    let data: Value = serde_json::from_str(row["data"].as_str().expect("JSON text")).expect("JSON");
    assert_eq!(
        data,
        json!({
            "id": "opp_lz3k9q2ab4x7c1d2",
            "status": "open",
            "amount_minor": 125_050,
            "currency": "EUR",
            "owner_id": "user_2NfXa8b9c0d1e2f3",
            "probability": 40,
            "is_won": false,
            "created_at": "2026-11-02T09:30:00.123456+00:00",
            "close_date": "2026-12-31",
        })
    );
    let mut row = row;
    row["data"] = Value::Null;
    assert_eq!(
        row,
        json!({
            "event_id": "snapshot:opportunity:opp_lz3k9q2ab4x7c1d2",
            "workspace_id": "ws_lz3k9q2ab4x7",
            "app": "weldcrm",
            "entity_type": "opportunity",
            "entity_id": "opp_lz3k9q2ab4x7c1d2",
            "action": "snapshot",
            "occurred_at": "2026-12-19T10:00:00.000Z",
            "actor_id": null,
            "source": "system",
            "data": null,
            "changes": null,
        })
    );
}

#[test]
fn a_record_with_nothing_reportable_still_has_a_row() {
    let record = Record {
        id: "x_1".to_owned(),
        fields: Value::Null,
    };
    let row = history_row("ws_1", "opportunity", &record, "2026-12-19T10:00:00.000Z");
    assert_eq!(row["data"], "{}");
    assert_eq!(row["entity_id"], "x_1");
}
