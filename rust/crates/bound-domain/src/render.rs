//! Rendering a block document to an email-safe HTML and plain-text
//! *template* (document -> MJML -> HTML with `mrml`).
//!
//! The output is not final. Merge tags stay as minijinja expressions
//! (`{{ contact.first_name }}`), and every trackable link (`http`/`https`,
//! not the special `links.*` ones) is replaced by the placeholder
//! `{{ links.l[N] }}`, N being the position of the URL among the distinct
//! tracked URLs in order of first appearance (also listed in
//! [`Rendered::links`]). [`crate::personalize`] fills the template in per
//! recipient. The mandatory footer (unsubscribe, preferences, postal address,
//! optional text) is always appended, whether or not the document has a footer
//! block. No external fonts, icons or scripts are referenced.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    reason = "markup is built with format!"
)]

use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;

use crate::document::{
    Align, Block, BlockKind, Document, Issue, Settings, is_css_color, sanitize_html_block,
    sanitize_inline_html, validate,
};

/// Gmail clips a message above 102 KB; the warning comes a little earlier.
pub const GMAIL_CLIP_BYTES: usize = 100 * 1024;

/// The sender details every message carries.
#[derive(Debug, Clone)]
pub struct Footer {
    pub postal_address: String,
    pub footer_text: Option<String>,
    pub align: Align,
}

impl Default for Footer {
    fn default() -> Self {
        Self {
            postal_address: String::new(),
            footer_text: None,
            align: Align::Center,
        }
    }
}

/// The workspace's brand. `color` tints the footer links; `logo_url` is for
/// the pages around the message and is not drawn into it.
#[derive(Debug, Clone, Default)]
pub struct Brand {
    pub logo_url: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RenderInput<'a> {
    pub document: &'a Document,
    pub subject: String,
    pub preheader: Option<String>,
    pub footer: Footer,
    pub brand: Brand,
    /// Put a "View in browser" link above the message.
    pub web_view_link: bool,
    /// `en`, `nl`, `es` or `fr` (anything else is English): the language of
    /// the footer's own words.
    pub locale: String,
}

impl<'a> RenderInput<'a> {
    #[must_use]
    pub fn new(document: &'a Document) -> Self {
        Self {
            document,
            subject: String::new(),
            preheader: None,
            footer: Footer::default(),
            brand: Brand::default(),
            web_view_link: false,
            locale: "en".to_owned(),
        }
    }
}

/// The template: HTML and plain text with merge tags and link placeholders.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rendered {
    pub html: String,
    pub text: String,
    /// The tracked URLs; index N is `{{ links.l[N] }}` in `html` and `text`.
    pub links: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenderError {
    /// The document does not validate.
    Invalid(Vec<Issue>),
    /// The MJML renderer refused the generated markup.
    Mjml(String),
}

impl std::fmt::Display for RenderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(issues) => {
                write!(f, "invalid document: ")?;
                for (i, issue) in issues.iter().enumerate() {
                    if i > 0 {
                        write!(f, "; ")?;
                    }
                    write!(f, "{issue}")?;
                }
                Ok(())
            }
            Self::Mjml(message) => write!(f, "could not render the message: {message}"),
        }
    }
}

impl std::error::Error for RenderError {}

/// The footer's own words.
struct Labels {
    reason: &'static str,
    unsubscribe: &'static str,
    preferences: &'static str,
    web_view: &'static str,
}

fn labels(locale: &str) -> Labels {
    match locale.split(['-', '_']).next().unwrap_or("en") {
        "nl" => Labels {
            reason: "Je ontvangt deze e-mail omdat je je hebt aangemeld voor updates van {{ workspace.name }}.",
            unsubscribe: "Uitschrijven",
            preferences: "Voorkeuren beheren",
            web_view: "Bekijk in browser",
        },
        "es" => Labels {
            reason: "Recibes este correo porque te suscribiste a las novedades de {{ workspace.name }}.",
            unsubscribe: "Cancelar suscripción",
            preferences: "Gestionar tus preferencias",
            web_view: "Ver en el navegador",
        },
        "fr" => Labels {
            reason: "Vous recevez cet e-mail parce que vous vous êtes abonné aux actualités de {{ workspace.name }}.",
            unsubscribe: "Se désabonner",
            preferences: "Gérer vos préférences",
            web_view: "Afficher dans le navigateur",
        },
        _ => Labels {
            reason: "You are receiving this email because you subscribed to updates from {{ workspace.name }}.",
            unsubscribe: "Unsubscribe",
            preferences: "Manage your preferences",
            web_view: "View in browser",
        },
    }
}

fn esc_text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn esc_attr(value: &str) -> String {
    esc_text(value).replace('"', "&quot;")
}

/// Plain text to HTML paragraphs: blank lines split paragraphs, newlines
/// become `<br />`.
fn paragraphs(value: &str, style: &str) -> String {
    value
        .replace("\r\n", "\n")
        .split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|p| {
            format!(
                "<p style=\"{style}\">{}</p>",
                esc_text(p).replace('\n', "<br />")
            )
        })
        .collect()
}

fn heading_size(level: u8) -> u32 {
    match level {
        1 => 28,
        2 => 22,
        _ => 18,
    }
}

fn link_attr(href: Option<&String>) -> String {
    match href {
        Some(href) if !href.trim().is_empty() => format!(" href=\"{}\"", esc_attr(href.trim())),
        _ => String::new(),
    }
}

/// One block as MJML for inside a column, `None` for blocks that draw
/// nothing there (the footer block).
fn block_mjml(block: &Block, warnings: &mut Vec<String>) -> Option<String> {
    Some(match &block.kind {
        BlockKind::Logo(p) => format!(
            "<mj-image src=\"{}\" alt=\"{}\" width=\"{}px\" align=\"{}\" padding=\"16px 0\"{} />",
            esc_attr(p.src.trim()),
            esc_attr(&p.alt),
            p.width,
            p.align.as_str(),
            link_attr(p.href.as_ref())
        ),
        BlockKind::Heading(p) => {
            let color = p
                .color
                .as_ref()
                .map(|c| format!(" color=\"{}\"", esc_attr(c)))
                .unwrap_or_default();
            format!(
                "<mj-text align=\"{}\" padding=\"12px 0\" font-size=\"{}px\" font-weight=\"bold\" line-height=\"1.3\"{color}><h{l} style=\"margin:0;font-size:inherit;font-weight:inherit;line-height:inherit;\">{}</h{l}></mj-text>",
                p.align.as_str(),
                heading_size(p.level),
                esc_text(&p.text),
                l = p.level
            )
        }
        BlockKind::Text(p) => format!(
            "<mj-text align=\"{}\" padding=\"8px 0\">{}</mj-text>",
            p.align.as_str(),
            sanitize_inline_html(&p.html)
        ),
        BlockKind::Image(p) => {
            if p.alt.trim().is_empty() {
                warnings.push("An image has no alt text".to_owned());
            }
            let width = p
                .width
                .map(|w| format!(" width=\"{w}px\""))
                .unwrap_or_default();
            format!(
                "<mj-image src=\"{}\" alt=\"{}\" align=\"{}\" padding=\"8px 0\"{width}{} />",
                esc_attr(p.src.trim()),
                esc_attr(&p.alt),
                p.align.as_str(),
                link_attr(p.href.as_ref())
            )
        }
        BlockKind::Button(p) => format!(
            "<mj-button href=\"{}\" background-color=\"{}\" color=\"{}\" border-radius=\"{}px\" align=\"{}\" padding=\"12px 0\" inner-padding=\"12px 24px\" font-size=\"16px\" font-weight=\"bold\">{}</mj-button>",
            esc_attr(p.href.trim()),
            esc_attr(&p.background_color),
            esc_attr(&p.text_color),
            p.radius,
            p.align.as_str(),
            esc_text(&p.label)
        ),
        BlockKind::Divider(p) => format!(
            "<mj-divider border-color=\"{}\" border-width=\"{}px\" border-style=\"solid\" padding=\"16px 0\" />",
            esc_attr(&p.color),
            p.thickness
        ),
        BlockKind::Spacer(p) => format!("<mj-spacer height=\"{}px\" />", p.height),
        BlockKind::Social(p) => {
            if p.links.is_empty() {
                return None;
            }
            let links: Vec<String> = p
                .links
                .iter()
                .map(|l| {
                    format!(
                        "<a href=\"{}\">{}</a>",
                        esc_attr(l.url.trim()),
                        l.network.label()
                    )
                })
                .collect();
            format!(
                "<mj-text align=\"{}\" padding=\"8px 0\">{}</mj-text>",
                p.align.as_str(),
                links.join(" &#183; ")
            )
        }
        BlockKind::Html(p) => format!(
            "<mj-text padding=\"0\">{}</mj-text>",
            sanitize_html_block(&p.html)
        ),
        BlockKind::Columns(_) | BlockKind::Footer(_) => return None,
    })
}

fn section(settings: &Settings, inner: &str) -> String {
    format!(
        "<mj-section background-color=\"{}\" padding=\"0 24px\">{inner}</mj-section>",
        esc_attr(&settings.content_background)
    )
}

fn body_mjml(input: &RenderInput<'_>, warnings: &mut Vec<String>) -> String {
    let doc = input.document;
    let s = &doc.settings;
    let l = labels(&input.locale);
    let mut body = String::new();

    if input.web_view_link {
        body.push_str(&format!(
            "<mj-section background-color=\"{}\" padding=\"12px 0 8px\"><mj-column><mj-text align=\"center\" font-size=\"12px\" color=\"#6b7280\"><a href=\"{{{{ links.web_view }}}}\" style=\"color:#6b7280;text-decoration:underline;\">{}</a></mj-text></mj-column></mj-section>",
            esc_attr(&s.background_color),
            l.web_view
        ));
    }
    // A little air above the first block.
    body.push_str(&section(
        s,
        "<mj-column padding=\"0\"><mj-spacer height=\"16px\" /></mj-column>",
    ));

    let mut footer_text: Vec<String> = Vec::new();
    let mut footer_align = input.footer.align;
    for block in &doc.blocks {
        match &block.kind {
            BlockKind::Columns(props) => {
                let mut columns = String::new();
                for column in &props.columns {
                    let inner: String = column
                        .blocks
                        .iter()
                        .filter_map(|b| block_mjml(b, warnings))
                        .collect();
                    columns.push_str(&format!("<mj-column padding=\"0 8px\">{inner}</mj-column>"));
                }
                body.push_str(&section(s, &columns));
            }
            BlockKind::Footer(props) => {
                if let Some(text) = props.text.as_ref().filter(|t| !t.trim().is_empty()) {
                    footer_text.push(text.clone());
                }
                footer_align = props.align;
            }
            _ => {
                if let Some(inner) = block_mjml(block, warnings) {
                    body.push_str(&section(
                        s,
                        &format!("<mj-column padding=\"0\">{inner}</mj-column>"),
                    ));
                }
            }
        }
    }

    // The mandatory footer.
    let muted = "margin:0 0 8px;";
    let link_color = input
        .brand
        .color
        .as_deref()
        .filter(|c| is_css_color(c))
        .unwrap_or("#6b7280");
    let anchor_style = format!("color:{};text-decoration:underline;", esc_attr(link_color));
    let mut footer = String::new();
    if let Some(text) = input
        .footer
        .footer_text
        .as_ref()
        .filter(|t| !t.trim().is_empty())
    {
        footer.push_str(&paragraphs(text, muted));
    }
    for text in &footer_text {
        footer.push_str(&paragraphs(text, muted));
    }
    footer.push_str(&format!("<p style=\"{muted}\">{}</p>", esc_text(l.reason)));
    if input.footer.postal_address.trim().is_empty() {
        warnings.push("The footer has no postal address".to_owned());
    } else {
        footer.push_str(&paragraphs(&input.footer.postal_address, muted));
    }
    footer.push_str(&format!(
        "<p style=\"{muted}\"><a href=\"{{{{ links.unsubscribe }}}}\" style=\"{anchor_style}\">{}</a> &#183; <a href=\"{{{{ links.preferences }}}}\" style=\"{anchor_style}\">{}</a></p>",
        l.unsubscribe, l.preferences
    ));
    body.push_str(&section(
        s,
        &format!(
            "<mj-column padding=\"0\"><mj-divider border-color=\"#e5e7eb\" border-width=\"1px\" padding=\"16px 0\" /><mj-text align=\"{}\" font-size=\"12px\" line-height=\"1.5\" color=\"#6b7280\" padding=\"0 0 24px\">{footer}</mj-text></mj-column>",
            footer_align.as_str()
        ),
    ));
    body
}

fn mjml(input: &RenderInput<'_>, warnings: &mut Vec<String>) -> String {
    let s = &input.document.settings;
    let preview = input
        .preheader
        .as_ref()
        .filter(|p| !p.trim().is_empty())
        .map(|p| format!("<mj-preview>{}</mj-preview>", esc_text(p.trim())))
        .unwrap_or_default();
    format!(
        "<mjml lang=\"{lang}\"><mj-head><mj-title>{title}</mj-title>{preview}<mj-attributes><mj-all font-family=\"{font}\" padding=\"0\" /><mj-text color=\"{text}\" font-size=\"16px\" line-height=\"1.5\" /><mj-button font-size=\"16px\" /></mj-attributes></mj-head><mj-body width=\"{width}px\" background-color=\"{bg}\">{body}</mj-body></mjml>",
        lang = esc_attr(input.locale.split(['-', '_']).next().unwrap_or("en")),
        title = esc_text(&input.subject),
        font = esc_attr(&s.font_family),
        text = esc_attr(&s.text_color),
        width = s.content_width,
        bg = esc_attr(&s.background_color),
        body = body_mjml(input, warnings),
    )
}

static ANCHOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<a(?:[ \t\r\n][^>]*)?>").expect("static regex"));
static HREF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"href="([^"]*)""#).expect("static regex"));

fn unescape_attr(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Replaces tracked hrefs by placeholders (collecting the URLs) and gives
/// anchors without a style the document's link colour.
fn rewrite_links(html: &str, link_color: &str) -> (String, Vec<String>) {
    let mut links: Vec<String> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let color = esc_attr(link_color);
    let out = ANCHOR.replace_all(html, |caps: &regex::Captures<'_>| {
        let mut tag = caps[0].to_owned();
        if let Some(href) = HREF.captures(&tag) {
            let url = unescape_attr(&href[1]);
            let lower = url.trim().to_ascii_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") {
                let url = url.trim().to_owned();
                let next = links.len();
                let n = *index.entry(url.clone()).or_insert_with(|| {
                    links.push(url);
                    next
                });
                let whole = href[0].to_owned();
                tag = tag.replacen(&whole, &format!("href=\"{{{{ links.l[{n}] }}}}\""), 1);
            }
        }
        if !tag.contains(" style=") {
            tag = format!("{} style=\"color:{color};\">", tag.trim_end_matches('>'));
        }
        tag
    });
    (out.into_owned(), links)
}

// ---------------------------------------------------------------------------
// Plain text

static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)<!--.*?-->|<style[^>]*>.*?</style>|<head>.*?</head>|<[^>]*>|[^<]+")
        .expect("static regex")
});
static PREVIEW_DIV: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?s)<div style="display:none[^>]*>.*?</div>"#).expect("static regex")
});
static NUMERIC_ENTITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&#([xX]?)([0-9a-fA-F]{1,6});").expect("static regex"));
static BLANKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").expect("static regex"));

fn decode_entities(text: &str) -> String {
    let numeric = NUMERIC_ENTITY.replace_all(text, |caps: &regex::Captures<'_>| {
        let radix = if caps[1].is_empty() { 10 } else { 16 };
        u32::from_str_radix(&caps[2], radix)
            .ok()
            .and_then(char::from_u32)
            .map_or_else(|| caps[0].to_owned(), String::from)
    });
    numeric
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}

fn ensure_newlines(out: &mut String, count: usize) {
    if out.is_empty() {
        return;
    }
    let have = out.chars().rev().take_while(|c| *c == '\n').count();
    for _ in have..count {
        out.push('\n');
    }
}

/// Plain text from the template HTML: links as `label (url)`, blocks on
/// their own lines. The link URLs are still the placeholders.
fn html_to_text(html: &str) -> String {
    let html = PREVIEW_DIV.replace_all(html, "");
    let mut out = String::new();
    let mut anchor: Option<(usize, String)> = None;
    for token in TOKEN.find_iter(&html) {
        let token = token.as_str();
        if token.starts_with("<!--") || token.starts_with("<style") || token.starts_with("<head") {
            continue;
        }
        if let Some(tag) = token.strip_prefix('<') {
            let name = tag
                .trim_start_matches('/')
                .split(|c: char| c.is_whitespace() || c == '>' || c == '/')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            let closing = tag.starts_with('/');
            match (name.as_str(), closing) {
                ("a", false) => {
                    let href = HREF.captures(token).map(|c| decode_entities(&c[1]));
                    anchor = href.map(|h| (out.len(), h));
                }
                ("a", true) => {
                    if let Some((start, href)) = anchor.take() {
                        let label = out[start..].trim().to_owned();
                        out.truncate(start);
                        if label.is_empty() {
                            out.push_str(&href);
                        } else if label == href || href == "#" {
                            out.push_str(&label);
                        } else {
                            out.push_str(&format!("{label} ({href})"));
                        }
                    }
                }
                ("br", _) => out.push('\n'),
                ("li", false) => {
                    ensure_newlines(&mut out, 1);
                    out.push_str("- ");
                }
                ("li" | "tr" | "div", true) => ensure_newlines(&mut out, 1),
                ("p" | "table" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "ul" | "ol", true) => {
                    ensure_newlines(&mut out, 2);
                }
                ("td" | "th", true) => {
                    if !out.is_empty() && !out.ends_with(char::is_whitespace) {
                        out.push(' ');
                    }
                }
                ("hr", _) => {
                    ensure_newlines(&mut out, 2);
                    out.push_str("---");
                    ensure_newlines(&mut out, 2);
                }
                _ => {}
            }
            continue;
        }
        let decoded = decode_entities(token);
        let mut previous_space = out.is_empty() || out.ends_with(char::is_whitespace);
        for ch in decoded.chars() {
            if ch.is_whitespace() {
                if !previous_space {
                    out.push(' ');
                    previous_space = true;
                }
            } else {
                out.push(ch);
                previous_space = false;
            }
        }
    }
    let lines: Vec<&str> = out.lines().map(str::trim).collect();
    let joined = lines.join("\n");
    BLANKS.replace_all(&joined, "\n\n").trim().to_owned()
}

/// Renders the document to the template.
///
/// # Errors
///
/// [`RenderError::Invalid`] when the document does not validate,
/// [`RenderError::Mjml`] when the renderer refuses the markup.
pub fn render(input: &RenderInput<'_>) -> Result<Rendered, RenderError> {
    validate(input.document).map_err(RenderError::Invalid)?;
    let mut warnings = Vec::new();
    let source = mjml(input, &mut warnings);
    let parsed = mrml::parse(&source).map_err(|err| RenderError::Mjml(err.to_string()))?;
    let options = mrml::prelude::render::RenderOptions {
        disable_comments: true,
        fonts: HashMap::new(),
        ..mrml::prelude::render::RenderOptions::default()
    };
    let html = parsed
        .element
        .render(&options)
        .map_err(|err| RenderError::Mjml(err.to_string()))?;
    let (html, links) = rewrite_links(&html, &input.document.settings.link_color);
    let text = html_to_text(&html);
    if html.len() > GMAIL_CLIP_BYTES {
        warnings.push(format!(
            "The message is {} KB; Gmail clips messages above 102 KB",
            html.len() / 1024
        ));
    }
    warnings.dedup();
    Ok(Rendered {
        html,
        text,
        links,
        warnings,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;
    use crate::document::{
        ButtonProps, Column, ColumnsProps, DividerProps, FooterProps, HeadingProps, HtmlProps,
        ImageProps, LogoProps, Network, SocialLink, SocialProps, SpacerProps, TextProps,
    };

    fn input(document: &Document) -> RenderInput<'_> {
        let mut input = RenderInput::new(document);
        input.subject = "Hello {{ contact.first_name }}".to_owned();
        input.preheader = Some("A short preview".to_owned());
        input.footer.postal_address = "Example BV\nMainstreet 1\n1000 AA Amsterdam".to_owned();
        input
    }

    fn text_block(id: &str, html: &str) -> Block {
        Block::new(
            id,
            BlockKind::Text(TextProps {
                html: html.to_owned(),
                align: Align::Left,
            }),
        )
    }

    fn button(id: &str, href: &str) -> Block {
        Block::new(
            id,
            BlockKind::Button(ButtonProps {
                label: "Read more".to_owned(),
                href: href.to_owned(),
                ..ButtonProps::default()
            }),
        )
    }

    fn every_block() -> Document {
        let image = |id: &str| {
            Block::new(
                id,
                BlockKind::Image(ImageProps {
                    src: "https://cdn.example.eu/a.png".into(),
                    alt: "A".into(),
                    width: Some(300),
                    align: Align::Center,
                    href: Some("https://example.com/image".into()),
                }),
            )
        };
        Document {
            blocks: vec![
                Block::new(
                    "logo",
                    BlockKind::Logo(LogoProps {
                        src: "https://cdn.example.eu/logo.png".into(),
                        alt: "Logo".into(),
                        ..LogoProps::default()
                    }),
                ),
                Block::new(
                    "h",
                    BlockKind::Heading(HeadingProps {
                        text: "Hi {{ contact.first_name | default(\"there\") }} & welcome".into(),
                        level: 1,
                        align: Align::Left,
                        color: Some("#111111".into()),
                    }),
                ),
                text_block(
                    "t",
                    "<p>Hello <strong>world</strong><br>second line <a href=\"https://example.com/a?x=1&y=2\">a link</a></p><ul><li>one</li><li>two</li></ul>",
                ),
                image("img"),
                button("btn", "https://example.com/buy"),
                Block::new("div", BlockKind::Divider(DividerProps::default())),
                Block::new("sp", BlockKind::Spacer(SpacerProps { height: 20 })),
                Block::new(
                    "cols",
                    BlockKind::Columns(ColumnsProps {
                        columns: vec![
                            Column {
                                blocks: vec![text_block("c1", "<p>Left</p>"), button("cb", "https://example.com/left")],
                            },
                            Column {
                                blocks: vec![image("c2")],
                            },
                        ],
                    }),
                ),
                Block::new(
                    "soc",
                    BlockKind::Social(SocialProps {
                        links: vec![
                            SocialLink {
                                network: Network::Linkedin,
                                url: "https://linkedin.com/company/x".into(),
                            },
                            SocialLink {
                                network: Network::Website,
                                url: "https://example.com".into(),
                            },
                        ],
                        align: Align::Center,
                    }),
                ),
                Block::new(
                    "raw",
                    BlockKind::Html(HtmlProps {
                        html: "<table width=\"100%\"><tr><td style=\"color:#ff0000\">Raw <a href=\"https://example.com/raw\">link</a></td></tr></table><script>alert(1)</script>".into(),
                    }),
                ),
                Block::new(
                    "foot",
                    BlockKind::Footer(FooterProps {
                        text: Some("Extra footer words".into()),
                        align: Align::Center,
                    }),
                ),
            ],
            ..Document::default()
        }
    }

    #[test]
    fn every_block_type_renders_without_mjml_tags() {
        let document = every_block();
        let rendered = render(&input(&document)).unwrap();
        assert!(rendered.html.len() > 100);
        assert!(!rendered.html.contains("<mj-"), "{}", rendered.html);
        assert!(rendered.text.len() > 20);
        assert!(!rendered.html.contains("<script"));
        for needle in [
            "https://cdn.example.eu/logo.png",
            "welcome",
            "<strong>world</strong>",
            "Read more",
            "Left",
            "LinkedIn",
            "Raw",
            "Extra footer words",
            "A short preview",
            "Mainstreet 1",
        ] {
            assert!(rendered.html.contains(needle), "{needle}");
        }
        // Merge tags stay as expressions, quotes untouched.
        assert!(
            rendered
                .html
                .contains("{{ contact.first_name | default(\"there\") }}")
        );
        assert!(
            rendered
                .html
                .contains("<title>Hello {{ contact.first_name }}</title>")
        );
    }

    #[test]
    fn each_block_renders_alone() {
        let full = every_block();
        for block in &full.blocks {
            let document = Document {
                blocks: vec![block.clone()],
                ..Document::default()
            };
            let rendered = render(&input(&document))
                .unwrap_or_else(|e| panic!("{}: {e}", block.kind.type_name()));
            assert!(rendered.html.len() > 100);
            assert!(
                !rendered.html.contains("<mj-"),
                "{}",
                block.kind.type_name()
            );
        }
    }

    #[test]
    fn footer_is_always_present() {
        let empty = Document::default();
        let rendered = render(&input(&empty)).unwrap();
        assert!(rendered.html.contains("{{ links.unsubscribe }}"));
        assert!(rendered.html.contains("{{ links.preferences }}"));
        assert!(rendered.html.contains("Amsterdam"));
        assert!(rendered.html.contains("{{ workspace.name }}"));
        assert!(
            rendered
                .text
                .contains("Unsubscribe ({{ links.unsubscribe }})"),
            "{}",
            rendered.text
        );
        assert!(
            rendered
                .text
                .contains("Manage your preferences ({{ links.preferences }})"),
            "{}",
            rendered.text
        );
        assert!(rendered.text.contains("Amsterdam"));
    }

    #[test]
    fn footer_text_and_missing_address() {
        let document = Document {
            blocks: vec![text_block("t", "<p>x</p>")],
            ..Document::default()
        };
        let mut input = RenderInput::new(&document);
        input.footer.footer_text = Some("Company reg 123".to_owned());
        let rendered = render(&input).unwrap();
        assert!(rendered.html.contains("Company reg 123"));
        assert!(
            rendered
                .warnings
                .iter()
                .any(|w| w.contains("postal address"))
        );
    }

    #[test]
    fn links_are_rewritten_and_indexed_in_order() {
        let document = Document {
            blocks: vec![
                text_block(
                    "t",
                    "<p><a href=\"https://one.example/a?x=1&y=2\">one</a> <a href=\"mailto:a@b.co\">mail</a> <a href=\"https://two.example\">two</a></p>",
                ),
                button("b", "https://example.com/buy"),
                button("b2", "https://one.example/a?x=1&y=2"),
            ],
            ..Document::default()
        };
        let rendered = render(&input(&document)).unwrap();
        assert_eq!(
            rendered.links,
            vec![
                "https://one.example/a?x=1&y=2",
                "https://two.example",
                "https://example.com/buy"
            ]
        );
        let html = &rendered.html;
        let p0 = html.find("{{ links.l[0] }}").unwrap();
        let p1 = html.find("{{ links.l[1] }}").unwrap();
        let p2 = html.find("{{ links.l[2] }}").unwrap();
        assert!(p0 < p1 && p1 < p2);
        assert!(!html.contains("one.example"), "tracked URLs are replaced");
        assert!(html.contains("mailto:a@b.co"));
        assert!(html.contains("{{ links.unsubscribe }}"));
        assert!(
            !html.contains("{{ links.l[3] }}"),
            "the same URL shares an index"
        );
        assert!(
            rendered.text.contains("one ({{ links.l[0] }})"),
            "{}",
            rendered.text
        );
    }

    #[test]
    fn web_view_link_and_preheader() {
        let document = Document::default();
        let mut with = input(&document);
        with.web_view_link = true;
        let rendered = render(&with).unwrap();
        assert!(rendered.html.contains("{{ links.web_view }}"));
        let without = render(&input(&document)).unwrap();
        assert!(!without.html.contains("{{ links.web_view }}"));
        assert!(without.html.contains("A short preview"));
        assert!(!without.text.contains("A short preview"));
    }

    #[test]
    fn footer_words_follow_the_locale() {
        let document = Document::default();
        let mut dutch = input(&document);
        dutch.locale = "nl-NL".to_owned();
        let rendered = render(&dutch).unwrap();
        assert!(rendered.html.contains("Uitschrijven"));
    }

    #[test]
    fn invalid_documents_are_refused() {
        let document = Document {
            blocks: vec![button("b", "javascript:alert(1)")],
            ..Document::default()
        };
        assert!(matches!(
            render(&input(&document)),
            Err(RenderError::Invalid(_))
        ));
    }

    #[test]
    fn large_messages_warn() {
        let big = "<p>".to_owned() + &"lorem ipsum dolor sit amet ".repeat(1500) + "</p>";
        let document = Document {
            blocks: (0..4).map(|i| text_block(&format!("t{i}"), &big)).collect(),
            ..Document::default()
        };
        let rendered = render(&input(&document)).unwrap();
        assert!(
            rendered.warnings.iter().any(|w| w.contains("Gmail clips")),
            "{} bytes",
            rendered.html.len()
        );
    }

    #[test]
    fn writes_a_sample_for_the_lead() {
        let document = every_block();
        let rendered = render(&input(&document)).unwrap();
        let personalised = crate::personalize::personalize(
            &rendered,
            &crate::merge::MergeContext::sample("Example BV", "Hello"),
            &crate::personalize::RecipientLinks::sample(rendered.links.len()),
        )
        .unwrap();
        let path = std::path::Path::new(
            r"C:\Users\gertv\AppData\Local\Temp\claude\s\165454674310\scratchpad\bound",
        );
        if path.is_dir() {
            std::fs::write(path.join("rnd-sample.html"), &personalised.0).unwrap();
            std::fs::write(path.join("rnd-sample.txt"), &personalised.1).unwrap();
            std::fs::write(path.join("rnd-sample-template.html"), &rendered.html).unwrap();
        }
    }
}
