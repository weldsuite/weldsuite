//! The WeldSlides tools.
//!
//! A deck lives in its room (the collab-rooms service), so these go through
//! the module surface ([`super::modules`]): `weldsuite_slides::agent_call`.
//! Every call acts for the person the agent works for: it finds, reads and
//! changes only the presentations their WeldDrive access allows, and a write
//! is an edit everyone with the deck open watches arrive.
//!
//! Agents do not draw: they describe slides (a layout, a title, bullets,
//! notes, a table, a poll) and the slides engine lays them out.

use serde_json::{Value, json};

use super::{ToolContext, ToolError, ToolSpec, modules};

const UNAVAILABLE: &str = "Presentations are not available to agents here";

/// `SPEC_LAYOUTS`.
const LAYOUTS: [&str; 8] = [
    "title",
    "section",
    "content",
    "twoContent",
    "comparison",
    "titleOnly",
    "blank",
    "pictureCaption",
];

fn bullets() -> Value {
    json!({ "type": "array", "maxItems": 30, "items": { "type": "object",
        "properties": {
            "text": { "type": "string", "maxLength": 2000 },
            "level": { "type": "integer", "minimum": 0, "maximum": 4 },
        },
        "required": ["text"] } })
}

/// The deck spec: slides to put in a presentation.
fn spec() -> Value {
    json!({
        "type": "object",
        "description": "The slides to make; the slides engine lays them out",
        "properties": {
            "title": { "type": "string", "maxLength": 200, "description": "The title of the presentation" },
            "slides": { "type": "array", "minItems": 1, "maxItems": 100, "items": {
                "type": "object",
                "properties": {
                    "layout": { "type": "string", "enum": LAYOUTS },
                    "title": { "type": "string", "maxLength": 2000 },
                    "subtitle": { "type": "string", "maxLength": 2000 },
                    "bullets": bullets(),
                    "right": bullets(),
                    "notes": { "type": "string", "maxLength": 2000, "description": "Speaker notes" },
                    "table": { "type": "object",
                        "properties": {
                            "rows": { "type": "array", "maxItems": 30, "items": { "type": "array", "maxItems": 10, "items": { "type": "string", "maxLength": 2000 } } },
                            "header": { "type": "boolean" },
                        },
                        "required": ["rows"] },
                    "poll": { "type": "object",
                        "properties": {
                            "question": { "type": "string", "maxLength": 2000 },
                            "options": { "type": "array", "maxItems": 10, "items": { "type": "string", "maxLength": 200 } },
                        },
                        "required": ["question"] },
                },
            } },
        },
        "required": ["slides"],
    })
}

fn deck_param() -> Value {
    json!({ "type": "string", "minLength": 1, "maxLength": 255,
        "description": "The presentation id (from find_presentations or create_presentation)" })
}

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            id: "presentations.find",
            name: "find_presentations",
            description: "Find WeldSlides presentations by name (the ones the user can open), most recently changed first.",
            required_permissions: &["presentations:read"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "maxLength": 255, "description": "Part of the presentation name" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
                },
            }),
        },
        ToolSpec {
            id: "presentations.create",
            name: "create_presentation",
            description: "Create a new presentation in the user\u{2019}s My Drive from the slides you describe.",
            required_permissions: &["presentations:create"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "minLength": 1, "maxLength": 255 },
                    "content": spec(),
                },
                "required": ["content"],
            }),
        },
        ToolSpec {
            id: "presentations.read",
            name: "read_presentation",
            description: "Read a presentation: its slides (id, layout, title, text, notes) or just its text. Includes edits others are making right now.",
            required_permissions: &["presentations:read"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "presentationId": deck_param(),
                    "format": { "type": "string", "enum": ["outline", "text"],
                        "description": "outline: slides with id, title and text (default); text: the text only" },
                },
                "required": ["presentationId"],
            }),
        },
        ToolSpec {
            id: "presentations.add",
            name: "add_slides",
            description: "Add slides to a presentation, at the end or after a slide. Describe them; the slides engine lays them out. Everyone with the deck open sees them arrive; the user can undo it from version history.",
            required_permissions: &["presentations:update"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "presentationId": deck_param(),
                    "content": spec(),
                    "after": { "type": "string", "maxLength": 64, "description": "A slide id from read_presentation to add after (default: at the end)" },
                },
                "required": ["presentationId", "content"],
            }),
        },
        ToolSpec {
            id: "presentations.update",
            name: "update_presentation",
            description: "Rename a presentation.",
            required_permissions: &["presentations:update"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "presentationId": deck_param(),
                    "name": { "type": "string", "minLength": 1, "maxLength": 255 },
                },
                "required": ["presentationId", "name"],
            }),
        },
    ]
}

async fn run(ctx: &ToolContext, op: &str, deck: Option<&str>, input: Value) -> Value {
    modules::call(ctx, "presentations", op, deck, input, UNAVAILABLE).await
}

pub(super) async fn execute(ctx: &ToolContext, id: &str, args: &Value) -> Result<Value, ToolError> {
    let deck = args["presentationId"].as_str();
    Ok(match id {
        "presentations.find" => run(ctx, "find", None, args.clone()).await,
        "presentations.create" => {
            let input = json!({ "name": args["name"], "spec": args["content"] });
            run(ctx, "create", None, input).await
        }
        "presentations.read" => {
            let input = json!({ "format": args["format"].as_str().unwrap_or("outline") });
            run(ctx, "read", deck, input).await
        }
        "presentations.add" => {
            let input = json!({ "spec": args["content"], "after": args["after"] });
            run(ctx, "add", deck, input).await
        }
        "presentations.update" => run(ctx, "update", deck, json!({ "name": args["name"] })).await,
        other => return Err(ToolError::UnknownTool(other.to_owned())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::schema;

    #[test]
    fn a_deck_spec_is_checked() {
        let add = &specs()[3];
        assert!(
            schema::validate(
                &add.parameters,
                &json!({
                    "presentationId": "prs_1",
                    "content": { "slides": [{ "layout": "content", "title": "Hi", "bullets": [{ "text": "One" }] }] },
                }),
            )
            .is_ok()
        );
        assert!(
            schema::validate(
                &add.parameters,
                &json!({ "presentationId": "p", "content": { "slides": [{ "layout": "zigzag" }] } }),
            )
            .is_err()
        );
        assert!(schema::validate(&add.parameters, &json!({ "presentationId": "p" })).is_err());
    }
}
