//! WeldKnow's objects: `/v1/knowledge-spaces` and `/v1/knowledge-pages`
//! (`routes/v1/knowledge-*/index.ts`), on the teamspace rules know-api
//! shares (`weldsuite_know_domain::access`). A workspace key (no user)
//! reaches open teamspaces only; a user token follows that person's
//! memberships. A space or page the caller cannot see is a 404.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, Query, RawQuery, State};
use axum::response::IntoResponse;
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{
    KNOWLEDGE_PAGE_CREATED, KNOWLEDGE_PAGE_DELETED, KNOWLEDGE_PAGE_MOVED, KNOWLEDGE_PAGE_UPDATED,
    KNOWLEDGE_SPACE_CREATED, KNOWLEDGE_SPACE_DELETED, KNOWLEDGE_SPACE_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_kit::id::generate_id;
use weldsuite_know_domain::KnowError;
use weldsuite_know_domain::access::{self, SpaceAccess};
use weldsuite_know_domain::content::search_text;
use weldsuite_know_domain::markdown::{self, EditError};
use weldsuite_know_domain::{live, retrieval, versions};
use weldsuite_schema::tenant::{knowledge_pages, knowledge_spaces};

use crate::ExternalApiState;
use crate::crud::{Answer, Caller, Fail, created, field, list_query, no_content, now, ok};
use crate::list::{list_page_mapped, one_of, search_any, when};
use crate::schemas::{
    CREATE_KNOWLEDGE_PAGE, LIST_KNOWLEDGE_PAGES, MOVE_KNOWLEDGE_PAGE, UPDATE_KNOWLEDGE_PAGE,
};
use crate::schemas_gen::{CREATE_KNOWLEDGE_SPACE, UPDATE_KNOWLEDGE_SPACE};
use crate::session::{bad_request, conflict, forbidden, internal, not_found};
use crate::simple::scoped;
use crate::tables_gen::{KNOWLEDGE_PAGES, KNOWLEDGE_SPACES};
use crate::zod;

type S = State<ExternalApiState>;

/// Know's routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/knowledge-spaces",
            scoped(get(list_spaces), "knowledge:read")
                .merge(scoped(post(create_space), "knowledge:write")),
        )
        .route(
            "/knowledge-spaces/{id}",
            scoped(get(get_space), "knowledge:read").merge(scoped(
                patch(update_space).delete(delete_space),
                "knowledge:write",
            )),
        )
        .route(
            "/knowledge-pages",
            scoped(get(list_pages), "knowledge:read")
                .merge(scoped(post(create_page), "knowledge:write")),
        )
        .route(
            "/knowledge-pages/tree",
            scoped(get(page_tree), "knowledge:read"),
        )
        .route(
            "/knowledge-pages/find",
            scoped(get(find_pages), "knowledge:read"),
        )
        .route(
            "/knowledge-pages/{id}/markdown",
            scoped(get(get_page_markdown), "knowledge:read"),
        )
        .route(
            "/knowledge-pages/{id}",
            scoped(get(get_page), "knowledge:read").merge(scoped(
                patch(update_page).delete(delete_page),
                "knowledge:write",
            )),
        )
        .route(
            "/knowledge-pages/{id}/move",
            scoped(post(move_page), "knowledge:write"),
        )
}

const DEFAULT_ONLY_IN_APP: &str = "Default teamspaces are set in WeldKnow by a workspace admin.";
const NOT_OWNER: &str = "This needs the owner role in the teamspace.";
const NOT_EDITOR: &str = "This needs the editor role in the teamspace.";

/// A rule's failure the route does not catch: the worker's 500.
fn thrown(error: KnowError) -> Fail {
    if let KnowError::Database(error) = error {
        tracing::error!(%error, "external-api: a knowledge query failed");
    }
    internal().into()
}

fn user(caller: &Caller) -> Option<&str> {
    caller.session.user_id.as_deref()
}

/// `spaceAccess(db, spaceId, userId)`: the caller's access, or `None` when
/// the space is invisible to them.
async fn space_access(
    db: &PgPool,
    space_id: &str,
    user_id: Option<&str>,
) -> Result<Option<SpaceAccess>, Fail> {
    match access::require_space(db, user_id, space_id, false).await {
        Ok(access) => Ok(Some(access)),
        Err(KnowError::NotFound { .. }) => Ok(None),
        Err(error) => Err(thrown(error)),
    }
}

/// `list(c, rows, cursorPagination(rows.length, false, null))`.
#[allow(clippy::unnecessary_wraps, clippy::needless_pass_by_value)] // a handler's answer
fn whole(rows: Vec<Value>) -> Answer {
    let total = rows.len();
    Ok(axum::Json(json!({
        "data": rows,
        "pagination": { "totalCount": total, "hasMore": false, "cursor": null },
    }))
    .into_response())
}

// ── spaces ───────────────────────────────────────────────────────────────────

async fn list_spaces(caller: Caller) -> Answer {
    let visible = access::list_spaces(&caller.db, user(&caller), false)
        .await
        .map_err(thrown)?;
    whole(visible)
}

async fn get_space(caller: Caller, Path(id): Path<String>) -> Answer {
    match space_access(&caller.db, &id, user(&caller)).await? {
        Some(access) => ok(access.space),
        None => Err(not_found("Knowledge space", &id).into()),
    }
}

/// `!userId && body.visibility && body.visibility !== 'open'`.
fn key_closes_off(caller: &Caller, body: &Map<String, Value>) -> bool {
    user(caller).is_none()
        && body
            .get("visibility")
            .and_then(Value::as_str)
            .is_some_and(|v| !v.is_empty() && v != "open")
}

async fn create_space(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_KNOWLEDGE_SPACE, &headers, &body)?;
    let body = &parsed.body;
    if body.get("isDefault") == Some(&Value::Bool(true)) {
        return Err(forbidden(DEFAULT_ONLY_IN_APP).into());
    }
    if key_closes_off(&caller, body) {
        return Err(bad_request("An API key can only create open teamspaces.").into());
    }
    let id = generate_id("kspc");
    let at = time::OffsetDateTime::now_utc();
    let stamp = weldsuite_events::iso_timestamp(at);
    let sort_order = if let Some(order) = body.get("sortOrder") {
        order.clone()
    } else {
        // `coalesce(max(sort_order), -1)` of the live spaces.
        let max: Option<Option<i32>> = knowledge_spaces::Entity::find()
            .select_only()
            .column_as(knowledge_spaces::Column::SortOrder.max(), "max")
            .filter(knowledge_spaces::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&caller.db))
            .await?;
        json!(max.flatten().map_or(-1, i64::from) + 1)
    };
    let opt = |key: &str| body.get(key).cloned().unwrap_or(Value::Null);
    let mut values = Map::new();
    values.insert("id".into(), json!(id));
    values.insert("name".into(), opt("name"));
    values.insert("description".into(), opt("description"));
    values.insert("icon".into(), opt("icon"));
    values.insert("color".into(), opt("color"));
    values.insert("kind".into(), json!("team"));
    values.insert(
        "visibility".into(),
        body.get("visibility").cloned().unwrap_or(json!("open")),
    );
    values.insert("sortOrder".into(), sort_order);
    values.insert("createdBy".into(), json!(user(&caller)));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    let row = KNOWLEDGE_SPACES
        .insert(&caller.db, &values, &["createdAt", "updatedAt"])
        .await?;
    // The creator is the teamspace's first owner.
    if let Some(user_id) = user(&caller) {
        access::add_space_member(
            &caller.db,
            &id,
            user_id,
            "owner",
            user_id,
            weldsuite_db::utc_timestamp(at),
        )
        .await
        .map_err(thrown)?;
    }
    caller.publish(
        &state.events,
        KNOWLEDGE_SPACE_CREATED,
        &id,
        json!({ "id": id, "name": field(&row, "name") }),
    );
    created(row)
}

async fn update_space(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_KNOWLEDGE_SPACE, &headers, &body)?;
    let body = &parsed.body;
    let Some(access) = space_access(&caller.db, &id, user(&caller)).await? else {
        return Err(not_found("Knowledge space", &id).into());
    };
    if !access.can_manage {
        return Err(forbidden(NOT_OWNER).into());
    }
    if let Some(is_default) = body.get("isDefault")
        && Some(is_default) != access.space.get("isDefault")
    {
        return Err(forbidden(DEFAULT_ONLY_IN_APP).into());
    }
    if key_closes_off(&caller, body) {
        return Err(bad_request(
            "An API key cannot close a teamspace off; an owner does that in WeldKnow.",
        )
        .into());
    }
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    for key in [
        "name",
        "description",
        "icon",
        "color",
        "visibility",
        "sortOrder",
    ] {
        if let Some(value) = body.get(key) {
            update.insert(key.into(), value.clone());
        }
    }
    let row = KNOWLEDGE_SPACES
        .patch(&caller.db, &id, &update, false, &["updatedAt"])
        .await?
        .ok_or_else(|| not_found("Knowledge space", &id))?;
    caller.publish(
        &state.events,
        KNOWLEDGE_SPACE_UPDATED,
        &id,
        json!({ "id": id, "name": field(&row, "name") }),
    );
    ok(row)
}

async fn delete_space(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let Some(access) = space_access(&caller.db, &id, user(&caller)).await? else {
        return Err(not_found("Knowledge space", &id).into());
    };
    if !access.can_manage {
        return Err(forbidden(NOT_OWNER).into());
    }
    let at = utc_now();
    let db = orm(&caller.db);
    knowledge_spaces::Entity::update_many()
        .col_expr(knowledge_spaces::Column::DeletedAt, Expr::value(at))
        .col_expr(knowledge_spaces::Column::UpdatedAt, Expr::value(at))
        .filter(knowledge_spaces::Column::Id.eq(id.as_str()))
        .exec(&db)
        .await?;
    // Every live page in the space goes to the platform trash.
    knowledge_pages::Entity::update_many()
        .col_expr(knowledge_pages::Column::DeletedAt, Expr::value(at))
        .col_expr(knowledge_pages::Column::UpdatedAt, Expr::value(at))
        .filter(knowledge_pages::Column::SpaceId.eq(id.as_str()))
        .filter(knowledge_pages::Column::DeletedAt.is_null())
        .exec(&db)
        .await?;
    caller.publish(
        &state.events,
        KNOWLEDGE_SPACE_DELETED,
        &id,
        json!({ "id": id }),
    );
    no_content()
}

// ── content ──────────────────────────────────────────────────────────────────

/// How much of a page one answer holds: more, and a reader takes it a section
/// at a time.
const PAGE_CHARS: usize = 60_000;
/// The most pages [`find_pages`] answers with.
const FIND_MAX: usize = 25;

/// `resolveContent(body)`: `{ contentJson, contentText }` when given.
fn resolve_content(body: &Map<String, Value>) -> Option<(Value, String)> {
    if let Some(blocks) = body.get("contentJson") {
        return Some((blocks.clone(), search_text(blocks)));
    }
    if let Some(Value::String(text)) = body.get("content") {
        let blocks = Value::Array(markdown::parse(text));
        let text = search_text(&blocks);
        return Some((blocks, text));
    }
    None
}

/// The page's blocks with `edits` made one after the other, all or none.
fn edited(page: &Value, edits: &[Value]) -> Result<(Value, String), Fail> {
    let mut blocks = page["contentJson"].as_array().cloned().unwrap_or_default();
    for (index, edit) in edits.iter().enumerate() {
        let part = |key: &str| edit[key].as_str().unwrap_or_default();
        markdown::edit(&mut blocks, part("find"), part("replace")).map_err(|error| {
            let at = format!("edits[{index}]");
            conflict(match error {
                EditError::NotFound => format!(
                    "{at}: the page does not hold this text. Read the page again and copy the passage as it stands in contentMarkdown. Nothing was changed."
                ),
                EditError::Ambiguous(times) => format!(
                    "{at}: the page holds this text {times} times. Take in more of the text around it. Nothing was changed."
                ),
                EditError::Fixed(kind) => format!(
                    "{at}: this passage touches a {kind} block, which can only be changed in WeldKnow. Nothing was changed."
                ),
            })
        })?;
    }
    let blocks = Value::Array(blocks);
    let text = search_text(&blocks);
    Ok((blocks, text))
}

fn without_content(mut page: Value) -> Value {
    if let Some(page) = page.as_object_mut() {
        page.remove("contentJson");
        page.remove("contentText");
    }
    page
}

/// `text` up to `most` characters, cut at the end of a line.
fn cut_at_line(text: &str, most: usize) -> Option<&str> {
    let (at, _) = text.char_indices().nth(most)?;
    Some(&text[..text[..at].rfind('\n').unwrap_or(at)])
}

// ── pages ────────────────────────────────────────────────────────────────────

/// `loadAccessiblePage(db, id, userId)`: a live page in a space the caller
/// can read, with their access to it.
async fn load_page(
    db: &PgPool,
    id: &str,
    user_id: Option<&str>,
) -> Result<Option<(Value, SpaceAccess)>, Fail> {
    let Some(page) = KNOWLEDGE_PAGES.find_live(db, id).await? else {
        return Ok(None);
    };
    let space_id = page["spaceId"].as_str().unwrap_or_default().to_owned();
    match space_access(db, &space_id, user_id).await? {
        Some(access) if access.can_read => Ok(Some((page, access))),
        _ => Ok(None),
    }
}

/// `nextPosition(db, spaceId, parentId)`.
async fn next_position(db: &PgPool, space_id: &str, parent_id: Option<&str>) -> Result<i64, Fail> {
    use knowledge_pages::Column;
    // `parent_id is not distinct from $parent`.
    let under = match parent_id {
        Some(parent) => Column::ParentId.eq(parent),
        None => Column::ParentId.is_null(),
    };
    let max: Option<Option<i32>> = knowledge_pages::Entity::find()
        .select_only()
        .column_as(Column::Position.max(), "max")
        .filter(Column::SpaceId.eq(space_id))
        .filter(under)
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(max.flatten().map_or(-1, i64::from).max(-1) + 1)
}

/// `collectSubtreeIds(db, rootId)`: the page and its live descendants.
async fn subtree(db: &PgPool, root: &str) -> Result<Vec<String>, Fail> {
    let mut all = vec![root.to_owned()];
    let mut frontier = vec![root.to_owned()];
    while !frontier.is_empty() {
        frontier = knowledge_pages::Entity::find()
            .select_only()
            .column(knowledge_pages::Column::Id)
            .filter(knowledge_pages::Column::ParentId.is_in(frontier))
            .filter(knowledge_pages::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm(db))
            .await?;
        all.extend(frontier.iter().cloned());
    }
    Ok(all)
}

/// `wouldCreateCycle(db, pageId, newParentId)`.
async fn would_create_cycle(db: &PgPool, page_id: &str, parent_id: &str) -> Result<bool, Fail> {
    let mut current = Some(parent_id.to_owned());
    let mut seen = std::collections::HashSet::new();
    while let Some(id) = current {
        if id == page_id || !seen.insert(id.clone()) {
            return Ok(true);
        }
        current = knowledge_pages::Entity::find_by_id(id)
            .select_only()
            .column(knowledge_pages::Column::ParentId)
            .into_tuple::<Option<String>>()
            .one(&orm(db))
            .await?
            .flatten();
    }
    Ok(false)
}

/// The pages list: live pages in the caller's readable spaces (`spaceIds`),
/// then the filters.
fn pages_list(f: &Value) -> Condition {
    use knowledge_pages::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add(one_of(f, "spaceIds", Column::SpaceId))
        .add_option(when(f, "parentId", |v| Column::ParentId.eq(v)))
        .add_option(when(f, "search", |v| {
            search_any(&[Column::Title, Column::ContentText], &v)
        }))
}

/// The caller's readable spaces, narrowed to `spaceId` when given.
async fn readable_scope(caller: &Caller, space_id: Option<&str>) -> Result<Vec<String>, Fail> {
    let ids = access::readable_space_ids(&caller.db, user(caller))
        .await
        .map_err(thrown)?;
    Ok(match space_id {
        Some(space) => ids.into_iter().filter(|id| id == space).collect(),
        None => ids,
    })
}

async fn list_pages(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_KNOWLEDGE_PAGES, raw.as_deref())?;
    let scope = readable_scope(&caller, q.text("spaceId")).await?;
    if scope.is_empty() {
        return whole(Vec::new());
    }
    let filters = json!({
        "spaceIds": scope,
        "parentId": crate::crud::text(&q, "parentId"),
        "search": crate::crud::text(&q, "search"),
    });
    Ok(list_page_mapped(
        &caller.db,
        &KNOWLEDGE_PAGES.entity,
        pages_list(&filters),
        &list_query(&q),
        |row| KNOWLEDGE_PAGES.js(row),
    )
    .await?)
}

/// A page in the tree: no content.
#[derive(FromQueryResult, Serialize)]
#[serde(rename_all = "camelCase")]
struct TreePage {
    id: String,
    space_id: String,
    parent_id: Option<String>,
    position: i32,
    title: String,
    icon: Option<String>,
    #[serde(with = "weldsuite_schema::js::timestamp")]
    updated_at: PrimitiveDateTime,
}

async fn page_tree(caller: Caller, Query(query): Query<HashMap<String, String>>) -> Answer {
    let space_id = query.get("spaceId").filter(|s| !s.is_empty());
    let scope = readable_scope(&caller, space_id.map(String::as_str)).await?;
    if scope.is_empty() {
        return whole(Vec::new());
    }
    // Without the contents: reading those for a whole wiki takes the server's memory.
    let rows = knowledge_pages::Entity::find()
        .select_only()
        .columns([
            knowledge_pages::Column::Id,
            knowledge_pages::Column::SpaceId,
            knowledge_pages::Column::ParentId,
            knowledge_pages::Column::Position,
            knowledge_pages::Column::Title,
            knowledge_pages::Column::Icon,
            knowledge_pages::Column::UpdatedAt,
        ])
        .filter(knowledge_pages::Column::SpaceId.is_in(scope))
        .filter(knowledge_pages::Column::DeletedAt.is_null())
        .order_by_asc(knowledge_pages::Column::Position)
        .order_by_asc(knowledge_pages::Column::CreatedAt)
        .into_model::<TreePage>()
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(serde_json::to_value)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| DbErr::Json(error.to_string()))?;
    whole(rows)
}

async fn get_page(caller: Caller, Path(id): Path<String>) -> Answer {
    match load_page(&caller.db, &id, user(&caller)).await? {
        Some((page, _)) => ok(page),
        None => Err(not_found("Knowledge page", &id).into()),
    }
}

/// `GET /knowledge-pages/{id}/markdown`: the page as text to read and edit,
/// whole or one `section`. A long page is cut and lists its sections.
async fn get_page_markdown(
    caller: Caller,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Answer {
    let Some((page, _)) = load_page(&caller.db, &id, user(&caller)).await? else {
        return Err(not_found("Knowledge page", &id).into());
    };
    let blocks = field(&page, "contentJson");
    let section = query
        .get("section")
        .filter(|title| !title.trim().is_empty());
    let text = match section {
        Some(title) => {
            let Some(part) = markdown::section(&blocks, title) else {
                return Err(bad_request(format!(
                    "The page has no section '{title}'. Its sections: {}",
                    markdown::headings(&blocks).join("; ")
                ))
                .into());
            };
            markdown::render(&part)
        }
        None => markdown::render(&blocks),
    };
    let mut answer = Map::new();
    for key in [
        "id",
        "title",
        "icon",
        "spaceId",
        "parentId",
        "isLocked",
        "lastEditedBy",
        "updatedAt",
    ] {
        answer.insert(key.into(), field(&page, key));
    }
    let cut = cut_at_line(&text, PAGE_CHARS);
    answer.insert("truncated".into(), json!(cut.is_some()));
    if cut.is_some() {
        answer.insert("sections".into(), json!(markdown::headings(&blocks)));
    }
    answer.insert("contentMarkdown".into(), json!(cut.unwrap_or(&text)));
    ok(Value::Object(answer))
}

/// `GET /knowledge-pages/find`: the pages that are about a question, the best
/// first, by the words in them.
async fn find_pages(caller: Caller, Query(query): Query<HashMap<String, String>>) -> Answer {
    let question = query.get("q").map(|q| q.trim()).unwrap_or_default();
    if question.is_empty() {
        return Err(bad_request("q is required").into());
    }
    let limit = query
        .get("limit")
        .and_then(|limit| limit.parse::<usize>().ok())
        .unwrap_or(10)
        .clamp(1, FIND_MAX);
    let space_id = query.get("spaceId").filter(|s| !s.is_empty());
    let scope = readable_scope(&caller, space_id.map(String::as_str)).await?;
    let found = retrieval::find(&caller.db, &scope, question, None, limit)
        .await
        .map_err(thrown)?;
    // The names of the pages each one is under.
    let above: HashMap<String, (Option<String>, String)> = if found.is_empty() {
        HashMap::new()
    } else {
        knowledge_pages::Entity::find()
            .select_only()
            .columns([
                knowledge_pages::Column::Id,
                knowledge_pages::Column::ParentId,
                knowledge_pages::Column::Title,
            ])
            .filter(knowledge_pages::Column::SpaceId.is_in(scope))
            .filter(knowledge_pages::Column::DeletedAt.is_null())
            .into_tuple::<(String, Option<String>, String)>()
            .all(&orm(&caller.db))
            .await?
            .into_iter()
            .map(|(id, parent, title)| (id, (parent, title)))
            .collect()
    };
    let rows = found
        .iter()
        .map(|found| {
            let page = &found.page;
            json!({
                "id": page.id,
                "title": page.title,
                "path": path_of(page.parent_id.as_deref(), &above),
                "passage": found.passage(question),
                "spaceId": page.space_id,
                "updatedAt": weldsuite_events::iso_timestamp(page.updated_at.assume_utc()),
            })
        })
        .collect();
    whole(rows)
}

/// `Decisions / Billing`: the titles above a page, the top first.
fn path_of(parent: Option<&str>, pages: &HashMap<String, (Option<String>, String)>) -> String {
    let mut titles = Vec::new();
    let mut next = parent;
    while let Some((parent, title)) = next.and_then(|id| pages.get(id)) {
        // A page under itself can't be made, but must not hang a search.
        if titles.len() > 50 {
            break;
        }
        titles.push(title.as_str());
        next = parent.as_deref();
    }
    titles.reverse();
    titles.join(" / ")
}

async fn create_page(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_KNOWLEDGE_PAGE, &headers, &body)?;
    let body = &parsed.body;
    let user_id = user(&caller);
    let space_id = body["spaceId"].as_str().unwrap_or_default().to_owned();
    let id = generate_id("kpag");
    let stamp = now();

    let space = space_access(&caller.db, &space_id, user_id).await?;
    let Some(space) = space.filter(|s| s.can_read) else {
        return Err(not_found("Knowledge space", &space_id).into());
    };
    if !space.can_write {
        return Err(forbidden(NOT_EDITOR).into());
    }
    let parent_id = body
        .get("parentId")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty());
    if let Some(parent_id) = parent_id {
        let Some((parent, _)) = load_page(&caller.db, parent_id, user_id).await? else {
            return Err(not_found("Parent page", parent_id).into());
        };
        if parent["spaceId"].as_str() != Some(space_id.as_str()) {
            return Err(bad_request("Parent page belongs to a different space").into());
        }
    }
    let (content_json, content_text) =
        resolve_content(body).unwrap_or_else(|| (json!([]), String::new()));
    // `body.parentId ?? null`: an empty string is kept.
    let parent_value = body.get("parentId").cloned().unwrap_or(Value::Null);
    let position = next_position(&caller.db, &space_id, parent_value.as_str()).await?;
    let title = body
        .get("title")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .unwrap_or("Untitled");
    let opt = |key: &str| body.get(key).cloned().unwrap_or(Value::Null);
    let mut values = Map::new();
    values.insert("id".into(), json!(id));
    values.insert("spaceId".into(), json!(space_id));
    values.insert("parentId".into(), parent_value.clone());
    values.insert("position".into(), json!(position));
    values.insert("title".into(), json!(title));
    values.insert("icon".into(), opt("icon"));
    values.insert("coverImage".into(), opt("coverImage"));
    values.insert("contentJson".into(), content_json);
    values.insert("contentText".into(), json!(content_text));
    values.insert("createdBy".into(), json!(user_id));
    values.insert("lastEditedBy".into(), json!(user_id));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    let row = KNOWLEDGE_PAGES
        .insert(&caller.db, &values, &["createdAt", "updatedAt"])
        .await?;
    caller.publish(
        &state.events,
        KNOWLEDGE_PAGE_CREATED,
        &id,
        json!({
            "id": id,
            "spaceId": space_id,
            "parentId": parent_value,
            "title": field(&row, "title"),
        }),
    );
    created(row)
}

async fn update_page(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_KNOWLEDGE_PAGE, &headers, &body)?;
    let body = &parsed.body;
    let user_id = user(&caller);
    let Some((page, access)) = load_page(&caller.db, &id, user_id).await? else {
        return Err(not_found("Knowledge page", &id).into());
    };
    if !access.can_write {
        return Err(forbidden(NOT_EDITOR).into());
    }
    let edits = body.get("edits").and_then(Value::as_array);
    if edits.is_some() && (body.contains_key("content") || body.contains_key("contentJson")) {
        return Err(bad_request("Send edits or the whole content, not both").into());
    }
    let content = match edits {
        Some(edits) => Some(edited(&page, edits)?),
        None => resolve_content(body),
    };
    if content.is_some()
        && page["isLocked"] == Value::Bool(true)
        && body.get("isLocked") != Some(&Value::Bool(false))
    {
        return Err(conflict("Page is locked").into());
    }
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    update.insert("lastEditedBy".into(), json!(user_id));
    for key in ["title", "icon", "coverImage", "isLocked"] {
        if let Some(value) = body.get(key) {
            update.insert(key.into(), value.clone());
        }
    }
    let replaced = content.is_some();
    if replaced
        && page["contentJson"]
            .as_array()
            .is_some_and(|old| !old.is_empty())
    {
        // What was there stays in the page's history.
        versions::auto_snapshot(&caller.db, &id, &page["contentJson"], user_id).await?;
    }
    let lock_changed = body
        .get("isLocked")
        .is_some_and(|locked| *locked != page["isLocked"]);
    if let Some((blocks, text)) = content {
        update.insert("contentJson".into(), blocks);
        update.insert("contentText".into(), json!(text));
    }
    let row = KNOWLEDGE_PAGES
        .patch(&caller.db, &id, &update, false, &["updatedAt"])
        .await?
        .ok_or_else(|| not_found("Knowledge page", &id))?;
    // The page's live room (ADR KNOW-005): new content means whoever is on
    // the page starts over from it, instead of saving the old document over
    // it; a lock change means they come back with a ticket that says what
    // they may do now.
    let workspace_id = &caller.session.workspace_id;
    if replaced {
        live::reset_room(state.collab.as_ref(), workspace_id, &id).await;
    } else if lock_changed {
        live::rejoin_room(state.collab.as_ref(), workspace_id, &id).await;
    }
    caller.publish(
        &state.events,
        KNOWLEDGE_PAGE_UPDATED,
        &id,
        json!({ "id": id, "spaceId": field(&row, "spaceId"), "title": field(&row, "title") }),
    );
    if edits.is_some() {
        // Who sent passages has the page already.
        return ok(without_content(row));
    }
    ok(row)
}

async fn move_page(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&MOVE_KNOWLEDGE_PAGE, &headers, &body)?;
    let body = &parsed.body;
    let user_id = user(&caller);
    let Some((page, access)) = load_page(&caller.db, &id, user_id).await? else {
        return Err(not_found("Knowledge page", &id).into());
    };
    if !access.can_write {
        return Err(forbidden(NOT_EDITOR).into());
    }
    let current_space = page["spaceId"].as_str().unwrap_or_default().to_owned();
    let target = body
        .get("spaceId")
        .and_then(Value::as_str)
        .map_or_else(|| current_space.clone(), str::to_owned);
    if target != current_space {
        let space = space_access(&caller.db, &target, user_id).await?;
        let Some(space) = space.filter(|s| s.can_read) else {
            return Err(not_found("Knowledge space", &target).into());
        };
        if !space.can_write {
            return Err(forbidden(NOT_EDITOR).into());
        }
    }
    let parent_value = body.get("parentId").cloned().unwrap_or(Value::Null);
    if let Some(parent_id) = parent_value.as_str().filter(|p| !p.is_empty()) {
        let Some((parent, _)) = load_page(&caller.db, parent_id, user_id).await? else {
            return Err(not_found("Parent page", parent_id).into());
        };
        if parent["spaceId"].as_str() != Some(target.as_str()) {
            return Err(bad_request("Parent page belongs to a different space").into());
        }
        if would_create_cycle(&caller.db, &id, parent_id).await? {
            return Err(
                bad_request("Cannot move a page under itself or one of its sub-pages").into(),
            );
        }
    }
    let position = match body.get("position") {
        Some(position) => position.clone(),
        None => json!(next_position(&caller.db, &target, parent_value.as_str()).await?),
    };
    // One instant: the moved page's text stamp and its descendants'.
    let now_at = time::OffsetDateTime::now_utc();
    let stamp = weldsuite_events::iso_timestamp(now_at);
    let mut update = Map::new();
    update.insert("parentId".into(), parent_value.clone());
    update.insert("spaceId".into(), json!(target));
    update.insert("position".into(), position.clone());
    update.insert("lastEditedBy".into(), json!(user_id));
    update.insert("updatedAt".into(), json!(stamp));
    let row = KNOWLEDGE_PAGES
        .patch(&caller.db, &id, &update, false, &["updatedAt"])
        .await?
        .ok_or_else(|| not_found("Knowledge page", &id))?;
    // A cross-space move carries the whole subtree along.
    if target != current_space {
        let descendants: Vec<String> = subtree(&caller.db, &id)
            .await?
            .into_iter()
            .filter(|page| *page != id)
            .collect();
        if !descendants.is_empty() {
            knowledge_pages::Entity::update_many()
                .col_expr(
                    knowledge_pages::Column::SpaceId,
                    Expr::value(target.as_str()),
                )
                .col_expr(
                    knowledge_pages::Column::UpdatedAt,
                    Expr::value(utc_timestamp(now_at)),
                )
                .filter(knowledge_pages::Column::Id.is_in(descendants))
                .exec(&orm(&caller.db))
                .await?;
        }
    }
    caller.publish(
        &state.events,
        KNOWLEDGE_PAGE_MOVED,
        &id,
        json!({ "id": id, "spaceId": target, "parentId": parent_value, "position": position }),
    );
    ok(row)
}

async fn delete_page(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let Some((page, access)) = load_page(&caller.db, &id, user(&caller)).await? else {
        return Err(not_found("Knowledge page", &id).into());
    };
    if !access.can_write {
        return Err(forbidden(NOT_EDITOR).into());
    }
    let ids = subtree(&caller.db, &id).await?;
    let at = utc_now();
    knowledge_pages::Entity::update_many()
        .col_expr(knowledge_pages::Column::DeletedAt, Expr::value(at))
        .col_expr(knowledge_pages::Column::UpdatedAt, Expr::value(at))
        .filter(knowledge_pages::Column::Id.is_in(ids))
        .exec(&orm(&caller.db))
        .await?;
    caller.publish(
        &state.events,
        KNOWLEDGE_PAGE_DELETED,
        &id,
        json!({ "id": id, "spaceId": field(&page, "spaceId") }),
    );
    no_content()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_are_made_one_after_the_other_or_not_at_all() {
        let page = json!({ "contentJson": markdown::parse("# Plan\n\n| Step | Who |\n|---|---|\n| Build | Ana |") });
        let change = |find: &str, replace: &str| json!({ "find": find, "replace": replace });
        let Ok((blocks, text)) = edited(
            &page,
            &[
                change("Ana", "Bo"),
                change("| Bo |", "| Bo |\n| Ship | Cy |"),
            ],
        ) else {
            panic!("both passages are there once");
        };
        assert_eq!(
            markdown::render(&blocks),
            "# Plan\n\n| Step | Who |\n| --- | --- |\n| Build | Bo |\n| Ship | Cy |"
        );
        assert_eq!(text, "Plan Step Who Build Bo Ship Cy");
        assert!(edited(&page, &[change("Ana", "Bo"), change("Ana", "Cy")]).is_err());
    }

    #[test]
    fn a_long_page_is_cut_at_a_line() {
        assert_eq!(cut_at_line("one\ntwo\nthree", 9), Some("one\ntwo"));
        assert_eq!(cut_at_line("één", 3), None);
        assert_eq!(cut_at_line("één twee", 3), Some("één"));
    }

    #[test]
    fn a_path_names_the_pages_above() {
        let pages = HashMap::from([
            ("a".to_owned(), (None, "Decisions".to_owned())),
            ("b".to_owned(), (Some("a".to_owned()), "Billing".to_owned())),
        ]);
        assert_eq!(path_of(Some("b"), &pages), "Decisions / Billing");
        assert_eq!(path_of(None, &pages), "");
    }
}
