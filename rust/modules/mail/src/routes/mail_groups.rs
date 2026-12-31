//! `/api/mail-groups`: email groups. A group is an address of the workspace
//! that delivers each message into the mailboxes of its members, and that
//! those members may send and reply as (`allowSendAs`).
//!
//! The address is registered in the master `mail_account_registry` under the
//! group's id, like a mailbox's, so inbound mail finds the workspace (the
//! inbound path expands the group into its members; see
//! `weldsuite_mail_inbound::recipients`). The permissions are WeldMail's
//! `accounts` ones.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    MAIL_GROUP_CREATED, MAIL_GROUP_DELETED, MAIL_GROUP_UPDATED,
};
use weldsuite_catalogs::permission_keys::{
    ACCOUNTS_CREATE, ACCOUNTS_DELETE, ACCOUNTS_READ, ACCOUNTS_UPDATE,
};
use weldsuite_core_domain::mail_addresses;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::validation::{Field, Format, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_mail_domain::groups::{GROUP_ID_PREFIX, is_group_account_id, member_ids};
use weldsuite_mail_domain::outbound::limits::is_shared_weldmail_domain;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::mail_account_registry as registry;
use weldsuite_schema::tenant::{mail_accounts, mail_groups};

use crate::routes::mail_accounts::{assert_weldmail_domain_allowed, ensure_managed_domain};
use crate::routes::mail_domains::PendingDns;
use crate::routes::mail_limits::MailLimits;
use crate::routes::mail_weldmail::is_reserved;
use crate::util::{MailError, MailResult, answer, validate, validate_query};
use crate::{Caller, MailState};

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/mail-groups",
            get(list).route_layer(gate.require([ACCOUNTS_READ])),
        )
        .route(
            "/mail-groups",
            post(create).route_layer(gate.require([ACCOUNTS_CREATE])),
        )
        .route(
            "/mail-groups/{id}",
            get(detail).route_layer(gate.require([ACCOUNTS_READ])),
        )
        .route(
            "/mail-groups/{id}",
            patch(update).route_layer(gate.require([ACCOUNTS_UPDATE])),
        )
        .route(
            "/mail-groups/{id}",
            axum::routing::delete(remove).route_layer(gate.require([ACCOUNTS_DELETE])),
        )
        .with_state(state)
}

/// A group as the API returns it: the row without its soft-delete column.
fn js(row: mail_groups::Model) -> Result<Value, DbErr> {
    let mut value = serde_json::to_value(row).map_err(|error| DbErr::Json(error.to_string()))?;
    if let Some(fields) = value.as_object_mut() {
        fields.remove("deletedAt");
    }
    Ok(value)
}

/// The live group `id`.
async fn live_group(caller: &Caller, id: &str) -> Result<Option<mail_groups::Model>, DbErr> {
    mail_groups::Entity::find_by_id(id.to_owned())
        .filter(mail_groups::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await
}

/// What a create or update body asked for.
#[derive(Default)]
struct GroupInput {
    name: Option<String>,
    email: Option<String>,
    description: Field<String>,
    member_account_ids: Option<Vec<String>>,
    allow_send_as: Option<bool>,
    is_active: Option<bool>,
}

/// The create body, or (`partial`) the update body.
fn read_group(issues: &mut Issues, body: &Map<String, Value>, partial: bool) -> GroupInput {
    let required = if partial {
        Presence::Optional
    } else {
        Presence::Required
    };
    let name = issues
        .text_with(body, "name", required, Text::trimmed(Some(1), Some(255)))
        .into_option();
    let email = issues
        .text_with(
            body,
            "email",
            required,
            Text {
                trim: true,
                lowercase: true,
                format: Some(Format::Email),
                min: Some(1),
                max: Some(255),
            },
        )
        .into_option();
    let description = issues.text_with(
        body,
        "description",
        Presence::Nullish,
        Text::trimmed(None, Some(1000)),
    );
    let members = issues
        .list(
            body,
            "memberAccountIds",
            required,
            Some(1),
            Some(100),
            |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(30))),
        )
        .into_option();
    if let Some(ids) = &members
        && !distinct(ids)
    {
        issues.custom("memberAccountIds", "Member mailboxes must be distinct");
    }
    GroupInput {
        name,
        email,
        description,
        member_account_ids: members,
        allow_send_as: issues
            .boolean(body, "allowSendAs", Presence::Optional)
            .into_option(),
        is_active: issues
            .boolean(body, "isActive", Presence::Optional)
            .into_option(),
    }
}

fn distinct(ids: &[String]) -> bool {
    ids.iter()
        .enumerate()
        .all(|(index, id)| !ids[..index].contains(id))
}

/// The domain of an address.
fn domain_of(email: &str) -> Option<&str> {
    email.rsplit_once('@').map(|(_, domain)| domain)
}

/// Every id is a live mailbox of this workspace (400 otherwise).
async fn assert_members_exist(caller: &Caller, ids: &[String]) -> MailResult<()> {
    let found: Vec<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Id)
        .filter(mail_accounts::Column::Id.is_in(ids.to_vec()))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let unknown: Vec<&str> = ids
        .iter()
        .map(String::as_str)
        .filter(|id| !found.iter().any(|f| f == id))
        .collect();
    if unknown.is_empty() {
        return Ok(());
    }
    Err(MailError::bad_request(format!(
        "Unknown mail account: {}",
        unknown.join(", ")
    )))
}

fn master_db(state: &MailState, caller: &Caller) -> MailResult<PgPool> {
    caller.bindings.master(state).ok_or_else(|| {
        tracing::error!("[mail-groups] no master database");
        MailError::api(ApiError::internal())
    })
}

/// Whether an active registry row of `email` stops this group having it.
/// Another workspace's row always does. In this workspace a mailbox's row
/// whose mailbox is gone is stale (deleting a mailbox leaves it) and is taken
/// over; every other row (a live mailbox, a helpdesk or accounting inbox,
/// another group) is held.
async fn registry_holds(
    caller: &Caller,
    master: &PgPool,
    email: &str,
    own_id: Option<&str>,
) -> Result<bool, DbErr> {
    let rows: Vec<(String, Option<String>)> = registry::Entity::find()
        .select_only()
        .columns([registry::Column::AccountId, registry::Column::WorkspaceId])
        .filter(registry::Column::Email.eq(email))
        .filter(registry::Column::IsActive.eq(true))
        .into_tuple()
        .all(&orm(master))
        .await?;
    for (account_id, workspace_id) in rows {
        if Some(account_id.as_str()) == own_id {
            continue;
        }
        if workspace_id.as_deref() != Some(caller.workspace_id.as_str()) {
            return Ok(true);
        }
        let mailbox_row = account_id.starts_with("mail_") && !is_group_account_id(&account_id);
        if !mailbox_row {
            return Ok(true);
        }
        let live: Option<String> = mail_accounts::Entity::find_by_id(account_id)
            .select_only()
            .column(mail_accounts::Column::Id)
            .filter(mail_accounts::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&caller.db))
            .await?;
        if live.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The address can be this group's: a domain the workspace may have
/// mailboxes on (the checks `POST /mail-accounts` runs), a name that is not
/// reserved on the free WeldMail subdomain, and nobody holding it already
/// (409).
async fn assert_address_usable(
    state: &MailState,
    caller: &Caller,
    master: &PgPool,
    email: &str,
    own_id: Option<&str>,
) -> MailResult<Option<PendingDns>> {
    let Some(domain) = domain_of(email) else {
        return Err(MailError::bad_request("Invalid email address"));
    };
    let org = caller.org()?.to_owned();
    assert_weldmail_domain_allowed(state, caller, &org, domain).await?;
    if is_shared_weldmail_domain(domain) && email.split('@').next().is_some_and(is_reserved) {
        return Err(MailError::bad_request("This address is reserved"));
    }
    let taken = || MailError::conflict(format!("The address {email} is already in use"));
    let mailbox: Option<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Id)
        .filter(sea_orm::ExprTrait::eq(
            Expr::from(Func::lower(Expr::col((
                mail_accounts::Entity,
                mail_accounts::Column::Email,
            )))),
            email,
        ))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    if mailbox.is_some() {
        return Err(taken());
    }
    let mut groups = mail_groups::Entity::find()
        .select_only()
        .column(mail_groups::Column::Id)
        .filter(mail_groups::Column::Email.eq(email))
        .filter(mail_groups::Column::DeletedAt.is_null());
    if let Some(own) = own_id {
        groups = groups.filter(mail_groups::Column::Id.ne(own));
    }
    let group: Option<String> = groups.into_tuple().one(&orm(&caller.db)).await?;
    if group.is_some() {
        return Err(taken());
    }
    if registry_holds(caller, master, email, own_id).await? {
        return Err(taken());
    }
    ensure_managed_domain(state, caller, domain, OffsetDateTime::now_utc()).await
}

/// The group's registry row: the address under the group's id, active as
/// the group is.
async fn write_registry(
    caller: &Caller,
    master: &PgPool,
    group_id: &str,
    email: &str,
    active: bool,
) -> Result<(), DbErr> {
    if !mail_addresses::register(master, email, &caller.workspace_id, group_id, utc_now()).await? {
        return Err(DbErr::Custom(format!(
            "{email} is registered to another workspace"
        )));
    }
    if !active {
        deactivate_registry(master, group_id, email).await?;
    }
    Ok(())
}

/// Switch the group's registry row for `email` off, so the address is
/// refused at RCPT.
async fn deactivate_registry(master: &PgPool, group_id: &str, email: &str) -> Result<(), DbErr> {
    registry::Entity::update_many()
        .col_expr(registry::Column::IsActive, Expr::value(false))
        .col_expr(registry::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(registry::Column::Email.eq(email))
        .filter(registry::Column::AccountId.eq(group_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// What the entity events carry.
fn event_data(group: &Value) -> Value {
    json!({
        "id": group["id"],
        "name": group["name"],
        "email": group["email"],
        "memberCount": group["memberAccountIds"].as_array().map_or(0, Vec::len),
        "isActive": group["isActive"],
    })
}

/// `GET /`: the live groups by name, or those a mailbox belongs to.
async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    let account = match validate_query(raw.as_deref(), |issues, q| {
        issues
            .text(q, "accountId", Presence::Optional, Some(1), Some(30))
            .into_option()
    }) {
        Ok(account) => account,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let mut scope = Condition::all().add(mail_groups::Column::DeletedAt.is_null());
        if let Some(account) = account {
            scope = scope.add(PgExpr::contains(
                Expr::col(mail_groups::Column::MemberAccountIds),
                Expr::value(json!([account])),
            ));
        }
        let rows = mail_groups::Entity::find()
            .filter(scope)
            .order_by_asc(mail_groups::Column::Name)
            .order_by_asc(mail_groups::Column::Id)
            .all(&orm(&caller.db))
            .await?;
        let data = rows.into_iter().map(js).collect::<Result<Vec<_>, _>>()?;
        Ok(Data(data).into_response())
    }
    .await;
    answer(result, "Failed to list mail groups")
}

/// `GET /:id`.
async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    let result = async {
        match live_group(&caller, &id).await? {
            Some(row) => Ok(Data(js(row)?).into_response()),
            None => Err(MailError::not_found("Mail group", Some(&id))),
        }
    }
    .await;
    answer(result, "Failed to fetch mail group")
}

/// The unique index of live addresses, hit: someone took it meanwhile (409).
fn address_taken_or(error: DbErr, email: &str) -> MailError {
    if weldsuite_db::is_unique_violation(&error) {
        MailError::conflict(format!("The address {email} is already in use"))
    } else {
        MailError::from(error)
    }
}

/// `POST /`.
async fn create(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, body| {
        read_group(issues, body, false)
    }) {
        Ok(data) => data,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let email = data.email.clone().unwrap_or_default();
        let members = data.member_account_ids.clone().unwrap_or_default();
        assert_members_exist(&caller, &members).await?;
        if let Some(limits) = MailLimits::load(&state, &caller).await? {
            limits.room_for_address(&caller).await?;
        }
        let master = master_db(&state, &caller)?;
        let dns = assert_address_usable(&state, &caller, &master, &email, None).await?;

        let id = generate_id(GROUP_ID_PREFIX);
        let active = data.is_active.unwrap_or(true);
        let at = utc_now();
        mail_groups::Entity::insert(mail_groups::ActiveModel {
            id: Set(id.clone()),
            name: Set(data.name.clone().unwrap_or_default()),
            email: Set(email.clone()),
            description: Set(data
                .description
                .as_set()
                .filter(|text| !text.is_empty())
                .cloned()),
            member_account_ids: Set(json!(members)),
            allow_send_as: Set(data.allow_send_as.unwrap_or(true)),
            is_active: Set(active),
            created_by: Set(Some(caller.user_id.clone()).filter(|user| !user.is_empty())),
            created_at: Set(at),
            updated_at: Set(at),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await
        .map_err(|error| address_taken_or(error, &email))?;
        if let Err(error) = write_registry(&caller, &master, &id, &email, active).await {
            // Without its registry row the group would receive nothing.
            let undo = mail_groups::Entity::delete_by_id(id.clone())
                .exec(&orm(&caller.db))
                .await;
            if let Err(undo) = undo {
                tracing::error!(%undo, group = %id, "[mail-groups] could not undo a group");
            }
            return Err(error.into());
        }
        let row = live_group(&caller, &id)
            .await?
            .ok_or_else(|| DbErr::RecordNotFound(format!("mail group {id}")))?;
        let row = js(row)?;
        caller.publish(&state, MAIL_GROUP_CREATED, &id, &event_data(&row));
        if let Some(dns) = dns {
            dns.publish(&state, &caller).await;
        }
        Ok(Created(row).into_response())
    }
    .await;
    answer(result, "Failed to create mail group")
}

/// `PATCH /:id`.
async fn update(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, body| {
        read_group(issues, body, true)
    }) {
        Ok(data) => data,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let Some(existing) = live_group(&caller, &id).await? else {
            return Err(MailError::not_found("Mail group", Some(&id)));
        };
        if let Some(members) = &data.member_account_ids {
            assert_members_exist(&caller, members).await?;
        }
        let master = master_db(&state, &caller)?;
        let new_email = data.email.clone().filter(|email| *email != existing.email);
        let dns = match &new_email {
            Some(email) => {
                assert_address_usable(&state, &caller, &master, email, Some(&id)).await?
            }
            None => None,
        };
        let email = new_email.clone().unwrap_or_else(|| existing.email.clone());
        let active = data.is_active.unwrap_or(existing.is_active);

        let mut write = mail_groups::Entity::update_many()
            .col_expr(mail_groups::Column::UpdatedAt, Expr::value(utc_now()));
        if let Some(name) = &data.name {
            write = write.col_expr(mail_groups::Column::Name, Expr::value(name.clone()));
        }
        if new_email.is_some() {
            write = write.col_expr(mail_groups::Column::Email, Expr::value(email.clone()));
        }
        match &data.description {
            Field::Set(text) => {
                write = write.col_expr(
                    mail_groups::Column::Description,
                    Expr::value(Some(text.clone()).filter(|t| !t.is_empty())),
                );
            }
            Field::Null => {
                write = write.col_expr(
                    mail_groups::Column::Description,
                    Expr::value(Option::<String>::None),
                );
            }
            Field::Absent => {}
        }
        if let Some(members) = &data.member_account_ids {
            write = write.col_expr(
                mail_groups::Column::MemberAccountIds,
                Expr::value(json!(members)),
            );
        }
        if let Some(allow) = data.allow_send_as {
            write = write.col_expr(mail_groups::Column::AllowSendAs, Expr::value(allow));
        }
        if let Some(active) = data.is_active {
            write = write.col_expr(mail_groups::Column::IsActive, Expr::value(active));
        }
        write
            .filter(mail_groups::Column::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| address_taken_or(error, &email))?;
        if new_email.is_some() {
            deactivate_registry(&master, &id, &existing.email).await?;
        }
        if new_email.is_some() || data.is_active.is_some() {
            write_registry(&caller, &master, &id, &email, active).await?;
        }
        let row = live_group(&caller, &id)
            .await?
            .ok_or_else(|| DbErr::RecordNotFound(format!("mail group {id}")))?;
        let row = js(row)?;
        caller.publish(&state, MAIL_GROUP_UPDATED, &id, &event_data(&row));
        if let Some(dns) = dns {
            dns.publish(&state, &caller).await;
        }
        Ok(Data(row).into_response())
    }
    .await;
    answer(result, "Failed to update mail group")
}

/// `DELETE /:id`: a soft delete; the registry row is deactivated.
async fn remove(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some(existing) = live_group(&caller, &id).await? else {
            return Err(MailError::not_found("Mail group", Some(&id)));
        };
        let master = master_db(&state, &caller)?;
        let at = utc_now();
        mail_groups::Entity::update_many()
            .col_expr(mail_groups::Column::DeletedAt, Expr::value(at))
            .col_expr(mail_groups::Column::UpdatedAt, Expr::value(at))
            .filter(mail_groups::Column::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await?;
        deactivate_registry(&master, &id, &existing.email).await?;
        caller.publish(&state, MAIL_GROUP_DELETED, &id, &event_data(&js(existing)?));
        Ok(NoContent.into_response())
    }
    .await;
    answer(result, "Failed to delete mail group")
}

/// The mailbox `account_id` is gone: take it out of every group it was a
/// member of. A group left without members stays (it delivers nowhere until
/// someone adds a mailbox).
pub(crate) async fn forget_member(
    state: &MailState,
    caller: &Caller,
    account_id: &str,
) -> Result<(), DbErr> {
    let groups = mail_groups::Entity::find()
        .filter(mail_groups::Column::DeletedAt.is_null())
        .filter(PgExpr::contains(
            Expr::col(mail_groups::Column::MemberAccountIds),
            Expr::value(json!([account_id])),
        ))
        .all(&orm(&caller.db))
        .await?;
    for group in groups {
        let kept: Vec<String> = member_ids(&group.member_account_ids)
            .into_iter()
            .filter(|member| member != account_id)
            .collect();
        mail_groups::Entity::update_many()
            .col_expr(
                mail_groups::Column::MemberAccountIds,
                Expr::value(json!(kept)),
            )
            .col_expr(mail_groups::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(mail_groups::Column::Id.eq(&group.id))
            .exec(&orm(&caller.db))
            .await?;
        let row = js(mail_groups::Model {
            member_account_ids: json!(kept),
            ..group.clone()
        })?;
        caller.publish(state, MAIL_GROUP_UPDATED, &group.id, &event_data(&row));
    }
    Ok(())
}

/// Whether a live group holds `email` (a mailbox may not take its address).
pub(crate) async fn group_holds(caller: &Caller, email: &str) -> Result<bool, DbErr> {
    let found: Option<String> = mail_groups::Entity::find()
        .select_only()
        .column(mail_groups::Column::Id)
        .filter(mail_groups::Column::Email.eq(email.trim().to_lowercase()))
        .filter(mail_groups::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    Ok(found.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn member_ids_must_be_distinct() {
        let ids = |list: &[&str]| list.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
        assert!(distinct(&ids(&["mail_a", "mail_b"])));
        assert!(!distinct(&ids(&["mail_a", "mail_b", "mail_a"])));
        assert!(distinct(&[]));
    }

    #[test]
    fn the_domain_is_what_follows_the_last_at() {
        assert_eq!(domain_of("info@weldsuite.eu"), Some("weldsuite.eu"));
        assert_eq!(domain_of("nobody"), None);
    }

    #[test]
    fn a_group_reads_back_without_its_delete_marker() {
        let at = time::PrimitiveDateTime::MIN;
        let row = js(mail_groups::Model {
            id: "mgrp_1".to_owned(),
            name: "Info".to_owned(),
            email: "info@acme.test".to_owned(),
            description: None,
            member_account_ids: json!(["mail_a"]),
            allow_send_as: true,
            is_active: true,
            created_by: Some("user_1".to_owned()),
            created_at: at,
            updated_at: at,
            deleted_at: None,
        })
        .expect("serializes");
        assert!(row.get("deletedAt").is_none());
        assert_eq!(row["memberAccountIds"], json!(["mail_a"]));
        assert_eq!(row["allowSendAs"], json!(true));
        assert_eq!(event_data(&row)["memberCount"], json!(1));
    }
}
