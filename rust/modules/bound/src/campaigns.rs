//! /campaigns: CRUD, duplicate, report, recipients. Checks, test sends,
//! schedule, pause, resume and cancel are `sending.rs`'s.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_bound_domain::campaigns::{
    DraftFields, MAX_LISTS, blank_campaign, campaign_event, campaign_json, create_draft,
    delete_refusal, find_live, insert_campaign, update_draft,
};
use weldsuite_bound_domain::email::is_plausible_email;
use weldsuite_bound_domain::text::Locale;
use weldsuite_catalogs::entity_events::{
    BOUND_CAMPAIGN_CREATED, BOUND_CAMPAIGN_DELETED, BOUND_CAMPAIGN_UPDATED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::like::escape_like;
use weldsuite_kit::validation::{Field, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{bound_campaigns, bound_events, bound_links, bound_sends};

use crate::templates::{
    PageParams, after_cursor, encode_cursor, nullable, page_params, refuse_draft,
};
use crate::sending::locale_of;
use crate::{BoundState, Caller, Refusal, answer, validate, validate_query};

/// The statuses a campaign moves through.
const STATUSES: [&str; 7] = [
    "draft",
    "scheduled",
    "sending",
    "paused",
    "sent",
    "cancelled",
    "failed",
];
/// The statuses of a recipient's send.
const SEND_STATUSES: [&str; 9] = [
    "queued",
    "submitting",
    "submitted",
    "delivered",
    "deferred",
    "bounced",
    "failed",
    "skipped",
    "unknown",
];
/// The report's domains table, and its timeline in hours.
const REPORT_DOMAINS: u64 = 25;
const REPORT_HOURS: u64 = 24 * 30;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_CAMPAIGNS_READ]);
    Router::new()
        .route(
            "/campaigns",
            get(list)
                .route_layer(read())
                .merge(post(create).route_layer(gate.require([perm::BOUND_CAMPAIGNS_CREATE]))),
        )
        .route(
            "/campaigns/{id}",
            get(read_one)
                .route_layer(read())
                .merge(
                    axum::routing::patch(update)
                        .route_layer(gate.require([perm::BOUND_CAMPAIGNS_UPDATE])),
                )
                .merge(
                    axum::routing::delete(delete)
                        .route_layer(gate.require([perm::BOUND_CAMPAIGNS_DELETE])),
                ),
        )
        .route(
            "/campaigns/{id}/duplicate",
            post(duplicate).route_layer(gate.require([perm::BOUND_CAMPAIGNS_CREATE])),
        )
        .route("/campaigns/{id}/report", get(report).route_layer(read()))
        .route(
            "/campaigns/{id}/recipients",
            get(recipients).route_layer(read()),
        )
}

async fn live_campaign(db: &PgPool, id: &str) -> Result<bound_campaigns::Model, Refusal> {
    find_live(db, id)
        .await?
        .ok_or_else(|| Refusal::not_found("Campaign", id))
}

// ── reading a create or update body ──────────────────────────────────────

fn address(issues: &mut Issues, body: &Map<String, Value>, key: &str) -> Option<Option<String>> {
    let value = nullable(issues.text_with(
        body,
        key,
        Presence::Nullish,
        Text::trimmed(Some(1), Some(255)),
    ));
    if let Some(Some(email)) = &value
        && !is_plausible_email(email)
    {
        issues.custom(key, "Enter a valid email address");
    }
    value
}

fn lists(issues: &mut Issues, body: &Map<String, Value>, key: &str) -> Vec<String> {
    issues
        .list(
            body,
            key,
            Presence::Required,
            None,
            Some(MAX_LISTS),
            |issues, item| issues.item_text(item, Text::length(Some(1), Some(30))),
        )
        .into_option()
        .unwrap_or_default()
}

fn read_fields(issues: &mut Issues, body: &Map<String, Value>, create: bool) -> DraftFields {
    let name_presence = if create {
        Presence::Required
    } else {
        Presence::Optional
    };
    let name = issues
        .text_with(
            body,
            "name",
            name_presence,
            Text::trimmed(Some(1), Some(255)),
        )
        .into_option();
    let topic_id = nullable(issues.text(body, "topicId", Presence::Nullish, Some(1), Some(30)));
    let audience = issues
        .nested(body, "audience", Presence::Optional, |issues, fields| {
            json!({
                "listIds": lists(issues, fields, "listIds"),
                "excludeListIds": lists(issues, fields, "excludeListIds"),
            })
        })
        .into_option();
    let subject = issues
        .text(body, "subject", Presence::Optional, None, Some(998))
        .into_option();
    let preheader = nullable(issues.text(body, "preheader", Presence::Nullish, None, Some(500)));
    let from_name = nullable(issues.text_with(
        body,
        "fromName",
        Presence::Nullish,
        Text::trimmed(None, Some(255)),
    ));
    let from_email = address(issues, body, "fromEmail");
    let reply_to = address(issues, body, "replyTo");
    let template_id =
        nullable(issues.text(body, "templateId", Presence::Nullish, Some(1), Some(30)));
    let document = match body.get("document") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(value @ Value::Object(_)) => Some(Some(value.clone())),
        Some(_) => {
            issues.custom("document", "Expected an object");
            None
        }
    };
    let track_opens = issues
        .boolean(body, "trackOpens", Presence::Optional)
        .into_option();
    let track_clicks = issues
        .boolean(body, "trackClicks", Presence::Optional)
        .into_option();
    let utm = match issues.nested(body, "utm", Presence::Nullish, |issues, fields| {
        let mut utm = Map::new();
        for key in ["source", "medium", "campaign", "term", "content"] {
            if let Some(text) = issues
                .text(fields, key, Presence::Optional, None, Some(255))
                .into_option()
            {
                utm.insert(key.to_owned(), Value::String(text));
            }
        }
        Value::Object(utm)
    }) {
        Field::Set(value) => Some(Some(value)),
        Field::Null => Some(None),
        Field::Absent => None,
    };
    DraftFields {
        name,
        topic_id,
        audience,
        subject,
        preheader,
        from_name,
        from_email,
        reply_to,
        template_id,
        document,
        track_opens,
        track_clicks,
        utm,
    }
}

// ── list ─────────────────────────────────────────────────────────────────

struct ListQuery {
    status: Option<String>,
    page: PageParams,
}

async fn list(caller: Caller, RawQuery(query): RawQuery, headers: HeaderMap) -> Response {
    answer(list_inner(&caller, query.as_deref(), locale_of(&headers)).await)
}

async fn list_inner(
    caller: &Caller,
    raw: Option<&str>,
    locale: Locale,
) -> Result<Response, Refusal> {
    use bound_campaigns::Column as C;
    let query = validate_query(raw, |issues, query| ListQuery {
        status: issues
            .choice(query, "status", Presence::Optional, &STATUSES)
            .into_option(),
        page: page_params(issues, query),
    })?;
    let conn = orm(&caller.db);
    let mut filter = Condition::all().add(C::DeletedAt.is_null());
    if let Some(status) = &query.status {
        filter = filter.add(C::Status.eq(status.clone()));
    }
    if let Some(search) = &query.page.search {
        filter = filter.add(C::Name.ilike(format!("%{}%", escape_like(search))));
    }
    let total = bound_campaigns::Entity::find()
        .filter(filter.clone())
        .count(&conn)
        .await?;
    let mut select = bound_campaigns::Entity::find().filter(filter);
    if let Some(cursor) = &query.page.cursor {
        select = select.filter(after_cursor(C::CreatedAt, C::Id, cursor));
    }
    let limit = query.page.limit;
    let mut rows = select
        .order_by_desc(C::CreatedAt)
        .order_by_desc(C::Id)
        .limit(limit + 1)
        .all(&conn)
        .await?;
    let has_more = rows.len() as u64 > limit;
    rows.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let cursor = if has_more {
        rows.last()
            .and_then(|row| encode_cursor(row.created_at, &row.id))
    } else {
        None
    };
    let data = rows
        .iter()
        .map(|row| campaign_json(row, false, locale))
        .collect();
    Ok(List::new(data, Pagination::new(total, has_more, cursor)).into_response())
}

async fn read_one(caller: Caller, Path(id): Path<String>, headers: HeaderMap) -> Response {
    let locale = locale_of(&headers);
    answer(
        live_campaign(&caller.db, &id)
            .await
            .map(|row| Data(campaign_json(&row, true, locale)).into_response()),
    )
}

// ── create ───────────────────────────────────────────────────────────────

async fn create(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(create_inner(&state, &caller, &headers, &body).await)
}

async fn create_inner(
    state: &BoundState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let fields = validate(headers, body, |issues, body| {
        read_fields(issues, body, true)
    })?;
    let row = create_draft(&caller.db, &caller.user_id, fields)
        .await
        .map_err(|error| refuse_draft(error, ""))?;
    caller.publish(
        state,
        BOUND_CAMPAIGN_CREATED,
        &row.id,
        &campaign_event(&row),
    );
    // A new draft has no pause reason to translate.
    Ok(Created(campaign_json(&row, true, Locale::EN)).into_response())
}

// ── update ───────────────────────────────────────────────────────────────

async fn update(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(update_inner(&state, &caller, &id, &headers, &body).await)
}

async fn update_inner(
    state: &BoundState,
    caller: &Caller,
    id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let fields = validate(headers, body, |issues, body| {
        read_fields(issues, body, false)
    })?;
    let updated = update_draft(&caller.db, &caller.user_id, id, fields)
        .await
        .map_err(|error| refuse_draft(error, id))?;
    if updated.changed {
        caller.publish(
            state,
            BOUND_CAMPAIGN_UPDATED,
            &updated.row.id,
            &campaign_event(&updated.row),
        );
    }
    Ok(Data(campaign_json(&updated.row, true, locale_of(headers))).into_response())
}

// ── delete and duplicate ─────────────────────────────────────────────────

async fn delete(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(delete_inner(&state, &caller, &id).await)
}

async fn delete_inner(state: &BoundState, caller: &Caller, id: &str) -> Result<Response, Refusal> {
    use bound_campaigns::Column as C;
    caller.writable()?;
    let current = live_campaign(&caller.db, id).await?;
    if let Some(message) = delete_refusal(&current.status) {
        return Err(ApiError::conflict(message).into());
    }
    let now = OffsetDateTime::now_utc();
    let result = bound_campaigns::Entity::update_many()
        .set(bound_campaigns::ActiveModel {
            deleted_at: Set(Some(now)),
            updated_at: Set(now),
            updated_by: Set(Some(caller.user_id.clone())),
            ..Default::default()
        })
        .filter(C::Id.eq(id))
        .filter(C::Status.eq(current.status.clone()))
        .filter(C::DeletedAt.is_null())
        .exec(&orm(&caller.db))
        .await?;
    if result.rows_affected == 0 {
        return Err(ApiError::conflict("The campaign changed while you were deleting it").into());
    }
    caller.publish(state, BOUND_CAMPAIGN_DELETED, id, &campaign_event(&current));
    Ok(NoContent.into_response())
}

async fn duplicate(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(duplicate_inner(&state, &caller, &id).await)
}

async fn duplicate_inner(
    state: &BoundState,
    caller: &Caller,
    id: &str,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let source = live_campaign(&caller.db, id).await?;
    let name: String = format!("Copy of {}", source.name)
        .chars()
        .take(255)
        .collect();
    let mut row = blank_campaign(
        generate_id("bcmp"),
        name,
        &caller.user_id,
        OffsetDateTime::now_utc(),
    );
    row.topic_id = source.topic_id;
    row.audience = source.audience;
    row.subject = source.subject;
    row.preheader = source.preheader;
    row.from_name = source.from_name;
    row.from_email = source.from_email;
    row.reply_to = source.reply_to;
    row.template_id = source.template_id;
    row.document = source.document;
    row.track_opens = source.track_opens;
    row.track_clicks = source.track_clicks;
    row.utm = source.utm;
    let row = insert_campaign(&caller.db, row).await?;
    caller.publish(
        state,
        BOUND_CAMPAIGN_CREATED,
        &row.id,
        &campaign_event(&row),
    );
    // A new draft has no pause reason to translate.
    Ok(Created(campaign_json(&row, true, Locale::EN)).into_response())
}

// ── report ───────────────────────────────────────────────────────────────

/// `part / base` as a fraction from 0 to 1; no base, no rate.
#[allow(clippy::cast_precision_loss)]
fn ratio(part: i32, base: i32) -> f64 {
    if base <= 0 {
        0.0
    } else {
        (f64::from(part.max(0)) / f64::from(base)).clamp(0.0, 1.0)
    }
}

/// The report's rates: delivered is the base of opens, clicks,
/// unsubscribes and complaints; submitted the base of delivery and bounces.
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

async fn report(caller: Caller, Path(id): Path<String>) -> Response {
    answer(report_inner(&caller, &id).await)
}

async fn report_inner(caller: &Caller, id: &str) -> Result<Response, Refusal> {
    let row = live_campaign(&caller.db, id).await?;
    let conn = orm(&caller.db);

    let links = bound_links::Entity::find()
        .filter(bound_links::Column::CampaignId.eq(id))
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
        .filter(bound_sends::Column::CampaignId.eq(id))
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
        .filter(bound_events::Column::CampaignId.eq(id))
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

    Ok(Data(json!({
        "counters": counters(&row),
        "rates": rates(&row),
        "links": links,
        "domains": domains,
        "timeline": timeline,
    }))
    .into_response())
}

// ── recipients ───────────────────────────────────────────────────────────

struct RecipientsQuery {
    status: Option<String>,
    page: PageParams,
}

async fn recipients(caller: Caller, Path(id): Path<String>, RawQuery(query): RawQuery) -> Response {
    answer(recipients_inner(&caller, &id, query.as_deref()).await)
}

async fn recipients_inner(
    caller: &Caller,
    id: &str,
    raw: Option<&str>,
) -> Result<Response, Refusal> {
    use bound_sends::Column as S;
    let query = validate_query(raw, |issues, query| RecipientsQuery {
        status: issues
            .choice(query, "status", Presence::Optional, &SEND_STATUSES)
            .into_option(),
        page: page_params(issues, query),
    })?;
    live_campaign(&caller.db, id).await?;
    let conn = orm(&caller.db);
    let mut filter = Condition::all().add(S::CampaignId.eq(id));
    if let Some(status) = &query.status {
        filter = filter.add(S::Status.eq(status.clone()));
    }
    if let Some(search) = &query.page.search {
        filter = filter.add(S::Email.ilike(format!("%{}%", escape_like(search))));
    }
    let total = bound_sends::Entity::find()
        .filter(filter.clone())
        .count(&conn)
        .await?;
    let mut select = bound_sends::Entity::find().filter(filter);
    if let Some(cursor) = &query.page.cursor {
        select = select.filter(after_cursor(S::CreatedAt, S::Id, cursor));
    }
    let limit = query.page.limit;
    let mut rows = select
        .order_by_desc(S::CreatedAt)
        .order_by_desc(S::Id)
        .limit(limit + 1)
        .all(&conn)
        .await?;
    let has_more = rows.len() as u64 > limit;
    rows.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let cursor = if has_more {
        rows.last()
            .and_then(|row| encode_cursor(row.created_at, &row.id))
    } else {
        None
    };
    Ok(List::new(rows, Pagination::new(total, has_more, cursor)).into_response())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    fn row() -> bound_campaigns::Model {
        blank_campaign(
            "bcmp_1".to_owned(),
            "Spring".to_owned(),
            "user_1",
            OffsetDateTime::now_utc(),
        )
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn a_new_draft_has_every_counter_at_zero() {
        let report = rates(&row());
        for key in [
            "delivery",
            "bounce",
            "open",
            "click",
            "unsubscribe",
            "complaint",
        ] {
            assert!(near(report[key].as_f64().unwrap(), 0.0), "{key}");
        }
        assert_eq!(counters(&row())["recipientsTotal"], 0);
    }

    #[test]
    fn rates_use_delivered_and_submitted_as_their_bases() {
        let mut campaign = row();
        campaign.submitted_count = 200;
        campaign.delivered_count = 150;
        campaign.bounced_count = 30;
        campaign.opened_count = 75;
        campaign.clicked_count = 15;
        campaign.unsubscribed_count = 3;
        campaign.complained_count = 1;
        let report = rates(&campaign);
        assert!(near(report["delivery"].as_f64().unwrap(), 0.75));
        assert!(near(report["bounce"].as_f64().unwrap(), 0.15));
        assert!(near(report["open"].as_f64().unwrap(), 0.5));
        assert!(near(report["click"].as_f64().unwrap(), 0.1));
        assert!(near(report["unsubscribe"].as_f64().unwrap(), 0.02));
        assert!(near(report["complaint"].as_f64().unwrap(), 1.0 / 150.0));
    }

    #[test]
    fn a_rate_never_leaves_zero_to_one() {
        assert!(near(ratio(5, 0), 0.0));
        assert!(near(ratio(-3, 10), 0.0));
        assert!(near(ratio(12, 10), 1.0));
    }
}
