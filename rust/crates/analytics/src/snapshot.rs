//! The starting snapshot of the app analytics history (ADR EVT-023; plan
//! `weldsuite-documentation/plans/app-analytics.md`, "History in the
//! lakehouse"): one `snapshot` row per record a workspace already has, so its
//! history in `analytics.entity_events_v1` starts from a known state instead
//! of from the first change each record happens to get. Without it, a record
//! made before recording started and not touched since has no state in the
//! history at all, and a trend chart can't count it.
//!
//! `weldsuite admin analytics snapshot <workspace>` runs it, once per
//! workspace, throttled; it is never a timer (AGENTS.md, "Never wake tenant
//! databases on a timer"). This module is what it reads:
//!
//! - [`TABLES`]: which tenant table holds each entity type's records, and
//!   [`SKIPPED`]: every other type of the entity event catalog, each with
//!   why. A test checks that every catalog type is in exactly one of them.
//! - [`SnapshotTable::page`]: a page of one type's live records, by id.
//! - [`history_row`]: a record as a row of the history table.
//!
//! A page reads only a record's id and the columns the history's allow-list
//! could keep (`weldsuite_events::history::field_kind`), put into one JSON
//! object by Postgres (`jsonb_build_object`). Names, e-mail addresses, bodies
//! and other free text are never read, so the snapshot is light on the tenant
//! database and can't leak them. The object then goes through the same
//! `history::reportable` as an event's data, which also checks each value's
//! shape. Column names are `snake_case`, as the history stores field names.
//!
//! A soft-deleted row (`deleted_at` set) is no record. Rows are read in pages
//! by id (`id > last` order by id): short queries on the primary key, no long
//! transaction.

mod tables;

use sea_orm::sea_query::{Alias, BinOper, Expr, ExprTrait, Func, Order, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, ColumnType, ConnectionTrait, DbBackend, DbErr, EntityTrait, IdenStatic, Iterable,
};
use serde_json::{Value, json};
use weldsuite_events::history;

pub use tables::{SKIPPED, TABLES};

/// Records read per page unless the command says otherwise.
pub const PAGE_SIZE: u64 = 500;

/// Pairs one `jsonb_build_object` call takes at most (Postgres allows 100
/// arguments); a table with more reportable columns joins several with `||`.
const MAX_PAIRS: usize = 50;

/// What a snapshot row says happened: the record as it was when it was read.
pub use weldsuite_events::history::SNAPSHOT_ACTION;

/// The `source` of a snapshot row.
pub const SNAPSHOT_SOURCE: &str = "system";

/// Which rows of a table are one type's records, when not all of them are
/// (the table holds more than one type's records, or rows that are no
/// record of the type).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Only {
    /// `<column> is null`.
    Null(&'static str),
    /// `<column> is not null`.
    NotNull(&'static str),
    /// `<column> = '<value>'` (the column read as text, so an enum matches).
    Is(&'static str, &'static str),
    /// `<column>` is not `'<value>'`, or null.
    IsNot(&'static str, &'static str),
    /// The JSON column `<column>` has the key, or the array the string,
    /// `'<key>'` (Postgres's `?`).
    HasKey(&'static str, &'static str),
    /// The JSON column `<column>` is null or has no `'<key>'`.
    LacksKey(&'static str, &'static str),
    /// `<column> in (select <key> from <table>)`: a row of `<table>` names
    /// it. `live` adds `where deleted_at is null` to the inner select.
    In {
        column: &'static str,
        table: &'static str,
        key: &'static str,
        live: bool,
    },
}

impl Only {
    /// The column of the type's table the condition reads.
    #[must_use]
    pub const fn column(self) -> &'static str {
        match self {
            Self::Null(column)
            | Self::NotNull(column)
            | Self::Is(column, _)
            | Self::IsNot(column, _)
            | Self::HasKey(column, _)
            | Self::LacksKey(column, _)
            | Self::In { column, .. } => column,
        }
    }
}

/// Why a catalog entity type has no snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    /// The same records are published as another type, which the snapshot
    /// writes them under. The other type is in [`TABLES`].
    AliasOf(&'static str),
    /// Settings: one row of configuration per workspace or app, not a record
    /// a history metric counts; where they are.
    Settings(&'static str),
    /// No tenant table holds the type's records; where they are instead.
    NotInTheTenant(&'static str),
    /// No table holds the records any more, or never did: what.
    NoTable(&'static str),
    /// The events are about something that is not a record of its own (an
    /// action on another type's records, a file); what.
    NoRecords(&'static str),
    /// The events name a record by something other than its table's `id`,
    /// which a page by id can't give; what.
    OtherId(&'static str),
    /// Nothing publishes the type today, so its history would be a starting
    /// state no change ever follows; why. Map it once something does: a run
    /// snapshots a type it hasn't done before.
    Unpublished(&'static str),
    /// The records are a person's own, and their events say no more than the
    /// id: a snapshot would show the rest to everyone who reads analytics.
    Private(&'static str),
}

impl Skip {
    /// Why, in words.
    #[must_use]
    pub fn reason(self) -> String {
        match self {
            Self::AliasOf(other) => format!("its records are snapshotted as {other}"),
            Self::Settings(place) => format!("settings, not records: {place}"),
            Self::NotInTheTenant(place) => format!("not in the tenant database: {place}"),
            Self::NoTable(what) => format!("no table: {what}"),
            Self::NoRecords(what) => format!("no records of its own: {what}"),
            Self::OtherId(what) => format!("its events name records by another id: {what}"),
            Self::Unpublished(why) => format!("nothing publishes it today: {why}"),
            Self::Private(what) => format!("private to a person: {what}"),
        }
    }
}

/// One record as a page reads it: its id, and its reportable columns as a
/// JSON object.
#[derive(Debug, Clone, PartialEq)]
pub struct Record {
    pub id: String,
    pub fields: Value,
}

type SelectFn =
    fn(&'static str, &'static [Only], Option<&str>, Option<u64>) -> Result<SelectStatement, DbErr>;

/// An entity type's tenant table, behind function pointers so [`TABLES`] can
/// be a `const` list:
/// `SnapshotTable::of::<tenant::crm_opportunities::Entity>("opportunity")`.
/// A type whose records are in several tables has one per table.
#[derive(Clone, Copy)]
pub struct SnapshotTable {
    /// The catalog entity type its rows are written under.
    pub entity_type: &'static str,
    only: &'static [Only],
    select: SelectFn,
    table_name: fn() -> &'static str,
    columns: fn() -> Vec<(&'static str, ColumnType)>,
}

impl std::fmt::Debug for SnapshotTable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SnapshotTable")
            .field("entity_type", &self.entity_type)
            .field("table", &self.table_name())
            .field("only", &self.only)
            .finish_non_exhaustive()
    }
}

impl SnapshotTable {
    /// Every live row of `E`'s table is a record of `entity_type`.
    #[must_use]
    pub const fn of<E: EntityTrait>(entity_type: &'static str) -> Self {
        Self {
            entity_type,
            only: &[],
            select: select_statement::<E>,
            table_name: table_name::<E>,
            columns: columns::<E>,
        }
    }

    /// Only the live rows that match every one of `only` are.
    #[must_use]
    pub const fn only(self, only: &'static [Only]) -> Self {
        Self { only, ..self }
    }

    /// The tenant table.
    #[must_use]
    pub fn table_name(&self) -> &'static str {
        (self.table_name)()
    }

    /// Which rows are this type's, when not all of them.
    #[must_use]
    pub const fn conditions(&self) -> &'static [Only] {
        self.only
    }

    /// The table's columns and their types.
    #[must_use]
    pub fn columns(&self) -> Vec<(&'static str, ColumnType)> {
        (self.columns)()
    }

    /// Whether the table has the column `name`.
    #[must_use]
    pub fn has_column(&self, name: &str) -> bool {
        self.columns().iter().any(|(column, _)| *column == name)
    }

    /// The columns a page reads into a record's fields: those the history's
    /// allow-list could keep of this type.
    #[must_use]
    pub fn read_columns(&self) -> Vec<&'static str> {
        self.columns()
            .into_iter()
            .map(|(name, _)| name)
            .filter(|name| history::field_kind(self.entity_type, name).is_some())
            .collect()
    }

    /// `select id, jsonb_build_object(…) as fields from t where deleted_at is
    /// null [and <only>] [and id > after] order by id [limit n]`.
    ///
    /// # Errors
    ///
    /// When the table has no `id` column, or no column `only` names.
    pub fn select(
        &self,
        after: Option<&str>,
        limit: Option<u64>,
    ) -> Result<SelectStatement, DbErr> {
        (self.select)(self.entity_type, self.only, after, limit)
    }

    /// Up to `limit` live records with ids after `after`, by id.
    ///
    /// # Errors
    ///
    /// When the statement can't be built or the database fails.
    pub async fn page<C: ConnectionTrait>(
        &self,
        db: &C,
        after: Option<&str>,
        limit: u64,
    ) -> Result<Vec<Record>, DbErr> {
        let select = self.select(after, Some(limit))?;
        let rows = db.query_all_raw(DbBackend::Postgres.build(&select)).await?;
        rows.iter()
            .map(|row| {
                Ok(Record {
                    id: row.try_get("", "id")?,
                    fields: row.try_get("", "fields")?,
                })
            })
            .collect()
    }

    /// How many live records the type has.
    ///
    /// # Errors
    ///
    /// When the statement can't be built or the database fails.
    pub async fn count<C: ConnectionTrait>(&self, db: &C) -> Result<i64, DbErr> {
        let select = self.select(None, None)?;
        let row = db
            .query_one_raw(weldsuite_db::record::count_statement(&select))
            .await?
            .ok_or_else(|| DbErr::RecordNotFound("count".to_owned()))?;
        row.try_get("", "count")
    }
}

/// The tables holding `entity_type`'s records; none when it is skipped.
#[must_use]
pub fn tables_of(entity_type: &str) -> Vec<&'static SnapshotTable> {
    TABLES
        .iter()
        .filter(|table| table.entity_type == entity_type)
        .collect()
}

/// Why `entity_type` has no snapshot, if it is skipped.
#[must_use]
pub fn skipped(entity_type: &str) -> Option<Skip> {
    SKIPPED
        .iter()
        .find(|(skipped, _)| *skipped == entity_type)
        .map(|(_, skip)| *skip)
}

/// A snapshot row's `event_id`: the same on every run, so a record written
/// twice (a run again after one that failed half way) can be told apart from
/// a change.
#[must_use]
pub fn snapshot_event_id(entity_type: &str, entity_id: &str) -> String {
    format!("{SNAPSHOT_ACTION}:{entity_type}:{entity_id}")
}

/// `record` of `entity_type` as a row of `analytics.entity_events_v1`, as of
/// `occurred_at` (RFC 3339: when its page was read). Its `data` holds what
/// the allow-list keeps of its fields, as an event's would.
#[must_use]
pub fn history_row(
    workspace_id: &str,
    entity_type: &str,
    record: &Record,
    occurred_at: &str,
) -> Value {
    let kept = history::reportable(entity_type, &record.fields, None);
    json!({
        "event_id": snapshot_event_id(entity_type, &record.id),
        "workspace_id": workspace_id,
        "app": history::app_of(entity_type),
        "entity_type": entity_type,
        "entity_id": record.id,
        "action": SNAPSHOT_ACTION,
        "occurred_at": occurred_at,
        "actor_id": Value::Null,
        "source": SNAPSHOT_SOURCE,
        "data": serde_json::to_string(&kept.data).unwrap_or_else(|_| "{}".to_owned()),
        "changes": Value::Null,
    })
}

fn table_name<E: EntityTrait>() -> &'static str {
    E::default().table_name()
}

fn columns<E: EntityTrait>() -> Vec<(&'static str, ColumnType)> {
    E::Column::iter()
        .map(|column| (column.as_str(), column.def().get_column_type().clone()))
        .collect()
}

fn column<E: EntityTrait>(name: &str) -> Option<E::Column> {
    E::Column::iter().find(|column| column.as_str() == name)
}

/// [`SnapshotTable::select`] for the entity `E`.
fn select_statement<E: EntityTrait>(
    entity_type: &'static str,
    only: &'static [Only],
    after: Option<&str>,
    limit: Option<u64>,
) -> Result<SelectStatement, DbErr> {
    let table = E::default();
    let name = table.table_name();
    let at = |column: E::Column| Expr::col((table, column));
    let id = column::<E>("id").ok_or_else(|| DbErr::Custom(format!("{name} has no id column")))?;
    let fields = E::Column::iter()
        .filter(|column| history::field_kind(entity_type, column.as_str()).is_some())
        .map(|column| {
            let value = match column.def().get_column_type() {
                // Exact, as the API sends amounts: `"1234.50"`, never a float.
                ColumnType::Decimal(_) | ColumnType::Money(_) => at(column).cast_as("text"),
                _ => at(column),
            };
            (column.as_str(), value)
        })
        .collect::<Vec<_>>();
    let mut select = Query::select();
    select
        .from(table.table_ref())
        .expr_as(at(id), Alias::new("id"))
        .expr_as(json_object(&fields), Alias::new("fields"));
    if let Some(deleted_at) = column::<E>("deleted_at") {
        select.and_where(at(deleted_at).is_null());
    }
    for only in only {
        let column = column::<E>(only.column())
            .ok_or_else(|| DbErr::Custom(format!("{name} has no column {}", only.column())))?;
        select.and_where(condition(at(column), *only));
    }
    if let Some(after) = after {
        select.and_where(at(id).gt(after));
    }
    select.order_by((table, id), Order::Asc);
    if let Some(limit) = limit {
        select.limit(limit);
    }
    Ok(select)
}

/// `only` on `column`, the type's table's column it names.
fn condition(column: Expr, only: Only) -> Expr {
    match only {
        Only::Null(_) => column.is_null(),
        Only::NotNull(_) => column.is_not_null(),
        Only::Is(_, value) => column.cast_as("text").eq(value),
        Only::IsNot(_, value) => column
            .clone()
            .is_null()
            .or(column.cast_as("text").ne(value)),
        Only::HasKey(_, key) => has_key(column, key),
        Only::LacksKey(_, key) => column.clone().is_null().or(has_key(column, key).not()),
        Only::In {
            table, key, live, ..
        } => {
            let mut inner = Query::select();
            inner
                .column((Alias::new(table), Alias::new(key)))
                .from(Alias::new(table));
            if live {
                inner.and_where(Expr::col((Alias::new(table), Alias::new("deleted_at"))).is_null());
            }
            column.in_subquery(inner)
        }
    }
}

/// `jsonb_exists(<column>::jsonb, '<key>')`: Postgres's `?`, which a
/// placeholder-binding driver can't take as an operator.
fn has_key(column: Expr, key: &'static str) -> Expr {
    Func::cust("jsonb_exists")
        .arg(column.cast_as("jsonb"))
        .arg(key)
        .into()
}

/// `jsonb_build_object('a', a, 'b', b, …) || jsonb_build_object(…)`: the
/// names are the entities' column names (`snake_case` identifiers), so they
/// are written as literals.
fn json_object(fields: &[(&str, Expr)]) -> Expr {
    let call = |pairs: &[(&str, Expr)]| -> Expr {
        let mut call = Func::cust("jsonb_build_object");
        for (name, value) in pairs {
            debug_assert!(name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
            call = call.arg(Expr::cust(format!("'{name}'"))).arg(value.clone());
        }
        call.into()
    };
    let mut objects = fields.chunks(MAX_PAIRS).map(call);
    let first = objects.next().unwrap_or_else(|| call(&[]));
    objects.fold(first, |all, next| all.binary(BinOper::Custom("||"), next))
}

#[cfg(test)]
mod tests;
