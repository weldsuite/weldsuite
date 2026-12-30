//! The workspace as WeldAgent's side panel uses it: the tools an MCP client
//! of the same member gets, found and called in process, with the member's
//! own permissions (ADR AGENT-018, AGENT-019).
//!
//! [`find`] lists the tools that read and the ones that change data, each
//! marked. [`read`] calls only tools that read. [`change`] calls the others,
//! and refuses one that deletes or replaces data, or reaches outside the
//! workspace, until the person has said yes ([`asks_first`]). The server
//! installs these behind `weldsuite_agent::tools::WorkspaceTools`.

use http::request::Parts;
use serde_json::{Map, Value, json};
use weldsuite_core_domain::api_rate_limit::plan_rate;
use weldsuite_db::Tenant;
use weldsuite_external_api::tier_from_plan;

use crate::call::{Shape, call_named, is_read_only, refused_write};
use crate::discovery::{self, Entry};
use crate::{McpSession, McpState};

/// The person the assistant works for, in their workspace.
#[derive(Debug, Clone)]
pub struct Member {
    pub tenant: Tenant,
    pub user_id: String,
    /// Their effective permissions and denies, and their role, as the
    /// platform's permission layer resolved them for the request.
    pub permissions: Vec<String>,
    pub denies: Vec<String>,
    pub role: String,
}

/// The most tools one [`find`] gives.
pub const MAX_FOUND: usize = 10;

/// The most characters of one answer the model gets; a longer answer is cut
/// with a note to ask for less.
const MAX_ANSWER_CHARS: usize = 24_000;

/// The member as an MCP session: what the `/v1` routes see as their caller,
/// on their workspace's plan.
async fn session(state: &McpState, member: &Member) -> McpSession {
    let plan = plan_rate(
        &state.master,
        state.cache.as_ref(),
        &member.tenant.workspace_id,
    )
    .await;
    session_of(member, tier_from_plan(plan.slug.as_deref()))
}

/// [`session`] with the plan's tier already known.
fn session_of(member: &Member, tier: &str) -> McpSession {
    let tenant = &member.tenant;
    McpSession {
        token_id: "weldagent".to_owned(),
        user_id: member.user_id.clone(),
        clerk_org_id: tenant
            .clerk_org_id
            .clone()
            .unwrap_or_else(|| tenant.workspace_id.clone()),
        workspace_id: tenant.workspace_id.clone(),
        workspace_name: String::new(),
        tier: tier.to_owned(),
        database_url: None,
        permissions: member.permissions.clone(),
        permission_denies: member.denies.clone(),
        role: member.role.clone(),
        client_id: None,
        licensed_apps: tenant.licensed_apps().map(<[String]>::to_vec),
        plan_limited: tenant.restrictions.plan_limited,
        read_only: tenant.restrictions.read_only,
        read_only_reason: tenant
            .read_only_reason()
            .map(|reason| reason.as_str().to_owned()),
    }
}

/// A request's parts carrying the tenant, as [`crate::auth::authenticate`]
/// leaves them for a tool call.
fn parts(tenant: &Tenant) -> Parts {
    let (mut parts, ()) = http::Request::new(()).into_parts();
    parts.extensions.insert(tenant.clone());
    parts
}

/// Whether a tool that changes data waits for the person's yes: its hints
/// warn ([`warns`]), and it isn't an everyday change that runs as soon as the
/// person asks for it ([`crate::annotations::runs_when_asked`]).
pub(crate) fn asks_first(entry: &Entry) -> bool {
    !entry.runs_when_asked && warns(&entry.definition)
}

/// Whether a tool's hints warn: it deletes or replaces data
/// (`destructiveHint`), or reaches people or systems outside the workspace
/// (`openWorldHint`: a reply to a customer, a public file or article, a
/// campaign launch, DNS, a webhook). A tool that doesn't say is taken to do
/// both, the spec's own default.
fn warns(definition: &Value) -> bool {
    let hint = |key: &str| {
        definition
            .pointer(&format!("/annotations/{key}"))
            .and_then(Value::as_bool)
            .unwrap_or(true)
    };
    !is_read_only(definition) && (hint("destructiveHint") || hint("openWorldHint"))
}

/// What a found tool shows the model: its name, whether it reads or writes,
/// what it does and its input schema (`search_tools`' summary), and
/// `asksFirst` on a write that waits for the person's yes.
fn summary(entry: &Entry) -> Value {
    let mut summary = entry.summary();
    if asks_first(entry)
        && let Some(object) = summary.as_object_mut()
    {
        object.insert("asksFirst".to_owned(), Value::Bool(true));
    }
    summary
}

/// The tools that fit `query`, best first, at most `limit` (1 to
/// [`MAX_FOUND`]): `{ tools: [{ name, access, asksFirst?, description,
/// inputSchema }] }`, and how many tools the member has in all.
pub async fn find(state: &McpState, member: &Member, query: &str, limit: usize) -> Value {
    let session = session(state, member).await;
    found(state, &session, &parts(&member.tenant), query, limit).await
}

/// [`find`] for a member already made a session.
async fn found(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    query: &str,
    limit: usize,
) -> Value {
    let entries: Vec<Entry> = discovery::available(state, session, parts).await;
    let found = discovery::search(&entries, query, limit.clamp(1, MAX_FOUND));
    json!({
        "tools": found.into_iter().map(summary).collect::<Vec<_>>(),
        "toolsInAll": entries.len(),
    })
}

/// How a call may go: a read, or a change the person has (or hasn't yet)
/// said yes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Call {
    Read,
    Change { confirmed: bool },
}

/// One read tool's answer, as text the model reads. `Err`: the refusal or
/// the failure, in words for the model (no such tool for this member, a tool
/// that changes data, invalid arguments, the route's error).
///
/// # Errors
///
/// As above.
pub async fn read(
    state: &McpState,
    member: &Member,
    name: &str,
    arguments: &Value,
) -> Result<String, String> {
    let session = session(state, member).await;
    answer(
        state,
        &session,
        &parts(&member.tenant),
        name,
        arguments,
        Call::Read,
    )
    .await
}

/// One tool that changes data, called for the member: its answer as text
/// the model reads. A tool that [`asks_first`] runs only with `confirmed`
/// (the person said yes); without it nothing happens and the model is told
/// to ask. `Err`: that, or the refusal or failure, in words for the model.
///
/// # Errors
///
/// As above.
pub async fn change(
    state: &McpState,
    member: &Member,
    name: &str,
    arguments: &Value,
    confirmed: bool,
) -> Result<String, String> {
    let session = session(state, member).await;
    answer(
        state,
        &session,
        &parts(&member.tenant),
        name,
        arguments,
        Call::Change { confirmed },
    )
    .await
}

/// What the model is told when a change waits for the person's yes. It starts
/// with `Not done:` (the agent module's `NOT_DONE`), so the chat shows the step
/// as waiting instead of failed.
fn not_confirmed(name: &str, definition: &Value) -> String {
    let outside = definition
        .pointer("/annotations/openWorldHint")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let what = if outside {
        "reaches people or systems outside the workspace"
    } else {
        "deletes or replaces data"
    };
    format!(
        "Not done: {name} {what}. Tell the user in a sentence or two exactly what it will do, and ask them to confirm. \
         Call it again with confirmed=true only after they say yes."
    )
}

/// [`read`] and [`change`] for a member already made a session.
async fn answer(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    name: &str,
    arguments: &Value,
    call: Call,
) -> Result<String, String> {
    let Some(entry) = discovery::find(state, session, parts, name).await else {
        return Err(format!(
            "No tool is named {name}, or this person may not use it. Find tools with find_workspace_tools."
        ));
    };
    match call {
        Call::Read if !entry.read_only() => return Err(text_of(&refused_write(name))),
        Call::Change { confirmed: false } if asks_first(&entry) => {
            return Err(not_confirmed(name, &entry.definition));
        }
        _ => {}
    }
    let empty = Value::Object(Map::new());
    let arguments = if arguments.is_null() {
        &empty
    } else {
        arguments
    };
    let result = call_named(
        state,
        session,
        parts,
        name,
        arguments,
        Shape::Presented,
        call == Call::Read,
    )
    .await;
    let text = cut(text_of(&result));
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        Err(text)
    } else {
        Ok(text)
    }
}

/// The text of a `CallToolResult`.
fn text_of(result: &Value) -> String {
    result
        .get("content")
        .and_then(Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

/// At most [`MAX_ANSWER_CHARS`], cut at a line, with a note when cut.
fn cut(text: String) -> String {
    if text.chars().count() <= MAX_ANSWER_CHARS {
        return text;
    }
    let head: String = text.chars().take(MAX_ANSWER_CHARS).collect();
    let head = head.rfind('\n').map_or(head.as_str(), |end| &head[..end]);
    format!(
        "{head}\n… (cut: the answer was longer. Ask for fewer records, with a filter or a smaller limit.)"
    )
}

#[cfg(test)]
mod tests {
    use weldsuite_db::WorkspaceRestrictions;

    use super::*;
    use crate::dns_tests::{lazy_pool, server};

    /// A member of the harness's workspace (only WeldHost mounted). The
    /// calls stop at argument checks or the read-only rule, before any
    /// database.
    fn member_with(permissions: &[&str]) -> Member {
        Member {
            tenant: Tenant {
                workspace_id: "ws_test".to_owned(),
                clerk_org_id: None,
                db: lazy_pool(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            },
            user_id: "user_reader".to_owned(),
            permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
            denies: vec!["dns:delete".to_owned()],
            role: "member".to_owned(),
        }
    }

    fn names(found: &Value) -> Vec<String> {
        found["tools"]
            .as_array()
            .expect("tools")
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect()
    }

    #[tokio::test]
    async fn the_session_is_the_member_in_their_workspace() {
        let session = session_of(&member_with(&["dns:read"]), "starter");
        assert_eq!(session.user_id, "user_reader");
        assert_eq!(session.workspace_id, "ws_test");
        // Without an old organization id, the workspace's own.
        assert_eq!(session.clerk_org_id, "ws_test");
        assert_eq!(session.permissions, ["dns:read"]);
        assert_eq!(session.permission_denies, ["dns:delete"]);
        assert_eq!(session.role, "member");
        assert_eq!(session.tier, "starter");
        assert!(!session.read_only);
    }

    #[tokio::test]
    async fn find_lists_the_tools_the_member_may_use_and_marks_the_writes() {
        let state = server();
        let reader = member_with(&["dns:read"]);
        let session = session_of(&reader, "enterprise");
        let parts = parts(&reader.tenant);

        let found = found(&state, &session, &parts, "dns records", MAX_FOUND).await;
        let tools = names(&found);
        assert!(
            tools.iter().any(|name| name == "search_dns_records"),
            "{found}"
        );
        // A reader gets no tool that changes DNS.
        assert!(
            !tools
                .iter()
                .any(|name| name.starts_with("create_") || name.starts_with("delete_")),
            "{found}"
        );
        assert!(found["tools"][0]["inputSchema"].is_object(), "{found}");
        assert_eq!(found["tools"][0]["access"], "read", "{found}");
        assert!(found["tools"][0].get("asksFirst").is_none(), "{found}");
        assert!(found["toolsInAll"].as_u64().unwrap_or_default() > 0);

        // One who may change domains gets the writes too, marked; the ones
        // that delete or reach outside the workspace ask first.
        let editor = member_with(&[
            "domains:read",
            "domains:update",
            "domains:delete",
            "dns:read",
            "dns:create",
        ]);
        let editor = session_of(&editor, "enterprise");
        let tool = |name: &'static str| {
            let (state, editor, parts) = (&state, &editor, &parts);
            async move {
                let found = super::found(state, editor, parts, name, MAX_FOUND).await;
                found["tools"]
                    .as_array()
                    .and_then(|tools| tools.iter().find(|tool| tool["name"] == name))
                    .cloned()
                    .unwrap_or_else(|| panic!("{name} not found: {found}"))
            }
        };
        let update = tool("update_domain").await;
        assert_eq!(update["access"], "write", "{update}");
        assert!(update.get("asksFirst").is_none(), "{update}");
        let delete = tool("delete_domain").await;
        assert_eq!(delete["asksFirst"], true, "{delete}");
        let outside = tool("create_dns_record").await;
        assert_eq!(outside["asksFirst"], true, "{outside}");

        let one = super::found(&state, &session, &parts, "dns records", 1).await;
        assert_eq!(names(&one).len(), 1);

        let nobody = member_with(&[]);
        let none = super::found(
            &state,
            &session_of(&nobody, "enterprise"),
            &parts,
            "dns records",
            MAX_FOUND,
        )
        .await;
        assert!(
            !names(&none).iter().any(|name| name.contains("dns")),
            "{none}"
        );
    }

    #[tokio::test]
    async fn read_calls_a_read_tool_and_refuses_the_rest() {
        let state = server();
        let admin = member_with(&["*"]);
        let session = session_of(&admin, "enterprise");
        let parts = parts(&admin.tenant);

        let refused = answer(
            &state,
            &session,
            &parts,
            "create_dns_record",
            &json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www" }),
            Call::Read,
        )
        .await
        .expect_err("a write");
        assert!(refused.contains("changes data"), "{refused}");

        let unknown = answer(
            &state,
            &session,
            &parts,
            "no_such_tool",
            &json!({}),
            Call::Read,
        )
        .await
        .expect_err("no such tool");
        assert!(
            unknown.starts_with("No tool is named no_such_tool"),
            "{unknown}"
        );

        let reader = member_with(&["dns:read"]);
        let not_theirs = answer(
            &state,
            &session_of(&reader, "enterprise"),
            &parts,
            "delete_dns_record",
            &json!({}),
            Call::Read,
        )
        .await
        .expect_err("not this member's");
        assert!(not_theirs.starts_with("No tool is named delete_dns_record"));

        // A read reaches the tool: its own argument check answers, also for
        // no arguments at all.
        let invalid = answer(
            &state,
            &session,
            &parts,
            "search_dns_records",
            &Value::Null,
            Call::Read,
        )
        .await
        .expect_err("invalid arguments");
        assert!(
            invalid.contains("Invalid arguments for tool search_dns_records"),
            "{invalid}"
        );
    }

    #[tokio::test]
    async fn a_change_runs_and_one_that_deletes_or_reaches_out_waits_for_a_yes() {
        let state = server();
        let admin = member_with(&["*"]);
        let session = session_of(&admin, "enterprise");
        let parts = parts(&admin.tenant);
        let change = |name: &'static str, confirmed: bool| {
            let (state, session, parts) = (&state, &session, &parts);
            async move {
                answer(
                    state,
                    session,
                    parts,
                    name,
                    &json!({}),
                    Call::Change { confirmed },
                )
                .await
                .expect_err("refused before any database")
            }
        };

        // A plain update runs at once: the tool's own argument check answers.
        let update = change("update_domain", false).await;
        assert!(
            update.contains("Invalid arguments for tool update_domain"),
            "{update}"
        );
        // A delete waits for the person's yes, then runs.
        let delete = change("delete_domain", false).await;
        assert!(
            delete.starts_with("Not done: delete_domain deletes or replaces data."),
            "{delete}"
        );
        let delete = change("delete_domain", true).await;
        assert!(
            delete.contains("Invalid arguments for tool delete_domain"),
            "{delete}"
        );
        // So does one that reaches outside the workspace.
        let outside = change("create_dns_record", false).await;
        assert!(
            outside.contains("reaches people or systems outside the workspace"),
            "{outside}"
        );
        // A denied tool stays out of reach, confirmed or not.
        let denied = change("delete_dns_record", true).await;
        assert!(
            denied.starts_with("No tool is named delete_dns_record"),
            "{denied}"
        );
    }

    #[test]
    fn hints_warn_and_a_missing_one_does_too() {
        let tool = |annotations: Value| json!({ "annotations": annotations });
        assert!(!warns(&tool(json!({ "readOnlyHint": true }))));
        assert!(!warns(&tool(
            json!({ "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false })
        )));
        assert!(warns(&tool(
            json!({ "readOnlyHint": false, "destructiveHint": true, "openWorldHint": false })
        )));
        assert!(warns(&tool(
            json!({ "readOnlyHint": false, "destructiveHint": false, "openWorldHint": true })
        )));
        assert!(warns(&tool(json!({ "readOnlyHint": false }))));
        assert!(warns(&json!({})));
    }

    #[test]
    fn a_long_answer_is_cut_at_a_line_with_a_note() {
        let line = "x".repeat(99);
        let text = vec![line.as_str(); 400].join("\n");
        let cut = cut(text);
        assert!(cut.chars().count() < MAX_ANSWER_CHARS + 200);
        assert!(cut.ends_with("smaller limit.)"));
        assert!(cut.lines().rev().nth(1).is_some_and(|l| l == line));
        assert_eq!(super::cut("short".to_owned()), "short");
    }

    #[test]
    fn the_text_of_a_result_is_its_text_parts() {
        let result = json!({ "content": [{ "type": "text", "text": "a" }, { "type": "text", "text": "b" }] });
        assert_eq!(text_of(&result), "a\nb");
        assert_eq!(text_of(&json!({})), "");
    }
}
