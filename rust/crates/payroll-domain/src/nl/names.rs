//! Dutch surname prefixes (voorvoegsels: "van", "de", "van den", …).
//!
//! The loonaangifte files a surname without its prefix (`SignNm`) and the
//! prefix on its own (`Voorv`), as the BRP keeps them. An HR record often
//! has the whole name in its last name ("van den Berg"); these helpers find
//! such a prefix, and drop a prefix that is filed separately from the start
//! of the last name so it isn't filed twice.

/// The prefixes looked for, lower case. A selection of the BRP's
/// voorvoegseltabel: the Dutch prefixes and the foreign ones common in the
/// Netherlands.
const PREFIXES: &[&str] = &[
    "aan de",
    "aan den",
    "aan het",
    "aan 't",
    "bij de",
    "bij den",
    "bij het",
    "bij 't",
    "d'",
    "da",
    "de",
    "de la",
    "del",
    "della",
    "den",
    "der",
    "des",
    "di",
    "dos",
    "du",
    "el",
    "het",
    "in de",
    "in den",
    "in der",
    "in het",
    "in 't",
    "l'",
    "la",
    "le",
    "op de",
    "op den",
    "op der",
    "op het",
    "op ten",
    "op 't",
    "over de",
    "'s",
    "'t",
    "te",
    "ten",
    "ter",
    "uit de",
    "uit den",
    "uit het",
    "uit 't",
    "uijt de",
    "van",
    "van de",
    "van den",
    "van der",
    "van het",
    "van ter",
    "van 't",
    "ver",
    "voor de",
    "voor den",
    "voor in 't",
    "von",
    "von der",
];

/// The longest prefix has three words ("voor in 't").
const MAX_PREFIX_WORDS: usize = 3;

/// A word compared case-insensitively, with a typographic apostrophe read as
/// a straight one ("’t" is "'t").
fn normalised(word: &str) -> String {
    word.replace('\u{2019}', "'").to_lowercase()
}

/// The byte ranges of the whitespace-separated words of `text`.
fn word_spans(text: &str) -> Vec<(usize, usize)> {
    let mut spans = vec![];
    let mut start = None;
    for (index, ch) in text.char_indices() {
        match (ch.is_whitespace(), start) {
            (true, Some(s)) => {
                spans.push((s, index));
                start = None;
            }
            (false, None) => start = Some(index),
            _ => {}
        }
    }
    if let Some(s) = start {
        spans.push((s, text.len()));
    }
    spans
}

/// The first `count` words of `text`, normalised and joined by one space.
fn leading_words(text: &str, spans: &[(usize, usize)], count: usize) -> String {
    spans[..count]
        .iter()
        .map(|&(start, end)| normalised(&text[start..end]))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The Dutch prefix a last name starts with, as written in it: "van den" of
/// "van den Berg". `None` when the last name has no prefix, or is only one
/// ("Van").
pub fn leading_surname_prefix(last_name: &str) -> Option<&str> {
    let spans = word_spans(last_name);
    (1..=MAX_PREFIX_WORDS.min(spans.len().saturating_sub(1)))
        .rev()
        .find(|&count| PREFIXES.contains(&leading_words(last_name, &spans, count).as_str()))
        .map(|count| &last_name[spans[0].0..spans[count - 1].1])
}

/// The last name to file as `SignNm` next to `prefix` (`Voorv`): without the
/// prefix when the last name starts with it ("van den Berg" with "van den"
/// is "Berg"), otherwise the last name as it is.
pub fn surname_without_prefix<'a>(last_name: &'a str, prefix: Option<&str>) -> &'a str {
    let Some(prefix) = prefix.map(str::trim).filter(|p| !p.is_empty()) else {
        return last_name;
    };
    let wanted: Vec<String> = prefix.split_whitespace().map(normalised).collect();
    let spans = word_spans(last_name);
    if spans.len() <= wanted.len() {
        return last_name;
    }
    if leading_words(last_name, &spans, wanted.len()) != wanted.join(" ") {
        return last_name;
    }
    last_name[spans[wanted.len()].0..].trim_end()
}

#[cfg(test)]
mod tests {
    use super::{leading_surname_prefix, surname_without_prefix};

    #[test]
    fn finds_the_prefix_a_last_name_starts_with() {
        assert_eq!(leading_surname_prefix("van den Berg"), Some("van den"));
        assert_eq!(leading_surname_prefix("Van der Veen"), Some("Van der"));
        assert_eq!(leading_surname_prefix("de Vries"), Some("de"));
        assert_eq!(leading_surname_prefix("ter Horst"), Some("ter"));
        assert_eq!(leading_surname_prefix("’t Hart"), Some("’t"));
        assert_eq!(leading_surname_prefix("van  Dijk"), Some("van"));
        assert_eq!(
            leading_surname_prefix("voor in 't Holt"),
            Some("voor in 't")
        );
    }

    #[test]
    fn leaves_a_last_name_without_a_prefix_alone() {
        assert_eq!(leading_surname_prefix("Jansen"), None);
        assert_eq!(leading_surname_prefix("Vandenberg"), None);
        assert_eq!(leading_surname_prefix("Van"), None);
        assert_eq!(leading_surname_prefix(" de "), None);
        assert_eq!(leading_surname_prefix(""), None);
    }

    #[test]
    fn files_the_surname_without_a_prefix_that_is_filed_apart() {
        assert_eq!(
            surname_without_prefix("van den Berg", Some("van den")),
            "Berg"
        );
        assert_eq!(
            surname_without_prefix("Van den Berg", Some("van den")),
            "Berg"
        );
        assert_eq!(surname_without_prefix("de Vries", Some(" de ")), "Vries");
        assert_eq!(
            surname_without_prefix("van den Berg-de Wit", Some("van den")),
            "Berg-de Wit"
        );
    }

    #[test]
    fn files_the_last_name_as_it_is_otherwise() {
        assert_eq!(surname_without_prefix("Berg", Some("van den")), "Berg");
        assert_eq!(surname_without_prefix("van den Berg", None), "van den Berg");
        assert_eq!(
            surname_without_prefix("van den Berg", Some("")),
            "van den Berg"
        );
        assert_eq!(
            surname_without_prefix("van Dijk", Some("van den")),
            "van Dijk"
        );
        assert_eq!(
            surname_without_prefix("Vandenberg", Some("van")),
            "Vandenberg"
        );
        assert_eq!(surname_without_prefix("van", Some("van")), "van");
    }
}
