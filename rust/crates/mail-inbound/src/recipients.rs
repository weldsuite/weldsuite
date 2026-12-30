//! Who a message is for (MAIL-002): the master `mail_account_registry`,
//! exact addresses first, then the `*@domain` catch-all sentinel, each
//! registry row resolved to its mailbox and the members to notify
//! (`findRecipientAccounts`, `collectRecipientEmails`, `selectNotifyMembers`).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_mail_domain::groups::is_group_account_id;
use weldsuite_schema::master::{mail_account_registry as registry, workspaces};
use weldsuite_schema::tenant::{mail_accounts, mail_groups, workspace_members};

use crate::catch_all::{expand_catch_all_candidates, is_catch_all_registry_email};
use crate::context::InboundContext;
use crate::mime::js_trim;
use crate::parsed::ParsedEmail;

/// `collectRecipientEmails(email)`: the envelope recipients, then `To`
/// and `Cc`, trimmed, lower-cased, once each.
pub fn collect_recipient_emails(email: &ParsedEmail) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let all = email
        .envelope_to
        .iter()
        .map(String::as_str)
        .chain(email.to.iter().map(|t| t.email.as_str()))
        .chain(email.cc.iter().map(|t| t.email.as_str()));
    for address in all {
        let normalized = js_trim(address).to_lowercase();
        if !normalized.is_empty() && !out.contains(&normalized) {
            out.push(normalized);
        }
    }
    out
}

/// `deliveryRecipientEmails(email)`: the mailboxes this delivery belongs
/// in, its envelope recipients when there are any, else `To` and `Cc`. The
/// headers are not added on top of the envelope: every envelope is its own
/// delivery, and Cloudflare gives each one its own Message-ID, so matching
/// each on the shared `To`/`Cc` stored a copy per delivery in every mailbox.
pub fn delivery_recipient_emails(email: &ParsedEmail) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for address in &email.envelope_to {
        let normalized = js_trim(address).to_lowercase();
        if !normalized.is_empty() && !out.contains(&normalized) {
            out.push(normalized);
        }
    }
    if out.is_empty() {
        return collect_recipient_emails(email);
    }
    out
}

/// One active registry row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryRow {
    pub email: String,
    pub account_id: String,
    pub tenant_kind: String,
    pub workspace_id: Option<String>,
    pub personal_account_id: Option<String>,
}

/// A registry row as read.
type RawRegistryRow = (String, String, String, Option<String>, Option<String>);

/// `selectRegistryRows(masterDb, emails)`: active rows for the addresses.
pub async fn registry_rows(master: &PgPool, emails: &[String]) -> Result<Vec<RegistryRow>, DbErr> {
    use registry::Column as R;
    if emails.is_empty() {
        return Ok(Vec::new());
    }
    let rows: Vec<RawRegistryRow> = registry::Entity::find()
        .select_only()
        .columns([
            R::Email,
            R::AccountId,
            R::TenantKind,
            R::WorkspaceId,
            R::PersonalAccountId,
        ])
        .filter(R::Email.is_in(emails.to_vec()))
        .filter(R::IsActive.eq(true))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .map(
            |(email, account_id, tenant_kind, workspace_id, personal_account_id)| RegistryRow {
                email,
                account_id,
                tenant_kind,
                workspace_id,
                personal_account_id,
            },
        )
        .collect())
}

/// How a `RCPT TO` address matched the registry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecipientMatch {
    /// An active mailbox (or helpdesk / accounting inbox) has the address.
    Exact,
    /// No mailbox has it, but its custom domain has catch-all on.
    CatchAll,
}

impl RecipientMatch {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exact => "exact",
            Self::CatchAll => "catch-all",
        }
    }
}

/// What a `RCPT TO` address belongs to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recipient {
    pub matched: RecipientMatch,
    /// The workspaces it delivers to, once each.
    pub workspaces: Vec<String>,
}

/// The `RCPT TO` check (MAIL-010): the registry lookup of MAIL-002 for one
/// address, live (an address created a second ago already receives). Only
/// workspace rows count: consumer WeldMail is not part of the Kubernetes
/// editions.
pub async fn lookup_recipient(master: &PgPool, address: &str) -> Result<Option<Recipient>, DbErr> {
    let normalized = js_trim(address).to_lowercase();
    if normalized.is_empty() {
        return Ok(None);
    }
    let exact = registry_rows(master, std::slice::from_ref(&normalized)).await?;
    if let Some(recipient) = recipient(RecipientMatch::Exact, exact) {
        return Ok(Some(recipient));
    }
    let candidates = expand_catch_all_candidates(std::slice::from_ref(&normalized), &[]);
    let catch_all = registry_rows(master, &candidates).await?;
    Ok(recipient(RecipientMatch::CatchAll, catch_all))
}

/// `None` when no row is a workspace's.
fn recipient(matched: RecipientMatch, rows: Vec<RegistryRow>) -> Option<Recipient> {
    let mut workspaces: Vec<String> = rows.into_iter().filter_map(|r| r.workspace_id).collect();
    workspaces.sort_unstable();
    workspaces.dedup();
    (!workspaces.is_empty()).then_some(Recipient {
        matched,
        workspaces,
    })
}

/// A member to notify.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub user_id: String,
    pub email: Option<String>,
}

/// `RecipientAccount` (workspace mailboxes; consumer WeldMail is not part
/// of the Kubernetes editions).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecipientAccount {
    pub account_id: String,
    pub account_email: String,
    pub is_shared: bool,
    pub workspace_id: String,
    pub clerk_org_id: String,
    pub members: Vec<Member>,
}

/// `selectNotifyMembers(account, members)`: everyone for a shared mailbox,
/// the assignees of a private one, admins and owners when it has none.
pub fn select_notify_members<'a>(
    is_shared: bool,
    assigned: &[String],
    members: &'a [(String, Option<String>, Option<String>)],
) -> Vec<&'a (String, Option<String>, Option<String>)> {
    if is_shared {
        return members.iter().collect();
    }
    if assigned.is_empty() {
        return members
            .iter()
            .filter(|(_, _, role)| {
                matches!(
                    role.as_deref().map(str::to_uppercase).as_deref(),
                    Some("OWNER" | "ADMIN")
                )
            })
            .collect();
    }
    members
        .iter()
        .filter(|(user, _, _)| assigned.contains(user))
        .collect()
}

/// A workspace as a delivery sees it: its realtime org, its tenant database
/// and the members who may be notified.
struct WorkspaceScope {
    workspace_id: String,
    clerk_org_id: String,
    db: sea_orm::DatabaseConnection,
    members: Vec<(String, Option<String>, Option<String>)>,
}

/// A workspace that mail is delivered to, or `None` (logged) when it can't
/// receive: no such workspace, no realtime org, no members.
async fn workspace_scope(
    ctx: &InboundContext,
    workspace_id: &str,
) -> Result<Option<WorkspaceScope>, Box<dyn std::error::Error + Send + Sync>> {
    let workspace: Option<(String, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::ClerkOrgId])
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&orm(&ctx.master))
        .await?;
    let Some((_, clerk_org_id)) = workspace else {
        tracing::warn!(workspace_id, "[Recipients] Workspace not found");
        return Ok(None);
    };
    let db = orm(&ctx.tenants.tenant_db(workspace_id).await?);
    let members: Vec<(String, Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::UserId,
            workspace_members::Column::Email,
            workspace_members::Column::Role,
        ])
        .filter(workspace_members::Column::DeletedAt.is_null())
        .filter(workspace_members::Column::Status.eq("ACTIVE"))
        .into_tuple()
        .all(&db)
        .await?;
    let Some(clerk_org_id) = clerk_org_id else {
        tracing::warn!(
            workspace_id,
            "[Recipients] Workspace has no clerkOrgId — realtime events will be skipped"
        );
        return Ok(None);
    };
    if members.is_empty() {
        return Ok(None);
    }
    Ok(Some(WorkspaceScope {
        workspace_id: workspace_id.to_owned(),
        clerk_org_id,
        db,
        members,
    }))
}

/// The [`workspace_scope`] of a registry row.
async fn registry_scope(
    ctx: &InboundContext,
    reg: &RegistryRow,
) -> Result<Option<WorkspaceScope>, Box<dyn std::error::Error + Send + Sync>> {
    let Some(workspace_id) = &reg.workspace_id else {
        tracing::warn!(email = %reg.email, "[Recipients] Workspace registry row missing workspaceId");
        return Ok(None);
    };
    workspace_scope(ctx, workspace_id).await
}

/// The mailbox `account_id` of a workspace as a recipient, when the caller
/// knows which it is (a mailbox connected at another provider, which has no
/// registry row). `None` when it or its workspace can't receive.
///
/// # Errors
///
/// When a database can't be read.
pub async fn known_mailbox(
    ctx: &InboundContext,
    workspace_id: &str,
    account_id: &str,
) -> Result<Option<RecipientAccount>, Box<dyn std::error::Error + Send + Sync>> {
    let Some(scope) = workspace_scope(ctx, workspace_id).await? else {
        return Ok(None);
    };
    resolve_mailbox(&scope, account_id, Addressed::ByGroup).await
}

/// How a mailbox came to be addressed.
enum Addressed<'a> {
    /// A registry row for the mailbox: the address it was reached at.
    Direct(&'a RegistryRow),
    /// A group it belongs to: delivered at its own address.
    ByGroup,
}

/// The mailbox `account_id` of the workspace as a recipient, or `None`
/// (logged) when it is gone.
async fn resolve_mailbox(
    scope: &WorkspaceScope,
    account_id: &str,
    addressed: Addressed<'_>,
) -> Result<Option<RecipientAccount>, Box<dyn std::error::Error + Send + Sync>> {
    let access: Option<(String, Option<bool>, Option<Value>)> = mail_accounts::Entity::find()
        .select_only()
        .columns([
            mail_accounts::Column::Email,
            mail_accounts::Column::IsShared,
            mail_accounts::Column::AssignedUserIds,
        ])
        .filter(mail_accounts::Column::Id.eq(account_id))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&scope.db)
        .await?;
    let Some((account_email, is_shared, assigned)) = access else {
        tracing::warn!(account = %account_id, "[Recipients] Mail account not found or deleted");
        return Ok(None);
    };
    let assigned: Vec<String> = assigned
        .as_ref()
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let eligible = select_notify_members(is_shared == Some(true), &assigned, &scope.members);
    // `new Map(eligible.map(m => [m.userId, …]))`: first position, last value.
    let mut unique: Vec<Member> = Vec::new();
    for (user_id, email, _) in eligible {
        if let Some(slot) = unique.iter_mut().find(|m| m.user_id == *user_id) {
            slot.email.clone_from(email);
        } else {
            unique.push(Member {
                user_id: user_id.clone(),
                email: email.clone(),
            });
        }
    }
    let account_email = match addressed {
        Addressed::Direct(reg) if !is_catch_all_registry_email(&reg.email) => reg.email.clone(),
        Addressed::Direct(_) | Addressed::ByGroup => account_email,
    };
    Ok(Some(RecipientAccount {
        account_id: account_id.to_owned(),
        account_email,
        is_shared: is_shared == Some(true),
        workspace_id: scope.workspace_id.clone(),
        clerk_org_id: scope.clerk_org_id.clone(),
        members: unique,
    }))
}

/// `resolveWorkspaceRecipient(env, masterDb, reg)`.
async fn resolve_workspace(
    ctx: &InboundContext,
    reg: &RegistryRow,
) -> Result<Option<RecipientAccount>, Box<dyn std::error::Error + Send + Sync>> {
    let Some(scope) = registry_scope(ctx, reg).await? else {
        return Ok(None);
    };
    resolve_mailbox(&scope, &reg.account_id, Addressed::Direct(reg)).await
}

/// A group's registry row, expanded: the live, active group's member
/// mailboxes, each as the mailbox's own recipient (its own address, its own
/// members to notify). A group that is gone or switched off, has no members,
/// or lists a mailbox that is deleted delivers nothing for that part, logged
/// and never an error: a retry of the delivery would not change it.
async fn resolve_group(
    ctx: &InboundContext,
    reg: &RegistryRow,
) -> Result<Vec<RecipientAccount>, Box<dyn std::error::Error + Send + Sync>> {
    let Some(scope) = registry_scope(ctx, reg).await? else {
        return Ok(Vec::new());
    };
    let group: Option<(Value, bool)> = mail_groups::Entity::find_by_id(reg.account_id.clone())
        .select_only()
        .columns([
            mail_groups::Column::MemberAccountIds,
            mail_groups::Column::IsActive,
        ])
        .filter(mail_groups::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&scope.db)
        .await?;
    let Some((members, true)) = group else {
        tracing::warn!(group = %reg.account_id, "[Recipients] Mail group not found, deleted or inactive");
        return Ok(Vec::new());
    };
    let members = weldsuite_mail_domain::groups::member_ids(&members);
    if members.is_empty() {
        tracing::warn!(group = %reg.account_id, "[Recipients] Mail group has no members");
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for member in members {
        if let Some(account) = resolve_mailbox(&scope, &member, Addressed::ByGroup).await? {
            out.push(account);
        }
    }
    Ok(out)
}

/// `account` into `results` unless that mailbox is in already, however it
/// was addressed (directly, through a catch-all, or through a group).
fn add_once(
    results: &mut Vec<RecipientAccount>,
    seen: &mut Vec<String>,
    account: RecipientAccount,
) {
    if seen.contains(&account.account_id) {
        return;
    }
    seen.push(account.account_id.clone());
    results.push(account);
}

/// `findRecipientAccounts(env, recipientEmails)`: exact registry matches
/// first, then catch-all sentinels; one account once. A group's address
/// stands for its member mailboxes, so a mailbox addressed directly and
/// through a group (or through two groups) is still one account.
pub async fn find_recipient_accounts(
    ctx: &InboundContext,
    recipient_emails: &[String],
) -> Result<Vec<RecipientAccount>, DbErr> {
    let mut normalized: Vec<String> = Vec::new();
    for email in recipient_emails {
        let e = js_trim(email).to_lowercase();
        if !e.is_empty() && !normalized.contains(&e) {
            normalized.push(e);
        }
    }
    if normalized.is_empty() {
        return Ok(Vec::new());
    }
    let exact = registry_rows(&ctx.master, &normalized).await?;
    let matched: Vec<String> = exact.iter().map(|r| r.email.to_lowercase()).collect();
    let candidates = expand_catch_all_candidates(&normalized, &matched);
    let catch_all = if candidates.is_empty() {
        Vec::new()
    } else {
        registry_rows(&ctx.master, &candidates).await?
    };
    let mut results: Vec<RecipientAccount> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for reg in exact.iter().chain(catch_all.iter()) {
        if is_group_account_id(&reg.account_id) {
            match resolve_group(ctx, reg).await {
                Ok(accounts) => {
                    for account in accounts {
                        add_once(&mut results, &mut seen, account);
                    }
                }
                Err(error) => {
                    tracing::error!(group = %reg.account_id, %error, "[Recipients] Error resolving group");
                }
            }
            continue;
        }
        if seen.contains(&reg.account_id) {
            continue;
        }
        if reg.tenant_kind == "personal" && reg.personal_account_id.is_some() {
            tracing::warn!(
                email = %reg.email,
                "[Recipients] Consumer WeldMail is not part of this edition; skipping a personal mailbox"
            );
            continue;
        }
        match resolve_workspace(ctx, reg).await {
            Ok(Some(account)) => {
                seen.push(reg.account_id.clone());
                results.push(account);
            }
            Ok(None) => {}
            Err(error) => {
                tracing::error!(account = %reg.account_id, %error, "[Recipients] Error resolving account");
            }
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn member(user: &str, role: &str) -> (String, Option<String>, Option<String>) {
        (user.to_owned(), None, Some(role.to_owned()))
    }

    #[test]
    fn notify_members() {
        let members = vec![
            member("u1", "MEMBER"),
            member("u2", "admin"),
            member("u3", "OWNER"),
        ];
        assert_eq!(select_notify_members(true, &[], &members).len(), 3);
        let admins: Vec<&str> = select_notify_members(false, &[], &members)
            .iter()
            .map(|m| m.0.as_str())
            .collect();
        assert_eq!(admins, ["u2", "u3"]);
        let assigned: Vec<&str> = select_notify_members(false, &["u1".to_owned()], &members)
            .iter()
            .map(|m| m.0.as_str())
            .collect();
        assert_eq!(assigned, ["u1"]);
    }

    fn recipient(account_id: &str, address: &str) -> RecipientAccount {
        RecipientAccount {
            account_id: account_id.to_owned(),
            account_email: address.to_owned(),
            is_shared: true,
            workspace_id: "ws_1".to_owned(),
            clerk_org_id: "org_1".to_owned(),
            members: Vec::new(),
        }
    }

    #[test]
    fn a_mailbox_addressed_directly_and_through_groups_is_one_recipient() {
        let mut results = Vec::new();
        let mut seen = Vec::new();
        // Directly, then through two groups that both list it.
        add_once(
            &mut results,
            &mut seen,
            recipient("mail_a", "anna@acme.test"),
        );
        add_once(
            &mut results,
            &mut seen,
            recipient("mail_a", "anna@acme.test"),
        );
        add_once(
            &mut results,
            &mut seen,
            recipient("mail_b", "bob@acme.test"),
        );
        add_once(
            &mut results,
            &mut seen,
            recipient("mail_a", "anna@acme.test"),
        );
        let ids: Vec<&str> = results.iter().map(|r| r.account_id.as_str()).collect();
        assert_eq!(ids, ["mail_a", "mail_b"]);
    }

    fn email(envelope_to: &[&str]) -> ParsedEmail {
        let raw = b"From: me@acme.test\r\nTo: me@acme.test, Colleague@acme.test\r\nCc: cc@acme.test\r\nSubject: Plan\r\nMessage-ID: <m@acme.test>\r\n\r\nHi\r\n";
        let envelope: Vec<String> = envelope_to.iter().map(|a| (*a).to_owned()).collect();
        crate::parsed::parse_inbound(raw, &envelope, "e1", "seed", 0)
            .expect("parses")
            .0
    }

    #[test]
    fn a_delivery_matches_its_envelope_recipient_only() {
        let delivery = email(&["Colleague@acme.test"]);
        assert_eq!(
            delivery_recipient_emails(&delivery),
            ["colleague@acme.test"]
        );
        assert_eq!(
            collect_recipient_emails(&delivery),
            ["colleague@acme.test", "me@acme.test", "cc@acme.test"]
        );
        assert_eq!(
            delivery_recipient_emails(&email(&[])),
            ["me@acme.test", "colleague@acme.test", "cc@acme.test"]
        );
    }
}
