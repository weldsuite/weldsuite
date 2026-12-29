//! Publishing to the networks with WeldSuite's own app at each of them (ADR
//! SOC-009). A member connects accounts ([`connect`]); the `social-publish`
//! job sends the posts that are due ([`sweep`]). Each app is optional: without
//! its keys its networks can't be connected, and accounts are added by hand
//! for planning.

pub(crate) mod connect;
mod linkedin;
mod meta;
pub(crate) mod sweep;

use std::sync::Arc;

use serde_json::Value;
use time::{Duration, OffsetDateTime};
use weldsuite_db::{Keyring, PgPool};
use weldsuite_outside_eu::ServiceId;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};
use weldsuite_schema::tenant::enums::SocialPlatform;

/// The due-index kind of the workspaces with posts to publish.
pub const DUE_KIND: &str = "social_publish";

/// The keys of an app at a network.
#[derive(Clone)]
pub struct AppKeys {
    pub id: String,
    pub secret: String,
}

impl std::fmt::Debug for AppKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppKeys")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

/// What publishing needs from the server.
#[derive(Clone)]
pub struct Publishing {
    /// Opens the stored tokens.
    pub keyring: Keyring,
    /// The install's public origin, where the networks redirect to.
    pub public_url: String,
    /// Where the platform is served: where the callback sends the member.
    pub app_url: String,
    /// Signs the OAuth `state`.
    pub state_secret: String,
    /// `SOCIAL_META_APP_ID` and `SOCIAL_META_APP_SECRET`: Facebook and
    /// Instagram.
    pub meta: Option<AppKeys>,
    /// `SOCIAL_LINKEDIN_CLIENT_ID` and `SOCIAL_LINKEDIN_CLIENT_SECRET`.
    pub linkedin: Option<AppKeys>,
    /// The networks' APIs.
    pub http: OutboundHttp,
    /// The pictures of a post, by a link a member gave: reaches public
    /// addresses only.
    pub media_http: OutboundHttp,
    /// The master database, for the due index.
    pub master: PgPool,
}

impl std::fmt::Debug for Publishing {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Publishing")
            .field("public_url", &self.public_url)
            .field("meta", &self.meta)
            .field("linkedin", &self.linkedin)
            .finish_non_exhaustive()
    }
}

/// An app WeldSuite has at a company, and the networks it reaches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum App {
    Meta,
    LinkedIn,
}

impl App {
    pub(crate) const ALL: [Self; 2] = [Self::Meta, Self::LinkedIn];

    /// The name in the routes.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Meta => "meta",
            Self::LinkedIn => "linkedin",
        }
    }

    pub(crate) fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|app| app.as_str() == text)
    }

    /// The networks it connects.
    pub(crate) fn platforms(self) -> &'static [&'static str] {
        match self {
            Self::Meta => &["facebook", "instagram"],
            Self::LinkedIn => &["linkedin"],
        }
    }

    /// The switch a workspace on the EU edition turns on first.
    pub(crate) fn service(self) -> ServiceId {
        match self {
            Self::Meta => ServiceId::MetaSocial,
            Self::LinkedIn => ServiceId::LinkedIn,
        }
    }

    /// The app that publishes to a network.
    pub(crate) fn of(platform: SocialPlatform) -> Option<Self> {
        match platform {
            SocialPlatform::Facebook | SocialPlatform::Instagram => Some(Self::Meta),
            SocialPlatform::Linkedin => Some(Self::LinkedIn),
            SocialPlatform::Twitter | SocialPlatform::Tiktok => None,
        }
    }
}

impl Publishing {
    pub(crate) fn keys(&self, app: App) -> Option<&AppKeys> {
        match app {
            App::Meta => self.meta.as_ref(),
            App::LinkedIn => self.linkedin.as_ref(),
        }
    }

    /// Whether any app is set up.
    #[must_use]
    pub fn is_configured(&self) -> bool {
        self.meta.is_some() || self.linkedin.is_some()
    }

    /// Where the network sends the member back to: the address registered with
    /// the app.
    pub(crate) fn callback_url(&self, app: App) -> String {
        format!(
            "{}/api/social-accounts/callback/{}",
            self.public_url.trim_end_matches('/'),
            app.as_str()
        )
    }
}

/// An account a member may publish to, as its network gave it.
#[derive(Clone)]
pub(crate) struct Found {
    pub(crate) platform: SocialPlatform,
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) username: Option<String>,
    pub(crate) profile_url: Option<String>,
    pub(crate) avatar_url: Option<String>,
    pub(crate) tokens: Tokens,
}

/// An access token and what comes with it.
#[derive(Clone)]
pub(crate) struct Tokens {
    pub(crate) access: String,
    pub(crate) refresh: Option<String>,
    /// `None`: it doesn't expire by itself.
    pub(crate) expires_at: Option<OffsetDateTime>,
}

impl Tokens {
    /// An OAuth token answer.
    fn read(body: &Value) -> Option<Self> {
        Some(Self {
            access: text(body, "access_token")?,
            refresh: text(body, "refresh_token"),
            expires_at: body
                .get("expires_in")
                .and_then(Value::as_i64)
                .map(|seconds| OffsetDateTime::now_utc() + Duration::seconds(seconds)),
        })
    }
}

/// A picture of a post.
#[derive(Debug, Clone)]
pub(crate) struct Picture {
    pub(crate) url: String,
    pub(crate) mime: String,
    pub(crate) alt: Option<String>,
}

/// What goes out to one account.
#[derive(Debug, Clone)]
pub(crate) struct Outgoing {
    pub(crate) text: String,
    pub(crate) pictures: Vec<Picture>,
}

/// A post on its network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Posted {
    pub(crate) id: String,
    pub(crate) url: Option<String>,
}

/// Why a network did not do what it was asked. The platform names the codes
/// ([`Problem::code`]); a network's own words are shown as they are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Problem {
    /// No answer. A post may have gone out.
    Unreachable,
    /// The account must be connected again.
    Reconnect,
    /// A post this network doesn't take.
    Unfit(&'static str),
    /// The network's own words.
    Refused(String),
}

impl Problem {
    /// What is stored with the post: a code the platform translates, or the
    /// network's words.
    pub(crate) fn code(&self) -> String {
        match self {
            Self::Unreachable => "unreachable".to_owned(),
            Self::Reconnect => "reconnect".to_owned(),
            Self::Unfit(code) => (*code).to_owned(),
            Self::Refused(words) => words.chars().take(500).collect(),
        }
    }
}

pub(crate) fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// Sends a request. The error is never logged with its address, which can
/// hold a token.
async fn send(http: &OutboundHttp, request: HttpRequest) -> Result<HttpResponse, Problem> {
    http.send(request).await.map_err(|_| Problem::Unreachable)
}

/// `name=value&…`.
fn form(fields: &[(&str, &str)]) -> String {
    let mut body = url::form_urlencoded::Serializer::new(String::new());
    for (name, value) in fields {
        body.append_pair(name, value);
    }
    body.finish()
}

/// A form post.
fn form_request(url: String, fields: &[(&str, &str)]) -> HttpRequest {
    HttpRequest {
        method: "POST".to_owned(),
        url,
        headers: vec![(
            "content-type".to_owned(),
            "application/x-www-form-urlencoded".to_owned(),
        )],
        body: Some(form(fields).into_bytes()),
    }
}

/// The page where a member lets WeldSuite publish.
fn authorize_url(base: &str, keys: &AppKeys, redirect: &str, state: &str, scope: &str) -> String {
    let query = form(&[
        ("response_type", "code"),
        ("client_id", &keys.id),
        ("redirect_uri", redirect),
        ("state", state),
        ("scope", scope),
    ]);
    format!("{base}?{query}")
}

/// Has the job look at the workspace no later than `at`.
pub(crate) async fn mark(
    publishing: Option<&Arc<Publishing>>,
    workspace: &str,
    at: OffsetDateTime,
) {
    if let Some(publishing) = publishing.filter(|p| p.is_configured()) {
        weldsuite_db::due_index::mark_due(&publishing.master, DUE_KIND, workspace, at).await;
    }
}

#[cfg(test)]
mod tests;
