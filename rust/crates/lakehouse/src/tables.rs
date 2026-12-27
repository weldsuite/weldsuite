//! The lakehouse's tables: WeldPanel's six, five with Global's columns and types
//! (`packages/domains/panel/src/*-v1-schema.json`, `tables.ts`), in the
//! `panel` namespace, and the app analytics history (ADR EVT-023),
//! `analytics.entity_events_v1`. Every table is partitioned by
//! `workspace_id` first (Basin had no partitioning), the event tables and
//! recording chunks also by the day of their time.
//!
//! A column change is a `_v2` table, as on Global.

use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;

use arrow_schema::SchemaRef;
use iceberg::spec::{
    FormatVersion, NestedField, PrimitiveType, Schema, TableProperties, Transform, Type,
    UnboundPartitionSpec,
};
use iceberg::{NamespaceIdent, TableCreation, TableIdent};

/// The namespace WeldPanel's tables live in, so SQL says `panel.events_v1`.
pub const NAMESPACE: &str = "panel";

/// The namespace of the app analytics history: `analytics.entity_events_v1`.
pub const ANALYTICS_NAMESPACE: &str = "analytics";

/// Data files are rolled at this size (the writer flushes at 64 MB of rows,
/// so a flush is one file per partition; compaction aims here).
pub const TARGET_FILE_SIZE_BYTES: usize = 128 * 1024 * 1024;

/// A column's type, as the stream schema files name them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnType {
    /// `string`
    String,
    /// `timestamp`: a UTC instant, microseconds (`timestamptz`).
    Timestamp,
    /// `bool`
    Bool,
    /// `int32`
    Int32,
    /// `int64`
    Int64,
    /// `float64`
    Float64,
}

/// One column of a table.
#[derive(Debug, Clone, Copy)]
pub struct Column {
    /// The column name.
    pub name: &'static str,
    /// Its type.
    pub kind: ColumnType,
    /// `required` in the schema file: never null.
    pub required: bool,
}

const fn req(name: &'static str, kind: ColumnType) -> Column {
    Column {
        name,
        kind,
        required: true,
    }
}

const fn opt(name: &'static str, kind: ColumnType) -> Column {
    Column {
        name,
        kind,
        required: false,
    }
}

use ColumnType::{Bool, Float64, Int32, Int64, String as Text, Timestamp};

/// `events-v1-schema.json`.
const EVENTS: &[Column] = &[
    req("event_id", Text),
    req("workspace_id", Text),
    req("project_id", Text),
    req("name", Text),
    req("ts", Timestamp),
    req("received_at", Timestamp),
    req("distinct_id", Text),
    req("anon_id", Text),
    opt("user_id", Text),
    opt("session_id", Text),
    req("cookieless", Bool),
    req("url", Text),
    req("host", Text),
    req("path", Text),
    opt("title", Text),
    opt("referrer", Text),
    opt("referrer_host", Text),
    opt("utm_source", Text),
    opt("utm_medium", Text),
    opt("utm_campaign", Text),
    opt("utm_content", Text),
    opt("utm_term", Text),
    opt("country", Text),
    opt("region", Text),
    opt("city", Text),
    opt("device_type", Text),
    opt("browser", Text),
    opt("os", Text),
    opt("viewport_w", Int32),
    opt("el_tag", Text),
    opt("el_selector", Text),
    opt("el_text", Text),
    opt("x", Int32),
    opt("y", Int32),
    opt("rel_x", Float64),
    opt("rel_y", Float64),
    opt("scroll_depth", Int32),
    opt("error_message", Text),
    req("properties", Text),
    req("lib", Text),
    req("lib_version", Text),
];

/// `identities-v1-schema.json`.
const IDENTITIES: &[Column] = &[
    req("workspace_id", Text),
    req("project_id", Text),
    req("anon_id", Text),
    req("user_id", Text),
    req("ts", Timestamp),
];

/// `people-v1-schema.json`.
const PEOPLE: &[Column] = &[
    req("workspace_id", Text),
    req("project_id", Text),
    req("user_id", Text),
    req("version", Int64),
    req("ts", Timestamp),
    req("properties", Text),
    req("deleted", Bool),
];

/// `groups-v1-schema.json`.
const GROUPS: &[Column] = &[
    req("workspace_id", Text),
    req("project_id", Text),
    req("group_type", Text),
    req("group_key", Text),
    req("version", Int64),
    req("ts", Timestamp),
    req("properties", Text),
    req("deleted", Bool),
];

/// `replay-chunks-v1-schema.json`.
const REPLAY_CHUNKS: &[Column] = &[
    req("workspace_id", Text),
    req("project_id", Text),
    req("session_id", Text),
    req("seq", Int32),
    req("ts_start", Timestamp),
    req("ts_end", Timestamp),
    req("bytes", Int64),
    req("has_full_snapshot", Bool),
    req("r2_key", Text),
];

/// `bot_events_v1`: a bot's events (ADR PANEL-018), kept out of `events_v1`
/// so that no query has to leave them out. Only what the Bots page shows:
/// no URL, title or properties.
const BOT_EVENTS: &[Column] = &[
    req("event_id", Text),
    req("workspace_id", Text),
    req("project_id", Text),
    req("name", Text),
    req("ts", Timestamp),
    req("received_at", Timestamp),
    req("distinct_id", Text),
    req("anon_id", Text),
    opt("user_id", Text),
    opt("session_id", Text),
    req("host", Text),
    req("path", Text),
    opt("country", Text),
    opt("device_type", Text),
    opt("browser", Text),
    opt("os", Text),
    // `crawler`, `headless`, `datacenter`, `rate` or `manual`.
    req("reason", Text),
    // What the bot calls itself (`Googlebot`).
    opt("bot_name", Text),
];

/// `analytics.entity_events_v1`: one row per entity event, and per record a
/// `snapshot` row from `weldsuite admin analytics snapshot`. `data` and
/// `changes` are JSON object text holding only the reportable fields
/// (`weldsuite_events::history`); `changes` is null when the event had none.
const ENTITY_EVENTS: &[Column] = &[
    req("event_id", Text),
    req("workspace_id", Text),
    // The app code (`weldcrm`, `weldmail`, …; `workspace` for the platform).
    req("app", Text),
    req("entity_type", Text),
    req("entity_id", Text),
    req("action", Text),
    req("occurred_at", Timestamp),
    // The user who caused it, as the event names them (`system` for jobs).
    opt("actor_id", Text),
    // `web`, `mobile`, `api` or `system`.
    opt("source", Text),
    req("data", Text),
    opt("changes", Text),
];

/// One of WeldPanel's tables.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PanelTable {
    /// `panel.events_v1`
    Events,
    /// `panel.identities_v1`
    Identities,
    /// `panel.people_v1`
    People,
    /// `panel.groups_v1`
    Groups,
    /// `panel.replay_chunks_v1`
    ReplayChunks,
    /// `panel.bot_events_v1`
    BotEvents,
}

impl PanelTable {
    /// Every table.
    pub const ALL: [Self; 6] = [
        Self::Events,
        Self::Identities,
        Self::People,
        Self::Groups,
        Self::ReplayChunks,
        Self::BotEvents,
    ];

    /// The table's name in [`NAMESPACE`].
    pub const fn name(self) -> &'static str {
        match self {
            Self::Events => "events_v1",
            Self::Identities => "identities_v1",
            Self::People => "people_v1",
            Self::Groups => "groups_v1",
            Self::ReplayChunks => "replay_chunks_v1",
            Self::BotEvents => "bot_events_v1",
        }
    }

    /// The table by name, `events_v1`.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|table| table.name() == name)
    }

    /// The columns, in schema-file order.
    pub const fn columns(self) -> &'static [Column] {
        match self {
            Self::Events => EVENTS,
            Self::Identities => IDENTITIES,
            Self::People => PEOPLE,
            Self::Groups => GROUPS,
            Self::ReplayChunks => REPLAY_CHUNKS,
            Self::BotEvents => BOT_EVENTS,
        }
    }

    /// The column partitioned by day, if any: retention drops whole days of it.
    pub const fn day_column(self) -> Option<&'static str> {
        match self {
            Self::Events | Self::BotEvents => Some("ts"),
            Self::ReplayChunks => Some("ts_start"),
            Self::Identities | Self::People | Self::Groups => None,
        }
    }

    /// `panel.<name>`.
    pub fn ident(self) -> TableIdent {
        LakeTable::Panel(self).ident()
    }

    /// The Iceberg schema: field ids 1… in column order.
    pub fn schema(self) -> iceberg::Result<Schema> {
        LakeTable::Panel(self).schema()
    }

    /// Identity on `workspace_id`, then `day(<day column>)` where there is one.
    pub fn partition_spec(self) -> iceberg::Result<UnboundPartitionSpec> {
        LakeTable::Panel(self).partition_spec()
    }

    /// What `create_table` gets.
    pub fn creation(self) -> iceberg::Result<TableCreation> {
        LakeTable::Panel(self).creation()
    }
}

/// One of the app analytics history's tables (ADR EVT-023).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AnalyticsTable {
    /// `analytics.entity_events_v1`
    EntityEvents,
}

impl AnalyticsTable {
    /// Every table.
    pub const ALL: [Self; 1] = [Self::EntityEvents];

    /// The table's name in [`ANALYTICS_NAMESPACE`].
    pub const fn name(self) -> &'static str {
        match self {
            Self::EntityEvents => "entity_events_v1",
        }
    }

    /// The columns, in order.
    pub const fn columns(self) -> &'static [Column] {
        match self {
            Self::EntityEvents => ENTITY_EVENTS,
        }
    }

    /// The column partitioned by day.
    pub const fn day_column(self) -> Option<&'static str> {
        match self {
            Self::EntityEvents => Some("occurred_at"),
        }
    }

    /// `analytics.<name>`.
    pub fn ident(self) -> TableIdent {
        LakeTable::Analytics(self).ident()
    }
}

/// Any table of the lakehouse: what the store's writing and upkeep take.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LakeTable {
    Panel(PanelTable),
    Analytics(AnalyticsTable),
}

impl From<PanelTable> for LakeTable {
    fn from(table: PanelTable) -> Self {
        Self::Panel(table)
    }
}

impl From<AnalyticsTable> for LakeTable {
    fn from(table: AnalyticsTable) -> Self {
        Self::Analytics(table)
    }
}

impl fmt::Display for LakeTable {
    /// `panel.events_v1`, `analytics.entity_events_v1`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}", self.namespace(), self.name())
    }
}

impl LakeTable {
    /// Every table, WeldPanel's first.
    pub const ALL: [Self; 7] = [
        Self::Panel(PanelTable::Events),
        Self::Panel(PanelTable::Identities),
        Self::Panel(PanelTable::People),
        Self::Panel(PanelTable::Groups),
        Self::Panel(PanelTable::ReplayChunks),
        Self::Panel(PanelTable::BotEvents),
        Self::Analytics(AnalyticsTable::EntityEvents),
    ];

    /// The namespaces the tables live in.
    pub const NAMESPACES: [&'static str; 2] = [NAMESPACE, ANALYTICS_NAMESPACE];

    /// [`NAMESPACE`] or [`ANALYTICS_NAMESPACE`].
    pub const fn namespace(self) -> &'static str {
        match self {
            Self::Panel(_) => NAMESPACE,
            Self::Analytics(_) => ANALYTICS_NAMESPACE,
        }
    }

    /// The table's name in its namespace.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Panel(table) => table.name(),
            Self::Analytics(table) => table.name(),
        }
    }

    /// The columns, in order.
    pub const fn columns(self) -> &'static [Column] {
        match self {
            Self::Panel(table) => table.columns(),
            Self::Analytics(table) => table.columns(),
        }
    }

    /// The column partitioned by day, if any.
    pub const fn day_column(self) -> Option<&'static str> {
        match self {
            Self::Panel(table) => table.day_column(),
            Self::Analytics(table) => table.day_column(),
        }
    }

    /// `<namespace>.<name>`.
    pub fn ident(self) -> TableIdent {
        TableIdent::new(
            NamespaceIdent::new(self.namespace().to_owned()),
            self.name().to_owned(),
        )
    }

    /// The Iceberg schema: field ids 1… in column order.
    pub fn schema(self) -> iceberg::Result<Schema> {
        let fields = self.columns().iter().zip(1..).map(|(column, id)| {
            let kind = Type::Primitive(match column.kind {
                ColumnType::String => PrimitiveType::String,
                ColumnType::Timestamp => PrimitiveType::Timestamptz,
                ColumnType::Bool => PrimitiveType::Boolean,
                ColumnType::Int32 => PrimitiveType::Int,
                ColumnType::Int64 => PrimitiveType::Long,
                ColumnType::Float64 => PrimitiveType::Double,
            });
            let field = if column.required {
                NestedField::required(id, column.name, kind)
            } else {
                NestedField::optional(id, column.name, kind)
            };
            field.into()
        });
        Schema::builder()
            .with_schema_id(0)
            .with_fields(fields)
            .build()
    }

    /// The Arrow schema of the table as it is made: what a writer's rows
    /// must fit ([`crate::check_row`]).
    pub fn arrow_schema(self) -> crate::Result<SchemaRef> {
        Ok(Arc::new(iceberg::arrow::schema_to_arrow_schema(
            &self.schema()?,
        )?))
    }

    /// Identity on `workspace_id`, then `day(<day column>)` where there is one.
    pub fn partition_spec(self) -> iceberg::Result<UnboundPartitionSpec> {
        let mut builder = UnboundPartitionSpec::builder()
            .with_spec_id(0)
            .add_partition_field(
                self.field_id("workspace_id"),
                "workspace_id",
                Transform::Identity,
            )?;
        if let Some(day) = self.day_column() {
            builder = builder.add_partition_field(
                self.field_id(day),
                format!("{day}_day"),
                Transform::Day,
            )?;
        }
        Ok(builder.build())
    }

    /// What `create_table` gets.
    pub fn creation(self) -> iceberg::Result<TableCreation> {
        Ok(TableCreation::builder()
            .name(self.name().to_owned())
            .schema(self.schema()?)
            .partition_spec(self.partition_spec()?)
            .properties(table_properties())
            .format_version(FormatVersion::V2)
            .build())
    }

    fn field_id(self, name: &str) -> i32 {
        self.columns()
            .iter()
            .zip(1..)
            .find_map(|(column, id)| (column.name == name).then_some(id))
            .unwrap_or_default()
    }
}

/// The tables' properties: zstd Parquet, the target file size, and no
/// automatic retries inside iceberg-rust longer than the writer's own.
fn table_properties() -> HashMap<String, String> {
    HashMap::from([
        (
            TableProperties::PROPERTY_PARQUET_COMPRESSION_CODEC.to_owned(),
            "zstd".to_owned(),
        ),
        (
            TableProperties::PROPERTY_WRITE_TARGET_FILE_SIZE_BYTES.to_owned(),
            TARGET_FILE_SIZE_BYTES.to_string(),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_table_has_a_schema_and_a_partition_spec() {
        for table in LakeTable::ALL {
            let schema = table.schema().expect("a schema");
            assert_eq!(schema.as_struct().fields().len(), table.columns().len());
            let spec = table.partition_spec().expect("a spec");
            assert_ne!(table.field_id("workspace_id"), 0, "{table}");
            assert_eq!(spec.fields()[0].source_id, table.field_id("workspace_id"));
            assert_eq!(
                spec.fields().len(),
                1 + usize::from(table.day_column().is_some())
            );
            if let Some(day) = table.day_column() {
                assert_ne!(table.field_id(day), 0, "{table}");
            }
        }
        for table in PanelTable::ALL {
            assert_eq!(PanelTable::from_name(table.name()), Some(table));
            assert_eq!(table.ident(), LakeTable::from(table).ident());
        }
    }

    #[test]
    fn the_history_lives_in_its_own_namespace_by_workspace_and_day() {
        let table = LakeTable::from(AnalyticsTable::EntityEvents);
        assert_eq!(table.to_string(), "analytics.entity_events_v1");
        assert_eq!(
            AnalyticsTable::EntityEvents.ident().to_string(),
            "analytics.entity_events_v1"
        );
        let names: Vec<&str> = table.columns().iter().map(|column| column.name).collect();
        assert_eq!(
            names,
            [
                "event_id",
                "workspace_id",
                "app",
                "entity_type",
                "entity_id",
                "action",
                "occurred_at",
                "actor_id",
                "source",
                "data",
                "changes",
            ]
        );
        let spec = table.partition_spec().expect("a spec");
        let fields: Vec<String> = spec
            .fields()
            .iter()
            .map(|field| format!("{}:{}", field.name, field.transform))
            .collect();
        assert_eq!(fields, ["workspace_id:identity", "occurred_at_day:day"]);
        // WeldPanel's queries see only their own namespace.
        assert!(
            LakeTable::ALL[..PanelTable::ALL.len()]
                .iter()
                .all(|t| t.namespace() == NAMESPACE)
        );
    }
}
