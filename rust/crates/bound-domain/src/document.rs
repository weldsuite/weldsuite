//! The block document a campaign or template is written in (`document`
//! jsonb; the Zod twin is `@weldsuite/app-api-client/schemas/bound`), its
//! validation, and the sanitising of the HTML it carries.
//!
//! The document is data, never markup: [`crate::render`] turns it into
//! email-safe HTML. Text blocks carry a small HTML subset (`p`, `br`,
//! `strong`, `b`, `em`, `i`, `u`, `a[href]`, `ul`, `ol`, `li`,
//! `span[style=color]`) that [`sanitize_inline_html`] enforces; the raw `html`
//! block gets a wider allowlist ([`sanitize_html_block`]) without scripts,
//! event handlers or `javascript:` URLs, because the web view serves the
//! message from our own domain.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// Most blocks a document may hold, nested ones included.
pub const MAX_BLOCKS: usize = 200;
/// The document version this code reads and writes.
pub const VERSION: u32 = 1;

/// The three `links.*` merge tags a link may point at; they are filled in per
/// recipient and are never tracked.
pub const SPECIAL_LINKS: [&str; 3] = [
    "{{links.unsubscribe}}",
    "{{links.preferences}}",
    "{{links.web_view}}",
];

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

impl Align {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Center => "center",
            Self::Right => "right",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Network {
    Facebook,
    Instagram,
    Linkedin,
    X,
    Youtube,
    Tiktok,
    Website,
}

impl Network {
    /// The name shown for the link.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Facebook => "Facebook",
            Self::Instagram => "Instagram",
            Self::Linkedin => "LinkedIn",
            Self::X => "X",
            Self::Youtube => "YouTube",
            Self::Tiktok => "TikTok",
            Self::Website => "Website",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub background_color: String,
    pub content_background: String,
    pub content_width: u32,
    pub font_family: String,
    pub text_color: String,
    pub link_color: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            background_color: "#f4f4f5".to_owned(),
            content_background: "#ffffff".to_owned(),
            content_width: 600,
            font_family: "Arial, Helvetica, sans-serif".to_owned(),
            text_color: "#111827".to_owned(),
            link_color: "#2563eb".to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Document {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub blocks: Vec<Block>,
}

const fn default_version() -> u32 {
    VERSION
}

impl Default for Document {
    fn default() -> Self {
        Self {
            version: VERSION,
            settings: Settings::default(),
            blocks: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Block {
    pub id: String,
    #[serde(flatten)]
    pub kind: BlockKind,
}

impl Block {
    #[must_use]
    pub fn new(id: &str, kind: BlockKind) -> Self {
        Self {
            id: id.to_owned(),
            kind,
        }
    }
}

/// A block's type and props: `{ "type": "heading", "props": { ... } }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "props", rename_all = "lowercase")]
pub enum BlockKind {
    Logo(LogoProps),
    Heading(HeadingProps),
    Text(TextProps),
    Image(ImageProps),
    Button(ButtonProps),
    Divider(DividerProps),
    Spacer(SpacerProps),
    Columns(ColumnsProps),
    Social(SocialProps),
    Html(HtmlProps),
    Footer(FooterProps),
}

impl BlockKind {
    /// The `type` as it appears in JSON.
    #[must_use]
    pub const fn type_name(&self) -> &'static str {
        match self {
            Self::Logo(_) => "logo",
            Self::Heading(_) => "heading",
            Self::Text(_) => "text",
            Self::Image(_) => "image",
            Self::Button(_) => "button",
            Self::Divider(_) => "divider",
            Self::Spacer(_) => "spacer",
            Self::Columns(_) => "columns",
            Self::Social(_) => "social",
            Self::Html(_) => "html",
            Self::Footer(_) => "footer",
        }
    }

    /// Whether the block may sit inside a column.
    #[must_use]
    pub const fn allowed_in_column(&self) -> bool {
        matches!(
            self,
            Self::Heading(_) | Self::Text(_) | Self::Image(_) | Self::Button(_) | Self::Spacer(_)
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LogoProps {
    pub src: String,
    pub alt: String,
    pub width: u32,
    pub align: Align,
    pub href: Option<String>,
}

impl Default for LogoProps {
    fn default() -> Self {
        Self {
            src: String::new(),
            alt: String::new(),
            width: 120,
            align: Align::Left,
            href: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HeadingProps {
    pub text: String,
    pub level: u8,
    pub align: Align,
    pub color: Option<String>,
}

impl Default for HeadingProps {
    fn default() -> Self {
        Self {
            text: String::new(),
            level: 1,
            align: Align::Left,
            color: None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TextProps {
    pub html: String,
    pub align: Align,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageProps {
    pub src: String,
    pub alt: String,
    /// Pixels; `None` fills the column.
    pub width: Option<u32>,
    pub align: Align,
    pub href: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ButtonProps {
    pub label: String,
    pub href: String,
    pub align: Align,
    pub background_color: String,
    pub text_color: String,
    pub radius: u32,
}

impl Default for ButtonProps {
    fn default() -> Self {
        Self {
            label: String::new(),
            href: String::new(),
            align: Align::Center,
            background_color: "#2563eb".to_owned(),
            text_color: "#ffffff".to_owned(),
            radius: 6,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DividerProps {
    pub color: String,
    pub thickness: u32,
}

impl Default for DividerProps {
    fn default() -> Self {
        Self {
            color: "#e5e7eb".to_owned(),
            thickness: 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SpacerProps {
    pub height: u32,
}

impl Default for SpacerProps {
    fn default() -> Self {
        Self { height: 24 }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Column {
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ColumnsProps {
    pub columns: Vec<Column>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SocialLink {
    pub network: Network,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SocialProps {
    pub links: Vec<SocialLink>,
    pub align: Align,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HtmlProps {
    pub html: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FooterProps {
    pub text: Option<String>,
    pub align: Align,
}

/// One problem in a document: where, and what, in English.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Issue {
    /// `blocks[2].props.href`, `settings.contentWidth`, ...
    pub path: String,
    pub message: String,
}

impl std::fmt::Display for Issue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

impl Document {
    /// The number of blocks, nested ones included.
    #[must_use]
    pub fn block_count(&self) -> usize {
        count_blocks(&self.blocks)
    }

    /// Every block, nested ones included, in document order.
    #[must_use]
    pub fn all_blocks(&self) -> Vec<&Block> {
        fn walk<'a>(blocks: &'a [Block], out: &mut Vec<&'a Block>) {
            for block in blocks {
                out.push(block);
                if let BlockKind::Columns(columns) = &block.kind {
                    for column in &columns.columns {
                        walk(&column.blocks, out);
                    }
                }
            }
        }
        let mut out = Vec::new();
        walk(&self.blocks, &mut out);
        out
    }

    /// Cleans the HTML in `text` and `html` blocks in place. Run it before
    /// storing a document; the renderer does the same again defensively.
    pub fn sanitize(&mut self) {
        fn walk(blocks: &mut [Block]) {
            for block in blocks {
                match &mut block.kind {
                    BlockKind::Text(props) => props.html = sanitize_inline_html(&props.html),
                    BlockKind::Html(props) => props.html = sanitize_html_block(&props.html),
                    BlockKind::Columns(props) => {
                        for column in &mut props.columns {
                            walk(&mut column.blocks);
                        }
                    }
                    _ => {}
                }
            }
        }
        walk(&mut self.blocks);
    }
}

fn count_blocks(blocks: &[Block]) -> usize {
    blocks
        .iter()
        .map(|block| match &block.kind {
            BlockKind::Columns(columns) => {
                1 + columns
                    .columns
                    .iter()
                    .map(|column| count_blocks(&column.blocks))
                    .sum::<usize>()
            }
            _ => 1,
        })
        .sum()
}

// ---------------------------------------------------------------------------
// URLs and colours

static COLOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|rgba?\([ \t]*[0-9]{1,3}%?[ \t]*,[ \t]*[0-9]{1,3}%?[ \t]*,[ \t]*[0-9]{1,3}%?[ \t]*(?:,[ \t]*[0-9.]{1,5}[ \t]*)?\))$",
    )
    .expect("static regex")
});
static FONT_FAMILY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^[A-Za-z0-9 ,'"_-]{1,200}$"#).expect("static regex"));

/// A CSS colour a document may use: hex, a colour name, `rgb()` or `rgba()`.
#[must_use]
pub fn is_css_color(value: &str) -> bool {
    COLOR.is_match(value.trim())
}

/// `{{ links.unsubscribe }}` and friends, whatever the spacing.
#[must_use]
pub fn is_special_link(href: &str) -> bool {
    let squeezed: String = href.chars().filter(|c| !c.is_whitespace()).collect();
    SPECIAL_LINKS.contains(&squeezed.as_str())
}

fn has_scheme(url: &str, schemes: &[&str]) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    schemes.iter().any(|scheme| lower.starts_with(scheme))
}

fn clean_url_chars(url: &str) -> bool {
    url.len() <= 2048 && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// Whether a URL holds a merge tag (or a statement). Only a special link may:
/// a tracked link is stored as written, so a tag inside it would never be
/// filled in.
fn has_merge_tag(url: &str) -> bool {
    ["{{", "}}", "{%", "{#"]
        .iter()
        .any(|mark| url.contains(mark))
}

/// Whether `href` may be a link target: `http`, `https`, `mailto`, `tel`, or
/// one of the special merge links. No other link may hold a merge tag.
#[must_use]
pub fn is_allowed_href(href: &str) -> bool {
    if is_special_link(href) {
        return true;
    }
    let href = href.trim();
    clean_url_chars(href)
        && !has_merge_tag(href)
        && has_scheme(href, &["http://", "https://", "mailto:", "tel:"])
        && (!has_scheme(href, &["http://", "https://"]) || url::Url::parse(href).is_ok())
}

/// Whether `src` may be an image or social URL: `http` or `https` only, and
/// no merge tag.
#[must_use]
pub fn is_allowed_web_url(src: &str) -> bool {
    let src = src.trim();
    clean_url_chars(src)
        && !has_merge_tag(src)
        && has_scheme(src, &["http://", "https://"])
        && url::Url::parse(src).is_ok_and(|url| url.host_str().is_some())
}

// ---------------------------------------------------------------------------
// Sanitising

fn span_style(value: &str) -> Option<String> {
    value.split(';').find_map(|declaration| {
        let (name, color) = declaration.split_once(':')?;
        (name.trim().eq_ignore_ascii_case("color") && is_css_color(color))
            .then(|| format!("color: {}", color.trim()))
    })
}

fn dangerous_style(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    [
        "expression",
        "javascript",
        "@import",
        "behavior",
        "-moz-binding",
        "<",
        "\\",
    ]
    .iter()
    .any(|bad| lower.contains(bad))
}

static INLINE_POLICY: LazyLock<ammonia::Builder<'static>> = LazyLock::new(|| {
    let mut builder = ammonia::Builder::default();
    builder
        .tags(HashSet::from([
            "p", "br", "strong", "b", "em", "i", "u", "a", "ul", "ol", "li", "span",
        ]))
        .tag_attributes(HashMap::from([
            ("a", HashSet::from(["href"])),
            ("span", HashSet::from(["style"])),
        ]))
        .generic_attributes(HashSet::new())
        .url_schemes(HashSet::from(["http", "https", "mailto", "tel"]))
        .url_relative(ammonia::UrlRelative::PassThrough)
        .link_rel(None)
        .attribute_filter(|element, attribute, value| match (element, attribute) {
            ("a", "href") => is_allowed_href(value).then(|| value.trim().to_owned().into()),
            ("span", "style") => span_style(value).map(Into::into),
            _ => None,
        });
    builder
});

static BLOCK_POLICY: LazyLock<ammonia::Builder<'static>> = LazyLock::new(|| {
    let mut builder = ammonia::Builder::default();
    builder
        .tags(HashSet::from([
            "p",
            "br",
            "strong",
            "b",
            "em",
            "i",
            "u",
            "a",
            "ul",
            "ol",
            "li",
            "span",
            "div",
            "table",
            "thead",
            "tbody",
            "tfoot",
            "tr",
            "td",
            "th",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "img",
            "hr",
            "center",
            "blockquote",
            "small",
            "sup",
            "sub",
            "pre",
            "code",
            "font",
        ]))
        .tag_attributes(HashMap::from([
            ("a", HashSet::from(["href", "target"])),
            ("img", HashSet::from(["src", "alt", "width", "height"])),
            (
                "td",
                HashSet::from(["colspan", "rowspan", "valign", "width", "bgcolor"]),
            ),
            (
                "th",
                HashSet::from(["colspan", "rowspan", "valign", "width", "bgcolor"]),
            ),
            (
                "table",
                HashSet::from([
                    "width",
                    "cellpadding",
                    "cellspacing",
                    "border",
                    "bgcolor",
                    "role",
                ]),
            ),
            ("font", HashSet::from(["color", "size", "face"])),
        ]))
        .generic_attributes(HashSet::from(["style", "align", "dir", "title"]))
        .url_schemes(HashSet::from(["http", "https", "mailto", "tel"]))
        .url_relative(ammonia::UrlRelative::PassThrough)
        .link_rel(None)
        .attribute_filter(|element, attribute, value| match (element, attribute) {
            ("a", "href") => is_allowed_href(value).then(|| value.trim().to_owned().into()),
            ("a", "target") => (value == "_blank").then(|| value.to_owned().into()),
            ("img", "src") => is_allowed_web_url(value).then(|| value.trim().to_owned().into()),
            (_, "style") => (!dangerous_style(value)).then(|| value.to_owned().into()),
            _ => Some(value.to_owned().into()),
        });
    builder
});

/// Voids as ammonia prints them, closed so the MJML parser accepts them.
fn close_voids(html: &str) -> String {
    html.replace("<br>", "<br />").replace("<hr>", "<hr />")
}

/// Cleans the HTML of a `text` block to the allowed subset.
#[must_use]
pub fn sanitize_inline_html(html: &str) -> String {
    close_voids(&INLINE_POLICY.clean(html).to_string())
}

static IMG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<img([^>]*[^/])>").expect("static regex"));

/// Cleans the HTML of a raw `html` block: layout and text tags, `style`,
/// `http(s)` images and links; no scripts, event handlers or `javascript:`.
#[must_use]
pub fn sanitize_html_block(html: &str) -> String {
    let mut cleaned = BLOCK_POLICY.clean(html).to_string();
    // `<img ...>` is a void element too.
    cleaned = IMG.replace_all(&cleaned, "<img$1 />").into_owned();
    close_voids(&cleaned)
}

// ---------------------------------------------------------------------------
// Validation

struct Checker {
    issues: Vec<Issue>,
    ids: HashSet<String>,
    weight: usize,
}

impl Checker {
    fn issue(&mut self, path: &str, message: impl Into<String>) {
        self.issues.push(Issue {
            path: path.to_owned(),
            message: message.into(),
        });
    }

    fn color(&mut self, path: &str, value: &str) {
        if !is_css_color(value) {
            self.issue(
                path,
                "Not a valid colour (use #rrggbb, a colour name or rgb())",
            );
        }
    }

    fn optional_href(&mut self, path: &str, href: Option<&String>) {
        if let Some(href) = href
            && !href.trim().is_empty()
        {
            self.href(path, href);
        }
    }

    fn href(&mut self, path: &str, href: &str) {
        if is_allowed_href(href) {
            return;
        }
        if has_merge_tag(href) {
            self.issue(
                path,
                "A link cannot hold a merge tag: only {{ links.unsubscribe }}, {{ links.preferences }} and {{ links.web_view }} can be a whole link",
            );
        } else {
            self.issue(
                path,
                "Links must start with http://, https://, mailto: or tel:",
            );
        }
    }

    fn range(&mut self, path: &str, value: u32, min: u32, max: u32, what: &str) {
        if !(min..=max).contains(&value) {
            self.issue(path, format!("{what} must be between {min} and {max}"));
        }
    }

    fn text_len(&mut self, path: &str, value: &str, max: usize, what: &str) {
        self.weight += value.len();
        if value.len() > max {
            self.issue(
                path,
                format!("{what} is too long (at most {max} characters)"),
            );
        }
    }
}

#[allow(clippy::too_many_lines, reason = "one arm per block type")]
fn check_block(c: &mut Checker, block: &Block, path: &str, in_column: bool) {
    if block.id.is_empty() || block.id.len() > 64 {
        c.issue(
            &format!("{path}.id"),
            "A block needs an id of at most 64 characters",
        );
    } else if !c.ids.insert(block.id.clone()) {
        c.issue(&format!("{path}.id"), "Block ids must be unique");
    }
    if in_column && !block.kind.allowed_in_column() {
        c.issue(
            &format!("{path}.type"),
            format!(
                "A {} block cannot sit inside a column (use heading, text, image, button or spacer)",
                block.kind.type_name()
            ),
        );
    }
    let props = format!("{path}.props");
    match &block.kind {
        BlockKind::Logo(p) => {
            if !is_allowed_web_url(&p.src) {
                c.issue(
                    &format!("{props}.src"),
                    "The logo needs an http(s) image URL",
                );
            }
            c.text_len(&format!("{props}.alt"), &p.alt, 300, "The alt text");
            c.range(&format!("{props}.width"), p.width, 16, 600, "The width");
            c.optional_href(&format!("{props}.href"), p.href.as_ref());
        }
        BlockKind::Heading(p) => {
            c.text_len(&format!("{props}.text"), &p.text, 500, "The heading");
            if !(1..=3).contains(&p.level) {
                c.issue(&format!("{props}.level"), "The level must be 1, 2 or 3");
            }
            if let Some(color) = &p.color {
                c.color(&format!("{props}.color"), color);
            }
        }
        BlockKind::Text(p) => c.text_len(&format!("{props}.html"), &p.html, 50_000, "The text"),
        BlockKind::Image(p) => {
            if !is_allowed_web_url(&p.src) {
                c.issue(&format!("{props}.src"), "The image needs an http(s) URL");
            }
            c.text_len(&format!("{props}.alt"), &p.alt, 300, "The alt text");
            if let Some(width) = p.width {
                c.range(&format!("{props}.width"), width, 16, 1200, "The width");
            }
            c.optional_href(&format!("{props}.href"), p.href.as_ref());
        }
        BlockKind::Button(p) => {
            if p.label.trim().is_empty() {
                c.issue(&format!("{props}.label"), "The button needs a label");
            }
            c.text_len(&format!("{props}.label"), &p.label, 100, "The label");
            c.href(&format!("{props}.href"), &p.href);
            c.color(&format!("{props}.backgroundColor"), &p.background_color);
            c.color(&format!("{props}.textColor"), &p.text_color);
            c.range(&format!("{props}.radius"), p.radius, 0, 50, "The radius");
        }
        BlockKind::Divider(p) => {
            c.color(&format!("{props}.color"), &p.color);
            c.range(
                &format!("{props}.thickness"),
                p.thickness,
                1,
                20,
                "The thickness",
            );
        }
        BlockKind::Spacer(p) => c.range(&format!("{props}.height"), p.height, 1, 200, "The height"),
        BlockKind::Columns(p) => {
            if in_column {
                return;
            }
            if !(2..=3).contains(&p.columns.len()) {
                c.issue(
                    &format!("{props}.columns"),
                    "A columns block has 2 or 3 columns",
                );
            }
            for (ci, column) in p.columns.iter().enumerate() {
                for (bi, child) in column.blocks.iter().enumerate() {
                    check_block(
                        c,
                        child,
                        &format!("{props}.columns[{ci}].blocks[{bi}]"),
                        true,
                    );
                }
            }
        }
        BlockKind::Social(p) => {
            if p.links.len() > 10 {
                c.issue(&format!("{props}.links"), "At most 10 social links");
            }
            for (i, link) in p.links.iter().enumerate() {
                if !is_allowed_web_url(&link.url) {
                    c.issue(
                        &format!("{props}.links[{i}].url"),
                        "Social links need an http(s) URL",
                    );
                }
            }
        }
        BlockKind::Html(p) => c.text_len(&format!("{props}.html"), &p.html, 100_000, "The HTML"),
        BlockKind::Footer(p) => {
            if let Some(text) = &p.text {
                c.text_len(&format!("{props}.text"), text, 2000, "The footer text");
            }
        }
    }
}

/// Checks a document: version, at most [`MAX_BLOCKS`] blocks, 2 or 3 columns
/// holding only heading/text/image/button/spacer, `http`/`https`/`mailto`/
/// `tel` links (and the special merge links), image URLs over `http(s)`,
/// plausible colours and sizes, unique block ids and one footer block at most.
/// Returns every issue found.
pub fn validate(document: &Document) -> Result<(), Vec<Issue>> {
    let mut c = Checker {
        issues: Vec::new(),
        ids: HashSet::new(),
        weight: 0,
    };
    if document.version != VERSION {
        c.issue(
            "version",
            format!("Unsupported document version (expected {VERSION})"),
        );
    }
    let settings = &document.settings;
    c.color("settings.backgroundColor", &settings.background_color);
    c.color("settings.contentBackground", &settings.content_background);
    c.color("settings.textColor", &settings.text_color);
    c.color("settings.linkColor", &settings.link_color);
    c.range(
        "settings.contentWidth",
        settings.content_width,
        320,
        800,
        "The content width",
    );
    if !FONT_FAMILY.is_match(&settings.font_family) {
        c.issue("settings.fontFamily", "Not a valid font family");
    }
    let total = document.block_count();
    if total > MAX_BLOCKS {
        c.issue(
            "blocks",
            format!("A document holds at most {MAX_BLOCKS} blocks (this one has {total})"),
        );
    }
    for (i, block) in document.blocks.iter().enumerate() {
        check_block(&mut c, block, &format!("blocks[{i}]"), false);
    }
    let footers = document
        .blocks
        .iter()
        .filter(|b| matches!(b.kind, BlockKind::Footer(_)))
        .count();
    if footers > 1 {
        c.issue("blocks", "A document has at most one footer block");
    }
    if c.weight > 500_000 {
        c.issue("blocks", "The document is too large");
    }
    if c.issues.is_empty() {
        Ok(())
    } else {
        Err(c.issues)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(value: serde_json::Value) -> Document {
        serde_json::from_value(value).expect("document parses")
    }

    fn button(id: &str, href: &str) -> serde_json::Value {
        json!({ "id": id, "type": "button", "props": { "label": "Go", "href": href } })
    }

    #[test]
    fn spec_json_round_trips() {
        let value = json!({
            "version": 1,
            "settings": { "backgroundColor": "#f4f4f5", "contentBackground": "#ffffff",
                          "contentWidth": 600, "fontFamily": "Arial, Helvetica, sans-serif",
                          "textColor": "#111827", "linkColor": "#2563eb" },
            "blocks": [
                { "id": "b1", "type": "heading", "props": { "text": "Hi", "level": 2, "align": "center" } },
                { "id": "b2", "type": "columns", "props": { "columns": [
                    { "blocks": [ { "id": "b3", "type": "text", "props": { "html": "<p>a</p>", "align": "left" } } ] },
                    { "blocks": [ { "id": "b4", "type": "spacer", "props": { "height": 10 } } ] } ] } },
                { "id": "b5", "type": "footer", "props": { "align": "center" } }
            ]
        });
        let document = parse(value);
        assert_eq!(document.block_count(), 5);
        let back = serde_json::to_value(&document).unwrap();
        assert_eq!(parse(back), document);
        assert!(validate(&document).is_ok());
    }

    #[test]
    fn defaults_fill_in() {
        let document = parse(json!({ "blocks": [ button("b1", "https://example.com") ] }));
        assert_eq!(document.settings, Settings::default());
        assert_eq!(document.version, 1);
    }

    #[test]
    fn rejects_bad_url_schemes() {
        for href in [
            "javascript:alert(1)",
            "data:text/html,x",
            "ftp://example.com",
            "/relative",
            " ",
        ] {
            let document = parse(json!({ "blocks": [ button("b1", href) ] }));
            let issues = validate(&document).unwrap_err();
            assert!(
                issues.iter().any(|i| i.path == "blocks[0].props.href"),
                "{href}"
            );
        }
        for href in [
            "https://example.com/a?b=1",
            "mailto:a@b.co",
            "tel:+31612345678",
            "{{ links.web_view }}",
        ] {
            let document = parse(json!({ "blocks": [ button("b1", href) ] }));
            assert!(validate(&document).is_ok(), "{href}");
        }
    }

    #[test]
    fn a_link_may_not_hold_a_merge_tag() {
        for href in [
            "https://shop.example/?e={{contact.email}}",
            "https://shop.example/{{ contact.first_name }}",
            "mailto:{{contact.email}}",
            "https://shop.example/{%x%}",
        ] {
            assert!(!is_allowed_href(href), "{href}");
            let document = parse(json!({ "blocks": [ button("b1", href) ] }));
            let issues = validate(&document).unwrap_err();
            assert!(
                issues
                    .iter()
                    .any(|i| i.path == "blocks[0].props.href" && i.message.contains("merge tag")),
                "{href}: {issues:?}"
            );
        }
        let clean =
            sanitize_inline_html(r#"<a href="https://shop.example/?e={{contact.email}}">x</a>"#);
        assert!(!clean.contains("href"), "{clean}");
        assert!(!is_allowed_web_url(
            "https://img.example/{{contact.email}}.png"
        ));
        assert!(is_allowed_href("{{links.unsubscribe}}"));
    }

    #[test]
    fn image_src_must_be_http() {
        let document = parse(json!({ "blocks": [
            { "id": "i", "type": "image", "props": { "src": "javascript:x", "alt": "" } } ] }));
        assert!(validate(&document).is_err());
        let document = parse(json!({ "blocks": [
            { "id": "i", "type": "image", "props": { "src": "mailto:a@b.co", "alt": "" } } ] }));
        assert!(validate(&document).is_err());
    }

    #[test]
    fn limits_blocks() {
        let blocks: Vec<_> = (0..201)
            .map(|i| json!({ "id": format!("b{i}"), "type": "spacer", "props": { "height": 8 } }))
            .collect();
        let document = parse(json!({ "blocks": blocks }));
        let issues = validate(&document).unwrap_err();
        assert!(
            issues
                .iter()
                .any(|i| i.path == "blocks" && i.message.contains("200"))
        );
        let ok: Vec<_> = (0..200)
            .map(|i| json!({ "id": format!("b{i}"), "type": "spacer", "props": { "height": 8 } }))
            .collect();
        assert!(validate(&parse(json!({ "blocks": ok }))).is_ok());
    }

    #[test]
    fn columns_rules() {
        let column = |blocks: serde_json::Value| json!({ "blocks": blocks });
        let one = parse(json!({ "blocks": [ { "id": "c", "type": "columns",
            "props": { "columns": [ column(json!([])) ] } } ] }));
        assert!(validate(&one).is_err());
        let four = parse(json!({ "blocks": [ { "id": "c", "type": "columns",
            "props": { "columns": [ column(json!([])), column(json!([])), column(json!([])), column(json!([])) ] } } ] }));
        assert!(validate(&four).is_err());
        let nested = parse(
            json!({ "blocks": [ { "id": "c", "type": "columns", "props": { "columns": [
            column(json!([ { "id": "x", "type": "divider", "props": {} } ])), column(json!([])) ] } } ] }),
        );
        let issues = validate(&nested).unwrap_err();
        assert!(issues[0].message.contains("cannot sit inside a column"));
        let columns_in_columns = parse(
            json!({ "blocks": [ { "id": "c", "type": "columns", "props": { "columns": [
            column(json!([ { "id": "x", "type": "columns", "props": { "columns": [] } } ])), column(json!([])) ] } } ] }),
        );
        assert!(validate(&columns_in_columns).is_err());
    }

    #[test]
    fn sizes_colours_and_ids_are_checked() {
        let document = parse(json!({
            "settings": { "contentWidth": 5000, "textColor": "red;background:url(x)" },
            "blocks": [
                { "id": "a", "type": "spacer", "props": { "height": 9999 } },
                { "id": "a", "type": "heading", "props": { "text": "x", "level": 7 } },
                { "id": "b", "type": "button", "props": { "label": "", "href": "https://e.co", "radius": 99 } }
            ] }));
        let paths: Vec<_> = validate(&document)
            .unwrap_err()
            .into_iter()
            .map(|i| i.path)
            .collect();
        for expected in [
            "settings.contentWidth",
            "settings.textColor",
            "blocks[0].props.height",
            "blocks[1].id",
            "blocks[1].props.level",
            "blocks[2].props.label",
            "blocks[2].props.radius",
        ] {
            assert!(
                paths.iter().any(|p| p == expected),
                "{expected} in {paths:?}"
            );
        }
    }

    #[test]
    fn sanitizer_drops_scripts_handlers_and_js_urls() {
        let dirty = r#"<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:alert(1)" onmouseover="y()">bad</a> <a href="https://ok.example/a?b=1&c=2">ok</a><img src="x" onerror="z()"></p>"#;
        let clean = sanitize_inline_html(dirty);
        assert!(!clean.contains("script"), "{clean}");
        assert!(!clean.contains("onclick"), "{clean}");
        assert!(!clean.contains("onmouseover"), "{clean}");
        assert!(!clean.contains("javascript:"), "{clean}");
        assert!(!clean.contains("<img"), "{clean}");
        assert!(
            clean.contains(r#"href="https://ok.example/a?b=1&amp;c=2""#),
            "{clean}"
        );
        assert!(clean.contains("<p>Hi"), "{clean}");
    }

    #[test]
    fn sanitizer_keeps_the_allowed_subset() {
        let html = r#"<p>a<br>b <strong>s</strong> <em>e</em> <u>u</u> <span style="color: #ff0000; font-size: 99px">c</span></p><ul><li>x</li></ul><ol><li>y</li></ol>"#;
        let clean = sanitize_inline_html(html);
        assert!(clean.contains("<br />"), "{clean}");
        assert!(clean.contains("<strong>s</strong>"), "{clean}");
        assert!(
            clean.contains(r#"<span style="color: #ff0000">c</span>"#),
            "{clean}"
        );
        assert!(clean.contains("<ul><li>x</li></ul>"), "{clean}");
        let styled = sanitize_inline_html(r#"<span style="background:url(javascript:x)">d</span>"#);
        assert!(!styled.contains("style"), "{styled}");
    }

    #[test]
    fn sanitizer_keeps_special_links_and_merge_tags() {
        let clean = sanitize_inline_html(
            r#"<p>Hi {{ contact.first_name | default("there") }}, <a href="{{ links.web_view }}">view</a></p>"#,
        );
        assert!(
            clean.contains(r#"{{ contact.first_name | default("there") }}"#),
            "{clean}"
        );
        assert!(clean.contains(r#"href="{{ links.web_view }}""#), "{clean}");
        let other = sanitize_inline_html(r#"<a href="{{ contact.email }}">x</a>"#);
        assert!(!other.contains("href"), "{other}");
    }

    #[test]
    fn html_block_sanitizer_is_wider_but_safe() {
        let dirty = r#"<table width="100%"><tr><td style="color:red" onclick="x()">a</td></tr></table><script>1</script><img src="https://e.co/a.png" alt="a" onerror="z()"><img src="javascript:x"><a href="javascript:y">z</a><div style="background:expression(alert(1))">q</div>"#;
        let clean = sanitize_html_block(dirty);
        assert!(clean.contains("<table"), "{clean}");
        assert!(clean.contains(r#"style="color:red""#), "{clean}");
        assert!(clean.contains(r#"src="https://e.co/a.png""#), "{clean}");
        for bad in ["script", "onclick", "onerror", "javascript:", "expression"] {
            assert!(!clean.contains(bad), "{bad} in {clean}");
        }
    }

    #[test]
    fn document_sanitize_cleans_blocks_in_place() {
        let mut document = parse(json!({ "blocks": [
            { "id": "t", "type": "text", "props": { "html": "<p onclick=\"x\">a</p><script>1</script>" } },
            { "id": "c", "type": "columns", "props": { "columns": [
                { "blocks": [ { "id": "n", "type": "text", "props": { "html": "<b onclick=\"x\">n</b>" } } ] },
                { "blocks": [] } ] } } ] }));
        document.sanitize();
        let json = serde_json::to_string(&document).unwrap();
        assert!(
            !json.contains("onclick") && !json.contains("script"),
            "{json}"
        );
    }
}
