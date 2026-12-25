//! The addresses private people choose at sign-up on the deployment's own
//! domain (`WELDMAIL_PERSONAL_DOMAIN`, `name@weldmail.com`): a login and a
//! first mailbox in one, for somebody without an email address.
//!
//! The rows ([`personal_addresses`]) are on the master database. An address
//! is claimed before its account exists ([`claim`]) and belongs to the
//! account from [`attach`] on, for good: nobody else ever gets it, whatever
//! happens to the account, or they could reset the old owner's passwords
//! elsewhere.
//!
//! Its owner has no other mailbox to send a reset code to, so sign-up hands
//! out a recovery code. Only the code's hash is stored.

use aws_lc_rs::{constant_time, digest};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QuerySelect,
};
use serde_json::Value;
use time::{Duration, OffsetDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::personal_addresses::{self, Column};
use weldsuite_schema::master::{mail_account_registry, plans};

use crate::plan_limits::FREE_SLUGS;

/// The fewest letters and digits in a name.
const MIN_NAME: usize = 5;
/// The most characters in a name.
const MAX_NAME: usize = 40;

/// How long a sign-up holds an address before its account exists.
const HOLD: Duration = Duration::minutes(15);

/// How many are handed out in 24 hours, unless `WELDMAIL_PERSONAL_PER_DAY`
/// says otherwise.
pub const PER_DAY: u64 = 50;

/// Letters and digits that aren't mistaken for one another (Crockford's).
const CODE_ALPHABET: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH: usize = 25;
const CODE_GROUP: usize = 5;

/// Names nobody can have: they speak for the mail system or for WeldSuite.
const BLOCKED_NAMES: &[&str] = &[
    "abuse",
    "account",
    "accounts",
    "admin",
    "administrator",
    "autoconfig",
    "autodiscover",
    "beheer",
    "beheerder",
    "billing",
    "bounce",
    "bounces",
    "client",
    "compliance",
    "contact",
    "customer",
    "customerservice",
    "director",
    "directie",
    "dmarc",
    "donotreply",
    "email",
    "everyone",
    "facturen",
    "factuur",
    "finance",
    "helpdesk",
    "hello",
    "hostmaster",
    "infodesk",
    "invoice",
    "invoices",
    "klantenservice",
    "legal",
    "login",
    "mailerdaemon",
    "marketing",
    "moderator",
    "newsletter",
    "nieuwsbrief",
    "noreply",
    "notification",
    "notifications",
    "office",
    "official",
    "operator",
    "password",
    "payment",
    "payments",
    "phishing",
    "postmaster",
    "press",
    "privacy",
    "recovery",
    "refund",
    "register",
    "reports",
    "sales",
    "security",
    "service",
    "servicedesk",
    "signin",
    "signup",
    "staff",
    "staging",
    "status",
    "support",
    "system",
    "sysadmin",
    "undisclosedrecipients",
    "unsubscribe",
    "update",
    "updates",
    "verification",
    "verify",
    "webmaster",
    "wachtwoord",
    "beveiliging",
];

/// Names nobody can have a part of: WeldSuite, and the banks, governments and
/// companies most imitated in mail to the Dutch and the Belgians.
const BLOCKED_PARTS: &[&str] = &[
    "weldsuite",
    "weldmail",
    "weldpass",
    "welddrive",
    "abnamro",
    "amazon",
    "argenta",
    "asnbank",
    "belastingdienst",
    "belastingen",
    "belfius",
    "bitvavo",
    "bnpparibas",
    "bunq",
    "coinbase",
    "digid",
    "europol",
    "facebook",
    "fodfinancien",
    "gemeente",
    "google",
    "ideal",
    "ingbank",
    "ingbelgie",
    "instagram",
    "interpol",
    "itsme",
    "kbcbank",
    "marktplaats",
    "microsoft",
    "mijnoverheid",
    "mollie",
    "netflix",
    "overheid",
    "paypal",
    "politie",
    "postnl",
    "rabobank",
    "regiobank",
    "rijksoverheid",
    "snsbank",
    "spfinances",
    "triodos",
    "vinted",
    "whatsapp",
];

/// Why a name can't be had.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Too short, too long, or not only letters, digits and single `.`, `-`
    /// or `_` between them.
    Invalid,
    /// Nobody can have it.
    Reserved,
    /// Somebody has it, or one that reads the same.
    Taken,
}

impl Refusal {
    pub fn name(self) -> &'static str {
        match self {
            Self::Invalid => "invalid",
            Self::Reserved => "reserved",
            Self::Taken => "taken",
        }
    }
}

/// The domain private people's addresses may be on, from its setting: a
/// domain name, lower case. `None` when there is none.
pub fn domain(setting: &str) -> Option<String> {
    let domain = setting.trim().to_lowercase();
    let named = domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && domain
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'));
    named.then_some(domain)
}

/// How many addresses are handed out in 24 hours, from its setting: a whole
/// number above 0, [`PER_DAY`] without one.
///
/// # Errors
///
/// When it is anything else.
pub fn per_day(setting: Option<&str>) -> Result<u64, &'static str> {
    match setting.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(PER_DAY),
        Some(value) => value
            .parse()
            .ok()
            .filter(|count| *count > 0)
            .ok_or("WELDMAIL_PERSONAL_PER_DAY: not a whole number above 0"),
    }
}

/// `name` without its dots, dashes and underscores.
fn plain(name: &str) -> String {
    name.chars()
        .filter(|c| !matches!(c, '.' | '-' | '_'))
        .collect()
}

/// A name as the eye reads it: digits that stand in for letters replaced.
fn as_read(plain: &str) -> String {
    plain
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' => 'l',
            '3' => 'e',
            '4' => 'a',
            '5' => 's',
            '7' => 't',
            c => c,
        })
        .collect()
}

/// `name` in lower case, when somebody could have it.
///
/// # Errors
///
/// [`Refusal::Invalid`] or [`Refusal::Reserved`].
pub fn check_name(name: &str) -> Result<String, Refusal> {
    let name = name.trim().to_ascii_lowercase();
    let plain = plain(&name);
    let separator = |b: u8| matches!(b, b'.' | b'-' | b'_');
    let bytes = name.as_bytes();
    let written = name.len() <= MAX_NAME
        && plain.len() >= MIN_NAME
        && plain.bytes().all(|b| b.is_ascii_alphanumeric())
        && plain.bytes().any(|b| b.is_ascii_alphabetic())
        && !bytes.first().copied().is_some_and(separator)
        && !bytes.last().copied().is_some_and(separator)
        && !bytes.windows(2).any(|w| separator(w[0]) && separator(w[1]));
    if !written {
        return Err(Refusal::Invalid);
    }
    let read = as_read(&plain);
    let blocked = |text: &str| {
        BLOCKED_NAMES.contains(&text) || BLOCKED_PARTS.iter().any(|part| text.contains(part))
    };
    if blocked(&plain) || blocked(&read) {
        return Err(Refusal::Reserved);
    }
    Ok(name)
}

/// The one address all spellings of `email` with other dots, dashes and
/// underscores stand for.
fn same_as(email: &str) -> String {
    let email = email.trim().to_ascii_lowercase();
    match email.rsplit_once('@') {
        Some((name, domain)) => format!("{}@{domain}", plain(name)),
        None => email,
    }
}

/// A sign-up that never made its account: its address is free again.
fn lapsed(now: OffsetDateTime) -> Condition {
    Condition::all()
        .add(Column::UserId.is_null())
        .add(Column::HeldUntil.lt(now))
}

/// Whether a mailbox made another way has the address already.
async fn is_mailbox(master: &PgPool, email: &str) -> Result<bool, DbErr> {
    let found: Option<String> = mail_account_registry::Entity::find()
        .select_only()
        .column(mail_account_registry::Column::Id)
        .filter(mail_account_registry::Column::Email.is_in([email.to_owned(), same_as(email)]))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(found.is_some())
}

/// Whether nobody has `email`, or one that reads the same, at `now`.
///
/// # Errors
///
/// When the database can't be read.
pub async fn is_free(master: &PgPool, email: &str, now: OffsetDateTime) -> Result<bool, DbErr> {
    let had: Option<String> = personal_addresses::Entity::find()
        .select_only()
        .column(Column::Email)
        .filter(Column::SameAs.eq(same_as(email)))
        .filter(
            Condition::any()
                .add(Column::UserId.is_not_null())
                .add(Column::HeldUntil.is_null())
                .add(Column::HeldUntil.gte(now)),
        )
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(had.is_none() && !is_mailbox(master, email).await?)
}

/// Holds `email` for a sign-up; `false` when somebody was first.
///
/// # Errors
///
/// When the database can't be written.
pub async fn claim(master: &PgPool, email: &str, now: OffsetDateTime) -> Result<bool, DbErr> {
    if is_mailbox(master, email).await? {
        return Ok(false);
    }
    let db = orm(master);
    let same_as = same_as(email);
    personal_addresses::Entity::delete_many()
        .filter(Column::SameAs.eq(&same_as))
        .filter(lapsed(now))
        .exec(&db)
        .await?;
    let inserted = personal_addresses::Entity::insert(personal_addresses::ActiveModel {
        email: Set(email.to_owned()),
        same_as: Set(same_as),
        held_until: Set(Some(now + HOLD)),
        ..Default::default()
    })
    .exec_without_returning(&db)
    .await;
    match inserted {
        Ok(_) => Ok(true),
        Err(error) if weldsuite_db::is_unique_violation(&error) => Ok(false),
        Err(error) => Err(error),
    }
}

/// Lets go of an address whose account wasn't made.
///
/// # Errors
///
/// When the database can't be written.
pub async fn release(master: &PgPool, email: &str) -> Result<(), DbErr> {
    personal_addresses::Entity::delete_many()
        .filter(Column::Email.eq(email))
        .filter(Column::UserId.is_null())
        .filter(Column::HeldUntil.is_not_null())
        .exec(&orm(master))
        .await
        .map(drop)
}

/// The claimed address is `user_id`'s, with the hash of its recovery code.
/// `false` when the claim is gone.
///
/// # Errors
///
/// When the database can't be written.
pub async fn attach(
    master: &PgPool,
    email: &str,
    user_id: &str,
    recovery_code: &str,
) -> Result<bool, DbErr> {
    let attached = personal_addresses::Entity::update_many()
        .col_expr(Column::UserId, Expr::value(user_id))
        .col_expr(
            Column::RecoveryCodeHash,
            Expr::value(code_hash(recovery_code)),
        )
        .col_expr(
            Column::HeldUntil,
            Expr::value(Option::<OffsetDateTime>::None),
        )
        .filter(Column::Email.eq(email))
        .filter(Column::UserId.is_null())
        .filter(Column::HeldUntil.is_not_null())
        .exec(&orm(master))
        .await?;
    Ok(attached.rows_affected == 1)
}

/// The address `user_id` signs in with, when it is one of these.
///
/// # Errors
///
/// When the database can't be read.
pub async fn of_user(master: &PgPool, user_id: &str) -> Result<Option<String>, DbErr> {
    personal_addresses::Entity::find()
        .select_only()
        .column(Column::Email)
        .filter(Column::UserId.eq(user_id))
        .into_tuple()
        .one(&orm(master))
        .await
}

/// Whether `email` is somebody's login.
///
/// # Errors
///
/// When the database can't be read.
pub async fn is_login(master: &PgPool, email: &str) -> Result<bool, DbErr> {
    let found: Option<String> =
        personal_addresses::Entity::find_by_id(email.trim().to_ascii_lowercase())
            .select_only()
            .column(Column::Email)
            .filter(Column::UserId.is_not_null())
            .into_tuple()
            .one(&orm(master))
            .await?;
    Ok(found.is_some())
}

/// The account `code` recovers: the one that signs in as `email`, when the
/// code is its own.
///
/// # Errors
///
/// When the database can't be read.
pub async fn recovers(master: &PgPool, email: &str, code: &str) -> Result<Option<String>, DbErr> {
    let row: Option<(Option<String>, Option<String>)> =
        personal_addresses::Entity::find_by_id(email.trim().to_ascii_lowercase())
            .select_only()
            .columns([Column::UserId, Column::RecoveryCodeHash])
            .into_tuple()
            .one(&orm(master))
            .await?;
    Ok(match row {
        Some((Some(user_id), Some(hash)))
            if constant_time::verify_slices_are_equal(
                hash.as_bytes(),
                code_hash(code).as_bytes(),
            )
            .is_ok() =>
        {
            Some(user_id)
        }
        _ => None,
    })
}

/// `next` takes the place of the used recovery code `used`; `false` when it
/// was replaced already.
///
/// # Errors
///
/// When the database can't be written.
pub async fn replace_code(
    master: &PgPool,
    user_id: &str,
    used: &str,
    next: &str,
) -> Result<bool, DbErr> {
    let replaced = personal_addresses::Entity::update_many()
        .col_expr(Column::RecoveryCodeHash, Expr::value(code_hash(next)))
        .filter(Column::UserId.eq(user_id))
        .filter(Column::RecoveryCodeHash.eq(code_hash(used)))
        .exec(&orm(master))
        .await?;
    Ok(replaced.rows_affected == 1)
}

/// A new recovery code, in groups of five.
pub fn new_code() -> String {
    let code = weldsuite_kit::random_string(CODE_LENGTH, CODE_ALPHABET);
    code.as_bytes()
        .chunks(CODE_GROUP)
        .map(|group| String::from_utf8_lossy(group))
        .collect::<Vec<_>>()
        .join("-")
}

/// The hash of a code as typed: capitals or not, with or without dashes and
/// spaces, and with the letters it never has read as the digits they look like.
fn code_hash(code: &str) -> String {
    let typed: String = code
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    hex::encode(digest::digest(&digest::SHA256, typed.as_bytes()).as_ref())
}

/// Whether an address on `domain` can be chosen at `now`: a paid plan for
/// private people is on sale, and fewer than `per_day` were handed out in the
/// 24 hours before. Sign-ups at the same moment can pass that by a few.
///
/// # Errors
///
/// When the database can't be read.
pub async fn is_open(
    master: &PgPool,
    domain: &str,
    per_day: u64,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    if !on_sale(master).await? {
        return Ok(false);
    }
    let handed_out = personal_addresses::Entity::find()
        .filter(Column::Email.ends_with(format!("@{domain}")))
        .filter(Column::CreatedAt.gt(now - Duration::DAY))
        .filter(
            Condition::any()
                .add(Column::UserId.is_not_null())
                .add(Column::HeldUntil.gte(now)),
        )
        .count(&orm(master))
        .await?;
    if handed_out >= per_day {
        tracing::warn!(
            per_day,
            "new addresses: no more for now (WELDMAIL_PERSONAL_PER_DAY)"
        );
        return Ok(false);
    }
    Ok(true)
}

/// Whether a paid plan for private people is on sale: without one, no new
/// addresses.
async fn on_sale(master: &PgPool) -> Result<bool, DbErr> {
    let features: Vec<Option<Value>> = plans::Entity::find()
        .select_only()
        .column(plans::Column::Features)
        .filter(plans::Column::IsActive.eq(true))
        .filter(plans::Column::DeletedAt.is_null())
        .filter(plans::Column::Slug.is_not_in(FREE_SLUGS))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(features
        .iter()
        .flatten()
        .any(|features| features["audience"] == "personal"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_daily_limit_is_a_number_above_zero() {
        assert_eq!(per_day(None), Ok(PER_DAY));
        assert_eq!(per_day(Some(" ")), Ok(PER_DAY));
        assert_eq!(per_day(Some("20")), Ok(20));
        assert!(per_day(Some("0")).is_err());
        assert!(per_day(Some("many")).is_err());
    }

    #[test]
    fn names_are_letters_and_digits_with_single_separators() {
        for (typed, name) in [
            ("Anna.de-Vries", "anna.de-vries"),
            (" jan_1987 ", "jan_1987"),
            ("abcde", "abcde"),
        ] {
            assert_eq!(check_name(typed).as_deref(), Ok(name), "{typed}");
        }
        for typed in [
            "",
            "anna",
            "a.n.n.a",
            ".annab",
            "annab-",
            "anna..b",
            "anna.-b",
            "anna b",
            "änneke",
            "anna+b",
            "anna@b",
            "1234567",
            &"a".repeat(41),
        ] {
            assert_eq!(check_name(typed), Err(Refusal::Invalid), "{typed}");
        }
    }

    #[test]
    fn nobody_speaks_for_weldsuite_a_bank_or_the_mail_system() {
        for typed in [
            "support",
            "post.master",
            "no-reply",
            "weldsuite.help",
            "rabobank-nl",
            "r4b0bank",
            "paypa1",
            "supp0rt",
            "belastingdienst2026",
        ] {
            assert_eq!(check_name(typed), Err(Refusal::Reserved), "{typed}");
        }
        for typed in ["weldon.smith", "ingrid", "jan.bankers", "supporter1"] {
            assert!(check_name(typed).is_ok(), "{typed}");
        }
    }

    #[test]
    fn dots_do_not_make_another_address() {
        assert_eq!(
            same_as("Anna.de-Vries@weldmail.com"),
            "annadevries@weldmail.com"
        );
        assert_eq!(same_as("annadevries@x.test"), "annadevries@x.test");
    }

    #[test]
    fn a_code_is_read_however_it_is_typed() {
        let code = new_code();
        assert_eq!(code.len(), CODE_LENGTH + 4);
        assert_eq!(
            code_hash(&code),
            code_hash(&code.replace('-', " ").to_lowercase())
        );
        assert_eq!(code_hash("0011-A"), code_hash("oOiLa"));
        assert_ne!(code_hash(&code), code_hash(&new_code()));
    }

    #[test]
    fn a_domain_is_a_name_with_a_dot() {
        assert_eq!(domain(" WeldMail.COM ").as_deref(), Some("weldmail.com"));
        for setting in ["", "localhost", ".com", "weldmail.", "a b.com"] {
            assert_eq!(domain(setting), None, "{setting}");
        }
    }
}
