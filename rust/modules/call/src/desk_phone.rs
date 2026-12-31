//! `/api/desk/phone`: the WeldDesk phone channel's voice agents and the
//! inbound route of each number. The member's "take calls" switch and the
//! call queue are `desk_phone_softphone` and `desk_phone_queue_routes`.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::VOIP_PHONE_NUMBER_UPDATED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::validation::{Field, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination};
use weldsuite_schema::tenant::{
    desk_phone_routes as routes, desk_voice_agents as agents, helpdesk_departments,
};

use crate::call_audio;
use crate::credits::{self, Rate};
use crate::desk_phone_carrier as carrier;
use crate::desk_phone_schema::{self as schema, Options};
use crate::didww_support;
use crate::{CallState, Caller, inbound_agent, internal, validate};

/// `/^\+[1-9]\d{6,14}$/`.
pub(crate) fn is_e164(text: &str) -> bool {
    let Some(rest) = text.strip_prefix('+') else {
        return false;
    };
    (7..=15).contains(&rest.len())
        && rest.bytes().all(|b| b.is_ascii_digit())
        && rest.as_bytes().first().is_some_and(|b| *b != b'0')
}

/// A row as Drizzle returns it.
fn js(row: Result<Value, serde_json::Error>) -> Value {
    row.unwrap_or_default()
}

/// `toAgentJson(row)`.
fn agent_json(agent: agents::Model) -> Value {
    let row = js(serde_json::to_value(agent));
    json!({
        "id": row["id"],
        "createdAt": row["createdAt"],
        "updatedAt": row["updatedAt"],
        "name": row["name"],
        "systemPrompt": row["systemPrompt"],
        "greeting": row["greeting"],
        "enabled": row["enabled"],
        "forwardToE164": row["forwardToE164"],
        "model": row["model"],
        "voice": row["voice"],
    })
}

/// `toRouteJson(row)`.
fn route_json(route: routes::Model) -> Value {
    let row = js(serde_json::to_value(route));
    json!({
        "id": row["id"],
        "createdAt": row["createdAt"],
        "updatedAt": row["updatedAt"],
        "voipPhoneNumberId": row["voipPhoneNumberId"],
        "action": row["action"],
        "voiceAgentId": row["voiceAgentId"],
        "forwardToE164": row["forwardToE164"],
        "schedule": row["schedule"],
        "options": row["options"],
    })
}

/// `list(c, data, cursorPagination(data.length, false, null))`.
pub(crate) fn whole_list(data: Vec<Value>) -> Response {
    let count = u64::try_from(data.len()).unwrap_or(0);
    List::new(data, Pagination::new(count, false, None)).into_response()
}

/// `GET /api/desk/phone/agents`.
pub(crate) async fn list_agents(caller: Caller) -> Response {
    let found = agents::Entity::find()
        .filter(agents::Column::DeletedAt.is_null())
        .all(&orm(&caller.db))
        .await;
    match found {
        Ok(found) => whole_list(found.into_iter().map(agent_json).collect()),
        Err(error) => internal(&error, "Internal server error"),
    }
}

async fn live_agent(caller: &Caller, id: &str) -> Result<Option<agents::Model>, DbErr> {
    agents::Entity::find()
        .filter(agents::Column::Id.eq(id))
        .filter(agents::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await
}

/// `GET /api/desk/phone/agents/:id`.
pub(crate) async fn agent(caller: Caller, Path(id): Path<String>) -> Response {
    match live_agent(&caller, &id).await {
        Ok(Some(row)) => Data(agent_json(row)).into_response(),
        Ok(None) => ApiError::not_found("Voice agent", Some(&id)).into_response(),
        Err(error) => internal(&error, "Internal server error"),
    }
}

/// `createDeskVoiceAgentSchema`, or its `.partial()`.
struct AgentInput {
    name: Option<String>,
    system_prompt: Option<String>,
    greeting: Field<String>,
    enabled: Option<bool>,
    forward_to_e164: Field<String>,
    model: Field<String>,
    voice: Field<String>,
}

fn read_agent(issues: &mut Issues, fields: &Map<String, Value>, partial: bool) -> AgentInput {
    let required = if partial {
        Presence::Optional
    } else {
        Presence::Required
    };
    AgentInput {
        name: issues
            .text(fields, "name", required, Some(1), Some(255))
            .into_option(),
        system_prompt: issues
            .text(fields, "systemPrompt", required, Some(1), None)
            .into_option(),
        greeting: issues.text(fields, "greeting", Presence::Nullish, None, Some(2000)),
        enabled: issues
            .boolean(fields, "enabled", Presence::Optional)
            .into_option(),
        forward_to_e164: issues.pattern(
            fields,
            "forwardToE164",
            Presence::Nullish,
            None,
            None,
            is_e164,
            "Must be E.164",
        ),
        model: issues.text(fields, "model", Presence::Nullish, None, Some(100)),
        voice: issues.text(fields, "voice", Presence::Nullish, None, Some(100)),
    }
}

/// `POST /api/desk/phone/agents`: a voice agent.
pub(crate) async fn create_agent(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    let data = match validate(&headers, &body, |issues, fields| {
        read_agent(issues, fields, false)
    }) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let id = weldsuite_kit::generate_id("dva");
    let now = utc_now();
    let inserted = agents::Entity::insert(agents::ActiveModel {
        id: Set(id.clone()),
        created_at: Set(now),
        updated_at: Set(now),
        name: Set(data.name.clone().unwrap_or_default()),
        system_prompt: Set(data.system_prompt.clone().unwrap_or_default()),
        greeting: Set(data.greeting.as_set().cloned()),
        enabled: Set(data.enabled.unwrap_or(true)),
        forward_to_e164: Set(data.forward_to_e164.as_set().cloned()),
        model_: Set(data.model.as_set().cloned()),
        voice: Set(data.voice.as_set().cloned()),
        ..Default::default()
    })
    .exec_with_returning(&orm(&caller.db))
    .await;
    match inserted {
        Ok(row) => Created(agent_json(row)).into_response(),
        Err(error) => internal(&error, "Internal server error"),
    }
}

/// `field !== undefined ? field : existing`.
fn or_existing(field: &Field<String>, existing: &Value) -> Value {
    match field {
        Field::Absent => existing.clone(),
        Field::Null => Value::Null,
        Field::Set(value) => json!(value),
    }
}

/// `PATCH /api/desk/phone/agents/:id`.
pub(crate) async fn update_agent(
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, fields| {
        read_agent(issues, fields, true)
    }) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let existing = match live_agent(&caller, &id).await {
        Ok(Some(row)) => js(serde_json::to_value(row)),
        Ok(None) => return ApiError::not_found("Voice agent", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    };
    let name = data
        .name
        .clone()
        .map_or_else(|| existing["name"].clone(), Value::String);
    let system_prompt = data
        .system_prompt
        .clone()
        .map_or_else(|| existing["systemPrompt"].clone(), Value::String);
    let greeting = or_existing(&data.greeting, &existing["greeting"]);
    let enabled = data
        .enabled
        .map_or_else(|| existing["enabled"].clone(), Value::Bool);
    let forward = or_existing(&data.forward_to_e164, &existing["forwardToE164"]);
    let model = or_existing(&data.model, &existing["model"]);
    let voice = or_existing(&data.voice, &existing["voice"]);
    let text = |value: &Value| value.as_str().map(str::to_owned);

    let updated = agents::Entity::update_many()
        .col_expr(agents::Column::Name, Expr::value(text(&name)))
        .col_expr(
            agents::Column::SystemPrompt,
            Expr::value(text(&system_prompt)),
        )
        .col_expr(agents::Column::Greeting, Expr::value(text(&greeting)))
        .col_expr(agents::Column::Enabled, Expr::value(enabled.as_bool()))
        .col_expr(agents::Column::ForwardToE164, Expr::value(text(&forward)))
        .col_expr(agents::Column::Model, Expr::value(text(&model)))
        .col_expr(agents::Column::Voice, Expr::value(text(&voice)))
        .col_expr(agents::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(agents::Column::Id.eq(&id))
        .exec_with_returning(&orm(&caller.db))
        .await
        .and_then(|rows| {
            // `returning` read with `fetch_one`: no row is an error.
            rows.into_iter()
                .next()
                .ok_or_else(|| DbErr::RecordNotFound("desk_voice_agents".to_owned()))
        });
    match updated {
        Ok(row) => Data(agent_json(row)).into_response(),
        Err(error) => internal(&error, "Internal server error"),
    }
}

/// `DELETE /api/desk/phone/agents/:id`: a soft delete.
pub(crate) async fn delete_agent(caller: Caller, Path(id): Path<String>) -> Response {
    match live_agent(&caller, &id).await {
        Ok(Some(_)) => {}
        Ok(None) => return ApiError::not_found("Voice agent", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    }
    let now = utc_now();
    if let Err(error) = agents::Entity::update_many()
        .col_expr(agents::Column::DeletedAt, Expr::value(now))
        .col_expr(agents::Column::UpdatedAt, Expr::value(now))
        .col_expr(agents::Column::Enabled, Expr::value(false))
        .filter(agents::Column::Id.eq(&id))
        .exec(&orm(&caller.db))
        .await
    {
        return internal(&error, "Internal server error");
    }
    NoContent.into_response()
}

/// `GET /api/desk/phone/routes`.
pub(crate) async fn list_routes(caller: Caller) -> Response {
    let found = routes::Entity::find().all(&orm(&caller.db)).await;
    match found {
        Ok(found) => whole_list(found.into_iter().map(route_json).collect()),
        Err(error) => internal(&error, "Internal server error"),
    }
}

/// `upsertDeskPhoneRouteSchema`.
struct RouteInput {
    phone_id: String,
    action: String,
    voice_agent_id: Option<String>,
    forward_to_e164: Option<String>,
    /// `None` when left out or null.
    options: Option<Options>,
}

fn read_route(issues: &mut Issues, fields: &Map<String, Value>) -> RouteInput {
    let start = issues.count();
    let phone_id = issues
        .text(
            fields,
            "voipPhoneNumberId",
            Presence::Required,
            Some(1),
            None,
        )
        .into_option();
    let action = issues
        .choice(fields, "action", Presence::Required, &schema::ROUTE_ACTIONS)
        .into_option();
    let voice_agent_id = issues
        .text_with(fields, "voiceAgentId", Presence::Nullish, Text::default())
        .into_option();
    // The value Zod hands the refinement: a string that failed its regex
    // is still there.
    let raw_forward = fields
        .get("forwardToE164")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let forward_to_e164 = issues
        .pattern(
            fields,
            "forwardToE164",
            Presence::Nullish,
            None,
            None,
            is_e164,
            "Must be E.164",
        )
        .into_option();
    // The options' own refinements (the menu's, its choices') settle
    // after every check of the body, and before the route's.
    let mut deferred = Vec::new();
    let mut options = None;
    let mut options_aborted = false;
    issues.nested(fields, "options", Presence::Nullish, |issues, fields| {
        let (read, aborted) = schema::read_options(issues, fields, &mut deferred);
        options = Some(read);
        options_aborted = aborted;
    });
    // `.superRefine` runs when no field failed its type (or enum) check.
    let aborted = options_aborted || schema::aborted_since(issues, start);
    for issue in deferred {
        issues.push_raw(issue);
    }
    if !aborted {
        let action = action.as_deref().unwrap_or_default();
        // `!data.options?.menu`: an object there got past its type check.
        if action == "menu" && !fields.get("options").is_some_and(|o| o["menu"].is_object()) {
            issues.custom_at(
                &[json!("options"), json!("menu")],
                "options.menu is required for menu routes",
            );
        }
        if action == "ai_agent" && voice_agent_id.as_deref().is_none_or(str::is_empty) {
            issues.custom(
                "voiceAgentId",
                "voiceAgentId is required for ai_agent routes",
            );
        }
        if action == "forward" && raw_forward.as_deref().is_none_or(str::is_empty) {
            issues.custom(
                "forwardToE164",
                "forwardToE164 is required for forward routes",
            );
        }
    }
    RouteInput {
        phone_id: phone_id.unwrap_or_default(),
        action: action.unwrap_or_default(),
        voice_agent_id,
        forward_to_e164,
        options,
    }
}

/// The options a number's route has stored, `None` without a route.
async fn stored_options(db: &PgPool, phone_id: &str) -> Result<Option<Value>, DbErr> {
    let found: Option<Option<Value>> = routes::Entity::find()
        .select_only()
        .column(routes::Column::Options)
        .filter(routes::Column::VoipPhoneNumberId.eq(phone_id))
        .limit(1)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(found.flatten())
}

/// Forward targets the rate card blocks: the first one is the 422.
async fn blocked_forward(
    state: &CallState,
    caller: &Caller,
    targets: &[(Option<String>, String)],
) -> Result<Option<Response>, DbErr> {
    let Some(master) = caller.master(state) else {
        return Ok(None);
    };
    for (digit, number) in targets {
        if matches!(
            credits::destination_rate(&master, number).await?,
            Rate::Blocked
        ) {
            return Ok(Some(carrier::destination_blocked(digit.as_deref())));
        }
    }
    Ok(None)
}

/// Whether the team exists and is not deleted.
async fn live_team(db: &PgPool, id: &str) -> Result<bool, DbErr> {
    let found: Option<String> = helpdesk_departments::Entity::find()
        .select_only()
        .column(helpdesk_departments::Column::Id)
        .filter(helpdesk_departments::Column::Id.eq(id))
        .filter(helpdesk_departments::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(found.is_some())
}

/// A number's route: the existing one replaced, or a new one.
async fn write_route(
    db: &PgPool,
    data: &RouteInput,
    voice_agent_id: Option<String>,
    forward_to_e164: Option<String>,
    options: Option<Value>,
) -> Result<Response, DbErr> {
    let db = orm(db);
    let existing: Option<String> = routes::Entity::find()
        .select_only()
        .column(routes::Column::Id)
        .filter(routes::Column::VoipPhoneNumberId.eq(&data.phone_id))
        .limit(1)
        .into_tuple()
        .one(&db)
        .await?;
    let now = utc_now();
    if let Some(route_id) = existing {
        let row = routes::Entity::update_many()
            .col_expr(routes::Column::Action, Expr::value(&data.action))
            .col_expr(routes::Column::VoiceAgentId, Expr::value(voice_agent_id))
            .col_expr(routes::Column::ForwardToE164, Expr::value(forward_to_e164))
            .col_expr(routes::Column::Options, Expr::value(options))
            .col_expr(routes::Column::UpdatedAt, Expr::value(now))
            .filter(routes::Column::Id.eq(route_id))
            .exec_with_returning(&db)
            .await?
            .into_iter()
            .next()
            .ok_or_else(|| DbErr::RecordNotFound("desk_phone_routes".to_owned()))?;
        return Ok(Data(route_json(row)).into_response());
    }
    let row = routes::Entity::insert(routes::ActiveModel {
        id: Set(weldsuite_kit::generate_id("dpr")),
        created_at: Set(now),
        updated_at: Set(now),
        voip_phone_number_id: Set(data.phone_id.clone()),
        action: Set(data.action.clone()),
        voice_agent_id: Set(voice_agent_id),
        forward_to_e164: Set(forward_to_e164),
        schedule: Set(None),
        options: Set(options),
    })
    .exec_with_returning(&db)
    .await?;
    Ok(Created(route_json(row)).into_response())
}

/// A route about to be saved for a number.
struct RouteCheck<'a> {
    state: &'a CallState,
    caller: &'a Caller,
    number: &'a weldsuite_schema::tenant::voip_phone_numbers::Model,
    action: &'a str,
    forward_to_e164: Option<&'a str>,
    /// The normalised options.
    options: Option<&'a Value>,
}

impl RouteCheck<'_> {
    /// The 4xx the route is refused with, if any: an AI agent only where the
    /// server runs them, a menu only with its recorded prompt, a forward only
    /// where the rate card allows, and clips only of this number.
    async fn refusal(&self) -> Result<Option<Response>, DbErr> {
        if let Err(refused) = carrier::check_route(
            self.action,
            self.options,
            inbound_agent::available(self.state),
        ) {
            return Ok(Some(*refused));
        }
        let targets = carrier::forward_targets(self.action, self.forward_to_e164, self.options);
        if let Some(refused) = blocked_forward(self.state, self.caller, &targets).await? {
            return Ok(Some(refused));
        }
        for key in call_audio::clip_keys(self.options) {
            if !call_audio::is_clip_of_number(&key, &self.caller.workspace_id, &self.number.id) {
                return Ok(Some(
                    ApiError::bad_request("The recorded audio does not belong to this number")
                        .into_response(),
                ));
            }
        }
        Ok(None)
    }
}

/// `PUT /api/desk/phone/routes`: a number's inbound route, created or
/// replaced.
pub(crate) async fn upsert_route(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, read_route) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    // The new actions keep their settings in `options`; the old ones keep
    // the columns.
    let classic = matches!(data.action.as_str(), "ai_agent" | "forward" | "hangup");
    let voice_agent_id = data.voice_agent_id.clone().filter(|_| classic);
    let forward_to_e164 = data.forward_to_e164.clone().filter(|_| classic);
    let options = schema::normalize(&data.action, data.options.as_ref());
    let result: Result<Response, DbErr> = async {
        let Some(number) = didww_support::find_number(&caller.db, &data.phone_id).await? else {
            return Ok(ApiError::not_found("Phone number", Some(&data.phone_id)).into_response());
        };
        let route = RouteCheck {
            state: &state,
            caller: &caller,
            number: &number,
            action: &data.action,
            forward_to_e164: forward_to_e164.as_deref(),
            options: options.as_ref(),
        };
        if let Some(refused) = route.refusal().await? {
            return Ok(refused);
        }
        if let Some(agent) = voice_agent_id.as_deref().filter(|a| !a.is_empty())
            && live_agent(&caller, agent).await?.is_none()
        {
            return Ok(ApiError::not_found("Voice agent", Some(agent)).into_response());
        }
        // A menu's AI choices need an existing, enabled voice agent.
        for agent in schema::referenced_voice_agent_ids(options.as_ref()) {
            let Some(row) = live_agent(&caller, &agent).await? else {
                return Ok(ApiError::not_found("Voice agent", Some(&agent)).into_response());
            };
            if !row.enabled {
                return Ok(
                    ApiError::bad_request(format!("Voice agent {agent} is disabled"))
                        .into_response(),
                );
            }
        }
        // Teams must exist.
        for team in schema::referenced_team_ids(options.as_ref()) {
            if !live_team(&caller.db, &team).await? {
                return Ok(ApiError::not_found("Team", Some(&team)).into_response());
            }
        }
        let before = stored_options(&caller.db, &data.phone_id).await?;
        let response = write_route(
            &caller.db,
            &data,
            voice_agent_id,
            forward_to_e164,
            options.clone(),
        )
        .await?;
        if response.status().is_success() {
            caller.publish(
                &state,
                VOIP_PHONE_NUMBER_UPDATED,
                &number.id,
                &json!({
                    "id": number.id,
                    "phoneNumber": number.phone_number,
                    "routeAction": data.action,
                }),
            );
            // The clips the route stopped using go (best effort).
            if let Some(store) = &state.recordings {
                call_audio::delete_unreferenced(
                    store.as_ref(),
                    &caller.workspace_id,
                    &number.id,
                    before.as_ref(),
                    options.as_ref(),
                )
                .await;
            }
        }
        Ok(response)
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Internal server error"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn e164_numbers_are_recognised() {
        assert!(is_e164("+31201234567"));
        assert!(!is_e164("+0123456789"));
        assert!(!is_e164("+12345"));
    }
}
