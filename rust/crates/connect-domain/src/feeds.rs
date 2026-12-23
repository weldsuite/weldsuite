//! RSS and Atom feeds: reading one safely and turning it into items.
//!
//! The WeldConnect poller (`weldsuite-integrations`) starts runs from it and
//! the workflow editor (`weldsuite-connect`) previews a feed with it. RSS
//! 2.0, RSS 1.0 (RDF) and Atom 1.0 are read.
//!
//! A feed is somebody else's file at an address a workspace chose, so:
//!
//! - [`fetch`] takes the caller's client, which must only reach public
//!   addresses, reads no more than [`MAX_FEED_BYTES`] and gives up after
//!   [`FETCH_TIMEOUT`];
//! - no DTD is followed and no entity it declares is expanded;
//! - texts are cut to a size, and links that aren't `http(s)` are dropped.

use std::collections::HashSet;
use std::sync::LazyLock;
use std::time::Duration;

use encoding_rs::Encoding;
use quick_xml::XmlVersion;
use quick_xml::escape::{resolve_html5_entity, resolve_predefined_entity};
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use regex::{Captures, Regex};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use time::format_description::well_known::{Rfc2822, Rfc3339};
use url::Url;
use weldsuite_events::iso_timestamp;
use weldsuite_mail_domain::text::html_to_text;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

/// The most of a feed that is read.
pub const MAX_FEED_BYTES: usize = 5 * 1024 * 1024;
/// How long one feed may take to answer in full.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
/// The most items of a feed that are looked at, from the top.
pub const MAX_ITEMS: usize = 1000;
/// The longest feed address a trigger takes.
pub const MAX_URL_LENGTH: usize = 2000;

const MAX_DEPTH: usize = 64;
const MAX_TITLE_CHARS: usize = 500;
const MAX_TEXT_CHARS: usize = 20_000;
/// The most raw text one element keeps: markup around [`MAX_TEXT_CHARS`].
const MAX_ELEMENT_BYTES: usize = 512 * 1024;
const MAX_CATEGORIES: usize = 20;

/// Why a feed could not be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FeedError {
    /// Not an `http(s)` address, or one with a password in it.
    InvalidUrl,
    /// No answer: the name, the connection, a private address, the time.
    Unreachable,
    /// An answer that is no feed: the HTTP status.
    Status(u16),
    TooLarge,
    /// The answer is no RSS or Atom (a web page, broken XML).
    NotAFeed,
}

impl FeedError {
    /// The code the database keeps and the editor translates.
    pub fn code(self) -> String {
        match self {
            Self::InvalidUrl => "invalid_url".to_owned(),
            Self::Unreachable => "unreachable".to_owned(),
            Self::Status(status) => format!("http_status:{status}"),
            Self::TooLarge => "too_large".to_owned(),
            Self::NotAFeed => "not_a_feed".to_owned(),
        }
    }
}

impl std::fmt::Display for FeedError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.code())
    }
}

impl std::error::Error for FeedError {}

/// A feed's address as a trigger may hold it: `http(s)`, with a host and
/// without a user name or password.
pub fn feed_url(text: &str) -> Option<Url> {
    let text = text.trim();
    if text.is_empty() || text.len() > MAX_URL_LENGTH {
        return None;
    }
    let url = Url::parse(text).ok()?;
    let web = matches!(url.scheme(), "http" | "https");
    let anonymous = url.username().is_empty() && url.password().is_none();
    (web && anonymous && url.host_str().is_some()).then_some(url)
}

/// One item (RSS) or entry (Atom).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FeedItem {
    /// The feed's own id for it (`guid`, `id`), else its link, else its
    /// title and date.
    pub id: String,
    pub title: String,
    pub link: Option<String>,
    /// The content, else the summary, as plain text.
    pub text: String,
    pub author: Option<String>,
    pub published_at: Option<OffsetDateTime>,
    pub updated_at: Option<OffsetDateTime>,
    pub categories: Vec<String>,
}

/// The first 32 hex characters of the parts' SHA-256.
fn digest(parts: &[&str]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update(part.as_bytes());
        hash.update([0]);
    }
    let mut hex = hex::encode(hash.finalize());
    hex.truncate(32);
    hex
}

impl FeedItem {
    /// What the item is remembered under.
    pub fn key(&self) -> String {
        digest(&[&self.id])
    }

    /// Changes when the item says something else. The dates are left out:
    /// some sites stamp every item anew each time they build the feed.
    pub fn content_hash(&self) -> String {
        digest(&[
            &self.title,
            self.link.as_deref().unwrap_or_default(),
            &self.text,
        ])
    }

    /// When it last said something, for the order runs start in.
    pub fn moment(&self) -> Option<OffsetDateTime> {
        self.updated_at.or(self.published_at)
    }

    /// The item as a run (`{{trigger.title}}`) and the preview give it.
    pub fn to_json(&self) -> Value {
        json!({
            "itemId": self.id,
            "title": self.title,
            "link": self.link,
            "text": self.text,
            "author": self.author,
            "publishedAt": self.published_at.map(iso_timestamp),
            "updatedAt": self.updated_at.map(iso_timestamp),
            "categories": self.categories,
        })
    }
}

/// A feed as it was read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Feed {
    pub title: String,
    pub items: Vec<FeedItem>,
}

/// What [`fetch`] brought back.
#[derive(Debug, Clone, PartialEq)]
pub enum Fetched {
    /// The server says nothing changed since the validators sent.
    NotModified,
    Feed {
        feed: Feed,
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

/// Reads the feed at `url`, asking only for a changed one when the
/// validators of the last read are given.
///
/// # Errors
///
/// [`FeedError`] when there is no answer or it is no feed.
pub async fn fetch(
    http: &OutboundHttp,
    url: &Url,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<Fetched, FeedError> {
    tokio::time::timeout(FETCH_TIMEOUT, read(http, url, etag, last_modified))
        .await
        .unwrap_or(Err(FeedError::Unreachable))
}

async fn read(
    http: &OutboundHttp,
    url: &Url,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<Fetched, FeedError> {
    let mut request = HttpRequest::empty("GET", url.as_str())
        .header("User-Agent", "WeldSuite-WeldConnect")
        .header(
            "Accept",
            "application/atom+xml, application/rss+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1",
        );
    if let Some(etag) = etag {
        request = request.header("If-None-Match", etag);
    }
    if let Some(last_modified) = last_modified {
        request = request.header("If-Modified-Since", last_modified);
    }
    let mut response = http.send_streaming(request).await.map_err(|error| {
        tracing::info!(%error, host = url.host_str(), "[Feeds] No answer");
        FeedError::Unreachable
    })?;
    if response.status == 304 {
        return Ok(Fetched::NotModified);
    }
    if !response.ok() {
        return Err(FeedError::Status(response.status));
    }
    let mut whole = HttpResponse::new(response.status, Vec::new());
    whole.headers = std::mem::take(&mut response.headers);
    while let Some(chunk) = response
        .body
        .next_chunk()
        .await
        .map_err(|_| FeedError::Unreachable)?
    {
        if whole.body.len() + chunk.len() > MAX_FEED_BYTES {
            return Err(FeedError::TooLarge);
        }
        whole.body.extend_from_slice(&chunk);
    }
    let validator = |name: &str| {
        whole
            .header(name)
            .filter(|value| !value.is_empty() && value.len() <= 1000)
            .map(str::to_owned)
    };
    let text = decode(&whole.body, whole.header("content-type"));
    Ok(Fetched::Feed {
        feed: parse(&text, url)?,
        etag: validator("etag"),
        last_modified: validator("last-modified"),
    })
}

/// The value of `name=` in `text`, without its quotes.
fn parameter<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let at = text.to_ascii_lowercase().find(name)? + name.len();
    let value = text[at..].trim_start().strip_prefix('=')?.trim_start();
    let value = value.trim_start_matches(['"', '\'']);
    let end = value
        .find(|c: char| c == '"' || c == '\'' || c == ';' || c == '?' || c.is_whitespace())
        .unwrap_or(value.len());
    Some(&value[..end])
}

/// The bytes as text: by the byte order mark, else the `Content-Type`'s
/// charset, else the XML declaration's encoding, else UTF-8.
fn decode(bytes: &[u8], content_type: Option<&str>) -> String {
    let named = |label: &str| Encoding::for_label(label.as_bytes());
    let declared = || {
        let head: String = bytes.iter().take(200).map(|b| char::from(*b)).collect();
        let end = head.find("?>")?;
        head.trim_start()
            .starts_with("<?xml")
            .then(|| parameter(&head[..end], "encoding").and_then(named))?
    };
    let encoding = content_type
        .and_then(|value| parameter(value, "charset"))
        .and_then(named)
        .or_else(declared)
        .unwrap_or(encoding_rs::UTF_8);
    // `decode` lets a byte order mark win, and drops it.
    encoding.decode(bytes).0.into_owned()
}

/// Runs of white space as one space, trimmed.
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// HTML as plain text. HTML's named characters (`&eacute;`) are written out
/// first; the ones that stand for markup are left to `html_to_text`.
fn plain(html: &str) -> String {
    static NAMED: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new("&([A-Za-z][A-Za-z0-9]{1,30});").ok());
    let Some(named) = &*NAMED else {
        return html_to_text(html);
    };
    let html = named.replace_all(html, |found: &Captures<'_>| {
        let whole = &found[0];
        match found[1].to_ascii_lowercase().as_str() {
            "lt" | "gt" | "amp" | "quot" | "apos" | "nbsp" => whole,
            _ => resolve_html5_entity(&found[1]).unwrap_or(whole),
        }
        .to_owned()
    });
    html_to_text(&html)
}

fn cut(text: String, chars: usize) -> String {
    match text.char_indices().nth(chars) {
        Some((at, _)) => format!("{}…", text[..at].trim_end()),
        None => text,
    }
}

/// A date as feeds write it: RFC 822 (RSS) or RFC 3339 (Atom, Dublin Core).
fn date(text: &str) -> Option<OffsetDateTime> {
    let text = text.trim();
    OffsetDateTime::parse(text, &Rfc3339)
        .or_else(|_| OffsetDateTime::parse(text, &Rfc2822))
        .ok()
}

/// A link in the feed, against the feed's own address when it is relative.
fn link(text: &str, base: &Url) -> Option<String> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    let url = base.join(text).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.as_str().len() <= MAX_URL_LENGTH)
        .then(|| url.to_string())
}

/// What an item is built from while it is read.
#[derive(Debug, Default)]
struct Draft {
    id: String,
    /// `rdf:about` (RSS 1.0).
    about: String,
    /// A `guid` that is the item's address (RSS, unless `isPermaLink="false"`).
    permalink: bool,
    title: String,
    link: Option<String>,
    summary: String,
    content: String,
    author: Option<String>,
    published: Option<OffsetDateTime>,
    updated: Option<OffsetDateTime>,
    categories: Vec<String>,
}

impl Draft {
    fn finish(self, base: &Url) -> Option<FeedItem> {
        let permalink = self.permalink.then(|| link(&self.id, base)).flatten();
        let link = self.link.or(permalink);
        let text = if self.content.is_empty() {
            self.summary
        } else {
            self.content
        };
        if self.title.is_empty() && text.is_empty() && link.is_none() {
            return None;
        }
        let id = [self.id, self.about]
            .into_iter()
            .find(|id| !id.is_empty())
            .or_else(|| link.clone())
            .unwrap_or_else(|| {
                let at = self.published.or(self.updated).map(iso_timestamp);
                format!("{} {}", self.title, at.unwrap_or_default())
                    .trim()
                    .to_owned()
            });
        // Without a title (a feed of short posts), the start of the text.
        let title = if self.title.is_empty() {
            cut(one_line(&text), 100)
        } else {
            self.title
        };
        Some(FeedItem {
            id: cut(id, MAX_URL_LENGTH),
            title,
            link,
            text,
            author: self.author,
            published_at: self.published,
            updated_at: self.updated,
            categories: self.categories,
        })
    }
}

/// How an element's text is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Markup {
    Html,
    Plain,
    /// Child elements (Atom's `type="xhtml"`).
    Xhtml,
}

/// Is the element at `path` a child of the item, not something deeper?
fn directly_in_item(path: &[String]) -> bool {
    path.len() >= 2 && matches!(path[path.len() - 2].as_str(), "item" | "entry")
}

fn attribute(start: &BytesStart<'_>, name: &str) -> Option<String> {
    let attribute = start.try_get_attribute(name).ok()??;
    let value = attribute
        .normalized_value(XmlVersion::Implicit1_0)
        .map_or_else(
            |_| attribute.value.to_string(),
            std::borrow::Cow::into_owned,
        );
    Some(value.trim().to_owned())
}

/// `title`, `content:encoded`: the name in lower case, without the prefix
/// the root element has (`<atom:feed>`).
fn name_of(start: &BytesStart<'_>, root_prefix: &str) -> String {
    let name = start.name().as_ref().to_ascii_lowercase();
    match name.strip_prefix(root_prefix) {
        Some(bare) if !root_prefix.is_empty() => bare.to_owned(),
        _ => name,
    }
}

struct Parser<'a> {
    base: &'a Url,
    atom: bool,
    feed: Feed,
    item: Option<Draft>,
}

impl Parser<'_> {
    /// Attributes that say something: Atom's links and categories, RDF's id.
    fn open(&mut self, start: &BytesStart<'_>, path: &[String]) {
        let Some(name) = path.last().map(String::as_str) else {
            return;
        };
        if self.item.is_none() {
            if matches!(name, "item" | "entry") {
                self.item = Some(Draft {
                    about: attribute(start, "rdf:about").unwrap_or_default(),
                    ..Draft::default()
                });
            }
            return;
        }
        if !directly_in_item(path) {
            return;
        }
        let atom = self.atom;
        let base = self.base;
        let Some(item) = &mut self.item else {
            return;
        };
        match name {
            "guid" => {
                item.permalink = attribute(start, "ispermalink")
                    .or_else(|| attribute(start, "isPermaLink"))
                    .is_none_or(|value| value.eq_ignore_ascii_case("true"));
            }
            "link" if atom => {
                let rel = attribute(start, "rel").unwrap_or_default();
                if matches!(rel.as_str(), "" | "alternate") && item.link.is_none() {
                    item.link = attribute(start, "href").and_then(|href| link(&href, base));
                }
            }
            "category" if atom => {
                let label = attribute(start, "label")
                    .filter(|label| !label.is_empty())
                    .or_else(|| attribute(start, "term"));
                item.category(label.unwrap_or_default());
            }
            _ => {}
        }
    }

    /// The text of the element that ends at `path`.
    fn close(&mut self, path: &[String], raw: &str, markup: Markup) {
        let Some(name) = path.last().map(String::as_str) else {
            return;
        };
        let text = |limit: usize| {
            let text = match markup {
                Markup::Html => plain(raw),
                Markup::Plain | Markup::Xhtml => raw.trim().to_owned(),
            };
            cut(text, limit)
        };
        let in_item = directly_in_item(path);
        let base = self.base;
        let Some(item) = &mut self.item else {
            let parent = path.len().checked_sub(2).map(|at| path[at].as_str());
            if name == "title"
                && matches!(parent, Some("channel" | "feed"))
                && self.feed.title.is_empty()
            {
                self.feed.title = one_line(&text(MAX_TITLE_CHARS));
            }
            return;
        };
        if matches!(name, "item" | "entry") {
            if let Some(item) = self.item.take().and_then(|item| item.finish(base)) {
                self.feed.items.push(item);
            }
            return;
        }
        if name == "name" && path.len() >= 3 && path[path.len() - 2] == "author" {
            item.author = Some(one_line(&text(MAX_TITLE_CHARS))).filter(|name| !name.is_empty());
            return;
        }
        if !in_item {
            return;
        }
        match name {
            "guid" | "id" => raw.trim().clone_into(&mut item.id),
            "title" => item.title = one_line(&text(MAX_TITLE_CHARS)),
            "link" if !self.atom => item.link = item.link.take().or_else(|| link(raw, base)),
            "description" | "summary" => item.summary = text(MAX_TEXT_CHARS),
            "content" | "content:encoded" => item.content = text(MAX_TEXT_CHARS),
            "pubdate" | "published" | "dc:date" => {
                item.published = item.published.or_else(|| date(raw));
            }
            "updated" | "atom:updated" => item.updated = date(raw),
            "author" | "dc:creator" if !self.atom && item.author.is_none() => {
                item.author =
                    Some(one_line(&text(MAX_TITLE_CHARS))).filter(|name| !name.is_empty());
            }
            "category" if !self.atom => item.category(one_line(&text(MAX_TITLE_CHARS))),
            _ => {}
        }
    }
}

impl Draft {
    fn category(&mut self, name: String) {
        if !name.is_empty()
            && self.categories.len() < MAX_CATEGORIES
            && !self.categories.contains(&name)
        {
            self.categories.push(name);
        }
    }
}

/// How the text of the element at `path` is written.
fn markup_of(start: &BytesStart<'_>, atom: bool) -> Markup {
    if !atom {
        return Markup::Html;
    }
    match attribute(start, "type").as_deref() {
        Some("html" | "text/html") => Markup::Html,
        Some("xhtml" | "application/xhtml+xml") => Markup::Xhtml,
        _ => Markup::Plain,
    }
}

/// An element whose text is read; everything else only gives it structure.
fn reads_text(path: &[String]) -> bool {
    path.last().is_some_and(|name| {
        matches!(
            name.as_str(),
            "title"
                | "guid"
                | "id"
                | "link"
                | "description"
                | "summary"
                | "content"
                | "content:encoded"
                | "pubdate"
                | "published"
                | "updated"
                | "atom:updated"
                | "dc:date"
                | "dc:creator"
                | "author"
                | "name"
                | "category"
        )
    })
}

/// The element whose text is being read.
struct Reading {
    depth: usize,
    markup: Markup,
    text: String,
}

impl Reading {
    fn push(&mut self, text: &str) {
        if self.text.len() + text.len() <= MAX_ELEMENT_BYTES {
            self.text.push_str(text);
        }
    }
}

/// Is `name` an XHTML element that starts on a line of its own?
fn breaks_line(name: &str) -> bool {
    matches!(
        name.rsplit(':').next().unwrap_or(name),
        "p" | "br" | "div" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
    )
}

/// Reads a feed. `base` is its address, for relative links.
///
/// # Errors
///
/// [`FeedError::NotAFeed`] when it is no RSS or Atom or the XML is broken.
pub fn parse(xml: &str, base: &Url) -> Result<Feed, FeedError> {
    let mut reader = Reader::from_str(xml.trim_start());
    reader.config_mut().trim_text(false);
    let mut parser = Parser {
        base,
        atom: false,
        feed: Feed::default(),
        item: None,
    };
    let mut root_prefix = String::new();
    let mut path: Vec<String> = Vec::new();
    let mut reading: Option<Reading> = None;
    let mut is_feed = false;
    while parser.feed.items.len() < MAX_ITEMS {
        match reader.read_event().map_err(|_| FeedError::NotAFeed)? {
            Event::Start(start) => {
                if path.is_empty() {
                    let name = start.name().as_ref().to_ascii_lowercase();
                    let (prefix, local) = name.split_at(name.find(':').map_or(0, |at| at + 1));
                    parser.atom = local == "feed";
                    if !matches!(name.as_str(), "rss" | "rdf:rdf") && !parser.atom {
                        return Err(FeedError::NotAFeed);
                    }
                    if parser.atom {
                        prefix.clone_into(&mut root_prefix);
                    }
                    is_feed = true;
                }
                if path.len() >= MAX_DEPTH {
                    return Err(FeedError::NotAFeed);
                }
                path.push(name_of(&start, &root_prefix));
                if reading.is_some() {
                    // Markup inside a text: only its words count.
                    continue;
                }
                parser.open(&start, &path);
                if reads_text(&path) && !(parser.atom && path.ends_with(&["author".to_owned()])) {
                    reading = Some(Reading {
                        depth: path.len(),
                        markup: markup_of(&start, parser.atom),
                        text: String::new(),
                    });
                }
            }
            Event::Empty(start) => {
                let name = name_of(&start, &root_prefix);
                if let Some(reading) = &mut reading {
                    if breaks_line(&name) {
                        reading.push("\n");
                    }
                    continue;
                }
                path.push(name);
                if path.last().is_some_and(|n| n != "item" && n != "entry") {
                    parser.open(&start, &path);
                }
                path.pop();
            }
            Event::End(_) => {
                match reading.take() {
                    Some(done) if done.depth == path.len() => {
                        parser.close(&path, &done.text, done.markup);
                    }
                    Some(mut still) => {
                        if path.last().is_some_and(|name| breaks_line(name)) {
                            still.push("\n");
                        }
                        reading = Some(still);
                    }
                    None => parser.close(&path, "", Markup::Plain),
                }
                path.pop();
            }
            Event::Text(chunk) => {
                if let Some(reading) = &mut reading {
                    reading.push(&chunk.xml_content(XmlVersion::Implicit1_0));
                }
            }
            Event::CData(chunk) => {
                if let Some(reading) = &mut reading {
                    reading.push(&chunk.into_inner());
                }
            }
            Event::GeneralRef(reference) => {
                let Some(reading) = &mut reading else {
                    continue;
                };
                if let Ok(Some(ch)) = reference.resolve_char_ref() {
                    reading.push(ch.encode_utf8(&mut [0; 4]));
                } else {
                    let name: &str = &reference;
                    match resolve_predefined_entity(name) {
                        Some(text) => reading.push(text),
                        // One a DTD declared: left as written.
                        None => reading.push(&format!("&{name};")),
                    }
                }
            }
            Event::Eof if path.is_empty() => break,
            // Cut off halfway: what is missing would look like news later.
            Event::Eof => return Err(FeedError::NotAFeed),
            // A DTD is skipped, never followed.
            Event::Decl(_) | Event::Comment(_) | Event::PI(_) | Event::DocType(_) => {}
        }
    }
    if !is_feed {
        return Err(FeedError::NotAFeed);
    }
    // One item per id, the topmost: twice the same id with other words would
    // read as a change on every check.
    let mut ids = HashSet::new();
    parser.feed.items.retain(|item| ids.insert(item.id.clone()));
    Ok(parser.feed)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use weldsuite_ports::{BoxFuture, DynOutboundHttp, PortError};

    use super::*;

    fn base() -> Url {
        Url::parse("https://status.example.com/history.rss").expect("url")
    }

    const RSS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Example Status</title>
    <link>https://status.example.com</link>
    <atom:link rel="self" href="https://status.example.com/history.rss" type="application/rss+xml"/>
    <image><title>Logo</title><url>https://status.example.com/logo.png</url></image>
    <item>
      <title>TLS 1.2 vereist &amp;amp; EMS</title>
      <pubDate>Mon, 21 Dec 2026 11:06:41 +0000</pubDate>
      <category domain="event:start"></category>
      <category>Onderhoud</category>
      <description>&lt;p&gt;&lt;strong&gt;Informatie&lt;/strong&gt; - API&lt;/p&gt;&lt;p&gt;Pas uw koppeling aan.&lt;br&gt;V&amp;oacute;&amp;oacute;r&amp;nbsp;11 januari.&lt;/p&gt;</description>
      <media:title>Not this one</media:title>
      <link>https://status.example.com/info_notices/1</link>
      <guid>https://status.example.com/info_notices/1</guid>
    </item>
    <item>
      <title><![CDATA[Storing <b>API</b>]]></title>
      <description><![CDATA[<ul><li>Zoeken</li><li>Uittreksel</li></ul>]]></description>
      <link>javascript:alert(1)</link>
      <guid isPermaLink="false">incident-2</guid>
    </item>
  </channel>
</rss>"#;

    #[test]
    fn rss_items_are_read_as_plain_text() {
        let feed = parse(RSS, &base()).expect("feed");
        assert_eq!(feed.title, "Example Status");
        assert_eq!(feed.items.len(), 2);
        let notice = &feed.items[0];
        assert_eq!(notice.title, "TLS 1.2 vereist & EMS");
        assert_eq!(notice.id, "https://status.example.com/info_notices/1");
        assert_eq!(notice.link.as_deref(), Some(notice.id.as_str()));
        assert_eq!(
            notice.text,
            "Informatie - API\nPas uw koppeling aan.\nVóór 11 januari."
        );
        assert_eq!(notice.categories, ["Onderhoud"]);
        assert_eq!(
            notice.to_json()["publishedAt"],
            json!("2026-12-21T11:06:41.000Z")
        );
        let outage = &feed.items[1];
        assert_eq!(outage.title, "Storing API");
        assert_eq!(outage.text, "- Zoeken\n- Uittreksel");
        assert_eq!(outage.id, "incident-2");
        assert_eq!(outage.link, None, "a script is no link");
    }

    #[test]
    fn atom_entries_are_read() {
        let feed = parse(
            r#"<feed xmlns="http://www.w3.org/2005/Atom">
  <id>tag:x,2005:/history</id><title>Status</title><author><name>KVK</name></author>
  <entry>
    <id>tag:x,2005:/Incident/7</id>
    <published>2026-12-21T10:34:21Z</published>
    <updated>2026-12-21T12:06:41+01:00</updated>
    <category term="event:end" label="2026-12-31T22:59:00Z"/>
    <link rel="self" href="/self"/>
    <link rel="alternate" type="text/html" href="/info_notices/7"/>
    <title>A &lt; B</title>
    <author><name>Beheer</name></author>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>One <b>two</b></p><p>three</p></div></content>
  </entry>
</feed>"#,
            &base(),
        )
        .expect("feed");
        assert_eq!(feed.title, "Status");
        let entry = &feed.items[0];
        assert_eq!(entry.id, "tag:x,2005:/Incident/7");
        assert_eq!(entry.title, "A < B");
        assert_eq!(
            entry.link.as_deref(),
            Some("https://status.example.com/info_notices/7")
        );
        assert_eq!(entry.text, "One two\nthree");
        assert_eq!(entry.author.as_deref(), Some("Beheer"));
        assert_eq!(entry.categories, ["2026-12-31T22:59:00Z"]);
        assert_eq!(
            entry.to_json()["updatedAt"],
            json!("2026-12-21T11:06:41.000Z")
        );
    }

    #[test]
    fn a_prefixed_atom_feed_and_rss_1_are_read() {
        let atom = parse(
            r#"<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry><a:id>1</a:id><a:title>T</a:title></a:entry></a:feed>"#,
            &base(),
        )
        .expect("atom");
        assert_eq!(
            (atom.items[0].id.as_str(), atom.items[0].title.as_str()),
            ("1", "T")
        );
        let rdf = parse(
            r#"<rdf:RDF xmlns:rdf="r" xmlns="p" xmlns:dc="d"><channel><title>C</title></channel>
<item rdf:about="https://x.example/1"><title>T</title><link>https://x.example/1</link><dc:date>2026-12-01T00:00:00Z</dc:date><dc:creator>Ann</dc:creator></item></rdf:RDF>"#,
            &base(),
        )
        .expect("rdf");
        assert_eq!(rdf.title, "C");
        assert_eq!(rdf.items[0].id, "https://x.example/1");
        assert_eq!(rdf.items[0].author.as_deref(), Some("Ann"));
        assert!(rdf.items[0].published_at.is_some());
    }

    #[test]
    fn what_is_no_feed_is_refused() {
        for text in [
            "",
            "hello",
            "<!doctype html><html><head><title>Status</title></head></html>",
            "<opml><body/></opml>",
            "<rss><channel><item><title>cut o",
        ] {
            assert_eq!(parse(text, &base()), Err(FeedError::NotAFeed), "{text}");
        }
    }

    #[test]
    fn an_id_counts_once() {
        let feed = parse(
            "<rss><channel><item><guid>1</guid><title>New</title></item>\
             <item><guid>1</guid><title>Old</title></item></channel></rss>",
            &base(),
        )
        .expect("feed");
        assert_eq!(feed.items.len(), 1);
        assert_eq!(feed.items[0].title, "New");
    }

    #[test]
    fn declared_entities_are_not_expanded() {
        let feed = parse(
            r#"<!DOCTYPE rss [<!ENTITY a "boom"><!ENTITY b SYSTEM "file:///etc/passwd">]>
<rss><channel><item><guid>1</guid><title>x &a; &b;</title></item></channel></rss>"#,
            &base(),
        )
        .expect("feed");
        assert_eq!(feed.items[0].title, "x &a; &b;");
    }

    #[test]
    fn a_change_of_words_is_a_change_and_a_new_date_is_not() {
        let item = parse(RSS, &base()).expect("feed").items.remove(0);
        let mut later = item.clone();
        later.published_at = None;
        assert_eq!(item.content_hash(), later.content_hash());
        later.text.push_str("\nOpgelost");
        assert_ne!(item.content_hash(), later.content_hash());
        assert_eq!(item.key(), later.key());
    }

    #[test]
    fn encodings_are_honoured() {
        let xml = "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><rss>caf\u{e9}</rss>";
        let latin: Vec<u8> = xml.chars().map(|c| c as u8).collect();
        assert!(decode(&latin, Some("text/xml")).contains("café"));
        assert!(decode(&latin, Some("text/xml; charset=\"iso-8859-1\"")).contains("café"));
        assert_eq!(decode("\u{feff}é".as_bytes(), None), "é");
    }

    #[test]
    fn only_web_addresses_are_feeds() {
        assert!(feed_url(" https://status.kvk.nl/history.rss ").is_some());
        for bad in [
            "",
            "kvk.nl",
            "ftp://x/y",
            "file:///etc",
            "https://u:p@x.nl/f",
        ] {
            assert!(feed_url(bad).is_none(), "{bad}");
        }
    }

    struct Answer {
        response: HttpResponse,
        asked: Mutex<Vec<HttpRequest>>,
    }

    impl DynOutboundHttp for Answer {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            self.asked.lock().expect("asked").push(request);
            Box::pin(std::future::ready(Ok(self.response.clone())))
        }
    }

    fn answering(status: u16, body: Vec<u8>) -> (Arc<Answer>, OutboundHttp) {
        let mut response = HttpResponse::new(status, body);
        response.headers = vec![("etag".to_owned(), "\"v1\"".to_owned())];
        let answer = Arc::new(Answer {
            response,
            asked: Mutex::default(),
        });
        let http = OutboundHttp(Arc::clone(&answer) as Arc<dyn DynOutboundHttp>);
        (answer, http)
    }

    #[tokio::test]
    async fn a_fetch_sends_the_validators_and_keeps_the_new_ones() {
        let (answer, http) = answering(200, RSS.as_bytes().to_vec());
        let fetched = fetch(&http, &base(), Some("\"v0\""), None).await;
        let Ok(Fetched::Feed { feed, etag, .. }) = fetched else {
            panic!("{fetched:?}");
        };
        assert_eq!((feed.items.len(), etag.as_deref()), (2, Some("\"v1\"")));
        let asked = answer.asked.lock().expect("asked");
        assert!(
            asked[0]
                .headers
                .contains(&("If-None-Match".to_owned(), "\"v0\"".to_owned()))
        );
    }

    #[tokio::test]
    async fn answers_that_are_no_feed_say_why() {
        for (status, body, expected) in [
            (304, vec![], Ok(Fetched::NotModified)),
            (404, vec![], Err(FeedError::Status(404))),
            (200, b"<html></html>".to_vec(), Err(FeedError::NotAFeed)),
            (
                200,
                vec![b' '; MAX_FEED_BYTES + 1],
                Err(FeedError::TooLarge),
            ),
        ] {
            let (_, http) = answering(status, body);
            assert_eq!(fetch(&http, &base(), None, None).await, expected);
        }
    }

    /// Reads a saved feed: `WELDSUITE_FEED_FILE=<path> cargo test … -- --ignored`.
    #[test]
    #[ignore = "reads the file WELDSUITE_FEED_FILE names"]
    fn a_saved_feed_is_read() {
        let path = std::env::var("WELDSUITE_FEED_FILE").expect("WELDSUITE_FEED_FILE");
        let bytes = std::fs::read(path).expect("file");
        let feed = parse(&decode(&bytes, None), &base()).expect("feed");
        println!("{} ({} items)", feed.title, feed.items.len());
        for item in &feed.items {
            println!("{}", item.to_json());
        }
        assert_ne!(feed.items.len(), 0);
    }
}
