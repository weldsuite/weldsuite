//! The real guest, under wasmtime, with a host that answers from a table.

use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::{Value, json};

use super::*;

/// Answers `call` with `{ "data": <the call's arguments>, "tool": <name> }`,
/// and `search` with one tool; `fail` fails.
#[derive(Default)]
struct Echo {
    seen: Mutex<Vec<Value>>,
    answered: AtomicUsize,
}

impl Host for Echo {
    async fn answer(&self, request: &Value) -> Result<Value, String> {
        tokio::task::yield_now().await;
        self.answered.fetch_add(1, Ordering::SeqCst);
        self.seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(request.clone());
        match request["op"].as_str() {
            Some("search") => Ok(json!([{ "name": "search_leads", "readOnly": true }])),
            _ if request["name"] == "fail" => Err("FORBIDDEN: not allowed".to_owned()),
            _ => Ok(json!({ "data": request["arguments"], "tool": request["name"] })),
        }
    }
}

async fn run_with(code: &str, limits: &Limits) -> (Run, Echo) {
    let host = Echo::default();
    let run = run(code, &host, limits).await;
    (run, host)
}

#[tokio::test]
async fn a_value_comes_back() {
    let (run, _) = run_with(
        "async () => { console.log('hello', [1, 2]); return { sum: 40 + 2 }; }",
        &Limits::default(),
    )
    .await;
    assert_eq!(run.outcome, Ok(json!({ "sum": 42 })));
    assert_eq!(run.logs, vec!["hello [1,2]".to_owned()]);
    assert_eq!(run.calls, 0);
}

/// The tests start together, so this one waits out the guest's compile,
/// which takes longer than 10 s in a debug build: off the code's clock.
#[tokio::test]
async fn the_compile_is_not_on_the_codes_clock() {
    let limits = Limits {
        timeout: std::time::Duration::from_secs(10),
        ..Limits::default()
    };
    let (run, _) = run_with("async () => 1", &limits).await;
    assert_eq!(run.outcome, Ok(json!(1)));
}

#[tokio::test]
async fn calls_are_answered_round_by_round() {
    let code = r"
        const leads = await weld.call('search_leads', { search: 'acme' });
        const [a, b] = await Promise.all([
          weld.call('get_lead', { leadId: leads.data.search }),
          weld.search('open tasks', 3),
        ]);
        return { lead: a.data.leadId, found: b[0].name };
    ";
    let (run, host) = run_with(code, &Limits::default()).await;
    assert_eq!(
        run.outcome,
        Ok(json!({ "lead": "acme", "found": "search_leads" }))
    );
    assert_eq!(run.calls, 3);
    assert_eq!(host.answered.load(Ordering::SeqCst), 3);
    let seen = host
        .seen
        .lock()
        .map(|seen| seen.clone())
        .unwrap_or_default();
    assert_eq!(
        seen[2],
        json!({ "op": "search", "query": "open tasks", "limit": 3 })
    );
}

#[tokio::test]
async fn a_refused_call_rejects() {
    let code = "async () => { try { await weld.call('fail'); return 'no'; } catch (e) { return e.message; } }";
    let (run, _) = run_with(code, &Limits::default()).await;
    assert_eq!(run.outcome, Ok(json!("FORBIDDEN: not allowed")));
}

#[tokio::test]
async fn the_clock_and_random_numbers_hold_still_across_rounds() {
    let code = r"
        const first = await weld.call('a', { t: Date.now(), r: Math.random() });
        const second = await weld.call('b', { t: Date.now(), r: Math.random() });
        return first.data.t === second.data.t && first.data.r !== second.data.r;
    ";
    let (run, _) = run_with(code, &Limits::default()).await;
    assert_eq!(run.outcome, Ok(json!(true)));
}

#[tokio::test]
async fn an_endless_loop_runs_out_of_fuel() {
    let (run, _) = run_with("async () => { while (true) {} }", &Limits::default()).await;
    let error = run.outcome.expect_err("out of fuel");
    assert!(error.contains("too long"), "{error}");
}

#[tokio::test]
async fn memory_is_capped() {
    let limits = Limits {
        memory_bytes: 64 * 1024 * 1024,
        ..Limits::default()
    };
    let code =
        "async () => { const all = []; while (true) all.push(new ArrayBuffer(8 * 1024 * 1024)); }";
    let (run, _) = run_with(code, &limits).await;
    let error = run.outcome.expect_err("out of memory");
    assert!(error.contains("memory"), "{error}");
}

#[tokio::test]
async fn calls_are_counted() {
    let limits = Limits {
        max_calls: 5,
        ..Limits::default()
    };
    let code = "async () => Promise.all([1, 2, 3, 4, 5, 6].map((n) => weld.call('x', { n })))";
    let (run, _) = run_with(code, &limits).await;
    let error = run.outcome.expect_err("too many calls");
    assert!(error.contains("more than 5 calls"), "{error}");
    assert_eq!(run.calls, 5);
}

#[tokio::test]
async fn sequential_rounds_are_capped() {
    let limits = Limits {
        max_rounds: 3,
        ..Limits::default()
    };
    let code = "async () => { for (let i = 0; i < 10; i++) await weld.call('x', { i }); }";
    let (run, _) = run_with(code, &limits).await;
    let error = run.outcome.expect_err("too many rounds");
    assert!(error.contains("Promise.all"), "{error}");
}

#[tokio::test]
async fn nothing_outside_is_reachable() {
    let code = r"
        const names = ['fetch', 'require', 'process', 'Deno', 'setTimeout', 'XMLHttpRequest', 'WebAssembly'];
        return names.filter((name) => typeof globalThis[name] !== 'undefined');
    ";
    let (run, _) = run_with(code, &Limits::default()).await;
    assert_eq!(run.outcome, Ok(json!([])));
}

#[tokio::test]
async fn a_syntax_error_is_reported() {
    let (run, _) = run_with("async () => {", &Limits::default()).await;
    let error = run.outcome.expect_err("syntax error");
    assert!(error.starts_with("SyntaxError"), "{error}");
}

#[test]
fn a_small_run_costs_little_fuel() {
    let input = json!({ "code": "async () => [1, 2, 3].map((n) => n * 2)", "history": [] });
    let budget = sandbox::Budget {
        fuel: Limits::default().fuel_per_round,
        memory_bytes: Limits::default().memory_bytes,
        output_bytes: 1024 * 1024,
        clock_ns: 0,
        seed: 1,
    };
    let finished =
        sandbox::execute(serde_json::to_vec(&input).unwrap_or_default(), &budget).expect("a run");
    println!("fuel used by a small run: {}", finished.fuel_used);
    assert!(finished.fuel_used < Limits::default().fuel_per_round / 20);
    assert_eq!(
        serde_json::from_slice::<Value>(&finished.stdout).ok(),
        Some(json!({ "status": "done", "value": [2, 4, 6], "logs": [] }))
    );
}
