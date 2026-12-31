//! The exported templates (`rust/catalogs/emails/`), compiled into minijinja
//! environments, and [`render`]. The hand-kept languages (`layouts.json`,
//! `templates/<id>.json`) are compiled with the first email; each other
//! language (`locales/<code>.json`, compressed into the binary by `build.rs`)
//! the first time an email is written in it.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read as _;
use std::sync::{LazyLock, OnceLock};

use minijinja::{AutoEscape, Environment, UndefinedBehavior, Value};
use serde::Deserialize;

use crate::escape::{self, escape_html};
use crate::{EmailBrand, EmailLocale};

/// Every exported file. `every_export_is_compiled_in` fails when the export
/// writes one that is not listed here.
const TEMPLATE_FILES: &[(&str, &str)] = &[
    (
        "ai.provider-enabled",
        include_str!("../../../catalogs/emails/templates/ai.provider-enabled.json"),
    ),
    (
        "auth.password-reset",
        include_str!("../../../catalogs/emails/templates/auth.password-reset.json"),
    ),
    (
        "auth.sign-in-code",
        include_str!("../../../catalogs/emails/templates/auth.sign-in-code.json"),
    ),
    (
        "auth.verify-email",
        include_str!("../../../catalogs/emails/templates/auth.verify-email.json"),
    ),
    (
        "billing.dunning",
        include_str!("../../../catalogs/emails/templates/billing.dunning.json"),
    ),
    (
        "billing.invoice",
        include_str!("../../../catalogs/emails/templates/billing.invoice.json"),
    ),
    (
        "billing.order",
        include_str!("../../../catalogs/emails/templates/billing.order.json"),
    ),
    (
        "billing.trial",
        include_str!("../../../catalogs/emails/templates/billing.trial.json"),
    ),
    (
        "billing.usage",
        include_str!("../../../catalogs/emails/templates/billing.usage.json"),
    ),
    (
        "billing.wallet",
        include_str!("../../../catalogs/emails/templates/billing.wallet.json"),
    ),
    (
        "booking.cancelled",
        include_str!("../../../catalogs/emails/templates/booking.cancelled.json"),
    ),
    (
        "booking.confirmed",
        include_str!("../../../catalogs/emails/templates/booking.confirmed.json"),
    ),
    (
        "booking.guest",
        include_str!("../../../catalogs/emails/templates/booking.guest.json"),
    ),
    (
        "booking.rescheduled",
        include_str!("../../../catalogs/emails/templates/booking.rescheduled.json"),
    ),
    (
        "calendar.event.cancel",
        include_str!("../../../catalogs/emails/templates/calendar.event.cancel.json"),
    ),
    (
        "calendar.event.invite",
        include_str!("../../../catalogs/emails/templates/calendar.event.invite.json"),
    ),
    (
        "calendar.event.removed",
        include_str!("../../../catalogs/emails/templates/calendar.event.removed.json"),
    ),
    (
        "calendar.event.reschedule",
        include_str!("../../../catalogs/emails/templates/calendar.event.reschedule.json"),
    ),
    (
        "calendar.event.restored",
        include_str!("../../../catalogs/emails/templates/calendar.event.restored.json"),
    ),
    (
        "calendar.event.update",
        include_str!("../../../catalogs/emails/templates/calendar.event.update.json"),
    ),
    (
        "commerce.approval-decided",
        include_str!("../../../catalogs/emails/templates/commerce.approval-decided.json"),
    ),
    (
        "commerce.approval-requested",
        include_str!("../../../catalogs/emails/templates/commerce.approval-requested.json"),
    ),
    (
        "commerce.buyer-invitation",
        include_str!("../../../catalogs/emails/templates/commerce.buyer-invitation.json"),
    ),
    (
        "commerce.order-confirmation",
        include_str!("../../../catalogs/emails/templates/commerce.order-confirmation.json"),
    ),
    (
        "commerce.payment-link",
        include_str!("../../../catalogs/emails/templates/commerce.payment-link.json"),
    ),
    (
        "desk.report",
        include_str!("../../../catalogs/emails/templates/desk.report.json"),
    ),
    (
        "flow.digest",
        include_str!("../../../catalogs/emails/templates/flow.digest.json"),
    ),
    (
        "flow.portal-invitation",
        include_str!("../../../catalogs/emails/templates/flow.portal-invitation.json"),
    ),
    (
        "flow.status-report",
        include_str!("../../../catalogs/emails/templates/flow.status-report.json"),
    ),
    (
        "forms.code",
        include_str!("../../../catalogs/emails/templates/forms.code.json"),
    ),
    (
        "forms.digest",
        include_str!("../../../catalogs/emails/templates/forms.digest.json"),
    ),
    (
        "forms.invite",
        include_str!("../../../catalogs/emails/templates/forms.invite.json"),
    ),
    (
        "forms.quota",
        include_str!("../../../catalogs/emails/templates/forms.quota.json"),
    ),
    (
        "forms.receipt",
        include_str!("../../../catalogs/emails/templates/forms.receipt.json"),
    ),
    (
        "forms.response",
        include_str!("../../../catalogs/emails/templates/forms.response.json"),
    ),
    (
        "hr.bank-changed",
        include_str!("../../../catalogs/emails/templates/hr.bank-changed.json"),
    ),
    (
        "hr.payslip-ready",
        include_str!("../../../catalogs/emails/templates/hr.payslip-ready.json"),
    ),
    (
        "meet.invitation",
        include_str!("../../../catalogs/emails/templates/meet.invitation.json"),
    ),
    (
        "panel.alert.fired",
        include_str!("../../../catalogs/emails/templates/panel.alert.fired.json"),
    ),
    (
        "panel.alert.resolved",
        include_str!("../../../catalogs/emails/templates/panel.alert.resolved.json"),
    ),
    (
        "panel.alert.test",
        include_str!("../../../catalogs/emails/templates/panel.alert.test.json"),
    ),
    (
        "panel.export-failing",
        include_str!("../../../catalogs/emails/templates/panel.export-failing.json"),
    ),
    (
        "panel.report-digest.dashboard",
        include_str!("../../../catalogs/emails/templates/panel.report-digest.dashboard.json"),
    ),
    (
        "panel.report-digest.report",
        include_str!("../../../catalogs/emails/templates/panel.report-digest.report.json"),
    ),
    (
        "panel.usage",
        include_str!("../../../catalogs/emails/templates/panel.usage.json"),
    ),
    (
        "portal.sign-in",
        include_str!("../../../catalogs/emails/templates/portal.sign-in.json"),
    ),
    (
        "reach.access-approved",
        include_str!("../../../catalogs/emails/templates/reach.access-approved.json"),
    ),
    (
        "reach.access-rejected",
        include_str!("../../../catalogs/emails/templates/reach.access-rejected.json"),
    ),
    (
        "sign.code",
        include_str!("../../../catalogs/emails/templates/sign.code.json"),
    ),
    (
        "sign.completed",
        include_str!("../../../catalogs/emails/templates/sign.completed.json"),
    ),
    (
        "sign.declined",
        include_str!("../../../catalogs/emails/templates/sign.declined.json"),
    ),
    (
        "sign.expired",
        include_str!("../../../catalogs/emails/templates/sign.expired.json"),
    ),
    (
        "sign.request",
        include_str!("../../../catalogs/emails/templates/sign.request.json"),
    ),
    (
        "sign.voided",
        include_str!("../../../catalogs/emails/templates/sign.voided.json"),
    ),
    (
        "workspace.export",
        include_str!("../../../catalogs/emails/templates/workspace.export.json"),
    ),
    (
        "workspace.guardian-consent",
        include_str!("../../../catalogs/emails/templates/workspace.guardian-consent.json"),
    ),
    (
        "workspace.invitation",
        include_str!("../../../catalogs/emails/templates/workspace.invitation.json"),
    ),
    (
        "workspace.storage",
        include_str!("../../../catalogs/emails/templates/workspace.storage.json"),
    ),
    (
        "workspace.unused",
        include_str!("../../../catalogs/emails/templates/workspace.unused.json"),
    ),
];
const LAYOUTS: &str = include_str!("../../../catalogs/emails/layouts.json");

mod generated {
    include!(concat!(env!("OUT_DIR"), "/memory_files.rs"));
}
use generated::MEMORY_FILES;

#[derive(Deserialize)]
struct LayoutFile {
    theme: Theme,
    layouts: BTreeMap<String, BTreeMap<String, Layout>>,
}

#[derive(Deserialize)]
struct Theme {
    accent: String,
}

#[derive(Deserialize)]
struct Layout {
    plain: String,
    footer: String,
}

#[derive(Deserialize)]
struct TemplateFile {
    id: String,
    flags: Vec<String>,
    variants: BTreeMap<String, BTreeMap<String, Variant>>,
}

#[derive(Deserialize)]
struct Variant {
    subject: String,
    preview: String,
    footer: Option<String>,
    html: String,
    text: BTreeMap<String, String>,
}

/// A rendered email (`RenderedEmail`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderedEmail {
    pub subject: String,
    pub html: String,
    pub text: String,
}

/// Why rendering failed.
#[derive(Debug)]
pub enum EmailError {
    /// No such template, or a flag it does not have.
    Unknown(String),
    /// A placeholder had no value, or the template did not compile.
    Template(minijinja::Error),
    /// A date or time zone that cannot be formatted.
    Date(String),
}

impl std::fmt::Display for EmailError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unknown(what) => write!(f, "unknown email template or variant: {what}"),
            Self::Template(error) => write!(f, "email template: {error}"),
            Self::Date(what) => write!(f, "email date: {what}"),
        }
    }
}

impl std::error::Error for EmailError {}

impl From<minijinja::Error> for EmailError {
    fn from(error: minijinja::Error) -> Self {
        Self::Template(error)
    }
}

/// The templates and layouts of some locales, compiled into one environment.
struct Compiled {
    env: Environment<'static>,
    /// Which variants have a footer.
    footers: BTreeMap<String, bool>,
    /// The `(template, locale)` pairs that were exported.
    translated: BTreeSet<(String, String)>,
    /// The locales that have layouts.
    layout_locales: BTreeSet<String>,
}

/// The hand-kept locales, compiled when the first email is rendered.
struct Catalog {
    compiled: Compiled,
    accent: String,
    /// Each template's flags, in the order its variant keys use.
    flags: BTreeMap<String, Vec<String>>,
}

/// A language outside the hand-kept four: its layouts and every template's
/// variants (`rust/catalogs/emails/locales/<locale>.json`).
#[derive(Deserialize)]
struct LocaleFile {
    locale: String,
    layouts: BTreeMap<String, Layout>,
    templates: BTreeMap<String, BTreeMap<String, Variant>>,
}

fn template_name(id: &str, locale: &str, key: &str, part: &str) -> String {
    format!("{id}/{locale}/{key}/{part}")
}

fn environment() -> Environment<'static> {
    let mut env = Environment::new();
    env.set_undefined_behavior(UndefinedBehavior::Strict);
    env.set_auto_escape_callback(|name| {
        if name.ends_with("/html") || name.starts_with("layout/") {
            AutoEscape::Html
        } else {
            AutoEscape::None
        }
    });
    env.set_formatter(|out, state, value| {
        let mut text = String::new();
        if matches!(state.auto_escape(), AutoEscape::Html) && !value.is_safe() {
            escape_html(&value.to_string(), &mut text);
        } else {
            text = value.to_string();
        }
        out.write_str(&text).map_err(minijinja::Error::from)
    });
    env.add_filter("multiline", |value: String| escape::multiline(&value));
    env.add_filter("text_lines", |value: String| escape::text_lines(&value));
    env.add_filter("collapse", |value: Value| {
        escape::collapse(&value.to_string())
    });
    env.add_filter("preview_block", |value: String| {
        escape::preview_block(&value)
    });
    env
}

impl Compiled {
    fn new() -> Self {
        Self {
            env: environment(),
            footers: BTreeMap::new(),
            translated: BTreeSet::new(),
            layout_locales: BTreeSet::new(),
        }
    }

    fn add_layout(&mut self, locale: &str, brand: &str, layout: Layout) {
        self.layout_locales.insert(locale.to_owned());
        self.env
            .add_template_owned(format!("layout/{locale}/{brand}/plain"), layout.plain)
            .expect("a layout compiles");
        self.env
            .add_template_owned(format!("layout/{locale}/{brand}/footer"), layout.footer)
            .expect("a layout compiles");
    }

    /// A template's variants in one locale (`file` names it in a panic).
    fn add_variants(
        &mut self,
        file: &str,
        id: &str,
        locale: &str,
        variants: BTreeMap<String, Variant>,
    ) {
        self.translated.insert((id.to_owned(), locale.to_owned()));
        for (key, variant) in variants {
            let name = |part: &str| template_name(id, locale, &key, part);
            let mut parts = vec![
                (name("subject"), variant.subject),
                (name("preview"), variant.preview),
                (name("html"), variant.html),
            ];
            self.footers
                .insert(name("footer"), variant.footer.is_some());
            if let Some(footer) = variant.footer {
                parts.push((name("footer"), footer));
            }
            for (brand, text) in variant.text {
                parts.push((name(&format!("text/{brand}")), text));
            }
            for (part, source) in parts {
                self.env
                    .add_template_owned(part, source)
                    .unwrap_or_else(|error| panic!("{file}: a template compiles: {error}"));
            }
        }
    }
}

fn build() -> Catalog {
    let mut compiled = Compiled::new();
    let layouts: LayoutFile = serde_json::from_str(LAYOUTS).expect("layouts.json parses");
    for (locale, brands) in layouts.layouts {
        for (brand, layout) in brands {
            compiled.add_layout(&locale, &brand, layout);
        }
    }

    let mut flags = BTreeMap::new();
    for (file, json) in TEMPLATE_FILES {
        let template: TemplateFile = serde_json::from_str(json)
            .unwrap_or_else(|error| panic!("{file}.json parses: {error}"));
        for (locale, variants) in template.variants {
            compiled.add_variants(file, &template.id, &locale, variants);
        }
        flags.insert(template.id, template.flags);
    }
    Catalog {
        compiled,
        accent: layouts.theme.accent,
        flags,
    }
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(build);

/// One per `MEMORY_FILES` entry, compiled the first time an email is written
/// in that language: forty languages at once would make every server start
/// compile ten times the templates it needs.
static MEMORY: LazyLock<Vec<OnceLock<Compiled>>> =
    LazyLock::new(|| MEMORY_FILES.iter().map(|_| OnceLock::new()).collect());

fn build_locale(file: &str, compressed: &[u8]) -> Compiled {
    let mut json = String::new();
    flate2::read::ZlibDecoder::new(compressed)
        .read_to_string(&mut json)
        .unwrap_or_else(|error| panic!("locales/{file}.json decompresses: {error}"));
    let parsed: LocaleFile = serde_json::from_str(&json)
        .unwrap_or_else(|error| panic!("locales/{file}.json parses: {error}"));
    let mut compiled = Compiled::new();
    for (brand, layout) in parsed.layouts {
        compiled.add_layout(&parsed.locale, &brand, layout);
    }
    for (id, variants) in parsed.templates {
        compiled.add_variants(file, &id, &parsed.locale, variants);
    }
    compiled
}

/// The compiled templates of a language outside the hand-kept four, when it
/// has a file.
fn memory_locale(locale: &str) -> Option<&'static Compiled> {
    let index = MEMORY_FILES.iter().position(|(code, _)| *code == locale)?;
    let (file, compressed) = MEMORY_FILES[index];
    Some(MEMORY[index].get_or_init(|| build_locale(file, compressed)))
}

/// Where the exported WeldSuite layout loads its logo from: the hosted EU
/// install's platform, which serves it as a static asset.
const HOSTED_LOGO_URL: &str = "https://app.weldsuite.eu/email/weldsuite-logo.png";

/// The platform this install serves (`PLATFORM_URL`, `PUBLIC_APP_URL`, else
/// the chart's `PUBLIC_URL`), as an origin: WeldSuite-branded mail loads its
/// logo from there rather than from the hosted EU install. Unset, or not a
/// URL: the hosted logo.
static ASSET_ORIGIN: LazyLock<Option<String>> = LazyLock::new(|| {
    ["PLATFORM_URL", "PUBLIC_APP_URL", "PUBLIC_URL"]
        .iter()
        .find_map(|name| std::env::var(name).ok().and_then(|url| http_origin(&url)))
});

/// `url`'s origin when it is an http(s) URL.
fn http_origin(url: &str) -> Option<String> {
    let url = url::Url::parse(url.trim()).ok()?;
    matches!(url.scheme(), "https" | "http").then(|| url.origin().ascii_serialization())
}

/// `html` with the hosted logo replaced by the one `origin` serves.
fn with_logo_from(html: &str, origin: &str) -> String {
    html.replace(
        HOSTED_LOGO_URL,
        &format!("{origin}/email/weldsuite-logo.png"),
    )
}

/// The theme's accent colour (`theme.color.accent`).
pub(crate) fn theme_accent() -> &'static str {
    &CATALOG.accent
}

/// Where `locale` is compiled, when it has templates at all.
fn compiled_for(locale: &str) -> Option<&'static Compiled> {
    let catalog = &*CATALOG;
    if catalog.compiled.layout_locales.contains(locale) {
        Some(&catalog.compiled)
    } else {
        memory_locale(locale)
    }
}

fn render_part(compiled: &Compiled, name: &str, ctx: &Value) -> Result<String, EmailError> {
    Ok(compiled.env.get_template(name)?.render(ctx.clone())?)
}

/// Render template `id` (`renderEmail`): `flags` picks the variant (the set
/// ones; order does not matter), `vars` fills its placeholders. The brand's
/// accent colour, name and logo are added here.
pub fn render(
    id: &str,
    locale: EmailLocale,
    brand: &EmailBrand,
    flags: &[&str],
    vars: BTreeMap<String, Value>,
) -> Result<RenderedEmail, EmailError> {
    let catalog = &*CATALOG;
    let known = catalog
        .flags
        .get(id)
        .ok_or_else(|| EmailError::Unknown(id.to_owned()))?;
    if let Some(flag) = flags.iter().find(|f| !known.iter().any(|k| k == *f)) {
        return Err(EmailError::Unknown(format!("{id} flag {flag}")));
    }
    let key = known
        .iter()
        .filter(|k| flags.contains(&k.as_str()))
        .cloned()
        .collect::<Vec<_>>()
        .join("+");
    // A template (or layout) a language has no translation of is sent in
    // English.
    let english = &catalog.compiled;
    let own = compiled_for(locale.as_str());
    let (templates, template_locale) = match own {
        Some(compiled)
            if compiled
                .translated
                .contains(&(id.to_owned(), locale.as_str().to_owned())) =>
        {
            (compiled, locale.as_str())
        }
        _ => (english, weldsuite_i18n::DEFAULT),
    };
    let (layouts, layout_locale) = match own {
        Some(compiled) if compiled.layout_locales.contains(locale.as_str()) => {
            (compiled, locale.as_str())
        }
        _ => (english, weldsuite_i18n::DEFAULT),
    };
    let locale = template_locale;
    let name = |part: &str| template_name(id, locale, &key, part);

    let mut vars = vars;
    vars.insert("accent".to_owned(), Value::from(brand.accent()));
    vars.insert("__brand_name".to_owned(), Value::from(brand.name()));
    let ctx = Value::from(vars);

    // `subject(...).replace(/[\r\n]+/g, ' ').trim()`
    let subject = render_part(templates, &name("subject"), &ctx)?;
    let subject = subject
        .split(['\r', '\n'])
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_owned();
    let preview = render_part(templates, &name("preview"), &ctx)?;
    let has_footer = templates
        .footers
        .get(&name("footer"))
        .copied()
        .unwrap_or(false);
    let footer = if has_footer {
        Some(render_part(templates, &name("footer"), &ctx)?)
    } else {
        None
    };
    let content = render_part(templates, &name("html"), &ctx)?;

    let mut layout = BTreeMap::new();
    layout.insert("__preview".to_owned(), Value::from(preview));
    layout.insert("__content".to_owned(), Value::from_safe_string(content));
    layout.insert("__brand_name".to_owned(), Value::from(brand.name()));
    layout.insert(
        "__logo_url".to_owned(),
        Value::from(brand.logo_url().unwrap_or_default()),
    );
    if let Some(footer) = footer {
        layout.insert("__footer".to_owned(), Value::from(footer));
    }
    let shape = if has_footer { "footer" } else { "plain" };
    let html = render_part(
        layouts,
        &format!("layout/{layout_locale}/{}/{shape}", brand.key()),
        &Value::from(layout),
    )?;
    let html = match (brand, ASSET_ORIGIN.as_deref()) {
        (EmailBrand::WeldSuite { .. }, Some(origin)) => with_logo_from(&html, origin),
        _ => html,
    };
    let text = render_part(templates, &name(&format!("text/{}", brand.key())), &ctx)?;
    Ok(RenderedEmail {
        subject,
        html,
        text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOCALES: [&str; 4] = ["en", "nl", "es", "fr"];
    const BRANDS: [&str; 3] = ["weldsuite", "workspace", "workspace_logo"];

    /// A file the export wrote but nobody compiled in would be dead weight;
    /// one compiled in but no longer exported would be stale.
    #[test]
    fn every_export_is_compiled_in() {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../catalogs/emails/templates"
        );
        let mut exported: Vec<String> = std::fs::read_dir(dir)
            .expect("templates dir")
            .filter_map(Result::ok)
            .filter_map(|e| {
                e.file_name()
                    .to_str()?
                    .strip_suffix(".json")
                    .map(str::to_owned)
            })
            .collect();
        exported.sort();
        let listed: Vec<String> = TEMPLATE_FILES
            .iter()
            .map(|(id, _)| (*id).to_owned())
            .collect();
        assert_eq!(listed, exported);
    }

    #[test]
    fn the_logo_comes_from_the_platform_the_install_names() {
        let layout = CATALOG
            .compiled
            .env
            .get_template("layout/en/weldsuite/plain")
            .expect("layout")
            .render(minijinja::context! {
                __content => "",
                __preview => "",
                __brand_name => "WeldSuite",
                __logo_url => "",
            })
            .expect("render");
        assert!(
            layout.contains(HOSTED_LOGO_URL),
            "the export moved the logo"
        );
        let own = with_logo_from(&layout, "https://weldsuite.example.com");
        assert!(!own.contains("weldsuite.eu/email"));
        assert!(own.contains("https://weldsuite.example.com/email/weldsuite-logo.png"));
        assert_eq!(
            http_origin(" https://weldsuite.example.com/app/ ").as_deref(),
            Some("https://weldsuite.example.com")
        );
        assert_eq!(http_origin("ftp://files.example"), None);
        assert_eq!(http_origin("not a url"), None);
    }

    #[test]
    fn every_locale_and_brand_has_a_layout() {
        for locale in LOCALES {
            for brand in BRANDS {
                for shape in ["plain", "footer"] {
                    assert!(
                        CATALOG
                            .compiled
                            .env
                            .get_template(&format!("layout/{locale}/{brand}/{shape}"))
                            .is_ok()
                    );
                }
            }
        }
    }

    /// Every language with email strings has its own templates: the
    /// hand-kept four compiled at start, the others from `locales/`, each
    /// with every template and every brand's layout.
    #[test]
    fn every_language_has_every_template() {
        let ids: BTreeSet<&str> = CATALOG.flags.keys().map(String::as_str).collect();
        for locale in crate::data::locales() {
            let compiled = compiled_for(locale)
                .unwrap_or_else(|| panic!("{locale} has email strings but no templates"));
            let translated: BTreeSet<&str> = compiled
                .translated
                .iter()
                .filter(|(_, l)| l == locale)
                .map(|(id, _)| id.as_str())
                .collect();
            assert_eq!(translated, ids, "{locale}");
            for brand in BRANDS {
                for shape in ["plain", "footer"] {
                    assert!(
                        compiled
                            .env
                            .get_template(&format!("layout/{locale}/{brand}/{shape}"))
                            .is_ok(),
                        "{locale} {brand} {shape}"
                    );
                }
            }
        }
        // The hand-kept four are not in `locales/` too.
        for locale in LOCALES {
            assert!(MEMORY_FILES.iter().all(|(code, _)| *code != locale));
        }
    }

    #[test]
    fn unknown_templates_and_flags_are_refused() {
        let brand = EmailBrand::weldsuite("WeldSign");
        assert!(matches!(
            render("nope", EmailLocale::EN, &brand, &[], BTreeMap::new()),
            Err(EmailError::Unknown(_))
        ));
        assert!(matches!(
            render(
                "sign.code",
                EmailLocale::EN,
                &brand,
                &["bogus"],
                BTreeMap::new()
            ),
            Err(EmailError::Unknown(_))
        ));
        // A missing placeholder is an error, not an empty string.
        assert!(matches!(
            render("sign.code", EmailLocale::EN, &brand, &[], BTreeMap::new()),
            Err(EmailError::Template(_))
        ));
    }
}
