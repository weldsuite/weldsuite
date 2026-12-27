//! Installment billing of a fixed-price project (Rust only, edition feature
//! `books-time-billing`, ADR BOOKS-018): a project's price, the schedule that
//! invoices it, and the draft invoice each installment becomes.
//!
//! Under `/api/accounting-projects`:
//!
//! - `GET /:projectId/installments`: the price and the installments
//!   (`invoices:read`).
//! - `PUT /:projectId/installments` `{ price }`: the price percentages are of
//!   (`invoices:update`), kept in `projects.settings.billing.fixedPrice`.
//! - `POST /:projectId/installments`, `PUT` and `DELETE
//!   /:projectId/installments/:id`: one installment: an `amount` or a
//!   `percentage`, due on a day (`dueOn`) or when a milestone is completed
//!   (`milestoneId`). An invoiced one can't be changed.
//! - `POST /:projectId/installments/:id/invoice`: draft its invoice now
//!   (`invoices:create`).
//!
//! [`draft_due_installments`] drafts what is due without a person: in the
//! daily books sweep, and through [`InstallmentsSubscriber`] when a milestone
//! is completed. It only ever makes drafts, and drafts an installment once: a
//! draft someone deletes is not made again. The project's manager is told
//! about each draft, and once about an installment that can't be drafted.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::{get, post, put};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use time::{Date, OffsetDateTime};
use weldsuite_books_domain::entity_context::{
    entity_exists, resolve_entity_base_currency, resolve_entity_id, resolve_requested_entity_id,
};
use weldsuite_books_domain::http::{
    BooksState, Caller, Refusal, Reply, created, no_content, ok, reply, validate,
};
use weldsuite_books_domain::installments::{amounts, parse_hundredths};
use weldsuite_books_domain::time_billing::{cents_text, contacts_of};
use weldsuite_catalogs::entity_events::{
    EventName, PROJECT_INSTALLMENT_CREATED, PROJECT_INSTALLMENT_DELETED,
    PROJECT_INSTALLMENT_UPDATED, PROJECT_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_legal_entities::EntityScopeCondition;
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{BatchHandler, BoxFuture, Delivery, Disposition};
use weldsuite_schema::tenant::{
    invoices, milestones, project_installments as rows, projects, workspace_settings,
};
use weldsuite_subscribers::event::HubEvent;
use weldsuite_subscribers::tenants::{TenantError, Tenants};

use crate::body::{InvoiceInput, LineInput};
use crate::crm_contacts::contact_party;
use crate::errors::SalesError;
use crate::persist::owned;
use crate::time_billing::{
    LineLink, TimeLinks, base_currency, entity_scope, line_tax_rate, terms_days,
};

/// The user the drafts nobody asked for are made as.
pub(crate) const SYSTEM_USER: &str = "system";

pub(crate) fn router<S, Q>(state: BooksState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    let all = "/{project_id}/installments";
    let one = "/{project_id}/installments/{id}";
    Router::new()
        .route(all, get(list).route_layer(need("invoices:read")))
        .route(all, put(set_price).route_layer(need("invoices:update")))
        .route(all, post(create).route_layer(need("invoices:create")))
        .route(one, put(update).route_layer(need("invoices:update")))
        .route(
            one,
            axum::routing::delete(remove).route_layer(need("invoices:delete")),
        )
        .route(
            "/{project_id}/installments/{id}/invoice",
            post(invoice).route_layer(need("invoices:create")),
        )
        .with_state(state)
}

// ── Reading ─────────────────────────────────────────────────────────────────

/// The project's price in cents (`settings.billing.fixedPrice`).
fn price_of(project: &projects::Model) -> Option<i64> {
    project
        .settings
        .as_ref()?
        .get("billing")?
        .get("fixedPrice")?
        .as_str()
        .and_then(|text| parse_hundredths(text, 13))
}

async fn project_of(db: &PgPool, id: &str) -> Result<projects::Model, Refusal> {
    projects::Entity::find_by_id(id.to_owned())
        .filter(projects::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or_else(|| Refusal::not_found("Project", id))
}

/// Every live installment of the project, oldest first: the order
/// [`amounts`] shares the price in.
async fn installments_of(db: &PgPool, project_id: &str) -> Result<Vec<rows::Model>, DbErr> {
    rows::Entity::find()
        .filter(rows::Column::ProjectId.eq(project_id))
        .filter(rows::Column::DeletedAt.is_null())
        .order_by_asc(rows::Column::CreatedAt)
        .order_by_asc(rows::Column::Id)
        .all(&orm(db))
        .await
}

/// One installment of the project, in a legal entity the caller may see.
async fn installment_of(
    caller: &Caller,
    scope: &EntityScopeCondition,
    project_id: &str,
    id: &str,
) -> Result<rows::Model, Refusal> {
    rows::Entity::find_by_id(id.to_owned())
        .filter(rows::Column::ProjectId.eq(project_id))
        .filter(rows::Column::DeletedAt.is_null())
        .filter(scope.condition(rows::Column::EntityId))
        .one(&orm(&caller.db))
        .await?
        .ok_or_else(|| Refusal::not_found("Installment", id))
}

fn day_text(day: Date) -> String {
    day.format(time::macros::format_description!("[year]-[month]-[day]"))
        .unwrap_or_default()
}

fn is_reached(milestone: &milestones::Model) -> bool {
    milestone.status == "completed"
}

async fn list(caller: Caller, Path(project_id): Path<String>) -> Response {
    reply(
        async {
            let scope = entity_scope(&caller).await?;
            schedule(&caller, &scope, &project_id).await
        }
        .await,
        "Failed to fetch the installments",
    )
}

/// The project's price and its installments in the entities `scope` allows.
pub(crate) async fn schedule(
    caller: &Caller,
    scope: &EntityScopeCondition,
    project_id: &str,
) -> Reply {
    let db = &caller.db;
    let project = project_of(db, project_id).await?;
    let price = price_of(&project);
    let all = installments_of(db, project_id).await?;
    let visible: HashSet<String> = rows::Entity::find()
        .select_only()
        .column(rows::Column::Id)
        .filter(rows::Column::ProjectId.eq(project_id))
        .filter(rows::Column::DeletedAt.is_null())
        .filter(scope.condition(rows::Column::EntityId))
        .into_tuple::<String>()
        .all(&orm(db))
        .await?
        .into_iter()
        .collect();
    let milestones: HashMap<String, milestones::Model> = milestones::Entity::find()
        .filter(milestones::Column::ProjectId.eq(project_id))
        .filter(milestones::Column::DeletedAt.is_null())
        .all(&orm(db))
        .await?
        .into_iter()
        .map(|milestone| (milestone.id.clone(), milestone))
        .collect();
    let invoice_ids: Vec<String> = all.iter().filter_map(|r| r.invoice_id.clone()).collect();
    let invoices: HashMap<String, invoices::Model> = if invoice_ids.is_empty() {
        HashMap::new()
    } else {
        invoices::Entity::find()
            .filter(invoices::Column::Id.is_in(invoice_ids))
            .all(&orm(db))
            .await?
            .into_iter()
            .map(|invoice| (invoice.id.clone(), invoice))
            .collect()
    };
    let today = OffsetDateTime::now_utc().date();
    let mut listed: Vec<(Option<Date>, Value)> = amounts(price, &all)
        .into_iter()
        .zip(&all)
        .filter(|(_, row)| visible.contains(&row.id))
        .map(|(cents, row)| {
            let milestone = row.milestone_id.as_ref().and_then(|id| milestones.get(id));
            let due =
                row.due_on.is_some_and(|day| day <= today) || milestone.is_some_and(is_reached);
            let status = match (&row.invoice_id, due) {
                (Some(_), _) => "invoiced",
                (None, true) => "due",
                (None, false) => "planned",
            };
            let invoice = row.invoice_id.as_ref().map(|id| {
                let found = invoices.get(id);
                json!({
                    "id": id,
                    "invoiceNumber": found.map(|i| i.invoice_number.clone()),
                    "status": found.map(|i| i.status.clone()),
                })
            });
            let on = row.due_on.or_else(|| milestone.map(|m| m.due_date.date()));
            let value = json!({
                "id": row.id,
                "name": row.name,
                "amount": row.amount.as_ref().map(BigDecimal::to_plain_string),
                "percentage": row.percentage.as_ref().map(BigDecimal::to_plain_string),
                "total": cents.map(cents_text),
                "dueOn": row.due_on.map(day_text),
                "milestoneId": row.milestone_id,
                // Null when the milestone was deleted: nothing makes it due then.
                "milestone": milestone.map(|m| json!({
                    "id": m.id,
                    "name": m.name,
                    "dueOn": day_text(m.due_date.date()),
                    "completed": is_reached(m),
                })),
                "status": status,
                "invoice": invoice,
                "blockedReason": row.blocked_reason,
            });
            (on, value)
        })
        .collect();
    // By date; one without a date (its milestone was deleted) last.
    listed.sort_by_key(|(on, _)| (on.is_none(), *on));
    let customer = contacts_of(db, std::slice::from_ref(&project))
        .await?
        .remove(&project.id);
    let currency = match currency_of(&project) {
        Some(currency) => currency,
        None => base_currency(caller).await?,
    };
    Ok(ok(json!({
        "projectId": project.id,
        "price": price.map(cents_text),
        "currency": currency,
        "customer": customer.map(|(id, name)| json!({ "contactId": id, "name": name })),
        "isBillable": project.is_billable,
        "installments": listed.into_iter().map(|(_, value)| value).collect::<Vec<_>>(),
    })))
}

fn currency_of(project: &projects::Model) -> Option<String> {
    project.budget_currency.clone().filter(|c| !c.is_empty())
}

// ── Writing the schedule ────────────────────────────────────────────────────

/// A positive decimal of up to `digits` digits, in hundredths.
fn read_hundredths(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    digits: usize,
    message: &str,
) -> Option<i64> {
    let value = issues
        .string_or_number(fields, key, Presence::Nullish)
        .into_option()?;
    let text = value
        .as_str()
        .map_or_else(|| value.to_string(), str::to_owned);
    let parsed = parse_hundredths(&text, digits).filter(|n| *n > 0);
    if parsed.is_none() {
        issues.custom(key, message);
    }
    parsed
}

const AMOUNT_MESSAGE: &str = "Give an amount above zero with at most two decimals";
const PERCENTAGE_MESSAGE: &str = "Give a percentage above 0 and up to 100";

/// The checked body of an installment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Input {
    pub name: String,
    /// In cents.
    pub amount: Option<i64>,
    /// In hundredths of a percent.
    pub percentage: Option<i64>,
    pub due_on: Option<Date>,
    pub milestone_id: Option<String>,
}

pub(crate) fn read_input(issues: &mut Issues, fields: &Map<String, Value>) -> Input {
    let name = issues
        .text(fields, "name", Presence::Required, None, Some(255))
        .into_option()
        .map(|name| name.trim().to_owned())
        .unwrap_or_default();
    if name.is_empty() && fields.get("name").is_some_and(Value::is_string) {
        issues.custom("name", "Give the installment a name");
    }
    let before = issues.count();
    let amount = read_hundredths(issues, fields, "amount", 13, AMOUNT_MESSAGE);
    let percentage = read_hundredths(issues, fields, "percentage", 3, PERCENTAGE_MESSAGE);
    if percentage.is_some_and(|p| p > 10_000) {
        issues.custom("percentage", PERCENTAGE_MESSAGE);
    }
    if issues.count() == before && amount.is_some() == percentage.is_some() {
        issues.custom("amount", "Give either an amount or a percentage");
    }
    let before = issues.count();
    let due_on = issues
        .text(fields, "dueOn", Presence::Nullish, None, None)
        .into_option()
        .and_then(|text| {
            let day = Date::parse(
                &text,
                time::macros::format_description!("[year]-[month]-[day]"),
            )
            .ok();
            if day.is_none() {
                issues.custom("dueOn", "dueOn must be a date (YYYY-MM-DD)");
            }
            day
        });
    let milestone_id = issues
        .text(fields, "milestoneId", Presence::Nullish, Some(1), Some(255))
        .into_option();
    if issues.count() == before && due_on.is_some() == milestone_id.is_some() {
        issues.custom("dueOn", "Choose either a date or a milestone");
    }
    Input {
        name,
        amount,
        percentage,
        due_on,
        milestone_id,
    }
}

fn decimal(hundredths: Option<i64>) -> Option<BigDecimal> {
    hundredths.and_then(|n| cents_text(n).parse().ok())
}

/// The milestone the body names is a live one of the project.
async fn check_milestone(db: &PgPool, project_id: &str, input: &Input) -> Result<(), Refusal> {
    let Some(id) = &input.milestone_id else {
        return Ok(());
    };
    let found = milestones::Entity::find_by_id(id.clone())
        .filter(milestones::Column::ProjectId.eq(project_id))
        .filter(milestones::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    if found.is_none() {
        return Err(Refusal::bad_request(
            "This milestone is not part of the project",
        ));
    }
    Ok(())
}

/// Amounts stay off the bus (FLOW-019): ids and the name only.
fn announce(caller: &Caller, state: &BooksState, event: EventName, row: &rows::Model) {
    caller.publish(
        state,
        event,
        &row.id,
        json!({
            "id": row.id,
            "projectId": row.project_id,
            "name": row.name,
            "invoiceId": row.invoice_id,
        }),
    );
}

async fn set_price(
    caller: Caller,
    State(state): State<BooksState>,
    Path(project_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let price = validate(&headers, &body, |issues, fields| {
            read_hundredths(issues, fields, "price", 13, AMOUNT_MESSAGE)
        })?;
        write_price(&caller, &state, &project_id, price).await?;
        let scope = entity_scope(&caller).await?;
        schedule(&caller, &scope, &project_id).await
    }
    .await;
    reply(result, "Failed to save the project's price")
}

/// Stores the price (`None` clears it) next to the project's other settings.
pub(crate) async fn write_price(
    caller: &Caller,
    state: &BooksState,
    project_id: &str,
    price: Option<i64>,
) -> Result<(), Refusal> {
    let project = project_of(&caller.db, project_id).await?;
    let mut billing = project
        .settings
        .as_ref()
        .and_then(|settings| settings.get("billing"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    billing.insert("fixedPrice".into(), json!(price.map(cents_text)));
    // `coalesce(settings, '{}') || {"billing": …}`: the other keys stay.
    let settings = PgExpr::concat(
        Expr::from(Func::coalesce([
            Expr::col((projects::Entity, projects::Column::Settings)),
            Expr::val(json!({})),
        ])),
        Expr::val(json!({ "billing": billing })),
    );
    projects::Entity::update_many()
        .col_expr(projects::Column::Settings, settings)
        .col_expr(projects::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(projects::Column::Id.eq(project_id))
        .exec(&orm(&caller.db))
        .await?;
    caller.publish(
        state,
        PROJECT_UPDATED,
        project_id,
        json!({ "id": project_id, "name": project.name }),
    );
    Ok(())
}

async fn create(
    caller: Caller,
    State(state): State<BooksState>,
    Path(project_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let input = validate(&headers, &body, read_input)?;
        let row = add(&caller, &state, &project_id, input).await?;
        Ok(created(json!({ "id": row.id })))
    }
    .await;
    reply(result, "Failed to create the installment")
}

pub(crate) async fn add(
    caller: &Caller,
    state: &BooksState,
    project_id: &str,
    input: Input,
) -> Result<rows::Model, Refusal> {
    let project = project_of(&caller.db, project_id).await?;
    check_milestone(&caller.db, &project.id, &input).await?;
    let entity_id = resolve_entity_id(caller)
        .await?
        .ok_or_else(|| Refusal::bad_request("No accounting entity resolved"))?;
    let now = utc_now();
    let row = rows::ActiveModel {
        id: Set(generate_id("pin")),
        project_id: Set(project.id),
        entity_id: Set(entity_id),
        name: Set(input.name),
        amount: Set(decimal(input.amount)),
        percentage: Set(decimal(input.percentage)),
        due_on: Set(input.due_on),
        milestone_id: Set(input.milestone_id),
        created_by: Set(caller.user().map(str::to_owned)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
    .insert(&orm(&caller.db))
    .await?;
    announce(caller, state, PROJECT_INSTALLMENT_CREATED, &row);
    Ok(row)
}

async fn update(
    caller: Caller,
    State(state): State<BooksState>,
    Path((project_id, id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let input = validate(&headers, &body, read_input)?;
        let scope = entity_scope(&caller).await?;
        let row = installment_of(&caller, &scope, &project_id, &id).await?;
        change(&caller, &state, row, input).await?;
        Ok(ok(json!({ "id": id })))
    }
    .await;
    reply(result, "Failed to update the installment")
}

/// Why an installment on an invoice is left alone.
fn locked() -> Refusal {
    Refusal::conflict("An invoiced installment can't be changed. Delete its draft invoice first.")
}

pub(crate) async fn change(
    caller: &Caller,
    state: &BooksState,
    row: rows::Model,
    input: Input,
) -> Result<(), Refusal> {
    use rows::Column as C;
    if row.invoice_id.is_some() {
        return Err(locked());
    }
    check_milestone(&caller.db, &row.project_id, &input).await?;
    let mut update = rows::Entity::update_many()
        .col_expr(C::Name, Expr::value(input.name.clone()))
        .col_expr(C::Amount, Expr::value(decimal(input.amount)))
        .col_expr(C::Percentage, Expr::value(decimal(input.percentage)))
        .col_expr(C::DueOn, Expr::value(input.due_on))
        .col_expr(C::MilestoneId, Expr::value(input.milestone_id.clone()))
        .col_expr(C::BlockedReason, Expr::value(Option::<String>::None))
        .col_expr(C::UpdatedAt, Expr::value(utc_now()));
    // Another moment: it may be drafted by itself again.
    if input.due_on != row.due_on || input.milestone_id != row.milestone_id {
        update = update.col_expr(
            C::DraftedAt,
            Expr::value(Option::<time::PrimitiveDateTime>::None),
        );
    }
    let written = update
        .filter(C::Id.eq(row.id.as_str()))
        .filter(C::InvoiceId.is_null())
        .filter(C::DeletedAt.is_null())
        .exec(&orm(&caller.db))
        .await?;
    if written.rows_affected == 0 {
        return Err(locked());
    }
    let row = rows::Model {
        name: input.name,
        ..row
    };
    announce(caller, state, PROJECT_INSTALLMENT_UPDATED, &row);
    Ok(())
}

async fn remove(
    caller: Caller,
    State(state): State<BooksState>,
    Path((project_id, id)): Path<(String, String)>,
) -> Response {
    let result = async {
        let scope = entity_scope(&caller).await?;
        let row = installment_of(&caller, &scope, &project_id, &id).await?;
        let now = utc_now();
        let deleted = rows::Entity::update_many()
            .col_expr(rows::Column::DeletedAt, Expr::value(now))
            .col_expr(rows::Column::UpdatedAt, Expr::value(now))
            .filter(rows::Column::Id.eq(id.as_str()))
            .filter(rows::Column::InvoiceId.is_null())
            .exec(&orm(&caller.db))
            .await?;
        if deleted.rows_affected == 0 {
            return Err(locked());
        }
        announce(&caller, &state, PROJECT_INSTALLMENT_DELETED, &row);
        Ok(no_content())
    }
    .await;
    reply(result, "Failed to delete the installment")
}

// ── The draft invoice ───────────────────────────────────────────────────────

/// What a person has to set before an installment can be invoiced.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Blocked {
    NoCustomer,
    NotBillable,
    /// A percentage of a project without a price.
    NoPrice,
    /// Its legal entity is gone.
    NoEntity,
}

impl Blocked {
    /// The code in `blocked_reason` and in `books.installments.blocked`.
    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::NoCustomer => "noCustomer",
            Self::NotBillable => "notBillable",
            Self::NoPrice => "noPrice",
            Self::NoEntity => "noEntity",
        }
    }

    fn refusal(self) -> Refusal {
        Refusal::bad_request(match self {
            Self::NoCustomer => "Set the project's customer first",
            Self::NotBillable => "This project is not billable",
            Self::NoPrice => "Set the project's price first",
            Self::NoEntity => "The legal entity of this installment no longer exists",
        })
    }
}

/// Why no draft was made.
#[derive(Debug)]
pub(crate) enum NotDrafted {
    Blocked(Blocked),
    Failed(SalesError),
}

impl<E: Into<SalesError>> From<E> for NotDrafted {
    fn from(error: E) -> Self {
        Self::Failed(error.into())
    }
}

async fn invoice(
    caller: Caller,
    State(state): State<BooksState>,
    Path((project_id, id)): Path<(String, String)>,
) -> Response {
    let result = async {
        let scope = entity_scope(&caller).await?;
        let row = installment_of(&caller, &scope, &project_id, &id).await?;
        if resolve_requested_entity_id(&caller, Some(&row.entity_id))
            .await?
            .is_none()
        {
            return Err(Blocked::NoEntity.refusal());
        }
        match draft(&caller, &state, &row).await {
            Ok(invoice) => Ok(created(invoice)),
            Err(NotDrafted::Blocked(reason)) => Err(reason.refusal()),
            Err(NotDrafted::Failed(error)) => Err(error.into()),
        }
    }
    .await;
    reply(result, "Failed to create the invoice of the installment")
}

/// Makes the draft invoice of `row`: one line, linked to it in the
/// transaction that writes the invoice, so it can't be invoiced twice.
pub(crate) async fn draft(
    caller: &Caller,
    state: &BooksState,
    row: &rows::Model,
) -> Result<Value, NotDrafted> {
    let db = &caller.db;
    if row.invoice_id.is_some() {
        return Err(Refusal::conflict("This installment is already invoiced").into());
    }
    let project = project_of(db, &row.project_id).await?;
    if !project.is_billable {
        return Err(NotDrafted::Blocked(Blocked::NotBillable));
    }
    if !entity_exists(db, &row.entity_id).await? {
        return Err(NotDrafted::Blocked(Blocked::NoEntity));
    }
    let Some((contact_id, _)) = contacts_of(db, std::slice::from_ref(&project))
        .await?
        .remove(&project.id)
    else {
        return Err(NotDrafted::Blocked(Blocked::NoCustomer));
    };
    let all = installments_of(db, &project.id).await?;
    let Some(cents) = all
        .iter()
        .position(|other| other.id == row.id)
        .and_then(|index| amounts(price_of(&project), &all)[index])
    else {
        return Err(NotDrafted::Blocked(Blocked::NoPrice));
    };
    let currency = match currency_of(&project) {
        Some(currency) => currency,
        None => resolve_entity_base_currency(db, &row.entity_id).await?,
    };
    // A WeldCRM company or person becomes a contact with its first invoice.
    let party = contact_party(caller, state, &contact_id).await?;
    let line = LineInput {
        description: format!("{} · {}", project.name, row.name),
        quantity: "1".to_owned(),
        unit_price: cents_text(cents),
        discount_percent: "0".to_owned(),
        tax_rate_id: line_tax_rate(db, &row.entity_id, &party).await?,
        account_id: party
            .default_revenue_account_id
            .clone()
            .filter(|account| !account.is_empty()),
        ..LineInput::default()
    };
    let today = OffsetDateTime::now_utc();
    let days = terms_days(party.payment_terms.as_deref());
    let input = InvoiceInput {
        status: Some("draft".to_owned()),
        contact_id: Some(party.id.clone()),
        issue_date: Some(weldsuite_events::iso_timestamp(today)),
        due_date: Some(weldsuite_events::iso_timestamp(
            today + time::Duration::days(days),
        )),
        currency: Some(currency),
        payment_terms_days: Some(f64::from(u32::try_from(days).unwrap_or(14))),
        items: Some(vec![line]),
        ..InvoiceInput::default()
    };
    let links = TimeLinks {
        lines: vec![LineLink {
            index: 0,
            project_id: project.id.clone(),
            installment: Some((row.id.clone(), cents)),
            ..LineLink::default()
        }],
    };
    let invoice = crate::invoices::write::create_in_entity_with(
        caller,
        state,
        input,
        row.entity_id.clone(),
        Some(&links),
    )
    .await?;
    let row = rows::Model {
        invoice_id: owned(&invoice, "id"),
        ..row.clone()
    };
    announce(caller, state, PROJECT_INSTALLMENT_UPDATED, &row);
    Ok(invoice)
}

// ── Without a person ────────────────────────────────────────────────────────

/// What a run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct InstallmentDrafts {
    pub drafted: usize,
    /// Waiting for a customer, a price or the like.
    pub blocked: usize,
    pub failed: usize,
}

/// Drafts the installments that are due on `today` by their date or because
/// their milestone is completed; with `milestone_id`, only that milestone's.
/// `caller` is an in-process one of the workspace, as `system`. One that
/// fails is left for the next run and doesn't stop the others.
///
/// # Errors
///
/// The database's, when what is due can't be read.
pub async fn draft_due_installments(
    caller: &Caller,
    state: &BooksState,
    today: Date,
    milestone_id: Option<&str>,
) -> Result<InstallmentDrafts, DbErr> {
    let db = &caller.db;
    let mut waiting = rows::Entity::find()
        .filter(rows::Column::DeletedAt.is_null())
        .filter(rows::Column::InvoiceId.is_null())
        .filter(rows::Column::DraftedAt.is_null());
    waiting = match milestone_id {
        Some(id) => waiting.filter(rows::Column::MilestoneId.eq(id)),
        None => waiting.filter(
            Condition::any()
                .add(rows::Column::DueOn.lte(today))
                .add(rows::Column::MilestoneId.is_not_null()),
        ),
    };
    let waiting = waiting
        .order_by_asc(rows::Column::CreatedAt)
        .all(&orm(db))
        .await?;
    let mut result = InstallmentDrafts::default();
    if waiting.is_empty() {
        return Ok(result);
    }
    let named: Vec<String> = waiting
        .iter()
        .filter_map(|row| row.milestone_id.clone())
        .collect();
    let reached: HashSet<String> = milestones::Entity::find()
        .filter(milestones::Column::Id.is_in(named))
        .filter(milestones::Column::DeletedAt.is_null())
        .all(&orm(db))
        .await?
        .into_iter()
        .filter(is_reached)
        .map(|milestone| milestone.id)
        .collect();
    let owners: HashMap<String, projects::Model> = projects::Entity::find()
        .filter(projects::Column::Id.is_in(waiting.iter().map(|row| row.project_id.clone())))
        .filter(projects::Column::DeletedAt.is_null())
        .all(&orm(db))
        .await?
        .into_iter()
        .map(|project| (project.id.clone(), project))
        .collect();
    for row in waiting {
        let due = row
            .milestone_id
            .as_ref()
            .is_none_or(|id| reached.contains(id));
        let Some(project) = owners.get(&row.project_id).filter(|_| due) else {
            continue;
        };
        match draft(caller, state, &row).await {
            Ok(_) => {
                result.drafted += 1;
                notify(caller, state, project, &row, None).await;
            }
            Err(NotDrafted::Blocked(reason)) => {
                result.blocked += 1;
                if row.blocked_reason.as_deref() != Some(reason.code())
                    && mark_blocked(db, &row.id, reason).await?
                {
                    notify(caller, state, project, &row, Some(reason)).await;
                }
            }
            Err(NotDrafted::Failed(error)) => {
                // Another run, or a person, invoiced it meanwhile.
                let taken = rows::Entity::find_by_id(row.id.clone())
                    .one(&orm(db))
                    .await?
                    .is_none_or(|now| now.invoice_id.is_some() || now.deleted_at.is_some());
                if !taken {
                    result.failed += 1;
                    tracing::error!(installment = %row.id, error = %error.message(), "installments: not drafted");
                }
            }
        }
    }
    Ok(result)
}

/// Keeps why it can't be drafted, for the schedule and to tell it only once.
async fn mark_blocked(db: &PgPool, id: &str, reason: Blocked) -> Result<bool, DbErr> {
    let marked = rows::Entity::update_many()
        .col_expr(rows::Column::BlockedReason, Expr::value(reason.code()))
        .filter(rows::Column::Id.eq(id))
        .filter(rows::Column::InvoiceId.is_null())
        .exec(&orm(db))
        .await?;
    Ok(marked.rows_affected == 1)
}

/// Tells the project's manager (else its lead, else who made the
/// installment) that a draft is ready, or why there is none. In the
/// workspace's language; a failed delivery is only logged.
async fn notify(
    caller: &Caller,
    state: &BooksState,
    project: &projects::Model,
    row: &rows::Model,
    blocked: Option<Blocked>,
) {
    let Some(user) = [
        &project.project_manager_id,
        &project.leader_id,
        &row.created_by,
    ]
    .into_iter()
    .flatten()
    .find(|id| !id.is_empty()) else {
        return;
    };
    let language: Option<String> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple::<Option<String>>()
        .one(&orm(&caller.db))
        .await
        .ok()
        .flatten()
        .flatten();
    let locale = weldsuite_i18n::Locale::resolve([language.as_deref()]);
    let reason = blocked.map_or_else(String::new, |reason| {
        weldsuite_i18n::t(
            locale,
            &format!("books.installments.blocked.{}", reason.code()),
        )
        .to_owned()
    });
    let args = [
        ("name", row.name.as_str()),
        ("project", project.name.as_str()),
        ("reason", reason.as_str()),
    ];
    let kind = if blocked.is_some() {
        "waiting"
    } else {
        "ready"
    };
    let text = |part: &str| {
        weldsuite_i18n::tf(locale, &format!("books.installments.{kind}.{part}"), &args)
    };
    let notice = NewNotification {
        workspace_id: caller.clerk_org_id.clone().unwrap_or_default(),
        user_id: user.clone(),
        title: text("title"),
        body: text("body"),
        category: "projects".to_owned(),
        notification_type: format!("installment_{kind}"),
        entity_type: "project_installment".to_owned(),
        entity_id: row.id.clone(),
        action_url: format!("/weldflow/project/{}/finance/invoicing", project.id),
        severity: if blocked.is_some() { "warning" } else { "info" }.to_owned(),
        actor_type: Some("system".to_owned()),
        data: vec![("projectId".to_owned(), project.id.clone())],
        ..NewNotification::default()
    };
    let notifier = Notifier {
        realtime: state.realtime.clone(),
        http: state.http.clone(),
        ..Notifier::default()
    };
    if let Err(error) = create_and_deliver(&caller.db, &notifier, &notice).await {
        tracing::warn!(%error, installment = %row.id, "installments: the notification was not delivered");
    }
}

// ── A completed milestone ───────────────────────────────────────────────────

/// The hub topics [`InstallmentsSubscriber`] reads.
pub const INSTALLMENT_TOPICS: &[&str] = &["project_milestone:completed"];

/// The `books-installments` consumer of `weldsuite consume`: a completed
/// milestone's installments are drafted right away. It opens only the
/// workspace the event came from (DATA-008), and a redelivery finds nothing
/// left to draft. What it misses, the daily sweep drafts.
pub struct InstallmentsSubscriber {
    tenants: Arc<dyn Tenants>,
    state: BooksState,
}

impl InstallmentsSubscriber {
    pub fn new(tenants: Arc<dyn Tenants>, state: BooksState) -> Self {
        Self { tenants, state }
    }

    async fn handle_one(&self, delivery: &Delivery) -> Disposition {
        let Ok(event) = HubEvent::parse(&delivery.payload) else {
            return Disposition::Ack;
        };
        if !INSTALLMENT_TOPICS.contains(&event.event_type.as_str()) || event.entity_id.is_empty() {
            return Disposition::Ack;
        }
        let tenant = match self.tenants.tenant(&event.metadata.workspace_id).await {
            Ok(tenant) => tenant,
            Err(TenantError::NotFound) => return Disposition::Ack,
            Err(error) => return Disposition::retry(format!("workspace: {error}")),
        };
        let caller = Caller::in_process(
            tenant.db.clone(),
            &tenant.workspace_id,
            tenant
                .clerk_org_id
                .as_deref()
                .unwrap_or(tenant.workspace_id.as_str()),
            SYSTEM_USER,
            "",
            self.state.http.clone(),
        );
        let today = OffsetDateTime::now_utc().date();
        match draft_due_installments(&caller, &self.state, today, Some(&event.entity_id)).await {
            Ok(run) if run.failed > 0 => Disposition::retry("an installment was not drafted"),
            Ok(_) => Disposition::Ack,
            Err(error) => Disposition::retry(error.to_string()),
        }
    }
}

impl BatchHandler for InstallmentsSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                out.push(self.handle_one(delivery).await);
            }
            out
        })
    }
}

#[cfg(test)]
mod db_tests;
#[cfg(test)]
mod tests;
