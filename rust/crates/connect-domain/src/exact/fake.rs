//! A fake Exact Online behind the outbound HTTP port: the token endpoint
//! (every refresh token works once) and the `OData` lists with the filters,
//! order, paging and dates the client uses.

#![allow(clippy::unwrap_used)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::{Value, json};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use super::HOST;
use super::auth::ExactApp;

pub(super) const DIVISION: &str = "1234567";
/// How many rows a page has; Exact's sixty would make the tests' data long.
const PAGE: usize = 2;

#[derive(Default)]
struct State {
    /// The refresh token that works, and the access token that came with it.
    refresh: String,
    access: String,
    issued: usize,
    rows: BTreeMap<String, Vec<Value>>,
    calls: Vec<String>,
}

#[derive(Default)]
pub(super) struct FakeExact(Mutex<State>);

struct FakeHttp(Arc<FakeExact>);

impl DynOutboundHttp for FakeHttp {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let response = self.0.respond(&request);
        Box::pin(std::future::ready(Ok(response)))
    }
}

/// `2026-01-01T10:00:00.000Z` as Exact writes it.
pub(super) fn date(iso: &str) -> Value {
    let ms = crate::js::date_parse(iso).unwrap();
    json!(format!("/Date({ms:.0})/"))
}

fn answer(status: u16, body: &Value) -> HttpResponse {
    HttpResponse::new(status, body.to_string().into_bytes())
}

fn millis(row: &Value) -> f64 {
    row["Modified"]
        .as_str()
        .and_then(|d| d.strip_prefix("/Date("))
        .and_then(|d| d.strip_suffix(")/"))
        .and_then(|d| d.parse().ok())
        .unwrap_or_default()
}

fn quoted<'a>(text: &'a str, before: &str) -> Vec<&'a str> {
    text.split(before)
        .skip(1)
        .filter_map(|rest| rest.split('\'').next())
        .collect()
}

impl FakeExact {
    pub(super) fn app() -> ExactApp {
        ExactApp::new(Some("app".to_owned()), Some("secret".to_owned())).unwrap()
    }

    pub(super) fn http(self: &Arc<Self>) -> OutboundHttp {
        OutboundHttp(Arc::new(FakeHttp(Arc::clone(self))))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Adds a row, or replaces the one with the same `key`.
    pub(super) fn put(&self, path: &str, key: &str, row: Value) {
        let mut state = self.lock();
        let rows = state.rows.entry(path.to_owned()).or_default();
        rows.retain(|r| r[key] != row[key]);
        rows.push(row);
    }

    /// The tokens a connection starts with.
    pub(super) fn sign_in(&self) -> (String, String) {
        Self::issue(&mut self.lock())
    }

    /// The access token stops working before its time.
    pub(super) fn revoke_access(&self) {
        "none".clone_into(&mut self.lock().access);
    }

    /// The token requests and list calls so far, which it forgets.
    pub(super) fn take_calls(&self) -> Vec<String> {
        std::mem::take(&mut self.lock().calls)
    }

    pub(super) fn tokens_issued(&self) -> usize {
        self.lock().issued
    }

    fn issue(state: &mut State) -> (String, String) {
        state.issued += 1;
        state.access = format!("access-{}", state.issued);
        state.refresh = format!("refresh-{}", state.issued);
        (state.access.clone(), state.refresh.clone())
    }

    fn respond(&self, request: &HttpRequest) -> HttpResponse {
        let mut state = self.lock();
        let url = url::Url::parse(&request.url).unwrap();
        assert_eq!(url.origin().ascii_serialization(), HOST);
        if url.path() == "/api/oauth2/token" {
            state.calls.push("token".to_owned());
            let form: BTreeMap<String, String> =
                url::form_urlencoded::parse(request.body.as_deref().unwrap_or_default())
                    .into_owned()
                    .collect();
            let known = match form["grant_type"].as_str() {
                "refresh_token" => form["refresh_token"] == state.refresh,
                _ => form["code"] == "code",
            };
            if !known || form["client_id"] != "app" || form["client_secret"] != "secret" {
                return answer(400, &json!({ "error": "invalid_grant" }));
            }
            let (access, refresh) = Self::issue(&mut state);
            return answer(
                200,
                &json!({ "access_token": access, "refresh_token": refresh, "expires_in": "600" }),
            );
        }
        let bearer = format!("Bearer {}", state.access);
        if !request
            .headers
            .iter()
            .any(|(name, value)| name == "Authorization" && *value == bearer)
        {
            state.calls.push("401".to_owned());
            return answer(401, &json!({}));
        }
        if url.path() == "/api/v1/current/Me" {
            return answer(
                200,
                &json!({ "d": { "results": [{ "CurrentDivision": 1_234_567 }] } }),
            );
        }
        let path = url
            .path()
            .strip_prefix(&format!("/api/v1/{DIVISION}/"))
            .unwrap()
            .to_owned();
        state.calls.push(path.clone());
        let query: BTreeMap<String, String> = url.query_pairs().into_owned().collect();
        let of = |key: &str| query.get(key).map(String::as_str).unwrap_or_default();
        let filter = of("$filter");
        let since = quoted(filter, "Modified gt datetime'")
            .first()
            .and_then(|since| crate::js::date_parse(&format!("{since}Z")));
        let ids = quoted(filter, "eq guid'");
        let field = filter.split(" eq guid'").next().unwrap_or_default();
        let mut rows: Vec<Value> = state
            .rows
            .get(&path)
            .into_iter()
            .flatten()
            .filter(|row| since.is_none_or(|since| millis(row) > since))
            .filter(|row| ids.is_empty() || ids.iter().any(|id| row[field] == **id))
            .cloned()
            .collect();
        if of("$orderby").starts_with("Modified") {
            rows.sort_by(|a, b| millis(a).total_cmp(&millis(b)));
        }
        if of("$orderby").ends_with("desc") {
            rows.reverse();
        }
        if let Ok(top) = of("$top").parse() {
            rows.truncate(top);
            // A list without links is bare.
            return answer(200, &json!({ "d": rows }));
        }
        let from: usize = of("$skiptoken").parse().unwrap_or(0);
        let more = rows.len() > from + PAGE;
        let mut data = json!({
            "results": rows.into_iter().skip(from).take(PAGE).collect::<Vec<_>>(),
        });
        if more {
            let mut next = url.clone();
            next.query_pairs_mut()
                .clear()
                .extend_pairs(query.iter().filter(|(key, _)| *key != "$skiptoken"))
                .append_pair("$skiptoken", &(from + PAGE).to_string());
            data["__next"] = json!(next.to_string());
        }
        answer(200, &json!({ "d": data }))
    }
}
