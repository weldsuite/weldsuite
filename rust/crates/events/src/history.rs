//! What the app analytics history keeps of an entity event (ADR EVT-023,
//! plan `weldsuite-documentation/plans/app-analytics.md`): the app it
//! belongs to, and its **reportable fields**.
//!
//! The history (`analytics.entity_events_v1` in the lakehouse) is kept for as
//! long as the workspace exists and is never erased per person, so nothing
//! that identifies or describes a person may get in (EVT-005, EVT-014).
//! Fields are kept by allow-list, never by deny-list: a field is kept only
//! when its name says what it holds (the tables below) **and** its value has
//! that shape. Everything else is dropped: names, e-mail addresses, phone
//! numbers, addresses, subjects, bodies, notes, descriptions, any other free
//! text, and every nested object.
//!
//! Reviewing the list: [`field_kind`] decides a field from its name,
//! [`FieldKind`] says what each kind keeps, and the constants below are the
//! whole list. A change to them is a change to what the history holds.
//!
//! Names are compared in `snake_case` (`ownerId` and `owner_id` are the same
//! field), and the history stores them that way. Amounts are stored as
//! integer minor units of their currency, as `<field>_minor`.

use serde_json::{Map, Number, Value};

/// The action of a row the starting snapshot writes: the record as it was
/// when recording began, not something that happened.
pub const SNAPSHOT_ACTION: &str = "snapshot";

/// The `app` of the core platform's entity types: settings, notifications,
/// legal entities, integrations, user apps and custom objects.
pub const WORKSPACE_APP: &str = "workspace";

/// The `app` of an entity type no rule below claims.
pub const OTHER_APP: &str = "other";

/// Entity type → app, first match wins; a pattern ending in `*` matches by
/// prefix. Apps are permission app codes (`PERMISSION_APPS` in
/// `packages/core/permissions/src/apps.ts`), or [`WORKSPACE_APP`]. A test
/// checks that every type in the entity event catalog has one.
const APPS: &[(&str, &str)] = &[
    // Exceptions to the prefixes further down.
    ("email_forward", "weldhost"),
    ("form_1099_filing", "weldbooks"),
    ("product_supplier", "weldstash"),
    ("sales_history_import", "weldstash"),
    // WeldBooks.
    ("account", "weldbooks"),
    ("accounting_*", "weldbooks"),
    ("annual_report", "weldbooks"),
    ("bank_*", "weldbooks"),
    ("bill", "weldbooks"),
    ("exemption_certificate", "weldbooks"),
    ("fiscal_*", "weldbooks"),
    ("fixed_asset", "weldbooks"),
    ("fx_rate", "weldbooks"),
    ("invoice", "weldbooks"),
    ("invoice_template", "weldbooks"),
    ("journal_entry", "weldbooks"),
    ("payment", "weldbooks"),
    ("payment_*", "weldbooks"),
    ("payroll_*", "weldbooks"),
    ("purchase_order", "weldbooks"),
    ("quote", "weldbooks"),
    ("received_fiscal_document", "weldbooks"),
    ("reconciliation_rule", "weldbooks"),
    ("recurring_invoice", "weldbooks"),
    ("sales_tax_*", "weldbooks"),
    ("tax_rate", "weldbooks"),
    ("tax_return", "weldbooks"),
    ("vat_return", "weldbooks"),
    ("w9_request", "weldbooks"),
    // WeldCommerce (shipping and parcels included).
    ("cart", "weldcommerce"),
    ("category", "weldcommerce"),
    ("commerce_*", "weldcommerce"),
    ("discount", "weldcommerce"),
    ("order", "weldcommerce"),
    ("parcel*", "weldcommerce"),
    ("product", "weldcommerce"),
    ("return*", "weldcommerce"),
    ("shipment", "weldcommerce"),
    ("shipping_*", "weldcommerce"),
    ("storefront_*", "weldcommerce"),
    ("website*", "weldcommerce"),
    // WeldStash.
    ("inventory", "weldstash"),
    ("picker", "weldstash"),
    ("picklist", "weldstash"),
    ("putaway", "weldstash"),
    ("reorder_rule", "weldstash"),
    ("replenishment_*", "weldstash"),
    ("warehouse*", "weldstash"),
    ("wms_*", "weldstash"),
    // WeldCRM.
    ("activity", "weldcrm"),
    ("call", "weldcrm"),
    ("company", "weldcrm"),
    ("contact*", "weldcrm"),
    ("crm_settings", "weldcrm"),
    ("crm_signal", "weldcrm"),
    ("custom_field", "weldcrm"),
    ("customer*", "weldcrm"),
    ("enrich_field", "weldcrm"),
    ("lead", "weldcrm"),
    ("object_template", "weldcrm"),
    ("opportunity", "weldcrm"),
    ("person", "weldcrm"),
    ("pipeline*", "weldcrm"),
    ("sequence", "weldcrm"),
    ("supplier", "weldcrm"),
    ("transcription", "weldcrm"),
    // WeldDesk.
    ("canned_response", "welddesk"),
    ("conversation", "welddesk"),
    ("department", "welddesk"),
    ("desk_*", "welddesk"),
    ("helpcenter_settings", "welddesk"),
    ("helpdesk_*", "welddesk"),
    ("satisfaction_survey", "welddesk"),
    ("sla", "welddesk"),
    ("ticket*", "welddesk"),
    // WeldFlow.
    ("analytics_chart", "weldflow"),
    ("analytics_report", "weldflow"),
    ("flow_*", "weldflow"),
    ("personal_task", "weldflow"),
    ("project*", "weldflow"),
    ("resource_*", "weldflow"),
    ("task*", "weldflow"),
    ("time_entry", "weldflow"),
    // One prefix each.
    ("ad_*", "weldads"),
    ("board*", "weldboard"),
    ("bound_*", "weldbound"),
    ("calendar*", "weldcalendar"),
    ("chat_*", "weldchat"),
    ("doc", "welddocs"),
    ("doc_*", "welddocs"),
    ("dns_*", "weldhost"),
    ("domain*", "weldhost"),
    ("drive_settings", "welddrive"),
    ("email*", "weldmail"),
    ("file", "welddrive"),
    ("file_*", "welddrive"),
    ("folder", "welddrive"),
    ("form*", "weldforms"),
    ("hr_*", "weldhr"),
    ("knowledge_*", "weldknow"),
    ("mail_*", "weldmail"),
    ("meeting*", "weldmeet"),
    ("merge_*", "weldmerge"),
    ("panel_*", "weldpanel"),
    ("photo*", "weldphotos"),
    ("presentation*", "weldslides"),
    ("reach_*", "weldreach"),
    ("sheet*", "weldsheets"),
    ("sign_*", "weldsign"),
    ("sip_trunk", "weldcall"),
    ("social_*", "weldsocial"),
    ("voip_*", "weldcall"),
    ("vpn_*", "weldvpn"),
    ("welddata_*", "welddata"),
    ("workflow*", "weldconnect"),
    // The core platform.
    ("ai_*", WORKSPACE_APP),
    ("asset_source", WORKSPACE_APP),
    ("audit_log_stream", WORKSPACE_APP),
    ("brand_kit", WORKSPACE_APP),
    ("co_*", WORKSPACE_APP),
    ("connector_connection", WORKSPACE_APP),
    ("connector_customer", WORKSPACE_APP),
    ("credit_auto_top_up", WORKSPACE_APP),
    ("digest_settings", WORKSPACE_APP),
    ("legal_entity*", WORKSPACE_APP),
    ("notification*", WORKSPACE_APP),
    ("user_app", WORKSPACE_APP),
    ("workspace_export", WORKSPACE_APP),
    ("workspace_settings", WORKSPACE_APP),
];

/// The app a record or event belongs to: its type's ([`app_of`]), except a
/// WeldInsights report or chart. Those share WeldFlow's entity types and name
/// their app in `data`.
pub fn app_of_record(entity_type: &str, data: &Value) -> &'static str {
    let saved_report = matches!(entity_type, "analytics_report" | "analytics_chart");
    if saved_report && data.get("app").and_then(Value::as_str) == Some("weldinsights") {
        "weldinsights"
    } else {
        app_of(entity_type)
    }
}

/// The app an entity type belongs to: a permission app code (`weldcrm`),
/// [`WORKSPACE_APP`], or [`OTHER_APP`] for a type no rule claims.
pub fn app_of(entity_type: &str) -> &'static str {
    APPS.iter()
        .find(|(pattern, _)| matches_pattern(pattern, entity_type))
        .map_or(OTHER_APP, |(_, app)| app)
}

fn matches_pattern(pattern: &str, name: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => name.starts_with(prefix),
        None => pattern == name,
    }
}

/// What a kept field holds, and so which values it keeps. A value of
/// another shape drops the field; `null` is kept for every kind (the field
/// was cleared).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldKind {
    /// The id of a record or a user: a prefixed id (`cus_lz3k9q2ab4x7`), a
    /// UUID, an identity provider's numeric id (16 to 20 digits), or a JSON
    /// integer. Never an e-mail address or a name.
    Id,
    /// A JSON array of at most [`MAX_IDS`] ids.
    Ids,
    /// A status, stage, type or other code: one word of at most 64
    /// characters (letters, digits, `_ . : / -`), or a JSON number. A value
    /// with a space, `@` or `+` is free text and dropped.
    Code,
    /// An ISO 4217 code, stored in capitals.
    Currency,
    /// An amount in major units (`"1234.50"` or `1234.5`), stored as integer
    /// minor units of the record's currency under `<field>_minor`. The
    /// currency is `<prefix>_currency`, else `currency`, else
    /// `currency_code`; without one, two decimals.
    Money,
    /// An amount already in minor units (`*_cents`, `*_minor`): integers.
    MinorUnits,
    /// A count, duration, percentage or score: a JSON number, or a numeric
    /// string stored as a number.
    Quantity,
    /// A date or timestamp: an ISO 8601 string, or an integer epoch.
    Time,
    /// A JSON boolean.
    Flag,
}

/// The most ids a [`FieldKind::Ids`] value may hold.
pub const MAX_IDS: usize = 200;

/// The most fields kept of one event's data (and of its changes).
pub const MAX_FIELDS: usize = 200;

/// A field with one of these words in its `snake_case` name is never kept,
/// whatever its kind would be.
const DENIED_WORDS: &[&str] = &[
    "apikey",
    "bic",
    "birth",
    "birthday",
    "birthdate",
    "bsn",
    "credential",
    "credentials",
    "cvc",
    "cvv",
    "diagnosis",
    "dob",
    "encrypted",
    "ethnicity",
    "fingerprint",
    "gender",
    "hash",
    "hashed",
    "health",
    "iban",
    "ip",
    "key",
    "keys",
    "medical",
    "nationality",
    "otp",
    "passport",
    "passwd",
    "password",
    "pin",
    "pwd",
    "religion",
    "salary",
    "salt",
    "secret",
    "secrets",
    "ssn",
    "tin",
    "token",
    "tokens",
    "wage",
    "wages",
];

/// Ids that identify a person or a company to the outside world (tax and
/// national numbers), not a record: never kept.
const DENIED_SUFFIXES: &[&str] = &["national_id", "tax_id", "vat_id"];

/// Whole names. Checked before the suffixes and prefixes.
const NAMES: &[(&str, FieldKind)] = &[
    // Ids of linked records and owners.
    ("id", FieldKind::Id),
    ("approver", FieldKind::Id),
    ("assigned_to", FieldKind::Id),
    ("assignee", FieldKind::Id),
    ("author", FieldKind::Id),
    ("owner", FieldKind::Id),
    ("reporter", FieldKind::Id),
    ("requester", FieldKind::Id),
    ("reviewer", FieldKind::Id),
    // Statuses, stages, types, priorities and other codes.
    ("billing_cycle", FieldKind::Code),
    ("category", FieldKind::Code),
    ("channel", FieldKind::Code),
    ("direction", FieldKind::Code),
    ("forecast_category", FieldKind::Code),
    ("format", FieldKind::Code),
    ("frequency", FieldKind::Code),
    ("interval", FieldKind::Code),
    ("kind", FieldKind::Code),
    ("language", FieldKind::Code),
    ("lead_source", FieldKind::Code),
    ("level", FieldKind::Code),
    ("locale", FieldKind::Code),
    ("method", FieldKind::Code),
    ("mode", FieldKind::Code),
    ("outcome", FieldKind::Code),
    ("payment_method", FieldKind::Code),
    ("phase", FieldKind::Code),
    ("plan", FieldKind::Code),
    ("platform", FieldKind::Code),
    ("priority", FieldKind::Code),
    ("provider", FieldKind::Code),
    ("resolution", FieldKind::Code),
    ("result", FieldKind::Code),
    ("risk_level", FieldKind::Code),
    ("role", FieldKind::Code),
    ("sentiment", FieldKind::Code),
    ("severity", FieldKind::Code),
    ("source", FieldKind::Code),
    ("stage", FieldKind::Code),
    ("state", FieldKind::Code),
    ("status", FieldKind::Code),
    ("tier", FieldKind::Code),
    ("type", FieldKind::Code),
    ("unit", FieldKind::Code),
    ("visibility", FieldKind::Code),
    // Currencies.
    ("currency", FieldKind::Currency),
    ("currency_code", FieldKind::Currency),
    // Amounts in major units.
    ("amount", FieldKind::Money),
    ("balance", FieldKind::Money),
    ("balance_due", FieldKind::Money),
    ("budget", FieldKind::Money),
    ("cost", FieldKind::Money),
    ("deal_value", FieldKind::Money),
    ("discount_total", FieldKind::Money),
    ("earned_value", FieldKind::Money),
    ("estimated_value", FieldKind::Money),
    ("expected_value", FieldKind::Money),
    ("fee", FieldKind::Money),
    ("grand_total", FieldKind::Money),
    ("lifetime_value", FieldKind::Money),
    ("line_total", FieldKind::Money),
    ("minimum_order_value", FieldKind::Money),
    ("order_value", FieldKind::Money),
    ("planned_value", FieldKind::Money),
    ("price", FieldKind::Money),
    ("revenue", FieldKind::Money),
    ("salvage_value", FieldKind::Money),
    ("shipping_total", FieldKind::Money),
    ("stock_value", FieldKind::Money),
    ("subtotal", FieldKind::Money),
    ("tax_total", FieldKind::Money),
    ("total", FieldKind::Money),
    ("total_credit", FieldKind::Money),
    ("total_credits", FieldKind::Money),
    ("total_debit", FieldKind::Money),
    ("total_debits", FieldKind::Money),
    ("total_due", FieldKind::Money),
    ("total_spent", FieldKind::Money),
    ("total_value", FieldKind::Money),
    // Counts, durations, percentages, scores.
    ("count", FieldKind::Quantity),
    ("duration", FieldKind::Quantity),
    ("estimate", FieldKind::Quantity),
    ("exchange_rate", FieldKind::Quantity),
    ("hours", FieldKind::Quantity),
    ("minutes", FieldKind::Quantity),
    ("percent", FieldKind::Quantity),
    ("percentage", FieldKind::Quantity),
    ("points", FieldKind::Quantity),
    ("probability", FieldKind::Quantity),
    ("progress", FieldKind::Quantity),
    ("qty", FieldKind::Quantity),
    ("quantity", FieldKind::Quantity),
    ("rating", FieldKind::Quantity),
    ("score", FieldKind::Quantity),
    ("seats", FieldKind::Quantity),
    ("seconds", FieldKind::Quantity),
    ("size", FieldKind::Quantity),
    ("story_points", FieldKind::Quantity),
    ("tax_rate", FieldKind::Quantity),
    ("units", FieldKind::Quantity),
    ("weight", FieldKind::Quantity),
    // Dates and timestamps.
    ("date", FieldKind::Time),
    ("deadline", FieldKind::Time),
    ("due", FieldKind::Time),
    ("end", FieldKind::Time),
    ("start", FieldKind::Time),
    // Flags.
    ("active", FieldKind::Flag),
    ("approved", FieldKind::Flag),
    ("archived", FieldKind::Flag),
    ("billable", FieldKind::Flag),
    ("cancelled", FieldKind::Flag),
    ("completed", FieldKind::Flag),
    ("deleted", FieldKind::Flag),
    ("enabled", FieldKind::Flag),
    ("internal", FieldKind::Flag),
    ("lost", FieldKind::Flag),
    ("overdue", FieldKind::Flag),
    ("paid", FieldKind::Flag),
    ("pinned", FieldKind::Flag),
    ("private", FieldKind::Flag),
    ("public", FieldKind::Flag),
    ("published", FieldKind::Flag),
    ("recurring", FieldKind::Flag),
    ("resolved", FieldKind::Flag),
    ("starred", FieldKind::Flag),
    ("verified", FieldKind::Flag),
    ("won", FieldKind::Flag),
];

/// Name endings, first match wins: money before counts, so `total_amount`
/// is an amount and `click_total` a count.
const SUFFIXES: &[(&str, FieldKind)] = &[
    ("_ids", FieldKind::Ids),
    ("_id", FieldKind::Id),
    ("_by", FieldKind::Id),
    ("_currency", FieldKind::Currency),
    ("_cents", FieldKind::MinorUnits),
    ("_minor", FieldKind::MinorUnits),
    ("_amount", FieldKind::Money),
    ("_balance", FieldKind::Money),
    ("_budget", FieldKind::Money),
    ("_cost", FieldKind::Money),
    ("_fee", FieldKind::Money),
    ("_price", FieldKind::Money),
    ("_revenue", FieldKind::Money),
    ("_subtotal", FieldKind::Money),
    ("_bytes", FieldKind::Quantity),
    ("_count", FieldKind::Quantity),
    ("_days", FieldKind::Quantity),
    ("_hours", FieldKind::Quantity),
    ("_minutes", FieldKind::Quantity),
    ("_ms", FieldKind::Quantity),
    ("_percent", FieldKind::Quantity),
    ("_percentage", FieldKind::Quantity),
    ("_points", FieldKind::Quantity),
    ("_qty", FieldKind::Quantity),
    ("_quantity", FieldKind::Quantity),
    ("_score", FieldKind::Quantity),
    ("_seconds", FieldKind::Quantity),
    ("_total", FieldKind::Quantity),
    ("_weight", FieldKind::Quantity),
    ("_at", FieldKind::Time),
    ("_date", FieldKind::Time),
    ("_on", FieldKind::Time),
    ("_time", FieldKind::Time),
    ("_until", FieldKind::Time),
    ("_category", FieldKind::Code),
    ("_channel", FieldKind::Code),
    ("_direction", FieldKind::Code),
    ("_frequency", FieldKind::Code),
    ("_interval", FieldKind::Code),
    ("_kind", FieldKind::Code),
    ("_level", FieldKind::Code),
    ("_method", FieldKind::Code),
    ("_mode", FieldKind::Code),
    ("_outcome", FieldKind::Code),
    ("_phase", FieldKind::Code),
    ("_platform", FieldKind::Code),
    ("_priority", FieldKind::Code),
    ("_provider", FieldKind::Code),
    ("_result", FieldKind::Code),
    ("_role", FieldKind::Code),
    ("_severity", FieldKind::Code),
    ("_source", FieldKind::Code),
    ("_stage", FieldKind::Code),
    ("_status", FieldKind::Code),
    ("_tier", FieldKind::Code),
    ("_type", FieldKind::Code),
    ("_unit", FieldKind::Code),
    ("_visibility", FieldKind::Code),
];

/// Name beginnings, checked after the suffixes.
const PREFIXES: &[(&str, FieldKind)] = &[
    ("amount_", FieldKind::Money),
    ("has_", FieldKind::Flag),
    ("is_", FieldKind::Flag),
    ("num_", FieldKind::Quantity),
    ("total_", FieldKind::Quantity),
];

/// Entity types whose records describe a person or hold fields their users
/// define (HR, custom objects): of them only ids, timestamps and
/// statuses or stages are kept, so no absence type, pay figure or custom
/// value gets in.
const RESTRICTED_TYPES: &[&str] = &["co_*", "hr_*"];

/// The kind of the field `name` (`snake_case`) of an `entity_type` record, or
/// `None` when the field is never kept.
pub fn field_kind(entity_type: &str, name: &str) -> Option<FieldKind> {
    let words = || name.split('_');
    if name.is_empty()
        || words().any(|word| DENIED_WORDS.contains(&word))
        || DENIED_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
    {
        return None;
    }
    let kind = NAMES
        .iter()
        .find(|(exact, _)| *exact == name)
        .or_else(|| SUFFIXES.iter().find(|(suffix, _)| name.ends_with(suffix)))
        .or_else(|| PREFIXES.iter().find(|(prefix, _)| name.starts_with(prefix)))
        .map(|(_, kind)| *kind)?;
    let restricted = RESTRICTED_TYPES
        .iter()
        .any(|pattern| matches_pattern(pattern, entity_type));
    if restricted {
        let status_like = kind == FieldKind::Code
            && (["status", "stage"].contains(&name)
                || name.ends_with("_status")
                || name.ends_with("_stage"));
        let kept = matches!(kind, FieldKind::Id | FieldKind::Ids | FieldKind::Time) || status_like;
        return kept.then_some(kind);
    }
    Some(kind)
}

/// The reportable part of an event: its after-state and, for an update,
/// its changes (`{ field: { old, new } }`), each a JSON object with
/// `snake_case` keys.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reportable {
    pub data: Map<String, Value>,
    /// `None` without changes, or when no changed field is reportable.
    pub changes: Option<Map<String, Value>>,
}

/// The reportable fields of an event's `data` and `changes`. Only the top
/// level counts: a nested object is dropped whole.
pub fn reportable(entity_type: &str, data: &Value, changes: Option<&Value>) -> Reportable {
    let data_fields = snake_fields(data);
    let mut kept = Map::new();
    for (name, value) in &data_fields {
        if kept.len() >= MAX_FIELDS {
            break;
        }
        let Some(kind) = field_kind(entity_type, name) else {
            continue;
        };
        let currency = || currency_for(name, &data_fields);
        if let Some((key, value)) = keep(name, kind, value, currency) {
            kept.entry(key).or_insert(value);
        }
    }
    let changes = changes.map(snake_fields).and_then(|fields| {
        let mut out = Map::new();
        for (name, change) in &fields {
            if out.len() >= MAX_FIELDS {
                break;
            }
            let (Some(kind), Some(old), Some(new)) = (
                field_kind(entity_type, name),
                change.get("old"),
                change.get("new"),
            ) else {
                continue;
            };
            let old = keep(name, kind, old, || {
                changed_currency(name, &fields, "old").or_else(|| currency_for(name, &data_fields))
            });
            let new = keep(name, kind, new, || {
                changed_currency(name, &fields, "new").or_else(|| currency_for(name, &data_fields))
            });
            if let (Some((key, old)), Some((_, new))) = (old, new) {
                let mut pair = Map::new();
                pair.insert("old".to_owned(), old);
                pair.insert("new".to_owned(), new);
                out.entry(key).or_insert(Value::Object(pair));
            }
        }
        (!out.is_empty()).then_some(out)
    });
    Reportable {
        data: kept,
        changes,
    }
}

/// The object's fields under `snake_case` names, in order; the first of two
/// keys that read the same wins. Anything but an object has none.
fn snake_fields(value: &Value) -> Vec<(String, &Value)> {
    let Value::Object(map) = value else {
        return Vec::new();
    };
    let mut fields: Vec<(String, &Value)> = Vec::with_capacity(map.len());
    for (key, value) in map {
        let name = snake_case(key);
        if !fields.iter().any(|(seen, _)| *seen == name) {
            fields.push((name, value));
        }
    }
    fields
}

/// `ownerId` → `owner_id`, `userID` → `user_id`, `HTTPStatus` →
/// `http_status`; `-`, `.` and spaces become `_`.
pub fn snake_case(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    let mut out = String::with_capacity(key.len() + 4);
    for (i, &c) in chars.iter().enumerate() {
        if c.is_ascii_uppercase() {
            let prev = i.checked_sub(1).map(|j| chars[j]);
            let next = chars.get(i + 1).copied();
            let starts_word = prev.is_some_and(|p| p.is_ascii_lowercase() || p.is_ascii_digit())
                || (prev.is_some_and(|p| p.is_ascii_uppercase())
                    && next.is_some_and(|n| n.is_ascii_lowercase()));
            if starts_word && !out.is_empty() && !out.ends_with('_') {
                out.push('_');
            }
            out.push(c.to_ascii_lowercase());
        } else if matches!(c, '-' | '.' | ' ') {
            if !out.is_empty() && !out.ends_with('_') {
                out.push('_');
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The kept form of one value: its key in the history and its value, or
/// `None` when the value doesn't have the kind's shape.
fn keep(
    name: &str,
    kind: FieldKind,
    value: &Value,
    currency: impl FnOnce() -> Option<String>,
) -> Option<(String, Value)> {
    let key = if kind == FieldKind::Money {
        format!("{name}_minor")
    } else {
        name.to_owned()
    };
    if value.is_null() {
        return Some((key, Value::Null));
    }
    let kept = match kind {
        FieldKind::Id => id_value(value)?,
        FieldKind::Ids => {
            let items = value.as_array()?;
            if items.len() > MAX_IDS {
                return None;
            }
            Value::Array(items.iter().map(id_value).collect::<Option<Vec<_>>>()?)
        }
        FieldKind::Code => match value {
            Value::String(text) if is_code(text) => value.clone(),
            Value::Number(_) => value.clone(),
            _ => return None,
        },
        FieldKind::Currency => Value::String(currency_code(value.as_str()?)?),
        FieldKind::Money => {
            let exponent = currency().map_or(2, |code| currency_exponent(&code));
            Value::from(minor_units(value, exponent)?)
        }
        FieldKind::MinorUnits => match value {
            Value::Number(number) if number.is_i64() || number.is_u64() => value.clone(),
            Value::String(text) => Value::from(integer(text)?),
            _ => return None,
        },
        FieldKind::Quantity => match value {
            Value::Number(_) => value.clone(),
            Value::String(text) => Value::Number(number(text)?),
            _ => return None,
        },
        FieldKind::Time => match value {
            Value::String(text) if is_time(text) => value.clone(),
            Value::Number(number) if number.is_i64() || number.is_u64() => value.clone(),
            _ => return None,
        },
        FieldKind::Flag => Value::Bool(value.as_bool()?),
    };
    Some((key, kept))
}

fn id_value(value: &Value) -> Option<Value> {
    match value {
        Value::String(text) if is_id(text) => Some(value.clone()),
        Value::Number(number) if number.is_i64() || number.is_u64() => Some(value.clone()),
        _ => None,
    }
}

/// A prefixed id (`cus_lz3k9q2ab4x7`, `user_2N…`), a UUID, or an identity
/// provider's numeric id.
fn is_id(text: &str) -> bool {
    is_prefixed_id(text)
        || is_uuid(text)
        || ((16..=20).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()))
}

/// A lowercase prefix of at most 16 characters, `_`, then 4 to 80 letters,
/// digits, `_` or `-`, with a digit somewhere (so `jan_smit` is no id).
fn is_prefixed_id(text: &str) -> bool {
    let Some((prefix, rest)) = text.split_once('_') else {
        return false;
    };
    prefix.len() <= 16
        && prefix
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_lowercase())
        && prefix
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && (4..=80).contains(&rest.len())
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        && text.bytes().any(|b| b.is_ascii_digit())
}

fn is_uuid(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

/// One word of at most 64 characters: letters, digits and `_ . : / -`,
/// starting with a letter or digit.
fn is_code(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'/' | b'-'))
}

/// `2026-12-18`, `2026-12-18T09:30:00.000Z`, `2026-12-18 09:30:00+01:00`.
fn is_time(text: &str) -> bool {
    let bytes = text.as_bytes();
    (10..=35).contains(&bytes.len())
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[7] == b'-'
        && bytes[8..10].iter().all(u8::is_ascii_digit)
        && bytes[10..].iter().all(|b| {
            b.is_ascii_digit() || matches!(b, b':' | b'.' | b'T' | b'Z' | b'+' | b'-' | b' ')
        })
}

/// Three letters, in capitals (`eur` → `EUR`).
fn currency_code(text: &str) -> Option<String> {
    (text.len() == 3 && text.bytes().all(|b| b.is_ascii_alphabetic()))
        .then(|| text.to_ascii_uppercase())
}

/// The currency of the amount `name`: `<prefix>_currency` for each prefix of
/// its name, longest first, then `currency`, then `currency_code`.
fn currency_for(name: &str, fields: &[(String, &Value)]) -> Option<String> {
    let lookup = |key: &str| {
        fields
            .iter()
            .find(|(field, _)| field == key)
            .and_then(|(_, value)| value.as_str())
            .and_then(currency_code)
    };
    let mut prefix = name;
    while let Some((head, _)) = prefix.rsplit_once('_') {
        if let Some(code) = lookup(&format!("{head}_currency")) {
            return Some(code);
        }
        prefix = head;
    }
    lookup("currency").or_else(|| lookup("currency_code"))
}

/// The currency an update changed, on its `side` (`old` or `new`).
fn changed_currency(name: &str, changes: &[(String, &Value)], side: &str) -> Option<String> {
    let sided: Vec<(String, Value)> = changes
        .iter()
        .filter_map(|(field, change)| Some((field.clone(), change.get(side)?.clone())))
        .collect();
    let borrowed: Vec<(String, &Value)> = sided
        .iter()
        .map(|(field, value)| (field.clone(), value))
        .collect();
    currency_for(name, &borrowed)
}

/// The decimals of a currency's minor unit (ISO 4217): two unless listed.
fn currency_exponent(code: &str) -> u32 {
    const NONE: &[&str] = &[
        "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND",
        "VUV", "XAF", "XOF", "XPF",
    ];
    const THREE: &[&str] = &["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];
    if NONE.contains(&code) {
        0
    } else if THREE.contains(&code) {
        3
    } else {
        2
    }
}

/// An amount in major units as integer minor units, rounded half away from
/// zero. Exact for decimal strings and JSON numbers alike: the number's
/// shortest decimal form is what gets converted.
fn minor_units(value: &Value, exponent: u32) -> Option<i64> {
    match value {
        Value::Number(number) => match number.as_i64() {
            Some(whole) => whole.checked_mul(10_i64.pow(exponent)),
            None => decimal_minor_units(&number.to_string(), exponent),
        },
        Value::String(text) => decimal_minor_units(text.trim(), exponent),
        _ => None,
    }
}

fn decimal_minor_units(text: &str, exponent: u32) -> Option<i64> {
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    let all_digits = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    if (whole.is_empty() && fraction.is_empty())
        || whole.len() > 15
        || fraction.len() > 30
        || !all_digits(whole)
        || !all_digits(fraction)
    {
        return None;
    }
    let places = usize::try_from(exponent).ok()?;
    let whole: i64 = if whole.is_empty() {
        0
    } else {
        whole.parse().ok()?
    };
    let mut units = whole.checked_mul(10_i64.pow(exponent))?;
    if places > 0 {
        let kept: String = fraction.chars().take(places).collect();
        units = units.checked_add(format!("{kept:0<places$}").parse::<i64>().ok()?)?;
    }
    if fraction
        .as_bytes()
        .get(places)
        .is_some_and(|digit| *digit >= b'5')
    {
        units = units.checked_add(1)?;
    }
    Some(if negative { -units } else { units })
}

fn integer(text: &str) -> Option<i64> {
    let text = text.trim();
    if text.len() > 20 {
        return None;
    }
    text.parse().ok()
}

/// A numeric string as a JSON number: an integer when it is one.
fn number(text: &str) -> Option<Number> {
    let text = text.trim();
    let numeric = !text.is_empty()
        && text.len() <= 32
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+'));
    if !numeric {
        return None;
    }
    match text.parse::<i64>() {
        Ok(whole) => Some(Number::from(whole)),
        Err(_) => Number::from_f64(text.parse::<f64>().ok()?),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use weldsuite_catalogs::entity_events;

    use super::*;

    fn kept(entity_type: &str, data: &Value) -> Value {
        Value::Object(reportable(entity_type, data, None).data)
    }

    #[test]
    fn names_e_mail_addresses_bodies_and_free_text_never_get_in() {
        let data = json!({
            "name": "Jan Jansen",
            "firstName": "Jan",
            "lastName": "Jansen",
            "displayName": "Jan",
            "email": "jan@example.com",
            "emailAddress": "jan@example.com",
            "phone": "+31 6 12345678",
            "mobile": "0612345678",
            "address": "Damrak 1",
            "street": "Damrak",
            "city": "Amsterdam",
            "postalCode": "1012 LG",
            "country": "NL",
            "subject": "About the renewal",
            "title": "Renewal 2027",
            "body": "<p>Hi Jan</p>",
            "bodyHtml": "<p>Hi Jan</p>",
            "description": "Long text",
            "notes": "Called, no answer",
            "comment": "fine",
            "content": "text",
            "website": "https://example.com",
            "avatarUrl": "https://example.com/a.png",
            "tags": ["vip"],
            "customFields": { "status": "open" },
            "address_details": { "city": "Amsterdam" },
        });
        assert_eq!(kept("contact", &data), json!({}));
    }

    #[test]
    fn statuses_stages_types_and_priorities_are_kept_as_codes() {
        let data = json!({
            "status": "in_progress",
            "stage": "Qualified",
            "type": "inbound",
            "priority": 2,
            "leadSource": "web-form",
            "ticketType": "billing:refund",
            "stateCode": "x",
        });
        assert_eq!(
            kept("lead", &data),
            json!({
                "status": "in_progress",
                "stage": "Qualified",
                "type": "inbound",
                "priority": 2,
                "lead_source": "web-form",
                "ticket_type": "billing:refund",
            })
        );
    }

    #[test]
    fn a_code_field_with_free_text_in_it_is_dropped() {
        let data = json!({
            "status": "waiting for Jan's reply",
            "source": "jan@example.com",
            "type": "a".repeat(65),
            "category": "+31612345678",
            "priority": true,
        });
        assert_eq!(kept("ticket", &data), json!({}));
    }

    #[test]
    fn ids_of_linked_records_and_owners_are_kept() {
        let data = json!({
            "id": "opp_lz3k9q2ab4x7c1d2",
            "ownerId": "user_2NfXa8b9c0d1e2f3",
            "companyId": "cmp_lz3k9q2ab4x7c1d2",
            "createdBy": "312589456789012345",
            "assignee": "0b8e6f3c-0d3a-4c9b-9a6e-2f1d5c7b8a90",
            "stageId": 7,
            "watcherIds": ["user_2NfXa8b9c0d1e2f3", "usr_lz3k9q2ab4x7"],
        });
        assert_eq!(
            kept("opportunity", &data),
            json!({
                "id": "opp_lz3k9q2ab4x7c1d2",
                "owner_id": "user_2NfXa8b9c0d1e2f3",
                "company_id": "cmp_lz3k9q2ab4x7c1d2",
                "created_by": "312589456789012345",
                "assignee": "0b8e6f3c-0d3a-4c9b-9a6e-2f1d5c7b8a90",
                "stage_id": 7,
                "watcher_ids": ["user_2NfXa8b9c0d1e2f3", "usr_lz3k9q2ab4x7"],
            })
        );
    }

    #[test]
    fn an_id_field_holding_a_name_or_an_address_is_dropped() {
        let data = json!({
            "contactId": "jan@example.com",
            "createdBy": "Jan Jansen",
            "updatedBy": "jan_smit",
            "ownerId": "Jan_Smit2025",
            "messageId": "<abc123@mail.example.com>",
            "externalId": "12345",
            "assigneeIds": ["user_2NfXa8b9c0d1e2f3", "jan@example.com"],
            "followerIds": vec!["usr_lz3k9q2ab4x7"; MAX_IDS + 1],
        });
        assert_eq!(kept("activity", &data), json!({}));
    }

    #[test]
    fn denied_words_and_outside_numbers_never_get_in() {
        let data = json!({
            "passwordChangedAt": "2026-12-18T09:30:00Z",
            "apiKeyId": "key_lz3k9q2ab4x7",
            "tokenExpiresAt": "2026-12-18T09:30:00Z",
            "birthDate": "1980-01-01",
            "dateOfBirth": "1980-01-01",
            "ipAddress": "10.0.0.1",
            "taxId": "tax_lz3k9q2ab4x7",
            "vatId": "vat_lz3k9q2ab4x7",
            "nationalId": "nid_lz3k9q2ab4x7",
            "isEncrypted": true,
            "salaryAmount": "4000.00",
            "hourlyWage": 25,
            "genderType": "f",
            "secretStatus": "set",
        });
        assert_eq!(kept("person", &data), json!({}));
    }

    #[test]
    fn amounts_become_integer_minor_units_of_their_currency() {
        let data = json!({
            "amount": "1234.565",
            "currency": "eur",
            "taxAmount": 99.99,
            "totalAmount": -0.005,
            "unitPrice": "10",
            "baseAmount": "1234.5",
            "baseCurrency": "JPY",
            "fxAmount": "1.2345",
            "fxCurrency": "KWD",
            "platformFeeMinor": 250,
            "priceCents": "199",
            "amountDue": "12.00",
            "taxTotal": "1.5",
            "discount": 10,
            "value": "9.99",
        });
        assert_eq!(
            kept("invoice", &data),
            json!({
                "amount_minor": 123_457,
                "currency": "EUR",
                "tax_amount_minor": 9999,
                "total_amount_minor": -1,
                "unit_price_minor": 1000,
                "base_amount_minor": 1235,
                "base_currency": "JPY",
                "fx_amount_minor": 1235,
                "fx_currency": "KWD",
                "platform_fee_minor": 250,
                "price_cents": 199,
                "amount_due_minor": 1200,
                "tax_total_minor": 150,
            })
        );
    }

    #[test]
    fn an_amount_without_a_currency_has_two_decimals() {
        let data = json!({ "expectedValue": "2500.5", "budget": 12 });
        assert_eq!(
            kept("opportunity", &data),
            json!({ "expected_value_minor": 250_050, "budget_minor": 1200 })
        );
    }

    #[test]
    fn an_amount_that_is_no_number_is_dropped() {
        let data = json!({
            "amount": "€ 12,50",
            "price": "1e3",
            "cost": "12.5.1",
            "fee": [1],
            "subtotal": "9999999999999999",
            "currency": "euro",
        });
        assert_eq!(kept("bill", &data), json!({}));
    }

    #[test]
    fn quantities_timestamps_and_flags_are_kept() {
        let data = json!({
            "quantity": "3",
            "estimatedHours": "1.5",
            "probability": 40,
            "clickTotal": 12,
            "totalTasks": 9,
            "createdAt": "2026-12-18T09:30:00.000Z",
            "dueDate": "2026-12-31",
            "closedOn": "2026-12-18 09:30:00+01:00",
            "lastSyncedAt": 1_766_050_000_000_i64,
            "isArchived": false,
            "hasAttachments": true,
            "won": true,
            "startedAt": "yesterday",
            "isVip": "yes",
            "quantityText": "three",
        });
        assert_eq!(
            kept("task", &data),
            json!({
                "quantity": 3,
                "estimated_hours": 1.5,
                "probability": 40,
                "click_total": 12,
                "total_tasks": 9,
                "created_at": "2026-12-18T09:30:00.000Z",
                "due_date": "2026-12-31",
                "closed_on": "2026-12-18 09:30:00+01:00",
                "last_synced_at": 1_766_050_000_000_i64,
                "is_archived": false,
                "has_attachments": true,
                "won": true,
            })
        );
    }

    #[test]
    fn cleared_fields_are_kept_as_null() {
        let data = json!({ "ownerId": null, "name": null, "amount": null });
        assert_eq!(
            kept("deal", &data),
            json!({ "owner_id": null, "amount_minor": null })
        );
    }

    #[test]
    fn hr_and_custom_objects_keep_only_ids_timestamps_and_statuses() {
        let absence = json!({
            "id": "hrab_lz3k9q2ab4x7",
            "employeeId": "hre_lz3k9q2ab4x7",
            "type": "sick",
            "reason": "flu",
            "status": "approved",
            "approvalStage": "manager",
            "startDate": "2026-12-01",
            "hours": 16,
            "isPaid": true,
            "amount": "120.00",
        });
        assert_eq!(
            kept("hr_absence", &absence),
            json!({
                "id": "hrab_lz3k9q2ab4x7",
                "employee_id": "hre_lz3k9q2ab4x7",
                "status": "approved",
                "approval_stage": "manager",
                "start_date": "2026-12-01",
            })
        );
        let record = json!({ "id": "cor_lz3k9q2ab4x7", "diagnosisType": "x", "type": "x", "status": "open", "score": 3 });
        assert_eq!(
            kept("co_patient", &record),
            json!({ "id": "cor_lz3k9q2ab4x7", "status": "open" })
        );
    }

    #[test]
    fn changes_keep_reportable_fields_whose_both_sides_pass() {
        let data = json!({ "currency": "JPY", "amount": "500" });
        let changes = json!({
            "status": { "old": "open", "new": "won" },
            "amount": { "old": "400", "new": "500" },
            "name": { "old": "Deal", "new": "Big deal" },
            "ownerId": { "old": "user_2NfXa8b9c0d1e2f3", "new": "Jan" },
            "stage": { "new": "won" },
            "priority": "high",
            "closedAt": { "old": null, "new": "2026-12-18T09:30:00Z" },
        });
        let out = reportable("opportunity", &data, Some(&changes));
        assert_eq!(
            Value::Object(out.changes.expect("some changes are reportable")),
            json!({
                "status": { "old": "open", "new": "won" },
                "amount_minor": { "old": 400, "new": 500 },
                "closed_at": { "old": null, "new": "2026-12-18T09:30:00Z" },
            })
        );
    }

    #[test]
    fn an_amount_change_uses_the_currency_on_its_own_side() {
        let data = json!({ "currency": "EUR", "amount": "5.00" });
        let changes = json!({
            "amount": { "old": "500", "new": "5.00" },
            "currency": { "old": "JPY", "new": "EUR" },
        });
        let out = reportable("quote", &data, Some(&changes));
        assert_eq!(
            Value::Object(out.changes.expect("reportable")),
            json!({
                "amount_minor": { "old": 500, "new": 500 },
                "currency": { "old": "JPY", "new": "EUR" },
            })
        );
    }

    #[test]
    fn changes_with_nothing_reportable_are_none() {
        let changes = json!({ "name": { "old": "a", "new": "b" } });
        assert_eq!(
            reportable("company", &json!({}), Some(&changes)).changes,
            None
        );
        assert_eq!(
            reportable("company", &json!({}), Some(&json!(5))).changes,
            None
        );
        assert_eq!(reportable("company", &json!({}), None).changes, None);
    }

    #[test]
    fn data_that_is_no_object_keeps_nothing() {
        for data in [json!(null), json!([1, 2]), json!("text"), json!(3)] {
            assert_eq!(reportable("task", &data, None), Reportable::default());
        }
    }

    #[test]
    fn camel_and_snake_case_name_the_same_field_and_the_first_wins() {
        let data = json!({ "ownerId": "user_2NfXa8b9c0d1e2f3", "owner_id": "usr_lz3k9q2ab4x7" });
        assert_eq!(
            kept("task", &data),
            json!({ "owner_id": "user_2NfXa8b9c0d1e2f3" })
        );
    }

    #[test]
    fn snake_case_splits_words_and_acronyms() {
        for (key, snake) in [
            ("ownerId", "owner_id"),
            ("userID", "user_id"),
            ("HTTPStatus", "http_status"),
            ("already_snake", "already_snake"),
            ("amountUSD", "amount_usd"),
            ("line2Total", "line2_total"),
            ("kebab-case.key name", "kebab_case_key_name"),
            ("Status", "status"),
        ] {
            assert_eq!(snake_case(key), snake, "{key}");
        }
    }

    #[test]
    fn the_kept_fields_are_capped() {
        let mut data = Map::new();
        for i in 0..(MAX_FIELDS + 50) {
            data.insert(format!("count{i}_count"), json!(i));
        }
        assert_eq!(
            reportable("task", &Value::Object(data), None).data.len(),
            MAX_FIELDS
        );
    }

    #[test]
    fn every_catalog_entity_type_belongs_to_an_app() {
        let apps: Vec<&str> = weldsuite_catalogs::permissions()
            .apps
            .iter()
            .map(|app| app.code.as_str())
            .collect();
        for (entity_type, _) in entity_events::ALL {
            let app = app_of(entity_type);
            assert!(
                app == WORKSPACE_APP || apps.contains(&app),
                "{entity_type} → {app}, not a permission app"
            );
        }
    }

    #[test]
    fn an_insights_report_is_not_weldflows() {
        let insights = serde_json::json!({ "app": "weldinsights" });
        for entity_type in ["analytics_report", "analytics_chart"] {
            assert_eq!(app_of_record(entity_type, &insights), "weldinsights");
            assert_eq!(app_of_record(entity_type, &Value::Null), "weldflow");
        }
        assert_eq!(app_of_record("opportunity", &insights), "weldcrm");
    }

    #[test]
    fn entity_types_map_to_their_apps() {
        for (entity_type, app) in [
            ("opportunity", "weldcrm"),
            ("customer_status", "weldcrm"),
            ("helpdesk_ticket", "welddesk"),
            ("ticket", "welddesk"),
            ("invoice", "weldbooks"),
            ("form_1099_filing", "weldbooks"),
            ("form_response", "weldforms"),
            ("email_forward", "weldhost"),
            ("email", "weldmail"),
            ("mail_account", "weldmail"),
            ("product_supplier", "weldstash"),
            ("wms_order", "weldstash"),
            ("product", "weldcommerce"),
            ("calendar_event", "weldcalendar"),
            ("meeting", "weldmeet"),
            ("doc_version", "welddocs"),
            ("file_link", "welddrive"),
            ("project_task", "weldflow"),
            ("voip_phone_number", "weldcall"),
            ("workflow_execution", "weldconnect"),
            ("hr_leave_request", "weldhr"),
            ("co_machine", WORKSPACE_APP),
            ("workspace_export", WORKSPACE_APP),
            ("workspace_settings", WORKSPACE_APP),
            ("not_a_type", OTHER_APP),
        ] {
            assert_eq!(app_of(entity_type), app, "{entity_type}");
        }
    }

    #[test]
    fn the_patterns_are_snake_case_and_free_of_denied_words() {
        let names = NAMES.iter().map(|(name, _)| *name);
        let suffixes = SUFFIXES.iter().map(|(suffix, _)| *suffix);
        let prefixes = PREFIXES.iter().map(|(prefix, _)| *prefix);
        for pattern in names.chain(suffixes).chain(prefixes) {
            assert_eq!(snake_case(pattern), pattern, "{pattern}");
            assert!(
                !pattern.split('_').any(|word| DENIED_WORDS.contains(&word)),
                "{pattern} contains a denied word"
            );
        }
    }
}
