//! Merge tags: the variables and filters a campaign may use, the check that
//! runs at schedule time (check key `mergeTags`) and the minijinja
//! environment [`crate::personalize`] renders with.
//!
//! Only `{{ expression }}` tags are supported: a variable, optionally piped
//! through filters (`{{ contact.first_name | default("there") }}`). Statements
//! (`{% %}`) and comments (`{# #}`) are refused, so a template can never loop
//! or branch. Undefined values are an error when rendering (strict), and the
//! `default` filter also covers values that are empty.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use minijinja::value::Rest;
use minijinja::{AutoEscape, Environment, UndefinedBehavior, Value};
use regex::Regex;

use crate::text::Msg;

/// The variables a template may use. `links.*` are filled in per recipient.
pub const ALLOWED_VARIABLES: &[&str] = &[
    "contact.first_name",
    "contact.last_name",
    "contact.email",
    "contact.company",
    "workspace.name",
    "campaign.subject",
    "links.unsubscribe",
    "links.preferences",
    "links.web_view",
];

/// The filters a template may use.
pub const ALLOWED_FILTERS: &[&str] = &["default", "upper", "lower", "title"];

/// The contact a message is for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ContactVars {
    pub first_name: String,
    pub last_name: String,
    pub email: String,
    pub company: String,
}

/// The workspace sending.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkspaceVars {
    pub name: String,
}

/// The campaign being sent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CampaignVars {
    pub subject: String,
}

/// Everything a merge tag can read, except the links.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MergeContext {
    pub contact: ContactVars,
    pub workspace: WorkspaceVars,
    pub campaign: CampaignVars,
}

impl MergeContext {
    /// Made-up values for previews.
    #[must_use]
    pub fn sample(workspace_name: &str, subject: &str) -> Self {
        Self {
            contact: ContactVars {
                first_name: "Alex".to_owned(),
                last_name: "Example".to_owned(),
                email: "alex@example.com".to_owned(),
                company: "Example Inc.".to_owned(),
            },
            workspace: WorkspaceVars {
                name: workspace_name.to_owned(),
            },
            campaign: CampaignVars {
                subject: subject.to_owned(),
            },
        }
    }

    /// The minijinja context, with the per-recipient links.
    pub(crate) fn to_value(&self, links: Value) -> Value {
        let mut contact = BTreeMap::new();
        contact.insert("first_name", Value::from(self.contact.first_name.as_str()));
        contact.insert("last_name", Value::from(self.contact.last_name.as_str()));
        contact.insert("email", Value::from(self.contact.email.as_str()));
        contact.insert("company", Value::from(self.contact.company.as_str()));
        let mut workspace = BTreeMap::new();
        workspace.insert("name", Value::from(self.workspace.name.as_str()));
        let mut campaign = BTreeMap::new();
        campaign.insert("subject", Value::from(self.campaign.subject.as_str()));
        let mut root = BTreeMap::new();
        root.insert("contact", Value::from(contact));
        root.insert("workspace", Value::from(workspace));
        root.insert("campaign", Value::from(campaign));
        root.insert("links", links);
        Value::from(root)
    }
}

/// `default(fallback)`: the fallback when the value is undefined, none or an
/// empty string (the contact's variables are always present, often empty).
#[allow(
    clippy::needless_pass_by_value,
    reason = "the signature minijinja filters take"
)]
fn default_filter(value: &Value, args: Rest<Value>) -> Value {
    let empty = value.is_undefined()
        || value.is_none()
        || value.as_str().is_some_and(|text| text.trim().is_empty());
    if empty {
        args.first().cloned().unwrap_or_else(|| Value::from(""))
    } else {
        value.clone()
    }
}

/// The environment rendering and validating share: strict undefined, HTML
/// escaping for every template except those named `*.txt`, and only the
/// [`ALLOWED_FILTERS`]. It starts empty, so none of minijinja's other
/// built-ins is there: no `safe` to skip the escaping, no `range` to loop
/// over.
pub(crate) fn environment() -> Environment<'static> {
    let mut env = Environment::empty();
    env.set_undefined_behavior(UndefinedBehavior::Strict);
    env.set_auto_escape_callback(|name| {
        if std::path::Path::new(name)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"))
        {
            AutoEscape::None
        } else {
            AutoEscape::Html
        }
    });
    env.add_filter("default", default_filter);
    env.add_filter("upper", minijinja::filters::upper);
    env.add_filter("lower", minijinja::filters::lower);
    env.add_filter("title", minijinja::filters::title);
    env
}

static EXPRESSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)\{\{(.*?)\}\}").expect("static regex"));
static VARIABLE_PATH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$").expect("static regex")
});
static LINK_INDEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^links\.l\[[0-9]{1,6}\]$").expect("static regex"));
static FILTER_CALL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)^([A-Za-z_][A-Za-z0-9_]*)[ \t\r\n]*(?:\((.*)\))?$").expect("static regex")
});
/// What a filter takes: nothing, or plain values separated by commas.
static FILTER_ARGUMENTS: LazyLock<Regex> = LazyLock::new(|| {
    let value = r#"(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?[0-9]+(?:\.[0-9]+)?|true|false|none)"#;
    let space = r"[ \t\r\n]*";
    Regex::new(&format!(
        "(?s)^{space}(?:{value}{space}(?:,{space}{value}{space})*)?$"
    ))
    .expect("static regex")
});

/// A tag is a name and a few filters; a longer one isn't.
const MAX_TAG_BYTES: usize = 500;

/// Splits an expression at its top-level `|` characters (not inside a string
/// or brackets).
fn split_pipes(expression: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut depth = 0_i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (index, ch) in expression.char_indices() {
        if let Some(open) = quote {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == open {
                quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = Some(ch),
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            '|' if depth == 0 => {
                parts.push(&expression[start..index]);
                start = index + 1;
            }
            _ => {}
        }
    }
    parts.push(&expression[start..]);
    parts
}

fn check_expression(raw: &str, env: &Environment<'_>, errors: &mut Vec<Msg>) {
    let expression = raw.trim();
    if expression.is_empty() {
        errors.push(Msg::new("checks.mergeEmpty"));
        return;
    }
    if expression.len() > MAX_TAG_BYTES {
        let start: String = expression.chars().take(40).collect();
        let shown = format!("{{{{ {start}... }}}}");
        errors.push(Msg::new("checks.mergeUnsupportedTag").arg("tag", &shown));
        return;
    }
    let shown = format!("{{{{ {expression} }}}}");
    let before = errors.len();
    let parts = split_pipes(expression);
    let variable = parts[0].trim();
    if !VARIABLE_PATH.is_match(variable) && !LINK_INDEX.is_match(variable) {
        errors.push(Msg::new("checks.mergeUnsupportedTag").arg("tag", &shown));
        return;
    }
    if !ALLOWED_VARIABLES.contains(&variable) && !LINK_INDEX.is_match(variable) {
        errors.push(Msg::new("checks.mergeUnknownTag").arg("tag", &shown));
    }
    for filter in &parts[1..] {
        let filter = filter.trim();
        let Some(captures) = FILTER_CALL.captures(filter) else {
            errors.push(
                Msg::new("checks.mergeUnsupportedFilter")
                    .arg("tag", &shown)
                    .arg("filter", &filter),
            );
            continue;
        };
        let name = &captures[1];
        if !ALLOWED_FILTERS.contains(&name) {
            errors.push(
                Msg::new("checks.mergeUnknownFilter")
                    .arg("name", &name)
                    .arg("tag", &shown),
            );
            continue;
        }
        if let Some(arguments) = captures.get(2)
            && !FILTER_ARGUMENTS.is_match(arguments.as_str())
        {
            errors.push(Msg::new("checks.mergeFilterArgs").arg("tag", &shown));
        }
    }
    // Compiling evaluates what it can, so only a tag that passed is compiled.
    if errors.len() == before
        && let Err(err) = env.compile_expression(expression)
    {
        errors.push(
            Msg::new("checks.mergeInvalidTag")
                .arg("tag", &shown)
                .arg("kind", &err.kind()),
        );
    }
}

/// Checks a template (subject, preheader, document text, footer): syntax,
/// variables and filters. Every problem is returned, in English.
///
/// # Errors
/// The problems found, as English text.
pub fn validate_template(template: &str) -> Result<(), Vec<String>> {
    let problems = template_problems(template);
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.iter().map(Msg::english).collect())
    }
}

/// The problems of a template as messages, to show in the reader's language
/// (the one text that stays English is the template engine's own `kind` in
/// an invalid-tag or invalid-template message).
#[must_use]
pub fn template_problems(template: &str) -> Vec<Msg> {
    let mut errors = body_problems(template);
    let found = EXPRESSION.find_iter(template).count();
    if template.matches("{{").count() != found || template.matches("}}").count() != found {
        errors.push(Msg::new("checks.mergeNotClosed"));
    }
    if errors.is_empty()
        && let Err(err) = environment().template_from_str(template)
    {
        errors.push(Msg::new("checks.mergeTemplate").arg("kind", &err.kind()));
    }
    errors.dedup();
    errors
}

/// The problems of a rendered body (its HTML or its text): a statement or a
/// comment, and every `{{ }}` tag checked as [`template_problems`] does.
/// Rendering refuses a body with any of them, so a document can neither
/// loop nor reach past the allowed variables and filters. The `{{` and `}}`
/// are not counted here: the generated CSS has `}}` of its own.
#[must_use]
pub fn body_problems(body: &str) -> Vec<Msg> {
    let mut errors = Vec::new();
    if body.contains("{%") || body.contains("{#") {
        errors.push(Msg::new("checks.mergeOnlyTags"));
    }
    let env = environment();
    for captures in EXPRESSION.captures_iter(body) {
        check_expression(&captures[1], &env, &mut errors);
    }
    errors.dedup();
    errors
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn accepts_known_tags_and_filters() {
        assert!(
            validate_template("Hi {{ contact.first_name }}, welcome to {{workspace.name}}").is_ok()
        );
        assert!(
            validate_template(r#"Hi {{ contact.first_name | default("there") | title }}"#).is_ok()
        );
        assert!(
            validate_template("{{ contact.email|lower }} {{ campaign.subject | upper }}").is_ok()
        );
        assert!(
            validate_template(
                "{{ links.unsubscribe }} {{ links.preferences }} {{ links.web_view }}"
            )
            .is_ok()
        );
        assert!(validate_template("{{ links.l[3] }}").is_ok());
        assert!(validate_template("no tags at all & <b>html</b>").is_ok());
    }

    #[test]
    fn rejects_unknown_variable() {
        let errors = validate_template("Hi {{ contact.nickname }}").unwrap_err();
        assert!(errors[0].contains("Unknown merge tag"), "{errors:?}");
        assert!(validate_template("{{ user.name }}").is_err());
        assert!(validate_template("{{ contact }}").is_err());
    }

    #[test]
    fn rejects_unknown_filter() {
        let errors = validate_template("{{ contact.first_name | reverse }}").unwrap_err();
        assert!(errors[0].contains("Unknown filter"), "{errors:?}");
    }

    #[test]
    fn rejects_syntax_errors_and_statements() {
        assert!(validate_template("{{ contact.first_name ").is_err());
        assert!(validate_template("{{ contact.first_name | }}").is_err());
        assert!(validate_template("{% for x in y %}{% endfor %}").is_err());
        assert!(validate_template("{# comment #}").is_err());
        assert!(validate_template("{{ }}").is_err());
    }

    #[test]
    fn rejects_expressions_beyond_variables() {
        assert!(validate_template("{{ contact.first_name ~ contact.last_name }}").is_err());
        assert!(validate_template("{{ 1 + 2 }}").is_err());
        assert!(validate_template("{{ contact.first_name | default(contact.email) }}").is_err());
    }

    #[test]
    fn a_filter_argument_is_a_plain_value() {
        assert!(validate_template("{{ contact.first_name | default('a b', true) }}").is_ok());
        for tag in [
            r#"{{ contact.first_name | default("x" * 1000000000) }}"#,
            r#"{{ contact.first_name | default("a" ~ "b") }}"#,
            "{{ contact.first_name | default([1, 2]) }}",
        ] {
            let errors = validate_template(tag).unwrap_err();
            assert_eq!(errors.len(), 1, "{errors:?}");
        }
    }

    #[test]
    fn rejects_a_tag_longer_than_a_tag_is() {
        let long = format!(
            r#"{{{{ contact.first_name | default("{}") }}}}"#,
            "a".repeat(MAX_TAG_BYTES)
        );
        assert!(validate_template(&long).is_err());
    }

    #[test]
    fn default_covers_empty_values() {
        let env = environment();
        let ctx = MergeContext::default().to_value(Value::UNDEFINED);
        let out = env
            .render_named_str(
                "t.html",
                r#"Hi {{ contact.first_name | default("there") }}"#,
                ctx,
            )
            .unwrap();
        assert_eq!(out, "Hi there");
    }

    #[test]
    fn strict_undefined_fails_to_render() {
        let env = environment();
        let ctx = MergeContext::default().to_value(Value::UNDEFINED);
        assert!(
            env.render_named_str("t.html", "{{ contact.nope }}", ctx)
                .is_err()
        );
    }
}
