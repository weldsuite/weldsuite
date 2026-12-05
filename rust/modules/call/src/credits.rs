//! The prepaid credits wallet (`@weldsuite/credits`) as calls meter
//! against it: a pre-flight check before dialling, and the settlement of a
//! finished call, per started minute, idempotent on the call id. When the
//! wallet ran dry mid-call the settlement takes what it holds and writes the
//! rest off (ADR BILL-019): the wallet never goes below zero. Both go
//! through `weldsuite_core_domain::credits`, so a call spends plan tokens
//! first (BILL-018).

use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_core_domain::credits::{LedgerEntry, charge_up_to, check_credits};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::workspaces;

/// `SERVICE_CREDIT_RATES.voipCallPerMinute`.
pub(crate) const VOIP_CALL_PER_MINUTE: i64 = 3;

/// `resolveInternalWorkspaceId`: `workspaces.id` from either id of a
/// workspace.
pub(crate) async fn resolve_workspace(
    master: &PgPool,
    reference: &str,
) -> Result<Option<String>, DbErr> {
    workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await
}

/// `checkCredits(db, workspaceId, amount)`: `(available, currentBalance)`.
pub(crate) async fn check(
    master: &PgPool,
    workspace_id: &str,
    amount: i64,
) -> Result<(bool, i64), DbErr> {
    match check_credits(master, workspace_id, amount).await {
        Ok(check) => Ok((check.available, check.current_balance)),
        Err(weldsuite_core_domain::credits::CreditsError::Database(error)) => Err(error),
        Err(error) => Err(DbErr::Custom(error.to_string())),
    }
}

/// Settle a finished call: `(creditsConsumed, creditTransactionId)`, the
/// credits taken (what the wallet held, when it ran dry). `metadata` is the
/// consumption's.
pub(crate) async fn settle_call(
    master: &PgPool,
    workspace_id: &str,
    call_id: &str,
    duration_secs: i64,
    extra: (&str, Value),
    user_id: Option<&str>,
) -> Result<(i64, String), String> {
    let minutes = (duration_secs + 59) / 60;
    let cost = minutes * VOIP_CALL_PER_MINUTE;
    if cost <= 0 {
        return Ok((0, String::new()));
    }
    let mut metadata = json!({ "callId": call_id, "durationSecs": duration_secs });
    metadata[extra.0] = extra.1;
    let entry = LedgerEntry {
        workspace_id,
        amount: cost,
        service_type: Some("voip_call"),
        idempotency_key: Some(format!("voip:{call_id}")),
        reference_id: Some(call_id),
        reference_type: Some("voip_call"),
        description: Some(format!("VoIP call ({minutes} min)")),
        metadata: Some(metadata),
    };
    let charged = charge_up_to(master, &entry, user_id)
        .await
        .map_err(|error| error.to_string())?;
    Ok((charged.taken, charged.transaction_id))
}
