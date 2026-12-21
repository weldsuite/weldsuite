//! `/internal/billing`: staff changes to a workspace's plan, for the admin
//! console's Change plan dialog (ADR BILL-021), server to server. Not behind
//! a session: the console sends the server's `OUTBOUND_ADMIN_SECRET` as
//! `x-admin-secret` and the acting admin as `x-admin-email`
//! ([`weldsuite_kit::staff_api`]). The rules and writes are `weldsuite admin
//! billing`'s (`crate::admin_billing`), so only an active non-viewer staff
//! member changes anything, every change is audited, and the console and the
//! command line can't drift apart.
//!
//! - `POST /workspaces/{id}/plan` `{ planId, seats, unitAmount, reason }`: a
//!   workspace paying through Mollie moves to the plan and seats now, at
//!   `unitAmount` cents per seat per cycle from the next renewal
//!   (`weldsuite_core_billing::staff`). `{ data: { planId, planName, seats,
//!   unitAmount, cycle, listPrice, periodEnd, droppedScheduled, undidCancel
//!   } }`. 409 with the refusal's code (`NOT_PAYING`, `PAST_DUE`, `COMPED`,
//!   `NO_PLAN`, `FREE_PLAN`, `SEATS` with `details: { min, max }`, `PRICE`,
//!   `UNCHANGED`, …).
//! - `POST /workspaces/{id}/comp` `{ planId?, seats?, until?, reason }`: a
//!   complimentary plan (ADR BILL-011), until the end of `until`
//!   (`YYYY-MM-DD`) or open-ended. `{ data: { message } }`.
//! - `POST /workspaces/{id}/uncomp` `{ reason }`: ends the comp now.
//!   `{ data: { message } }`.
//!
//! 400 `VALIDATION_ERROR` or `BAD_REQUEST` on a bad body, 403 `FORBIDDEN`
//! when the admin isn't a writing staff member, 409 `REFUSED` when
//! `weldsuite admin billing` refuses (its message says why).

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use http::{HeaderMap, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_core_billing::BillingState;
use weldsuite_core_billing::staff::{Applied, PlanChange, Refusal};
use weldsuite_kit::validation::json_body;
use weldsuite_kit::{ApiError, Data};
use weldsuite_staff_domain::StaffError;
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::staff;

use crate::admin_billing::{self, BillingCommand};

/// The longest body accepted: a few ids, numbers and a reason.
const MAX_BODY: usize = 16 * 1024;

/// The longest reason kept, as the console's other writes keep it.
const MAX_REASON: usize = 500;

#[derive(Clone)]
pub(crate) struct BillingApi {
    pub(crate) master: PgPool,
    /// Plan billing, when the install has it on.
    pub(crate) billing: Option<BillingState>,
    /// `OUTBOUND_ADMIN_SECRET`.
    pub(crate) secret: Option<std::sync::Arc<str>>,
}

pub(crate) fn routes<S>(api: BillingApi) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/workspaces/{id}/plan", post(plan))
        .route("/workspaces/{id}/comp", post(comp))
        .route("/workspaces/{id}/uncomp", post(uncomp))
        .with_state(api)
}

/// The acting admin and the body, or the refusal: the secret and the admin
/// first ([`weldsuite_kit::staff_api::acting_admin`]), then a JSON object
/// with a reason of at least 3 characters.
fn request(
    api: &BillingApi,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<(String, Value, String), Box<Response>> {
    let email = weldsuite_kit::staff_api::acting_admin(api.secret.as_deref(), headers)?;
    if body.len() > MAX_BODY {
        return Err(Box::new(
            ApiError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "The request body is too large",
            )
            .into_response(),
        ));
    }
    let content_type = headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = match json_body(content_type, body) {
        Ok(body) if body.is_object() => body,
        _ => {
            return Err(Box::new(
                ApiError::bad_request("Invalid request body").into_response(),
            ));
        }
    };
    let reason: String = body
        .get("reason")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .chars()
        .take(MAX_REASON)
        .collect();
    if reason.chars().count() < 3 {
        return Err(Box::new(
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "Give a reason of at least 3 characters",
            )
            .into_response(),
        ));
    }
    Ok((email, body, reason))
}

/// A `StaffError` as the answer: a refusal is 403 when it is about who asks
/// (not staff, a viewer), else 409 with the command line's message.
fn failed(error: &StaffError, about_the_actor: bool) -> Response {
    match error {
        StaffError::Refused(message) if about_the_actor => {
            ApiError::new(StatusCode::FORBIDDEN, "FORBIDDEN", message.clone()).into_response()
        }
        StaffError::Refused(message) => {
            ApiError::new(StatusCode::CONFLICT, "REFUSED", message.clone()).into_response()
        }
        StaffError::Database(db_error) => {
            tracing::error!(error = %weldsuite_db::db_error_text(db_error), "billing api: database");
            ApiError::internal().into_response()
        }
    }
}

/// An optional whole number in `body[field]`: `Ok(None)` when absent or
/// null, `Err` when it isn't a whole number.
fn whole(body: &Value, field: &str) -> Result<Option<i64>, ()> {
    match body.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value.as_i64().map(Some).ok_or(()),
    }
}

/// An optional non-empty string in `body[field]`.
fn text<'a>(body: &'a Value, field: &str) -> Option<&'a str> {
    body.get(field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn invalid() -> Response {
    ApiError::bad_request("Invalid request body").into_response()
}

async fn plan(
    State(api): State<BillingApi>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (email, body, reason) = match request(&api, &headers, &body) {
        Ok(parts) => parts,
        Err(refusal) => return *refusal,
    };
    let (Some(plan_id), Ok(Some(seats)), Ok(Some(unit_amount))) = (
        text(&body, "planId"),
        whole(&body, "seats"),
        whole(&body, "unitAmount"),
    ) else {
        return invalid();
    };
    let actor = match staff::writer(&api.master, &email).await {
        Ok(actor) => actor,
        Err(error) => return failed(&error, true),
    };
    let workspace = match find_workspace(&api.master, &id).await {
        Ok(found) if !found.deleted => found,
        Ok(found) => return refused(&Refusal::NotFound, &found.name),
        Err(error) => return failed(&error, false),
    };
    let change = PlanChange {
        plan_id: plan_id.to_owned(),
        seats,
        unit_amount,
    };
    match admin_billing::change_plan(
        &api.master,
        api.billing.as_ref(),
        &workspace.id,
        &change,
        &actor.email,
        &reason,
        false,
    )
    .await
    {
        Ok(Ok(applied)) => Data(applied_json(&applied)).into_response(),
        Ok(Err(refusal)) => refused(&refusal, &workspace.name),
        Err(error) => failed(&error, false),
    }
}

/// A refusal of the plan change: 409 with its code, its English message and,
/// for seats, the range.
fn refused(refusal: &Refusal, workspace: &str) -> Response {
    let error = ApiError::new(
        StatusCode::CONFLICT,
        refusal.code(),
        refusal.message(workspace),
    );
    match refusal {
        Refusal::Seats { min, max } => error.with_details(json!({ "min": min, "max": max })),
        _ => error,
    }
    .into_response()
}

fn applied_json(applied: &Applied) -> Value {
    json!({
        "planId": applied.to.plan_id,
        "planName": applied.plan_name,
        "seats": applied.to.seats,
        "unitAmount": applied.to.unit_amount,
        "cycle": applied.cycle,
        "listPrice": applied.list_price,
        "periodEnd": applied.period_end,
        "droppedScheduled": applied.dropped_scheduled,
        "undidCancel": applied.undid_cancel,
    })
}

/// Runs `command` as `weldsuite admin billing` would, as `email`.
async fn run(api: &BillingApi, command: BillingCommand, email: &str, reason: &str) -> Response {
    // Who may act is checked first, so that refusal is a 403.
    if let Err(error) = staff::writer(&api.master, email).await {
        return failed(&error, true);
    }
    match admin_billing::execute_with(
        &api.master,
        api.billing.as_ref(),
        &command,
        Some(email),
        reason,
        false,
    )
    .await
    {
        Ok(message) => Data(json!({ "message": message.trim_end() })).into_response(),
        Err(error) => failed(&error, false),
    }
}

async fn comp(
    State(api): State<BillingApi>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (email, body, reason) = match request(&api, &headers, &body) {
        Ok(parts) => parts,
        Err(refusal) => return *refusal,
    };
    let Ok(seats) = whole(&body, "seats") else {
        return invalid();
    };
    if seats.is_some_and(|seats| seats <= 0) {
        return invalid();
    }
    let until = text(&body, "until");
    let date = time::format_description::well_known::Iso8601::DATE;
    if until.is_some_and(|until| time::Date::parse(until, &date).is_err()) {
        return invalid();
    }
    let command = BillingCommand::Comp {
        workspace: id,
        plan: text(&body, "planId").map(str::to_owned),
        seats,
        until: until.map(str::to_owned),
    };
    run(&api, command, &email, &reason).await
}

async fn uncomp(
    State(api): State<BillingApi>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (email, _, reason) = match request(&api, &headers, &body) {
        Ok(parts) => parts,
        Err(refusal) => return *refusal,
    };
    run(
        &api,
        BillingCommand::Uncomp { workspace: id },
        &email,
        &reason,
    )
    .await
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use http::Request;
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;

    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    fn api(secret: Option<&str>) -> Router {
        // Never connected: every case here is answered before the database.
        let master = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://u:p@127.0.0.1:1/db")
            .expect("url");
        routes(BillingApi {
            master,
            billing: None,
            secret: secret.map(std::sync::Arc::from),
        })
    }

    async fn call(router: Router, request: Request<Body>) -> (u16, Value) {
        let response = router.oneshot(request).await.expect("response");
        let status = response.status().as_u16();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn post(path: &str, secret: &str, email: Option<&str>, body: &str) -> Request<Body> {
        let mut request = Request::post(path)
            .header("x-admin-secret", secret)
            .header("content-type", "application/json");
        if let Some(email) = email {
            request = request.header("x-admin-email", email);
        }
        request.body(Body::from(body.to_owned())).expect("request")
    }

    const PLAN: &str = "/workspaces/ws_1/plan";

    #[tokio::test]
    async fn the_console_must_prove_itself() {
        let (status, body) = call(api(None), post(PLAN, SECRET, Some("a@b.eu"), "{}")).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (503, Some("NOT_CONFIGURED"))
        );
        let (status, _) = call(api(Some(SECRET)), post(PLAN, "wrong", Some("a@b.eu"), "{}")).await;
        assert_eq!(status, 401);
        let (status, body) = call(api(Some(SECRET)), post(PLAN, SECRET, None, "{}")).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (400, Some("BAD_REQUEST"))
        );
    }

    #[tokio::test]
    async fn every_write_needs_a_reason() {
        for path in [PLAN, "/workspaces/ws_1/comp", "/workspaces/ws_1/uncomp"] {
            let (status, body) = call(
                api(Some(SECRET)),
                post(path, SECRET, Some("ops@example.eu"), r#"{"reason":"x"}"#),
            )
            .await;
            assert_eq!(
                (status, body["error"]["code"].as_str()),
                (400, Some("VALIDATION_ERROR")),
                "{path}"
            );
        }
        let (status, _) = call(
            api(Some(SECRET)),
            post(PLAN, SECRET, Some("ops@example.eu"), "not json"),
        )
        .await;
        assert_eq!(status, 400);
        let (status, _) = call(
            api(Some(SECRET)),
            post(PLAN, SECRET, Some("ops@example.eu"), "[]"),
        )
        .await;
        assert_eq!(status, 400);
    }

    #[tokio::test]
    async fn a_plan_change_names_plan_seats_and_price() {
        for body in [
            r#"{"reason":"deal","seats":5,"unitAmount":1900}"#,
            r#"{"reason":"deal","planId":"pln_1","unitAmount":1900}"#,
            r#"{"reason":"deal","planId":"pln_1","seats":5}"#,
            r#"{"reason":"deal","planId":"pln_1","seats":"5","unitAmount":1900}"#,
            r#"{"reason":"deal","planId":"pln_1","seats":5,"unitAmount":19.5}"#,
        ] {
            let (status, body_out) = call(
                api(Some(SECRET)),
                post(PLAN, SECRET, Some("ops@example.eu"), body),
            )
            .await;
            assert_eq!(
                (status, body_out["error"]["code"].as_str()),
                (400, Some("BAD_REQUEST")),
                "{body}"
            );
        }
    }

    #[tokio::test]
    async fn a_comp_checks_its_seats_and_date() {
        for body in [
            r#"{"reason":"demo","seats":0}"#,
            r#"{"reason":"demo","seats":"3"}"#,
            r#"{"reason":"demo","until":"next week"}"#,
        ] {
            let (status, _) = call(
                api(Some(SECRET)),
                post(
                    "/workspaces/ws_1/comp",
                    SECRET,
                    Some("ops@example.eu"),
                    body,
                ),
            )
            .await;
            assert_eq!(status, 400, "{body}");
        }
    }

    #[test]
    fn a_seat_refusal_carries_the_range() {
        let response = refused(
            &Refusal::Seats {
                min: 3,
                max: Some(10),
            },
            "Acme",
        );
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }
}
