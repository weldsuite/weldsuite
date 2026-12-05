//! Shows (ADR SLIDES-004): a deck presented live, to an audience that joins
//! with a code, or inside a WeldMeet session. The live state (position, poll
//! states, the poll manifest) is in the cache and expires 12 hours after the
//! last move; the `presentation_shows` row keeps the record, the votes are
//! `presentation_poll_responses`, and the audience snapshot is written once to
//! the private bucket so a viewer never reads the live deck.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use http::{HeaderValue, StatusCode};
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder,
};
use serde::Deserialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    PRESENTATION_SHOW_CREATED, PRESENTATION_SHOW_ENDED, PRESENTATION_SHOW_UPDATED,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::portal::tokens::random_token;
use weldsuite_kit::{ApiError, Created, Data, List, Pagination, generate_id};
use weldsuite_ports::FileStores;
use weldsuite_ports::files::PutOptions;
use weldsuite_schema::tenant::{
    presentation_poll_responses as responses, presentation_shows as shows,
};
use weldsuite_slides_domain::{
    Claims, PollState, SHOW_TTL_SECONDS, ShowLive, is_participant, join_code_hash, peak_key, sign,
};

use crate::links::{self, NewLink};
use crate::polls::{aggregate, find_poll};
use crate::present::{PresentEnv, failure, load_settings, now_secs, object_body};
use crate::publications::shareable;
use crate::records::DeckRecord;
use crate::routes::{find_deck, live_json, live_snapshot};
use crate::{Caller, Refusal, SlidesState, answer, validate_query};

/// How long an audience or member token lives.
const TOKEN_SECONDS: i64 = 4 * 60 * 60;
const CODE_ATTEMPTS: usize = 8;

/// Where a show's audience snapshot goes, in the deck's folder.
pub(crate) fn audience_key(deck: &DeckRecord, workspace: &str, show_id: &str) -> String {
    let key = deck.snapshot_key_in(workspace);
    let head = key.rfind('/').map_or("", |slash| &key[..=slash]);
    format!("{head}shows/{show_id}/audience.json")
}

#[derive(Deserialize)]
struct Head {
    presentation: Option<PresentationHead>,
}

#[derive(Deserialize)]
struct PresentationHead {
    props: Option<Props>,
}

#[derive(Deserialize)]
struct Props {
    width: Option<f64>,
    height: Option<f64>,
}

/// The slide size of an audience snapshot, without reading the rest of it.
pub(crate) fn slide_size(audience_json: &str) -> (f64, f64) {
    let props = serde_json::from_str::<Head>(audience_json)
        .ok()
        .and_then(|head| head.presentation)
        .and_then(|presentation| presentation.props);
    (
        props.as_ref().and_then(|p| p.width).unwrap_or(960.0),
        props.as_ref().and_then(|p| p.height).unwrap_or(540.0),
    )
}

/// `text` of an engine answer that is JSON text, or a value to print.
fn text_of(value: &Value) -> String {
    value
        .as_str()
        .map_or_else(|| value.to_string(), str::to_owned)
}

/// A random eight-digit join code.
fn new_code() -> String {
    let hex = random_token(8);
    let number = u64::from_str_radix(&hex[..15], 16).unwrap_or(0) % 100_000_000;
    format!("{number:08}")
}

/// The show as `Show` in the API client.
pub(crate) fn show_json(
    env: &PresentEnv,
    row: &shows::Model,
    live: Option<&ShowLive>,
    peak: i32,
) -> Value {
    let join_url = row
        .join_code
        .as_deref()
        .zip(env.portal())
        .map(|(code, portal)| format!("{portal}/{code}"));
    let position = live
        .and_then(|live| live.position.clone())
        .or_else(|| row.position.clone());
    let states = live.map(|live| live.polls.clone()).unwrap_or_default();
    json!({
        "id": row.id,
        "presentationId": row.presentation_id,
        "kind": row.kind,
        "status": row.status,
        "joinCode": row.join_code,
        "joinUrl": join_url,
        "position": position,
        "polls": row.polls.clone().unwrap_or_else(|| json!([])),
        "pollStates": states,
        "peakAudience": peak.max(row.peak_audience),
        "startedById": row.started_by_id,
        "startedAt": iso_timestamp(row.started_at),
        "endedAt": row.ended_at.map(iso_timestamp),
    })
}

async fn row_of(db: &PgPool, show_id: &str) -> Result<shows::Model, Refusal> {
    shows::Entity::find_by_id(show_id)
        .one(&orm(db))
        .await?
        .ok_or_else(|| Refusal::not_found("Show", show_id))
}

/// The peak the room recorded, or the stored one.
async fn peak_of(env: &PresentEnv, show_id: &str) -> i32 {
    let Some(cache) = &env.cache else { return 0 };
    cache
        .get_boxed(&peak_key(show_id))
        .await
        .ok()
        .flatten()
        .and_then(|text| text.parse().ok())
        .unwrap_or(0)
}

/// Ends a show: the row, its join code, its live state, its room.
pub(crate) async fn end_row(
    state: &SlidesState,
    caller: &Caller,
    row: &shows::Model,
) -> Result<shows::Model, Refusal> {
    let peak = peak_of(&state.present, &row.id)
        .await
        .max(row.peak_audience);
    let ended = shows::ActiveModel {
        id: Set(row.id.clone()),
        status: Set("ended".to_owned()),
        ended_at: Set(Some(OffsetDateTime::now_utc())),
        peak_audience: Set(peak),
        ..Default::default()
    }
    .update(&orm(&caller.db))
    .await?;
    if let Some(master) = caller.master(state) {
        links::revoke_show(&master, &row.id).await?;
    }
    state.present.drop_live(&row.id).await;
    state
        .present
        .broadcast(&row.id, json!({ "type": "ended" }))
        .await;
    caller.publish(
        state,
        PRESENTATION_SHOW_ENDED,
        &row.id,
        &show_json(&state.present, &ended, None, peak),
    );
    Ok(ended)
}

/// Ends the live shows of a deck (it went to the trash).
pub(crate) async fn end_for_deck(
    state: &SlidesState,
    caller: &Caller,
    presentation_id: &str,
) -> Result<(), Refusal> {
    let live = shows::Entity::find()
        .filter(shows::Column::PresentationId.eq(presentation_id))
        .filter(shows::Column::Status.eq("live"))
        .all(&orm(&caller.db))
        .await?;
    for row in live {
        end_row(state, caller, &row).await?;
    }
    Ok(())
}

/// A row that says live but whose state expired is ended now.
async fn settle(
    state: &SlidesState,
    caller: &Caller,
    row: shows::Model,
) -> Result<(shows::Model, Option<ShowLive>), Refusal> {
    if row.status != "live" || state.present.cache.is_none() {
        return Ok((row, None));
    }
    match state.present.live(&row.id).await {
        Some(live) => Ok((row, Some(live))),
        None => Ok((end_row(state, caller, &row).await?, None)),
    }
}

/// The caller may see the show: they can see its deck, or it is a meeting show
/// of a session they are in.
async fn viewable(caller: &Caller, row: &shows::Model) -> Result<(), Refusal> {
    if find_deck(caller, &row.presentation_id).await.is_ok() {
        return Ok(());
    }
    if row.kind == "meeting"
        && let Some(session) = &row.meeting_session_id
        && is_participant(&caller.db, session, &caller.user_id).await?
    {
        return Ok(());
    }
    Err(Refusal::not_found("Show", &row.id))
}

// ── POST /:id/shows ─────────────────────────────────────────────────────────

#[allow(
    clippy::too_many_lines,
    reason = "open the show and its rooms, in order"
)]
pub(crate) async fn start(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    answer(
        async {
            let deck = shareable(&caller, &id).await?;
            let fields = object_body(&body)?;
            let kind = match fields.get("kind").and_then(Value::as_str) {
                Some(kind @ ("audience" | "meeting")) => kind.to_owned(),
                _ => return Err(ApiError::bad_request("kind must be audience or meeting").into()),
            };
            let session = fields
                .get("meetingSessionId")
                .and_then(Value::as_str)
                .filter(|session| !session.is_empty() && session.len() <= 255)
                .map(str::to_owned);
            let first_slide = fields
                .get("slideId")
                .and_then(Value::as_str)
                .filter(|slide| !slide.is_empty() && slide.len() <= 64)
                .map(str::to_owned);
            let settings = load_settings(&caller.db).await?;
            let env = &state.present;
            env.cache()?;
            let secret = env.secret()?.to_owned();
            if kind == "audience" && !settings.allow_anonymous_audiences {
                return Err(Refusal::forbidden(
                    "Audiences without an account are turned off for this workspace",
                ));
            }
            if kind == "meeting" {
                let Some(session) = &session else {
                    return Err(
                        ApiError::bad_request("A meeting show needs meetingSessionId").into(),
                    );
                };
                if !is_participant(&caller.db, session, &caller.user_id).await? {
                    return Err(Refusal::forbidden("You are not in that meeting"));
                }
            }
            let master = caller
                .master(&state)
                .ok_or_else(|| ApiError::unavailable("Presenting is not configured"))?;

            let live = live_snapshot(&state, &caller, &deck).await?;
            let live_text = live_json(&live);
            let revision = live["revision"].as_i64().unwrap_or(0);
            let audience = caller
                .engine(&state, "audience", json!([live_text]))
                .await?;
            let presentation = text_of(&audience["json"]);
            let media: Vec<String> = audience["media"]
                .as_array()
                .map(|files| {
                    files
                        .iter()
                        .filter_map(|file| {
                            file.as_str()
                                .or_else(|| file["fileId"].as_str())
                                .or_else(|| file["id"].as_str())
                                .map(str::to_owned)
                        })
                        .collect()
                })
                .unwrap_or_default();
            let manifest = caller.engine(&state, "polls", json!([live_text])).await?;
            let outline = caller.engine(&state, "outline", json!([live_text])).await?;
            let slides = outline.as_array().cloned().unwrap_or_default();
            let slide_id = first_slide
                .or_else(|| {
                    slides
                        .iter()
                        .find(|slide| slide["hidden"] != json!(true))
                        .or_else(|| slides.first())
                        .and_then(|slide| slide["id"].as_str().map(str::to_owned))
                })
                .ok_or_else(|| ApiError::bad_request("The presentation has no slides"))?;
            let position = json!({ "slideId": slide_id, "step": 0 });

            let show_id = generate_id("psh");
            let key = audience_key(&deck, &caller.workspace_id, &show_id);
            let envelope = format!(
                r#"{{"revision":{revision},"presentation":{presentation},"media":{}}}"#,
                json!(media)
            );
            caller
                .files(&state)?
                .private
                .put_boxed(
                    &key,
                    envelope.into_bytes(),
                    &PutOptions::content_type("application/json"),
                )
                .await
                .map_err(|error| {
                    tracing::error!(%error, "[slides-api] writing a show's snapshot failed");
                    Refusal::from(ApiError::internal())
                })?;

            if let Some(session) = &session {
                // One live show per meeting session.
                let earlier = shows::Entity::find()
                    .filter(shows::Column::MeetingSessionId.eq(session.as_str()))
                    .filter(shows::Column::Status.eq("live"))
                    .all(&orm(&caller.db))
                    .await?;
                for row in earlier {
                    end_row(&state, &caller, &row).await?;
                }
            }

            let mut code = None;
            if kind == "audience" {
                for _ in 0..CODE_ATTEMPTS {
                    let candidate = new_code();
                    let taken = links::find(&master, &join_code_hash(&candidate))
                        .await?
                        .is_some_and(|link| {
                            link.revoked_at.is_none()
                                && link
                                    .expires_at
                                    .is_none_or(|at| at > OffsetDateTime::now_utc())
                        });
                    if !taken {
                        code = Some(candidate);
                        break;
                    }
                }
                if code.is_none() {
                    return Err(ApiError::conflict("No join code was free, try again").into());
                }
            }
            let (width, height) = slide_size(&presentation);
            let states: Vec<PollState> = manifest
                .as_array()
                .map(|polls| {
                    polls
                        .iter()
                        .filter_map(|poll| poll["id"].as_str())
                        .map(|poll_id| PollState {
                            poll_id: poll_id.to_owned(),
                            open: false,
                            show_results: false,
                        })
                        .collect()
                })
                .unwrap_or_default();
            let row = shows::Entity::insert(shows::ActiveModel {
                id: Set(show_id.clone()),
                presentation_id: Set(deck.id.clone()),
                kind: Set(kind.clone()),
                meeting_session_id: Set(session.clone()),
                join_code: Set(code.clone()),
                status: Set("live".to_owned()),
                position: Set(Some(position.clone())),
                polls: Set(Some(manifest.clone())),
                peak_audience: Set(0),
                started_by_id: Set(Some(caller.user_id.clone())),
                started_at: Set(OffsetDateTime::now_utc()),
                ended_at: Set(None),
            })
            .exec_with_returning(&orm(&caller.db))
            .await?;
            let state_live = ShowLive {
                show_id: show_id.clone(),
                workspace_id: caller.workspace_id.clone(),
                presentation_id: deck.id.clone(),
                kind: kind.clone(),
                title: deck.name.clone(),
                width,
                height,
                position: Some(position),
                polls: states,
                manifest,
                media,
                audience_limit: settings.audience_limit,
                snapshot_key: key.clone(),
            };
            env.put_live(&state_live).await?;
            if let Some(code) = &code {
                links::upsert(
                    &master,
                    NewLink {
                        kind: "show",
                        token_hash: join_code_hash(code),
                        workspace_id: &caller.workspace_id,
                        presentation_id: &deck.id,
                        show_id: Some(&show_id),
                        snapshot_key: Some(key),
                        access: "audience",
                        password_hash: None,
                        expires_at: Some(
                            OffsetDateTime::now_utc()
                                + time::Duration::seconds(SHOW_TTL_SECONDS.cast_signed()),
                        ),
                    },
                )
                .await?;
            }
            let _ = secret;
            let shown = show_json(env, &row, Some(&state_live), 0);
            caller.publish(&state, PRESENTATION_SHOW_CREATED, &show_id, &shown);
            Ok(Created(shown).into_response())
        }
        .await,
    )
}

// ── GET /:id/shows, GET /shows, GET /shows/:showId ─────────────────────────

pub(crate) async fn list(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let (deck, _) = find_deck(&caller, &id).await?;
            let rows = shows::Entity::find()
                .filter(shows::Column::PresentationId.eq(deck.id.as_str()))
                .order_by_desc(shows::Column::StartedAt)
                .all(&orm(&caller.db))
                .await?;
            let mut out = Vec::with_capacity(rows.len());
            for row in rows.into_iter().take(100) {
                let (row, live) = settle(&state, &caller, row).await?;
                let peak = peak_of(&state.present, &row.id).await;
                out.push(show_json(&state.present, &row, live.as_ref(), peak));
            }
            let total = out.len() as u64;
            Ok(List::new(out, Pagination::new(total, false, None)).into_response())
        }
        .await,
    )
}

/// `GET /shows?meetingSessionId=&status=`: a participant who joins late finds
/// the show of their meeting.
pub(crate) async fn by_session(
    State(state): State<SlidesState>,
    caller: Caller,
    RawQuery(raw): RawQuery,
) -> Response {
    answer(
        async {
            let query = validate_query(raw.as_deref(), |_, query| query.clone())?;
            let Some(session) = query
                .get("meetingSessionId")
                .and_then(Value::as_str)
                .filter(|session| !session.is_empty())
            else {
                return Err(ApiError::bad_request("meetingSessionId is required").into());
            };
            if !is_participant(&caller.db, session, &caller.user_id).await? {
                return Err(Refusal::forbidden("You are not in that meeting"));
            }
            let mut find = shows::Entity::find()
                .filter(shows::Column::MeetingSessionId.eq(session))
                .order_by_desc(shows::Column::StartedAt);
            if let Some(status @ ("live" | "ended")) = query.get("status").and_then(Value::as_str) {
                find = find.filter(shows::Column::Status.eq(status));
            }
            let rows = find.all(&orm(&caller.db)).await?;
            let mut out = Vec::new();
            for row in rows.into_iter().take(20) {
                let (row, live) = settle(&state, &caller, row).await?;
                if query.get("status").and_then(Value::as_str) == Some("live")
                    && row.status != "live"
                {
                    continue;
                }
                let peak = peak_of(&state.present, &row.id).await;
                out.push(show_json(&state.present, &row, live.as_ref(), peak));
            }
            let total = out.len() as u64;
            Ok(List::new(out, Pagination::new(total, false, None)).into_response())
        }
        .await,
    )
}

pub(crate) async fn detail(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(show_id): Path<String>,
) -> Response {
    answer(
        async {
            let row = row_of(&caller.db, &show_id).await?;
            viewable(&caller, &row).await?;
            let (row, live) = settle(&state, &caller, row).await?;
            let peak = peak_of(&state.present, &row.id).await;
            Ok(Data(show_json(&state.present, &row, live.as_ref(), peak)).into_response())
        }
        .await,
    )
}

// ── PATCH /shows/:showId ────────────────────────────────────────────────────

/// What a PATCH asks for.
struct Change {
    position: Option<(String, i64)>,
    poll: Option<(String, Option<bool>, Option<bool>)>,
    end: bool,
}

fn read_change(body: &[u8]) -> Result<Change, Refusal> {
    let fields = object_body(body)?;
    let bad = |message: &str| Refusal::from(ApiError::bad_request(message.to_owned()));
    let position = match fields.get("position") {
        None => None,
        Some(position) => {
            let slide = position["slideId"]
                .as_str()
                .filter(|slide| !slide.is_empty() && slide.len() <= 64)
                .ok_or_else(|| bad("position.slideId is required"))?;
            let step = position["step"]
                .as_i64()
                .filter(|step| (0..=1000).contains(step))
                .ok_or_else(|| bad("position.step must be 0 to 1000"))?;
            Some((slide.to_owned(), step))
        }
    };
    let poll = match fields.get("poll") {
        None => None,
        Some(poll) => {
            let id = poll["pollId"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 64)
                .ok_or_else(|| bad("poll.pollId is required"))?;
            let flag = |name: &str| -> Result<Option<bool>, Refusal> {
                match poll.get(name) {
                    None => Ok(None),
                    Some(value) => value
                        .as_bool()
                        .map(Some)
                        .ok_or_else(|| bad("poll flags must be true or false")),
                }
            };
            Some((id.to_owned(), flag("open")?, flag("showResults")?))
        }
    };
    let end = fields.get("end") == Some(&json!(true));
    if position.is_none() && poll.is_none() && !end {
        return Err(bad("Send a position, a poll change or end"));
    }
    Ok(Change {
        position,
        poll,
        end,
    })
}

/// A poll's tally from the stored answers.
pub(crate) async fn poll_result(
    db: &PgPool,
    show_id: &str,
    poll: &Value,
) -> Result<Value, sea_orm::DbErr> {
    let answers: Vec<Value> = responses::Entity::find()
        .filter(responses::Column::ShowId.eq(show_id))
        .filter(responses::Column::PollId.eq(poll["id"].as_str().unwrap_or_default()))
        .all(&orm(db))
        .await?
        .into_iter()
        .map(|row| row.answer)
        .collect();
    Ok(aggregate(poll, &answers))
}

pub(crate) async fn update(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(show_id): Path<String>,
    body: Bytes,
) -> Response {
    answer(
        async {
            let row = row_of(&caller.db, &show_id).await?;
            shareable(&caller, &row.presentation_id).await?;
            let change = read_change(&body)?;
            if row.status != "live" {
                return Err(ApiError::conflict("The show has ended").into());
            }
            let env = &state.present;
            let Some(mut live) = env.live(&row.id).await else {
                let ended = end_row(&state, &caller, &row).await?;
                return Ok(Data(show_json(env, &ended, None, 0)).into_response());
            };
            let mut row = row;
            if let Some((slide, step)) = change.position {
                let position = json!({ "slideId": slide, "step": step });
                live.position = Some(position.clone());
                row = shows::ActiveModel {
                    id: Set(row.id.clone()),
                    position: Set(Some(position.clone())),
                    ..Default::default()
                }
                .update(&orm(&caller.db))
                .await?;
                env.put_live(&live).await?;
                env.broadcast(&row.id, json!({ "type": "position", "position": position }))
                    .await;
                extend_code(&state, &caller, &row.id).await;
            }
            if let Some((poll_id, open, show_results)) = change.poll {
                let Some(entry) = live.polls.iter_mut().find(|poll| poll.poll_id == poll_id) else {
                    return Err(ApiError::bad_request("That poll is not in the show").into());
                };
                if let Some(open) = open {
                    entry.open = open;
                }
                if let Some(show_results) = show_results {
                    entry.show_results = show_results;
                }
                let current = entry.clone();
                env.put_live(&live).await?;
                env.broadcast(&row.id, json!({ "type": "poll", "state": current }))
                    .await;
                if let Some(poll) = find_poll(&live.manifest, &poll_id) {
                    let result = poll_result(&caller.db, &row.id, poll).await?;
                    env.broadcast(&row.id, json!({ "type": "votes", "result": result }))
                        .await;
                }
            }
            if change.end {
                let ended = end_row(&state, &caller, &row).await?;
                return Ok(Data(show_json(env, &ended, None, 0)).into_response());
            }
            let peak = peak_of(env, &row.id).await;
            let shown = show_json(env, &row, Some(&live), peak);
            caller.publish(&state, PRESENTATION_SHOW_UPDATED, &row.id, &shown);
            Ok(Data(shown).into_response())
        }
        .await,
    )
}

/// Moves the join code's expiry in the registry, at most every ten minutes.
async fn extend_code(state: &SlidesState, caller: &Caller, show_id: &str) {
    let (Some(cache), Some(master)) = (state.present.cache.as_ref(), caller.master(state)) else {
        return;
    };
    let fresh = cache
        .increment_boxed(
            &format!("present:exp:{show_id}"),
            1,
            Some(std::time::Duration::from_secs(600)),
        )
        .await
        .is_ok_and(|count| count == 1);
    if !fresh {
        return;
    }
    let Ok(row) = row_of(&caller.db, show_id).await else {
        return;
    };
    if let Some(code) = &row.join_code {
        let expires =
            OffsetDateTime::now_utc() + time::Duration::seconds(SHOW_TTL_SECONDS.cast_signed());
        if let Err(error) = links::set_expiry(&master, &join_code_hash(code), expires).await {
            tracing::warn!(%error, "[slides-api] moving a join code's expiry failed");
        }
    }
}

// ── GET /shows/:showId/responses ────────────────────────────────────────────

pub(crate) async fn results(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(show_id): Path<String>,
) -> Response {
    answer(
        async {
            let row = row_of(&caller.db, &show_id).await?;
            shareable(&caller, &row.presentation_id).await?;
            let (row, live) = settle(&state, &caller, row).await?;
            let stored = responses::Entity::find()
                .filter(responses::Column::ShowId.eq(row.id.as_str()))
                .order_by_asc(responses::Column::CreatedAt)
                .all(&orm(&caller.db))
                .await?;
            let manifest = row.polls.clone().unwrap_or_else(|| json!([]));
            let tallies: Vec<Value> = manifest
                .as_array()
                .map(|polls| {
                    polls
                        .iter()
                        .map(|poll| {
                            let answers: Vec<Value> = stored
                                .iter()
                                .filter(|response| {
                                    Some(response.poll_id.as_str()) == poll["id"].as_str()
                                })
                                .map(|response| response.answer.clone())
                                .collect();
                            aggregate(poll, &answers)
                        })
                        .collect()
                })
                .unwrap_or_default();
            let rows: Vec<Value> = stored
                .iter()
                .map(|response| {
                    json!({
                        "pollId": response.poll_id,
                        "slideId": response.slide_id,
                        "displayName": response.display_name,
                        "answer": response.answer,
                        "createdAt": iso_timestamp(response.created_at),
                        "updatedAt": iso_timestamp(response.updated_at),
                    })
                })
                .collect();
            let peak = peak_of(&state.present, &row.id).await;
            Ok(Data(json!({
                "show": show_json(&state.present, &row, live.as_ref(), peak),
                "results": tallies,
                "responses": rows,
            }))
            .into_response())
        }
        .await,
    )
}

// ── POST /shows/:showId/token, GET /shows/:showId/deck ─────────────────────

/// The show token a member (a meeting participant, or anyone who may see the
/// deck) opens the show socket with.
pub(crate) async fn token(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(show_id): Path<String>,
) -> Response {
    answer(
        async {
            let row = row_of(&caller.db, &show_id).await?;
            viewable(&caller, &row).await?;
            if row.status != "live" {
                return Err(ApiError::conflict("The show has ended").into());
            }
            let secret = state.present.secret()?;
            let token = sign(
                secret,
                &Claims {
                    kind: "member".to_owned(),
                    sub: caller.user_id.clone(),
                    ws: caller.workspace_id.clone(),
                    id: row.id,
                    exp: now_secs() + TOKEN_SECONDS,
                },
            );
            Ok(Data(json!({ "token": token })).into_response())
        }
        .await,
    )
}

/// The audience snapshot of a show as `{ data: { revision, presentation,
/// media } }`.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
pub(crate) async fn deck_body(files: &FileStores, key: &str) -> Result<Response, Response> {
    let object = files.private.get_boxed(key).await.map_err(|error| {
        tracing::error!(%error, "[slides-api] reading an audience snapshot failed");
        ApiError::internal().into_response()
    })?;
    let Some(object) = object else {
        return Err(failure(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found"));
    };
    let text = String::from_utf8_lossy(&object.bytes);
    let mut response = (StatusCode::OK, format!(r#"{{"data":{text}}}"#)).into_response();
    let headers = response.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(response)
}

pub(crate) async fn deck(
    State(state): State<SlidesState>,
    caller: Caller,
    Path(show_id): Path<String>,
) -> Response {
    answer(
        async {
            let row = row_of(&caller.db, &show_id).await?;
            viewable(&caller, &row).await?;
            let Some(live) = state.present.live(&row.id).await else {
                return Err(ApiError::conflict("The show has ended").into());
            };
            let files = caller.files(&state)?;
            Ok(deck_body(&files, &live.snapshot_key)
                .await
                .unwrap_or_else(|response| response))
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_slide_size_comes_from_the_snapshot_props() {
        let text = r#"{"revision":3,"presentation":{"props":{"width":1280,"height":720},"slides":[]},"media":[]}"#;
        assert_eq!(slide_size(text), (1280.0, 720.0));
        assert_eq!(slide_size("{}"), (960.0, 540.0));
        assert_eq!(slide_size("not json"), (960.0, 540.0));
    }

    #[test]
    fn join_codes_are_eight_digits() {
        for _ in 0..50 {
            let code = new_code();
            assert_eq!(code.len(), 8);
            assert!(code.bytes().all(|b| b.is_ascii_digit()), "{code}");
        }
    }

    #[test]
    fn a_change_needs_something_to_do() {
        assert!(read_change(br"{}").is_err());
        assert!(read_change(br#"{"end":true}"#).is_ok());
        assert!(read_change(br#"{"position":{"slideId":"s","step":-1}}"#).is_err());
        assert!(read_change(br#"{"poll":{"pollId":"p","open":true}}"#).is_ok());
    }
}
