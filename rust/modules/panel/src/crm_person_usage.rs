//! `GET /api/panel/crm-links/people/:crmPersonId/usage?timezone` (ADR
//! PANEL-017): how a WeldCRM person uses the product, for the "Product
//! usage" tab on the person and the visits in their Activity timeline. For
//! each of the person's tracked users, over the last 26 weeks:
//! events per day, totals, the most viewed pages, the most used events and
//! the latest visits.
//!
//! It opens like the person card (`panel_people:read` or `people:read`, and
//! a person the caller can see). Whether a visit was recorded is only told
//! with `panel_recordings:read`. Unlike the card, a failing engine fails the
//! whole answer: an empty chart would read as "never used it".

use std::collections::HashMap;

use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::permission_keys::PANEL_RECORDINGS_READ;
use weldsuite_kit::Data;
use weldsuite_panel_domain::query::person_usage::{person_usage_queries, person_usage_range};
use weldsuite_panel_domain::query::time::{bucket_label, local_day};
use weldsuite_panel_domain::query::{Row, Runner};
use weldsuite_panel_domain::schemas::Interval;
use weldsuite_permissions::Permissions;
use weldsuite_zod::{Keys, S, Z};

use crate::crm_links::{FoundPerson, MAX_PROJECTS, open_crm_person, people_of, require_state};
use crate::projects::live_project_names;
use crate::query::QueryDeps;
use crate::recordings::{
    Failure, js_number, number_of, overrides, session_context, sessions_rows, sessions_spec,
    text_of,
};
use crate::{Caller, PanelState};

/// Visits per user, newest first.
const USAGE_SESSIONS: i64 = 50;
/// Users read at once: each sends several statements to an engine that has a
/// few slots for the whole process.
const PEOPLE_AT_ONCE: usize = 2;

/// `panelCrmPersonUsageQuerySchema`.
const USAGE_QUERY: Z = Z::Obj(
    &[(
        "timezone",
        Z::Def(&Z::Str(&[S::Min(1, None), S::Max(64, None)]), "\"UTC\""),
    )],
    Keys::Strip,
);

/// `{ <key>, count }` of a page's or event's row.
fn counted(rows: &[Row], key: &str) -> Vec<Value> {
    rows.iter()
        .map(|row| {
            let mut entry = Map::new();
            entry.insert(key.to_owned(), json!(text_of(row.get("name"))));
            entry.insert("count".to_owned(), js_number(number_of(row.get("n"))));
            Value::Object(entry)
        })
        .collect()
}

/// `PanelCrmVisitDto`: a session without what only the recordings page shows.
fn visit(session: &Value, can_watch: bool) -> Value {
    json!({
        "sessionId": session["sessionId"],
        "startedAt": session["startedAt"],
        "durationSeconds": session["durationSeconds"],
        "pageviews": session["pageviews"],
        "entryPage": session["entryPage"],
        "hasRecording": can_watch && session["hasRecording"] == true,
    })
}

/// `PanelCrmPersonUsageProfileDto`.
async fn usage_of(
    deps: &QueryDeps,
    entry: &FoundPerson,
    project_name: Option<&String>,
    timezone: &str,
    can_watch: bool,
) -> Result<Value, Failure> {
    let user_id = entry.person.user_id.as_str();
    let ctx = session_context(deps, &entry.project_id, Map::new()).await?;
    let engine = deps.engine()?;
    let range = person_usage_range(&ctx, timezone)?;
    let from = local_day(range.from, timezone)?;
    let to = local_day(range.now, timezone)?;
    let queries = person_usage_queries(&ctx, &range, user_id)?;
    let spec = sessions_spec(
        &entry.project_id,
        overrides([
            ("distinctId", json!(user_id)),
            ("limit", json!(USAGE_SESSIONS)),
            ("timezone", json!(timezone)),
            ("dateRange", json!({ "from": from, "to": to })),
        ]),
    )?;
    let runner = Runner::new(&engine);
    let (rows, sessions) = futures_util::try_join!(
        async { Ok(runner.run(&queries).await?) },
        sessions_rows(&spec, &ctx, &engine)
    )?;
    let rows_of = |index: usize| rows.get(index).map_or(&[][..], Vec::as_slice);
    let days: Vec<Value> = rows_of(0)
        .iter()
        .map(|row| {
            json!({
                "day": bucket_label(row.get("day"), Interval::Day),
                "events": js_number(number_of(row.get("n"))),
            })
        })
        .collect();
    let total = |key: &str| js_number(number_of(rows_of(1).first().and_then(|row| row.get(key))));
    Ok(json!({
        "projectId": entry.project_id,
        "projectName": project_name,
        "source": entry.source.as_str(),
        "person": serde_json::to_value(&entry.person).unwrap_or(Value::Null),
        "from": from,
        "to": to,
        "days": days,
        "eventCount": total("n"),
        "sessionCount": total("sessions"),
        "topPages": counted(rows_of(2), "path"),
        "topEvents": counted(rows_of(3), "name"),
        "visits": sessions.iter().map(|session| visit(session, can_watch)).collect::<Vec<_>>(),
    }))
}

/// `GET /people/:crmPersonId/usage`.
pub(crate) async fn person_usage(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    Path(crm_person_id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Response {
    let parsed = match weldsuite_zod::query(&USAGE_QUERY, raw.as_deref()) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    let timezone = parsed.text("timezone").unwrap_or("UTC");
    let (crm_person, scope) = match open_crm_person(&caller, &permissions, &crm_person_id).await {
        Ok(opened) => opened,
        Err(response) => return *response,
    };
    let can_watch = permissions.has_any(&[PANEL_RECORDINGS_READ]);
    let deps = QueryDeps::new(&caller, &state);
    let answer = async {
        let project_state = require_state(&caller, &state)?;
        let mut projects = live_project_names(&caller.db).await?;
        projects.truncate(MAX_PROJECTS);
        let names: HashMap<String, String> = projects.iter().cloned().collect();
        let found = people_of(
            &caller,
            project_state.as_ref(),
            &projects,
            &crm_person,
            &scope,
        )
        .await?;
        let mut people = Vec::with_capacity(found.len());
        for some in found.chunks(PEOPLE_AT_ONCE) {
            let read = some.iter().map(|entry| {
                let name = names.get(&entry.project_id);
                usage_of(&deps, entry, name, timezone, can_watch)
            });
            people.extend(futures_util::future::try_join_all(read).await?);
        }
        Ok::<_, Failure>(json!({ "people": people }))
    };
    match answer.await {
        Ok(body) => Data(body).into_response(),
        Err(failure) => failure.into_response(),
    }
}
