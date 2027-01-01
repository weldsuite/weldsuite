//! The 13 `/api/onboarding` routes, as app-api answers them, and
//! `GET /country`, which Global answered in the browser from the languages.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::header::CONTENT_TYPE;
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde::Serialize;
use serde_json::{Map, Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::{StoreAppStep, app_store};
use weldsuite_core_domain::plan_limits::FREE_SLUGS;
use weldsuite_db::{PgPool, orm, plan_stated_apps};
use weldsuite_kit::validation::{Issues, Presence, Text, js_trim, json_body};
use weldsuite_kit::{ApiError, Created, Data};
use weldsuite_mail_domain::personal_mailbox;
use weldsuite_ports::{
    Identity, IdentityError, IdentityResult, NewInvitation, UserChanges, UserProfile, with_identity,
};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{plans, user_workspaces, workspaces};
use weldsuite_schema::tenant::{user_app_assignments, workspace_installed_apps};

use crate::caller::OnboardingCaller;
use crate::onboard::{PERSONAL_AUDIENCE, ad_source};
use crate::territory::{
    RequestError, RequestNotice, WorkspaceRequest, create_workspace_request, detected_country,
    is_country_code, normalize_country_code, partner_admin_emails, request_country,
    territory_partner, territory_refusal,
};
use crate::{InviteRules, Inviter, OnboardingState, WorkspaceService};

/// `DEFAULT_WORKSPACE_APPS`: the "New workspace" dialog's default set.
const DEFAULT_WORKSPACE_APPS: [&str; 5] = ["crm", "projects", "weldconnect", "mail", "helpdesk"];

pub(crate) fn router() -> Router<OnboardingState> {
    Router::new()
        .route("/create-workspace", post(create_workspace))
        .route("/partner-request", post(partner_request))
        .route("/status", get(status))
        .route("/database-status", get(database_status))
        .route("/user-info", get(user_info))
        .route("/country", get(country))
        .route("/sign-up-options", get(sign_up_options))
        .route("/available-apps", get(available_apps))
        .route("/profile", post(profile))
        .route("/workspace", post(workspace))
        .route("/role", post(role))
        .route("/invitations", post(invitations))
        .route("/complete", post(complete))
        .route("/retry", post(retry))
        .route("/finalize", post(finalize))
}

// ── helpers ─────────────────────────────────────────────────────────────────

fn ok(value: Value) -> Response {
    Data(value).into_response()
}

fn not_authenticated() -> Response {
    ApiError::unauthorized()
        .with_message("Not authenticated")
        .into_response()
}

fn internal(message: &str) -> Response {
    ApiError::internal().with_message(message).into_response()
}

fn no_workspace_service() -> Response {
    tracing::error!("onboarding: no workspace service is configured");
    internal("Workspace service not configured")
}

/// `zValidator('json', schema)`: the fields read by `read`, or the 400.
fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Box<Response>> {
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| Box::new(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| Box::new(invalid.into_response()))?;
    value.ok_or_else(|| Box::new(ApiError::internal().into_response()))
}

/// `fetchClerkUser`: the basics, empty when the provider refuses; `Err`
/// when it cannot be reached (the workers' `fetch` throwing).
#[derive(Debug, Default)]
struct UserBasics {
    email: String,
    picture: String,
    first_name: String,
    last_name: String,
}

impl UserBasics {
    fn of(profile: &UserProfile) -> Self {
        Self {
            email: profile.first_email().unwrap_or_default().to_owned(),
            picture: profile.image_url.clone().unwrap_or_default(),
            first_name: profile.first_name.clone().unwrap_or_default(),
            last_name: profile.last_name.clone().unwrap_or_default(),
        }
    }

    /// `[firstName, lastName].filter(Boolean).join(' ')`.
    fn full_name(&self) -> String {
        [self.first_name.as_str(), self.last_name.as_str()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

async fn user_basics(
    identity: Option<&Arc<dyn Identity>>,
    user_id: &str,
) -> Result<UserBasics, IdentityError> {
    match with_identity(identity, |i| i.user_profile(user_id)).await {
        Ok(profile) => Ok(UserBasics::of(&profile)),
        Err(IdentityError::Rejected { .. }) => Ok(UserBasics::default()),
        Err(error) => Err(error),
    }
}

/// A call whose refusal is ignored (`await fetch(…)` without a look at
/// `res.ok`); `Err` only when the provider cannot be reached.
fn ignore_refusal(result: IdentityResult<()>) -> Result<(), IdentityError> {
    match result {
        Ok(()) | Err(IdentityError::Rejected { .. }) => Ok(()),
        Err(error) => Err(error),
    }
}

/// The workspace service's answer, as the routes that create a workspace
/// write it (`{ success, organizationId, workspaceId, ready }`).
fn created_workspace(outcome: &crate::OnboardOutcome) -> Response {
    ok(json!({
        "success": true,
        "organizationId": outcome.clerk_org_id,
        "workspaceId": outcome.workspace_id,
        "ready": outcome.ready,
    }))
}

/// JavaScript truthiness of a JSON value.
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `String(value)` for what `[a, b].filter(Boolean).join(' ')` meets.
fn js_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Array(_) | Value::Object(_) => String::new(),
        other => other.to_string(),
    }
}

// ── POST /create-workspace ──────────────────────────────────────────────────

struct CreateWorkspace {
    name: String,
    region: Option<String>,
    country: Option<String>,
    selected_apps: Option<Vec<String>>,
    /// `work` or `personal`, as at sign-up; left out it is for work.
    audience: Option<String>,
}

impl CreateWorkspace {
    fn read(issues: &mut Issues, fields: &Map<String, Value>) -> Self {
        Self {
            name: issues
                .text(fields, "name", Presence::Required, Some(1), Some(255))
                .into_option()
                .unwrap_or_default(),
            region: issues
                .text(fields, "region", Presence::Optional, None, None)
                .into_option(),
            country: issues
                .text(fields, "country", Presence::Optional, None, Some(64))
                .into_option(),
            selected_apps: issues
                .list(
                    fields,
                    "selectedApps",
                    Presence::Optional,
                    None,
                    None,
                    |issues, item| issues.item_text(item, Text::length(Some(1), None)),
                )
                .into_option(),
            audience: issues
                .choice(
                    fields,
                    "audience",
                    Presence::Optional,
                    &["work", PERSONAL_AUDIENCE],
                )
                .into_option(),
        }
    }
}

async fn create_workspace(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, CreateWorkspace::read) {
        Ok(input) => input,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let name = js_trim(&input.name).to_owned();
    if name.is_empty() {
        return ApiError::bad_request("Workspace name is required").into_response();
    }
    let master = caller.master(&state);
    match territory_refusal(&master, &headers).await {
        Ok(Some(refusal)) => return refusal,
        Ok(None) => {}
        Err(error) => {
            tracing::error!(%error, "onboarding: territory lookup failed");
            return ApiError::internal().into_response();
        }
    }
    let apps: Vec<String> = match input.selected_apps {
        Some(apps) if !apps.is_empty() => apps,
        _ => DEFAULT_WORKSPACE_APPS
            .iter()
            .map(|a| (*a).to_owned())
            .collect(),
    };
    let Some(service) = state.workspace_service.clone() else {
        return no_workspace_service();
    };
    if input.audience.as_deref() == Some(PERSONAL_AUDIENCE)
        && let Some(refusal) = personal_refusal(&master, &service).await
    {
        return refusal;
    }
    let identity = caller.identity(&state);
    let user = match user_basics(identity.as_ref(), &user_id).await {
        Ok(user) => user,
        Err(error) => {
            tracing::error!(%error, "onboarding: error creating an additional workspace");
            return internal("Failed to create workspace");
        }
    };
    let mut request = json!({
        "clerkUserId": user_id,
        "workspaceName": name,
        "firstName": user.first_name,
        "lastName": user.last_name,
        "selectedApps": apps,
        "createNewOrg": true,
        "seedSampleData": false,
        "initialMember": { "email": user.email, "name": user.full_name(), "picture": user.picture },
    });
    if let Some(region) = input.region {
        request["region"] = json!(region);
    }
    if let Some(audience) = input.audience {
        request["audience"] = json!(audience);
    }
    if let Some(country) = normalize_country_code(input.country.as_deref()) {
        request["country"] = json!(country);
    }
    let outcome = service.onboard(&request).await;
    if !outcome.success {
        tracing::warn!(error = ?outcome.error, "onboarding: create-workspace failed");
        return internal(
            outcome
                .error
                .as_deref()
                .unwrap_or("Failed to create workspace"),
        );
    }
    created_workspace(&outcome)
}

// ── POST /partner-request ───────────────────────────────────────────────────

struct PartnerRequestInput {
    company_name: String,
    selected_apps: Vec<String>,
    message: Option<String>,
}

/// `appCodeSchema`: trimmed, `^[a-z][a-z0-9-]{1,49}$`.
fn is_app_code(code: &str) -> bool {
    let code = js_trim(code);
    let bytes = code.as_bytes();
    (2..=50).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

#[allow(clippy::too_many_lines)] // one route, in the order TypeScript checks
async fn partner_request(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, fields| {
        let company_name = issues
            .text_with(
                fields,
                "companyName",
                Presence::Required,
                Text::trimmed(Some(1), Some(255)),
            )
            .into_option()
            .unwrap_or_default();
        // `countryCodeSchema`: trimmed, exactly two characters, upper-cased,
        // then a refinement (settled after the other fields).
        let country = issues
            .text_with(
                fields,
                "country",
                Presence::Required,
                Text::trimmed(None, None),
            )
            .into_option();
        let mut country_refused = false;
        if let Some(country) = &country {
            let length = country.encode_utf16().count();
            if length == 2 {
                country_refused = !is_country_code(&country.to_uppercase());
            } else {
                issues.string_length("country", 2, length);
            }
        }
        let selected_apps = issues
            .list(
                fields,
                "selectedApps",
                Presence::Optional,
                None,
                Some(50),
                |issues, item| {
                    issues
                        .item_pattern(item, Text::trimmed(None, None), is_app_code, "App code")
                        .map(|code| js_trim(&code).to_owned())
                },
            )
            .into_option()
            .unwrap_or_default();
        let message = issues
            .text_with(
                fields,
                "message",
                Presence::Optional,
                Text::trimmed(None, Some(2000)),
            )
            .into_option();
        if country_refused {
            issues.custom("country", "ISO 3166-1 alpha-2 country code");
        }
        PartnerRequestInput {
            company_name,
            selected_apps,
            message,
        }
    }) {
        Ok(input) => input,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let master = caller.master(&state);
    let country = request_country(&headers);
    let partner = match territory_partner(&master, country.as_deref()).await {
        Ok(partner) => partner,
        Err(error) => {
            tracing::error!(%error, "onboarding: territory lookup failed");
            return ApiError::internal().into_response();
        }
    };
    let (Some(partner), Some(country)) = (partner, country) else {
        return ApiError::not_found("Partner for this country", None).into_response();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error creating a partner request");
        internal("Failed to send your request")
    };
    let identity = caller.identity(&state);
    let user = match user_basics(identity.as_ref(), &user_id).await {
        Ok(user) => user,
        Err(error) => return failed(&error),
    };
    if user.email.is_empty() {
        return ApiError::bad_request("Your account has no email address").into_response();
    }
    let requester_name = Some(user.full_name()).filter(|name| !name.is_empty());
    let request = WorkspaceRequest {
        partner_id: &partner.id,
        requester_user_id: &user_id,
        requester_email: &user.email,
        requester_name: requester_name.as_deref(),
        company_name: &input.company_name,
        country_code: &country,
        selected_apps: &input.selected_apps,
        message: input.message.as_deref(),
    };
    let id = match create_workspace_request(&master, &request).await {
        Ok(id) => id,
        Err(RequestError::RateLimited) => {
            return ApiError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMITED",
                "Too many requests today. Try again tomorrow.",
            )
            .into_response();
        }
        Err(RequestError::Database(error)) => return failed(&error),
    };
    if let Some(mail) = state.mail.clone() {
        let notice = RequestNotice {
            to: Vec::new(),
            partner_name: partner.name.clone(),
            company_name: input.company_name.clone(),
            country_code: country.clone(),
            requester_email: user.email.clone(),
            requester_name,
            selected_apps: input.selected_apps.clone(),
            message: input.message.clone(),
            portal_url: caller.setting("PARTNER_PORTAL_URL"),
            from: caller
                .setting("SYSTEM_EMAIL_FROM")
                .unwrap_or_else(|| "notifications@mail.weldsuite.eu".to_owned()),
        };
        let partner_id = partner.id.clone();
        state.events.tracker().spawn(async move {
            match partner_admin_emails(&master, &partner_id).await {
                Ok(to) => RequestNotice { to, ..notice }.send(mail.as_ref()).await,
                Err(error) => {
                    tracing::error!(%error, "onboarding: partner request notification failed");
                }
            }
        });
    }
    Created(json!({ "id": id })).into_response()
}

// ── GET /status ─────────────────────────────────────────────────────────────

async fn status(State(state): State<OnboardingState>, caller: OnboardingCaller) -> Response {
    let none = || ok(json!({ "completed": false, "hasOrganization": false }));
    let (Some(_), Some(org)) = (&caller.user_id, &caller.org_id) else {
        return none();
    };
    let completed: Result<Option<Option<PrimitiveDateTime>>, DbErr> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::OnboardingCompletedAt)
        .filter(workspaces::Column::ClerkOrgId.eq(org))
        .into_tuple()
        .one(&orm(&caller.master(&state)))
        .await;
    match completed {
        Ok(completed) => ok(json!({
            "completed": completed.flatten().is_some(),
            "hasOrganization": true,
        })),
        Err(error) => {
            tracing::error!(%error, "onboarding: error checking status");
            none()
        }
    }
}

// ── GET /database-status ────────────────────────────────────────────────────

/// `neon_project_id, database_provisioned_at, provisioning_status`.
type ProvisioningRow = (Option<String>, Option<PrimitiveDateTime>, Option<String>);

async fn database_status(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
) -> Response {
    let pending = || {
        ok(json!({ "provisioned": false, "migrated": false, "status": "pending", "failed": false }))
    };
    let Some(org) = &caller.org_id else {
        return pending();
    };
    let row: Result<Option<ProvisioningRow>, DbErr> = workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::NeonProjectId,
            workspaces::Column::DatabaseProvisionedAt,
            workspaces::Column::ProvisioningStatus,
        ])
        .filter(workspaces::Column::ClerkOrgId.eq(org))
        .into_tuple()
        .one(&orm(&caller.master(&state)))
        .await;
    match row {
        Ok(Some((project, provisioned_at, status))) => {
            // `neon_project_id is not null and neon_project_id <> ''`.
            let project = project.is_some_and(|id| !id.is_empty());
            let provisioned = project && provisioned_at.is_some();
            let failed = !provisioned && status.as_deref() == Some("failed");
            let status = if provisioned {
                "ready".to_owned()
            } else {
                status.unwrap_or_else(|| "pending".to_owned())
            };
            ok(json!({
                "provisioned": provisioned,
                "migrated": provisioned,
                "status": status,
                "failed": failed,
            }))
        }
        Ok(None) => pending(),
        Err(error) => {
            tracing::error!(%error, "onboarding: error checking the database status");
            pending()
        }
    }
}

// ── GET /country ────────────────────────────────────────────────────────────

/// `{ country }`: where the caller is, by network (`detected_country`), for
/// the workspace step's country picker to start on; `null` when neither a
/// proxy nor the geo database knows, and the platform falls back to the
/// browser's languages.
async fn country(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
) -> Response {
    if caller.user_id.is_none() {
        return not_authenticated();
    }
    let country = detected_country(&headers, state.geoip.as_deref(), state.trusted_proxies);
    ok(json!({ "country": country }))
}

// ── GET /sign-up-options ────────────────────────────────────────────────────

/// What sign-up offers private people: the apps of the plans on sale to them.
#[derive(Debug, Serialize, PartialEq, Eq)]
struct PersonalOffer {
    /// The apps at least one of the plans includes; `None` is every app.
    apps: Option<Vec<String>>,
    /// Those every one of the plans includes, to start with.
    #[serde(rename = "defaultApps")]
    default_apps: Option<Vec<String>>,
}

/// The offer of `rows` (`features` of the paid plans on sale); `None` while
/// no plan for private people is on sale.
fn personal_offer(rows: &[Value]) -> Option<PersonalOffer> {
    let stated: Vec<Option<Vec<String>>> = rows
        .iter()
        .filter(|features| features["audience"] == "personal")
        .map(plan_stated_apps)
        .collect();
    if stated.is_empty() {
        return None;
    }
    // A plan that lists no apps includes them all.
    let lists: Vec<&Vec<String>> = stated.iter().flatten().collect();
    let mut any: Vec<String> = Vec::new();
    for app in lists.iter().copied().flatten() {
        if !any.contains(app) {
            any.push(app.clone());
        }
    }
    let every = any
        .iter()
        .filter(|app| lists.iter().all(|list| list.contains(app)))
        .cloned()
        .collect();
    Some(PersonalOffer {
        apps: (lists.len() == stated.len()).then_some(any),
        default_apps: (!lists.is_empty()).then_some(every),
    })
}

/// What private people can sign up for: nothing where a workspace doesn't
/// start with a trial (plans aren't sold here), or until a plan of theirs is
/// on sale. Their free plan doesn't count: nothing starts on it yet.
async fn load_personal_offer(
    master: &PgPool,
    service: Option<&Arc<WorkspaceService>>,
) -> Result<Option<PersonalOffer>, DbErr> {
    if !service.is_some_and(|service| service.requires_a_trial()) {
        return Ok(None);
    }
    let rows: Vec<Option<Value>> = plans::Entity::find()
        .select_only()
        .column(plans::Column::Features)
        .filter(plans::Column::IsActive.eq(true))
        .filter(plans::Column::DeletedAt.is_null())
        .filter(plans::Column::Slug.is_not_in(FREE_SLUGS))
        .into_tuple()
        .all(&orm(master))
        .await?;
    let rows: Vec<Value> = rows.into_iter().flatten().collect();
    Ok(personal_offer(&rows))
}

/// The answer to a workspace for private use where no plan for it is on sale.
async fn personal_refusal(master: &PgPool, service: &Arc<WorkspaceService>) -> Option<Response> {
    match load_personal_offer(master, Some(service)).await {
        Ok(Some(_)) => None,
        Ok(None) => Some(
            ApiError::bad_request("Plans for private use are not available yet.").into_response(),
        ),
        Err(error) => {
            tracing::error!(%error, "onboarding: error reading the plans for private people");
            Some(ApiError::internal().into_response())
        }
    }
}

/// `{ personal, onlyPersonal }`: whether sign-up asks "For work" or "For
/// myself", and the apps to offer then; `null` leaves the question out. It is
/// not asked either of somebody whose login is one of our own addresses and
/// has no mailbox yet (`onlyPersonal`): that workspace is their own.
async fn sign_up_options(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
) -> Response {
    let Some(user_id) = &caller.user_id else {
        return not_authenticated();
    };
    let master = caller.master(&state);
    let options = async {
        let personal = load_personal_offer(&master, state.workspace_service.as_ref()).await?;
        let waiting = personal_mailbox::waiting_address(&master, user_id).await?;
        Ok::<_, DbErr>(json!({ "personal": personal, "onlyPersonal": waiting.is_some() }))
    };
    match options.await {
        Ok(options) => ok(options),
        Err(error) => {
            tracing::error!(%error, "onboarding: error reading the sign-up options");
            ApiError::internal().into_response()
        }
    }
}

// ── GET /user-info ──────────────────────────────────────────────────────────

/// The wizard's prefill; `imageUrl` is left out when the provider has none.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct UserInfo {
    first_name: String,
    last_name: String,
    email: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_url: Option<String>,
}

async fn user_info(State(state): State<OnboardingState>, caller: OnboardingCaller) -> Response {
    let empty = || ok(json!({ "user": UserInfo::default(), "organization": null }));
    let Some(user_id) = &caller.user_id else {
        return empty();
    };
    let identity = caller.identity(&state);
    let user = match with_identity(identity.as_ref(), |i| i.user_profile(user_id)).await {
        Ok(profile) => UserInfo {
            first_name: profile.first_name.clone().unwrap_or_default(),
            last_name: profile.last_name.clone().unwrap_or_default(),
            email: profile.first_email().unwrap_or_default().to_owned(),
            image_url: profile.image_url.clone(),
        },
        Err(IdentityError::Rejected { .. }) => UserInfo::default(),
        Err(error) => {
            tracing::error!(%error, "onboarding: error getting user info");
            return empty();
        }
    };
    let mut organization = Value::Null;
    if let Some(org) = &caller.org_id {
        let name: Result<Option<String>, DbErr> = workspaces::Entity::find()
            .select_only()
            .column(workspaces::Column::Name)
            .filter(workspaces::Column::ClerkOrgId.eq(org))
            .into_tuple()
            .one(&orm(&caller.master(&state)))
            .await;
        match name {
            Ok(Some(name)) => organization = json!({ "id": org, "name": name }),
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, "onboarding: error getting user info");
                return empty();
            }
        }
    }
    ok(json!({ "user": user, "organization": organization }))
}

// ── GET /available-apps ─────────────────────────────────────────────────────

/// An App Store listing as onboarding offers it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferedApp {
    code: &'static str,
    name: &'static str,
    description: &'static str,
    icon: &'static str,
    category: &'static str,
    path: &'static str,
    overview: &'static str,
    features: &'static [String],
    how_it_works: &'static [StoreAppStep],
    version: &'static str,
    provider: &'static str,
}

/// The apps the App Store lists (`weldsuite_catalogs::app_store`), WeldBoard
/// and WeldSlides only where they are offered.
async fn available_apps(
    State(state): State<OnboardingState>,
    _caller: OnboardingCaller,
) -> Response {
    let apps: Vec<OfferedApp> = app_store()
        .iter()
        .filter(|app| app.code != "weldboard" || state.board_offered)
        .filter(|app| app.code != "weldslides" || state.slides_offered)
        .map(|app| OfferedApp {
            code: &app.code,
            name: &app.name,
            description: &app.description,
            icon: &app.icon,
            category: &app.category,
            path: &app.path,
            overview: &app.overview,
            features: &app.features,
            how_it_works: &app.how_it_works,
            version: &app.version,
            provider: &app.provider,
        })
        .collect();
    Data(apps).into_response()
}

// ── POST /profile ───────────────────────────────────────────────────────────

struct ProfileInput {
    first_name: Option<String>,
    last_name: Option<String>,
    phone: Option<String>,
    job_title: Option<String>,
    product_updates: Option<bool>,
}

async fn profile(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, fields| ProfileInput {
        first_name: issues
            .text(fields, "firstName", Presence::Optional, None, None)
            .into_option(),
        last_name: issues
            .text(fields, "lastName", Presence::Optional, None, None)
            .into_option(),
        phone: issues
            .text(fields, "phone", Presence::Optional, None, None)
            .into_option(),
        job_title: issues
            .text(fields, "jobTitle", Presence::Optional, None, None)
            .into_option(),
        product_updates: issues
            .boolean(fields, "productUpdates", Presence::Optional)
            .into_option(),
    }) {
        Ok(input) => input,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error saving the profile");
        internal("Failed to save profile")
    };
    let identity = caller.identity(&state);
    let changes = UserChanges {
        first_name: input.first_name,
        last_name: input.last_name,
    };
    match with_identity(identity.as_ref(), |i| i.update_user(&user_id, &changes)).await {
        Ok(()) => {}
        Err(error @ IdentityError::Rejected { .. }) => {
            tracing::error!(%error, "onboarding: the provider refused the profile");
            return internal("Failed to update profile");
        }
        Err(error) => return failed(&error),
    }
    let mut metadata = Map::new();
    if let Some(updates) = input.product_updates {
        metadata.insert("productUpdates".to_owned(), json!(updates));
    }
    if let Some(phone) = input.phone.filter(|p| !p.is_empty()) {
        metadata.insert("phone".to_owned(), json!(phone));
    }
    if let Some(title) = input.job_title.filter(|t| !t.is_empty()) {
        metadata.insert("jobTitle".to_owned(), json!(title));
    }
    if !metadata.is_empty() {
        let metadata = Value::Object(metadata);
        let saved = with_identity(identity.as_ref(), |i| {
            i.update_user_metadata(&user_id, &metadata)
        })
        .await;
        if let Err(error) = ignore_refusal(saved) {
            return failed(&error);
        }
    }
    ok(json!({ "success": true }))
}

// ── POST /workspace ─────────────────────────────────────────────────────────

struct WorkspaceInput {
    name: String,
    country: Option<String>,
    referral_source: Option<String>,
}

async fn workspace(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, fields| WorkspaceInput {
        name: issues
            .text(fields, "name", Presence::Required, Some(1), Some(255))
            .into_option()
            .unwrap_or_default(),
        country: issues
            .text(fields, "country", Presence::Optional, None, None)
            .into_option(),
        referral_source: issues
            .text(fields, "referralSource", Presence::Optional, None, None)
            .into_option(),
    }) {
        Ok(input) => input,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let Some(service) = state.workspace_service.clone() else {
        return no_workspace_service();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error creating the workspace");
        internal("Failed to create workspace")
    };
    match territory_refusal(&caller.master(&state), &headers).await {
        Ok(Some(refusal)) => return refusal,
        Ok(None) => {}
        Err(error) => return failed(&error),
    }
    let identity = caller.identity(&state);
    let user = match user_basics(identity.as_ref(), &user_id).await {
        Ok(user) => user,
        Err(error) => return failed(&error),
    };
    let mut request = json!({
        "clerkUserId": user_id,
        "workspaceName": input.name,
        "firstName": user.first_name,
        "lastName": user.last_name,
        "initialMember": { "email": user.email, "name": user.full_name(), "picture": user.picture },
    });
    if let Some(country) = input.country {
        request["country"] = json!(country);
    }
    if let Some(source) = input.referral_source {
        request["referralSource"] = json!(source);
    }
    run_onboard(&service, &request).await
}

/// `onboard()` for `/workspace`: the created workspace, or the 500.
async fn run_onboard(service: &WorkspaceService, request: &Value) -> Response {
    let outcome = service.onboard(request).await;
    if !outcome.success {
        tracing::warn!(error = ?outcome.error, "onboarding: the workspace service failed");
        return internal(
            outcome
                .error
                .as_deref()
                .unwrap_or("Failed to create workspace"),
        );
    }
    created_workspace(&outcome)
}

// ── POST /role ──────────────────────────────────────────────────────────────

async fn role(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let role = match validate(&headers, &body, |issues, fields| {
        issues
            .text(fields, "role", Presence::Required, Some(1), None)
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(role) => role,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let identity = caller.identity(&state);
    let metadata = json!({ "primaryRole": role });
    let saved = with_identity(identity.as_ref(), |i| {
        i.update_user_metadata(&user_id, &metadata)
    })
    .await;
    if let Err(error) = ignore_refusal(saved) {
        tracing::error!(%error, "onboarding: error saving the role");
        return internal("Failed to save role");
    }
    ok(json!({ "success": true }))
}

// ── POST /invitations ───────────────────────────────────────────────────────

struct Invite {
    email: String,
    role: String,
}

#[derive(Serialize)]
struct FailedInvite {
    email: String,
    error: String,
}

/// `invitationRedirectUrl`: the platform's `/invite?org_id=…`
/// (`PUBLIC_APP_URL`, else by `ENVIRONMENT`).
pub(crate) fn invitation_redirect_url(
    setting: impl Fn(&str) -> Option<String>,
    org_id: &str,
) -> String {
    let configured = setting("PUBLIC_APP_URL")
        .map(|url| url.trim().trim_end_matches('/').to_owned())
        .filter(|url| !url.is_empty());
    let base = configured.unwrap_or_else(|| {
        match setting("ENVIRONMENT").as_deref() {
            Some("test") => "https://app.test.weldsuite.eu",
            Some("production") => "https://app.weldsuite.eu",
            _ => "http://localhost:3000",
        }
        .to_owned()
    });
    let origin = base
        .find("://")
        .and_then(|scheme| {
            base[scheme + 3..]
                .find('/')
                .map(|path| base[..scheme + 3 + path].to_owned())
        })
        .unwrap_or(base);
    let encoded: String = org_id
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'*') {
                char::from(b).to_string()
            } else if b == b' ' {
                "+".to_owned()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    format!("{origin}/invite?org_id={encoded}")
}

/// The role an invitation asks for, as the member gets it.
fn tenant_role(role: &str) -> &'static str {
    if role == "admin" { "ADMIN" } else { "MEMBER" }
}

/// Whether `user_id` is an active admin (`org:admin`, an owner or admin) of
/// the workspace `org` names, by its id or its organization id. A reference
/// that matches more than one live workspace needs admin rights in each, so
/// an ambiguous one can't reach a workspace the caller doesn't run.
///
/// # Errors
///
/// The master database's error.
pub async fn is_workspace_admin(master: &PgPool, user_id: &str, org: &str) -> Result<bool, DbErr> {
    let db = orm(master);
    let matched: Vec<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(org))
                .add(workspaces::Column::ClerkOrgId.eq(org)),
        )
        .filter(workspaces::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&db)
        .await?;
    if matched.is_empty() {
        return Ok(false);
    }
    let administered: Vec<String> = user_workspaces::Entity::find()
        .select_only()
        .column(user_workspaces::Column::WorkspaceId)
        .filter(user_workspaces::Column::UserId.eq(user_id))
        .filter(user_workspaces::Column::WorkspaceId.is_in(matched.iter().map(String::as_str)))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(user_workspaces::Column::Role.eq(ADMIN_MASTER_ROLE))
        .into_tuple()
        .all(&db)
        .await?;
    Ok(matched
        .iter()
        .all(|workspace| administered.contains(workspace)))
}

/// Whether the workspace is a private person's.
async fn is_personal(master: &PgPool, org: &str) -> Result<bool, DbErr> {
    let audiences: Vec<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Audience)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(org))
                .add(workspaces::Column::ClerkOrgId.eq(org)),
        )
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(audiences.iter().flatten().any(|it| it == "personal"))
}

/// The master membership role of a workspace's owners and admins.
const ADMIN_MASTER_ROLE: &str = "org:admin";

/// The workspace to invite to and who to invite, as far as the body has them.
type InvitationsInput = (Option<String>, Option<Vec<Invite>>);

/// The body of `POST /invitations`.
fn invitations_input(headers: &HeaderMap, body: &Bytes) -> Result<InvitationsInput, Box<Response>> {
    validate(headers, body, |issues, fields| {
        let organization_id = issues
            .text(fields, "organizationId", Presence::Optional, None, None)
            .into_option();
        let invites = issues
            .list(
                fields,
                "invites",
                Presence::Optional,
                None,
                None,
                |issues, item| {
                    let fields = issues.object(item)?;
                    let email = issues.text(fields, "email", Presence::Required, None, None);
                    let role = issues.text(fields, "role", Presence::Required, None, None);
                    Some(Invite {
                        email: email.into_option()?,
                        role: role.into_option()?,
                    })
                },
            )
            .into_option();
        (organization_id, invites)
    })
}

/// Sends the invitations that fit in the workspace's seats: how many went out,
/// and why each of the others didn't.
async fn send_invitations(
    rules: &dyn InviteRules,
    identity: Option<&Arc<dyn Identity>>,
    sender: &Inviter,
    redirect: &str,
    invites: Vec<Invite>,
) -> (usize, Vec<FailedInvite>) {
    let mut sent = 0;
    let mut failed = Vec::new();
    for invite in invites {
        if let Some(refusal) = rules.seat_refusal(sender, &invite.email).await {
            failed.push(FailedInvite {
                email: invite.email,
                error: refusal,
            });
            continue;
        }
        let invitation = NewInvitation {
            email_address: invite.email.clone(),
            role: if tenant_role(&invite.role) == "ADMIN" {
                "org:admin"
            } else {
                "org:member"
            }
            .to_owned(),
            redirect_url: Some(redirect.to_owned()),
            public_metadata: None,
            inviter_user_id: Some(sender.user_id.clone()),
            invited_by: None,
        };
        match with_identity(identity, |i| i.invite(&sender.org, &invitation)).await {
            Ok(_) => sent += 1,
            Err(IdentityError::Rejected { body, .. }) => failed.push(FailedInvite {
                email: invite.email,
                error: body.unwrap_or_default(),
            }),
            Err(_) => failed.push(FailedInvite {
                email: invite.email,
                error: "Failed to send invitation".to_owned(),
            }),
        }
    }
    (sent, failed)
}

async fn invitations(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (organization_id, invites) = match invitations_input(&headers, &body) {
        Ok(input) => input,
        Err(refusal) => return *refusal,
    };
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let (Some(org), Some(invites)) = (
        organization_id.filter(|org| !org.is_empty()),
        invites.filter(|invites| !invites.is_empty()),
    ) else {
        return ok(json!({ "success": true, "sent": 0, "failed": [] }));
    };
    // The workspace comes from the body, so the caller must be one of its
    // admins: an invitation carries the role it grants.
    match is_workspace_admin(&caller.master(&state), &user_id, &org).await {
        Ok(true) => {}
        Ok(false) => {
            return ApiError::forbidden()
                .with_message("Only a workspace admin can invite people")
                .into_response();
        }
        Err(error) => {
            tracing::error!(%error, "onboarding: could not check the inviter's membership");
            return internal("Failed to send invitations");
        }
    }
    // A private workspace's invitations say whether the invitee is a child
    // (`POST /api/team-members/invite`); this route has no such question.
    match is_personal(&caller.master(&state), &org).await {
        Ok(false) => {}
        Ok(true) => {
            return ApiError::bad_request("Invite people from Settings › Team Members.")
                .into_response();
        }
        Err(error) => {
            tracing::error!(%error, "onboarding: could not read the workspace's audience");
            return internal("Failed to send invitations");
        }
    }
    let Some(rules) = state.invite_rules.clone() else {
        tracing::error!("onboarding: no invitation checks are configured");
        return internal("Failed to send invitations");
    };
    let tenant = match caller.tenant_db(&state, &org).await {
        Ok(tenant) => tenant,
        Err(error) => {
            tracing::error!(%error, "onboarding: the workspace's database is not available");
            return internal("Failed to send invitations");
        }
    };
    let sender = Inviter {
        tenant,
        org,
        user_id,
    };
    // Every role asked for, before anything is sent.
    for role in ["ADMIN", "MEMBER"] {
        if invites
            .iter()
            .any(|invite| tenant_role(&invite.role) == role)
            && let Err(error) = rules.may_invite(&sender, role).await
        {
            return error.into_response();
        }
    }
    let identity = caller.identity(&state);
    let redirect = invitation_redirect_url(|name| caller.setting(name), &sender.org);
    let (sent, failed) = send_invitations(
        rules.as_ref(),
        identity.as_ref(),
        &sender,
        &redirect,
        invites,
    )
    .await;
    ok(json!({ "success": true, "sent": sent, "failed": failed }))
}

// ── POST /complete ──────────────────────────────────────────────────────────

/// `COMPLETE_ORG_METADATA_KEYS`.
const COMPLETE_ORG_METADATA_KEYS: [&str; 6] = [
    "country",
    "referralSource",
    "organizationType",
    "organizationSize",
    "region",
    "selectedApps",
];

#[allow(clippy::too_many_lines)] // one route, in the order TypeScript checks
async fn complete(
    State(state): State<OnboardingState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error completing onboarding");
        internal("Failed to complete onboarding")
    };
    // `await c.req.json()`, an unreadable body counting as `{}`; JSON
    // `null` makes the first property read throw.
    let data = match serde_json::from_slice::<Value>(&body) {
        Ok(Value::Null) => return failed(&"the body is null"),
        Ok(Value::Object(fields)) => fields,
        Ok(_) | Err(_) => Map::new(),
    };
    let identity = caller.identity(&state);

    if truthy(data.get("role")) || data.contains_key("productUpdates") {
        let mut metadata = Map::new();
        if let Some(updates) = data.get("productUpdates") {
            metadata.insert("productUpdates".to_owned(), updates.clone());
        }
        if truthy(data.get("role")) {
            metadata.insert("primaryRole".to_owned(), data["role"].clone());
        }
        let metadata = Value::Object(metadata);
        let saved = with_identity(identity.as_ref(), |i| {
            i.update_user_metadata(&user_id, &metadata)
        })
        .await;
        if let Err(error) = ignore_refusal(saved) {
            return failed(&error);
        }
    }

    if let Some(org) = &caller.org_id {
        let mut metadata = Map::new();
        for key in COMPLETE_ORG_METADATA_KEYS {
            if truthy(data.get(key)) {
                metadata.insert(key.to_owned(), data[key].clone());
            }
        }
        if let Some(source) = ad_source(data.get("adSource")) {
            metadata.insert("adSource".to_owned(), source);
        }
        if !metadata.is_empty() {
            let metadata = Value::Object(metadata);
            let saved = with_identity(identity.as_ref(), |i| {
                i.update_organization_metadata(org, Some(&metadata), None)
            })
            .await;
            match saved {
                Ok(()) => {}
                Err(error @ IdentityError::Rejected { .. }) => {
                    tracing::error!(%error, "onboarding: failed to patch the org metadata");
                }
                Err(error) => return failed(&error),
            }
        }
        return ok(json!({ "success": true, "clerkOrgId": org }));
    }

    match territory_refusal(&caller.master(&state), &headers).await {
        Ok(Some(refusal)) => return refusal,
        Ok(None) => {}
        Err(error) => return failed(&error),
    }
    let Some(service) = state.workspace_service.clone() else {
        return no_workspace_service();
    };
    let waiting = match personal_mailbox::waiting_address(&caller.master(&state), &user_id).await {
        Ok(address) => address.is_some(),
        Err(error) => return failed(&error),
    };
    let personal =
        waiting || data.get("audience").and_then(Value::as_str) == Some(PERSONAL_AUDIENCE);
    if personal && let Some(refusal) = personal_refusal(&caller.master(&state), &service).await {
        return refusal;
    }
    let user = match user_basics(identity.as_ref(), &user_id).await {
        Ok(user) => user,
        Err(error) => return failed(&error),
    };
    let name = ["firstName", "lastName"]
        .into_iter()
        .filter(|key| truthy(data.get(*key)))
        .map(|key| js_text(&data[key]))
        .collect::<Vec<_>>()
        .join(" ");
    let mut request = Map::new();
    request.insert("clerkUserId".to_owned(), json!(user_id));
    for (to, from) in [
        ("workspaceName", "organizationName"),
        ("firstName", "firstName"),
        ("lastName", "lastName"),
        ("country", "country"),
        ("referralSource", "referralSource"),
        ("adSource", "adSource"),
        ("region", "region"),
        ("organizationType", "organizationType"),
        ("organizationSize", "organizationSize"),
        ("selectedApps", "selectedApps"),
        ("productUpdates", "productUpdates"),
        ("role", "role"),
        ("audience", "audience"),
    ] {
        if let Some(value) = data.get(from) {
            request.insert(to.to_owned(), value.clone());
        }
    }
    // A private person has no organization to name: the workspace is theirs.
    if personal
        && data
            .get("organizationName")
            .and_then(Value::as_str)
            .is_none_or(|typed| js_trim(typed).is_empty())
    {
        let own = [name.clone(), user.full_name(), user.email.clone()]
            .into_iter()
            .find(|name| !name.is_empty())
            .unwrap_or_default();
        request.insert("workspaceName".to_owned(), json!(own));
    }
    request.insert(
        "initialMember".to_owned(),
        json!({ "email": user.email, "name": name, "picture": user.picture }),
    );
    let outcome = service.onboard(&Value::Object(request)).await;
    if !outcome.success {
        tracing::warn!(error = ?outcome.error, "onboarding: the workspace service failed");
        return internal(
            outcome
                .error
                .as_deref()
                .unwrap_or("Failed to create workspace"),
        );
    }
    ok(json!({
        "success": true,
        "clerkOrgId": outcome.clerk_org_id,
        "workspaceId": outcome.workspace_id,
    }))
}

// ── POST /retry ─────────────────────────────────────────────────────────────

async fn retry(State(state): State<OnboardingState>, caller: OnboardingCaller) -> Response {
    let (Some(user_id), Some(org)) = (caller.user_id.clone(), caller.org_id.clone()) else {
        return not_authenticated();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error in retry provisioning");
        internal("Failed to provision")
    };
    let master = orm(&caller.master(&state));
    let provisioned: Result<Option<Option<PrimitiveDateTime>>, DbErr> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::DatabaseProvisionedAt)
        .filter(workspaces::Column::ClerkOrgId.eq(&org))
        .into_tuple()
        .one(&master)
        .await;
    match provisioned {
        Ok(Some(Some(_))) => return ok(json!({ "success": true })),
        Ok(_) => {}
        Err(error) => return failed(&error),
    }
    let Some(service) = state.workspace_service.clone() else {
        return no_workspace_service();
    };
    let reset = workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::ProvisioningStatus,
            Expr::value("provisioning"),
        )
        .col_expr(
            workspaces::Column::ProvisioningError,
            Expr::value(Option::<String>::None),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::ClerkOrgId.eq(&org))
        .exec(&master)
        .await;
    if let Err(error) = reset {
        return failed(&error);
    }
    let identity = caller.identity(&state);
    let (organization, user) = tokio::join!(
        with_identity(identity.as_ref(), |i| i.organization(&org)),
        user_basics(identity.as_ref(), &user_id),
    );
    let org_name = match organization {
        Ok(organization) => organization.name,
        Err(IdentityError::Rejected { .. }) => String::new(),
        Err(error) => return failed(&error),
    };
    let user = match user {
        Ok(user) => user,
        Err(error) => return failed(&error),
    };
    let request = json!({
        "clerkUserId": user_id,
        "workspaceName": org_name,
        "firstName": user.first_name,
        "lastName": user.last_name,
        "initialMember": { "email": user.email, "name": user.full_name(), "picture": user.picture },
    });
    let outcome = service.onboard(&request).await;
    if outcome.success {
        return ok(json!({ "success": true }));
    }
    tracing::warn!(error = ?outcome.error, "onboarding: retry provisioning failed");
    internal("Failed to provision")
}

// ── POST /finalize ──────────────────────────────────────────────────────────

async fn finalize(State(state): State<OnboardingState>, caller: OnboardingCaller) -> Response {
    let Some(user_id) = caller.user_id.clone() else {
        return not_authenticated();
    };
    let Some(org) = caller.org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let failed = |error: &dyn std::fmt::Display| {
        tracing::error!(%error, "onboarding: error finalizing onboarding");
        internal("Failed to finalize onboarding")
    };
    let master = caller.master(&state);
    let identity = caller.identity(&state);
    let selected: Vec<String> =
        match with_identity(identity.as_ref(), |i| i.organization(&org)).await {
            Ok(organization) => organization.public_metadata["selectedApps"]
                .as_array()
                .map(|apps| {
                    apps.iter()
                        .filter_map(|a| a.as_str().map(str::to_owned))
                        .collect()
                })
                .unwrap_or_default(),
            Err(IdentityError::Rejected { .. }) => Vec::new(),
            Err(error) => return failed(&error),
        };
    let marked = workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::OnboardingCompletedAt,
            Expr::current_timestamp(),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::ClerkOrgId.eq(&org))
        .exec(&orm(&master))
        .await;
    if let Err(error) = marked {
        return failed(&error);
    }
    if !selected.is_empty() {
        install_selected_apps(&state, &caller, &org, &user_id, &selected).await;
    }
    ok(json!({ "success": true }))
}

/// Best effort per app: onboarding stays complete if an install fails. Apps
/// on request only are never installed from metadata.
async fn install_selected_apps(
    state: &OnboardingState,
    caller: &OnboardingCaller,
    org: &str,
    user_id: &str,
    apps: &[String],
) {
    let tenant = match caller.tenant_db(state, org).await {
        Ok(tenant) => tenant,
        Err(error) => {
            tracing::error!(%error, "onboarding: no tenant database for the app installs");
            return;
        }
    };
    let on_request = |code: &str| {
        app_store()
            .iter()
            .any(|app| app.code == code && app.requires_approval)
    };
    let tenant = orm(&tenant);
    for app in apps.iter().filter(|app| !on_request(app)) {
        if let Err(error) = install_app(&tenant, app, user_id).await {
            tracing::error!(%error, app, "onboarding: failed to install an app");
        }
    }
}

/// The app, then the installer's assignment to it; each insert skips a row
/// that is already there (`on conflict do nothing`).
async fn install_app(
    tenant: &sea_orm::DatabaseConnection,
    app: &str,
    user_id: &str,
) -> Result<(), DbErr> {
    // `now()`: one instant per statement.
    let now = OffsetDateTime::now_utc();
    workspace_installed_apps::Entity::insert(workspace_installed_apps::ActiveModel {
        id: Set(weldsuite_kit::generate_id("wia")),
        app_code: Set(app.to_owned()),
        installed_by: Set(Some(user_id.to_owned())),
        is_active: Set(true),
        installed_at: Set(Some(now)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(OnConflict::new().do_nothing().to_owned())
    .exec_without_returning(tenant)
    .await?;
    let now = OffsetDateTime::now_utc();
    user_app_assignments::Entity::insert(user_app_assignments::ActiveModel {
        id: Set(weldsuite_kit::generate_id("uaa")),
        user_id: Set(user_id.to_owned()),
        app_code: Set(app.to_owned()),
        is_active: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(OnConflict::new().do_nothing().to_owned())
    .exec_without_returning(tenant)
    .await
    .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_codes_and_truthiness() {
        assert!(is_app_code("welddesk"));
        assert!(is_app_code(" crm "));
        assert!(!is_app_code("Bad App"));
        assert!(!is_app_code("c"));
        assert!(truthy(Some(&json!([]))));
        assert!(!truthy(Some(&json!(""))));
        assert!(!truthy(Some(&json!(0))));
        assert!(!truthy(None));
        assert_eq!(js_text(&json!(5)), "5");
    }

    #[test]
    fn sign_up_offers_private_people_the_apps_of_their_plans() {
        let plan = |audience: &str, apps: &[&str]| json!({ "audience": audience, "limits": { "apps": apps } });
        // Only plans for work, as today: the question isn't asked.
        assert_eq!(personal_offer(&[]), None);
        assert_eq!(
            personal_offer(&[json!({}), json!({ "limits": { "apps": ["weldcrm"] } })]),
            None
        );
        // Every app of a plan of theirs, starting with those in all of them.
        let offer = personal_offer(&[
            json!({ "limits": { "apps": ["weldcrm"] } }),
            plan("personal", &["weldmail", "weldsheets"]),
            plan("personal", &["weldmail", "weldsheets", "weldchat"]),
        ])
        .expect("on sale");
        assert_eq!(
            serde_json::to_value(offer).expect("json"),
            json!({
                "apps": ["weldmail", "weldsheets", "weldchat"],
                "defaultApps": ["weldmail", "weldsheets"],
            })
        );
        // A plan that lists none has every app.
        let offer = personal_offer(&[
            json!({ "audience": "personal" }),
            plan("personal", &["weldmail"]),
        ])
        .expect("on sale");
        assert_eq!(offer.apps, None);
        assert_eq!(offer.default_apps, Some(vec!["weldmail".to_owned()]));
    }
}
