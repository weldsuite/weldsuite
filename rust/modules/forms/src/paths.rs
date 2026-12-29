//! A form's own path on its workspace's form domains
//! (`forms.acme.com/contact`): the `path` of its row in the master
//! `form_link_registry`, unique in the workspace, so the portal finds the
//! form without opening a tenant database. The form stays at
//! `/f/<publicId>` too, there and on the install's portal, where paths don't
//! exist (two workspaces may use the same one).

use std::collections::HashMap;

use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_db::{is_unique_violation, orm};
use weldsuite_schema::master::form_link_registry as links;

use crate::common::{Ctx, FormsResult, forms_error, forms_error_with, opt_text};

/// The longest path.
const MAX_PATH: usize = 64;

/// First segments the portal serves itself.
const RESERVED: &[&str] = &["f", "i", "api", "assets"];

/// Whether a path can be used: lower-case letters and digits in groups with
/// single hyphens between them.
fn is_path(path: &str) -> bool {
    path.len() <= MAX_PATH
        && path.split('-').all(|group| {
            !group.is_empty()
                && group
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

/// Sets or clears (`None`) a form's path. Only a form that has been
/// published has a link to give one.
pub(crate) async fn set_path(ctx: &Ctx, form: &Value, path: Option<String>) -> FormsResult<()> {
    let Some(public_id) = opt_text(form, "publicId") else {
        return Err(forms_error(
            409,
            "FORM_NOT_PUBLISHED",
            "Publish the form before you choose its address.",
        ));
    };
    if let Some(path) = &path {
        if !is_path(path) {
            return Err(forms_error_with(
                400,
                "VALIDATION_ERROR",
                "Use lowercase letters, numbers and single hyphens, such as contact-us.",
                json!({ "field": "path" }),
            ));
        }
        if RESERVED.contains(&path.as_str()) {
            return Err(forms_error_with(
                400,
                "PATH_RESERVED",
                "This address is reserved; choose another.",
                json!({ "field": "path" }),
            ));
        }
    }
    let updated = links::Entity::update_many()
        .set(links::ActiveModel {
            path: Set(path),
            ..Default::default()
        })
        .filter(links::Column::WorkspaceId.eq(ctx.workspace_id.as_str()))
        .filter(links::Column::PublicId.eq(public_id))
        .exec(&orm(ctx.master()?))
        .await;
    match updated {
        Ok(_) => Ok(()),
        Err(error) if is_unique_violation(&error) => Err(forms_error_with(
            409,
            "PATH_TAKEN",
            "Another form already uses this address.",
            json!({ "field": "path" }),
        )),
        Err(error) => Err(error.into()),
    }
}

/// The paths of these forms, by public id; a form without one is left out.
pub(crate) async fn paths_of(
    ctx: &Ctx,
    public_ids: Vec<String>,
) -> FormsResult<HashMap<String, String>> {
    if public_ids.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(links::Entity::find()
        .select_only()
        .columns([links::Column::PublicId, links::Column::Path])
        .filter(links::Column::WorkspaceId.eq(ctx.workspace_id.as_str()))
        .filter(links::Column::PublicId.is_in(public_ids))
        .filter(links::Column::Path.is_not_null())
        .into_tuple::<(String, String)>()
        .all(&orm(ctx.master()?))
        .await?
        .into_iter()
        .collect())
}

/// The public id of the workspace's form at `path`.
pub(crate) async fn find_by_path(
    master: &PgPool,
    workspace_id: &str,
    path: &str,
) -> FormsResult<Option<String>> {
    if !is_path(path) {
        return Ok(None);
    }
    Ok(links::Entity::find()
        .select_only()
        .column(links::Column::PublicId)
        .filter(links::Column::WorkspaceId.eq(workspace_id))
        .filter(links::Column::Path.eq(path))
        .into_tuple()
        .one(&orm(master))
        .await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        for good in ["contact", "contact-us", "2027", "a"] {
            assert!(is_path(good), "{good}");
        }
        let long = "a".repeat(MAX_PATH + 1);
        for bad in [
            "",
            "Contact",
            "-a",
            "a-",
            "a--b",
            "a/b",
            "a.b",
            "a_b",
            "é",
            long.as_str(),
        ] {
            assert!(!is_path(bad), "{bad}");
        }
    }
}
