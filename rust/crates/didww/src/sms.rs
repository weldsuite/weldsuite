//! Text messages over a DIDWW HTTP OUT trunk
//! (<https://doc.didww.com/sms/outbound-sms-api/outbound-sms-api-reference.html>):
//! one message to one number, from a sender name DIDWW has verified.
//!
//! The trunk has its own username and password, not the API key. DIDWW takes
//! a message on (201) before it looks at the sender name or the route: a name
//! it hasn't verified is only reported to the trunk's callback URL.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde_json::json;
use weldsuite_ports::{HttpRequest, OutboundHttp, PortError};

/// The trunk's endpoint in Amsterdam.
pub const DEFAULT_SMS_URL: &str = "https://eu.sms-out.didww.com";

/// The longest sender name networks take.
const MAX_SENDER: usize = 11;

/// The trunk messages are sent through.
#[derive(Clone, PartialEq, Eq)]
pub struct SmsSettings {
    /// `DIDWW_SMS_USERNAME` and `DIDWW_SMS_PASSWORD`.
    pub username: String,
    pub password: String,
    /// `DIDWW_SMS_SENDER`: the verified sender name.
    pub sender: String,
    /// `DIDWW_SMS_BASE_URL`, without a trailing slash.
    pub url: String,
}

impl std::fmt::Debug for SmsSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SmsSettings")
            .field("sender", &self.sender)
            .field("url", &self.url)
            .finish_non_exhaustive()
    }
}

impl SmsSettings {
    /// `None` without `DIDWW_SMS_SENDER`: no messages are sent.
    ///
    /// # Errors
    ///
    /// What is missing or wrong once a sender is set.
    pub fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
    ) -> Result<Option<Self>, &'static str> {
        let read = |name: &str| {
            lookup(name)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let Some(sender) = read("DIDWW_SMS_SENDER") else {
            return Ok(None);
        };
        if sender.len() > MAX_SENDER
            || !sender
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b' ')
        {
            return Err("DIDWW_SMS_SENDER: at most 11 letters, digits and spaces");
        }
        let (Some(username), Some(password)) =
            (read("DIDWW_SMS_USERNAME"), read("DIDWW_SMS_PASSWORD"))
        else {
            return Err("DIDWW_SMS_SENDER needs DIDWW_SMS_USERNAME and DIDWW_SMS_PASSWORD");
        };
        Ok(Some(Self {
            username,
            password,
            sender,
            url: read("DIDWW_SMS_BASE_URL").map_or_else(
                || DEFAULT_SMS_URL.to_owned(),
                |url| url.trim_end_matches('/').to_owned(),
            ),
        }))
    }
}

/// Why a message wasn't taken on. Holds neither the number nor the text.
#[derive(Debug)]
pub enum SmsError {
    /// DIDWW couldn't be reached.
    Unreachable(PortError),
    /// DIDWW answered with this status.
    Refused(u16),
}

impl std::fmt::Display for SmsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreachable(error) => write!(f, "DIDWW can't be reached: {error}"),
            Self::Refused(status) => write!(f, "DIDWW answered {status}"),
        }
    }
}

impl std::error::Error for SmsError {}

/// The trunk, ready to send.
#[derive(Clone, Debug)]
pub struct SmsTrunk {
    settings: SmsSettings,
    http: OutboundHttp,
}

impl SmsTrunk {
    pub fn new(settings: SmsSettings, http: OutboundHttp) -> Self {
        Self { settings, http }
    }

    /// Sends `text` to `number` (E.164 digits, without the `+`). Never sent
    /// twice: a second message costs again.
    ///
    /// # Errors
    ///
    /// When DIDWW doesn't take the message on.
    pub async fn send(&self, number: &str, text: &str) -> Result<(), SmsError> {
        let body = json!({
            "data": {
                "type": "outbound_messages",
                "attributes": {
                    "destination": number,
                    "source": self.settings.sender,
                    "content": text,
                },
            },
        });
        let login = BASE64.encode(format!(
            "{}:{}",
            self.settings.username, self.settings.password
        ));
        let mut request =
            HttpRequest::empty("POST", format!("{}/outbound_messages", self.settings.url))
                .header("content-type", crate::MEDIA_TYPE)
                .header("authorization", format!("Basic {login}"));
        request.body = Some(body.to_string().into_bytes());
        let answer = self
            .http
            .0
            .send(request)
            .await
            .map_err(SmsError::Unreachable)?;
        if answer.ok() {
            Ok(())
        } else {
            Err(SmsError::Refused(answer.status))
        }
    }
}
