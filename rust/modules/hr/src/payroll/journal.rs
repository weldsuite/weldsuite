//! The WeldBooks journal of an approved pay run
//! (`services/weldhr/payroll/journal.ts`, `createBooksBridge` in `deps.ts`).
//!
//! Net pay is derived as gross − employee taxes − employee deductions, so
//! the entry balances by construction whatever the engine rounded. A
//! correction run has signed totals.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{JOURNAL_ENTRY_CREATED, PAYROLL_IMPORT_CREATED};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_events::{EntityEvent, EventContext, EventSource};
use weldsuite_schema::tenant::hr_pay_runs;

use super::Deps;
use super::common::BOOKS_NOT_ENABLED;
use super::employer_context::{PayrollEmployer, load_employer_for_payroll};
use super::runs::{int_of, require_run, s};
use crate::books::FILING_ROUNDING_PATH;
use crate::{BooksRequest, HrError, HrState};

fn n(x: f64) -> Value {
    weldsuite_core_domain::js::number_value(x)
}

/// `journalTotalsFor(totals)`.
pub(crate) fn journal_totals_for(totals: &Value) -> Value {
    let c = |key: &str| totals[key].as_f64().unwrap_or(0.0);
    let gross = c("grossCents");
    let net_excluding_reimbursements =
        gross - c("employeeTaxesCents") - c("employeeDeductionsCents");
    let benefits =
        c("employerCostCents") - gross - c("employerTaxesCents") - c("reimbursementsCents");
    let engine_net = c("netCents") - c("reimbursementsCents");
    if engine_net != net_excluding_reimbursements {
        tracing::warn!(
            difference = engine_net - net_excluding_reimbursements,
            "[payroll] run net pay differs from gross minus taxes and deductions; the journal uses the derived figure"
        );
    }
    json!({
        "grossWages": n(gross / 100.0),
        "employerTaxes": n(c("employerTaxesCents") / 100.0),
        "employerBenefits": n(benefits / 100.0),
        "reimbursements": n(c("reimbursementsCents") / 100.0),
        "employeeTaxes": n(c("employeeTaxesCents") / 100.0),
        "employeeDeductions": n(c("employeeDeductionsCents") / 100.0),
        "netPay": n(net_excluding_reimbursements / 100.0),
    })
}

/// The WeldBooks entity an employer's payroll posts to: its legal entity,
/// when WeldBooks is enabled for it. An employer from before the entities
/// keeps its WeldBooks link.
fn books_entity_of(employer: &PayrollEmployer) -> Option<&str> {
    match employer.row["legalEntityId"]
        .as_str()
        .filter(|v| !v.is_empty())
    {
        Some(entity) => employer.links.books_enabled.then_some(entity),
        None => employer.row["accountingEntityId"]
            .as_str()
            .filter(|v| !v.is_empty()),
    }
}

/// `JournalOutcome`.
pub(crate) struct JournalOutcome {
    pub(crate) status: &'static str,
    pub(crate) error: Option<String>,
    pub(crate) journal_entry_id: Option<String>,
}

fn failed(error: impl Into<String>) -> JournalOutcome {
    let error: String = error.into();
    let cut: String =
        String::from_utf16_lossy(&error.encode_utf16().take(500).collect::<Vec<u16>>());
    JournalOutcome {
        status: "failed",
        error: Some(cut),
        journal_entry_id: None,
    }
}

/// `postPayroll` over `BOOKS_INTERNAL`, read as the TypeScript bridge reads
/// books-api's answer.
async fn post_payroll(state: &HrState, db: &PgPool, deps: &Deps, body: Value) -> JournalOutcome {
    let Some(books) = &deps.books else {
        return JournalOutcome {
            status: "skipped",
            error: Some(
                "The WeldBooks link (BOOKS_INTERNAL) is not configured on this worker".into(),
            ),
            journal_entry_id: None,
        };
    };
    let request = BooksRequest {
        method: "POST".into(),
        path: "/internal/payroll/imports".into(),
        workspace_key: deps.workspace_key.clone(),
        body,
    };
    let response = match books.call(db, request).await {
        Ok(response) => response,
        Err(error) => return failed(error),
    };
    if let Some(event) = &response.created_event {
        // books-api's route publishes `payroll_import:created` as the system;
        // in-process, hr publishes it with the same context.
        let id = event["id"].as_str().unwrap_or("").to_owned();
        let context = EventContext::new(deps.workspace_key.clone(), "system", EventSource::System);
        state.events.publish(
            &context,
            EntityEvent::new(PAYROLL_IMPORT_CREATED, id, event.clone()),
        );
    }
    let body: Option<Value> = serde_json::from_str(&response.body).ok();
    let data = body.as_ref().map(|b| &b["data"]);
    let import_id = data
        .and_then(|d| d["importId"].as_str())
        .filter(|v| !v.is_empty());
    let ok = (200..300).contains(&response.status);
    let Some(_import) = import_id.filter(|_| ok) else {
        let message = body
            .as_ref()
            .and_then(|b| b["error"]["message"].as_str())
            .map_or_else(
                || format!("books-api answered {}", response.status),
                str::to_owned,
            );
        return failed(message);
    };
    let data = data.cloned().unwrap_or(Value::Null);
    if data["status"] == "reversed" {
        return failed("This payroll was posted to WeldBooks and has since been reversed there.");
    }
    JournalOutcome {
        status: "posted",
        error: None,
        journal_entry_id: data["journalEntryId"].as_str().map(str::to_owned),
    }
}

/// `postRunJournal(db, runId, deps, { userId })`: post (or re-post, books-api
/// is idempotent per run) and record the outcome on the run.
pub(crate) async fn post_run_journal(
    state: &HrState,
    db: &PgPool,
    run_id: &str,
    deps: &Deps,
    user_id: Option<&str>,
) -> Result<JournalOutcome, HrError> {
    let run = require_run(db, run_id).await?;
    let status = s(&run, "status");
    if status != "approved" && status != "paid" {
        return Err(HrError::payroll(
            "RUN_NOT_APPROVED",
            format!("This pay run is {status}; the journal is posted once the run is approved"),
            409,
        ));
    }
    let employer = load_employer_for_payroll(db, s(&run, "employerId"), &deps.keyring).await?;
    let legal_entity = employer.row["legalEntityId"]
        .as_str()
        .filter(|v| !v.is_empty());
    let entity_id = books_entity_of(&employer);
    let employer = &employer.row;
    let outcome = match entity_id {
        None => JournalOutcome {
            status: "skipped",
            error: legal_entity.map(|_| BOOKS_NOT_ENABLED.to_owned()),
            journal_entry_id: None,
        },
        Some(_) if deps.books.is_none() => post_payroll(state, db, deps, Value::Null).await,
        Some(_) if run["totals"].is_null() => failed("The run has no totals to post"),
        Some(entity) => {
            let label = if run["kind"] == "correction" {
                "Payroll correction"
            } else {
                "Payroll"
            };
            let body = json!({
                "entityId": entity,
                "externalId": run["id"],
                "payDate": run["payDate"],
                "periodStart": run["periodStart"],
                "periodEnd": run["periodEnd"],
                "description": format!("{label} {} {} - {}", s(employer, "name"), s(&run, "periodStart"), s(&run, "periodEnd")),
                "country": run["country"],
                "totals": journal_totals_for(&run["totals"]),
                "postedBy": user_id,
            });
            post_payroll(state, db, deps, body).await
        }
    };
    // `journal_entry_id = coalesce($3, journal_entry_id)`: kept when the outcome has none.
    let mut record = hr_pay_runs::Entity::update_many()
        .col_expr(
            hr_pay_runs::Column::JournalStatus,
            Expr::value(outcome.status),
        )
        .col_expr(
            hr_pay_runs::Column::JournalError,
            Expr::value(outcome.error.clone()),
        )
        .col_expr(hr_pay_runs::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(hr_pay_runs::Column::Id.eq(run_id));
    if let Some(entry) = &outcome.journal_entry_id {
        record = record.col_expr(
            hr_pay_runs::Column::JournalEntryId,
            Expr::value(entry.clone()),
        );
    }
    record.exec(&orm(db)).await?;
    Ok(outcome)
}

/// The body of `POST /internal/payroll/filings/rounding` for a filed
/// return: what its payslips booked (`exact_cents`) and what it asks
/// (`amountDue`).
pub(crate) fn filing_rounding_body(
    entity: &str,
    filing: &Value,
    employer_name: &str,
    exact_cents: f64,
    date: &str,
    user_id: &str,
) -> Value {
    let filed = filing["amountDue"]
        .as_f64()
        .or_else(|| filing["amountDue"].as_str().and_then(|a| a.parse().ok()))
        .unwrap_or(0.0);
    let name: String = employer_name.trim().chars().take(150).collect();
    let period = format!(
        "{}-{:02}",
        int_of(filing, "taxYear"),
        int_of(filing, "period")
    );
    let description = if name.is_empty() {
        format!("Loonaangifte rounding {period}")
    } else {
        format!("Loonaangifte rounding {name} {period}")
    };
    json!({
        "entityId": entity,
        "filingId": filing["id"],
        "date": date,
        "description": description,
        "exactAmount": n(exact_cents / 100.0),
        "filedAmount": n(filed),
        "postedBy": user_id,
    })
}

/// Book what a filed loonaangifte rounded away: the pay runs credited the
/// payroll liability with the exact cents, the return rounds each total
/// down to whole euros, and WeldBooks moves the difference to its rounding
/// account so the liability ends at what the return asks. Best effort: the
/// return is filed whatever WeldBooks answers, so a failure is logged.
pub(crate) async fn book_filing_rounding(
    state: &HrState,
    db: &PgPool,
    deps: &Deps,
    filing: &Value,
    exact_cents: f64,
    date: &str,
    user_id: &str,
) {
    let Some(books) = &deps.books else {
        return;
    };
    let employer = match load_employer_for_payroll(db, s(filing, "employerId"), &deps.keyring).await
    {
        Ok(employer) => employer,
        Err(error) => {
            tracing::warn!(filing = s(filing, "id"), error = ?error, "[payroll] the loonaangifte's rounding was not booked: no employer");
            return;
        }
    };
    let Some(entity) = books_entity_of(&employer) else {
        return;
    };
    let request = BooksRequest {
        method: "POST".into(),
        path: FILING_ROUNDING_PATH.into(),
        workspace_key: deps.workspace_key.clone(),
        body: filing_rounding_body(
            entity,
            filing,
            s(&employer.row, "name"),
            exact_cents,
            date,
            user_id,
        ),
    };
    match books.call(db, request).await {
        Ok(response) if (200..300).contains(&response.status) => {
            if let Some(event) = &response.created_event {
                let id = event["id"].as_str().unwrap_or("").to_owned();
                let context =
                    EventContext::new(deps.workspace_key.clone(), "system", EventSource::System);
                state.events.publish(
                    &context,
                    EntityEvent::new(JOURNAL_ENTRY_CREATED, id, event.clone()),
                );
            }
        }
        Ok(response) => tracing::warn!(
            filing = s(filing, "id"),
            status = response.status,
            body = %response.body,
            "[payroll] WeldBooks did not book the loonaangifte's rounding difference"
        ),
        Err(error) => tracing::warn!(
            filing = s(filing, "id"),
            error = %error,
            "[payroll] WeldBooks could not be reached to book the loonaangifte's rounding difference"
        ),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::filing_rounding_body;
    use crate::books::filing_rounding_of;

    #[test]
    fn a_filed_return_asks_books_to_book_what_it_rounded_away() {
        // December 2026 on the test install: the payslips booked 1,503.87 on
        // the liability, the loonaangifte asks 1,501.
        let filing = json!({
            "id": "hrpf_dec",
            "employerId": "hrpe_1",
            "taxYear": 2026,
            "period": 12,
            "amountDue": "1501.00",
        });
        let body = filing_rounding_body(
            "ent_1",
            &filing,
            "WeldSuite",
            150_387.0,
            "2027-01-20",
            "usr_1",
        );
        assert_eq!(
            body["description"],
            "Loonaangifte rounding WeldSuite 2026-12"
        );
        let input = filing_rounding_of(&body).expect("books reads what hr sends");
        assert_eq!(input.entity_id, "ent_1");
        assert_eq!(input.filing_id, "hrpf_dec");
        assert_eq!(input.date, "2027-01-20");
        assert!((input.exact_amount - 1503.87).abs() < 1e-9);
        assert!((input.filed_amount - 1501.0).abs() < 1e-9);
        assert_eq!(input.posted_by.as_deref(), Some("usr_1"));
        let unnamed = filing_rounding_body("ent_1", &filing, " ", 0.0, "2027-01-20", "usr_1");
        assert_eq!(unnamed["description"], "Loonaangifte rounding 2026-12");
    }
}
