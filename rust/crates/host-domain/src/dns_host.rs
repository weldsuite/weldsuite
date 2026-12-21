//! The DNS host port: where customer zones and their records live. Hetzner's
//! Cloud DNS ([`crate::hetzner`]) implements [`DnsHost`].
//!
//! Errors carry a kind and a message, since the routes
//! answer with them.

use std::fmt;
use std::sync::Arc;

use serde_json::Value;
use weldsuite_ports::BoxFuture;

/// What went wrong with a zone call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZoneErrorKind {
    /// The zone exists in another account, or belongs to another workspace.
    InAnotherAccount,
    AuthFailed,
    InvalidDomain,
    Unknown,
}

/// A failed zone call.
#[derive(Debug, Clone)]
pub struct ZoneError {
    pub kind: ZoneErrorKind,
    pub message: String,
}

impl fmt::Display for ZoneError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ZoneError {:?}: {}", self.kind, self.message)
    }
}

/// A zone as created or read.
#[derive(Debug, Clone)]
pub struct Zone {
    pub id: String,
    pub nameservers: Vec<String>,
    pub status: String,
}

/// A DNS record, flattened.
#[derive(Debug, Clone)]
pub struct DnsRecord {
    pub id: String,
    /// The type when the client can edit it (A, AAAA, CNAME, MX, TXT, CAA,
    /// SRV, NS), else `None`.
    pub editable_type: Option<String>,
    pub name: String,
    /// The value as users type it (TXT unquoted; SRV and CAA in zone-file form).
    pub content: String,
    pub ttl: Value,
    pub priority: Value,
    pub comment: Value,
    /// The structured `data` (SRV, CAA), `Null` without it.
    pub data: Value,
}

/// A record to write.
#[derive(Debug, Clone)]
pub struct RecordInput {
    pub kind: String,
    pub name: String,
    pub content: String,
    pub ttl: Option<f64>,
    pub priority: Option<f64>,
    pub comment: Option<String>,
}

/// What a create did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Created {
    Created,
    /// The record was already there.
    Duplicate,
}

/// A record a create or an update left at the DNS host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Written {
    pub outcome: Created,
    /// The record's id as [`DnsHost::list_records`] lists it
    /// (`dns_records.external_record_id`), `None` when the host doesn't list
    /// it yet.
    pub id: Option<String>,
}

/// A DNS hosting provider.
pub trait DnsHost: Send + Sync {
    /// Creates the zone of a domain.
    fn create_zone<'a>(&'a self, domain: &'a str) -> BoxFuture<'a, Result<Zone, ZoneError>>;
    /// Reads a zone: `None` when the zone no longer exists.
    fn get_zone<'a>(&'a self, zone_id: &'a str) -> BoxFuture<'a, Result<Option<Zone>, ZoneError>>;
    /// Deletes a zone: a failure is logged, never returned.
    fn delete_zone<'a>(&'a self, zone_id: &'a str) -> BoxFuture<'a, ()>;
    /// Every record of a zone, every page.
    fn list_records<'a>(
        &'a self,
        zone_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<DnsRecord>, ZoneError>>;
    /// Creates a record (or finds it already there), with its id.
    fn create_record<'a>(
        &'a self,
        zone_id: &'a str,
        record: &'a RecordInput,
    ) -> BoxFuture<'a, Result<Written, ZoneError>>;
    /// Updates a record, with its id afterwards (an id can follow the
    /// record's value), `None` when the host doesn't list it yet.
    fn update_record<'a>(
        &'a self,
        zone_id: &'a str,
        record_id: &'a str,
        record: &'a RecordInput,
    ) -> BoxFuture<'a, Result<Option<String>, ZoneError>>;
    /// Deletes a record: a record already gone is no error.
    fn delete_record<'a>(
        &'a self,
        zone_id: &'a str,
        record_id: &'a str,
    ) -> BoxFuture<'a, Result<(), ZoneError>>;
}

/// The DNS host a request uses.
pub type Dns = Arc<dyn DnsHost>;
