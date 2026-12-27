//! The custom fields of employees: the ones the HR team makes in WeldHR's
//! settings (`/custom-fields`), who may see and edit each of them, their
//! files, and an employee's own values in My HR.
//!
//! A field is a `custom_field_definitions` row (`entity_type = 'employee'`)
//! and its values are `custom_field_values` rows, mirrored in
//! `hr_employees.custom_fields`, as for every other entity. What WeldHR adds
//! lives in the definition's `config`:
//!
//! - `access`: what each audience may do ([`Level`]). HR (`employees:sensitive`
//!   or `employees:manage`) always sees and edits every field. A field without
//!   `access`, made before WeldHR had it, is open to everyone with access to
//!   the employee records, as it was;
//! - `archived`: the field and its values are kept but shown nowhere.
//!
//! No route may answer an employee's `customFields` past [`present`]: it is
//! what leaves out the fields the caller may not see.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use http::HeaderMap;
use sea_orm::sea_query::extension::postgres::PgExpr as _;
use sea_orm::sea_query::{Expr, Query};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    CUSTOM_FIELD_CREATED, CUSTOM_FIELD_DELETED, CUSTOM_FIELD_UPDATED, HR_EMPLOYEE_UPDATED,
};
use weldsuite_catalogs::permission_keys::{
    EMPLOYEES_MANAGE, EMPLOYEES_READ, EMPLOYEES_SENSITIVE, EMPLOYEES_UPDATE,
};
use weldsuite_core_domain::custom_field_query::custom_field_filter;
use weldsuite_core_domain::custom_field_values::{self as values, Column as ValueKind};
use weldsuite_core_domain::js::{Js, whole_numbers};
use weldsuite_db::{OrmConn, PgPool, atomically_with, orm, utc_now};
use weldsuite_kit::validation::{Field, Issues, Presence};
use weldsuite_kit::{Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::PutOptions;
use weldsuite_schema::tenant::{
    custom_field_definitions as definitions, custom_field_values, hr_employees, workspace_members,
};

use crate::declarations::{
    UploadedFile, hex_random, receipt_bucket, safe_file_name, uploaded_file,
};
use crate::employees::{employee_for_user, require_employee};
use crate::fields::{Fields, change, short_text, text_max};
use crate::shared::member_names;
use crate::{Caller, HrError, HrResult, HrState, hr_json, text};

/// `custom_field_definitions.entity_type` for employees.
pub(crate) const ENTITY: &str = "employee";

/// The types the HR team can pick from.
const FIELD_TYPES: [&str; 14] = [
    "text",
    "textarea",
    "number",
    "date",
    "single_select",
    "multi_select",
    "boolean",
    "file",
    "user_ref",
    "email",
    "phone",
    "url",
    "currency",
    "rating",
];
const LEVELS: [&str; 3] = ["none", "view", "edit"];
const FILE_TYPES: [&str; 6] = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
const FILE_MAX_BYTES: usize = 10 * 1024 * 1024;
/// The multipart envelope around the largest file.
const FILE_BODY_LIMIT: usize = FILE_MAX_BYTES + 64 * 1024;
const MAX_FILTERS: usize = 10;

/// The routes, relative to `/api/weldhr`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<HrState>
where
    Q: PermissionQueries + 'static,
{
    let manage = || gate.require([EMPLOYEES_MANAGE]);
    Router::new()
        .route(
            "/custom-fields",
            get(list).route_layer(gate.require([EMPLOYEES_READ, EMPLOYEES_MANAGE])),
        )
        .route("/custom-fields", post(create).route_layer(manage()))
        .route("/custom-fields/reorder", put(reorder).route_layer(manage()))
        .route("/custom-fields/{id}", patch(update).route_layer(manage()))
        .route("/custom-fields/{id}", delete(remove).route_layer(manage()))
        .route(
            "/custom-fields/{id}/usage",
            get(usage).route_layer(manage()),
        )
}

/// The file routes of one employee, for the router that guards
/// `/employees/{id}` by legal entity.
pub(crate) fn employee_file_routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<HrState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/employees/{id}/custom-fields/{field_id}/file",
            get(download_file).route_layer(gate.require([EMPLOYEES_READ])),
        )
        .route(
            "/employees/{id}/custom-fields/{field_id}/file",
            post(upload_file)
                .layer(DefaultBodyLimit::max(FILE_BODY_LIMIT))
                .route_layer(gate.require([EMPLOYEES_UPDATE])),
        )
}

/// My HR's part, relative to `/api/weldhr/me`.
pub(crate) fn me_routes() -> Router<HrState> {
    Router::new()
        .route("/custom-fields", get(my_fields).patch(update_my_fields))
        .route(
            "/custom-fields/{field_id}/file",
            get(download_my_file)
                .post(upload_my_file)
                .layer(DefaultBodyLimit::max(FILE_BODY_LIMIT)),
        )
}

// ---------------------------------------------------------------------------
// Fields and who may use them
// ---------------------------------------------------------------------------

/// What someone may do with a field of one employee.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Level {
    None,
    View,
    Edit,
}

impl Level {
    fn name(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::View => "view",
            Self::Edit => "edit",
        }
    }

    /// Anything unreadable is no access.
    fn read(value: &Value) -> Self {
        match value.as_str() {
            Some("view") => Self::View,
            Some("edit") => Self::Edit,
            _ => Self::None,
        }
    }
}

/// A field's levels: the employee's own manager, the employee themselves in
/// My HR, and everyone else who can open the employee records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Access {
    manager: Level,
    employee: Level,
    others: Level,
}

impl Access {
    const HR_ONLY: Self = Self {
        manager: Level::None,
        employee: Level::None,
        others: Level::None,
    };
    /// A field without `access`: how employee fields worked before it.
    const OPEN: Self = Self {
        manager: Level::Edit,
        employee: Level::None,
        others: Level::Edit,
    };

    fn of(config: Option<&Value>) -> Self {
        match config.and_then(|config| config.get("access")) {
            None => Self::OPEN,
            Some(access) => Self {
                manager: Level::read(&access["manager"]),
                employee: Level::read(&access["employee"]),
                others: Level::read(&access["others"]),
            },
        }
    }

    fn json(self) -> Value {
        json!({
            "manager": self.manager.name(),
            "employee": self.employee.name(),
            "others": self.others.name(),
        })
    }
}

/// An employee field.
#[derive(Debug, Clone)]
pub(crate) struct HrField {
    row: definitions::Model,
    access: Access,
    archived: bool,
}

impl HrField {
    fn of(row: definitions::Model) -> Self {
        let config = row.config.as_ref();
        Self {
            access: Access::of(config),
            archived: config.is_some_and(|config| config["archived"] == true),
            row,
        }
    }

    /// The settings of the type (`min`, `currency`, …), without WeldHR's own.
    fn type_config(&self) -> Map<String, Value> {
        let mut config = match &self.row.config {
            Some(Value::Object(config)) => config.clone(),
            _ => Map::new(),
        };
        config.remove("access");
        config.remove("archived");
        config
    }

    fn json(&self) -> Value {
        json!({
            "id": self.row.id,
            "name": self.row.name,
            "slug": self.row.slug,
            "description": self.row.description,
            "fieldType": self.row.field_type,
            "options": self.row.options,
            "config": self.type_config(),
            "required": self.row.required.unwrap_or(false),
            "group": self.row.group,
            "sortOrder": self.row.sort_order.unwrap_or(0),
            "archived": self.archived,
            "access": self.access.json(),
        })
    }

    fn definition(&self) -> values::Definition {
        values::Definition {
            id: self.row.id.clone(),
            slug: self.row.slug.clone(),
            field_type: self.row.field_type.clone(),
            options: self.row.options.clone(),
            required: self.row.required.unwrap_or(false),
        }
    }
}

/// The live fields in the HR team's order, archived ones included.
pub(crate) async fn fields(db: &PgPool) -> Result<Vec<HrField>, HrError> {
    Ok(definitions::Entity::find()
        .filter(definitions::Column::EntityType.eq(ENTITY))
        .filter(definitions::Column::DeletedAt.is_null())
        .order_by_asc(definitions::Column::SortOrder)
        .order_by_asc(definitions::Column::CreatedAt)
        .order_by_asc(definitions::Column::Id)
        .all(&orm(db))
        .await?
        .into_iter()
        .map(HrField::of)
        .collect())
}

/// Who is looking at employees' fields.
#[derive(Debug, Clone, Default)]
pub(crate) struct Viewer {
    /// Sees and edits every field.
    hr: bool,
    /// Reads the employee records, so `others` applies.
    records: bool,
    /// Their own employee record.
    employee_id: Option<String>,
}

impl Viewer {
    /// The caller of an employee-record route.
    pub(crate) async fn of(caller: &Caller) -> Result<Self, HrError> {
        let hr = caller.can(EMPLOYEES_SENSITIVE) || caller.can(EMPLOYEES_MANAGE);
        let employee_id = if hr {
            None
        } else {
            employee_for_user(&caller.db, &caller.user_id)
                .await?
                .map(|row| text(&row, "id").to_owned())
        };
        Ok(Self {
            hr,
            records: true,
            employee_id,
        })
    }

    /// An employee in My HR: only what is shared with them, whatever else
    /// their role may do.
    fn myself(employee_id: &str) -> Self {
        Self {
            hr: false,
            records: false,
            employee_id: Some(employee_id.to_owned()),
        }
    }

    /// What they may do with `field` of the employee `id` under `manager`.
    fn level(&self, field: &HrField, id: Option<&str>, manager: Option<&str>) -> Level {
        if field.archived {
            return Level::None;
        }
        if self.hr {
            return Level::Edit;
        }
        let mut level = Level::None;
        if self.records {
            level = level.max(field.access.others);
        }
        if let Some(me) = self.employee_id.as_deref() {
            if self.records && manager == Some(me) {
                level = level.max(field.access.manager);
            }
            if id == Some(me) {
                level = level.max(field.access.employee);
            }
        }
        level
    }

    /// [`Viewer::level`] for an `hr_employees` row.
    fn level_on(&self, field: &HrField, row: &Value) -> Level {
        self.level(field, row["id"].as_str(), row["managerId"].as_str())
    }

    /// Whether there may be an employee whose `field` they can see.
    fn ever_sees(&self, field: &HrField) -> bool {
        if field.archived {
            return false;
        }
        self.hr
            || (self.records && field.access.others >= Level::View)
            || (self.employee_id.is_some()
                && (field.access.employee >= Level::View
                    || (self.records && field.access.manager >= Level::View)))
    }

    /// The employees whose `field` they can see, so that a filter never tells
    /// something about a value that is hidden from them.
    fn sees_condition(&self, field: &HrField) -> Condition {
        if self.hr || (self.records && field.access.others >= Level::View) {
            return Condition::all();
        }
        // An empty `any()` would be no condition at all.
        let mut any = Condition::any().add(Expr::val(false));
        if let Some(me) = &self.employee_id {
            if self.records && field.access.manager >= Level::View {
                any = any.add(hr_employees::Column::ManagerId.eq(me));
            }
            if field.access.employee >= Level::View {
                any = any.add(hr_employees::Column::Id.eq(me));
            }
        }
        any
    }
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/// A value as the API answers it: a file without its storage key.
fn public_value(field: &HrField, value: &Value) -> Value {
    if field.row.field_type != "file" {
        return value.clone();
    }
    match value["key"].as_str() {
        Some(_) => json!({
            "name": value["name"],
            "contentType": value["contentType"],
            "size": value["size"],
        }),
        None => Value::Null,
    }
}

fn is_empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(text) => text.trim().is_empty(),
        Value::Array(items) => items.is_empty(),
        _ => false,
    }
}

/// Rows with every stored value of `fields` in `customFields`, unfiltered.
async fn hydrate(db: &PgPool, fields: &[HrField], rows: Vec<Value>) -> Result<Vec<Value>, HrError> {
    let definitions: Vec<values::Definition> = fields.iter().map(HrField::definition).collect();
    Ok(values::hydrate(db, ENTITY, rows, Some(&definitions)).await?)
}

/// `hr_employees` rows as the caller may see them: `customFields` holds the
/// values of the fields open to them on that employee, and nothing else.
/// `customFieldPeople` names the members in person fields, for a reader
/// without the team directory.
pub(crate) async fn present(
    db: &PgPool,
    viewer: &Viewer,
    fields: &[HrField],
    rows: Vec<Value>,
) -> Result<Vec<Value>, HrError> {
    let mut rows: Vec<(Value, Map<String, Value>)> = hydrate(db, fields, rows)
        .await?
        .into_iter()
        .map(|row| {
            let mut shown = Map::new();
            for field in fields {
                if viewer.level_on(field, &row) == Level::None {
                    continue;
                }
                let value = public_value(field, &row["customFields"][&field.row.slug]);
                if !value.is_null() {
                    shown.insert(field.row.slug.clone(), value);
                }
            }
            (row, shown)
        })
        .collect();
    let person_slugs: Vec<&str> = fields
        .iter()
        .filter(|field| field.row.field_type == "user_ref")
        .map(|field| field.row.slug.as_str())
        .collect();
    let people = |shown: &Map<String, Value>| -> Vec<String> {
        person_slugs
            .iter()
            .filter_map(|slug| shown.get(*slug)?.as_str().map(str::to_owned))
            .collect()
    };
    let ids: Vec<String> = rows.iter().flat_map(|(_, shown)| people(shown)).collect();
    let names = member_names(
        db,
        &ids.iter().map(|id| Some(id.as_str())).collect::<Vec<_>>(),
    )
    .await?;
    for (row, shown) in &mut rows {
        let named: Map<String, Value> = people(shown)
            .into_iter()
            .filter_map(|id| Some((id.clone(), json!(names.get(&id)?))))
            .collect();
        if let Some(map) = row.as_object_mut() {
            map.insert(
                "customFields".to_owned(),
                Value::Object(std::mem::take(shown)),
            );
            map.insert("customFieldPeople".to_owned(), Value::Object(named));
        }
    }
    Ok(rows.into_iter().map(|(row, _)| row).collect())
}

/// `{ [slug]: 'view' | 'edit' }`: what the caller may do on this employee.
pub(crate) fn levels(viewer: &Viewer, fields: &[HrField], row: &Value) -> Value {
    Value::Object(
        fields
            .iter()
            .filter_map(|field| match viewer.level_on(field, row) {
                Level::None => None,
                level => Some((field.row.slug.clone(), json!(level.name()))),
            })
            .collect(),
    )
}

/// The checked values of a write.
#[derive(Debug, Default)]
pub(crate) struct Prepared {
    /// `hr_employees.custom_fields` after the write.
    pub(crate) blob: Value,
    patch: Vec<(String, Js)>,
    definitions: Vec<values::Definition>,
    /// Storage keys of the files the write removes.
    dropped_files: Vec<String>,
}

impl Prepared {
    pub(crate) fn is_empty(&self) -> bool {
        self.patch.is_empty()
    }
}

/// Check the `customFields` a body sends before anything is written. Only the
/// slugs sent change: a caller can't clear what they don't see by leaving it
/// out, and a value sent back as it was is no change. `existing` is the
/// employee's row; for a new employee, the row it will be.
pub(crate) async fn prepare(
    db: &PgPool,
    viewer: &Viewer,
    existing: Value,
    sent: Option<&Value>,
) -> Result<Option<Prepared>, HrError> {
    let Some(Value::Object(sent)) = sent else {
        return Ok(None);
    };
    let fields = fields(db).await?;
    let row = hydrate(db, &fields, vec![existing])
        .await?
        .pop()
        .unwrap_or(Value::Null);
    let by_slug: HashMap<&str, &HrField> = fields
        .iter()
        .map(|field| (field.row.slug.as_str(), field))
        .collect();
    let mut blob = match &row["customFields"] {
        Value::Object(blob) => blob.clone(),
        _ => Map::new(),
    };
    let mut prepared = Prepared::default();
    for (slug, raw) in sent {
        let field = by_slug
            .get(slug.as_str())
            .filter(|field| viewer.level_on(field, &row) >= Level::View);
        let Some(field) = field else {
            return Err(HrError::validation(format!(
                "There is no employee field \"{slug}\""
            )));
        };
        let stored = blob.get(slug).cloned().unwrap_or(Value::Null);
        let current = public_value(field, &stored);
        if *raw == current || (is_empty(raw) && is_empty(&current)) {
            continue;
        }
        if viewer.level_on(field, &row) < Level::Edit {
            return Err(HrError::forbidden(&format!(
                "You do not have permission to change \"{}\"",
                field.row.name
            )));
        }
        let definition = field.definition();
        if is_empty(raw) {
            if definition.required {
                return Err(HrError::validation(format!("'{slug}' is required")));
            }
            prepared.dropped_files.extend(file_key(&stored));
            blob.remove(slug);
            prepared.patch.push((slug.clone(), Js::Null));
        } else {
            if field.row.field_type == "file" {
                return Err(HrError::validation(format!(
                    "Upload a file for \"{}\"",
                    field.row.name
                )));
            }
            let value =
                values::coerce(&definition, &Js::from_jsonb(raw)).map_err(HrError::validation)?;
            if field.row.field_type == "user_ref" {
                assert_member(db, value.as_str().unwrap_or_default()).await?;
            }
            prepared.patch.push((slug.clone(), Js::from_jsonb(&value)));
            blob.insert(slug.clone(), value);
        }
        prepared.definitions.push(definition);
    }
    prepared.blob = Value::Object(blob);
    Ok(Some(prepared))
}

fn file_key(stored: &Value) -> Option<String> {
    stored["key"].as_str().map(str::to_owned)
}

/// A person field holds a member of the workspace.
async fn assert_member(db: &PgPool, user_id: &str) -> Result<(), HrError> {
    let known = workspace_members::Entity::find()
        .filter(workspace_members::Column::UserId.eq(user_id))
        .filter(workspace_members::Column::DeletedAt.is_null())
        .count(&orm(db))
        .await?;
    if known == 0 {
        return Err(HrError::not_found("Workspace member", user_id));
    }
    Ok(())
}

/// Write the values [`prepare`] checked, after the employee's row.
pub(crate) async fn store(
    caller: &Caller,
    state: &HrState,
    employee_id: &str,
    prepared: Prepared,
) -> Result<(), HrError> {
    set_values(
        &caller.db,
        employee_id,
        &prepared.patch,
        &prepared.definitions,
    )
    .await?;
    delete_files(caller, state, &prepared.dropped_files).await;
    Ok(())
}

async fn set_values(
    db: &PgPool,
    employee_id: &str,
    patch: &[(String, Js)],
    definitions: &[values::Definition],
) -> Result<(), HrError> {
    values::set_values(db, ENTITY, employee_id, patch, definitions, true, false)
        .await
        .map_err(|error| match error {
            values::ValuesError::Invalid(message) => HrError::validation(message),
            values::ValuesError::Database(error) => HrError::from(error),
        })
}

/// The row is what counts: a file that can't be removed is logged.
async fn delete_files(caller: &Caller, state: &HrState, keys: &[String]) {
    if keys.is_empty() {
        return;
    }
    let Some(storage) = caller.storage(state) else {
        tracing::error!("hr: no storage to delete custom field files from");
        return;
    };
    let prefix = file_prefix(caller);
    for key in keys.iter().filter(|key| key.starts_with(&prefix)) {
        if let Err(error) = storage.delete_boxed(key).await {
            tracing::error!(%error, "hr: deleting a custom field file failed");
        }
    }
}

// ---------------------------------------------------------------------------
// List filters
// ---------------------------------------------------------------------------

/// The `customFilter=<slug>:<value>` parameters of the employee list, every
/// one of which must match. A field the caller can't see is refused as one
/// that doesn't exist.
pub(crate) fn filters(
    viewer: &Viewer,
    fields: &[HrField],
    sent: Option<&Value>,
) -> Result<Condition, HrError> {
    let sent: Vec<&str> = match sent {
        None => Vec::new(),
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).collect(),
        Some(one) => one.as_str().into_iter().collect(),
    };
    if sent.len() > MAX_FILTERS {
        return Err(HrError::bad_request("Too many custom field filters"));
    }
    let mut all = Condition::all();
    for filter in sent {
        let (slug, raw) = filter.split_once(':').unwrap_or((filter, ""));
        let field = fields
            .iter()
            .find(|field| field.row.slug == slug && viewer.ever_sees(field))
            .ok_or_else(|| HrError::validation(format!("There is no employee field \"{slug}\"")))?;
        all = all
            .add(viewer.sees_condition(field))
            .add(matches(field, raw));
    }
    Ok(all)
}

/// The employees whose `field` is `raw`.
fn matches(field: &HrField, raw: &str) -> Condition {
    use custom_field_values::Column as V;
    use sea_orm::ExprTrait as _;
    let holding = |value: Condition| {
        Query::select()
            .column(V::EntityId)
            .from(custom_field_values::Entity)
            .cond_where(
                Condition::all()
                    .add(V::EntityType.eq(ENTITY))
                    .add(V::FieldId.eq(&field.row.id))
                    .add(value),
            )
            .to_owned()
    };
    let nobody = Condition::all().add(Expr::val(false));
    let Some(filter) = custom_field_filter(&field.definition(), raw) else {
        return nobody;
    };
    let value = match ValueKind::of(&field.row.field_type) {
        ValueKind::Bool if filter.flag == Some(false) => {
            // A box nobody ticked has no value: it is a "no" too.
            return Condition::all().add(
                hr_employees::Column::Id
                    .not_in_subquery(holding(Condition::all().add(V::ValueBool.eq(true)))),
            );
        }
        ValueKind::Bool => V::ValueBool.eq(true),
        ValueKind::Number => match filter.number {
            Some(number) => V::ValueNumber.eq(number),
            None => return nobody,
        },
        ValueKind::Date => match filter.date.as_deref().and_then(|date| date.get(..10)) {
            Some(day) => V::ValueDate
                .into_expr()
                .cast_as("date")
                .eq(Expr::val(day).cast_as("date")),
            None => return nobody,
        },
        ValueKind::Json => V::ValueJson
            .into_expr()
            .contains(Expr::val(json!([raw]).to_string()).cast_as("jsonb")),
        ValueKind::Ref => V::ValueRef.eq(raw),
        // An option is picked whole: "L" is not "XL".
        ValueKind::Text if field.row.field_type == "single_select" => V::ValueText.eq(raw),
        ValueKind::Text => V::ValueText
            .into_expr()
            .ilike(format!("%{}%", crate::employees::escape_like_term(raw))),
    };
    Condition::all().add(hr_employees::Column::Id.in_subquery(holding(Condition::all().add(value))))
}

// ---------------------------------------------------------------------------
// Settings routes
// ---------------------------------------------------------------------------

async fn list(caller: Caller) -> HrResult {
    let viewer = Viewer::of(&caller).await?;
    // The archived ones only matter where they can be restored.
    let manages = caller.can(EMPLOYEES_MANAGE);
    let shown: Vec<Value> = fields(&caller.db)
        .await?
        .iter()
        .filter(|field| viewer.ever_sees(field) || (manages && field.archived))
        .map(HrField::json)
        .collect();
    Ok(Data(shown).into_response())
}

/// What a create or update sends.
struct FieldBody {
    name: Field<String>,
    slug: Field<String>,
    field_type: Field<String>,
    description: Field<String>,
    group: Field<String>,
    required: Field<bool>,
    options: Field<Vec<Value>>,
    config: Field<Map<String, Value>>,
    access: Field<Access>,
    archived: Field<bool>,
}

fn field_body(issues: &mut Issues, fields: &Fields, create: bool) -> FieldBody {
    let needed = if create {
        Presence::Required
    } else {
        Presence::Optional
    };
    let level = |issues: &mut Issues, access: &Fields, key: &str| {
        issues
            .choice(access, key, Presence::Required, &LEVELS)
            .into_option()
            .map_or(Level::None, |level| Level::read(&json!(level)))
    };
    FieldBody {
        name: short_text(issues, fields, "name", needed, 100, true),
        slug: if create {
            issues.pattern(
                fields,
                "slug",
                Presence::Required,
                Some(1),
                Some(100),
                |slug| {
                    !slug.is_empty()
                        && slug
                            .bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
                },
                "Slug must be lowercase alphanumeric with underscores",
            )
        } else {
            Field::Absent
        },
        field_type: if create {
            issues.choice(fields, "fieldType", Presence::Required, &FIELD_TYPES)
        } else {
            Field::Absent
        },
        description: text_max(issues, fields, "description", Presence::Nullish, 500),
        group: short_text(issues, fields, "group", Presence::Nullish, 100, false),
        required: issues.boolean(fields, "required", Presence::Optional),
        options: issues.list(
            fields,
            "options",
            Presence::Optional,
            None,
            Some(200),
            |issues, item| {
                let option = issues.object(item)?;
                let label = short_text(issues, option, "label", Presence::Required, 200, true);
                let value = short_text(issues, option, "value", Presence::Required, 200, true);
                let color = issues.text(option, "color", Presence::Nullish, None, Some(20));
                let mut out = Map::new();
                out.insert("label".to_owned(), json!(label.into_option()?));
                out.insert("value".to_owned(), json!(value.into_option()?));
                if let Field::Set(color) = color {
                    out.insert("color".to_owned(), json!(color));
                }
                Some(Value::Object(out))
            },
        ),
        config: issues.nested(fields, "config", Presence::Optional, |issues, config| {
            let mut out = Map::new();
            for key in ["min", "max", "step", "maxRating"] {
                if let Field::Set(number) =
                    crate::fields::number(issues, config, key, Presence::Nullish, None, None)
                {
                    out.insert(key.to_owned(), json!(number));
                }
            }
            if let Field::Set(currency) =
                short_text(issues, config, "currency", Presence::Nullish, 3, false)
            {
                out.insert("currency".to_owned(), json!(currency));
            }
            out
        }),
        access: issues.nested(fields, "access", Presence::Optional, |issues, access| {
            Access {
                manager: level(issues, access, "manager"),
                employee: level(issues, access, "employee"),
                others: level(issues, access, "others"),
            }
        }),
        archived: issues.boolean(fields, "archived", Presence::Optional),
    }
}

/// A dropdown needs options, each with its own value.
fn assert_options(field_type: &str, options: Option<&[Value]>) -> Result<(), HrError> {
    if !matches!(field_type, "single_select" | "multi_select") {
        return Ok(());
    }
    let options = options.unwrap_or_default();
    if options.is_empty() {
        return Err(HrError::validation("A dropdown needs at least one option"));
    }
    let mut seen = HashSet::new();
    for option in options {
        if !seen.insert(text(option, "value")) {
            return Err(HrError::validation(format!(
                "Two options have the value \"{}\"",
                text(option, "value")
            )));
        }
    }
    Ok(())
}

/// The stored `config`: the type's settings and WeldHR's own.
fn stored_config(mut config: Map<String, Value>, access: Access, archived: bool) -> Value {
    config.insert("access".to_owned(), access.json());
    if archived {
        config.insert("archived".to_owned(), json!(true));
    }
    whole_numbers(&Value::Object(config))
}

async fn require_field(db: &PgPool, id: &str) -> Result<HrField, HrError> {
    definitions::Entity::find_by_id(id.to_owned())
        .filter(definitions::Column::EntityType.eq(ENTITY))
        .filter(definitions::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(HrField::of)
        .ok_or_else(|| HrError::not_found("Custom field", id))
}

async fn create(
    State(state): State<HrState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> HrResult {
    let body = hr_json(&headers, &body, |issues, fields| {
        field_body(issues, fields, true)
    })?;
    let db = &caller.db;
    let slug = body.slug.into_option().unwrap_or_default();
    let field_type = body.field_type.into_option().unwrap_or_default();
    let options = body.options.into_option();
    assert_options(&field_type, options.as_deref())?;
    let same_slug = definitions::Entity::find()
        .filter(definitions::Column::EntityType.eq(ENTITY))
        .filter(definitions::Column::Slug.eq(&slug))
        .all(&orm(db))
        .await?;
    if same_slug.iter().any(|row| row.deleted_at.is_none()) {
        return Err(HrError::conflict(format!(
            "There already is an employee field \"{slug}\""
        )));
    }
    // One deleted under Settings → Custom fields is still there, with its
    // values: a new field starts empty.
    for gone in same_slug {
        erase(&caller, &state, &HrField::of(gone)).await?;
    }
    let last: Option<Option<i32>> = definitions::Entity::find()
        .select_only()
        .column_as(definitions::Column::SortOrder.max(), "last")
        .filter(definitions::Column::EntityType.eq(ENTITY))
        .filter(definitions::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let now = utc_now();
    let field_id = generate_id("cfld");
    let row = definitions::Model {
        id: field_id.clone(),
        created_at: now,
        updated_at: now,
        deleted_at: None,
        entity_type: ENTITY.to_owned(),
        name: body.name.into_option().unwrap_or_default(),
        slug,
        description: blank_is_none(body.description.into_option()),
        options: match field_type.as_str() {
            "single_select" | "multi_select" => options.map(Value::Array),
            _ => None,
        },
        field_type,
        config: Some(stored_config(
            body.config.into_option().unwrap_or_default(),
            body.access.into_option().unwrap_or(Access::HR_ONLY),
            false,
        )),
        required: Some(body.required.into_option().unwrap_or(false)),
        sort_order: Some(last.flatten().map_or(0, |last| last.saturating_add(1))),
        group: blank_is_none(body.group.into_option()),
        ticket_type_id: None,
    };
    definitions::Entity::insert(definitions::ActiveModel {
        id: Set(row.id.clone()),
        created_at: Set(row.created_at),
        updated_at: Set(row.updated_at),
        deleted_at: Set(None),
        entity_type: Set(row.entity_type.clone()),
        name: Set(row.name.clone()),
        slug: Set(row.slug.clone()),
        description: Set(row.description.clone()),
        field_type: Set(row.field_type.clone()),
        options: Set(row.options.clone()),
        config: Set(row.config.clone()),
        required: Set(row.required),
        sort_order: Set(row.sort_order),
        group: Set(row.group.clone()),
        ticket_type_id: Set(None),
    })
    .exec_without_returning(&orm(db))
    .await?;
    let field = HrField::of(row);
    audit(&caller, "custom_field.created", &field).await?;
    emit(&caller, &state, CUSTOM_FIELD_CREATED, &field);
    Ok(Created(field.json()).into_response())
}

fn blank_is_none(text: Option<String>) -> Option<String> {
    text.filter(|text| !text.trim().is_empty())
}

async fn audit(caller: &Caller, action: &str, field: &HrField) -> Result<(), HrError> {
    caller
        .audit(
            action,
            None,
            json!({ "fieldId": field.row.id, "name": field.row.name, "access": field.access.json() }),
        )
        .await
}

fn emit(
    caller: &Caller,
    state: &HrState,
    event: weldsuite_catalogs::entity_events::EventName,
    field: &HrField,
) {
    caller.emit(
        state,
        event,
        &field.row.id,
        &[
            ("entityType", Some(json!(ENTITY))),
            ("name", Some(json!(field.row.name))),
            ("slug", Some(json!(field.row.slug))),
            ("fieldType", Some(json!(field.row.field_type))),
        ],
    );
}

async fn update(
    State(state): State<HrState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> HrResult {
    let body = hr_json(&headers, &body, |issues, fields| {
        field_body(issues, fields, false)
    })?;
    let db = &caller.db;
    let field = require_field(db, &id).await?;
    let mut row = field.row.clone();
    if let Field::Set(options) = &body.options {
        assert_options(&row.field_type, Some(options))?;
        if matches!(row.field_type.as_str(), "single_select" | "multi_select") {
            row.options = Some(Value::Array(options.clone()));
        }
    }
    if let Field::Set(name) = body.name {
        row.name = name;
    }
    if let (true, description) = change(&body.description) {
        row.description = blank_is_none(description);
    }
    if let (true, group) = change(&body.group) {
        row.group = blank_is_none(group);
    }
    if let Field::Set(required) = body.required {
        row.required = Some(required);
    }
    row.config = Some(stored_config(
        body.config
            .into_option()
            .unwrap_or_else(|| field.type_config()),
        body.access.into_option().unwrap_or(field.access),
        body.archived.into_option().unwrap_or(field.archived),
    ));
    row.updated_at = utc_now();
    definitions::Entity::update_many()
        .col_expr(definitions::Column::Name, Expr::value(row.name.clone()))
        .col_expr(
            definitions::Column::Description,
            Expr::value(row.description.clone()),
        )
        .col_expr(definitions::Column::Group, Expr::value(row.group.clone()))
        .col_expr(definitions::Column::Required, Expr::value(row.required))
        .col_expr(
            definitions::Column::Options,
            Expr::value(row.options.clone()),
        )
        .col_expr(definitions::Column::Config, Expr::value(row.config.clone()))
        .col_expr(definitions::Column::UpdatedAt, Expr::value(row.updated_at))
        .filter(definitions::Column::Id.eq(&id))
        .exec(&orm(db))
        .await?;
    let field = HrField::of(row);
    audit(&caller, "custom_field.updated", &field).await?;
    emit(&caller, &state, CUSTOM_FIELD_UPDATED, &field);
    Ok(Data(field.json()).into_response())
}

/// `{ ids }`: every field's id, in its new order.
async fn reorder(
    State(state): State<HrState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> HrResult {
    let ids = hr_json(&headers, &body, |issues, fields| {
        issues
            .list(
                fields,
                "ids",
                Presence::Required,
                Some(1),
                Some(500),
                |issues, item| {
                    issues.item_text(
                        item,
                        weldsuite_kit::validation::Text::length(Some(1), Some(30)),
                    )
                },
            )
            .into_option()
            .unwrap_or_default()
    })?;
    let mut known: HashMap<String, HrField> = fields(&caller.db)
        .await?
        .into_iter()
        .map(|field| (field.row.id.clone(), field))
        .collect();
    let now = utc_now();
    let mut moved = Vec::new();
    for (position, id) in ids.iter().enumerate() {
        let field = known
            .remove(id)
            .ok_or_else(|| HrError::not_found("Custom field", id))?;
        let position = i32::try_from(position).unwrap_or(i32::MAX);
        if field.row.sort_order != Some(position) {
            moved.push((field, position));
        }
    }
    let writes: Vec<(String, i32)> = moved
        .iter()
        .map(|(field, position)| (field.row.id.clone(), *position))
        .collect();
    atomically_with(&caller.db, |tx| {
        Box::pin(async move {
            let tx = OrmConn::new(tx);
            for (id, position) in writes {
                definitions::Entity::update_many()
                    .col_expr(definitions::Column::SortOrder, Expr::value(position))
                    .col_expr(definitions::Column::UpdatedAt, Expr::value(now))
                    .filter(definitions::Column::Id.eq(id))
                    .exec(&tx)
                    .await?;
            }
            Ok::<_, HrError>(())
        })
    })
    .await?;
    for (field, _) in &moved {
        emit(&caller, &state, CUSTOM_FIELD_UPDATED, field);
    }
    Ok(NoContent.into_response())
}

/// `{ employees }`: how many employees have something in the field.
async fn usage(caller: Caller, Path(id): Path<String>) -> HrResult {
    let field = require_field(&caller.db, &id).await?;
    let employees = custom_field_values::Entity::find()
        .filter(custom_field_values::Column::EntityType.eq(ENTITY))
        .filter(custom_field_values::Column::FieldId.eq(&field.row.id))
        .filter(
            custom_field_values::Column::EntityId.in_subquery(
                Query::select()
                    .column(hr_employees::Column::Id)
                    .from(hr_employees::Entity)
                    .and_where(hr_employees::Column::DeletedAt.is_null())
                    .to_owned(),
            ),
        )
        .count(&orm(&caller.db))
        .await?;
    Ok(Data(json!({ "employees": employees })).into_response())
}

async fn remove(State(state): State<HrState>, caller: Caller, Path(id): Path<String>) -> HrResult {
    let field = require_field(&caller.db, &id).await?;
    erase(&caller, &state, &field).await?;
    audit(&caller, "custom_field.deleted", &field).await?;
    emit(&caller, &state, CUSTOM_FIELD_DELETED, &field);
    Ok(NoContent.into_response())
}

/// Remove a field with everything employees have in it. Employee data someone
/// chose to delete is gone, not hidden, and the slug is free again.
async fn erase(caller: &Caller, state: &HrState, field: &HrField) -> Result<(), HrError> {
    let files: Vec<String> = if field.row.field_type == "file" {
        let stored: Vec<Option<Value>> = custom_field_values::Entity::find()
            .select_only()
            .column(custom_field_values::Column::ValueJson)
            .filter(custom_field_values::Column::EntityType.eq(ENTITY))
            .filter(custom_field_values::Column::FieldId.eq(&field.row.id))
            .into_tuple()
            .all(&orm(&caller.db))
            .await?;
        stored.iter().flatten().filter_map(file_key).collect()
    } else {
        Vec::new()
    };
    let (id, slug) = (field.row.id.clone(), field.row.slug.clone());
    atomically_with(&caller.db, |tx| {
        Box::pin(async move {
            let tx = OrmConn::new(tx);
            custom_field_values::Entity::delete_many()
                .filter(custom_field_values::Column::EntityType.eq(ENTITY))
                .filter(custom_field_values::Column::FieldId.eq(&id))
                .exec(&tx)
                .await?;
            hr_employees::Entity::update_many()
                .col_expr(
                    hr_employees::Column::CustomFields,
                    Expr::cust_with_values("custom_fields - $1::text", [slug.clone()]),
                )
                .filter(Expr::cust_with_values(
                    "jsonb_exists(custom_fields, $1::text)",
                    [slug],
                ))
                .exec(&tx)
                .await?;
            definitions::Entity::delete_many()
                .filter(definitions::Column::Id.eq(&id))
                .exec(&tx)
                .await?;
            Ok::<_, HrError>(())
        })
    })
    .await?;
    delete_files(caller, state, &files).await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

fn file_prefix(caller: &Caller) -> String {
    format!("workspaces/{}/hr/custom-fields/", caller.clerk_org_id)
}

/// The file field `field_id` of an employee the viewer has `level` on, and
/// the employee's row with every value in it.
async fn file_field(
    db: &PgPool,
    viewer: &Viewer,
    employee_id: &str,
    field_id: &str,
    level: Level,
) -> Result<(HrField, Value), HrError> {
    let fields = fields(db).await?;
    let row = require_employee(db, employee_id).await?;
    let row = hydrate(db, &fields, vec![row])
        .await?
        .pop()
        .unwrap_or(Value::Null);
    let field = fields
        .into_iter()
        .find(|field| field.row.id == field_id && field.row.field_type == "file")
        .filter(|field| viewer.level_on(field, &row) >= Level::View)
        .ok_or_else(|| HrError::not_found("Custom field", field_id))?;
    if viewer.level_on(&field, &row) < level {
        return Err(HrError::forbidden(&format!(
            "You do not have permission to change \"{}\"",
            field.row.name
        )));
    }
    Ok((field, row))
}

async fn save_file(
    caller: &Caller,
    state: &HrState,
    viewer: &Viewer,
    employee_id: &str,
    field_id: &str,
    file: UploadedFile,
) -> HrResult {
    let db = &caller.db;
    let (field, row) = file_field(db, viewer, employee_id, field_id, Level::Edit).await?;
    if !FILE_TYPES.contains(&file.content_type.as_str()) {
        return Err(HrError::validation(
            "The file must be an image (JPEG, PNG or WebP), a PDF, or a Word or Excel document",
        ));
    }
    if file.bytes.is_empty() {
        return Err(HrError::validation("The file is empty"));
    }
    if file.bytes.len() > FILE_MAX_BYTES {
        return Err(HrError::validation("A file can be at most 10 MB"));
    }
    let storage = receipt_bucket(caller, state)?;
    let name = safe_file_name(&file.name);
    let key = format!(
        "{}{employee_id}/{field_id}/{}/{name}",
        file_prefix(caller),
        hex_random()
    );
    let value = json!({
        "key": key,
        "name": name,
        "contentType": file.content_type,
        "size": file.bytes.len(),
    });
    storage
        .put_boxed(
            &key,
            file.bytes,
            &PutOptions::content_type(file.content_type.clone()),
        )
        .await
        .map_err(|error| HrError::internal(error.to_string()))?;
    let slug = field.row.slug.clone();
    let old = file_key(&row["customFields"][&slug]);
    let mut blob = row["customFields"].as_object().cloned().unwrap_or_default();
    blob.insert(slug.clone(), value.clone());
    let public = public_value(&field, &value);
    write(
        caller,
        state,
        employee_id,
        Prepared {
            blob: Value::Object(blob),
            patch: vec![(slug, Js::from_jsonb(&value))],
            definitions: vec![field.definition()],
            dropped_files: old.into_iter().collect(),
        },
    )
    .await?;
    Ok(Data(public).into_response())
}

/// Write only custom fields of an employee.
async fn write(
    caller: &Caller,
    state: &HrState,
    employee_id: &str,
    prepared: Prepared,
) -> Result<(), HrError> {
    hr_employees::Entity::update_many()
        .col_expr(
            hr_employees::Column::CustomFields,
            Expr::value(prepared.blob.clone()),
        )
        .col_expr(hr_employees::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(hr_employees::Column::Id.eq(employee_id))
        .exec(&orm(&caller.db))
        .await?;
    store(caller, state, employee_id, prepared).await?;
    caller.emit(state, HR_EMPLOYEE_UPDATED, employee_id, &[]);
    Ok(())
}

async fn send_file(
    caller: &Caller,
    state: &HrState,
    viewer: &Viewer,
    employee_id: &str,
    field_id: &str,
) -> HrResult {
    let (field, row) = file_field(&caller.db, viewer, employee_id, field_id, Level::View).await?;
    let stored = &row["customFields"][&field.row.slug];
    let missing = || HrError::not_found("File", field_id);
    let key = file_key(stored)
        .filter(|key| key.starts_with(&file_prefix(caller)))
        .ok_or_else(missing)?;
    let object = receipt_bucket(caller, state)?
        .get_boxed(&key)
        .await
        .map_err(|error| HrError::internal(error.to_string()))?
        .ok_or_else(missing)?;
    Response::builder()
        .status(200)
        .header("content-type", text(stored, "contentType"))
        .header(
            "content-disposition",
            format!("attachment; filename=\"{}\"", text(stored, "name")),
        )
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(object.bytes))
        .map_err(|error| HrError::internal(error.to_string()))
}

async fn file_of(request: Request) -> Result<UploadedFile, HrError> {
    uploaded_file(request, "Send the file as a multipart \"file\" field").await
}

async fn upload_file(
    State(state): State<HrState>,
    caller: Caller,
    Path((id, field_id)): Path<(String, String)>,
    request: Request,
) -> HrResult {
    let viewer = Viewer::of(&caller).await?;
    let file = file_of(request).await?;
    save_file(&caller, &state, &viewer, &id, &field_id, file).await
}

async fn download_file(
    State(state): State<HrState>,
    caller: Caller,
    Path((id, field_id)): Path<(String, String)>,
) -> HrResult {
    let viewer = Viewer::of(&caller).await?;
    send_file(&caller, &state, &viewer, &id, &field_id).await
}

// ---------------------------------------------------------------------------
// My HR
// ---------------------------------------------------------------------------

/// `{ fields, values, people }`: the fields shared with the employee, each with
/// `canEdit`, and what is in them.
async fn my_answer(db: &PgPool, employee_id: &str) -> HrResult {
    let viewer = Viewer::myself(employee_id);
    let fields = fields(db).await?;
    let row = require_employee(db, employee_id).await?;
    let shared: Vec<Value> = fields
        .iter()
        .filter_map(|field| {
            let level = viewer.level_on(field, &row);
            if level == Level::None {
                return None;
            }
            let mut out = field.json();
            if let Some(map) = out.as_object_mut() {
                // Who else sees it is HR's business.
                map.remove("access");
                map.remove("archived");
                map.insert("canEdit".to_owned(), json!(level == Level::Edit));
            }
            Some(out)
        })
        .collect();
    let row = present(db, &viewer, &fields, vec![row])
        .await?
        .pop()
        .unwrap_or(Value::Null);
    Ok(Data(json!({
        "fields": shared,
        "values": row["customFields"],
        "people": row["customFieldPeople"],
    }))
    .into_response())
}

async fn my_fields(State(state): State<HrState>, caller: Caller) -> HrResult {
    let employee_id = crate::me::self_employee_id(&state, &caller).await?;
    my_answer(&caller.db, &employee_id).await
}

async fn update_my_fields(
    State(state): State<HrState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> HrResult {
    let employee_id = crate::me::self_employee_id(&state, &caller).await?;
    let sent = hr_json(&headers, &body, |issues, fields| {
        issues
            .nested(fields, "customFields", Presence::Required, |_, map| {
                Value::Object(map.clone())
            })
            .into_option()
    })?;
    let row = require_employee(&caller.db, &employee_id).await?;
    let viewer = Viewer::myself(&employee_id);
    if let Some(prepared) = prepare(&caller.db, &viewer, row, sent.as_ref()).await?
        && !prepared.is_empty()
    {
        write(&caller, &state, &employee_id, prepared).await?;
    }
    my_answer(&caller.db, &employee_id).await
}

async fn upload_my_file(
    State(state): State<HrState>,
    caller: Caller,
    Path(field_id): Path<String>,
    request: Request,
) -> HrResult {
    let employee_id = crate::me::self_employee_id(&state, &caller).await?;
    let file = file_of(request).await?;
    let viewer = Viewer::myself(&employee_id);
    save_file(&caller, &state, &viewer, &employee_id, &field_id, file).await
}

async fn download_my_file(
    State(state): State<HrState>,
    caller: Caller,
    Path(field_id): Path<String>,
) -> HrResult {
    let employee_id = crate::me::self_employee_id(&state, &caller).await?;
    let viewer = Viewer::myself(&employee_id);
    send_file(&caller, &state, &viewer, &employee_id, &field_id).await
}
