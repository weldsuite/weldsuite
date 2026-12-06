//! Licence verdicts: a package's declared licences against the workspace's
//! allow and deny lists. Pure.
//!
//! A licence is an SPDX id or an SPDX expression (`MIT OR Apache-2.0`,
//! `GPL-2.0-only WITH Classpath-exception-2.0`). `OR` lets the consumer pick,
//! so an expression is as good as its best alternative; `AND` binds, so it
//! is as bad as its worst. A licence that isn't an SPDX id (npm's `SEE
//! LICENSE IN …`, `UNLICENSED`, `NOASSERTION`) is `Unknown` unless the
//! policy names it, and an unknown licence gives no finding.

use serde::{Deserialize, Serialize};

/// What the policy says about a licence, worst last.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Verdict {
    /// No finding.
    Unknown,
    Allowed,
    /// Not on the allow list (which has entries): needs a look. `medium`.
    Review,
    /// On the deny list. `high`.
    Denied,
}

impl Verdict {
    /// The `details.licenceVerdict` value.
    pub(crate) fn as_str(self) -> Option<&'static str> {
        match self {
            Self::Review => Some("review"),
            Self::Denied => Some("denied"),
            Self::Unknown | Self::Allowed => None,
        }
    }
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

fn listed(list: &[String], id: &str) -> bool {
    let bare = id.trim_end_matches('+');
    list.iter()
        .any(|entry| same(entry, id) || same(entry.trim_end_matches('+'), bare))
}

/// SPDX ids are letters, digits, `.`, `-` and `+`.
fn spdx_like(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
}

fn single(id: &str, allow: &[String], deny: &[String]) -> Verdict {
    if listed(deny, id) {
        return Verdict::Denied;
    }
    if listed(allow, id) {
        return Verdict::Allowed;
    }
    if !spdx_like(id) || id.eq_ignore_ascii_case("NOASSERTION") {
        return Verdict::Unknown;
    }
    if allow.is_empty() {
        Verdict::Allowed
    } else {
        Verdict::Review
    }
}

/// Tokens of an expression: `(`, `)` and words.
fn tokens(expression: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    for c in expression.chars() {
        match c {
            '(' | ')' => {
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
                out.push(c.to_string());
            }
            c if c.is_whitespace() => {
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
            }
            c => word.push(c),
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    out
}

struct Parser<'a> {
    tokens: Vec<String>,
    at: usize,
    allow: &'a [String],
    deny: &'a [String],
}

impl Parser<'_> {
    fn peek(&self) -> Option<&str> {
        self.tokens.get(self.at).map(String::as_str)
    }

    /// `or := and ("OR" and)*`: the best alternative.
    fn or(&mut self) -> Verdict {
        let mut best = self.and();
        while self.peek().is_some_and(|t| same(t, "OR")) {
            self.at += 1;
            let next = self.and();
            best = best_of(best, next);
        }
        best
    }

    /// `and := atom ("AND" atom)*`: the worst of them.
    fn and(&mut self) -> Verdict {
        let mut worst = self.atom();
        while self.peek().is_some_and(|t| same(t, "AND")) {
            self.at += 1;
            worst = worst.max(self.atom());
        }
        worst
    }

    /// `atom := "(" or ")" | id ("WITH" exception)?`.
    fn atom(&mut self) -> Verdict {
        match self.peek().map(str::to_owned) {
            Some(token) if token == "(" => {
                self.at += 1;
                let inner = self.or();
                if self.peek() == Some(")") {
                    self.at += 1;
                }
                inner
            }
            Some(token) if token == ")" => Verdict::Unknown,
            Some(id) => {
                self.at += 1;
                if self.peek().is_some_and(|t| same(t, "WITH")) {
                    self.at += 2;
                }
                single(&id, self.allow, self.deny)
            }
            None => Verdict::Unknown,
        }
    }
}

/// The better of two alternatives: an unknown one doesn't help (`MIT OR
/// custom` is as allowed as `MIT`), otherwise the least bad.
fn best_of(a: Verdict, b: Verdict) -> Verdict {
    match (a, b) {
        (Verdict::Unknown, other) | (other, Verdict::Unknown) => other,
        (a, b) => a.min(b),
    }
}

/// The verdict on one declared licence (an id or an expression).
pub(crate) fn verdict(licence: &str, allow: &[String], deny: &[String]) -> Verdict {
    let licence = licence.trim();
    if licence.is_empty() {
        return Verdict::Unknown;
    }
    // The whole string may itself be on a list (`Apache 2.0`, a name).
    if listed(deny, licence) {
        return Verdict::Denied;
    }
    let mut parser = Parser {
        tokens: tokens(licence),
        at: 0,
        allow,
        deny,
    };
    let verdict = parser.or();
    if parser.at < parser.tokens.len() {
        // Trailing words that aren't an expression: not an SPDX licence.
        return if listed(allow, licence) {
            Verdict::Allowed
        } else {
            Verdict::Unknown
        };
    }
    verdict
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn an_empty_policy_allows_known_ids_and_ignores_the_rest() {
        assert_eq!(verdict("MIT", &[], &[]), Verdict::Allowed);
        assert_eq!(
            verdict("SEE LICENSE IN LICENSE.txt", &[], &[]),
            Verdict::Unknown
        );
        assert_eq!(verdict("NOASSERTION", &[], &[]), Verdict::Unknown);
        assert_eq!(verdict("", &[], &[]), Verdict::Unknown);
    }

    #[test]
    fn the_deny_list_wins_and_the_allow_list_gates() {
        let deny = list(&["GPL-3.0-only", "AGPL-3.0-only"]);
        assert_eq!(verdict("gpl-3.0-only", &[], &deny), Verdict::Denied);
        let allow = list(&["MIT", "Apache-2.0"]);
        assert_eq!(verdict("MIT", &allow, &[]), Verdict::Allowed);
        assert_eq!(verdict("BSD-3-Clause", &allow, &[]), Verdict::Review);
        assert_eq!(verdict("GPL-3.0-only", &allow, &deny), Verdict::Denied);
    }

    #[test]
    fn or_takes_the_best_alternative_and_and_the_worst() {
        let deny = list(&["GPL-3.0-only"]);
        assert_eq!(verdict("MIT OR GPL-3.0-only", &[], &deny), Verdict::Allowed);
        assert_eq!(verdict("MIT AND GPL-3.0-only", &[], &deny), Verdict::Denied);
        assert_eq!(
            verdict("(MIT OR Apache-2.0) AND GPL-3.0-only", &[], &deny),
            Verdict::Denied
        );
        assert_eq!(
            verdict("GPL-3.0-only OR GPL-3.0-only", &[], &deny),
            Verdict::Denied
        );
    }

    #[test]
    fn exceptions_do_not_change_the_licence() {
        let deny = list(&["GPL-2.0-only"]);
        assert_eq!(
            verdict("GPL-2.0-only WITH Classpath-exception-2.0", &[], &deny),
            Verdict::Denied
        );
        assert_eq!(
            verdict(
                "GPL-2.0-only WITH Classpath-exception-2.0 OR MIT",
                &[],
                &deny
            ),
            Verdict::Allowed
        );
    }

    #[test]
    fn a_plus_matches_its_bare_id_in_the_list() {
        let deny = list(&["GPL-3.0+"]);
        assert_eq!(verdict("GPL-3.0", &[], &deny), Verdict::Denied);
    }

    #[test]
    fn only_denied_and_review_have_a_name() {
        assert_eq!(Verdict::Denied.as_str(), Some("denied"));
        assert_eq!(Verdict::Review.as_str(), Some("review"));
        assert_eq!(Verdict::Allowed.as_str(), None);
        assert_eq!(Verdict::Unknown.as_str(), None);
    }
}
