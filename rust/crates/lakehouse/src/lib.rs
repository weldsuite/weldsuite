//! The lakehouse of the Kubernetes editions (ADR EVT-019): WeldPanel's five
//! `panel.*_v1` tables and the app analytics history
//! (`analytics.entity_events_v1`, ADR EVT-023) as Iceberg tables on the
//! install's S3 store, in our own Iceberg catalog on the master Postgres
//! ([`PgCatalog`]); written from NATS with fast appends, kept up with a
//! replace-files commit (compaction, erasure, retention), snapshot expiry and
//! an orphan-file sweep, and WeldPanel's queried with Apache DataFusion in
//! the process.
//!
//! - [`tables`]: the tables ([`LakeTable`]), their columns and partitioning.
//! - [`Lakehouse`]: the catalog and storage, creating the tables, writing
//!   ([`Lakehouse::append_after`]), replacing files
//!   ([`Lakehouse::replace_files`]) and the upkeep built on it.
//! - [`QueryEngine`]: DataFusion over the tables, and [`json_rows`]: its
//!   rows as the JSON Basin SQL answers on Global.

#![allow(
    clippy::disallowed_methods,
    reason = "the lakehouse catalog is SQL by nature (ADR DATA-019)"
)]

mod catalog;
mod error;
mod in_subquery;
mod json_rows;
mod like_escape;
mod maintenance;
mod pg_catalog;
mod query;
mod replace;
mod rows;
mod storage;
pub mod tables;
mod writer;

#[cfg(test)]
mod tests;

pub use arrow_array::RecordBatch;
pub use arrow_schema::SchemaRef;
pub use catalog::{CATALOG_NAME, LAKE_PREFIX, Lakehouse, LakehouseConfig, S3Store};
pub use error::{LakehouseError, Result};
pub use iceberg::spec::DataFile;
pub use json_rows::json_rows;
pub use maintenance::{
    COMPACT_BATCH_BYTES, Compaction, Erasure, ErasureCounts, ExpireOutcome, ListedFile,
    ORPHAN_MIN_AGE, OrphanSweep, SMALL_FILE_BYTES, WorkspaceSize, partitions, sizes_by_workspace,
    workspaces_in,
};
pub use pg_catalog::{PgCatalog, SwapOutcome};
pub use query::{
    QUERIES_RUNNING_METRIC, QUERY_WAIT_METRIC, QueryEngine, QueryLimits, QueryResult,
    TABLE_BYTES_METRIC, TABLE_DATA_FILES_METRIC, TABLE_LOADS_METRIC, TABLE_MANIFESTS_METRIC,
    TABLE_SNAPSHOTS_METRIC,
};
pub use replace::{MANIFEST_TARGET_BYTES, MIN_MANIFESTS_TO_MERGE, ReplaceFiles, ReplaceOutcome};
pub use rows::{check_row, rows_to_batch};
pub use storage::{
    METADATA_CACHE_BYTES, METADATA_CACHE_METRIC, STORE_REQUESTS_METRIC, StoreRequests,
};
pub use tables::{AnalyticsTable, LakeTable, PanelTable};
pub use writer::{AppendOutcome, STREAM_SEQ_PROPERTY};
