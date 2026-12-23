//! WeldAgent's tools into the other modules (`weldsuite_agent::tools::ModuleTools`):
//! spreadsheets, boards and WeldMerge, in process. And the side panel's use
//! of the rest of the workspace through the MCP server's tools
//! (`weldsuite_agent::tools::WorkspaceTools`).
//!
//! On Global agent-api calls `sheets-api`, `board-api` and `merge-api` over
//! their internal service bindings. Here the module crates' own library
//! surface does the work (`weldsuite_sheets::agent_call`,
//! `weldsuite_board::agent_call`, `weldsuite_merge::agent_tool`), installed
//! once when the server mounts the agent module. Each call acts for the person
//! the agent works for; the module checks their permissions and access as they
//! are now.
//!
//! Only `serve` installs it. The consume and cron roles do not run agents
//! themselves when they can avoid it: with `RESTATE_INGRESS_URL` the routine
//! sweep and the `weldagent` subscriber enqueue each run as a `weldagent.job`
//! (`weldsuite_agent::launch`), which `serve` runs with these tools. Without
//! a jobs backend that reaches `serve` they run inline and these three tools
//! answer that the module is not available to agents here.

use std::sync::Arc;

use serde_json::Value;
use weldsuite_agent::tools::{ModuleCall, ModuleTools, WorkspaceMember, WorkspaceTools};
use weldsuite_db::{ReadOnlyReason, Tenant, Workspaces};
use weldsuite_ports::BoxFuture;

use super::{AppState, file_stores, merge_state};

pub(super) struct AppModules {
    sheets: weldsuite_sheets::SheetsState,
    board: weldsuite_board::BoardState,
    slides: weldsuite_slides::SlidesState,
    merge: weldsuite_merge::MergeState,
    workspaces: Arc<Workspaces>,
}

impl AppModules {
    pub(super) fn new(state: &AppState) -> Self {
        let events = state.infra.events.clone();
        Self {
            sheets: weldsuite_sheets::SheetsState {
                events: events.clone(),
                files: file_stores(state),
                collab: crate::collab::rooms(state),
            },
            board: weldsuite_board::BoardState {
                events,
                files: file_stores(state),
                collab: crate::collab::rooms(state),
                links: None,
                ai: None,
                master: Some(state.workspaces.master().clone()),
            },
            slides: super::slides_state(state),
            merge: merge_state(state),
            workspaces: Arc::clone(&state.workspaces),
        }
    }

    /// The workspace a call is for, from either id (a run carries whichever
    /// the event or request had): the same resolution the HTTP middleware
    /// does (cached, from the master `workspaces` row), so the restrictions
    /// are the ones a request to that workspace would meet right now.
    async fn workspace(&self, reference: &str) -> Result<WorkspaceScope, String> {
        match self.workspaces.tenant(reference).await {
            Ok(tenant) => Ok(WorkspaceScope::of(&tenant, reference)),
            Err(error) => {
                tracing::error!(%error, reference, "[weldagent] cannot resolve the workspace of a module tool");
                Err("Internal server error".to_owned())
            }
        }
    }
}

/// What a module call needs to know about its workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
struct WorkspaceScope {
    /// `workspaces.id`.
    id: String,
    /// The organization id (room names and bucket keys use it).
    org: String,
    /// Why the workspace may only be read (`readOnlyReason`).
    read_only: Option<ReadOnlyReason>,
    /// The workspace's plan leaves out WeldMerge; the other modules here are
    /// on every plan.
    without_merge: bool,
}

impl WorkspaceScope {
    fn of(tenant: &Tenant, reference: &str) -> Self {
        Self {
            id: tenant.workspace_id.clone(),
            org: tenant
                .clerk_org_id
                .clone()
                .unwrap_or_else(|| reference.to_owned()),
            read_only: tenant
                .restrictions
                .read_only
                .then(|| tenant.read_only_reason())
                .flatten(),
            without_merge: tenant.plan_excludes("weldmerge"),
        }
    }
}

impl ModuleTools for AppModules {
    fn call<'a>(&'a self, call: ModuleCall<'a>) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let WorkspaceScope {
                id: workspace_id,
                org: clerk_org_id,
                read_only,
                without_merge,
            } = self.workspace(call.workspace_id).await?;
            match call.module {
                "sheets" => {
                    let scope = weldsuite_sheets::AgentScope {
                        db: call.db,
                        user_id: call.user_id,
                        clerk_org_id: &clerk_org_id,
                        read_only,
                    };
                    weldsuite_sheets::agent_call(
                        &self.sheets,
                        &scope,
                        call.op,
                        call.id,
                        &call.input,
                    )
                    .await
                }
                "boards" => {
                    let scope = weldsuite_board::AgentScope {
                        db: call.db,
                        user_id: call.user_id,
                        clerk_org_id: &clerk_org_id,
                        workspace_id: &workspace_id,
                        read_only,
                    };
                    weldsuite_board::agent_call(&self.board, &scope, call.op, call.id, &call.input)
                        .await
                }
                "presentations" => {
                    let scope = weldsuite_slides::AgentScope {
                        db: call.db,
                        user_id: call.user_id,
                        workspace_id: &workspace_id,
                        read_only,
                    };
                    weldsuite_slides::agent_call(
                        &self.slides,
                        &scope,
                        call.op,
                        call.id,
                        &call.input,
                    )
                    .await
                }
                "merge" if without_merge => {
                    Err("This workspace's plan does not include weldmerge.".to_owned())
                }
                "merge" => {
                    weldsuite_merge::agent_tool(
                        &self.merge,
                        call.db,
                        &workspace_id,
                        Some(&clerk_org_id),
                        call.user_id,
                        call.agent_id,
                        call.op,
                        &call.input,
                    )
                    .await
                }
                other => Err(format!("Unknown module {other}")),
            }
        })
    }
}

/// What the default WeldAgent (the side panel) uses beyond its own tools
/// (`weldsuite_agent::tools::WorkspaceTools`, ADR AGENT-018, AGENT-019): the
/// MCP server's tools, found and called in process for the person chatting,
/// with their own permissions, as their MCP client would.
struct WorkspaceMcp {
    mcp: weldsuite_mcp::McpState,
}

impl WorkspaceMcp {
    /// An MCP state of its own, without sign-in or settings: the calls take
    /// the member from the chat request, not from a bearer token.
    fn new(state: &AppState) -> Self {
        Self {
            mcp: weldsuite_mcp::McpState::new(
                super::mcp_v1(state),
                state.workspaces.master().clone(),
                Arc::clone(&state.workspaces),
                state.infra.cache.clone(),
                None,
                Arc::default(),
            ),
        }
    }
}

fn mcp_member(member: &WorkspaceMember) -> weldsuite_mcp::assistant::Member {
    weldsuite_mcp::assistant::Member {
        tenant: member.tenant.clone(),
        user_id: member.user_id.clone(),
        permissions: member.permissions.clone(),
        denies: member.denies.clone(),
        role: member.role.clone(),
    }
}

impl WorkspaceTools for WorkspaceMcp {
    fn find<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        query: &'a str,
        limit: usize,
    ) -> BoxFuture<'a, Value> {
        Box::pin(async move {
            weldsuite_mcp::assistant::find(&self.mcp, &mcp_member(member), query, limit).await
        })
    }

    fn read<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            weldsuite_mcp::assistant::read(&self.mcp, &mcp_member(member), name, arguments).await
        })
    }

    fn change<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
        confirmed: bool,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            weldsuite_mcp::assistant::change(
                &self.mcp,
                &mcp_member(member),
                name,
                arguments,
                confirmed,
            )
            .await
        })
    }
}

/// Installs the surface for the agent tools of this process, and the side
/// panel's workspace tools.
pub(super) fn install(state: &AppState) {
    weldsuite_agent::tools::install_module_tools(Arc::new(AppModules::new(state)));
    weldsuite_agent::tools::install_workspace_tools(Arc::new(WorkspaceMcp::new(state)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_db::WorkspaceRestrictions;

    fn tenant(restrictions: WorkspaceRestrictions) -> Tenant {
        Tenant {
            workspace_id: "ws_1".into(),
            clerk_org_id: Some("org_1".into()),
            db: sqlx::PgPool::connect_lazy("postgres://localhost/none").expect("lazy"),
            suspended: false,
            restrictions,
        }
    }

    #[tokio::test]
    async fn a_writable_workspace_carries_no_read_only_reason() {
        let scope = WorkspaceScope::of(&tenant(WorkspaceRestrictions::default()), "ws_1");
        assert_eq!(scope.read_only, None);
        assert_eq!((scope.id.as_str(), scope.org.as_str()), ("ws_1", "org_1"));
    }

    #[tokio::test]
    async fn a_read_only_workspace_carries_its_reason() {
        for reason in [
            ReadOnlyReason::PartnerSuspended,
            ReadOnlyReason::LicenceInactive,
            ReadOnlyReason::DatabaseMove,
        ] {
            let scope = WorkspaceScope::of(
                &tenant(WorkspaceRestrictions {
                    read_only: true,
                    read_only_reason: Some(reason),
                    ..WorkspaceRestrictions::default()
                }),
                "ws_1",
            );
            assert_eq!(scope.read_only, Some(reason));
        }
    }

    #[tokio::test]
    async fn a_plan_without_weldmerge_keeps_its_tools_from_the_agent() {
        let on = |apps: &[&str]| {
            let restrictions = WorkspaceRestrictions {
                licensed_apps: Some(apps.iter().map(|app| (*app).to_owned()).collect()),
                plan_limited: true,
                ..WorkspaceRestrictions::default()
            };
            WorkspaceScope::of(&tenant(restrictions), "ws_1").without_merge
        };
        assert!(on(&["weldmail"]));
        assert!(!on(&["weldmail", "weldmerge"]));
    }

    #[tokio::test]
    async fn the_organization_falls_back_to_the_reference() {
        let mut t = tenant(WorkspaceRestrictions::default());
        t.clerk_org_id = None;
        assert_eq!(WorkspaceScope::of(&t, "ws_1").org, "ws_1");
    }
}
