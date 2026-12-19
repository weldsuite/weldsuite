//! `manifest.json`: what a dump holds, written last, so a dump without one
//! never finished. Format 1 (ADR DATA-020):
//!
//! ```text
//! <id>/manifest.json
//! <id>/master/<table>.<part>.tsv.gz
//! <id>/tenants/<workspace id>/<table>.<part>.tsv.gz
//! <id>/files/<private|public>/<key>          (workspace exports)
//! ```
//!
//! A part is up to [`PART_BYTES`] of `COPY … TO STDOUT` text (one row per
//! line, cut between rows), gzipped. Row counts and SHA-256 checksums are of
//! the text before compression, per part and per table, so a restore checks
//! every part before it loads it and the whole table after.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// What a manifest's `format` says.
pub const FORMAT: &str = "weldsuite-dump";
/// The newest format version this build writes and reads.
pub const VERSION: u32 = 1;
/// The manifest's file name in a dump.
pub const MANIFEST: &str = "manifest.json";
/// Uncompressed bytes per part, at most (a part ends at a row's end).
pub const PART_BYTES: usize = 32 * 1024 * 1024;

/// The session settings rows are written and read with, so dates, numbers
/// and bytes print the same whatever the server's defaults.
pub const SESSION: &[(&str, &str)] = &[
    ("TimeZone", "UTC"),
    ("DateStyle", "ISO, YMD"),
    ("IntervalStyle", "postgres"),
    ("extra_float_digits", "1"),
    ("bytea_output", "hex"),
    ("client_encoding", "UTF8"),
    ("standard_conforming_strings", "on"),
];

/// A whole install, or one workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Backup,
    Workspace,
}

impl Kind {
    /// What the ids of its dumps start with ([`dump_id`]).
    pub fn prefix(self) -> &'static str {
        match self {
            Self::Backup => "backup-",
            Self::Workspace => "workspace-",
        }
    }
}

/// The binary that wrote the dump.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrittenBy {
    /// The `weldsuite` crate version.
    pub version: String,
    /// `WELDSUITE_RELEASE` and `WELDSUITE_BUILD` of the process.
    pub release: Option<String>,
    pub build: Option<String>,
}

/// The manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub version: u32,
    pub kind: Kind,
    /// The dump's folder name: `backup-<UTC time>` or
    /// `workspace-<id>-<UTC time>`.
    pub id: String,
    /// `eu` or `self-hosted`.
    pub edition: Option<String>,
    /// The install's release when the dump was taken: master
    /// `system_settings` `install.release` if the install records it, else
    /// the writer's `WELDSUITE_RELEASE` when every database is at its
    /// migration level; `None` when neither can be told.
    pub release: Option<String>,
    pub written_by: WrittenBy,
    /// RFC 3339, UTC.
    pub created_at: String,
    /// [`SESSION`], as written.
    pub session: BTreeMap<String, String>,
    /// The master database (a backup), or the workspace's master rows (an
    /// export).
    pub master: Option<Database>,
    /// The tenant databases: every one a backup reached, or the one
    /// workspace's.
    pub tenants: Vec<Tenant>,
    /// Workspaces whose database is not in the dump, and why.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skipped: Vec<Skipped>,
    /// The exported workspace (an export only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<WorkspaceInfo>,
    /// Its files (an export only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Files>,
}

impl Manifest {
    /// Every row of every database.
    pub fn rows(&self) -> u64 {
        self.master.as_ref().map_or(0, Database::rows)
            + self
                .tenants
                .iter()
                .map(|tenant| tenant.database.rows())
                .sum::<u64>()
    }

    /// The tenant entry of `workspace_id`.
    pub fn tenant(&self, workspace_id: &str) -> Option<&Tenant> {
        self.tenants
            .iter()
            .find(|tenant| tenant.workspace_id == workspace_id)
    }
}

/// One database (or, for an export's master, its rows of one workspace).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Database {
    /// Its folder in the dump: `master` or `tenants/<workspace id>`.
    pub path: String,
    /// The newest journal migration it has applied.
    pub tag: Option<String>,
    /// Journal migrations before `tag` it has not applied (Drizzle skipped
    /// them): the database is at exactly the journal minus these.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gaps: Vec<String>,
    pub tables: Vec<Table>,
    pub sequences: Vec<Sequence>,
}

impl Database {
    pub fn rows(&self) -> u64 {
        self.tables.iter().map(|table| table.rows).sum()
    }

    pub fn bytes(&self) -> u64 {
        self.tables.iter().map(|table| table.bytes).sum()
    }

    pub fn table(&self, name: &str) -> Option<&Table> {
        self.tables.iter().find(|table| table.name == name)
    }
}

/// One tenant database.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tenant {
    pub workspace_id: String,
    pub database: Database,
}

/// One table's rows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub name: String,
    /// The columns, in the order the text has them.
    pub columns: Vec<String>,
    pub rows: u64,
    /// Uncompressed.
    pub bytes: u64,
    /// SHA-256 of the whole table's text, hex.
    pub sha256: String,
    pub parts: Vec<Part>,
    /// The rows taken, when not all (an export's master rows): the `where`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<String>,
}

/// One gzipped part of a table.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    /// Its path in the dump.
    pub file: String,
    pub rows: u64,
    /// Uncompressed.
    pub bytes: u64,
    /// SHA-256 of the uncompressed text, hex.
    pub sha256: String,
}

/// A sequence's position.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sequence {
    pub name: String,
    pub last_value: i64,
    pub is_called: bool,
}

/// A workspace whose database is not in the dump.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub workspace_id: String,
    pub reason: String,
}

/// The exported workspace as its source install knew it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub id: String,
    pub name: String,
    pub slug: String,
    /// `clerk_org_id`: the identity provider's organization.
    pub organization_id: Option<String>,
    /// Its plan on the source install, and that plan's slug: an import
    /// keeps the id if the install has it, else takes the plan with the
    /// slug, else none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_slug: Option<String>,
}

/// An export's files.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Files {
    pub objects: Vec<FileObject>,
}

impl Files {
    pub fn bytes(&self) -> u64 {
        self.objects.iter().map(|object| object.size).sum()
    }
}

/// One stored object, kept under `files/<bucket>/<key>`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileObject {
    /// `private` or `public`.
    pub bucket: String,
    pub key: String,
    /// When the dump was written (an owner's export lists its files and the
    /// download reads them from where they are: a file changed since may
    /// differ).
    pub size: u64,
    /// SHA-256 of the bytes, hex; empty in an owner's export, which doesn't
    /// read its files when it is made.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_disposition: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub metadata: BTreeMap<String, String>,
}

/// The session settings as a manifest records them.
pub fn session() -> BTreeMap<String, String> {
    SESSION
        .iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

/// A dump's id: `<what>-<UTC YYYYMMDDTHHMMSSZ>`.
pub fn dump_id(what: &str, at: time::OffsetDateTime) -> String {
    let at = at.to_offset(time::UtcOffset::UTC);
    format!(
        "{what}-{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        at.year(),
        u8::from(at.month()),
        at.day(),
        at.hour(),
        at.minute(),
        at.second()
    )
}

/// The UTC time a dump's id ends with (`YYYYMMDDTHHMMSSZ`, [`dump_id`]),
/// when it has one: dumps sort by it, not by their whole names (a workspace
/// export's id holds the workspace's).
pub fn dump_time(id: &str) -> Option<&str> {
    let (_, at) = id.rsplit_once('-')?;
    let bytes = at.as_bytes();
    let digits = |range: std::ops::Range<usize>| bytes[range].iter().all(u8::is_ascii_digit);
    (bytes.len() == 16 && bytes[8] == b'T' && bytes[15] == b'Z' && digits(0..8) && digits(9..15))
        .then_some(at)
}

/// `created_at`: RFC 3339 in UTC.
pub fn timestamp(at: time::OffsetDateTime) -> String {
    at.to_offset(time::UtcOffset::UTC)
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_sort_by_time() {
        let at = time::macros::datetime!(2026-12-05 09:08:07 UTC);
        assert_eq!(dump_id("backup", at), "backup-20261205T090807Z");
        assert_eq!(timestamp(at), "2026-12-05T09:08:07Z");
        assert_eq!(
            dump_time("backup-20261205T090807Z"),
            Some("20261205T090807Z")
        );
        assert_eq!(
            dump_time("workspace-ws_a1-20261205T090807Z"),
            Some("20261205T090807Z")
        );
        assert_eq!(dump_time("backup-1"), None);
        assert_eq!(dump_time("backup-20261205X090807Z"), None);
        assert_eq!(dump_time("notes"), None);
    }

    #[test]
    fn a_manifest_reads_back_as_written() {
        let manifest = Manifest {
            format: FORMAT.to_owned(),
            version: VERSION,
            kind: Kind::Backup,
            id: "backup-20261205T090807Z".to_owned(),
            edition: Some("self-hosted".to_owned()),
            release: Some("1.0.0".to_owned()),
            written_by: WrittenBy::default(),
            created_at: "2026-12-05T09:08:07Z".to_owned(),
            session: session(),
            master: Some(Database {
                path: "master".to_owned(),
                tag: Some("0001_x".to_owned()),
                gaps: Vec::new(),
                tables: vec![Table {
                    name: "users".to_owned(),
                    columns: vec!["id".to_owned()],
                    rows: 2,
                    bytes: 8,
                    sha256: "ab".to_owned(),
                    parts: vec![Part {
                        file: "master/users.0000.tsv.gz".to_owned(),
                        rows: 2,
                        bytes: 8,
                        sha256: "ab".to_owned(),
                    }],
                    filter: None,
                }],
                sequences: Vec::new(),
            }),
            tenants: Vec::new(),
            skipped: Vec::new(),
            workspace: None,
            files: None,
        };
        let text = serde_json::to_string(&manifest).expect("serialises");
        assert!(text.contains("\"kind\":\"backup\"") && text.contains("\"writtenBy\""));
        let back: Manifest = serde_json::from_str(&text).expect("reads back");
        assert_eq!(back, manifest);
        assert_eq!(back.rows(), 2);
    }
}
