//! Text to speech on Mistral's `POST /v1/audio/speech` (Voxtral TTS): JSON in,
//! the audio in base64 out.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde_json::{Value, json};

use crate::catalog::ProviderId;
use crate::error::AiError;
use crate::policy::Target;
use crate::types::Speech;
use crate::wav;

pub(crate) fn speech_body(target: &Target, speech: &Speech) -> Value {
    let mut body = json!({
        "model": target.native_model(),
        "input": speech.text,
        "voice_id": speech.voice,
        "response_format": "wav",
        "stream": false,
    });
    if let Some(language) = speech.language.as_deref().filter(|l| !l.is_empty()) {
        body["language"] = json!(language);
    }
    body
}

/// The answer as a mono 16-bit WAV and its length in seconds.
pub(crate) fn parse_speech(provider: ProviderId, body: &Value) -> Result<(Vec<u8>, f64), AiError> {
    let unreadable = |message: &str| AiError::Provider {
        provider,
        status: None,
        message: message.to_owned(),
    };
    let audio = body
        .get("audio_data")
        .and_then(Value::as_str)
        .and_then(|audio| BASE64.decode(audio).ok())
        .ok_or_else(|| unreadable("the speech answer has no audio"))?;
    let (samples, rate) =
        wav::decode(&audio).ok_or_else(|| unreadable("the speech answer is not a WAV"))?;
    #[allow(
        clippy::cast_precision_loss,
        reason = "a reply has a few million samples at most"
    )]
    let seconds = samples.len() as f64 / f64::from(rate.max(1));
    Ok((wav::encode(&samples, rate), seconds))
}
