//! What the default WeldAgent (the side panel) uses beyond its own tools:
//! every tool of the workspace's MCP server, found by what it does and
//! called for the person chatting, with their own permissions. It reads
//! (ADR AGENT-018) and changes data (AGENT-019); a change that deletes or
//! reaches outside the workspace waits for the person's yes.
//!
//! The MCP server is a module crate (`weldsuite-mcp`), so this crate doesn't
//! depend on it: the binary implements [`WorkspaceTools`] over it and
//! installs it once at start ([`install_workspace_tools`]), as it does the
//! [`super::ModuleTools`]. Without it (a test, a role that doesn't serve)
//! the side panel has its own tools only.

use std::sync::{Arc, RwLock};

use serde_json::Value;
use weldsuite_db::Tenant;
use weldsuite_ports::BoxFuture;

/// The person the tools are called for, in their workspace.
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

/// How a change that waits for the person's yes starts its refusal: nothing
/// ran, and the chat shows it as waiting, not as failed.
pub const NOT_DONE: &str = "Not done:";

/// The workspace's tools, for one member.
pub trait WorkspaceTools: Send + Sync {
    /// The tools that fit `query`, best first, at most `limit`, with their
    /// input schemas and whether they read or write:
    /// `{ tools: [{ name, access, asksFirst?, description, inputSchema }] }`.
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

    /// One tool that changes data, its answer as text. A tool that deletes
    /// or replaces data, or reaches outside the workspace, runs only when
    /// `confirmed` (the person said yes); otherwise `Err` starts with
    /// [`NOT_DONE`] and tells the model to ask. `Err` is also the refusal or
    /// failure, as for [`Self::read`].
    fn change<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
        confirmed: bool,
    ) -> BoxFuture<'a, Result<String, String>>;
}

static INSTALLED: RwLock<Option<Arc<dyn WorkspaceTools>>> = RwLock::new(None);

/// Installs the process's workspace tools (the binary at start; a test its fake).
pub fn install_workspace_tools(tools: Arc<dyn WorkspaceTools>) {
    if let Ok(mut slot) = INSTALLED.write() {
        *slot = Some(tools);
    }
}

/// The installed workspace tools, if any.
pub(crate) fn workspace_tools() -> Option<Arc<dyn WorkspaceTools>> {
    INSTALLED.read().ok().and_then(|slot| slot.clone())
}
