//! Feature flag values on the Kubernetes editions: master
//! `feature_flag_overrides`, which the server reads every 30 seconds
//! (`FEATURE_FLAGS=master-db`), as the admin console's flags page writes it
//! (`apps/web/admin/actions/flags.server.ts`, `lib/flags.ts`). A
//! workspace's row wins over the row for everyone (`workspace_id` null),
//! which wins over the catalog default. Keys and value types come from the
//! flag catalog (`weldsuite_catalogs::flags::ALL`), so a misspelled key is
//! refused instead of written and never read.

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_catalogs::flags::{ALL, Definition};
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{feature_flag_overrides as overrides, workspaces};

use crate::access::{WorkspaceRef, find_workspace};
use crate::audit::{self, AuditEntry};
use crate::staff::{Actor, checked_reason};
use crate::{StaffError, StaffResult};

/// The console's caps on a typed value.
const MAX_TEXT: usize = 500;
const MAX_JSON: usize = 2000;

/// The catalog's flag for `key`.
pub fn catalog_flag(key: &str) -> Option<&'static Definition> {
    ALL.iter().find(|flag| flag.key == key.trim())
}

/// A value typed at the terminal, as its flag's type (`parseFlagValue`):
/// `true`/`false`, a finite number, text, or JSON.
pub fn parse_value(kind: &str, input: &str) -> Result<Value, String> {
    let text = input.trim();
    match kind {
        "boolean" => match text {
            "true" => Ok(Value::Bool(true)),
            "false" => Ok(Value::Bool(false)),
            _ => Err("This flag takes true or false.".to_owned()),
        },
        "number" => text
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite())
            .and_then(serde_json::Number::from_f64)
            .map(Value::Number)
            .ok_or_else(|| "This flag takes a number.".to_owned()),
        "string" if input.chars().count() <= MAX_TEXT => Ok(Value::String(input.to_owned())),
        "string" => Err(format!("At most {MAX_TEXT} characters.")),
        "json" if text.chars().count() > MAX_JSON => Err(format!("At most {MAX_JSON} characters.")),
        "json" => serde_json::from_str(text).map_err(|_| "This flag takes JSON.".to_owned()),
        other => Err(format!(
            "The catalog gives this flag an unknown type {other}."
        )),
    }
}

/// A value as the console shows it: text as is, anything else as JSON.
pub fn format_value(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// One flag in a listing.
#[derive(Debug, Clone, PartialEq)]
pub struct FlagState {
    pub key: String,
    /// `None` for a stored row whose key the catalog no longer has: it is
    /// never read, and can only be unset.
    pub kind: Option<&'static str>,
    pub default: Option<Value>,
    /// The row for everyone.
    pub everyone: Option<Value>,
    /// The workspace's own row, when a workspace was named.
    pub workspace: Option<Value>,
}

impl FlagState {
    /// What the server answers: the workspace's row, else everyone's, else
    /// the default.
    pub fn effective(&self) -> Option<&Value> {
        self.workspace
            .as_ref()
            .or(self.everyone.as_ref())
            .or(self.default.as_ref())
    }
}

/// The ids a workspace's flag rows may hold: its id and its organization id.
async fn references(master: &PgPool, workspace: &WorkspaceRef) -> StaffResult<Vec<String>> {
    let org: Option<Option<String>> = workspaces::Entity::find_by_id(workspace.id.clone())
        .select_only()
        .column(workspaces::Column::ClerkOrgId)
        .into_tuple()
        .one(&orm(master))
        .await?;
    let mut refs = vec![workspace.id.clone()];
    refs.extend(org.flatten().filter(|org| org != &workspace.id));
    Ok(refs)
}

/// The rows for everyone and (with `refs`) for one workspace.
fn scope(refs: &[String]) -> Condition {
    if refs.is_empty() {
        Condition::all().add(overrides::Column::WorkspaceId.is_null())
    } else {
        Condition::any()
            .add(overrides::Column::WorkspaceId.is_null())
            .add(overrides::Column::WorkspaceId.is_in(refs.iter().map(String::as_str)))
    }
}

/// Every catalog flag with its stored values, and stored rows the catalog
/// doesn't know, for everyone or (with `workspace`) for one workspace too.
pub async fn list(
    master: &PgPool,
    workspace: Option<&str>,
) -> StaffResult<(Option<WorkspaceRef>, Vec<FlagState>)> {
    let workspace = match workspace {
        Some(reference) => Some(find_workspace(master, reference).await?),
        None => None,
    };
    let refs = match &workspace {
        Some(workspace) => references(master, workspace).await?,
        None => Vec::new(),
    };
    let rows = overrides::Entity::find()
        .filter(scope(&refs))
        .order_by_asc(overrides::Column::FlagKey)
        .all(&orm(master))
        .await?;
    let mut states: Vec<FlagState> = ALL
        .iter()
        .map(|flag| FlagState {
            key: flag.key.to_owned(),
            kind: Some(flag.kind),
            default: serde_json::from_str(flag.default_json).ok(),
            everyone: None,
            workspace: None,
        })
        .collect();
    for row in rows {
        let index = if let Some(index) = states.iter().position(|state| state.key == row.flag_key) {
            index
        } else {
            states.push(FlagState {
                key: row.flag_key.clone(),
                kind: None,
                default: None,
                everyone: None,
                workspace: None,
            });
            states.len() - 1
        };
        let state = &mut states[index];
        if row.workspace_id.is_some() {
            state.workspace = Some(row.value);
        } else {
            state.everyone = Some(row.value);
        }
    }
    states.sort_by(|a, b| a.key.cmp(&b.key));
    Ok((workspace, states))
}

/// A flag value to set or clear.
#[derive(Debug, Clone, Copy)]
pub struct FlagChange<'a> {
    pub key: &'a str,
    /// The workspace's id, slug or organization id; `None` for everyone.
    pub workspace: Option<&'a str>,
    /// The value as typed; `None` clears the row.
    pub value: Option<&'a str>,
    pub reason: &'a str,
    pub dry_run: bool,
}

/// What [`change`] did, or would do.
#[derive(Debug, Clone, PartialEq)]
pub struct FlagOutcome {
    pub key: String,
    pub workspace: Option<WorkspaceRef>,
    pub before: Option<Value>,
    /// `None` after a clear.
    pub after: Option<Value>,
    pub applied: bool,
}

/// Set (`value`) or clear a flag's row for everyone or one workspace, with
/// its `admin_audit_events` row in the same transaction (`flag.set`,
/// `flag.clear`).
pub async fn change(
    master: &PgPool,
    actor: &Actor,
    request: FlagChange<'_>,
) -> StaffResult<FlagOutcome> {
    let reason = checked_reason(request.reason)?;
    let key = request.key.trim();
    let flag = catalog_flag(key);
    let value = match (request.value, flag) {
        (Some(_), None) => {
            return Err(StaffError::Refused(format!(
                "Unknown flag \"{key}\": weldsuite admin flags list shows the catalog."
            )));
        }
        (Some(text), Some(flag)) => {
            Some(parse_value(flag.kind, text).map_err(StaffError::Refused)?)
        }
        // A row the catalog no longer has can still be cleared.
        (None, _) => None,
    };
    let workspace = match request.workspace {
        Some(reference) => Some(find_workspace(master, reference).await?),
        None => None,
    };
    if workspace.as_ref().is_some_and(|ws| ws.deleted) && value.is_some() {
        return Err(StaffError::refused("This workspace has been deleted."));
    }
    let refs = match &workspace {
        Some(workspace) => references(master, workspace).await?,
        None => Vec::new(),
    };
    let before = overrides::Entity::find()
        .filter(row_filter(key, &refs))
        .one(&orm(master))
        .await?;
    if value.is_none() && before.is_none() {
        return Err(StaffError::refused("This flag has no stored value there."));
    }
    let outcome = FlagOutcome {
        key: key.to_owned(),
        workspace: workspace.clone(),
        before: before.as_ref().map(|row| row.value.clone()),
        after: value.clone(),
        applied: !request.dry_run,
    };
    if !request.dry_run {
        let stored = Stored {
            key,
            workspace: workspace.as_ref(),
            refs: &refs,
            value: value.as_ref(),
            before: before.as_ref(),
        };
        write(master, actor, reason, &stored).await?;
    }
    Ok(outcome)
}

/// The flag's row for everyone (`refs` empty) or for one workspace (any of
/// its references).
fn row_filter(key: &str, refs: &[String]) -> Condition {
    let scope = if refs.is_empty() {
        Condition::all().add(overrides::Column::WorkspaceId.is_null())
    } else {
        Condition::all().add(overrides::Column::WorkspaceId.is_in(refs.iter().map(String::as_str)))
    };
    Condition::all()
        .add(overrides::Column::FlagKey.eq(key))
        .add(scope)
}

/// What [`change`] writes: the flag's new value (`None` clears it) where
/// `before` is its row now.
struct Stored<'a> {
    key: &'a str,
    workspace: Option<&'a WorkspaceRef>,
    refs: &'a [String],
    value: Option<&'a Value>,
    before: Option<&'a overrides::Model>,
}

/// The row and its audit row, in one transaction.
async fn write(
    master: &PgPool,
    actor: &Actor,
    reason: &str,
    stored: &Stored<'_>,
) -> StaffResult<()> {
    let Stored {
        key,
        workspace,
        refs,
        value,
        before,
    } = *stored;
    let scope_name = if workspace.is_some() {
        "workspace"
    } else {
        "everyone"
    };
    let mut tx = master.begin().await?;
    let db = OrmConn::new(&mut tx);
    let now = OffsetDateTime::now_utc();
    let (action, details) = match (value, before) {
        (Some(value), Some(row)) => {
            overrides::Entity::update_many()
                .col_expr(overrides::Column::Value, Expr::value(value.clone()))
                .col_expr(
                    overrides::Column::WorkspaceId,
                    Expr::value(workspace.map(|ws| ws.id.clone())),
                )
                .col_expr(
                    overrides::Column::UpdatedBy,
                    Expr::value(actor.email.clone()),
                )
                .col_expr(overrides::Column::UpdatedAt, Expr::value(now))
                .filter(overrides::Column::Id.eq(row.id.as_str()))
                .exec(&db)
                .await?;
            (
                "flag.set",
                json!({ "value": value, "before": row.value, "scope": scope_name }),
            )
        }
        (Some(value), None) => {
            overrides::Entity::insert(overrides::ActiveModel {
                id: Set(generate_id("ffo")),
                flag_key: Set(key.to_owned()),
                workspace_id: Set(workspace.map(|ws| ws.id.clone())),
                value: Set(value.clone()),
                updated_by: Set(Some(actor.email.clone())),
                updated_at: Set(now),
            })
            .exec_without_returning(&db)
            .await?;
            (
                "flag.set",
                json!({ "value": value, "before": Value::Null, "scope": scope_name }),
            )
        }
        (None, _) => {
            overrides::Entity::delete_many()
                .filter(row_filter(key, refs))
                .exec(&db)
                .await?;
            (
                "flag.clear",
                json!({ "before": before.map(|row| &row.value), "scope": scope_name }),
            )
        }
    };
    audit::record_success(
        &db,
        &AuditEntry {
            workspace_id: workspace.map(|ws| ws.id.as_str()),
            target_type: "feature_flag",
            target_id: key,
            action,
            actor_email: &actor.email,
            reason: Some(reason),
            details: Some(details),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_read_as_their_flags_type() {
        assert_eq!(parse_value("boolean", " true "), Ok(Value::Bool(true)));
        assert!(parse_value("boolean", "yes").is_err());
        assert_eq!(parse_value("number", "2.5"), Ok(json!(2.5)));
        assert!(parse_value("number", "").is_err());
        assert!(parse_value("number", "NaN").is_err());
        assert_eq!(parse_value("string", "shadow"), Ok(json!("shadow")));
        assert!(parse_value("string", &"x".repeat(501)).is_err());
        assert_eq!(parse_value("json", "{\"a\":1}"), Ok(json!({ "a": 1 })));
        assert!(parse_value("json", "{a").is_err());
    }

    #[test]
    fn the_catalog_knows_its_kill_switches() {
        let flag = catalog_flag("weldreach-sending").expect("in the catalog");
        assert_eq!(flag.kind, "boolean");
        assert_eq!(flag.default_json, "true");
        assert!(catalog_flag("weldreach-sendng").is_none());
        assert!(
            ALL.windows(2).all(|pair| pair[0].key < pair[1].key),
            "in key order"
        );
    }

    #[test]
    fn the_workspace_row_wins_then_everyones_then_the_default() {
        let mut state = FlagState {
            key: "k".to_owned(),
            kind: Some("boolean"),
            default: Some(json!(false)),
            everyone: None,
            workspace: None,
        };
        assert_eq!(state.effective(), Some(&json!(false)));
        state.everyone = Some(json!(true));
        assert_eq!(state.effective(), Some(&json!(true)));
        state.workspace = Some(json!(false));
        assert_eq!(state.effective(), Some(&json!(false)));
        assert_eq!(format_value(&json!("shadow")), "shadow");
        assert_eq!(format_value(&json!({ "a": 1 })), "{\"a\":1}");
    }
}
