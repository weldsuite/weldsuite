//! The plain object groups: list with equality and `like` filters, the live
//! row, create as `{ ...body, id, createdAt, updatedAt }`, update as
//! `{ ...body, updatedAt }` on the live row (404 when none), soft delete, and
//! the same small event data on each (`routes/v1/goals/index.ts` and the
//! groups written like it). What a group does beyond that is a [`Prepare`]
//! hook on the values.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::routing::{MethodRouter, get, post};
use http::HeaderMap;
use sea_orm::TransactionTrait;
use serde_json::{Map, Value};
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_core_domain::plan_counts::Count;
use weldsuite_core_domain::plan_history::History;
use weldsuite_db::orm;
use weldsuite_flow_domain::baselines::moves_agreed_budget;
use weldsuite_kit::id::generate_id;
use weldsuite_schema::tenant::chat_messages;

use crate::chat_access::ChatObject;
use crate::crud::{
    Answer, Caller, Fail, created, dates, flag, list_query, live_or_404, no_content, now, ok, pick,
    soft_delete, text, to_date, with_id, with_updated,
};
use crate::list::{Filter, list_page_mapped};
use crate::person_access::{self, Act, HiddenRates};
use crate::session::{conflict, not_found, require_scope};
use crate::table::Table;
use crate::zod::{self, Parsed, Z};
use crate::{ExternalApiState, plan_history, room_for_one_more};

/// A value a [`Prepare`] hook writes where the new row's id belongs (it is
/// generated after the hook runs).
pub(crate) const ID_PLACEHOLDER: &str = "\u{0}id\u{0}";

/// A list filter: the query key, and how it filters.
#[derive(Debug, Clone, Copy)]
pub(crate) enum F {
    /// The search text when set, which the group's filter matches with
    /// [`crate::list::search_any`].
    Search(&'static str),
    /// `eq(column, value)` when set (not empty).
    Eq(&'static str),
    /// `eq(column, flag)` when present.
    Flag(&'static str),
}

/// The properties a [`Prepare`] hook set to a `Date` itself.
pub(crate) type Dates = &'static [&'static str];

/// A route's own step on the values it writes: `create` is true on POST.
/// Answers the properties it set to a `Date`.
pub(crate) type Prepare = fn(&Caller, &mut Map<String, Value>, bool) -> Result<Dates, Fail>;

/// An object group.
pub(crate) struct Simple {
    /// `/goals`.
    pub(crate) path: &'static str,
    /// `goals`: `goals:read` / `goals:write`.
    pub(crate) scope: &'static str,
    pub(crate) table: &'static Table,
    /// The not-found label (`Goal`).
    pub(crate) label: &'static str,
    /// `generateId` prefix.
    pub(crate) prefix: &'static str,
    pub(crate) list: &'static Z,
    pub(crate) create: &'static Z,
    pub(crate) update: &'static Z,
    /// The list's conditions on the table, reading the filters object by
    /// the filters' query keys.
    pub(crate) filter: Filter,
    pub(crate) filters: &'static [F],
    /// `coerceDates`: the body strings written as `Date`s.
    pub(crate) dates: &'static [&'static str],
    /// The created / updated / deleted events, and the row fields their
    /// data carries after `id`.
    pub(crate) events: Option<[EventName; 3]>,
    pub(crate) data: &'static [&'static str],
    /// The deleted event's fields, when not [`Simple::data`].
    pub(crate) deleted_data: Option<&'static [&'static str]>,
    pub(crate) prepare: Option<Prepare>,
    /// Computed counters the list and the detail add (`withProjectStats`).
    pub(crate) stats: Stats,
    /// Whether the writes stamp `updatedAt` (a create always stamps `createdAt`).
    pub(crate) touch: bool,
}

/// The computed stats a group's reads add.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Stats {
    None,
    Project,
    Milestone,
}

/// `requireScope(scope)` for a scope known at run time.
pub(crate) fn scoped<S>(route: MethodRouter<S>, scope: &'static str) -> MethodRouter<S>
where
    S: Clone + Send + Sync + 'static,
{
    route.route_layer(axum::middleware::from_fn_with_state(scope, require_scope))
}

/// Leak a scope name once per group at start-up (`goals:read`).
fn scope_name(scope: &str, access: &str) -> &'static str {
    Box::leak(format!("{scope}:{access}").into_boxed_str())
}

/// Mount `spec`'s five routes.
pub(crate) fn mount(
    router: Router<ExternalApiState>,
    spec: &'static Simple,
) -> Router<ExternalApiState> {
    mount_with(router, spec, None)
}

/// [`mount`], with WeldChat's access rules on the rows (`access`).
pub(crate) fn mount_with(
    router: Router<ExternalApiState>,
    spec: &'static Simple,
    access: Option<ChatObject>,
) -> Router<ExternalApiState> {
    let read = scope_name(spec.scope, "read");
    let write = scope_name(spec.scope, "write");
    let collection = scoped(
        get(
            move |State(state): State<ExternalApiState>,
                  caller: Caller,
                  RawQuery(raw): RawQuery| list(spec, access, state, caller, raw),
        ),
        read,
    )
    .merge(scoped(
        post(
            move |State(state): State<ExternalApiState>,
                  caller: Caller,
                  headers: HeaderMap,
                  body: Bytes| { create(spec, access, state, caller, headers, body) },
        ),
        write,
    ));
    let item = scoped(
        get(move |caller: Caller, Path(id): Path<String>| detail(spec, access, caller, id)),
        read,
    )
    .merge(scoped(
        axum::routing::patch(
            move |State(state): State<ExternalApiState>,
                  caller: Caller,
                  Path(id): Path<String>,
                  headers: HeaderMap,
                  body: Bytes| {
                update(spec, access, state, caller, id, headers, body)
            },
        )
        .delete(
            move |State(state): State<ExternalApiState>, caller: Caller, Path(id): Path<String>| {
                remove(spec, access, state, caller, id)
            },
        ),
        write,
    ));
    router
        .route(spec.path, collection)
        .route(&format!("{}/{{id}}", spec.path), item)
}

/// The filters object (`{ key: value | null }`) of a parsed list query, which
/// the group's [`Simple::filter`] reads.
pub(crate) fn filters(spec_filters: &[F], parsed: &Parsed) -> Value {
    let mut out = Map::new();
    for filter in spec_filters {
        let (key, value) = match *filter {
            F::Search(key) | F::Eq(key) => (key, text(parsed, key)),
            F::Flag(key) => (key, flag(parsed, key)),
        };
        out.insert(key.to_owned(), value);
    }
    Value::Object(out)
}

async fn list(
    spec: &'static Simple,
    access: Option<ChatObject>,
    state: ExternalApiState,
    caller: Caller,
    raw: Option<String>,
) -> Answer {
    let q = zod::query(spec.list, raw.as_deref())?;
    let filters = filters(spec.filters, &q);
    if let Some(access) = access {
        let mut condition = (spec.filter)(&filters).add(access.listed(&caller, &q).await?);
        if access == ChatObject::Messages {
            let history = plan_history(&state, &caller).await;
            condition = condition
                .add_option(history.shown(History::Chat, chat_messages::Column::CreatedAt));
        }
        let page = list_query(&q);
        let map = |row| spec.table.js(row);
        return Ok(list_page_mapped(&caller.db, &spec.table.entity, condition, &page, map).await?);
    }
    let mut condition =
        (spec.filter)(&filters).add_option(person_access::listed(&caller, spec.scope).await?);
    if spec.scope == "task_comments" {
        condition = condition.add(crate::flow::comments_open_to(&caller));
    }
    if spec.stats != Stats::None {
        return crate::flow::decorated_page(&caller, spec, &q, condition).await;
    }
    let hidden = HiddenRates::of(&caller, spec.scope).await?;
    let map = |row| {
        let mut row = spec.table.js(row);
        if let Some(hidden) = &hidden {
            hidden.hide(&mut row);
        }
        named(spec, row)
    };
    let page = list_query(&q);
    Ok(list_page_mapped(&caller.db, &spec.table.entity, condition, &page, map).await?)
}

/// The row as `/v1` documents it, where its names differ from the columns'.
fn named(spec: &Simple, mut row: Value) -> Value {
    if spec.scope == "project_messages" {
        crate::flow::message_names(&mut row);
    }
    row
}

async fn detail(
    spec: &'static Simple,
    access: Option<ChatObject>,
    caller: Caller,
    id: String,
) -> Answer {
    if let Some(access) = access {
        let row = live_or_404(&caller.db, spec.table, spec.label, &id).await?;
        access.read(&caller, spec.label, &row).await?;
        return ok(row);
    }
    person_access::guard(&caller, spec.scope, spec.label, &id, Act::Read).await?;
    if spec.scope == "task_comments" {
        crate::flow::guard_comment(&caller, &id).await?;
    }
    let mut row = live_or_404(&caller.db, spec.table, spec.label, &id).await?;
    if let Some(hidden) = HiddenRates::of(&caller, spec.scope).await? {
        hidden.hide(&mut row);
    }
    let mut rows = crate::flow::decorate(&caller.db, spec.stats, vec![named(spec, row)]).await?;
    ok(rows.pop().unwrap_or(Value::Null))
}

/// `coerceDates(values)`: each listed string as a `Date`; the properties
/// that hold one.
pub(crate) fn coerce_dates(
    values: &mut Map<String, Value>,
    fields: &'static [&'static str],
) -> Result<Vec<&'static str>, Fail> {
    let mut out = Vec::new();
    for field in fields {
        if let Some(Value::String(text)) = values.get(*field).cloned() {
            values.insert((*field).to_owned(), to_date(&text)?);
            out.push(*field);
        }
    }
    Ok(out)
}

fn event_data(spec: &Simple, id: &str, row: &Value) -> Value {
    pick(id, row, spec.data)
}

async fn create(
    spec: &'static Simple,
    access: Option<ChatObject>,
    state: ExternalApiState,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(spec.create, &headers, &body)?;
    let mut body = parsed.body.clone();
    if spec.scope == "task_comments" {
        crate::flow::guard_comment_task(&caller, &body).await?;
    }
    person_access::write(&caller, spec.scope, &mut body, None).await?;
    if let Some(access) = access {
        access.create(&caller, &mut body).await?;
    }
    if spec.scope == "social_accounts" {
        room_for_one_more(&state, &caller, Count::SocialProfiles).await?;
    }
    let set = match spec.prepare {
        Some(prepare) => prepare(&caller, &mut body, true)?,
        None => &[],
    };
    let mut own = coerce_dates(&mut body, spec.dates)?;
    own.extend_from_slice(set);
    let mut stamps = None;
    if spec.scope == "sprints" {
        crate::flow::sprint_needs_project(&body)?;
        let (sprint, dates) = crate::flow::stamp_sprint(&caller.db, None, &mut body).await?;
        own.extend_from_slice(dates);
        stamps = Some(sprint);
    }
    let stamp = now();
    let id = generate_id(spec.prefix);
    for value in body.values_mut() {
        if value.as_str() == Some(ID_PLACEHOLDER) {
            *value = Value::String(id.clone());
        }
    }
    let mut values = with_id(&body, &id, &stamp);
    if !spec.touch {
        values.remove("updatedAt");
    }
    own.extend(["createdAt", "updatedAt"]);
    let dates = dates(&parsed, &own);
    let row = if let Some(access) = access {
        let tx = orm(&caller.db).begin().await?;
        let row = spec.table.insert_on(&tx, &values, &dates).await?;
        access.created(&tx, &caller, &id).await?;
        tx.commit().await?;
        row
    } else {
        spec.table.insert(&caller.db, &values, &dates).await?
    };
    if let Some([created_event, _, _]) = spec.events {
        caller.publish(
            &state.events,
            created_event,
            &id,
            event_data(spec, &id, &row),
        );
    }
    if let Some(stamps) = stamps {
        crate::flow::publish_sprint_stamps(&state, &caller, &id, &row, stamps);
    }
    if spec.scope == "projects" {
        crate::flow::add_creator(&state, &caller, &id).await;
    }
    created(named(spec, row))
}

async fn update(
    spec: &'static Simple,
    access: Option<ChatObject>,
    state: ExternalApiState,
    caller: Caller,
    id: String,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(spec.update, &headers, &body)?;
    let mut body = parsed.body.clone();
    person_access::guard(&caller, spec.scope, spec.label, &id, Act::Update).await?;
    person_access::write(&caller, spec.scope, &mut body, Some(&id)).await?;
    if spec.scope == "task_comments" {
        crate::flow::guard_comment(&caller, &id).await?;
        crate::flow::guard_comment_task(&caller, &body).await?;
    }
    if let Some(access) = access {
        let row = live_or_404(&caller.db, spec.table, spec.label, &id).await?;
        let writes = access.update(&caller, spec.label, &row, &mut body).await?;
        if !writes {
            return ok(row);
        }
    }
    if spec.scope == "projects" && moves_agreed_budget(&caller.db, &id, &body).await? {
        return Err(conflict(
            "This budget is agreed in a baseline. Change it with a change request",
        )
        .into());
    }
    let set = match spec.prepare {
        Some(prepare) => prepare(&caller, &mut body, false)?,
        None => &[],
    };
    let mut own = coerce_dates(&mut body, spec.dates)?;
    own.extend_from_slice(set);
    let mut stamps = None;
    if spec.scope == "sprints" {
        let (sprint, dates) = crate::flow::stamp_sprint(&caller.db, Some(&id), &mut body).await?;
        own.extend_from_slice(dates);
        stamps = Some(sprint);
    }
    let values = if spec.touch {
        with_updated(&body, &now())
    } else {
        body
    };
    own.push("updatedAt");
    let row = spec
        .table
        .patch(&caller.db, &id, &values, true, &dates(&parsed, &own))
        .await?
        .ok_or_else(|| not_found(spec.label, &id))?;
    if let Some([_, updated_event, _]) = spec.events {
        caller.publish(
            &state.events,
            updated_event,
            &id,
            event_data(spec, &id, &row),
        );
    }
    if let Some(stamps) = stamps {
        crate::flow::publish_sprint_stamps(&state, &caller, &id, &row, stamps);
    }
    ok(named(spec, row))
}

async fn remove(
    spec: &'static Simple,
    access: Option<ChatObject>,
    state: ExternalApiState,
    caller: Caller,
    id: String,
) -> Answer {
    if let Some(access) = access {
        let row = live_or_404(&caller.db, spec.table, spec.label, &id).await?;
        access.remove(&caller, spec.label, &row).await?;
    }
    person_access::guard(&caller, spec.scope, spec.label, &id, Act::Delete).await?;
    if spec.scope == "task_comments" {
        crate::flow::guard_comment(&caller, &id).await?;
    }
    if spec.scope == "sprints" {
        return crate::flow::remove_sprint(&state, &caller, &id).await;
    }
    let removed = if spec.table.soft_delete {
        soft_delete(&caller.db, spec.table, &id).await?
    } else {
        spec.table.delete(&caller.db, &id).await?
    };
    let row = removed.ok_or_else(|| not_found(spec.label, &id))?;
    if let Some([_, _, deleted_event]) = spec.events {
        caller.publish(
            &state.events,
            deleted_event,
            &id,
            pick(&id, &row, spec.deleted_data.unwrap_or(spec.data)),
        );
    }
    no_content()
}
