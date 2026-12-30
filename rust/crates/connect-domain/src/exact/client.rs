//! Exact Online's REST API (`OData` version 2), read only.
//!
//! Records leave here in the shape the accounting mappers read
//! ([`contact`], [`document`]). Dates arrive as `/Date(ms)/` in Exact's own
//! local time; they go back into filters the way they came, so a watermark
//! stays exact without knowing the offset.
//!
//! Exact allows sixty calls a minute and a daily number per administration,
//! and blocks an app that keeps making failing calls. A client that used up
//! the minute waits for the next one; one that used up the day stops.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Map, Value, json};
use tokio::sync::Mutex;
use weldsuite_db::{Keyring, PgPool};
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

use super::HOST;
use super::auth::{self, ExactApp, Tokens, now_ms};
use crate::clients::{
    Attempt, ConnectorError, Kind, as_text, classify, parse_retry_after, send, slice500,
    with_retries,
};
use crate::moneybird::Administration;
use crate::provider::{ListPage, Tested};

const UNREACHABLE: &str = "Could not reach Exact Online";
/// How many ids one filter names; more would make the URL too long.
const IDS_PER_CALL: usize = 15;
/// The longest a client waits for its next minute of calls.
const MAX_WAIT_MS: i64 = 61_000;

const CONTACT_FIELDS: &str = "ID,Code,Name,Email,Phone,VATNumber,ChamberOfCommerce,\
AddressLine1,AddressLine2,Postcode,City,StateName,Country,Modified";
/// Customers and suppliers, not every lead and relation.
const CONTACT_FILTER: &str = "(Status eq 'C' or IsSupplier eq true)";
const ENTRY_FIELDS: &str = "EntryID,EntryNumber,InvoiceNumber,EntryDate,DueDate,Description,\
YourRef,Currency,AmountDC,AmountFC,Status,PaymentConditionPaymentMethod,Modified";
const LINE_FIELDS: [&str; 7] = [
    "ID",
    "LineNumber",
    "Description",
    "Quantity",
    "AmountFC",
    "VATAmountFC",
    "VATPercentage",
];
const TERM_FIELDS: &str = "TransactionEntryID,AmountFC,Status,EndDate,Modified";
/// A payment term that is settled ("matched").
const TERM_MATCHED: i64 = 50;

/// Sales or purchase bookings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Book {
    Sales,
    Purchase,
}

impl Book {
    fn entries(self) -> &'static str {
        match self {
            Self::Sales => "salesentry/SalesEntries",
            Self::Purchase => "purchaseentry/PurchaseEntries",
        }
    }

    fn lines(self) -> &'static str {
        match self {
            Self::Sales => "SalesEntryLines",
            Self::Purchase => "PurchaseEntryLines",
        }
    }

    fn contact(self) -> (&'static str, &'static str) {
        match self {
            Self::Sales => ("Customer", "CustomerName"),
            Self::Purchase => ("Supplier", "SupplierName"),
        }
    }

    fn terms(self) -> &'static str {
        match self {
            Self::Sales => "cashflow/Receivables",
            Self::Purchase => "cashflow/Payments",
        }
    }

    /// Terms of invoices and credit notes, not of bank lines.
    fn terms_filter(self) -> &'static str {
        match self {
            Self::Sales => "(TransactionType eq 20 or TransactionType eq 21)",
            Self::Purchase => "(TransactionType eq 30 or TransactionType eq 31)",
        }
    }

    fn select(self) -> String {
        let (id, name) = self.contact();
        let lines: Vec<String> = LINE_FIELDS
            .iter()
            .map(|field| format!("{}/{field}", self.lines()))
            .collect();
        format!("{ENTRY_FIELDS},{id},{name},{}", lines.join(","))
    }
}

/// What renewing the tokens needs, for a client of a stored connection.
struct Renewal {
    db: PgPool,
    keyring: Keyring,
    app: Option<ExactApp>,
    connection_id: String,
}

struct Session {
    tokens: Tokens,
    /// No call before this moment (milliseconds): the minute is used up.
    wait_until: i64,
    /// The administration's calls of today are used up.
    day_used: bool,
}

/// An Exact Online administration.
#[derive(Clone)]
pub struct Exact {
    division: String,
    session: Arc<Mutex<Session>>,
    renewal: Option<Arc<Renewal>>,
}

impl std::fmt::Debug for Exact {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Exact")
            .field("division", &self.division)
            .finish_non_exhaustive()
    }
}

/// A list request.
#[derive(Default)]
struct List<'a> {
    path: &'a str,
    select: &'a str,
    filter: Option<String>,
    order: Option<&'a str>,
    expand: Option<&'a str>,
    top: Option<u32>,
}

impl Exact {
    /// A client for tokens just received, before they are stored.
    pub fn with_tokens(tokens: Tokens, division: &str) -> Self {
        Self {
            division: division.trim().to_owned(),
            session: Arc::new(Mutex::new(Session {
                tokens,
                wait_until: 0,
                day_used: false,
            })),
            renewal: None,
        }
    }

    pub fn from_credentials(credentials: &Map<String, Value>, fallback: Option<&str>) -> Self {
        let division = credentials
            .get("administrationId")
            .and_then(Value::as_str)
            .filter(|d| !d.is_empty())
            .or(fallback)
            .unwrap_or_default();
        Self::with_tokens(Tokens::read(credentials), division)
    }

    /// The client of a stored connection: it renews the tokens itself.
    #[must_use]
    pub fn renewing(
        mut self,
        db: &PgPool,
        keyring: &Keyring,
        app: Option<&ExactApp>,
        connection_id: &str,
    ) -> Self {
        self.renewal = Some(Arc::new(Renewal {
            db: db.clone(),
            keyring: keyring.clone(),
            app: app.cloned(),
            connection_id: connection_id.to_owned(),
        }));
        self
    }

    pub fn store_url(&self) -> String {
        HOST.to_owned()
    }

    /// The access token to call with. `refused` is one Exact just turned down.
    async fn access(
        &self,
        http: Option<&OutboundHttp>,
        refused: Option<&str>,
    ) -> Result<String, ConnectorError> {
        let mut session = self.session.lock().await;
        if session.day_used {
            return Err(ConnectorError::new(
                "Exact Online's daily number of calls for this administration is used up",
                429,
                Kind::Permanent,
            ));
        }
        let wait = (session.wait_until - now_ms()).min(MAX_WAIT_MS);
        if let Ok(wait) = u64::try_from(wait)
            && wait > 0
        {
            tokio::time::sleep(Duration::from_millis(wait)).await;
            session.wait_until = 0;
        }
        let usable = session.tokens.is_fresh() && refused != Some(session.tokens.access.as_str());
        if !usable && let Some(renewal) = &self.renewal {
            session.tokens = auth::renew(
                &renewal.db,
                http,
                &renewal.keyring,
                renewal.app.as_ref(),
                &renewal.connection_id,
                refused,
            )
            .await?;
        }
        Ok(session.tokens.access.clone())
    }

    /// Reads what is left of the minute and the day off an answer.
    async fn note_limits(&self, response: &HttpResponse) {
        let number = |name: &str| {
            response
                .header(name)
                .and_then(|v| v.trim().parse::<i64>().ok())
        };
        let minute_used = number("x-ratelimit-minutely-remaining").is_some_and(|left| left <= 0);
        let day_used = day_is_used(response);
        if !minute_used && !day_used {
            return;
        }
        let mut session = self.session.lock().await;
        session.day_used |= day_used;
        if minute_used {
            session.wait_until =
                number("x-ratelimit-minutely-reset").unwrap_or_else(|| now_ms() + 60_000);
        }
    }

    async fn call(
        &self,
        http: Option<&OutboundHttp>,
        url: &str,
        token: &str,
    ) -> Result<Value, ConnectorError> {
        let request = HttpRequest {
            method: "GET".to_owned(),
            url: url.to_owned(),
            headers: vec![
                ("Authorization".to_owned(), format!("Bearer {token}")),
                ("Accept".to_owned(), "application/json".to_owned()),
            ],
            body: None,
        };
        let response = with_retries(UNREACHABLE, || {
            let request = request.clone();
            async move {
                let response = send(http, request).await?;
                self.note_limits(&response).await;
                if response.ok() {
                    Ok(response)
                } else {
                    Err(Attempt::Api(refusal(&response)))
                }
            }
        })
        .await?;
        serde_json::from_slice(&response.body).map_err(|_| {
            ConnectorError::new(
                "Exact Online sent an answer WeldSuite cannot read",
                502,
                Kind::Transient,
            )
        })
    }

    /// One page: its rows and the link to the next.
    async fn page(
        &self,
        http: Option<&OutboundHttp>,
        url: &str,
    ) -> Result<(Vec<Value>, Option<String>), ConnectorError> {
        let token = self.access(http, None).await?;
        let body = match self.call(http, url, &token).await {
            // Renewed elsewhere, or a clock that is off: once more.
            Err(error) if error.status == 401 && self.renewal.is_some() => {
                let token = self.access(http, Some(&token)).await?;
                self.call(http, url, &token).await?
            }
            other => other?,
        };
        let data = &body["d"];
        let next = data["__next"]
            .as_str()
            .filter(|next| self.is_ours(next))
            .map(str::to_owned);
        Ok((rows(data), next))
    }

    /// Whether a stored or received link stays in this administration: the
    /// access token goes nowhere else.
    fn is_ours(&self, link: &str) -> bool {
        link.starts_with(&format!("{HOST}/api/v1/{}/", self.division))
    }

    fn url(&self, list: &List<'_>) -> Result<String, ConnectorError> {
        if self.division.is_empty() {
            return Err(ConnectorError::new(
                "Exact Online administration is not selected",
                400,
                Kind::Permanent,
            ));
        }
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query.append_pair("$select", list.select);
        if let Some(filter) = &list.filter {
            query.append_pair("$filter", filter);
        }
        if let Some(order) = list.order {
            query.append_pair("$orderby", order);
        }
        if let Some(expand) = list.expand {
            query.append_pair("$expand", expand);
        }
        if let Some(top) = list.top {
            query.append_pair("$top", &top.to_string());
        }
        Ok(format!(
            "{HOST}/api/v1/{}/{}?{}",
            self.division,
            list.path,
            query.finish()
        ))
    }

    /// Every row of a short list.
    async fn all(
        &self,
        http: Option<&OutboundHttp>,
        list: &List<'_>,
    ) -> Result<Vec<Value>, ConnectorError> {
        let mut out = Vec::new();
        let mut url = Some(self.url(list)?);
        while let Some(current) = url {
            let (rows, next) = self.page(http, &current).await?;
            out.extend(rows);
            url = next;
        }
        Ok(out)
    }

    /// The administrations the signed-in user may open.
    ///
    /// # Errors
    ///
    /// Exact's refusal.
    pub async fn list_administrations(
        &self,
        http: Option<&OutboundHttp>,
    ) -> Result<Vec<Administration>, ConnectorError> {
        let url = format!("{HOST}/api/v1/current/Me?$select=CurrentDivision");
        let (me, _) = self.page(http, &url).await?;
        let Some(current) = me
            .first()
            .map(|me| id_text(&me["CurrentDivision"]))
            .filter(|d| !d.is_empty())
        else {
            return Ok(Vec::new());
        };
        // The list is asked for in the name of the administration in use.
        let mut here = self.clone();
        here.division.clone_from(&current);
        let mut out: Vec<Administration> = here
            .all(
                http,
                &List {
                    path: "system/Divisions",
                    select: "Code,Description,CustomerName,Currency,Status",
                    ..List::default()
                },
            )
            .await?
            .iter()
            // 1 is active; 0 inactive, 2 archived.
            .filter(|row| row["Status"].as_i64().is_none_or(|status| status == 1))
            .map(|row| {
                let text = |key: &str| {
                    row[key]
                        .as_str()
                        .map(str::trim)
                        .filter(|t| !t.is_empty())
                        .map(str::to_owned)
                };
                let id = id_text(&row["Code"]);
                Administration {
                    name: text("Description")
                        .or_else(|| text("CustomerName"))
                        .unwrap_or_else(|| id.clone()),
                    id,
                    language: None,
                    currency: text("Currency"),
                }
            })
            .filter(|a| !a.id.is_empty())
            .collect();
        // The one in use first: the picker starts on it.
        out.sort_by_key(|a| a.id != current);
        Ok(out)
    }

    pub async fn test(&self, http: Option<&OutboundHttp>) -> Result<Tested, String> {
        self.list_administrations(http)
            .await
            .map(|_| Tested {
                store_url: self.store_url(),
                account_name: None,
            })
            .map_err(|error| error.message)
    }

    // ── what the sync reads ─────────────────────────────────────────────

    /// A page of one of the catalog's syncs.
    ///
    /// # Errors
    ///
    /// Exact's refusal, or the tokens could not be renewed.
    pub async fn list_sync(
        &self,
        http: Option<&OutboundHttp>,
        sync_name: &str,
        cursor: Option<&str>,
        modified_after: Option<&str>,
    ) -> Result<ListPage, ConnectorError> {
        match sync_name {
            "exact-contacts" => self.contacts(http, cursor, modified_after).await,
            "exact-sales-invoices" => {
                self.entries(http, Book::Sales, cursor, modified_after)
                    .await
            }
            "exact-purchase-invoices" => {
                self.entries(http, Book::Purchase, cursor, modified_after)
                    .await
            }
            "exact-receivables" => {
                self.changed_terms(http, Book::Sales, cursor, modified_after)
                    .await
            }
            "exact-payments" => {
                self.changed_terms(http, Book::Purchase, cursor, modified_after)
                    .await
            }
            _ => Ok(ListPage::empty()),
        }
    }

    /// The rows of `list`, or of the page `cursor` links to.
    async fn page_of(
        &self,
        http: Option<&OutboundHttp>,
        list: &List<'_>,
        cursor: Option<&str>,
    ) -> Result<(Vec<Value>, Option<String>), ConnectorError> {
        match cursor.filter(|c| self.is_ours(c)) {
            Some(cursor) => self.page(http, cursor).await,
            None => {
                let url = self.url(list)?;
                self.page(http, &url).await
            }
        }
    }

    async fn contacts(
        &self,
        http: Option<&OutboundHttp>,
        cursor: Option<&str>,
        modified_after: Option<&str>,
    ) -> Result<ListPage, ConnectorError> {
        let list = List {
            path: "crm/Accounts",
            select: CONTACT_FIELDS,
            filter: Some(and_modified(CONTACT_FILTER, modified_after)),
            order: Some("Modified"),
            ..List::default()
        };
        let (rows, next) = self.page_of(http, &list, cursor).await?;
        Ok(ListPage {
            items: rows.iter().filter_map(contact).collect(),
            done: next.is_none(),
            next_cursor: next,
        })
    }

    async fn entries(
        &self,
        http: Option<&OutboundHttp>,
        book: Book,
        cursor: Option<&str>,
        modified_after: Option<&str>,
    ) -> Result<ListPage, ConnectorError> {
        let select = book.select();
        let list = List {
            path: book.entries(),
            select: &select,
            filter: modified_after.and_then(modified_filter),
            order: Some("Modified"),
            expand: Some(book.lines()),
            top: None,
        };
        let (rows, next) = self.page_of(http, &list, cursor).await?;
        Ok(ListPage {
            items: self.documents(http, book, &rows).await?,
            done: next.is_none(),
            next_cursor: next,
        })
    }

    /// Entries with their payment terms, as documents.
    async fn documents(
        &self,
        http: Option<&OutboundHttp>,
        book: Book,
        entries: &[Value],
    ) -> Result<Vec<Value>, ConnectorError> {
        let ids: Vec<String> = entries.iter().map(|e| id_text(&e["EntryID"])).collect();
        let mut terms: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for some in ids.chunks(IDS_PER_CALL) {
            let Some(filter) = any_of("TransactionEntryID", some) else {
                continue;
            };
            let found = self
                .all(
                    http,
                    &List {
                        path: book.terms(),
                        select: TERM_FIELDS,
                        filter: Some(filter),
                        ..List::default()
                    },
                )
                .await?;
            for term in found {
                terms
                    .entry(id_text(&term["TransactionEntryID"]))
                    .or_default()
                    .push(term);
            }
        }
        Ok(entries
            .iter()
            .zip(&ids)
            .filter_map(|(entry, id)| {
                document(book, entry, terms.get(id).map_or(&[], Vec::as_slice))
            })
            .collect())
    }

    /// The documents whose payment terms changed. A first run only takes the
    /// newest term, to know where to go on from: the documents' own sync,
    /// which runs after this one, reads everything there is.
    async fn changed_terms(
        &self,
        http: Option<&OutboundHttp>,
        book: Book,
        cursor: Option<&str>,
        modified_after: Option<&str>,
    ) -> Result<ListPage, ConnectorError> {
        let first = cursor.is_none() && modified_after.is_none();
        let list = List {
            path: book.terms(),
            select: TERM_FIELDS,
            filter: Some(and_modified(book.terms_filter(), modified_after)),
            order: Some(if first { "Modified desc" } else { "Modified" }),
            top: first.then_some(1),
            ..List::default()
        };
        let mut cursor = cursor.map(str::to_owned);
        loop {
            let (rows, next) = self.page_of(http, &list, cursor.as_deref()).await?;
            let next = next.filter(|_| !first);
            let latest = rows.iter().filter_map(|r| iso(&r["Modified"])).max();
            let mut ids: Vec<String> = Vec::new();
            for row in &rows {
                let id = id_text(&row["TransactionEntryID"]);
                if !id.is_empty() && !ids.contains(&id) {
                    ids.push(id);
                }
            }
            let select = book.select();
            let mut entries = Vec::new();
            for some in ids.chunks(IDS_PER_CALL) {
                let list = List {
                    path: book.entries(),
                    select: &select,
                    filter: any_of("EntryID", some),
                    expand: Some(book.lines()),
                    ..List::default()
                };
                entries.extend(self.all(http, &list).await?);
            }
            let mut items = self.documents(http, book, &entries).await?;
            // The watermark is that of the terms, not of the entries.
            for item in &mut items {
                item["updated_at"] = json!(latest);
            }
            // An empty page would end the run with more to come.
            if items.is_empty() && next.is_some() {
                cursor = next;
                continue;
            }
            return Ok(ListPage {
                items,
                done: next.is_none(),
                next_cursor: next,
            });
        }
    }

    /// Whether a sync has anything newer than its watermark.
    ///
    /// # Errors
    ///
    /// As [`Self::list_sync`].
    pub async fn has_updates(
        &self,
        http: Option<&OutboundHttp>,
        sync_name: &str,
        since: Option<&str>,
    ) -> Result<bool, ConnectorError> {
        let (path, filter) = match sync_name {
            "exact-contacts" => ("crm/Accounts", Some(CONTACT_FILTER)),
            "exact-sales-invoices" => (Book::Sales.entries(), None),
            "exact-purchase-invoices" => (Book::Purchase.entries(), None),
            "exact-receivables" => (Book::Sales.terms(), Some(Book::Sales.terms_filter())),
            "exact-payments" => (Book::Purchase.terms(), Some(Book::Purchase.terms_filter())),
            _ => return Ok(false),
        };
        let url = self.url(&List {
            path,
            select: "Modified",
            filter: match filter {
                Some(filter) => Some(and_modified(filter, since)),
                None => since.and_then(modified_filter),
            },
            order: Some("Modified desc"),
            top: Some(1),
            ..List::default()
        })?;
        let (rows, _) = self.page(http, &url).await?;
        // Compared here too: Exact may keep a finer time than it shows, and
        // would then call the newest record newer than itself for ever.
        Ok(rows.iter().any(|row| match (iso(&row["Modified"]), since) {
            (Some(modified), Some(since)) => modified.as_str() > since,
            _ => true,
        }))
    }
}

fn day_is_used(response: &HttpResponse) -> bool {
    response
        .header("x-ratelimit-remaining")
        .and_then(|left| left.trim().parse::<i64>().ok())
        .is_some_and(|left| left <= 0)
}

fn refusal(response: &HttpResponse) -> ConnectorError {
    let status = response.status;
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    let said = body["error"]["message"]["value"]
        .as_str()
        .map(str::trim)
        .filter(|said| !said.is_empty());
    let message = match (status, said) {
        (401, _) => "Exact Online no longer accepts this connection. Connect again.".to_owned(),
        (403, _) => {
            "Exact Online does not let the connected user read this administration's contacts, invoices or payments"
                .to_owned()
        }
        (_, Some(said)) => format!("Exact Online: {said}"),
        (_, None) => format!("Exact Online request failed ({status})"),
    };
    // Exact names the moment the minute starts again, not how long to wait.
    let wait = response
        .header("x-ratelimit-minutely-reset")
        .filter(|_| status == 429)
        .and_then(|v| v.trim().parse::<i64>().ok())
        .map(|at| (at - now_ms()).clamp(1_000, MAX_WAIT_MS));
    #[allow(clippy::cast_precision_loss)]
    let wait = wait.map(|ms| ms as f64 / 1000.0);
    ConnectorError {
        message: slice500(&message),
        status,
        // The day's calls being used up does not pass by waiting a moment.
        kind: if day_is_used(response) {
            Kind::Permanent
        } else {
            classify(status)
        },
        body: Some(slice500(&String::from_utf8_lossy(&response.body))),
        retry_after: wait.or_else(|| parse_retry_after(response.header("retry-after"))),
    }
}

// ── OData ───────────────────────────────────────────────────────────────────

/// The rows of a `d`: `{ results: […] }`, a bare list, or one record.
fn rows(data: &Value) -> Vec<Value> {
    if let Some(list) = data["results"].as_array().or_else(|| data.as_array()) {
        return list.clone();
    }
    if data.is_object() && data.get("__deferred").is_none() {
        return vec![data.clone()];
    }
    Vec::new()
}

fn id_text(value: &Value) -> String {
    if value.is_null() {
        String::new()
    } else {
        as_text(value).trim().to_owned()
    }
}

fn is_guid(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

/// `field` is one of `ids`; `None` without any.
fn any_of(field: &str, ids: &[String]) -> Option<String> {
    let terms: Vec<String> = ids
        .iter()
        .filter(|id| is_guid(id))
        .map(|id| format!("{field} eq guid'{id}'"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" or "))
}

/// `Modified` after a watermark; `None` for one that is no date.
fn modified_filter(since: &str) -> Option<String> {
    crate::js::date_parse(since)?;
    let since = since.trim_end_matches('Z');
    since
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'.' | b'T'))
        .then(|| format!("Modified gt datetime'{since}'"))
}

fn and_modified(filter: &str, since: Option<&str>) -> String {
    match since.and_then(modified_filter) {
        Some(modified) => format!("{filter} and {modified}"),
        None => filter.to_owned(),
    }
}

/// `/Date(1700000000000)/` as an ISO date.
fn iso(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    let millis = text
        .strip_prefix("/Date(")
        .and_then(|rest| rest.strip_suffix(")/"))?;
    // The sign of the milliseconds stays; an offset behind them goes.
    let end = millis
        .char_indices()
        .skip(1)
        .find(|(_, c)| matches!(c, '+' | '-'))
        .map_or(millis.len(), |(at, _)| at);
    let millis: f64 = millis[..end].parse().ok()?;
    weldsuite_kit::validation::js_iso_from_millis(millis)
}

fn text(row: &Value, key: &str) -> Value {
    match row[key].as_str().map(str::trim) {
        Some(text) if !text.is_empty() => json!(text),
        _ => Value::Null,
    }
}

fn number(row: &Value, key: &str) -> f64 {
    row[key]
        .as_f64()
        .or_else(|| row[key].as_str().and_then(|t| t.trim().parse().ok()))
        .unwrap_or(0.0)
}

fn cents(amount: f64) -> f64 {
    (amount * 100.0).round()
}

fn money(amount: f64) -> String {
    let rounded = cents(amount) / 100.0;
    // No "-0.00".
    format!("{:.2}", if rounded == 0.0 { 0.0 } else { rounded })
}

// ── the mappers' shape ──────────────────────────────────────────────────────

/// An account, as the party mapper reads a contact.
fn contact(row: &Value) -> Option<Value> {
    let id = id_text(&row["ID"]);
    if id.is_empty() || row["Name"].as_str().is_none_or(|n| n.trim().is_empty()) {
        return None;
    }
    Some(json!({
        "id": id,
        "company_name": text(row, "Name"),
        "customer_id": text(row, "Code"),
        "email": text(row, "Email"),
        "phone": text(row, "Phone"),
        "tax_number": text(row, "VATNumber"),
        "chamber_of_commerce": text(row, "ChamberOfCommerce"),
        "address1": text(row, "AddressLine1"),
        "address2": text(row, "AddressLine2"),
        "zipcode": text(row, "Postcode"),
        "city": text(row, "City"),
        "state": text(row, "StateName"),
        "country": text(row, "Country"),
        "updated_at": iso(&row["Modified"]),
    }))
}

/// What of a document is still to be paid, and when the rest was.
struct Settlement {
    due: f64,
    paid_at: Option<String>,
}

/// A term's sign depends on the kind of booking, so only its size counts.
fn settlement(entry: &Value, total: f64, terms: &[Value]) -> Settlement {
    let paid_at = || {
        terms
            .iter()
            .filter_map(|t| iso(&t["EndDate"]))
            .max()
            .or_else(|| iso(&entry["EntryDate"]))
    };
    if cents(total) == 0.0 {
        return Settlement {
            due: 0.0,
            paid_at: paid_at(),
        };
    }
    if terms.is_empty() {
        // Paid in cash has no term to wait for.
        let cash = entry["PaymentConditionPaymentMethod"]
            .as_str()
            .map(str::trim)
            == Some("K");
        return Settlement {
            due: if cash { 0.0 } else { total },
            paid_at: cash.then(paid_at).flatten(),
        };
    }
    let open: f64 = terms
        .iter()
        .filter(|t| t["Status"].as_i64() != Some(TERM_MATCHED))
        .map(|t| number(t, "AmountFC").abs())
        .sum();
    let due = open.min(total.abs()).copysign(total);
    let paid = cents(due) == 0.0;
    Settlement {
        due: if paid { 0.0 } else { due },
        paid_at: paid.then(paid_at).flatten(),
    }
}

/// An entry with its payment terms, as the document mapper reads an invoice
/// or bill.
fn document(book: Book, entry: &Value, terms: &[Value]) -> Option<Value> {
    let id = id_text(&entry["EntryID"]);
    if id.is_empty() {
        return None;
    }
    let mut lines = rows(&entry[book.lines()]);
    lines.sort_by_key(|line| line["LineNumber"].as_i64().unwrap_or(i64::MAX));
    let total = number(entry, "AmountFC");
    // The lines are without VAT, the entry with what is paid of it. The rest
    // is the VAT on the document: nothing when it is reverse charged.
    let subtotal: f64 = if lines.is_empty() {
        total
    } else {
        lines.iter().map(|line| number(line, "AmountFC")).sum()
    };
    let tax = total - subtotal;
    let details: Vec<Value> = lines.iter().map(|line| detail(line, tax)).collect();
    let Settlement { due, paid_at } = settlement(entry, total, terms);
    let base = number(entry, "AmountDC");
    let entry_number = id_text(&entry["EntryNumber"]);
    let own_number = Some(id_text(&entry["InvoiceNumber"]))
        .filter(|n| !n.is_empty() && n != "0")
        .unwrap_or_else(|| entry_number.clone());
    let (contact_id, contact_name) = book.contact();
    let contact_id = id_text(&entry[contact_id]);
    let state = if entry["Status"].as_i64() == Some(5) {
        "rejected"
    } else if paid_at.is_some() {
        "paid"
    } else {
        "open"
    };
    let mut out = json!({
        "id": id,
        "state": state,
        "contact_id": contact_id,
        "currency": text(entry, "Currency"),
        "due_date": iso(&entry["DueDate"]),
        "paid_at": paid_at,
        "total_price_excl_tax": money(subtotal),
        "total_price_incl_tax": money(total),
        "total_price_incl_tax_base": money(base),
        "total_tax": money(tax),
        "total_paid": money(total - due),
        "total_unpaid": money(due),
        "notes": text(entry, "Description"),
        "details": details,
        "updated_at": iso(&entry["Modified"]),
    });
    let date = iso(&entry["EntryDate"]);
    match book {
        Book::Sales => {
            out["invoice_id"] = json!(own_number);
            out["invoice_date"] = json!(date);
            out["reference"] = text(entry, "YourRef");
        }
        Book::Purchase => {
            // The supplier's own number, else Exact's.
            out["reference"] = Some(text(entry, "YourRef"))
                .filter(|r| !r.is_null())
                .unwrap_or_else(|| json!(entry_number));
            out["date"] = json!(date);
        }
    }
    // Enough to make the contact when its own sync has not come to it yet.
    let name = text(entry, contact_name);
    if !contact_id.is_empty() && !name.is_null() {
        out["contact"] = json!({ "id": contact_id, "company_name": name });
    }
    Some(out)
}

fn detail(line: &Value, document_tax: f64) -> Value {
    let amount = number(line, "AmountFC");
    let quantity = Some(number(line, "Quantity"))
        .filter(|q| *q != 0.0)
        .unwrap_or(1.0);
    let taxed = cents(document_tax) != 0.0;
    let tax = if taxed {
        number(line, "VATAmountFC")
    } else {
        0.0
    };
    // Exact keeps percentages as a fraction: 0.21.
    let rate = match number(line, "VATPercentage") {
        _ if !taxed => 0.0,
        rate if rate.abs() <= 1.0 => rate * 100.0,
        rate => rate,
    };
    json!({
        "id": id_text(&line["ID"]),
        "description": text(line, "Description"),
        "amount": quantity,
        "price": money(amount / quantity),
        "tax_rate": money(rate),
        "tax_amount": money(tax),
        "total_price_excl_tax": money(amount),
        "total_price_incl_tax": money(amount + tax),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mappers::{Mapped, map_connector_record};

    fn entry(overrides: &Value) -> Value {
        let mut entry = json!({
            "EntryID": "11111111-1111-1111-1111-111111111111",
            "EntryNumber": 26_700_012,
            "InvoiceNumber": 2_026_012,
            "EntryDate": "/Date(1767225600000)/",
            "DueDate": "/Date(1769817600000)/",
            "Description": "Advice",
            "YourRef": "PO-7",
            "Currency": "EUR",
            "AmountDC": 121.0,
            "AmountFC": 121.0,
            "Status": 20,
            "Customer": "22222222-2222-2222-2222-222222222222",
            "CustomerName": "Bakker BV",
            "Modified": "/Date(1767261600123)/",
            "SalesEntryLines": { "results": [{
                "ID": "l1", "LineNumber": 1, "Description": "Hours", "Quantity": 4,
                "AmountFC": 100.0, "VATAmountFC": 21.0, "VATPercentage": 0.21,
            }] },
        });
        for (key, value) in overrides.as_object().expect("object") {
            entry[key] = value.clone();
        }
        entry
    }

    fn term(amount: f64, status: i64) -> Value {
        json!({ "AmountFC": amount, "Status": status, "EndDate": "/Date(1768435200000)/" })
    }

    fn invoice(entry: &Value, terms: &[Value]) -> (Map<String, Value>, Vec<Value>) {
        let record = document(Book::Sales, entry, terms).expect("a document");
        match map_connector_record("invoice", &record, "exact") {
            Some(Mapped::Document {
                values, line_items, ..
            }) => (
                values,
                line_items
                    .iter()
                    .map(|l| json!([l.quantity, l.unit_price, l.tax_rate, l.tax_amount]))
                    .collect(),
            ),
            other => panic!("no invoice: {other:?}"),
        }
    }

    #[test]
    fn dates_come_and_go_unchanged() {
        assert_eq!(
            iso(&json!("/Date(1767261600123)/")).as_deref(),
            Some("2026-01-01T10:00:00.123Z")
        );
        assert_eq!(
            iso(&json!("/Date(1767261600123+0100)/")).as_deref(),
            Some("2026-01-01T10:00:00.123Z")
        );
        assert_eq!(
            iso(&json!("/Date(-86400000)/")).as_deref(),
            Some("1969-12-31T00:00:00.000Z")
        );
        assert_eq!(iso(&Value::Null), None);
        assert_eq!(
            modified_filter("2026-01-01T10:00:00.123Z").as_deref(),
            Some("Modified gt datetime'2026-01-01T10:00:00.123'")
        );
        assert_eq!(modified_filter("x' or 1 eq 1"), None);
    }

    #[test]
    fn an_open_sales_entry_is_a_sent_invoice() {
        let (values, lines) = invoice(&entry(&json!({})), &[term(121.0, 20)]);
        for (key, value) in [
            ("invoiceNumber", "2026012"),
            ("status", "sent"),
            ("subtotal", "100.00"),
            ("taxTotal", "21.00"),
            ("total", "121.00"),
            ("amountPaid", "0.00"),
            ("balanceDue", "121.00"),
            ("reference", "PO-7"),
            ("contactName", "Bakker BV"),
            ("issueDate", "2026-01-01T00:00:00.000Z"),
        ] {
            assert_eq!(values[key], value, "{key}");
        }
        assert_eq!(lines, [json!(["4", "25.00", "21.00", "21.00"])]);
    }

    #[test]
    fn payment_terms_decide_what_is_paid() {
        // Exact splits a term when part of it is paid.
        let (part, _) = invoice(&entry(&json!({})), &[term(-21.0, 50), term(-100.0, 20)]);
        assert_eq!(part["status"], "partial");
        assert_eq!(part["amountPaid"], "21.00");
        assert_eq!(part["balanceDue"], "100.00");
        let (paid, _) = invoice(&entry(&json!({})), &[term(121.0, 50)]);
        assert_eq!(paid["status"], "paid");
        assert_eq!(paid["paidAt"], "2026-01-15T00:00:00.000Z");
        assert_eq!(paid["balanceDue"], "0");
        // No term: open, unless it was paid in cash.
        let (open, _) = invoice(&entry(&json!({})), &[]);
        assert_eq!(open["status"], "sent");
        let cash = entry(&json!({ "PaymentConditionPaymentMethod": "K" }));
        assert_eq!(invoice(&cash, &[]).0["status"], "paid");
    }

    #[test]
    fn credit_notes_stay_negative() {
        let credit = entry(&json!({
            "AmountDC": -121.0, "AmountFC": -121.0,
            "SalesEntryLines": { "results": [{
                "ID": "l1", "LineNumber": 1, "Description": "Back", "Quantity": -4,
                "AmountFC": -100.0, "VATAmountFC": -21.0, "VATPercentage": 0.21,
            }] },
        }));
        let (values, lines) = invoice(&credit, &[term(121.0, 20)]);
        assert_eq!(values["total"], "-121.00");
        assert_eq!(values["balanceDue"], "-121.00");
        assert_eq!(values["status"], "sent");
        assert_eq!(lines, [json!(["-4", "25.00", "21.00", "-21.00"])]);
    }

    #[test]
    fn reverse_charged_vat_is_not_on_the_document() {
        let reverse = entry(&json!({ "AmountDC": 100.0, "AmountFC": 100.0 }));
        let (values, lines) = invoice(&reverse, &[term(100.0, 20)]);
        assert_eq!(values["taxTotal"], "0.00");
        assert_eq!(values["total"], "100.00");
        assert_eq!(lines, [json!(["4", "25.00", "0.00", "0.00"])]);
    }

    #[test]
    fn foreign_money_carries_its_rate() {
        let dollars = entry(&json!({ "Currency": "USD", "AmountDC": 110.0 }));
        let (values, _) = invoice(&dollars, &[term(121.0, 20)]);
        assert_eq!(values["currency"], "USD");
        assert_eq!(values["exchangeRate"], "1.100000");
    }

    #[test]
    fn a_purchase_entry_is_a_bill() {
        let mut purchase = entry(&json!({
            "Supplier": "33333333-3333-3333-3333-333333333333",
            "SupplierName": "Drukker",
            "YourRef": "F-99",
        }));
        purchase["PurchaseEntryLines"] = purchase["SalesEntryLines"].clone();
        let bill = |entry: &Value| {
            let record = document(Book::Purchase, entry, &[term(121.0, 20)]).expect("a document");
            match map_connector_record("bill", &record, "exact") {
                Some(Mapped::Document { values, .. }) => values,
                other => panic!("no bill: {other:?}"),
            }
        };
        let values = bill(&purchase);
        assert_eq!(values["billNumber"], "F-99");
        assert_eq!(values["status"], "approved");
        assert_eq!(values["contactName"], "Drukker");
        purchase["YourRef"] = Value::Null;
        purchase["Status"] = json!(5);
        let values = bill(&purchase);
        assert_eq!(values["billNumber"], "26700012");
        assert_eq!(values["status"], "cancelled");
    }

    #[test]
    fn contacts_lose_the_padding_of_their_code() {
        let record = contact(&json!({
            "ID": "c1", "Code": "                 7", "Name": "Bakker BV",
            "VATNumber": "NL001234567B01", "Postcode": "1111 AA", "City": "Utrecht",
            "Modified": "/Date(1767261600123)/",
        }))
        .expect("a contact");
        match map_connector_record("party", &record, "exact") {
            Some(Mapped::Party {
                kind,
                identity,
                values,
                ..
            }) => {
                assert_eq!(kind, "company");
                assert_eq!(identity["name"], "Bakker BV");
                assert_eq!(identity["vatNumber"], "NL001234567B01");
                assert_eq!(values["partyCode"], "7");
                assert_eq!(values["billingAddress"]["postalCode"], "1111 AA");
            }
            other => panic!("no party: {other:?}"),
        }
        assert!(contact(&json!({ "ID": "c1", "Name": " " })).is_none());
    }

    #[test]
    fn links_stay_in_the_administration() {
        let client = Exact::with_tokens(Tokens::read(&Map::new()), "42");
        assert!(client.is_ours("https://start.exactonline.nl/api/v1/42/crm/Accounts?x"));
        assert!(!client.is_ours("https://start.exactonline.nl/api/v1/421/crm/Accounts?x"));
        assert!(!client.is_ours("https://start.exactonline.nl.evil.test/api/v1/42/x"));
    }
}
