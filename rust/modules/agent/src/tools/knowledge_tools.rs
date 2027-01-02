//! What the workspace wrote down (`WeldKnow`): the pages about a question, by
//! words and by meaning, with the lines that say it.
//!
//! Only pages the person who drives the turn may open, in teamspaces whose
//! pages may be used for answers (`space_use`). An unattended run has nobody
//! to be narrowed to and reads the open teamspaces.

use serde_json::{Value, json};
use weldsuite_know_domain::content::reading_lines;
use weldsuite_know_domain::{retrieval, space_use};

use super::{ToolContext, ToolError, ToolSpec};

const DEFAULT_PAGES: u64 = 4;
/// How much text the pages of one answer hold together.
const TEXT_CHARS: usize = 9000;

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec {
        id: "knowledge.search",
        name: "search_knowledge",
        description: "Search the pages the workspace wrote down in WeldKnow: how things are done here, prices, agreements, rules, \
            who does what. Use it for every question about how this company works, before answering from memory. \
            Answers with the pages about it, the best first, with their text and when they last changed. \
            Pages can disagree or be old: say so, and name the page a fact comes from.",
        required_permissions: &["knowledge:read"],
        parameters: json!({
            "type": "object",
            "properties": {
                "query": { "type": "string", "minLength": 1, "maxLength": 300,
                    "description": "The question, in the words and the language the workspace would use" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 8 },
            },
            "required": ["query"],
        }),
    }]
}

pub(super) async fn execute(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    let query = args["query"].as_str().unwrap_or_default();
    let limit = usize::try_from(args["limit"].as_u64().unwrap_or(DEFAULT_PAGES)).unwrap_or(1);
    let failed = |error: weldsuite_know_domain::KnowError| {
        tracing::error!(?error, "[weldagent/tools] knowledge search failed");
        ToolError::Database("knowledge search".to_owned())
    };
    let spaces = space_use::for_team(&ctx.db, &ctx.actor_user_id)
        .await
        .map_err(failed)?;
    if spaces.is_empty() {
        return Ok(json!({ "pages": [] }));
    }
    let meaning = match &ctx.ai {
        Some(ai) => {
            let call = retrieval::search_call(&ctx.db, &ctx.workspace_id, ctx.master.clone());
            retrieval::meaning(ai, &call, query).await
        }
        None => None,
    };
    let found = retrieval::find(&ctx.db, &spaces, query, meaning.as_ref(), limit)
        .await
        .map_err(failed)?;
    let each = TEXT_CHARS / found.len().max(1);
    let pages: Vec<Value> = found
        .iter()
        .map(|found| {
            let page = &found.page;
            let text: String = reading_lines(page.content_json.as_ref().unwrap_or(&Value::Null))
                .join("\n")
                .chars()
                .take(each)
                .collect();
            json!({
                "id": page.id,
                "title": page.title,
                "url": format!("/weldknow/page/{}", page.id),
                "changedOn": page.updated_at.date().to_string(),
                "text": text,
            })
        })
        .collect();
    Ok(json!({ "pages": pages }))
}
