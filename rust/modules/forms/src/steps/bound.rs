//! Step `bound` (ADR BOUND, plan `weldbound.md` "Signup paths"): per enabled
//! `bound` integration, as the member who set it up: subscribe the respondent
//! to the chosen WeldBound topics, but only when they ticked the consent
//! question. The consent wording, the form and the response are kept as the
//! proof (source `form`, the form's id), the subscription is a double opt-in,
//! and the confirmation mail goes out through the `marketing` pool.
//!
//! The writing is `weldsuite_bound_domain::signup::signup`, the one every
//! signup path calls. An earlier attempt for the response is remembered on
//! the action row, so a retry or an edit neither mails the address again
//! nor subscribes it twice. The step does nothing (and says why on the
//! integration) when WeldBound is not installed, the box was not ticked,
//! the answer holds no address, the creator may not add contacts, or the
//! address is suppressed.
//!
//! WeldForms keeps only a hash of the respondent's address (`ip_hash`), never
//! the address itself, so the proof carries no IP and no user agent: the
//! response (kept with its hash and time) is named in the log's note.

use std::sync::OnceLock;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_bound_domain::config::BoundConfig;
use weldsuite_bound_domain::consent::{Actor, Evidence, Source, subscription_event_data};
use weldsuite_bound_domain::signup::{SignupError, SignupInput, signup};
use weldsuite_db::orm;
use weldsuite_ports::BoxFuture;
use weldsuite_schema::tenant::workspace_installed_apps;

use crate::common::text;
use crate::creator_access::load_creator_access;
use crate::engine::find_field;
use crate::integration_config::{BoundSubscribeConfig, bound_config};
use crate::integration_support::{
    StepFail, answer_text, consent_ticked, email_answer, emit_record_event, recorded_entity,
    remember_entity,
};
use crate::process::{ProcessContext, ProcessStep, StepKind, StepResult};

pub(crate) struct BoundStep;

impl ProcessStep for BoundStep {
    fn name(&self) -> &'static str {
        "bound"
    }

    fn kind(&self) -> StepKind {
        StepKind::Integration("bound")
    }

    fn run<'a>(
        &'a self,
        ctx: &'a ProcessContext,
        integration: Option<&'a Value>,
    ) -> BoxFuture<'a, Result<StepResult, String>> {
        Box::pin(async move {
            let Some(integration) = integration else {
                return Err("forms: the WeldBound step runs per integration".to_owned());
            };
            run_bound_step(ctx, integration).await
        })
    }
}

/// The install's WeldBound settings (link domain, key, the marketing pool),
/// read from the environment once.
fn marketing() -> &'static BoundConfig {
    static CONFIG: OnceLock<BoundConfig> = OnceLock::new();
    CONFIG.get_or_init(BoundConfig::from_env)
}

/// `runBoundStep(ctx, integration)`.
pub(crate) async fn run_bound_step(
    ctx: &ProcessContext,
    integration: &Value,
) -> Result<StepResult, String> {
    let Some(config) = bound_config(&integration["config"]) else {
        return Ok(StepResult::Skipped(
            "The WeldBound integration is not set up correctly".to_owned(),
        ));
    };
    match bound_body(ctx, integration, &config).await {
        Ok(result) => Ok(result),
        Err(StepFail::Forbidden(reason)) => Ok(StepResult::Skipped(reason.0)),
        Err(StepFail::Error(message)) => Err(message),
    }
}

/// Whether the workspace has WeldBound installed and switched on.
async fn installed(ctx: &ProcessContext) -> Result<bool, StepFail> {
    let found: Option<String> = workspace_installed_apps::Entity::find()
        .select_only()
        .column(workspace_installed_apps::Column::Id)
        .filter(workspace_installed_apps::Column::AppCode.eq("weldbound"))
        .filter(workspace_installed_apps::Column::IsActive.eq(true))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&ctx.db))
        .await?;
    Ok(found.is_some())
}

/// The first and last name: the chosen questions, else the parts of a
/// contact question used for the address.
fn names(ctx: &ProcessContext, config: &BoundSubscribeConfig) -> (Option<String>, Option<String>) {
    let answers = &ctx.response["answers"];
    let email_is_contact = find_field(&ctx.definition, &config.email_field_id)
        .is_some_and(|field| field.kind.type_name() == "contact_info");
    let part = |chosen: Option<&String>, key: &str| {
        let value = match chosen {
            Some(id) => answer_text(&ctx.definition, answers, id, None),
            None if email_is_contact => {
                answer_text(&ctx.definition, answers, &config.email_field_id, Some(key))
            }
            None => String::new(),
        };
        Some(value).filter(|value| !value.is_empty())
    };
    (
        part(config.first_name_field_id.as_ref(), "firstName"),
        part(config.last_name_field_id.as_ref(), "lastName"),
    )
}

fn skipped(reason: &str) -> StepResult {
    StepResult::Skipped(reason.to_owned())
}

#[allow(clippy::too_many_lines, reason = "one step, read top to bottom")]
async fn bound_body(
    ctx: &ProcessContext,
    integration: &Value,
    config: &BoundSubscribeConfig,
) -> Result<StepResult, StepFail> {
    let response_id = text(&ctx.response, "id");
    let integration_id = text(integration, "id");
    let creator = text(integration, "createdByUserId");
    // A signup this integration already made for the response stays as it is.
    if let Some((kind, id)) = recorded_entity(&ctx.db, response_id, integration_id).await?
        && kind == "bound_subscription"
    {
        return Ok(StepResult::Done {
            entity_type: Some(kind),
            entity_id: Some(id),
        });
    }
    if !installed(ctx).await? {
        return Ok(skipped("WeldBound is not installed in this workspace"));
    }
    let access = load_creator_access(&ctx.db, ctx.ctx.env(), creator).await?;
    access.require(
        "bound_contacts:create",
        "weldbound",
        "subscribe contacts to WeldBound",
    )?;
    if !consent_ticked(&ctx.response["answers"], &config.consent_field_id) {
        return Ok(skipped("The respondent did not tick the consent box"));
    }
    let email = email_answer(
        &ctx.definition,
        &ctx.response["answers"],
        &config.email_field_id,
    );
    if email.is_empty() {
        return Ok(skipped(
            "The response has no email address in the chosen question",
        ));
    }
    let consent_text = config.consent_text.trim().to_owned();
    if consent_text.is_empty() {
        return Ok(skipped("The integration has no consent text"));
    }
    let (first_name, last_name) = names(ctx, config);
    let evidence = Evidence {
        source: Source::Form,
        source_id: Some(text(&ctx.form, "id").to_owned()),
        consent_text: Some(consent_text),
        ip: None,
        user_agent: None,
        actor: Actor::Contact,
        note: Some(format!(
            "WeldForms form \"{}\", response {response_id}",
            text(&ctx.form, "title")
        )),
    };
    let input = SignupInput {
        email: &email,
        first_name: first_name.as_deref(),
        last_name: last_name.as_deref(),
        topic_ids: &config.topic_ids,
        double_opt_in: true,
        evidence: &evidence,
    };
    let result = match signup(&ctx.db, marketing(), &ctx.ctx.workspace_id, input).await {
        Ok(result) => result,
        // A bad address or a topic that was removed since: a retry cannot fix it, the author must.
        Err(SignupError::Invalid(message)) => return Ok(skipped(&message)),
        Err(SignupError::Db(error)) => return Err(StepFail::Error(error.to_string())),
    };
    if result.suppressed {
        return Ok(skipped(
            "This address unsubscribed before and is not subscribed again",
        ));
    }
    let Some(first) = result
        .subscribed
        .first()
        .or_else(|| result.pending.first())
        .or_else(|| result.already.first())
    else {
        return Ok(skipped("No topic was subscribed"));
    };
    let subscription_id = first.id.clone();
    remember_entity(
        &ctx.db,
        response_id,
        integration_id,
        "bound_subscription",
        &subscription_id,
    )
    .await?;
    for row in &result.subscribed {
        emit_record_event(
            &ctx.ctx,
            creator,
            "bound_subscription",
            "subscribed",
            &row.id,
            &subscription_event_data(row),
        )
        .await;
    }
    if !result.pending.is_empty() && !result.confirmation_sent {
        return Ok(skipped(
            "The confirmation email could not be sent: WeldBound sending is not set up on this server. The subscription waits for the confirmation",
        ));
    }
    Ok(StepResult::Done {
        entity_type: Some("bound_subscription".to_owned()),
        entity_id: Some(subscription_id),
    })
}
