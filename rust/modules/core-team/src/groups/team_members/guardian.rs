//! Children in a private workspace: whoever invites someone says whether
//! they are 16 or older, and invites a younger one only as their parent or
//! guardian, agreeing to it (GDPR article 8; the age is the Dutch one, the
//! highest in the EU). Business workspaces are never asked.
//!
//! The permission is recorded in the workspace's activity log next to the
//! new member's row, in one transaction, and mailed to the parent as their
//! proof. Removing the child takes the permission back.
//!
//! The rules are a draft under legal review: the age is [`AGE`], and
//! [`TEXT_VERSION`] says which text of the invite dialog
//! (`common.inviteMember.guardian`) was agreed to.

use sea_orm::ActiveValue::Set;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_db::{orm, utc_now};
use weldsuite_emails::workspace::{GuardianConsent, guardian_consent};
use weldsuite_emails::{EmailBrand, EmailLocale, SystemEmail, send_system_email};
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::audit_logs;

use crate::exports::requester;
use crate::{Caller, CoreTeamState, TeamError, TeamResult};

/// Under this age a parent or guardian decides.
const AGE: u8 = 16;

/// The version of the text agreed to. Raise it when that text changes.
const TEXT_VERSION: &str = "2026-12";

/// What the inviter said about the invitee's age, as sent.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Statement {
    /// Younger than [`AGE`]; `None` when not said.
    under_age: Option<bool>,
    /// They are the parent or guardian, and agree.
    consent: bool,
}

/// Reads `underAge` and `guardianConsent`.
pub(super) fn read(issues: &mut Issues, fields: &Map<String, Value>) -> Statement {
    Statement {
        under_age: issues
            .boolean(fields, "underAge", Presence::Optional)
            .into_option(),
        consent: issues
            .boolean(fields, "guardianConsent", Presence::Optional)
            .into_option()
            .unwrap_or(false),
    }
}

/// A child's invitation, agreed to by the parent or guardian who sends it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Agreed(());

impl Statement {
    /// Whether the invitation may go out, and as whose child's.
    fn check(self, personal: bool) -> Result<Option<Agreed>, ApiError> {
        if !personal {
            return Ok(None);
        }
        match self {
            Self {
                under_age: None, ..
            } => Err(ApiError::bad_request(
                "Say whether the person you invite is 16 or older.",
            )),
            Self {
                under_age: Some(true),
                consent: false,
            } => Err(ApiError::bad_request(
                "Only their parent or guardian can invite someone younger than 16.",
            )),
            Self {
                under_age: Some(true),
                consent: true,
            } => Ok(Some(Agreed(()))),
            Self {
                under_age: Some(false),
                ..
            } => Ok(None),
        }
    }
}

/// The workspace's name, when it is a private person's.
async fn personal_workspace(
    state: &CoreTeamState,
    caller: &Caller,
    org: &str,
) -> Result<Option<String>, DbErr> {
    let workspace: Option<(String, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Name, workspaces::Column::Audience])
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(org))
                .add(workspaces::Column::ClerkOrgId.eq(org)),
        )
        .into_tuple()
        .one(&orm(&caller.master(state)))
        .await?;
    Ok(workspace
        .filter(|(_, audience)| audience.as_deref() == Some("personal"))
        .map(|(name, _)| name))
}

/// Refuses an invitation to a private workspace that doesn't say the
/// invitee's age, or a child's without their parent or guardian.
pub(super) async fn check(
    state: &CoreTeamState,
    caller: &Caller,
    org: &str,
    statement: Statement,
) -> TeamResult<Option<Agreed>> {
    let personal = personal_workspace(state, caller, org).await?.is_some();
    statement.check(personal).map_err(TeamError::api)
}

/// Records the permission in the activity log, on the member's row.
pub(super) async fn record(
    db: &impl ConnectionTrait,
    caller: &Caller,
    member_id: &str,
    child: &str,
) -> Result<(), DbErr> {
    audit_logs::Entity::insert(audit_logs::ActiveModel {
        id: Set(generate_id("aud")),
        created_at: Set(utc_now()),
        entity_type: Set("team_member".to_owned()),
        entity_id: Set(member_id.to_owned()),
        action: Set("guardian_consent".to_owned()),
        description: Set(format!(
            "Agreed as parent or guardian that {child}, younger than {AGE}, joins"
        )),
        data: Set(Some(json!({
            "underAge": AGE,
            "guardianUserId": caller.user_id,
            "textVersion": TEXT_VERSION,
        }))),
        performed_by: Set(Some(caller.user_id.clone())),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(())
}

/// Mails the parent or guardian what they agreed to. Best effort: the
/// permission is recorded already.
pub(super) async fn mail_proof(
    state: &CoreTeamState,
    caller: &Caller,
    org: &str,
    child: (&str, &str),
    team_url: String,
) {
    let Some(mail) = &state.mail else {
        tracing::warn!("guardian consent: no system mail, the parent gets no copy");
        return;
    };
    let read = async {
        Ok::<_, DbErr>((
            personal_workspace(state, caller, org).await?,
            requester(&caller.db, &caller.user_id).await?,
        ))
    };
    let (workspace, (_, email, language)) = match read.await {
        Ok(read) => read,
        Err(error) => {
            tracing::error!(%error, "guardian consent: the parent was not read, no copy sent");
            return;
        }
    };
    let Some(to) = email else {
        tracing::warn!("guardian consent: the parent has no address, no copy sent");
        return;
    };
    let brand = EmailBrand::WeldSuite { module: None };
    let props = GuardianConsent {
        workspace_name: workspace.unwrap_or_default(),
        child_name: child.0.to_owned(),
        child_email: child.1.to_owned(),
        team_url,
    };
    let rendered =
        match guardian_consent(EmailLocale::resolve([language.as_deref()]), &brand, &props) {
            Ok(rendered) => rendered,
            Err(error) => {
                tracing::error!(%error, "guardian consent: rendering the email failed");
                return;
            }
        };
    if let Err(error) =
        send_system_email(mail.as_ref(), SystemEmail::to(rendered, brand, &to)).await
    {
        tracing::error!(%error, "guardian consent: the parent's copy was not sent");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(under_age: Option<bool>, consent: bool) -> Statement {
        Statement { under_age, consent }
    }

    #[test]
    fn a_business_workspace_is_never_asked() {
        assert_eq!(said(None, false).check(false).expect("allowed"), None);
        assert_eq!(said(Some(true), true).check(false).expect("allowed"), None);
    }

    #[test]
    fn a_private_workspace_says_the_age_and_a_parent_agrees_for_a_child() {
        assert!(said(None, true).check(true).is_err());
        assert!(said(Some(true), false).check(true).is_err());
        assert_eq!(said(Some(false), false).check(true).expect("allowed"), None);
        assert!(
            said(Some(true), true)
                .check(true)
                .expect("allowed")
                .is_some()
        );
    }
}
