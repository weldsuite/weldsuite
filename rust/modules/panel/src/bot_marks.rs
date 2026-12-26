//! `GET` and `PUT /api/panel/projects/:id/bot-marks`: visitors someone
//! marked "a bot" or "not a bot" by hand (ADR PANEL-018).
//!
//! Marks are kept with the project's settings, because the collector must
//! know them and reads nothing else of a project; the settings the API
//! answers leave them out ([`crate::domain::public_settings`]), as they name
//! visitors. A bot mark also takes the visitor's earlier events out of every
//! query ([`bot_ids`], beside the erased ids); taking the mark back brings
//! them back. A user is marked with the anonymous ids linked to them.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect, TransactionTrait, UpdateMany,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use weldsuite_db::orm;
use weldsuite_kit::{ApiError, Data};
use weldsuite_panel_domain::js;
use weldsuite_schema::tenant::panel_projects::{self as projects, Column};
use weldsuite_zod::{Keys, S, Z};

use crate::domain::BOT_MARKS;
use crate::project_state::ProjectRef;
use crate::projects::{live_project, live_update, publish_project_updated, registry_for};
use crate::saved::js_row;
use crate::{Caller, PanelState, unexpected};

/// Most marks a project keeps. The collector reads them with every batch.
const MAX_MARKS: usize = 200;
/// Most linked anonymous ids a mark carries, the first ones.
const MAX_LINKED: usize = 20;

/// One visitor marked by hand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct BotMark {
    /// The user id or anonymous id that was marked.
    pub(crate) id: String,
    /// A bot, or not one.
    pub(crate) bot: bool,
    /// The user's anonymous ids.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) also: Vec<String>,
    /// When it was marked.
    #[serde(default)]
    pub(crate) at: String,
}

impl BotMark {
    /// Every id the mark covers.
    pub(crate) fn ids(&self) -> impl Iterator<Item = &String> {
        std::iter::once(&self.id).chain(&self.also)
    }
}

/// The marks in a project's stored settings; one that doesn't parse is left out.
pub(crate) fn marks_of(settings: &Value) -> Vec<BotMark> {
    settings
        .get(BOT_MARKS)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|mark| BotMark::deserialize(mark).ok())
        .collect()
}

/// The ids marked as bots, for the queries' exclusion; none while the
/// project's bot filter is off, as the collector then keeps their events.
pub(crate) fn bot_ids(settings: &Value) -> Vec<String> {
    if settings.get("botFilter") == Some(&Value::Bool(false)) {
        return Vec::new();
    }
    marks_of(settings)
        .iter()
        .filter(|mark| mark.bot)
        .flat_map(|mark| mark.ids().cloned())
        .collect()
}

/// The ids marked as bots in a live project.
pub(crate) async fn load_bot_ids(
    db: &weldsuite_db::PgPool,
    project_id: &str,
) -> Result<Vec<String>, DbErr> {
    let settings: Option<Value> = projects::Entity::find_by_id(project_id)
        .select_only()
        .column(Column::Settings)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(settings.as_ref().map(bot_ids).unwrap_or_default())
}

/// What a request does to the marks.
enum Change<'a> {
    /// Marks a visitor, in place of any earlier mark on its ids.
    Mark(BotMark),
    /// Takes the marks on these ids away.
    Forget(&'a [String]),
}

/// The marks after `change`; `None` when there is no room for another.
fn changed(marks: Vec<BotMark>, change: &Change<'_>) -> Option<Vec<BotMark>> {
    let touched: Vec<&String> = match change {
        Change::Mark(mark) => mark.ids().collect(),
        Change::Forget(ids) => ids.iter().collect(),
    };
    let mut marks: Vec<BotMark> = marks
        .into_iter()
        .filter(|mark| !mark.ids().any(|id| touched.contains(&id)))
        .collect();
    if let Change::Mark(mark) = change {
        if marks.len() >= MAX_MARKS {
            return None;
        }
        marks.push(mark.clone());
    }
    Some(marks)
}

/// Why the marks could not be changed.
enum ChangeError {
    NoProject,
    Full,
    Db(DbErr),
}

impl From<DbErr> for ChangeError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

/// Changes the project's marks under a lock on its row, so two people
/// marking at once both get theirs. `None` when nothing changed.
async fn change_marks(
    db: &weldsuite_db::PgPool,
    project_id: &str,
    change: Change<'_>,
) -> Result<Option<Value>, ChangeError> {
    let tx = orm(db).begin().await?;
    let settings: Value = projects::Entity::find_by_id(project_id)
        .select_only()
        .column(Column::Settings)
        .filter(Column::DeletedAt.is_null())
        .lock_exclusive()
        .into_tuple()
        .one(&tx)
        .await?
        .ok_or(ChangeError::NoProject)?;
    let before = marks_of(&settings);
    let after = changed(before.clone(), &change).ok_or(ChangeError::Full)?;
    if after == before {
        return Ok(None);
    }
    let mut settings = match settings {
        Value::Object(settings) => settings,
        _ => Map::new(),
    };
    settings.insert(BOT_MARKS.to_owned(), json!(after));
    let update: UpdateMany<projects::Entity> =
        live_update(project_id).col_expr(Column::Settings, Expr::value(Value::Object(settings)));
    let row = update
        .exec_with_returning(&tx)
        .await?
        .into_iter()
        .next()
        .ok_or(ChangeError::NoProject)?;
    tx.commit().await?;
    Ok(Some(js_row(row)?))
}

/// Forgets the marks on an erased person's ids: a mark names them.
pub(crate) async fn forget_erased(
    caller: &Caller,
    state: &PanelState,
    project_id: &str,
    ids: &[String],
) -> Result<(), String> {
    match change_marks(&caller.db, project_id, Change::Forget(ids)).await {
        Ok(None) | Err(ChangeError::NoProject | ChangeError::Full) => Ok(()),
        Ok(Some(project)) => match registry_for(caller, state) {
            Ok(registry) => registry
                .sync(&project, None)
                .await
                .map_err(|error| error.to_string()),
            Err(_) => Err("no project registry".to_owned()),
        },
        Err(ChangeError::Db(error)) => Err(error.to_string()),
    }
}

/// `GET /:id/bot-marks`: the marks, newest first.
pub(crate) async fn list(caller: Caller, Path(id): Path<String>) -> Response {
    match live_project(&caller, &id).await {
        Ok(Some(project)) => Data(newest_first(&project)).into_response(),
        Ok(None) => ApiError::not_found("Project", Some(&id)).into_response(),
        Err(error) => unexpected(&error, "list bot marks"),
    }
}

/// `{ id, bot, at }` of each mark; the linked ids stay behind.
fn newest_first(project: &Value) -> Value {
    let marks = marks_of(project.get("settings").unwrap_or(&Value::Null));
    marks
        .iter()
        .rev()
        .map(|mark| json!({ "id": mark.id, "bot": mark.bot, "at": mark.at }))
        .collect()
}

/// `setPanelBotMarkSchema`.
const SET_BOT_MARK: Z = Z::Obj(
    &[
        ("visitorId", Z::Str(&[S::Min(1, None), S::Max(255, None)])),
        ("mark", Z::Nul(&Z::Enum(&["bot", "not_bot"], None))),
    ],
    Keys::Strip,
);

/// `PUT /:id/bot-marks`: marks one visitor, or with `mark: null` takes the
/// mark back. Answers the marks.
pub(crate) async fn set(
    State(state): State<PanelState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let parsed = match weldsuite_zod::json(&SET_BOT_MARK, &headers, &body) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    let visitor = parsed.text("visitorId").unwrap_or_default().to_owned();
    let mark = parsed.text("mark").map(|mark| mark == "bot");
    let registry = match registry_for(&caller, &state) {
        Ok(registry) => registry,
        Err(response) => return *response,
    };
    let forgotten = [visitor.clone()];
    let change = match mark {
        None => Change::Forget(&forgotten),
        Some(bot) => {
            let also = match linked_ids(&caller, &state, &id, &visitor).await {
                Ok(ids) => ids,
                Err(error) => return unexpected(&error, "mark a visitor"),
            };
            Change::Mark(BotMark {
                id: visitor,
                bot,
                also,
                at: js::iso_string(js::now_millis()),
            })
        }
    };
    match change_marks(&caller.db, &id, change).await {
        Ok(Some(project)) => {
            if let Err(error) = registry.sync(&project, None).await {
                return unexpected(&error, "mark a visitor");
            }
            publish_project_updated(&caller, &state, &project);
            Data(newest_first(&project)).into_response()
        }
        Ok(None) => list(caller, Path(id)).await,
        Err(ChangeError::NoProject) => ApiError::not_found("Project", Some(&id)).into_response(),
        Err(ChangeError::Full) => ApiError::bad_request(
            "This project has the most marks it can hold. Take one back first.",
        )
        .into_response(),
        Err(ChangeError::Db(error)) => unexpected(&error, "mark a visitor"),
    }
}

/// The other ids of a known person: marked by their user id or one of their
/// anonymous ids, the mark covers them all.
async fn linked_ids(
    caller: &Caller,
    state: &PanelState,
    project_id: &str,
    visitor: &str,
) -> Result<Vec<String>, weldsuite_ports::PortError> {
    let Some(people) = caller.project_state(state) else {
        return Ok(Vec::new());
    };
    let person = people
        .get_person(
            ProjectRef {
                workspace_id: &caller.workspace_id,
                project_id,
            },
            visitor,
        )
        .await?;
    Ok(person
        .map(|person| {
            std::iter::once(person.user_id)
                .chain(person.anon_ids)
                .filter(|id| id != visitor)
                .take(MAX_LINKED)
                .collect()
        })
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mark(id: &str, bot: bool, also: &[&str]) -> BotMark {
        BotMark {
            id: id.to_owned(),
            bot,
            also: also.iter().map(|id| (*id).to_owned()).collect(),
            at: "2026-12-26T10:00:00.000Z".to_owned(),
        }
    }

    #[test]
    fn a_new_mark_replaces_the_ones_on_the_same_person() {
        let marks = vec![mark("a_1", true, &[]), mark("a_2", true, &[])];
        let after = changed(marks, &Change::Mark(mark("u_1", false, &["a_1"]))).expect("room");
        assert_eq!(
            after,
            [mark("a_2", true, &[]), mark("u_1", false, &["a_1"])]
        );
        let after = changed(after, &Change::Forget(&["a_1".to_owned()])).expect("room");
        assert_eq!(after, [mark("a_2", true, &[])]);
    }

    #[test]
    fn there_is_an_end_to_the_marks() {
        let marks: Vec<BotMark> = (0..MAX_MARKS)
            .map(|n| mark(&format!("a_{n}"), true, &[]))
            .collect();
        assert!(changed(marks.clone(), &Change::Mark(mark("new", true, &[]))).is_none());
        // One already marked can still change its mind.
        assert!(changed(marks, &Change::Mark(mark("a_7", false, &[]))).is_some());
    }

    #[test]
    fn only_bots_are_kept_out_of_queries() {
        let settings = json!({ BOT_MARKS: [
            { "id": "u_1", "bot": true, "also": ["a_1"], "at": "" },
            { "id": "u_2", "bot": false },
            { "bot": "nonsense" },
        ] });
        assert_eq!(bot_ids(&settings), ["u_1", "a_1"]);
        assert_eq!(bot_ids(&json!({})), Vec::<String>::new());
        let off = json!({ "botFilter": false, "botMarks": settings["botMarks"] });
        assert_eq!(bot_ids(&off), Vec::<String>::new());
    }
}
