//! `@weldsuite/worker-kit/dns-lookup`: DNS over HTTPS through the EU
//! resolver ([`weldsuite_doh::DEFAULT_RESOLVER`]), for the ownership TXT
//! record and the record scan before a nameserver cutover.

use std::sync::LazyLock;

use futures_util::future::join_all;
use regex::Regex;
use serde_json::{Map, Value, json};
use weldsuite_ports::{HttpRequest, OutboundHttp};

use crate::js::{encode_uri_component, number_json, number_of};

const DOH_ENDPOINT: &str = weldsuite_doh::DEFAULT_RESOLVER;

/// The DNS response code for a lookup the resolver could not finish.
const SERVFAIL: u64 = 2;

static WHITESPACE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+").expect("the whitespace pattern compiles"));
static TXT_CHUNK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""((?:[^"\\]|\\.)*)""#).expect("the chunk pattern compiles"));

fn type_code(kind: &str) -> f64 {
    match kind {
        "A" => 1.0,
        "NS" => 2.0,
        "CNAME" => 5.0,
        "MX" => 15.0,
        "TXT" => 16.0,
        "AAAA" => 28.0,
        "SRV" => 33.0,
        _ => 257.0,
    }
}

/// `parseTxtData`: the quoted chunks joined, or the data as it is.
fn parse_txt(raw: &str) -> String {
    let chunks: Vec<String> = TXT_CHUNK
        .find_iter(raw)
        .map(|m| {
            let chunk = m.as_str();
            chunk[1..chunk.len() - 1].to_owned()
        })
        .collect();
    if chunks.is_empty() {
        raw.to_owned()
    } else {
        chunks.concat()
    }
}

fn strip_dot(text: &str) -> &str {
    text.strip_suffix('.').unwrap_or(text)
}

/// `Number(x)` with a non-finite value read as 0.
fn priority_of(text: Option<&str>) -> Value {
    number_json(text.and_then(number_of).unwrap_or(0.0))
}

/// `lookupRecord(name, type)`: the records of one type, `Err` when the
/// resolver answers with an error or not JSON.
pub async fn lookup_record(
    http: &OutboundHttp,
    name: &str,
    kind: &str,
) -> Result<Vec<Value>, String> {
    let url = format!(
        "{DOH_ENDPOINT}?name={}&type={kind}",
        encode_uri_component(name)
    );
    let response = http
        .send(
            HttpRequest::empty("GET", weldsuite_doh::wire_url(&url)?)
                .header("accept", weldsuite_doh::ACCEPT),
        )
        .await
        .map_err(|error| error.to_string())?;
    if !response.ok() {
        return Err(format!("DNS lookup failed with status {}", response.status));
    }
    let body = weldsuite_doh::read_answer(&response.body)?;
    // The resolver could not get an answer: not the same as "no such record".
    if body.get("Status").and_then(Value::as_u64) == Some(SERVFAIL) {
        return Err(format!("DNS lookup of {name} failed at the resolver"));
    }
    let Some(answers) = body.get("Answer").filter(|a| crate::js::truthy(Some(a))) else {
        return Ok(Vec::new());
    };
    let want = type_code(kind);
    let mut out = Vec::new();
    for answer in answers.as_array().map(Vec::as_slice).unwrap_or_default() {
        if answer.get("type").and_then(Value::as_f64) != Some(want) {
            continue;
        }
        let raw_name = answer
            .get("name")
            .map(crate::js::as_text)
            .unwrap_or_default();
        let data = answer
            .get("data")
            .map(crate::js::as_text)
            .unwrap_or_default();
        let mut record = Map::new();
        record.insert("name".to_owned(), json!(strip_dot(&raw_name)));
        record.insert("type".to_owned(), json!(kind));
        match kind {
            "TXT" => {
                record.insert("value".to_owned(), json!(parse_txt(&data)));
            }
            "MX" => {
                let parts: Vec<&str> = WHITESPACE.split(&data).take(2).collect();
                let target = parts.get(1).copied().unwrap_or_default();
                record.insert("value".to_owned(), json!(strip_dot(target)));
                record.insert("priority".to_owned(), priority_of(parts.first().copied()));
            }
            "SRV" => {
                let parts: Vec<&str> = WHITESPACE.split(&data).collect();
                let rest = parts.get(1..).map(|p| p.join(" ")).unwrap_or_default();
                record.insert("value".to_owned(), json!(strip_dot(&rest)));
                record.insert("priority".to_owned(), priority_of(parts.first().copied()));
            }
            "CNAME" | "NS" => {
                record.insert("value".to_owned(), json!(strip_dot(&data)));
            }
            _ => {
                record.insert("value".to_owned(), json!(data));
            }
        }
        if let Some(ttl) = answer.get("TTL") {
            record.insert("ttl".to_owned(), ttl.clone());
        }
        out.push(Value::Object(record));
    }
    Ok(out)
}

/// `lookupTxt(name)`.
pub async fn lookup_txt(http: &OutboundHttp, name: &str) -> Result<Vec<String>, String> {
    Ok(lookup_record(http, name, "TXT")
        .await?
        .iter()
        .map(|r| r["value"].as_str().unwrap_or_default().to_owned())
        .collect())
}

/// `scanDomainRecords(domain)`: the apex, common subdomains and mail
/// probes. `Err` when the domain's own address, mail or TXT records could not
/// be looked up: those carry its website and mail, and a scan without them
/// would read as "nothing to import". Other failed lookups are left out.
pub async fn scan_domain_records(http: &OutboundHttp, domain: &str) -> Result<Vec<Value>, String> {
    let mut jobs: Vec<(String, &str)> = Vec::new();
    for kind in ["A", "AAAA", "MX", "TXT", "CAA", "NS"] {
        jobs.push((domain.to_owned(), kind));
    }
    for sub in [
        "www",
        "mail",
        "smtp",
        "imap",
        "pop",
        "webmail",
        "autodiscover",
        "autoconfig",
        "ftp",
        "api",
        "app",
        "admin",
        "blog",
        "shop",
        "cpanel",
    ] {
        for kind in ["A", "AAAA", "CNAME"] {
            jobs.push((format!("{sub}.{domain}"), kind));
        }
    }
    for probe in [
        "_dmarc",
        "default._domainkey",
        "selector1._domainkey",
        "selector2._domainkey",
        "google._domainkey",
    ] {
        jobs.push((format!("{probe}.{domain}"), "TXT"));
    }
    let results = join_all(
        jobs.iter()
            .map(|(name, kind)| lookup_record(http, name, kind)),
    )
    .await;
    let mut records = Vec::new();
    for ((name, kind), result) in jobs.iter().zip(results) {
        match result {
            Ok(found) => records.extend(found),
            Err(error) if name == domain && matches!(*kind, "A" | "AAAA" | "MX" | "TXT") => {
                return Err(error);
            }
            Err(_) => {}
        }
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use futures_util::future::BoxFuture;
    use weldsuite_ports::{DynOutboundHttp, HttpResponse, PortError};

    use super::*;

    /// A resolver that knows one A record at the apex and one at `www`, and
    /// can't answer the lookups named in `failing`.
    struct Resolver {
        failing: Vec<(&'static str, u16)>,
        servfail: bool,
    }

    impl DynOutboundHttp for Resolver {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            let (name, kind) = weldsuite_doh::read_question(&request.url).expect("a DNS question");
            let failing = self.failing.contains(&(name.as_str(), kind));
            let (status, body) = if failing && self.servfail {
                (200, json!({ "Status": 2 }))
            } else if failing {
                (502, json!({}))
            } else if kind == 1 && ["acme.test", "www.acme.test"].contains(&name.as_str()) {
                let answer = json!({ "name": name, "type": 1, "TTL": 300, "data": "203.0.113.7" });
                (200, json!({ "Status": 0, "Answer": [answer] }))
            } else {
                (200, json!({ "Status": 3 }))
            };
            Box::pin(async move {
                Ok(HttpResponse {
                    status,
                    headers: Vec::new(),
                    body: body.to_string().into_bytes(),
                })
            })
        }
    }

    async fn scan(failing: &[(&'static str, u16)], servfail: bool) -> Result<Vec<Value>, String> {
        let http = OutboundHttp(Arc::new(Resolver {
            failing: failing.to_vec(),
            servfail,
        }));
        scan_domain_records(&http, "acme.test").await
    }

    #[tokio::test]
    async fn a_scan_finds_the_records() {
        assert_eq!(scan(&[], false).await.expect("a scan").len(), 2);
    }

    #[tokio::test]
    async fn a_scan_without_the_domains_own_records_fails() {
        // A and MX of the domain itself.
        for kind in [1, 15] {
            assert!(scan(&[("acme.test", kind)], false).await.is_err());
            assert!(scan(&[("acme.test", kind)], true).await.is_err());
        }
    }

    #[tokio::test]
    async fn a_scan_leaves_out_a_failed_subdomain() {
        let found = scan(&[("www.acme.test", 1)], false).await.expect("a scan");
        assert_eq!(found.len(), 1);
    }

    #[test]
    fn txt_chunks_join() {
        assert_eq!(parse_txt("\"v=spf1 \" \"-all\""), "v=spf1 -all");
        assert_eq!(parse_txt("plain"), "plain");
    }
}
