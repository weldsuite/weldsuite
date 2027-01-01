//! The partners who resell WeldSuite, as staff make and change them
//! (`weldsuite admin partners …`, ADR BILL-023): a partner and its people,
//! whether it may collect from its customers itself, and suspending it. What
//! a partner does itself is `weldsuite_core_onboarding`'s partner API.

use sea_orm::sea_query::{Expr, ExprTrait as _, Func};
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set,
};
use serde_json::json;
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, orm, orm_error};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{partner_members, partner_statements, partners, users, workspaces};

use crate::audit::{AuditEntry, record_success};
use crate::staff::Actor;
use crate::{StaffError, StaffResult};

/// What someone may do in a partner (`partner_members.role`).
pub const ROLES: [&str; 4] = ["owner", "admin", "billing", "viewer"];

/// One change. `partner` is its id or its name; addresses are in lower case.
/// A new owner or member is named by address, or by account id where more than
/// one account has the address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PartnerChange {
    Add {
        name: String,
        /// Has a `WeldSuite` account: the portal knows people by it.
        owner: String,
        country: Option<String>,
        /// The owner's address when not given.
        billing_email: Option<String>,
    },
    AddMember {
        partner: String,
        email: String,
        role: String,
    },
    /// Never the last owner.
    RemoveMember { partner: String, email: String },
    /// A partner that asked for it, and has no customer `WeldSuite` collects
    /// from, collects from then on.
    ApproveCollecting { partner: String },
    /// A suspended partner sees its customers and changes nothing; their
    /// workspaces keep working.
    Suspend { partner: String, suspend: bool },
    /// The money of a month's statement, by its id, was sent or came in.
    MarkPaid { statement: String },
}

impl PartnerChange {
    /// `action` of the audit row.
    fn audited(&self) -> &'static str {
        match self {
            Self::Add { .. } => "partner.create",
            Self::AddMember { .. } => "partner.member.add",
            Self::RemoveMember { .. } => "partner.member.remove",
            Self::ApproveCollecting { .. } => "partner.collecting.approve",
            Self::Suspend { suspend: true, .. } => "partner.suspend",
            Self::Suspend { suspend: false, .. } => "partner.unsuspend",
            Self::MarkPaid { .. } => "partner.statement.paid",
        }
    }
}

/// A change that was made: the partner's id, and what happened in a sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Changed {
    pub partner_id: String,
    pub done: String,
}

fn refused(message: impl Into<String>) -> StaffError {
    StaffError::Refused(message.into())
}

/// The partner `reference` names, locked for the change.
async fn find(db: &OrmConn<'_>, reference: &str) -> StaffResult<partners::Model> {
    use partners::Column;
    let mut found = partners::Entity::find()
        .filter(
            Column::Id
                .eq(reference)
                .or(Expr::expr(Func::lower(Expr::col(Column::Name))).eq(reference.to_lowercase())),
        )
        .limit(2)
        .lock_exclusive()
        .all(db)
        .await?;
    match (found.pop(), found.is_empty()) {
        (Some(partner), true) => Ok(partner),
        (Some(_), false) => Err(refused(format!(
            "More than one partner is called {reference}. Use its id."
        ))),
        (None, _) => Err(refused(format!("No partner {reference}."))),
    }
}

/// The id and address of the account `account` names, by address or by id: the
/// portal knows people by it.
async fn person(db: &OrmConn<'_>, account: &str) -> StaffResult<(String, String)> {
    let named = if account.contains('@') {
        Expr::expr(Func::lower(Expr::col(users::Column::Email))).eq(account)
    } else {
        users::Column::Id.eq(account)
    };
    let mut found: Vec<(String, String)> = users::Entity::find()
        .select_only()
        .column(users::Column::Id)
        .column(users::Column::Email)
        .filter(named)
        .order_by_asc(users::Column::Id)
        .limit(2)
        .into_tuple()
        .all(db)
        .await?;
    match (found.pop(), found.is_empty()) {
        (Some((id, email)), true) => Ok((id, email.to_lowercase())),
        (Some(_), false) => Err(refused(format!(
            "More than one account has {account}. Use the account's id."
        ))),
        (None, _) => Err(refused(format!(
            "{account} has no WeldSuite account yet. Ask them to sign up first."
        ))),
    }
}

/// Adds the person and answers their address.
async fn add_member(
    db: &OrmConn<'_>,
    partner_id: &str,
    account: &str,
    role: &str,
    actor: &str,
) -> StaffResult<String> {
    use partner_members::Column;
    let (user_id, email) = person(db, account).await?;
    let member = partner_members::Entity::find()
        .filter(Column::PartnerId.eq(partner_id))
        .filter(Column::Email.eq(&email).or(Column::UserId.eq(&user_id)))
        .one(db)
        .await?;
    if member.is_some() {
        return Err(refused(format!("{email} is already a member.")));
    }
    partner_members::Entity::insert(partner_members::ActiveModel {
        id: Set(generate_id("ptm")),
        partner_id: Set(partner_id.to_owned()),
        user_id: Set(Some(user_id)),
        email: Set(email.clone()),
        role: Set(role.to_owned()),
        invited_by: Set(Some(actor.to_owned())),
        accepted_at: Set(Some(OffsetDateTime::now_utc())),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(email)
}

async fn remove_member(db: &OrmConn<'_>, partner_id: &str, email: &str) -> StaffResult<()> {
    use partner_members::Column;
    let team = partner_members::Entity::find()
        .filter(Column::PartnerId.eq(partner_id))
        .all(db)
        .await?;
    let member = team
        .iter()
        .find(|member| member.email.eq_ignore_ascii_case(email))
        .ok_or_else(|| refused(format!("{email} is not a member.")))?;
    if member.role == "owner" && team.iter().filter(|m| m.role == "owner").count() == 1 {
        return Err(refused("A partner keeps at least one owner."));
    }
    partner_members::Entity::delete_by_id(member.id.clone())
        .exec(db)
        .await?;
    Ok(())
}

/// Approves collecting; whether the partner collects from now on.
async fn approve(db: &OrmConn<'_>, partner: &partners::Model) -> StaffResult<bool> {
    use partners::Column;
    if partner.may_collect {
        return Err(refused(format!("{} is already approved.", partner.name)));
    }
    let billed_by_us = workspaces::Entity::find()
        .filter(workspaces::Column::PartnerId.eq(&partner.id))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::BillingMode.ne("partner"))
        .count(db)
        .await?;
    let applies = partner.collect_requested_at.is_some() && billed_by_us == 0;
    let mut update =
        partners::Entity::update_many().col_expr(Column::MayCollect, Expr::value(true));
    if applies {
        update = update.col_expr(Column::Collects, Expr::value("partner"));
    }
    update
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .filter(Column::Id.eq(&partner.id))
        .exec(db)
        .await?;
    Ok(applies)
}

async fn suspend(db: &OrmConn<'_>, partner: &partners::Model, suspend: bool) -> StaffResult<()> {
    use partners::Column;
    let status = if suspend { "suspended" } else { "active" };
    if partner.status == status {
        return Err(refused(format!("{} is already {status}.", partner.name)));
    }
    partners::Entity::update_many()
        .col_expr(Column::Status, Expr::value(status))
        .col_expr(Column::StatusChangedAt, Expr::current_timestamp())
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .filter(Column::Id.eq(&partner.id))
        .exec(db)
        .await?;
    Ok(())
}

/// Records that a statement was paid, once.
async fn mark_paid(db: &OrmConn<'_>, statement_id: &str) -> StaffResult<(String, String)> {
    use partner_statements::Column;
    let statement = partner_statements::Entity::find_by_id(statement_id.to_owned())
        .lock_exclusive()
        .one(db)
        .await?
        .ok_or_else(|| refused(format!("No statement {statement_id}.")))?;
    if statement.paid_at.is_some() {
        return Err(refused(format!("{statement_id} is already paid.")));
    }
    if matches!(statement.status.as_str(), "draft" | "void") {
        return Err(refused(format!(
            "{statement_id} is {}, so nobody pays it.",
            statement.status
        )));
    }
    partner_statements::Entity::update_many()
        .col_expr(Column::Status, Expr::value("paid"))
        .col_expr(Column::PaidAt, Expr::current_timestamp())
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .filter(Column::Id.eq(statement_id))
        .exec(db)
        .await?;
    let partner = find(db, &statement.partner_id).await?;
    let month = statement.period_start.date();
    let done = format!(
        "The statement of {} for {}-{:02} is paid.",
        partner.name,
        month.year(),
        u8::from(month.month())
    );
    Ok((partner.id, done))
}

/// Makes the change; the partner's id and what was done.
async fn apply(
    db: &OrmConn<'_>,
    change: &PartnerChange,
    actor: &str,
) -> StaffResult<(String, String)> {
    match change {
        PartnerChange::MarkPaid { statement } => mark_paid(db, statement).await,
        PartnerChange::Add {
            name,
            owner,
            country,
            billing_email,
        } => {
            let taken = partners::Entity::find()
                .filter(
                    Expr::expr(Func::lower(Expr::col(partners::Column::Name)))
                        .eq(name.to_lowercase()),
                )
                .count(db)
                .await?;
            if taken > 0 {
                return Err(refused(format!("There is a partner called {name}.")));
            }
            let (_, owner_email) = person(db, owner).await?;
            let id = generate_id("ptr");
            partners::Entity::insert(partners::ActiveModel {
                id: Set(id.clone()),
                name: Set(name.clone()),
                country: Set(country.clone()),
                billing_email: Set(billing_email.clone().unwrap_or(owner_email)),
                ..Default::default()
            })
            .exec_without_returning(db)
            .await?;
            let owner = add_member(db, &id, owner, "owner", actor).await?;
            let done = format!("{name} ({id}) is a partner, with {owner} as its owner.");
            Ok((id, done))
        }
        PartnerChange::AddMember {
            partner,
            email,
            role,
        } => {
            let partner = find(db, partner).await?;
            let email = add_member(db, &partner.id, email, role, actor).await?;
            let done = format!("{email} is {role} of {}.", partner.name);
            Ok((partner.id, done))
        }
        PartnerChange::RemoveMember { partner, email } => {
            let partner = find(db, partner).await?;
            remove_member(db, &partner.id, email).await?;
            let done = format!("{email} is no longer a member of {}.", partner.name);
            Ok((partner.id, done))
        }
        PartnerChange::ApproveCollecting { partner } => {
            let partner = find(db, partner).await?;
            let done = if approve(db, &partner).await? {
                format!("{} collects from its customers from now on.", partner.name)
            } else {
                format!(
                    "{} may collect from its customers. Nothing changed for the ones it has.",
                    partner.name
                )
            };
            Ok((partner.id, done))
        }
        PartnerChange::Suspend {
            partner,
            suspend: on,
        } => {
            let partner = find(db, partner).await?;
            suspend(db, &partner, *on).await?;
            let done = format!(
                "{} is {}.",
                partner.name,
                if *on { "suspended" } else { "active again" }
            );
            Ok((partner.id, done))
        }
    }
}

/// Makes `change` and its audit row, or neither. With `dry_run` it is made and
/// rolled back.
///
/// # Errors
///
/// A refusal to show staff, or the database's error.
pub async fn change(
    master: &PgPool,
    actor: &Actor,
    change: &PartnerChange,
    reason: &str,
    dry_run: bool,
) -> StaffResult<Changed> {
    let mut tx = master.begin().await.map_err(orm_error)?;
    let changed = {
        let db = OrmConn::new(&mut tx);
        let (partner_id, done) = apply(&db, change, &actor.email).await?;
        record_success(
            &db,
            &AuditEntry {
                workspace_id: None,
                target_type: "partner",
                target_id: &partner_id,
                action: change.audited(),
                actor_email: &actor.email,
                reason: Some(reason),
                details: Some(json!({ "change": done })),
            },
        )
        .await?;
        Changed { partner_id, done }
    };
    if dry_run {
        tx.rollback().await.map_err(orm_error)?;
    } else {
        tx.commit().await.map_err(orm_error)?;
    }
    Ok(changed)
}

/// A partner as staff see it.
#[derive(Debug, Clone)]
pub struct Listed {
    pub partner: partners::Model,
    pub members: Vec<partner_members::Model>,
    /// Its live workspaces.
    pub customers: usize,
}

impl Listed {
    /// Who collects from its customers.
    #[must_use]
    pub fn collects(&self) -> &'static str {
        let partner = &self.partner;
        match partner.collects.as_deref() {
            _ if partner.collect_requested_at.is_some() && !partner.may_collect => {
                "asked to collect"
            }
            Some("partner") => "partner",
            Some(_) => "weldsuite",
            None => "not chosen",
        }
    }
}

/// Every partner, by name.
///
/// # Errors
///
/// The database's.
pub async fn list(master: &PgPool) -> Result<Vec<Listed>, DbErr> {
    let db = orm(master);
    let partners = partners::Entity::find()
        .order_by_asc(partners::Column::Name)
        .all(&db)
        .await?;
    let team = partner_members::Entity::find()
        .order_by_asc(partner_members::Column::CreatedAt)
        .all(&db)
        .await?;
    let sold: Vec<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::PartnerId)
        .filter(workspaces::Column::PartnerId.is_not_null())
        .filter(workspaces::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&db)
        .await?;
    Ok(partners
        .into_iter()
        .map(|partner| Listed {
            members: team
                .iter()
                .filter(|member| member.partner_id == partner.id)
                .cloned()
                .collect(),
            customers: sold
                .iter()
                .filter(|id| id.as_ref() == Some(&partner.id))
                .count(),
            partner,
        })
        .collect())
}

/// A partner's month that is over, as staff see it.
#[derive(Debug, Clone)]
pub struct Statement {
    pub partner: String,
    /// The IBAN a payout goes to.
    pub payout_account: Option<String>,
    pub row: partner_statements::Model,
}

impl Statement {
    /// `WeldSuite` pays the partner, rather than the partner `WeldSuite`.
    #[must_use]
    pub fn is_payout(&self) -> bool {
        self.row.contract_snapshot["collects"] != "partner"
    }

    /// What is paid, before VAT.
    #[must_use]
    pub fn amount(&self) -> String {
        let amount = if self.is_payout() {
            &self.row.total_margin
        } else {
            &self.row.total_due
        };
        amount.with_scale(2).to_plain_string()
    }

    /// The VAT on it, in percent.
    #[must_use]
    pub fn vat_percent(&self) -> i64 {
        self.row.contract_snapshot["vatPercent"]
            .as_i64()
            .unwrap_or(0)
    }
}

/// The statements still to be paid, the oldest first.
///
/// # Errors
///
/// The database's.
pub async fn unpaid(master: &PgPool) -> Result<Vec<Statement>, DbErr> {
    use partner_statements::Column;
    let db = orm(master);
    let rows = partner_statements::Entity::find()
        .filter(Column::PaidAt.is_null())
        .filter(Column::Status.is_not_in(["draft", "void"]))
        .order_by_asc(Column::PeriodStart)
        .order_by_asc(Column::PartnerId)
        .all(&db)
        .await?;
    let partners = partners::Entity::find()
        .filter(partners::Column::Id.is_in(rows.iter().map(|row| &row.partner_id)))
        .all(&db)
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let partner = partners.iter().find(|p| p.id == row.partner_id)?;
            Some(Statement {
                partner: partner.name.clone(),
                payout_account: partner.payout_account.clone(),
                row,
            })
        })
        .collect())
}
