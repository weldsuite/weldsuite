//! `/api/crm-signals`: the WeldCRM Inbox (ADR CRM-010), on
//! [`weldsuite_crm_domain::signals`]. Rust only.
//!
//! A member sees the signals about companies and people they may open, from
//! sources they may read, and handles them when they may change the record.
//! Handling records what they did; the email, task or call itself goes
//! through its own app, by the member.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::permission_keys as keys;
use weldsuite_crm_domain::signals::list::{self, Access, Filter, View, Viewer};
use weldsuite_crm_domain::signals::store::{self, Change, Handling};
use weldsuite_crm_domain::signals::{Action, Kind, load_settings};
use weldsuite_kit::validation::{Format, Issues, Presence, Text, js_date_parse, query_values};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::tenant::crm_signals::Model;

use crate::{Answer, Caller, CrmState, Refusal, answer, page, validate};

const LOG: &str = "crm-signals";
/// The furthest a signal can be snoozed.
const MAX_SNOOZE: Duration = Duration::days(90);
const PAGE_SIZE: f64 = 25.0;
const MAX_PAGE_SIZE: f64 = 100.0;

fn viewer(caller: &Caller) -> Viewer {
    let access = |read: &str, all: &str| match (caller.can(read), caller.can(all)) {
        (false, _) => Access::None,
        (true, false) => Access::Own,
        (true, true) => Access::All,
    };
    Viewer {
        user_id: caller.user_id.clone(),
        companies: access(keys::COMPANIES_READ, keys::COMPANIES_SCOPE_ALL),
        people: access(keys::PEOPLE_READ, keys::PEOPLE_SCOPE_ALL),
        may_update_companies: caller.can(keys::COMPANIES_UPDATE),
        may_update_people: caller.can(keys::PEOPLE_UPDATE),
        invoices: Access::when(caller.can(keys::INVOICES_READ)),
        envelopes: access(keys::SIGN_ENVELOPES_READ, keys::SIGN_ENVELOPES_MANAGE),
        replies: Access::when(caller.can(keys::REACH_INBOX_READ)),
        conversations: Access::when(caller.can(keys::CONVERSATIONS_READ)),
        usage: Access::when(caller.can(keys::PANEL_PEOPLE_READ)),
        deals: access(keys::OPPORTUNITIES_READ, keys::OPPORTUNITIES_SCOPE_ALL),
    }
}

/// `?view=open|snoozed|done&kind=…&rule=…&owner=me&limit=…&cursor=…`.
struct ListQuery {
    filter: Filter,
    limit: u64,
    cursor: Option<String>,
}

fn list_query(raw: Option<&str>) -> Answer<ListQuery> {
    let query = &query_values(raw);
    let mut issues = Issues::default();
    let kinds = [Kind::NAMES, &[Kind::Rule.as_str()]].concat();
    let parsed = {
        let mut one_of = |key: &str, options: &[&str]| {
            issues
                .choice(query, key, Presence::Optional, options)
                .into_option()
        };
        let view = one_of("view", View::NAMES);
        let kind = one_of("kind", &kinds);
        let owner = one_of("owner", &["me"]);
        let limit = query
            .get("limit")
            .and_then(Value::as_str)
            .and_then(|limit| limit.parse::<f64>().ok())
            .filter(|limit| *limit >= 1.0)
            .unwrap_or(PAGE_SIZE)
            .min(MAX_PAGE_SIZE);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // 1 to 100
        let limit = limit as u64;
        ListQuery {
            filter: Filter {
                view: view.and_then(|v| View::parse(&v)).unwrap_or_default(),
                kind: kind.and_then(|k| Kind::parse(&k)),
                rule: query
                    .get("rule")
                    .and_then(Value::as_str)
                    .filter(|rule| !rule.is_empty())
                    .map(str::to_owned),
                mine: owner.is_some(),
            },
            limit,
            cursor: query
                .get("cursor")
                .and_then(Value::as_str)
                .map(str::to_owned),
        }
    };
    issues
        .finish()
        .map_err(|invalid| Refusal::Response(Box::new(invalid.into_response())))?;
    Ok(parsed)
}

/// `GET /api/crm-signals`.
pub(crate) async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let result = async {
        let query = list_query(query.as_deref())?;
        let settings = load_settings(&caller.db).await?;
        let found = list::list(
            &caller.db,
            &viewer(&caller),
            &settings,
            &query.filter,
            query.limit,
            query.cursor.as_deref(),
            OffsetDateTime::now_utc(),
        )
        .await?;
        let more = found.cursor.is_some();
        let total = i64::try_from(found.total).unwrap_or(i64::MAX);
        Ok(page(found.rows, total, more, found.cursor))
    }
    .await;
    answer(result, LOG, "Failed to list signals")
}

/// `GET /api/crm-signals/count`: the open signals, for the sidebar's badge.
pub(crate) async fn count(caller: Caller) -> Response {
    let result = async {
        let settings = load_settings(&caller.db).await?;
        let open = list::count(
            &caller.db,
            &viewer(&caller),
            &settings,
            &Filter::default(),
            OffsetDateTime::now_utc(),
        )
        .await?;
        Ok(Data(json!({ "open": open })).into_response())
    }
    .await;
    answer(result, LOG, "Failed to count signals")
}

/// The signal, if the caller may see and handle it.
async fn handleable(
    caller: &Caller,
    viewer: &Viewer,
    id: &str,
    now: OffsetDateTime,
) -> Answer<Model> {
    let Some(row) = list::find(&caller.db, viewer, id, now).await? else {
        return Err(ApiError::not_found("Signal", Some(id)).into());
    };
    if !list::may_handle(&caller.db, viewer, &row).await? {
        return Err(ApiError::forbidden().into());
    }
    Ok(row)
}

/// Publishes the change and answers the signal as it is now; `None` is a
/// signal that is no longer open.
async fn changed(
    state: &CrmState,
    caller: &Caller,
    viewer: &Viewer,
    change: Option<Change>,
) -> Answer {
    let Some(change) = change else {
        return Err(ApiError::conflict("This signal is no longer open").into());
    };
    let data = change.event_data();
    caller.publish(state, change.event(), &change.row.id, &data);
    let signal = list::describe_one(&caller.db, viewer, change.row).await?;
    Ok(Data(signal).into_response())
}

/// `POST /api/crm-signals/:id/act` `{ action }`: what the member did.
pub(crate) async fn act(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let action = validate(&headers, &body, |issues, fields| {
            issues
                .choice(fields, "action", Presence::Required, Action::NAMES)
                .into_option()
                .and_then(|name| Action::parse(&name))
        })?
        .ok_or_else(ApiError::internal)?;
        handled(&state, &caller, &id, Handling::Acted(action)).await
    }
    .await;
    answer(result, LOG, "Failed to update the signal")
}

/// `POST /api/crm-signals/:id/dismiss`.
pub(crate) async fn dismiss(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = handled(&state, &caller, &id, Handling::Dismissed).await;
    answer(result, LOG, "Failed to dismiss the signal")
}

async fn handled(state: &CrmState, caller: &Caller, id: &str, handling: Handling) -> Answer {
    let now = OffsetDateTime::now_utc();
    let viewer = viewer(caller);
    let row = handleable(caller, &viewer, id, now).await?;
    let change = store::handle(&caller.db, &row.id, handling, &caller.user_id, now).await?;
    changed(state, caller, &viewer, change).await
}

/// `POST /api/crm-signals/:id/snooze` `{ until }`.
pub(crate) async fn snooze(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let now = OffsetDateTime::now_utc();
        let until = validate(&headers, &body, |issues, fields| {
            let rules = Text {
                format: Some(Format::Datetime),
                ..Text::default()
            };
            issues
                .text_with(fields, "until", Presence::Required, rules)
                .into_option()
                .and_then(|at| js_date_parse(&at))
        })?;
        let until = until.map_or(now, |millis| {
            OffsetDateTime::UNIX_EPOCH + Duration::seconds_f64(millis / 1000.0)
        });
        if until <= now || until > now + MAX_SNOOZE {
            return Err(ApiError::bad_request(
                "A signal can be snoozed until a time in the next 90 days",
            )
            .into());
        }
        let viewer = viewer(&caller);
        let row = handleable(&caller, &viewer, &id, now).await?;
        let change = store::snooze(&caller.db, &row, until, now).await?;
        changed(&state, &caller, &viewer, change).await
    }
    .await;
    answer(result, LOG, "Failed to snooze the signal")
}

/// `POST /api/crm-signals/:id/mute`: no more usage signals about this person,
/// because they objected. Reopening the signal takes it back.
pub(crate) async fn mute(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let now = OffsetDateTime::now_utc();
        let viewer = viewer(&caller);
        let row = handleable(&caller, &viewer, &id, now).await?;
        let usage = Kind::parse(&row.kind).is_some_and(Kind::is_usage);
        if !usage || row.person_id.is_none() {
            return Err(ApiError::bad_request(
                "Only usage signals about a person can be turned off",
            )
            .into());
        }
        let mut changes = store::mute(&caller.db, &row, &caller.user_id, now)
            .await?
            .into_iter();
        let muted = changes.next();
        for other in changes {
            caller.publish(&state, other.event(), &other.row.id, &other.event_data());
        }
        changed(&state, &caller, &viewer, muted).await
    }
    .await;
    answer(result, LOG, "Failed to turn off signals about this person")
}

/// `POST /api/crm-signals/:id/reopen`: undo.
pub(crate) async fn reopen(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let now = OffsetDateTime::now_utc();
        let viewer = viewer(&caller);
        let row = handleable(&caller, &viewer, &id, now).await?;
        let Some(change) = store::reopen(&caller.db, &row, now).await? else {
            return Err(ApiError::conflict("There is already a newer signal about this").into());
        };
        changed(&state, &caller, &viewer, Some(change)).await
    }
    .await;
    answer(result, LOG, "Failed to reopen the signal")
}
