//! WeldBound's public API, `/v1/bound` (ADR BOUND-008): topics, subscribing
//! and unsubscribing a person (source `api`, the key as the actor), reading
//! campaigns and their reports, creating and changing campaign drafts, and
//! scheduling a campaign.
//!
//! Subscribing goes through `weldsuite_bound_domain::signup::signup`, the
//! same path the forms step and the public signup form take, so the
//! suppression list, the double opt-in mail and the proof log behave alike.
//! Drafts go through `weldsuite_bound_domain::campaigns`, the code the app's
//! own campaign routes run, so the same rules apply: only a draft (or, for
//! everything but the subject and content, a paused campaign) can be changed.
//!
//! Scheduling (`weldsuite_bound_domain::send::schedule`) runs the same checks
//! as the app and needs the named-only scope `bound_campaigns:send`, which
//! neither `*` nor `bound_campaigns:*` grants. A personal key is also capped at
//! its owner's role: the route is pinned to `bound_send:create` in
//! `owner.rs`. The `weldbound-sending` kill switch is read from the
//! workspace's flags, which the server layers over `/v1` after
//! authentication; the worker that sends reads it again on every tick. The
//! check report and a campaign's pause reason are written in the language of
//! `Accept-Language`.
//!
//! | Route | Scope |
//! |---|---|
//! | `GET /bound/topics` | `bound_settings:read` |
//! | `POST /bound/contacts` | `bound_contacts:write` |
//! | `GET /bound/contacts/{email}` | `bound_contacts:read` |
//! | `POST /bound/contacts/{email}/unsubscribe` | `bound_contacts:write` |
//! | `GET /bound/campaigns`, `/campaigns/{id}`, `/campaigns/{id}/report` | `bound_campaigns:read` |
//! | `POST /bound/campaigns`, `PATCH /bound/campaigns/{id}` | `bound_campaigns:write` |
//! | `POST /bound/campaigns/{id}/schedule` | `bound_campaigns:send` (named only) |

use std::collections::HashMap;
use std::sync::OnceLock;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Extension, Path, RawQuery, State};
use axum::routing::{get, patch, post};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_bound_domain::campaigns::{
    DraftError, DraftFields, INVALID_DOCUMENT, MAX_LISTS, audience_json, campaign_event,
    campaign_json, create_draft, find_live, update_draft,
};
use weldsuite_bound_domain::checks::{CheckContext, Locale};
use weldsuite_bound_domain::config::BoundConfig;
use weldsuite_bound_domain::consent::{self, Actor, Evidence, Source};
use weldsuite_bound_domain::email::{is_plausible_email, normalize_email};
use weldsuite_bound_domain::send::{self, StateError};
use weldsuite_bound_domain::signup::{self, SignupError, SignupInput};
use weldsuite_catalogs::entity_events::{
    BOUND_CAMPAIGN_CREATED, BOUND_CAMPAIGN_SCHEDULED, BOUND_CAMPAIGN_UPDATED,
    BOUND_SUBSCRIPTION_SUBSCRIBED, BOUND_SUBSCRIPTION_UNSUBSCRIBED,
};
use weldsuite_catalogs::flags::WELDBOUND_SENDING;
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_pipeline::Flags;
use weldsuite_schema::tenant::{
    bound_campaigns, bound_events, bound_links, bound_sends, bound_subscriptions, bound_topics,
};
use weldsuite_zod::{Hook, Parsed};

use crate::ExternalApiState;
use crate::crud::{Answer, Caller, Fail, created, list_query, ok};
use crate::list::Page;
use crate::session::{bad_request, conflict, forbidden, not_found, not_found_resource};
use crate::simple::scoped;
use crate::zod::{self, Keys, N, S, Z};

type St = State<ExternalApiState>;

/// A campaign's statuses (`bound_campaigns.status`).
const CAMPAIGN_STATUSES: &[&str] = &[
    "draft",
    "scheduled",
    "sending",
    "paused",
    "sent",
    "cancelled",
    "failed",
];

/// The report's domains table and timeline sizes, as the app's report.
const REPORT_DOMAINS: u64 = 25;
const REPORT_HOURS: u64 = 24 * 30;

/// `POST /bound/contacts`.
const SUBSCRIBE: Z = Z::Obj(
    &[
        (
            "email",
            Z::Str(&[S::Trim, S::Lower, S::Email(None), S::Max(320, None)]),
        ),
        ("firstName", Z::Opt(&Z::Str(&[S::Trim, S::Max(100, None)]))),
        ("lastName", Z::Opt(&Z::Str(&[S::Trim, S::Max(100, None)]))),
        (
            "topicIds",
            Z::Opt(&Z::Arr(
                &Z::Str(&[S::Min(1, None), S::Max(30, None)]),
                None,
                Some((50, None)),
            )),
        ),
        ("doubleOptIn", Z::Opt(&Z::Bool)),
        (
            "consentText",
            Z::Str(&[S::Trim, S::Min(1, None), S::Max(2000, None)]),
        ),
    ],
    Keys::Strip,
);

/// `POST /bound/contacts/{email}/unsubscribe`.
const UNSUBSCRIBE: Z = Z::Obj(
    &[
        (
            "topicId",
            Z::Opt(&Z::Str(&[S::Min(1, None), S::Max(30, None)])),
        ),
        ("reason", Z::Opt(&Z::Str(&[S::Trim, S::Max(255, None)]))),
    ],
    Keys::Strip,
);

/// `GET /bound/campaigns`.
const LIST_CAMPAIGNS: Z = Z::Obj(
    &[
        ("cursor", Z::Opt(&Z::Str(&[]))),
        (
            "limit",
            Z::Opt(&Z::CoerceNum(&[
                N::Min(1.0, true, None),
                N::Max(200.0, true, None),
            ])),
        ),
        ("status", Z::Opt(&Z::Enum(CAMPAIGN_STATUSES, None))),
    ],
    Keys::Strip,
);

/// A text that is an email address, once trimmed (as the app's route does).
fn plausible_address(value: Option<&Value>, hook: &mut Hook) {
    if let Some(Value::String(text)) = value
        && !is_plausible_email(text)
    {
        hook.fail("Enter a valid email address");
    }
}

/// A text that is a date and time as RFC 3339 writes it.
fn rfc3339(value: Option<&Value>, hook: &mut Hook) {
    if let Some(Value::String(text)) = value
        && OffsetDateTime::parse(text, &Rfc3339).is_err()
    {
        hook.fail("Use a date and time like 2026-12-24T09:00:00Z");
    }
}

/// An id of a list, topic or template.
const ID: Z = Z::Str(&[S::Min(1, None), S::Max(30, None)]);
/// The lists of an audience; leaving a key out means none.
const LISTS: Z = Z::Arr(&ID, None, Some((MAX_LISTS, None)));
const AUDIENCE: Z = Z::Obj(
    &[
        ("listIds", Z::Opt(&LISTS)),
        ("excludeListIds", Z::Opt(&LISTS)),
    ],
    Keys::Strip,
);
const ADDRESS: Z = Z::Refine(
    &Z::Str(&[S::Trim, S::Min(1, None), S::Max(255, None)]),
    plausible_address,
);
const UTM_PART: Z = Z::Opt(&Z::Str(&[S::Max(255, None)]));
const UTM: Z = Z::Obj(
    &[
        ("source", UTM_PART),
        ("medium", UTM_PART),
        ("campaign", UTM_PART),
        ("term", UTM_PART),
        ("content", UTM_PART),
    ],
    Keys::Strip,
);
const CAMPAIGN_NAME: Z = Z::Str(&[S::Trim, S::Min(1, None), S::Max(255, None)]);

/// The body of a create (`name` required) and of an update (every field
/// optional); `null` clears a nullable one.
macro_rules! campaign_body {
    ($name:expr) => {
        Z::Obj(
            &[
                ("name", $name),
                ("topicId", Z::Opt(&Z::Nul(&ID))),
                ("audience", Z::Opt(&AUDIENCE)),
                ("subject", Z::Opt(&Z::Str(&[S::Max(998, None)]))),
                ("preheader", Z::Opt(&Z::Nul(&Z::Str(&[S::Max(500, None)])))),
                (
                    "fromName",
                    Z::Opt(&Z::Nul(&Z::Str(&[S::Trim, S::Max(255, None)]))),
                ),
                ("fromEmail", Z::Opt(&Z::Nul(&ADDRESS))),
                ("replyTo", Z::Opt(&Z::Nul(&ADDRESS))),
                ("templateId", Z::Opt(&Z::Nul(&ID))),
                ("document", Z::Opt(&Z::Nul(&Z::Obj(&[], Keys::Passthrough)))),
                ("trackOpens", Z::Opt(&Z::Bool)),
                ("trackClicks", Z::Opt(&Z::Bool)),
                ("utm", Z::Opt(&Z::Nul(&UTM))),
            ],
            Keys::Strip,
        )
    };
}

/// `POST /bound/campaigns`.
const CREATE_CAMPAIGN: Z = campaign_body!(CAMPAIGN_NAME);
/// `PATCH /bound/campaigns/{id}`.
const UPDATE_CAMPAIGN: Z = campaign_body!(Z::Opt(&CAMPAIGN_NAME));

/// `POST /bound/campaigns/{id}/schedule`; no body is "now".
const SCHEDULE: Z = Z::Obj(
    &[(
        "scheduledAt",
        Z::Opt(&Z::Nul(&Z::Refine(
            &Z::Str(&[S::Trim, S::Min(1, None), S::Max(64, None)]),
            rfc3339,
        ))),
    )],
    Keys::Strip,
);

/// WeldBound's routes under `/v1/bound`.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route("/bound/topics", scoped(get(topics), "bound_settings:read"))
        .route(
            "/bound/contacts",
            scoped(post(subscribe), "bound_contacts:write"),
        )
        .route(
            "/bound/contacts/{email}",
            scoped(get(contact), "bound_contacts:read"),
        )
        .route(
            "/bound/contacts/{email}/unsubscribe",
            scoped(post(unsubscribe), "bound_contacts:write"),
        )
        .route(
            "/bound/campaigns",
            scoped(get(campaigns), "bound_campaigns:read")
                .merge(scoped(post(create_campaign), "bound_campaigns:write")),
        )
        .route(
            "/bound/campaigns/{id}",
            scoped(get(campaign), "bound_campaigns:read")
                .merge(scoped(patch(update_campaign), "bound_campaigns:write")),
        )
        .route(
            "/bound/campaigns/{id}/schedule",
            scoped(post(schedule_campaign), "bound_campaigns:send"),
        )
        .route(
            "/bound/campaigns/{id}/report",
            scoped(get(report), "bound_campaigns:read"),
        )
}

/// The deployment's WeldBound settings (the link domain and the marketing
/// pool's transport), read once from the environment.
fn config() -> &'static BoundConfig {
    static CONFIG: OnceLock<BoundConfig> = OnceLock::new();
    CONFIG.get_or_init(BoundConfig::from_env)
}

/// The proof the API records: the key (or its owner) made the request, with
/// the consent text the caller states.
fn evidence(caller: &Caller, consent_text: Option<String>) -> Evidence {
    Evidence {
        source: Source::Api,
        source_id: Some(caller.session.key_id.clone()),
        consent_text,
        ip: None,
        user_agent: None,
        actor: Actor::Member(caller.session.actor().to_owned()),
        note: None,
    }
}

// ── topics ───────────────────────────────────────────────────────────────

/// A topic as the API shows it.
fn topic_json(row: &bound_topics::Model) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "isDefault": row.is_default,
        "visible": row.visible,
    })
}

/// `GET /bound/topics`: the live topics, the default first.
async fn topics(caller: Caller) -> Answer {
    let rows = bound_topics::Entity::find()
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .order_by_desc(bound_topics::Column::IsDefault)
        .order_by_asc(bound_topics::Column::Position)
        .order_by_asc(bound_topics::Column::Name)
        .all(&orm(&caller.db))
        .await?;
    ok(Value::Array(rows.iter().map(topic_json).collect()))
}

/// The names of the topics, by id.
async fn topic_names(
    caller: &Caller,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, sea_orm::DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(bound_topics::Entity::find()
        .filter(bound_topics::Column::Id.is_in(ids))
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|topic| (topic.id, topic.name))
        .collect())
}

// ── contacts ─────────────────────────────────────────────────────────────

/// A subscription as the API shows it: the status and its dates, never the
/// consent evidence (address of the browser, token).
fn subscription_json(row: &bound_subscriptions::Model, names: &HashMap<String, String>) -> Value {
    let full = serde_json::to_value(row).unwrap_or(Value::Null);
    let mut out = Map::new();
    for key in [
        "id",
        "topicId",
        "status",
        "source",
        "requestedAt",
        "confirmedAt",
        "unsubscribedAt",
        "unsubscribeReason",
        "lastSentAt",
        "lastOpenedAt",
        "lastClickedAt",
    ] {
        out.insert(
            key.to_owned(),
            full.get(key).cloned().unwrap_or(Value::Null),
        );
    }
    out.insert(
        "topicName".to_owned(),
        names
            .get(&row.topic_id)
            .map_or(Value::Null, |name| json!(name)),
    );
    Value::Object(out)
}

/// Every subscription of an address, oldest first.
async fn subscriptions_of(
    caller: &Caller,
    email: &str,
) -> Result<Vec<bound_subscriptions::Model>, sea_orm::DbErr> {
    bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::Email.eq(email))
        .order_by_asc(bound_subscriptions::Column::CreatedAt)
        .order_by_asc(bound_subscriptions::Column::Id)
        .all(&orm(&caller.db))
        .await
}

/// The contact's answer: the address, the person and every subscription.
async fn contact_json(
    caller: &Caller,
    email: &str,
    rows: &[bound_subscriptions::Model],
) -> Result<Value, sea_orm::DbErr> {
    let names = topic_names(caller, rows.iter().map(|r| r.topic_id.clone()).collect()).await?;
    Ok(json!({
        "email": email,
        "personId": rows.first().map(|row| row.person_id.clone()),
        "subscriptions": rows.iter().map(|row| subscription_json(row, &names)).collect::<Vec<_>>(),
    }))
}

/// `POST /bound/contacts`: subscribe an address to topics. Double opt-in
/// unless the caller says otherwise; `consentText` is how the person agreed.
async fn subscribe(State(state): St, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&SUBSCRIBE, &headers, &body)?;
    let email = parsed.text("email").unwrap_or_default().to_owned();
    let topic_ids: Vec<String> = parsed
        .get("topicIds")
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(|id| id.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let double_opt_in = parsed
        .get("doubleOptIn")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let evidence = evidence(&caller, parsed.text("consentText").map(str::to_owned));
    let result = signup::signup(
        &caller.db,
        config(),
        &caller.session.workspace_id,
        SignupInput {
            email: &email,
            first_name: parsed.text("firstName"),
            last_name: parsed.text("lastName"),
            topic_ids: &topic_ids,
            double_opt_in,
            evidence: &evidence,
        },
    )
    .await
    .map_err(|error| match error {
        SignupError::Invalid(message) => crate::crud::Fail::from(bad_request(message)),
        SignupError::Db(error) => crate::crud::Fail::from(error),
    })?;

    let email = normalize_email(&email);
    if result.suppressed {
        return ok(json!({
            "email": email,
            "personId": null,
            "suppressed": true,
            "confirmationSent": false,
            "subscriptions": [],
        }));
    }
    for row in &result.subscribed {
        caller.publish(
            &state.events,
            BOUND_SUBSCRIPTION_SUBSCRIBED,
            &row.id,
            consent::subscription_event_data(row),
        );
    }
    let names = topic_names(
        &caller,
        result
            .subscribed
            .iter()
            .chain(&result.pending)
            .chain(&result.already)
            .map(|row| row.topic_id.clone())
            .collect(),
    )
    .await?;
    let subscriptions: Vec<Value> = result
        .subscribed
        .iter()
        .chain(&result.pending)
        .chain(&result.already)
        .map(|row| subscription_json(row, &names))
        .collect();
    let data = json!({
        "email": email,
        "personId": result.person_id,
        "suppressed": false,
        "confirmationSent": result.confirmation_sent,
        "subscriptions": subscriptions,
    });
    // 201 when anything new was written, 200 when everyone was subscribed already.
    if result.subscribed.is_empty() && result.pending.is_empty() {
        ok(data)
    } else {
        created(data)
    }
}

/// `GET /bound/contacts/{email}`: an address's subscriptions.
async fn contact(caller: Caller, Path(email): Path<String>) -> Answer {
    let email = normalize_email(&email);
    let rows = subscriptions_of(&caller, &email).await?;
    if rows.is_empty() {
        return Err(not_found_resource("Subscriber").into());
    }
    ok(contact_json(&caller, &email, &rows).await?)
}

/// `POST /bound/contacts/{email}/unsubscribe`: one topic, or every topic
/// without `topicId`.
async fn unsubscribe(
    State(state): St,
    caller: Caller,
    Path(email): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UNSUBSCRIBE, &headers, &body)?;
    let email = normalize_email(&email);
    let topic_id = parsed.text("topicId");
    let rows = subscriptions_of(&caller, &email).await?;
    if rows.is_empty() || topic_id.is_some_and(|topic| rows.iter().all(|r| r.topic_id != topic)) {
        return Err(not_found_resource("Subscription").into());
    }
    let evidence = evidence(&caller, None);
    let mut person_ids: Vec<&str> = Vec::new();
    for row in &rows {
        if !person_ids.contains(&row.person_id.as_str()) {
            person_ids.push(&row.person_id);
        }
    }
    for person_id in person_ids {
        let changed = consent::unsubscribe(
            &caller.db,
            person_id,
            topic_id,
            parsed.text("reason"),
            &evidence,
        )
        .await?;
        for row in &changed {
            caller.publish(
                &state.events,
                BOUND_SUBSCRIPTION_UNSUBSCRIBED,
                &row.id,
                consent::subscription_event_data(row),
            );
        }
    }
    let rows = subscriptions_of(&caller, &email).await?;
    ok(contact_json(&caller, &email, &rows).await?)
}

// ── campaigns ────────────────────────────────────────────────────────────

/// The live campaign `id`.
async fn live_campaign(
    caller: &Caller,
    id: &str,
) -> Result<bound_campaigns::Model, crate::crud::Fail> {
    find_live(&caller.db, id)
        .await?
        .ok_or_else(|| not_found("Campaign", id).into())
}

/// `GET /bound/campaigns`: newest first, by `status`, cursor-paged.
async fn campaigns(caller: Caller, RawQuery(raw): RawQuery, headers: HeaderMap) -> Answer {
    use bound_campaigns::Column;
    let parsed = zod::query(&LIST_CAMPAIGNS, raw.as_deref())?;
    let query = list_query(&parsed);
    let conn = orm(&caller.db);
    let mut filter = Condition::all().add(Column::DeletedAt.is_null());
    if let Some(status) = parsed.text("status") {
        filter = filter.add(Column::Status.eq(status));
    }
    let total = bound_campaigns::Entity::find()
        .filter(filter.clone())
        .count(&conn)
        .await?;
    // `if (q.cursor)`: an empty cursor is none; one that names no row is a 400.
    if let Some(cursor) = query.cursor.as_deref().filter(|c| !c.is_empty()) {
        let Some(after) = bound_campaigns::Entity::find_by_id(cursor.to_owned())
            .one(&conn)
            .await?
        else {
            return Err(bad_request("Invalid cursor").into());
        };
        filter = filter.add(
            Condition::any()
                .add(Column::CreatedAt.lt(after.created_at))
                .add(
                    Condition::all()
                        .add(Column::CreatedAt.eq(after.created_at))
                        .add(Column::Id.lt(after.id)),
                ),
        );
    }
    let rows = bound_campaigns::Entity::find()
        .filter(filter)
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .limit(u64::try_from(query.limit).unwrap_or(0) + 1)
        .all(&conn)
        .await?;
    let locale = locale_of(&headers);
    let rows = rows
        .iter()
        .map(|row| campaign_json(row, false, locale))
        .collect();
    Ok(Page::of(rows, i64::try_from(total).unwrap_or(i64::MAX), query.limit).respond())
}

/// `GET /bound/campaigns/{id}`.
async fn campaign(caller: Caller, Path(id): Path<String>, headers: HeaderMap) -> Answer {
    let row = live_campaign(&caller, &id).await?;
    ok(campaign_json(&row, true, locale_of(&headers)))
}

/// The language of the request's `Accept-Language`, English without one:
/// the check report and the pause reason are written in it.
fn locale_of(headers: &HeaderMap) -> Locale {
    headers
        .get(http::header::ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .and_then(Locale::from_accept_language)
        .unwrap_or_default()
}

/// A draft's refusal as the public API answers it.
fn refuse_draft(error: DraftError, id: &str) -> Fail {
    match error {
        DraftError::Refused(error) => error.into(),
        DraftError::InvalidDocument(details) => ApiError::new(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            INVALID_DOCUMENT,
        )
        .with_details(details)
        .into(),
        DraftError::NotFound => not_found("Campaign", id).into(),
        DraftError::Db(error) => error.into(),
    }
}

/// Why a campaign could not be scheduled, as the app's route answers it: 404,
/// 409 for the wrong status, 422 `CHECKS_FAILED` with the check report in
/// `locale`.
fn refuse_schedule(error: StateError, id: &str, locale: Locale) -> Fail {
    match error {
        StateError::NotFound => not_found("Campaign", id).into(),
        StateError::Wrong(status) => conflict(format!(
            "The campaign is {status}: this is not possible now"
        ))
        .into(),
        StateError::ChecksFailed(report) => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CHECKS_FAILED",
            "The campaign is not ready to send",
        )
        .with_details(report.localized(locale))
        .into(),
        StateError::NeedsStaff => {
            forbidden("This campaign was paused again: contact support to resume it").into()
        }
        StateError::Suspended => {
            forbidden("Sending is suspended for this workspace: contact support").into()
        }
        StateError::Db(error) => error.into(),
    }
}

/// The texts at `key`: absent, null and anything else are none.
fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

/// A nullable text: `None` not sent, `Some(None)` cleared.
#[allow(clippy::option_option, reason = "not sent, cleared and set")]
fn nullable_text(parsed: &Parsed, key: &str) -> Option<Option<String>> {
    match parsed.get(key) {
        Some(Value::String(text)) => Some(Some(text.clone())),
        Some(Value::Null) => Some(None),
        _ => None,
    }
}

/// A nullable object: `None` not sent, `Some(None)` cleared.
#[allow(clippy::option_option, reason = "not sent, cleared and set")]
fn nullable_object(parsed: &Parsed, key: &str) -> Option<Option<Value>> {
    match parsed.get(key) {
        Some(value @ Value::Object(_)) => Some(Some(value.clone())),
        Some(Value::Null) => Some(None),
        _ => None,
    }
}

/// A parsed create or update body as the draft's fields.
fn draft_fields(parsed: &Parsed) -> DraftFields {
    DraftFields {
        name: parsed.text("name").map(str::to_owned),
        topic_id: nullable_text(parsed, "topicId"),
        audience: parsed
            .get("audience")
            .and_then(Value::as_object)
            .map(|audience| {
                audience_json(
                    &strings(audience.get("listIds")),
                    &strings(audience.get("excludeListIds")),
                )
            }),
        subject: parsed
            .get("subject")
            .and_then(Value::as_str)
            .map(str::to_owned),
        preheader: nullable_text(parsed, "preheader"),
        from_name: nullable_text(parsed, "fromName"),
        from_email: nullable_text(parsed, "fromEmail"),
        reply_to: nullable_text(parsed, "replyTo"),
        template_id: nullable_text(parsed, "templateId"),
        document: nullable_object(parsed, "document"),
        track_opens: parsed.get("trackOpens").and_then(Value::as_bool),
        track_clicks: parsed.get("trackClicks").and_then(Value::as_bool),
        utm: nullable_object(parsed, "utm"),
    }
}

/// `POST /bound/campaigns`: a new draft. The topic is the default one unless
/// sent; the content is the `document`, else the `templateId`'s copy.
async fn create_campaign(
    State(state): St,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_CAMPAIGN, &headers, &body)?;
    let row = create_draft(&caller.db, caller.session.actor(), draft_fields(&parsed))
        .await
        .map_err(|error| refuse_draft(error, ""))?;
    caller.publish(
        &state.events,
        BOUND_CAMPAIGN_CREATED,
        &row.id,
        campaign_event(&row),
    );
    // A new draft has no pause reason to translate.
    created(campaign_json(&row, true, Locale::EN))
}

/// `PATCH /bound/campaigns/{id}`: a draft, or a paused campaign (which keeps
/// its subject and content). Anything else is a 409.
async fn update_campaign(
    State(state): St,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_CAMPAIGN, &headers, &body)?;
    let updated = update_draft(
        &caller.db,
        caller.session.actor(),
        &id,
        draft_fields(&parsed),
    )
    .await
    .map_err(|error| refuse_draft(error, &id))?;
    if updated.changed {
        caller.publish(
            &state.events,
            BOUND_CAMPAIGN_UPDATED,
            &updated.row.id,
            campaign_event(&updated.row),
        );
    }
    ok(campaign_json(&updated.row, true, locale_of(&headers)))
}

/// `{ "scheduledAt": ISO | null }`; no body is "now".
fn scheduled_at(headers: &HeaderMap, body: &Bytes) -> Result<Option<OffsetDateTime>, Fail> {
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(None);
    }
    let parsed = zod::json(&SCHEDULE, headers, body)?;
    Ok(parsed
        .text("scheduledAt")
        .and_then(|text| OffsetDateTime::parse(text, &Rfc3339).ok()))
}

/// `POST /bound/campaigns/{id}/schedule`: runs the app's checks and schedules
/// the draft (now, or at `scheduledAt`). 422 with the check report when one
/// fails, 409 unless the campaign is a draft.
async fn schedule_campaign(
    State(state): St,
    caller: Caller,
    Path(id): Path<String>,
    flags: Option<Extension<Flags>>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let at = scheduled_at(&headers, &body)?;
    let master = caller
        .master
        .clone()
        .unwrap_or_else(|| state.master.clone());
    let workspace_id = caller.session.workspace_id.as_str();
    let workspace_name = send::workspace_name(&master, workspace_id).await?;
    let sending_enabled = match flags {
        Some(Extension(flags)) => flags.is_on(WELDBOUND_SENDING).await,
        None => true,
    };
    let context = CheckContext {
        tenant: &caller.db,
        master: &master,
        workspace_id,
        workspace_name: &workspace_name,
        config: config(),
        sending_enabled,
        now: OffsetDateTime::now_utc(),
    };
    let campaign = send::schedule(&context, &id, at)
        .await
        .map_err(|error| refuse_schedule(error, &id, locale_of(&headers)))?;
    let data = send::campaign_event_data(&campaign);
    caller.publish(
        &state.events,
        BOUND_CAMPAIGN_SCHEDULED,
        &campaign.id,
        data.clone(),
    );
    ok(data)
}

/// `part / base` as a fraction from 0 to 1; no base, no rate.
fn ratio(part: i32, base: i32) -> f64 {
    if base <= 0 {
        0.0
    } else {
        (f64::from(part.max(0)) / f64::from(base)).clamp(0.0, 1.0)
    }
}

/// The report's rates: delivered is the base of opens, clicks, unsubscribes
/// and complaints; submitted the base of delivery and bounces.
fn rates(row: &bound_campaigns::Model) -> Value {
    json!({
        "delivery": ratio(row.delivered_count, row.submitted_count),
        "bounce": ratio(row.bounced_count, row.submitted_count),
        "open": ratio(row.opened_count, row.delivered_count),
        "click": ratio(row.clicked_count, row.delivered_count),
        "unsubscribe": ratio(row.unsubscribed_count, row.delivered_count),
        "complaint": ratio(row.complained_count, row.delivered_count),
    })
}

fn counters(row: &bound_campaigns::Model) -> Value {
    json!({
        "recipientsTotal": row.recipients_total,
        "submittedCount": row.submitted_count,
        "deliveredCount": row.delivered_count,
        "bouncedCount": row.bounced_count,
        "softBouncedCount": row.soft_bounced_count,
        "failedCount": row.failed_count,
        "skippedCount": row.skipped_count,
        "openedCount": row.opened_count,
        "openTotal": row.open_total,
        "clickedCount": row.clicked_count,
        "clickTotal": row.click_total,
        "machineClickTotal": row.machine_click_total,
        "unsubscribedCount": row.unsubscribed_count,
        "complainedCount": row.complained_count,
    })
}

/// `GET /bound/campaigns/{id}/report`: the app's report, the same shape.
async fn report(caller: Caller, Path(id): Path<String>) -> Answer {
    let row = live_campaign(&caller, &id).await?;
    let conn = orm(&caller.db);

    let links = bound_links::Entity::find()
        .filter(bound_links::Column::CampaignId.eq(id.as_str()))
        .order_by_asc(bound_links::Column::Idx)
        .all(&conn)
        .await?
        .into_iter()
        .map(|link| {
            json!({
                "idx": link.idx,
                "url": link.url,
                "clickTotal": link.click_total,
                "clickUnique": link.click_unique,
            })
        })
        .collect::<Vec<_>>();

    // The recipients' domains, the busiest first.
    let domain = || Expr::cust("lower(split_part(\"email\", '@', 2))");
    let domains = bound_sends::Entity::find()
        .select_only()
        .column_as(domain(), "domain")
        .column_as(
            Expr::cust("count(*) filter (where \"delivered_at\" is not null)"),
            "delivered",
        )
        .column_as(
            Expr::cust("count(*) filter (where \"bounced_at\" is not null)"),
            "bounced",
        )
        .column_as(
            Expr::cust("count(*) filter (where \"first_opened_at\" is not null)"),
            "opened",
        )
        .column_as(
            Expr::cust("count(*) filter (where \"first_clicked_at\" is not null)"),
            "clicked",
        )
        .filter(bound_sends::Column::CampaignId.eq(id.as_str()))
        .group_by(domain())
        .order_by_desc(Expr::cust("count(*)"))
        .order_by_asc(domain())
        .limit(REPORT_DOMAINS)
        .into_tuple::<(String, i64, i64, i64, i64)>()
        .all(&conn)
        .await?
        .into_iter()
        .map(|(domain, delivered, bounced, opened, clicked)| {
            json!({
                "domain": domain,
                "delivered": delivered,
                "bounced": bounced,
                "opened": opened,
                "clicked": clicked,
            })
        })
        .collect::<Vec<_>>();

    // Opens and clicks per hour, without the machine ones.
    let hour = || {
        Expr::cust(
            "to_char(date_trunc('hour', \"created_at\" at time zone 'UTC'), 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
        )
    };
    let timeline = bound_events::Entity::find()
        .select_only()
        .column_as(hour(), "hour")
        .column_as(
            Expr::cust("count(*) filter (where \"kind\" = 'open')"),
            "opens",
        )
        .column_as(
            Expr::cust("count(*) filter (where \"kind\" = 'click')"),
            "clicks",
        )
        .filter(bound_events::Column::CampaignId.eq(id.as_str()))
        .filter(bound_events::Column::Machine.eq(false))
        .group_by(hour())
        .order_by_asc(hour())
        .limit(REPORT_HOURS)
        .into_tuple::<(String, i64, i64)>()
        .all(&conn)
        .await?
        .into_iter()
        .map(|(hour, opens, clicks)| json!({ "hour": hour, "opens": opens, "clicks": clicks }))
        .collect::<Vec<_>>();

    ok(json!({
        "counters": counters(&row),
        "rates": rates(&row),
        "links": links,
        "domains": domains,
        "timeline": timeline,
    }))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn rates_have_no_base_no_rate() {
        assert!((ratio(5, 0) - 0.0).abs() < f64::EPSILON);
        assert!((ratio(1, 4) - 0.25).abs() < f64::EPSILON);
        assert!((ratio(9, 4) - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn subscribe_needs_an_address_and_a_consent_text() {
        let valid =
            serde_json::json!({ "email": "Ada@Example.com ", "consentText": "Ticked the box" });
        let parsed = zod::parse(&SUBSCRIBE, &valid).expect("valid");
        assert_eq!(parsed.text("email"), Some("ada@example.com"));
        assert!(
            zod::parse(
                &SUBSCRIBE,
                &serde_json::json!({ "email": "ada@example.com" })
            )
            .is_err()
        );
        assert!(
            zod::parse(
                &SUBSCRIBE,
                &serde_json::json!({ "email": "ada@example.com", "consentText": "   " })
            )
            .is_err()
        );
        assert!(
            zod::parse(
                &SUBSCRIBE,
                &serde_json::json!({ "email": "nope", "consentText": "x" })
            )
            .is_err()
        );
    }

    fn body(schema: &Z, value: &Value) -> Result<Parsed, ()> {
        zod::parse(schema, value).map_err(|_| ())
    }

    #[test]
    fn a_new_campaign_needs_a_name() {
        assert!(body(&CREATE_CAMPAIGN, &json!({})).is_err());
        assert!(body(&CREATE_CAMPAIGN, &json!({ "name": "  " })).is_err());
        let parsed = body(&CREATE_CAMPAIGN, &json!({ "name": " Spring sale " })).unwrap();
        assert_eq!(parsed.text("name"), Some("Spring sale"));
        // An update needs nothing.
        assert!(body(&UPDATE_CAMPAIGN, &json!({})).is_ok());
        assert!(body(&UPDATE_CAMPAIGN, &json!({ "name": "" })).is_err());
    }

    #[test]
    fn addresses_ids_and_lists_are_checked() {
        let bad = |value: Value| body(&UPDATE_CAMPAIGN, &value).is_err();
        assert!(bad(json!({ "fromEmail": "nope" })));
        assert!(bad(json!({ "replyTo": "a@" })));
        assert!(bad(json!({ "topicId": "" })));
        assert!(bad(json!({ "topicId": "x".repeat(31) })));
        assert!(bad(json!({ "subject": "x".repeat(999) })));
        assert!(bad(json!({ "preheader": "x".repeat(501) })));
        assert!(bad(json!({ "audience": { "listIds": [""] } })));
        assert!(bad(json!({ "audience": { "listIds": "list_1" } })));
        assert!(bad(json!({ "trackOpens": "yes" })));
        assert!(bad(json!({ "document": "html" })));
        assert!(bad(json!({ "utm": { "source": 5 } })));
        let too_many: Vec<String> = (0..=MAX_LISTS).map(|n| format!("l{n}")).collect();
        assert!(bad(json!({ "audience": { "listIds": too_many } })));
        let ok = json!({
            "fromEmail": " hello@example.com ",
            "replyTo": null,
            "topicId": "btpc_1",
            "audience": { "listIds": ["list_1"] },
        });
        assert!(body(&UPDATE_CAMPAIGN, &ok).is_ok());
    }

    #[test]
    fn a_body_becomes_the_drafts_fields() {
        let parsed = body(
            &UPDATE_CAMPAIGN,
            &json!({
                "name": "Spring",
                "subject": "Hello {{contact.firstName}}",
                "preheader": null,
                "fromEmail": "hello@example.com",
                "topicId": "btpc_1",
                "audience": { "listIds": ["list_1", "list_2"] },
                "document": { "version": 1, "blocks": [] },
                "utm": { "source": "api" },
                "trackClicks": false,
                "ignored": true,
            }),
        )
        .unwrap();
        let fields = draft_fields(&parsed);
        assert_eq!(fields.name.as_deref(), Some("Spring"));
        assert_eq!(
            fields.subject.as_deref(),
            Some("Hello {{contact.firstName}}")
        );
        assert_eq!(fields.preheader, Some(None));
        assert_eq!(
            fields.from_email,
            Some(Some("hello@example.com".to_owned()))
        );
        assert_eq!(fields.reply_to, None);
        assert_eq!(fields.topic_id, Some(Some("btpc_1".to_owned())));
        assert_eq!(
            fields.audience,
            Some(json!({ "listIds": ["list_1", "list_2"], "excludeListIds": [] }))
        );
        assert_eq!(
            fields.document,
            Some(Some(json!({ "version": 1, "blocks": [] })))
        );
        assert_eq!(fields.utm, Some(Some(json!({ "source": "api" }))));
        assert_eq!(fields.track_clicks, Some(false));
        assert_eq!(fields.track_opens, None);
        assert!(fields.touches_content());
        // Nothing sent is nothing to change.
        let empty = draft_fields(&body(&UPDATE_CAMPAIGN, &json!({})).unwrap());
        assert!(empty.is_empty());
        // Null clears.
        let cleared = draft_fields(
            &body(
                &UPDATE_CAMPAIGN,
                &json!({ "document": null, "templateId": null, "topicId": null }),
            )
            .unwrap(),
        );
        assert_eq!(cleared.document, Some(None));
        assert_eq!(cleared.template_id, Some(None));
        assert_eq!(cleared.topic_id, Some(None));
    }

    #[test]
    fn a_schedule_takes_no_body_or_an_rfc3339_time() {
        let headers = HeaderMap::new();
        assert_eq!(scheduled_at(&headers, &Bytes::new()).ok().flatten(), None);
        assert_eq!(
            scheduled_at(&headers, &Bytes::from_static(b" \n"))
                .ok()
                .flatten(),
            None
        );
        let mut json_headers = HeaderMap::new();
        json_headers.insert(
            http::header::CONTENT_TYPE,
            http::HeaderValue::from_static("application/json"),
        );
        let at = scheduled_at(
            &json_headers,
            &Bytes::from_static(br#"{"scheduledAt":"2026-12-24T09:00:00Z"}"#),
        )
        .ok()
        .flatten()
        .unwrap();
        assert_eq!(at.unix_timestamp(), 1_798_102_800);
        assert!(
            scheduled_at(
                &json_headers,
                &Bytes::from_static(br#"{"scheduledAt":null}"#)
            )
            .is_ok_and(|at| at.is_none())
        );
        for bad in [
            r#"{"scheduledAt":"tomorrow"}"#,
            r#"{"scheduledAt":""}"#,
            r#"{"scheduledAt":5}"#,
        ] {
            assert!(
                scheduled_at(&json_headers, &Bytes::copy_from_slice(bad.as_bytes())).is_err(),
                "{bad}"
            );
        }
    }

    #[tokio::test]
    async fn a_failed_check_is_a_422_with_the_report_and_the_wrong_status_a_409() {
        use weldsuite_bound_domain::checks::{Check, CheckReport};
        use weldsuite_bound_domain::text::Msg;
        let report = CheckReport {
            ok: false,
            checks: vec![Check {
                key: "subject",
                ok: false,
                message: "Write a subject line".to_owned(),
                msg: Some(Msg::new("checks.subjectMissing")),
            }],
        };
        let failed = refuse_schedule(
            StateError::ChecksFailed(report),
            "bcmp_1",
            Locale::from_accept_language("nl-NL,nl;q=0.9").unwrap_or_default(),
        )
        .0;
        assert_eq!(failed.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let bytes = axum::body::to_bytes(failed.into_body(), usize::MAX)
            .await
            .unwrap();
        let answer: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(answer["error"]["code"], "CHECKS_FAILED");
        assert_eq!(answer["error"]["details"]["checks"][0]["key"], "subject");
        assert_eq!(
            answer["error"]["details"]["checks"][0]["message"],
            "Schrijf een onderwerpregel"
        );
        assert_eq!(
            refuse_schedule(StateError::Wrong("sent".to_owned()), "bcmp_1", Locale::EN)
                .0
                .status(),
            StatusCode::CONFLICT
        );
        assert_eq!(
            refuse_schedule(StateError::NotFound, "bcmp_1", Locale::EN)
                .0
                .status(),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn a_drafts_refusals_keep_their_statuses() {
        let status = |error| refuse_draft(error, "bcmp_1").0.status();
        assert_eq!(
            status(DraftError::Refused(ApiError::bad_request(
                "The topic does not exist"
            ))),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            status(DraftError::InvalidDocument(json!([]))),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(status(DraftError::NotFound), StatusCode::NOT_FOUND);
        assert_eq!(
            status(DraftError::Refused(ApiError::conflict(
                "A campaign can only be changed while it is a draft or paused"
            ))),
            StatusCode::CONFLICT
        );
    }

    #[test]
    fn the_list_takes_a_known_status_only() {
        assert!(zod::query(&LIST_CAMPAIGNS, Some("status=sent&limit=10")).is_ok());
        assert!(zod::query(&LIST_CAMPAIGNS, Some("status=nope")).is_err());
    }
}
