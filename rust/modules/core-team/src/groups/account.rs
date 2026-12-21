//! `/api/account` (`app-api/src/routes/account`): self-service account
//! deletion (Google Play / GDPR), behind the session only: a user with no
//! workspace must still be able to delete their account.
//!
//! - `GET /deletion-status`: what deleting would remove, what blocks it.
//! - `POST /delete`: refused (409) while the caller is the only admin of a
//!   workspace that still has other members; otherwise each workspace they
//!   are alone in has its organization deleted at the identity provider and
//!   is marked deleted, whatever the provider answers, so the teardown and
//!   the object purge reach it; then the user is deleted at the provider and
//!   their master rows are cleaned up directly (the provider's webhooks
//!   repeat it).
//!
//! Master database only; no entity events.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, DatabaseConnection, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect,
    RelationDef,
};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::Data;
use weldsuite_kit::validation::json_body;
use weldsuite_ports::{Identity, with_identity};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{user_workspaces, users, workspaces};

use super::zod_issues::{ZodIssues, object};
use crate::{AccountCaller, CoreTeamState, TeamError, TeamResult, answer};

/// `DELETE_ACCOUNT_CONFIRMATION`: what the user types to confirm.
const CONFIRMATION: &str = "DELETE";

pub(crate) fn router() -> Router<CoreTeamState> {
    Router::new()
        .route("/deletion-status", get(deletion_status))
        .route("/delete", post(delete_account))
}

/// `AccountDeletionStatus`.
struct DeletionStatus {
    blockers: Vec<Value>,
    /// `(workspaceId, name)`.
    to_delete: Vec<(String, String)>,
}

impl DeletionStatus {
    fn json(&self) -> Value {
        json!({
            "canDelete": self.blockers.is_empty(),
            "blockers": self.blockers,
            "workspacesToDelete": self
                .to_delete
                .iter()
                .map(|(id, name)| json!({ "workspaceId": id, "name": name }))
                .collect::<Vec<_>>(),
        })
    }
}

/// `innerJoin(workspaces, eq(userWorkspaces.workspaceId, workspaces.id))`.
fn membership_workspace() -> RelationDef {
    user_workspaces::Entity::belongs_to(workspaces::Entity)
        .from(user_workspaces::Column::WorkspaceId)
        .to(workspaces::Column::Id)
        .into()
}

async fn compute_deletion_status(db: &PgPool, user_id: &str) -> Result<DeletionStatus, DbErr> {
    let db = orm(db);
    let memberships: Vec<(String, String, String)> = user_workspaces::Entity::find()
        .select_only()
        .columns([
            user_workspaces::Column::WorkspaceId,
            user_workspaces::Column::Role,
        ])
        .column(workspaces::Column::Name)
        .join(JoinType::InnerJoin, membership_workspace())
        .filter(user_workspaces::Column::UserId.eq(user_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(workspaces::Column::IsActive.eq(true))
        .into_tuple()
        .all(&db)
        .await?;

    let mut blockers = Vec::new();
    let mut to_delete = Vec::new();
    if memberships.is_empty() {
        return Ok(DeletionStatus {
            blockers,
            to_delete,
        });
    }
    let ids: Vec<String> = memberships.iter().map(|m| m.0.clone()).collect();
    let others: Vec<(String, String)> = user_workspaces::Entity::find()
        .select_only()
        .columns([
            user_workspaces::Column::WorkspaceId,
            user_workspaces::Column::Role,
        ])
        .filter(user_workspaces::Column::WorkspaceId.is_in(ids))
        .filter(user_workspaces::Column::UserId.ne(user_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .into_tuple()
        .all(&db)
        .await?;

    for (workspace_id, role, name) in memberships {
        let other_roles: Vec<&str> = others
            .iter()
            .filter(|(id, _)| *id == workspace_id)
            .map(|(_, role)| role.as_str())
            .collect();
        if other_roles.is_empty() {
            to_delete.push((workspace_id, name));
            continue;
        }
        let other_admin = other_roles.contains(&"org:admin");
        if role == "org:admin" && !other_admin {
            blockers.push(json!({
                "workspaceId": workspace_id,
                "name": name,
                "reason": "sole_admin_with_members",
                "otherMemberCount": other_roles.len(),
            }));
        }
    }
    Ok(DeletionStatus {
        blockers,
        to_delete,
    })
}

async fn deletion_status(State(state): State<CoreTeamState>, caller: AccountCaller) -> Response {
    match compute_deletion_status(&caller.master(&state), &caller.user_id).await {
        Ok(status) => Data(status.json()).into_response(),
        Err(error) => {
            TeamError::internal("Failed to compute account deletion status", error).respond()
        }
    }
}

/// `deleteAccountInput`: `{ confirmation: z.literal('DELETE') }`.
fn read_confirmation(headers: &HeaderMap, body: &Bytes) -> TeamResult<()> {
    let content_type = headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body)
        .map_err(|bad| TeamError::Response(Box::new(bad.into_response())))?;
    let mut issues = ZodIssues::default();
    if let Some(fields) = object(&mut issues, &body) {
        let value = fields.get("confirmation");
        if value.and_then(Value::as_str) != Some(CONFIRMATION) {
            // `received` is left out of the JSON when the field is missing.
            let mut issue = json!({
                "code": "invalid_literal",
                "expected": CONFIRMATION,
                "path": ["confirmation"],
                "message": format!("Invalid literal value, expected \"{CONFIRMATION}\""),
            });
            if let Some(value) = value {
                issue["received"] = value.clone();
            }
            issues.push(issue);
        }
    }
    issues.finish()
}

async fn delete_account(
    State(state): State<CoreTeamState>,
    caller: AccountCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(run_delete(&state, &caller, &headers, &body).await)
}

async fn run_delete(
    state: &CoreTeamState,
    caller: &AccountCaller,
    headers: &HeaderMap,
    body: &Bytes,
) -> TeamResult<Response> {
    read_confirmation(headers, body)?;
    let master = caller.master(state);
    let db = orm(&master);
    let failed =
        |error: &dyn std::fmt::Display| TeamError::internal("Failed to delete account", error);

    let status = compute_deletion_status(&master, &caller.user_id)
        .await
        .map_err(|e| failed(&e))?;
    if !status.blockers.is_empty() {
        let body = json!({
            "error": {
                "code": "CONFLICT",
                "message": "You are the only admin of a workspace that still has other members. Transfer ownership or remove the members before deleting your account.",
                "details": { "blockers": status.blockers },
            },
        });
        return Ok((StatusCode::CONFLICT, axum::Json(body)).into_response());
    }

    let identity = caller.identity(state);
    for (workspace_id, _) in &status.to_delete {
        let row: Option<Option<String>> = workspaces::Entity::find_by_id(workspace_id)
            .select_only()
            .column(workspaces::Column::ClerkOrgId)
            .into_tuple()
            .one(&db)
            .await
            .map_err(|e| failed(&e))?;
        if let Some(org) = row.flatten().filter(|org| !org.is_empty()) {
            delete_organization(identity.as_ref(), workspace_id, &org).await;
        }
        mark_deleted(&db, workspace_id)
            .await
            .map_err(|e| failed(&e))?;
    }

    // Removes credentials, sessions and the remaining memberships.
    with_identity(identity.as_ref(), |i| i.delete_user(&caller.user_id))
        .await
        .map_err(|e| failed(&e))?;

    let cleared = || Expr::value(Option::<String>::None);
    users::Entity::update_many()
        .col_expr(users::Column::IsActive, Expr::value(false))
        .col_expr(
            users::Column::Email,
            Expr::value(format!("{}@deleted.weldsuite.org", caller.user_id)),
        )
        .col_expr(users::Column::FirstName, cleared())
        .col_expr(users::Column::LastName, cleared())
        .col_expr(users::Column::ImageUrl, cleared())
        .col_expr(users::Column::Phone, cleared())
        .col_expr(users::Column::Nickname, cleared())
        .col_expr(users::Column::JobTitle, cleared())
        .col_expr(users::Column::Bio, cleared())
        .col_expr(users::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(users::Column::Id.eq(&caller.user_id))
        .exec(&db)
        .await
        .map_err(|e| failed(&e))?;
    user_workspaces::Entity::delete_many()
        .filter(user_workspaces::Column::UserId.eq(&caller.user_id))
        .exec(&db)
        .await
        .map_err(|e| failed(&e))?;

    Ok(Data(json!({ "deleted": true })).into_response())
}

/// Deletes the workspace's organization at the identity provider. One the
/// provider no longer knows is already gone. Any other failure is logged and
/// leaves the organization at the provider, with no member once the user is
/// deleted; the workspace is deleted all the same.
async fn delete_organization(identity: Option<&Arc<dyn Identity>>, workspace_id: &str, org: &str) {
    match with_identity(identity, |i| i.delete_organization(org)).await {
        Ok(()) => {}
        Err(error) if error.is_not_found() => {}
        Err(error) => tracing::error!(
            %error,
            workspace_id,
            org,
            "account: deleting the organization failed; it is left at the identity provider"
        ),
    }
}

/// `deleted_at` (an earlier stamp kept), inactive, and no memberships left,
/// pending ones included: what deleting the workspace in its settings or at
/// the provider does. The database teardown and the object purge
/// (`workspace-teardown`) take deleted workspaces from here.
async fn mark_deleted(db: &DatabaseConnection, workspace_id: &str) -> Result<(), DbErr> {
    let stamp = utc_now();
    workspaces::Entity::update_many()
        .col_expr(workspaces::Column::IsActive, Expr::value(false))
        .col_expr(
            workspaces::Column::DeletedAt,
            Func::coalesce([Expr::col(workspaces::Column::DeletedAt), Expr::value(stamp)]).into(),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::value(stamp))
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(db)
        .await?;
    user_workspaces::Entity::delete_many()
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .exec(db)
        .await?;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::disallowed_methods, reason = "test fixtures")]
mod tests {
    use weldsuite_ports::{IdentityCall, MemoryIdentity, Organization};

    use super::*;

    fn state(master: &PgPool, identity: &Arc<MemoryIdentity>) -> CoreTeamState {
        CoreTeamState {
            events: weldsuite_events::EntityEventPublisher::new(
                None,
                weldsuite_events::TaskTracker::new(),
            ),
            realtime: None,
            cache: None,
            files: None,
            master: master.clone(),
            workspaces: Arc::new(weldsuite_db::Workspaces::new(
                master.clone(),
                weldsuite_db::Keyring::default(),
                weldsuite_db::WorkspaceConfig::default(),
            )),
            identity: Some(Arc::clone(identity) as Arc<dyn weldsuite_ports::Identity>),
            plan_seat_limits: true,
        }
    }

    async fn clean(master: &PgPool) {
        sqlx::raw_sql(
            r"delete from user_workspaces where id like 'uw_acd_%';
              delete from workspaces where id like 'ws_acd_%';
              delete from users where id like 'user_acd%';",
        )
        .execute(master)
        .await
        .expect("clean");
    }

    /// Every workspace the user is alone in is deleted with the account,
    /// whatever the identity provider answers about its organization: one it
    /// deletes, one it no longer knows, and one with no organization id all
    /// get `deleted_at`, so the database teardown and the object purge reach
    /// them, and lose their memberships, pending ones included. A workspace
    /// with another member stays. Runs when `WELDSUITE_TEST_MASTER_URL` is
    /// set.
    #[tokio::test]
    async fn every_workspace_the_user_is_alone_in_is_deleted() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&url, 2).expect("master pool");
        clean(&master).await;
        sqlx::raw_sql(
            r"insert into users (id, email) values
                  ('user_acd', 'acd@delete.test'),
                  ('user_acd_other', 'other@delete.test'),
                  ('user_acd_invitee', 'invitee@delete.test');
              insert into workspaces (id, clerk_org_id, name, slug) values
                  ('ws_acd_kept', 'org_acd_kept', 'Kept', 'acd-kept'),
                  ('ws_acd_gone', 'org_acd_gone', 'Gone', 'acd-gone'),
                  ('ws_acd_none', null, 'None', 'acd-none'),
                  ('ws_acd_shared', 'org_acd_shared', 'Shared', 'acd-shared');
              insert into user_workspaces (id, user_id, workspace_id, role, status) values
                  ('uw_acd_1', 'user_acd', 'ws_acd_kept', 'org:admin', 'ACTIVE'),
                  ('uw_acd_2', 'user_acd', 'ws_acd_gone', 'org:admin', 'ACTIVE'),
                  ('uw_acd_3', 'user_acd', 'ws_acd_none', 'org:admin', 'ACTIVE'),
                  ('uw_acd_4', 'user_acd', 'ws_acd_shared', 'org:member', 'ACTIVE'),
                  ('uw_acd_5', 'user_acd_other', 'ws_acd_shared', 'org:admin', 'ACTIVE'),
                  ('uw_acd_6', 'user_acd_invitee', 'ws_acd_gone', 'org:member', 'PENDING');",
        )
        .execute(&master)
        .await
        .expect("seed");
        let organization = |id: &str| Organization {
            id: id.to_owned(),
            name: id.to_owned(),
            ..Organization::default()
        };
        // The provider has no `org_acd_gone`: deleting it answers 404.
        let identity = Arc::new(
            MemoryIdentity::new()
                .with_organization(organization("org_acd_kept"))
                .with_organization(organization("org_acd_shared")),
        );
        let state = state(&master, &identity);
        let mut headers = HeaderMap::new();
        headers.insert(
            http::header::CONTENT_TYPE,
            http::HeaderValue::from_static("application/json"),
        );
        let body = Bytes::from(json!({ "confirmation": "DELETE" }).to_string());

        let response = answer(
            run_delete(
                &state,
                &AccountCaller::for_test("user_acd"),
                &headers,
                &body,
            )
            .await,
        );
        assert_eq!(response.status(), StatusCode::OK);

        let workspaces: Vec<(String, bool, bool)> = sqlx::query_as(
            "select id, is_active, deleted_at is not null from workspaces
             where id like 'ws_acd_%' order by id",
        )
        .fetch_all(&master)
        .await
        .expect("workspaces");
        let deleted = |id: &str| (id.to_owned(), false, true);
        assert_eq!(
            workspaces,
            [
                deleted("ws_acd_gone"),
                deleted("ws_acd_kept"),
                deleted("ws_acd_none"),
                ("ws_acd_shared".to_owned(), true, false),
            ]
        );
        let memberships: Vec<String> =
            sqlx::query_scalar("select id from user_workspaces where id like 'uw_acd_%'")
                .fetch_all(&master)
                .await
                .expect("memberships");
        assert_eq!(memberships, ["uw_acd_5"]);
        // Both organizations asked for (in no set order), then the user.
        let calls = identity.calls();
        assert_eq!(calls.len(), 3, "{calls:?}");
        for org in ["org_acd_gone", "org_acd_kept"] {
            let call = IdentityCall::DeleteOrganization(org.to_owned());
            assert!(calls.contains(&call), "{calls:?}");
        }
        assert_eq!(
            calls.last(),
            Some(&IdentityCall::DeleteUser("user_acd".to_owned()))
        );
        assert!(identity.organization_now("org_acd_kept").is_none());
        assert!(identity.organization_now("org_acd_shared").is_some());
        clean(&master).await;
    }
}
