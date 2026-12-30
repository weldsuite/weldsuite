//! MCP tool annotations (`lib/tool-annotations.ts`): every listed tool has a
//! title and says whether it only reads or may destroy data, derived from the
//! HTTP method it calls. The house tools carry theirs in the catalog, with
//! their hand-set overrides (`openWorldHint` when a call leaves the
//! workspace, `destructiveHint` when one replaces data); the WeldApps tools'
//! are derived here from their action.

use http::Method;
use serde_json::{Value, json};

/// `toolTitle`: `search_tasks` → "Search tasks".
pub(crate) fn tool_title(name: &str) -> String {
    let words = name
        .split('_')
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = words.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    })
}

/// `annotationsFor(method, title)`: GET reads; POST creates or starts
/// something, again when repeated; PATCH and PUT overwrite what was there,
/// nothing more when repeated; DELETE removes. Every tool sets
/// `readOnlyHint`, `destructiveHint` and `openWorldHint`, reads included, as
/// `OpenAI`'s app review asks. Its rules count overwriting, revoking access
/// and sending a message as destructive, so a tool that updates a record is.
/// Whether `WeldAgent` asks before such an update is [`runs_when_asked`]'s. A method the tool cannot know up front (a WeldApps tool's
/// `api.request` with an unrecognised method) is a write that may destroy
/// data, the spec's own default.
pub(crate) fn annotations_for(method: Option<&str>, title: &str) -> Value {
    let method = method.unwrap_or_default().to_uppercase();
    if method == "GET" {
        return read_only(title);
    }
    let (destructive, idempotent) = match method.as_str() {
        "POST" => (false, false),
        "PATCH" | "PUT" | "DELETE" => (true, true),
        _ => (true, false),
    };
    json!({
        "title": title,
        "readOnlyHint": false,
        "destructiveHint": destructive,
        "idempotentHint": idempotent,
        "openWorldHint": false,
    })
}

/// A read's annotations: every hint said, none of them a warning.
pub(crate) fn read_only(title: &str) -> Value {
    json!({
        "title": title,
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false,
    })
}

/// Whether a tool that changes data runs in `WeldAgent`'s chat as soon as the
/// person asks for the change, though its hints warn (ADR AGENT-019): an
/// update of a record's fields, and a few everyday changes that stay in the
/// workspace. The hints are for clients outside, which weigh every overwrite
/// alike; asking before each "set this task to done" would make the chat
/// useless. An update that replaces a whole body or reaches outside the
/// workspace still waits for a yes.
pub(crate) fn runs_when_asked(name: &str, method: &Method, annotations: &Value) -> bool {
    match name {
        // The body, or who may read the space, is replaced.
        "update_knowledge_page" | "update_knowledge_space" => false,
        "label_email"
        | "move_email"
        | "move_knowledge_page"
        | "create_reach_prospect"
        | "import_reach_prospects"
        | "add_reach_suppressions"
        | "bound_unsubscribe_contact"
        | "upload_social_media" => true,
        _ => *method == Method::PATCH && annotations["openWorldHint"] == false,
    }
}

#[cfg(test)]
mod tests {
    use http::Method;
    use serde_json::{Value, json};

    use super::{annotations_for, read_only, runs_when_asked, tool_title};
    use crate::catalog::catalog;

    /// The tools whose annotations `registry.ts` sets by hand, over the method's.
    fn overrides(name: &str) -> Value {
        match name {
            // Can publish something for anyone to read.
            "create_article"
            | "update_article"
            | "create_file"
            | "update_file"
            // Takes a public page or link away.
            | "delete_article"
            | "delete_file"
            // An endpoint that outside systems call.
            | "create_webhook"
            | "update_webhook"
            // A DNS record is written to the DNS host and served publicly.
            | "create_dns_record"
            | "update_dns_record"
            | "delete_dns_record"
            // Fetches the file from any address it is given.
            | "upload_social_media" => json!({ "openWorldHint": true }),
            // Sends a message to someone outside, which can't be recalled.
            "add_conversation_message"
            | "launch_reach_campaign"
            | "resume_reach_campaign"
            | "send_invoice"
            | "add_prospects_to_reach_campaign"
            | "bound_subscribe_contact" => {
                json!({ "destructiveHint": true, "openWorldHint": true })
            }
            // Takes something away or overwrites it, though it is a POST.
            "label_email"
            | "move_email"
            | "move_knowledge_page"
            | "create_reach_prospect"
            | "import_reach_prospects"
            | "add_reach_suppressions"
            | "bound_unsubscribe_contact"
            | "undo_bank_booking" => json!({ "destructiveHint": true }),
            "remove_reach_prospect_list_members" => {
                json!({ "destructiveHint": true, "idempotentHint": true })
            }
            // A POST only because the question is its body.
            "weldpanel_query" | "analyze_stock" | "analyze_sales" => json!({
                "readOnlyHint": true,
                "idempotentHint": true,
            }),
            _ => json!({}),
        }
    }

    /// A house tool's annotations as the catalog lists them.
    fn hints(name: &str) -> &'static Value {
        &catalog().tool(name).expect(name).definition["annotations"]
    }

    #[test]
    fn titles_a_snake_case_name() {
        assert_eq!(
            tool_title("add_prospects_to_reach_campaign"),
            "Add prospects to reach campaign"
        );
        assert_eq!(tool_title("search_tasks"), "Search tasks");
        assert_eq!(tool_title("_list__items_"), "List items");
        assert_eq!(tool_title(""), "");
    }

    #[test]
    fn hints_follow_the_method() {
        assert_eq!(
            annotations_for(Some("GET"), "Search tasks"),
            json!({
                "title": "Search tasks",
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false,
            })
        );
        assert_eq!(
            annotations_for(Some("POST"), "Send"),
            json!({
                "title": "Send",
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false,
            })
        );
        for method in ["PATCH", "put"] {
            let edit = annotations_for(Some(method), "Edit");
            assert_eq!(edit["idempotentHint"], true);
            assert_eq!(edit["destructiveHint"], true);
        }
        assert_eq!(annotations_for(Some("get"), "Read")["readOnlyHint"], true);
        let delete = annotations_for(Some("DELETE"), "Drop");
        assert_eq!(delete["destructiveHint"], true);
        assert_eq!(delete["idempotentHint"], true);
        // An unknown method is refused at call time; until then assume the worst.
        for method in [Some("TRACE"), None] {
            assert_eq!(
                annotations_for(method, "Odd"),
                json!({
                    "title": "Odd",
                    "readOnlyHint": false,
                    "destructiveHint": true,
                    "idempotentHint": false,
                    "openWorldHint": false,
                })
            );
        }
    }

    /// The catalog's titles and annotations, written by the TypeScript
    /// worker, are this derivation with the hand-set overrides on top.
    #[test]
    fn the_catalog_matches_the_derivation() {
        for tool in &catalog().tools {
            let definition = &tool.definition;
            let title = tool_title(&tool.name);
            assert_eq!(definition["title"], title.as_str(), "{}", tool.name);
            let mut expected = annotations_for(Some(tool.method.as_str()), &title);
            if let (Some(hints), Value::Object(overrides)) =
                (expected.as_object_mut(), overrides(&tool.name))
            {
                hints.extend(overrides);
            }
            assert_eq!(definition["annotations"], expected, "{}", tool.name);
        }
    }

    #[test]
    fn marks_house_tools_by_their_method() {
        for tool in &catalog().tools {
            let listed = &tool.definition["annotations"];
            let name = tool.name.as_str();
            let reads_only = tool.method == Method::GET
                || matches!(name, "weldpanel_query" | "analyze_stock" | "analyze_sales");
            assert_eq!(listed["readOnlyHint"], reads_only, "{name}");
            // OpenAI's app review asks for all three hints on every tool.
            assert!(listed["destructiveHint"].is_boolean(), "{name}");
            assert!(listed["openWorldHint"].is_boolean(), "{name}");
            if reads_only {
                assert_eq!(listed["destructiveHint"], false, "{name}");
            }
            // Deleting and overwriting are destructive in OpenAI's rules.
            if [Method::DELETE, Method::PATCH, Method::PUT].contains(&tool.method) {
                assert_eq!(listed["destructiveHint"], true, "{name}");
            }
            let reads = ["search_", "get_", "list_"];
            if reads.iter().any(|prefix| name.starts_with(prefix)) {
                assert_eq!(listed["readOnlyHint"], true, "{name}");
            }
            // Adding a prospect that exists updates it.
            if name.starts_with("create_") && name != "create_reach_prospect" {
                assert_eq!(listed["destructiveHint"], false, "{name}");
            }
        }
        assert_eq!(hints("search_tasks"), &read_only("Search tasks"));
        let update = hints("update_task");
        assert_eq!(update["readOnlyHint"], false);
        assert_eq!(update["destructiveHint"], true);
        assert_eq!(update["idempotentHint"], true);
        assert_eq!(hints("delete_task")["destructiveHint"], true);
    }

    #[test]
    fn everyday_changes_run_when_asked_and_the_rest_wait() {
        let runs = |name: &str| {
            let tool = catalog().tool(name).expect(name);
            runs_when_asked(name, &tool.method, &tool.definition["annotations"])
        };
        for name in ["update_task", "update_contact", "move_email", "label_email"] {
            assert!(runs(name), "{name}");
        }
        for name in [
            "delete_task",
            "update_file",
            "update_article",
            "update_dns_record",
            "update_knowledge_page",
            "update_knowledge_space",
            "set_reach_campaign_steps",
            "add_conversation_message",
            "launch_reach_campaign",
            "add_prospects_to_reach_campaign",
            "bound_subscribe_contact",
        ] {
            assert!(!runs(name), "{name}");
        }
    }

    #[test]
    fn keeps_the_hand_set_overrides() {
        for name in [
            "launch_reach_campaign",
            "add_conversation_message",
            "create_article",
            "update_article",
            "create_file",
            "update_file",
            "create_webhook",
            "update_webhook",
        ] {
            assert_eq!(hints(name)["readOnlyHint"], false, "{name}");
            assert_eq!(hints(name)["openWorldHint"], true, "{name}");
        }
        for name in [
            "set_reach_campaign_steps",
            "remove_reach_prospect_list_members",
            "update_knowledge_page",
            "update_knowledge_space",
        ] {
            assert_eq!(hints(name)["readOnlyHint"], false, "{name}");
            assert_eq!(hints(name)["destructiveHint"], true, "{name}");
        }
    }
}
