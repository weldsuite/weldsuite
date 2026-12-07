//! Per-recipient personalisation: a [`Rendered`] template plus one contact's
//! merge values and links becomes that contact's HTML and text.
//!
//! Rendering is strict (an undefined variable is an error, never an empty
//! hole) and HTML-escapes every value, so a contact named `<b>x</b>` cannot
//! inject markup. Build a [`Personalizer`] once per campaign and render it per
//! recipient; [`personalize`] is the one-shot form.

use minijinja::{Environment, Value};
use std::collections::BTreeMap;

use crate::merge::{self, MergeContext};
use crate::render::Rendered;

/// Why a message could not be personalised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonalizeError(pub String);

impl std::fmt::Display for PersonalizeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "could not personalise the message: {}", self.0)
    }
}

impl std::error::Error for PersonalizeError {}

impl From<minijinja::Error> for PersonalizeError {
    fn from(err: minijinja::Error) -> Self {
        Self(err.to_string())
    }
}

/// UTM parameters appended to tracked links (existing ones are kept).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Utm {
    pub source: Option<String>,
    pub medium: Option<String>,
    pub campaign: Option<String>,
    pub content: Option<String>,
    pub term: Option<String>,
}

/// `url` with the UTM parameters added, except those it already has. Only
/// `http` and `https` URLs are touched; the fragment and the existing query
/// are kept as they were.
#[must_use]
pub fn append_utm(url: &str, utm: &Utm) -> String {
    let Ok(mut parsed) = url::Url::parse(url) else {
        return url.to_owned();
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return url.to_owned();
    }
    let existing: Vec<String> = parsed.query_pairs().map(|(k, _)| k.into_owned()).collect();
    let mut query = parsed.query().unwrap_or("").to_owned();
    let pairs = [
        ("utm_source", &utm.source),
        ("utm_medium", &utm.medium),
        ("utm_campaign", &utm.campaign),
        ("utm_content", &utm.content),
        ("utm_term", &utm.term),
    ];
    let mut added = false;
    for (key, value) in pairs {
        let Some(value) = value.as_ref().filter(|v| !v.trim().is_empty()) else {
            continue;
        };
        if existing.iter().any(|k| k == key) {
            continue;
        }
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(key);
        query.push('=');
        query.extend(url::form_urlencoded::byte_serialize(
            value.trim().as_bytes(),
        ));
        added = true;
    }
    if added {
        parsed.set_query(Some(&query));
    }
    parsed.to_string()
}

/// The URLs one recipient's message uses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecipientLinks {
    /// Per link index: the click URL (`Urls::click`), or the original URL
    /// with UTM when click tracking is off ([`untracked_clicks`]).
    pub clicks: Vec<String>,
    pub unsubscribe: String,
    pub preferences: String,
    pub web_view: String,
    /// The open-pixel URL; `None` when open tracking is off.
    pub open_pixel: Option<String>,
}

impl RecipientLinks {
    /// Placeholder links for previews.
    #[must_use]
    pub fn sample(link_count: usize) -> Self {
        Self {
            clicks: (0..link_count)
                .map(|i| format!("https://links.example.eu/public/bound/c/sample/{i}"))
                .collect(),
            unsubscribe: "#".to_owned(),
            preferences: "#".to_owned(),
            web_view: "#".to_owned(),
            open_pixel: None,
        }
    }
}

/// The links as they are when click tracking is off: the original URLs, with
/// UTM when set.
#[must_use]
pub fn untracked_clicks(links: &[String], utm: Option<&Utm>) -> Vec<String> {
    links
        .iter()
        .map(|url| utm.map_or_else(|| url.clone(), |utm| append_utm(url, utm)))
        .collect()
}

fn links_value(links: &RecipientLinks) -> Value {
    let mut map = BTreeMap::new();
    map.insert("unsubscribe", Value::from(links.unsubscribe.as_str()));
    map.insert("preferences", Value::from(links.preferences.as_str()));
    map.insert("web_view", Value::from(links.web_view.as_str()));
    map.insert("l", Value::from(links.clicks.clone()));
    Value::from(map)
}

fn escape_attr(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn insert_pixel(html: &mut String, url: &str) {
    let pixel = format!(
        "<img src=\"{}\" width=\"1\" height=\"1\" alt=\"\" style=\"display:none;border:0;width:1px;height:1px;\" />",
        escape_attr(url)
    );
    match html.rfind("</body>") {
        Some(at) => html.insert_str(at, &pixel),
        None => html.push_str(&pixel),
    }
}

/// A template compiled once, rendered per recipient.
pub struct Personalizer {
    env: Environment<'static>,
}

impl Personalizer {
    /// Compiles the HTML and text of a template.
    ///
    /// # Errors
    ///
    /// When a body has a statement or a tag beyond the allowed variables and
    /// filters ([`merge::body_problems`]), or does not compile. The checks
    /// before scheduling find the same, so for a scheduled campaign this is a
    /// safety net; for a preview it is the guard.
    pub fn new(rendered: &Rendered) -> Result<Self, PersonalizeError> {
        for body in [&rendered.html, &rendered.text] {
            if let Some(problem) = merge::body_problems(body).first() {
                return Err(PersonalizeError(problem.english()));
            }
        }
        let mut env = merge::environment();
        env.add_template_owned("body.html", rendered.html.clone())?;
        env.add_template_owned("body.txt", rendered.text.clone())?;
        Ok(Self { env })
    }

    /// The recipient's `(html, text)`.
    ///
    /// # Errors
    ///
    /// On an undefined variable or a link index the recipient has no URL for.
    pub fn render(
        &self,
        ctx: &MergeContext,
        links: &RecipientLinks,
    ) -> Result<(String, String), PersonalizeError> {
        let context = ctx.to_value(links_value(links));
        let mut html = self
            .env
            .get_template("body.html")?
            .render(context.clone())?;
        let text = self.env.get_template("body.txt")?.render(context)?;
        if let Some(pixel) = &links.open_pixel {
            insert_pixel(&mut html, pixel);
        }
        Ok((html, text))
    }
}

/// One-shot [`Personalizer`]: the recipient's `(html, text)`.
///
/// # Errors
///
/// See [`Personalizer::new`] and [`Personalizer::render`].
pub fn personalize(
    rendered: &Rendered,
    ctx: &MergeContext,
    links: &RecipientLinks,
) -> Result<(String, String), PersonalizeError> {
    Personalizer::new(rendered)?.render(ctx, links)
}

/// The subject (or preheader) with the contact's values. Not HTML-escaped: it
/// is a header.
///
/// # Errors
///
/// On a template error or an undefined variable.
pub fn personalize_subject(subject: &str, ctx: &MergeContext) -> Result<String, PersonalizeError> {
    let env = merge::environment();
    let context = ctx.to_value(links_value(&RecipientLinks::sample(0)));
    Ok(env.render_named_str("subject.txt", subject, context)?)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;
    use crate::document::{Align, Block, BlockKind, ButtonProps, Document, TextProps};
    use crate::render::{RenderInput, render};

    fn template() -> Rendered {
        let document = Document {
            blocks: vec![
                Block::new(
                    "t",
                    BlockKind::Text(TextProps {
                        html: "<p>Hi {{ contact.first_name | default(\"there\") }} from {{ workspace.name }}</p>".into(),
                        align: Align::Left,
                    }),
                ),
                Block::new(
                    "b",
                    BlockKind::Button(ButtonProps {
                        label: "Go".into(),
                        href: "https://example.com/a?x=1&y=2".into(),
                        ..ButtonProps::default()
                    }),
                ),
            ],
            ..Document::default()
        };
        let mut input = RenderInput::new(&document);
        input.footer.postal_address = "Main street 1".into();
        input.web_view_link = true;
        render(&input).unwrap()
    }

    fn links(rendered: &Rendered) -> RecipientLinks {
        RecipientLinks {
            clicks: rendered
                .links
                .iter()
                .enumerate()
                .map(|(i, _)| format!("https://l.example.eu/public/bound/c/ws.s.{i}.sig"))
                .collect(),
            unsubscribe: "https://l.example.eu/unsubscribe/TOK".into(),
            preferences: "https://l.example.eu/preferences/TOK".into(),
            web_view: "https://l.example.eu/public/bound/v/TOK".into(),
            open_pixel: Some("https://l.example.eu/public/bound/o/TOK".into()),
        }
    }

    #[test]
    fn fills_in_values_and_links() {
        let rendered = template();
        let ctx = MergeContext::sample("Acme", "Subject");
        let (html, text) = personalize(&rendered, &ctx, &links(&rendered)).unwrap();
        assert!(html.contains("Hi Alex from Acme"), "{html}");
        assert!(html.contains("ws.s.0.sig"));
        assert!(html.contains("unsubscribe&#x2f;TOK"), "{html}");
        assert!(!html.contains("{{"), "{html}");
        assert!(text.contains("Hi Alex from Acme"), "{text}");
        assert!(
            text.contains("Unsubscribe (https://l.example.eu/unsubscribe/TOK)"),
            "{text}"
        );
        assert!(
            text.contains("Go (https://l.example.eu/public/bound/c/ws.s.0.sig)"),
            "{text}"
        );
        assert!(!text.contains("{{"));
    }

    #[test]
    fn default_applies_to_empty_first_name() {
        let rendered = template();
        let mut ctx = MergeContext::sample("Acme", "Subject");
        ctx.contact.first_name = String::new();
        let (html, _) = personalize(&rendered, &ctx, &links(&rendered)).unwrap();
        assert!(html.contains("Hi there from Acme"), "{html}");
    }

    #[test]
    fn values_are_html_escaped_in_html_only() {
        let rendered = template();
        let mut ctx = MergeContext::sample("Acme <b>&</b>", "Subject");
        ctx.contact.first_name = "<script>x</script>".into();
        let (html, text) = personalize(&rendered, &ctx, &links(&rendered)).unwrap();
        assert!(!html.contains("<script>x"), "{html}");
        assert!(html.contains("&lt;script&gt;"), "{html}");
        assert!(text.contains("<script>x</script>"), "{text}");
    }

    #[test]
    fn open_pixel_goes_before_body_end() {
        let rendered = template();
        let ctx = MergeContext::sample("Acme", "S");
        let (html, _) = personalize(&rendered, &ctx, &links(&rendered)).unwrap();
        let pixel = html.find("public/bound/o/TOK").unwrap();
        assert!(pixel < html.rfind("</body>").unwrap());
        let mut without = links(&rendered);
        without.open_pixel = None;
        let (html, _) = personalize(&rendered, &ctx, &without).unwrap();
        assert!(!html.contains("bound/o/"));
    }

    fn rendered_text(html: &str) -> Rendered {
        let document = Document {
            blocks: vec![Block::new(
                "t",
                BlockKind::Text(TextProps {
                    html: html.into(),
                    align: Align::Left,
                }),
            )],
            ..Document::default()
        };
        let mut input = RenderInput::new(&document);
        input.footer.postal_address = "Main street 1".into();
        render(&input).unwrap()
    }

    #[test]
    fn a_body_may_not_loop_or_skip_the_escaping() {
        for html in [
            "<p>{% for a in range(100000) %}{% for b in range(100000) %}x{% endfor %}{% endfor %}</p>",
            "<p>{# a comment #}</p>",
            r#"<p>{{ "<a href=javascript:alert(1)>x</a>" | safe }}</p>"#,
            "<p>{{ contact.first_name | safe }}</p>",
            "<p>{{ contact.first_name ~ contact.email }}</p>",
        ] {
            let rendered = rendered_text(html);
            assert!(Personalizer::new(&rendered).is_err(), "{html}");
        }
        assert!(
            Personalizer::new(&rendered_text("<p>{{ contact.first_name | upper }}</p>")).is_ok()
        );
    }

    #[test]
    fn the_environment_has_only_the_allowed_filters() {
        let env = merge::environment();
        let ctx = MergeContext::sample("Acme", "S").to_value(Value::UNDEFINED);
        for template in [
            "{{ contact.first_name | safe }}",
            "{{ range(3) }}",
            "{{ contact.first_name | escape }}",
        ] {
            assert!(
                env.render_named_str("t.html", template, ctx.clone())
                    .is_err(),
                "{template}"
            );
        }
        let out = env
            .render_named_str(
                "t.html",
                "{{ contact.first_name | upper }} {{ contact.last_name | lower }} {{ workspace.name | title }}",
                ctx,
            )
            .unwrap();
        assert_eq!(out, "ALEX example Acme");
    }

    #[test]
    fn missing_link_index_is_an_error() {
        let rendered = template();
        let ctx = MergeContext::sample("Acme", "S");
        let mut short = links(&rendered);
        short.clicks.clear();
        assert!(personalize(&rendered, &ctx, &short).is_err());
    }

    #[test]
    fn subject_is_personalised_without_escaping() {
        let mut ctx = MergeContext::sample("Acme & Co", "S");
        ctx.contact.first_name = String::new();
        let out = personalize_subject(
            "{{ contact.first_name | default(\"Friend\") }}, news from {{ workspace.name }}",
            &ctx,
        )
        .unwrap();
        assert_eq!(out, "Friend, news from Acme & Co");
        assert!(personalize_subject("{{ nope }}", &ctx).is_err());
    }

    #[test]
    fn utm_keeps_existing_params() {
        let utm = Utm {
            source: Some("weldbound".into()),
            medium: Some("email".into()),
            campaign: Some("Spring Sale".into()),
            ..Utm::default()
        };
        let out = append_utm("https://example.com/p?a=1&utm_source=mine#frag", &utm);
        assert_eq!(
            out,
            "https://example.com/p?a=1&utm_source=mine&utm_medium=email&utm_campaign=Spring+Sale#frag"
        );
        assert_eq!(
            append_utm("https://example.com/", &utm),
            "https://example.com/?utm_source=weldbound&utm_medium=email&utm_campaign=Spring+Sale"
        );
        assert_eq!(append_utm("mailto:a@b.co", &utm), "mailto:a@b.co");
        assert_eq!(append_utm("not a url", &utm), "not a url");
        let full = Utm {
            source: Some("a".into()),
            medium: Some("b".into()),
            campaign: Some("c".into()),
            content: Some("d".into()),
            term: Some("e".into()),
        };
        assert!(append_utm("https://x.co", &full).contains("utm_term=e"));
    }

    #[test]
    fn untracked_links_use_the_original_urls() {
        let urls = vec!["https://a.co/".to_owned()];
        assert_eq!(untracked_clicks(&urls, None), urls);
        let utm = Utm {
            source: Some("s".into()),
            ..Utm::default()
        };
        assert_eq!(
            untracked_clicks(&urls, Some(&utm)),
            vec!["https://a.co/?utm_source=s"]
        );
    }
}
