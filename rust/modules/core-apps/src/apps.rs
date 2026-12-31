//! `/api/user-apps` routes keyed by app id, and the store
//! (`routes/user-apps/index.ts`): the developer's apps and their versions,
//! review, installs and consent, OAuth clients.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRequest, Multipart, Path, RawQuery, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, UpdateMany,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_apps_domain::review::new_version_waits_for_review;
use weldsuite_catalogs::entity_events::{
    USER_APP_CREATED, USER_APP_DELETED, USER_APP_INSTALLED, USER_APP_PUBLISHED,
    USER_APP_UNINSTALLED, USER_APP_UPDATED,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::id::generate_id;
use weldsuite_kit::validation::{Field, query_values};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination};
use weldsuite_permissions::{PermissionGate, PermissionQueries, missing_scope_permission};
use weldsuite_ports::PutOptions;
use weldsuite_schema::master::{
    admin_users, app_developer_accounts, user_app_installs, user_app_oauth_clients,
    user_app_tokens, user_app_versions, user_apps,
};
use weldsuite_schema::tenant::workspace_installed_apps;

use crate::CoreAppsState;
use crate::access::{AppsError, AppsResult, Caller, OrInternal, answer, validate};
use crate::bundle_access::invalidate_bundle_access;
use crate::custom_fields;
use crate::publish::{
    adopt_official_system_installs, dispatch_lifecycle_webhook, invalidate_asset_cache,
    is_official_publisher_workspace, mint_app_token, now_tz, publish_app_version, row,
    store_listing, string_list, sweep_adopt_system_installs, text, to_millis,
};
use crate::schemas;
use crate::scopes::{
    content_type_for, diff_scopes, is_reserved, is_safe_bundle_path, is_scope_superset, random_hex,
    sha256_hex, union_scopes,
};

const MAX_BUNDLE_FILES: usize = 500;
const MAX_BUNDLE_BYTES: usize = 50 * 1024 * 1024;
/// A Worker's request limit: a bundle past 50 MB still gets the route's 400.
const MAX_UPLOAD_BODY: usize = 100 * 1024 * 1024;

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CoreAppsState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require(["weldapps:read"]);
    let develop = || gate.require(["weldapps:develop"]);
    let publish = || gate.require(["weldapps:publish"]);
    let manage = || gate.require(["weldapps:manage"]);
    Router::new()
        .route("/", get(list).route_layer(read()))
        .route("/", post(create).route_layer(develop()))
        .route("/store", get(store).route_layer(read()))
        .route("/store/{code}", get(store_detail).route_layer(read()))
        .route("/installed", get(installed).route_layer(read()))
        .route(
            "/developer-account",
            get(developer_account).route_layer(develop()),
        )
        .route("/{id}", get(detail).route_layer(read()))
        .route(
            "/{id}",
            axum::routing::patch(update)
                .delete(remove)
                .route_layer(develop()),
        )
        .route("/{id}/versions", get(versions).route_layer(read()))
        .route(
            "/{id}/versions",
            post(upload_version)
                .route_layer(develop())
                .layer(DefaultBodyLimit::max(MAX_UPLOAD_BODY)),
        )
        .route(
            "/{id}/git",
            axum::routing::put(connect_git)
                .delete(disconnect_git)
                .route_layer(develop()),
        )
        .route("/{id}/submit", post(submit).route_layer(publish()))
        // Platform staff only, checked in the handler (master `admin_users`).
        .route("/{id}/review", post(review))
        .route(
            "/{id}/install",
            post(install).delete(uninstall).route_layer(manage()),
        )
        .route("/{id}/consent", post(consent).route_layer(manage()))
        .route(
            "/{id}/oauth-client",
            post(create_oauth_client)
                .get(oauth_client)
                .route_layer(develop()),
        )
}

// ── shared reads ─────────────────────────────────────────────────────────────

/// An app the workspace owns (soft-deleted excluded).
async fn owned_app(master: &PgPool, id: &str, workspace_id: &str) -> Result<Option<Value>, DbErr> {
    let found = user_apps::Entity::find()
        .filter(user_apps::Column::Id.eq(id))
        .filter(user_apps::Column::OwnerWorkspaceId.eq(workspace_id))
        .filter(user_apps::Column::DeletedAt.is_null())
        .one(&orm(master))
        .await?;
    Ok(found.map(row))
}

/// An app that is not soft-deleted, whoever owns it.
async fn live_app(master: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let found = user_apps::Entity::find()
        .filter(user_apps::Column::Id.eq(id))
        .filter(user_apps::Column::DeletedAt.is_null())
        .one(&orm(master))
        .await?;
    Ok(found.map(row))
}

/// What the store shows a workspace: live public approved apps, and its own.
fn visible_in_store(workspace_id: &str) -> Condition {
    Condition::any()
        .add(
            Condition::all()
                .add(user_apps::Column::Visibility.eq("public"))
                .add(user_apps::Column::ReviewStatus.eq("approved"))
                .add(user_apps::Column::IsActive.eq(true))
                .add(user_apps::Column::DeletedAt.is_null()),
        )
        .add(
            Condition::all()
                .add(user_apps::Column::OwnerWorkspaceId.eq(workspace_id))
                .add(user_apps::Column::DeletedAt.is_null()),
        )
}

/// `.returning()` read as `fetch_one`: no row is the route's 500.
fn returned<T>(rows: Vec<T>, message: &'static str) -> AppsResult<T> {
    rows.into_iter().next().ok_or_else(|| {
        AppsError::internal(
            message,
            DbErr::RecordNotFound("no row returned by `returning`".to_owned()),
        )
    })
}

fn app_not_found(id: &str) -> AppsError {
    AppsError::api(ApiError::not_found("App", Some(id)))
}

/// Own apps always, foreign apps only when live in the public store.
fn is_installable_here(app: &Value, workspace_id: &str) -> bool {
    if !app["deletedAt"].is_null() {
        return false;
    }
    if text(app, "ownerWorkspaceId") == workspace_id {
        return true;
    }
    text(app, "visibility") == "public"
        && text(app, "reviewStatus") == "approved"
        && app["isActive"] == Value::Bool(true)
}

/// `invalidateAssetCache`: never fails the route.
async fn drop_asset_cache(caller: &Caller, state: &CoreAppsState, code: &str) {
    if let Ok(cache) = caller.overrides.cache(state) {
        invalidate_asset_cache(cache.as_ref(), code).await;
    } else {
        tracing::error!("core-apps: asset cache invalidation failed: no cache");
    }
}

async fn drop_bundle_access(caller: &Caller, state: &CoreAppsState, app_id: &str) {
    if let Ok(cache) = caller.overrides.cache(state) {
        invalidate_bundle_access(cache.as_ref(), app_id, &caller.workspace_id).await;
    } else {
        tracing::error!("core-apps: bundle access invalidation failed: no cache");
    }
}

/// `Number.parseInt(text, 10)`: leading whitespace, a sign, then digits.
fn js_parse_int(text: &str) -> Option<i64> {
    let trimmed = weldsuite_kit::validation::js_trim(text);
    let (sign, digits) = match trimmed.as_bytes().first() {
        Some(b'-') => (-1, &trimmed[1..]),
        Some(b'+') => (1, &trimmed[1..]),
        _ => (1, trimmed),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    if end == 0 {
        return None;
    }
    Some(sign * digits[..end].parse::<i64>().unwrap_or(i64::MAX))
}

/// `c.req.query()`: the first value of a key.
fn first_query(values: &Map<String, Value>, key: &str) -> Option<String> {
    match values.get(key) {
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Array(items)) => items.first().and_then(Value::as_str).map(str::to_owned),
        _ => None,
    }
}

// ── GET / ────────────────────────────────────────────────────────────────────

async fn list(
    State(state): State<CoreAppsState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to list apps";
            let master = orm(&caller.master(&state));
            let q = query_values(query.as_deref());
            let limit = first_query(&q, "limit")
                .filter(|text| !text.is_empty())
                .map_or(Some(25), |text| js_parse_int(&text))
                .map_or(25, |n| n.clamp(1, 100));
            // Workspace-scoped: a cursor at another workspace's app is ignored.
            let mut cursor: Option<(OffsetDateTime, String)> = None;
            if let Some(id) = first_query(&q, "cursor").filter(|c| !c.is_empty()) {
                let found: Option<(OffsetDateTime, String)> = user_apps::Entity::find()
                    .select_only()
                    .columns([user_apps::Column::CreatedAt, user_apps::Column::Id])
                    .filter(user_apps::Column::Id.eq(&id))
                    .filter(user_apps::Column::OwnerWorkspaceId.eq(&caller.workspace_id))
                    .into_tuple()
                    .one(&master)
                    .await
                    .or_internal(FAILED)?;
                // The cursor's instant as the worker's `Date` holds it: to the
                // millisecond.
                cursor = found.map(|(created, id)| (to_millis(created), id));
            }
            let mut page = user_apps::Entity::find()
                .filter(user_apps::Column::OwnerWorkspaceId.eq(&caller.workspace_id))
                .filter(user_apps::Column::DeletedAt.is_null());
            if let Some((stamp, id)) = &cursor {
                page = page.filter(
                    Condition::any()
                        .add(user_apps::Column::CreatedAt.lt(*stamp))
                        .add(
                            Condition::all()
                                .add(user_apps::Column::CreatedAt.eq(*stamp))
                                .add(user_apps::Column::Id.lt(id.as_str())),
                        ),
                );
            }
            let rows = page
                .order_by_desc(user_apps::Column::CreatedAt)
                .order_by_desc(user_apps::Column::Id)
                .limit(u64::try_from(limit + 1).unwrap_or(26))
                .all(&master)
                .await
                .or_internal(FAILED)?;
            let total = user_apps::Entity::find()
                .filter(user_apps::Column::OwnerWorkspaceId.eq(&caller.workspace_id))
                .filter(user_apps::Column::DeletedAt.is_null())
                .count(&master)
                .await
                .or_internal(FAILED)?;
            let has_more = rows.len() > usize::try_from(limit).unwrap_or(25);
            let mut data: Vec<Value> = rows.into_iter().map(row).collect();
            data.truncate(usize::try_from(limit).unwrap_or(25));
            let next = if has_more {
                data.last().map(|app| text(app, "id").to_owned())
            } else {
                None
            };
            Ok(List::new(data, Pagination::new(total, has_more, next)).into_response())
        }
        .await,
    )
}

// ── POST / ───────────────────────────────────────────────────────────────────

async fn create(
    State(state): State<CoreAppsState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to create app";
            let data = validate(&headers, &body, schemas::create_app)?;
            let official = is_official_publisher_workspace(
                caller
                    .overrides
                    .env(&state, "WELDSUITE_APP_PUBLISHER_WORKSPACE_IDS"),
                &caller.workspace_id,
            );
            if is_reserved(&data.code) && !official {
                return Err(
                    ApiError::conflict(format!("App code '{}' is reserved", data.code)).into(),
                );
            }
            let master = orm(&caller.master(&state));
            let taken: Option<String> = user_apps::Entity::find()
                .select_only()
                .column(user_apps::Column::Id)
                .filter(user_apps::Column::Code.eq(&data.code))
                .into_tuple()
                .one(&master)
                .await
                .or_internal(FAILED)?;
            if taken.is_some() {
                return Err(ApiError::conflict(format!(
                    "App code '{}' is already taken",
                    data.code
                ))
                .into());
            }
            // `''` counts as not given.
            let given = |value: Option<String>| value.filter(|v| !v.is_empty());
            let now = now_tz();
            let created = user_apps::Entity::insert(user_apps::ActiveModel {
                id: Set(generate_id("uapp")),
                code: Set(data.code),
                name: Set(data.name),
                description: Set(data.description),
                icon: Set(given(data.icon).unwrap_or_else(|| "Puzzle".to_owned())),
                category: Set(given(data.category).unwrap_or_else(|| "Productivity".to_owned())),
                website_url: Set(given(data.website_url)),
                privacy_url: Set(given(data.privacy_url)),
                screenshots: Set(Some(
                    data.screenshots.map_or_else(|| json!([]), |s| json!(s)),
                )),
                webhook_url: Set(given(data.webhook_url)),
                owner_workspace_id: Set(caller.workspace_id.clone()),
                created_by: Set(caller.user_id.clone()),
                publisher_type: Set(if official { "weldsuite" } else { "community" }.to_owned()),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            })
            .exec_with_returning(&master)
            .await
            .or_internal(FAILED)?;
            let created = row(created);
            caller.publish(&state, USER_APP_CREATED, text(&created, "id"), &created);
            Ok(Created(created).into_response())
        }
        .await,
    )
}

// ── the store ────────────────────────────────────────────────────────────────

/// An app's state in the caller's workspace, as the store lists it.
struct InstallState {
    installed: bool,
    pending_scopes: Value,
}

/// Install state of `apps` in the caller's workspace.
async fn install_states(
    caller: &Caller,
    master: &PgPool,
    apps: &[Value],
) -> Result<Vec<InstallState>, DbErr> {
    let tenant_rows: Vec<(Option<String>, bool)> = workspace_installed_apps::Entity::find()
        .select_only()
        .columns([
            workspace_installed_apps::Column::UserAppId,
            workspace_installed_apps::Column::IsActive,
        ])
        .filter(workspace_installed_apps::Column::AppType.eq("user"))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let ids: Vec<String> = apps.iter().map(|a| text(a, "id").to_owned()).collect();
    let installs: Vec<(String, String, Option<Value>)> = if ids.is_empty() {
        Vec::new()
    } else {
        user_app_installs::Entity::find()
            .select_only()
            .columns([
                user_app_installs::Column::AppId,
                user_app_installs::Column::Status,
                user_app_installs::Column::PendingScopes,
            ])
            .filter(user_app_installs::Column::WorkspaceId.eq(&caller.workspace_id))
            .filter(user_app_installs::Column::AppId.is_in(ids))
            .into_tuple()
            .all(&orm(master))
            .await?
    };
    Ok(apps
        .iter()
        .map(|app| {
            let id = text(app, "id");
            // Later rows win, as a Map filled in order.
            let tenant_active = tenant_rows
                .iter()
                .rev()
                .find(|(app_id, _)| app_id.as_deref() == Some(id))
                .is_some_and(|(_, active)| *active);
            let install = installs.iter().rev().find(|(app_id, ..)| app_id == id);
            let active = install.is_some_and(|(_, status, _)| status == "active");
            let pending = match install {
                Some((_, _, Some(pending))) if active => pending.clone(),
                _ => Value::Null,
            };
            InstallState {
                installed: tenant_active && active,
                pending_scopes: pending,
            }
        })
        .collect())
}

/// The slugs the workspace holds among the fields the installed `apps` declare.
async fn taken_slugs(
    caller: &Caller,
    apps: &[Value],
    states: &[InstallState],
) -> Result<custom_fields::TakenSlugs, DbErr> {
    let declared: Vec<_> = apps
        .iter()
        .zip(states)
        .filter(|(_, state)| state.installed)
        .flat_map(|(app, _)| custom_fields::declared(app))
        .collect();
    custom_fields::TakenSlugs::of(&caller.db, &declared).await
}

/// The store listing with the workspace's state: `isInstalled`,
/// `pendingScopes` and, for an installed app, `pendingCustomFields` (the
/// declared fields the workspace doesn't have yet).
fn with_install_state(app: Value, state: InstallState, taken: &custom_fields::TakenSlugs) -> Value {
    let pending_fields = if state.installed {
        custom_fields::pending(&app, taken)
    } else {
        Value::Array(Vec::new())
    };
    let mut listing = store_listing(app);
    if let Value::Object(fields) = &mut listing {
        fields.insert("isInstalled".to_owned(), Value::Bool(state.installed));
        fields.insert("pendingScopes".to_owned(), state.pending_scopes);
        fields.insert("pendingCustomFields".to_owned(), pending_fields);
    }
    listing
}

async fn store(State(state): State<CoreAppsState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            adopt_official_system_installs(
                &master,
                &caller.db,
                &caller.workspace_id,
                Some(&caller.user_id),
            )
            .await
            .or_internal("Failed to list app store")?;
            let apps = user_apps::Entity::find()
                .filter(visible_in_store(&caller.workspace_id))
                .order_by_desc(user_apps::Column::CreatedAt)
                .order_by_desc(user_apps::Column::Id)
                .all(&orm(&master))
                .await
                .or_internal("Failed to list app store")?;
            let apps: Vec<Value> = apps.into_iter().map(row).collect();
            let states = install_states(&caller, &master, &apps)
                .await
                .or_internal("Failed to list app store")?;
            let taken = taken_slugs(&caller, &apps, &states)
                .await
                .or_internal("Failed to list app store")?;
            let data: Vec<Value> = apps
                .into_iter()
                .zip(states)
                .map(|(app, state)| with_install_state(app, state, &taken))
                .collect();
            let total = u64::try_from(data.len()).unwrap_or(0);
            Ok(List::new(data, Pagination::new(total, false, None)).into_response())
        }
        .await,
    )
}

async fn store_detail(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(code): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to fetch app";
            let master = orm(&caller.master(&state));
            let app = user_apps::Entity::find()
                .filter(user_apps::Column::Code.eq(&code))
                .filter(visible_in_store(&caller.workspace_id))
                .one(&master)
                .await
                .or_internal(FAILED)?;
            let Some(app) = app.map(row) else {
                return Err(app_not_found(&code));
            };
            let tenant_active: Option<bool> = workspace_installed_apps::Entity::find()
                .select_only()
                .column(workspace_installed_apps::Column::IsActive)
                .filter(workspace_installed_apps::Column::UserAppId.eq(text(&app, "id")))
                .filter(workspace_installed_apps::Column::DeletedAt.is_null())
                .into_tuple()
                .one(&orm(&caller.db))
                .await
                .or_internal(FAILED)?;
            let install: Option<(String, Option<Value>)> = user_app_installs::Entity::find()
                .select_only()
                .columns([
                    user_app_installs::Column::Status,
                    user_app_installs::Column::PendingScopes,
                ])
                .filter(user_app_installs::Column::AppId.eq(text(&app, "id")))
                .filter(user_app_installs::Column::WorkspaceId.eq(&caller.workspace_id))
                .into_tuple()
                .one(&master)
                .await
                .or_internal(FAILED)?;
            let active = install
                .as_ref()
                .is_some_and(|(status, _)| status == "active");
            let pending = match install {
                Some((_, Some(pending))) if active => pending,
                _ => Value::Null,
            };
            let state = InstallState {
                installed: tenant_active == Some(true) && active,
                pending_scopes: pending,
            };
            let taken = taken_slugs(
                &caller,
                std::slice::from_ref(&app),
                std::slice::from_ref(&state),
            )
            .await
            .or_internal(FAILED)?;
            let data = with_install_state(app, state, &taken);
            Ok(Data(data).into_response())
        }
        .await,
    )
}

async fn installed(State(state): State<CoreAppsState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            // First-party installs become hosted apps once an official app
            // owns their sidenav code.
            adopt_official_system_installs(
                &master,
                &caller.db,
                &caller.workspace_id,
                Some(&caller.user_id),
            )
            .await
            .or_internal("Failed to list installed apps")?;
            let rows = workspace_installed_apps::Entity::find()
                .filter(workspace_installed_apps::Column::AppType.eq("user"))
                .filter(workspace_installed_apps::Column::IsActive.eq(true))
                .filter(workspace_installed_apps::Column::DeletedAt.is_null())
                .all(&orm(&caller.db))
                .await
                .or_internal("Failed to list installed apps")?;
            let rows: Vec<Value> = rows.into_iter().map(row).collect();
            let ids: Vec<String> = rows
                .iter()
                .filter_map(|r| r["userAppId"].as_str().filter(|id| !id.is_empty()))
                .map(str::to_owned)
                .collect();
            let apps: Vec<Value> = if ids.is_empty() {
                Vec::new()
            } else {
                user_apps::Entity::find()
                    .filter(user_apps::Column::Id.is_in(ids))
                    .all(&orm(&master))
                    .await
                    .or_internal("Failed to list installed apps")?
                    .into_iter()
                    .map(row)
                    .collect()
            };
            let data: Vec<Value> = rows
                .into_iter()
                .filter_map(|mut tenant_row| {
                    let app_id = tenant_row["userAppId"].as_str()?.to_owned();
                    let app = apps.iter().find(|a| text(a, "id") == app_id)?;
                    if !app["deletedAt"].is_null() || app["isActive"] != Value::Bool(true) {
                        return None;
                    }
                    let mut summary = Map::new();
                    for key in [
                        "id",
                        "code",
                        "name",
                        "description",
                        "icon",
                        "category",
                        "manifest",
                        "currentVersionId",
                        "publisherType",
                    ] {
                        summary.insert(key.to_owned(), app[key].clone());
                    }
                    tenant_row["app"] = Value::Object(summary);
                    Some(tenant_row)
                })
                .collect();
            let total = u64::try_from(data.len()).unwrap_or(0);
            Ok(List::new(data, Pagination::new(total, false, None)).into_response())
        }
        .await,
    )
}

async fn developer_account(State(state): State<CoreAppsState>, caller: Caller) -> Response {
    answer(
        async {
            let account = app_developer_accounts::Entity::find()
                .filter(app_developer_accounts::Column::WorkspaceId.eq(&caller.workspace_id))
                .one(&orm(&caller.master(&state)))
                .await
                .or_internal("Failed to fetch developer account")?;
            Ok(Data(account.map_or(Value::Null, row)).into_response())
        }
        .await,
    )
}

// ── one app ──────────────────────────────────────────────────────────────────

async fn detail(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let app = owned_app(&caller.master(&state), &id, &caller.workspace_id)
                .await
                .or_internal("Failed to fetch app")?
                .ok_or_else(|| app_not_found(&id))?;
            Ok(Data(app).into_response())
        }
        .await,
    )
}

/// `case when $set then $value else col end`: the column only when the body
/// sent it (`undefined` keeps it, `null` clears it).
fn set_field<T>(
    update: UpdateMany<user_apps::Entity>,
    column: user_apps::Column,
    field: &Field<T>,
    value: impl FnOnce(&T) -> sea_orm::Value,
    null: sea_orm::Value,
) -> UpdateMany<user_apps::Entity> {
    match field {
        Field::Absent => update,
        Field::Null => update.col_expr(column, Expr::value(null)),
        Field::Set(set) => update.col_expr(column, Expr::value(value(set))),
    }
}

async fn update(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let data = validate(&headers, &body, schemas::update_app)?;
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal("Failed to update app")?
                .ok_or_else(|| app_not_found(&id))?;
            let some_text = |value: &String| sea_orm::Value::from(value.as_str());
            let no_text = || sea_orm::Value::from(None::<String>);
            let mut update = user_apps::Entity::update_many()
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now_tz()));
            for (column, field) in [
                (user_apps::Column::Name, &data.name),
                (user_apps::Column::Description, &data.description),
                (user_apps::Column::Icon, &data.icon),
                (user_apps::Column::Category, &data.category),
                (user_apps::Column::WebsiteUrl, &data.website_url),
                (user_apps::Column::PrivacyUrl, &data.privacy_url),
                (user_apps::Column::WebhookUrl, &data.webhook_url),
            ] {
                update = set_field(update, column, field, some_text, no_text());
            }
            update = set_field(
                update,
                user_apps::Column::IsActive,
                &data.is_active,
                |active| sea_orm::Value::from(*active),
                sea_orm::Value::from(None::<bool>),
            );
            update = set_field(
                update,
                user_apps::Column::Screenshots,
                &data.screenshots,
                |shots| sea_orm::Value::from(json!(shots)),
                sea_orm::Value::from(None::<Value>),
            );
            let updated = update
                .filter(user_apps::Column::Id.eq(&id))
                .exec_with_returning(&orm(&master))
                .await
                .or_internal("Failed to update app")?;
            let updated = row(returned(updated, "Failed to update app")?);
            caller.publish(&state, USER_APP_UPDATED, &id, &updated);
            if !data.is_active.is_absent() {
                drop_asset_cache(&caller, &state, text(&app, "code")).await;
            }
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

/// `PUT /:id/git`: connect a GitHub repository. A run of its workflow file
/// on its branch may then deploy versions with GitHub's OIDC token, as the
/// caller, at `/v1/user-apps/git-deploys/:code` (ADR APPS-012). The
/// repository's GitHub id, pinned by the first deploy, is kept when the same
/// repository is connected again, so editing the branch or workflow never
/// trusts a repository recreated under that name: only disconnecting clears
/// the pin, and the deploy route's refusal says so.
async fn connect_git(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to connect the repository";
            let data = validate(&headers, &body, schemas::git_connection)?;
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let same_repository = app["gitRepository"]
                .as_str()
                .is_some_and(|connected| connected.eq_ignore_ascii_case(&data.repository));
            let pinned = app["gitRepositoryId"]
                .as_str()
                .filter(|_| same_repository)
                .map(str::to_owned);
            let now = now_tz();
            let updated = user_apps::Entity::update_many()
                .col_expr(
                    user_apps::Column::GitRepository,
                    Expr::value(data.repository),
                )
                .col_expr(user_apps::Column::GitBranch, Expr::value(data.branch))
                .col_expr(user_apps::Column::GitWorkflow, Expr::value(data.workflow))
                .col_expr(user_apps::Column::GitRepositoryId, Expr::value(pinned))
                .col_expr(
                    user_apps::Column::GitConnectedBy,
                    Expr::value(caller.user_id.clone()),
                )
                .col_expr(user_apps::Column::GitConnectedAt, Expr::value(now))
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now))
                .filter(user_apps::Column::Id.eq(&id))
                .exec_with_returning(&orm(&master))
                .await
                .or_internal(FAILED)?;
            let updated = row(returned(updated, FAILED)?);
            caller.publish(&state, USER_APP_UPDATED, &id, &updated);
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

/// `DELETE /:id/git`: disconnect the repository; its runs deploy no more.
async fn disconnect_git(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to disconnect the repository";
            let master = caller.master(&state);
            owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let none = || Expr::value(None::<String>);
            let updated = user_apps::Entity::update_many()
                .col_expr(user_apps::Column::GitRepository, none())
                .col_expr(user_apps::Column::GitBranch, none())
                .col_expr(user_apps::Column::GitWorkflow, none())
                .col_expr(user_apps::Column::GitRepositoryId, none())
                .col_expr(user_apps::Column::GitConnectedBy, none())
                .col_expr(
                    user_apps::Column::GitConnectedAt,
                    Expr::value(None::<OffsetDateTime>),
                )
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now_tz()))
                .filter(user_apps::Column::Id.eq(&id))
                .exec_with_returning(&orm(&master))
                .await
                .or_internal(FAILED)?;
            let updated = row(returned(updated, FAILED)?);
            caller.publish(&state, USER_APP_UPDATED, &id, &updated);
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

async fn remove(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to delete app";
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let master = orm(&master);
            let foreign = user_app_installs::Entity::find()
                .filter(user_app_installs::Column::AppId.eq(&id))
                .filter(user_app_installs::Column::Status.eq("active"))
                .filter(user_app_installs::Column::WorkspaceId.ne(&caller.workspace_id))
                .count(&master)
                .await
                .or_internal(FAILED)?;
            if foreign > 0 {
                return Err(
                    ApiError::conflict("App is still installed in other workspaces").into(),
                );
            }
            let now = now_tz();
            user_apps::Entity::update_many()
                .col_expr(user_apps::Column::DeletedAt, Expr::value(now))
                .col_expr(user_apps::Column::IsActive, Expr::value(false))
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now))
                .filter(user_apps::Column::Id.eq(&id))
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            user_app_installs::Entity::update_many()
                .col_expr(user_app_installs::Column::Status, Expr::value("revoked"))
                .col_expr(user_app_installs::Column::RevokedAt, Expr::value(now))
                .col_expr(user_app_installs::Column::UpdatedAt, Expr::value(now))
                .filter(user_app_installs::Column::AppId.eq(&id))
                .filter(user_app_installs::Column::Status.eq("active"))
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            user_app_tokens::Entity::update_many()
                .col_expr(user_app_tokens::Column::RevokedAt, Expr::value(now))
                .filter(user_app_tokens::Column::AppId.eq(&id))
                .filter(user_app_tokens::Column::RevokedAt.is_null())
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            soft_delete_tenant_install(&caller.db, &id, now)
                .await
                .or_internal(FAILED)?;
            caller.publish(
                &state,
                USER_APP_DELETED,
                &id,
                &json!({ "id": id, "code": app["code"], "name": app["name"] }),
            );
            drop_asset_cache(&caller, &state, text(&app, "code")).await;
            Ok(NoContent.into_response())
        }
        .await,
    )
}

/// The tenant's mirror of the app goes with it (delete, uninstall).
async fn soft_delete_tenant_install(
    tenant: &PgPool,
    app_id: &str,
    now: OffsetDateTime,
) -> Result<u64, DbErr> {
    let done = workspace_installed_apps::Entity::update_many()
        .col_expr(
            workspace_installed_apps::Column::DeletedAt,
            Expr::value(now),
        )
        .col_expr(
            workspace_installed_apps::Column::IsActive,
            Expr::value(false),
        )
        .col_expr(
            workspace_installed_apps::Column::UpdatedAt,
            Expr::value(now),
        )
        .filter(workspace_installed_apps::Column::UserAppId.eq(app_id))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .exec(&orm(tenant))
        .await?;
    Ok(done.rows_affected)
}

// ── versions ─────────────────────────────────────────────────────────────────

async fn versions(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal("Failed to list versions")?
                .ok_or_else(|| app_not_found(&id))?;
            let rows = user_app_versions::Entity::find()
                .filter(user_app_versions::Column::AppId.eq(&id))
                .order_by_desc(user_app_versions::Column::CreatedAt)
                .order_by_desc(user_app_versions::Column::Id)
                .all(&orm(&master))
                .await
                .or_internal("Failed to list versions")?;
            let data: Vec<Value> = rows.into_iter().map(row).collect();
            let total = u64::try_from(data.len()).unwrap_or(0);
            Ok(List::new(data, Pagination::new(total, false, None)).into_response())
        }
        .await,
    )
}

/// One `FormData` entry: a string, or a file (name, type, bytes).
enum FormValue {
    Text(String),
    File {
        name: String,
        content_type: Option<String>,
        bytes: Vec<u8>,
    },
}

/// `c.req.formData()`: the entries in order, or `None` when the body is not
/// a form.
async fn form_data(request: Request) -> Option<Vec<(String, FormValue)>> {
    let content_type = request
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if content_type.starts_with("application/x-www-form-urlencoded") {
        let body = axum::body::to_bytes(request.into_body(), MAX_UPLOAD_BODY)
            .await
            .ok()?;
        return Some(
            form_urlencoded::parse(&body)
                .map(|(k, v)| (k.into_owned(), FormValue::Text(v.into_owned())))
                .collect(),
        );
    }
    let mut multipart = Multipart::from_request(request, &()).await.ok()?;
    let mut entries = Vec::new();
    loop {
        let field = multipart.next_field().await.ok()?;
        let Some(field) = field else { break };
        let name = field.name().unwrap_or_default().to_owned();
        let file_name = field.file_name().map(str::to_owned);
        let content_type = field.content_type().map(str::to_owned);
        let bytes = field.bytes().await.ok()?.to_vec();
        let value = match file_name {
            Some(file_name) => FormValue::File {
                name: file_name,
                content_type,
                bytes,
            },
            None => FormValue::Text(String::from_utf8_lossy(&bytes).into_owned()),
        };
        entries.push((name, value));
    }
    Some(entries)
}

/// A parsed upload: the manifest, the changelog and the files.
struct Upload {
    manifest: Value,
    changelog: Option<String>,
    files: Vec<(String, Option<String>, Vec<u8>)>,
    bundle_size: usize,
}

fn validate_bundle_files(
    files: &[(String, Option<String>, Vec<u8>)],
    bundle_size: usize,
) -> Option<String> {
    if files.is_empty() {
        return Some("At least one bundle file is required".to_owned());
    }
    if files.len() > MAX_BUNDLE_FILES {
        return Some(format!("Bundle exceeds the {MAX_BUNDLE_FILES}-file limit"));
    }
    if bundle_size > MAX_BUNDLE_BYTES {
        return Some(format!(
            "Bundle exceeds the {}MB size limit",
            MAX_BUNDLE_BYTES / (1024 * 1024)
        ));
    }
    let mut seen: Vec<&str> = Vec::new();
    for (name, ..) in files {
        if !is_safe_bundle_path(name) {
            return Some(format!("Invalid bundle file path: '{name}'"));
        }
        if seen.contains(&name.as_str()) {
            return Some(format!("Duplicate bundle file path: '{name}'"));
        }
        seen.push(name);
    }
    None
}

/// `parseVersionUpload`: the upload, or the 400.
async fn parse_upload(request: Request, app_code: &str) -> Result<Upload, ApiError> {
    let Some(entries) = form_data(request).await else {
        return Err(ApiError::bad_request("Expected multipart/form-data"));
    };
    let first = |key: &str| entries.iter().find(|(name, _)| name == key).map(|(_, v)| v);
    let Some(FormValue::Text(raw)) = first("manifest") else {
        return Err(ApiError::bad_request(
            "Missing 'manifest' field (JSON string)",
        ));
    };
    let Ok(json) = serde_json::from_str::<Value>(raw) else {
        return Err(ApiError::bad_request("Field 'manifest' is not valid JSON"));
    };
    let manifest = schemas::manifest(&json)
        .map_err(|details| ApiError::bad_request("Invalid manifest").with_details(details))?;
    let manifest_code = text(&manifest, "code");
    if manifest_code != app_code {
        return Err(ApiError::bad_request(format!(
            "Manifest code '{manifest_code}' does not match app code '{app_code}'"
        )));
    }
    let changelog = match first("changelog") {
        Some(FormValue::Text(text)) if !text.is_empty() => Some(text.clone()),
        _ => None,
    };
    let files: Vec<(String, Option<String>, Vec<u8>)> = entries
        .into_iter()
        .filter_map(|(name, value)| match value {
            FormValue::File {
                name: file_name,
                content_type,
                bytes,
            } if name == "files" => Some((file_name, content_type, bytes)),
            _ => None,
        })
        .collect();
    let bundle_size = files.iter().map(|(.., bytes)| bytes.len()).sum();
    if let Some(message) = validate_bundle_files(&files, bundle_size) {
        return Err(ApiError::bad_request(message));
    }
    Ok(Upload {
        manifest,
        changelog,
        files,
        bundle_size,
    })
}

/// The owner workspace's tenant row follows its master grant (other tenants
/// sync lazily).
async fn mirror_owner_install_scopes(
    master: &PgPool,
    tenant: &PgPool,
    app_id: &str,
    workspace_id: &str,
    needing: &[crate::publish::InstallNeedingConsent],
) -> Result<(), DbErr> {
    let Some(owner) = needing.iter().find(|i| i.workspace_id == workspace_id) else {
        return Ok(());
    };
    let granted: Option<Option<Value>> = user_app_installs::Entity::find()
        .select_only()
        .column(user_app_installs::Column::GrantedScopes)
        .filter(user_app_installs::Column::Id.eq(&owner.install_id))
        .into_tuple()
        .one(&orm(master))
        .await?;
    let granted = granted.flatten().unwrap_or_else(|| json!([]));
    mirror_granted_scopes(tenant, app_id, granted, now_tz()).await?;
    Ok(())
}

/// The tenant's mirror of an install takes the master grant.
async fn mirror_granted_scopes(
    tenant: &PgPool,
    app_id: &str,
    granted: Value,
    now: OffsetDateTime,
) -> Result<u64, DbErr> {
    let done = workspace_installed_apps::Entity::update_many()
        .col_expr(
            workspace_installed_apps::Column::GrantedScopes,
            Expr::value(granted),
        )
        .col_expr(
            workspace_installed_apps::Column::UpdatedAt,
            Expr::value(now),
        )
        .filter(workspace_installed_apps::Column::UserAppId.eq(app_id))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .exec(&orm(tenant))
        .await?;
    Ok(done.rows_affected)
}

#[allow(clippy::too_many_lines)] // the route's steps, in the TypeScript order
async fn upload_version(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to upload version";
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let Some(storage) = caller.overrides.storage(&state) else {
                return Err(ApiError::internal().with_message("Storage is not configured").into());
            };
            let app_code = text(&app, "code").to_owned();
            let upload = parse_upload(request, &app_code).await?;
            let version = text(&upload.manifest, "version").to_owned();
            let dupe: Option<String> = user_app_versions::Entity::find()
                .select_only()
                .column(user_app_versions::Column::Id)
                .filter(user_app_versions::Column::AppId.eq(&id))
                .filter(user_app_versions::Column::Version.eq(&version))
                .into_tuple()
                .one(&orm(&master))
                .await
                .or_internal(FAILED)?;
            if dupe.is_some() {
                return Err(ApiError::conflict(format!("Version {version} already exists")).into());
            }

            let version_id = generate_id("uav");
            let app_id = text(&app, "id").to_owned();
            let bundle_key = format!("user-apps/{app_id}/{version_id}");
            let file_count = upload.files.len();
            for (name, content_type, bytes) in upload.files {
                let content_type = content_type_for(&name).map_or_else(
                    || {
                        content_type
                            .filter(|t| !t.is_empty())
                            .unwrap_or_else(|| "application/octet-stream".to_owned())
                    },
                    str::to_owned,
                );
                storage
                    .put_boxed(&format!("{bundle_key}/{name}"), bytes, &PutOptions::content_type(content_type))
                    .await
                    .or_internal(FAILED)?;
            }
            let entrypoint = upload.manifest["entrypoint"]
                .as_str()
                .filter(|e| !e.is_empty())
                .unwrap_or("index.html")
                .to_owned();
            let created = user_app_versions::Entity::insert(user_app_versions::ActiveModel {
                id: Set(version_id.clone()),
                app_id: Set(app_id.clone()),
                version: Set(version.clone()),
                manifest: Set(Some(upload.manifest.clone())),
                requested_scopes: Set(Some(
                    upload.manifest.get("scopes").filter(|s| !s.is_null()).cloned().unwrap_or_else(|| json!([])),
                )),
                bundle_key: Set(bundle_key),
                entrypoint: Set(entrypoint),
                bundle_size: Set(i32::try_from(upload.bundle_size).unwrap_or(i32::MAX)),
                file_count: Set(i32::try_from(file_count).unwrap_or(i32::MAX)),
                status: Set("draft".to_owned()),
                changelog: Set(upload.changelog.clone()),
                created_by: Set(caller.user_id.clone()),
                ..Default::default()
            })
            .exec_with_returning(&orm(&master))
            .await
            .or_internal(FAILED)?;
            let created = row(created);

            // A community app that has been reviewed goes back to review;
            // anything else is published at once.
            if new_version_waits_for_review(&app) {
                user_apps::Entity::update_many()
                    .col_expr(user_apps::Column::ReviewStatus, Expr::value("submitted"))
                    .col_expr(user_apps::Column::UpdatedAt, Expr::value(now_tz()))
                    .filter(user_apps::Column::Id.eq(&app_id))
                    .exec(&orm(&master))
                    .await
                    .or_internal(FAILED)?;
                caller.publish(
                    &state,
                    USER_APP_UPDATED,
                    &app_id,
                    &json!({ "id": app_id, "code": app_code, "versionId": version_id, "reviewStatus": "submitted" }),
                );
            } else {
                let needing = publish_app_version(&master, &app_id, &version_id, Some(&upload.manifest))
                    .await
                    .or_internal(FAILED)?;
                mirror_owner_install_scopes(&master, &caller.db, &app_id, &caller.workspace_id, &needing)
                    .await
                    .or_internal(FAILED)?;
                caller.publish(
                    &state,
                    USER_APP_PUBLISHED,
                    &app_id,
                    &json!({ "id": app_id, "code": app_code, "versionId": version_id, "version": version }),
                );
            }
            drop_asset_cache(&caller, &state, &app_code).await;
            Ok(Created(created).into_response())
        }
        .await,
    )
}

// ── review ───────────────────────────────────────────────────────────────────

async fn submit(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to submit app for review";
            let notes = validate(&headers, &body, schemas::submit)?;
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let db = orm(&master);
            let version: Option<String> = user_app_versions::Entity::find()
                .select_only()
                .column(user_app_versions::Column::Id)
                .filter(user_app_versions::Column::AppId.eq(&id))
                .into_tuple()
                .one(&db)
                .await
                .or_internal(FAILED)?;
            if version.is_none() {
                return Err(
                    ApiError::bad_request("Upload a version before submitting for review").into(),
                );
            }
            let official = text(&app, "publisherType") == "weldsuite";
            let now = now_tz();
            // An official app is approved on the spot; a community app waits.
            let mut update = user_apps::Entity::update_many()
                .col_expr(user_apps::Column::Visibility, Expr::value("public"))
                .col_expr(
                    user_apps::Column::ReviewStatus,
                    Expr::value(if official { "approved" } else { "submitted" }),
                )
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now));
            if official {
                update = update
                    .col_expr(user_apps::Column::ReviewedBy, Expr::value(&caller.user_id))
                    .col_expr(user_apps::Column::ReviewedAt, Expr::value(now));
            }
            // Official: `coalesce(notes, review_notes)`; community: only a
            // non-empty note replaces the old one.
            if let Some(notes) = notes.as_deref().filter(|n| official || !n.is_empty()) {
                update = update.col_expr(user_apps::Column::ReviewNotes, Expr::value(notes));
            }
            let updated = update
                .filter(user_apps::Column::Id.eq(&id))
                .exec_with_returning(&db)
                .await
                .or_internal(FAILED)?;
            let updated = row(returned(updated, FAILED)?);
            // An official app goes public (and so plain-URL) right here.
            drop_asset_cache(&caller, &state, text(&app, "code")).await;
            caller.publish(&state, USER_APP_UPDATED, &id, &updated);
            if official {
                state.events.tracker().spawn(sweep_adopt_system_installs(
                    master.clone(),
                    Arc::clone(&state.workspaces),
                    updated.clone(),
                    caller.user_id.clone(),
                ));
            }
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

async fn review(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to review app";
            let (decision, notes) = validate(&headers, &body, schemas::review)?;
            let master = caller.master(&state);
            let db = orm(&master);
            let admin: Option<String> = admin_users::Entity::find()
                .select_only()
                .column(admin_users::Column::Id)
                .filter(admin_users::Column::UserId.eq(&caller.user_id))
                .filter(admin_users::Column::IsActive.eq(true))
                .into_tuple()
                .one(&db)
                .await
                .or_internal(FAILED)?;
            if admin.is_none() {
                return Err(ApiError::forbidden()
                    .with_message("Platform staff only")
                    .into());
            }
            let app = live_app(&master, &id).await.or_internal(FAILED)?;
            let Some(app) = app else {
                return Err(app_not_found(&id));
            };
            let approved = decision == "approved";
            let now = now_tz();
            user_apps::Entity::update_many()
                .col_expr(
                    user_apps::Column::ReviewStatus,
                    Expr::value(if approved { "approved" } else { "rejected" }),
                )
                .col_expr(user_apps::Column::ReviewNotes, Expr::value(notes))
                .col_expr(user_apps::Column::ReviewedBy, Expr::value(&caller.user_id))
                .col_expr(user_apps::Column::ReviewedAt, Expr::value(now))
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(now))
                .filter(user_apps::Column::Id.eq(&id))
                .exec(&db)
                .await
                .or_internal(FAILED)?;
            if approved {
                let candidate = user_app_versions::Entity::find()
                    .filter(user_app_versions::Column::AppId.eq(&id))
                    .filter(user_app_versions::Column::Status.is_in(["draft", "submitted"]))
                    .order_by_desc(user_app_versions::Column::CreatedAt)
                    .order_by_desc(user_app_versions::Column::Id)
                    .one(&db)
                    .await
                    .or_internal(FAILED)?;
                if let Some(candidate) = candidate {
                    publish_app_version(&master, &id, &candidate.id, candidate.manifest.as_ref())
                        .await
                        .or_internal(FAILED)?;
                }
            }
            // Approved: the bundle may now be public; rejected: it needs a
            // signed link again.
            drop_asset_cache(&caller, &state, text(&app, "code")).await;
            let updated = user_apps::Entity::find_by_id(id.as_str())
                .one(&db)
                .await
                .or_internal(FAILED)?;
            let updated = updated.map_or(Value::Null, row);
            caller.publish(&state, USER_APP_UPDATED, &id, &updated);
            if approved && text(&updated, "publisherType") == "weldsuite" {
                state.events.tracker().spawn(sweep_adopt_system_installs(
                    master.clone(),
                    Arc::clone(&state.workspaces),
                    updated.clone(),
                    caller.user_id.clone(),
                ));
            }
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

// ── installs ─────────────────────────────────────────────────────────────────

fn lifecycle_payload(
    event: &str,
    app_id: &str,
    app_code: &str,
    workspace_id: &str,
    occurred_at: &str,
) -> Value {
    json!({
        "event": event,
        "appId": app_id,
        "appCode": app_code,
        "workspaceId": workspace_id,
        "occurredAt": occurred_at,
    })
}

#[allow(clippy::too_many_lines)] // the route's steps, in the TypeScript order
async fn install(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to install app";
            let approval = validate(&headers, &body, schemas::install)?;
            let granted = approval.scopes;
            let master = caller.master(&state);
            let app = live_app(&master, &id).await.or_internal(FAILED)?;
            let Some(app) = app.filter(|app| is_installable_here(app, &caller.workspace_id)) else {
                return Err(app_not_found(&id));
            };
            let requested = string_list(app.get("requestedScopes"));
            if !is_scope_superset(&granted, &requested) {
                return Err(ApiError::conflict(
                    "grantedScopes must cover all scopes requested by the app",
                )
                .into());
            }
            may_hand_out(&caller, &granted)?;
            let declared = custom_fields::declared(&app);
            if !declared
                .iter()
                .all(|field| approval.custom_fields.contains(&field.key()))
            {
                return Err(ApiError::conflict(
                    "approvedCustomFields must cover all custom fields the app declares",
                )
                .into());
            }
            let new_fields = custom_fields::TakenSlugs::of(&caller.db, &declared)
                .await
                .or_internal(FAILED)?
                .missing(declared);
            if !new_fields.is_empty() && !caller.can(custom_fields::FIELDS_PERMISSION) {
                return Err(fields_forbidden().into());
            }
            let existing = user_app_installs::Entity::find()
                .filter(user_app_installs::Column::AppId.eq(&id))
                .filter(user_app_installs::Column::WorkspaceId.eq(&caller.workspace_id))
                .one(&orm(&master))
                .await
                .or_internal(FAILED)?;

            // A foreign subscription app needs an active or trialing subscription.
            if text(&app, "pricingType") == "subscription"
                && text(&app, "ownerWorkspaceId") != caller.workspace_id
            {
                let subscription = existing
                    .as_ref()
                    .and_then(|i| i.subscription_status.as_deref())
                    .unwrap_or_default();
                if !matches!(subscription, "active" | "trialing") {
                    return Err(ApiError::payment_required(
                        "SUBSCRIPTION_REQUIRED",
                        "This app requires an active subscription",
                    )
                    .with_details(json!({
                        "appId": id,
                        "priceMonthly": app["priceMonthly"],
                        "currency": app["currency"],
                    }))
                    .into());
                }
            }

            // The fields first: a retry after a later failure finds them.
            let created_fields = custom_fields::create(&state, &caller, &id, &new_fields)
                .await
                .or_internal(FAILED)?;
            let at = now_tz();
            let now = iso_timestamp(at);
            let install =
                grant_install(&master, existing.as_ref(), &id, &caller, &granted, at).await?;
            let install_id = install.id.clone();
            let install = row(install);
            let minted = mint_app_token(
                &master,
                &install_id,
                &id,
                &caller.workspace_id,
                "install",
                &granted,
                None,
            )
            .await
            .or_internal(FAILED)?;

            let code = text(&app, "code").to_owned();
            mirror_install(&caller, &code, &id, &granted, at)
                .await
                .or_internal(FAILED)?;
            // Fresh installs and revived (previously revoked) ones count.
            let counts = existing.as_ref().is_none_or(|e| e.status == "revoked");
            if counts {
                user_apps::Entity::update_many()
                    .col_expr(
                        user_apps::Column::InstallCount,
                        sea_orm::ExprTrait::add(Expr::col(user_apps::Column::InstallCount), 1),
                    )
                    .col_expr(user_apps::Column::UpdatedAt, Expr::value(at))
                    .filter(user_apps::Column::Id.eq(&id))
                    .exec(&orm(&master))
                    .await
                    .or_internal(FAILED)?;
            }
            drop_bundle_access(&caller, &state, &id).await;
            caller.publish(
                &state,
                USER_APP_INSTALLED,
                &id,
                &json!({
                    "id": id,
                    "code": code,
                    "name": app["name"],
                    "installId": install_id,
                    "grantedScopes": granted,
                    "createdCustomFields": created_fields,
                }),
            );
            state.events.tracker().spawn(dispatch_lifecycle_webhook(
                caller.overrides.http(&state),
                app["webhookUrl"].as_str().map(str::to_owned),
                lifecycle_payload("app.installed", &id, &code, &caller.workspace_id, &now),
            ));
            Ok(Created(json!({ "install": install, "token": minted.token })).into_response())
        }
        .await,
    )
}

/// An install's token keeps its scopes whoever calls, so the member granting
/// them must hold what each one allows.
fn may_hand_out(caller: &Caller, scopes: &[String]) -> AppsResult<()> {
    let Some(permissions) = &caller.permissions else {
        return Err(ApiError::unauthorized().into());
    };
    match missing_scope_permission(permissions.resolved(), scopes) {
        None => Ok(()),
        Some(missing) => Err(ApiError::forbidden()
            .with_message(format!("Missing required permission for: {missing}"))
            .into()),
    }
}

/// The master grant: the workspace's install row revived (or created) as
/// active with `granted`, its pending scopes cleared.
async fn grant_install(
    master: &PgPool,
    existing: Option<&user_app_installs::Model>,
    app_id: &str,
    caller: &Caller,
    granted: &[String],
    now: OffsetDateTime,
) -> AppsResult<user_app_installs::Model> {
    const FAILED: &str = "Failed to install app";
    let db = orm(master);
    let Some(existing) = existing else {
        return user_app_installs::Entity::insert(user_app_installs::ActiveModel {
            id: Set(generate_id("uai")),
            app_id: Set(app_id.to_owned()),
            workspace_id: Set(caller.workspace_id.clone()),
            status: Set("active".to_owned()),
            granted_scopes: Set(Some(json!(granted))),
            installed_by: Set(caller.user_id.clone()),
            installed_at: Set(now),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_with_returning(&db)
        .await
        .or_internal(FAILED);
    };
    let updated = user_app_installs::Entity::update_many()
        .col_expr(user_app_installs::Column::Status, Expr::value("active"))
        .col_expr(
            user_app_installs::Column::GrantedScopes,
            Expr::value(json!(granted)),
        )
        .col_expr(
            user_app_installs::Column::PendingScopes,
            Expr::value(None::<Value>),
        )
        .col_expr(
            user_app_installs::Column::InstalledBy,
            Expr::value(&caller.user_id),
        )
        .col_expr(user_app_installs::Column::InstalledAt, Expr::value(now))
        .col_expr(
            user_app_installs::Column::RevokedAt,
            Expr::value(None::<OffsetDateTime>),
        )
        .col_expr(user_app_installs::Column::UpdatedAt, Expr::value(now))
        .filter(user_app_installs::Column::Id.eq(&existing.id))
        .exec_with_returning(&db)
        .await
        .or_internal(FAILED)?;
    returned(updated, FAILED)
}

/// The tenant's `workspace_installed_apps` row for `code`, revived (or
/// created) as the installed user app.
async fn mirror_install(
    caller: &Caller,
    code: &str,
    app_id: &str,
    granted: &[String],
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let tenant = orm(&caller.db);
    let tenant_row: Option<String> = workspace_installed_apps::Entity::find()
        .select_only()
        .column(workspace_installed_apps::Column::Id)
        .filter(workspace_installed_apps::Column::AppCode.eq(code))
        .into_tuple()
        .one(&tenant)
        .await?;
    if let Some(row_id) = tenant_row {
        workspace_installed_apps::Entity::update_many()
            .col_expr(
                workspace_installed_apps::Column::AppType,
                Expr::value("user"),
            )
            .col_expr(
                workspace_installed_apps::Column::UserAppId,
                Expr::value(app_id),
            )
            .col_expr(
                workspace_installed_apps::Column::GrantedScopes,
                Expr::value(json!(granted)),
            )
            .col_expr(
                workspace_installed_apps::Column::IsActive,
                Expr::value(true),
            )
            .col_expr(
                workspace_installed_apps::Column::InstalledBy,
                Expr::value(&caller.user_id),
            )
            .col_expr(
                workspace_installed_apps::Column::InstalledAt,
                Expr::value(now),
            )
            .col_expr(
                workspace_installed_apps::Column::DeletedAt,
                Expr::value(None::<OffsetDateTime>),
            )
            .col_expr(
                workspace_installed_apps::Column::UpdatedAt,
                Expr::value(now),
            )
            .filter(workspace_installed_apps::Column::Id.eq(row_id))
            .exec(&tenant)
            .await?;
    } else {
        workspace_installed_apps::Entity::insert(workspace_installed_apps::ActiveModel {
            id: Set(generate_id("wsapp")),
            app_code: Set(code.to_owned()),
            app_type: Set("user".to_owned()),
            user_app_id: Set(Some(app_id.to_owned())),
            granted_scopes: Set(Some(json!(granted))),
            is_active: Set(true),
            installed_by: Set(Some(caller.user_id.clone())),
            installed_at: Set(Some(now)),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(&tenant)
        .await?;
    }
    Ok(())
}

async fn uninstall(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to uninstall app";
            let master = orm(&caller.master(&state));
            let install: Option<String> = user_app_installs::Entity::find()
                .select_only()
                .column(user_app_installs::Column::Id)
                .filter(user_app_installs::Column::AppId.eq(&id))
                .filter(user_app_installs::Column::WorkspaceId.eq(&caller.workspace_id))
                .filter(user_app_installs::Column::Status.eq("active"))
                .into_tuple()
                .one(&master)
                .await
                .or_internal(FAILED)?;
            let Some(install_id) = install else {
                return Err(ApiError::not_found("App install", Some(&id)).into());
            };
            let app: Option<(String, Option<String>)> = user_apps::Entity::find()
                .select_only()
                .columns([user_apps::Column::Code, user_apps::Column::WebhookUrl])
                .filter(user_apps::Column::Id.eq(&id))
                .into_tuple()
                .one(&master)
                .await
                .or_internal(FAILED)?;
            let at = now_tz();
            let now = iso_timestamp(at);
            user_app_installs::Entity::update_many()
                .col_expr(user_app_installs::Column::Status, Expr::value("revoked"))
                .col_expr(user_app_installs::Column::RevokedAt, Expr::value(at))
                .col_expr(user_app_installs::Column::UpdatedAt, Expr::value(at))
                .filter(user_app_installs::Column::Id.eq(&install_id))
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            user_app_tokens::Entity::update_many()
                .col_expr(user_app_tokens::Column::RevokedAt, Expr::value(at))
                .filter(user_app_tokens::Column::InstallId.eq(&install_id))
                .filter(user_app_tokens::Column::RevokedAt.is_null())
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            soft_delete_tenant_install(&caller.db, &id, at)
                .await
                .or_internal(FAILED)?;
            user_apps::Entity::update_many()
                .col_expr(
                    user_apps::Column::InstallCount,
                    Func::greatest([
                        sea_orm::ExprTrait::sub(Expr::col(user_apps::Column::InstallCount), 1),
                        Expr::value(0),
                    ])
                    .into(),
                )
                .col_expr(user_apps::Column::UpdatedAt, Expr::value(at))
                .filter(user_apps::Column::Id.eq(&id))
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            drop_bundle_access(&caller, &state, &id).await;
            caller.publish(
                &state,
                USER_APP_UNINSTALLED,
                &id,
                &json!({ "id": id, "installId": install_id }),
            );
            let (code, webhook) = app.unwrap_or_default();
            state.events.tracker().spawn(dispatch_lifecycle_webhook(
                caller.overrides.http(&state),
                webhook,
                lifecycle_payload("app.uninstalled", &id, &code, &caller.workspace_id, &now),
            ));
            Ok(NoContent.into_response())
        }
        .await,
    )
}

async fn consent(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to record consent";
            let approval = validate(&headers, &body, schemas::consent)?;
            let approved = approval.scopes;
            let master = orm(&caller.master(&state));
            let install = user_app_installs::Entity::find()
                .filter(user_app_installs::Column::AppId.eq(&id))
                .filter(user_app_installs::Column::WorkspaceId.eq(&caller.workspace_id))
                .filter(user_app_installs::Column::Status.eq("active"))
                .one(&master)
                .await
                .or_internal(FAILED)?;
            let Some(install) = install else {
                return Err(ApiError::not_found("App install", Some(&id)).into());
            };
            let pending = string_list(install.pending_scopes.as_ref());
            if !approved.iter().all(|s| pending.contains(s)) {
                return Err(ApiError::bad_request(
                    "approvedScopes must be a subset of the pending scopes",
                )
                .into());
            }
            may_hand_out(&caller, &approved)?;
            let new_fields =
                approved_new_fields(&caller, &state, &id, &approval.custom_fields).await?;
            let created_fields = custom_fields::create(&state, &caller, &id, &new_fields)
                .await
                .or_internal(FAILED)?;
            let granted = union_scopes(&string_list(install.granted_scopes.as_ref()), &approved);
            let remainder = diff_scopes(&pending, &approved);
            let install_id = install.id;
            let now = now_tz();
            let updated = user_app_installs::Entity::update_many()
                .col_expr(
                    user_app_installs::Column::GrantedScopes,
                    Expr::value(json!(granted)),
                )
                .col_expr(
                    user_app_installs::Column::PendingScopes,
                    Expr::value((!remainder.is_empty()).then(|| json!(remainder))),
                )
                .col_expr(user_app_installs::Column::UpdatedAt, Expr::value(now))
                .filter(user_app_installs::Column::Id.eq(&install_id))
                .exec_with_returning(&master)
                .await
                .or_internal(FAILED)?;
            let updated = row(returned(updated, FAILED)?);
            user_app_tokens::Entity::update_many()
                .col_expr(user_app_tokens::Column::Scopes, Expr::value(json!(granted)))
                .filter(user_app_tokens::Column::InstallId.eq(&install_id))
                .filter(user_app_tokens::Column::RevokedAt.is_null())
                .exec(&master)
                .await
                .or_internal(FAILED)?;
            mirror_granted_scopes(&caller.db, &id, json!(granted), now)
                .await
                .or_internal(FAILED)?;
            caller.publish(
                &state,
                USER_APP_UPDATED,
                &id,
                &json!({
                    "id": id,
                    "installId": install_id,
                    "grantedScopes": granted,
                    "pendingScopes": updated["pendingScopes"],
                    "createdCustomFields": created_fields,
                }),
            );
            Ok(Data(updated).into_response())
        }
        .await,
    )
}

fn fields_forbidden() -> ApiError {
    ApiError::new(
        http::StatusCode::FORBIDDEN,
        "FORBIDDEN",
        "Adding this app's custom fields needs the settings:manage permission",
    )
}

/// The approved fields (`<entityType>.<slug>`) of the app's live version
/// that the workspace doesn't have yet. A key the app doesn't declare is a 400.
async fn approved_new_fields(
    caller: &Caller,
    state: &CoreAppsState,
    app_id: &str,
    approved: &[String],
) -> AppsResult<Vec<weldsuite_apps_domain::schemas::AppCustomField>> {
    const FAILED: &str = "Failed to record consent";
    if approved.is_empty() {
        return Ok(Vec::new());
    }
    let app = live_app(&caller.master(state), app_id)
        .await
        .or_internal(FAILED)?
        .ok_or_else(|| app_not_found(app_id))?;
    let declared = custom_fields::declared(&app);
    if !approved
        .iter()
        .all(|key| declared.iter().any(|field| field.key() == *key))
    {
        return Err(ApiError::bad_request(
            "approvedCustomFields must be custom fields the app declares",
        )
        .into());
    }
    let chosen = declared
        .into_iter()
        .filter(|field| approved.contains(&field.key()))
        .collect::<Vec<_>>();
    let new_fields = custom_fields::TakenSlugs::of(&caller.db, &chosen)
        .await
        .or_internal(FAILED)?
        .missing(chosen);
    if !new_fields.is_empty() && !caller.can(custom_fields::FIELDS_PERMISSION) {
        return Err(fields_forbidden().into());
    }
    Ok(new_fields)
}

// ── OAuth client ─────────────────────────────────────────────────────────────

async fn create_oauth_client(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to create OAuth client";
            let master = caller.master(&state);
            let app = owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let app_id = text(&app, "id").to_owned();
            let secret = format!("wacs_{}", random_hex(20));
            let secret_hash = sha256_hex(&secret);
            let now = now_tz();
            let master = orm(&master);
            let existing: Option<(String, String)> = user_app_oauth_clients::Entity::find()
                .select_only()
                .columns([
                    user_app_oauth_clients::Column::Id,
                    user_app_oauth_clients::Column::ClientId,
                ])
                .filter(user_app_oauth_clients::Column::AppId.eq(&id))
                .into_tuple()
                .one(&master)
                .await
                .or_internal(FAILED)?;
            if let Some((client_row, client_id)) = existing {
                // Rotate: keep the client id, replace the secret.
                user_app_oauth_clients::Entity::update_many()
                    .col_expr(
                        user_app_oauth_clients::Column::ClientSecretHash,
                        Expr::value(&secret_hash),
                    )
                    .col_expr(user_app_oauth_clients::Column::UpdatedAt, Expr::value(now))
                    .filter(user_app_oauth_clients::Column::Id.eq(&client_row))
                    .exec(&master)
                    .await
                    .or_internal(FAILED)?;
                caller.publish(
                    &state,
                    USER_APP_UPDATED,
                    &app_id,
                    &json!({ "event": "oauth_client_rotated", "clientId": client_id }),
                );
                return Ok(
                    Data(json!({ "clientId": client_id, "clientSecret": secret })).into_response(),
                );
            }
            let client_id = format!("wac_{}", random_hex(12));
            user_app_oauth_clients::Entity::insert(user_app_oauth_clients::ActiveModel {
                id: Set(generate_id("uaoc")),
                app_id: Set(id.clone()),
                client_id: Set(client_id.clone()),
                client_secret_hash: Set(secret_hash),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            })
            .exec_without_returning(&master)
            .await
            .or_internal(FAILED)?;
            caller.publish(
                &state,
                USER_APP_UPDATED,
                &app_id,
                &json!({ "event": "oauth_client_created", "clientId": client_id }),
            );
            Ok(Created(json!({ "clientId": client_id, "clientSecret": secret })).into_response())
        }
        .await,
    )
}

/// An app's OAuth client as the route shows it: the id and when it was made.
#[derive(sea_orm::FromQueryResult, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OAuthClientView {
    client_id: String,
    #[serde(with = "weldsuite_schema::js::timestamptz")]
    created_at: OffsetDateTime,
}

async fn oauth_client(
    State(state): State<CoreAppsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            const FAILED: &str = "Failed to fetch OAuth client";
            let master = caller.master(&state);
            owned_app(&master, &id, &caller.workspace_id)
                .await
                .or_internal(FAILED)?
                .ok_or_else(|| app_not_found(&id))?;
            let client = user_app_oauth_clients::Entity::find()
                .select_only()
                .columns([
                    user_app_oauth_clients::Column::ClientId,
                    user_app_oauth_clients::Column::CreatedAt,
                ])
                .filter(user_app_oauth_clients::Column::AppId.eq(&id))
                .into_model::<OAuthClientView>()
                .one(&orm(&master))
                .await
                .or_internal(FAILED)?;
            let Some(client) = client.map(row) else {
                return Err(ApiError::not_found("OAuth client", Some(&id)).into());
            };
            Ok(Data(client).into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_int_like_javascript() {
        assert_eq!(js_parse_int("10"), Some(10));
        assert_eq!(js_parse_int(" 7abc"), Some(7));
        assert_eq!(js_parse_int("-5"), Some(-5));
        assert_eq!(js_parse_int("1.9"), Some(1));
        assert_eq!(js_parse_int("nope"), None);
        assert_eq!(js_parse_int(""), None);
    }
}
