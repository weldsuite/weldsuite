//! Step `auto-add`: WeldCRM's auto-add for forms
//! ([`weldsuite_crm_domain::auto_add`]). Someone who submits a form with
//! their email address goes into the CRM when the workspace's setting is on,
//! the form's owner owning them when nobody does.
//!
//! The address is the respondent's own (verified, or the invitation's), else
//! the answer to the form's first email or contact question. A later email
//! question may ask for someone else's address, so it adds nobody. Neither
//! do members, questions marked sensitive, and forms with their own CRM
//! integration: that one says what the response becomes.

use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::Value;
use weldsuite_crm_domain::auto_add::{self, Candidate, Source};
use weldsuite_crm_domain::events::OrderedEvents;
use weldsuite_db::orm;
use weldsuite_events::{EventContext, EventSource};
use weldsuite_ports::BoxFuture;
use weldsuite_schema::tenant::form_integrations;

use crate::common::{db_error_text, text};
use crate::engine::{FormDefinition, fields_of};
use crate::integration_support::{answer_text, email_answer};
use crate::model::FormSettings;
use crate::process::{ProcessContext, ProcessStep, StepKind, StepResult};

pub(crate) struct AutoAddStep;

/// Who submitted the response, when it says so.
fn respondent(definition: &FormDefinition, response: &Value) -> Option<Candidate> {
    let answers = &response["answers"];
    let question = fields_of(definition)
        .into_iter()
        .find(|field| matches!(field.kind.type_name(), "email" | "contact_info"))
        .filter(|field| field.sensitive != Some(true));
    let answered = question
        .map(|field| email_answer(definition, answers, &field.id))
        .filter(|email| !email.is_empty());
    let own = response["respondentEmail"]
        .as_str()
        .map(|email| email.trim().to_lowercase())
        .filter(|email| !email.is_empty());
    // The contact question's name goes with the contact question's address.
    let name = question
        .filter(|field| field.kind.type_name() == "contact_info")
        .filter(|_| own.is_none() || own == answered)
        .map(|field| {
            ["firstName", "lastName"]
                .map(|part| answer_text(definition, answers, &field.id, Some(part)))
                .join(" ")
        });
    let email = own.or(answered)?;
    Some(Candidate::new(&email, name.as_deref()))
}

async fn has_crm_integration(ctx: &ProcessContext) -> Result<bool, String> {
    form_integrations::Entity::find()
        .filter(form_integrations::Column::FormId.eq(text(&ctx.form, "id")))
        .filter(form_integrations::Column::Kind.eq("crm"))
        .filter(form_integrations::Column::Enabled.eq(true))
        .count(&orm(&ctx.db))
        .await
        .map(|count| count > 0)
        .map_err(|error| db_error_text(&error))
}

impl ProcessStep for AutoAddStep {
    fn name(&self) -> &'static str {
        "auto-add"
    }

    fn kind(&self) -> StepKind {
        StepKind::Always
    }

    fn run<'a>(
        &'a self,
        ctx: &'a ProcessContext,
        _integration: Option<&'a Value>,
    ) -> BoxFuture<'a, Result<StepResult, String>> {
        Box::pin(async move {
            let done = || Ok(StepResult::Skipped(String::new()));
            let settings = FormSettings::parse(&ctx.form["settings"]);
            if ctx.params.mode == "update" || settings.respondent_mode == "members" {
                return done();
            }
            let Some(candidate) = respondent(&ctx.definition, &ctx.response) else {
                return done();
            };
            if has_crm_integration(ctx).await? {
                return done();
            }
            let events = OrderedEvents::new(
                ctx.ctx.svc.events.clone(),
                EventContext::new(ctx.ctx.clerk_org_id.clone(), "system", EventSource::System),
            );
            auto_add::add(
                &ctx.db,
                &events,
                Source::Forms,
                &[candidate],
                ctx.form["ownerUserId"].as_str(),
            )
            .await
            .map_err(|error| error.message().clone())?;
            done()
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use serde_json::json;

    use super::*;

    fn definition(blocks: &Value) -> FormDefinition {
        FormDefinition::parse(&json!({
            "blocks": blocks,
            "endings": [{ "id": "e_done", "ref": "thanks", "title": "Thanks" }],
        }))
        .unwrap()
    }

    fn email_block(id: &str) -> Value {
        json!({ "id": id, "ref": id, "type": "email", "title": "Email", "properties": {} })
    }

    #[test]
    fn the_first_email_question_names_the_respondent() {
        let form = definition(&json!([email_block("b_mine"), email_block("b_friend")]));
        let both = json!({ "answers": { "b_mine": "Jan@acme.com", "b_friend": "eva@acme.com" } });
        assert_eq!(
            respondent(&form, &both),
            Some(Candidate::new("jan@acme.com", None))
        );
        // Only the friend's address: nobody.
        let friend = json!({ "answers": { "b_friend": "eva@acme.com" } });
        assert_eq!(respondent(&form, &friend), None);
        // A verified address goes first.
        let verified =
            json!({ "respondentEmail": "me@acme.com", "answers": { "b_mine": "jan@acme.com" } });
        assert_eq!(
            respondent(&form, &verified),
            Some(Candidate::new("me@acme.com", None))
        );
    }

    #[test]
    fn a_contact_question_gives_the_name_too() {
        let form = definition(&json!([
            { "id": "b_c", "ref": "c", "type": "contact_info", "title": "You", "properties": {} }
        ]));
        let response = json!({ "answers": {
            "b_c": { "firstName": "Jan", "lastName": "de Vries", "email": "jan@acme.com" }
        } });
        assert_eq!(
            respondent(&form, &response),
            Some(Candidate::new("jan@acme.com", Some("Jan de Vries")))
        );
    }

    #[test]
    fn a_sensitive_or_missing_address_names_nobody() {
        let mut block = email_block("b_mine");
        block["sensitive"] = json!(true);
        let response = json!({ "answers": { "b_mine": "jan@acme.com" } });
        assert_eq!(respondent(&definition(&json!([block])), &response), None);
        assert_eq!(
            respondent(&definition(&json!([])), &json!({ "answers": {} })),
            None
        );
    }
}
