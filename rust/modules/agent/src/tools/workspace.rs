//! What the default WeldAgent (the side panel) reads beyond its own tools:
//! every read tool of the workspace's MCP server, found by what it does and
//! called for the person chatting, with their own permissions (ADR
//! AGENT-018).
//!
//! The MCP server is a module crate (`weldsuite-mcp`), so this crate doesn't
//! depend on it: the binary implements [`WorkspaceReads`] over it and
//! installs it once at start ([`install_workspace_reads`]), as it does the
//! [`super::ModuleTools`]. Without it (a test, a role that doesn't serve)
//! the side panel has its own read tools only.

use std::sync::{Arc, RwLock};

use serde_json::Value;
use weldsuite_db::Tenant;
use weldsuite_ports::BoxFuture;

/// The person the reads are for, in their workspace.
#[derive(Debug, Clone)]
pub struct WorkspaceMember {
    pub tenant: Tenant,
    pub user_id: String,
    /// Their effective permissions, denies and role, as the request's
    /// permission layer resolved them.
    pub permissions: Vec<String>,
    pub denies: Vec<String>,
    pub role: String,
}

/// The workspace's read tools, for one member.
pub trait WorkspaceReads: Send + Sync {
    /// The read tools that fit `query`, best first, at most `limit`, with
    /// their input schemas: `{ tools: [{ name, description, inputSchema }] }`.
    fn find<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        query: &'a str,
        limit: usize,
    ) -> BoxFuture<'a, Value>;

    /// One read tool's answer as text. `Err` is the refusal or failure, in
    /// words for the model: an unknown tool, one that changes data, invalid
    /// arguments, the route's error.
    fn read<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>>;
}

static INSTALLED: RwLock<Option<Arc<dyn WorkspaceReads>>> = RwLock::new(None);

/// Installs the process's workspace reads (the binary at start; a test its fake).
pub fn install_workspace_reads(reads: Arc<dyn WorkspaceReads>) {
    if let Ok(mut slot) = INSTALLED.write() {
        *slot = Some(reads);
    }
}

/// The installed workspace reads, if any.
pub(crate) fn workspace_reads() -> Option<Arc<dyn WorkspaceReads>> {
    INSTALLED.read().ok().and_then(|slot| slot.clone())
}
