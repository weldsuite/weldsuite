//! What an app's assistant may do by itself, what it did, and what people
//! answered it. Shared by WeldStash, WeldCommerce and WeldKnow, whose Today,
//! Questions and Done for you are built on it.
//!
//! - **Settings** live in `workspace_settings.custom_settings.assistant.<app>`
//!   (next to `crm`, `sso` and `social`), so they need no migration:
//!
//!   ```json
//!   { "tasks": { "smallCounts": "auto" }, "limits": { "countValue": 10 },
//!     "people": { "stock": ["user_1"] }, "fallbackDays": 2 }
//!   ```
//!
//!   A task is `auto` (a fixed rule does it) or `ask` (it waits for a
//!   person). What the app's [`Shape`] doesn't name can't be stored.
//! - **Done** is a row of `activity_logs` per thing a rule did without
//!   asking: what, why it was allowed, and how to take it back.
//! - **Answers** are rows of the same log, by question id: a question is
//!   computed from the data every time, and an answer that changes no data
//!   ("leave it", "wait a day") is remembered here so it isn't asked again.

use std::collections::{BTreeMap, HashMap};

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_db::{OrmConn, PgPool, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{activity_logs, workspace_settings};

/// The key under `custom_settings`.
const SETTINGS_KEY: &str = "assistant";
/// The most people one area names.
const MAX_PEOPLE: usize = 20;
/// The longest a question waits for the people it was meant for.
const MAX_FALLBACK_DAYS: i64 = 30;
/// Answers older than this no longer silence a question.
const ANSWERS_KEPT: Duration = Duration::days(180);

/// Something the assistant can do by itself.
#[derive(Debug, Clone, Copy)]
pub struct Task {
    pub key: &'static str,
    /// Whether it does so before anybody chose.
    pub auto: bool,
}

/// A number that bounds a task.
#[derive(Debug, Clone, Copy)]
pub struct Limit {
    pub key: &'static str,
    pub default: f64,
    pub max: f64,
}

/// What an app's assistant can be told.
#[derive(Debug)]
pub struct Shape {
    /// The app's code (`weldstash`).
    pub app: &'static str,
    pub tasks: &'static [Task],
    pub limits: &'static [Limit],
    /// Who questions are for.
    pub areas: &'static [&'static str],
    pub fallback_days: i64,
}

/// An app's settings, as chosen or by default.
#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    tasks: BTreeMap<&'static str, bool>,
    limits: BTreeMap<&'static str, f64>,
    people: BTreeMap<&'static str, Vec<String>>,
    pub fallback_days: i64,
}

impl Settings {
    /// Nothing chosen yet.
    pub fn new(shape: &Shape) -> Self {
        Self {
            tasks: shape.tasks.iter().map(|t| (t.key, t.auto)).collect(),
            limits: shape.limits.iter().map(|l| (l.key, l.default)).collect(),
            people: shape.areas.iter().map(|a| (*a, Vec::new())).collect(),
            fallback_days: shape.fallback_days,
        }
    }

    /// From what is stored; a part that is missing or unusable is the default.
    fn of(shape: &Shape, stored: Option<&Value>) -> Self {
        let mut settings = Self::new(shape);
        for (section, value) in stored.and_then(Value::as_object).into_iter().flatten() {
            if let Some(fields) = value.as_object() {
                for (key, value) in fields {
                    let one = json!({ section: { key: value } });
                    settings = settings.keep_changed(shape, &one);
                }
            } else {
                settings = settings.keep_changed(shape, &json!({ section: value }));
            }
        }
        settings
    }

    fn keep_changed(self, shape: &Shape, patch: &Value) -> Self {
        let Some(patch) = patch.as_object() else {
            return self;
        };
        self.clone().changed(shape, patch).unwrap_or(self)
    }

    /// Whether `task` is done without asking.
    pub fn does(&self, task: &str) -> bool {
        self.tasks.get(task).copied().unwrap_or(false)
    }

    pub fn limit(&self, key: &str) -> f64 {
        self.limits.get(key).copied().unwrap_or(0.0)
    }

    /// The people named for `area`; none is everyone who may answer.
    pub fn people(&self, area: &str) -> &[String] {
        self.people.get(area).map_or(&[], Vec::as_slice)
    }

    /// Whether `user` is asked about `area`: they are named, nobody is, or
    /// the question waited longer than the people named get.
    pub fn asks(&self, area: &str, user: &str, waiting: Duration) -> bool {
        let named = self.people(area);
        named.is_empty()
            || named.iter().any(|id| id == user)
            || waiting > Duration::days(self.fallback_days)
    }

    /// These settings with `patch` applied; what it does not name stays.
    ///
    /// # Errors
    /// What is wrong with the patch, for the person who sent it.
    pub fn changed(mut self, shape: &Shape, patch: &Map<String, Value>) -> Result<Self, String> {
        const SECTIONS: [&str; 4] = ["tasks", "limits", "people", "fallbackDays"];
        if let Some(name) = patch.keys().find(|name| !SECTIONS.contains(&name.as_str())) {
            return Err(format!("Unknown setting: {name}"));
        }
        let fields = |name: &str| match patch.get(name) {
            None => Ok(Map::new()),
            Some(Value::Object(fields)) => Ok(fields.clone()),
            Some(_) => Err(format!("{name} must be an object")),
        };
        for (name, mode) in fields("tasks")? {
            let task = shape
                .tasks
                .iter()
                .find(|task| task.key == name)
                .ok_or_else(|| format!("Unknown task: {name}"))?;
            let auto = match mode.as_str() {
                Some("auto") => true,
                Some("ask") => false,
                _ => return Err(format!("{name} must be 'auto' or 'ask'")),
            };
            self.tasks.insert(task.key, auto);
        }
        for (name, value) in fields("limits")? {
            let limit = shape
                .limits
                .iter()
                .find(|limit| limit.key == name)
                .ok_or_else(|| format!("Unknown limit: {name}"))?;
            let value = value
                .as_f64()
                .filter(|value| (0.0..=limit.max).contains(value))
                .ok_or_else(|| format!("{name} must be 0 to {}", limit.max))?;
            self.limits.insert(limit.key, value);
        }
        for (name, value) in fields("people")? {
            let area = shape
                .areas
                .iter()
                .find(|area| **area == name)
                .ok_or_else(|| format!("Unknown area: {name}"))?;
            let people =
                user_ids(&value).ok_or_else(|| format!("{name} must be a list of people"))?;
            if people.len() > MAX_PEOPLE {
                return Err(format!("At most {MAX_PEOPLE} people per area"));
            }
            self.people.insert(area, people);
        }
        if let Some(days) = patch.get("fallbackDays") {
            self.fallback_days = days
                .as_i64()
                .filter(|days| (0..=MAX_FALLBACK_DAYS).contains(days))
                .ok_or_else(|| format!("fallbackDays must be 0 to {MAX_FALLBACK_DAYS}"))?;
        }
        Ok(self)
    }

    pub fn to_json(&self) -> Value {
        let tasks: Map<String, Value> = self
            .tasks
            .iter()
            .map(|(key, auto)| ((*key).to_owned(), json!(if *auto { "auto" } else { "ask" })))
            .collect();
        json!({
            "tasks": tasks,
            "limits": self.limits,
            "people": self.people,
            "fallbackDays": self.fallback_days,
        })
    }
}

fn user_ids(value: &Value) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for id in value.as_array()? {
        let id = id.as_str()?.trim();
        if !id.is_empty() && !out.iter().any(|known| known == id) {
            out.push(id.to_owned());
        }
    }
    Some(out)
}

type SettingsRow = (String, Option<Value>);

/// The workspace's settings row (the oldest), locked when `lock`.
async fn settings_row<C: ConnectionTrait>(
    db: &C,
    lock: bool,
) -> Result<Option<SettingsRow>, DbErr> {
    let mut query = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Id)
        .column(workspace_settings::Column::CustomSettings)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .order_by_asc(workspace_settings::Column::CreatedAt)
        .order_by_asc(workspace_settings::Column::Id);
    if lock {
        query = query.lock_exclusive();
    }
    query.into_tuple().one(db).await
}

fn stored<'a>(row: Option<&'a SettingsRow>, app: &str) -> Option<&'a Value> {
    row?.1.as_ref()?.get(SETTINGS_KEY)?.get(app)
}

/// The app's settings.
///
/// # Errors
/// A failed statement.
pub async fn load<C: ConnectionTrait>(db: &C, shape: &Shape) -> Result<Settings, DbErr> {
    let row = settings_row(db, false).await?;
    Ok(Settings::of(shape, stored(row.as_ref(), shape.app)))
}

/// Why [`save`] saved nothing.
#[derive(Debug)]
pub enum SaveError {
    /// The patch is wrong; the message is for the person who sent it.
    Invalid(String),
    Database(DbErr),
}

impl From<sqlx::Error> for SaveError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(weldsuite_db::orm_error(error))
    }
}

impl From<DbErr> for SaveError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

/// Applies `patch` and stores the result, leaving the rest of the row as it
/// is; the id of the settings row comes with it, for the entity event.
///
/// # Errors
/// A patch the shape refuses, or a failed statement.
pub async fn save(
    db: &PgPool,
    shape: &'static Shape,
    patch: Map<String, Value>,
) -> Result<(String, Settings), SaveError> {
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move { save_on(&OrmConn::new(conn), shape, &patch).await })
    })
    .await
}

/// [`save`] in a transaction of the caller's.
///
/// # Errors
/// A patch the shape refuses, or a failed statement.
pub async fn save_on<C: ConnectionTrait>(
    db: &C,
    shape: &Shape,
    patch: &Map<String, Value>,
) -> Result<(String, Settings), SaveError> {
    let row = settings_row(db, true).await?;
    let settings = Settings::of(shape, stored(row.as_ref(), shape.app))
        .changed(shape, patch)
        .map_err(SaveError::Invalid)?;
    let now = OffsetDateTime::now_utc();
    let Some((id, custom)) = row else {
        let id = generate_id("ws");
        let active = workspace_settings::ActiveModel {
            id: Set(id.clone()),
            custom_settings: Set(Some(
                json!({ SETTINGS_KEY: { shape.app: settings.to_json() } }),
            )),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        };
        workspace_settings::Entity::insert(active)
            .exec_without_returning(db)
            .await?;
        return Ok((id, settings));
    };
    let object = |value: Option<Value>| match value {
        Some(Value::Object(fields)) => fields,
        _ => Map::new(),
    };
    let mut custom = object(custom);
    let mut apps = object(custom.remove(SETTINGS_KEY));
    apps.insert(shape.app.to_owned(), settings.to_json());
    custom.insert(SETTINGS_KEY.to_owned(), Value::Object(apps));
    workspace_settings::Entity::update_many()
        .col_expr(
            workspace_settings::Column::CustomSettings,
            Expr::value(Value::Object(custom)),
        )
        .col_expr(workspace_settings::Column::UpdatedAt, Expr::value(now))
        .filter(workspace_settings::Column::Id.eq(id.as_str()))
        .exec(db)
        .await?;
    Ok((id, settings))
}

// ── What it did ─────────────────────────────────────────────────────────────

/// One thing a rule did without asking. Texts are the client's: `what` and
/// `why` are codes, `params` what their sentences name.
#[derive(Debug, Clone)]
pub struct Did<'a> {
    pub app: &'a str,
    pub what: &'a str,
    pub why: &'a str,
    pub params: Value,
    pub entity_type: &'a str,
    pub entity_id: &'a str,
    /// What taking it back needs; `None` when it can't be taken back.
    pub undo: Option<Value>,
}

fn did_type(app: &str) -> String {
    format!("{app}_did")
}

fn answer_type(app: &str) -> String {
    format!("{app}_answer")
}

/// Records it, in the caller's transaction. Returns the row's id.
///
/// # Errors
/// A failed statement.
pub async fn record<C: ConnectionTrait>(db: &C, did: Did<'_>) -> Result<String, DbErr> {
    let id = generate_id("act");
    let row = activity_logs::ActiveModel {
        id: Set(id.clone()),
        created_at: Set(utc_now()),
        activity_type: Set(did_type(did.app)),
        entity_type: Set(Some(did.entity_type.to_owned())),
        entity_id: Set(Some(did.entity_id.to_owned())),
        description: Set(Some(did.what.to_owned())),
        metadata: Set(Some(json!({
            "what": did.what,
            "why": did.why,
            "params": did.params,
            "undo": did.undo,
        }))),
        ..Default::default()
    };
    activity_logs::Entity::insert(row)
        .exec_without_returning(db)
        .await?;
    Ok(id)
}

/// A recorded row as the API shows it.
fn done_json(row: &activity_logs::Model) -> Value {
    let empty = json!({});
    let meta = row.metadata.as_ref().unwrap_or(&empty);
    let undone = !meta["undoneAt"].is_null();
    json!({
        "id": row.id,
        "what": meta["what"],
        "why": meta["why"],
        "params": meta["params"],
        "entityType": row.entity_type,
        "entityId": row.entity_id,
        "at": weldsuite_events::iso_timestamp(row.created_at.assume_utc()),
        "canUndo": !undone && !meta["undo"].is_null(),
        "undone": undone,
    })
}

/// What was done, newest first. `before` is the id of the last row of the
/// page before; `None` when this app has no such row.
///
/// # Errors
/// A failed statement.
pub async fn done<C: ConnectionTrait>(
    db: &C,
    app: &str,
    before: Option<&str>,
    limit: u64,
) -> Result<Option<Vec<Value>>, DbErr> {
    use activity_logs::Column as C_;
    let of_app = || activity_logs::Entity::find().filter(C_::ActivityType.eq(did_type(app)));
    let mut query = of_app();
    if let Some(id) = before {
        let Some(last) = of_app().filter(C_::Id.eq(id)).one(db).await? else {
            return Ok(None);
        };
        query = query.filter(
            Condition::any().add(C_::CreatedAt.lt(last.created_at)).add(
                Condition::all()
                    .add(C_::CreatedAt.eq(last.created_at))
                    .add(C_::Id.lt(last.id)),
            ),
        );
    }
    let rows = query
        .order_by_desc(C_::CreatedAt)
        .order_by_desc(C_::Id)
        .limit(limit)
        .all(db)
        .await?;
    Ok(Some(rows.iter().map(done_json).collect()))
}

/// How many things were done since `since`.
///
/// # Errors
/// A failed statement.
pub async fn done_since<C: ConnectionTrait>(
    db: &C,
    app: &str,
    since: OffsetDateTime,
) -> Result<i64, DbErr> {
    use activity_logs::Column as C_;
    let count: Option<i64> = activity_logs::Entity::find()
        .select_only()
        .expr(C_::Id.count())
        .filter(C_::ActivityType.eq(did_type(app)))
        .filter(C_::CreatedAt.gte(weldsuite_db::utc_timestamp(since)))
        .into_tuple()
        .one(db)
        .await?;
    Ok(count.unwrap_or(0))
}

/// What taking a row back needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Undo {
    pub what: String,
    pub entity_id: Option<String>,
    pub data: Value,
}

/// Whether a row can be taken back.
#[derive(Debug, Clone, PartialEq)]
pub enum TakeBack {
    /// No such row of this app.
    Unknown,
    /// It can't be taken back, or it already was.
    Closed,
    Open(Undo),
}

/// Marks a row as taken back and says what that needs, in the caller's
/// transaction (a refused undo rolls the mark back).
///
/// # Errors
/// A failed statement.
pub async fn take_back<C: ConnectionTrait>(
    db: &C,
    app: &str,
    id: &str,
    user_id: &str,
) -> Result<TakeBack, DbErr> {
    use activity_logs::Column as C_;
    let row = activity_logs::Entity::find_by_id(id)
        .filter(C_::ActivityType.eq(did_type(app)))
        .lock_exclusive()
        .one(db)
        .await?;
    let Some(row) = row else {
        return Ok(TakeBack::Unknown);
    };
    let Some(Value::Object(mut meta)) = row.metadata else {
        return Ok(TakeBack::Closed);
    };
    let data = meta.get("undo").cloned().unwrap_or(Value::Null);
    if data.is_null() || meta.get("undoneAt").is_some_and(|at| !at.is_null()) {
        return Ok(TakeBack::Closed);
    }
    let what = meta["what"].as_str().unwrap_or_default().to_owned();
    let now = weldsuite_events::iso_timestamp(OffsetDateTime::now_utc());
    meta.insert("undoneAt".to_owned(), json!(now));
    meta.insert("undoneBy".to_owned(), json!(user_id));
    activity_logs::Entity::update_many()
        .col_expr(C_::Metadata, Expr::value(Value::Object(meta)))
        .filter(C_::Id.eq(id))
        .exec(db)
        .await?;
    Ok(TakeBack::Open(Undo {
        what,
        entity_id: row.entity_id,
        data,
    }))
}

/// Takes the mark of [`take_back`] off again, for a reversal that is refused
/// after its transaction (it changes more than this database).
///
/// # Errors
/// A failed statement.
pub async fn reopen<C: ConnectionTrait>(db: &C, app: &str, id: &str) -> Result<(), DbErr> {
    use activity_logs::Column as C_;
    activity_logs::Entity::update_many()
        .col_expr(
            C_::Metadata,
            Expr::cust("metadata - 'undoneAt' - 'undoneBy'"),
        )
        .filter(C_::ActivityType.eq(did_type(app)))
        .filter(C_::Id.eq(id))
        .exec(db)
        .await?;
    Ok(())
}

// ── What people answered ────────────────────────────────────────────────────

/// An answer to a question.
#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub how: String,
    /// It is asked again from then on.
    pub until: Option<OffsetDateTime>,
}

/// Remembers how `question` was answered.
///
/// # Errors
/// A failed statement.
pub async fn answer<C: ConnectionTrait>(
    db: &C,
    app: &str,
    question: &str,
    user_id: &str,
    answer: &Answer,
) -> Result<(), DbErr> {
    let row = activity_logs::ActiveModel {
        id: Set(generate_id("act")),
        created_at: Set(utc_now()),
        activity_type: Set(answer_type(app)),
        user_id: Set(Some(user_id.to_owned())),
        description: Set(Some(question.to_owned())),
        metadata: Set(Some(json!({
            "how": answer.how,
            "until": answer.until.map(weldsuite_events::iso_timestamp),
        }))),
        ..Default::default()
    };
    activity_logs::Entity::insert(row)
        .exec_without_returning(db)
        .await?;
    Ok(())
}

/// Forgets the answers to `question`, so it is asked again.
///
/// # Errors
/// A failed statement.
pub async fn forget<C: ConnectionTrait>(db: &C, app: &str, question: &str) -> Result<(), DbErr> {
    use activity_logs::Column as C_;
    activity_logs::Entity::delete_many()
        .filter(C_::ActivityType.eq(answer_type(app)))
        .filter(C_::Description.eq(question))
        .exec(db)
        .await?;
    Ok(())
}

/// The questions that are not to be asked now, with their last answer.
///
/// # Errors
/// A failed statement.
pub async fn answered<C: ConnectionTrait>(
    db: &C,
    app: &str,
    now: OffsetDateTime,
) -> Result<HashMap<String, Answer>, DbErr> {
    use activity_logs::Column as C_;
    let rows: Vec<(Option<String>, Option<Value>)> = activity_logs::Entity::find()
        .select_only()
        .columns([C_::Description, C_::Metadata])
        .filter(C_::ActivityType.eq(answer_type(app)))
        .filter(C_::CreatedAt.gte(weldsuite_db::utc_timestamp(now - ANSWERS_KEPT)))
        .order_by_asc(C_::CreatedAt)
        .order_by_asc(C_::Id)
        .into_tuple()
        .all(db)
        .await?;
    // Oldest first, so the last answer to a question stays.
    let mut answers = HashMap::new();
    for (question, meta) in rows {
        let (Some(question), Some(meta)) = (question, meta) else {
            continue;
        };
        let until = meta["until"].as_str().and_then(|at| {
            OffsetDateTime::parse(at, &time::format_description::well_known::Rfc3339).ok()
        });
        answers.insert(
            question,
            Answer {
                how: meta["how"].as_str().unwrap_or_default().to_owned(),
                until,
            },
        );
    }
    answers.retain(|_, answer| answer.until.is_none_or(|until| until > now));
    Ok(answers)
}

#[cfg(test)]
mod tests {
    use super::*;

    static SHAPE: Shape = Shape {
        app: "weldstash",
        tasks: &[
            Task {
                key: "smallCounts",
                auto: true,
            },
            Task {
                key: "oldestFirst",
                auto: false,
            },
        ],
        limits: &[Limit {
            key: "countValue",
            default: 10.0,
            max: 1000.0,
        }],
        areas: &["stock", "buying"],
        fallback_days: 2,
    };

    fn patch(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(fields) => fields,
            _ => Map::new(),
        }
    }

    #[test]
    fn a_patch_changes_only_what_it_names() {
        let settings = Settings::new(&SHAPE)
            .changed(
                &SHAPE,
                &patch(json!({
                    "tasks": { "oldestFirst": "auto" },
                    "limits": { "countValue": 25 },
                    "people": { "stock": ["user_1", " user_1 ", "user_2"] },
                })),
            )
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(settings.does("smallCounts") && settings.does("oldestFirst"));
        assert!((settings.limit("countValue") - 25.0).abs() < f64::EPSILON);
        assert_eq!(settings.people("stock"), ["user_1", "user_2"]);
        assert_eq!(settings.people("buying"), Vec::<String>::new());
        assert_eq!(settings.fallback_days, 2);
        // Stored and read back it is the same.
        assert_eq!(Settings::of(&SHAPE, Some(&settings.to_json())), settings);
    }

    #[test]
    fn refuses_what_the_app_does_not_have() {
        for bad in [
            json!({ "tasks": { "orderAlone": "auto" } }),
            json!({ "tasks": { "smallCounts": "always" } }),
            json!({ "limits": { "countValue": 5000 } }),
            json!({ "limits": { "countValue": -1 } }),
            json!({ "people": { "stock": "user_1" } }),
            json!({ "fallbackDays": 90 }),
            json!({ "tasks": [] }),
            json!({ "nonsense": true }),
        ] {
            assert!(
                Settings::new(&SHAPE)
                    .changed(&SHAPE, &patch(bad.clone()))
                    .is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn an_unusable_part_leaves_the_rest() {
        let stored = json!({
            "tasks": { "smallCounts": "ask", "gone": "auto" },
            "limits": { "countValue": "much" },
            "fallbackDays": 5,
        });
        let settings = Settings::of(&SHAPE, Some(&stored));
        assert!(!settings.does("smallCounts"));
        assert!((settings.limit("countValue") - 10.0).abs() < f64::EPSILON);
        assert_eq!(settings.fallback_days, 5);
    }

    #[test]
    fn who_is_asked() {
        let settings = Settings::new(&SHAPE)
            .changed(&SHAPE, &patch(json!({ "people": { "stock": ["user_1"] } })))
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(settings.asks("stock", "user_1", Duration::ZERO));
        assert!(!settings.asks("stock", "user_2", Duration::days(1)));
        assert!(settings.asks("stock", "user_2", Duration::days(3)));
        assert!(settings.asks("buying", "user_2", Duration::ZERO));
    }
}
