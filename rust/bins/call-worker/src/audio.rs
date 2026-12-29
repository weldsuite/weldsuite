//! Audio the worker plays: generated tones, decoded recordings and the
//! playback cursor that cuts them into 10 ms frames.
//!
//! Everything is 48 kHz mono 16-bit PCM. Whether libwebrtc's `NativeAudioSource`
//! accepts a 16 kHz source could not be tried when this was written, so
//! recordings (16 kHz) are upsampled linearly to 48 kHz, the rate every
//! WebRTC audio path runs at (design 4.2).

use std::{
    collections::{HashMap, VecDeque},
    f64::consts::PI,
    io::Cursor,
    sync::{Arc, LazyLock},
};

/// The output rate and channel count of the published track.
pub(crate) const OUTPUT_RATE: u32 = 48_000;
/// Samples in one 10 ms frame.
pub(crate) const FRAME_SAMPLES: usize = (OUTPUT_RATE / 100) as usize;

// Ringback: the same cadence and level as the server's hold audio
// (`rust/modules/call/src/desk_phone_audio.rs`): 425 Hz, 1 s on, 4 s off.
const RINGBACK_HZ: f64 = 425.0;
const RINGBACK_TONE_SECONDS: u32 = 1;
const RINGBACK_CYCLE_SECONDS: u32 = 5;
const RINGBACK_AMPLITUDE: f64 = 0.25 * 32767.0;
/// Samples faded in and out at each end of the tone, 10 ms, so it does not click.
const FADE_SAMPLES: f64 = 480.0;

const BEEP_HZ: f64 = 1000.0;
const BEEP_MILLIS: u32 = 400;
const BEEP_AMPLITUDE: f64 = 0.3 * 32767.0;

/// A recording longer than this is refused (greetings are at most 90 s).
const MAX_SECONDS: usize = 300;

/// Decoded audio, shared between the cache and the rooms playing it.
pub(crate) type Pcm = Arc<[i16]>;

#[allow(
    clippy::cast_possible_truncation,
    reason = "the value is within i16 range by construction"
)]
fn tone(hz: f64, amplitude: f64, tone_samples: usize, total_samples: usize) -> Vec<i16> {
    let rate = f64::from(OUTPUT_RATE);
    let mut out = vec![0_i16; total_samples];
    for (index, sample) in out.iter_mut().take(tone_samples).enumerate() {
        #[allow(
            clippy::cast_precision_loss,
            reason = "sample indexes are far below 2^52"
        )]
        let at = index as f64;
        #[allow(
            clippy::cast_precision_loss,
            reason = "sample counts are far below 2^52"
        )]
        let last = tone_samples as f64 - 1.0;
        let fade = 1.0_f64
            .min(at / FADE_SAMPLES)
            .min((last - at) / FADE_SAMPLES);
        *sample = ((2.0 * PI * hz * at / rate).sin() * amplitude * fade).round() as i16;
    }
    out
}

static RINGBACK: LazyLock<Pcm> = LazyLock::new(|| {
    let rate = OUTPUT_RATE as usize;
    tone(
        RINGBACK_HZ,
        RINGBACK_AMPLITUDE,
        rate * RINGBACK_TONE_SECONDS as usize,
        rate * RINGBACK_CYCLE_SECONDS as usize,
    )
    .into()
});

static BEEP: LazyLock<Pcm> = LazyLock::new(|| {
    let samples = OUTPUT_RATE as usize * BEEP_MILLIS as usize / 1000;
    tone(BEEP_HZ, BEEP_AMPLITUDE, samples, samples).into()
});

/// One 5 s ringback cycle: 1 s of 425 Hz, 4 s of silence.
pub(crate) fn ringback() -> Pcm {
    Arc::clone(&RINGBACK)
}

/// A 1 kHz, 400 ms beep.
pub(crate) fn beep() -> Pcm {
    Arc::clone(&BEEP)
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum AudioError {
    Wav(String),
    Unsupported(String),
    TooLong,
}

impl std::fmt::Display for AudioError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Wav(why) => write!(f, "not a readable WAV file: {why}"),
            Self::Unsupported(why) => write!(f, "unsupported audio: {why}"),
            Self::TooLong => write!(f, "audio is longer than {MAX_SECONDS} seconds"),
        }
    }
}

/// Decodes a mono 16-bit PCM WAV (16 kHz is what the server stores) to the
/// output rate.
pub(crate) fn decode_wav(bytes: &[u8]) -> Result<Pcm, AudioError> {
    let mut reader =
        hound::WavReader::new(Cursor::new(bytes)).map_err(|e| AudioError::Wav(e.to_string()))?;
    let spec = reader.spec();
    if spec.channels != 1
        || spec.bits_per_sample != 16
        || spec.sample_format != hound::SampleFormat::Int
    {
        return Err(AudioError::Unsupported(format!(
            "{} channel(s), {} bit, {:?}; want mono 16-bit PCM",
            spec.channels, spec.bits_per_sample, spec.sample_format
        )));
    }
    if !(8_000..=OUTPUT_RATE).contains(&spec.sample_rate) {
        return Err(AudioError::Unsupported(format!(
            "{} Hz sample rate",
            spec.sample_rate
        )));
    }
    if reader.len() as usize > MAX_SECONDS * spec.sample_rate as usize {
        return Err(AudioError::TooLong);
    }
    let samples = reader
        .samples::<i16>()
        .collect::<Result<Vec<i16>, _>>()
        .map_err(|e| AudioError::Wav(e.to_string()))?;
    Ok(resample_linear(&samples, spec.sample_rate, OUTPUT_RATE).into())
}

/// A mono 16-bit WAV of `samples` at `rate`.
pub(crate) fn encode_wav(samples: &[i16], rate: u32) -> Result<Vec<u8>, AudioError> {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let failed = |e: hound::Error| AudioError::Wav(e.to_string());
    let mut cursor = Cursor::new(Vec::with_capacity(44 + samples.len() * 2));
    let mut writer = hound::WavWriter::new(&mut cursor, spec).map_err(failed)?;
    for sample in samples {
        writer.write_sample(*sample).map_err(failed)?;
    }
    writer.finalize().map_err(failed)?;
    Ok(cursor.into_inner())
}

/// Linear interpolation from `from` Hz to `to` Hz.
pub(crate) fn resample_linear(input: &[i16], from: u32, to: u32) -> Vec<i16> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    let (from, to) = (u64::from(from), u64::from(to));
    let last = input.len() - 1;
    let out_len = (input.len() as u64) * to / from;
    (0..out_len)
        .map(|index| {
            // Position in the input: an integer part and a fraction in 0..to.
            let numerator = index * from;
            let whole = usize::try_from(numerator / to).unwrap_or(last);
            let frac = i64::try_from(numerator % to).unwrap_or(0);
            let a = i64::from(input[whole.min(last)]);
            let b = i64::from(input[(whole + 1).min(last)]);
            let step = i64::try_from(to).unwrap_or(1);
            i16::try_from(a + (b - a) * frac / step).unwrap_or(0)
        })
        .collect()
}

/// A playing sound: a cursor into shared PCM.
#[derive(Debug, Clone)]
pub(crate) struct Playback {
    pcm: Pcm,
    pos: usize,
    looping: bool,
}

impl Playback {
    pub(crate) fn new(pcm: Pcm, looping: bool) -> Self {
        Self {
            pcm,
            pos: 0,
            looping,
        }
    }

    /// Fills `out` with the next samples (silence after the end). Returns
    /// whether the sound is over: a looping one never is.
    pub(crate) fn fill(&mut self, out: &mut [i16]) -> bool {
        if self.pcm.is_empty() {
            out.fill(0);
            return true;
        }
        for sample in out.iter_mut() {
            if self.pos >= self.pcm.len() {
                if self.looping {
                    self.pos = 0;
                } else {
                    *sample = 0;
                    continue;
                }
            }
            *sample = self.pcm[self.pos];
            self.pos += 1;
        }
        !self.looping && self.pos >= self.pcm.len()
    }
}

/// A small least-recently-used cache of decoded audio, keyed by URL path (a
/// greeting is played again and again; the query string carries nothing).
#[derive(Debug)]
pub(crate) struct AudioCache {
    capacity: usize,
    entries: HashMap<String, Pcm>,
    /// Oldest first.
    order: VecDeque<String>,
}

impl AudioCache {
    pub(crate) fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            entries: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    pub(crate) fn get(&mut self, key: &str) -> Option<Pcm> {
        let pcm = self.entries.get(key).map(Arc::clone)?;
        self.touch(key);
        Some(pcm)
    }

    pub(crate) fn put(&mut self, key: &str, pcm: Pcm) {
        if self.entries.insert(key.to_owned(), pcm).is_some() {
            self.touch(key);
            return;
        }
        self.order.push_back(key.to_owned());
        while self.order.len() > self.capacity {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
    }

    fn touch(&mut self, key: &str) {
        if let Some(at) = self.order.iter().position(|k| k == key)
            && let Some(k) = self.order.remove(at)
        {
            self.order.push_back(k);
        }
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }
}

/// The cache key of an audio URL: its path.
pub(crate) fn cache_key(url: &str) -> String {
    let without_scheme = url.split_once("://").map_or(url, |(_, rest)| rest);
    let from_path = without_scheme
        .find('/')
        .map_or("/", |at| &without_scheme[at..]);
    from_path.split(['?', '#']).next().unwrap_or("/").to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(rate: u32, channels: u16, samples: &[i16]) -> Vec<u8> {
        let spec = hound::WavSpec {
            channels,
            sample_rate: rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = hound::WavWriter::new(&mut cursor, spec).expect("writer");
            for s in samples {
                writer.write_sample(*s).expect("sample");
            }
            writer.finalize().expect("finalize");
        }
        cursor.into_inner()
    }

    #[test]
    fn ringback_is_one_second_of_tone_then_four_of_silence() {
        let pcm = ringback();
        let rate = OUTPUT_RATE as usize;
        assert_eq!(pcm.len(), 5 * rate);
        assert!(
            pcm[..rate].iter().any(|s| s.abs() > 6000),
            "tone in the first second"
        );
        assert!(
            pcm[rate..].iter().all(|s| *s == 0),
            "silence for the other four"
        );
        // Faded at both ends of the tone.
        assert_eq!(pcm[0], 0);
        assert!(pcm[rate - 1].abs() < 100);
        // The level is the server's: a quarter of full scale.
        let peak = pcm.iter().map(|s| i32::from(*s).abs()).max().unwrap_or(0);
        assert!((8100..=8200).contains(&peak), "peak {peak}");
    }

    #[test]
    fn ringback_has_425_hz_zero_crossings() {
        let pcm = ringback();
        let rate = OUTPUT_RATE as usize;
        let crossings = pcm[..rate]
            .windows(2)
            .filter(|w| (w[0] < 0) != (w[1] < 0))
            .count();
        // Two crossings per cycle, 425 cycles in the second.
        assert!((845..=855).contains(&crossings), "{crossings} crossings");
    }

    #[test]
    fn beep_is_400_ms_of_1_khz() {
        let pcm = beep();
        assert_eq!(pcm.len(), 19_200);
        let crossings = pcm.windows(2).filter(|w| (w[0] < 0) != (w[1] < 0)).count();
        // 400 cycles of 1 kHz in 0.4 s: 2 crossings each.
        assert!((795..=805).contains(&crossings), "{crossings} crossings");
    }

    #[test]
    fn wav_16k_is_decoded_and_upsampled() {
        let source: Vec<i16> = (0..160).map(|i| i * 10).collect();
        let pcm = decode_wav(&wav(16_000, 1, &source)).expect("decode");
        assert_eq!(pcm.len(), 480);
        assert_eq!(pcm[0], 0);
        // Linear: a third of the way to the next input sample.
        assert_eq!(pcm[1], 3);
        assert_eq!(pcm[3], 10);
    }

    #[test]
    fn wav_at_48k_is_kept_as_is() {
        let source: Vec<i16> = vec![1, 2, 3, 4];
        assert_eq!(
            &*decode_wav(&wav(48_000, 1, &source)).expect("decode"),
            &source[..]
        );
    }

    #[test]
    fn wav_that_is_not_mono_16_bit_is_refused() {
        assert!(matches!(
            decode_wav(&wav(16_000, 2, &[0, 0, 0, 0])),
            Err(AudioError::Unsupported(_))
        ));
        assert!(matches!(decode_wav(b"not a wav"), Err(AudioError::Wav(_))));
        assert!(matches!(
            decode_wav(&wav(96_000, 1, &[0; 8])),
            Err(AudioError::Unsupported(_))
        ));
    }

    #[test]
    fn resample_keeps_the_ends() {
        let out = resample_linear(&[100, 200], 16_000, 48_000);
        assert_eq!(out.len(), 6);
        assert_eq!(out[0], 100);
        assert_eq!(*out.last().expect("last"), 200);
    }

    #[test]
    fn playback_fills_frames_and_ends() {
        let mut playback = Playback::new(vec![1_i16; 700].into(), false);
        let mut frame = [0_i16; FRAME_SAMPLES];
        assert!(!playback.fill(&mut frame));
        assert!(frame.iter().all(|s| *s == 1));
        // 220 samples left: ends on this frame, padded with silence.
        assert!(playback.fill(&mut frame));
        assert_eq!(frame[219], 1);
        assert_eq!(frame[220], 0);
        assert!(playback.fill(&mut frame), "stays ended");
    }

    #[test]
    fn looping_playback_wraps_and_never_ends() {
        let mut playback = Playback::new(vec![1_i16, 2, 3].into(), true);
        let mut frame = [0_i16; 7];
        assert!(!playback.fill(&mut frame));
        assert_eq!(frame, [1, 2, 3, 1, 2, 3, 1]);
        assert!(!playback.fill(&mut frame));
        assert_eq!(frame, [2, 3, 1, 2, 3, 1, 2]);
    }

    #[test]
    fn cache_evicts_the_least_recently_used() {
        let mut cache = AudioCache::new(2);
        cache.put("/a", vec![1_i16].into());
        cache.put("/b", vec![2_i16].into());
        assert!(cache.get("/a").is_some());
        cache.put("/c", vec![3_i16].into());
        assert_eq!(cache.len(), 2);
        assert!(cache.get("/b").is_none(), "b was the oldest");
        assert!(cache.get("/a").is_some());
        assert!(cache.get("/c").is_some());
    }

    #[test]
    fn cache_key_is_the_path() {
        assert_eq!(
            cache_key("http://server.svc:8080/internal/call-worker/audio/tok?x=1#f"),
            "/internal/call-worker/audio/tok"
        );
        assert_eq!(cache_key("https://a.b/c"), "/c");
        assert_eq!(cache_key("http://a.b"), "/");
    }
}
