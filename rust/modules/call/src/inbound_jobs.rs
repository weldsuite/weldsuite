//! The timers of an inbound call on a carrier number (ADR CALL-011,
//! TASK-400): durable one-shot jobs, one per thing waited for.
//!
//! - `call.inbound.round`: a ring round is over (keyed per call and round).
//! - `call.inbound.join`: a member answered and had `JOIN_DEADLINE_SECONDS`
//!   to get into the room (keyed per call and claim).
//! - `call.inbound.voicemail_end`: the voicemail's longest length passed.
//!
//! A job only names the call and what it was armed for. It re-reads the call
//! and does nothing unless the call is still in that state, so a late job,
//! a duplicate or one that fires after the call moved on is harmless. No
//! timer iterates workspaces: each opens the one tenant it names.

use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use weldsuite_ports::{BoxFuture, Job, JobContext, JobError, JobRequest, StepRetry, step};

use crate::inbound_flow::Live;
use crate::{CallState, PublicCtx};

pub(crate) const INBOUND_ROUND_JOB: &str = "call.inbound.round";
pub(crate) const INBOUND_JOIN_JOB: &str = "call.inbound.join";
pub(crate) const INBOUND_VOICEMAIL_JOB: &str = "call.inbound.voicemail_end";

const RETRIES: StepRetry = StepRetry::exponential(3, std::time::Duration::from_secs(5));

/// What a timer is about.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InboundTimer {
    pub(crate) workspace_id: String,
    pub(crate) call_id: String,
    /// The ring round (`call.inbound.round`).
    #[serde(default)]
    pub(crate) round: i32,
    /// When the claim was made, in Unix milliseconds (`call.inbound.join`).
    #[serde(default)]
    pub(crate) claim_ms: i64,
}

pub(crate) fn round_request(
    workspace_id: &str,
    call_id: &str,
    round: i32,
    at: SystemTime,
) -> Result<JobRequest, String> {
    let timer = InboundTimer {
        workspace_id: workspace_id.to_owned(),
        call_id: call_id.to_owned(),
        round,
        claim_ms: 0,
    };
    JobRequest::new(
        INBOUND_ROUND_JOB,
        format!("inbound-round-{call_id}-{round}"),
        &timer,
    )
    .map(|request| request.starting_at(at))
    .map_err(|error| error.to_string())
}

pub(crate) fn join_request(
    workspace_id: &str,
    call_id: &str,
    claim_ms: i64,
    at: SystemTime,
) -> Result<JobRequest, String> {
    let timer = InboundTimer {
        workspace_id: workspace_id.to_owned(),
        call_id: call_id.to_owned(),
        round: 0,
        claim_ms,
    };
    JobRequest::new(
        INBOUND_JOIN_JOB,
        format!("inbound-join-{call_id}-{claim_ms}"),
        &timer,
    )
    .map(|request| request.starting_at(at))
    .map_err(|error| error.to_string())
}

pub(crate) fn voicemail_request(
    workspace_id: &str,
    call_id: &str,
    at: SystemTime,
) -> Result<JobRequest, String> {
    let timer = InboundTimer {
        workspace_id: workspace_id.to_owned(),
        call_id: call_id.to_owned(),
        round: 0,
        claim_ms: 0,
    };
    JobRequest::new(
        INBOUND_VOICEMAIL_JOB,
        format!("inbound-vm-{call_id}"),
        &timer,
    )
    .map(|request| request.starting_at(at))
    .map_err(|error| error.to_string())
}

/// Which timer a job is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Round,
    Join,
    VoicemailEnd,
}

/// The three timers.
pub struct InboundJob {
    state: CallState,
    kind: Kind,
}

impl std::fmt::Debug for InboundJob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "InboundJob({:?})", self.kind)
    }
}

impl InboundJob {
    /// The three jobs, to register.
    #[must_use]
    pub fn all(state: &CallState) -> [Self; 3] {
        [Kind::Round, Kind::Join, Kind::VoicemailEnd].map(|kind| Self {
            state: state.clone(),
            kind,
        })
    }

    async fn fire(&self, timer: &InboundTimer) -> Result<(), String> {
        let ctx = PublicCtx::background();
        let Some(live) = Live::open(&self.state, &ctx, &timer.workspace_id, &timer.call_id).await?
        else {
            return Ok(());
        };
        match self.kind {
            Kind::Round => live.round_due(timer.round).await,
            Kind::Join => live.join_due(timer.claim_ms).await,
            Kind::VoicemailEnd => live.voicemail_due().await,
        }
    }
}

impl Job for InboundJob {
    fn name(&self) -> &'static str {
        match self.kind {
            Kind::Round => INBOUND_ROUND_JOB,
            Kind::Join => INBOUND_JOIN_JOB,
            Kind::VoicemailEnd => INBOUND_VOICEMAIL_JOB,
        }
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: serde_json::Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let timer: InboundTimer = serde_json::from_value(payload)?;
            let timer = &timer;
            step(ctx, "fire", RETRIES, || async move {
                self.fire(timer).await.map_err(JobError::failed)
            })
            .await
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_round_is_armed_once_per_call_and_round() {
        let at = SystemTime::now();
        let one = round_request("ws_1", "vcall_1", 0, at).expect("request");
        let again = round_request("ws_1", "vcall_1", 0, at).expect("request");
        let next = round_request("ws_1", "vcall_1", 1, at).expect("request");
        assert_eq!(one.key, again.key);
        assert_ne!(one.key, next.key);
        assert_eq!(one.name, INBOUND_ROUND_JOB);
    }

    #[test]
    fn a_new_claim_gets_its_own_join_deadline() {
        let at = SystemTime::now();
        let first = join_request("ws_1", "vcall_1", 1000, at).expect("request");
        let second = join_request("ws_1", "vcall_1", 2000, at).expect("request");
        assert_ne!(first.key, second.key);
        assert_eq!(first.payload["claimMs"], 1000);
    }

    #[test]
    fn a_voicemail_has_one_end() {
        let request = voicemail_request("ws_1", "vcall_1", SystemTime::now()).expect("request");
        assert_eq!(request.key, "inbound-vm-vcall_1");
        assert_eq!(request.name, INBOUND_VOICEMAIL_JOB);
    }

    #[test]
    fn the_timer_payload_reads_back() {
        let request = round_request("ws_1", "vcall_1", 3, SystemTime::now()).expect("request");
        let timer: InboundTimer = serde_json::from_value(request.payload).expect("payload");
        assert_eq!(timer.round, 3);
        assert_eq!(timer.workspace_id, "ws_1");
    }
}
