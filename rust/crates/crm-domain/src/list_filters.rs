//! The smart-list evaluator: a list's `filter_rules` as SQL over `people`
//! (or `companies`).
//!
//! `WeldBound` uses CRM lists, static and smart, as campaign audiences, and the
//! CRM's own smart lists resolve their members through the same code.
//!
//! # The `filter_rules` shape
//!
//! The platform never wrote one before this (the column held whatever a
//! client sent), so this is the shape:
//!
//! ```json
//! { "match": "all" | "any",
//!   "rules": [ { "field": "<key>", "op": "<op>", "value": ... } ] }
//! ```
//!
//! `match` defaults to `all`. `rules` has between 1 and 50 entries. Unknown
//! keys, fields and operators are validation errors, never a silent
//! match-all. `value` is ignored by `empty` and `not_empty`.
//!
//! ## Fields of a person list (`kind = person`)
//!
//! | field | type | operators |
//! |---|---|---|
//! | `first_name`, `last_name`, `email`, `status`, `lifecycle_stage`, `owner_id`, `preferred_language` | text | `eq`, `neq`, `contains`, `not_contains`, `empty`, `not_empty`, `in`, `not_in` |
//! | `in_crm` | bool | `eq`, `neq` (value `true` or `false`) |
//! | `created_at`, `updated_at`, `last_contacted_at` | date | `before` (`lt`), `after` (`gt`), `within_days`, `empty`, `not_empty` |
//! | `tags` | JSON array of strings | `eq` and `contains` (has the tag), `neq` and `not_contains`, `in` (has any), `not_in`, `empty`, `not_empty` |
//! | `company_id` | the person's current companies | `eq`, `neq`, `in`, `not_in`, `empty`, `not_empty` |
//! | `company.name`, `company.industry`, `company.country`, `company.size` | text, over the person's current companies | as text |
//! | `custom:<field id>` | any custom field of people | every operator |
//!
//! Text matching is case-insensitive. Dates are RFC 3339 or `YYYY-MM-DD`
//! (UTC); `within_days` takes a whole number of days back from now.
//! A person has "no value" for a negative operator when none of their
//! companies (or the custom field's row) matches, so `not_in` also matches a
//! person with no company at all.
//!
//! ## Fields of a company list (`kind = company`)
//!
//! `name`, `industry`, `country`, `size`, `status`, `lifecycle_stage`,
//! `owner_id` (text), `created_at`, `updated_at` (date), `tags`, and
//! `custom:<field id>` (custom fields of companies). Evaluated against
//! `companies`; as an audience, a company list means the people currently at
//! those companies.
//!
//! Custom field values are looked up in `custom_field_values` with `EXISTS`
//! subqueries, the way the custom-object records list does it. The column
//! read follows the value: a number compares `value_number`, a bool
//! `value_bool`, a date `value_date`, a string `value_text`, `value_ref` and
//! the strings of `value_json`.
//!
//! Archived and deleted people (and companies) never match.

use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{ColumnTrait, Condition, EntityTrait, ExprTrait as _, QueryFilter};
use serde_json::{Map, Value, json};
use time::format_description::{self, well_known::Rfc3339};
use time::{Date, OffsetDateTime, PrimitiveDateTime, UtcOffset};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    companies, custom_field_values, list_members, lists, people, person_companies,
};

use crate::validation::contains_pattern;
use crate::{DomainError, DomainResult};

/// Most rules in one list.
pub const MAX_RULES: usize = 50;
/// Most values in an `in` / `not_in` rule.
pub const MAX_VALUES: usize = 200;
/// Most days back `within_days` takes (a hundred years).
pub const MAX_DAYS: i64 = 36_500;

/// What the rules are evaluated against.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subject {
    Person,
    Company,
}

/// How the rules combine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Match {
    All,
    Any,
}

/// A rule's operator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Eq,
    Neq,
    Contains,
    NotContains,
    Empty,
    NotEmpty,
    Gt,
    Lt,
    Before,
    After,
    In,
    NotIn,
    WithinDays,
}

impl Op {
    fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "eq" => Self::Eq,
            "neq" => Self::Neq,
            "contains" => Self::Contains,
            "not_contains" => Self::NotContains,
            "empty" => Self::Empty,
            "not_empty" => Self::NotEmpty,
            "gt" => Self::Gt,
            "lt" => Self::Lt,
            "before" => Self::Before,
            "after" => Self::After,
            "in" => Self::In,
            "not_in" => Self::NotIn,
            "within_days" => Self::WithinDays,
            _ => return None,
        })
    }

    fn name(self) -> &'static str {
        match self {
            Self::Eq => "eq",
            Self::Neq => "neq",
            Self::Contains => "contains",
            Self::NotContains => "not_contains",
            Self::Empty => "empty",
            Self::NotEmpty => "not_empty",
            Self::Gt => "gt",
            Self::Lt => "lt",
            Self::Before => "before",
            Self::After => "after",
            Self::In => "in",
            Self::NotIn => "not_in",
            Self::WithinDays => "within_days",
        }
    }

    /// The positive operator and whether the rule is its negation.
    fn polarity(self) -> (Self, bool) {
        match self {
            Self::Neq => (Self::Eq, true),
            Self::NotContains => (Self::Contains, true),
            Self::NotIn => (Self::In, true),
            Self::Empty => (Self::NotEmpty, true),
            other => (other, false),
        }
    }
}

/// A single value of a rule.
#[derive(Debug, Clone, PartialEq)]
pub enum Scalar {
    Text(String),
    Number(f64),
    Bool(bool),
}

/// A rule's validated value.
#[derive(Debug, Clone, PartialEq)]
pub enum Operand {
    None,
    One(Scalar),
    Many(Vec<Scalar>),
    Date(PrimitiveDateTime),
    Days(i32),
}

/// One validated rule.
#[derive(Debug, Clone, PartialEq)]
pub struct Rule {
    pub field: String,
    pub op: Op,
    pub operand: Operand,
}

/// Validated `filter_rules`.
#[derive(Debug, Clone, PartialEq)]
pub struct FilterRules {
    pub subject: Subject,
    pub mode: Match,
    pub rules: Vec<Rule>,
}

// ── Fields ──────────────────────────────────────────────────────────────────

/// What a field is, which decides its operators and values.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Text,
    Bool,
    Date,
    Tags,
    CompanyId,
    CompanyText,
    Custom,
}

/// The SQL a field reads.
enum Target {
    Text(Expr),
    Bool(Expr),
    Date(Expr),
    Tags(Expr),
    CompanyId,
    CompanyText(Expr),
    Custom(String),
}

impl Target {
    fn kind(&self) -> Kind {
        match self {
            Self::Text(_) => Kind::Text,
            Self::Bool(_) => Kind::Bool,
            Self::Date(_) => Kind::Date,
            Self::Tags(_) => Kind::Tags,
            Self::CompanyId => Kind::CompanyId,
            Self::CompanyText(_) => Kind::CompanyText,
            Self::Custom(_) => Kind::Custom,
        }
    }
}

fn company_country() -> Expr {
    Expr::cust("\"companies\".\"primary_address\" ->> 'country'")
}

/// The target of `key` in `subject`, `None` for an unknown field.
fn resolve(subject: Subject, key: &str) -> Option<Target> {
    if let Some(id) = key.strip_prefix("custom:") {
        let valid = !id.is_empty()
            && id.len() <= 64
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        return valid.then(|| Target::Custom(id.to_owned()));
    }
    match subject {
        Subject::Person => {
            use people::Column as P;
            Some(match key {
                "first_name" => Target::Text(P::FirstName.into_expr()),
                "last_name" => Target::Text(P::LastName.into_expr()),
                "email" => Target::Text(P::Email.into_expr()),
                "status" => Target::Text(P::Status.into_expr()),
                "lifecycle_stage" => Target::Text(P::LifecycleStage.into_expr()),
                "owner_id" => Target::Text(P::OwnerId.into_expr()),
                "preferred_language" => Target::Text(P::PreferredLanguage.into_expr()),
                "in_crm" => Target::Bool(P::InCrm.into_expr()),
                "created_at" => Target::Date(P::CreatedAt.into_expr()),
                "updated_at" => Target::Date(P::UpdatedAt.into_expr()),
                "last_contacted_at" => Target::Date(P::LastContactedAt.into_expr()),
                "tags" => Target::Tags(P::Tags.into_expr()),
                "company_id" => Target::CompanyId,
                "company.name" => Target::CompanyText(companies::Column::Name.into_expr()),
                "company.industry" => Target::CompanyText(companies::Column::Industry.into_expr()),
                "company.country" => Target::CompanyText(company_country()),
                "company.size" => Target::CompanyText(companies::Column::EmployeeCount.into_expr()),
                _ => return None,
            })
        }
        Subject::Company => {
            use companies::Column as C;
            Some(match key {
                "name" => Target::Text(C::Name.into_expr()),
                "industry" => Target::Text(C::Industry.into_expr()),
                "country" => Target::Text(company_country()),
                "size" => Target::Text(C::EmployeeCount.into_expr()),
                "status" => Target::Text(C::Status.into_expr()),
                "lifecycle_stage" => Target::Text(C::LifecycleStage.into_expr()),
                "owner_id" => Target::Text(C::OwnerId.into_expr()),
                "created_at" => Target::Date(C::CreatedAt.into_expr()),
                "updated_at" => Target::Date(C::UpdatedAt.into_expr()),
                "tags" => Target::Tags(C::Tags.into_expr()),
                _ => return None,
            })
        }
    }
}

/// Whether `op` applies to fields of `kind`.
fn allowed(kind: Kind, op: Op) -> bool {
    use Op::{
        After, Before, Contains, Empty, Eq, Gt, In, Lt, Neq, NotContains, NotEmpty, NotIn,
        WithinDays,
    };
    match kind {
        Kind::Text | Kind::CompanyText | Kind::Tags => matches!(
            op,
            Eq | Neq | Contains | NotContains | Empty | NotEmpty | In | NotIn
        ),
        Kind::Bool => matches!(op, Eq | Neq),
        Kind::Date => matches!(op, Before | After | Gt | Lt | WithinDays | Empty | NotEmpty),
        Kind::CompanyId => matches!(op, Eq | Neq | In | NotIn | Empty | NotEmpty),
        Kind::Custom => true,
    }
}

// ── Validation ──────────────────────────────────────────────────────────────

/// Validate a person list's `filter_rules`; every problem is listed.
pub fn validate_rules(rules: &Value) -> Result<FilterRules, Vec<String>> {
    parse(Subject::Person, rules)
}

/// Validate a company list's `filter_rules`; every problem is listed.
pub fn validate_company_rules(rules: &Value) -> Result<FilterRules, Vec<String>> {
    parse(Subject::Company, rules)
}

/// Validate the rules of a list of `kind` (`person` or `company`).
pub fn validate_for_kind(kind: &str, rules: &Value) -> Result<FilterRules, Vec<String>> {
    match kind {
        "person" => validate_rules(rules),
        "company" => validate_company_rules(rules),
        other => Err(vec![format!("unknown list kind \"{other}\"")]),
    }
}

fn parse(subject: Subject, value: &Value) -> Result<FilterRules, Vec<String>> {
    let Some(root) = value.as_object() else {
        return Err(vec![
            "filter rules must be an object with \"match\" and \"rules\"".to_owned(),
        ]);
    };
    let mut errors = Vec::new();
    for key in root
        .keys()
        .filter(|k| !matches!(k.as_str(), "match" | "rules"))
    {
        errors.push(format!("unknown key \"{key}\""));
    }
    let mode = match root.get("match") {
        None | Some(Value::Null) => Match::All,
        Some(Value::String(text)) if text == "all" => Match::All,
        Some(Value::String(text)) if text == "any" => Match::Any,
        Some(_) => {
            errors.push("\"match\" must be \"all\" or \"any\"".to_owned());
            Match::All
        }
    };
    let mut rules = Vec::new();
    match root.get("rules") {
        Some(Value::Array(items)) if items.is_empty() => {
            errors.push("\"rules\" needs at least one rule".to_owned());
        }
        Some(Value::Array(items)) if items.len() > MAX_RULES => {
            errors.push(format!("\"rules\" has more than {MAX_RULES} rules"));
        }
        Some(Value::Array(items)) => {
            for (index, item) in items.iter().enumerate() {
                match parse_rule(subject, item) {
                    Ok(rule) => rules.push(rule),
                    Err(message) => errors.push(format!("rule {}: {message}", index + 1)),
                }
            }
        }
        _ => errors.push("\"rules\" must be an array".to_owned()),
    }
    if errors.is_empty() {
        Ok(FilterRules {
            subject,
            mode,
            rules,
        })
    } else {
        Err(errors)
    }
}

fn parse_rule(subject: Subject, item: &Value) -> Result<Rule, String> {
    let Some(object) = item.as_object() else {
        return Err("must be an object".to_owned());
    };
    if let Some(key) = object
        .keys()
        .find(|k| !matches!(k.as_str(), "field" | "op" | "value"))
    {
        return Err(format!("unknown key \"{key}\""));
    }
    let field = object
        .get("field")
        .and_then(Value::as_str)
        .ok_or_else(|| "\"field\" must be a string".to_owned())?;
    let target = resolve(subject, field).ok_or_else(|| format!("unknown field \"{field}\""))?;
    let op_name = object
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| "\"op\" must be a string".to_owned())?;
    let op = Op::parse(op_name).ok_or_else(|| format!("unknown operator \"{op_name}\""))?;
    if !allowed(target.kind(), op) {
        return Err(format!(
            "operator \"{}\" is not supported for field \"{field}\"",
            op.name()
        ));
    }
    let operand = parse_operand(target.kind(), op, object.get("value"))
        .map_err(|message| format!("{message} (field \"{field}\", operator \"{}\")", op.name()))?;
    Ok(Rule {
        field: field.to_owned(),
        op,
        operand,
    })
}

fn scalar(value: &Value) -> Option<Scalar> {
    match value {
        Value::String(text) if !text.trim().is_empty() => Some(Scalar::Text(text.clone())),
        Value::Number(number) => number.as_f64().map(Scalar::Number),
        Value::Bool(flag) => Some(Scalar::Bool(*flag)),
        _ => None,
    }
}

fn parse_operand(kind: Kind, op: Op, value: Option<&Value>) -> Result<Operand, String> {
    let value = value.filter(|v| !v.is_null());
    match op {
        Op::Empty | Op::NotEmpty => Ok(Operand::None),
        Op::WithinDays => {
            let days = value
                .and_then(|v| {
                    v.as_i64().or_else(|| {
                        v.as_f64()
                            .filter(|f| f.fract() == 0.0 && f.abs() < 1e12)
                            // The check above keeps the cast exact.
                            .map(|f| {
                                #[allow(clippy::cast_possible_truncation)]
                                let days = f as i64;
                                days
                            })
                    })
                })
                .filter(|d| (0..=MAX_DAYS).contains(d))
                .ok_or_else(|| format!("value must be a whole number of days, 0 to {MAX_DAYS}"))?;
            Ok(Operand::Days(i32::try_from(days).unwrap_or(i32::MAX)))
        }
        Op::Before | Op::After | Op::Gt | Op::Lt => {
            let value = value.ok_or_else(|| "a value is required".to_owned())?;
            if let Some(text) = value.as_str() {
                return parse_date(text)
                    .map(Operand::Date)
                    .ok_or_else(|| "value must be a date (RFC 3339 or YYYY-MM-DD)".to_owned());
            }
            match (kind, op, value.as_f64()) {
                (Kind::Custom, Op::Gt | Op::Lt, Some(number)) => {
                    Ok(Operand::One(Scalar::Number(number)))
                }
                _ => Err("value must be a date (RFC 3339 or YYYY-MM-DD)".to_owned()),
            }
        }
        Op::In | Op::NotIn => {
            let items = value
                .and_then(Value::as_array)
                .filter(|a| !a.is_empty() && a.len() <= MAX_VALUES)
                .ok_or_else(|| format!("value must be a list of 1 to {MAX_VALUES} values"))?;
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(typed_scalar(kind, item)?);
            }
            Ok(Operand::Many(out))
        }
        Op::Eq | Op::Neq => {
            let value = value.ok_or_else(|| "a value is required".to_owned())?;
            Ok(Operand::One(typed_scalar(kind, value)?))
        }
        Op::Contains | Op::NotContains => match value.and_then(Value::as_str) {
            Some(text) if !text.trim().is_empty() => {
                Ok(Operand::One(Scalar::Text(text.to_owned())))
            }
            _ => Err("value must be a non-empty string".to_owned()),
        },
    }
}

/// A scalar of the type the field takes.
fn typed_scalar(kind: Kind, value: &Value) -> Result<Scalar, String> {
    let scalar =
        scalar(value).ok_or_else(|| "value must be a string, number or bool".to_owned())?;
    match (kind, &scalar) {
        (Kind::Bool, Scalar::Bool(_)) | (Kind::Custom, _) => Ok(scalar),
        (Kind::Bool, _) => Err("value must be true or false".to_owned()),
        (_, Scalar::Text(_)) => Ok(scalar),
        _ => Err("value must be a non-empty string".to_owned()),
    }
}

/// An RFC 3339 timestamp or a `YYYY-MM-DD` day (midnight), in UTC.
fn parse_date(text: &str) -> Option<PrimitiveDateTime> {
    let text = text.trim();
    if let Ok(at) = OffsetDateTime::parse(text, &Rfc3339) {
        let utc = at.to_offset(UtcOffset::UTC);
        return Some(PrimitiveDateTime::new(utc.date(), utc.time()));
    }
    let format = format_description::parse_borrowed::<2>("[year]-[month]-[day]").ok()?;
    Date::parse(text, &format).ok().map(Date::midnight)
}

// ── SQL ─────────────────────────────────────────────────────────────────────

/// A condition no row meets.
fn never() -> Condition {
    Condition::all().add(Expr::val(1).eq(0))
}

/// The rules of `rules` over `people`, to combine with the caller's own
/// conditions (for example `people.id IN (subscribed to topic X)`).
///
/// A condition over `people` that holds for live, unarchived people only.
/// Rules of a company list match the people currently at those companies.
pub fn people_condition(rules: &FilterRules) -> Condition {
    let live = Condition::all()
        .add(people::Column::DeletedAt.is_null())
        .add(people::Column::ArchivedAt.is_null());
    match rules.subject {
        Subject::Person => live.add(combine(rules, Subject::Person)),
        Subject::Company => live.add(people_at(&company_condition(rules))),
    }
}

/// The rules of a company list over `companies`: live, unarchived companies
/// that meet them. [`never`] matches for rules of a person list.
pub fn company_condition(rules: &FilterRules) -> Condition {
    if rules.subject != Subject::Company {
        return never();
    }
    Condition::all()
        .add(companies::Column::DeletedAt.is_null())
        .add(companies::Column::ArchivedAt.is_null())
        .add(companies::Column::InCrm.eq(true))
        .add(combine(rules, Subject::Company))
}

/// `people.id IN (people currently at the companies meeting `companies`)`.
fn people_at(company: &Condition) -> Condition {
    let at_company = Query::select()
        .column(person_companies::Column::PersonId)
        .from(person_companies::Entity)
        .and_where(person_companies::Column::EndedAt.is_null())
        .and_where(
            person_companies::Column::CompanyId.in_subquery(
                Query::select()
                    .column(companies::Column::Id)
                    .from(companies::Entity)
                    .cond_where(company.clone())
                    .to_owned(),
            ),
        )
        .to_owned();
    Condition::all().add(people::Column::Id.in_subquery(at_company))
}

fn combine(rules: &FilterRules, subject: Subject) -> Condition {
    let mut all = match rules.mode {
        Match::All => Condition::all(),
        Match::Any => Condition::any(),
    };
    for rule in &rules.rules {
        all = all.add(rule_condition(subject, rule));
    }
    all
}

fn rule_condition(subject: Subject, rule: &Rule) -> Condition {
    let Some(target) = resolve(subject, &rule.field) else {
        return never();
    };
    let (op, negated) = rule.op.polarity();
    let operand = &rule.operand;
    match target {
        Target::Text(expr) => {
            let positive = text_positive(&expr, op, operand);
            finish(positive, negated, Some(expr))
        }
        Target::Bool(expr) => {
            let positive = match operand {
                Operand::One(Scalar::Bool(flag)) => Condition::all().add(expr.clone().eq(*flag)),
                _ => never(),
            };
            finish(positive, negated, Some(expr))
        }
        Target::Date(expr) => {
            let positive = date_positive(&expr, op, operand);
            finish(positive, negated, Some(expr))
        }
        Target::Tags(expr) => {
            let positive = tags_positive(&expr, op, operand);
            finish(positive, negated, Some(expr))
        }
        Target::CompanyId => {
            let mut links = Query::select();
            links
                .expr(Expr::val(1))
                .from(person_companies::Entity)
                .and_where(
                    Expr::col((person_companies::Entity, person_companies::Column::PersonId))
                        .eq(Expr::col((people::Entity, people::Column::Id))),
                )
                .and_where(person_companies::Column::EndedAt.is_null());
            match (op, operand) {
                (Op::Eq, Operand::One(Scalar::Text(id))) => {
                    links.and_where(person_companies::Column::CompanyId.eq(id.as_str()));
                }
                (Op::In, Operand::Many(items)) => {
                    links.and_where(person_companies::Column::CompanyId.is_in(texts(items)));
                }
                _ => {}
            }
            finish(Condition::all().add(Expr::exists(links)), negated, None)
        }
        Target::CompanyText(expr) => {
            let at_company = Query::select()
                .column(companies::Column::Id)
                .from(companies::Entity)
                .cond_where(
                    Condition::all()
                        .add(companies::Column::DeletedAt.is_null())
                        .add(companies::Column::ArchivedAt.is_null())
                        .add(text_positive(&expr, op, operand)),
                )
                .to_owned();
            let links = Query::select()
                .expr(Expr::val(1))
                .from(person_companies::Entity)
                .and_where(
                    Expr::col((person_companies::Entity, person_companies::Column::PersonId))
                        .eq(Expr::col((people::Entity, people::Column::Id))),
                )
                .and_where(person_companies::Column::EndedAt.is_null())
                .and_where(person_companies::Column::CompanyId.in_subquery(at_company))
                .to_owned();
            finish(Condition::all().add(Expr::exists(links)), negated, None)
        }
        Target::Custom(field_id) => {
            let (entity_type, id) = match subject {
                Subject::Person => ("person", Expr::col((people::Entity, people::Column::Id))),
                Subject::Company => (
                    "company",
                    Expr::col((companies::Entity, companies::Column::Id)),
                ),
            };
            let value = Query::select()
                .expr(Expr::val(1))
                .from(custom_field_values::Entity)
                .cond_where(
                    Condition::all()
                        .add(custom_field_values::Column::EntityType.eq(entity_type))
                        .add(
                            Expr::col((
                                custom_field_values::Entity,
                                custom_field_values::Column::EntityId,
                            ))
                            .eq(id),
                        )
                        .add(custom_field_values::Column::FieldId.eq(field_id))
                        .add(custom_positive(op, operand)),
                )
                .to_owned();
            finish(Condition::all().add(Expr::exists(value)), negated, None)
        }
    }
}

/// The positive test, negated when the rule is. A null value never matches
/// the positive test, so a negated rule matches it: the guard keeps
/// `NOT (NULL)` from dropping the row.
fn finish(positive: Condition, negated: bool, guard: Option<Expr>) -> Condition {
    if !negated {
        return positive;
    }
    match guard {
        Some(subject) => Condition::all()
            .add(subject.is_not_null())
            .add(positive)
            .not(),
        None => positive.not(),
    }
}

fn texts(items: &[Scalar]) -> Vec<String> {
    items
        .iter()
        .filter_map(|item| match item {
            Scalar::Text(text) => Some(text.clone()),
            _ => None,
        })
        .collect()
}

fn lower(expr: Expr) -> Expr {
    Expr::expr(Func::lower(expr))
}

fn not_blank(expr: &Expr) -> Condition {
    Condition::all()
        .add(expr.clone().is_not_null())
        .add(Expr::expr(Func::cust("trim").arg(expr.clone())).ne(""))
}

fn text_positive(expr: &Expr, op: Op, operand: &Operand) -> Condition {
    match (op, operand) {
        (Op::Eq, Operand::One(Scalar::Text(text))) => {
            Condition::all().add(lower(expr.clone()).eq(lower(Expr::val(text.as_str()))))
        }
        (Op::Contains, Operand::One(Scalar::Text(text))) => {
            Condition::all().add(PgExpr::ilike(expr.clone(), contains_pattern(text)))
        }
        (Op::In, Operand::Many(items)) => Condition::all()
            .add(lower(expr.clone()).is_in(texts(items).iter().map(|t| t.to_lowercase()))),
        (Op::NotEmpty, _) => not_blank(expr),
        _ => never(),
    }
}

fn utc_now() -> Expr {
    Expr::cust("(now() at time zone 'utc')")
}

fn within(expr: &Expr, days: i32) -> Condition {
    Condition::all()
        .add(expr.clone().gte(Expr::cust(format!(
            "(now() at time zone 'utc') - make_interval(days => {days})"
        ))))
        .add(expr.clone().lte(utc_now()))
}

fn date_positive(expr: &Expr, op: Op, operand: &Operand) -> Condition {
    match (op, operand) {
        (Op::Before | Op::Lt, Operand::Date(at)) => Condition::all().add(expr.clone().lt(*at)),
        (Op::After | Op::Gt, Operand::Date(at)) => Condition::all().add(expr.clone().gt(*at)),
        (Op::WithinDays, Operand::Days(days)) => within(expr, *days),
        (Op::NotEmpty, _) => Condition::all().add(expr.clone().is_not_null()),
        _ => never(),
    }
}

fn json_has(expr: Expr, text: &str) -> Expr {
    PgExpr::contains(expr, Expr::val(json!([text]).to_string()).cast_as("jsonb"))
}

fn tags_positive(expr: &Expr, op: Op, operand: &Operand) -> Condition {
    match (op, operand) {
        (Op::Eq | Op::Contains, Operand::One(Scalar::Text(tag))) => {
            Condition::all().add(json_has(expr.clone(), tag))
        }
        (Op::In, Operand::Many(items)) => {
            let mut any = Condition::any();
            for tag in texts(items) {
                any = any.add(json_has(expr.clone(), &tag));
            }
            Condition::all().add(any)
        }
        (Op::NotEmpty, _) => json_present(expr),
        _ => never(),
    }
}

/// A JSON column holding something other than null or `[]`.
fn json_present(expr: &Expr) -> Condition {
    Condition::all()
        .add(expr.clone().is_not_null())
        .add(expr.clone().ne(Expr::val("[]").cast_as("jsonb")))
        .add(expr.clone().ne(Expr::val("null").cast_as("jsonb")))
}

// ── Custom fields ───────────────────────────────────────────────────────────

fn cell(column: custom_field_values::Column) -> Expr {
    column.into_expr()
}

fn custom_scalar_eq(item: &Scalar) -> Condition {
    use custom_field_values::Column as V;
    match item {
        Scalar::Number(number) => Condition::all().add(V::ValueNumber.eq(*number)),
        Scalar::Bool(flag) => Condition::all().add(V::ValueBool.eq(*flag)),
        Scalar::Text(text) => {
            let mut any = Condition::any()
                .add(lower(cell(V::ValueText)).eq(lower(Expr::val(text.as_str()))))
                .add(V::ValueRef.eq(text.as_str()))
                .add(json_has(cell(V::ValueJson), text));
            if let Some(day) = parse_date(text) {
                any = any.add(
                    cell(V::ValueDate)
                        .cast_as("date")
                        .eq(Expr::val(day).cast_as("date")),
                );
            }
            Condition::all().add(any)
        }
    }
}

fn custom_non_empty() -> Condition {
    use custom_field_values::Column as V;
    Condition::all().add(
        Condition::any()
            .add(not_blank(&cell(V::ValueText)))
            .add(V::ValueNumber.is_not_null())
            .add(V::ValueDate.is_not_null())
            .add(V::ValueBool.is_not_null())
            .add(not_blank(&cell(V::ValueRef)))
            .add(json_present(&cell(V::ValueJson))),
    )
}

fn custom_positive(op: Op, operand: &Operand) -> Condition {
    use custom_field_values::Column as V;
    match (op, operand) {
        (Op::Eq, Operand::One(item)) => custom_scalar_eq(item),
        (Op::In, Operand::Many(items)) => {
            let mut any = Condition::any();
            for item in items {
                any = any.add(custom_scalar_eq(item));
            }
            Condition::all().add(any)
        }
        (Op::Contains, Operand::One(Scalar::Text(text))) => Condition::all().add(
            Condition::any()
                .add(PgExpr::ilike(cell(V::ValueText), contains_pattern(text)))
                .add(json_has(cell(V::ValueJson), text)),
        ),
        (Op::Gt, Operand::One(Scalar::Number(number))) => {
            Condition::all().add(V::ValueNumber.gt(*number))
        }
        (Op::Lt, Operand::One(Scalar::Number(number))) => {
            Condition::all().add(V::ValueNumber.lt(*number))
        }
        (Op::Gt | Op::After, Operand::Date(at)) => Condition::all().add(V::ValueDate.gt(*at)),
        (Op::Lt | Op::Before, Operand::Date(at)) => Condition::all().add(V::ValueDate.lt(*at)),
        (Op::WithinDays, Operand::Days(days)) => within(&cell(V::ValueDate), *days),
        (Op::NotEmpty, _) => custom_non_empty(),
        _ => never(),
    }
}

// ── Lists ───────────────────────────────────────────────────────────────────

/// The people a list stands for, as a condition over `people` (live and
/// unarchived people only):
///
/// - a static person list: `people.id IN (SELECT entity_id FROM list_members
///   WHERE list_id = ?)`;
/// - a smart person list: [`people_condition`] of its rules;
/// - a company list, static or smart: the people currently at its companies
///   (the listed companies, or those its rules select).
///
/// A smart list with no rules yet matches nobody. Rules that no longer
/// validate (or a list that doesn't exist) are a [`DomainError::BadRequest`],
/// so a campaign never sends to "everyone" because of bad rules.
pub async fn list_person_condition(db: &PgPool, list_id: &str) -> DomainResult<Condition> {
    let list = lists::Entity::find_by_id(list_id.to_owned())
        .filter(lists::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or_else(|| DomainError::BadRequest("List not found".to_owned()))?;
    let smart = list.type_ == "smart";
    let live = Condition::all()
        .add(people::Column::DeletedAt.is_null())
        .add(people::Column::ArchivedAt.is_null());
    let members = Query::select()
        .column(list_members::Column::EntityId)
        .from(list_members::Entity)
        .and_where(list_members::Column::ListId.eq(list_id))
        .to_owned();
    if smart {
        let Some(raw) = list.filter_rules.as_ref().filter(|v| !v.is_null()) else {
            return Ok(never());
        };
        let rules = validate_for_kind(&list.kind, raw)
            .map_err(|errors| DomainError::BadRequest(errors.join("; ")))?;
        return Ok(people_condition(&rules));
    }
    match list.kind.as_str() {
        "person" => Ok(live.add(people::Column::Id.in_subquery(members))),
        "company" => {
            let at_company = Query::select()
                .column(person_companies::Column::PersonId)
                .from(person_companies::Entity)
                .and_where(person_companies::Column::EndedAt.is_null())
                .and_where(person_companies::Column::CompanyId.in_subquery(members))
                .to_owned();
            Ok(live.add(people::Column::Id.in_subquery(at_company)))
        }
        other => Err(DomainError::BadRequest(format!(
            "Unknown list kind \"{other}\""
        ))),
    }
}

/// The error body a route answers for rules that failed validation.
#[must_use]
pub fn error_details(errors: &[String]) -> Map<String, Value> {
    let mut details = Map::new();
    details.insert("errors".to_owned(), json!(errors));
    details
}

#[cfg(test)]
mod tests {
    use sea_orm::sea_query::PostgresQueryBuilder;

    use super::*;

    fn people_sql(rules: &Value) -> String {
        let rules = validate_rules(rules).expect("valid rules");
        Query::select()
            .column(people::Column::Id)
            .from(people::Entity)
            .cond_where(people_condition(&rules))
            .to_string(PostgresQueryBuilder)
    }

    fn invalid(rules: &Value) -> bool {
        validate_rules(rules).is_err()
    }

    fn errors(rules: &Value) -> Vec<String> {
        validate_rules(rules).expect_err("invalid rules")
    }

    #[test]
    fn accepts_the_documented_shape_and_excludes_archived() {
        let sql = people_sql(&json!({
            "match": "all",
            "rules": [
                { "field": "email", "op": "contains", "value": "@acme.com" },
                { "field": "tags", "op": "in", "value": ["vip", "press"] },
                { "field": "created_at", "op": "after", "value": "2026-01-01" },
            ]
        }));
        assert!(sql.as_str().contains("\"deleted_at\" IS NULL"), "{sql}");
        assert!(sql.as_str().contains("\"archived_at\" IS NULL"), "{sql}");
        assert!(sql.as_str().contains("ILIKE"), "{sql}");
        assert!(sql.as_str().contains("@>"), "{sql}");
        assert!(sql.as_str().contains("2026-01-01"), "{sql}");
    }

    #[test]
    fn any_joins_with_or_and_all_with_and() {
        let rules = |mode: &str| {
            people_sql(&json!({
                "match": mode,
                "rules": [
                    { "field": "status", "op": "eq", "value": "active" },
                    { "field": "last_name", "op": "eq", "value": "Smith" },
                ]
            }))
        };
        assert!(rules("any").as_str().contains(" OR "), "{}", rules("any"));
        assert!(!rules("all").as_str().contains(" OR "), "{}", rules("all"));
    }

    #[test]
    fn match_defaults_to_all() {
        let parsed = validate_rules(&json!({
            "rules": [{ "field": "in_crm", "op": "eq", "value": true }]
        }))
        .expect("valid");
        assert_eq!(parsed.mode, Match::All);
    }

    #[test]
    fn unknown_field_and_operator_are_errors() {
        let found = errors(&json!({
            "rules": [
                { "field": "shoe_size", "op": "eq", "value": "42" },
                { "field": "email", "op": "starts_with", "value": "a" },
            ]
        }));
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found[0].as_str().contains("unknown field"));
        assert!(found[1].as_str().contains("unknown operator"));
    }

    #[test]
    fn operator_must_fit_the_field() {
        let found = errors(&json!({
            "rules": [
                { "field": "email", "op": "before", "value": "2026-01-01" },
                { "field": "created_at", "op": "contains", "value": "x" },
                { "field": "in_crm", "op": "in", "value": [true] },
            ]
        }));
        assert_eq!(found.len(), 3, "{found:?}");
        assert!(found.iter().all(|e| e.as_str().contains("not supported")));
    }

    #[test]
    fn values_are_checked() {
        let found = errors(&json!({
            "rules": [
                { "field": "email", "op": "eq" },
                { "field": "created_at", "op": "after", "value": "yesterday" },
                { "field": "created_at", "op": "within_days", "value": -3 },
                { "field": "tags", "op": "in", "value": [] },
                { "field": "in_crm", "op": "eq", "value": "yes" },
            ]
        }));
        assert_eq!(found.len(), 5, "{found:?}");
    }

    #[test]
    fn empty_rules_unknown_keys_and_bad_match_are_errors() {
        assert!(invalid(&json!({ "rules": [] })));
        assert!(invalid(&json!({})));
        assert!(invalid(&json!([])));
        assert!(invalid(&json!({
            "match": "some",
            "extra": 1,
            "rules": [{ "field": "email", "op": "empty" }]
        })));
        assert!(invalid(&json!({
            "rules": [{ "field": "email", "op": "empty", "val": 1 }]
        })));
    }

    #[test]
    fn empty_ignores_the_value() {
        let sql = people_sql(&json!({
            "rules": [{ "field": "email", "op": "empty" }]
        }));
        assert!(sql.as_str().contains("NOT"), "{sql}");
        assert!(sql.as_str().contains("IS NOT NULL"), "{sql}");
    }

    #[test]
    fn negative_operators_keep_null_rows() {
        let sql = people_sql(&json!({
            "rules": [{ "field": "status", "op": "neq", "value": "inactive" }]
        }));
        assert!(
            sql.as_str()
                .contains("NOT (\"people\".\"status\" IS NOT NULL AND"),
            "{sql}"
        );
    }

    #[test]
    fn dates_bind_as_timestamps_and_within_days_is_relative() {
        let sql = people_sql(&json!({
            "rules": [
                { "field": "created_at", "op": "before", "value": "2026-03-04T10:30:00Z" },
                { "field": "last_contacted_at", "op": "within_days", "value": 30 },
            ]
        }));
        assert!(sql.as_str().contains("2026-03-04 10:30:00"), "{sql}");
        assert!(sql.as_str().contains("make_interval(days => 30)"), "{sql}");
    }

    #[test]
    fn company_fields_go_through_the_current_company() {
        let sql = people_sql(&json!({
            "rules": [
                { "field": "company.industry", "op": "eq", "value": "Software" },
                { "field": "company.country", "op": "not_in", "value": ["NL", "BE"] },
                { "field": "company_id", "op": "in", "value": ["comp_1"] },
            ]
        }));
        assert!(sql.as_str().contains("\"person_companies\""), "{sql}");
        assert!(sql.as_str().contains("\"ended_at\" IS NULL"), "{sql}");
        assert!(sql.as_str().contains("\"companies\""), "{sql}");
        assert!(sql.as_str().contains("->> 'country'"), "{sql}");
        assert!(sql.as_str().contains("comp_1"), "{sql}");
    }

    #[test]
    fn custom_fields_use_exists_over_custom_field_values() {
        let sql = people_sql(&json!({
            "rules": [
                { "field": "custom:cf_abc", "op": "eq", "value": "Gold" },
                { "field": "custom:cf_num", "op": "gt", "value": 10 },
                { "field": "custom:cf_day", "op": "after", "value": "2026-02-01" },
                { "field": "custom:cf_abc", "op": "not_empty" },
            ]
        }));
        assert!(
            sql.as_str()
                .contains("EXISTS(SELECT 1 FROM \"custom_field_values\""),
            "{sql}"
        );
        assert!(sql.as_str().contains("\"entity_type\" = 'person'"), "{sql}");
        assert!(sql.as_str().contains("\"field_id\" = 'cf_abc'"), "{sql}");
        assert!(sql.as_str().contains("\"value_number\" > 10"), "{sql}");
        assert!(sql.as_str().contains("\"value_date\" > "), "{sql}");
    }

    #[test]
    fn custom_field_ids_are_checked() {
        assert!(invalid(&json!({
            "rules": [{ "field": "custom:", "op": "empty" }]
        })));
        assert!(invalid(&json!({
            "rules": [{ "field": "custom:a'b", "op": "empty" }]
        })));
    }

    #[test]
    fn values_are_escaped() {
        let sql = people_sql(&json!({
            "rules": [{ "field": "email", "op": "contains", "value": "100%_o'neil" }]
        }));
        assert!(sql.as_str().contains(r"\\_o\'neil%"), "{sql}");
    }

    #[test]
    fn company_rules_match_people_at_those_companies() {
        let rules = validate_company_rules(&json!({
            "rules": [{ "field": "industry", "op": "eq", "value": "Software" }]
        }))
        .expect("valid");
        let sql = Query::select()
            .column(people::Column::Id)
            .from(people::Entity)
            .cond_where(people_condition(&rules))
            .to_string(PostgresQueryBuilder);
        assert!(sql.as_str().contains("\"person_companies\""), "{sql}");
        assert!(sql.as_str().contains("\"industry\""), "{sql}");
        let company_sql = Query::select()
            .column(companies::Column::Id)
            .from(companies::Entity)
            .cond_where(company_condition(&rules))
            .to_string(PostgresQueryBuilder);
        assert!(
            company_sql.as_str().contains("\"archived_at\" IS NULL"),
            "{company_sql}"
        );
        // Person fields are not company fields.
        assert!(
            validate_company_rules(&json!({
                "rules": [{ "field": "email", "op": "empty" }]
            }))
            .is_err()
        );
    }

    #[test]
    fn company_condition_of_person_rules_matches_nothing() {
        let rules = validate_rules(&json!({
            "rules": [{ "field": "email", "op": "empty" }]
        }))
        .expect("valid");
        let sql = Query::select()
            .column(companies::Column::Id)
            .from(companies::Entity)
            .cond_where(company_condition(&rules))
            .to_string(PostgresQueryBuilder);
        assert!(sql.as_str().contains("1 = 0"), "{sql}");
    }
}
