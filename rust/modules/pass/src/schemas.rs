//! The password manager's shared schema and helpers
//! (`@weldsuite/app-api-client/schemas/weldpass-passwords`): the item
//! document, the request bodies, `hostOf` and password strength.
//!
//! An item is sealed as `JSON.stringify` of the Zod-parsed document, whose
//! keys follow the schema's order; [`ItemDocument::to_json_string`] writes
//! the same text, so both backends seal identical plaintext and agree on
//! "unchanged" when an identical item is saved again.

use serde_json::{Map, Value, json};
use weldsuite_kit::validation::{Field, Issues, Presence, Text};

use crate::js;

pub(crate) const VAULT_ROLES: [&str; 3] = ["viewer", "editor", "manager"];
pub(crate) const ITEM_TYPES: [&str; 3] = ["login", "note", "card"];
pub(crate) const IMPORT_FORMATS: [&str; 6] = [
    "auto",
    "lastpass",
    "nordpass",
    "1password",
    "bitwarden",
    "chrome",
];

/// A login's fields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LoginFields {
    pub(crate) username: String,
    pub(crate) password: String,
    pub(crate) totp: String,
    pub(crate) notes: String,
    /// The Android apps the login signs in to, by package name; `None` when
    /// the item has none, so its sealed text is what it was before the field
    /// existed (`.optional()`).
    pub(crate) apps: Option<Vec<String>>,
}

/// `MAX_LOGIN_APPS`.
const MAX_LOGIN_APPS: usize = 20;

/// `ANDROID_PACKAGE_PATTERN`, `/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/`: at least two
/// dot-separated segments, each a letter then letters, digits or `_`.
fn is_android_package(text: &str) -> bool {
    let mut segments = 0;
    for segment in text.split('.') {
        let mut chars = segment.chars();
        let starts_with_letter = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
        if !starts_with_letter || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return false;
        }
        segments += 1;
    }
    segments >= 2
}

/// A card's fields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CardFields {
    pub(crate) cardholder: String,
    pub(crate) number: String,
    pub(crate) expiry: String,
    pub(crate) cvc: String,
    pub(crate) notes: String,
}

/// `WELDPASS_CUSTOM_FIELD_KINDS`: how a custom field is shown and edited.
pub(crate) const CUSTOM_FIELD_KINDS: [&str; 7] = [
    "text",
    "multiline",
    "hidden",
    "url",
    "email",
    "phone",
    "date",
];
/// `MAX_CUSTOM_FIELDS`, for an item and for a template.
pub(crate) const MAX_CUSTOM_FIELDS: usize = 50;
/// `MAX_CUSTOM_FIELD_LABEL`.
const MAX_CUSTOM_FIELD_LABEL: usize = 100;
/// `MAX_CUSTOM_FIELD_VALUE`.
const MAX_CUSTOM_FIELD_VALUE: usize = 10_000;

/// `CUSTOM_FIELD_ID_PATTERN`, `/^[A-Za-z0-9_-]{1,36}$/`.
fn is_custom_field_id(text: &str) -> bool {
    is_slug(text, 36)
}

/// `TEMPLATE_ID_PATTERN`, `/^[A-Za-z0-9_-]{1,30}$/`: a built-in template's
/// slug (`server`) or a workspace template's id (`wpl_…`).
pub(crate) fn is_template_id(text: &str) -> bool {
    is_slug(text, 30)
}

fn is_slug(text: &str, max: usize) -> bool {
    (1..=max).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `CUSTOM_FIELD_DATE_PATTERN`, `/^\d{4}-\d{2}-\d{2}$/`.
fn is_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

/// One of an item's own fields (`customFieldSchema`), sealed with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CustomField {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) kind: String,
    pub(crate) value: String,
}

impl CustomField {
    fn to_json(&self) -> Value {
        json!({ "id": self.id, "label": self.label, "kind": self.kind, "value": self.value })
    }
}

/// What every item type carries beside its own fields (`itemExtras`).
///
/// On an update, a body that leaves `customFields` out keeps the stored ones
/// and one that leaves `templateId` out keeps the stored id (see
/// [`ItemDocument::keep_extras_from`]), so a client that doesn't know them
/// can't wipe them.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Extras {
    /// `.nullish()`: left out, `null`, or a template id.
    pub(crate) template_id: Field<String>,
    /// `.optional()`: `None` when left out.
    pub(crate) custom_fields: Option<Vec<CustomField>>,
}

/// `WeldPassItemInput`, as `itemInputSchema` parses it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ItemDocument {
    Login {
        title: String,
        /// `.nullish()`: left out, `null`, or a string.
        url: Field<String>,
        fields: LoginFields,
        extras: Extras,
    },
    Note {
        title: String,
        content: String,
        extras: Extras,
    },
    Card {
        title: String,
        fields: CardFields,
        extras: Extras,
    },
}

impl ItemDocument {
    pub(crate) fn kind(&self) -> &'static str {
        match self {
            Self::Login { .. } => "login",
            Self::Note { .. } => "note",
            Self::Card { .. } => "card",
        }
    }

    pub(crate) fn extras(&self) -> &Extras {
        match self {
            Self::Login { extras, .. } | Self::Note { extras, .. } | Self::Card { extras, .. } => {
                extras
            }
        }
    }

    fn extras_mut(&mut self) -> &mut Extras {
        match self {
            Self::Login { extras, .. } | Self::Note { extras, .. } | Self::Card { extras, .. } => {
                extras
            }
        }
    }

    /// The template the item was made from, if any.
    pub(crate) fn template_id(&self) -> Option<&str> {
        self.extras().template_id.as_set().map(String::as_str)
    }

    /// An update's merge: what this body left out (`customFields`,
    /// `templateId`) is taken from the stored document. A `null` template id
    /// and an empty list stay: they clear.
    pub(crate) fn keep_extras_from(&mut self, stored: &Self) {
        let stored = stored.extras();
        let extras = self.extras_mut();
        if extras.custom_fields.is_none() {
            extras.custom_fields.clone_from(&stored.custom_fields);
        }
        if extras.template_id.is_absent() {
            extras.template_id.clone_from(&stored.template_id);
        }
    }

    /// The item's custom fields as the reveal route and a device's sync
    /// answer them: in order, `[]` when it has none.
    pub(crate) fn custom_fields_json(&self) -> Value {
        Value::Array(
            self.extras()
                .custom_fields
                .iter()
                .flatten()
                .map(CustomField::to_json)
                .collect(),
        )
    }

    /// `passwordOf`: a login's password, else `''`.
    pub(crate) fn password(&self) -> &str {
        match self {
            Self::Login { fields, .. } => &fields.password,
            _ => "",
        }
    }

    /// `document.fields`, as the reveal route returns them.
    pub(crate) fn fields_json(&self) -> Value {
        match self {
            Self::Login { fields, .. } => {
                let mut value = json!({
                    "username": fields.username,
                    "password": fields.password,
                    "totp": fields.totp,
                    "notes": fields.notes,
                });
                if let (Some(apps), Value::Object(object)) = (&fields.apps, &mut value) {
                    object.insert("apps".to_owned(), json!(apps));
                }
                value
            }
            Self::Note { content, .. } => json!({ "content": content }),
            Self::Card { fields, .. } => json!({
                "cardholder": fields.cardholder,
                "number": fields.number,
                "expiry": fields.expiry,
                "cvc": fields.cvc,
                "notes": fields.notes,
            }),
        }
    }

    /// `JSON.stringify(document)`: keys in the schema's order, `url` left out
    /// when the input left it out.
    ///
    /// `templateId` and `customFields` follow `fields`, and only when the
    /// item has them: a `null` or absent template id and an empty list are
    /// left out, so an item that never had either seals the text it sealed
    /// before they existed, and saving `[]` on it again is "unchanged".
    pub(crate) fn to_json_string(&self) -> String {
        let string = |text: &str| Value::String(text.to_owned()).to_string();
        let pairs = |entries: &[(&str, String)]| {
            let body: Vec<String> = entries
                .iter()
                .map(|(key, value)| format!("{}:{value}", string(key)))
                .collect();
            format!("{{{}}}", body.join(","))
        };
        let mut entries = match self {
            Self::Login {
                title, url, fields, ..
            } => {
                let mut entries = vec![("type", string("login")), ("title", string(title))];
                match url {
                    Field::Absent => {}
                    Field::Null => entries.push(("url", "null".to_owned())),
                    Field::Set(url) => entries.push(("url", string(url))),
                }
                let mut login = vec![
                    ("username", string(&fields.username)),
                    ("password", string(&fields.password)),
                    ("totp", string(&fields.totp)),
                    ("notes", string(&fields.notes)),
                ];
                if let Some(apps) = &fields.apps {
                    let apps: Vec<String> = apps.iter().map(|app| string(app)).collect();
                    login.push(("apps", format!("[{}]", apps.join(","))));
                }
                entries.push(("fields", pairs(&login)));
                entries
            }
            Self::Note { title, content, .. } => vec![
                ("type", string("note")),
                ("title", string(title)),
                ("fields", pairs(&[("content", string(content))])),
            ],
            Self::Card { title, fields, .. } => vec![
                ("type", string("card")),
                ("title", string(title)),
                (
                    "fields",
                    pairs(&[
                        ("cardholder", string(&fields.cardholder)),
                        ("number", string(&fields.number)),
                        ("expiry", string(&fields.expiry)),
                        ("cvc", string(&fields.cvc)),
                        ("notes", string(&fields.notes)),
                    ]),
                ),
            ],
        };
        let extras = self.extras();
        if let Some(template_id) = extras.template_id.as_set() {
            entries.push(("templateId", string(template_id)));
        }
        if let Some(custom) = extras
            .custom_fields
            .as_ref()
            .filter(|list| !list.is_empty())
        {
            let custom: Vec<String> = custom
                .iter()
                .map(|field| {
                    pairs(&[
                        ("id", string(&field.id)),
                        ("label", string(&field.label)),
                        ("kind", string(&field.kind)),
                        ("value", string(&field.value)),
                    ])
                })
                .collect();
            entries.push(("customFields", format!("[{}]", custom.join(","))));
        }
        pairs(&entries)
    }
}

/// `z.string()...default('')`.
fn defaulted(issues: &mut Issues, fields: &Map<String, Value>, key: &str, rules: Text) -> String {
    issues
        .text_with(fields, key, Presence::Optional, rules)
        .into_option()
        .unwrap_or_default()
}

/// `loginFieldsSchema.apps`: `z.array(androidPackageSchema).max(20).optional()`.
fn read_apps(issues: &mut Issues, fields: &Map<String, Value>) -> Option<Vec<String>> {
    issues
        .list(
            fields,
            "apps",
            Presence::Optional,
            None,
            Some(MAX_LOGIN_APPS),
            |issues, item| {
                issues.item_pattern(
                    item,
                    Text::length(Some(1), Some(255)),
                    is_android_package,
                    "Not an Android package name",
                )
            },
        )
        .into_option()
}

/// Whether every field of a list has its own id (`uniqueIds`).
fn unique_ids<'a>(ids: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = std::collections::HashSet::new();
    ids.into_iter().all(|id| seen.insert(id))
}

/// `customFieldSchema`, an array item: `None` when invalid.
fn read_custom_field(issues: &mut Issues, item: &Value) -> Option<CustomField> {
    let object = issues.object(item)?;
    let before = issues.count();
    let id = issues
        .pattern(
            object,
            "id",
            Presence::Required,
            None,
            None,
            is_custom_field_id,
            "Not a field id",
        )
        .into_option();
    let label = issues
        .text_with(
            object,
            "label",
            Presence::Required,
            Text::trimmed(Some(1), Some(MAX_CUSTOM_FIELD_LABEL)),
        )
        .into_option();
    let kind = issues
        .choice(object, "kind", Presence::Required, &CUSTOM_FIELD_KINDS)
        .into_option();
    let value = defaulted(
        issues,
        object,
        "value",
        Text::length(None, Some(MAX_CUSTOM_FIELD_VALUE)),
    );
    if issues.count() > before {
        return None;
    }
    let (id, label, kind) = (id?, label?, kind?);
    if kind == "date" && !value.is_empty() && !is_date(&value) {
        issues.custom_at(&[json!("value")], "A date is YYYY-MM-DD");
        return None;
    }
    Some(CustomField {
        id,
        label,
        kind,
        value,
    })
}

/// `itemExtras`, read after the type's own fields.
fn read_extras(issues: &mut Issues, object: &Map<String, Value>) -> Extras {
    let template_id = issues.pattern(
        object,
        "templateId",
        Presence::Nullish,
        None,
        None,
        is_template_id,
        "Not a template id",
    );
    let custom_fields = issues
        .list(
            object,
            "customFields",
            Presence::Optional,
            None,
            Some(MAX_CUSTOM_FIELDS),
            read_custom_field,
        )
        .into_option();
    if let Some(fields) = &custom_fields
        && !unique_ids(fields.iter().map(|field| field.id.as_str()))
    {
        issues.custom("customFields", "Two fields share an id");
    }
    Extras {
        template_id,
        custom_fields,
    }
}

/// `itemInputSchema` (a discriminated union on `type`) read from a body that
/// is the item. `None` when invalid; the issues say why.
pub(crate) fn read_item(issues: &mut Issues, body: &Value) -> Option<ItemDocument> {
    let object = issues.object(body)?;
    let kind = match object.get("type") {
        Some(Value::String(kind)) if ITEM_TYPES.contains(&kind.as_str()) => kind.clone(),
        _ => {
            issues.invalid_discriminator("type", &ITEM_TYPES);
            return None;
        }
    };
    let before = issues.count();
    let title = issues
        .text_with(
            object,
            "title",
            Presence::Required,
            Text::trimmed(Some(1), Some(200)),
        )
        .into_option();
    let document = match kind.as_str() {
        "login" => {
            let url = issues.text_with(
                object,
                "url",
                Presence::Nullish,
                Text::trimmed(None, Some(2048)),
            );
            let fields = issues
                .nested(object, "fields", Presence::Required, |issues, fields| {
                    LoginFields {
                        username: defaulted(
                            issues,
                            fields,
                            "username",
                            Text::length(None, Some(255)),
                        ),
                        password: defaulted(
                            issues,
                            fields,
                            "password",
                            Text::length(None, Some(4096)),
                        ),
                        totp: defaulted(issues, fields, "totp", Text::trimmed(None, Some(2048))),
                        notes: defaulted(issues, fields, "notes", Text::length(None, Some(20_000))),
                        apps: read_apps(issues, fields),
                    }
                })
                .into_option();
            fields.map(|fields| ItemDocument::Login {
                title: title.clone().unwrap_or_default(),
                url,
                fields,
                extras: Extras::default(),
            })
        }
        "note" => issues
            .nested(object, "fields", Presence::Required, |issues, fields| {
                defaulted(issues, fields, "content", Text::length(None, Some(100_000)))
            })
            .into_option()
            .map(|content| ItemDocument::Note {
                title: title.clone().unwrap_or_default(),
                content,
                extras: Extras::default(),
            }),
        _ => issues
            .nested(object, "fields", Presence::Required, |issues, fields| {
                CardFields {
                    cardholder: defaulted(
                        issues,
                        fields,
                        "cardholder",
                        Text::trimmed(None, Some(255)),
                    ),
                    number: defaulted(issues, fields, "number", Text::trimmed(None, Some(40))),
                    expiry: defaulted(issues, fields, "expiry", Text::trimmed(None, Some(10))),
                    cvc: defaulted(issues, fields, "cvc", Text::trimmed(None, Some(10))),
                    notes: defaulted(issues, fields, "notes", Text::length(None, Some(20_000))),
                }
            })
            .into_option()
            .map(|fields| ItemDocument::Card {
                title: title.clone().unwrap_or_default(),
                fields,
                extras: Extras::default(),
            }),
    };
    let extras = read_extras(issues, object);
    if issues.count() > before {
        return None;
    }
    document.map(|mut document| {
        *document.extras_mut() = extras;
        document
    })
}

/// A template's field (`templateFieldSchema`): a custom field without a value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TemplateField {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) kind: String,
}

/// `MAX_TEMPLATE_NAME`.
const MAX_TEMPLATE_NAME: usize = 100;

/// `TEMPLATE_ICON_PATTERN`, `/^[a-z0-9-]{1,50}$/`: a lucide icon name.
fn is_icon_name(text: &str) -> bool {
    (1..=50).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `createTemplateSchema` (every key required but `icon`) or, when
/// `partial`, `updateTemplateSchema` (every key optional).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TemplateInput {
    pub(crate) name: Option<String>,
    /// `.nullish()`.
    pub(crate) icon: Field<String>,
    /// The item type the template builds on.
    pub(crate) kind: Option<String>,
    pub(crate) fields: Option<Vec<TemplateField>>,
}

impl TemplateField {
    pub(crate) fn to_json(&self) -> Value {
        json!({ "id": self.id, "label": self.label, "kind": self.kind })
    }
}

fn read_template_field(issues: &mut Issues, item: &Value) -> Option<TemplateField> {
    let object = issues.object(item)?;
    let before = issues.count();
    let id = issues
        .pattern(
            object,
            "id",
            Presence::Required,
            None,
            None,
            is_custom_field_id,
            "Not a field id",
        )
        .into_option();
    let label = issues
        .text_with(
            object,
            "label",
            Presence::Required,
            Text::trimmed(Some(1), Some(MAX_CUSTOM_FIELD_LABEL)),
        )
        .into_option();
    let kind = issues
        .choice(object, "kind", Presence::Required, &CUSTOM_FIELD_KINDS)
        .into_option();
    if issues.count() > before {
        return None;
    }
    Some(TemplateField {
        id: id?,
        label: label?,
        kind: kind?,
    })
}

/// A template body; `None` when invalid.
pub(crate) fn read_template(
    issues: &mut Issues,
    body: &Value,
    partial: bool,
) -> Option<TemplateInput> {
    let object = issues.object(body)?;
    let presence = if partial {
        Presence::Optional
    } else {
        Presence::Required
    };
    let before = issues.count();
    let name = issues
        .text_with(
            object,
            "name",
            presence,
            Text::trimmed(Some(1), Some(MAX_TEMPLATE_NAME)),
        )
        .into_option();
    let icon = issues.pattern(
        object,
        "icon",
        Presence::Nullish,
        None,
        None,
        is_icon_name,
        "Not an icon name",
    );
    let kind = issues
        .choice(object, "type", presence, &ITEM_TYPES)
        .into_option();
    let fields = issues
        .list(
            object,
            "fields",
            presence,
            None,
            Some(MAX_CUSTOM_FIELDS),
            read_template_field,
        )
        .into_option();
    if let Some(fields) = &fields
        && !unique_ids(fields.iter().map(|field| field.id.as_str()))
    {
        issues.custom("fields", "Two fields share an id");
    }
    if issues.count() > before {
        return None;
    }
    Some(TemplateInput {
        name,
        icon,
        kind,
        fields,
    })
}

/// `itemInputSchema.parse(JSON.parse(text))` for a stored document; `None`
/// where TypeScript would throw.
pub(crate) fn parse_item(text: &str) -> Option<ItemDocument> {
    let value: Value = serde_json::from_str(text).ok()?;
    let mut issues = Issues::default();
    let document = read_item(&mut issues, &value);
    issues.finish().ok()?;
    document
}

/// `hostOf`: a URL's host, lower-cased and without a leading `www.`; `None`
/// for anything that is not a web address.
pub(crate) fn host_of(url: Option<&str>) -> Option<String> {
    let trimmed = js::trim(url?);
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if has_scheme(trimmed) {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let parsed = url::Url::parse(&candidate).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let hostname = parsed.host_str().unwrap_or_default().to_lowercase();
    let host = hostname.strip_prefix("www.").unwrap_or(&hostname);
    (host.contains('.') || host == "localhost").then(|| js::utf16_slice(host, 0, 255))
}

/// `/^[a-z][a-z0-9+.-]*:\/\//i`.
fn has_scheme(text: &str) -> bool {
    let Some((scheme, _)) = text.split_once("://") else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// An IPv4 or IPv6 address, as `tldts` sees one (`isIp`).
fn is_ip(host: &str) -> bool {
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .parse::<std::net::IpAddr>()
        .is_ok()
}

/// `isPublicSuffix`: a name under which anyone can register a site of their
/// own (`com`, `co.uk`, `github.io`), from the Public Suffix List including
/// its private section (the `psl` crate, as `tldts` with
/// `allowPrivateDomains`). An IP address is not one.
pub(crate) fn is_public_suffix(host: &str) -> bool {
    !is_ip(host) && psl::suffix_str(host) == Some(host)
}

/// Which item hosts `/items/match` offers on a page at `page_host`, the SQL
/// shape of `hostsMatch`: the page's own host and each parent of it that is
/// not a public suffix (`hosts`), and, unless the page's host is a public
/// suffix, an IP address or a single label, every subdomain of it
/// (`subdomains`). So a login for `a.github.io` is offered on
/// `login.a.github.io` but never on `github.io` or `b.github.io`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MatchScope {
    pub(crate) hosts: Vec<String>,
    pub(crate) subdomains: bool,
}

pub(crate) fn match_scope(page_host: &str) -> MatchScope {
    if is_ip(page_host) {
        return MatchScope {
            hosts: vec![page_host.to_owned()],
            subdomains: false,
        };
    }
    let labels: Vec<&str> = page_host.split('.').collect();
    let mut hosts = vec![page_host.to_owned()];
    hosts.extend(
        (1..labels.len().saturating_sub(1))
            .map(|i| labels[i..].join("."))
            .filter(|parent| !is_public_suffix(parent)),
    );
    MatchScope {
        hosts,
        subdomains: labels.len() >= 2 && !is_public_suffix(page_host),
    }
}

/// `hostsMatch`, by way of [`match_scope`]: what the query offers.
#[cfg(test)]
pub(crate) fn hosts_match(item_host: &str, page_host: &str) -> bool {
    let scope = match_scope(page_host);
    scope.hosts.iter().any(|host| host == item_host)
        || (scope.subdomains && item_host.ends_with(&format!(".{page_host}")))
}

/// The passwords attackers try first; compared lower-cased.
const COMMON_PASSWORDS: [&str; 52] = [
    "123456",
    "1234567",
    "12345678",
    "123456789",
    "1234567890",
    "111111",
    "000000",
    "123123",
    "password",
    "password1",
    "password123",
    "passw0rd",
    "p@ssw0rd",
    "qwerty",
    "qwerty123",
    "qwertyuiop",
    "azerty",
    "abc123",
    "letmein",
    "welcome",
    "welcome1",
    "welcome123",
    "admin",
    "admin123",
    "administrator",
    "root",
    "iloveyou",
    "monkey",
    "dragon",
    "football",
    "baseball",
    "master",
    "sunshine",
    "princess",
    "login",
    "changeme",
    "secret",
    "trustno1",
    "superman",
    "batman",
    "starwars",
    "whatever",
    "hello123",
    "freedom",
    "shadow",
    "michael",
    "jennifer",
    "welkom",
    "welkom01",
    "welkom123",
    "wachtwoord",
    "geheim",
];

/// `passwordEntropyBits`: length times log2 of the character pool, where a
/// character that repeats or continues a run (`aaaa`, `1234`) adds nothing.
pub(crate) fn password_entropy_bits(password: &str) -> f64 {
    if password.is_empty() || COMMON_PASSWORDS.contains(&password.to_lowercase().as_str()) {
        return 0.0;
    }
    let mut pool = 0_u32;
    if password.chars().any(|c| c.is_ascii_lowercase()) {
        pool += 26;
    }
    if password.chars().any(|c| c.is_ascii_uppercase()) {
        pool += 26;
    }
    if password.chars().any(|c| c.is_ascii_digit()) {
        pool += 10;
    }
    if password.chars().any(|c| !c.is_ascii_alphanumeric()) {
        pool += 33;
    }
    // `charCodeAt` steps over UTF-16 code units.
    let units: Vec<u16> = password.encode_utf16().collect();
    let effective = units
        .iter()
        .enumerate()
        .filter(|&(i, &unit)| i == 0 || (i32::from(unit) - i32::from(units[i - 1])).abs() > 1)
        .count();
    #[allow(clippy::cast_precision_loss)]
    let effective = effective as f64;
    effective * f64::from(pool).log2()
}

/// `passwordStrength`.
pub(crate) fn password_strength(password: &str) -> &'static str {
    let bits = password_entropy_bits(password);
    if bits < 45.0 {
        "weak"
    } else if bits < 75.0 {
        "fair"
    } else {
        "strong"
    }
}

/// A Zod issue as the import report writes it: `<path.joined.by.dots>: <message>`.
pub(crate) fn issue_text(issue: &Value) -> String {
    let path: Vec<String> = issue["path"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .map(|part| {
                    part.as_str()
                        .map_or_else(|| part.to_string(), str::to_owned)
                })
                .collect()
        })
        .unwrap_or_default();
    format!(
        "{}: {}",
        path.join("."),
        issue["message"].as_str().unwrap_or_default()
    )
}

/// `slugify` (`services/weldpass/vault.ts`): lower case, every run of other
/// characters one dash, no dash at either end, at most 40 characters (a dash
/// the cut lands on stays).
pub(crate) fn slugify(input: &str) -> String {
    let lower = input.to_lowercase();
    let mut slug = String::with_capacity(lower.len());
    let mut in_run = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            slug.push(c);
            in_run = false;
        } else if !in_run {
            slug.push('-');
            in_run = true;
        }
    }
    let trimmed = slug.strip_prefix('-').unwrap_or(&slug);
    let trimmed = trimmed.strip_suffix('-').unwrap_or(trimmed);
    // ASCII only by now, so bytes are UTF-16 units.
    trimmed.chars().take(40).collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use weldsuite_kit::validation::{Field, Issues};

    use super::{ItemDocument, parse_item, read_item, read_template};

    fn item(body: &Value) -> Result<ItemDocument, Vec<Value>> {
        let mut issues = Issues::default();
        let document = read_item(&mut issues, body);
        match issues.finish() {
            Ok(()) => Ok(document.expect("a valid body has a document")),
            Err(invalid) => Err(invalid.issues().to_vec()),
        }
    }

    fn paths(issues: &[Value]) -> Vec<String> {
        issues
            .iter()
            .map(|issue| issue["path"].to_string())
            .collect()
    }

    const NOTE: &str = r#"{"type":"note","title":"Wifi","fields":{"content":"x"}}"#;

    #[test]
    fn an_item_without_custom_fields_seals_what_it_sealed_before() {
        for body in [
            json!({ "type": "note", "title": "Wifi", "fields": { "content": "x" } }),
            json!({ "type": "note", "title": "Wifi", "fields": { "content": "x" }, "customFields": [], "templateId": null }),
        ] {
            assert_eq!(item(&body).expect("valid").to_json_string(), NOTE);
        }
    }

    #[test]
    fn custom_fields_and_the_template_follow_the_fields() {
        let document = item(&json!({
            "type": "login",
            "title": "Router",
            "fields": { "username": "admin" },
            "templateId": "server",
            "customFields": [
                { "id": "port", "label": " Port ", "kind": "text", "value": "8443" },
                { "id": "bought", "label": "Bought", "kind": "date" },
            ],
        }))
        .expect("valid");
        assert_eq!(document.template_id(), Some("server"));
        let sealed = document.to_json_string();
        assert!(
            sealed.ends_with(
                r#""templateId":"server","customFields":[{"id":"port","label":"Port","kind":"text","value":"8443"},{"id":"bought","label":"Bought","kind":"date","value":""}]}"#
            ),
            "{sealed}"
        );
        assert_eq!(parse_item(&sealed), Some(document.clone()));
        assert_eq!(
            document.custom_fields_json(),
            json!([
                { "id": "port", "label": "Port", "kind": "text", "value": "8443" },
                { "id": "bought", "label": "Bought", "kind": "date", "value": "" },
            ])
        );
        assert_eq!(
            item(&json!({ "type": "card", "title": "C", "fields": {} }))
                .expect("valid")
                .custom_fields_json(),
            json!([])
        );
    }

    #[test]
    fn custom_fields_are_checked_like_zod() {
        let issues = item(&json!({
            "type": "note",
            "title": "T",
            "fields": {},
            "templateId": "not a template",
            "customFields": [
                { "id": "a b", "label": "", "kind": "colour", "value": "x" },
                { "id": "d", "label": "Date", "kind": "date", "value": "31-01-2026" },
            ],
        }))
        .expect_err("invalid");
        assert_eq!(
            paths(&issues),
            vec![
                r#"["templateId"]"#,
                r#"["customFields",0,"id"]"#,
                r#"["customFields",0,"label"]"#,
                r#"["customFields",0,"kind"]"#,
                r#"["customFields",1,"value"]"#,
            ]
        );
        let twice = item(&json!({
            "type": "note",
            "title": "T",
            "fields": {},
            "customFields": [
                { "id": "a", "label": "A", "kind": "text" },
                { "id": "a", "label": "B", "kind": "hidden" },
            ],
        }))
        .expect_err("two fields share an id");
        assert_eq!(twice[0]["message"], "Two fields share an id");
        let many: Vec<Value> = (0..51)
            .map(|i| json!({ "id": format!("f{i}"), "label": "L", "kind": "text" }))
            .collect();
        assert!(
            item(&json!({ "type": "note", "title": "T", "fields": {}, "customFields": many }))
                .is_err()
        );
    }

    #[test]
    fn an_update_keeps_what_its_body_left_out() {
        let stored = item(&json!({
            "type": "note",
            "title": "T",
            "fields": {},
            "templateId": "wifi",
            "customFields": [{ "id": "a", "label": "A", "kind": "hidden", "value": "s" }],
        }))
        .expect("valid");

        let mut left_out =
            item(&json!({ "type": "note", "title": "T2", "fields": {} })).expect("valid");
        left_out.keep_extras_from(&stored);
        assert_eq!(left_out.extras(), stored.extras());

        let mut cleared = item(&json!({
            "type": "note", "title": "T", "fields": {}, "templateId": null, "customFields": [],
        }))
        .expect("valid");
        cleared.keep_extras_from(&stored);
        assert_eq!(cleared.extras().template_id, Field::Null);
        assert_eq!(cleared.extras().custom_fields, Some(Vec::new()));
        assert_eq!(
            cleared.to_json_string(),
            r#"{"type":"note","title":"T","fields":{"content":""}}"#
        );
    }

    #[test]
    fn templates_are_checked_like_zod() {
        let mut issues = Issues::default();
        let input = read_template(
            &mut issues,
            &json!({
                "name": " Router ",
                "icon": "router",
                "type": "login",
                "fields": [{ "id": "model", "label": "Model", "kind": "text" }],
            }),
            false,
        )
        .expect("valid");
        assert!(issues.finish().is_ok());
        assert_eq!(input.name.as_deref(), Some("Router"));
        assert_eq!(input.icon, Field::Set("router".to_owned()));
        assert_eq!(input.fields.map(|fields| fields.len()), Some(1));

        let mut issues = Issues::default();
        assert!(read_template(&mut issues, &json!({ "icon": "Not An Icon" }), false).is_none());
        let invalid = issues.finish().expect_err("invalid");
        assert_eq!(
            paths(invalid.issues()),
            vec![r#"["name"]"#, r#"["icon"]"#, r#"["type"]"#, r#"["fields"]"#]
        );

        let mut issues = Issues::default();
        let partial = read_template(&mut issues, &json!({ "icon": null }), true).expect("valid");
        assert!(issues.finish().is_ok());
        assert_eq!(partial.icon, Field::Null);
        assert!(partial.name.is_none() && partial.kind.is_none() && partial.fields.is_none());
    }
}
