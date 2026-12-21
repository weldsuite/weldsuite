//! System email, as `@weldsuite/emails` sends it from the workers: the same
//! templates, the same subjects, HTML and plain text, sent from
//! `notifications@mail.weldsuite.eu` under the module's or the workspace's
//! name, through the `SystemMail` port (SMTP on Kubernetes).
//!
//! # Where the templates come from
//!
//! The React Email templates stay the one source. `pnpm rust:emails`
//! (`scripts/rust-emails.ts`) renders each one to minijinja templates under
//! `rust/catalogs/emails/`, compiled into this crate, and CI fails when the
//! export is stale:
//!
//! - Every string prop is rendered as a sentinel and becomes a placeholder
//!   (`{{ title }}`); this crate escapes values exactly as React does.
//! - Every branch a template takes on its props is a **flag**, and every
//!   combination of flags is its own **variant**, rendered by React. Rust
//!   re-implements no template logic, it only picks the variant: a request
//!   with a message and an expiry date is variant `message+expires`.
//! - A list (the rows of a report) is a loop in the exported template: React
//!   rendered one sample row per shape a row can take, and Rust passes the
//!   rows, each with its `shape` ([`desk`]).
//! - Dates are formatted here (`formatDate`: `Saturday, February 3, 2001`,
//!   `zaterdag 3 februari 2001`), in the recipient's time zone.
//! - A list of rows (`<Details>`, `<List>`: WeldForms' answers and digest)
//!   is a loop over `rows`, its body exported from React like a variant;
//!   a row's optional parts make row variants, named per row (`v`).
//! - The layout (logo, inbox preview, footer) is stored once per locale and
//!   brand and wrapped around the variant's content; the plain text is stored
//!   per brand.
//!
//! The typed functions in [`sign`] (and [`hr`], [`desk`], …) choose flags and placeholders for each
//! template the way its React component does; [`render`] is the generic entry.
//!
//! # Not supported yet
//!
//! A workspace brand with the "Sent via WeldSuite" line turned off
//! (`poweredBy: false`, white-label portals): no exported layout has it.

pub mod ai;
pub mod auth;
pub mod billing;
pub mod booking;
pub mod calendar;
mod catalog;
pub mod commerce;
mod data;
mod date;
pub mod desk;
mod escape;
pub mod flow;
pub mod forms;
pub mod hr;
pub mod ics;
pub mod meet;
pub mod panel;
pub mod panel_monitor;
pub mod portal;
pub mod reach;
mod send;
pub mod sign;
mod when;
pub mod workspace;

pub use catalog::{EmailError, RenderedEmail, render};
pub use data::strings;
pub use date::format_date;
pub use send::{SYSTEM_FROM_ADDRESS, SystemEmail, WithFromAddress, send_system_email};
pub use when::{EndTime, format_time, format_when};

/// `workspaceAppUrl(baseUrl, clerkOrgId, path)` (`links.ts`): a platform
/// link inside the workspace (`/w/<org>/…`) when its Clerk org id is known,
/// else at the platform's root.
pub fn workspace_app_url(base_url: &str, clerk_org_id: Option<&str>, path: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    let inner = if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("/{path}")
    };
    match clerk_org_id.filter(|org| !org.is_empty()) {
        Some(org) => format!("{base}/w/{}{inner}", encode_uri_component(org)),
        None => format!("{base}{inner}"),
    }
}

/// `encodeURIComponent(text)`.
fn encode_uri_component(text: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            out.push(char::from(byte));
        } else {
            out.push('%');
            out.push(char::from(HEX[usize::from(byte >> 4)]));
            out.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    }
    out
}

/// The recipient's language (`EmailLocale`): a language with email strings
/// under `rust/catalogs/emails` (`pnpm rust:emails`). The server writes in more
/// languages than it has email templates for (`weldsuite_i18n::Locale`: the
/// translation-memory languages have no pre-rendered mail); a recipient who
/// speaks one of those gets the next candidate's language, else English, never
/// an English mail with another language's dates. A template a language has no
/// translation of is sent in English.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct EmailLocale(weldsuite_i18n::Locale);

impl EmailLocale {
    /// English, the language every template exists in.
    pub const EN: Self = Self(weldsuite_i18n::Locale::EN);

    pub fn as_str(self) -> &'static str {
        self.0.as_str()
    }

    /// Whether mail can be written in `locale`: it has email strings.
    fn parse(tag: &str) -> Option<weldsuite_i18n::Locale> {
        weldsuite_i18n::Locale::parse(tag)
            .filter(|locale| data::locales().any(|code| code == locale.as_str()))
    }

    /// `nl-BE` as Dutch; English for a tag without email strings.
    #[must_use]
    pub fn from_tag(tag: &str) -> Self {
        Self(Self::parse(tag).unwrap_or_default())
    }

    /// `resolveEmailLocale`: the first candidate whose base language has
    /// email strings (`nl-BE` → `nl`), else English.
    pub fn resolve<'a>(candidates: impl IntoIterator<Item = Option<&'a str>>) -> Self {
        Self(
            candidates
                .into_iter()
                .flatten()
                .find_map(Self::parse)
                .unwrap_or_default(),
        )
    }
}

/// Who the email looks like it comes from (`EmailBrand`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EmailBrand {
    /// Mail to workspace members: WeldSuite's logo, the module as sender name.
    WeldSuite { module: Option<String> },
    /// Mail to people outside the workspace: its name or logo and accent
    /// colour, and a "Sent via WeldSuite" footer.
    Workspace {
        name: String,
        logo_url: Option<String>,
        accent_color: Option<String>,
    },
}

impl EmailBrand {
    pub fn weldsuite(module: &str) -> Self {
        Self::WeldSuite {
            module: Some(module.to_owned()),
        }
    }

    /// The From display name when the caller sets none (`senderNameOf`).
    pub fn sender_name(&self) -> &str {
        match self {
            Self::WeldSuite { module } => module.as_deref().unwrap_or("WeldSuite"),
            Self::Workspace { name, .. } => name,
        }
    }

    /// The accent colour (`accentOf`): a workspace's own when it is a plain
    /// hex colour, else the theme's.
    pub fn accent(&self) -> String {
        if let Self::Workspace {
            accent_color: Some(color),
            ..
        } = self
        {
            let color = color.trim();
            let hex = color.strip_prefix('#').is_some_and(|digits| {
                (digits.len() == 3 || digits.len() == 6)
                    && digits.bytes().all(|b| b.is_ascii_hexdigit())
            });
            if hex {
                return color.to_owned();
            }
        }
        catalog::theme_accent().to_owned()
    }

    /// The logo URL when it is a valid `https` URL, normalised as
    /// `new URL(...).toString()` (`logoUrlOf`).
    pub fn logo_url(&self) -> Option<String> {
        let Self::Workspace {
            logo_url: Some(logo),
            ..
        } = self
        else {
            return None;
        };
        let url = url::Url::parse(logo).ok()?;
        (url.scheme() == "https").then(|| url.to_string())
    }

    /// Which exported layout and plain text this brand uses.
    pub(crate) fn key(&self) -> &'static str {
        match self {
            Self::WeldSuite { .. } => "weldsuite",
            Self::Workspace { .. } if self.logo_url().is_some() => "workspace_logo",
            Self::Workspace { .. } => "workspace",
        }
    }

    pub(crate) fn name(&self) -> &str {
        match self {
            Self::WeldSuite { .. } => "WeldSuite",
            Self::Workspace { name, .. } => name,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locales_resolve_like_typescript() {
        let nl = EmailLocale::from_tag("nl");
        assert_ne!(nl, EmailLocale::EN);
        assert_eq!(EmailLocale::resolve([Some("nl-BE")]), nl);
        assert_eq!(EmailLocale::resolve([Some("xx"), Some("NL")]), nl);
        assert_eq!(EmailLocale::resolve([None, Some("xx")]), EmailLocale::EN);
    }

    /// Every language of the platform has email strings; a tag that is none of
    /// them goes to the next candidate's language, else English.
    #[test]
    fn mail_is_written_in_every_language() {
        assert_eq!(crate::data::locales().count(), 40);
        let nl = EmailLocale::from_tag("nl");
        let pl = EmailLocale::from_tag("pl-PL");
        assert_eq!(pl.as_str(), "pl");
        assert_eq!(EmailLocale::from_tag("nb-NO").as_str(), "no");
        assert_eq!(EmailLocale::resolve([Some("pl"), Some("nl")]), pl);
        assert_eq!(EmailLocale::resolve([Some("ja"), Some("nl")]), nl);
        assert_eq!(EmailLocale::resolve([Some("ja")]), EmailLocale::EN);
    }

    #[test]
    fn brands_like_typescript() {
        let workspace = |logo: Option<&str>, color: Option<&str>| EmailBrand::Workspace {
            name: "Acme".to_owned(),
            logo_url: logo.map(str::to_owned),
            accent_color: color.map(str::to_owned),
        };
        assert_eq!(workspace(None, Some(" #4F46e5 ")).accent(), "#4F46e5");
        assert_eq!(
            workspace(None, Some("red; x")).accent(),
            catalog::theme_accent()
        );
        assert_eq!(
            workspace(Some("https://Acme.example/logo.png"), None)
                .logo_url()
                .as_deref(),
            Some("https://acme.example/logo.png")
        );
        assert_eq!(
            workspace(Some("http://acme.example/l.png"), None).logo_url(),
            None
        );
        assert_eq!(
            workspace(Some("https://acme.example"), None).key(),
            "workspace_logo"
        );
        assert_eq!(workspace(None, None).key(), "workspace");
        assert_eq!(EmailBrand::weldsuite("WeldSign").sender_name(), "WeldSign");
    }

    #[test]
    fn workspace_links_like_typescript() {
        assert_eq!(
            workspace_app_url(" https://app.test// ", Some("org_a b"), "weldpanel"),
            "https://app.test/w/org_a%20b/weldpanel"
        );
        assert_eq!(
            workspace_app_url("https://app.test", None, "/weldpanel/settings?tab=usage"),
            "https://app.test/weldpanel/settings?tab=usage"
        );
        assert_eq!(
            workspace_app_url("https://app.test", Some(""), "/x"),
            "https://app.test/x"
        );
    }
}
