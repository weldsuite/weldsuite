//! Staff changes to a paying workspace's plan (ADR BILL-021): the admin
//! console's Change plan dialog (`/internal/billing`) and `weldsuite admin
//! billing plan`. A workspace that pays for its plan through Mollie moves to
//! another plan, seat count and seat price in one step:
//!
//! - **Now.** Plan and seats change at once; the period stays. Nothing is
//!   charged or refunded for the running period.
//! - **At the staff price from the next renewal.** The price is stored as
//!   the account's seat price (`billing_accounts.unit_amount`), which the
//!   renewal job charges for as long as plan and cycle stay (ADR BILL-015),
//!   and at which seats added before then are prorated. Any plan but Free,
//!   an unpriced ("on request") one included, at €0 to €10,000 per seat per
//!   cycle.
//! - **The cycle stays.** A cycle switched mid-period would prorate seats
//!   added before the renewal at the other cycle's price.
//! - **It replaces what was waiting.** A change scheduled for the period end
//!   is dropped (it would put the list price back), and a cancellation at the
//!   period end is undone, as a customer's own change undoes it.
//!
//! The account row is locked first, as the renewal job locks it, so a renewal
//! running now finishes first. The caller holds the transaction: it records
//! the audit row and commits (or rolls back, for a dry run).

use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter};
use time::OffsetDateTime;
use weldsuite_db::PgPool;
use weldsuite_schema::master::plans;

use crate::BillingState;
use crate::account::{self, Account};
use crate::engine;
use crate::plans::{CURRENCY, Plan};
use crate::workspace::{self, Workspace};

/// The most staff may set a seat to, per billing cycle, in cents: €10,000
/// (ADR BILL-015).
pub const MAX_SEAT_PRICE: i64 = 1_000_000;

/// What staff ask for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanChange {
    /// `plans.id`.
    pub plan_id: String,
    /// One is billed on a flat price, whatever is asked for.
    pub seats: i64,
    /// Per seat per billing cycle, in cents: before VAT, or including it when
    /// the plan's own price does.
    pub unit_amount: i64,
}

/// Why a change can't be made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// No such workspace.
    NotFound,
    /// No running subscription paid through Mollie (a comp is the tool then).
    NotPaying,
    /// The account is billed in another currency.
    NotEur,
    /// A charge is open: it is paid (or retried) first.
    PastDue,
    /// A comp is in force: it ends first.
    Comped,
    /// No such plan, or it was deleted.
    NoPlan,
    /// Free is no paid plan.
    FreePlan,
    /// The plan is priced in another currency.
    PlanNotEur,
    /// Fewer seats than members and open invitations (`min`), or more than
    /// the plan's cap (`max`).
    Seats { min: i64, max: Option<i64> },
    /// Not between 0 and [`MAX_SEAT_PRICE`].
    Price,
    /// Plan, seats and price are what the workspace has.
    Unchanged,
}

impl Refusal {
    /// A stable code for the console (`/internal/billing`).
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotFound => "NOT_FOUND",
            Self::NotPaying => "NOT_PAYING",
            Self::NotEur => "NOT_EUR",
            Self::PastDue => "PAST_DUE",
            Self::Comped => "COMPED",
            Self::NoPlan => "NO_PLAN",
            Self::FreePlan => "FREE_PLAN",
            Self::PlanNotEur => "PLAN_NOT_EUR",
            Self::Seats { .. } => "SEATS",
            Self::Price => "PRICE",
            Self::Unchanged => "UNCHANGED",
        }
    }

    /// The refusal in English, for the command line.
    pub fn message(&self, workspace: &str) -> String {
        match self {
            Self::NotFound => format!("No workspace \"{workspace}\"."),
            Self::NotPaying => format!(
                "{workspace} doesn't pay for a plan through Mollie. Comp it instead, or have it check out first."
            ),
            Self::NotEur => format!("{workspace} isn't billed in {CURRENCY}."),
            Self::PastDue => format!(
                "{workspace} has a payment outstanding. Have it paid or retry it first (retry-now)."
            ),
            Self::Comped => format!("{workspace} has a comp plan. End the comp first (uncomp)."),
            Self::NoPlan => "No such plan.".to_owned(),
            Self::FreePlan => {
                "Free isn't a paid plan. Cancel the subscription to move to Free.".to_owned()
            }
            Self::PlanNotEur => format!("That plan isn't priced in {CURRENCY}."),
            Self::Seats {
                min,
                max: Some(max),
            } => {
                format!("Between {min} and {max} seats: members and open invitations need {min}.")
            }
            Self::Seats { min, max: None } => {
                format!("At least {min} seats: members and open invitations need them.")
            }
            Self::Price => format!(
                "A seat costs between 0 and {MAX_SEAT_PRICE} cents ({CURRENCY} 10,000) per cycle."
            ),
            Self::Unchanged => format!("{workspace} already has that plan, seat count and price."),
        }
    }
}

/// What the change did, for the audit row and the answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Applied {
    pub from_plan_id: Option<String>,
    pub from_seats: i64,
    /// The seat price before, in cents.
    pub from_unit_amount: Option<i64>,
    pub to: PlanChange,
    /// The new plan's name.
    pub plan_name: String,
    /// `monthly` or `yearly`: the cycle stays.
    pub cycle: &'static str,
    /// The new plan's list price per seat for the cycle, in cents; `None`
    /// when it has none (sold on request).
    pub list_price: Option<i64>,
    /// When the period ends: the first charge at the new price.
    pub period_end: Option<String>,
    /// A change scheduled for the period end was dropped.
    pub dropped_scheduled: bool,
    /// The customer's cancellation at the period end was undone.
    pub undid_cancel: bool,
}

/// The rules on what was read, or `None` when the change may be made.
fn refusal(
    workspace: &Workspace,
    account: Option<&Account>,
    plan: Option<&Plan>,
    change: &PlanChange,
    in_use: i64,
    now: OffsetDateTime,
) -> Option<Refusal> {
    let paying = account.filter(|a| a.unit_amount.is_some() && a.next_charge_at.is_some());
    let Some(account) = paying else {
        return Some(Refusal::NotPaying);
    };
    if workspace.plan_id.is_none()
        || workspace.is_partner()
        || !workspace.has_running_subscription(now)
    {
        return Some(Refusal::NotPaying);
    }
    if !account.currency.eq_ignore_ascii_case(CURRENCY) {
        return Some(Refusal::NotEur);
    }
    if account.past_due_payment_id.is_some() {
        return Some(Refusal::PastDue);
    }
    if workspace.comp_active(now) {
        return Some(Refusal::Comped);
    }
    let Some(plan) = plan else {
        return Some(Refusal::NoPlan);
    };
    if plan.is_free() {
        return Some(Refusal::FreePlan);
    }
    if !plan.currency.eq_ignore_ascii_case(CURRENCY) {
        return Some(Refusal::PlanNotEur);
    }
    if !(0..=MAX_SEAT_PRICE).contains(&change.unit_amount) {
        return Some(Refusal::Price);
    }
    let min = in_use.max(1);
    let max = plan.member_cap().map(|max| {
        let extra = if plan.terms().flat_price {
            account.extra_members(plan)
        } else {
            0
        };
        max + extra
    });
    // On a flat price the members must fit the plan, not the seats billed.
    let seats = if plan.terms().flat_price {
        min
    } else {
        change.seats
    };
    if seats < min || max.is_some_and(|max| seats > max) {
        return Some(Refusal::Seats { min, max });
    }
    let unchanged = workspace.plan_id.as_deref() == Some(plan.id.as_str())
        && i64::from(workspace.purchased_seats) == change.seats
        && account.unit_amount.map(i64::from) == Some(change.unit_amount);
    unchanged.then_some(Refusal::Unchanged)
}

/// Members and open invitations: what the seats must cover.
async fn seats_in_use(
    state: Option<&BillingState>,
    master: &PgPool,
    workspace: &Workspace,
) -> Result<i64, DbErr> {
    let members = workspace::active_members(master, &workspace.id).await?;
    let pending = crate::seats::pending_invitations(
        state.and_then(|state| state.identity.as_ref()),
        workspace.organization(),
    )
    .await;
    Ok(members + pending)
}

/// Changes `workspace_id`'s plan, seats and seat price in `tx` (see the
/// module). `state` brings the identity provider, for open invitations; the
/// members alone count without it.
pub async fn change_plan(
    state: Option<&BillingState>,
    master: &PgPool,
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    change: &PlanChange,
    now: OffsetDateTime,
) -> Result<Result<Applied, Refusal>, DbErr> {
    // The account first, as the renewal job locks them.
    let account = Account::lock(tx, workspace_id).await?;
    let Some(workspace) = Workspace::lock(tx, workspace_id).await? else {
        return Ok(Err(Refusal::NotFound));
    };
    let plan = plans::Entity::find_by_id(change.plan_id.clone())
        .filter(plans::Column::DeletedAt.is_null())
        .one(tx)
        .await?
        .map(Plan::from);
    let change = &PlanChange {
        seats: plan
            .as_ref()
            .map_or(change.seats, |plan| plan.terms().billed_seats(change.seats)),
        ..change.clone()
    };
    let in_use = seats_in_use(state, master, &workspace).await?;
    if let Some(refused) = refusal(
        &workspace,
        account.as_ref(),
        plan.as_ref(),
        change,
        in_use,
        now,
    ) {
        return Ok(Err(refused));
    }
    let (Some(account), Some(plan)) = (account, plan) else {
        return Ok(Err(Refusal::NotPaying));
    };

    let dropped_scheduled = account.scheduled().is_some();
    engine::apply_change(tx, workspace_id, &plan.id, change.seats, change.unit_amount).await?;
    account::schedule(tx, workspace_id, None).await?;
    engine::clear_cancel(tx, workspace_id).await?;

    let cycle = workspace.cycle();
    Ok(Ok(Applied {
        from_plan_id: workspace.plan_id.clone(),
        from_seats: i64::from(workspace.purchased_seats),
        from_unit_amount: account.unit_amount.map(i64::from),
        to: change.clone(),
        plan_name: plan.name.clone(),
        cycle: cycle.as_str(),
        list_price: plan.unit_amount(cycle),
        period_end: workspace.period_end.clone(),
        dropped_scheduled,
        undid_cancel: workspace.cancel_at_period_end,
    }))
}

#[cfg(test)]
mod tests {
    use weldsuite_core_domain::plan_extras::Extras;

    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    fn now() -> OffsetDateTime {
        crate::period::parse_iso(NOW).expect("now")
    }

    fn workspace() -> Workspace {
        Workspace {
            id: "ws_1".to_owned(),
            clerk_org_id: None,
            name: "Acme".to_owned(),
            plan_id: Some("pln_starter".to_owned()),
            purchased_seats: 3,
            subscription_status: Some("active".to_owned()),
            subscription_cycle: Some("monthly".to_owned()),
            period_start: Some("2026-12-01T00:00:00.000Z".to_owned()),
            period_end: Some("2027-01-01T00:00:00.000Z".to_owned()),
            cancel_at_period_end: false,
            billing_mode: "direct".to_owned(),
            is_active: true,
            paid_plan_required: false,
            trial_expired_at: None,
            scheduled_deletion_at: None,
            comp_granted_at: None,
            comp_ends_at: None,
            audience: None,
        }
    }

    fn account() -> Account {
        Account {
            id: "bac_1".to_owned(),
            customer_id: Some("cst_1".to_owned()),
            mandate_id: Some("mdt_1".to_owned()),
            unit_amount: Some(1200),
            currency: "EUR".to_owned(),
            anchor_day: Some(1),
            next_charge_at: Some("2027-01-01T00:00:00.000Z".to_owned()),
            scheduled_plan_id: None,
            scheduled_seats: None,
            scheduled_cycle: None,
            past_due_since: None,
            past_due_payment_id: None,
            extras: Extras::default(),
            scheduled_extras: Extras::default(),
        }
    }

    fn plan(id: &str, slug: &str) -> Plan {
        Plan {
            id: id.to_owned(),
            name: slug.to_owned(),
            slug: slug.to_owned(),
            description: None,
            price_monthly: "25.00".to_owned(),
            price_yearly: "0.00".to_owned(),
            currency: "EUR".to_owned(),
            included_users: None,
            monthly_credits: None,
            features: None,
            max_users: None,
            max_custom_domains: None,
            remove_branding: false,
            is_active: true,
            is_default: false,
            has_api_access: false,
            sort_order: 1,
            badge: None,
        }
    }

    fn change(plan_id: &str, seats: i64, unit_amount: i64) -> PlanChange {
        PlanChange {
            plan_id: plan_id.to_owned(),
            seats,
            unit_amount,
        }
    }

    fn refused(
        workspace: &Workspace,
        account: Option<&Account>,
        plan: Option<&Plan>,
        ask: &PlanChange,
    ) -> Option<Refusal> {
        refusal(workspace, account, plan, ask, 2, now())
    }

    #[test]
    fn a_paying_workspace_moves_to_any_paid_plan_at_any_price() {
        let business = plan("pln_business", "business");
        let ask = change("pln_business", 5, 2000);
        assert_eq!(
            refused(&workspace(), Some(&account()), Some(&business), &ask),
            None
        );
        // Free seats, and an unpriced ("on request") plan.
        let mut enterprise = plan("pln_enterprise", "enterprise");
        enterprise.price_monthly = "0.00".to_owned();
        let free_seats = change("pln_enterprise", 5, 0);
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&enterprise),
                &free_seats
            ),
            None
        );
        // The same plan at another price, or with more seats.
        let starter = plan("pln_starter", "starter");
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&starter),
                &change("pln_starter", 3, 900)
            ),
            None
        );
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&starter),
                &change("pln_starter", 4, 1200)
            ),
            None
        );
    }

    #[test]
    fn only_a_running_subscription_on_mollie_is_changed() {
        let business = plan("pln_business", "business");
        let ask = change("pln_business", 5, 2000);
        assert_eq!(
            refused(&workspace(), None, Some(&business), &ask),
            Some(Refusal::NotPaying)
        );
        let mut no_charge = account();
        no_charge.next_charge_at = None;
        assert_eq!(
            refused(&workspace(), Some(&no_charge), Some(&business), &ask),
            Some(Refusal::NotPaying)
        );
        let mut ended = workspace();
        ended.period_end = Some("2026-12-20T00:00:00.000Z".to_owned());
        assert_eq!(
            refused(&ended, Some(&account()), Some(&business), &ask),
            Some(Refusal::NotPaying)
        );
        let mut canceled = workspace();
        canceled.subscription_status = Some("canceled".to_owned());
        assert_eq!(
            refused(&canceled, Some(&account()), Some(&business), &ask),
            Some(Refusal::NotPaying)
        );
        let mut partner = workspace();
        partner.billing_mode = "partner".to_owned();
        assert_eq!(
            refused(&partner, Some(&account()), Some(&business), &ask),
            Some(Refusal::NotPaying)
        );
        let mut dollars = account();
        dollars.currency = "USD".to_owned();
        assert_eq!(
            refused(&workspace(), Some(&dollars), Some(&business), &ask),
            Some(Refusal::NotEur)
        );
    }

    #[test]
    fn an_open_charge_or_a_comp_comes_first() {
        let business = plan("pln_business", "business");
        let ask = change("pln_business", 5, 2000);
        let mut past_due = account();
        past_due.past_due_payment_id = Some("bpy_1".to_owned());
        assert_eq!(
            refused(&workspace(), Some(&past_due), Some(&business), &ask),
            Some(Refusal::PastDue)
        );
        let mut comped = workspace();
        comped.comp_granted_at = Some("2026-12-01T00:00:00.000Z".to_owned());
        assert_eq!(
            refused(&comped, Some(&account()), Some(&business), &ask),
            Some(Refusal::Comped)
        );
        // A comp that has ended is no comp.
        comped.comp_ends_at = Some("2026-12-10T00:00:00.000Z".to_owned());
        assert_eq!(
            refused(&comped, Some(&account()), Some(&business), &ask),
            None
        );
    }

    #[test]
    fn the_plan_must_be_a_paid_euro_plan() {
        let ask = change("pln_x", 5, 2000);
        assert_eq!(
            refused(&workspace(), Some(&account()), None, &ask),
            Some(Refusal::NoPlan)
        );
        let free = plan("pln_x", "free");
        assert_eq!(
            refused(&workspace(), Some(&account()), Some(&free), &ask),
            Some(Refusal::FreePlan)
        );
        let mut dollars = plan("pln_x", "business");
        dollars.currency = "USD".to_owned();
        assert_eq!(
            refused(&workspace(), Some(&account()), Some(&dollars), &ask),
            Some(Refusal::PlanNotEur)
        );
    }

    #[test]
    fn seats_and_price_stay_in_range() {
        let mut business = plan("pln_business", "business");
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&business),
                &change("pln_business", 5, -1)
            ),
            Some(Refusal::Price)
        );
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&business),
                &change("pln_business", 5, MAX_SEAT_PRICE + 1)
            ),
            Some(Refusal::Price)
        );
        // Two members or invitations in use.
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&business),
                &change("pln_business", 1, 2000)
            ),
            Some(Refusal::Seats { min: 2, max: None })
        );
        business.max_users = Some(10);
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&business),
                &change("pln_business", 11, 2000)
            ),
            Some(Refusal::Seats {
                min: 2,
                max: Some(10)
            })
        );
        // At least one seat, even with nobody in it.
        assert_eq!(
            refusal(
                &workspace(),
                Some(&account()),
                Some(&business),
                &change("pln_business", 0, 2000),
                0,
                now()
            ),
            Some(Refusal::Seats {
                min: 1,
                max: Some(10)
            })
        );
    }

    #[test]
    fn nothing_to_change_is_refused() {
        let starter = plan("pln_starter", "starter");
        assert_eq!(
            refused(
                &workspace(),
                Some(&account()),
                Some(&starter),
                &change("pln_starter", 3, 1200)
            ),
            Some(Refusal::Unchanged)
        );
    }

    #[test]
    fn every_refusal_has_a_code_and_a_message() {
        let all = [
            Refusal::NotFound,
            Refusal::NotPaying,
            Refusal::NotEur,
            Refusal::PastDue,
            Refusal::Comped,
            Refusal::NoPlan,
            Refusal::FreePlan,
            Refusal::PlanNotEur,
            Refusal::Seats {
                min: 2,
                max: Some(5),
            },
            Refusal::Seats { min: 2, max: None },
            Refusal::Price,
            Refusal::Unchanged,
        ];
        for refusal in all {
            assert_ne!(refusal.code(), "");
            assert_ne!(refusal.message("Acme"), "");
        }
    }
}
