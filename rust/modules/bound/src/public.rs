//! The link domain's routes under `/public/bound`: click and open
//! tracking, one-click unsubscribe, the web view, images, the portal's pages
//! (unsubscribe, preferences, confirm) and the signup endpoint.
//!
//! No session: a signed token (`tokens`) or a publishable key is the
//! credential. Every handler finds the workspace from the token, verifies the
//! signature before it opens anything, and answers a forged, edited or
//! unknown token with the same 404 `NOT_FOUND`.

mod pages;
mod subscribe;

use std::time::Duration;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, LOCATION, REFERRER_POLICY,
    X_CONTENT_TYPE_OPTIONS,
};
use http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::Value;
use weldsuite_bound_domain::consent::{self, Actor, Evidence, Source};
use weldsuite_bound_domain::engagement;
use weldsuite_bound_domain::merge::{CampaignVars, ContactVars, MergeContext, WorkspaceVars};
use weldsuite_bound_domain::personalize::{
    Personalizer, RecipientLinks, Utm, append_utm, untracked_clicks,
};
use weldsuite_bound_domain::render::Rendered;
use weldsuite_bound_domain::tokens::{self, TokenKind, TokenParts, Urls};
use weldsuite_catalogs::entity_events::BOUND_SUBSCRIPTION_UNSUBSCRIBED;
use weldsuite_db::{Tenant, orm};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_schema::tenant::{
    bound_campaigns, bound_links, bound_sends, bound_subscriptions, people,
};

use crate::{BoundState, Refusal, answer};

/// The 1x1 transparent GIF of the open pixel.
const PIXEL: [u8; 43] = [
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00,
    0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
];

/// The web view's content security policy: no script, no frames, images over
/// https only.
const WEB_VIEW_CSP: &str = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub(crate) fn routes() -> Router<BoundState> {
    Router::new()
        .route("/c/{t}", get(click))
        .route("/o/{t}", get(open))
        .route("/l/{t}", get(list_unsubscribe_page).post(list_unsubscribe))
        .route("/v/{t}", get(web_view))
        .route("/a/{workspace_id}/{file}", get(asset))
        .merge(pages::routes())
        .route(
            "/subscribe",
            post(subscribe::subscribe).options(subscribe::preflight),
        )
}

// -- shared helpers ----------------------------------------------------------

pub(super) fn missing() -> Refusal {
    ApiError::new(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found").into()
}

/// The token, verified against the install's key: `None` when it is forged,
/// edited, of another kind, or there is no key.
pub(super) fn parse_token(key: Option<&str>, kind: TokenKind, token: &str) -> Option<TokenParts> {
    tokens::verify(key?.as_bytes(), kind, token).ok()
}

pub(super) fn verified(
    state: &BoundState,
    kind: TokenKind,
    token: &str,
) -> Result<TokenParts, Refusal> {
    parse_token(state.env.link_key.as_deref(), kind, token).ok_or_else(missing)
}

/// The workspace's tenant database.
pub(super) async fn open_tenant(state: &BoundState, workspace_id: &str) -> Result<Tenant, Refusal> {
    let workspaces = state.workspaces.as_ref().ok_or_else(|| {
        Refusal::from(ApiError::unavailable(
            "WeldBound is not available on this server",
        ))
    })?;
    let tenant = workspaces.tenant(workspace_id).await.map_err(|error| {
        tracing::debug!(%error, "[bound-public] a workspace did not open");
        missing()
    })?;
    if tenant.workspace_id != workspace_id {
        return Err(missing());
    }
    Ok(tenant)
}

/// An event context for a public route: the workspace, user `system`, source
/// `system`.
pub(super) fn system_context(tenant: &Tenant) -> EventContext {
    EventContext::from_ids(
        &tenant.workspace_id,
        tenant.clerk_org_id.as_deref(),
        "system",
    )
    .with_source(EventSource::System)
}

/// The caller's address: the `X-Forwarded-For` entry `trusted_proxies` from
/// the right, when it looks like an address.
pub(super) fn client_ip(headers: &HeaderMap, trusted_proxies: usize) -> Option<String> {
    let hops: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .filter(|hop| !hop.is_empty())
        .collect();
    hops.len()
        .checked_sub(trusted_proxies.max(1))
        .and_then(|at| hops.get(at))
        .filter(|ip| {
            (2..=45).contains(&ip.len())
                && ip
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() || matches!(b, b'.' | b':'))
        })
        .map(|ip| (*ip).to_owned())
}

pub(super) fn user_agent(headers: &HeaderMap) -> Option<String> {
    headers
        .get(http::header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .map(|agent| agent.chars().take(512).collect())
}

/// The consent evidence of a public action by the contact themselves.
pub(super) fn contact_evidence(
    state: &BoundState,
    headers: &HeaderMap,
    source: Source,
    note: Option<&str>,
) -> Evidence {
    Evidence {
        source,
        source_id: None,
        consent_text: None,
        ip: client_ip(headers, state.trusted_proxies),
        user_agent: user_agent(headers),
        actor: Actor::Contact,
        note: note.map(str::to_owned),
    }
}

/// The 429 when `key` used up `max` hits in its window. Fails open: without a
/// cache, or when it errors, nothing is limited.
pub(super) async fn limited(
    state: &BoundState,
    key: &str,
    max: i64,
    window_seconds: u64,
) -> Option<Response> {
    let cache = state.cache.as_ref()?;
    let now = u64::try_from(time::OffsetDateTime::now_utc().unix_timestamp()).unwrap_or(0);
    let window = now / window_seconds;
    let counter = format!("bound:rl:{key}:{window}");
    match cache
        .increment_boxed(&counter, 1, Some(Duration::from_secs(window_seconds * 2)))
        .await
    {
        Ok(count) if count > max => {
            let wait = window_seconds - now % window_seconds;
            Some(
                ApiError::new(
                    StatusCode::TOO_MANY_REQUESTS,
                    "RATE_LIMITED",
                    "Too many requests",
                )
                .with_retry_after(u32::try_from(wait).unwrap_or(60))
                .into_response(),
            )
        }
        Ok(_) => None,
        Err(error) => {
            tracing::warn!(%error, "[bound-public] a rate limit failed");
            None
        }
    }
}

fn hv(value: &str) -> HeaderValue {
    HeaderValue::from_str(value).unwrap_or_else(|_| HeaderValue::from_static(""))
}

/// Publishes `bound_subscription.unsubscribed` for each changed row.
pub(super) fn publish_unsubscribed(
    state: &BoundState,
    tenant: &Tenant,
    rows: &[bound_subscriptions::Model],
) {
    let context = system_context(tenant);
    for row in rows {
        publish_entity_event(
            &state.events,
            &context,
            BOUND_SUBSCRIPTION_UNSUBSCRIBED,
            &row.id,
            &consent::subscription_event_data(row),
        );
    }
}

// -- click -------------------------------------------------------------------

fn utm_of(value: Option<&Value>) -> Option<Utm> {
    let object = value?.as_object()?;
    let field = |name: &str| {
        object
            .get(name)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    let utm = Utm {
        source: field("source"),
        medium: field("medium"),
        campaign: field("campaign"),
        content: field("content"),
        term: field("term"),
    };
    (utm != Utm::default()).then_some(utm)
}

fn redirect(url: &str) -> Response {
    (
        StatusCode::FOUND,
        [
            (LOCATION, hv(url)),
            (CACHE_CONTROL, HeaderValue::from_static("no-store")),
            (REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
        ],
    )
        .into_response()
}

async fn click(
    State(state): State<BoundState>,
    method: Method,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(click_inner(&state, &method, &headers, &token).await)
}

async fn click_inner(
    state: &BoundState,
    method: &Method,
    headers: &HeaderMap,
    token: &str,
) -> Result<Response, Refusal> {
    let parts = verified(state, TokenKind::Click, token)?;
    let idx = i32::try_from(parts.idx.ok_or_else(missing)?).map_err(|_| missing())?;
    let tenant = open_tenant(state, &parts.workspace_id).await?;
    let target = engagement::find_link(&tenant.db, &parts.id, idx)
        .await?
        .ok_or_else(missing)?;
    if !(target.url.starts_with("https://") || target.url.starts_with("http://")) {
        return Err(missing());
    }
    let url = utm_of(target.utm.as_ref())
        .map_or_else(|| target.url.clone(), |utm| append_utm(&target.url, &utm));
    // A HEAD request (a link checker) is never a click.
    if method != Method::HEAD {
        let ip = client_ip(headers, state.trusted_proxies);
        let agent = user_agent(headers);
        if let Err(error) = engagement::record_click(
            &tenant.db,
            &tenant.workspace_id,
            &parts.id,
            idx,
            ip.as_deref(),
            agent.as_deref(),
        )
        .await
        {
            tracing::error!(%error, "[bound-public] a click was not recorded");
        }
    }
    Ok(redirect(&url))
}

// -- open --------------------------------------------------------------------

async fn open(
    State(state): State<BoundState>,
    method: Method,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(open_inner(&state, &method, &headers, &token).await)
}

async fn open_inner(
    state: &BoundState,
    method: &Method,
    headers: &HeaderMap,
    token: &str,
) -> Result<Response, Refusal> {
    let parts = verified(state, TokenKind::Open, token)?;
    let tenant = open_tenant(state, &parts.workspace_id).await?;
    if method != Method::HEAD {
        let ip = client_ip(headers, state.trusted_proxies);
        let agent = user_agent(headers);
        if let Err(error) = engagement::record_open(
            &tenant.db,
            &tenant.workspace_id,
            &parts.id,
            ip.as_deref(),
            agent.as_deref(),
        )
        .await
        {
            tracing::error!(%error, "[bound-public] an open was not recorded");
        }
    }
    Ok((
        [
            (CONTENT_TYPE, HeaderValue::from_static("image/gif")),
            (
                CACHE_CONTROL,
                HeaderValue::from_static("no-store, no-cache, must-revalidate, max-age=0"),
            ),
            (
                HeaderName::from_static("pragma"),
                HeaderValue::from_static("no-cache"),
            ),
            (X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
        ],
        PIXEL.to_vec(),
    )
        .into_response())
}

// -- one-click unsubscribe ---------------------------------------------------

/// `GET /l/{t}`: the page for a person who opens the List-Unsubscribe URL.
async fn list_unsubscribe_page(
    State(state): State<BoundState>,
    Path(token): Path<String>,
) -> Response {
    answer(list_unsubscribe_page_inner(&state, &token))
}

fn list_unsubscribe_page_inner(state: &BoundState, token: &str) -> Result<Response, Refusal> {
    verified(state, TokenKind::Unsubscribe, token)?;
    let domain = state.env.link_domain.as_deref().ok_or_else(missing)?;
    Ok(redirect(&Urls::new(domain).unsubscribe_page(token)))
}

/// `POST /l/{t}`: RFC 8058 one-click. The body (`List-Unsubscribe=One-Click`)
/// is not needed: the signed token is the request. The person leaves the
/// campaign's topic only (every topic when the campaign had none).
async fn list_unsubscribe(
    State(state): State<BoundState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    answer(list_unsubscribe_inner(&state, &headers, &token).await)
}

async fn list_unsubscribe_inner(
    state: &BoundState,
    headers: &HeaderMap,
    token: &str,
) -> Result<Response, Refusal> {
    let parts = verified(state, TokenKind::Unsubscribe, token)?;
    let tenant = open_tenant(state, &parts.workspace_id).await?;
    let conn = orm(&tenant.db);
    let send = bound_sends::Entity::find_by_id(&parts.id)
        .one(&conn)
        .await?
        .ok_or_else(missing)?;
    let topic = bound_campaigns::Entity::find_by_id(&send.campaign_id)
        .one(&conn)
        .await?
        .and_then(|campaign| campaign.topic_id);
    let evidence = contact_evidence(state, headers, Source::PreferenceCentre, Some("one-click"));
    let changed = consent::unsubscribe(
        &tenant.db,
        &send.person_id,
        topic.as_deref(),
        Some("one_click"),
        &evidence,
    )
    .await?;
    engagement::note_unsubscribed(&tenant.db, &send.id).await?;
    publish_unsubscribed(state, &tenant, &changed);
    Ok(StatusCode::OK.into_response())
}

// -- web view ----------------------------------------------------------------

async fn web_view(State(state): State<BoundState>, Path(token): Path<String>) -> Response {
    answer(web_view_inner(&state, &token).await)
}

/// The recipient's links for a send, as the message had them.
#[allow(clippy::too_many_arguments, reason = "one message's link set")]
pub(super) fn recipient_links(
    key: &str,
    urls: &Urls,
    workspace_id: &str,
    send_id: &str,
    links: &[bound_links::Model],
    track_clicks: bool,
    utm: Option<&Utm>,
    web_view_token: &str,
) -> RecipientLinks {
    let size = links
        .iter()
        .filter_map(|link| usize::try_from(link.idx).ok())
        .max()
        .map_or(0, |max| max + 1);
    let mut originals = vec![String::from("#"); size];
    for link in links {
        if let Ok(idx) = usize::try_from(link.idx)
            && let Some(slot) = originals.get_mut(idx)
        {
            slot.clone_from(&link.url);
        }
    }
    let clicks = if track_clicks {
        (0..size)
            .map(|idx| {
                let idx = u32::try_from(idx).unwrap_or(0);
                urls.click(&tokens::sign(
                    key.as_bytes(),
                    TokenKind::Click,
                    workspace_id,
                    send_id,
                    Some(idx),
                ))
            })
            .collect()
    } else {
        untracked_clicks(&originals, utm)
    };
    let unsubscribe = tokens::sign(
        key.as_bytes(),
        TokenKind::Unsubscribe,
        workspace_id,
        send_id,
        None,
    );
    RecipientLinks {
        clicks,
        unsubscribe: urls.unsubscribe_page(&unsubscribe),
        preferences: urls.preferences_page(&unsubscribe),
        web_view: urls.web_view(web_view_token),
        open_pixel: None,
    }
}

async fn web_view_inner(state: &BoundState, token: &str) -> Result<Response, Refusal> {
    let parts = verified(state, TokenKind::WebView, token)?;
    let key = state.env.link_key.as_deref().ok_or_else(missing)?;
    let domain = state.env.link_domain.as_deref().ok_or_else(missing)?;
    let tenant = open_tenant(state, &parts.workspace_id).await?;
    let conn = orm(&tenant.db);
    let send = bound_sends::Entity::find_by_id(&parts.id)
        .one(&conn)
        .await?
        .ok_or_else(missing)?;
    let campaign = bound_campaigns::Entity::find_by_id(&send.campaign_id)
        .one(&conn)
        .await?
        .ok_or_else(missing)?;
    let (Some(html), Some(text)) = (campaign.html.clone(), campaign.text_content.clone()) else {
        return Err(missing());
    };
    let links = bound_links::Entity::find()
        .filter(bound_links::Column::CampaignId.eq(&campaign.id))
        .order_by_asc(bound_links::Column::Idx)
        .all(&conn)
        .await?;
    let person = people::Entity::find_by_id(&send.person_id)
        .one(&conn)
        .await?;
    let workspace_name = pages::workspace_name(state, &tenant).await;

    let rendered = Rendered {
        html,
        text,
        links: links.iter().map(|link| link.url.clone()).collect(),
        warnings: Vec::new(),
    };
    let utm = utm_of(campaign.utm.as_ref());
    let recipient = recipient_links(
        key,
        &Urls::new(domain),
        &tenant.workspace_id,
        &send.id,
        &links,
        campaign.track_clicks,
        utm.as_ref(),
        token,
    );
    let context = MergeContext {
        contact: ContactVars {
            first_name: person
                .as_ref()
                .and_then(|p| p.first_name.clone())
                .unwrap_or_default(),
            last_name: person
                .as_ref()
                .and_then(|p| p.last_name.clone())
                .unwrap_or_default(),
            email: send.email.clone(),
            company: String::new(),
        },
        workspace: WorkspaceVars {
            name: workspace_name,
        },
        campaign: CampaignVars {
            subject: campaign.subject.clone(),
        },
    };
    let personalized = Personalizer::new(&rendered)
        .and_then(|personalizer| personalizer.render(&context, &recipient))
        .map_err(|error| {
            tracing::error!(%error, "[bound-public] the web view did not render");
            Refusal::from(ApiError::internal())
        })?;
    Ok((
        [
            (
                CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            ),
            (
                CONTENT_SECURITY_POLICY,
                HeaderValue::from_static(WEB_VIEW_CSP),
            ),
            (
                HeaderName::from_static("x-robots-tag"),
                HeaderValue::from_static("noindex, nofollow"),
            ),
            (CACHE_CONTROL, HeaderValue::from_static("private, no-store")),
            (X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
            (REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
        ],
        personalized.0,
    )
        .into_response())
}

// -- images ------------------------------------------------------------------

/// The content type of an image file name, `None` for a name that is not one
/// of ours: `<letters, digits, - or _>.<png|jpg|jpeg|gif|webp>`.
pub(super) fn image_type(file: &str) -> Option<&'static str> {
    let (stem, extension) = file.rsplit_once('.')?;
    if stem.is_empty()
        || stem.len() > 100
        || !stem.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return None;
    }
    match extension.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn valid_workspace_part(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

async fn asset(
    State(state): State<BoundState>,
    Path((workspace_id, file)): Path<(String, String)>,
) -> Response {
    answer(asset_inner(&state, &workspace_id, &file).await)
}

async fn asset_inner(
    state: &BoundState,
    workspace_id: &str,
    file: &str,
) -> Result<Response, Refusal> {
    let content_type = image_type(file).ok_or_else(missing)?;
    if !valid_workspace_part(workspace_id) {
        return Err(missing());
    }
    let public = state
        .files
        .as_ref()
        .and_then(|files| files.public.as_ref())
        .ok_or_else(missing)?;
    let object = public
        .get_boxed(&format!("bound/{workspace_id}/{file}"))
        .await
        .map_err(|error| {
            tracing::warn!(%error, "[bound-public] an image did not load");
            Refusal::from(ApiError::internal())
        })?
        .ok_or_else(missing)?;
    Ok((
        [
            (CONTENT_TYPE, HeaderValue::from_static(content_type)),
            (
                CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            ),
            (X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
        ],
        object.bytes,
    )
        .into_response())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    /// A link key made at run time: the code scan's hard-coded credential check
    /// flags a literal key, in a test too.
    fn random_key() -> String {
        let mut bytes = [0u8; 24];
        getrandom::fill(&mut bytes).unwrap();
        bytes.iter().map(|b| char::from(b'a' + b % 26)).collect()
    }

    #[test]
    fn a_token_must_be_ours_and_of_the_right_kind() {
        let key = random_key();
        let click = tokens::sign(key.as_bytes(), TokenKind::Click, "ws_1", "bsnd_1", Some(3));
        let unsubscribe = tokens::sign(
            key.as_bytes(),
            TokenKind::Unsubscribe,
            "ws_1",
            "bsnd_1",
            None,
        );
        let parts = parse_token(Some(key.as_str()), TokenKind::Click, &click).unwrap();
        assert_eq!(parts.workspace_id, "ws_1");
        assert_eq!(parts.id, "bsnd_1");
        assert_eq!(parts.idx, Some(3));
        // another kind, another key, an edit and no key are all refused
        assert!(parse_token(Some(key.as_str()), TokenKind::Unsubscribe, &click).is_none());
        assert!(parse_token(Some(key.as_str()), TokenKind::Click, &unsubscribe).is_none());
        assert!(parse_token(Some(random_key().as_str()), TokenKind::Click, &click).is_none());
        assert!(
            parse_token(
                Some(key.as_str()),
                TokenKind::Click,
                &click.replace("bsnd_1", "bsnd_2")
            )
            .is_none()
        );
        assert!(parse_token(None, TokenKind::Click, &click).is_none());
        assert!(parse_token(Some(key.as_str()), TokenKind::Click, "garbage").is_none());
    }

    #[test]
    fn image_names_are_checked() {
        assert_eq!(image_type("bimg_abc1.png"), Some("image/png"));
        assert_eq!(image_type("a.JPG"), Some("image/jpeg"));
        assert_eq!(image_type("a.webp"), Some("image/webp"));
        assert_eq!(image_type("../a.png"), None);
        assert_eq!(image_type("a.svg"), None);
        assert_eq!(image_type("a b.png"), None);
        assert_eq!(image_type(".png"), None);
        assert_eq!(image_type("noextension"), None);
        assert!(valid_workspace_part("ws_abc123"));
        assert!(!valid_workspace_part("ws/../x"));
    }

    #[test]
    fn utm_comes_from_the_campaign_json() {
        let json = serde_json::json!({"source": "news", "medium": " ", "campaign": "spring"});
        let utm = utm_of(Some(&json)).unwrap();
        assert_eq!(utm.source.as_deref(), Some("news"));
        assert_eq!(utm.medium, None);
        assert_eq!(utm.campaign.as_deref(), Some("spring"));
        assert!(utm_of(Some(&serde_json::json!({}))).is_none());
        assert!(utm_of(None).is_none());
    }

    #[test]
    fn the_client_address_is_the_trusted_hop() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", hv("6.6.6.6, 203.0.113.9"));
        assert_eq!(client_ip(&headers, 1).as_deref(), Some("203.0.113.9"));
        assert_eq!(client_ip(&headers, 2).as_deref(), Some("6.6.6.6"));
        assert_eq!(client_ip(&headers, 3), None);
    }

    #[test]
    fn recipient_links_follow_the_link_indexes() {
        let key = random_key();
        let urls = Urls::new("links.example.eu");
        let links = vec![
            bound_links::Model {
                id: "blnk_1".into(),
                campaign_id: "bcmp_1".into(),
                idx: 0,
                url: "https://a.example/".into(),
                click_total: 0,
                click_unique: 0,
            },
            bound_links::Model {
                id: "blnk_2".into(),
                campaign_id: "bcmp_1".into(),
                idx: 1,
                url: "https://b.example/".into(),
                click_total: 0,
                click_unique: 0,
            },
        ];
        let tracked = recipient_links(
            &key,
            &urls,
            "ws_1",
            "bsnd_1",
            &links,
            true,
            None,
            "ws_1.bsnd_1.sig",
        );
        assert_eq!(tracked.clicks.len(), 2);
        assert!(
            tracked.clicks[1].starts_with("https://links.example.eu/public/bound/c/ws_1.bsnd_1.1.")
        );
        assert!(
            tracked
                .unsubscribe
                .starts_with("https://links.example.eu/unsubscribe/ws_1.bsnd_1.")
        );
        let untracked = recipient_links(&key, &urls, "ws_1", "bsnd_1", &links, false, None, "t");
        assert_eq!(
            untracked.clicks,
            vec!["https://a.example/", "https://b.example/"]
        );
    }
}
