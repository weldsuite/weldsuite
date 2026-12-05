//! The email strings (`rust/catalogs/emails/strings.<locale>.json`, the
//! `emails` module of each language) by locale, and the formats emails are
//! written with (`email-format.*` in the server strings, `format.*` for
//! numbers and month names). A language is its files: nothing here names one.
//! A key a language lacks is read in English.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde_json::Value;
use weldsuite_i18n::{Locale, lookup};

use crate::EmailLocale;

mod generated {
    include!(concat!(env!("OUT_DIR"), "/string_files.rs"));
}

/// `over` laid on top of `base`, object by object.
fn merge(base: &Value, over: &Value) -> Value {
    match (base, over) {
        (Value::Object(a), Value::Object(b)) => {
            let mut out = a.clone();
            for (key, value) in b {
                let merged = out
                    .get(key)
                    .map_or_else(|| value.clone(), |a| merge(a, value));
                out.insert(key.clone(), merged);
            }
            Value::Object(out)
        }
        (_, over) => over.clone(),
    }
}

static STRINGS: LazyLock<HashMap<&'static str, Value>> = LazyLock::new(|| {
    let parse =
        |json: &str| -> Value { serde_json::from_str(json).expect("the email strings parse") };
    let english = generated::STRING_FILES
        .iter()
        .find(|(locale, _)| *locale == weldsuite_i18n::DEFAULT)
        .map_or(Value::Null, |(_, json)| parse(json));
    generated::STRING_FILES
        .iter()
        .map(|(locale, json)| (*locale, merge(&english, &parse(json))))
        .collect()
});

/// The whole `strings.<locale>.json` of `locale`, English where it lacks a
/// key (English itself when the language has no file).
///
/// # Panics
///
/// When the build had no `catalogs/emails/strings.en.json`, which
/// `pnpm rust:emails` always writes.
#[must_use]
pub fn strings(locale: EmailLocale) -> &'static Value {
    STRINGS
        .get(locale.as_str())
        .or_else(|| STRINGS.get(weldsuite_i18n::DEFAULT))
        .expect("the English email strings exist")
}

/// The languages that have a strings file.
pub(crate) fn locales() -> impl Iterator<Item = &'static str> {
    generated::STRING_FILES.iter().map(|(locale, _)| *locale)
}

/// A number's group and decimal separator.
pub(crate) fn separators(locale: EmailLocale) -> (&'static str, &'static str) {
    weldsuite_i18n::format::separators(locale.locale())
}

/// A `email-format.*` text (`email-format.when.pattern`); English when the
/// language lacks it.
pub(crate) fn format_text(locale: EmailLocale, key: &str) -> &'static str {
    lookup(locale.locale(), &format!("email-format.{key}")).unwrap_or_default()
}

/// A long month name, `month` 1 to 12.
pub(crate) fn month_long(locale: EmailLocale, month: u8) -> String {
    weldsuite_i18n::format::month_name(locale.locale(), month, true)
}

/// A date by an i18n pattern style (`short`, `medium`, `long`).
pub(crate) fn date_style(
    locale: EmailLocale,
    style: &str,
    year: i32,
    month: u8,
    day: u8,
) -> String {
    weldsuite_i18n::format::date(locale.locale(), style, year, month, day)
}

impl EmailLocale {
    /// The language as the i18n catalogs know it.
    #[must_use]
    pub fn locale(self) -> Locale {
        self.0
    }
}
