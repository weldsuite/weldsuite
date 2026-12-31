//! An entity's choices for e-invoices, in `jurisdictionSettings.peppol`.

use serde_json::{Value, json};

/// The key in `jurisdictionSettings`.
pub const KEY: &str = "peppol";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PeppolSettings {
    /// Send the PDF along inside the e-invoice.
    pub attach_pdf: bool,
    /// Make a draft bill of a received e-invoice.
    pub draft_bills: bool,
}

impl PeppolSettings {
    /// Both are on until someone turns them off.
    pub fn of(jurisdiction_settings: Option<&Value>) -> Self {
        let stored = jurisdiction_settings.and_then(|s| s.get(KEY));
        let flag = |key: &str| {
            stored
                .and_then(|s| s.get(key))
                .and_then(Value::as_bool)
                .unwrap_or(true)
        };
        Self {
            attach_pdf: flag("attachPdf"),
            draft_bills: flag("draftBills"),
        }
    }

    pub fn to_json(self) -> Value {
        json!({ "attachPdf": self.attach_pdf, "draftBills": self.draft_bills })
    }
}
