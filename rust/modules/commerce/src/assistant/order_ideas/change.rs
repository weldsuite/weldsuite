//! The order on screen changed by someone's words. The model says which lines;
//! prices are ours, and a price only changes to a number the person wrote.

use axum::body::Bytes;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use weldsuite_ai::{ChatRequest, Task};
use weldsuite_commerce_domain::money::{self, Cents, div_round};
use weldsuite_kit::Data;

use super::super::catalog::{self, Sellable};
use super::super::rules::as_number;
use super::super::{Services, body, currency, language, text, unusable};
use super::{ReadLine, matched, unit_prices};
use crate::wire::invalid;
use crate::{Caller, Refusal};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    product_id: String,
    variant_id: Option<String>,
    name: String,
    quantity: i64,
    /// `None`: the catalogue's.
    unit_price: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct Input {
    text: String,
    lines: Vec<Line>,
    locale: Option<String>,
}

const SYSTEM: &str = "A person changes the order on their screen in their own words. Say what changes: per \
line (by its `line` number) a new `quantity`, a `discountPercent`, a new `unitPrice` or `remove`; use null and \
false for what stays. In `add`, products they want added, as they name them. Only use numbers they wrote. \
`understood` is false when you cannot tell. `reply` is one short sentence in the first person in their \
language saying what you changed, without exclamation marks.";

fn schema() -> Value {
    let number = json!({ "type": ["number", "null"] });
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["understood", "changes", "add", "reply"],
        "properties": {
            "understood": { "type": "boolean" },
            "changes": { "type": "array", "items": {
                "type": "object",
                "additionalProperties": false,
                "required": ["line", "quantity", "discountPercent", "unitPrice", "remove"],
                "properties": {
                    "line": { "type": "integer" },
                    "quantity": number,
                    "discountPercent": number,
                    "unitPrice": number,
                    "remove": { "type": "boolean" },
                },
            }},
            "add": { "type": "array", "items": {
                "type": "object",
                "additionalProperties": false,
                "required": ["what", "quantity"],
                "properties": { "what": { "type": "string" }, "quantity": { "type": "integer" } },
            }},
            "reply": { "type": "string" },
        },
    })
}

/// A line's quantity and price after one change; `None`: removed. The price
/// only moves by a number the person wrote.
fn changed(
    said: &[i64],
    quantity: i64,
    price: Option<Cents>,
    change: &Value,
) -> Option<(i64, Option<Cents>)> {
    if change["remove"].as_bool() == Some(true) {
        return None;
    }
    let written = |value: f64| {
        money::parse(&format!("{value:.2}"))
            .filter(|cents| i64::try_from(*cents).is_ok_and(|c| said.contains(&c)))
    };
    #[allow(clippy::cast_possible_truncation, reason = "clamped to a sane count")]
    let quantity = change["quantity"]
        .as_f64()
        .map_or(quantity, |q| (q.round() as i64).clamp(1, 100_000));
    let mut price = price;
    if let Some(new) = change["unitPrice"].as_f64().and_then(written) {
        price = Some(new);
    } else if let Some(percent) = change["discountPercent"]
        .as_f64()
        .filter(|p| *p > 0.0 && *p <= 100.0)
        .and_then(written)
    {
        price = price.map(|price| div_round(price * (10_000 - percent), 10_000));
    }
    Some((quantity, price))
}

pub(super) async fn change(
    caller: Caller,
    services: Services,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to change the order";
    let result = async {
        let input: Input = body(&headers, &bytes)?;
        apply(&caller, &services, &input).await
    }
    .await;
    match result {
        Ok(data) => Data(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

#[allow(
    clippy::too_many_lines,
    reason = "one pass from input to answer, in order"
)]
async fn apply(caller: &Caller, services: &Services, input: &Input) -> Result<Value, Refusal> {
    let words = input.text.trim();
    if words.is_empty() || words.chars().count() > 500 || input.lines.len() > 200 {
        return Err(invalid("text", "Write what to change"));
    }
    let lines: Vec<Value> = input
        .lines
        .iter()
        .enumerate()
        .map(|(n, line)| {
            json!({ "line": n, "name": line.name, "quantity": line.quantity, "unitPrice": line.unit_price })
        })
        .collect();
    let prompt = json!({
        "theirWords": words,
        "order": lines,
        "replyLanguage": language(input.locale.as_deref()),
    });
    let found = services
        .json(
            caller,
            Task::Classify,
            "weldcommerce_order_change",
            ChatRequest::system_user(SYSTEM, prompt.to_string())
                .schema("response", schema())
                .max_tokens(3000),
        )
        .await?;
    if !found.is_object() {
        return Err(unusable());
    }
    let said = text::numbers(words);
    let mut understood = found["understood"].as_bool().unwrap_or(false);

    let ids: Vec<String> = input.lines.iter().map(|l| l.product_id.clone()).collect();
    let known = catalog::by_ids(&caller.db, &ids).await?;
    let unpriced: Vec<&Sellable> = input
        .lines
        .iter()
        .filter(|line| line.unit_price.is_none())
        .filter_map(|line| known.get(&(line.product_id.clone(), line.variant_id.clone())))
        .collect();
    let catalogue = unit_prices(&caller.db, &unpriced, &currency(&caller.db).await?).await?;
    // With the line it was; `None` for one that was added.
    let mut out: Vec<(Option<usize>, Sellable, i64, Option<Cents>)> = Vec::new();
    for (n, line) in input.lines.iter().enumerate() {
        let Some(item) = known.get(&(line.product_id.clone(), line.variant_id.clone())) else {
            return Err(invalid("lines", "A product on the order does not exist"));
        };
        let price = match line.unit_price {
            Some(price) => Some(
                money::parse(&format!("{price:.2}"))
                    .ok_or_else(|| invalid("lines", "A price on the order is not valid"))?,
            ),
            None => catalogue.get(&item.key()).copied(),
        };
        let change = found["changes"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|c| c["line"].as_u64() == Some(n as u64))
            .filter(|_| understood);
        let after = match change {
            Some(change) => changed(&said, line.quantity, price, change),
            None => Some((line.quantity, price)),
        };
        if let Some((quantity, price)) = after {
            out.push((Some(n), item.clone(), quantity, price));
        }
    }

    let adds: Vec<ReadLine> = found["add"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|_| understood)
        .filter_map(|add| {
            Some(ReadLine {
                quote: String::new(),
                what: text::said(&add["what"], 200)?,
                sku: None,
                quantity: add["quantity"].as_i64().unwrap_or(1).clamp(1, 100_000),
            })
        })
        .take(20)
        .collect();
    if !adds.is_empty() {
        let names: Vec<&str> = adds.iter().map(|a| a.what.as_str()).collect();
        let all = catalog::matching(&caller.db, &[], &names).await?;
        let none = std::collections::HashSet::new();
        let found: Vec<(&ReadLine, &Sellable)> = adds
            .iter()
            .filter_map(|add| Some((add, matched(add, &all, &none).item?)))
            .collect();
        understood = found.len() == adds.len();
        let items: Vec<&Sellable> = found.iter().map(|(_, item)| *item).collect();
        let prices = unit_prices(&caller.db, &items, &currency(&caller.db).await?).await?;
        for (add, item) in found {
            match prices.get(&item.key()) {
                Some(price) => out.push((None, item.clone(), add.quantity, Some(*price))),
                None => understood = false,
            }
        }
    }

    let mut known: Vec<i64> = said;
    for (_, _, quantity, price) in &out {
        known.push(quantity * 100);
        known.extend(price.and_then(|price| i64::try_from(price).ok()));
    }
    let reply = text::said(&found["reply"], 300)
        .filter(|reply| text::only_known_numbers(reply, &known))
        .unwrap_or_default();
    let lines: Vec<Value> = out
        .iter()
        .map(|(line, item, quantity, price)| {
            json!({
                "line": line,
                "item": item.json(),
                "quantity": quantity,
                "unitPrice": price.map(as_number),
            })
        })
        .collect();
    Ok(json!({ "understood": understood, "lines": lines, "reply": reply }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_price_only_moves_by_a_number_the_person_wrote() {
        let said = text::numbers("10% off the bowls, 6 of them");
        let change =
            json!({ "quantity": 6, "discountPercent": 10, "unitPrice": null, "remove": false });
        assert_eq!(changed(&said, 4, Some(1000), &change), Some((6, Some(900))));
        let invented =
            json!({ "quantity": null, "discountPercent": null, "unitPrice": 3.5, "remove": false });
        assert_eq!(
            changed(&said, 4, Some(1000), &invented),
            Some((4, Some(1000)))
        );
        assert_eq!(
            changed(&said, 4, Some(1000), &json!({ "remove": true })),
            None
        );
        // Without a price there is nothing to take a percentage off.
        assert_eq!(changed(&said, 4, None, &change), Some((6, None)));
    }
}
