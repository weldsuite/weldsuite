//! Where WeldCRM's workspace settings are stored:
//! `workspace_settings.custom_settings.crm.<section>` (next to `sso` and
//! `social`), one section per area ([`crate::auto_add`], [`crate::signals`]).
//! Read and written by `/api/crm-settings`.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::workspace_settings;

use crate::DomainResult;

/// The key under `custom_settings` that holds the CRM's settings.
const SETTINGS_KEY: &str = "crm";

/// A settings row's id and `custom_settings`: all the CRM reads, so it
/// never depends on the row's other columns.
type SettingsRow = (String, Option<Value>);

/// The workspace's settings rows, oldest first.
async fn settings_rows(db: &PgPool) -> DomainResult<Vec<SettingsRow>> {
    Ok(workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Id)
        .column(workspace_settings::Column::CustomSettings)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .order_by_asc(workspace_settings::Column::CreatedAt)
        .order_by_asc(workspace_settings::Column::Id)
        .into_tuple()
        .all(&orm(db))
        .await?)
}

fn crm_settings(row: &SettingsRow) -> Option<&Value> {
    row.1
        .as_ref()
        .and_then(|custom| custom.get(SETTINGS_KEY))
        .filter(|crm| crm.is_object())
}

/// The row that holds the CRM's settings: the oldest with a `crm` object,
/// else the oldest.
fn settings_row(rows: &[SettingsRow]) -> Option<&SettingsRow> {
    rows.iter()
        .find(|row| crm_settings(row).is_some())
        .or_else(|| rows.first())
}

/// A section as stored; `None` when it was never saved.
pub(crate) async fn load_section(db: &PgPool, section: &str) -> DomainResult<Option<Value>> {
    let rows = settings_rows(db).await?;
    Ok(settings_row(&rows)
        .and_then(crm_settings)
        .and_then(|crm| crm.get(section))
        .cloned())
}

/// Stores a section, leaving everything else in the row as it is, and
/// returns the settings row's id. Without a row, one is created with id
/// `new_row_id`.
pub(crate) async fn save_section(
    db: &PgPool,
    section: &str,
    value: Value,
    new_row_id: &str,
) -> DomainResult<String> {
    let rows = settings_rows(db).await?;
    let now = OffsetDateTime::now_utc();
    let Some((id, stored)) = settings_row(&rows) else {
        let active = workspace_settings::ActiveModel {
            id: sea_orm::ActiveValue::Set(new_row_id.to_owned()),
            custom_settings: sea_orm::ActiveValue::Set(Some(
                json!({ SETTINGS_KEY: { section: value } }),
            )),
            created_at: sea_orm::ActiveValue::Set(now),
            updated_at: sea_orm::ActiveValue::Set(now),
            ..Default::default()
        };
        workspace_settings::Entity::insert(active)
            .exec_without_returning(&orm(db))
            .await?;
        return Ok(new_row_id.to_owned());
    };
    let mut custom = match stored.clone() {
        Some(Value::Object(custom)) => custom,
        _ => Map::new(),
    };
    let mut crm = match custom.remove(SETTINGS_KEY) {
        Some(Value::Object(crm)) => crm,
        _ => Map::new(),
    };
    crm.insert(section.to_owned(), value);
    custom.insert(SETTINGS_KEY.to_owned(), Value::Object(crm));
    workspace_settings::Entity::update_many()
        .col_expr(
            workspace_settings::Column::CustomSettings,
            Expr::value(Value::Object(custom)),
        )
        .col_expr(workspace_settings::Column::UpdatedAt, Expr::value(now))
        .filter(workspace_settings::Column::Id.eq(id))
        .exec(&orm(db))
        .await?;
    Ok(id.clone())
}
