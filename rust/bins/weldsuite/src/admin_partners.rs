//! `weldsuite admin partners …`: the partners who resell WeldSuite
//! (`weldsuite_core_onboarding::partner_router`, ADR BILL-023):
//!
//! - `list`: each partner, who collects, its people and its customers.
//! - `add <name> --owner <email> [--country <NL>] [--email <billing email>]`:
//!   makes a partner. The owner signs in to the partner portal with their
//!   WeldSuite account, so they need one first. Where more than one account has
//!   the address, `--owner` (and `add-member`'s `--email`) takes the account's
//!   id.
//! - `add-member <partner> --email <email> --role owner|admin|billing|viewer`.
//! - `remove-member <partner> --email <email>`: never the last owner.
//! - `approve-collecting <partner>`: the partner may collect from its
//!   customers itself. One that asked, and has no customer `WeldSuite`
//!   collects from, does from now on.
//! - `suspend|unsuspend <partner>`: a suspended partner sees its customers and
//!   changes nothing; the customers' workspaces keep working.
//! - `statements`: the closed months still to be paid, payouts to partners and
//!   invoices to them, before VAT.
//! - `mark-paid <statement>`: that money was sent or came in. Moves nothing.
//!
//! The rules and writes are `weldsuite_staff_domain::partners`. Every change is
//! audited in `admin_audit_events` like the rest of
//! `weldsuite admin` (ADR SEC-014).

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_staff_domain::partners::{self, PartnerChange, ROLES};
use weldsuite_staff_domain::{StaffError, StaffResult, staff};

use crate::admin::{or_dash, pretty, table};

/// One `partners` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PartnersCommand {
    List,
    Statements,
    Change(PartnerChange),
}

/// An address as it is stored, or why it can't be.
fn address(flag: &str, text: Option<String>) -> Result<String, String> {
    let text = text.ok_or_else(|| format!("{flag} <email> is needed"))?;
    let email = text.trim().to_lowercase();
    let valid = email.split_once('@').is_some_and(|(name, domain)| {
        !name.is_empty() && domain.contains('.') && !domain.contains('@')
    }) && email.len() <= 255
        && !email.contains(char::is_whitespace);
    if valid {
        Ok(email)
    } else {
        Err(format!("{flag} is not an email address: {text}"))
    }
}

/// A person: the address of their account, or its id.
fn account(flag: &str, text: Option<String>) -> Result<String, String> {
    let is_id = |id: &str| {
        let own = id
            .strip_prefix("usr_")
            .or_else(|| id.strip_prefix("user_"))
            .is_some_and(|rest| !rest.is_empty());
        (own || (!id.is_empty() && id.chars().all(|c| c.is_ascii_digit())))
            && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    };
    match text {
        Some(id) if is_id(id.trim()) => Ok(id.trim().to_owned()),
        other => address(flag, other),
    }
}

impl PartnersCommand {
    pub(crate) fn writes(&self) -> bool {
        matches!(self, Self::Change(_))
    }

    /// From `partners <action> <target>` and the flags the parser left.
    pub(crate) fn parse(
        action: Option<&str>,
        target: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let named = |what: &str| {
            target
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| format!("name the {what}"))
        };
        Ok(match action {
            Some(listed @ ("list" | "statements")) => match target {
                Some(extra) => return Err(format!("unexpected argument {extra}")),
                None if listed == "list" => Self::List,
                None => Self::Statements,
            },
            Some("mark-paid") => Self::Change(PartnerChange::MarkPaid {
                statement: named("statement")?,
            }),
            Some("add") => {
                let name = named("partner")?;
                if name.chars().count() > 255 {
                    return Err("a name has at most 255 characters".to_owned());
                }
                let country = take("--country").map(|code| code.to_uppercase());
                if country.as_ref().is_some_and(|code| {
                    code.len() != 2 || !code.chars().all(|c| c.is_ascii_uppercase())
                }) {
                    return Err("--country is a two-letter code, such as NL".to_owned());
                }
                Self::Change(PartnerChange::Add {
                    name,
                    owner: account("--owner", take("--owner"))?,
                    country,
                    billing_email: match take("--email") {
                        Some(email) => Some(address("--email", Some(email))?),
                        None => None,
                    },
                })
            }
            Some("add-member") => Self::Change(PartnerChange::AddMember {
                partner: named("partner")?,
                email: account("--email", take("--email"))?,
                role: take("--role")
                    .filter(|role| ROLES.contains(&role.as_str()))
                    .ok_or("--role is owner, admin, billing or viewer")?,
            }),
            Some("remove-member") => Self::Change(PartnerChange::RemoveMember {
                partner: named("partner")?,
                email: address("--email", take("--email"))?,
            }),
            Some("approve-collecting") => Self::Change(PartnerChange::ApproveCollecting {
                partner: named("partner")?,
            }),
            Some(action @ ("suspend" | "unsuspend")) => Self::Change(PartnerChange::Suspend {
                partner: named("partner")?,
                suspend: action == "suspend",
            }),
            Some(other) => return Err(format!("unknown partners action {other}")),
            None => return Err("partners needs an action".to_owned()),
        })
    }
}

/// Runs `command`; a change needs `actor` (an active non-viewer staff row) and
/// `reason`.
pub(crate) async fn execute(
    master: &PgPool,
    command: &PartnersCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    let change = match command {
        PartnersCommand::List => return list(master, json).await,
        PartnersCommand::Statements => return statements(master, json).await,
        PartnersCommand::Change(change) => change,
    };
    let actor = staff::writer(master, actor.unwrap_or_default()).await?;
    if reason.trim().chars().count() < 3 {
        return Err(StaffError::Refused(
            "--reason is required (at least 3 characters).".to_owned(),
        ));
    }
    let changed = partners::change(master, &actor, change, reason, dry_run).await?;
    Ok(if json {
        pretty(&json!({
            "partner": changed.partner_id,
            "change": changed.done,
            "dryRun": dry_run,
        }))
    } else if dry_run {
        format!(
            "Nothing changed (--dry-run). It would be: {}\n",
            changed.done
        )
    } else {
        format!("{}\n", changed.done)
    })
}

async fn list(master: &PgPool, json: bool) -> StaffResult<String> {
    let listed = partners::list(master).await?;
    if json {
        let rows: Vec<Value> = listed
            .iter()
            .map(|row| {
                let members: Vec<Value> = row
                    .members
                    .iter()
                    .map(|m| json!({ "email": m.email, "role": m.role }))
                    .collect();
                json!({
                    "id": row.partner.id,
                    "name": row.partner.name,
                    "country": row.partner.country,
                    "status": row.partner.status,
                    "collects": row.collects(),
                    "customers": row.customers,
                    "members": members,
                })
            })
            .collect();
        return Ok(pretty(&json!({ "partners": rows })));
    }
    let rows: Vec<Vec<String>> = listed
        .iter()
        .map(|row| {
            let owner = row.members.iter().find(|m| m.role == "owner");
            vec![
                row.partner.id.clone(),
                row.partner.name.clone(),
                or_dash(row.partner.country.as_deref()),
                row.partner.status.clone(),
                row.collects().to_owned(),
                row.customers.to_string(),
                or_dash(owner.map(|m| m.email.as_str())),
            ]
        })
        .collect();
    Ok(table(
        &[
            "ID",
            "NAME",
            "COUNTRY",
            "STATUS",
            "COLLECTS",
            "CUSTOMERS",
            "OWNER",
        ],
        &rows,
    ))
}

async fn statements(master: &PgPool, json: bool) -> StaffResult<String> {
    let unpaid = partners::unpaid(master).await?;
    let month = |s: &partners::Statement| {
        let first = s.row.period_start.date();
        format!("{}-{:02}", first.year(), u8::from(first.month()))
    };
    let due = |s: &partners::Statement| s.row.due_at.map(|at| at.date().to_string());
    let kind = |s: &partners::Statement| if s.is_payout() { "payout" } else { "invoice" };
    if json {
        let rows: Vec<Value> = unpaid
            .iter()
            .map(|s| {
                json!({
                    "id": s.row.id,
                    "partner": s.partner,
                    "month": month(s),
                    "kind": kind(s),
                    "amount": s.amount(),
                    "vatPercent": s.vat_percent(),
                    "due": due(s),
                    "payoutAccount": s.payout_account.as_ref().filter(|_| s.is_payout()),
                })
            })
            .collect();
        return Ok(pretty(&json!({ "statements": rows })));
    }
    let rows: Vec<Vec<String>> = unpaid
        .iter()
        .map(|s| {
            let account = s.payout_account.as_deref().filter(|_| s.is_payout());
            vec![
                s.row.id.clone(),
                s.partner.clone(),
                month(s),
                kind(s).to_owned(),
                format!("€{}", s.amount()),
                format!("{}%", s.vat_percent()),
                or_dash(due(s).as_deref()),
                or_dash(account),
            ]
        })
        .collect();
    Ok(table(
        &[
            "ID",
            "PARTNER",
            "MONTH",
            "KIND",
            "BEFORE VAT",
            "VAT",
            "DUE",
            "PAY TO",
        ],
        &rows,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(
        action: &str,
        target: Option<&str>,
        flags: &[(&str, &str)],
    ) -> Result<PartnersCommand, String> {
        let mut take = |flag: &str| {
            flags
                .iter()
                .find(|(known, _)| *known == flag)
                .map(|(_, value)| (*value).to_owned())
        };
        PartnersCommand::parse(Some(action), target, &mut take)
    }

    #[test]
    fn a_partner_needs_a_name_and_an_owner() {
        assert_eq!(
            parse(
                "add",
                Some("Brightdesk IT"),
                &[("--owner", "Sanne@One.test"), ("--country", "nl")]
            ),
            Ok(PartnersCommand::Change(PartnerChange::Add {
                name: "Brightdesk IT".to_owned(),
                owner: "sanne@one.test".to_owned(),
                country: Some("NL".to_owned()),
                billing_email: None,
            }))
        );
        assert!(parse("add", None, &[("--owner", "a@b.test")]).is_err());
        assert!(parse("add", Some("X"), &[]).is_err());
        assert!(parse("add", Some("X"), &[("--owner", "sanne")]).is_err());
        // An account's id, where an address has more than one account.
        for id in ["usr_2wG", "399317728252395834"] {
            let Ok(PartnersCommand::Change(PartnerChange::Add { owner, .. })) =
                parse("add", Some("X"), &[("--owner", id)])
            else {
                panic!("{id}");
            };
            assert_eq!(owner, id);
        }
        assert!(parse("add", Some("X"), &[("--owner", "usr_")]).is_err());
        let country = [("--owner", "a@b.test"), ("--country", "Holland")];
        assert!(parse("add", Some("X"), &country).is_err());
        let role = [("--email", "a@b.test"), ("--role", "boss")];
        assert!(parse("add-member", Some("X"), &role).is_err());
        assert!(parse("list", Some("X"), &[]).is_err());
        assert!(!parse("list", None, &[]).expect("list").writes());
        assert!(!parse("statements", None, &[]).expect("list").writes());
        assert!(parse("mark-paid", None, &[]).is_err());
        assert!(
            parse("mark-paid", Some("pst_x"), &[])
                .expect("paid")
                .writes()
        );
    }
}
