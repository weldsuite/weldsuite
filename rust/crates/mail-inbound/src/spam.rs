//! `spam-filter.ts`: the heuristic inbound spam scorer. Pure.

use crate::mime::{is_js_space, js_trim};
use crate::parsed::{EmailAddress, header_value};

/// Score at or above this value is treated as spam.
pub const SPAM_SCORE_THRESHOLD: i64 = 5;

const EXECUTABLE_EXTENSIONS: [&str; 8] = ["exe", "scr", "bat", "cmd", "js", "vbs", "ps1", "msi"];

const URL_SHORTENER_HOSTS: [&str; 9] = [
    "bit.ly",
    "tinyurl.com",
    "t.co",
    "goo.gl",
    "ow.ly",
    "is.gd",
    "buff.ly",
    "cutt.ly",
    "rebrand.ly",
];

const SPAM_LEXICON: [&str; 22] = [
    "viagra",
    "cialis",
    "pharmacy",
    "lottery",
    "winner",
    "jackpot",
    "nigerian prince",
    "wire transfer",
    "urgent wire",
    "million dollars",
    "crypto giveaway",
    "claim your prize",
    "act now",
    "limited time offer",
    "weight loss",
    "free money",
    "casino",
    "klik hier nu",
    "gratis geld",
    "gewonnen",
    "loterij",
    "urgent overschrijving",
];

/// The account-alert phrasing phishing puts in a subject, in English and
/// Dutch. Real alerts come from a domain that passes DMARC, so these only
/// count when the message did not.
const ACCOUNT_ALERT_LEXICON: &[&str] = &[
    "placed on hold",
    "account on hold",
    "account has been suspended",
    "account suspended",
    "account will be suspended",
    "account has been locked",
    "account locked",
    "account has been limited",
    "account has been restricted",
    "account will be closed",
    "account will be deactivated",
    "account has been disabled",
    "unusual activity",
    "unusual sign-in",
    "suspicious activity",
    "suspicious sign-in",
    "verify your identity",
    "confirm your identity",
    "password expires",
    "password will expire",
    "password has expired",
    "mailbox is full",
    "mailbox quota",
    "account geblokkeerd",
    "account is geblokkeerd",
    "rekening geblokkeerd",
    "pas geblokkeerd",
    "account opgeschort",
    "account wordt opgeschort",
    "account wordt gesloten",
    "ongebruikelijke activiteit",
    "verdachte activiteit",
    "bevestig uw identiteit",
    "verifieer uw identiteit",
    "wachtwoord verloopt",
    "wachtwoord is verlopen",
    "mailbox is vol",
];

pub(crate) const FREE_MAIL_DOMAINS: [&str; 46] = [
    "gmail.com",
    "googlemail.com",
    "outlook.com",
    "hotmail.com",
    "hotmail.nl",
    "live.com",
    "live.nl",
    "msn.com",
    "yahoo.com",
    "yahoo.co.uk",
    "ymail.com",
    "aol.com",
    "icloud.com",
    "me.com",
    "mac.com",
    "gmx.com",
    "gmx.de",
    "gmx.net",
    "web.de",
    "mail.com",
    "mail.ru",
    "inbox.ru",
    "list.ru",
    "bk.ru",
    "yandex.ru",
    "yandex.com",
    "inbox.lv",
    "proton.me",
    "protonmail.com",
    "zoho.com",
    "tutanota.com",
    "tuta.io",
    "orange.fr",
    "wanadoo.fr",
    "free.fr",
    "laposte.net",
    "libero.it",
    "seznam.cz",
    "wp.pl",
    "o2.pl",
    "onet.pl",
    "interia.pl",
    "qq.com",
    "163.com",
    "126.com",
    "rediffmail.com",
];

const IMPERSONATED_BRANDS: &[&str] = &[
    "american express",
    "amex",
    "paypal",
    "apple id",
    "apple support",
    "icloud",
    "microsoft",
    "office 365",
    "microsoft 365",
    "netflix",
    "amazon",
    "docusign",
    "dhl",
    "fedex",
    "postnl",
    "mastercard",
    "ing bank",
    "rabobank",
    "abn amro",
    "bunq",
    "belastingdienst",
    "digid",
    "coinbase",
    "binance",
    "metamask",
    "wells fargo",
    "bank of america",
    "chase bank",
    "facebook",
    "instagram",
    "whatsapp",
    "linkedin",
    "dropbox",
    "adobe",
    "norton",
    "mcafee",
    "ebay",
    "booking com",
    "squareup",
    "stripe",
    "revolut",
    "klarna",
    "mollie",
    "tikkie",
    "adyen",
    "venmo",
    "cash app",
    "zelle",
    "western union",
    "moneygram",
];

/// Brands whose name is also an everyday word ("Times Square", "Wise Owl
/// Books"): they count only as the whole display name (`Square
/// <squarepayment@secure.net>`).
const IMPERSONATED_BRAND_NAMES: &[&str] = &["square", "wise", "visa", "apple", "google"];

/// `SpamScoreEmail`.
#[derive(Debug, Clone, Default)]
pub struct SpamInput<'a> {
    pub from: Option<&'a EmailAddress>,
    pub to: &'a [EmailAddress],
    pub subject: Option<&'a str>,
    pub text_body: Option<&'a str>,
    pub html_body: Option<&'a str>,
    pub headers: &'a [(String, String)],
    pub spf_status: Option<&'a str>,
    pub dkim_status: Option<&'a str>,
    pub dmarc_status: Option<&'a str>,
}

/// `SpamScoreOptions`.
#[derive(Debug, Clone, Default)]
pub struct SpamOptions {
    pub attachment_names: Vec<String>,
    pub is_existing_ham_thread: bool,
    /// The mailbox has a rule never to send this message to Spam (a
    /// `never_spam` action, which "Not spam" makes for the sender:
    /// [`crate::rules::allows_message`]).
    pub is_allowed_sender: bool,
    /// `recipientEmails`; `None` falls back to the `To` addresses.
    pub recipient_emails: Option<Vec<String>>,
}

/// `SpamScoreResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpamScore {
    pub score: i64,
    pub reasons: Vec<String>,
    pub is_spam: bool,
}

/// `domainOf(email)`.
pub(crate) fn domain_of(email: &str) -> Option<String> {
    let at = email.rfind('@')?;
    let domain = email[at + 1..].to_lowercase();
    (!domain.is_empty()).then_some(domain)
}

fn is_auth_fail(status: Option<&str>) -> bool {
    matches!(status, Some("fail" | "softfail"))
}

/// The signal for mail with no SPF, DKIM or DMARC pass.
///
/// When the MX checked all three and none passed, nothing vouches for the
/// sender: anyone could have sent the message under that name. The big
/// mailbox providers have required SPF or DKIM of every sender since 2024,
/// so real mail rarely looks like this, and it is spam on its own. A reply
/// in a conversation that is not spam keeps the thread's cap
/// ([`score_inbound_spam`]).
///
/// A result that is missing (no `Authentication-Results` from the MX) or a
/// `temperror` (a DNS failure at the MX) says nothing about the sender, so
/// that mail only counts as weakly suspect: an outage must not send every
/// message to Spam.
fn unauthenticated_signal(
    spf: Option<&str>,
    dkim: Option<&str>,
    dmarc: Option<&str>,
) -> (i64, &'static str) {
    let checked = [spf, dkim, dmarc]
        .iter()
        .all(|status| status.is_some_and(|s| s != "temperror"));
    if checked {
        (SPAM_SCORE_THRESHOLD, "unauthenticated")
    } else {
        (2, "unauthenticated_unchecked")
    }
}

/// Whether the subject reads like an account alert ("your account has been
/// placed on hold").
fn is_account_alert(subject: &str) -> bool {
    let lower = subject.to_lowercase();
    ACCOUNT_ALERT_LEXICON
        .iter()
        .any(|term| lower.contains(term))
}

/// Why a sender looks like phishing ([`sender_threat`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SenderThreatReason {
    /// A brand's name on a free mailbox (`PayPal <paypal.help@gmail.com>`).
    BrandFreeMail,
    /// A brand's name on mail its From domain did not authenticate: no
    /// DMARC pass. The brands on the list all publish DMARC, so their own
    /// mail passes.
    BrandUnauthenticated,
}

impl SenderThreatReason {
    /// The `reason` of the message's `threats` entry.
    pub fn code(self) -> &'static str {
        match self {
            Self::BrandFreeMail => "brand_free_mail",
            Self::BrandUnauthenticated => "brand_unauthenticated",
        }
    }

    /// The spam scorer's reason.
    fn spam_reason(self) -> &'static str {
        match self {
            Self::BrandFreeMail => "from_brand_free_mail",
            Self::BrandUnauthenticated => "from_brand_unauthenticated",
        }
    }
}

/// A sender posing as a brand: the message is probably phishing. It goes
/// to Spam and the message view warns about it ([`crate::threats`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SenderThreat {
    pub reason: SenderThreatReason,
    /// The display name as the message gave it, trimmed, at most 100
    /// characters.
    pub name: String,
    /// The From address's domain.
    pub domain: String,
}

/// The brand `from`'s display name claims, matched on whole words, or as
/// the whole name for [`IMPERSONATED_BRAND_NAMES`].
fn named_brand(from: &EmailAddress) -> Option<&'static str> {
    let lower = from.name.as_deref().unwrap_or_default().to_lowercase();
    let mut words = String::new();
    let mut in_gap = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            words.push(c);
            in_gap = false;
        } else if !in_gap {
            words.push(' ');
            in_gap = true;
        }
    }
    let words = js_trim(&words);
    if words.is_empty() {
        return None;
    }
    if let Some(brand) = IMPERSONATED_BRAND_NAMES
        .iter()
        .find(|brand| **brand == words)
        .copied()
    {
        return Some(brand);
    }
    let padded = format!(" {words} ");
    IMPERSONATED_BRANDS
        .iter()
        .find(|brand| padded.contains(&format!(" {brand} ")))
        .copied()
}

/// Whether `from` poses as a brand: a brand's name on a free mailbox, or on
/// mail that did not pass DMARC for its From domain (`dmarc` is the
/// message's DMARC result).
pub fn sender_threat(from: Option<&EmailAddress>, dmarc: Option<&str>) -> Option<SenderThreat> {
    let from = from?;
    let domain = domain_of(&from.email)?;
    named_brand(from)?;
    let reason = if FREE_MAIL_DOMAINS.contains(&domain.as_str()) {
        SenderThreatReason::BrandFreeMail
    } else if dmarc != Some("pass") {
        SenderThreatReason::BrandUnauthenticated
    } else {
        return None;
    };
    let name = js_trim(from.name.as_deref().unwrap_or_default());
    Some(SenderThreat {
        reason,
        name: name.chars().take(100).collect(),
        domain,
    })
}

/// `parseReplyToEmail(raw)`.
fn parse_reply_to(raw: Option<&str>) -> Option<String> {
    let raw = raw.filter(|r| !r.is_empty())?;
    let angle = first_bracketed(raw);
    let candidate = js_trim(angle.unwrap_or(raw)).to_lowercase();
    candidate.contains('@').then_some(candidate)
}

/// The first `<x>` with `x` free of `<` and `>`.
fn first_bracketed(raw: &str) -> Option<&str> {
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let rest = &raw[i + 1..];
            if let Some(end) = rest.find(['<', '>'])
                && rest.as_bytes()[end] == b'>'
                && end > 0
            {
                return Some(&rest[..end]);
            }
        }
        i += 1;
    }
    None
}

/// The first `max` UTF-16 units of `text`.
fn utf16_prefix(text: &str, max: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().take(max).collect();
    String::from_utf16_lossy(&units)
}

fn subject_signals(subject: &str) -> Vec<(i64, &'static str)> {
    if subject.is_empty() {
        return Vec::new();
    }
    let lower = subject.to_lowercase();
    let lexicon = SPAM_LEXICON.iter().any(|term| lower.contains(term));
    let letters = subject.chars().filter(char::is_ascii_alphabetic).count();
    let upper = subject.chars().filter(char::is_ascii_uppercase).count();
    #[allow(clippy::cast_precision_loss)] // counts of characters
    let shouting =
        (letters >= 8 && upper as f64 / letters as f64 >= 0.6) || subject.matches('!').count() >= 3;
    let mut signals = Vec::new();
    if lexicon {
        signals.push((2, "subject_spam_lexicon"));
    }
    if shouting {
        signals.push((1, "subject_shouting"));
    }
    signals
}

/// `bodyLinkSignals(text)`: the URLs in the first 2,000 characters.
fn body_link_signals(text: &str) -> (bool, bool) {
    let slice = utf16_prefix(text, 2000);
    let lower = slice.to_ascii_lowercase();
    let mut urls = Vec::new();
    let mut at = 0;
    while at < lower.len() {
        let rest = &lower[at..];
        let scheme = if rest.starts_with("https://") {
            8
        } else if rest.starts_with("http://") {
            7
        } else {
            at += rest.chars().next().map_or(1, char::len_utf8);
            continue;
        };
        let body_start = at + scheme;
        let body_len: usize = slice[body_start..]
            .chars()
            .take_while(|c| !is_js_space(*c) && !matches!(c, '"' | '\'' | '<' | '>'))
            .map(char::len_utf8)
            .sum();
        if body_len == 0 {
            at += 1;
            continue;
        }
        urls.push(slice[at..body_start + body_len].to_owned());
        at = body_start + body_len;
    }
    let many = urls.len() >= 5;
    let shortener = urls.iter().any(|u| {
        url::Url::parse(u).ok().and_then(|parsed| {
            parsed.host_str().map(|host| {
                let host = host.to_lowercase();
                let host = host.strip_prefix("www.").unwrap_or(&host);
                URL_SHORTENER_HOSTS.contains(&host)
            })
        }) == Some(true)
    });
    (many, shortener)
}

fn has_executable_attachment(names: &[String]) -> bool {
    names.iter().any(|name| {
        let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let ext = base
            .rfind('.')
            .map(|dot| base[dot + 1..].to_lowercase())
            .unwrap_or_default();
        EXECUTABLE_EXTENSIONS.contains(&ext.as_str())
    })
}

/// `[a-z0-9._%+-]` (case-insensitive).
fn is_local_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '%' | '+' | '-')
}

/// `/(?<![a-z0-9._%+-])([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.exec(name)?.[1]`.
fn embedded_email(name: &str) -> Option<String> {
    let chars: Vec<char> = name.chars().collect();
    let mut start = 0;
    while start < chars.len() {
        if !is_local_char(chars[start]) || (start > 0 && is_local_char(chars[start - 1])) {
            start += 1;
            continue;
        }
        let mut at = start;
        while at < chars.len() && is_local_char(chars[at]) {
            at += 1;
        }
        if chars.get(at) != Some(&'@') {
            start = at.max(start + 1);
            continue;
        }
        let domain_start = at + 1;
        let mut run_end = domain_start;
        while run_end < chars.len()
            && (chars[run_end].is_ascii_alphanumeric() || matches!(chars[run_end], '.' | '-'))
        {
            run_end += 1;
        }
        // The greedy domain backs off to the last `.` followed by two
        // letters or more.
        let mut found = None;
        let mut dot = run_end;
        while dot > domain_start + 1 {
            dot -= 1;
            if chars[dot] == '.'
                && chars.get(dot + 1).is_some_and(char::is_ascii_alphabetic)
                && chars.get(dot + 2).is_some_and(char::is_ascii_alphabetic)
            {
                let mut end = dot + 1;
                while end < chars.len() && chars[end].is_ascii_alphabetic() {
                    end += 1;
                }
                found = Some(end);
                break;
            }
        }
        if let Some(end) = found {
            return Some(chars[start..end].iter().collect());
        }
        start = at.max(start + 1);
    }
    None
}

/// `isDisplayNameSpoof(from, recipientEmails)`.
fn is_display_name_spoof(from: &EmailAddress, recipients: &[String]) -> bool {
    let name = js_trim(from.name.as_deref().unwrap_or_default());
    if name.is_empty() {
        return false;
    }
    let from_email = from.email.to_lowercase();
    let from_domain = domain_of(&from_email);
    let name_lower = name.to_lowercase();
    let starts_word = |prefix: &str| {
        name_lower.starts_with(prefix)
            && !name_lower[prefix.len()..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
    };
    let looks_like_email = name.contains('@') || starts_word("support") || starts_word("noreply");
    if !looks_like_email && recipients.is_empty() {
        return false;
    }
    for recipient in recipients {
        let Some(domain) = domain_of(recipient) else {
            continue;
        };
        if name_lower.contains(&domain) && from_domain.as_deref() != Some(domain.as_str()) {
            return true;
        }
    }
    if let Some(embedded) = embedded_email(name) {
        let embedded = embedded.to_lowercase();
        if embedded != from_email && domain_of(&embedded) != from_domain {
            return true;
        }
    }
    false
}

/// `scoreInboundSpam(email, options)`.
pub fn score_inbound_spam(email: &SpamInput<'_>, options: &SpamOptions) -> SpamScore {
    let recipients: Vec<String> = options.recipient_emails.clone().unwrap_or_else(|| {
        email
            .to
            .iter()
            .map(|t| t.email.clone())
            .filter(|e| !e.is_empty())
            .collect()
    });
    let mut signals: Vec<(i64, &str)> = Vec::new();

    let (spf, dkim, dmarc) = (email.spf_status, email.dkim_status, email.dmarc_status);
    if dmarc == Some("fail") {
        signals.push((3, "dmarc_fail"));
    }
    if is_auth_fail(spf) {
        signals.push((
            2,
            if spf == Some("softfail") {
                "spf_softfail"
            } else {
                "spf_fail"
            },
        ));
    }
    if dkim == Some("fail") {
        signals.push((2, "dkim_fail"));
    }
    if is_auth_fail(spf) && dkim == Some("fail") && dmarc == Some("fail") {
        signals.push((2, "auth_all_fail"));
    } else if ![spf, dkim, dmarc].contains(&Some("pass")) {
        signals.push(unauthenticated_signal(spf, dkim, dmarc));
    }
    // "Your account has been placed on hold" from a domain that did not
    // authenticate it: real account alerts pass DMARC.
    if dmarc != Some("pass") && is_account_alert(email.subject.unwrap_or_default()) {
        signals.push((3, "subject_account_alert"));
    }

    if !options.attachment_names.is_empty() && has_executable_attachment(&options.attachment_names)
    {
        signals.push((4, "executable_attachment"));
    }

    signals.extend(subject_signals(email.subject.unwrap_or_default()));

    let body = format!(
        "{}\n{}",
        email.text_body.unwrap_or_default(),
        email.html_body.unwrap_or_default()
    );
    if !js_trim(&body).is_empty() {
        let (many, shortener) = body_link_signals(&body);
        if many || shortener {
            signals.push((
                2,
                if many {
                    "body_many_links"
                } else {
                    "body_url_shortener"
                },
            ));
        }
    }

    let unknown = EmailAddress::new("", None);
    let from = email.from.unwrap_or(&unknown);
    if is_display_name_spoof(from, &recipients) {
        signals.push((3, "from_display_spoof"));
    }
    let threat = sender_threat(Some(from), dmarc);
    if let Some(threat) = &threat {
        signals.push((SPAM_SCORE_THRESHOLD, threat.reason.spam_reason()));
    }
    let reply_to = parse_reply_to(header_value(email.headers, "reply-to"));
    let from_domain = domain_of(&from.email);
    let reply_domain = reply_to.as_deref().and_then(domain_of);
    if let (Some(reply), Some(from)) = (&reply_domain, &from_domain)
        && reply != from
    {
        signals.push((1, "reply_to_domain_mismatch"));
    }

    let mut score: i64 = signals.iter().map(|(points, _)| points).sum();
    let mut reasons: Vec<String> = signals.iter().map(|(_, r)| (*r).to_owned()).collect();
    // Mail the mailbox already trusts stays out of Spam: a reply in a
    // conversation that is not spam, or a sender the reader marked as not
    // spam. Neither holds for a message that failed DMARC: it may be anyone
    // claiming to be that correspondent (a thread hijack, a spoofed known
    // address). An allowed sender posing as a brand stays phishing.
    let cap = if options.is_existing_ham_thread {
        Some("capped_existing_ham_thread")
    } else if options.is_allowed_sender && threat.is_none() {
        Some("capped_allowed_sender")
    } else {
        None
    };
    if let Some(cap) = cap
        && dmarc != Some("fail")
        && score >= SPAM_SCORE_THRESHOLD
    {
        reasons.push(cap.to_owned());
        score = SPAM_SCORE_THRESHOLD - 1;
    }
    SpamScore {
        score,
        reasons,
        is_spam: score >= SPAM_SCORE_THRESHOLD,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_addresses() {
        assert_eq!(
            embedded_email("Support <help@paypal.com>").as_deref(),
            Some("help@paypal.com")
        );
        assert_eq!(embedded_email("no address here"), None);
        assert_eq!(
            embedded_email("x support@weldmail.com").as_deref(),
            Some("support@weldmail.com")
        );
    }

    fn scored(
        from: &EmailAddress,
        subject: &str,
        auth: [Option<&str>; 3],
        ham_thread: bool,
    ) -> SpamScore {
        let to = [EmailAddress::new("security@weldsuite.org", None)];
        score_inbound_spam(
            &SpamInput {
                from: Some(from),
                to: &to,
                subject: Some(subject),
                text_body: Some("Please review your account."),
                spf_status: auth[0],
                dkim_status: auth[1],
                dmarc_status: auth[2],
                ..SpamInput::default()
            },
            &SpamOptions {
                is_existing_ham_thread: ham_thread,
                ..SpamOptions::default()
            },
        )
    }

    const NONE: [Option<&str>; 3] = [Some("none"), Some("none"), Some("none")];
    const PASS: [Option<&str>; 3] = [Some("pass"), Some("pass"), Some("pass")];

    #[test]
    fn a_brand_that_did_not_authenticate_is_phishing() {
        // The message from 2026-12-18: no SPF, DKIM or DMARC for info.net.
        let amex = EmailAddress::new("all@info.net", Some("American Express"));
        let spam = scored(&amex, "Your account has been placed on hold", NONE, false);
        assert!(spam.is_spam);
        assert_eq!(
            spam.reasons,
            [
                "unauthenticated",
                "subject_account_alert",
                "from_brand_unauthenticated"
            ]
        );
        assert_eq!(
            sender_threat(Some(&amex), Some("none")),
            Some(SenderThreat {
                reason: SenderThreatReason::BrandUnauthenticated,
                name: "American Express".to_owned(),
                domain: "info.net".to_owned(),
            })
        );
        // A correspondent already in a conversation keeps the thread's cap,
        // unless DMARC failed (a thread hijack).
        let in_thread = scored(&amex, "Re: hello", NONE, true);
        assert_eq!(
            (in_thread.score, in_thread.is_spam),
            (SPAM_SCORE_THRESHOLD - 1, false)
        );
        let failed = [Some("pass"), Some("none"), Some("fail")];
        assert!(scored(&amex, "Re: hello", failed, true).is_spam);
        assert!(sender_threat(Some(&amex), failed[2]).is_some());
    }

    #[test]
    fn the_brand_itself_and_other_names_are_not() {
        let real = EmailAddress::new(
            "americanexpress@welcome.americanexpress.com",
            Some("American Express"),
        );
        let alert = scored(&real, "Your account has been placed on hold", PASS, false);
        assert_eq!((alert.score, alert.is_spam), (0, false));
        assert_eq!(sender_threat(Some(&real), Some("pass")), None);
        // A brand's word inside another word is no brand.
        let other = EmailAddress::new("jan@example.nl", Some("Jan Amexico"));
        assert_eq!(sender_threat(Some(&other), Some("none")), None);
        // A free mailbox is suspect even when Gmail's DMARC passes.
        let free = EmailAddress::new("paypal.help@gmail.com", Some("PayPal Support"));
        assert_eq!(
            sender_threat(Some(&free), Some("pass")).map(|t| t.reason),
            Some(SenderThreatReason::BrandFreeMail)
        );
    }

    #[test]
    fn a_brand_that_is_an_everyday_word_counts_as_the_whole_name() {
        // The message from 2026-12-21: secure.net publishes no SPF, DKIM or
        // DMARC, and "New Payment Deposits" is no account alert.
        let square = EmailAddress::new("squarepayment@secure.net", Some("Square"));
        let spam = scored(&square, "New Payment Deposits", NONE, false);
        assert!(spam.is_spam);
        assert_eq!(
            spam.reasons,
            ["unauthenticated", "from_brand_unauthenticated"]
        );
        // The word inside a longer name is no brand.
        let hotel = EmailAddress::new("info@timessquare.example", Some("Times Square Hotel"));
        assert_eq!(sender_threat(Some(&hotel), Some("none")), None);
        // A distinctive brand counts anywhere in the name.
        let revolut = EmailAddress::new("help@secure-revolut.example", Some("Revolut Support"));
        assert_eq!(
            sender_threat(Some(&revolut), Some("none")).map(|t| t.reason),
            Some(SenderThreatReason::BrandUnauthenticated)
        );
    }

    #[test]
    fn mail_nothing_authenticates_is_spam() {
        let alice = EmailAddress::new("alice@example.com", Some("Alice"));
        let plain = scored(&alice, "Project update", NONE, false);
        assert_eq!((plain.score, plain.is_spam), (SPAM_SCORE_THRESHOLD, true));
        assert_eq!(plain.reasons, ["unauthenticated"]);
        // A permerror vouches for nothing either.
        let permerror = scored(
            &alice,
            "Project update",
            [Some("permerror"), Some("none"), Some("none")],
            false,
        );
        assert_eq!(permerror.reasons, ["unauthenticated"]);
        assert!(permerror.is_spam);
        // Any pass is enough.
        let spf = scored(
            &alice,
            "Project update",
            [Some("pass"), Some("none"), Some("none")],
            false,
        );
        assert_eq!(spf.score, 0);
        // A reply in a conversation that is not spam keeps the thread's cap.
        let reply = scored(&alice, "Re: Project update", NONE, true);
        assert_eq!(
            (reply.score, reply.is_spam),
            (SPAM_SCORE_THRESHOLD - 1, false)
        );
    }

    /// [`scored`] for a sender the mailbox allows ("Not spam").
    fn allowed(from: &EmailAddress, subject: &str, auth: [Option<&str>; 3]) -> SpamScore {
        let to = [EmailAddress::new("security@weldsuite.org", None)];
        score_inbound_spam(
            &SpamInput {
                from: Some(from),
                to: &to,
                subject: Some(subject),
                text_body: Some("Please review your account."),
                spf_status: auth[0],
                dkim_status: auth[1],
                dmarc_status: auth[2],
                ..SpamInput::default()
            },
            &SpamOptions {
                is_allowed_sender: true,
                ..SpamOptions::default()
            },
        )
    }

    #[test]
    fn a_sender_marked_not_spam_stays_out_of_spam() {
        // A self-hosted server with neither SPF nor DKIM, marked as not spam.
        let alice = EmailAddress::new("alice@self-hosted.example", Some("Alice"));
        let next = allowed(&alice, "Project update", NONE);
        assert_eq!(
            (next.score, next.is_spam),
            (SPAM_SCORE_THRESHOLD - 1, false)
        );
        assert_eq!(next.reasons, ["unauthenticated", "capped_allowed_sender"]);
        // A DMARC fail is someone else using the address: still spam.
        let spoofed = allowed(
            &alice,
            "Project update",
            [Some("none"), Some("none"), Some("fail")],
        );
        assert!(spoofed.is_spam);
        assert!(
            !spoofed
                .reasons
                .contains(&"capped_allowed_sender".to_owned())
        );
        // So is the same address posing as a brand.
        let posing = EmailAddress::new("alice@self-hosted.example", Some("PayPal"));
        let phishing = allowed(&posing, "Project update", NONE);
        assert!(phishing.is_spam);
        assert_eq!(
            phishing.reasons,
            ["unauthenticated", "from_brand_unauthenticated"]
        );
    }

    #[test]
    fn mail_the_mx_could_not_check_is_only_suspect() {
        let alice = EmailAddress::new("alice@example.com", Some("Alice"));
        // No Authentication-Results from the MX.
        let missing = scored(&alice, "Project update", [None, None, None], false);
        assert_eq!((missing.score, missing.is_spam), (2, false));
        assert_eq!(missing.reasons, ["unauthenticated_unchecked"]);
        // A DNS failure at the MX.
        let temperror = [Some("temperror"), Some("none"), Some("temperror")];
        let dns = scored(&alice, "Project update", temperror, false);
        assert_eq!((dns.score, dns.is_spam), (2, false));
        // An account alert on such mail still is spam.
        let alert = scored(
            &alice,
            "Unusual activity on your account",
            [None, None, None],
            false,
        );
        assert!(alert.is_spam);
        assert_eq!(
            alert.reasons,
            ["unauthenticated_unchecked", "subject_account_alert"]
        );
    }

    #[test]
    fn reply_to_addresses() {
        assert_eq!(
            parse_reply_to(Some("Collector <Collector@Evil.example>")).as_deref(),
            Some("collector@evil.example")
        );
        assert_eq!(parse_reply_to(Some("no address")), None);
    }
}
