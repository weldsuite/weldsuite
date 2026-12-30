//! The two things done without asking: one new payment link after a failed
//! payment, and letting a good customer's order through its approval.

use std::collections::HashMap;

use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::ORDER_UPDATED;
use weldsuite_commerce_domain::payments::service::{self, NewOrderPayment};
use weldsuite_commerce_domain::{approvals, db as domain_db, money};
use weldsuite_core_domain::app_assistant::{self, Did};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_emails::EmailLocale;
use weldsuite_events::publish_entity_event;
use weldsuite_kit::ApiError;
use weldsuite_schema::tenant::{
    activity_logs, commerce_channels, commerce_company_settings, orders, storefront_sites,
};

use super::{APP, settings};
use crate::payments::{Settle, refuse as refuse_payment};
use crate::storefront::Principal;
use crate::{Refusal, decide, mail};

/// How a company paid its invoices.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct PaymentRecord {
    pub(crate) paid: i64,
    pub(crate) paid_late: i64,
    pub(crate) overdue: i64,
    /// Average days paid before (+) or after (-) the due date.
    pub(crate) early_days: Option<f64>,
}

/// The invoices a company paid and did not.
pub(crate) async fn payment_records(
    db: &PgPool,
    party_ids: &[String],
) -> Result<HashMap<String, PaymentRecord>, sqlx::Error> {
    if party_ids.is_empty() {
        return Ok(HashMap::new());
    }
    #[allow(
        clippy::disallowed_methods,
        reason = "filtered counts and a day difference per party, in one statement"
    )]
    let rows: Vec<Value> = sqlx::query_scalar(
        r"
        select jsonb_build_object(
          'party', counterparty_id,
          'paid', count(*) filter (where status = 'paid' and paid_at is not null),
          'late', count(*) filter (where status = 'paid' and paid_at::date > due_date::date),
          'overdue', count(*) filter (where status <> 'paid' and due_date::date < now()::date),
          'early', (avg(due_date::date - paid_at::date) filter (where status = 'paid' and paid_at is not null))::float8
        )
        from invoices
        where counterparty_id = any($1) and deleted_at is null and type = 'standard'
          and status not in ('draft', 'cancelled', 'void', 'written_off')
        group by counterparty_id
        ",
    )
    .bind(party_ids)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            Some((
                row["party"].as_str()?.to_owned(),
                PaymentRecord {
                    paid: row["paid"].as_i64().unwrap_or(0),
                    paid_late: row["late"].as_i64().unwrap_or(0),
                    overdue: row["overdue"].as_i64().unwrap_or(0),
                    early_days: row["early"].as_f64(),
                },
            ))
        })
        .collect())
}

/// Invoices a company has to have paid to count as a good customer.
pub(crate) const GOOD_PAID_INVOICES: i64 = 3;

/// Whether an order of `total` over `threshold` may pass by itself: the
/// company paid at least [`GOOD_PAID_INVOICES`] invoices, all on time, the
/// total is at most `over_limit` percent above the threshold, and the credit
/// limit holds (`within_credit`).
pub(crate) fn may_pass(
    record: PaymentRecord,
    total: i128,
    threshold: i128,
    over_limit: f64,
    within_credit: bool,
) -> bool {
    #[allow(clippy::cast_possible_truncation, reason = "0 to 50 percent")]
    let basis_points = (over_limit * 100.0).round() as i128;
    record.paid >= GOOD_PAID_INVOICES
        && record.paid_late == 0
        && record.overdue == 0
        && within_credit
        && total * 10_000 <= threshold * (10_000 + basis_points)
}

// ── good customers ──────────────────────────────────────────────────────────

/// An order of a shopper's checkout that asks for an approval because of the
/// company's threshold: approved by itself when the setting says so and
/// [`may_pass`]. `Some(payment)` (the Mollie payment, or null) when it was
/// approved, `None` when a person decides.
pub(crate) async fn pass_good_customer(
    principal: &Principal,
    order_id: &str,
    company_id: &str,
    headers: &HeaderMap,
) -> Option<Value> {
    match try_pass(principal, order_id, company_id, headers).await {
        Ok(payment) => payment,
        Err(error) => {
            // The order waits for a person, as it would have.
            tracing::warn!(%error, order_id, "[commerce] the good customer rule could not run");
            None
        }
    }
}

/// Counterparty, currency, number and customer name.
type OrderHead = (Option<String>, Option<String>, String, Option<String>);

#[allow(clippy::too_many_lines, reason = "one check after another, in order")]
async fn try_pass(
    principal: &Principal,
    order_id: &str,
    company_id: &str,
    headers: &HeaderMap,
) -> Result<Option<Value>, weldsuite_commerce_domain::Error> {
    let db = &principal.db;
    let settings = settings(db).await?;
    if !settings.does("goodCustomers") {
        return Ok(None);
    }
    let conn = orm(db);
    let order: Option<OrderHead> = orders::Entity::find_by_id(order_id)
        .select_only()
        .columns([
            orders::Column::CounterpartyId,
            orders::Column::Currency,
            orders::Column::OrderNumber,
            orders::Column::CustomerName,
        ])
        .into_tuple()
        .one(&conn)
        .await?;
    let Some((Some(party), currency, number, company_name)) = order else {
        return Ok(None);
    };
    let total: Option<sea_orm::prelude::BigDecimal> = orders::Entity::find_by_id(order_id)
        .select_only()
        .column(orders::Column::Total)
        .into_tuple()
        .one(&conn)
        .await?;
    let total = domain_db::cents_or_zero(total.as_ref());
    let currency = currency.unwrap_or_else(|| "EUR".to_owned());
    let threshold: Option<(Option<sea_orm::prelude::BigDecimal>, Option<String>)> =
        commerce_company_settings::Entity::find()
            .select_only()
            .columns([
                commerce_company_settings::Column::ApprovalThreshold,
                commerce_company_settings::Column::ApprovalThresholdCurrency,
            ])
            .filter(commerce_company_settings::Column::CompanyId.eq(company_id))
            .into_tuple()
            .one(&conn)
            .await?;
    let Some((Some(threshold), Some(code))) = threshold else {
        return Ok(None);
    };
    if !code.eq_ignore_ascii_case(&currency) {
        return Ok(None);
    }
    let threshold = domain_db::cents(&threshold);
    let record = payment_records(db, std::slice::from_ref(&party))
        .await
        .map_err(domain_db::from_sqlx)?
        .remove(&party)
        .unwrap_or_default();

    let mut tx = db.begin().await.map_err(domain_db::from_sqlx)?;
    let within =
        approvals::within_credit_limit(&mut tx, &party, order_id, total, &currency).await?;
    if !may_pass(
        record,
        total,
        threshold,
        settings.limit("overLimit"),
        within,
    ) {
        return Ok(None);
    }
    let by = approvals::Decider {
        person_id: None,
        staff: Some(json!({ "userId": "assistant", "name": "Assistant" })),
    };
    let decided = approvals::decide(&mut tx, order_id, true, None, &by).await?;
    app_assistant::record(
        &OrmConn::new(&mut tx),
        Did {
            app: APP,
            what: "approved_order",
            why: "good_customer",
            params: json!({
                "orderNumber": number,
                "company": company_name,
                "total": as_number(total),
                "limit": as_number(threshold),
            }),
            entity_type: "order",
            entity_id: order_id,
            undo: None,
        },
    )
    .await?;
    tx.commit().await.map_err(domain_db::from_sqlx)?;

    let follow = decide::Followup {
        db,
        events: &principal.state.events,
        ctx: &principal.events,
        config: &principal.state.payments,
        http: principal.state.http.as_ref(),
        mail: &principal.state.mail,
        workspace_id: &principal.workspace_id,
        user_id: "storefront",
        locale: mail::locale(None, Some(headers)),
    };
    let payment = decide::after_decision(&follow, &decided, None, None).await;
    Ok(Some(payment.unwrap_or(Value::Null)))
}

pub(crate) fn as_number(cents: i128) -> f64 {
    money::format(cents).parse().unwrap_or(0.0)
}

// ── payment links ───────────────────────────────────────────────────────────

fn unavailable() -> Refusal {
    Refusal::from(ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "PAYMENT_LINK_UNAVAILABLE",
        "A payment link cannot be sent by email right now",
    ))
}

/// The order a link is for.
struct Due {
    number: String,
    email: String,
    total: String,
    currency: String,
    channel: Option<String>,
}

async fn due(db: &PgPool, order_id: &str) -> Result<Option<Due>, Refusal> {
    type Row = (
        String,
        Option<String>,
        sea_orm::prelude::BigDecimal,
        Option<String>,
        Option<String>,
        String,
        Option<String>,
    );
    let row: Option<Row> = orders::Entity::find_by_id(order_id)
        .filter(orders::Column::DeletedAt.is_null())
        .select_only()
        .columns([
            orders::Column::OrderNumber,
            orders::Column::CustomerEmail,
            orders::Column::Total,
            orders::Column::Currency,
            orders::Column::ChannelId,
            orders::Column::Status,
            orders::Column::PaymentStatus,
        ])
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some((number, email, total, currency, channel, status, payment)) = row else {
        return Ok(None);
    };
    let email = email.map(|e| e.trim().to_owned()).filter(|e| !e.is_empty());
    let Some(email) = email else { return Ok(None) };
    if status == "cancelled" || payment.as_deref() != Some("failed") {
        return Ok(None);
    }
    Ok(Some(Due {
        number,
        email,
        total: money::format(domain_db::cents(&total)),
        currency: currency.unwrap_or_else(|| "EUR".to_owned()),
        channel,
    }))
}

/// Where the shopper lands after the new payment: where the failed one sent
/// them, without its `payment` parameter.
fn return_url(previous: Option<&str>) -> Option<String> {
    let mut url = url::Url::parse(previous?).ok()?;
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(name, _)| name != "payment")
        .map(|(name, value)| (name.into_owned(), value.into_owned()))
        .collect();
    url.set_query(None);
    if !kept.is_empty() {
        url.query_pairs_mut().extend_pairs(&kept);
    }
    Some(url.into())
}

/// Makes a payment for what the order still owes and emails its link.
pub(crate) async fn send_link(
    settle: &Settle<'_>,
    order_id: &str,
    previous_url: Option<&str>,
) -> Result<(), Refusal> {
    let http = settle.http.ok_or_else(unavailable)?;
    let public_url = settle
        .config
        .public_url
        .as_deref()
        .ok_or_else(unavailable)?;
    if settle.config.mail.is_none() {
        return Err(unavailable());
    }
    let due = due(settle.db, order_id).await?.ok_or_else(unavailable)?;
    let app = settle.config.app_url.as_deref().unwrap_or(public_url);
    let redirect = return_url(previous_url).unwrap_or_else(|| {
        let home = format!("{}/", app.trim_end_matches('/'));
        weldsuite_mollie::with_query(&home, "order", order_id).unwrap_or(home)
    });
    let env = settle.config.env(settle.db, http);
    let payment = service::create_for_order(
        &env,
        &NewOrderPayment {
            order_id,
            workspace_id: settle.workspace_id,
            redirect_url: &redirect,
            public_url,
            locale: None,
            fee: crate::payments::fee_rule(settle.config, settle.workspace_id).await,
        },
    )
    .await
    .map_err(refuse_payment)?;
    let sent = match payment["checkoutUrl"].as_str() {
        Some(checkout) => {
            let (shop, locale) = shop_of(settle.db, due.channel.as_deref()).await;
            mail::payment_link(
                &settle.config.mail,
                &shop,
                &due.email,
                &due.number,
                &due.currency,
                &due.total,
                checkout,
                locale,
            )
            .await
        }
        None => false,
    };
    if !sent {
        // Nothing reached the customer: the order still waits for a person.
        orders::Entity::update_many()
            .col_expr(orders::Column::PaymentStatus, Expr::value("failed"))
            .filter(orders::Column::Id.eq(order_id))
            .filter(orders::Column::PaymentStatus.eq("pending"))
            .exec(&orm(settle.db))
            .await?;
        return Err(unavailable());
    }
    let data = json!({ "id": order_id, "orderNumber": due.number });
    publish_entity_event(settle.events, settle.ctx, ORDER_UPDATED, order_id, &data);
    Ok(())
}

/// The shop's name and the language of its online store.
async fn shop_of(db: &PgPool, channel_id: Option<&str>) -> (String, EmailLocale) {
    let fallback = ("Shop".to_owned(), EmailLocale::EN);
    let Some(channel) = channel_id else {
        return fallback;
    };
    let name: Option<String> = commerce_channels::Entity::find_by_id(channel)
        .select_only()
        .column(commerce_channels::Column::Name)
        .into_tuple()
        .one(&orm(db))
        .await
        .ok()
        .flatten();
    let locale: Option<String> = storefront_sites::Entity::find()
        .select_only()
        .column(storefront_sites::Column::Locale)
        .filter(storefront_sites::Column::ChannelId.eq(channel))
        .filter(storefront_sites::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await
        .ok()
        .flatten();
    (
        name.unwrap_or(fallback.0),
        locale.map_or(EmailLocale::EN, |tag| EmailLocale::from_tag(&tag)),
    )
}

/// A payment failed or expired: one new link for the order, once, when the
/// setting says so. Runs on the payment provider's webhook (and staff's
/// read-back), never on a timer. Anything missing leaves a question.
pub(crate) async fn after_failed_payment(settle: &Settle<'_>, order_id: &str, payment_id: &str) {
    if let Err(error) = try_link(settle, order_id, payment_id).await {
        if let Refusal::Database(error) = error {
            tracing::error!(%error, order_id, "[commerce] the payment link could not be sent");
        } else {
            tracing::warn!(order_id, "[commerce] the payment link could not be sent");
        }
    }
}

async fn try_link(settle: &Settle<'_>, order_id: &str, payment_id: &str) -> Result<(), Refusal> {
    if !settings(settle.db).await?.does("paymentLinks")
        || settle.config.mail.is_none()
        || settle.http.is_none()
        || due(settle.db, order_id).await?.is_none()
    {
        return Ok(());
    }
    let Some(claim) = claim(settle.db, order_id).await? else {
        return Ok(());
    };
    let previous = service::by_id(settle.db, payment_id)
        .await?
        .and_then(|p| p["redirectUrl"].as_str().map(str::to_owned));
    let sent = send_link(settle, order_id, previous.as_deref()).await;
    if sent.is_err() {
        activity_logs::Entity::delete_many()
            .filter(activity_logs::Column::Id.eq(claim.as_str()))
            .exec(&orm(settle.db))
            .await?;
    }
    sent
}

/// The order's one automatic link, taken under a lock on the order so two
/// webhooks cannot both send it. The row is what Done for you shows; `None`
/// when it went out already.
async fn claim(db: &PgPool, order_id: &str) -> Result<Option<String>, Refusal> {
    let mut tx = db.begin().await?;
    let conn = OrmConn::new(&mut tx);
    let order: Option<(String, Option<String>)> = orders::Entity::find_by_id(order_id)
        .select_only()
        .columns([orders::Column::OrderNumber, orders::Column::CustomerName])
        .lock_exclusive()
        .into_tuple()
        .one(&conn)
        .await?;
    let Some((number, customer)) = order else {
        return Ok(None);
    };
    let before: Option<String> = activity_logs::Entity::find()
        .select_only()
        .column(activity_logs::Column::Id)
        .filter(activity_logs::Column::ActivityType.eq(format!("{APP}_did")))
        .filter(activity_logs::Column::Description.eq("sent_payment_link"))
        .filter(activity_logs::Column::EntityId.eq(order_id))
        .into_tuple()
        .one(&conn)
        .await?;
    if before.is_some() {
        return Ok(None);
    }
    let id = app_assistant::record(
        &conn,
        Did {
            app: APP,
            what: "sent_payment_link",
            why: "payment_failed",
            params: json!({ "orderNumber": number, "customer": customer }),
            entity_type: "order",
            entity_id: order_id,
            undo: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Some(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_return_page_loses_the_old_payment() {
        assert_eq!(
            return_url(Some("https://shop.test/r?order=o1&payment=p1")).as_deref(),
            Some("https://shop.test/r?order=o1")
        );
        assert_eq!(
            return_url(Some("https://shop.test/r?payment=p1")).as_deref(),
            Some("https://shop.test/r")
        );
        assert_eq!(return_url(None), None);
    }

    #[test]
    fn a_good_customer_has_a_record_and_stays_close() {
        let good = PaymentRecord {
            paid: 3,
            ..PaymentRecord::default()
        };
        assert!(may_pass(good, 11_000, 10_000, 10.0, true));
        assert!(!may_pass(good, 11_001, 10_000, 10.0, true));
        assert!(!may_pass(good, 10_500, 10_000, 10.0, false));
        assert!(!may_pass(
            PaymentRecord { paid: 2, ..good },
            10_100,
            10_000,
            10.0,
            true
        ));
        assert!(!may_pass(
            PaymentRecord {
                paid_late: 1,
                ..good
            },
            10_100,
            10_000,
            10.0,
            true
        ));
        assert!(!may_pass(
            PaymentRecord { overdue: 1, ..good },
            10_100,
            10_000,
            10.0,
            true
        ));
    }
}
