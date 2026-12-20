//! The request bodies, as `@weldsuite/app-api-client/schemas/user-apps`
//! (and the cli-auth inputs) validate them: fields in the
//! schemas' order, refinements after every other check (`zValidator` parses
//! asynchronously), and the manifest of an upload with `safeParse` (inline
//! refinements, issues flattened).

use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value};
use weldsuite_kit::validation::{Field, Format, Issues, Number, Presence, Text, js_trim};

use crate::icon::bundle_icon_path;
use crate::scopes::{is_safe_lifecycle_webhook_url, is_scope};

const CODE_MESSAGE: &str = "lowercase letters, digits and dashes, starting with a letter";
const SCOPE_MESSAGE: &str = "scope must look like resource:action, resource:* or *";
const ICON_MESSAGE: &str = "icon must be a short Lucide name or a public logo URL";
const MANIFEST_ICON_MESSAGE: &str = "icon must be a short Lucide name, an image in the bundle (such as icon.svg) or a public logo URL";
const WEBHOOK_MESSAGE: &str = "webhookUrl must be a public https URL with a DNS hostname (no private, link-local, loopback, metadata, or IP-literal hosts)";
const SLUG_MESSAGE: &str = "lowercase letters, digits, dashes, underscores";
const GIT_REPOSITORY_MESSAGE: &str = "a GitHub repository as owner/name";
const GIT_BRANCH_MESSAGE: &str = "a branch name";
const GIT_WORKFLOW_MESSAGE: &str = "a workflow file name, such as deploy-weld-app.yml";
const SELECT_OPTIONS_MESSAGE: &str = "a select field needs at least one option";
const DUPLICATE_FIELD_MESSAGE: &str = "each entityType and slug may be declared once";

/// The records an app may add custom fields to: the types Settings → Custom
/// fields offers.
pub const APP_CUSTOM_FIELD_ENTITY_TYPES: [&str; 7] = [
    "company",
    "person",
    "opportunity",
    "conversation",
    "task",
    "project",
    "employee",
];

/// The field types an app may declare: those that need no workspace-specific
/// configuration (not `file`, `user_ref` or `entity_ref`).
pub const APP_CUSTOM_FIELD_TYPES: [&str; 12] = [
    "text",
    "textarea",
    "number",
    "date",
    "boolean",
    "single_select",
    "multi_select",
    "url",
    "email",
    "phone",
    "currency",
    "rating",
];

/// How many custom fields one manifest may declare.
pub const MAX_APP_CUSTOM_FIELDS: usize = 50;

/// The branch a connection deploys from when none is given.
pub const DEFAULT_GIT_BRANCH: &str = "main";
/// The workflow file a connection trusts when none is given: the one
/// `weld app init` writes.
pub const DEFAULT_GIT_WORKFLOW: &str = "deploy-weld-app.yml";

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("the schema pattern compiles")
}

static APP_CODE: LazyLock<Regex> = LazyLock::new(|| regex("^[a-z][a-z0-9-]*$"));
static SEMVER: LazyLock<Regex> = LazyLock::new(|| regex(r"^[0-9]+\.[0-9]+\.[0-9]+$"));
static SLUG: LazyLock<Regex> = LazyLock::new(|| regex("^[a-z][a-z0-9_-]*$"));
static SNAKE: LazyLock<Regex> = LazyLock::new(|| regex("^[a-z][a-z0-9_]*$"));
static NAV_PATH: LazyLock<Regex> = LazyLock::new(|| regex("(?i)^/(?:[a-z0-9][a-z0-9/_-]*)?$"));
/// GitHub's owner (39 characters, no leading dash) and repository names.
static GIT_REPOSITORY: LazyLock<Regex> =
    LazyLock::new(|| regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"));
static GIT_WORKFLOW: LazyLock<Regex> = LazyLock::new(|| regex(r"^[A-Za-z0-9._-]+\.ya?ml$"));

/// `owner/name` of a GitHub repository; `.` and `..` are not names.
pub fn is_git_repository(text: &str) -> bool {
    GIT_REPOSITORY.is_match(text)
        && text
            .split_once('/')
            .is_some_and(|(_, name)| name != "." && name != "..")
}

/// A branch name `git check-ref-format --branch` accepts.
pub fn is_git_branch(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && name.strip_suffix(".lock").is_none()
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("/.")
        && !name.contains("@{")
        && name != "@"
        && name.chars().all(|c| {
            !c.is_control() && !matches!(c, ' ' | '~' | '^' | ':' | '?' | '*' | '[' | '\\')
        })
}

/// A workflow file name in `.github/workflows`.
pub fn is_git_workflow(name: &str) -> bool {
    GIT_WORKFLOW.is_match(name)
}

/// `z.string().url().max(max)`.
fn url_text(max: usize) -> Text {
    Text {
        format: Some(Format::Url),
        ..Text::length(None, Some(max))
    }
}

/// `isUserAppLogoUrl`.
fn is_logo_url(trimmed: &str) -> bool {
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || trimmed.starts_with('/')
        || trimmed.starts_with("data:image/")
}

/// `userAppIconSchema`'s refinement.
fn icon_ok(value: &str) -> bool {
    let trimmed = js_trim(value);
    !trimmed.is_empty() && (is_logo_url(trimmed) || trimmed.encode_utf16().count() <= 50)
}

/// `userAppManifestIconSchema`'s refinement: also an image the bundle ships.
fn manifest_icon_ok(value: &str) -> bool {
    icon_ok(value) || bundle_icon_path(js_trim(value)).is_some()
}

/// A refinement on `key`, run when the value got past its type check.
fn refine(
    issues: &mut Issues,
    body: &Map<String, Value>,
    key: &str,
    ok: fn(&str) -> bool,
    message: &str,
) {
    if let Some(Value::String(value)) = body.get(key)
        && !ok(value)
    {
        issues.custom(key, message);
    }
}

fn code(issues: &mut Issues, body: &Map<String, Value>) -> Field<String> {
    issues.pattern(
        body,
        "code",
        Presence::Required,
        Some(3),
        Some(50),
        |text| APP_CODE.is_match(text),
        CODE_MESSAGE,
    )
}

/// `z.array(scopeSchema).max(50)`.
fn scope_list(
    issues: &mut Issues,
    body: &Map<String, Value>,
    key: &str,
    presence: Presence,
) -> Field<Vec<String>> {
    issues.list(body, key, presence, None, Some(50), |issues, item| {
        issues.item_pattern(
            item,
            Text::length(Some(1), Some(100)),
            is_scope,
            SCOPE_MESSAGE,
        )
    })
}

fn screenshots(issues: &mut Issues, body: &Map<String, Value>) -> Field<Vec<String>> {
    issues.list(
        body,
        "screenshots",
        Presence::Optional,
        None,
        Some(8),
        |issues, item| issues.item_text(item, url_text(2000)),
    )
}

// ── POST /api/user-apps ──────────────────────────────────────────────────────

pub struct CreateApp {
    pub code: String,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub category: Option<String>,
    pub website_url: Option<String>,
    pub privacy_url: Option<String>,
    pub screenshots: Option<Vec<String>>,
    pub webhook_url: Option<String>,
}

/// `createUserAppSchema`.
pub fn create_app(issues: &mut Issues, body: &Map<String, Value>) -> CreateApp {
    let code = code(issues, body);
    let name = issues.text(body, "name", Presence::Required, Some(1), Some(100));
    let description = issues.text(body, "description", Presence::Optional, None, Some(2000));
    let icon = issues.text(body, "icon", Presence::Optional, None, Some(2000));
    let category = issues.text(body, "category", Presence::Optional, None, Some(50));
    let website_url = issues.text_with(body, "websiteUrl", Presence::Optional, url_text(2000));
    let privacy_url = issues.text_with(body, "privacyUrl", Presence::Optional, url_text(2000));
    let screenshots = screenshots(issues, body);
    let webhook_url = issues.text_with(body, "webhookUrl", Presence::Optional, url_text(2000));
    refine(issues, body, "icon", icon_ok, ICON_MESSAGE);
    refine(
        issues,
        body,
        "webhookUrl",
        is_safe_lifecycle_webhook_url,
        WEBHOOK_MESSAGE,
    );
    CreateApp {
        code: code.into_option().unwrap_or_default(),
        name: name.into_option().unwrap_or_default(),
        description: description.into_option(),
        icon: icon.into_option(),
        category: category.into_option(),
        website_url: website_url.into_option(),
        privacy_url: privacy_url.into_option(),
        screenshots: screenshots.into_option(),
        webhook_url: webhook_url.into_option(),
    }
}

// ── PATCH /api/user-apps/:id ─────────────────────────────────────────────────

pub struct UpdateApp {
    pub name: Field<String>,
    pub description: Field<String>,
    pub icon: Field<String>,
    pub category: Field<String>,
    pub is_active: Field<bool>,
    pub website_url: Field<String>,
    pub privacy_url: Field<String>,
    pub screenshots: Field<Vec<String>>,
    pub webhook_url: Field<String>,
}

/// `updateUserAppSchema`.
pub fn update_app(issues: &mut Issues, body: &Map<String, Value>) -> UpdateApp {
    let name = issues.text(body, "name", Presence::Optional, Some(1), Some(100));
    let description = issues.text(body, "description", Presence::Optional, None, Some(2000));
    let icon = issues.text(body, "icon", Presence::Optional, None, Some(2000));
    let category = issues.text(body, "category", Presence::Optional, None, Some(50));
    let is_active = issues.boolean(body, "isActive", Presence::Optional);
    let website_url = issues.text_with(body, "websiteUrl", Presence::Nullish, url_text(2000));
    let privacy_url = issues.text_with(body, "privacyUrl", Presence::Nullish, url_text(2000));
    let screenshots = screenshots(issues, body);
    let webhook_url = issues.text_with(body, "webhookUrl", Presence::Nullish, url_text(2000));
    refine(issues, body, "icon", icon_ok, ICON_MESSAGE);
    refine(
        issues,
        body,
        "webhookUrl",
        is_safe_lifecycle_webhook_url,
        WEBHOOK_MESSAGE,
    );
    UpdateApp {
        name,
        description,
        icon,
        category,
        is_active,
        website_url,
        privacy_url,
        screenshots,
        webhook_url,
    }
}

/// `connectUserAppGitSchema`: the repository, branch and workflow file an
/// app deploys from.
pub struct GitConnection {
    pub repository: String,
    pub branch: String,
    pub workflow: String,
}

/// `connectUserAppGitSchema`.
pub fn git_connection(issues: &mut Issues, body: &Map<String, Value>) -> GitConnection {
    let repository = issues.pattern(
        body,
        "repository",
        Presence::Required,
        Some(3),
        Some(200),
        is_git_repository,
        GIT_REPOSITORY_MESSAGE,
    );
    let branch = issues.pattern(
        body,
        "branch",
        Presence::Optional,
        Some(1),
        Some(255),
        is_git_branch,
        GIT_BRANCH_MESSAGE,
    );
    let workflow = issues.pattern(
        body,
        "workflow",
        Presence::Optional,
        Some(6),
        Some(255),
        is_git_workflow,
        GIT_WORKFLOW_MESSAGE,
    );
    GitConnection {
        repository: repository.into_option().unwrap_or_default(),
        branch: branch
            .into_option()
            .unwrap_or_else(|| DEFAULT_GIT_BRANCH.to_owned()),
        workflow: workflow
            .into_option()
            .unwrap_or_else(|| DEFAULT_GIT_WORKFLOW.to_owned()),
    }
}

// ── small bodies ─────────────────────────────────────────────────────────────

/// `installUserAppSchema`: `grantedScopes`, default `[]`.
pub fn install(issues: &mut Issues, body: &Map<String, Value>) -> Approval {
    Approval {
        scopes: scope_list(issues, body, "grantedScopes", Presence::Optional)
            .into_option()
            .unwrap_or_default(),
        custom_fields: custom_field_keys(issues, body),
    }
}

/// `consentUserAppScopesSchema`: `approvedScopes` and `approvedCustomFields`.
pub fn consent(issues: &mut Issues, body: &Map<String, Value>) -> Approval {
    Approval {
        scopes: scope_list(issues, body, "approvedScopes", Presence::Required)
            .into_option()
            .unwrap_or_default(),
        custom_fields: custom_field_keys(issues, body),
    }
}

/// What an admin approves when installing an app or an update of it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Approval {
    pub scopes: Vec<String>,
    /// The declared custom fields, as `<entityType>.<slug>` ([`AppCustomField::key`]).
    pub custom_fields: Vec<String>,
}

fn custom_field_keys(issues: &mut Issues, body: &Map<String, Value>) -> Vec<String> {
    issues
        .list(
            body,
            "approvedCustomFields",
            Presence::Optional,
            None,
            Some(MAX_APP_CUSTOM_FIELDS),
            |issues, item| issues.item_text(item, Text::length(Some(1), Some(200))),
        )
        .into_option()
        .unwrap_or_default()
}

/// `submitUserAppSchema`: `notes`.
pub fn submit(issues: &mut Issues, body: &Map<String, Value>) -> Option<String> {
    issues
        .text(body, "notes", Presence::Optional, None, Some(2000))
        .into_option()
}

/// `reviewUserAppSchema`: the decision and the notes.
pub fn review(issues: &mut Issues, body: &Map<String, Value>) -> (String, Option<String>) {
    let decision = issues
        .one_of(body, "decision", &["approved", "rejected"])
        .unwrap_or_default();
    let notes = issues
        .text(body, "notes", Presence::Optional, None, Some(2000))
        .into_option();
    (decision, notes)
}

/// `upsertUserAppDevSessionSchema`: the URL (`userId` is validated and
/// ignored: the session is the caller's).
pub fn dev_session(issues: &mut Issues, body: &Map<String, Value>) -> String {
    let url = issues.text_with(body, "url", Presence::Required, url_text(2000));
    let _ = issues.text(body, "userId", Presence::Optional, Some(1), Some(255));
    url.into_option().unwrap_or_default()
}

/// `upsertUserAppDevSessionSchema` with the `userId` it carries: external-api
/// registers the preview for that user when the key has none.
pub fn dev_session_for(issues: &mut Issues, body: &Map<String, Value>) -> (String, Option<String>) {
    let url = issues.text_with(body, "url", Presence::Required, url_text(2000));
    let user_id = issues.text(body, "userId", Presence::Optional, Some(1), Some(255));
    (url.into_option().unwrap_or_default(), user_id.into_option())
}

/// `startDeviceInput`: `loginUrl`.
pub fn cli_device(issues: &mut Issues, body: &Map<String, Value>) -> Option<String> {
    issues
        .text_with(
            body,
            "loginUrl",
            Presence::Optional,
            Text {
                format: Some(Format::Url),
                ..Text::default()
            },
        )
        .into_option()
}

/// `tokenInput`: `deviceCode`.
pub fn cli_token(issues: &mut Issues, body: &Map<String, Value>) -> String {
    issues
        .text(body, "deviceCode", Presence::Required, Some(16), Some(128))
        .into_option()
        .unwrap_or_default()
}

/// `approveInput`: `userCode`.
pub fn cli_approve(issues: &mut Issues, body: &Map<String, Value>) -> String {
    issues
        .text(body, "userCode", Presence::Required, Some(4), Some(32))
        .into_option()
        .unwrap_or_default()
}

// ── the manifest (`weldapp.json`) ────────────────────────────────────────────

/// `userAppManifestSchema.safeParse(json)`: the parsed manifest (unknown keys
/// dropped, `scopes` defaulted), or the issues, flattened.
pub fn manifest(json: &Value) -> Result<Value, Value> {
    let mut issues = Issues::default();
    if let Some(body) = issues.object(json) {
        read_manifest(&mut issues, body);
    }
    match issues.finish() {
        Ok(()) => Ok(strip_manifest(json)),
        Err(invalid) => Err(invalid.flatten()),
    }
}

#[allow(clippy::too_many_lines)] // one block per manifest field, in the schema's order
fn read_manifest(issues: &mut Issues, body: &Map<String, Value>) {
    let _ = code(issues, body);
    let _ = issues.text(body, "name", Presence::Required, Some(1), Some(100));
    let _ = issues.text(body, "description", Presence::Optional, None, Some(2000));
    let _ = issues.text(body, "icon", Presence::Optional, None, Some(2000));
    refine(
        issues,
        body,
        "icon",
        manifest_icon_ok,
        MANIFEST_ICON_MESSAGE,
    );
    let _ = issues.text(body, "category", Presence::Optional, None, Some(50));
    let _ = issues.pattern(
        body,
        "version",
        Presence::Required,
        None,
        Some(20),
        |text| SEMVER.is_match(text),
        "semver (e.g. 1.0.0)",
    );
    let _ = issues.text(body, "entrypoint", Presence::Optional, None, Some(255));
    let _ = scope_list(issues, body, "scopes", Presence::Optional);
    let _ = issues.list(
        body,
        "collections",
        Presence::Optional,
        None,
        Some(50),
        |issues, item| {
            let fields = issues.object(item)?;
            let _ = issues.pattern(
                fields,
                "name",
                Presence::Required,
                Some(1),
                Some(100),
                |text| SLUG.is_match(text),
                SLUG_MESSAGE,
            );
            let _ = issues.text(fields, "description", Presence::Optional, None, Some(500));
            Some(())
        },
    );
    let _ = issues.list(
        body,
        "agentTools",
        Presence::Optional,
        None,
        Some(50),
        |issues, item| {
            let fields = issues.object(item)?;
            let _ = issues.pattern(
                fields,
                "name",
                Presence::Required,
                Some(1),
                Some(64),
                |text| SNAKE.is_match(text),
                "lowercase snake_case",
            );
            let _ = issues.text(
                fields,
                "description",
                Presence::Required,
                Some(1),
                Some(1000),
            );
            let _ = issues.nested(fields, "parameters", Presence::Optional, |_, _| ());
            let _ = issues.nested(fields, "action", Presence::Required, |issues, action| {
                let _ = issues.choice(
                    action,
                    "type",
                    Presence::Required,
                    &[
                        "storage.list",
                        "storage.create",
                        "storage.update",
                        "storage.delete",
                        "api.request",
                    ],
                );
                let _ = issues.text(action, "collection", Presence::Optional, None, Some(100));
                let _ = issues.choice(
                    action,
                    "method",
                    Presence::Optional,
                    &["GET", "POST", "PATCH", "PUT", "DELETE"],
                );
                let _ = issues.text(action, "path", Presence::Optional, None, Some(500));
            });
            Some(())
        },
    );
    let _ = issues.list(
        body,
        "navigation",
        Presence::Optional,
        None,
        Some(50),
        |issues, item| {
            let fields = issues.object(item)?;
            let _ = issues.pattern(
                fields,
                "id",
                Presence::Required,
                Some(1),
                Some(50),
                |text| SLUG.is_match(text),
                SLUG_MESSAGE,
            );
            let _ = issues.text(fields, "label", Presence::Required, Some(1), Some(100));
            let _ = issues.pattern(
                fields,
                "path",
                Presence::Required,
                Some(1),
                Some(100),
                |text| NAV_PATH.is_match(text),
                "app-relative path starting with /",
            );
            let _ = issues.text(fields, "icon", Presence::Optional, None, Some(50));
            let _ = issues.text(fields, "permission", Presence::Optional, None, Some(100));
            let _ = issues.text(fields, "group", Presence::Optional, None, Some(100));
            Some(())
        },
    );
    let declared = issues.list(
        body,
        "customFields",
        Presence::Optional,
        None,
        Some(MAX_APP_CUSTOM_FIELDS),
        custom_field_item,
    );
    if let Field::Set(declared) = declared {
        let mut seen = std::collections::HashSet::new();
        if !declared.iter().all(|key| seen.insert(key)) {
            issues.custom("customFields", DUPLICATE_FIELD_MESSAGE);
        }
    }
    let _ = issues.nested(body, "pricing", Presence::Optional, |issues, pricing| {
        let _ = issues.choice(
            pricing,
            "type",
            Presence::Required,
            &["free", "subscription"],
        );
        let _ = issues.number(
            pricing,
            "monthlyPrice",
            Presence::Optional,
            Number {
                min: Some(0.0),
                max: Some(10_000.0),
                ..Number::default()
            },
        );
        // `.length(3)`: only the message reaches the flattened issues.
        if let Field::Set(currency) =
            issues.text(pricing, "currency", Presence::Optional, None, None)
            && currency.encode_utf16().count() != 3
        {
            issues.custom("currency", "String must contain exactly 3 character(s)");
        }
    });
    let _ = issues.text_with(body, "websiteUrl", Presence::Optional, url_text(2000));
    let _ = issues.text_with(body, "privacyUrl", Presence::Optional, url_text(2000));
    let _ = screenshots(issues, body);
    let _ = issues.text_with(body, "webhookUrl", Presence::Optional, url_text(2000));
    refine(
        issues,
        body,
        "webhookUrl",
        is_safe_lifecycle_webhook_url,
        WEBHOOK_MESSAGE,
    );
    let _ = issues.boolean(body, "mobile", Presence::Optional);
}

/// One `customFields` entry, as `(entityType, slug)` when it is valid.
fn custom_field_item(issues: &mut Issues, item: &Value) -> Option<(String, String)> {
    let fields = issues.object(item)?;
    let entity_type = issues.choice(
        fields,
        "entityType",
        Presence::Required,
        &APP_CUSTOM_FIELD_ENTITY_TYPES,
    );
    let slug = issues.pattern(
        fields,
        "slug",
        Presence::Required,
        Some(1),
        Some(100),
        |text| SNAKE.is_match(text),
        "lowercase snake_case",
    );
    let _ = issues.text(fields, "name", Presence::Required, Some(1), Some(100));
    let _ = issues.text(fields, "description", Presence::Optional, None, Some(500));
    let field_type = issues.choice(
        fields,
        "fieldType",
        Presence::Required,
        &APP_CUSTOM_FIELD_TYPES,
    );
    let options = issues.list(
        fields,
        "options",
        Presence::Optional,
        None,
        Some(100),
        |issues, item| {
            let option = issues.object(item)?;
            let _ = issues.text(option, "label", Presence::Required, Some(1), Some(100));
            let _ = issues.text(option, "value", Presence::Required, Some(1), Some(100));
            let _ = issues.text(option, "color", Presence::Optional, None, Some(30));
            Some(())
        },
    );
    let _ = issues.boolean(fields, "required", Presence::Optional);
    let _ = issues.text(fields, "group", Presence::Optional, None, Some(100));
    let _ = issues.whole_number(
        fields,
        "sortOrder",
        Presence::Optional,
        Number {
            min: Some(0.0),
            max: Some(10_000.0),
            ..Number::default()
        },
    );
    let is_select = field_type.as_set().is_some_and(|t| is_select_type(t));
    let usable = options.as_set().is_some() && has_usable_options(fields.get("options"));
    if is_select && !usable {
        issues.custom("options", SELECT_OPTIONS_MESSAGE);
    }
    Some((entity_type.into_option()?, slug.into_option()?))
}

fn is_select_type(field_type: &str) -> bool {
    matches!(field_type, "single_select" | "multi_select")
}

/// A select field's options hold one with a label and a value (trimmed), as
/// Settings → Custom fields requires.
fn has_usable_options(options: Option<&Value>) -> bool {
    let filled =
        |option: &Value, key: &str| !js_trim(option[key].as_str().unwrap_or_default()).is_empty();
    options.and_then(Value::as_array).is_some_and(|options| {
        options
            .iter()
            .any(|o| filled(o, "label") && filled(o, "value"))
    })
}

/// A custom field an app declares (`manifest.customFields[]`): installing the
/// app, or an admin adding its fields later, creates it in the workspace
/// unless a field with its entity type and slug is already there.
#[derive(Debug, Clone, PartialEq)]
pub struct AppCustomField {
    pub entity_type: String,
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub field_type: String,
    /// `[{ label, value, color? }]` for a select field.
    pub options: Option<Value>,
    pub required: bool,
    pub group: Option<String>,
    pub sort_order: i32,
}

impl AppCustomField {
    /// `<entityType>.<slug>`: how an approval names the field.
    pub fn key(&self) -> String {
        format!("{}.{}", self.entity_type, self.slug)
    }

    /// The field as the manifest declares it (camelCase), for listings and
    /// entity events.
    pub fn to_json(&self) -> Value {
        let mut field = Map::new();
        field.insert(
            "entityType".to_owned(),
            Value::String(self.entity_type.clone()),
        );
        field.insert("slug".to_owned(), Value::String(self.slug.clone()));
        field.insert("name".to_owned(), Value::String(self.name.clone()));
        if let Some(description) = &self.description {
            field.insert("description".to_owned(), Value::String(description.clone()));
        }
        field.insert(
            "fieldType".to_owned(),
            Value::String(self.field_type.clone()),
        );
        if let Some(options) = &self.options {
            field.insert("options".to_owned(), options.clone());
        }
        field.insert("required".to_owned(), Value::Bool(self.required));
        if let Some(group) = &self.group {
            field.insert("group".to_owned(), Value::String(group.clone()));
        }
        field.insert("sortOrder".to_owned(), Value::from(self.sort_order));
        Value::Object(field)
    }
}

/// The custom fields a stored (validated) manifest declares. An entry that
/// doesn't read as one is skipped, never guessed at.
pub fn app_custom_fields(manifest: &Value) -> Vec<AppCustomField> {
    let text = |entry: &Value, key: &str| entry[key].as_str().map(str::to_owned);
    manifest["customFields"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|entry| {
            let entity_type = text(entry, "entityType")?;
            let field_type = text(entry, "fieldType")?;
            if !APP_CUSTOM_FIELD_ENTITY_TYPES.contains(&entity_type.as_str())
                || !APP_CUSTOM_FIELD_TYPES.contains(&field_type.as_str())
            {
                return None;
            }
            if is_select_type(&field_type) && !has_usable_options(entry.get("options")) {
                return None;
            }
            Some(AppCustomField {
                entity_type,
                slug: text(entry, "slug").filter(|slug| SNAKE.is_match(slug))?,
                name: text(entry, "name").filter(|name| !name.trim().is_empty())?,
                description: text(entry, "description"),
                field_type,
                options: entry.get("options").filter(|o| o.is_array()).cloned(),
                required: entry["required"].as_bool().unwrap_or(false),
                group: text(entry, "group"),
                sort_order: entry["sortOrder"]
                    .as_i64()
                    .and_then(|n| i32::try_from(n).ok())
                    .unwrap_or(0),
            })
        })
        .collect()
}

/// Keep `keys` of `object` (in that order), each through `inner`.
fn keep(
    object: &Map<String, Value>,
    keys: &[&str],
    inner: impl Fn(&str, &Value) -> Value,
) -> Value {
    let mut out = Map::new();
    for key in keys {
        if let Some(value) = object.get(*key) {
            out.insert((*key).to_owned(), inner(key, value));
        }
    }
    Value::Object(out)
}

fn keep_items(value: &Value, keys: &[&str], inner: impl Fn(&str, &Value) -> Value + Copy) -> Value {
    match value {
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|item| match item {
                    Value::Object(object) => keep(object, keys, inner),
                    other => other.clone(),
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

fn same(_: &str, value: &Value) -> Value {
    value.clone()
}

/// The manifest as Zod outputs it: known keys only, `scopes` defaulted.
fn strip_manifest(json: &Value) -> Value {
    let Value::Object(object) = json else {
        return json.clone();
    };
    let mut manifest = keep(
        object,
        &[
            "code",
            "name",
            "description",
            "icon",
            "category",
            "version",
            "entrypoint",
            "scopes",
            "collections",
            "agentTools",
            "navigation",
            "customFields",
            "pricing",
            "websiteUrl",
            "privacyUrl",
            "screenshots",
            "webhookUrl",
            "mobile",
        ],
        |key, value| match key {
            "collections" => keep_items(value, &["name", "description"], same),
            "agentTools" => keep_items(
                value,
                &["name", "description", "parameters", "action"],
                |key, value| match (key, value) {
                    ("action", Value::Object(action)) => {
                        keep(action, &["type", "collection", "method", "path"], same)
                    }
                    _ => value.clone(),
                },
            ),
            "navigation" => keep_items(
                value,
                &["id", "label", "path", "icon", "permission", "group"],
                same,
            ),
            "customFields" => keep_items(
                value,
                &[
                    "entityType",
                    "slug",
                    "name",
                    "description",
                    "fieldType",
                    "options",
                    "required",
                    "group",
                    "sortOrder",
                ],
                |key, value| match key {
                    "options" => keep_items(value, &["label", "value", "color"], same),
                    _ => value.clone(),
                },
            ),
            "pricing" => match value {
                Value::Object(pricing) => {
                    keep(pricing, &["type", "monthlyPrice", "currency"], same)
                }
                other => other.clone(),
            },
            _ => value.clone(),
        },
    );
    if let Value::Object(fields) = &mut manifest {
        fields
            .entry("scopes")
            .or_insert_with(|| Value::Array(Vec::new()));
    }
    manifest
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn git_connections_take_github_names_and_default_the_rest() {
        let body = json!({ "repository": "weldsuite/weldcoach" });
        let mut issues = Issues::default();
        let connection = git_connection(&mut issues, body.as_object().expect("an object"));
        assert!(issues.finish().is_ok());
        assert_eq!(connection.repository, "weldsuite/weldcoach");
        assert_eq!(connection.branch, DEFAULT_GIT_BRANCH);
        assert_eq!(connection.workflow, DEFAULT_GIT_WORKFLOW);

        for bad in [
            "weldcoach",
            "-weld/app",
            "weld/app/extra",
            "weld/..",
            "https://github.com/weld/app",
        ] {
            assert!(!is_git_repository(bad), "{bad}");
        }
        assert!(is_git_repository("Weld-Suite/my.app_2"));
        for bad in [
            "", "-x", "a..b", "a b", "x.lock", "a/.b", "feat:x", "@", "a//b",
        ] {
            assert!(!is_git_branch(bad), "{bad:?}");
        }
        assert!(is_git_branch("release/1.2"));
        assert!(is_git_workflow("deploy.yaml"));
        assert!(!is_git_workflow("../deploy.yml"));
        assert!(!is_git_workflow("deploy.sh"));
    }

    #[test]
    fn manifests_flatten_like_zod() {
        let issues = manifest(&json!({
            "code": "mineapp",
            "name": "",
            "version": "1.0",
            "scopes": ["BAD"],
            "pricing": { "type": "gift" },
            "webhookUrl": "http://10.0.0.1/x",
        }))
        .expect_err("invalid");
        assert_eq!(
            issues,
            json!({
                "formErrors": [],
                "fieldErrors": {
                    "name": ["String must contain at least 1 character(s)"],
                    "version": ["semver (e.g. 1.0.0)"],
                    "scopes": [SCOPE_MESSAGE],
                    "pricing": ["Invalid enum value. Expected 'free' | 'subscription', received 'gift'"],
                    "webhookUrl": [WEBHOOK_MESSAGE],
                },
            })
        );
        assert_eq!(
            manifest(&json!([])).expect_err("invalid"),
            json!({ "formErrors": ["Expected object, received array"], "fieldErrors": {} })
        );
    }

    fn with_fields(fields: &Value) -> Value {
        json!({ "code": "weldcoach", "name": "WeldCoach", "version": "1.0.0", "customFields": fields })
    }

    #[test]
    fn manifests_declare_custom_fields() {
        let height = json!({
            "entityType": "person",
            "slug": "height_cm",
            "name": "Height (cm)",
            "fieldType": "number",
            "group": "WeldCoach",
            "sortOrder": 0,
            "extra": true,
        });
        let plan = json!({
            "entityType": "person",
            "slug": "plan",
            "name": "Plan",
            "fieldType": "single_select",
            "options": [{ "label": "Monthly", "value": "monthly", "rank": 1 }],
        });
        let parsed = manifest(&with_fields(&json!([height, plan]))).expect("a valid manifest");
        assert_eq!(parsed["customFields"][0].get("extra"), None);
        assert_eq!(parsed["customFields"][1]["options"][0].get("rank"), None);

        let fields = app_custom_fields(&parsed);
        assert_eq!(fields.len(), 2);
        assert_eq!(fields[0].slug, "height_cm");
        assert_eq!(fields[0].group.as_deref(), Some("WeldCoach"));
        assert!(!fields[0].required);
        assert_eq!(fields[1].field_type, "single_select");
        assert!(fields[1].options.is_some());
        assert_eq!(fields[0].key(), "person.height_cm");
        assert_eq!(fields[0].to_json()["sortOrder"], 0);
        assert_eq!(fields[1].to_json().get("group"), None);
    }

    #[test]
    fn custom_fields_are_refused_when_the_workspace_could_not_take_them() {
        let refused = |field: Value| manifest(&with_fields(&json!([field]))).is_err();
        let base =
            json!({ "entityType": "person", "slug": "plan", "name": "Plan", "fieldType": "text" });
        assert!(!refused(base.clone()));
        let with = |key: &str, value: Value| {
            let mut field = base.clone();
            field[key] = value;
            field
        };
        assert!(refused(with("entityType", json!("invoice"))));
        assert!(refused(with("fieldType", json!("entity_ref"))));
        assert!(refused(with("slug", json!("Plan Name"))));
        assert!(refused(with("name", json!(""))));
        assert!(refused(with("fieldType", json!("multi_select"))));
        assert!(refused(with("sortOrder", json!(-1))));
        let blank_option = json!({ "entityType": "person", "slug": "plan", "name": "Plan",
            "fieldType": "single_select", "options": [{ "label": " ", "value": "x" }] });
        assert!(refused(blank_option));

        let twice = manifest(&with_fields(&json!([base, base]))).expect_err("a duplicate");
        assert!(twice.to_string().contains(DUPLICATE_FIELD_MESSAGE));
        let no_options = manifest(&with_fields(&json!([with(
            "fieldType",
            json!("single_select")
        )])))
        .expect_err("a select without options");
        assert!(no_options.to_string().contains(SELECT_OPTIONS_MESSAGE));
    }

    #[test]
    fn stored_manifests_yield_only_fields_that_read_as_such() {
        let stored = json!({ "customFields": [
            { "entityType": "person", "slug": "ok", "name": "Ok", "fieldType": "text" },
            { "entityType": "invoice", "slug": "no", "name": "No", "fieldType": "text" },
            { "entityType": "person", "slug": "no", "name": " ", "fieldType": "text" },
            "nonsense",
        ]});
        let fields = app_custom_fields(&stored);
        assert_eq!(fields.len(), 1);
        assert_eq!(fields[0].slug, "ok");
        assert_eq!(app_custom_fields(&json!({})), Vec::<AppCustomField>::new());
    }

    #[test]
    fn manifests_drop_unknown_keys_and_default_scopes() {
        let parsed = manifest(&json!({
            "code": "mineapp",
            "name": "Mine",
            "version": "1.0.0",
            "unknownKey": "dropped",
            "pricing": { "type": "free", "extra": 1 },
            "agentTools": [{
                "name": "list_x",
                "description": "d",
                "parameters": { "type": "object", "anything": true },
                "action": { "type": "storage.list", "collection": "x", "nope": 1 },
                "nope": 2,
            }],
        }))
        .expect("valid");
        assert_eq!(
            parsed,
            json!({
                "code": "mineapp",
                "name": "Mine",
                "version": "1.0.0",
                "scopes": [],
                "pricing": { "type": "free" },
                "agentTools": [{
                    "name": "list_x",
                    "description": "d",
                    "parameters": { "type": "object", "anything": true },
                    "action": { "type": "storage.list", "collection": "x" },
                }],
            })
        );
    }

    #[test]
    fn icons_refine_after_their_checks() {
        assert!(
            icon_ok("Rocket")
                && icon_ok("https://cdn.example.com/logo.png")
                && icon_ok("/logo.svg")
        );
        assert!(!icon_ok("  ") && !icon_ok(&"a".repeat(60)));
        let long_path = format!("assets/{}/icon.svg", "a".repeat(60));
        assert!(manifest_icon_ok(&long_path) && !icon_ok(&long_path));
        assert!(manifest_icon_ok("Rocket") && !manifest_icon_ok(&"a".repeat(60)));
    }
}
