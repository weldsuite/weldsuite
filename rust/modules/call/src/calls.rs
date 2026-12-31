//! `/api/calls` (`routes/calls`): the `voip_calls` records, newest first,
//! scoped to the caller's own calls without `activities:scope:all`; the
//! dialer creates a call before dialling (gated by the prepaid wallet) and
//! the call's end settles its minutes. A call placed from a WeldDesk
//! conversation (click-to-call) is linked to it and noted on its timeline.

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, Order, PaginatorTrait,
    QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::{CALL_CREATED, CALL_DELETED, CALL_UPDATED};
use weldsuite_core_domain::meters::MeterContext;
use weldsuite_db::{orm, utc_now, utc_timestamp};
use weldsuite_kit::validation::{Presence, Text, js_date_iso, query_values};
use weldsuite_kit::{ApiError, CreditShortfall, Data, List, NoContent, Pagination};
use weldsuite_schema::tenant::{desk_conversations, voip_calls};

use crate::credits;
use crate::desk_phone_messages::post_phone_message;
use crate::livekit_calls::{self, PROVIDER, Plan};
use crate::{CallState, Caller, internal, js, validate};
use crate::{call_recordings, call_transcription};

/// `Date#toISOString()` of a `timestamp` column, as Drizzle reads it.
pub(crate) fn iso_of(at: PrimitiveDateTime) -> String {
    match weldsuite_schema::js::timestamp::serialize(&at, serde_json::value::Serializer) {
        Ok(Value::String(text)) => text,
        _ => String::new(),
    }
}

/// An ISO date (`toISOString()`) as `$n::timestamp` reads it; `None` for
/// text Postgres would refuse.
pub(crate) fn timestamp_of(iso: &str) -> Option<PrimitiveDateTime> {
    OffsetDateTime::parse(iso, &Rfc3339).ok().map(utc_timestamp)
}

/// A `voip_calls` row as Drizzle reads it (`numeric` as text).
fn call_json(call: voip_calls::Model) -> Result<Value, DbErr> {
    serde_json::to_value(call).map_err(|error| DbErr::Json(error.to_string()))
}

/// `c.req.query(name)`: the first value of a parameter.
pub(crate) fn query_param(query: &Map<String, Value>, name: &str) -> Option<String> {
    match query.get(name)? {
        Value::Array(values) => values.first().and_then(Value::as_str).map(str::to_owned),
        value => value.as_str().map(str::to_owned),
    }
}

/// The list's conditions, in the order the worker adds them; each is on
/// when its value is set: the scope, status, direction, customer, contact,
/// owner, provider and search (a `like` pattern), then the date range and
/// the keyset cursor.
#[derive(Clone, Default)]
struct Filters {
    values: [Option<String>; 8],
    from: Option<PrimitiveDateTime>,
    to: Option<PrimitiveDateTime>,
    cursor: Option<(PrimitiveDateTime, String)>,
}

impl Filters {
    /// The columns `values[0..7]` compare with.
    const COLUMNS: [voip_calls::Column; 7] = [
        voip_calls::Column::UserId,
        voip_calls::Column::Status,
        voip_calls::Column::Direction,
        voip_calls::Column::CustomerId,
        voip_calls::Column::ContactId,
        voip_calls::Column::UserId,
        voip_calls::Column::Provider,
    ];

    /// Leave out the last condition that is on (the date range counts after
    /// the other filters).
    fn drop_last(&mut self) {
        if self.to.is_some() {
            self.to = None;
        } else if self.from.is_some() {
            self.from = None;
        } else if let Some(last) = self.values.iter_mut().rev().find(|v| v.is_some()) {
            *last = None;
        }
    }

    /// The `where` of the list and its count.
    fn condition(&self) -> Condition {
        let mut all = Condition::all();
        for (column, value) in Self::COLUMNS.iter().zip(&self.values) {
            if let Some(value) = value {
                all = all.add(column.eq(value));
            }
        }
        if let Some(pattern) = &self.values[7] {
            all = all.add(
                Condition::any()
                    .add(voip_calls::Column::FromNumber.ilike(pattern))
                    .add(voip_calls::Column::ToNumber.ilike(pattern))
                    .add(voip_calls::Column::FromNumberFormatted.ilike(pattern))
                    .add(voip_calls::Column::ToNumberFormatted.ilike(pattern))
                    .add(voip_calls::Column::Notes.ilike(pattern)),
            );
        }
        if let Some(from) = self.from {
            all = all.add(voip_calls::Column::InitiatedAt.gte(from));
        }
        if let Some(to) = self.to {
            all = all.add(voip_calls::Column::InitiatedAt.lte(to));
        }
        if let Some((at, id)) = &self.cursor {
            all = all.add(
                Condition::any()
                    .add(voip_calls::Column::InitiatedAt.lt(*at))
                    .add(
                        Condition::all()
                            .add(voip_calls::Column::InitiatedAt.eq(*at))
                            .add(voip_calls::Column::Id.lt(id)),
                    ),
            );
        }
        all
    }
}

/// A date filter as Drizzle binds it; `Err` for an invalid date, which
/// fails the query (`toISOString()` throws, or Postgres refuses the text).
fn date_filter(value: Option<String>) -> Result<Option<PrimitiveDateTime>, ()> {
    match value.filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(text) => js_date_iso(&text)
            .as_deref()
            .and_then(timestamp_of)
            .map(Some)
            .ok_or(()),
    }
}

/// The keyset of the cursor's call: `initiatedAt` (to the millisecond, as
/// the worker reads it) and the id.
async fn cursor_of(
    caller: &Caller,
    id: &str,
) -> Result<Option<(PrimitiveDateTime, String)>, DbErr> {
    let row: Option<(PrimitiveDateTime, String)> = voip_calls::Entity::find()
        .select_only()
        .columns([voip_calls::Column::InitiatedAt, voip_calls::Column::Id])
        .filter(voip_calls::Column::Id.eq(id))
        .limit(1)
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    Ok(row.map(|(at, id)| (utc_timestamp(at.assume_utc()), id)))
}

/// One page of calls (`limit` rows at most) and the count of `counted`.
async fn page(
    caller: &Caller,
    filters: &Filters,
    counted: &Filters,
    limit: u64,
) -> Result<(Vec<Value>, u64), DbErr> {
    let db = orm(&caller.db);
    let rows = voip_calls::Entity::find()
        .filter(filters.condition())
        .order_by(voip_calls::Column::InitiatedAt, Order::Desc)
        .order_by(voip_calls::Column::Id, Order::Desc)
        .limit(limit)
        .all(&db)
        .await?;
    let count = voip_calls::Entity::find()
        .filter(counted.condition())
        .count(&db)
        .await?;
    let rows = rows.into_iter().map(call_json).collect::<Result<_, _>>()?;
    Ok((rows, count))
}

/// `GET /api/calls`: a page of calls (`limit` ≤ 100, default 25), filtered
/// by status, direction, customer, contact, owner, provider, a search and
/// a date range.
#[allow(clippy::too_many_lines)] // the route, step by step
pub(crate) async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query_values(query.as_deref());
    let q = |name: &str| query_param(&query, name);
    let limit = match q("limit").filter(|l| !l.is_empty()) {
        None => Some(25),
        Some(text) => js::parse_int(&text).map(|n| n.min(100)),
    };
    let mut filters = Filters::default();
    filters.values[0] = caller.scope().map(str::to_owned);
    for (index, name) in [
        "status",
        "direction",
        "customerId",
        "contactId",
        "userId",
        "provider",
    ]
    .iter()
    .enumerate()
    {
        filters.values[index + 1] = q(name).filter(|v| !v.is_empty());
    }
    filters.values[7] = q("search")
        .filter(|s| !s.is_empty())
        .map(|s| weldsuite_kit::contains_pattern(&s));
    let (Ok(from), Ok(to)) = (date_filter(q("from")), date_filter(q("to"))) else {
        return internal(&"invalid date", "Failed to list calls");
    };
    filters.from = from;
    filters.to = to;
    let cursor_param = q("cursor").filter(|c| !c.is_empty());
    if let Some(cursor) = &cursor_param {
        match cursor_of(&caller, cursor).await {
            Ok(row) => filters.cursor = row,
            Err(error) => return internal(&error, "Failed to list calls"),
        }
    }
    // The count leaves out the last condition when a cursor was asked for:
    // the keyset one, or, without a cursor row, the last filter.
    let mut count_filters = filters.clone();
    if cursor_param.is_some() {
        if count_filters.cursor.is_some() {
            count_filters.cursor = None;
        } else {
            count_filters.drop_last();
        }
    }
    let Some(limit) = limit else {
        return internal(&"limit is NaN", "Failed to list calls");
    };
    // `limit $n` with `limit + 1`: Postgres refuses a negative one.
    let Ok(fetched) = u64::try_from(limit + 1) else {
        return internal(&"LIMIT must not be negative", "Failed to list calls");
    };
    match page(&caller, &filters, &count_filters, fetched).await {
        Ok((rows, count)) => {
            let wanted = usize::try_from(limit).unwrap_or(0);
            let has_more = i64::try_from(rows.len()).unwrap_or(i64::MAX) > limit;
            let data: Vec<Value> = if has_more {
                rows.into_iter().take(wanted).collect()
            } else {
                rows
            };
            let cursor = if has_more {
                data.last()
                    .and_then(|row| row["id"].as_str())
                    .map(str::to_owned)
            } else {
                None
            };
            List::new(data, Pagination::new(count, has_more, cursor)).into_response()
        }
        Err(error) => internal(&error, "Failed to list calls"),
    }
}

/// `CONTACT_CALL_STATS_MAX_IDS`.
const MAX_CONTACT_IDS: usize = 100;

/// `zValidator('query', contactCallStatsQuerySchema)`: the ids, or Zod's 400.
fn contact_ids(query: &Map<String, Value>) -> Result<Vec<String>, Box<Response>> {
    let invalid = |issues: Vec<Value>| {
        Box::new(
            (
                StatusCode::BAD_REQUEST,
                Json(
                    json!({ "success": false, "error": { "issues": issues, "name": "ZodError" } }),
                ),
            )
                .into_response(),
        )
    };
    let Some(raw) = query_param(query, "contactIds") else {
        return Err(invalid(vec![json!({
            "code": "invalid_type",
            "expected": "string",
            "received": "undefined",
            "path": ["contactIds"],
            "message": "Required",
        })]));
    };
    let mut ids: Vec<String> = Vec::new();
    for id in raw.split(',') {
        let id = weldsuite_kit::validation::js_trim(id);
        if !id.is_empty() && !ids.iter().any(|known| known == id) {
            ids.push(id.to_owned());
        }
    }
    if ids.is_empty() {
        return Err(invalid(vec![json!({
            "code": "too_small",
            "minimum": 1,
            "type": "array",
            "inclusive": true,
            "exact": false,
            "message": "Array must contain at least 1 element(s)",
            "path": ["contactIds"],
        })]));
    }
    if ids.len() > MAX_CONTACT_IDS {
        return Err(invalid(vec![json!({
            "code": "too_big",
            "maximum": MAX_CONTACT_IDS,
            "type": "array",
            "inclusive": true,
            "exact": false,
            "message": format!("Array must contain at most {MAX_CONTACT_IDS} element(s)"),
            "path": ["contactIds"],
        })]));
    }
    let too_long: Vec<Value> = ids
        .iter()
        .enumerate()
        .filter(|(_, id)| id.encode_utf16().count() > 30)
        .map(|(index, _)| {
            json!({
                "code": "too_big",
                "maximum": 30,
                "type": "string",
                "inclusive": true,
                "exact": false,
                "message": "String must contain at most 30 character(s)",
                "path": ["contactIds", index],
            })
        })
        .collect();
    if !too_long.is_empty() {
        return Err(invalid(too_long));
    }
    Ok(ids)
}

/// `GET /api/calls/contact-stats?contactIds=a,b`: calls, inbound and
/// outbound, total time and last call per person, in the caller's scope.
pub(crate) async fn contact_stats(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query_values(query.as_deref());
    let ids = match contact_ids(&query) {
        Ok(ids) => ids,
        Err(response) => return *response,
    };
    match crate::crm::contact_call_stats(&caller.db, &ids, caller.scope()).await {
        Ok(stats) => Data(stats).into_response(),
        Err(error) => internal(&error, "Failed to fetch contact call statistics"),
    }
}

/// `GET /api/calls/:id`.
pub(crate) async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    let mut found = voip_calls::Entity::find().filter(voip_calls::Column::Id.eq(&id));
    if let Some(user) = caller.scope() {
        found = found.filter(voip_calls::Column::UserId.eq(user));
    }
    let found = match found.one(&orm(&caller.db)).await {
        Ok(call) => call.map(call_json).transpose(),
        Err(error) => Err(error),
    };
    match found {
        Ok(Some(row)) => Data(row).into_response(),
        Ok(None) => ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => internal(&error, "Failed to fetch call"),
    }
}

/// `createCallSchema`.
struct NewCall {
    from_number: String,
    to_number: String,
    from_formatted: Option<String>,
    to_formatted: Option<String>,
    customer_id: Option<String>,
    contact_id: Option<String>,
    opportunity_id: Option<String>,
    is_recorded: Option<bool>,
    notes: Option<String>,
    /// Click-to-call from a WeldDesk conversation.
    desk_conversation_id: Option<String>,
}

/// `createCallSchema`.
fn read_new_call(
    issues: &mut weldsuite_kit::validation::Issues,
    fields: &Map<String, Value>,
) -> NewCall {
    let optional = |issues: &mut weldsuite_kit::validation::Issues, key: &str| {
        issues
            .text_with(fields, key, Presence::Optional, Text::default())
            .into_option()
    };
    // The dialer places calls; an incoming one is the media server's to record.
    issues.choice(fields, "direction", Presence::Required, &["outbound"]);
    NewCall {
        from_number: issues
            .text(fields, "fromNumber", Presence::Required, Some(1), None)
            .into_option()
            .unwrap_or_default(),
        to_number: issues
            .text(fields, "toNumber", Presence::Required, Some(1), None)
            .into_option()
            .unwrap_or_default(),
        from_formatted: optional(issues, "fromNumberFormatted"),
        to_formatted: optional(issues, "toNumberFormatted"),
        customer_id: optional(issues, "customerId"),
        contact_id: optional(issues, "contactId"),
        opportunity_id: optional(issues, "opportunityId"),
        is_recorded: issues
            .boolean(fields, "isRecorded", Presence::Optional)
            .into_option(),
        notes: optional(issues, "notes"),
        desk_conversation_id: issues
            .text(
                fields,
                "deskConversationId",
                Presence::Optional,
                Some(1),
                None,
            )
            .into_option(),
    }
}

/// `resolveMetering(env, workspaceId)`: the master database and the
/// workspace's id there, or `None` (unmetered).
pub(crate) async fn metering(
    caller: &Caller,
    state: &CallState,
) -> Option<(weldsuite_db::PgPool, String)> {
    let master = caller.master(state)?;
    match credits::resolve_workspace(&master, &caller.workspace_id).await {
        Ok(Some(id)) => Some((master, id)),
        Ok(None) => {
            tracing::warn!(workspace = %caller.workspace_id, "[call-api/calls] no master workspace, unmetered");
            None
        }
        Err(error) => {
            tracing::warn!(%error, "[call-api/calls] credit metering unavailable");
            None
        }
    }
}

/// Refuses a call at `rate` the workspace can't pay a minute of, from the
/// plan's call minutes or the wallet. An unmetered workspace may call.
async fn can_pay_a_minute(
    state: &CallState,
    caller: &Caller,
    rate: credits::Hundredths,
) -> Result<(), Box<Response>> {
    let required = credits::cost_of(rate, 60);
    if required <= 0 {
        return Ok(());
    }
    let Some((master, workspace)) = metering(caller, state).await else {
        return Ok(());
    };
    let (available, balance) = credits::check(&master, &workspace, required)
        .await
        .map_err(|error| Box::new(internal(&error, "Internal server error")))?;
    if available {
        return Ok(());
    }
    let cache = caller.cache(state);
    let ctx = MeterContext::new(&master, cache.as_ref());
    if credits::included_minutes(ctx, &workspace, rate).await > 0 {
        return Ok(());
    }
    #[allow(clippy::cast_precision_loss)]
    let shortfall = CreditShortfall {
        current_balance: Some(balance as f64),
        required: Some(required as f64),
        shortfall: Some((required - balance) as f64),
    };
    Err(Box::new(
        ApiError::insufficient_credits(Some(shortfall)).into_response(),
    ))
}

/// Whether a call is recorded, from the caller's choice or the number's
/// setting: only when it is switched on. Recording needs a reason and, in
/// many countries, telling the other side, so it is never a silent default.
pub(crate) fn recording_on(choice: Option<bool>) -> bool {
    choice == Some(true)
}

/// The new call's row: `initiated`, now.
async fn insert_call(caller: &Caller, id: &str, data: &NewCall) -> Result<u64, DbErr> {
    let now = utc_now();
    voip_calls::Entity::insert(voip_calls::ActiveModel {
        id: Set(id.to_owned()),
        user_id: Set(caller.user_id.clone()),
        provider: Set(PROVIDER.to_owned()),
        direction: Set("outbound".to_owned()),
        status: Set("initiated".to_owned()),
        from_number: Set(data.from_number.clone()),
        to_number: Set(data.to_number.clone()),
        from_number_formatted: Set(data.from_formatted.clone()),
        to_number_formatted: Set(data.to_formatted.clone()),
        customer_id: Set(data.customer_id.clone()),
        contact_id: Set(data.contact_id.clone()),
        opportunity_id: Set(data.opportunity_id.clone()),
        is_recorded: Set(Some(recording_on(data.is_recorded))),
        notes: Set(data.notes.clone()),
        initiated_at: Set(now),
        created_at: Set(now),
        updated_at: Set(now),
        desk_conversation_id: Set(data.desk_conversation_id.clone()),
        ..Default::default()
    })
    .exec_without_returning(&orm(&caller.db))
    .await
}

/// The new call as it will be placed: from and to as the route settled on
/// them.
fn on_route(data: &mut NewCall, plan: &Plan) {
    data.from_number.clone_from(&plan.from);
    data.to_number.clone_from(&plan.to);
    // Recorded when the dialer asks and the number records on a server
    // that can (`call_recordings`); otherwise not marked recorded, so no
    // recording is promised.
    data.is_recorded = Some(plan.records && recording_on(data.is_recorded));
}

/// `POST /api/calls`: an outbound call's record and room, before the dialer
/// dials. It needs a minute's credits in the wallet (402 otherwise).
pub(crate) async fn create(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let mut data = match validate(&headers, &body, read_new_call) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let plan = match livekit_calls::route(&caller, &state, &data.from_number, &data.to_number).await
    {
        Ok(plan) => plan,
        Err(response) => return *response,
    };
    // A minute at the destination's rate.
    if let Err(response) = can_pay_a_minute(&state, &caller, plan.rate).await {
        return *response;
    }
    on_route(&mut data, &plan);
    // Click-to-call: the conversation the call is placed from must exist.
    if let Some(conversation) = data.desk_conversation_id.as_deref() {
        let found: Result<Option<String>, DbErr> = desk_conversations::Entity::find()
            .select_only()
            .column(desk_conversations::Column::Id)
            .filter(desk_conversations::Column::Id.eq(conversation))
            .limit(1)
            .into_tuple()
            .one(&orm(&caller.db))
            .await;
        match found {
            Ok(Some(_)) => {}
            Ok(None) => {
                return ApiError::not_found("Conversation", Some(conversation)).into_response();
            }
            Err(error) => return internal(&error, "Internal server error"),
        }
    }
    let id = weldsuite_kit::generate_id("vcall");
    match insert_call(&caller, &id, &data).await {
        Ok(_) => {
            caller.publish(
                &state,
                CALL_CREATED,
                &id,
                &json!({ "id": id, "direction": "outbound", "toNumber": data.to_number, "status": "initiated" }),
            );
            if let Some(conversation) = data.desk_conversation_id.as_deref() {
                let org = caller.org();
                post_phone_message(
                    &caller.phone(&state, &org),
                    Some(conversation),
                    format!("Outbound call to {}", data.to_number),
                    json!({ "event": "call_outbound", "callId": id, "userId": caller.user_id }),
                )
                .await;
            }
            let recorded = data.is_recorded == Some(true);
            livekit_calls::open_room(&caller, &state, &id, &plan, recorded).await
        }
        Err(error) => internal(&error, "Failed to create call"),
    }
}

/// A field of `updateCallSchema`: left out, or the value written.
type Change<T> = Option<Option<T>>;

/// What a member may change on a call: its notes and CRM links. What
/// happened on the line (status, times, duration) is the media server's to
/// say (its webhook), so a body's are ignored.
struct CallChanges {
    customer_id: Change<String>,
    contact_id: Change<String>,
    opportunity_id: Change<String>,
    notes: Option<String>,
    /// The fields that were sent, for the answer.
    echo: Map<String, Value>,
}

fn read_changes(
    issues: &mut weldsuite_kit::validation::Issues,
    fields: &Map<String, Value>,
) -> CallChanges {
    let mut echo = Map::new();
    let mut text =
        |issues: &mut weldsuite_kit::validation::Issues, key: &str, presence: Presence| {
            let field = issues.text_with(fields, key, presence, Text::default());
            match field {
                weldsuite_kit::validation::Field::Absent => None,
                weldsuite_kit::validation::Field::Null => {
                    echo.insert(key.to_owned(), Value::Null);
                    Some(None)
                }
                weldsuite_kit::validation::Field::Set(value) => {
                    echo.insert(key.to_owned(), json!(value));
                    Some(Some(value))
                }
            }
        };
    let customer_id = text(issues, "customerId", Presence::Nullish);
    let contact_id = text(issues, "contactId", Presence::Nullish);
    let opportunity_id = text(issues, "opportunityId", Presence::Nullish);
    let notes = text(issues, "notes", Presence::Optional).flatten();
    CallChanges {
        customer_id,
        contact_id,
        opportunity_id,
        notes,
        echo,
    }
}

/// The writes of `PUT /api/calls/:id`: `updatedAt` and the fields sent.
async fn write_call(caller: &Caller, id: &str, changes: &CallChanges) -> Result<(), DbErr> {
    let mut update = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()));
    for (column, change) in [
        (voip_calls::Column::CustomerId, &changes.customer_id),
        (voip_calls::Column::ContactId, &changes.contact_id),
        (voip_calls::Column::OpportunityId, &changes.opportunity_id),
    ] {
        if let Some(value) = change {
            update = update.col_expr(column, Expr::value(value.clone()));
        }
    }
    if let Some(notes) = &changes.notes {
        update = update.col_expr(voip_calls::Column::Notes, Expr::value(notes));
    }
    update
        .filter(voip_calls::Column::Id.eq(id))
        .exec(&orm(&caller.db))
        .await?;
    Ok(())
}

/// `PUT /api/calls/:id`: a call's notes and CRM links.
pub(crate) async fn update(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let changes = match validate(&headers, &body, read_changes) {
        Ok(changes) => changes,
        Err(response) => return *response,
    };
    let status: Result<Option<String>, DbErr> = voip_calls::Entity::find()
        .select_only()
        .column(voip_calls::Column::Status)
        .filter(voip_calls::Column::Id.eq(&id))
        .limit(1)
        .into_tuple()
        .one(&orm(&caller.db))
        .await;
    let status = match status {
        Ok(Some(status)) => status,
        Ok(None) => return ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to update call"),
    };
    if let Err(error) = write_call(&caller, &id, &changes).await {
        return internal(&error, "Failed to update call");
    }
    caller.publish(
        &state,
        CALL_UPDATED,
        &id,
        &json!({ "id": id, "status": status }),
    );
    let mut echo = changes.echo;
    echo.insert("id".to_owned(), json!(id));
    Data(Value::Object(echo)).into_response()
}

/// `DELETE /api/calls/:id`.
pub(crate) async fn remove(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let db = orm(&caller.db);
    let existing: Result<Option<voip_calls::Model>, DbErr> = voip_calls::Entity::find()
        .filter(voip_calls::Column::Id.eq(&id))
        .one(&db)
        .await;
    let call = match existing {
        Ok(Some(call)) => call,
        Ok(None) => return ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to delete call"),
    };
    if let Err(error) = voip_calls::Entity::delete_many()
        .filter(voip_calls::Column::Id.eq(&id))
        .exec(&db)
        .await
    {
        return internal(&error, "Failed to delete call");
    }
    // What the call left: its recording and its transcript.
    call_recordings::delete(&state, &caller.workspace_id, &call).await;
    if let Err(error) = call_transcription::delete(&caller.db, &id).await {
        tracing::warn!(%error, call = id, "[call-api/calls] deleting the call's transcript failed");
    }
    caller.publish(&state, CALL_DELETED, &id, &json!({ "id": id }));
    NoContent.into_response()
}

#[cfg(test)]
mod tests {
    use super::recording_on;

    #[test]
    fn records_only_when_switched_on() {
        assert!(recording_on(Some(true)));
        assert!(!recording_on(Some(false)));
        assert!(!recording_on(None));
    }
}
