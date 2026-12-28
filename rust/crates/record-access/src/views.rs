//! What a record says of itself where another module shows it: its title, a
//! short subtitle and its status, for the cards on a board and the chips in
//! a document.
//!
//! Such a card or chip only names a record; who may see what it says is the
//! record's own rule ([`visible_records`]), applied for each viewer. A record
//! the viewer may not see, or that is gone, is `null`.

use std::collections::HashMap;

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_schema::tenant::{
    companies, crm_opportunities, helpdesk_tickets, people, projects, tasks,
};

use crate::{Can, RecordType, in_ids, visible_records};

/// The records a card or chip can show, by the name its reference stores.
const KINDS: [(&str, RecordType); 6] = [
    ("task", RecordType::Task),
    ("project", RecordType::Project),
    ("company", RecordType::Company),
    ("person", RecordType::Person),
    ("opportunity", RecordType::Opportunity),
    ("ticket", RecordType::Ticket),
];

/// Most records one request asks for.
const MAX_REFS: usize = 500;

/// A reference to a record: its kind (one of [`KINDS`]) and id.
pub type RecordRef = (String, String);

/// `{ refs: [{ kind, id }] }`, 1 to 500 of them.
pub fn read_refs(issues: &mut Issues, body: &Map<String, Value>) -> Vec<RecordRef> {
    let kinds = KINDS.map(|(kind, _)| kind);
    issues
        .list(
            body,
            "refs",
            Presence::Required,
            Some(1),
            Some(MAX_REFS),
            |issues, item| {
                let fields = issues.object(item)?;
                let kind = issues
                    .choice(fields, "kind", Presence::Required, &kinds)
                    .into_option();
                let id = issues
                    .text_with(
                        fields,
                        "id",
                        Presence::Required,
                        Text::length(Some(1), Some(255)),
                    )
                    .into_option();
                Some((kind?, id?))
            },
        )
        .into_option()
        .unwrap_or_default()
}

/// A record's id and what it shows: title, subtitle, status.
type Fields = (String, Option<String>, Option<String>, Option<String>);

/// Views of `refs`, keyed `kind:id`; `null` for a record the user may not
/// see or that is gone.
///
/// # Errors
///
/// The database's.
pub async fn record_views(
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    refs: &[RecordRef],
) -> Result<Map<String, Value>, DbErr> {
    let mut out = Map::new();
    let mut by_kind: HashMap<&str, Vec<String>> = HashMap::new();
    for (kind, id) in refs {
        out.insert(format!("{kind}:{id}"), Value::Null);
        by_kind.entry(kind).or_default().push(id.clone());
    }
    for (kind, record) in KINDS {
        let Some(ids) = by_kind.get(kind) else {
            continue;
        };
        let visible: Vec<String> = visible_records(record, db, user_id, can, ids)
            .await?
            .into_iter()
            .collect();
        if visible.is_empty() {
            continue;
        }
        for (id, title, subtitle, status) in fields(record, db, &visible).await? {
            out.insert(
                format!("{kind}:{id}"),
                json!({ "title": title, "subtitle": subtitle, "status": status }),
            );
        }
    }
    Ok(out)
}

/// The fields of live records already known to be visible.
async fn fields(record: RecordType, db: &PgPool, ids: &[String]) -> Result<Vec<Fields>, DbErr> {
    match record {
        RecordType::Task => {
            type Row = (String, Option<String>, Option<i32>, Option<String>);
            let rows: Vec<Row> = tasks::Entity::find()
                .select_only()
                .columns([
                    tasks::Column::Id,
                    tasks::Column::Title,
                    tasks::Column::Number,
                    tasks::Column::Status,
                ])
                .filter(in_ids(tasks::Column::Id, ids))
                .into_tuple()
                .all(&orm(db))
                .await?;
            Ok(rows
                .into_iter()
                .map(|(id, title, number, status)| {
                    let number = number.filter(|n| *n != 0).map(|n| format!("#{n}"));
                    (id, title, number, status)
                })
                .collect())
        }
        RecordType::Project => {
            use projects::Column;
            columns::<projects::Entity>(
                db,
                ids,
                Column::Id,
                [Column::Name, Column::Code, Column::Status],
            )
            .await
        }
        RecordType::Company => {
            use companies::Column;
            columns::<companies::Entity>(
                db,
                ids,
                Column::Id,
                [Column::DisplayName, Column::Email, Column::Status],
            )
            .await
        }
        RecordType::Person => {
            let rows: Vec<(String, Option<String>, Option<String>)> = people::Entity::find()
                .select_only()
                .columns([
                    people::Column::Id,
                    people::Column::DisplayName,
                    people::Column::Email,
                ])
                .filter(in_ids(people::Column::Id, ids))
                .into_tuple()
                .all(&orm(db))
                .await?;
            Ok(rows
                .into_iter()
                .map(|(id, name, email)| (id, name, email, None))
                .collect())
        }
        RecordType::Opportunity => opportunities(db, ids).await,
        RecordType::Ticket => {
            use helpdesk_tickets::Column;
            columns::<helpdesk_tickets::Entity>(
                db,
                ids,
                Column::Id,
                [Column::Subject, Column::TicketNumber, Column::Status],
            )
            .await
        }
        // Not one of `KINDS`.
        _ => Ok(Vec::new()),
    }
}

/// The id, title, subtitle and status of a table whose three are text columns.
async fn columns<E: EntityTrait>(
    db: &PgPool,
    ids: &[String],
    id: E::Column,
    shown: [E::Column; 3],
) -> Result<Vec<Fields>, DbErr> {
    E::find()
        .select_only()
        .column(id)
        .columns(shown)
        .filter(in_ids(id, ids))
        .into_tuple()
        .all(&orm(db))
        .await
}

/// An opportunity's subtitle is its amount, when it has one.
async fn opportunities(db: &PgPool, ids: &[String]) -> Result<Vec<Fields>, DbErr> {
    use crm_opportunities::Column;
    let rows: Vec<Fields> = crm_opportunities::Entity::find()
        .select_only()
        .columns([Column::Id, Column::Name])
        // `amount::text`: the numeric as Postgres prints it.
        .column_as(
            Expr::from(Func::cast_as(
                Expr::col((crm_opportunities::Entity, Column::Amount)),
                "text",
            )),
            "amount",
        )
        .column(Column::Status)
        .filter(in_ids(Column::Id, ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, amount, status)| {
            let amount = amount.filter(|a| a.trim().parse::<f64>().is_ok_and(|n| n != 0.0));
            (id, name, amount, status)
        })
        .collect())
}
