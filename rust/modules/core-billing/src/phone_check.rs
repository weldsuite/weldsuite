//! The texted code somebody with one of our own addresses
//! (`personal_addresses`) enters to start on the free plan: they have no
//! other email address to prove, so they prove a mobile number, and each
//! number counts for one person (`weldsuite_core_domain::free_phones`).
//!
//! - **What is kept.** Never the number: a keyed hash of it, in the cache
//!   while its code is open and in `free_phone_numbers` once proved.
//! - **What it can cost.** Every message is paid for, and a route that texts
//!   any number is a way to make money from us. Only mobile numbers of the
//!   countries in `free_phones` are texted, and codes are counted per
//!   person, per number and for the whole install per day.
//! - **Guessing.** A code has six digits, lasts ten minutes and takes five
//!   tries; it is only good for the person who asked for it.
//!
//! A cache that can't be reached refuses: an uncounted message or guess is
//! worse than waiting.

use std::sync::Arc;
use std::time::Duration;

use aws_lc_rs::constant_time::verify_slices_are_equal;
use aws_lc_rs::hmac;
use http::StatusCode;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use weldsuite_core_domain::free_phones;
use weldsuite_kit::{ApiError, random_string};
use weldsuite_ports::{BoxFuture, DynCache, PortError};

/// Digits in a code. The platform's field has as many.
const CODE_LENGTH: usize = 6;
const CODE_LASTS: Duration = Duration::from_mins(10);
const TRIES_PER_CODE: i64 = 5;
const CODES_PER_PERSON: i64 = 5;
const CODES_PER_NUMBER: i64 = 3;
/// For the whole install, unless `FREE_PHONE_CODES_PER_DAY` says otherwise.
pub const CODES_PER_DAY: i64 = 300;
const DAY: Duration = Duration::from_hours(24);
/// The key's shortest length.
const MIN_KEY: usize = 32;

/// Texts one message to one number: the carrier, behind the binary.
pub trait TextMessages: Send + Sync {
    /// `number` is E.164 digits without the `+`. The error is logged: it
    /// names neither the number nor the text.
    fn send<'a>(&'a self, number: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>>;
}

/// Sends the codes and checks them.
pub struct PhoneCheck {
    messages: Arc<dyn TextMessages>,
    cache: Arc<dyn DynCache>,
    key: hmac::Key,
    /// The platform's host, on the message's last line: the browser fills
    /// the code in there and nowhere else.
    host: String,
    codes_per_day: i64,
}

impl std::fmt::Debug for PhoneCheck {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PhoneCheck")
            .field("host", &self.host)
            .field("codes_per_day", &self.codes_per_day)
            .finish_non_exhaustive()
    }
}

/// A code that was sent, in the cache under its person.
#[derive(Serialize, Deserialize)]
struct Open {
    /// The hash of the number it went to.
    number: String,
    code: String,
}

/// How many codes a day: `FREE_PHONE_CODES_PER_DAY`, a whole number above 0.
///
/// # Errors
///
/// When it is anything else.
pub fn codes_per_day(value: Option<&str>) -> Result<i64, &'static str> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(CODES_PER_DAY),
        Some(value) => value
            .parse()
            .ok()
            .filter(|count| *count > 0)
            .ok_or("FREE_PHONE_CODES_PER_DAY: not a whole number above 0"),
    }
}

/// Whether `FREE_PHONE_HASH_KEY` is long enough.
///
/// # Errors
///
/// When it isn't.
pub fn check_key(key: &str) -> Result<(), &'static str> {
    if key.len() < MIN_KEY {
        return Err("FREE_PHONE_HASH_KEY: at least 32 characters");
    }
    Ok(())
}

impl PhoneCheck {
    /// `key` hashes the numbers: with another key, a number that was used
    /// already counts as a new one. `public_url` is the platform's origin.
    pub fn new(
        messages: Arc<dyn TextMessages>,
        cache: Arc<dyn DynCache>,
        key: &str,
        public_url: &str,
        codes_per_day: i64,
    ) -> Self {
        Self {
            messages,
            cache,
            key: hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes()),
            host: url::Url::parse(public_url)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned))
                .unwrap_or_default(),
            codes_per_day,
        }
    }

    /// Texts a new code to the number as typed; the one before stops working.
    ///
    /// # Errors
    ///
    /// When it isn't a number we text to, too many codes were asked for, or
    /// the message can't be sent.
    pub(crate) async fn send(
        &self,
        user_id: &str,
        country: &str,
        typed: &str,
        locale: weldsuite_i18n::Locale,
        now: OffsetDateTime,
    ) -> Result<(), ApiError> {
        let Some(number) = free_phones::mobile(country, typed) else {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "FREE_PHONE_INVALID",
                "Enter a mobile number from the Netherlands, Belgium, Germany, France or Spain.",
            ));
        };
        let number_hash = self.number_hash(&number);
        // The person first: one who is over it doesn't use up the others.
        self.count("person", user_id, CODES_PER_PERSON, now).await?;
        self.count("number", &number, CODES_PER_NUMBER, now).await?;
        if self
            .count("install", "", self.codes_per_day, now)
            .await
            .is_err()
        {
            tracing::error!(
                limit = self.codes_per_day,
                "billing: no more phone codes today (FREE_PHONE_CODES_PER_DAY)"
            );
            return Err(unavailable());
        }

        let code = random_string(CODE_LENGTH, "0123456789");
        let open = serde_json::to_string(&Open {
            number: number_hash,
            code: self.code_hash(user_id, &code),
        })
        .map_err(|_| unavailable())?;
        self.cache
            .put_boxed(&self.open_key(user_id), &open, Some(CODE_LASTS))
            .await
            .map_err(|error| cache_failed(&error))?;
        let sentence = weldsuite_i18n::tf(locale, "billing.freeCode", &[("code", &code)]);
        let text = format!("{sentence}\n\n@{} #{code}", self.host);
        self.messages.send(&number, &text).await.map_err(|error| {
            tracing::error!(error, "billing: a phone code wasn't sent");
            unavailable()
        })
    }

    /// The hash of the number the person proved with `code`.
    ///
    /// # Errors
    ///
    /// When the code is wrong, too old or was tried too often.
    pub(crate) async fn confirm(&self, user_id: &str, code: &str) -> Result<String, ApiError> {
        let key = self.open_key(user_id);
        let open = self
            .cache
            .get_boxed(&key)
            .await
            .map_err(|error| cache_failed(&error))?
            .and_then(|text| serde_json::from_str::<Open>(&text).ok())
            .ok_or_else(expired)?;
        // Counted before it is compared, so guesses sent at once count too.
        let tries = self
            .cache
            .increment_boxed(
                &format!("free-phone:tries:{}", open.code),
                1,
                Some(CODE_LASTS),
            )
            .await
            .map_err(|error| cache_failed(&error))?;
        if tries > TRIES_PER_CODE {
            return Err(expired());
        }
        let typed: String = code.chars().filter(|c| !c.is_whitespace()).collect();
        let typed = self.code_hash(user_id, &typed);
        verify_slices_are_equal(typed.as_bytes(), open.code.as_bytes()).map_err(|_| {
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "FREE_PHONE_CODE_WRONG",
                "That code isn't right. Check the message and try again.",
            )
        })?;
        Ok(open.number)
    }

    /// The code is used up.
    pub(crate) async fn done(&self, user_id: &str) {
        if let Err(error) = self.cache.delete_boxed(&self.open_key(user_id)).await {
            tracing::warn!(%error, "billing: a used phone code stays until it expires");
        }
    }

    async fn count(
        &self,
        what: &str,
        subject: &str,
        max: i64,
        now: OffsetDateTime,
    ) -> Result<(), ApiError> {
        let day = now.unix_timestamp() / 86_400;
        let key = format!("free-phone:{what}:{}:{day}", self.hash(what, subject));
        let count = self
            .cache
            .increment_boxed(&key, 1, Some(DAY))
            .await
            .map_err(|error| cache_failed(&error))?;
        if count > max {
            return Err(ApiError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "FREE_PHONE_TOO_MANY",
                "Too many codes were sent. Try again tomorrow.",
            ));
        }
        Ok(())
    }

    /// What is kept of a number (E.164 digits) instead of the number.
    pub fn number_hash(&self, number: &str) -> String {
        self.hash("number", number)
    }

    fn open_key(&self, user_id: &str) -> String {
        format!("free-phone:open:{}", self.hash("open", user_id))
    }

    fn code_hash(&self, user_id: &str, code: &str) -> String {
        self.hash("code", &format!("{user_id}:{code}"))
    }

    fn hash(&self, what: &str, value: &str) -> String {
        hex::encode(hmac::sign(&self.key, format!("{what}:{value}").as_bytes()).as_ref())
    }
}

fn cache_failed(error: &PortError) -> ApiError {
    tracing::error!(%error, "billing: phone codes: the cache can't be reached");
    unavailable()
}

fn unavailable() -> ApiError {
    ApiError::unavailable("We can't send a code right now. Try again later.")
}

fn expired() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "FREE_PHONE_CODE_EXPIRED",
        "That code no longer works. Ask for a new one.",
    )
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use time::macros::datetime;
    use weldsuite_i18n::Locale;
    use weldsuite_ports::MemoryCache;

    use super::*;

    const NOW: OffsetDateTime = datetime!(2026-12-25 12:00:00 UTC);

    #[derive(Default)]
    struct Sent(Mutex<Vec<(String, String)>>);

    impl TextMessages for Sent {
        fn send<'a>(&'a self, number: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>> {
            self.0
                .lock()
                .expect("lock")
                .push((number.to_owned(), text.to_owned()));
            Box::pin(std::future::ready(Ok(())))
        }
    }

    impl Sent {
        fn count(&self) -> usize {
            self.0.lock().expect("lock").len()
        }

        fn last_code(&self) -> String {
            let sent = self.0.lock().expect("lock");
            let (_, text) = sent.last().expect("sent");
            text.rsplit('#').next().expect("a code").to_owned()
        }
    }

    fn check(codes_per_day: i64) -> (Arc<Sent>, Arc<MemoryCache>, PhoneCheck) {
        let sent = Arc::new(Sent::default());
        let cache = Arc::new(MemoryCache::new());
        let check = PhoneCheck::new(
            Arc::clone(&sent) as Arc<dyn TextMessages>,
            Arc::clone(&cache) as Arc<dyn DynCache>,
            &random_string(MIN_KEY, "0123456789abcdef"),
            "https://app.weldsuite.test",
            codes_per_day,
        );
        (sent, cache, check)
    }

    fn code_of<T: std::fmt::Debug>(result: Result<T, ApiError>) -> String {
        result.expect_err("refused").code().to_owned()
    }

    #[tokio::test]
    async fn a_code_proves_the_number_to_the_person_who_asked() {
        let (sent, cache, check) = check(10);
        check
            .send("user_a", "NL", "06 12345678", Locale::EN, NOW)
            .await
            .expect("sent");
        let (number, text) = sent.0.lock().expect("lock")[0].clone();
        let code = sent.last_code();
        assert_eq!(number, "31612345678");
        assert!(text.starts_with(&format!("{code} ")), "{text}");
        assert!(text.ends_with(&format!("\n\n@app.weldsuite.test #{code}")));
        assert!(text.len() <= 160, "one message: {}", text.len());
        for (key, value) in cache.snapshot() {
            assert!(!key.contains(&number) && !value.contains(&number));
            assert!(!value.contains(&code));
        }

        assert_eq!(
            code_of(check.confirm("user_b", &code).await),
            "FREE_PHONE_CODE_EXPIRED"
        );
        let proved = check.confirm("user_a", &code).await.expect("proved");
        assert_eq!(proved, check.number_hash("31612345678"));
        check.done("user_a").await;
        assert_eq!(
            code_of(check.confirm("user_a", &code).await),
            "FREE_PHONE_CODE_EXPIRED"
        );
    }

    #[tokio::test]
    async fn a_code_takes_five_tries() {
        let (sent, _, check) = check(10);
        check
            .send("user_a", "NL", "06 12345678", Locale::EN, NOW)
            .await
            .expect("sent");
        let code = sent.last_code();
        let wrong = if code == "000000" { "000001" } else { "000000" };
        for _ in 0..TRIES_PER_CODE {
            assert_eq!(
                code_of(check.confirm("user_a", wrong).await),
                "FREE_PHONE_CODE_WRONG"
            );
        }
        assert_eq!(
            code_of(check.confirm("user_a", &code).await),
            "FREE_PHONE_CODE_EXPIRED"
        );
    }

    #[tokio::test]
    async fn codes_are_counted_per_number_person_and_install() {
        let (sent, _, check) = check(6);
        let ask = |user: &'static str, number: &'static str| {
            check.send(user, "NL", number, Locale::EN, NOW)
        };
        assert_eq!(
            code_of(ask("user_a", "020 1234567").await),
            "FREE_PHONE_INVALID"
        );
        for _ in 0..CODES_PER_NUMBER {
            ask("user_a", "06 12345678").await.expect("sent");
        }
        assert_eq!(
            code_of(ask("user_b", "+31 6 12345678").await),
            "FREE_PHONE_TOO_MANY"
        );
        for number in ["06 12345671", "06 12345672"] {
            ask("user_a", number).await.expect("sent");
        }
        assert_eq!(
            code_of(ask("user_a", "06 12345673").await),
            "FREE_PHONE_TOO_MANY"
        );
        ask("user_c", "06 12345674").await.expect("sent");
        assert_eq!(
            code_of(ask("user_d", "06 12345675").await),
            "SERVICE_UNAVAILABLE"
        );
        assert_eq!(sent.count(), 6);

        // The next day counts anew.
        check
            .send(
                "user_a",
                "NL",
                "06 12345678",
                Locale::EN,
                NOW + time::Duration::DAY,
            )
            .await
            .expect("sent");
    }

    #[test]
    fn every_language_starts_with_the_code_in_plain_letters() {
        for locale in Locale::all() {
            let text = weldsuite_i18n::tf(locale, "billing.freeCode", &[("code", "123456")]);
            assert!(text.starts_with("123456 "), "{text}");
            // The other letters of the GSM alphabet are left out of the texts.
            assert!(text.is_ascii(), "{text}");
        }
    }

    #[test]
    fn the_settings_are_checked() {
        assert_eq!(codes_per_day(None), Ok(CODES_PER_DAY));
        assert_eq!(codes_per_day(Some("50")), Ok(50));
        assert!(codes_per_day(Some("0")).is_err());
        assert!(codes_per_day(Some("many")).is_err());
        assert!(check_key("short").is_err());
    }
}
