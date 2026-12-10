//! The text the backend writes in the user's language.
//!
//! A language is a set of JSON files under `rust/catalogs/i18n/`, exported by
//! `pnpm rust:i18n` from TypeScript locale modules (`server-<area>.ts`,
//! `api-errors.ts`; `scripts/rust-i18n.ts`). Adding one is adding those
//! files: nothing in Rust names a language. A key a language lacks is read in
//! English ([`lookup`] falls back per key), and an unknown language is
//! English.
//!
//! - [`Locale`]: a supported language, from a tag (`nl-BE`), a list of
//!   candidates or an `Accept-Language` header.
//! - [`t`], [`tf`], [`plural`]: the server's own strings, with `{name}`
//!   placeholders.
//! - [`format`]: number separators and month names, the data the statements,
//!   exports and emails format with.
//! - [`errors`]: API error messages, translated on the way out
//!   ([`errors::localize_errors`]), keyed by the English message.

pub mod errors;
pub mod format;

use std::collections::HashMap;
use std::sync::LazyLock;

mod generated {
    include!(concat!(env!("OUT_DIR"), "/catalogs.rs"));
}

/// The language text is written in when nothing says otherwise.
pub const DEFAULT: &str = "en";

/// A language the server can write in: the base language (`nl`, not `nl-BE`)
/// of a catalog. Compare and copy freely.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Locale(&'static str);

/// The code a language is kept under, for the other codes it goes by:
/// Norwegian Bokmål and Nynorsk (`nb`, `nn`) are `no`, the old Serbo-Croatian
/// (`sh`) is `sr`, Moldovan (`mo`) is `ro`.
fn alias(code: &str) -> &str {
    match code {
        "nb" | "nn" => "no",
        "sh" => "sr",
        "mo" => "ro",
        other => other,
    }
}

impl Default for Locale {
    fn default() -> Self {
        Self::EN
    }
}

impl Locale {
    /// English, the source language of every message.
    pub const EN: Self = Self(DEFAULT);

    /// `nl` for `nl`, `nl-BE`, `NL_nl`; `None` for a language without a
    /// catalog.
    #[must_use]
    pub fn parse(tag: &str) -> Option<Self> {
        let base = tag
            .trim()
            .split(['-', '_'])
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let base = alias(&base);
        generated::LOCALES
            .iter()
            .find(|locale| **locale == base)
            .map(|locale| Self(locale))
    }

    /// The first candidate that names a supported language, else English
    /// (`resolveEmailLocale`: the recipient's own language, then the
    /// workspace's).
    pub fn resolve<'a>(candidates: impl IntoIterator<Item = Option<&'a str>>) -> Self {
        candidates
            .into_iter()
            .flatten()
            .find_map(Self::parse)
            .unwrap_or_default()
    }

    /// The best supported language of an `Accept-Language` header
    /// (`nl-BE,nl;q=0.8,en;q=0.5`): highest `q` first, in order on a tie.
    /// `None` when the header names none of them.
    #[must_use]
    pub fn from_accept_language(header: &str) -> Option<Self> {
        let mut ranked: Vec<(u32, usize, Self)> = header
            .split(',')
            .enumerate()
            .filter_map(|(position, part)| {
                let mut pieces = part.split(';');
                let locale = Self::parse(pieces.next()?)?;
                let q = pieces
                    .find_map(|p| p.trim().strip_prefix("q=").map(str::to_owned))
                    .map_or(Some(1.0), |q| q.trim().parse::<f32>().ok())?;
                if q <= 0.0 {
                    return None;
                }
                #[allow(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "q is within 0..=1, so the thousandths fit"
                )]
                let thousandths = (q.clamp(0.0, 1.0) * 1000.0).round() as u32;
                Some((thousandths, position, locale))
            })
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        ranked.first().map(|(_, _, locale)| *locale)
    }

    /// The language code, `nl`.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        self.0
    }

    /// Every language with a catalog, English first.
    #[must_use]
    pub fn all() -> Vec<Self> {
        generated::LOCALES.iter().map(|l| Self(l)).collect()
    }

    /// Whether this is English, the language the messages are written in.
    #[must_use]
    pub fn is_default(self) -> bool {
        self.0 == DEFAULT
    }
}

impl std::fmt::Display for Locale {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

type Catalog = HashMap<String, String>;

fn parse_catalogs(
    files: &'static [(&'static str, &'static str)],
) -> HashMap<&'static str, Catalog> {
    files
        .iter()
        .map(|(locale, json)| {
            let value: serde_json::Value = serde_json::from_str(json)
                .unwrap_or_else(|error| panic!("catalogs/i18n for {locale} parses: {error}"));
            let map = value
                .as_object()
                .map(|object| {
                    object
                        .iter()
                        .filter_map(|(key, text)| Some((key.clone(), text.as_str()?.to_owned())))
                        .collect()
                })
                .unwrap_or_default();
            (*locale, map)
        })
        .collect()
}

static STRINGS: LazyLock<HashMap<&'static str, Catalog>> =
    LazyLock::new(|| parse_catalogs(generated::STRINGS));
pub(crate) static ERRORS: LazyLock<HashMap<&'static str, Catalog>> =
    LazyLock::new(|| parse_catalogs(generated::ERRORS));

/// The text for `key` in `locale`, else in English, else `None`.
#[must_use]
pub fn lookup(locale: Locale, key: &str) -> Option<&'static str> {
    [locale.0, DEFAULT]
        .into_iter()
        .find_map(|code| STRINGS.get(code)?.get(key).map(String::as_str))
}

/// The text for `key` (`books.statement.title`) in `locale`; English when the
/// language lacks it; the key itself when English lacks it too, so a typo
/// shows up on screen instead of as nothing.
#[must_use]
pub fn t(locale: Locale, key: &str) -> &str {
    lookup(locale, key).unwrap_or(key)
}

/// Put `args` into the `{name}` placeholders of `template`; a placeholder
/// without an argument stays as it is.
#[must_use]
pub fn fill(template: &str, args: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len() + 16);
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        match after.find('}') {
            Some(close)
                if after[..close]
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '_') =>
            {
                let name = &after[..close];
                if let Some((_, value)) = args.iter().find(|(n, _)| *n == name) {
                    out.push_str(value);
                } else {
                    out.push('{');
                    out.push_str(name);
                    out.push('}');
                }
                rest = &after[close + 1..];
            }
            _ => {
                out.push('{');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// [`t`] with the `{name}` placeholders filled.
#[must_use]
pub fn tf(locale: Locale, key: &str, args: &[(&str, &str)]) -> String {
    fill(t(locale, key), args)
}

/// The CLDR plural category of a whole `count` in `locale`: `"zero"`, `"one"`,
/// `"two"`, `"few"`, `"many"` or `"other"`. Most languages use `one` for 1 and
/// `other` for the rest; French and Portuguese count 0 as one; Japanese,
/// Chinese, Korean, Vietnamese and Thai have one form; the Slavic, Baltic and
/// Celtic languages and a few others have the families below. The categories
/// only a fraction or a million reaches (Czech `many`, the Romance `many`)
/// are left out: a count here is a whole number.
#[must_use]
#[allow(clippy::too_many_lines)] // one arm per CLDR plural family
pub fn plural_category(locale: Locale, count: i64) -> &'static str {
    let n = count.unsigned_abs();
    let (n10, n100) = (n % 10, n % 100);
    let teens = (11..=19).contains(&n100);
    let slavic_few = (2..=4).contains(&n10) && !(12..=14).contains(&n100);
    match locale.0 {
        "ja" | "zh" | "ko" | "vi" | "th" => "other",
        "fr" | "pt" => {
            if n <= 1 {
                "one"
            } else {
                "other"
            }
        }
        // 1, 21, 31, ... but not 11.
        "mk" | "is" => {
            if n10 == 1 && n100 != 11 {
                "one"
            } else {
                "other"
            }
        }
        "lv" => {
            if n10 == 0 || teens {
                "zero"
            } else if n10 == 1 && n100 != 11 {
                "one"
            } else {
                "other"
            }
        }
        "lt" => {
            if n10 == 1 && !teens {
                "one"
            } else if (2..=9).contains(&n10) && !teens {
                "few"
            } else {
                "other"
            }
        }
        "be" | "ru" | "uk" => {
            if n10 == 1 && n100 != 11 {
                "one"
            } else if slavic_few {
                "few"
            } else {
                "many"
            }
        }
        "pl" => {
            if n == 1 {
                "one"
            } else if slavic_few {
                "few"
            } else {
                "many"
            }
        }
        "cs" | "sk" => match n {
            1 => "one",
            2..=4 => "few",
            _ => "other",
        },
        "sl" => match n100 {
            1 => "one",
            2 => "two",
            3 | 4 => "few",
            _ => "other",
        },
        "hr" | "sr" | "bs" | "cnr" => {
            if n10 == 1 && n100 != 11 {
                "one"
            } else if slavic_few {
                "few"
            } else {
                "other"
            }
        }
        "ro" => {
            if n == 1 {
                "one"
            } else if n == 0 || (1..=19).contains(&n100) {
                "few"
            } else {
                "other"
            }
        }
        "ga" => match n {
            1 => "one",
            2 => "two",
            3..=6 => "few",
            7..=10 => "many",
            _ => "other",
        },
        "mt" => {
            if n == 1 {
                "one"
            } else if n == 2 {
                "two"
            } else if n == 0 || (3..=10).contains(&n100) {
                "few"
            } else if teens {
                "many"
            } else {
                "other"
            }
        }
        "se" => match n {
            1 => "one",
            2 => "two",
            _ => "other",
        },
        _ => {
            if n == 1 {
                "one"
            } else {
                "other"
            }
        }
    }
}

/// A counted text: `key.one` or `key.other` (`{ one, other }` in the
/// TypeScript module) for `count`, with `{count}` and `args` filled.
#[must_use]
pub fn plural(locale: Locale, key: &str, count: i64, args: &[(&str, &str)]) -> String {
    let category = plural_category(locale, count);
    let template = lookup(locale, &format!("{key}.{category}"))
        .or_else(|| lookup(locale, &format!("{key}.other")))
        .unwrap_or(key);
    let count = count.to_string();
    let mut all: Vec<(&str, &str)> = vec![("count", count.as_str())];
    all.extend_from_slice(args);
    fill(template, &all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tags_to_their_base_language() {
        assert_eq!(Locale::parse("nl-BE"), Locale::parse("nl"));
        assert_eq!(Locale::parse(" EN_us "), Some(Locale::EN));
        assert_eq!(Locale::parse("xx"), None);
        assert_eq!(Locale::parse(""), None);
    }

    #[test]
    fn resolves_candidates_in_order() {
        assert_eq!(Locale::resolve([None, Some("xx"), Some("en")]), Locale::EN);
        assert_eq!(Locale::resolve([None]), Locale::EN);
        if let Some(nl) = Locale::parse("nl") {
            assert_eq!(Locale::resolve([Some("xx-YY"), Some("nl-NL")]), nl);
        }
    }

    #[test]
    fn reads_accept_language_by_quality() {
        let parsed = |header| Locale::from_accept_language(header);
        assert_eq!(parsed("en"), Some(Locale::EN));
        assert_eq!(parsed("xx, yy;q=0.9"), None);
        assert_eq!(parsed("en;q=0"), None);
        assert_eq!(parsed("*"), None);
        if let Some(nl) = Locale::parse("nl") {
            assert_eq!(parsed("nl-BE,nl;q=0.8,en;q=0.5"), Some(nl));
            assert_eq!(parsed("en;q=0.5, nl;q=0.9"), Some(nl));
            assert_eq!(parsed("en, nl"), Some(Locale::EN));
        }
    }

    #[test]
    fn fills_placeholders() {
        assert_eq!(
            fill("Hi {name}, {x} {name}!", &[("name", "Sam"), ("x", "1")]),
            "Hi Sam, 1 Sam!"
        );
        assert_eq!(
            fill("keep {unknown} and { not }", &[]),
            "keep {unknown} and { not }"
        );
        assert_eq!(fill("open { brace", &[]), "open { brace");
        assert_eq!(fill("end {", &[]), "end {");
    }

    #[test]
    fn a_missing_key_is_the_key() {
        assert_eq!(t(Locale::EN, "nope.nothing"), "nope.nothing");
    }

    #[test]
    fn plural_categories() {
        assert_eq!(plural_category(Locale::EN, 1), "one");
        assert_eq!(plural_category(Locale::EN, 0), "other");
        assert_eq!(plural_category(Locale::EN, 2), "other");
    }

    /// `Intl.PluralRules` (CLDR) for `COUNTS`, all 40 languages: the rules belong to the language, so
    /// they are checked for the ones whose catalog is not exported yet (see `experimental` in
    /// `localeConfig`) as well, and `Locale` is built directly.
    #[test]
    #[allow(clippy::too_many_lines)] // one CLDR table, a row per language
    fn plural_categories_follow_cldr() {
        const COUNTS: [i64; 24] = [
            0, 1, 2, 3, 4, 5, 7, 10, 11, 12, 14, 19, 20, 21, 22, 25, 100, 101, 102, 103, 111, 112,
            200, 1000,
        ];
        let expected: &[(&str, [&str; 24])] = &[
            (
                "mt",
                [
                    "few", "one", "two", "few", "few", "few", "few", "few", "many", "many", "many",
                    "many", "other", "other", "other", "other", "other", "other", "other", "few",
                    "many", "many", "other", "other",
                ],
            ),
            (
                "se",
                [
                    "other", "one", "two", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "ga",
                [
                    "other", "one", "two", "few", "few", "few", "many", "many", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "sl",
                [
                    "other", "one", "two", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other", "one",
                    "two", "few", "other", "other", "other", "other",
                ],
            ),
            (
                "ro",
                [
                    "few", "one", "few", "few", "few", "few", "few", "few", "few", "few", "few",
                    "few", "other", "other", "other", "other", "other", "few", "few", "few", "few",
                    "few", "other", "other",
                ],
            ),
            (
                "lt",
                [
                    "other", "one", "few", "few", "few", "few", "few", "other", "other", "other",
                    "other", "other", "other", "one", "few", "few", "other", "one", "few", "few",
                    "other", "other", "other", "other",
                ],
            ),
            (
                "lv",
                [
                    "zero", "one", "other", "other", "other", "other", "other", "zero", "zero",
                    "zero", "zero", "zero", "zero", "one", "other", "other", "zero", "one",
                    "other", "other", "zero", "zero", "zero", "zero",
                ],
            ),
            (
                "mk",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "other", "other", "other", "one",
                    "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "is",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "other", "other", "other", "one",
                    "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "cs",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "sk",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "pl",
                [
                    "many", "one", "few", "few", "few", "many", "many", "many", "many", "many",
                    "many", "many", "many", "many", "few", "many", "many", "many", "few", "few",
                    "many", "many", "many", "many",
                ],
            ),
            (
                "ru",
                [
                    "many", "one", "few", "few", "few", "many", "many", "many", "many", "many",
                    "many", "many", "many", "one", "few", "many", "many", "one", "few", "few",
                    "many", "many", "many", "many",
                ],
            ),
            (
                "be",
                [
                    "many", "one", "few", "few", "few", "many", "many", "many", "many", "many",
                    "many", "many", "many", "one", "few", "many", "many", "one", "few", "few",
                    "many", "many", "many", "many",
                ],
            ),
            (
                "uk",
                [
                    "many", "one", "few", "few", "few", "many", "many", "many", "many", "many",
                    "many", "many", "many", "one", "few", "many", "many", "one", "few", "few",
                    "many", "many", "many", "many",
                ],
            ),
            (
                "hr",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "few", "other", "other", "one",
                    "few", "few", "other", "other", "other", "other",
                ],
            ),
            (
                "sr",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "few", "other", "other", "one",
                    "few", "few", "other", "other", "other", "other",
                ],
            ),
            (
                "bs",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "few", "other", "other", "one",
                    "few", "few", "other", "other", "other", "other",
                ],
            ),
            (
                "cnr",
                [
                    "other", "one", "few", "few", "few", "other", "other", "other", "other",
                    "other", "other", "other", "other", "one", "few", "other", "other", "one",
                    "few", "few", "other", "other", "other", "other",
                ],
            ),
            (
                "fr",
                [
                    "one", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "pt",
                [
                    "one", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "la",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "lb",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "rm",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "de",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "no",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "sq",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "fi",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "et",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "el",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "bg",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "ca",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "hu",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "da",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "sv",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "tr",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "it",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "es",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "nl",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
            (
                "en",
                [
                    "other", "one", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other", "other",
                    "other", "other", "other", "other", "other", "other", "other",
                ],
            ),
        ];
        for (code, categories) in expected {
            let locale = Locale(code);
            for (count, category) in COUNTS.iter().zip(categories) {
                assert_eq!(
                    plural_category(locale, *count),
                    *category,
                    "{code}: {count}"
                );
            }
        }
    }

    #[test]
    fn other_codes_of_a_language_find_its_catalog() {
        // The aliases map to the code a catalog is kept under, whether or not that catalog is exported.
        assert_eq!(alias("nb"), "no");
        assert_eq!(alias("nn"), "no");
        assert_eq!(alias("sh"), "sr");
        assert_eq!(alias("mo"), "ro");
        assert_eq!(alias("de"), "de");
        // A regional or script variant finds the language's catalog.
        assert!(Locale::parse("de-AT").is_some());
        assert_eq!(Locale::parse("SV_fi"), Locale::parse("sv"));
        assert!(Locale::parse("zh-CN").is_none());
    }
}
