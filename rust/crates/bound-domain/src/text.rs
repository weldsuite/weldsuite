//! Text the server shows a person, kept as a message id plus arguments until
//! the request's language is known (the send checks, the pause and failure
//! reasons). The id names a string of `server-bound.ts` (`bound.<id>`), read
//! with `weldsuite_i18n`; an argument is plain text or another message (a
//! check that wraps a merge-tag problem).

use weldsuite_i18n::{fill, lookup};

pub use weldsuite_i18n::Locale;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Arg {
    Text(String),
    Message(Box<Msg>),
}

/// A message id and its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Msg {
    id: &'static str,
    args: Vec<(&'static str, Arg)>,
}

impl Msg {
    /// The message `bound.<id>` (`checks.subjectMissing`).
    #[must_use]
    pub fn new(id: &'static str) -> Self {
        Self {
            id,
            args: Vec::new(),
        }
    }

    /// Text that has no translation (a parser's own wording, a member's
    /// words): rendered as it is in every language.
    #[must_use]
    pub fn text(text: impl Into<String>) -> Self {
        let text: String = text.into();
        Self::new("").arg("text", &text)
    }

    /// Adds a `{name}` argument.
    #[must_use]
    pub fn arg(mut self, name: &'static str, value: &impl ToString) -> Self {
        self.args.push((name, Arg::Text(value.to_string())));
        self
    }

    /// Adds a `{name}` argument that is itself a message, rendered in the
    /// same language.
    #[must_use]
    pub fn nested(mut self, name: &'static str, value: Self) -> Self {
        self.args.push((name, Arg::Message(Box::new(value))));
        self
    }

    /// The message in `locale`: English when the language lacks the string,
    /// the id when English lacks it too.
    #[must_use]
    pub fn render(&self, locale: Locale) -> String {
        let rendered: Vec<(&str, String)> = self
            .args
            .iter()
            .map(|(name, arg)| {
                let text = match arg {
                    Arg::Text(text) => text.clone(),
                    Arg::Message(message) => message.render(locale),
                };
                (*name, text)
            })
            .collect();
        if self.id.is_empty() {
            return rendered
                .into_iter()
                .find_map(|(name, text)| (name == "text").then_some(text))
                .unwrap_or_default();
        }
        let key = format!("bound.{}", self.id);
        let template = lookup(locale, &key).unwrap_or(&key);
        let args: Vec<(&str, &str)> = rendered
            .iter()
            .map(|(name, text)| (*name, text.as_str()))
            .collect();
        fill(template, &args)
    }

    /// The message in English.
    #[must_use]
    pub fn english(&self) -> String {
        self.render(Locale::EN)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_text_is_the_same_in_every_language() {
        let msg = Msg::text("Not {translated}");
        for locale in Locale::all() {
            assert_eq!(msg.render(locale), "Not {translated}");
        }
    }

    #[test]
    fn a_missing_id_shows_the_id() {
        assert_eq!(Msg::new("checks.nope").english(), "bound.checks.nope");
    }
}
