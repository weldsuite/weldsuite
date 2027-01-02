//! An assistant finds, reads and changes a WeldKnow page, against a real
//! tenant database. Runs when `WELDSUITE_TEST_TENANT_URL` is set.

use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};

use crate::dns_tests::member;
use crate::task_number_tests::serving;
use crate::{McpSession, McpState, rpc};

struct Assistant {
    server: McpState,
    session: McpSession,
    parts: Parts,
}

impl Assistant {
    /// A tool's answer as text, and whether it is an error.
    async fn call(&self, name: &str, arguments: Value) -> (String, bool) {
        let message = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": name, "arguments": arguments },
        });
        let answer = rpc::handle(&self.server, &self.session, &self.parts, &message).await;
        let result = &answer["result"];
        let text = result["content"][0]["text"].as_str().unwrap_or_default();
        (text.to_owned(), result["isError"] == true)
    }

    async fn done(&self, name: &str, arguments: Value) -> String {
        let (text, failed) = self.call(name, arguments).await;
        assert!(!failed, "{name}: {text}");
        text
    }
}

/// The id of the record in an answer (`id=kpag_…` in its comment).
fn id_in(text: &str) -> String {
    text.split(" id=")
        .nth(1)
        .and_then(|rest| rest.split([' ', '-']).next())
        .unwrap_or_else(|| panic!("no id in {text}"))
        .to_owned()
}

#[tokio::test]
#[allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    reason = "one page, from made to gone"
)]
async fn a_page_is_found_read_and_changed_as_markdown() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).expect("tenant pool");
    // Who makes a teamspace has to be someone of the workspace.
    sqlx::query(
        "insert into workspace_members (id, user_id, role, status)
         select 'wmem_mcpknow', 'user_member', 'MEMBER', 'ACTIVE'
         where not exists (select 1 from workspace_members where user_id = 'user_member')",
    )
    .execute(&db)
    .await
    .expect("member");
    let (mut parts, ()) = http::Request::builder()
        .body(())
        .expect("request")
        .into_parts();
    parts.extensions.insert(Tenant {
        workspace_id: "ws_test".to_owned(),
        clerk_org_id: Some("org_test".to_owned()),
        db: db.clone(),
        suspended: false,
        restrictions: WorkspaceRestrictions::default(),
    });
    let assistant = Assistant {
        server: serving("know"),
        session: member(&[
            "knowledge:read",
            "knowledge:create",
            "knowledge:update",
            "knowledge:delete",
        ]),
        parts,
    };

    let space = id_in(
        &assistant
            .done("create_knowledge_space", json!({ "name": "Engineering" }))
            .await,
    );
    let above = id_in(
        &assistant
            .done(
                "create_knowledge_page",
                json!({ "spaceId": space, "title": "Decisions" }),
            )
            .await,
    );
    let body = "## Context\n\nSee [the plan](/weldknow/page/kpag_x).\n\n## Limits\n\n| Plan | Zonnebloemen |\n|---|---|\n| Free | 3 |\n\n```rust\nlet a = 1;\n```";
    let made = assistant
        .done(
            "create_knowledge_page",
            json!({ "spaceId": space, "parentId": above, "title": "BILL-900", "content": body }),
        )
        .await;
    assert!(!made.contains("tableContent"), "{made}");
    let page = id_in(&made);

    // By a word that is only in the table, with where the page is.
    let found = assistant
        .done(
            "find_knowledge",
            json!({ "q": "how many zonnebloemen?", "spaceId": space }),
        )
        .await;
    assert!(found.contains("BILL-900"), "{found}");
    assert!(found.contains("Path: Decisions"), "{found}");

    let tree = assistant
        .done("get_knowledge_page_tree", json!({ "spaceId": space }))
        .await;
    assert!(
        tree.contains("Decisions") && tree.contains("BILL-900"),
        "{tree}"
    );
    assert!(tree.contains(&page), "{tree}");
    assert!(!tree.contains("zonnebloemen"), "{tree}");

    let edits = json!([
        { "find": "| Free | 3 |", "replace": "| Free | 5 |\n| Business | 50 |" },
        { "find": "let a = 1;", "replace": "let a = 2;" },
    ]);
    let changed = assistant
        .done(
            "update_knowledge_page",
            json!({ "id": page, "edits": edits }),
        )
        .await;
    assert!(!changed.contains("tableContent"), "{changed}");
    // By its name, like every record.
    let read = assistant
        .done("get_knowledge_page", json!({ "id": "BILL-900" }))
        .await;
    for part in [
        "See [the plan](/weldknow/page/kpag_x).",
        "| Free | 5 |\n| Business | 50 |",
        "```rust\nlet a = 2;\n```",
    ] {
        assert!(read.contains(part), "{part} in {read}");
    }
    let section = assistant
        .done(
            "get_knowledge_page",
            json!({ "id": page, "section": "Context" }),
        )
        .await;
    assert!(
        section.contains("the plan") && !section.contains("Business"),
        "{section}"
    );

    let gone = json!([{ "find": "| Free | 3 |", "replace": "" }]);
    let (refused, failed) = assistant
        .call(
            "update_knowledge_page",
            json!({ "id": page, "edits": gone }),
        )
        .await;
    assert!(
        failed && refused.contains("does not hold this text"),
        "{refused}"
    );

    // What was there is in the page's history.
    let kept: String =
        sqlx::query_scalar("select content::text from knowledge_page_versions where page_id = $1")
            .bind(&page)
            .fetch_one(&db)
            .await
            .expect("one version");
    assert!(kept.contains("let a = 1;"), "{kept}");

    assistant
        .done("delete_knowledge_space", json!({ "id": space }))
        .await;
}
