//! The invitation to a workspace
//! (`packages/core/emails/src/templates/workspace/invitation.tsx`), and the
//! owner's data export being ready or failed
//! (`packages/core/emails/src/templates/workspace/export.tsx`), the
//! warnings before an unused free workspace is deleted
//! (`packages/core/emails/src/templates/workspace/unused.tsx`), and a private
//! person's storage filling up
//! (`packages/core/emails/src/templates/workspace/storage.tsx`).
//!
//! The identity adapter hands the invitation over
//! ([`SystemInvitationMailer`]) instead of letting Zitadel mail its own.

use std::collections::BTreeMap;
use std::sync::Arc;

use minijinja::Value;
use weldsuite_ports::{BoxFuture, DynSystemMail, InvitationEmail, InvitationMailer, PortError};

use crate::{
    EmailBrand, EmailError, EmailLocale, RenderedEmail, SystemEmail, render, send_system_email,
};

/// `WorkspaceInvitationEmailProps`.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceInvitation {
    pub inviter_name: String,
    pub workspace_name: String,
    /// The role as the invitee reads it ("Admin").
    pub role: String,
    pub accept_url: String,
    pub recipient_email: String,
}

pub fn invitation(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &WorkspaceInvitation,
) -> Result<RenderedEmail, EmailError> {
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("inviter_name", &props.inviter_name),
        ("workspace_name", &props.workspace_name),
        ("role", &props.role),
        ("accept_url", &props.accept_url),
        ("recipient_email", &props.recipient_email),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    render("workspace.invitation", locale, brand, &[], values)
}

/// `WorkspaceExportEmailProps`: an owner's export of all the workspace's
/// data is ready to download, or could not be made.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceExport {
    pub workspace_name: String,
    /// The export failed: the email says so and asks to try again.
    pub failed: bool,
    /// Settings → Data export in the workspace.
    pub export_url: String,
}

pub fn export(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &WorkspaceExport,
) -> Result<RenderedEmail, EmailError> {
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", &props.workspace_name),
        ("export_url", &props.export_url),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    let flags: &[&str] = if props.failed { &["failed"] } else { &[] };
    render("workspace.export", locale, brand, flags, values)
}

/// `WorkspaceGuardianConsentEmailProps`: a parent or guardian's own record of
/// the permission they gave when they invited a child.
#[derive(Debug, Clone, Default)]
pub struct GuardianConsent {
    pub workspace_name: String,
    pub child_name: String,
    pub child_email: String,
    /// Settings › Team Members.
    pub team_url: String,
}

pub fn guardian_consent(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &GuardianConsent,
) -> Result<RenderedEmail, EmailError> {
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", &props.workspace_name),
        ("child_name", &props.child_name),
        ("child_email", &props.child_email),
        ("team_url", &props.team_url),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    render("workspace.guardian-consent", locale, brand, &[], values)
}

/// `WorkspaceUnusedEmailProps`: nobody has used a workspace on the free plan
/// of private people for months, and it is deleted on `date` unless somebody
/// signs in.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceUnused {
    pub workspace_name: String,
    /// The day of the deletion, formatted (`24 december 2026`).
    pub date: String,
    /// The last warning before it.
    pub last: bool,
    pub url: String,
}

pub fn unused(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &WorkspaceUnused,
) -> Result<RenderedEmail, EmailError> {
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", &props.workspace_name),
        ("date", &props.date),
        ("url", &props.url),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    let flags: &[&str] = if props.last { &["last"] } else { &[] };
    render("workspace.unused", locale, brand, flags, values)
}

/// What takes storage, as `workspaceStorage.kinds` names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StorageKind {
    Mail,
    Photos,
    Videos,
    Other,
}

impl StorageKind {
    fn key(self) -> &'static str {
        match self {
            Self::Mail => "mail",
            Self::Photos => "photos",
            Self::Videos => "videos",
            Self::Other => "other",
        }
    }

    /// Its name in `locale`, English when the language lacks it.
    #[must_use]
    pub fn name(self, locale: EmailLocale) -> String {
        let name = |locale: EmailLocale| {
            crate::strings(locale)
                .get("workspaceStorage")
                .and_then(|storage| storage.get("kinds"))
                .and_then(|kinds| kinds.get(self.key()))
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        };
        name(locale)
            .or_else(|| name(EmailLocale::EN))
            .unwrap_or_else(|| self.key().to_owned())
    }
}

/// `WorkspaceStorageEmailProps`: a workspace's storage is at 80%, or almost
/// full.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceStorage {
    pub workspace_name: String,
    pub almost_full: bool,
    /// On a plan for work: to an owner or admin, who can buy storage.
    pub work: bool,
    /// Sizes as the recipient reads them (`4.1 GB`).
    pub used: String,
    pub limit: String,
    /// What takes the space, named ([`StorageKind::name`]), with its size;
    /// the most first.
    pub kinds: Vec<(String, String)>,
    pub url: String,
}

pub fn storage(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &WorkspaceStorage,
) -> Result<RenderedEmail, EmailError> {
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", &props.workspace_name),
        ("used", &props.used),
        ("limit", &props.limit),
        ("url", &props.url),
    ] {
        values.insert(key.to_owned(), Value::from(value.as_str()));
    }
    let mut flags = Vec::new();
    if props.almost_full {
        flags.push("almost_full");
    }
    if props.work {
        flags.push("work");
    }
    if !props.kinds.is_empty() {
        flags.push("rows");
        let rows: Vec<Value> = props
            .kinds
            .iter()
            .map(|(kind, size)| {
                Value::from(BTreeMap::from([
                    ("v", Value::from("")),
                    ("kind", Value::from(kind.as_str())),
                    ("size", Value::from(size.as_str())),
                ]))
            })
            .collect();
        values.insert("rows".to_owned(), Value::from(rows));
    }
    render("workspace.storage", locale, brand, &flags, values)
}

/// A provider role key as the invitee reads it (`mapClerkRoleToDisplay`).
pub fn role_display(role: &str) -> &'static str {
    match role {
        "org:admin" => "Admin",
        _ => "Member",
    }
}

/// [`InvitationMailer`] on the system mail. English, like workspace-worker's:
/// nothing says which language the invitee reads. Replies go to the inviter.
pub struct SystemInvitationMailer {
    mail: Arc<dyn DynSystemMail>,
}

impl SystemInvitationMailer {
    pub fn new(mail: Arc<dyn DynSystemMail>) -> Self {
        Self { mail }
    }
}

impl std::fmt::Debug for SystemInvitationMailer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SystemInvitationMailer")
            .finish_non_exhaustive()
    }
}

impl InvitationMailer for SystemInvitationMailer {
    fn send<'a>(&'a self, email: &'a InvitationEmail) -> BoxFuture<'a, Result<(), PortError>> {
        Box::pin(async move {
            let brand = EmailBrand::WeldSuite { module: None };
            let props = WorkspaceInvitation {
                inviter_name: email
                    .inviter_name
                    .clone()
                    .unwrap_or_else(|| "A teammate".to_owned()),
                workspace_name: email
                    .workspace_name
                    .clone()
                    .unwrap_or_else(|| "a WeldSuite workspace".to_owned()),
                role: role_display(&email.role).to_owned(),
                accept_url: email.accept_url.clone(),
                recipient_email: email.to.clone(),
            };
            let rendered = invitation(EmailLocale::EN, &brand, &props)
                .map_err(|error| PortError::backend(format!("invitation email: {error}")))?;
            let message = SystemEmail::to(rendered, brand, &email.to)
                .reply_to(email.inviter_email.as_deref());
            send_system_email(self.mail.as_ref(), message).await?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_ports::RecordingSystemMail;

    #[test]
    fn renders_the_invitation() {
        let email = invitation(
            EmailLocale::EN,
            &EmailBrand::WeldSuite { module: None },
            &WorkspaceInvitation {
                inviter_name: "Sanne de Vries".into(),
                workspace_name: "Acme Studio".into(),
                role: "Admin".into(),
                accept_url: "https://auth.weldsuite.eu/ui/login/user/invite?code=AB12".into(),
                recipient_email: "tom@example.com".into(),
            },
        )
        .expect("renders");
        assert_eq!(
            email.subject,
            "Sanne de Vries invited you to Acme Studio on WeldSuite"
        );
        assert!(email.html.contains("invite?code=AB12"));
        assert!(email.text.contains("tom@example.com"));
    }

    #[test]
    fn renders_the_export_ready_and_failed() {
        let brand = EmailBrand::WeldSuite { module: None };
        let mut props = WorkspaceExport {
            workspace_name: "Acme Studio".into(),
            failed: false,
            export_url: "https://app.weldsuite.eu/settings/export".into(),
        };
        let ready = export(EmailLocale::EN, &brand, &props).expect("renders");
        assert_eq!(ready.subject, "Your export of Acme Studio is ready");
        assert!(
            ready
                .html
                .contains("https://app.weldsuite.eu/settings/export")
        );
        assert!(ready.text.contains("7 days"));
        props.failed = true;
        let failed = export(EmailLocale::from_tag("nl"), &brand, &props).expect("renders");
        assert_eq!(failed.subject, "Je export van Acme Studio is niet gelukt");
        assert!(failed.text.contains("opnieuw"));
    }

    #[tokio::test]
    async fn the_mailer_sends_it_with_reply_to_the_inviter() {
        let recorder = Arc::new(RecordingSystemMail::default());
        let mailer = SystemInvitationMailer::new(recorder.clone());
        mailer
            .send(&InvitationEmail {
                to: "tom@example.com".into(),
                inviter_name: None,
                inviter_email: Some("sanne@acme.example".into()),
                workspace_name: Some("Acme Studio".into()),
                role: "org:member".into(),
                accept_url: "https://auth.weldsuite.eu/ui/login/user/invite?code=AB12".into(),
            })
            .await
            .expect("sent");
        let sent = recorder.sent();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].to[0].email, "tom@example.com");
        assert_eq!(
            sent[0].reply_to.as_ref().map(|m| m.email.as_str()),
            Some("sanne@acme.example")
        );
        assert_eq!(
            sent[0].subject,
            "A teammate invited you to Acme Studio on WeldSuite"
        );
        assert!(sent[0].text.contains("Member"));
    }
}
