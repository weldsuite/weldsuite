//! Rows out of a database into a dump, and back: `COPY … TO STDOUT` cut
//! into gzipped parts, and `COPY … FROM STDIN` from them, each part checked
//! against its checksum and row count first. Plus what a load needs around
//! it: foreign keys lifted and put back, triggers quiet, sequences carried
//! over, materialized views refreshed, and where a database stands in this
//! build's migration journal.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::io::{Read as _, Write as _};
use std::sync::{LazyLock, Mutex, PoisonError};

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use futures_util::StreamExt as _;
use sha2::{Digest as _, Sha256};
use sqlx::PgConnection;
use weldsuite_migrations::{Folder, Journal, check_journal};

use crate::manifest::{PART_BYTES, Part, SESSION, Sequence, Table};
use crate::sql;
use crate::store::Store;
use crate::{DumpError, DumpResult};

/// The migration runner's bookkeeping in a tenant database: never dumped,
/// never emptied (the database it loads into has its own).
pub(crate) const MIGRATIONS_TABLE: &str = "__drizzle_migrations";

/// `SET LOCAL` the dump's session settings, no statement timeout: inside a
/// transaction.
pub(crate) async fn set_session(conn: &mut PgConnection) -> DumpResult<()> {
    let mut statement = SESSION
        .iter()
        .fold(String::new(), |mut out, (name, value)| {
            let _ = writeln!(out, "SET LOCAL {name} = {};", sql::literal(value));
            out
        });
    statement.push_str("SET LOCAL statement_timeout = 0;\n");
    statement.push_str("SET LOCAL idle_in_transaction_session_timeout = 0;\n");
    sql::execute(conn, &statement)
        .await
        .map(drop)
        .map_err(|error| DumpError::failed("setting up the session", error))
}

/// What to dump of one table.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Selection<'a> {
    pub(crate) table: &'a str,
    pub(crate) columns: &'a [String],
    /// A `where` (with its values inlined: `COPY` takes no parameters).
    pub(crate) filter: Option<&'a str>,
}

/// One part's text: its gzip, row count and checksum, made off the async
/// threads.
struct Packed {
    gzip: Vec<u8>,
    rows: u64,
    bytes: u64,
    sha256: String,
}

/// The rows in a part: `COPY` ends each with a newline (one inside a value
/// is escaped).
#[allow(
    clippy::naive_bytecount,
    reason = "once per part; not worth a dependency"
)]
fn lines(text: &[u8]) -> u64 {
    text.iter().filter(|byte| **byte == b'\n').count() as u64
}

fn pack(text: Vec<u8>) -> std::io::Result<(Packed, Vec<u8>)> {
    let rows = lines(&text);
    let sha256 = hex::encode(Sha256::digest(&text));
    let mut encoder = GzEncoder::new(Vec::with_capacity(text.len() / 4), Compression::default());
    encoder.write_all(&text)?;
    let gzip = encoder.finish()?;
    Ok((
        Packed {
            gzip,
            rows,
            bytes: text.len() as u64,
            sha256,
        },
        text,
    ))
}

/// Collects a table's text and writes it out a part at a time.
struct PartWriter<'a> {
    store: &'a Store,
    dir: &'a str,
    table: &'a str,
    buffer: Vec<u8>,
    parts: Vec<Part>,
    whole: Sha256,
}

impl<'a> PartWriter<'a> {
    fn new(store: &'a Store, dir: &'a str, table: &'a str) -> Self {
        Self {
            store,
            dir,
            table,
            buffer: Vec::new(),
            parts: Vec::new(),
            whole: Sha256::new(),
        }
    }

    async fn push(&mut self, chunk: &[u8]) -> DumpResult<()> {
        self.buffer.extend_from_slice(chunk);
        if self.buffer.len() >= PART_BYTES
            && let Some(end) = self.buffer.iter().rposition(|byte| *byte == b'\n')
        {
            let rest = self.buffer.split_off(end + 1);
            let full = std::mem::replace(&mut self.buffer, rest);
            self.flush(full).await?;
        }
        Ok(())
    }

    async fn flush(&mut self, text: Vec<u8>) -> DumpResult<()> {
        let (packed, text) = tokio::task::spawn_blocking(move || pack(text))
            .await
            .map_err(|error| DumpError::failed("compressing", error))?
            .map_err(|error| DumpError::failed("compressing", error))?;
        self.whole.update(&text);
        let file = format!("{}/{}.{:04}.tsv.gz", self.dir, self.table, self.parts.len());
        self.store.put(&file, packed.gzip).await?;
        self.parts.push(Part {
            file,
            rows: packed.rows,
            bytes: packed.bytes,
            sha256: packed.sha256,
        });
        Ok(())
    }

    async fn finish(mut self, columns: &[String], filter: Option<&str>) -> DumpResult<Table> {
        if !self.buffer.is_empty() {
            if self.buffer.last() != Some(&b'\n') {
                return Err(DumpError::Failed(format!(
                    "{}: the last row came without its end",
                    self.table
                )));
            }
            let text = std::mem::take(&mut self.buffer);
            self.flush(text).await?;
        }
        Ok(Table {
            name: self.table.to_owned(),
            columns: columns.to_vec(),
            rows: self.parts.iter().map(|part| part.rows).sum(),
            bytes: self.parts.iter().map(|part| part.bytes).sum(),
            sha256: hex::encode(self.whole.finalize()),
            parts: self.parts,
            filter: filter.map(str::to_owned),
        })
    }
}

/// Dump the rows `selection` names into `dir` of `store`.
pub(crate) async fn dump_table(
    conn: &mut PgConnection,
    store: &Store,
    dir: &str,
    selection: Selection<'_>,
) -> DumpResult<Table> {
    let failed =
        |error: sqlx::Error| DumpError::failed(&format!("reading {}", selection.table), error);
    let filter = selection
        .filter
        .map(|filter| format!(" WHERE ({filter})"))
        .unwrap_or_default();
    let statement = format!(
        "COPY (SELECT {} FROM {}{filter}) TO STDOUT",
        sql::column_list(selection.columns),
        sql::qualified(selection.table)
    );
    let mut writer = PartWriter::new(store, dir, selection.table);
    let mut stream = conn.copy_out_raw(&statement).await.map_err(failed)?;
    while let Some(chunk) = stream.next().await {
        writer.push(&chunk.map_err(failed)?).await?;
    }
    drop(stream);
    writer.finish(selection.columns, selection.filter).await
}

/// Every table of the database `conn` is in (a snapshot transaction with
/// the session set), but the ones in `skip`, into `dir`; then its sequences.
pub(crate) async fn dump_database(
    conn: &mut PgConnection,
    store: &Store,
    dir: &str,
    skip: &[&str],
) -> DumpResult<(Vec<Table>, Vec<Sequence>)> {
    let tables = sql::tables(conn)
        .await
        .map_err(|error| DumpError::failed("reading the tables", error))?;
    let mut dumped = Vec::new();
    for (table, columns) in &tables {
        if skip.contains(&table.as_str()) || columns.is_empty() {
            continue;
        }
        let selection = Selection {
            table,
            columns,
            filter: None,
        };
        dumped.push(dump_table(conn, store, dir, selection).await?);
    }
    let sequences = read_sequences(conn).await?;
    Ok((dumped, sequences))
}

/// A part's text, checked against what the manifest says of it.
async fn read_part(store: &Store, part: &Part) -> DumpResult<Vec<u8>> {
    let gzip = store
        .get(&part.file)
        .await?
        .ok_or_else(|| DumpError::refused(format!("{} is missing from the dump", part.file)))?;
    let expected = part.bytes;
    let text = tokio::task::spawn_blocking(move || {
        let mut text = Vec::with_capacity(usize::try_from(expected).unwrap_or(0));
        GzDecoder::new(gzip.as_slice())
            .take(expected.saturating_add(1))
            .read_to_end(&mut text)
            .map(|_| text)
    })
    .await
    .map_err(|error| DumpError::failed(&format!("decompressing {}", part.file), error))?
    .map_err(|error| DumpError::failed(&format!("decompressing {}", part.file), error))?;
    let rows = lines(&text);
    if text.len() as u64 != part.bytes
        || rows != part.rows
        || hex::encode(Sha256::digest(&text)) != part.sha256
    {
        return Err(DumpError::refused(format!(
            "{} does not match its checksum or row count: the dump is damaged",
            part.file
        )));
    }
    Ok(text)
}

/// Load `table`'s rows from the dump into `target` (the same table, or a
/// staging copy of it). Returns the rows `COPY` took.
pub(crate) async fn load_table(
    conn: &mut PgConnection,
    store: &Store,
    target: &str,
    table: &Table,
) -> DumpResult<u64> {
    let failed = |error: sqlx::Error| DumpError::failed(&format!("loading {}", table.name), error);
    let statement = format!(
        "COPY {target} ({}) FROM STDIN",
        sql::column_list(&table.columns)
    );
    let mut sink = conn.copy_in_raw(&statement).await.map_err(failed)?;
    let mut whole = Sha256::new();
    for part in &table.parts {
        let text = match read_part(store, part).await {
            Ok(text) => text,
            Err(error) => {
                let _ = sink.abort("a part of the dump could not be read").await;
                return Err(error);
            }
        };
        whole.update(&text);
        sink.send(text).await.map_err(failed)?;
    }
    if hex::encode(whole.finalize()) != table.sha256 {
        let _ = sink.abort("the table's checksum differs").await;
        return Err(DumpError::refused(format!(
            "{}: the parts don't add up to the table's checksum: the dump is damaged",
            table.name
        )));
    }
    let landed = sink.finish().await.map_err(failed)?;
    if landed != table.rows {
        return Err(DumpError::Failed(format!(
            "{}: the dump has {} rows, {landed} were loaded",
            table.name, table.rows
        )));
    }
    Ok(landed)
}

/// A table or column the dump has that the database it loads into lacks:
/// its values would be lost.
pub(crate) fn schema_problems(
    dumped: &[Table],
    target: &BTreeMap<String, Vec<String>>,
) -> DumpResult<()> {
    let mut problems = Vec::new();
    for table in dumped {
        let Some(columns) = target.get(&table.name) else {
            problems.push(format!("table {}", table.name));
            continue;
        };
        for column in &table.columns {
            if !columns.contains(column) {
                problems.push(format!("{}.{column}", table.name));
            }
        }
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(DumpError::refused(format!(
            "the dump has what this database lacks (another release's schema?): {}",
            problems.join(", ")
        )))
    }
}

/// What [`lift`] took off a database while rows load.
pub(crate) struct Lifted {
    foreign_keys: Vec<sql::ForeignKey>,
    triggered: Vec<String>,
}

/// Drop the foreign keys (kept, to put back) and turn the tables' own
/// triggers off, so rows load in any order and nothing derives rows from
/// them: the derived rows are in the dump too.
pub(crate) async fn lift(conn: &mut PgConnection) -> DumpResult<Lifted> {
    let failed = |what: &'static str| move |error: sqlx::Error| DumpError::failed(what, error);
    let foreign_keys = sql::foreign_keys(conn)
        .await
        .map_err(failed("reading the foreign keys"))?;
    for key in &foreign_keys {
        let statement = format!(
            "ALTER TABLE {} DROP CONSTRAINT {}",
            sql::qualified(&key.table),
            sql::ident(&key.name)
        );
        sql::execute(conn, &statement)
            .await
            .map_err(failed("lifting a foreign key"))?;
    }
    let triggered = sql::tables_with_triggers(conn)
        .await
        .map_err(failed("reading the triggers"))?;
    for table in &triggered {
        let statement = format!("ALTER TABLE {} DISABLE TRIGGER USER", sql::qualified(table));
        sql::execute(conn, &statement)
            .await
            .map_err(failed("quieting a trigger"))?;
    }
    Ok(Lifted {
        foreign_keys,
        triggered,
    })
}

/// Triggers on again, foreign keys back: each key checks every row it
/// covers as it is added.
pub(crate) async fn put_back(conn: &mut PgConnection, lifted: &Lifted) -> DumpResult<()> {
    for table in &lifted.triggered {
        let statement = format!("ALTER TABLE {} ENABLE TRIGGER USER", sql::qualified(table));
        sql::execute(conn, &statement)
            .await
            .map_err(|error| DumpError::failed("turning a trigger back on", error))?;
    }
    for key in &lifted.foreign_keys {
        let statement = format!(
            "ALTER TABLE {} ADD CONSTRAINT {} {}",
            sql::qualified(&key.table),
            sql::ident(&key.name),
            key.definition
        );
        sql::execute(conn, &statement).await.map_err(|error| {
            DumpError::failed(
                &format!("{}: putting back the foreign key {}", key.table, key.name),
                error,
            )
        })?;
    }
    Ok(())
}

/// The sequences of the database and where each stands.
pub(crate) async fn read_sequences(conn: &mut PgConnection) -> DumpResult<Vec<Sequence>> {
    let failed = |error: sqlx::Error| DumpError::failed("reading the sequences", error);
    let mut sequences = Vec::new();
    for name in sql::sequences(conn).await.map_err(failed)? {
        let (last_value, is_called) = sql::sequence_state(conn, &name).await.map_err(failed)?;
        sequences.push(Sequence {
            name,
            last_value,
            is_called,
        });
    }
    Ok(sequences)
}

/// Each sequence the database has goes on where the dump's was.
pub(crate) async fn write_sequences(
    conn: &mut PgConnection,
    sequences: &[Sequence],
) -> DumpResult<()> {
    let failed = |error: sqlx::Error| DumpError::failed("setting the sequences", error);
    let present: BTreeSet<String> = sql::sequences(conn)
        .await
        .map_err(failed)?
        .into_iter()
        .collect();
    for sequence in sequences {
        if present.contains(&sequence.name) {
            sql::set_sequence(
                conn,
                &sequence.name,
                sequence.last_value,
                sequence.is_called,
            )
            .await
            .map_err(failed)?;
        }
    }
    Ok(())
}

/// Load a whole database's tables into the one `conn` is in (a transaction
/// with the session set): foreign keys lifted, every table but `keep` and
/// the migration runner's emptied, the rows loaded, sequences set, keys put
/// back. Returns the rows loaded.
pub(crate) async fn load_database(
    conn: &mut PgConnection,
    store: &Store,
    tables: &[Table],
    sequences: &[Sequence],
    keep: &[&str],
) -> DumpResult<u64> {
    let (rows, lifted) = load_rows(conn, store, tables, sequences, keep).await?;
    put_back(conn, &lifted).await?;
    Ok(rows)
}

/// [`load_database`] up to the keys: the caller changes what it must (rows
/// that point at what `keep` kept) and puts them back with [`put_back`].
pub(crate) async fn load_rows(
    conn: &mut PgConnection,
    store: &Store,
    tables: &[Table],
    sequences: &[Sequence],
    keep: &[&str],
) -> DumpResult<(u64, Lifted)> {
    let target = sql::tables(conn)
        .await
        .map_err(|error| DumpError::failed("reading the tables", error))?;
    let loading: Vec<&Table> = tables
        .iter()
        .filter(|table| !keep.contains(&table.name.as_str()))
        .collect();
    schema_problems(
        &loading
            .iter()
            .map(|table| (*table).clone())
            .collect::<Vec<_>>(),
        &target,
    )?;
    let lifted = lift(conn).await?;
    let emptied: Vec<String> = target
        .keys()
        .filter(|table| table.as_str() != MIGRATIONS_TABLE && !keep.contains(&table.as_str()))
        .map(|table| sql::qualified(table))
        .collect();
    if !emptied.is_empty() {
        sql::execute(conn, &format!("TRUNCATE {}", emptied.join(", ")))
            .await
            .map_err(|error| DumpError::failed("emptying the tables", error))?;
    }
    let mut rows = 0;
    for table in loading {
        rows += load_table(conn, store, &sql::qualified(&table.name), table).await?;
    }
    write_sequences(conn, sequences).await?;
    Ok((rows, lifted))
}

/// Refresh every materialized view; one that reads another goes after it.
/// Outside a transaction: a view that fails is tried again next round.
pub(crate) async fn refresh_materialized_views(conn: &mut PgConnection) -> DumpResult<usize> {
    let mut pending = sql::materialized_views(conn)
        .await
        .map_err(|error| DumpError::failed("reading the materialized views", error))?;
    let mut refreshed = 0;
    loop {
        let before = pending.len();
        let mut left = Vec::new();
        let mut last_error = None;
        for view in pending {
            let statement = format!("REFRESH MATERIALIZED VIEW {}", sql::qualified(&view));
            match sql::execute(conn, &statement).await {
                Ok(_) => refreshed += 1,
                Err(error) => {
                    last_error = Some((view.clone(), error));
                    left.push(view);
                }
            }
        }
        match last_error {
            None => return Ok(refreshed),
            Some((view, error)) if left.len() == before => {
                return Err(DumpError::failed(&format!("refreshing {view}"), error));
            }
            Some(_) => pending = left,
        }
    }
}

/// Where a database stands in this build's journal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Level {
    /// The newest journal migration it has.
    pub(crate) tag: Option<String>,
    /// Journal migrations before `tag` it lacks.
    pub(crate) gaps: Vec<String>,
    /// Journal migrations after `tag`: what a migrate would apply.
    pub(crate) behind: usize,
    /// Rows of migrations this build doesn't know (a newer release's).
    pub(crate) unknown: usize,
}

impl Level {
    pub(crate) fn at_latest(&self) -> bool {
        self.behind == 0 && self.gaps.is_empty() && self.unknown == 0
    }
}

/// Read where the database `conn` is in stands in `folder`'s journal. A
/// database without the bookkeeping table (nothing has migrated it yet, as a
/// workspace placed on an empty database before the upgrade's migrate runs)
/// is at the start of the journal.
pub(crate) async fn level(conn: &mut PgConnection, folder: Folder) -> DumpResult<Level> {
    let journal = Journal::embedded(folder);
    let tags: Vec<&str> = journal
        .migrations()
        .iter()
        .map(weldsuite_migrations::Migration::tag)
        .collect();
    let migrated = sql::has_migrations_table(conn, folder.schema())
        .await
        .map_err(|error| DumpError::failed("reading the migrations it has", error))?;
    if !migrated {
        return Ok(Level {
            tag: None,
            gaps: Vec::new(),
            behind: tags.len(),
            unknown: 0,
        });
    }
    let matched = check_journal(conn, journal)
        .await
        .map_err(|error| DumpError::failed("reading the migrations it has", error))?;
    let newest = tags.iter().rposition(|tag| matched.applied.contains(*tag));
    let (tag, gaps, behind) = match newest {
        Some(index) => (
            Some(tags[index].to_owned()),
            tags[..index]
                .iter()
                .filter(|tag| !matched.applied.contains(**tag))
                .map(|tag| (*tag).to_owned())
                .collect(),
            tags.len() - index - 1,
        ),
        None => (None, Vec::new(), tags.len()),
    };
    Ok(Level {
        tag,
        gaps,
        behind,
        unknown: matched.unknown.len(),
    })
}

/// The tenant journal of exactly a dump's level: every migration up to
/// `tag`, but `gaps`. Refused when this build's journal doesn't have `tag`
/// (the dump is from a newer release). Built once per level and kept for
/// the process (the provisioner takes a `&'static Journal`).
pub(crate) fn tenant_journal_at(
    tag: Option<&str>,
    gaps: &[String],
) -> DumpResult<&'static Journal> {
    /// A tag, its gaps, and the journal of that level.
    type Levels = Vec<(Option<String>, Vec<String>, &'static Journal)>;
    static LEVELS: LazyLock<Mutex<Levels>> = LazyLock::new(Mutex::default);
    let journal = Journal::embedded(Folder::Tenant);
    let end = match tag {
        None => 0,
        Some(tag) => {
            journal
                .migrations()
                .iter()
                .position(|migration| migration.tag() == tag)
                .ok_or_else(|| {
                    DumpError::refused(format!(
                        "the dump's database is at migration {tag}, which this release doesn't \
                         have: import it into an install of the same release or a newer one"
                    ))
                })?
                + 1
        }
    };
    let mut levels = LEVELS.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((_, _, found)) = levels
        .iter()
        .find(|(t, g, _)| t.as_deref() == tag && g.as_slice() == gaps)
    {
        return Ok(found);
    }
    let migrations = journal.migrations()[..end]
        .iter()
        .filter(|migration| !gaps.iter().any(|gap| gap == migration.tag()))
        .cloned()
        .collect();
    let built: &'static Journal = Box::leak(Box::new(Journal::new(Folder::Tenant, migrations)));
    levels.push((tag.map(str::to_owned), gaps.to_vec(), built));
    Ok(built)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packing_counts_rows_and_reads_back() {
        let text = b"1\ta\n2\tb\\nc\n".to_vec();
        let (packed, back) = pack(text.clone()).expect("packed");
        assert_eq!(back, text);
        assert_eq!(packed.rows, 2, "an escaped newline is not a row");
        assert_eq!(packed.bytes, text.len() as u64);
        let mut unpacked = Vec::new();
        GzDecoder::new(packed.gzip.as_slice())
            .read_to_end(&mut unpacked)
            .expect("gunzip");
        assert_eq!(unpacked, text);
        assert_eq!(packed.sha256, hex::encode(Sha256::digest(&text)));
    }

    #[test]
    fn a_level_journal_stops_at_the_tag_and_leaves_the_gaps_out() {
        let tenant = Journal::embedded(Folder::Tenant);
        let tags: Vec<String> = tenant
            .migrations()
            .iter()
            .map(|migration| migration.tag().to_owned())
            .collect();
        let gaps = vec![tags[2].clone()];
        let journal = tenant_journal_at(Some(&tags[5]), &gaps).expect("a level");
        let got: Vec<&str> = journal
            .migrations()
            .iter()
            .map(weldsuite_migrations::Migration::tag)
            .collect();
        assert_eq!(got.len(), 5);
        assert!(!got.contains(&tags[2].as_str()));
        assert_eq!(got.last().copied(), Some(tags[5].as_str()));
        assert!(std::ptr::eq(
            journal,
            tenant_journal_at(Some(&tags[5]), &gaps).expect("again")
        ));
        assert!(tenant_journal_at(Some("9999_from_the_future"), &[]).is_err());
    }

    #[test]
    fn a_column_the_target_lacks_stops_a_load() {
        let target: BTreeMap<String, Vec<String>> = [
            ("a".to_owned(), vec!["id".to_owned(), "x".to_owned()]),
            ("b".to_owned(), vec!["id".to_owned()]),
        ]
        .into_iter()
        .collect();
        let table = |name: &str, columns: &[&str]| Table {
            name: name.to_owned(),
            columns: columns.iter().map(|c| (*c).to_owned()).collect(),
            ..Table::default()
        };
        assert!(schema_problems(&[table("a", &["id"]), table("b", &["id"])], &target).is_ok());
        let error = schema_problems(&[table("a", &["id", "y"]), table("c", &["id"])], &target)
            .expect_err("refused")
            .to_string();
        assert!(
            error.contains("a.y") && error.contains("table c"),
            "{error}"
        );
    }
}
