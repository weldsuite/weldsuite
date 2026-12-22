//! A fake bol behind the outbound HTTP port, for tests (this crate's and,
//! with the `testing` feature, the commerce module's): the token endpoint,
//! orders, shipments with their process status, and offers, answering the way
//! bol's published specification says.

#![allow(clippy::missing_panics_doc, clippy::unwrap_used)]

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::{Value, json};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

/// A call to the API: method, path with query, and body.
pub type Call = (String, String, Option<Value>);

#[derive(Default)]
pub struct FakeBol {
    /// Refuse the client ID and secret.
    pub reject_client: bool,
    /// Refuse the next shipments with this reason, in the process status.
    pub refuse_shipments: Mutex<Option<String>>,
    /// Leave shipments being checked until this is cleared.
    pub slow_shipments: Mutex<bool>,
    /// Refuse writes of offers with this reason.
    pub refuse_offers: Mutex<Option<String>>,
    /// Take the next shipment but lose the answer (a 502).
    pub lose_answer: Mutex<bool>,
    pub orders: Mutex<BTreeMap<String, Value>>,
    pub offers: Mutex<BTreeMap<String, Value>>,
    processes: Mutex<Vec<Value>>,
    calls: Mutex<Vec<Call>>,
    issued: AtomicUsize,
    revoked: AtomicUsize,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn answer(status: u16, body: &Value) -> HttpResponse {
    HttpResponse::new(status, body.to_string().into_bytes())
}

fn problem(status: u16, reason: &str) -> HttpResponse {
    answer(
        status,
        &json!({
            "status": status,
            "title": "Error validating request",
            "detail": "Bad request",
            "violations": [{ "name": "request", "reason": reason }],
        }),
    )
}

/// An order of one line, shipped by the seller, as
/// `GET /retailer/orders/{id}` gives it.
pub fn order(id: &str, ean: &str, quantity: i64, price: f64) -> Value {
    let person = json!({
        "salutation": "MALE",
        "firstName": "Jan",
        "surname": "de Tester",
        "streetName": "Dorpsstraat",
        "houseNumber": "12",
        "houseNumberExtension": "a",
        "zipCode": "1111ZZ",
        "city": "Utrecht",
        "countryCode": "NL",
        "email": "abc123@verkopen.test",
        "language": "nl",
    });
    #[allow(clippy::cast_precision_loss)]
    let total = (price * quantity as f64 * 100.0).round() / 100.0;
    json!({
        "orderId": id,
        "pickupPoint": false,
        "orderPlacedDateTime": "2026-12-20T10:30:00+01:00",
        "shipmentDetails": person,
        "billingDetails": person,
        "orderItems": [{
            "orderItemId": format!("{id}-1"),
            "cancellationRequest": false,
            "fulfilment": {
                "method": "FBR",
                "distributionParty": "RETAILER",
                "latestDeliveryDate": "2026-12-23",
            },
            "offer": { "offerId": format!("offer-{ean}"), "reference": "REF-1" },
            "product": { "ean": ean, "title": "Test product" },
            "quantity": quantity,
            "quantityShipped": 0,
            "quantityCancelled": 0,
            "unitPrice": price,
            "totalPrice": total,
            "commission": 1.5,
            "latestChangedDateTime": "2026-12-20T10:30:00+01:00",
        }],
    })
}

/// The order as `GET /retailer/orders` lists it.
pub fn listed(order: &Value) -> Value {
    let items: Vec<Value> = order["orderItems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| {
            json!({
                "orderItemId": item["orderItemId"],
                "ean": item["product"]["ean"],
                "fulfilmentMethod": item["fulfilment"]["method"],
                "fulfilmentStatus": if is_open(item) { "OPEN" } else { "HANDLED" },
                "quantity": item["quantity"],
                "quantityShipped": item["quantityShipped"],
                "quantityCancelled": item["quantityCancelled"],
                "cancellationRequest": item["cancellationRequest"],
                "latestChangedDateTime": item["latestChangedDateTime"],
            })
        })
        .collect();
    json!({
        "orderId": order["orderId"],
        "orderPlacedDateTime": order["orderPlacedDateTime"],
        "orderItems": items,
    })
}

fn is_open(item: &Value) -> bool {
    let n = |key: &str| item[key].as_i64().unwrap_or(0);
    n("quantity") > n("quantityShipped") + n("quantityCancelled")
}

fn merge(into: &mut Value, change: &Value) {
    match (into, change) {
        (Value::Object(into), Value::Object(change)) => {
            for (key, value) in change {
                merge(into.entry(key.clone()).or_insert(Value::Null), value);
            }
        }
        (into, change) => *into = change.clone(),
    }
}

impl FakeBol {
    pub fn http(self: &Arc<Self>) -> OutboundHttp {
        OutboundHttp(Arc::new(FakeHttp(Arc::clone(self))))
    }

    pub fn add_order(&self, order: Value) {
        let id = order["orderId"].as_str().unwrap().to_owned();
        lock(&self.orders).insert(id, order);
    }

    /// Change the first item of an order.
    pub fn change_item(&self, id: &str, change: &Value) {
        let mut orders = lock(&self.orders);
        merge(&mut orders.get_mut(id).unwrap()["orderItems"][0], change);
    }

    /// How many tokens were asked for.
    pub fn tokens(&self) -> usize {
        self.issued.load(Ordering::SeqCst)
    }

    /// Stop accepting the tokens given so far.
    pub fn revoke(&self) {
        self.revoked.store(self.tokens(), Ordering::SeqCst);
    }

    /// The API calls so far, without those for a token.
    pub fn calls(&self) -> Vec<Call> {
        lock(&self.calls).clone()
    }

    /// The calls since the last time this was asked, of one method.
    pub fn take(&self, method: &str) -> Vec<Call> {
        std::mem::take(&mut *lock(&self.calls))
            .into_iter()
            .filter(|call| call.0 == method)
            .collect()
    }

    fn token(&self) -> HttpResponse {
        let number = self.issued.fetch_add(1, Ordering::SeqCst) + 1;
        if self.reject_client {
            return answer(401, &json!({ "error": "invalid_client" }));
        }
        answer(
            200,
            &json!({
                "access_token": format!("token-{number}"),
                "token_type": "Bearer",
                "expires_in": 299,
            }),
        )
    }

    fn accepts(&self, request: &HttpRequest) -> bool {
        request
            .headers
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case("authorization"))
            .and_then(|(_, value)| value.strip_prefix("Bearer token-"))
            .and_then(|number| number.parse::<usize>().ok())
            .is_some_and(|number| number > self.revoked.load(Ordering::SeqCst))
    }

    fn list_orders(&self, query: &str) -> HttpResponse {
        let orders = lock(&self.orders);
        if !query.contains("page=1") || orders.is_empty() {
            // bol leaves the key out of an empty page.
            return answer(200, &json!({}));
        }
        let open = query.contains("status=OPEN");
        let rows: Vec<Value> = orders
            .values()
            .map(listed)
            .filter_map(|mut order| {
                if open {
                    order["orderItems"]
                        .as_array_mut()
                        .unwrap()
                        .retain(|item| item["fulfilmentStatus"] == "OPEN");
                }
                (!order["orderItems"].as_array().unwrap().is_empty()).then_some(order)
            })
            .collect();
        answer(200, &json!({ "orders": rows }))
    }

    fn ship(&self, body: &Value) -> HttpResponse {
        let refused = lock(&self.refuse_shipments).clone();
        if refused.is_none() {
            let mut orders = lock(&self.orders);
            for sent in body["orderItems"].as_array().unwrap() {
                for item in orders
                    .values_mut()
                    .flat_map(|order| order["orderItems"].as_array_mut().unwrap())
                    .filter(|item| item["orderItemId"] == sent["orderItemId"])
                {
                    let shipped = item["quantityShipped"].as_i64().unwrap()
                        + sent["quantity"].as_i64().unwrap();
                    item["quantityShipped"] = json!(shipped);
                }
            }
        }
        let mut processes = lock(&self.processes);
        let mut process = json!({
            "processStatusId": format!("process-{}", processes.len() + 1),
            "eventType": "CONFIRM_SHIPMENT",
            "status": if refused.is_some() { "FAILURE" } else { "SUCCESS" },
        });
        if let Some(reason) = refused {
            process["errorMessage"] = json!(reason);
        }
        processes.push(process.clone());
        if std::mem::take(&mut *lock(&self.lose_answer)) {
            return HttpResponse::new(502, b"Bad gateway".to_vec());
        }
        process["status"] = json!("PENDING");
        answer(202, &process)
    }

    fn process(&self, id: &str) -> HttpResponse {
        let processes = lock(&self.processes);
        let Some(process) = processes.iter().find(|p| p["processStatusId"] == id) else {
            return problem(404, "Process status not found");
        };
        let mut process = process.clone();
        if *lock(&self.slow_shipments) {
            process["status"] = json!("PENDING");
        }
        answer(200, &process)
    }

    fn offers(&self, method: &str, path: &str, query: &str, body: Option<&Value>) -> HttpResponse {
        let id = path.trim_start_matches('/');
        if method != "GET"
            && let Some(reason) = lock(&self.refuse_offers).as_deref()
        {
            return problem(400, reason);
        }
        let mut offers = lock(&self.offers);
        match (method, id) {
            ("GET", "") => {
                let ean = query.trim_start_matches("eans=");
                let rows: Vec<&Value> = offers.values().filter(|o| o["ean"] == ean).collect();
                answer(200, &json!({ "offers": rows, "page": { "pageSize": 100 } }))
            }
            ("POST", "") => {
                let mut offer = body.unwrap().clone();
                let ean = offer["ean"].as_str().unwrap().to_owned();
                let id = format!("offer-{ean}");
                if offers.contains_key(&id) {
                    return problem(409, "Offer already exists");
                }
                offer["offerId"] = json!(id);
                offer["countryAvailabilities"] = json!([
                    { "countryCode": "NL", "forSale": true },
                    { "countryCode": "BE", "forSale": false },
                ]);
                offers.insert(id.clone(), offer);
                answer(201, &json!({ "offerId": id }))
            }
            ("GET", id) if id.ends_with("/not-for-sale-reasons") => answer(
                200,
                &json!({
                    "offerId": id.trim_end_matches("/not-for-sale-reasons"),
                    "countries": [{
                        "countryCode": "BE",
                        "reasons": [{
                            "category": "CONTENT",
                            "code": "4003",
                            "description": "The title is missing.",
                        }],
                    }],
                }),
            ),
            (_, id) if !offers.contains_key(id) => problem(404, "Offer not found"),
            ("GET", id) => answer(200, &offers[id]),
            ("PATCH", id) => {
                merge(offers.get_mut(id).unwrap(), body.unwrap());
                HttpResponse::new(204, Vec::new())
            }
            ("DELETE", id) => {
                offers.remove(id);
                HttpResponse::new(204, Vec::new())
            }
            _ => problem(405, "Method not allowed"),
        }
    }

    fn respond(&self, request: &HttpRequest) -> HttpResponse {
        if request.url == "https://login.bol.com/token" {
            return self.token();
        }
        let target = request.url.strip_prefix("https://api.bol.com").unwrap();
        let body: Option<Value> = request
            .body
            .as_deref()
            .map(|body| serde_json::from_slice(body).unwrap());
        lock(&self.calls).push((request.method.clone(), target.to_owned(), body.clone()));
        if !self.accepts(request) {
            return problem(401, "Token expired");
        }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        if let Some(rest) = path.strip_prefix("/retailer/offers") {
            return self.offers(&request.method, rest, query, body.as_ref());
        }
        if path == "/retailer/orders" {
            return self.list_orders(query);
        }
        if let Some(id) = path.strip_prefix("/retailer/orders/") {
            return lock(&self.orders).get(id).map_or_else(
                || problem(404, "Order not found"),
                |order| answer(200, order),
            );
        }
        if let Some(id) = path.strip_prefix("/shared/process-status/") {
            return self.process(id);
        }
        if path == "/retailer/shipments" {
            return self.ship(&body.unwrap());
        }
        problem(404, "No such path")
    }
}

struct FakeHttp(Arc<FakeBol>);

impl DynOutboundHttp for FakeHttp {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let response = self.0.respond(&request);
        Box::pin(std::future::ready(Ok(response)))
    }
}
