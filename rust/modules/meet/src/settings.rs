//! `/api/meeting-settings`: WeldMeet's workspace settings. Today they are the
//! words a guest's name may not contain: `{ blockedNameWords: [..] }`, kept in
//! `workspace_settings.custom_settings.weldmeet`. The guest join
//! (`crate::guest`) refuses a name with one of them.
//!
//! A word matches whole words only ("ass" doesn't block "Cassandra"), and
//! capitals, accents, punctuation and invisible characters make no
//! difference. An entry of several words matches them next to each other.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{self, Expr, ExprTrait as _, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect, UpdateMany};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use unicode_normalization::UnicodeNormalization;
use weldsuite_catalogs::entity_events::MEETING_SETTINGS_UPDATED;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::workspace_settings::{self, Column as S};

use crate::{Caller, MeetState, internal, validate};

/// WeldMeet's key in `workspace_settings.custom_settings`.
const SETTINGS_KEY: &str = "weldmeet";
/// [`SETTINGS_KEY`] as a `jsonb_set` path.
const SETTINGS_PATH: &str = "{weldmeet}";
/// The key under it that holds the words.
const WORDS_KEY: &str = "blockedNameWords";
const MAX_WORDS: usize = 500;
const MAX_WORD_LENGTH: usize = 100;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MeetState>
where
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new().route(
        "/",
        get(read)
            .route_layer(need("meetings:read"))
            .merge(axum::routing::put(update).route_layer(need("settings:manage"))),
    )
}

// ── matching ───────────────────────────────────────────────────────────────

/// Characters that show nothing and could hide a word from the check.
fn is_invisible(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{feff}')
}

/// The words of `text`, in lowercase and without accents.
fn words_of(text: &str) -> Vec<String> {
    let folded: String = text
        .nfkd()
        .filter(|c| !matches!(c, '\u{300}'..='\u{36f}') && !is_invisible(*c))
        .flat_map(char::to_lowercase)
        .collect();
    folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Whether `name` contains one of the `blocked` words.
fn contains_blocked(name: &str, blocked: &[String]) -> bool {
    let name = words_of(name);
    blocked.iter().any(|entry| {
        let entry = words_of(entry);
        !entry.is_empty() && name.windows(entry.len()).any(|part| part == entry)
    })
}

/// Whether the workspace blocks `name` for guests.
pub(crate) async fn name_blocked(db: &PgPool, name: &str) -> Result<bool, DbErr> {
    let rows = settings_rows(db).await?;
    Ok(contains_blocked(name, &stored_words(settings_row(&rows))))
}

/// `words` as they are stored: each once, whatever its capitals and accents.
fn distinct(words: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    words
        .into_iter()
        .filter(|word| seen.insert(words_of(word)))
        .collect()
}

// ── storage ────────────────────────────────────────────────────────────────

/// A settings row's id and `custom_settings`.
type SettingsRow = (String, Option<Value>);

/// The workspace's settings rows, oldest first.
async fn settings_rows(db: &PgPool) -> Result<Vec<SettingsRow>, DbErr> {
    workspace_settings::Entity::find()
        .select_only()
        .columns([S::Id, S::CustomSettings])
        .filter(S::DeletedAt.is_null())
        .order_by_asc(S::CreatedAt)
        .order_by_asc(S::Id)
        .into_tuple()
        .all(&orm(db))
        .await
}

/// The row WeldMeet reads and writes: the oldest that holds its key, else the
/// oldest.
fn settings_row(rows: &[SettingsRow]) -> Option<&SettingsRow> {
    rows.iter()
        .find(|(_, custom)| {
            custom
                .as_ref()
                .is_some_and(|custom| custom.get(SETTINGS_KEY).is_some())
        })
        .or_else(|| rows.first())
}

fn stored_words(row: Option<&SettingsRow>) -> Vec<String> {
    row.and_then(|(_, custom)| {
        custom
            .as_ref()?
            .get(SETTINGS_KEY)?
            .get(WORDS_KEY)?
            .as_array()
    })
    .map(|words| {
        words
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    })
    .unwrap_or_default()
}

/// `case when jsonb_typeof(value) = 'object' then value else '{}' end`.
fn object_or_empty(value: Expr) -> Expr {
    Expr::case(
        sea_query::ExprTrait::eq(
            Expr::from(Func::cust("jsonb_typeof").arg(value.clone())),
            "object",
        ),
        value,
    )
    .finally(Expr::val(json!({})).cast_as("jsonb"))
    .into()
}

/// Row `id`'s custom settings with only WeldMeet's words changed, in the
/// statement itself, so a concurrent write of another app's setting stays.
fn words_update(id: &str, words: &[String]) -> UpdateMany<workspace_settings::Entity> {
    let stored = PgExpr::get_json_field(Expr::col(S::CustomSettings), SETTINGS_KEY);
    let merged = Func::cust("jsonb_set")
        .arg(object_or_empty(Expr::col(S::CustomSettings)))
        .arg(Expr::val(SETTINGS_PATH).cast_as("text[]"))
        .arg(PgExpr::concat(
            object_or_empty(stored),
            Expr::val(json!({ WORDS_KEY: words })).cast_as("jsonb"),
        ))
        .arg(true);
    workspace_settings::Entity::update_many()
        .col_expr(S::CustomSettings, Expr::from(merged))
        .col_expr(S::UpdatedAt, Expr::value(OffsetDateTime::now_utc()))
        .filter(S::Id.eq(id))
}

/// Stores the words; the id of the settings row they are in.
async fn save(db: &PgPool, words: &[String]) -> Result<String, DbErr> {
    let rows = settings_rows(db).await?;
    if let Some((id, _)) = settings_row(&rows) {
        words_update(id, words).exec(&orm(db)).await?;
        return Ok(id.clone());
    }
    let id = generate_id("ws");
    let stamp = OffsetDateTime::now_utc();
    workspace_settings::Entity::insert(workspace_settings::ActiveModel {
        id: Set(id.clone()),
        custom_settings: Set(Some(json!({ SETTINGS_KEY: { WORDS_KEY: words } }))),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    Ok(id)
}

// ── routes ─────────────────────────────────────────────────────────────────

fn view(words: &[String]) -> Value {
    json!({ WORDS_KEY: words })
}

/// The PUT body's words, the whole list.
fn read_words(issues: &mut Issues, fields: &Map<String, Value>) -> Vec<String> {
    let words = issues
        .list(
            fields,
            WORDS_KEY,
            Presence::Required,
            None,
            Some(MAX_WORDS),
            |issues, item| {
                issues.item_pattern(
                    item,
                    Text::trimmed(Some(1), Some(MAX_WORD_LENGTH)),
                    |word| !words_of(word).is_empty(),
                    "Use at least one letter or number",
                )
            },
        )
        .into_option()
        .unwrap_or_default();
    distinct(words)
}

/// `GET /api/meeting-settings`.
async fn read(caller: Caller) -> Response {
    match settings_rows(&caller.db).await {
        Ok(rows) => Data(view(&stored_words(settings_row(&rows)))).into_response(),
        Err(error) => internal(&error, "Failed to fetch meeting settings"),
    }
}

/// `PUT /api/meeting-settings`: the settings after the change.
async fn update(
    State(state): State<MeetState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let words = match validate(&headers, &body, read_words) {
        Ok(words) => words,
        Err(response) => return *response,
    };
    match save(&caller.db, &words).await {
        Ok(id) => {
            let data = view(&words);
            caller.publish(&state, MEETING_SETTINGS_UPDATED, &id, &data);
            Data(data).into_response()
        }
        Err(error) => internal(&error, "Failed to update meeting settings"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blocked(name: &str, words: &[&str]) -> bool {
        let words: Vec<String> = words.iter().map(|word| (*word).to_owned()).collect();
        contains_blocked(name, &words)
    }

    #[test]
    fn a_blocked_word_is_found_anywhere_in_the_name() {
        assert!(blocked("Admin", &["admin"]));
        assert!(blocked("The ADMIN of Acme", &["admin"]));
        assert!(blocked("jan_admin-1", &["admin"]));
        assert!(blocked("Ädmín", &["admin"]));
        assert!(blocked("admin", &["Ädmin"]));
        assert!(blocked("ad\u{200b}min", &["admin"]));
        assert!(blocked("ＡＤＭＩＮ", &["admin"]));
        assert!(blocked("Модератор", &["модератор"]));
    }

    #[test]
    fn a_word_inside_another_word_is_not_a_match() {
        assert!(!blocked("Cassandra", &["ass"]));
        assert!(!blocked("Jan Jansen", &["admin"]));
        assert!(!blocked("Jan", &[]));
        assert!(!blocked("Jan", &["!!"]));
    }

    #[test]
    fn an_entry_of_several_words_matches_them_together() {
        assert!(blocked("WeldSuite  Support team", &["weldsuite support"]));
        assert!(!blocked("Support from WeldSuite", &["weldsuite support"]));
        assert!(!blocked("Support", &["weldsuite support"]));
    }

    fn read_body(body: &Value) -> Option<Vec<String>> {
        let mut issues = Issues::default();
        let words = issues
            .object(body)
            .map(|fields| read_words(&mut issues, fields));
        issues.finish().ok()?;
        words
    }

    #[test]
    fn the_words_are_trimmed_and_kept_once() {
        assert_eq!(
            read_body(&json!({ "blockedNameWords": [" Admin ", "admin", "Support"] })),
            Some(vec!["Admin".to_owned(), "Support".to_owned()])
        );
        assert_eq!(read_body(&json!({ "blockedNameWords": [] })), Some(vec![]));
    }

    #[test]
    fn a_bad_list_is_refused() {
        assert_eq!(read_body(&json!({})), None);
        assert_eq!(read_body(&json!({ "blockedNameWords": "admin" })), None);
        assert_eq!(read_body(&json!({ "blockedNameWords": [1] })), None);
        assert_eq!(read_body(&json!({ "blockedNameWords": ["  "] })), None);
        assert_eq!(read_body(&json!({ "blockedNameWords": ["?!"] })), None);
        let long = "a".repeat(MAX_WORD_LENGTH + 1);
        assert_eq!(read_body(&json!({ "blockedNameWords": [long] })), None);
        let many = vec!["a"; MAX_WORDS + 1];
        assert_eq!(read_body(&json!({ "blockedNameWords": many })), None);
    }

    #[test]
    fn the_row_with_weldmeets_settings_wins() {
        let rows = vec![
            ("ws_old".to_owned(), Some(json!({ "crm": {} }))),
            (
                "ws_new".to_owned(),
                Some(json!({ "weldmeet": { "blockedNameWords": ["admin", 3] } })),
            ),
        ];
        let row = settings_row(&rows);
        assert_eq!(row.map(|row| row.0.as_str()), Some("ws_new"));
        assert_eq!(stored_words(row), vec!["admin".to_owned()]);
        let first = settings_row(&rows[..1]);
        assert_eq!(first.map(|row| row.0.as_str()), Some("ws_old"));
        assert_eq!(stored_words(first), Vec::<String>::new());
        assert_eq!(stored_words(None), Vec::<String>::new());
    }
}
