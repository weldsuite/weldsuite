//! WeldMail's phishing checks at delivery, per mailbox (ADR MAIL-021): what
//! only the workspace can tell. A colleague's or a contact's name on an
//! outside address, a domain that looks like the workspace's own, a
//! different reply address, a link that shows another address than it opens,
//! a file type that can run code, and a sender somebody reported.
//!
//! Each sign has a weight. The sum decides what happens, by the level an
//! admin chose ([`ProtectionLevel`]): below the threshold the message keeps
//! its place and its view warns, with the reasons; from the threshold it is
//! phishing and goes to Spam. The signs are entries of the message's
//! `threats` (`kind` `signal`), next to those of [`crate::threats`].
//!
//! [`detect`] is pure; [`load_workspace`] reads what it needs.

use std::collections::BTreeSet;
use std::sync::LazyLock;

use regex::Regex;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization as _;
use weldsuite_db::{PgPool, orm};
use weldsuite_mail_domain::phishing::{ProtectionLevel, load_protection};
use weldsuite_mail_domain::threats::{decode_entities, is_homograph, normalize_url};
use weldsuite_schema::tenant::enums::MailDomainDnsStatus;
use weldsuite_schema::tenant::{mail_accounts, mail_domains, people, workspace_members};

use crate::mime::js_trim;
use crate::parsed::{ParsedEmail, header_value};
use crate::spam::{FREE_MAIL_DOMAINS, domain_of};

/// Link findings kept on one message.
const MAX_LINK_SIGNALS: usize = 5;
/// Attachment findings kept on one message.
const MAX_FILE_SIGNALS: usize = 10;
/// The longest name or link text kept.
const MAX_TEXT: usize = 100;
/// A contact this old is somebody the workspace knows. Every sender becomes a
/// contact with their first message, so a new one says nothing.
const KNOWN_AFTER: time::Duration = time::Duration::days(14);

/// Files that run code when opened.
const EXECUTABLE: &[&str] = &[
    "exe", "scr", "bat", "cmd", "com", "pif", "cpl", "js", "jse", "vbs", "vbe", "wsf", "wsh",
    "hta", "ps1", "msi", "msp", "jar", "lnk", "reg", "dll", "scf", "iso", "img", "vhd", "vhdx",
    "appx", "msix", "apk",
];
/// Office files that carry macros.
const MACRO: &[&str] = &[
    "docm", "dotm", "xlsm", "xltm", "xlam", "pptm", "potm", "ppam", "ppsm", "sldm",
];
/// Web pages: a sign-in page as a file never meets a link check.
const WEB_PAGE: &[&str] = &["html", "htm", "shtml", "xhtml", "mht", "mhtml"];

/// Services that rewrite links on the way, so the text and the target differ
/// on honest mail.
const LINK_REWRITERS: &[&str] = &[
    "outlook.com",
    "urldefense.com",
    "urldefense.us",
    "proofpoint.com",
    "mimecast.com",
    "mimecastprotect.com",
    "barracudanetworks.com",
    "sophos.com",
    "trendmicro.com",
];

/// The endings a bare `name.tld` in a link's text must have to count as an
/// address: `main.rs` and `readme.md` are files.
const TEXT_TLDS: &[&str] = &[
    "com", "net", "org", "eu", "info", "biz", "nl", "be", "de", "fr", "uk", "es", "it", "lu", "at",
    "ch", "dk", "se", "no", "fi", "ie", "pt", "cz", "us", "ca", "gov", "edu",
];

/// Mailboxes that send for a service, on behalf of the person they name.
const AUTOMATED_LOCALS: &[&str] = &[
    "noreply",
    "no-reply",
    "no_reply",
    "donotreply",
    "do-not-reply",
    "notification",
    "notifications",
    "notify",
];

/// One sign of phishing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Signal {
    /// A member's name on an address that is not theirs or the workspace's.
    ColleagueName {
        name: String,
        domain: String,
    },
    /// A contact's name on an unknown free mailbox, where the contact has an
    /// address of their own.
    ContactName {
        name: String,
        domain: String,
    },
    /// A domain that reads like the workspace's own. `close` when it could
    /// also be an honest other name.
    LookalikeDomain {
        domain: String,
        own: String,
        close: bool,
    },
    /// A domain written in another alphabet's look-alike letters.
    HomographDomain {
        domain: String,
    },
    /// The workspace's own domain, on mail that failed its DMARC or that
    /// nothing vouches for.
    OwnDomainSpoofed {
        domain: String,
    },
    /// Mail its domain did not vouch for.
    Unverified {
        domain: String,
    },
    /// Answers go to another domain than the sender's.
    ReplyTo {
        address: String,
        domain: String,
    },
    /// A link whose text is one address and whose target another.
    LinkText {
        text: String,
        host: String,
    },
    ExecutableFile {
        file_name: String,
    },
    MacroFile {
        file_name: String,
    },
    WebPageFile {
        file_name: String,
    },
    /// Somebody in the workspace reported the sender.
    Reported {
        address: String,
    },
    /// The first mail from this address (the strict level only).
    FirstContact {
        address: String,
    },
}

impl Signal {
    /// The `reason` of the `threats` entry.
    pub fn code(&self) -> &'static str {
        match self {
            Self::ColleagueName { .. } => "colleague_name",
            Self::ContactName { .. } => "contact_name",
            Self::LookalikeDomain { .. } => "lookalike_domain",
            Self::HomographDomain { .. } => "homograph_domain",
            Self::OwnDomainSpoofed { .. } => "own_domain_spoofed",
            Self::Unverified { .. } => "sender_unverified",
            Self::ReplyTo { .. } => "reply_to_mismatch",
            Self::LinkText { .. } => "link_text_mismatch",
            Self::ExecutableFile { .. } => "executable_file",
            Self::MacroFile { .. } => "macro_file",
            Self::WebPageFile { .. } => "web_page_file",
            Self::Reported { .. } => "reported_sender",
            Self::FirstContact { .. } => "first_contact",
        }
    }

    fn weight(&self) -> u32 {
        match self {
            Self::LookalikeDomain { close: false, .. } | Self::HomographDomain { .. } => 5,
            Self::ColleagueName { .. }
            | Self::OwnDomainSpoofed { .. }
            | Self::ExecutableFile { .. }
            | Self::Reported { .. } => 3,
            Self::LookalikeDomain { close: true, .. }
            | Self::ContactName { .. }
            | Self::Unverified { .. }
            | Self::ReplyTo { .. }
            | Self::LinkText { .. } => 2,
            Self::MacroFile { .. } | Self::WebPageFile { .. } => 1,
            Self::FirstContact { .. } => 0,
        }
    }

    /// Too common on honest mail to warn about alone, below the strict level.
    fn is_weak(&self) -> bool {
        matches!(self, Self::ReplyTo { .. })
    }

    fn to_json(&self, verdict: &str) -> Value {
        let mut out = json!({ "kind": "signal", "verdict": verdict, "reason": self.code() });
        let mut set = |key: &str, value: &str| out[key] = json!(value);
        match self {
            Self::ColleagueName { name, domain } | Self::ContactName { name, domain } => {
                set("name", name);
                set("domain", domain);
            }
            Self::LookalikeDomain { domain, own, .. } => {
                set("domain", domain);
                set("ownDomain", own);
            }
            Self::HomographDomain { domain }
            | Self::OwnDomainSpoofed { domain }
            | Self::Unverified { domain } => {
                set("domain", domain);
            }
            Self::ReplyTo { address, domain } => {
                set("address", address);
                set("domain", domain);
            }
            Self::LinkText { text, host } => {
                set("text", text);
                set("host", host);
            }
            Self::ExecutableFile { file_name }
            | Self::MacroFile { file_name }
            | Self::WebPageFile { file_name } => set("fileName", file_name),
            Self::Reported { address } | Self::FirstContact { address } => {
                set("address", address);
            }
        }
        out
    }
}

/// What the checks found in one message for one mailbox.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Findings {
    pub signals: Vec<Signal>,
    /// The message goes to Spam.
    pub is_phishing: bool,
}

impl Findings {
    /// The entries for the message's `threats`.
    pub fn to_json(&self) -> Vec<Value> {
        let verdict = if self.is_phishing {
            "phishing"
        } else {
            "suspicious"
        };
        self.signals.iter().map(|s| s.to_json(verdict)).collect()
    }
}

/// What the workspace knows, for one message.
#[derive(Debug, Clone, Default)]
pub struct Workspace {
    pub level: ProtectionLevel,
    /// The sender was reported.
    pub reported: bool,
    /// The workspace's verified mail domains, lower case.
    pub own_domains: Vec<String>,
    /// Its members' and mailboxes' addresses, lower case.
    pub own_addresses: BTreeSet<String>,
    /// Its members: name and address.
    pub members: Vec<(String, Option<String>)>,
    pub sender: SenderHistory,
    /// The addresses of the contacts who carry the sender's name.
    pub namesakes: Vec<String>,
    /// The mailbox trusts the sender: a conversation that is not spam, or
    /// "Not spam".
    pub trusted: bool,
}

/// How long the workspace has had the sender as a contact.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum SenderHistory {
    #[default]
    New,
    Recent,
    Known,
}

/// The registrable domain (`mail.example.co.uk` → `example.co.uk`), or the
/// host itself.
fn registrable(host: &str) -> &str {
    psl::domain_str(host).unwrap_or(host)
}

fn is_free_mail(domain: &str) -> bool {
    FREE_MAIL_DOMAINS.contains(&domain)
}

/// `host` is `domain` or under it.
fn is_within(host: &str, domain: &str) -> bool {
    host.strip_suffix(domain)
        .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

fn cut(text: &str) -> String {
    js_trim(text).chars().take(MAX_TEXT).collect()
}

/// A person's name as a set of plain words, so "Berg, Zoë van den" is "Zoe
/// van den Berg". `None` for fewer than two words: a first name alone is
/// nobody in particular.
fn name_words(name: &str) -> Option<Vec<String>> {
    let plain: String = name
        .nfkd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect();
    let mut words: Vec<String> = plain
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect();
    words.sort_unstable();
    (words.len() >= 2).then_some(words)
}

/// A label as the eye reads it: `rn` is `m`, `1` is `l`, `0` is `o`.
fn skeleton(label: &str) -> String {
    label
        .replace("rn", "m")
        .replace("vv", "w")
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' | 'i' => 'l',
            '3' => 'e',
            '5' => 's',
            other => other,
        })
        .collect()
}

/// Whether one letter added, dropped, changed or swapped with the next turns
/// `a` into `b`.
fn is_one_typo(a: &str, b: &str) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    let start = short.iter().zip(&long).take_while(|(x, y)| x == y).count();
    let (rest_short, rest_long) = (&short[start..], &long[start..]);
    match long.len() - short.len() {
        0 => match (rest_short, rest_long) {
            ([_, x @ ..], [_, y @ ..]) if x == y => true,
            ([a1, a2, x @ ..], [b1, b2, y @ ..]) => a1 == b2 && a2 == b1 && x == y,
            _ => false,
        },
        1 => rest_short == &rest_long[1..],
        _ => false,
    }
}

/// How `domain` resembles `own`, one of the workspace's domains:
/// `Some(false)` when it can only be a copy, `Some(true)` when it is close.
fn resembles(domain: &str, own: &str) -> Option<bool> {
    let own = registrable(own);
    let theirs = registrable(domain);
    if theirs == own {
        return None;
    }
    // `weldsuite.eu.login.example`: the whole domain inside another.
    if format!(".{domain}.").contains(&format!(".{own}.")) {
        return Some(false);
    }
    let own_label = own.split('.').next().unwrap_or(own);
    let label = theirs.split('.').next().unwrap_or(theirs);
    let length = own_label.chars().count();
    if length < 4 {
        return None;
    }
    if label != own_label && skeleton(label) == skeleton(own_label) {
        return Some(false);
    }
    let part_of = length >= 5 && label.contains('-') && label.split('-').any(|p| p == own_label);
    let extended = length >= 7 && (label.starts_with(own_label) || label.ends_with(own_label));
    let hyphenated = label.replace('-', "") == own_label.replace('-', "");
    let typo = length >= 6 && is_one_typo(label, own_label);
    (part_of || extended || hyphenated || typo).then_some(true)
}

/// Mail a service sends to many, or for the person it names: its links are
/// tracked and its reply address is the person's.
fn is_bulk(email: &ParsedEmail) -> bool {
    ["list-unsubscribe", "list-id"]
        .iter()
        .any(|name| header_value(&email.headers, name).is_some())
}

/// A notification a service sends in a person's name ("Anna de Vries"
/// <notifications@github.com>), from a domain that vouches for it.
fn is_service_mail(email: &ParsedEmail, domain: &str) -> bool {
    let local = email
        .from
        .email
        .split('@')
        .next()
        .unwrap_or_default()
        .to_lowercase();
    email.dmarc_status.as_deref() == Some("pass")
        && !is_free_mail(domain)
        && (is_bulk(email) || AUTOMATED_LOCALS.iter().any(|l| local.contains(l)))
}

/// The domain failed the message's DMARC, or nothing at all vouches for it.
fn is_unverified(email: &ParsedEmail) -> bool {
    let results = [&email.spf_status, &email.dkim_status, &email.dmarc_status];
    email.dmarc_status.as_deref() == Some("fail")
        || results.iter().all(|r| {
            r.as_deref()
                .is_some_and(|r| !matches!(r, "pass" | "temperror"))
        })
}

static ANCHOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>(.*?)</a\s*>"#)
        .unwrap_or_else(|e| panic!("{e}"))
});
static TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<[^>]*>").unwrap_or_else(|e| panic!("{e}")));

/// The host a link's whole text names, when the text is an address.
fn shown_host(text: &str) -> Option<String> {
    let text = js_trim(text).to_lowercase();
    if text.is_empty() || text.contains(char::is_whitespace) || text.contains('@') {
        return None;
    }
    let written_out = ["http://", "https://", "www."]
        .iter()
        .any(|p| text.starts_with(p));
    let url = if text.contains("://") {
        normalize_url(&text)?
    } else {
        normalize_url(&format!("https://{text}"))?
    };
    let host = url.host_str()?.to_owned();
    let (_, tld) = host.rsplit_once('.')?;
    (written_out || TEXT_TLDS.contains(&tld)).then_some(host)
}

/// The links whose text is one address and whose target is another.
fn link_signals(email: &ParsedEmail, from_domain: &str) -> Vec<Signal> {
    let Some(html) = email.html_body.as_deref() else {
        return Vec::new();
    };
    let sender = registrable(from_domain);
    let mut out: Vec<Signal> = Vec::new();
    for link in ANCHOR.captures_iter(html) {
        let href = link.get(1).or(link.get(2)).map_or("", |m| m.as_str());
        let text = TAG.replace_all(link.get(3).map_or("", |m| m.as_str()), "");
        let text = decode_entities(&text);
        let (Some(shown), Some(target)) =
            (shown_host(&text), normalize_url(&decode_entities(href)))
        else {
            continue;
        };
        let Some(host) = target.host_str() else {
            continue;
        };
        let real = registrable(host);
        if real == registrable(&shown) || real == sender || LINK_REWRITERS.contains(&real) {
            continue;
        }
        // The sender's own address behind a click counter.
        if registrable(&shown) == sender && email.dmarc_status.as_deref() == Some("pass") {
            continue;
        }
        let signal = Signal::LinkText {
            text: cut(&text),
            host: cut(host),
        };
        if !out.contains(&signal) {
            out.push(signal);
        }
        if out.len() == MAX_LINK_SIGNALS {
            break;
        }
    }
    out
}

fn file_signals(names: &[String]) -> Vec<Signal> {
    names
        .iter()
        .filter_map(|name| {
            let (_, extension) = js_trim(name).rsplit_once('.')?;
            let extension = extension.to_lowercase();
            let file_name = cut(name);
            if EXECUTABLE.contains(&extension.as_str()) {
                Some(Signal::ExecutableFile { file_name })
            } else if MACRO.contains(&extension.as_str()) {
                Some(Signal::MacroFile { file_name })
            } else if WEB_PAGE.contains(&extension.as_str()) {
                Some(Signal::WebPageFile { file_name })
            } else {
                None
            }
        })
        .take(MAX_FILE_SIGNALS)
        .collect()
}

/// Whose name the sender carries.
fn name_signal(email: &ParsedEmail, domain: &str, workspace: &Workspace) -> Option<Signal> {
    let name = email.from.name.as_deref()?;
    let words = name_words(name)?;
    if is_service_mail(email, domain) {
        return None;
    }
    let colleagues: Vec<_> = workspace
        .members
        .iter()
        .filter(|(member, _)| name_words(member).as_ref() == Some(&words))
        .collect();
    if !colleagues.is_empty() {
        // Their company's domain, where the workspace has none of its own.
        let theirs = colleagues.iter().any(|(_, address)| {
            address
                .as_deref()
                .and_then(domain_of)
                .is_some_and(|own| own == domain && !is_free_mail(domain))
        });
        return (!theirs).then(|| Signal::ColleagueName {
            name: cut(name),
            domain: domain.to_owned(),
        });
    }
    let has_own_address = workspace
        .namesakes
        .iter()
        .filter_map(|address| domain_of(address))
        .any(|own| own != domain && !is_free_mail(&own));
    (has_own_address && is_free_mail(domain) && workspace.sender != SenderHistory::Known).then(
        || Signal::ContactName {
            name: cut(name),
            domain: domain.to_owned(),
        },
    )
}

fn lookalike_signal(domain: &str, workspace: &Workspace) -> Option<Signal> {
    if normalize_url(&format!("https://{domain}")).is_some_and(|url| is_homograph(&url)) {
        return Some(Signal::HomographDomain {
            domain: domain.to_owned(),
        });
    }
    let mut found: Option<(&String, bool)> = None;
    for own in &workspace.own_domains {
        match resembles(domain, own) {
            Some(false) => {
                found = Some((own, false));
                break;
            }
            Some(true) if found.is_none() => found = Some((own, true)),
            _ => {}
        }
    }
    if let Some((own, close)) = found {
        // A close name the workspace has had as a contact for a while is
        // another company's.
        return (!close || workspace.sender != SenderHistory::Known).then(|| {
            Signal::LookalikeDomain {
                domain: domain.to_owned(),
                own: own.clone(),
                close,
            }
        });
    }
    None
}

fn reply_to_signal(email: &ParsedEmail, domain: &str, workspace: &Workspace) -> Option<Signal> {
    let reply = email.reply_to.as_ref()?;
    let address = reply.email.to_lowercase();
    let reply_domain = domain_of(&address)?;
    let ours = workspace.own_addresses.contains(&address)
        || workspace
            .own_domains
            .iter()
            .any(|own| is_within(&reply_domain, own));
    if ours
        || registrable(&reply_domain) == registrable(domain)
        || is_bulk(email)
        || is_service_mail(email, domain)
    {
        return None;
    }
    Some(Signal::ReplyTo {
        address: cut(&address),
        domain: reply_domain,
    })
}

/// The signs of phishing in `email` for a mailbox of `workspace`.
pub fn detect(email: &ParsedEmail, files: &[String], workspace: &Workspace) -> Findings {
    let address = js_trim(&email.from.email).to_lowercase();
    let Some(domain) = domain_of(&address) else {
        return Findings::default();
    };
    let dmarc = email.dmarc_status.as_deref();
    let failed = dmarc == Some("fail");
    let own_domain = workspace
        .own_domains
        .iter()
        .any(|own| is_within(&domain, own));
    let ours = own_domain || workspace.own_addresses.contains(&address);

    let mut signals = Vec::new();
    let unverified = is_unverified(email);
    // Somebody the mailbox trusts, unless the message may not be theirs. The
    // workspace's own address proves nothing on mail that nothing vouches for.
    if (workspace.trusted && !failed) || (ours && !unverified) {
        signals.extend(
            file_signals(files)
                .into_iter()
                .filter(|s| matches!(s, Signal::ExecutableFile { .. })),
        );
    } else {
        if !ours {
            signals.extend(name_signal(email, &domain, workspace));
            signals.extend(lookalike_signal(&domain, workspace));
            if workspace.reported {
                signals.push(Signal::Reported {
                    address: cut(&address),
                });
            }
        }
        if own_domain && unverified {
            signals.push(Signal::OwnDomainSpoofed {
                domain: domain.clone(),
            });
        } else if unverified {
            signals.push(Signal::Unverified {
                domain: domain.clone(),
            });
        }
        signals.extend(reply_to_signal(email, &domain, workspace));
        if !is_bulk(email) {
            signals.extend(link_signals(email, &domain));
        }
        signals.extend(file_signals(files));
        if workspace.sender == SenderHistory::New && !ours {
            signals.push(Signal::FirstContact {
                address: cut(&address),
            });
        }
    }

    // Two links or two files are one sign.
    let mut counted: Vec<&str> = Vec::new();
    let mut score = 0;
    for signal in &signals {
        if !counted.contains(&signal.code()) {
            counted.push(signal.code());
            score += signal.weight();
        }
    }
    let is_phishing = match workspace.level {
        ProtectionLevel::Relaxed => false,
        ProtectionLevel::Standard => score >= 5,
        ProtectionLevel::Strict => score >= 3,
    };
    if workspace.level != ProtectionLevel::Strict {
        signals.retain(|s| !matches!(s, Signal::FirstContact { .. }));
        if signals.iter().all(Signal::is_weak) {
            signals.clear();
        }
    }
    Findings {
        signals,
        is_phishing,
    }
}

/// The sender as a contact, and the contacts who carry the sender's name.
async fn contacts(
    db: &PgPool,
    address: &str,
    name: Option<&str>,
) -> Result<(SenderHistory, Vec<String>), DbErr> {
    use sea_orm::ExprTrait as _;
    let mut wanted = Condition::any().add(weldsuite_db::email_is(people::Column::Email, address));
    let name = name
        .map(|n| js_trim(n).to_lowercase())
        .filter(|n| !n.is_empty());
    if let Some(name) = &name {
        // `people_live_name_idx`.
        wanted = wanted
            .add(Expr::from(Func::lower(Expr::col(people::Column::DisplayName))).eq(name.as_str()));
    }
    let rows: Vec<(Option<String>, time::PrimitiveDateTime)> = people::Entity::find()
        .select_only()
        .columns([people::Column::Email, people::Column::CreatedAt])
        .filter(wanted)
        .filter(people::Column::DeletedAt.is_null())
        .limit(50)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let known_before = time::OffsetDateTime::now_utc() - KNOWN_AFTER;
    let mut history = SenderHistory::New;
    let mut namesakes = Vec::new();
    for (email, created_at) in rows {
        let Some(email) = email.map(|e| e.to_lowercase()) else {
            continue;
        };
        if email != address {
            namesakes.push(email);
        } else if created_at.assume_utc() < known_before {
            history = SenderHistory::Known;
        } else if history == SenderHistory::New {
            history = SenderHistory::Recent;
        }
    }
    Ok((history, namesakes))
}

/// What the workspace of `db` knows for `email`.
pub async fn load_workspace(
    db: &PgPool,
    email: &ParsedEmail,
    trusted: bool,
) -> Result<Workspace, DbErr> {
    let conn = orm(db);
    let address = js_trim(&email.from.email).to_lowercase();
    let protection = load_protection(db, &address).await?;
    let members: Vec<(Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::Name,
            workspace_members::Column::Email,
        ])
        .filter(workspace_members::Column::DeletedAt.is_null())
        .filter(workspace_members::Column::Status.eq("ACTIVE"))
        .into_tuple()
        .all(&conn)
        .await?;
    let mailboxes: Vec<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Email)
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&conn)
        .await?;
    let own_domains: Vec<String> = mail_domains::Entity::find()
        .select_only()
        .column(mail_domains::Column::DomainName)
        .filter(mail_domains::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(mail_domains::Column::DkimVerified.eq(true))
                .add(mail_domains::Column::DnsStatus.eq(MailDomainDnsStatus::Verified)),
        )
        .into_tuple()
        .all(&conn)
        .await?;
    let (sender, namesakes) = contacts(db, &address, email.from.name.as_deref()).await?;
    Ok(Workspace {
        level: protection.level,
        reported: protection.reported,
        own_domains: own_domains.iter().map(|d| d.to_lowercase()).collect(),
        own_addresses: members
            .iter()
            .filter_map(|(_, email)| email.as_deref())
            .chain(mailboxes.iter().map(String::as_str))
            .map(str::to_lowercase)
            .collect(),
        members: members
            .into_iter()
            .filter_map(|(name, email)| Some((name?, email)))
            .collect(),
        sender,
        namesakes,
        trusted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parsed::EmailAddress;

    fn mail(from: &str, name: &str, dmarc: &str) -> ParsedEmail {
        ParsedEmail {
            email_id: "e".to_owned(),
            message_id: "<m@x>".to_owned(),
            from: EmailAddress::new(from, Some(name)),
            to: Vec::new(),
            cc: Vec::new(),
            reply_to: None,
            envelope_to: Vec::new(),
            subject: "Hello".to_owned(),
            text_body: None,
            html_body: None,
            headers: Vec::new(),
            received_at: 0,
            has_attachments: false,
            attachment_count: 0,
            in_reply_to: None,
            references: None,
            spf_status: Some("pass".to_owned()),
            dkim_status: Some("pass".to_owned()),
            dmarc_status: Some(dmarc.to_owned()),
            raw: Vec::new(),
        }
    }

    fn workspace() -> Workspace {
        Workspace {
            own_domains: vec!["weldsuite.eu".to_owned()],
            own_addresses: ["zoe@weldsuite.eu", "zoe.private@gmail.com"]
                .map(str::to_owned)
                .into(),
            members: vec![(
                "Zoë van den Berg".to_owned(),
                Some("zoe@weldsuite.eu".to_owned()),
            )],
            sender: SenderHistory::Known,
            ..Workspace::default()
        }
    }

    fn codes(findings: &Findings) -> Vec<&'static str> {
        findings.signals.iter().map(Signal::code).collect()
    }

    #[test]
    fn a_colleagues_name_on_gmail_warns() {
        let ws = workspace();
        for name in ["Zoe van den Berg", "Berg, Zoë van den"] {
            let found = detect(&mail("ceo.office@gmail.com", name, "pass"), &[], &ws);
            assert_eq!(codes(&found), ["colleague_name"]);
            assert!(!found.is_phishing);
        }
        // Asking for the answer elsewhere makes it phishing.
        let mut email = mail("ceo.office@gmail.com", "Zoe van den Berg", "pass");
        email.reply_to = Some(EmailAddress::new("pay@evil.test", None));
        let found = detect(&email, &[], &ws);
        assert_eq!(codes(&found), ["colleague_name", "reply_to_mismatch"]);
        assert!(found.is_phishing);
        assert_eq!(found.to_json()[0]["verdict"], "phishing");
        let relaxed = Workspace {
            level: ProtectionLevel::Relaxed,
            ..workspace()
        };
        assert!(!detect(&email, &[], &relaxed).is_phishing);
        let strict = Workspace {
            level: ProtectionLevel::Strict,
            ..workspace()
        };
        let plain = mail("ceo.office@gmail.com", "Zoe van den Berg", "pass");
        assert!(detect(&plain, &[], &strict).is_phishing);
    }

    #[test]
    fn a_colleague_is_not_an_impostor() {
        let ws = workspace();
        for (from, name) in [
            ("zoe@weldsuite.eu", "Zoë van den Berg"),
            ("zoe.private@gmail.com", "Zoë van den Berg"),
            ("notifications@github.com", "Zoë van den Berg"),
            ("someone@gmail.com", "Zoë"),
        ] {
            let found = detect(&mail(from, name, "pass"), &[], &ws);
            assert_eq!(found, Findings::default(), "{from}");
        }
        // A free mailbox called "notifications" is no service.
        let found = detect(
            &mail("notifications@gmail.com", "Zoë van den Berg", "pass"),
            &[],
            &ws,
        );
        assert_eq!(codes(&found), ["colleague_name"]);
        // The workspace has no domain of its own: the member's company's.
        let bare = Workspace {
            own_domains: Vec::new(),
            ..workspace()
        };
        let found = detect(
            &mail("z.vandenberg@weldsuite.eu", "Zoë van den Berg", "pass"),
            &[],
            &bare,
        );
        assert_eq!(found, Findings::default());
        // Trusted, until DMARC says it is somebody else.
        let trusted = Workspace {
            trusted: true,
            ..workspace()
        };
        let known = mail("z@home.test", "Zoë van den Berg", "none");
        assert_eq!(detect(&known, &[], &trusted), Findings::default());
        let spoofed = mail("z@home.test", "Zoë van den Berg", "fail");
        assert!(detect(&spoofed, &[], &trusted).is_phishing);
    }

    #[test]
    fn contacts_and_reported_senders() {
        let ws = Workspace {
            namesakes: vec!["pieter@supplier.test".to_owned()],
            sender: SenderHistory::New,
            ..workspace()
        };
        let email = mail("pieter.supplier@gmail.com", "Pieter Smit", "pass");
        assert_eq!(codes(&detect(&email, &[], &ws)), ["contact_name"]);
        let known = Workspace {
            sender: SenderHistory::Known,
            ..ws.clone()
        };
        assert_eq!(detect(&email, &[], &known), Findings::default());
        let reported = Workspace {
            reported: true,
            ..known
        };
        assert_eq!(codes(&detect(&email, &[], &reported)), ["reported_sender"]);
        // Only the strict level mentions a first mail.
        let stranger = mail("info@shop.test", "Shop", "pass");
        assert_eq!(detect(&stranger, &[], &ws), Findings::default());
        let strict = Workspace {
            level: ProtectionLevel::Strict,
            ..ws
        };
        let found = detect(&stranger, &[], &strict);
        assert_eq!(codes(&found), ["first_contact"]);
        assert!(!found.is_phishing);
    }

    #[test]
    fn lookalike_domains() {
        for (domain, expected) in [
            ("weldsuite.eu", None),
            ("mail.weldsuite.eu", None),
            ("we1dsuite.eu", Some(false)),
            ("weldsuite.eu.login.test", Some(false)),
            ("weldsuite-support.com", Some(true)),
            ("weldsuitesupport.com", Some(true)),
            ("weld-suite.eu", Some(true)),
            ("weldsuite.com", Some(true)),
            ("weldsuit.eu", Some(true)),
            ("wedlsuite.eu", Some(true)),
            ("example.com", None),
            ("suite.eu", None),
        ] {
            assert_eq!(resembles(domain, "weldsuite.eu"), expected, "{domain}");
        }
        assert_eq!(resembles("rnollie.nl", "mollie.nl"), Some(false));
        assert_eq!(resembles("abd.nl", "abc.nl"), None);

        let new = Workspace {
            sender: SenderHistory::New,
            ..workspace()
        };
        let certain = detect(&mail("a@we1dsuite.eu", "Support", "pass"), &[], &new);
        assert_eq!(codes(&certain), ["lookalike_domain"]);
        assert!(certain.is_phishing);
        let close = mail("a@weldsuite-support.com", "Support", "pass");
        let found = detect(&close, &[], &new);
        assert_eq!(
            found.to_json(),
            [json!({
                "kind": "signal", "verdict": "suspicious", "reason": "lookalike_domain",
                "domain": "weldsuite-support.com", "ownDomain": "weldsuite.eu",
            })]
        );
        assert_eq!(detect(&close, &[], &workspace()), Findings::default());
        // "аpple" with a Cyrillic а.
        let homograph = mail("a@xn--pple-43d.com", "Support", "pass");
        assert_eq!(
            codes(&detect(&homograph, &[], &workspace())),
            ["homograph_domain"]
        );
    }

    #[test]
    fn unverified_senders() {
        let ws = workspace();
        let own = detect(&mail("info@weldsuite.eu", "Info", "fail"), &[], &ws);
        assert_eq!(codes(&own), ["own_domain_spoofed"]);
        // Its domain publishes no DMARC, and nothing else vouches either.
        let mut bare = mail("info@weldsuite.eu", "Info", "none");
        (bare.spf_status, bare.dkim_status) = (Some("fail".into()), Some("none".into()));
        assert_eq!(codes(&detect(&bare, &[], &ws)), ["own_domain_spoofed"]);
        let other = detect(&mail("info@shop.test", "Shop", "fail"), &[], &ws);
        assert_eq!(codes(&other), ["sender_unverified"]);
        assert_eq!(
            detect(&mail("info@shop.test", "Shop", "none"), &[], &ws),
            Findings::default()
        );
    }

    #[test]
    fn a_reply_address_alone_says_nothing() {
        let mut email = mail("web@site.test", "Contact form", "pass");
        email.reply_to = Some(EmailAddress::new("customer@gmail.com", None));
        assert_eq!(detect(&email, &[], &workspace()), Findings::default());
        let strict = Workspace {
            level: ProtectionLevel::Strict,
            ..workspace()
        };
        assert_eq!(codes(&detect(&email, &[], &strict)), ["reply_to_mismatch"]);
    }

    #[test]
    fn links_that_show_another_address() {
        let signals = |html: &str| {
            let mut email = mail("info@shop.test", "Shop", "pass");
            email.html_body = Some(html.to_owned());
            detect(&email, &[], &workspace()).signals
        };
        assert_eq!(
            signals(
                r#"<a class="b" href="https://evil.test/x"><b>https://www.bank.nl/login</b></a>"#
            ),
            [Signal::LinkText {
                text: "https://www.bank.nl/login".to_owned(),
                host: "evil.test".to_owned(),
            }]
        );
        for honest in [
            r#"<a href="https://evil.test/x">Click here</a>"#,
            r#"<a href="https://login.bank.nl/x">bank.nl</a>"#,
            r#"<a href="https://eur01.safelinks.protection.outlook.com/?url=x">bank.nl</a>"#,
            r#"<a href="https://github.com/x">main.rs</a>"#,
            r#"<a href="https://clicks.example/x">www.shop.test</a>"#,
            r#"<a href="mailto:a@bank.nl">a@bank.nl</a>"#,
        ] {
            assert_eq!(signals(honest), [], "{honest}");
        }
    }

    #[test]
    fn dangerous_files() {
        let files = ["invoice.pdf.EXE", "sheet.xlsm", "login.html", "notes.pdf"].map(str::to_owned);
        let email = mail("info@shop.test", "Shop", "pass");
        let found = detect(&email, &files, &workspace());
        assert_eq!(
            codes(&found),
            ["executable_file", "macro_file", "web_page_file"]
        );
        // A trusted sender may send a macro or a web page, not a program.
        let trusted = Workspace {
            trusted: true,
            ..workspace()
        };
        assert_eq!(
            codes(&detect(&email, &files, &trusted)),
            ["executable_file"]
        );
    }
}
