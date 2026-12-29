//! What the books' assistant may do by itself and who it asks (Rust only,
//! edition feature `books-assistant`).
//!
//! The settings live in the entity's `jurisdiction_settings.assistant` (no
//! migration), next to the keys other features keep there:
//!
//! ```json
//! { "tasks": { "matchDocuments": "auto", "applyRules": "auto",
//!              "transfers": "auto", "taxPayments": "auto" },
//!   "people": { "sales": ["user_1"], "purchases": [], "bank": [] },
//!   "fallbackDays": 2,
//!   "twoPeopleFrom": 1000,
//!   "keepAtLeast": 5000 }
//! ```
//!
//! - **Tasks**: `auto` is booked when a bank line arrives, `ask` is only
//!   suggested and waits for a person. Without settings every task is `auto`,
//!   which is what automatic matching has always done. Paying bills and filing
//!   a VAT return are not in the list: those always wait for a person.
//! - **People**: who gets the questions about money in (`sales`), money out
//!   (`purchases`) and the rest (`bank`). An area nobody is named for is for
//!   everyone who may process the bank.
//! - **Fallback**: a question open for longer than `fallbackDays` is for the
//!   people who manage the books too.
//! - **Two people**: a payment batch that gives one supplier `twoPeopleFrom`
//!   or more (in the base currency) needs a second person's yes. `null` never
//!   does.
//! - **Keep**: the bank balance the company likes to keep; the forecast warns
//!   below it. `null` is nothing in particular.

use serde_json::{Map, Value, json};

/// The key in `jurisdiction_settings`.
pub const KEY: &str = "assistant";

/// The most people one area names.
const MAX_PEOPLE: usize = 20;
/// The longest a question waits for the people it was meant for.
const MAX_FALLBACK_DAYS: i64 = 30;
const DEFAULT_FALLBACK_DAYS: i64 = 2;

/// Something the assistant books when a bank line arrives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Task {
    /// Tie a line to the invoice, bill or payment it clearly settles.
    MatchDocuments,
    /// Book a line the way a rule (what it was taught) says.
    ApplyRules,
    /// Book a transfer between two own accounts.
    Transfers,
    /// NL: book a payment to the tax authority that names a VAT return.
    TaxPayments,
}

impl Task {
    pub const ALL: [Self; 4] = [
        Self::MatchDocuments,
        Self::ApplyRules,
        Self::Transfers,
        Self::TaxPayments,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::MatchDocuments => "matchDocuments",
            Self::ApplyRules => "applyRules",
            Self::Transfers => "transfers",
            Self::TaxPayments => "taxPayments",
        }
    }
}

/// What a question is about, for who it is asked to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Area {
    Sales,
    Purchases,
    Bank,
}

impl Area {
    pub const ALL: [Self; 3] = [Self::Sales, Self::Purchases, Self::Bank];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sales => "sales",
            Self::Purchases => "purchases",
            Self::Bank => "bank",
        }
    }

    /// The area of a bank line: money in is sales, money out purchases.
    pub fn of_amount(amount: f64) -> Self {
        if amount > 0.0 {
            Self::Sales
        } else if amount < 0.0 {
            Self::Purchases
        } else {
            Self::Bank
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AssistantSettings {
    /// The tasks that wait for a person (every other one is done alone).
    asks_first: Vec<Task>,
    sales: Vec<String>,
    purchases: Vec<String>,
    bank: Vec<String>,
    pub fallback_days: i64,
    /// A payment batch from this amount needs a second person.
    pub two_people_from: Option<f64>,
    /// The bank balance the company likes to keep.
    pub keep_at_least: Option<f64>,
}

impl Default for AssistantSettings {
    fn default() -> Self {
        Self {
            asks_first: Vec::new(),
            sales: Vec::new(),
            purchases: Vec::new(),
            bank: Vec::new(),
            fallback_days: DEFAULT_FALLBACK_DAYS,
            two_people_from: None,
            keep_at_least: None,
        }
    }
}

fn ids(value: &Value) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for id in value.as_array()? {
        let id = id.as_str()?.trim();
        if !id.is_empty() && !out.iter().any(|known| known == id) {
            out.push(id.to_owned());
        }
    }
    Some(out)
}

/// `null` is `Some(None)`; what is no amount is `None`.
#[allow(clippy::option_option)] // unusable, none, an amount
fn amount_or_null(value: &Value) -> Option<Option<f64>> {
    if value.is_null() {
        return Some(None);
    }
    value
        .as_f64()
        .filter(|amount| amount.is_finite() && *amount >= 0.0)
        .map(Some)
}

impl AssistantSettings {
    /// Read them from an entity's `jurisdictionSettings`; anything missing or
    /// unusable is the default.
    pub fn of(jurisdiction_settings: Option<&Value>) -> Self {
        let mut settings = Self::default();
        let Some(stored) = jurisdiction_settings
            .and_then(|all| all.get(KEY))
            .and_then(Value::as_object)
        else {
            return settings;
        };
        // What was stored went through `apply`, which refuses the rest; a
        // part that is refused here leaves the default for that part only.
        for (key, value) in stored {
            let mut one = Map::new();
            one.insert(key.clone(), value.clone());
            if let Ok(next) = settings.clone().changed(&one) {
                settings = next;
            }
        }
        settings
    }

    /// Whether `task` is done without asking.
    pub fn does_alone(&self, task: Task) -> bool {
        !self.asks_first.contains(&task)
    }

    /// The people named for `area`.
    pub fn people(&self, area: Area) -> &[String] {
        match area {
            Area::Sales => &self.sales,
            Area::Purchases => &self.purchases,
            Area::Bank => &self.bank,
        }
    }

    /// Who a question of `area` is asked to: the area's people, else the
    /// bank's, else nobody in particular (everyone who may answer).
    pub fn asked(&self, area: Area) -> &[String] {
        let named = self.people(area);
        if named.is_empty() { &self.bank } else { named }
    }

    /// Whether paying one supplier `total` in one batch needs a second person.
    pub fn needs_two_people(&self, total: f64) -> bool {
        self.two_people_from.is_some_and(|from| total >= from)
    }

    /// These settings with `patch` applied: what it does not name stays.
    ///
    /// # Errors
    ///
    /// What is wrong with the patch, for the person who sent it.
    pub fn changed(mut self, patch: &Map<String, Value>) -> Result<Self, String> {
        if let Some(tasks) = patch.get("tasks") {
            let tasks = tasks
                .as_object()
                .ok_or_else(|| "tasks must be an object".to_owned())?;
            for (name, mode) in tasks {
                let task = Task::ALL
                    .into_iter()
                    .find(|task| task.as_str() == name)
                    .ok_or_else(|| format!("Unknown task: {name}"))?;
                self.asks_first.retain(|known| *known != task);
                match mode.as_str() {
                    Some("auto") => {}
                    Some("ask") => self.asks_first.push(task),
                    _ => return Err(format!("{name} must be 'auto' or 'ask'")),
                }
            }
        }
        if let Some(people) = patch.get("people") {
            let people = people
                .as_object()
                .ok_or_else(|| "people must be an object".to_owned())?;
            for (name, value) in people {
                let named = ids(value).ok_or_else(|| format!("{name} must be a list of people"))?;
                if named.len() > MAX_PEOPLE {
                    return Err(format!("At most {MAX_PEOPLE} people per area"));
                }
                match name.as_str() {
                    "sales" => self.sales = named,
                    "purchases" => self.purchases = named,
                    "bank" => self.bank = named,
                    other => return Err(format!("Unknown area: {other}")),
                }
            }
        }
        if let Some(days) = patch.get("fallbackDays") {
            self.fallback_days = days
                .as_i64()
                .filter(|days| (0..=MAX_FALLBACK_DAYS).contains(days))
                .ok_or_else(|| format!("fallbackDays must be 0 to {MAX_FALLBACK_DAYS}"))?;
        }
        if let Some(from) = patch.get("twoPeopleFrom") {
            self.two_people_from = amount_or_null(from)
                .ok_or_else(|| "twoPeopleFrom must be an amount or null".to_owned())?;
        }
        if let Some(keep) = patch.get("keepAtLeast") {
            self.keep_at_least = amount_or_null(keep)
                .ok_or_else(|| "keepAtLeast must be an amount or null".to_owned())?;
        }
        Ok(self)
    }

    pub fn to_json(&self) -> Value {
        let tasks: Map<String, Value> = Task::ALL
            .into_iter()
            .map(|task| {
                let mode = if self.does_alone(task) { "auto" } else { "ask" };
                (task.as_str().to_owned(), json!(mode))
            })
            .collect();
        let people: Map<String, Value> = Area::ALL
            .into_iter()
            .map(|area| (area.as_str().to_owned(), json!(self.people(area))))
            .collect();
        json!({
            "tasks": tasks,
            "people": people,
            "fallbackDays": self.fallback_days,
            "twoPeopleFrom": self.two_people_from.map(crate::js::number_value),
            "keepAtLeast": self.keep_at_least.map(crate::js::number_value),
        })
    }

    /// Everyone the settings name, each once.
    pub fn everyone(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for id in self.sales.iter().chain(&self.purchases).chain(&self.bank) {
            if !out.contains(&id.as_str()) {
                out.push(id);
            }
        }
        out
    }

    /// `all` (an entity's `jurisdictionSettings`) with these settings in it.
    pub fn stored_in(&self, all: Option<&Value>) -> Value {
        let mut all = all.and_then(Value::as_object).cloned().unwrap_or_default();
        all.insert(KEY.to_owned(), self.to_json());
        Value::Object(all)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn without_settings_everything_certain_is_done_alone_and_nobody_is_named() {
        let settings = AssistantSettings::of(None);
        assert!(Task::ALL.into_iter().all(|task| settings.does_alone(task)));
        assert_eq!(settings.asked(Area::Sales).len(), 0);
        assert!(!settings.needs_two_people(1_000_000.0));
        assert_eq!(settings.fallback_days, 2);
    }

    #[test]
    fn a_change_keeps_what_it_does_not_name_and_reads_back_the_same() {
        let changed = AssistantSettings::default()
            .changed(&patch(&json!({
                "tasks": { "applyRules": "ask" },
                "people": { "sales": ["user_a", " user_a ", "user_b"] },
                "twoPeopleFrom": 1000,
                "keepAtLeast": 5000,
            })))
            .and_then(|s| s.changed(&patch(&json!({ "fallbackDays": 5 }))))
            .unwrap_or_default();
        assert!(!changed.does_alone(Task::ApplyRules));
        assert!(changed.does_alone(Task::MatchDocuments));
        assert_eq!(changed.people(Area::Sales), ["user_a", "user_b"]);
        assert!(changed.needs_two_people(1000.0));
        assert!(!changed.needs_two_people(999.99));
        assert_eq!(changed.to_json()["keepAtLeast"], 5000);
        let stored = changed.stored_in(Some(&json!({ "kor": { "enabled": true } })));
        assert_eq!(stored["kor"]["enabled"], true);
        assert_eq!(AssistantSettings::of(Some(&stored)), changed);
    }

    #[test]
    fn an_area_without_people_falls_back_to_the_banks() {
        let settings = AssistantSettings::default()
            .changed(&patch(
                &json!({ "people": { "bank": ["user_b"], "sales": ["user_s"] } }),
            ))
            .unwrap_or_default();
        assert_eq!(settings.asked(Area::of_amount(10.0)), ["user_s"]);
        assert_eq!(settings.asked(Area::of_amount(-10.0)), ["user_b"]);
        assert_eq!(settings.everyone(), ["user_s", "user_b"]);
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        for body in [
            json!({ "tasks": { "payBills": "auto" } }),
            json!({ "tasks": { "applyRules": true } }),
            json!({ "people": { "sales": "user_a" } }),
            json!({ "people": { "payroll": [] } }),
            json!({ "fallbackDays": -1 }),
            json!({ "twoPeopleFrom": -5 }),
        ] {
            assert!(
                AssistantSettings::default().changed(&patch(&body)).is_err(),
                "{body}"
            );
        }
    }

    #[test]
    fn a_part_that_is_unusable_leaves_the_rest() {
        let settings = AssistantSettings::of(Some(&json!({
            "assistant": { "tasks": { "transfers": "ask" }, "fallbackDays": "soon" }
        })));
        assert!(!settings.does_alone(Task::Transfers));
        assert_eq!(settings.fallback_days, 2);
    }
}
