//! `bound.subscribe` and `bound.unsubscribe`: WeldBound's signup and opt-out
//! as workflow steps, as the workflow's owner (CONN-004).
//!
//! Both go through `weldsuite_bound_domain`, the same consent log every other
//! signup path writes (source `connect`, the run as `source_id`, the owner as
//! the actor). A subscribe is a double opt-in unless the step says otherwise,
//! needs a note on how consent was given (kept in the log), and publishes
//! `bound_subscription.subscribed` for the rows that are confirmed at once;
//! a pending one is announced by its confirmation. The owner needs
//! `bound_contacts:create` (subscribe) or `bound_contacts:update`
//! (unsubscribe) in WeldBound, and the workspace needs WeldBound installed.
//!
//! A refusal (no permission, a bad address, an unknown topic) fails the step
//! without retrying: asking again cannot change the answer.

use std::sync::OnceLock;

use sea_orm::sea_query::Func;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_bound_domain::config::BoundConfig;
use weldsuite_bound_domain::consent::{self, Actor, Evidence, Source, subscription_event_data};
use weldsuite_bound_domain::email::normalize_email;
use weldsuite_bound_domain::signup::{SignupError, SignupInput, signup};
use weldsuite_catalogs::entity_events::{
    BOUND_SUBSCRIPTION_SUBSCRIBED, BOUND_SUBSCRIPTION_UNSUBSCRIBED,
};
use weldsuite_db::{TenantPermissionQueries, orm};
use weldsuite_events::{EntityEvent, EventContext, EventSource, EventType};
use weldsuite_permissions::{AppCheckMode, check_app_permission, resolve_effective_permissions};
use weldsuite_schema::tenant::{bound_subscriptions, workspace_installed_apps};

use super::records::{is_email_address, optional_text, workflow_actor};
use super::{ActionCtx, ActionError, ActionResult};

/// The install's WeldBound settings (link domain, key, the marketing pool),
/// read from the environment once.
fn marketing() -> &'static BoundConfig {
    static CONFIG: OnceLock<BoundConfig> = OnceLock::new();
    CONFIG.get_or_init(BoundConfig::from_env)
}

/// The workflow's owner and what they may do, checked as they are now.
struct Owner {
    workspace_id: String,
    user_id: String,
    chain_depth: u32,
}

async fn authorize(
    ctx: &ActionCtx<'_>,
    permission: &str,
    doing: &str,
) -> Result<Owner, ActionError> {
    let actor = workflow_actor(ctx)?;
    let user_id = actor["ownerUserId"].as_str().unwrap_or_default().to_owned();
    let workspace_id = actor["workspaceId"].as_str().unwrap_or_default().to_owned();
    let installed: Option<String> = workspace_installed_apps::Entity::find()
        .select_only()
        .column(workspace_installed_apps::Column::Id)
        .filter(workspace_installed_apps::Column::AppCode.eq("weldbound"))
        .filter(workspace_installed_apps::Column::IsActive.eq(true))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(ctx.db))
        .await
        .map_err(|error| ActionError::plain(&error.to_string()))?;
    if installed.is_none() {
        return Err(ActionError::fatal(
            "WeldBound is not installed in this workspace",
        ));
    }
    let queries = TenantPermissionQueries::new(ctx.db.clone());
    let resolved = resolve_effective_permissions(&queries, &user_id)
        .await
        .map_err(|error| ActionError::plain(&error.to_string()))?;
    if resolved.role.is_empty() {
        return Err(ActionError::fatal(
            "The workflow's owner is no longer a member of this workspace, so it can't act for them",
        ));
    }
    let in_app = check_app_permission(&resolved, permission, Some("weldbound"));
    let elsewhere = in_app.mode == AppCheckMode::App
        && check_app_permission(&resolved, permission, None).allowed;
    let app_enforce = ctx
        .deps
        .env
        .get("PERMISSIONS_APP_ENFORCE")
        .is_some_and(|v| v == "true");
    if !(in_app.allowed || (elsewhere && !app_enforce)) {
        return Err(ActionError::fatal(&format!(
            "The workflow's owner doesn't have permission to {doing} ({permission})"
        )));
    }
    Ok(Owner {
        workspace_id,
        user_id,
        chain_depth: u32::try_from(ctx.info.chain_depth).unwrap_or(0),
    })
}

/// A `bound_subscription` event as the owner, with the run's chain depth so
/// the workflows it starts cannot retrigger this one forever.
async fn publish(
    ctx: &ActionCtx<'_>,
    owner: &Owner,
    event: impl Into<EventType>,
    row: &bound_subscriptions::Model,
) {
    let entity = EntityEvent::new(event, &row.id, subscription_event_data(row))
        .with_workflow_depth(owner.chain_depth);
    let context = EventContext::new(&owner.workspace_id, &owner.user_id, EventSource::System);
    ctx.deps.events.publish_and_wait(&context, entity).await;
}

fn evidence(ctx: &ActionCtx<'_>, owner: &Owner, note: Option<String>) -> Evidence {
    Evidence {
        source: Source::Connect,
        source_id: Some(ctx.info.execution_id.clone()),
        consent_text: None,
        ip: None,
        user_agent: None,
        actor: Actor::Member(owner.user_id.clone()),
        note,
    }
}

fn email_input(inputs: &Map<String, Value>) -> Result<String, ActionError> {
    let email = optional_text(inputs.get("email"))
        .ok_or_else(|| ActionError::fatal("A subscriber needs an email address"))?;
    if !is_email_address(&email) {
        return Err(ActionError::fatal(&format!(
            "Email \"{email}\" is not valid"
        )));
    }
    Ok(email)
}

/// `bound.subscribe`: subscribe an address to a topic (the default topic when
/// none is chosen).
pub(super) async fn subscribe(inputs: &Map<String, Value>, ctx: &ActionCtx<'_>) -> ActionResult {
    let email = email_input(inputs)?;
    let note = optional_text(inputs.get("consentNote")).ok_or_else(|| {
        ActionError::fatal("Describe how this person gave consent (the consent note)")
    })?;
    let owner = authorize(
        ctx,
        "bound_contacts:create",
        "subscribe contacts to WeldBound",
    )
    .await?;
    let topic_ids: Vec<String> = optional_text(inputs.get("topicId")).into_iter().collect();
    let first_name = optional_text(inputs.get("firstName"));
    let last_name = optional_text(inputs.get("lastName"));
    let evidence = evidence(ctx, &owner, Some(note));
    let input = SignupInput {
        email: &email,
        first_name: first_name.as_deref(),
        last_name: last_name.as_deref(),
        topic_ids: &topic_ids,
        double_opt_in: inputs.get("doubleOptIn") != Some(&Value::Bool(false)),
        evidence: &evidence,
    };
    let result = match signup(ctx.db, marketing(), &owner.workspace_id, input).await {
        Ok(result) => result,
        Err(SignupError::Invalid(message)) => return Err(ActionError::fatal(&message)),
        Err(SignupError::Db(error)) => return Err(ActionError::plain(&error.to_string())),
    };
    for row in &result.subscribed {
        publish(ctx, &owner, BOUND_SUBSCRIPTION_SUBSCRIBED, row).await;
    }
    let status = if result.suppressed {
        "suppressed"
    } else if !result.subscribed.is_empty() {
        "subscribed"
    } else if !result.pending.is_empty() {
        "pending"
    } else {
        "already_subscribed"
    };
    Ok(json!({
        "status": status,
        "personId": result.person_id,
        "email": email,
        "subscribed": result.subscribed.len(),
        "pending": result.pending.len(),
        "alreadySubscribed": result.already.len(),
        "confirmationSent": result.confirmation_sent,
    }))
}

/// `bound.unsubscribe`: end the address's subscription to a topic, or to
/// every topic when none is chosen. An address that never subscribed is not
/// an error.
pub(super) async fn unsubscribe(inputs: &Map<String, Value>, ctx: &ActionCtx<'_>) -> ActionResult {
    let email = email_input(inputs)?;
    let owner = authorize(
        ctx,
        "bound_contacts:update",
        "unsubscribe contacts in WeldBound",
    )
    .await?;
    let topic_id = optional_text(inputs.get("topicId"));
    let normalized = normalize_email(&email);
    let people: Vec<String> = bound_subscriptions::Entity::find()
        .select_only()
        .column(bound_subscriptions::Column::PersonId)
        .distinct()
        .filter(sea_orm::ExprTrait::eq(
            sea_orm::sea_query::Expr::from(Func::lower(sea_orm::sea_query::Expr::col(
                bound_subscriptions::Column::Email,
            ))),
            normalized.as_str(),
        ))
        .into_tuple()
        .all(&orm(ctx.db))
        .await
        .map_err(|error| ActionError::plain(&error.to_string()))?;
    let evidence = evidence(
        ctx,
        &owner,
        Some("Unsubscribed by a WeldConnect workflow".to_owned()),
    );
    let mut changed = 0_usize;
    for person_id in &people {
        let rows = consent::unsubscribe(
            ctx.db,
            person_id,
            topic_id.as_deref(),
            Some("Unsubscribed by a workflow"),
            &evidence,
        )
        .await
        .map_err(|error| ActionError::plain(&error.to_string()))?;
        for row in &rows {
            publish(ctx, &owner, BOUND_SUBSCRIPTION_UNSUBSCRIBED, row).await;
        }
        changed += rows.len();
    }
    Ok(json!({
        "status": if changed == 0 { "not_subscribed" } else { "unsubscribed" },
        "email": email,
        "unsubscribed": changed,
    }))
}
