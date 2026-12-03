//! A workspace's own item templates (ADR PASS-012): `/api/weldpass/templates`.
//!
//! A template is a base item type and the custom fields an item made from it
//! starts with, without values. Every member reads them (`passwords:use`,
//! for the picker); workspace admins write them (`passwords:manage`, in
//! Settings → Apps → WeldPass). Creating an item copies the fields, so
//! editing or deleting a template changes no item. Nothing in a template is
//! secret: no trail rows, and WeldPass publishes no entity events.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, Set};
use serde_json::Value;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Field, Issues};
use weldsuite_kit::{NoContent, generate_id};
use weldsuite_schema::tenant::weldpass_item_templates as templates;

use crate::schemas::{TemplateField, TemplateInput, read_template};
use crate::{Caller, PassError, PassResult, answer, created, json_value, now, ok, param, row_json};

use templates::Column as T;

/// `MAX_WORKSPACE_TEMPLATES`.
const MAX_WORKSPACE_TEMPLATES: usize = 100;

type Params = Path<HashMap<String, String>>;

/// The body as `createTemplateSchema` (or, `partial`, `updateTemplateSchema`).
fn validate_template(
    headers: &HeaderMap,
    body: &Bytes,
    partial: bool,
) -> PassResult<TemplateInput> {
    let value = json_value(headers, body)?;
    let mut issues = Issues::default();
    let input = read_template(&mut issues, &value, partial);
    issues
        .finish()
        .map_err(|invalid| PassError::Response(Box::new(invalid.into_response())))?;
    input.ok_or_else(|| PassError::Internal("validated template without a value".to_owned()))
}

fn fields_json(fields: &[TemplateField]) -> Value {
    Value::Array(fields.iter().map(TemplateField::to_json).collect())
}

/// The workspace's templates, by name, case aside.
async fn workspace_templates(caller: &Caller) -> PassResult<Vec<templates::Model>> {
    let mut rows = templates::Entity::find()
        .filter(T::WorkspaceId.eq(&caller.workspace_id))
        .all(&orm(&caller.db))
        .await?;
    rows.sort_by_cached_key(|row| (row.name.to_lowercase(), row.id.clone()));
    Ok(rows)
}

fn name_taken(rows: &[templates::Model], name: &str, except: Option<&str>) -> bool {
    let wanted = name.to_lowercase();
    rows.iter()
        .any(|row| Some(row.id.as_str()) != except && row.name.to_lowercase() == wanted)
}

fn duplicate_name() -> PassError {
    PassError::Conflict("A template with this name already exists.".to_owned())
}

/// A write that broke the one-name-per-workspace index (two admins at once).
fn write_error(error: DbErr) -> PassError {
    if matches!(
        error.sql_err(),
        Some(sea_orm::SqlErr::UniqueConstraintViolation(_))
    ) {
        duplicate_name()
    } else {
        error.into()
    }
}

pub(crate) async fn list_templates(caller: Caller) -> Response {
    answer(
        async {
            let rows = workspace_templates(&caller).await?;
            Ok(ok(Value::Array(rows.iter().map(row_json).collect())))
        }
        .await,
    )
}

pub(crate) async fn create_template(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    answer(
        async {
            let input = validate_template(&headers, &body, false)?;
            let (Some(name), Some(kind), Some(fields)) = (input.name, input.kind, input.fields)
            else {
                return Err(PassError::Internal(
                    "a created template without its required fields".to_owned(),
                ));
            };
            let existing = workspace_templates(&caller).await?;
            if existing.len() >= MAX_WORKSPACE_TEMPLATES {
                return Err(PassError::BadRequest(format!(
                    "A workspace can have up to {MAX_WORKSPACE_TEMPLATES} templates."
                )));
            }
            if name_taken(&existing, &name, None) {
                return Err(duplicate_name());
            }
            let now = now();
            let row = templates::Entity::insert(templates::ActiveModel {
                id: Set(generate_id("wpl")),
                workspace_id: Set(caller.workspace_id.clone()),
                name: Set(name),
                icon: Set(input.icon.into_option()),
                type_: Set(kind),
                fields: Set(fields_json(&fields)),
                created_by: Set(Some(caller.user_id.clone())),
                updated_by: Set(Some(caller.user_id.clone())),
                created_at: Set(now),
                updated_at: Set(now),
            })
            .exec_with_returning(&orm(&caller.db))
            .await
            .map_err(write_error)?;
            Ok(created(row_json(&row)))
        }
        .await,
    )
}

pub(crate) async fn update_template(
    caller: Caller,
    Path(params): Params,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate_template(&headers, &body, true)?;
            let id = param(&params, "templateId");
            let existing = workspace_templates(&caller).await?;
            let Some(current) = existing.iter().find(|row| row.id == id) else {
                return Err(PassError::not_found("template", id));
            };
            if let Some(name) = &input.name
                && name_taken(&existing, name, Some(id))
            {
                return Err(duplicate_name());
            }
            let mut update = templates::ActiveModel {
                updated_by: Set(Some(caller.user_id.clone())),
                updated_at: Set(now()),
                ..Default::default()
            };
            if let Some(name) = input.name {
                update.name = Set(name);
            }
            match input.icon {
                Field::Absent => {}
                Field::Null => update.icon = Set(None),
                Field::Set(icon) => update.icon = Set(Some(icon)),
            }
            if let Some(kind) = input.kind {
                update.type_ = Set(kind);
            }
            if let Some(fields) = &input.fields {
                update.fields = Set(fields_json(fields));
            }
            let rows = templates::Entity::update_many()
                .set(update)
                .filter(T::Id.eq(&current.id))
                .filter(T::WorkspaceId.eq(&caller.workspace_id))
                .exec_with_returning(&orm(&caller.db))
                .await
                .map_err(write_error)?;
            let Some(row) = rows.first() else {
                return Err(PassError::not_found("template", id));
            };
            Ok(ok(row_json(row)))
        }
        .await,
    )
}

pub(crate) async fn delete_template(caller: Caller, Path(params): Params) -> Response {
    answer(
        async {
            let id = param(&params, "templateId");
            let deleted = templates::Entity::delete_many()
                .filter(T::Id.eq(id))
                .filter(T::WorkspaceId.eq(&caller.workspace_id))
                .exec(&orm(&caller.db))
                .await?;
            if deleted.rows_affected == 0 {
                return Err(PassError::not_found("template", id));
            }
            Ok(NoContent.into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::name_taken;
    use serde_json::json;
    use time::OffsetDateTime;
    use weldsuite_schema::tenant::weldpass_item_templates as templates;

    fn row(id: &str, name: &str) -> templates::Model {
        templates::Model {
            id: id.to_owned(),
            workspace_id: "ws_1".to_owned(),
            name: name.to_owned(),
            icon: None,
            type_: "note".to_owned(),
            fields: json!([]),
            created_by: None,
            updated_by: None,
            created_at: OffsetDateTime::UNIX_EPOCH,
            updated_at: OffsetDateTime::UNIX_EPOCH,
        }
    }

    #[test]
    fn a_name_is_taken_whatever_its_case_but_not_by_the_template_itself() {
        let rows = [row("wpl_a", "Router"), row("wpl_b", "VPN")];
        assert!(name_taken(&rows, "router", None));
        assert!(name_taken(&rows, "ROUTER", Some("wpl_b")));
        assert!(!name_taken(&rows, "Router", Some("wpl_a")));
        assert!(!name_taken(&rows, "Printer", None));
    }
}
