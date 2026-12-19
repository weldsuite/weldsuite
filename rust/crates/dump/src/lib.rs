//! WeldSuite's own logical dump format (ADR DATA-020): per database, table
//! by table, the rows as `COPY`'s text format, gzipped in parts, with a
//! manifest that names the release, each database's migration tag and each
//! table's row count and checksum. No `pg_dump` (the image is distroless)
//! and no coupling to a Postgres major version: the text format reads back
//! into any server of the same schema.
//!
//! One format serves three commands:
//!
//! - [`backup`]: the master database and every tenant database of an
//!   install (`weldsuite backup`, and the chart's pre-upgrade hook);
//! - [`restore`]: such a backup into an empty install of the same release
//!   (`weldsuite restore`), each tenant database made again on this
//!   install's shards;
//! - [`workspace`]: one workspace, its tenant database, its master rows and
//!   its files (`weldsuite workspace export`), into another install
//!   (`weldsuite workspace import`).
//!
//! An owner's export (Settings → Data export) is a workspace dump too, made
//! in steps a durable job can journal ([`workspace::export_databases`],
//! [`workspace::list_owner_files`], [`workspace::finish_owner_export`]),
//! without locking the workspace and without copying its files: the
//! download ([`archive`]) streams them into one ZIP from where they are.
//!
//! A dump holds data, not keys. Columns encrypted with the install's
//! `DATABASE_ENCRYPTION_KEY` (WeldPass's with `WELDPASS_ROOT_KEY`) stay
//! encrypted in it, so a restore or an import needs the same keys on the
//! install it lands on.
//!
//! The SQL here is SQL by nature: catalog reads and `COPY` of tables named
//! by the live catalog. Each function that writes it carries its own
//! `clippy::disallowed_methods` allowance; reads of known rows go through
//! the entities.

use std::fmt;

use weldsuite_migrations::Journal;
use weldsuite_ports::{BoxFuture, DatabaseUrl, ProvisionError};

pub mod archive;
pub mod backup;
mod copy;
pub mod manifest;
mod moves;
pub mod restore;
mod rules;
mod sql;
pub mod store;
pub mod workspace;

pub use manifest::Manifest;
pub use store::Store;

/// Why a dump, a restore or an import did not happen or did not finish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DumpError {
    /// Refused as asked: a release or migration tag that doesn't match, an
    /// install that isn't empty, a dump that isn't whole.
    Refused(String),
    /// A database or a store failed.
    Failed(String),
}

impl DumpError {
    pub(crate) fn failed(context: &str, error: impl fmt::Display) -> Self {
        Self::Failed(format!(
            "{context}: {}",
            weldsuite_migrations::redact(&error.to_string())
        ))
    }

    pub(crate) fn refused(message: impl Into<String>) -> Self {
        Self::Refused(message.into())
    }

    /// The same error with `note` after it.
    pub(crate) fn with_note(self, note: &str) -> Self {
        match self {
            Self::Refused(message) => Self::Refused(format!("{message}; {note}")),
            Self::Failed(message) => Self::Failed(format!("{message}; {note}")),
        }
    }

    /// The same error with `what` in front.
    pub(crate) fn about(self, what: &str) -> Self {
        match self {
            Self::Refused(message) => Self::Refused(format!("{what}: {message}")),
            Self::Failed(message) => Self::Failed(format!("{what}: {message}")),
        }
    }
}

impl fmt::Display for DumpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(message) | Self::Failed(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for DumpError {}

pub type DumpResult<T> = Result<T, DumpError>;

/// Makes a workspace's database on one of the install's shards, migrated
/// with a given journal (the CloudNativePG provisioner's `with_journal`),
/// so a dump at an older migration level loads into tables of that level.
pub trait LevelProvisioner: Send + Sync {
    /// Create the workspace's database, migrate it with `journal`, record
    /// its placement and sealed URL on the workspace's row, and return the
    /// URL.
    fn provision_at<'a>(
        &'a self,
        workspace_id: &'a str,
        journal: &'static Journal,
    ) -> BoxFuture<'a, Result<DatabaseUrl, ProvisionError>>;

    /// Drop the workspace's database and clear its placement, as the
    /// provisioner's teardown does; nothing placed counts as done. A failed
    /// import takes back what it made with it.
    fn teardown<'a>(&'a self, workspace_id: &'a str) -> BoxFuture<'a, Result<(), ProvisionError>>;
}

/// Who runs a command, for the rows it records (`--as`, else the command's
/// own name).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actor(pub String);
