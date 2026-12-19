//! WeldCRM's objects: `/v1/people`, `/v1/companies`, `/v1/leads`,
//! `/v1/opportunities`, `/v1/pipelines`, `/v1/pipeline-stages`,
//! `/v1/activities` and `/v1/quotes` (`routes/v1/<object>/index.ts`), over
//! the CRM's tables with the client packages' schemas.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::routing::get;
use http::HeaderMap;
use sea_orm::sea_query::Query;
use sea_orm::{ActiveValue::Set, ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    ACTIVITY_COMPLETED, ACTIVITY_CREATED, ACTIVITY_DELETED, ACTIVITY_UPDATED, COMPANY_CREATED,
    COMPANY_DELETED, COMPANY_UPDATED, LEAD_CREATED, LEAD_DELETED, LEAD_UPDATED,
    OPPORTUNITY_CREATED, OPPORTUNITY_DELETED, OPPORTUNITY_LOST, OPPORTUNITY_STAGE_CHANGED,
    OPPORTUNITY_UPDATED, OPPORTUNITY_WON, PERSON_CREATED, PERSON_DELETED, PERSON_UPDATED,
    PIPELINE_CREATED, PIPELINE_DELETED, PIPELINE_STAGE_CREATED, PIPELINE_STAGE_DELETED,
    PIPELINE_STAGE_UPDATED, PIPELINE_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_kit::id::generate_id;
use weldsuite_kit::validation::js_trim;
use weldsuite_schema::tenant::{
    companies, crm_activities, crm_leads, crm_opportunities, crm_pipeline_stages, crm_pipelines,
    crm_quotes, list_members, lists, people, person_companies,
};

use crate::ExternalApiState;
use crate::crud::{
    Answer, Caller, Fail, changes, created, dates, field, field_or, flag, get_live, live_or_404,
    no_content, now, ok, page, pick, soft_delete, text, to_date, with_id, with_updated,
};
use crate::custom_fields;
use crate::list::{search_any, when, when_flag};
use crate::schemas::{CREATE_QUOTE, LIST_QUOTES, UPDATE_QUOTE};
use crate::schemas_gen::{
    CREATE_ACTIVITY, CREATE_COMPANY, CREATE_LEAD, CREATE_OPPORTUNITY, CREATE_PERSON,
    CREATE_PIPELINE, CREATE_PIPELINE_STAGE, LIST_ACTIVITIES, LIST_COMPANIES, LIST_LEADS,
    LIST_OPPORTUNITIES, LIST_PEOPLE, LIST_PIPELINE_STAGES, LIST_PIPELINES, UPDATE_ACTIVITY,
    UPDATE_COMPANY, UPDATE_LEAD, UPDATE_OPPORTUNITY, UPDATE_PERSON, UPDATE_PIPELINE,
    UPDATE_PIPELINE_STAGE,
};
use crate::session::{bad_request, internal_with, not_found};
use crate::tables_gen::{
    COMPANIES, CRM_ACTIVITIES, CRM_LEADS, CRM_OPPORTUNITIES, CRM_PIPELINE_STAGES, CRM_PIPELINES,
    CRM_QUOTES, PEOPLE,
};
use crate::zod;

type S = State<ExternalApiState>;

/// The CRM's routes, each behind its scope.
#[allow(clippy::too_many_lines)] // one route table
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/people",
            get(list_people)
                .route_layer(scope!("people:read"))
                .merge(axum::routing::post(create_person).route_layer(scope!("people:write"))),
        )
        .route(
            "/people/custom-fields",
            get(list_person_fields).route_layer(scope!("people:read")),
        )
        .route(
            "/people/{id}",
            get(get_person).route_layer(scope!("people:read")).merge(
                axum::routing::patch(update_person)
                    .delete(delete_person)
                    .route_layer(scope!("people:write")),
            ),
        )
        .route(
            "/companies",
            get(list_companies)
                .route_layer(scope!("companies:read"))
                .merge(axum::routing::post(create_company).route_layer(scope!("companies:write"))),
        )
        .route(
            "/companies/custom-fields",
            get(list_company_fields).route_layer(scope!("companies:read")),
        )
        .route(
            "/companies/{id}",
            get(get_company)
                .route_layer(scope!("companies:read"))
                .merge(
                    axum::routing::patch(update_company)
                        .delete(delete_company)
                        .route_layer(scope!("companies:write")),
                ),
        )
        .route(
            "/leads",
            get(list_leads)
                .route_layer(scope!("leads:read"))
                .merge(axum::routing::post(create_lead).route_layer(scope!("leads:write"))),
        )
        .route(
            "/leads/{id}",
            get(get_lead).route_layer(scope!("leads:read")).merge(
                axum::routing::patch(update_lead)
                    .delete(delete_lead)
                    .route_layer(scope!("leads:write")),
            ),
        )
        .route(
            "/opportunities",
            get(list_opportunities)
                .route_layer(scope!("opportunities:read"))
                .merge(
                    axum::routing::post(create_opportunity)
                        .route_layer(scope!("opportunities:write")),
                ),
        )
        .route(
            "/opportunities/{id}",
            get(get_opportunity)
                .route_layer(scope!("opportunities:read"))
                .merge(
                    axum::routing::patch(update_opportunity)
                        .delete(delete_opportunity)
                        .route_layer(scope!("opportunities:write")),
                ),
        )
        .route(
            "/pipelines",
            get(list_pipelines)
                .route_layer(scope!("pipelines:read"))
                .merge(axum::routing::post(create_pipeline).route_layer(scope!("pipelines:write"))),
        )
        .route(
            "/pipelines/{id}",
            get(get_pipeline)
                .route_layer(scope!("pipelines:read"))
                .merge(
                    axum::routing::patch(update_pipeline)
                        .delete(delete_pipeline)
                        .route_layer(scope!("pipelines:write")),
                ),
        )
        .route(
            "/pipeline-stages",
            get(list_stages)
                .route_layer(scope!("pipeline_stages:read"))
                .merge(
                    axum::routing::post(create_stage).route_layer(scope!("pipeline_stages:write")),
                ),
        )
        .route(
            "/pipeline-stages/{id}",
            get(get_stage)
                .route_layer(scope!("pipeline_stages:read"))
                .merge(
                    axum::routing::patch(update_stage)
                        .delete(delete_stage)
                        .route_layer(scope!("pipeline_stages:write")),
                ),
        )
        .route(
            "/activities",
            get(list_activities)
                .route_layer(scope!("activities:read"))
                .merge(
                    axum::routing::post(create_activity).route_layer(scope!("activities:write")),
                ),
        )
        .route(
            "/activities/{id}",
            get(get_activity)
                .route_layer(scope!("activities:read"))
                .merge(
                    axum::routing::patch(update_activity)
                        .delete(delete_activity)
                        .route_layer(scope!("activities:write")),
                ),
        )
        .route(
            "/quotes",
            get(list_quotes)
                .route_layer(scope!("quotes:read"))
                .merge(axum::routing::post(create_quote).route_layer(scope!("quotes:write"))),
        )
        .route(
            "/quotes/{id}",
            get(get_quote).route_layer(scope!("quotes:read")).merge(
                axum::routing::patch(update_quote)
                    .delete(delete_quote)
                    .route_layer(scope!("quotes:write")),
            ),
        )
}

/// A string field as JavaScript reads it: `None` for absent or null.
fn str_of(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

/// `[a, b].filter(Boolean).join(' ')`.
fn join_names(parts: &[Option<&str>]) -> String {
    parts
        .iter()
        .filter_map(|p| p.filter(|s| !s.is_empty()))
        .collect::<Vec<_>>()
        .join(" ")
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/// The people list's conditions; `companyId` is a current employment
/// (`person_companies` not ended), `listId` a membership of a live people
/// list.
fn people_list(f: &Value) -> Condition {
    use people::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(
                &[
                    Column::DisplayName,
                    Column::FullName,
                    Column::FirstName,
                    Column::LastName,
                    Column::Email,
                ],
                &v,
            )
        }))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when(f, "ownerId", |v| Column::OwnerId.eq(v)))
        .add_option(when_flag(f, "isSupplier", |flag| {
            Column::IsSupplier.eq(flag)
        }))
        .add_option(when_flag(f, "isLead", |flag| Column::IsLead.eq(flag)))
        .add_option(when(f, "companyId", |v| {
            Column::Id.in_subquery(
                Query::select()
                    .column(person_companies::Column::PersonId)
                    .from(person_companies::Entity)
                    .and_where(person_companies::Column::CompanyId.eq(v))
                    .and_where(person_companies::Column::EndedAt.is_null())
                    .to_owned(),
            )
        }))
        .add_option(when(f, "listId", |v| in_list(Column::Id, v, "person")))
}

/// `t.id in (select lm.entity_id from list_members lm where lm.list_id =
/// $listId and exists (select 1 from lists l where l.id = $listId and
/// l.deleted_at is null and l.kind = $kind))`: a member of a live list of
/// `kind`.
fn in_list<C: ColumnTrait>(id: C, list_id: String, kind: &str) -> sea_orm::sea_query::Expr {
    let live_list = Query::select()
        .expr(sea_orm::sea_query::Expr::val(1))
        .from(lists::Entity)
        .and_where(lists::Column::Id.eq(list_id.clone()))
        .and_where(lists::Column::DeletedAt.is_null())
        .and_where(lists::Column::Kind.eq(kind))
        .to_owned();
    id.in_subquery(
        Query::select()
            .column(list_members::Column::EntityId)
            .from(list_members::Entity)
            .and_where(list_members::Column::ListId.eq(list_id))
            .and_where(sea_orm::sea_query::Expr::exists(live_list))
            .to_owned(),
    )
}

/// `deriveDisplayName` for people: the composed name, else the full name,
/// the email, or `Unnamed`.
fn person_display_name(
    first: Option<&str>,
    last: Option<&str>,
    full: Option<&str>,
    email: Option<&str>,
) -> String {
    let composed = join_names(&[first, last]);
    let composed = js_trim(&composed);
    if !composed.is_empty() {
        return composed.to_owned();
    }
    for candidate in [full, email].into_iter().flatten() {
        let trimmed = js_trim(candidate);
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }
    "Unnamed".to_owned()
}

fn person_event(id: &str, row: &Value) -> Value {
    pick(
        id,
        row,
        &[
            "firstName",
            "lastName",
            "fullName",
            "displayName",
            "email",
            "title",
        ],
    )
}

async fn list_people(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_PEOPLE, raw.as_deref())?;
    let filters = json!({
        "search": text(&q, "search"),
        "status": text(&q, "status"),
        "ownerId": text(&q, "ownerId"),
        "isSupplier": flag(&q, "isSupplier"),
        "isLead": flag(&q, "isLead"),
        "companyId": text(&q, "companyId"),
        "listId": text(&q, "listId"),
    });
    // Custom fields are read from the typed values table, as WeldCRM reads them.
    custom_fields::page(&caller.db, people_list, &PEOPLE, &q, filters, "person").await
}

/// `GET /people/custom-fields`: the slugs a person's `customFields` takes.
async fn list_person_fields(caller: Caller) -> Answer {
    custom_fields::definitions_list(&caller.db, "person").await
}

async fn get_person(caller: Caller, Path(id): Path<String>) -> Answer {
    let row = live_or_404(&caller.db, &PEOPLE, "Person", &id).await?;
    ok(custom_fields::hydrated(&caller.db, "person", row, None).await?)
}

/// The body without `companyIds`, `primaryCompanyId` and `dateOfBirth`.
fn person_fields(body: &Map<String, Value>) -> (Map<String, Value>, Option<String>) {
    let mut rest = body.clone();
    rest.remove("companyIds");
    rest.remove("primaryCompanyId");
    let birth = rest
        .remove("dateOfBirth")
        .and_then(|v| v.as_str().map(str::to_owned));
    (rest, birth.filter(|s| !s.is_empty()))
}

/// The companies a create links the person to (`employerIds`): `companyIds`,
/// then `primaryCompanyId` when set, each once, in that order.
fn employer_ids(body: &Map<String, Value>) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    let listed = body
        .get("companyIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str);
    let primary = str_of(body.get("primaryCompanyId")).filter(|s| !s.is_empty());
    for id in listed.chain(primary) {
        if !ids.iter().any(|known| known == id) {
            ids.push(id.to_owned());
        }
    }
    ids
}

/// `Unknown company: …` for the ids that name no live company.
async fn check_employers(db: &PgPool, ids: &[String]) -> Result<(), Fail> {
    if ids.is_empty() {
        return Ok(());
    }
    let found: Vec<String> = companies::Entity::find()
        .filter(companies::Column::Id.is_in(ids.iter().cloned()))
        .filter(companies::Column::DeletedAt.is_null())
        .select_only()
        .column(companies::Column::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let missing: Vec<&String> = ids.iter().filter(|id| !found.contains(id)).collect();
    if missing.is_empty() {
        return Ok(());
    }
    let names: Vec<&str> = missing.iter().map(|id| id.as_str()).collect();
    Err(
        bad_request(format!("Unknown company: {}", names.join(", ")))
            .with_details(json!({ "field": "companyIds", "missing": missing }))
            .into(),
    )
}

async fn create_person(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_PERSON, &headers, &body)?;
    let employers = employer_ids(&parsed.body);
    let primary = str_of(parsed.body.get("primaryCompanyId")).map(str::to_owned);
    let (body, birth) = person_fields(&parsed.body);
    // Everything the request names is checked before anything is written.
    let definitions = custom_fields::definitions(&caller.db, "person").await?;
    custom_fields::check(&definitions, custom_fields::sent(&body))?;
    check_employers(&caller.db, &employers).await?;
    // One instant: the row's text stamps and the employments' timestamps.
    let now_at = time::OffsetDateTime::now_utc();
    let stamp = weldsuite_events::iso_timestamp(now_at);
    let at = utc_timestamp(now_at);
    let id = generate_id("person");
    let first = str_of(body.get("firstName"));
    let last = str_of(body.get("lastName"));
    let full = str_of(body.get("fullName"))
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| Some(join_names(&[first, last])).filter(|s| !s.is_empty()));
    let display = person_display_name(first, last, full.as_deref(), str_of(body.get("email")));
    let mut values = with_id(&body, &id, &stamp);
    if let Some(full) = &full {
        values.insert("fullName".into(), json!(full));
    }
    values.insert("displayName".into(), json!(display));
    if let Some(birth) = &birth {
        values.insert("dateOfBirth".into(), to_date(birth)?);
    }
    let row = PEOPLE
        .insert(
            &caller.db,
            &values,
            &["createdAt", "updatedAt", "dateOfBirth"],
        )
        .await?;
    custom_fields::write(
        &caller.db,
        "person",
        &id,
        custom_fields::sent(&body),
        &definitions,
    )
    .await?;
    for company_id in &employers {
        person_companies::Entity::insert(person_companies::ActiveModel {
            id: Set(generate_id("pc")),
            created_at: Set(at),
            updated_at: Set(at),
            person_id: Set(id.clone()),
            company_id: Set(company_id.clone()),
            is_primary: Set(primary.as_deref() == Some(company_id.as_str())),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await?;
    }
    caller.publish(&state.events, PERSON_CREATED, &id, person_event(&id, &row));
    created(custom_fields::hydrated(&caller.db, "person", row, Some(&definitions)).await?)
}

async fn update_person(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_PERSON, &headers, &body)?;
    // Employments are set on create; an update leaves them alone.
    let (mut body, birth) = person_fields(&parsed.body);
    let sent = body.remove("customFields");
    let sent = sent.as_ref().and_then(Value::as_object);
    let existing = live_or_404(&caller.db, &PEOPLE, "Person", &id).await?;
    let definitions = match sent {
        Some(_) => Some(custom_fields::definitions(&caller.db, "person").await?),
        None => None,
    };
    if let Some(definitions) = &definitions {
        custom_fields::check(definitions, sent)?;
    }
    let mut update = with_updated(&body, &now());
    if let Some(birth) = &birth {
        update.insert("dateOfBirth".into(), to_date(birth)?);
    }
    // Custom fields merge: the keys sent change, the others stay.
    if let Some(sent) = sent {
        update.insert(
            "customFields".into(),
            custom_fields::merge(existing.get("customFields"), sent),
        );
    }
    if ["firstName", "lastName", "fullName"]
        .iter()
        .any(|k| body.contains_key(*k))
    {
        let coalesce = |key: &str| -> Option<String> {
            match body.get(key) {
                Some(Value::Null) | None => str_of(existing.get(key)).map(str::to_owned),
                Some(value) => value.as_str().map(str::to_owned),
            }
        };
        let first = coalesce("firstName");
        let last = coalesce("lastName");
        let full = str_of(body.get("fullName"))
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                Some(join_names(&[first.as_deref(), last.as_deref()])).filter(|s| !s.is_empty())
            })
            .or_else(|| {
                str_of(existing.get("fullName"))
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            });
        if let Some(full) = &full {
            update.insert("fullName".into(), json!(full));
        }
        let email = coalesce("email");
        update.insert(
            "displayName".into(),
            json!(person_display_name(
                first.as_deref(),
                last.as_deref(),
                full.as_deref(),
                email.as_deref()
            )),
        );
    }
    let row = PEOPLE
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &["updatedAt", "dateOfBirth"],
        )
        .await?
        .ok_or_else(|| internal_with("Failed to update person"))?;
    if let Some(definitions) = &definitions {
        custom_fields::write(&caller.db, "person", &id, sent, definitions).await?;
    }
    caller.publish_changes(
        &state.events,
        PERSON_UPDATED,
        &id,
        person_event(&id, &row),
        changes(&existing, &update),
    );
    ok(custom_fields::hydrated(&caller.db, "person", row, definitions.as_deref()).await?)
}

async fn delete_person(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    soft_delete(&caller.db, &PEOPLE, &id)
        .await?
        .ok_or_else(|| not_found("Person", &id))?;
    caller.publish(&state.events, PERSON_DELETED, &id, json!({ "id": id }));
    no_content()
}

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

fn companies_list(f: &Value) -> Condition {
    use companies::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(
                &[
                    Column::DisplayName,
                    Column::Name,
                    Column::TradingName,
                    Column::Email,
                    Column::VatNumber,
                ],
                &v,
            )
        }))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when(f, "ownerId", |v| Column::OwnerId.eq(v)))
        .add_option(when(f, "industry", |v| Column::Industry.eq(v)))
        .add_option(when_flag(f, "isSupplier", |flag| {
            Column::IsSupplier.eq(flag)
        }))
        .add_option(when_flag(f, "isLead", |flag| Column::IsLead.eq(flag)))
        .add_option(when(f, "listId", |v| in_list(Column::Id, v, "company")))
}

/// `deriveDisplayName` for companies: the trading name, the name, or
/// `Unnamed Company`.
fn company_display_name(name: Option<&str>, trading: Option<&str>) -> String {
    for candidate in [trading, name].into_iter().flatten() {
        let trimmed = js_trim(candidate);
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }
    "Unnamed Company".to_owned()
}

fn company_event(id: &str, row: &Value) -> Value {
    pick(id, row, &["name", "website", "industry"])
}

async fn list_companies(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_COMPANIES, raw.as_deref())?;
    let filters = json!({
        "search": text(&q, "search"),
        "status": text(&q, "status"),
        "ownerId": text(&q, "ownerId"),
        "industry": text(&q, "industry"),
        "isSupplier": flag(&q, "isSupplier"),
        "isLead": flag(&q, "isLead"),
        "listId": text(&q, "listId"),
    });
    // Custom fields are read from the typed values table, as WeldCRM reads them.
    custom_fields::page(
        &caller.db,
        companies_list,
        &COMPANIES,
        &q,
        filters,
        "company",
    )
    .await
}

/// `GET /companies/custom-fields`: the slugs a company's `customFields` takes.
async fn list_company_fields(caller: Caller) -> Answer {
    custom_fields::definitions_list(&caller.db, "company").await
}

async fn get_company(caller: Caller, Path(id): Path<String>) -> Answer {
    let row = live_or_404(&caller.db, &COMPANIES, "Company", &id).await?;
    ok(custom_fields::hydrated(&caller.db, "company", row, None).await?)
}

async fn create_company(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_COMPANY, &headers, &body)?;
    // Every custom field value is checked before anything is written.
    let definitions = custom_fields::definitions(&caller.db, "company").await?;
    custom_fields::check(&definitions, custom_fields::sent(&parsed.body))?;
    let stamp = now();
    let id = generate_id("company");
    let display = company_display_name(
        str_of(parsed.get("name")),
        str_of(parsed.get("tradingName")),
    );
    let mut values = Map::new();
    values.insert("id".into(), json!(id));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    values.extend(parsed.body.clone());
    values.insert("displayName".into(), json!(display));
    let row = COMPANIES
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    custom_fields::write(
        &caller.db,
        "company",
        &id,
        custom_fields::sent(&parsed.body),
        &definitions,
    )
    .await?;
    caller.publish(
        &state.events,
        COMPANY_CREATED,
        &id,
        company_event(&id, &row),
    );
    created(custom_fields::hydrated(&caller.db, "company", row, Some(&definitions)).await?)
}

async fn update_company(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_COMPANY, &headers, &body)?;
    let mut body = parsed.body.clone();
    body.remove("ifVersion");
    let sent = body.remove("customFields");
    let sent = sent.as_ref().and_then(Value::as_object);
    let existing = live_or_404(&caller.db, &COMPANIES, "Company", &id).await?;
    let definitions = match sent {
        Some(_) => Some(custom_fields::definitions(&caller.db, "company").await?),
        None => None,
    };
    if let Some(definitions) = &definitions {
        custom_fields::check(definitions, sent)?;
    }
    let mut update = with_updated(&body, &now());
    // Custom fields merge: the keys sent change, the others stay.
    if let Some(sent) = sent {
        update.insert(
            "customFields".into(),
            custom_fields::merge(existing.get("customFields"), sent),
        );
    }
    if body.contains_key("name") || body.contains_key("tradingName") {
        let coalesce = |key: &str| match body.get(key) {
            Some(Value::Null) | None => str_of(existing.get(key)),
            Some(value) => value.as_str(),
        };
        update.insert(
            "displayName".into(),
            json!(company_display_name(
                coalesce("name"),
                coalesce("tradingName")
            )),
        );
    }
    let row = COMPANIES
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &dates(&parsed, &["updatedAt"]),
        )
        .await?
        .ok_or_else(|| internal_with("Failed to update company"))?;
    if let Some(definitions) = &definitions {
        custom_fields::write(&caller.db, "company", &id, sent, definitions).await?;
    }
    caller.publish_changes(
        &state.events,
        COMPANY_UPDATED,
        &id,
        company_event(&id, &row),
        changes(&existing, &update),
    );
    ok(custom_fields::hydrated(&caller.db, "company", row, definitions.as_deref()).await?)
}

async fn delete_company(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    soft_delete(&caller.db, &COMPANIES, &id)
        .await?
        .ok_or_else(|| not_found("Company", &id))?;
    caller.publish(&state.events, COMPANY_DELETED, &id, json!({ "id": id }));
    no_content()
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

fn leads_list(f: &Value) -> Condition {
    use crm_leads::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(
                &[
                    Column::Email,
                    Column::FullName,
                    Column::CompanyName,
                    Column::FirstName,
                    Column::LastName,
                ],
                &v,
            )
        }))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when(f, "source", |v| Column::Source.eq(v)))
        .add_option(when(f, "rating", |v| Column::Rating.eq(v)))
        .add_option(when(f, "ownerId", |v| Column::OwnerId.eq(v)))
        .add_option(when_flag(f, "isQualified", |flag| {
            Column::IsQualified.eq(flag)
        }))
}

fn lead_event(id: &str, row: &Value) -> Value {
    json!({
        "id": id,
        "email": field_or(row, "email", json!("")),
        "firstName": field(row, "firstName"),
        "lastName": field(row, "lastName"),
        "title": field(row, "title"),
        "status": field_or(row, "status", json!("new")),
        "source": field(row, "source"),
        "ownerId": field(row, "ownerId"),
    })
}

async fn list_leads(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_LEADS, raw.as_deref())?;
    let filters = json!({
        "search": text(&q, "search"),
        "status": text(&q, "status"),
        "source": text(&q, "source"),
        "rating": text(&q, "rating"),
        "ownerId": text(&q, "ownerId"),
        "isQualified": flag(&q, "isQualified"),
    });
    page(&caller.db, leads_list, &CRM_LEADS, &q, filters).await
}

async fn get_lead(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_LEADS, "Lead", &id).await
}

/// `a ?? b`: `a` unless absent or null.
fn or_else(value: Option<&Value>, fallback: Value) -> Value {
    match value {
        Some(Value::Null) | None => fallback,
        Some(value) => value.clone(),
    }
}

async fn create_lead(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_LEAD, &headers, &body)?;
    let body = &parsed.body;
    let stamp = now();
    let id = generate_id("lead");
    let full = join_names(&[str_of(body.get("firstName")), str_of(body.get("lastName"))]);
    let mut values = body.clone();
    values.insert("id".into(), json!(id));
    if !full.is_empty() {
        values.insert("fullName".into(), json!(full));
    }
    values.insert("source".into(), or_else(body.get("source"), json!("other")));
    values.insert("status".into(), or_else(body.get("status"), json!("new")));
    values.insert("score".into(), or_else(body.get("score"), json!(0)));
    match or_else(
        body.get("ownerId"),
        caller
            .session
            .user_id
            .clone()
            .map_or(Value::Null, Value::String),
    ) {
        Value::Null => {
            values.remove("ownerId");
        }
        owner => {
            values.insert("ownerId".into(), owner);
        }
    }
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    let row = CRM_LEADS
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    caller.publish(&state.events, LEAD_CREATED, &id, lead_event(&id, &row));
    created(row)
}

async fn update_lead(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_LEAD, &headers, &body)?;
    let body = &parsed.body;
    let existing = live_or_404(&caller.db, &CRM_LEADS, "Lead", &id).await?;
    let mut update = with_updated(body, &now());
    if body.contains_key("firstName") || body.contains_key("lastName") {
        let coalesce = |key: &str| match body.get(key) {
            Some(Value::Null) | None => str_of(existing.get(key)),
            Some(value) => value.as_str(),
        };
        let full = join_names(&[coalesce("firstName"), coalesce("lastName")]);
        if !full.is_empty() {
            update.insert("fullName".into(), json!(full));
        }
    }
    let row = CRM_LEADS
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &dates(&parsed, &["updatedAt"]),
        )
        .await?
        .ok_or_else(|| internal_with("Failed to update lead"))?;
    caller.publish(&state.events, LEAD_UPDATED, &id, lead_event(&id, &row));
    ok(row)
}

async fn delete_lead(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let row = soft_delete(&caller.db, &CRM_LEADS, &id)
        .await?
        .ok_or_else(|| not_found("Lead", &id))?;
    caller.publish(
        &state.events,
        LEAD_DELETED,
        &id,
        json!({
            "id": id,
            "email": field_or(&row, "email", json!("")),
            "status": field_or(&row, "status", json!("new")),
        }),
    );
    no_content()
}

// ---------------------------------------------------------------------------
// Opportunities
// ---------------------------------------------------------------------------

fn opportunities_list(f: &Value) -> Condition {
    use crm_opportunities::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(&[Column::Name, Column::CustomerName], &v)
        }))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when(f, "stage", |v| Column::Stage.eq(v)))
        .add_option(when(f, "pipeline", |v| Column::Pipeline.eq(v)))
        .add_option(when(f, "ownerId", |v| Column::OwnerId.eq(v)))
        .add_option(when(f, "customerId", |v| Column::CustomerId.eq(v)))
}

const NUMERIC_FIELDS: [&str; 3] = ["amount", "expectedRevenue", "recurringRevenue"];
const OPPORTUNITY_DATES: [&str; 3] = ["closeDate", "startDate", "nextStepDate"];

/// `asText(value)` of a JSON scalar.
fn as_text(value: &Value) -> Value {
    match value {
        Value::String(_) => value.clone(),
        Value::Number(n) => json!(weldsuite_core_domain::js::number_text(
            n.as_f64().unwrap_or(f64::NAN)
        )),
        Value::Bool(b) => json!(b.to_string()),
        Value::Null => json!("null"),
        other => json!(other.to_string()),
    }
}

/// An opportunity's event data (`created` adds `pipelineId`).
fn opportunity_event(id: &str, row: &Value, keys: &[&str]) -> Value {
    let mut out = Map::new();
    out.insert("id".into(), json!(id));
    for key in keys {
        let value = match *key {
            "amount" => field_or(row, "amount", json!("0")),
            "pipelineId" => field(row, "pipeline"),
            other => field(row, other),
        };
        out.insert((*key).to_owned(), value);
    }
    Value::Object(out)
}

const OPPORTUNITY_KEYS: [&str; 8] = [
    "name",
    "amount",
    "currency",
    "stage",
    "status",
    "customerId",
    "pipelineId",
    "ownerId",
];
const OPPORTUNITY_UPDATE_KEYS: [&str; 7] = [
    "name",
    "amount",
    "currency",
    "stage",
    "status",
    "customerId",
    "ownerId",
];

async fn list_opportunities(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_OPPORTUNITIES, raw.as_deref())?;
    let filters = json!({
        "search": text(&q, "search"),
        "status": text(&q, "status"),
        "stage": text(&q, "stage"),
        "pipeline": text(&q, "pipeline"),
        "ownerId": text(&q, "ownerId"),
        "customerId": text(&q, "customerId"),
    });
    page(
        &caller.db,
        opportunities_list,
        &CRM_OPPORTUNITIES,
        &q,
        filters,
    )
    .await
}

async fn get_opportunity(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_OPPORTUNITIES, "Opportunity", &id).await
}

async fn create_opportunity(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_OPPORTUNITY, &headers, &body)?;
    let body = &parsed.body;
    let owner = match body.get("ownerId") {
        Some(Value::String(owner)) => Some(owner.clone()),
        _ => caller.session.user_id.clone(),
    };
    let Some(owner) = owner else {
        return Err(bad_request("ownerId is required for workspace API keys").into());
    };
    let stamp = now();
    let id = generate_id("opp");
    let mut values = body.clone();
    values.insert("id".into(), json!(id));
    values.insert("ownerId".into(), json!(owner));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    for key in NUMERIC_FIELDS {
        if let Some(value) = values.get(key).filter(|v| !v.is_null()).cloned() {
            values.insert(key.into(), as_text(&value));
        }
    }
    let mut date_props = vec!["createdAt", "updatedAt"];
    for key in OPPORTUNITY_DATES {
        if let Some(Value::String(text)) = values.get(key).cloned() {
            values.insert(key.into(), to_date(&text)?);
            date_props.push(key);
        }
    }
    let amount = values
        .get("amount")
        .filter(|v| !v.is_null())
        .map_or(json!("0"), as_text);
    values.insert("amount".into(), amount);
    for (key, fallback) in [
        ("currency", json!("EUR")),
        ("stage", json!("prospecting")),
        ("status", json!("open")),
        ("probability", json!(0)),
        ("pipeline", json!("default")),
    ] {
        let value = or_else(values.get(key), fallback);
        values.insert(key.into(), value);
    }
    let row = CRM_OPPORTUNITIES
        .insert(&caller.db, &values, &date_props)
        .await?;
    caller.publish(
        &state.events,
        OPPORTUNITY_CREATED,
        &id,
        opportunity_event(&id, &row, &OPPORTUNITY_KEYS),
    );
    created(row)
}

async fn update_opportunity(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_OPPORTUNITY, &headers, &body)?;
    let existing = live_or_404(&caller.db, &CRM_OPPORTUNITIES, "Opportunity", &id).await?;
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    let mut date_props = vec!["updatedAt"];
    for (key, value) in &parsed.body {
        let value = if NUMERIC_FIELDS.contains(&key.as_str()) && !value.is_null() {
            as_text(value)
        } else if let (Some(prop), Value::String(text)) = (
            OPPORTUNITY_DATES.iter().find(|d| **d == key.as_str()),
            value,
        ) {
            if text.is_empty() {
                Value::Null
            } else {
                date_props.push(prop);
                to_date(text)?
            }
        } else {
            value.clone()
        };
        update.insert(key.clone(), value);
    }
    let row = CRM_OPPORTUNITIES
        .patch(&caller.db, &id, &update, true, &date_props)
        .await?
        .ok_or_else(|| internal_with("Failed to update opportunity"))?;
    let data = opportunity_event(&id, &row, &OPPORTUNITY_UPDATE_KEYS);
    caller.publish(&state.events, OPPORTUNITY_UPDATED, &id, data.clone());
    if row.get("stage") != existing.get("stage") {
        caller.publish(&state.events, OPPORTUNITY_STAGE_CHANGED, &id, data.clone());
    }
    if row.get("status") != existing.get("status") {
        match row.get("status").and_then(Value::as_str) {
            Some("won") => caller.publish(&state.events, OPPORTUNITY_WON, &id, data),
            Some("lost") => caller.publish(&state.events, OPPORTUNITY_LOST, &id, data),
            _ => {}
        }
    }
    ok(row)
}

async fn delete_opportunity(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let row = soft_delete(&caller.db, &CRM_OPPORTUNITIES, &id)
        .await?
        .ok_or_else(|| not_found("Opportunity", &id))?;
    caller.publish(
        &state.events,
        OPPORTUNITY_DELETED,
        &id,
        opportunity_event(
            &id,
            &row,
            &["name", "amount", "stage", "status", "customerId"],
        ),
    );
    no_content()
}

// ---------------------------------------------------------------------------
// Pipelines and their stages
// ---------------------------------------------------------------------------

fn pipelines_list(f: &Value) -> Condition {
    Condition::all()
        .add(crm_pipelines::Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(&[crm_pipelines::Column::Name], &v)
        }))
        .add_option(when_flag(f, "archived", |flag| {
            crm_pipelines::Column::IsArchived.eq(flag)
        }))
}

async fn list_pipelines(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_PIPELINES, raw.as_deref())?;
    let archived = match q.get("archived").and_then(Value::as_str) {
        Some("active") => json!(false),
        Some("archived") => json!(true),
        _ => Value::Null,
    };
    let filters = json!({ "search": text(&q, "search"), "archived": archived });
    page(&caller.db, pipelines_list, &CRM_PIPELINES, &q, filters).await
}

async fn get_pipeline(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_PIPELINES, "Pipeline", &id).await
}

async fn create_pipeline(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_PIPELINE, &headers, &body)?;
    let stamp = now();
    let id = generate_id("pl");
    let values = with_id(&parsed.body, &id, &stamp);
    let row = CRM_PIPELINES
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    caller.publish(
        &state.events,
        PIPELINE_CREATED,
        &id,
        pick(&id, &row, &["name"]),
    );
    created(row)
}

async fn update_pipeline(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_PIPELINE, &headers, &body)?;
    let update = with_updated(&parsed.body, &now());
    let row = CRM_PIPELINES
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &dates(&parsed, &["updatedAt"]),
        )
        .await?
        .ok_or_else(|| not_found("Pipeline", &id))?;
    caller.publish(
        &state.events,
        PIPELINE_UPDATED,
        &id,
        pick(&id, &row, &["name"]),
    );
    ok(row)
}

async fn delete_pipeline(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let row = soft_delete(&caller.db, &CRM_PIPELINES, &id)
        .await?
        .ok_or_else(|| not_found("Pipeline", &id))?;
    caller.publish(
        &state.events,
        PIPELINE_DELETED,
        &id,
        pick(&id, &row, &["name"]),
    );
    no_content()
}

fn stages_list(f: &Value) -> Condition {
    Condition::all()
        .add(crm_pipeline_stages::Column::DeletedAt.is_null())
        .add_option(when(f, "pipeline", |v| {
            crm_pipeline_stages::Column::Pipeline.eq(v)
        }))
}

async fn list_stages(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_PIPELINE_STAGES, raw.as_deref())?;
    let filters = json!({ "pipeline": text(&q, "pipeline") });
    page(&caller.db, stages_list, &CRM_PIPELINE_STAGES, &q, filters).await
}

async fn get_stage(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_PIPELINE_STAGES, "Pipeline stage", &id).await
}

async fn create_stage(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_PIPELINE_STAGE, &headers, &body)?;
    let stamp = now();
    let id = generate_id("pls");
    let values = with_id(&parsed.body, &id, &stamp);
    let row = CRM_PIPELINE_STAGES
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    caller.publish(
        &state.events,
        PIPELINE_STAGE_CREATED,
        &id,
        pick(&id, &row, &["name", "pipeline"]),
    );
    created(row)
}

async fn update_stage(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_PIPELINE_STAGE, &headers, &body)?;
    let update = with_updated(&parsed.body, &now());
    let row = CRM_PIPELINE_STAGES
        .patch(
            &caller.db,
            &id,
            &update,
            true,
            &dates(&parsed, &["updatedAt"]),
        )
        .await?
        .ok_or_else(|| not_found("Pipeline stage", &id))?;
    caller.publish(
        &state.events,
        PIPELINE_STAGE_UPDATED,
        &id,
        pick(&id, &row, &["name", "pipeline"]),
    );
    ok(row)
}

async fn delete_stage(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let row = soft_delete(&caller.db, &CRM_PIPELINE_STAGES, &id)
        .await?
        .ok_or_else(|| not_found("Pipeline stage", &id))?;
    caller.publish(
        &state.events,
        PIPELINE_STAGE_DELETED,
        &id,
        pick(&id, &row, &["name"]),
    );
    no_content()
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

fn activities_list(f: &Value) -> Condition {
    use crm_activities::Column;
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(&[Column::Subject, Column::Description], &v)
        }))
        .add_option(when(f, "type", |v| Column::Type.eq(v)))
        .add_option(when(f, "status", |v| Column::Status.eq(v)))
        .add_option(when(f, "assignedToId", |v| Column::AssignedToId.eq(v)))
        .add_option(when(f, "customerId", |v| Column::CustomerId.eq(v)))
        .add_option(when(f, "contactId", |v| Column::ContactId.eq(v)))
        // A person's activities as the platform lists them: linked to the
        // person, or to them as the contact.
        .add_option(when(f, "personId", |v| {
            Condition::any()
                .add(Column::PersonId.eq(v.clone()))
                .add(Column::ContactId.eq(v))
        }))
        .add_option(when(f, "leadId", |v| Column::LeadId.eq(v)))
        .add_option(when(f, "opportunityId", |v| Column::OpportunityId.eq(v)))
}

const ACTIVITY_DATES: [&str; 4] = ["dueDate", "startTime", "endTime", "followUpDate"];

async fn list_activities(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_ACTIVITIES, raw.as_deref())?;
    let filters = json!({
        "search": text(&q, "search"),
        "type": text(&q, "type"),
        "status": text(&q, "status"),
        "assignedToId": text(&q, "assignedToId"),
        "customerId": text(&q, "customerId"),
        "contactId": text(&q, "contactId"),
        "personId": text(&q, "personId"),
        "leadId": text(&q, "leadId"),
        "opportunityId": text(&q, "opportunityId"),
    });
    page(&caller.db, activities_list, &CRM_ACTIVITIES, &q, filters).await
}

async fn get_activity(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_ACTIVITIES, "Activity", &id).await
}

fn activity_event(id: &str, row: &Value) -> Map<String, Value> {
    let mut data = Map::new();
    data.insert("id".into(), json!(id));
    for key in ["type", "subject", "status", "customerId", "contactId"] {
        data.insert(key.into(), field(row, key));
    }
    data.insert("assigneeId".into(), field(row, "assignedToId"));
    data
}

async fn create_activity(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_ACTIVITY, &headers, &body)?;
    let body = &parsed.body;
    let assigned = match body.get("assignedToId") {
        Some(Value::String(value)) => Some(value.clone()),
        Some(Value::Null) | None => caller.session.user_id.clone(),
        Some(_) => None,
    };
    let Some(assigned) = assigned else {
        return Err(bad_request("assignedToId is required for workspace API keys").into());
    };
    let stamp = now();
    let id = generate_id("act");
    let mut values = body.clone();
    values.insert("id".into(), json!(id));
    values.insert("assignedToId".into(), json!(assigned));
    values.insert(
        "status".into(),
        or_else(body.get("status"), json!("planned")),
    );
    values.insert(
        "priority".into(),
        or_else(body.get("priority"), json!("medium")),
    );
    let mut date_props = vec!["createdAt", "updatedAt"];
    for key in ACTIVITY_DATES {
        match body
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            Some(text) => {
                values.insert(key.into(), to_date(text)?);
                date_props.push(key);
            }
            // `undefined` overrides the body's value: the column default.
            None => {
                values.remove(key);
            }
        }
    }
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    let row = CRM_ACTIVITIES
        .insert(&caller.db, &values, &date_props)
        .await?;
    let mut data = activity_event(&id, &row);
    data.insert(
        "dueDate".into(),
        row.get("dueDate")
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(Value::Null),
    );
    caller.publish(&state.events, ACTIVITY_CREATED, &id, Value::Object(data));
    created(row)
}

async fn update_activity(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_ACTIVITY, &headers, &body)?;
    let existing = live_or_404(&caller.db, &CRM_ACTIVITIES, "Activity", &id).await?;
    let mut update = Map::new();
    update.insert("updatedAt".into(), json!(now()));
    let mut date_props = vec!["updatedAt"];
    for (key, value) in &parsed.body {
        let is_date = ACTIVITY_DATES.iter().find(|d| **d == key.as_str());
        match (is_date, value) {
            (Some(prop), Value::String(text)) => {
                update.insert(key.clone(), to_date(text)?);
                date_props.push(prop);
            }
            _ => {
                update.insert(key.clone(), value.clone());
            }
        }
    }
    let row = CRM_ACTIVITIES
        .patch(&caller.db, &id, &update, true, &date_props)
        .await?
        .ok_or_else(|| internal_with("Failed to update activity"))?;
    caller.publish(
        &state.events,
        ACTIVITY_UPDATED,
        &id,
        Value::Object(activity_event(&id, &row)),
    );
    if row.get("status").and_then(Value::as_str) == Some("completed")
        && existing.get("status").and_then(Value::as_str) != Some("completed")
    {
        caller.publish(
            &state.events,
            ACTIVITY_COMPLETED,
            &id,
            json!({ "id": id, "type": field(&row, "type") }),
        );
    }
    ok(row)
}

async fn delete_activity(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    let row = soft_delete(&caller.db, &CRM_ACTIVITIES, &id)
        .await?
        .ok_or_else(|| not_found("Activity", &id))?;
    caller.publish(
        &state.events,
        ACTIVITY_DELETED,
        &id,
        pick(&id, &row, &["type", "customerId", "contactId"]),
    );
    no_content()
}

// ---------------------------------------------------------------------------
// Quotes (no entity events)
// ---------------------------------------------------------------------------

fn quotes_list(f: &Value) -> Condition {
    Condition::all()
        .add(crm_quotes::Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(&[crm_quotes::Column::Name], &v)
        }))
}

async fn list_quotes(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_QUOTES, raw.as_deref())?;
    let filters = json!({ "search": text(&q, "search") });
    page(&caller.db, quotes_list, &CRM_QUOTES, &q, filters).await
}

async fn get_quote(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &CRM_QUOTES, "Quote", &id).await
}

/// `validFrom` / `validUntil` as `Date`s when set.
fn quote_dates(values: &mut Map<String, Value>, props: &mut Vec<&'static str>) -> Result<(), Fail> {
    for key in ["validFrom", "validUntil"] {
        if let Some(Value::String(text)) = values.get(key).cloned()
            && !text.is_empty()
        {
            values.insert(key.into(), to_date(&text)?);
            props.push(key);
        }
    }
    Ok(())
}

async fn create_quote(caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_QUOTE, &headers, &body)?;
    let stamp = now();
    let id = generate_id("quote");
    let mut values = Map::new();
    values.insert("id".into(), json!(id));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    values.extend(parsed.body.clone());
    let mut props = vec!["createdAt", "updatedAt"];
    quote_dates(&mut values, &mut props)?;
    let row = CRM_QUOTES.insert(&caller.db, &values, &props).await?;
    created(row)
}

async fn update_quote(
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_QUOTE, &headers, &body)?;
    let mut update = with_updated(&parsed.body, &now());
    let mut props = vec!["updatedAt"];
    quote_dates(&mut update, &mut props)?;
    let row = CRM_QUOTES
        .patch(&caller.db, &id, &update, true, &props)
        .await?
        .ok_or_else(|| not_found("Quote", &id))?;
    ok(row)
}

async fn delete_quote(caller: Caller, Path(id): Path<String>) -> Answer {
    soft_delete(&caller.db, &CRM_QUOTES, &id)
        .await?
        .ok_or_else(|| not_found("Quote", &id))?;
    no_content()
}
