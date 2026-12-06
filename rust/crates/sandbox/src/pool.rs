//! What the sandbox ([`crate::service`]) and the scanner pods
//! ([`crate::scanner`]) share around their pods: the fail-closed isolation
//! gate, how long a deleted pod may take to go, and the janitor's sweep.

use std::sync::Mutex;
use std::time::Duration;

use time::OffsetDateTime;
use tokio::time::Instant;

use crate::error::SandboxError;
use crate::kube::PodApi;
use crate::service::CleanupReport;

/// How long a passed isolation check holds before the next pod checks
/// again.
const VERIFIED_FOR: Duration = Duration::from_secs(3600);
/// How long after a failed check no pod is handed out.
const RETRY_AFTER: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
enum Isolation {
    Unchecked,
    Verified(Instant),
    Failed(Instant, Vec<String>),
}

/// Whether this process may hand out pods: the first pod of a process (and
/// one an hour after) is checked, and a failed check shuts the door for five
/// minutes.
#[derive(Debug)]
pub(crate) struct IsolationGate(Mutex<Isolation>);

impl IsolationGate {
    pub(crate) fn new() -> Self {
        Self(Mutex::new(Isolation::Unchecked))
    }

    fn state(&self) -> Isolation {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    fn set(&self, state: Isolation) {
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = state;
    }

    /// What the last failed check reached, while the door is shut.
    pub(crate) fn refused(&self) -> Option<Vec<String>> {
        match self.state() {
            Isolation::Failed(at, reached) if at.elapsed() < RETRY_AFTER => Some(reached),
            _ => None,
        }
    }

    /// A check passed recently enough.
    pub(crate) fn verified(&self) -> bool {
        matches!(self.state(), Isolation::Verified(at) if at.elapsed() < VERIFIED_FOR)
    }

    pub(crate) fn pass(&self) {
        self.set(Isolation::Verified(Instant::now()));
    }

    pub(crate) fn fail(&self, reached: Vec<String>) {
        self.set(Isolation::Failed(Instant::now(), reached));
    }
}

/// Deletes the pods matching `selector` that are done: finished (idle exit,
/// lifetime), past `lifetime` (belt and braces) or never started within
/// `start`.
pub(crate) async fn sweep(
    pods: &dyn PodApi,
    selector: &str,
    lifetime: Duration,
    start: Duration,
    now: OffsetDateTime,
) -> Result<CleanupReport, SandboxError> {
    let lifetime = time::Duration::try_from(lifetime + Duration::from_secs(120))
        .unwrap_or(time::Duration::MAX);
    let start = time::Duration::try_from(start * 2).unwrap_or(time::Duration::MAX);
    let listed = pods.list(selector).await?;
    let mut report = CleanupReport {
        checked: listed.len(),
        ..CleanupReport::default()
    };
    for pod in listed {
        if pod.deleting {
            continue;
        }
        let age = pod
            .created
            .map_or(time::Duration::ZERO, |created| now - created);
        let why = if pod.finished() {
            "finished"
        } else if age > lifetime {
            "expired"
        } else if pod.stuck().is_some() || (pod.phase == "Pending" && age > start) {
            "stuck"
        } else {
            continue;
        };
        match pods.delete(&pod.name).await {
            Ok(()) => report.deleted.push((pod.name, why)),
            Err(error) => {
                tracing::warn!(%error, pod = %pod.name, "[sandbox] cleanup could not delete");
                report.failed += 1;
            }
        }
    }
    Ok(report)
}
