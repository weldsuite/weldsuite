//! Keyword auto-labels: a label's `aiKeywords` matched against an incoming
//! message's subject, body and sender, without a model and so without credits.
//! It runs before [`crate::auto_label`], which only sees the labels no keyword
//! put on the message.
//!
//! A keyword matches as whole words, in any casing: `invoice` matches
//! "Invoice #4" and `billing@invoice.example`, not "invoiced". Scripts written
//! without spaces between words (Chinese, Japanese, Thai) match anywhere.

use weldsuite_mail_domain::text::html_to_text;

use crate::parsed::ParsedEmail;

/// What keywords are looked for in: subject, sender and body (the text part,
/// else the text of the HTML), lower-cased.
pub fn haystack(email: &ParsedEmail) -> String {
    let body = email
        .text_body
        .as_deref()
        .filter(|t| !t.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| email.html_body.as_deref().map(html_to_text))
        .unwrap_or_default();
    [
        email.subject.as_str(),
        email.from.name.as_deref().unwrap_or_default(),
        email.from.email.as_str(),
        body.as_str(),
    ]
    // A newline is no part of a word, so no match runs over two fields.
    .join("\n")
    .to_lowercase()
}

/// Whether `c` belongs to a word that a space or punctuation ends.
fn is_word(c: char) -> bool {
    let unspaced = matches!(c,
        '\u{0e00}'..='\u{0e7f}'   // Thai
        | '\u{3040}'..='\u{30ff}' // Japanese kana
        | '\u{3400}'..='\u{9fff}' // CJK ideographs
        | '\u{f900}'..='\u{faff}'
        | '\u{20000}'..='\u{3ffff}');
    c.is_alphanumeric() && !unspaced
}

/// Whether `keyword` is in `haystack` (lower-cased, [`haystack`]) as whole
/// words. A keyword that starts or ends with punctuation (`#4`, `c++`) needs
/// no boundary on that side.
pub fn contains_keyword(haystack: &str, keyword: &str) -> bool {
    let needle = keyword.trim().to_lowercase();
    let (Some(first), Some(last)) = (needle.chars().next(), needle.chars().next_back()) else {
        return false;
    };
    let mut from = 0;
    while let Some(at) = haystack[from..].find(&needle).map(|i| from + i) {
        let before = haystack[..at].chars().next_back();
        let after = haystack[at + needle.len()..].chars().next();
        let starts = !is_word(first) || !before.is_some_and(is_word);
        let ends = !is_word(last) || !after.is_some_and(is_word);
        if starts && ends {
            return true;
        }
        from = at + first.len_utf8();
    }
    false
}

/// Whether any of `keywords` is in `haystack`.
pub fn matches_any(haystack: &str, keywords: &[String]) -> bool {
    keywords.iter().any(|k| contains_keyword(haystack, k))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whole_words_in_any_casing() {
        let text = "re: invoice #4\nacme billing\nbilling@acme.example\nyour c++ invoices.";
        for hit in [
            "Invoice",
            "INVOICE #4",
            "acme",
            "billing@acme.example",
            "c++",
            "#4",
            " Acme ",
        ] {
            assert!(contains_keyword(text, hit), "{hit}");
        }
        for miss in ["voice", "invo", "bill", "acm", "", "  ", "4\nacme x"] {
            assert!(!contains_keyword(text, miss), "{miss}");
        }
        // A later whole-word hit counts when an earlier one was inside a word.
        assert!(contains_keyword("invoiced, then an invoice", "invoice"));
    }

    #[test]
    fn accents_and_unspaced_scripts() {
        assert!(contains_keyword("de café is open", "Café"));
        assert!(!contains_keyword("de cafés", "café"));
        assert!(contains_keyword("請求書を送ります", "請求書"));
    }
}
