//! `read_web_pages`: web pages as plain text, for a step that checks what a
//! site says (an AI step, a condition).
//!
//! `urls` is any text or list with addresses in it, such as an email: every
//! `http(s)` address is read once, at most [`MAX_PAGES`]. A page that can't
//! be read says why and doesn't fail the step, because the addresses are
//! often somebody else's. The HTTP client and the address check are
//! `http_request`'s, so a page on a private network is refused.

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use regex::Regex;
use serde_json::{Map, Value, json};
use weldsuite_mail_domain::text::html_to_text;
use weldsuite_ports::{HttpRequest, OutboundHttp};

use super::records::js_slice;
use super::{ActionCtx, ActionError, ActionResult, parse_url};
use crate::js::{as_text, js_number};

/// The most pages one step reads.
const MAX_PAGES: usize = 8;
/// Characters kept of a page, unless the step asks for fewer or more.
const DEFAULT_CHARACTERS: usize = 6_000;
const MAX_CHARACTERS: usize = 20_000;
/// The most of a page's HTML that is looked at.
const MAX_HTML_BYTES: usize = 2 * 1024 * 1024;
const MAX_LINKS: usize = 60;
const TIMEOUT: Duration = Duration::from_secs(20);

fn pattern(text: &str) -> Regex {
    Regex::new(text).expect("a valid pattern")
}

static ADDRESS: LazyLock<Regex> =
    LazyLock::new(|| pattern(r#"(?i)https?://[^\s<>"'`{}|\\^\[\]()]+"#));
static TITLE: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?is)<title[^>]*>(.*?)</title>"));
static LINK: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r#"(?is)<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>(.*?)</a>"#)
});
/// Drawings and scripts' stand-ins, whose text nobody sees.
static HIDDEN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?is)<svg\b.*?</svg\s*>|<template\b.*?</template\s*>|<!--.*?-->"));

/// Every address in a text, once each, in order.
fn addresses(text: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for address in ADDRESS.find_iter(text) {
        let address = address
            .as_str()
            .trim_end_matches(['.', ',', ';', ':', '!', '?', '*', '_'])
            .to_owned();
        if !found.contains(&address) {
            found.push(address);
        }
    }
    found
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn site(url: &url::Url) -> String {
    let host = url.host_str().unwrap_or_default().to_lowercase();
    host.strip_prefix("www.").unwrap_or(&host).to_owned()
}

/// The page's links to its own site, with their text.
fn links(html: &str, page: &url::Url) -> Vec<Value> {
    let own = site(page);
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for caps in LINK.captures_iter(html) {
        let href = caps
            .get(1)
            .or_else(|| caps.get(2))
            .map_or("", |m| m.as_str());
        let Ok(mut url) = page.join(&html_to_text(href)) else {
            continue;
        };
        url.set_fragment(None);
        let host = site(&url);
        let same =
            host == own || host.ends_with(&format!(".{own}")) || own.ends_with(&format!(".{host}"));
        if !same || !matches!(url.scheme(), "http" | "https") || seen.contains(&url.to_string()) {
            continue;
        }
        seen.push(url.to_string());
        let label = js_slice(&one_line(&html_to_text(&caps[3])), 80);
        out.push(json!({ "url": url.as_str(), "text": label }));
        if out.len() == MAX_LINKS {
            break;
        }
    }
    out
}

/// What a page's HTML or text says.
fn page(url: &url::Url, content_type: &str, body: &[u8], characters: usize) -> Value {
    let body = String::from_utf8_lossy(&body[..body.len().min(MAX_HTML_BYTES)]);
    if !content_type.contains("html") {
        return json!({
            "url": url.as_str(), "ok": true, "title": "",
            "text": js_slice(body.trim(), characters), "links": [],
        });
    }
    let html = HIDDEN.replace_all(&body, " ");
    let title = TITLE
        .captures(&html)
        .map(|caps| one_line(&html_to_text(&caps[1])))
        .unwrap_or_default();
    let text: Vec<String> = html_to_text(&html)
        .lines()
        .map(one_line)
        .filter(|line| !line.is_empty() && line != "-")
        .collect();
    json!({
        "url": url.as_str(),
        "ok": true,
        "title": js_slice(&title, 200),
        "text": js_slice(&text.join("\n"), characters),
        "links": links(&html, url),
    })
}

async fn read(http: OutboundHttp, address: String, characters: usize) -> Value {
    let failed = |error: &str| json!({ "url": address, "ok": false, "title": "", "text": "", "links": [], "error": error });
    let url = match parse_url(&address) {
        Ok(url) => url,
        Err(error) => return failed(&error.message),
    };
    let request = HttpRequest::empty("GET", url.as_str())
        .header("accept", "text/html,application/xhtml+xml,text/plain;q=0.8")
        .header("user-agent", "Mozilla/5.0 (compatible; WeldConnect/1.0)");
    let response = match tokio::time::timeout(TIMEOUT, http.send(request)).await {
        Err(_) => return failed("The page took too long to answer"),
        Ok(Err(_)) => return failed("The page can't be reached"),
        Ok(Ok(response)) => response,
    };
    if !response.ok() {
        return failed(&format!("The page answered HTTP {}", response.status));
    }
    let content_type = response
        .header("content-type")
        .unwrap_or("text/html")
        .to_lowercase();
    if !["html", "text/plain", "text/markdown"]
        .iter()
        .any(|kind| content_type.contains(kind))
    {
        return failed("This is not a web page");
    }
    page(&url, &content_type, &response.body, characters)
}

/// The pages as one text: what an AI step reads.
fn joined(pages: &[Value]) -> String {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    pages
        .iter()
        .map(|page| {
            let head = format!("Page: {}", text(&page["url"]));
            if page["ok"] != json!(true) {
                return format!("{head}\nCould not be read: {}", text(&page["error"]));
            }
            let links: Vec<String> = page["links"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|link| format!("- {} {}", text(&link["url"]), text(&link["text"])))
                .collect();
            let mut out = format!(
                "{head}\nTitle: {}\n\n{}",
                text(&page["title"]),
                text(&page["text"])
            );
            if !links.is_empty() {
                out.push_str("\n\nLinks on this page:\n");
                out.push_str(&links.join("\n"));
            }
            out
        })
        .collect::<Vec<_>>()
        .join("\n\n=====\n\n")
}

/// `read_web_pages`: `urls`, `maxCharacters`.
pub(super) async fn read_web_pages(
    inputs: &Map<String, Value>,
    ctx: &ActionCtx<'_>,
) -> ActionResult {
    let text = match inputs.get("urls") {
        None | Some(Value::Null) => String::new(),
        some => as_text(some),
    };
    if text.trim().is_empty() {
        return Err(ActionError::fatal("Give the address of a web page"));
    }
    let characters = match js_number(inputs.get("maxCharacters")) {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        asked if asked >= 1.0 => (asked as usize).min(MAX_CHARACTERS),
        _ => DEFAULT_CHARACTERS,
    };
    let http = ctx
        .deps
        .http
        .clone()
        .unwrap_or_else(|| OutboundHttp(Arc::new(crate::Unreachable)));
    let reads: Vec<_> = addresses(&text)
        .into_iter()
        .take(MAX_PAGES)
        .map(|address| tokio::spawn(read(http.clone(), address, characters)))
        .collect();
    let mut pages = Vec::new();
    for task in reads {
        pages.push(
            task.await
                .map_err(|error| ActionError::plain(&error.to_string()))?,
        );
    }
    let count = pages.iter().filter(|p| p["ok"] == json!(true)).count();
    Ok(json!({ "text": joined(&pages), "pages": pages, "count": count }))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_address_once() {
        assert_eq!(
            addresses(
                "Website: https://acme.test/\nsee (https://acme.test/pricing), https://acme.test/ and http://b.test/a?b=1."
            ),
            [
                "https://acme.test/",
                "https://acme.test/pricing",
                "http://b.test/a?b=1"
            ]
        );
        assert_eq!(addresses("no address, ftp://x.test"), Vec::<String>::new());
    }

    #[test]
    fn a_page_is_its_visible_text_and_own_links() {
        let url = url::Url::parse("https://www.acme.test/en/").unwrap();
        let html = r#"<html><head><title>Acme &amp; Co</title><script>var x = "<p>no</p>"</script></head>
            <body><svg><text>no</text></svg><!-- no --><h1>Invoices</h1><p>From €9   a month</p>
            <a class="x" href="/pricing#top">Our <b>prices</b></a>
            <a href='https://help.acme.test/'>Help</a><a href="https://other.test/">Other</a>
            <a href="/pricing">Again</a><a href="mailto:a@acme.test">Mail</a></body></html>"#;
        let read = page(&url, "text/html; charset=utf-8", html.as_bytes(), 1000);
        assert_eq!(read["title"], "Acme & Co");
        let text = read["text"].as_str().unwrap();
        assert!(text.starts_with("Invoices\nFrom €9 a month"), "{text}");
        assert!(!text.contains("no"), "{text}");
        assert_eq!(
            read["links"],
            json!([
                { "url": "https://www.acme.test/pricing", "text": "Our prices" },
                { "url": "https://help.acme.test/", "text": "Help" },
            ])
        );
        assert_eq!(
            page(&url, "text/html", html.as_bytes(), 8)["text"],
            "Invoices"
        );
    }

    #[tokio::test]
    async fn a_page_that_cannot_be_read_says_why() {
        let http = OutboundHttp(Arc::new(crate::Unreachable));
        let private = read(http.clone(), "http://10.0.0.1/".into(), 100).await;
        assert_eq!(private["ok"], json!(false));
        assert!(private["error"].as_str().unwrap().contains("disallowed"));
        let down = read(http, "https://acme.test/".into(), 100).await;
        assert_eq!(down["error"], "The page can't be reached");
        assert!(joined(&[down]).contains("Could not be read"));
    }
}
