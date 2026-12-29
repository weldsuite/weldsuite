//! The WeldCRM Inbox's signals (ADR CRM-010, design
//! `design/modules/weldcrm-inbox.md`): something that happened around a
//! person or a company, with a suggested next step.
//!
//! This is the catalogue: each [`Kind`]'s source, how long it stays open and
//! what it suggests. [`sources`] turns entity events into signals, [`store`]
//! holds the only ways a row changes ([`store::raise`], [`store::close`] and
//! a member's handling), [`rules`] holds the ones a workspace writes itself,
//! and [`list`] reads what one member may see.
//!
//! A signal only suggests: nothing here sends, calls or changes a record.

pub mod list;
pub mod rules;
pub mod sources;
pub mod store;
pub mod usage;

use serde_json::{Map, Value, json};
use time::Duration;
use weldsuite_db::PgPool;

use crate::DomainResult;
use rules::Rule;

/// How long a dismissed or handled signal keeps the same thing quiet.
pub const QUIET: Duration = Duration::days(30);
/// How long a handled signal is kept.
pub const KEEP_HANDLED: Duration = Duration::days(90);

/// What happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    /// An invoice is past its due date.
    InvoiceOverdue,
    /// A signature request was declined, or expired unsigned.
    SignStalled,
    /// A prospect answered an outreach email with interest.
    ReplyInterested,
    /// A customer rated a support conversation 1 or 2 out of 5.
    SupportUnhappy,
    /// A support conversation missed its SLA.
    SupportLate,
    /// A customer used the workspace's product much more than before.
    UsageUp,
    /// A company used it much less.
    UsageDown,
    /// A rule the workspace wrote ([`rules`]) matched. Not in [`Kind::ALL`],
    /// which is the catalogue the settings switch on and off: each rule has
    /// its own switch.
    Rule,
}

/// The step a signal proposes; also what a member can say they did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Email,
    Task,
    Call,
    Open,
}

impl Action {
    pub const ALL: [Self; 4] = [Self::Email, Self::Task, Self::Call, Self::Open];
    /// Their names, for a request's validation.
    pub const NAMES: &'static [&'static str] = &["email", "task", "call", "open"];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Task => "task",
            Self::Call => "call",
            Self::Open => "open",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|action| action.as_str() == name)
    }
}

impl Kind {
    pub const ALL: [Self; 7] = [
        Self::InvoiceOverdue,
        Self::SignStalled,
        Self::ReplyInterested,
        Self::SupportUnhappy,
        Self::SupportLate,
        Self::UsageUp,
        Self::UsageDown,
    ];
    /// Their names, for a request's validation.
    pub const NAMES: &'static [&'static str] = &[
        "invoice_overdue",
        "sign_stalled",
        "reply_interested",
        "support_unhappy",
        "support_late",
        "usage_up",
        "usage_down",
    ];

    /// `crm_signals.kind`, and the key in the settings.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvoiceOverdue => "invoice_overdue",
            Self::SignStalled => "sign_stalled",
            Self::ReplyInterested => "reply_interested",
            Self::SupportUnhappy => "support_unhappy",
            Self::SupportLate => "support_late",
            Self::UsageUp => "usage_up",
            Self::UsageDown => "usage_down",
            Self::Rule => "rule",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .chain([Self::Rule])
            .find(|kind| kind.as_str() == name)
    }

    /// `crm_signals.source_type`: the record behind it. A rule's signals name
    /// their own ([`rules::Record`]).
    pub fn source_type(self) -> &'static str {
        match self {
            Self::InvoiceOverdue => "invoice",
            Self::SignStalled => "sign_envelope",
            Self::ReplyInterested => "reach_message",
            Self::SupportUnhappy | Self::SupportLate => "desk_conversation",
            Self::UsageUp | Self::UsageDown => "panel_project",
            Self::Rule => "company",
        }
    }

    /// The step it proposes first; a rule has its own ([`rules::Rule::action`]).
    pub fn suggests(self) -> Action {
        match self {
            Self::InvoiceOverdue | Self::UsageUp => Action::Email,
            Self::SignStalled => Action::Call,
            Self::SupportUnhappy | Self::UsageDown | Self::Rule => Action::Task,
            Self::ReplyInterested | Self::SupportLate => Action::Open,
        }
    }

    /// Raised by the daily usage check, not by an event. One project has many
    /// customers, so these are told apart by who they are about.
    pub fn is_usage(self) -> bool {
        matches!(self, Self::UsageUp | Self::UsageDown)
    }

    /// How long it stays open when nobody handles it.
    pub fn lasts(self) -> Duration {
        match self {
            Self::SupportUnhappy | Self::UsageUp => Duration::days(14),
            // The daily check closes it once it no longer holds.
            Self::Rule => Duration::days(90),
            _ => Duration::days(30),
        }
    }
}

// ── Settings ─────────────────────────────────────────────────────────────────

/// The key under `custom_settings.crm`.
const SETTINGS_SECTION: &str = "signals";

/// `custom_settings.crm.signals`: which kinds the Inbox shows. All are on
/// until someone switches one off; only what differs from that is stored as
/// `false`, so a kind added later starts on.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Settings {
    off: Vec<Kind>,
    /// `usagePeople`: whether the usage check looks at individual people too.
    /// Off until an admin turns it on (ADR CRM-010): that is profiling, and
    /// the workspace's privacy notice has to cover it.
    pub usage_people: bool,
    /// The rules the workspace wrote itself; none until someone does.
    pub rules: Vec<Rule>,
}

/// What a PUT changes.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Patch {
    /// The kinds it switches on or off.
    pub kinds: Vec<(Kind, bool)>,
    pub usage_people: Option<bool>,
}

impl Patch {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

impl Settings {
    /// The stored object; anything not `false` is on.
    pub fn from_stored(stored: Option<&Value>) -> Self {
        let kinds = stored.and_then(|s| s.get("kinds"));
        Self {
            off: Kind::ALL
                .into_iter()
                .filter(|kind| {
                    kinds.and_then(|k| k.get(kind.as_str())) == Some(&Value::Bool(false))
                })
                .collect(),
            usage_people: stored.and_then(|s| s.get("usagePeople")) == Some(&Value::Bool(true)),
            rules: stored
                .and_then(|s| s.get("rules"))
                .and_then(Value::as_array)
                .map(|rules| rules.iter().filter_map(Rule::from_stored).collect())
                .unwrap_or_default(),
        }
    }

    pub fn shows(&self, kind: Kind) -> bool {
        !self.off.contains(&kind)
    }

    /// The kinds that are on.
    pub fn shown(&self) -> impl Iterator<Item = Kind> + '_ {
        Kind::ALL.into_iter().filter(|kind| self.shows(*kind))
    }

    /// The API's shape: `{ kinds: { invoice_overdue: true, … }, usagePeople: false }`.
    pub fn to_json(&self) -> Value {
        let kinds: Map<String, Value> = Kind::ALL
            .into_iter()
            .map(|kind| (kind.as_str().to_owned(), json!(self.shows(kind))))
            .collect();
        json!({ "kinds": kinds, "usagePeople": self.usage_people })
    }

    /// The stored shape: the API's, with the rules, which have routes of
    /// their own.
    fn to_stored(&self) -> Value {
        let mut stored = self.to_json();
        stored["rules"] = self.rules.iter().map(Rule::to_json).collect();
        stored
    }

    #[must_use]
    pub fn merged(&self, patch: &Patch) -> Self {
        let on = |kind: Kind| {
            patch
                .kinds
                .iter()
                .rev()
                .find(|(changed, _)| *changed == kind)
                .map_or_else(|| self.shows(kind), |(_, on)| *on)
        };
        Self {
            off: Kind::ALL.into_iter().filter(|kind| !on(*kind)).collect(),
            usage_people: patch.usage_people.unwrap_or(self.usage_people),
            rules: self.rules.clone(),
        }
    }
}

/// The workspace's signal settings.
///
/// # Errors
///
/// The tenant database's.
pub async fn load_settings(db: &PgPool) -> DomainResult<Settings> {
    let stored = crate::settings::load_section(db, SETTINGS_SECTION).await?;
    Ok(Settings::from_stored(stored.as_ref()))
}

/// Merges `patch` into the stored settings; returns the result and the id of
/// the settings row, which is created with id `new_row_id` when there is none.
///
/// # Errors
///
/// The tenant database's.
pub async fn save_settings(
    db: &PgPool,
    patch: &Patch,
    new_row_id: &str,
) -> DomainResult<(Settings, String)> {
    let next = load_settings(db).await?.merged(patch);
    let row_id = store_settings(db, &next, new_row_id).await?;
    Ok((next, row_id))
}

/// Stores the settings as they are; returns the settings row's id.
async fn store_settings(db: &PgPool, next: &Settings, new_row_id: &str) -> DomainResult<String> {
    crate::settings::save_section(db, SETTINGS_SECTION, next.to_stored(), new_row_id).await
}

/// Stores `rules` in place of the workspace's rules, leaving the rest of the
/// Inbox's settings as they are; returns the settings row's id.
///
/// # Errors
///
/// The tenant database's.
pub async fn save_rules(db: &PgPool, rules: Vec<Rule>, new_row_id: &str) -> DomainResult<String> {
    let next = Settings {
        rules,
        ..load_settings(db).await?
    };
    store_settings(db, &next, new_row_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_kinds_agree() {
        let kinds: Vec<&str> = Kind::ALL.iter().map(|kind| kind.as_str()).collect();
        assert_eq!(kinds, Kind::NAMES);
        for kind in Kind::ALL {
            assert_eq!(Kind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(Kind::parse("usage"), None);
        assert_eq!(Kind::parse("rule"), Some(Kind::Rule));
        let actions: Vec<&str> = Action::ALL.iter().map(|a| a.as_str()).collect();
        assert_eq!(actions, Action::NAMES);
        assert_eq!(Action::parse("call"), Some(Action::Call));
    }

    #[test]
    fn every_kind_is_on_until_switched_off() {
        let settings = Settings::from_stored(None);
        assert_eq!(settings.shown().count(), Kind::ALL.len());

        let switch = |on| Patch {
            kinds: vec![(Kind::SupportLate, on)],
            ..Patch::default()
        };
        let changed = settings.merged(&switch(false));
        assert!(!changed.shows(Kind::SupportLate));
        assert!(changed.shows(Kind::InvoiceOverdue));
        assert_eq!(Settings::from_stored(Some(&changed.to_json())), changed);
        assert_eq!(changed.merged(&switch(true)), settings);
        // Not a boolean: the default.
        let odd = json!({ "kinds": { "support_late": "no" } });
        assert_eq!(Settings::from_stored(Some(&odd)), settings);
    }

    #[test]
    fn usage_of_people_is_off_until_switched_on() {
        let settings = Settings::from_stored(None);
        assert!(!settings.usage_people);
        let on = settings.merged(&Patch {
            usage_people: Some(true),
            ..Patch::default()
        });
        assert!(on.usage_people);
        assert_eq!(Settings::from_stored(Some(&on.to_json())), on);
        assert!(on.merged(&Patch::default()).usage_people);
    }
}
