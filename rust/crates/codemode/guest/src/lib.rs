//! The JavaScript side of the MCP server's `run_code`: the model's code runs
//! here, in Boa, compiled to WebAssembly and run by `weldsuite-codemode`
//! under wasmtime with no file system, network, environment or clock of its
//! own.
//!
//! The guest never waits for the host. A run is a **replay**: the input
//! carries the code and the answers to every `weld.call` and `weld.search`
//! the code made in the runs before, in order. The code runs from the start;
//! a call that has an answer gets it at once, and the first calls without
//! one are handed back as `pending`. The host answers them and runs the code
//! again with the longer history, until the code settles. Calls the code
//! makes before it awaits any of them (`Promise.all`) come back together.
//!
//! So the guest needs only stdin and stdout, and nothing in it is `unsafe`.
//! The code has to make the same calls each time it runs, which holds while
//! it depends only on what the calls return: the host gives every run of one
//! `run_code` the same clock and the same random numbers. A run whose calls
//! differ from the history fails rather than mixing up answers.

use std::cell::RefCell;

use boa_engine::builtins::promise::PromiseState;
use boa_engine::object::ObjectInitializer;
use boa_engine::object::builtins::JsPromise;
use boa_engine::property::Attribute;
use boa_engine::{
    Context, JsError, JsNativeError, JsResult, JsValue, NativeFunction, Source, js_string,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// The log kept when the input names no limit.
const DEFAULT_MAX_LOG_BYTES: usize = 16 * 1024;
/// The `limit` of a `weld.search` that names none.
const DEFAULT_SEARCH_LIMIT: u64 = 8;

/// What the host sends on stdin.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    /// An async arrow function, or the body of one.
    pub code: String,
    /// The calls made so far and their answers, in the order they were made.
    #[serde(default)]
    pub history: Vec<Exchange>,
    /// The most `console.log` output kept, in bytes.
    #[serde(default = "default_max_log_bytes")]
    pub max_log_bytes: usize,
}

fn default_max_log_bytes() -> usize {
    DEFAULT_MAX_LOG_BYTES
}

/// One call the code made, and the host's answer.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Exchange {
    pub request: Value,
    pub result: Answer,
}

/// The host's answer to one call: a JSON value, or an error message the
/// call's promise rejects with.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Answer {
    Ok(Value),
    Error(String),
}

/// What the guest writes to stdout.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Output {
    /// The code settled with `value` (`undefined` is `null`).
    Done { value: Value, logs: Vec<String> },
    /// The code waits for these calls, made after the history ran out.
    Pending {
        requests: Vec<Value>,
        logs: Vec<String>,
    },
    /// The code threw, didn't parse, or waits for something that never
    /// comes.
    Error { message: String, logs: Vec<String> },
}

/// One run's bookkeeping, for the native functions.
#[derive(Default)]
struct State {
    history: Vec<Exchange>,
    /// The next call's index in the history.
    next: usize,
    /// Calls made after the history ran out.
    requests: Vec<Value>,
    logs: Logs,
    /// Set when a call differs from the history.
    diverged: Option<String>,
}

#[derive(Default)]
struct Logs {
    lines: Vec<String>,
    bytes: usize,
    max: usize,
    cut: bool,
}

impl Logs {
    fn push(&mut self, line: String) {
        if self.cut {
            return;
        }
        if self.bytes + line.len() > self.max {
            self.cut = true;
            self.lines
                .push("… (the rest of the console output was cut)".to_owned());
            return;
        }
        self.bytes += line.len();
        self.lines.push(line);
    }
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

/// How the code ended this run.
enum Settled {
    Value(Value),
    Threw(String),
    Waiting,
}

/// Run `input`'s code once, from the start.
pub fn run(input: Input) -> Output {
    STATE.set(State {
        history: input.history,
        logs: Logs {
            max: input.max_log_bytes,
            ..Logs::default()
        },
        ..State::default()
    });
    let mut context = Context::default();
    let settled = evaluate(&input.code, &mut context);
    let state = STATE.take();
    let logs = state.logs.lines;
    if let Some(message) = state.diverged {
        return Output::Error { message, logs };
    }
    match settled {
        Settled::Value(value) => Output::Done { value, logs },
        Settled::Threw(message) => Output::Error { message, logs },
        Settled::Waiting if state.requests.is_empty() => Output::Error {
            message: "The code waits for something that never comes: only weld.call and weld.search can be awaited (there are no timers).".to_owned(),
            logs,
        },
        Settled::Waiting => Output::Pending {
            requests: state.requests,
            logs,
        },
    }
}

/// Evaluate the code, call it when it is a function, and run the promise
/// jobs until nothing more can happen without the host.
fn evaluate(code: &str, context: &mut Context) -> Settled {
    if let Err(error) = install(context) {
        return Settled::Threw(describe(&error, context));
    }
    let code = code.trim().trim_end_matches(';').trim_end();
    let value = match context.eval(Source::from_bytes(format!("(\n{code}\n)").as_bytes())) {
        Ok(value) => value,
        // Not an expression: the body of an async function.
        Err(error) if is_syntax_error(&error, context) => {
            let body = format!("(async () => {{\n{code}\n}})");
            match context.eval(Source::from_bytes(body.as_bytes())) {
                Ok(value) => value,
                Err(error) => return Settled::Threw(describe(&error, context)),
            }
        }
        Err(error) => return Settled::Threw(describe(&error, context)),
    };
    let value = match value.as_callable() {
        Some(function) => match function.call(&JsValue::undefined(), &[], context) {
            Ok(value) => value,
            Err(error) => return Settled::Threw(describe(&error, context)),
        },
        None => value,
    };
    if let Err(error) = context.run_jobs() {
        return Settled::Threw(describe(&error, context));
    }
    match value.as_promise() {
        Some(promise) => match promise.state() {
            PromiseState::Fulfilled(value) => Settled::Value(to_json(&value, context)),
            PromiseState::Rejected(reason) => {
                Settled::Threw(describe(&JsError::from_opaque(reason), context))
            }
            PromiseState::Pending => Settled::Waiting,
        },
        None => Settled::Value(to_json(&value, context)),
    }
}

/// The globals the code gets: `weld` and `console`.
fn install(context: &mut Context) -> JsResult<()> {
    let weld = ObjectInitializer::new(context)
        .function(
            NativeFunction::from_fn_ptr(weld_call),
            js_string!("call"),
            2,
        )
        .function(
            NativeFunction::from_fn_ptr(weld_search),
            js_string!("search"),
            2,
        )
        .build();
    context.register_global_property(js_string!("weld"), weld, Attribute::READONLY)?;
    let log = || NativeFunction::from_fn_ptr(console_log);
    let console = ObjectInitializer::new(context)
        .function(log(), js_string!("log"), 0)
        .function(log(), js_string!("info"), 0)
        .function(log(), js_string!("warn"), 0)
        .function(log(), js_string!("error"), 0)
        .function(log(), js_string!("debug"), 0)
        .build();
    context.register_global_property(js_string!("console"), console, Attribute::READONLY)?;
    Ok(())
}

/// `weld.call(name, args)`.
fn weld_call(_this: &JsValue, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let Some(name) = args.first().and_then(JsValue::as_string) else {
        return rejected(
            "weld.call needs a tool name, as search_tools gives it.",
            context,
        );
    };
    let arguments = match args.get(1) {
        None => Value::Object(Map::new()),
        Some(value) if value.is_undefined() || value.is_null() => Value::Object(Map::new()),
        Some(value) => match value.to_json(context) {
            Ok(Some(object @ Value::Object(_))) => object,
            _ => {
                return rejected(
                    "weld.call's arguments must be a plain object, as the tool's input schema describes.",
                    context,
                );
            }
        },
    };
    let request = json!({
        "op": "call",
        "name": name.to_std_string_escaped(),
        "arguments": arguments,
    });
    host_request(request, context)
}

/// `weld.search(query, limit)`.
fn weld_search(_this: &JsValue, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let Some(query) = args.first().and_then(JsValue::as_string) else {
        return rejected("weld.search needs a query: a few words.", context);
    };
    let limit = match args.get(1) {
        Some(value) if !value.is_undefined() && !value.is_null() => {
            match value.as_number() {
                // A whole number; anything else is the default.
                #[allow(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "checked to be a small whole number first"
                )]
                Some(number) if number.fract() == 0.0 && (1.0..=100.0).contains(&number) => {
                    number as u64
                }
                _ => DEFAULT_SEARCH_LIMIT,
            }
        }
        _ => DEFAULT_SEARCH_LIMIT,
    };
    let request = json!({
        "op": "search",
        "query": query.to_std_string_escaped(),
        "limit": limit,
    });
    host_request(request, context)
}

/// What one call becomes, decided against the history.
enum Step {
    Replay(Answer),
    Diverged(String),
    New,
}

/// A call's promise: settled from the history, or pending until the host
/// answers and the code runs again.
fn host_request(request: Value, context: &mut Context) -> JsResult<JsValue> {
    let step = STATE.with_borrow_mut(|state| {
        let index = state.next;
        state.next += 1;
        match state.history.get(index) {
            Some(exchange) if exchange.request == request => Step::Replay(exchange.result.clone()),
            Some(_) => {
                let message = "The code made different calls when it ran again. It runs once per round of calls, so it must depend only on what the calls return (not on the time or on random numbers).".to_owned();
                state.diverged.get_or_insert_with(|| message.clone());
                Step::Diverged(message)
            }
            None => {
                state.requests.push(request);
                Step::New
            }
        }
    });
    match step {
        Step::Replay(Answer::Ok(value)) => {
            let value = JsValue::from_json(&value, context)?;
            Ok(JsPromise::resolve(value, context)?.into())
        }
        Step::Replay(Answer::Error(message)) | Step::Diverged(message) => {
            rejected(&message, context)
        }
        Step::New => {
            let (promise, _resolvers) = JsPromise::new_pending(context);
            Ok(promise.into())
        }
    }
}

/// A promise rejected with an `Error` carrying `message`.
fn rejected(message: &str, context: &mut Context) -> JsResult<JsValue> {
    let error = JsNativeError::error().with_message(message.to_owned());
    Ok(JsPromise::reject(error, context)?.into())
}

/// `console.log(...values)`: one line, the values separated by spaces.
#[allow(clippy::unnecessary_wraps, reason = "Boa's native function signature")]
fn console_log(_this: &JsValue, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let line = args
        .iter()
        .map(|value| show(value, context))
        .collect::<Vec<_>>()
        .join(" ");
    STATE.with_borrow_mut(|state| state.logs.push(line));
    Ok(JsValue::undefined())
}

/// A value as `console.log` prints it: strings as they are, errors as
/// `Error: message`, everything else as JSON where it can be.
fn show(value: &JsValue, context: &mut Context) -> String {
    if let Some(text) = value.as_string() {
        return text.to_std_string_escaped();
    }
    if value.is_undefined() {
        return "undefined".to_owned();
    }
    if value.is_callable() {
        return "[Function]".to_owned();
    }
    if value.is_object()
        && let Ok(native) = JsError::from_opaque(value.clone()).try_native(context)
    {
        return native_text(&native);
    }
    match value.to_json(context) {
        Ok(Some(json)) => json.to_string(),
        _ => value.display().to_string(),
    }
}

/// A settled value as JSON: `undefined` is `null`; what JSON can't hold
/// (a cycle, a `BigInt`) is its printed form.
fn to_json(value: &JsValue, context: &mut Context) -> Value {
    match value.to_json(context) {
        Ok(Some(json)) => json,
        Ok(None) => Value::Null,
        Err(_) => Value::String(value.display().to_string()),
    }
}

fn is_syntax_error(error: &JsError, context: &mut Context) -> bool {
    error
        .try_native(context)
        .is_ok_and(|native| native.is_syntax())
}

/// An error as the model reads it: `TypeError: x is not a function`; a
/// thrown string as it is.
fn describe(error: &JsError, context: &mut Context) -> String {
    if let Ok(native) = error.try_native(context) {
        return native_text(&native);
    }
    match error.as_opaque().and_then(JsValue::as_string) {
        Some(text) => text.to_std_string_escaped(),
        None => error.to_string(),
    }
}

/// `Kind: message`, without Boa's source position (the code is wrapped, so
/// its line numbers are one off).
fn native_text(native: &JsNativeError) -> String {
    let message = native.message().trim();
    if message.is_empty() {
        native.kind().to_string()
    } else {
        format!("{}: {message}", native.kind())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(code: &str, history: Vec<Exchange>) -> Input {
        Input {
            code: code.to_owned(),
            history,
            max_log_bytes: DEFAULT_MAX_LOG_BYTES,
        }
    }

    fn exchange(request: Value, result: Answer) -> Exchange {
        Exchange { request, result }
    }

    #[test]
    fn a_value_settles_at_once() {
        let output = run(input(
            "async () => { console.log('hi', {a: 1}); return 40 + 2; }",
            vec![],
        ));
        assert_eq!(
            output,
            Output::Done {
                value: json!(42),
                logs: vec!["hi {\"a\":1}".to_owned()],
            }
        );
    }

    #[test]
    fn a_body_runs_as_an_async_function() {
        let output = run(input(
            "const x = [1, 2, 3];\nreturn x.map((n) => n * 2);",
            vec![],
        ));
        assert_eq!(
            output,
            Output::Done {
                value: json!([2, 4, 6]),
                logs: vec![]
            }
        );
        let output = run(input("async () => 'semicolon';", vec![]));
        assert_eq!(
            output,
            Output::Done {
                value: json!("semicolon"),
                logs: vec![]
            }
        );
    }

    #[test]
    fn calls_replay_from_the_history() {
        let code = "async () => { const a = await weld.call('search_leads', { search: 'acme' }); return a.data.length; }";
        let request =
            json!({ "op": "call", "name": "search_leads", "arguments": { "search": "acme" } });
        let first = run(input(code, vec![]));
        assert_eq!(
            first,
            Output::Pending {
                requests: vec![request.clone()],
                logs: vec![]
            }
        );
        let second = run(input(
            code,
            vec![exchange(request, Answer::Ok(json!({ "data": [1, 2, 3] })))],
        ));
        assert_eq!(
            second,
            Output::Done {
                value: json!(3),
                logs: vec![]
            }
        );
    }

    #[test]
    fn calls_made_together_come_back_together() {
        let code = "async () => { const [a, b] = await Promise.all([weld.call('a'), weld.search('open tasks')]); return [a, b]; }";
        let Output::Pending { requests, .. } = run(input(code, vec![])) else {
            panic!("pending");
        };
        assert_eq!(
            requests,
            vec![
                json!({ "op": "call", "name": "a", "arguments": {} }),
                json!({ "op": "search", "query": "open tasks", "limit": 8 }),
            ]
        );
    }

    #[test]
    fn an_error_answer_rejects_and_can_be_caught() {
        let code = "async () => { try { await weld.call('x', {}); } catch (e) { return 'caught: ' + e.message; } }";
        let request = json!({ "op": "call", "name": "x", "arguments": {} });
        let output = run(input(
            code,
            vec![exchange(request, Answer::Error("FORBIDDEN: no".to_owned()))],
        ));
        assert_eq!(
            output,
            Output::Done {
                value: json!("caught: FORBIDDEN: no"),
                logs: vec![]
            }
        );
    }

    #[test]
    fn different_calls_on_a_rerun_fail() {
        let code = "async () => weld.call('b')";
        let request = json!({ "op": "call", "name": "a", "arguments": {} });
        let output = run(input(code, vec![exchange(request, Answer::Ok(json!(1)))]));
        assert!(
            matches!(output, Output::Error { message, .. } if message.contains("different calls"))
        );
    }

    #[test]
    fn errors_and_waits_are_reported() {
        let thrown = run(input("async () => { throw new TypeError('bad'); }", vec![]));
        assert!(matches!(thrown, Output::Error { message, .. } if message == "TypeError: bad"));
        let syntax = run(input("async () => {", vec![]));
        assert!(
            matches!(syntax, Output::Error { message, .. } if message.starts_with("SyntaxError"))
        );
        let waiting = run(input("async () => new Promise(() => {})", vec![]));
        assert!(
            matches!(waiting, Output::Error { message, .. } if message.contains("never comes"))
        );
        let bad_arguments = run(input("async () => weld.call('x', 5)", vec![]));
        assert!(
            matches!(bad_arguments, Output::Error { message, .. } if message.contains("plain object"))
        );
    }

    #[test]
    fn logs_are_capped() {
        let output = run(Input {
            code: "for (let i = 0; i < 100; i++) console.log('line ' + i); return 1;".to_owned(),
            history: vec![],
            max_log_bytes: 40,
        });
        let Output::Done { logs, .. } = output else {
            panic!("done");
        };
        assert!(logs.len() < 10);
        assert!(logs.last().is_some_and(|line| line.contains("cut")));
    }
}
