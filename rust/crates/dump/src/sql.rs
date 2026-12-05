//! Catalog reads and statements built from the live catalog: which tables,
//! columns, foreign keys, triggers, sequences and materialized views a
//! database has. Every statement is built from that catalog, so each
//! function carries its own `clippy::disallowed_methods` allowance (ADR
//! DATA-019: SQL by nature). The same reads as `weldsuite-global-import`'s,
//! which copies between two databases where this crate copies through a
//! dump.

use std::collections::BTreeMap;

use sqlx::{AssertSqlSafe, PgConnection, Row as _};

/// `"name"`, with any quote inside doubled.
pub(crate) fn ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// `public."name"`.
pub(crate) fn qualified(table: &str) -> String {
    format!("public.{}", ident(table))
}

/// `"a", "b", "c"`.
pub(crate) fn column_list(columns: &[String]) -> String {
    columns
        .iter()
        .map(|column| ident(column))
        .collect::<Vec<_>>()
        .join(", ")
}

/// `'text'`, with any quote inside doubled (`standard_conforming_strings`
/// is on: a backslash is itself).
pub(crate) fn literal(text: &str) -> String {
    format!("'{}'", text.replace('\'', "''"))
}

/// `array['a', 'b']::text[]`.
pub(crate) fn text_array(values: &[String]) -> String {
    format!(
        "array[{}]::text[]",
        values
            .iter()
            .map(|value| literal(value))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

/// The tables of the `public` schema with the columns a row can be written
/// to (not generated, not dropped), in column order. Partitions and tables
/// an extension owns are left out: a partitioned table is read and written
/// through its parent.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: which tables and columns this database has"
)]
pub(crate) async fn tables(
    conn: &mut PgConnection,
) -> Result<BTreeMap<String, Vec<String>>, sqlx::Error> {
    let rows: Vec<(String, Vec<String>)> = sqlx::query_as(
        "select c.relname::text,
                coalesce(array_agg(a.attname::text order by a.attnum)
                           filter (where a.attname is not null), '{}')
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
           left join pg_attribute a
             on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
          where c.relkind in ('r', 'p')
            and not c.relispartition
            and not exists (
                  select 1 from pg_depend d
                   where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
          group by c.relname
          order by c.relname",
    )
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// One foreign key: its table, name and definition (`pg_get_constraintdef`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ForeignKey {
    pub(crate) table: String,
    pub(crate) name: String,
    pub(crate) definition: String,
}

/// The foreign keys of the `public` schema, the ones declared on a table.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: the foreign keys to lift while the rows load"
)]
pub(crate) async fn foreign_keys(conn: &mut PgConnection) -> Result<Vec<ForeignKey>, sqlx::Error> {
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "select c.relname::text, con.conname::text, pg_get_constraintdef(con.oid)
           from pg_constraint con
           join pg_class c on c.oid = con.conrelid
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
          where con.contype = 'f' and con.conparentid = 0
          order by 1, 2",
    )
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(table, name, definition)| ForeignKey {
            table,
            name,
            definition,
        })
        .collect())
}

/// Tables (partitions included) of the `public` schema with triggers of
/// their own.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: the tables whose triggers stay quiet while the rows load"
)]
pub(crate) async fn tables_with_triggers(
    conn: &mut PgConnection,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "select distinct c.relname::text
           from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
          where not t.tgisinternal
          order by 1",
    )
    .fetch_all(&mut *conn)
    .await
}

/// The sequences of the `public` schema.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: the sequences to carry over"
)]
pub(crate) async fn sequences(conn: &mut PgConnection) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "select c.relname::text
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
          where c.relkind = 'S'
          order by 1",
    )
    .fetch_all(&mut *conn)
    .await
}

/// A sequence's position: `last_value` and `is_called`.
#[allow(
    clippy::disallowed_methods,
    reason = "a sequence is read as a relation; its name comes from the catalog"
)]
pub(crate) async fn sequence_state(
    conn: &mut PgConnection,
    sequence: &str,
) -> Result<(i64, bool), sqlx::Error> {
    let row = sqlx::query(AssertSqlSafe(format!(
        "select last_value, is_called from {}",
        qualified(sequence)
    )))
    .fetch_one(&mut *conn)
    .await?;
    Ok((row.try_get(0)?, row.try_get(1)?))
}

/// `setval` to a position read from the dump.
#[allow(
    clippy::disallowed_methods,
    reason = "setval on a sequence named by the catalog"
)]
pub(crate) async fn set_sequence(
    conn: &mut PgConnection,
    sequence: &str,
    last_value: i64,
    is_called: bool,
) -> Result<(), sqlx::Error> {
    sqlx::query("select setval($1::regclass, $2, $3)")
        .bind(qualified(sequence))
        .bind(last_value)
        .bind(is_called)
        .execute(&mut *conn)
        .await
        .map(drop)
}

/// The materialized views of the `public` schema.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: the materialized views to refresh after a load"
)]
pub(crate) async fn materialized_views(
    conn: &mut PgConnection,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "select c.relname::text
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
          where c.relkind = 'm'
          order by 1",
    )
    .fetch_all(&mut *conn)
    .await
}

/// The primary key columns of a `public` table, in key order; empty when it
/// has none.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: the columns a table's rows are found by"
)]
pub(crate) async fn primary_key(
    conn: &mut PgConnection,
    table: &str,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "select a.attname::text
           from pg_index i
           join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
          where i.indrelid = $1::regclass and i.indisprimary
          order by array_position(i.indkey::int2[], a.attnum)",
    )
    .bind(qualified(table))
    .fetch_all(&mut *conn)
    .await
}

/// Whether `schema.__drizzle_migrations` exists: a database nothing has
/// migrated yet has no such table.
#[allow(
    clippy::disallowed_methods,
    reason = "a catalog read: whether the migrations bookkeeping table exists"
)]
pub(crate) async fn has_migrations_table(
    conn: &mut PgConnection,
    schema: &str,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "select to_regclass(format('%I.__drizzle_migrations', $1::text)) is not null",
    )
    .bind(schema)
    .fetch_one(&mut *conn)
    .await
}

/// One statement without parameters or rows (DDL, `SET`, `TRUNCATE`).
pub(crate) async fn execute(conn: &mut PgConnection, statement: &str) -> Result<u64, sqlx::Error> {
    sqlx::raw_sql(AssertSqlSafe(statement))
        .execute(&mut *conn)
        .await
        .map(|done| done.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_identifiers_and_literals() {
        assert_eq!(ident("we\"ird"), "\"we\"\"ird\"");
        assert_eq!(qualified("users"), "public.\"users\"");
        assert_eq!(literal("o'clock\\"), "'o''clock\\'");
        assert_eq!(
            text_array(&["ws_1".to_owned(), "org'1".to_owned()]),
            "array['ws_1', 'org''1']::text[]"
        );
    }
}
