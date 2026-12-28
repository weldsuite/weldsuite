//! Company lookup for the "new company" form (`weldsuite-company-lookup`):
//!
//! - `GET /companies/lookup/kvk?q=` the KvK register's hits for a name, KvK
//!   number or branch number (free). `available: false` when the install has
//!   no KvK key, so the form leaves the KvK search out.
//! - `GET /companies/lookup/kvk/{kvkNumber}?branch=` the details of the
//!   company picked (a paid KvK call, capped per workspace per day; off, and
//!   `details: false` in the search's answer, unless `KVK_DAILY_LIMIT` is set).
//! - `GET /companies/lookup/vat?number=` an EU VAT number against VIES.
//!
//! All three only read: nothing is written to the company until the user
//! saves the form, which publishes its own event.

use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use weldsuite_company_lookup::{LookupError, is_branch_number, is_kvk_number};
use weldsuite_kit::{ApiError, Data};

use crate::{Answer, Caller, CrmState, Refusal, answer, query_map};

const LOG: &str = "company-lookup";

fn refusal(error: LookupError) -> Refusal {
    match error {
        LookupError::NotConfigured => {
            ApiError::unavailable("The KvK lookup is not set up on this install.").into()
        }
        LookupError::DetailsOff => {
            ApiError::unavailable("KvK company details are switched off. Fill them in by hand.")
                .into()
        }
        LookupError::Limited => ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "This workspace has used today's company lookups. Fill in the details by hand, or try again tomorrow.",
        )
        .into(),
        LookupError::Unavailable(reason) => {
            tracing::warn!(reason, "[crm-api/{LOG}] register unavailable");
            ApiError::unavailable(
                "The register can't be reached right now. Fill in the details by hand.",
            )
            .into()
        }
        LookupError::Db(error) => error.into(),
    }
}

fn query_param(query: Option<&str>, name: &str) -> String {
    query_map(query)
        .get(name)
        .map(|v| v.trim().to_owned())
        .unwrap_or_default()
}

/// `GET /companies/lookup/kvk?q=`.
pub(crate) async fn kvk_search(
    State(state): State<CrmState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let q = query_param(query.as_deref(), "q");
    answer(
        run_kvk_search(&state, &caller, &q).await,
        LOG,
        "Failed to search the KvK register",
    )
}

async fn run_kvk_search(state: &CrmState, caller: &Caller, q: &str) -> Answer {
    let found = state
        .lookup
        .kvk_search(&caller.workspace_id, q)
        .await
        .map_err(refusal)?;
    Ok(Data(found).into_response())
}

/// `GET /companies/lookup/kvk/{kvkNumber}?branch=`.
pub(crate) async fn kvk_details(
    State(state): State<CrmState>,
    caller: Caller,
    Path(kvk_number): Path<String>,
    RawQuery(query): RawQuery,
) -> Response {
    let kvk_number = kvk_number.trim().to_owned();
    if !is_kvk_number(&kvk_number) {
        return ApiError::bad_request("Give an 8-digit KvK number.").into_response();
    }
    let branch = query_param(query.as_deref(), "branch");
    let branch = (!branch.is_empty()).then_some(branch);
    if branch.as_deref().is_some_and(|b| !is_branch_number(b)) {
        return ApiError::bad_request("Give a 12-digit branch number.").into_response();
    }
    answer(
        run_kvk_details(&state, &caller, &kvk_number, branch.as_deref()).await,
        LOG,
        "Failed to look up the KvK registration",
    )
}

async fn run_kvk_details(
    state: &CrmState,
    caller: &Caller,
    kvk_number: &str,
    branch: Option<&str>,
) -> Answer {
    let details = state
        .lookup
        .kvk_details(&caller.workspace_id, kvk_number, branch)
        .await
        .map_err(refusal)?;
    match details {
        Some(details) => Ok(Data(details).into_response()),
        None => Ok(ApiError::not_found("KvK registration", Some(kvk_number)).into_response()),
    }
}

/// `GET /companies/lookup/vat?number=`.
pub(crate) async fn vat_check(
    State(state): State<CrmState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let number = query_param(query.as_deref(), "number");
    if number.is_empty() || number.chars().count() > 50 {
        return ApiError::bad_request("Give a VAT number.").into_response();
    }
    answer(
        run_vat_check(&state, &caller, &number).await,
        LOG,
        "Failed to check the VAT number",
    )
}

async fn run_vat_check(state: &CrmState, caller: &Caller, number: &str) -> Answer {
    let check = state
        .lookup
        .vat_check(&caller.db, &caller.workspace_id, number)
        .await
        .map_err(refusal)?;
    Ok(Data(check).into_response())
}
