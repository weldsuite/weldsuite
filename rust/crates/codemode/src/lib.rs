//! The MCP server's `run_code` sandbox ("Code Mode"): the model writes a
//! short JavaScript function that calls WeldSuite tools and returns a small
//! result, so many calls and their bulky answers stay out of the
//! conversation.
//!
//! The code runs in Boa compiled to WebAssembly (`guest/`), under wasmtime
//! in this process ([`sandbox`]): a fresh instance per run, a CPU (fuel) and
//! memory budget, and no file system, network, environment or real clock.
//! The guest can't reach the host either: it can only print an answer.
//! Calls are **replayed** (see the guest's docs): the guest runs until it
//! waits for calls, hands them back, and [`run`] has the [`Host`] answer them
//! and runs the code again with the answers, round by round, until it
//! settles. The host decides what a call may do; this crate only counts.
//!
//! Design: `weldsuite-documentation`, ADR API-020 and
//! `design/platform/public-api-and-mcp.md`.

mod sandbox;

use std::future::Future;
use std::sync::{Arc, LazyLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

use crate::sandbox::{Budget, Failure};

/// Rounds at once per process: each holds a thread and up to its memory
/// budget.
const CONCURRENT_ROUNDS: usize = 4;

static ROUNDS: LazyLock<Arc<Semaphore>> =
    LazyLock::new(|| Arc::new(Semaphore::new(CONCURRENT_ROUNDS)));

/// Answers the code's calls.
pub trait Host: Sync {
    /// The answer to one request: `{ "op": "call", "name", "arguments" }`
    /// or `{ "op": "search", "query", "limit" }`. An `Err` rejects the
    /// call's promise with that message.
    fn answer(&self, request: &Value) -> impl Future<Output = Result<Value, String>> + Send;
}

/// What one `run_code` may use.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// The most calls, over all rounds.
    pub max_calls: usize,
    /// The most rounds of calls.
    pub max_rounds: usize,
    /// Fuel per round (about one per WebAssembly instruction).
    pub fuel_per_round: u64,
    /// The guest's memory, in bytes.
    pub memory_bytes: usize,
    /// The most the answers to the calls may add up to, in bytes of JSON:
    /// every round reads them all again.
    pub max_answer_bytes: usize,
    /// The most `console.log` output kept, in bytes.
    pub max_log_bytes: usize,
    /// The whole run, calls included (not the guest's one compile per
    /// process).
    pub timeout: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_calls: 50,
            max_rounds: 25,
            // About a second of computing. A small run takes 3 million.
            fuel_per_round: 1_000_000_000,
            memory_bytes: 128 * 1024 * 1024,
            max_answer_bytes: 8 * 1024 * 1024,
            max_log_bytes: 16 * 1024,
            timeout: Duration::from_secs(30),
        }
    }
}

/// How a run ended.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    /// What the code returned (`undefined` is `null`), or why it failed.
    pub outcome: Result<Value, String>,
    /// `console.log` output, from the last round.
    pub logs: Vec<String>,
    /// The calls the code made.
    pub calls: usize,
}

/// Compile the sandbox ahead of the first run (a few seconds), off the
/// async threads. Errors are logged; the first run reports them.
pub async fn prepare() {
    match tokio::task::spawn_blocking(sandbox::prepare).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => tracing::error!(%error, "codemode: the sandbox doesn't compile"),
        Err(error) => tracing::error!(%error, "codemode: compiling the sandbox stopped"),
    }
}

/// Run `code`, answering its calls with `host`.
///
/// The process's first run waits for the guest to compile before the code's
/// clock starts: a few seconds in a release build, but over 30 in a debug
/// build on a busy machine, where every test of this crate timed out on it.
/// A guest that doesn't compile fails the first round, as before.
pub async fn run<H: Host>(code: &str, host: &H, limits: &Limits) -> Run {
    if !sandbox::is_compiled() {
        prepare().await;
    }
    let mut calls = 0;
    let rounds = replay(code, host, limits, &mut calls);
    match tokio::time::timeout(limits.timeout, rounds).await {
        Ok((outcome, logs)) => Run {
            outcome,
            logs,
            calls,
        },
        Err(_) => Run {
            outcome: Err(format!(
                "The code took longer than {} seconds, calls included.",
                limits.timeout.as_secs()
            )),
            logs: Vec::new(),
            calls,
        },
    }
}

/// The guest's answer.
#[derive(Debug, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum Output {
    Done {
        value: Value,
        #[serde(default)]
        logs: Vec<String>,
    },
    Pending {
        requests: Vec<Value>,
        #[serde(default)]
        logs: Vec<String>,
    },
    Error {
        message: String,
        #[serde(default)]
        logs: Vec<String>,
    },
}

async fn replay<H: Host>(
    code: &str,
    host: &H,
    limits: &Limits,
    calls: &mut usize,
) -> (Result<Value, String>, Vec<String>) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let clock_ns = u64::try_from(now.as_nanos()).unwrap_or(u64::MAX);
    let budget = Budget {
        fuel: limits.fuel_per_round,
        memory_bytes: limits.memory_bytes,
        // The answer is cut for the model later; this only bounds memory.
        output_bytes: 4 * 1024 * 1024,
        clock_ns,
        seed: clock_ns ^ 0x5DEE_CE66_D1CE_5EED,
    };
    let mut history: Vec<Value> = Vec::new();
    let mut answer_bytes = 0;
    for round in 0..=limits.max_rounds {
        let input = json!({
            "code": code,
            "history": history,
            "maxLogBytes": limits.max_log_bytes,
        });
        let output = match round_trip(&input, budget).await {
            Ok(output) => output,
            Err(message) => return (Err(message), Vec::new()),
        };
        let requests = match output {
            Output::Done { value, logs } => return (Ok(value), logs),
            Output::Error { message, logs } => return (Err(message), logs),
            Output::Pending { requests, logs } => {
                if round == limits.max_rounds {
                    let message = format!(
                        "The code waited for calls more than {} times in a row. Make independent calls together with Promise.all.",
                        limits.max_rounds
                    );
                    return (Err(message), logs);
                }
                requests
            }
        };
        for request in requests {
            if *calls >= limits.max_calls {
                return (
                    Err(format!(
                        "The code made more than {} calls. Narrow the searches, or ask for fewer records.",
                        limits.max_calls
                    )),
                    Vec::new(),
                );
            }
            *calls += 1;
            let result = match host.answer(&request).await {
                Ok(value) => json!({ "ok": value }),
                Err(message) => json!({ "error": message }),
            };
            answer_bytes += serde_json::to_vec(&result).map_or(0, |bytes| bytes.len());
            if answer_bytes > limits.max_answer_bytes {
                return (
                    Err(format!(
                        "The calls returned more than {} MB. Ask for fewer records or fewer fields at a time.",
                        limits.max_answer_bytes / (1024 * 1024)
                    )),
                    Vec::new(),
                );
            }
            history.push(json!({ "request": request, "result": result }));
        }
    }
    (Err("The code didn't finish.".to_owned()), Vec::new())
}

/// One round in the sandbox, on a blocking thread.
async fn round_trip(input: &Value, budget: Budget) -> Result<Output, String> {
    let stdin = serde_json::to_vec(input).map_err(|error| error.to_string())?;
    let permit = Arc::clone(&ROUNDS)
        .acquire_owned()
        .await
        .map_err(|_| "The sandbox is shutting down.".to_owned())?;
    // The permit goes with the round: a run that times out leaves its round
    // to finish (its fuel ends it), still counted.
    let finished = tokio::task::spawn_blocking(move || {
        let finished = sandbox::execute(stdin, &budget);
        drop(permit);
        finished
    })
    .await
    .map_err(|_| "The sandbox stopped.".to_owned())?;
    match finished {
        Ok(finished) => {
            tracing::debug!(fuel = finished.fuel_used, "codemode: round");
            let output = serde_json::from_slice(&finished.stdout)
                .map_err(|_| "The sandbox gave an unreadable answer.".to_owned())?;
            Ok(match output {
                Output::Error { message, logs } if finished.memory_denied => Output::Error {
                    message: format!(
                        "The code used more than {} MB of memory ({message}).",
                        budget.memory_bytes / (1024 * 1024)
                    ),
                    logs,
                },
                output => output,
            })
        }
        Err(Failure::OutOfFuel) => Err(
            "The code computed for too long (an endless loop?). It is meant to call tools and shape their answers, not to do heavy computation.".to_owned(),
        ),
        Err(Failure::OutOfMemory) => Err(format!(
            "The code used more than {} MB of memory.",
            budget.memory_bytes / (1024 * 1024)
        )),
        Err(Failure::OutputTooLarge) => Err(
            "The code's answer is too large. Return a summary or fewer fields.".to_owned(),
        ),
        Err(Failure::Crashed(error)) => {
            tracing::error!(%error, "codemode: the sandbox crashed");
            Err("The sandbox crashed while running the code.".to_owned())
        }
    }
}

#[cfg(test)]
mod tests;
