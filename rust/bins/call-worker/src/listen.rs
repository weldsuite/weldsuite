//! Hearing the caller: finds where one utterance starts and ends in 10 ms
//! frames of their audio. Pure and synchronous, with time counted in ticks,
//! like [`crate::gather`].
//!
//! A frame is speech when it is clearly louder than the line's own noise,
//! which is tracked while nobody speaks. Speech has to last a moment before it
//! counts, longer while the prompt plays, so a cough or the echo of our own
//! voice does not cut the prompt short.

use std::collections::VecDeque;

/// The rate the caller is heard at: what speech recognition wants.
pub(crate) const INPUT_RATE: u32 = 16_000;
/// Samples in one 10 ms frame of the caller.
pub(crate) const INPUT_SAMPLES: usize = (INPUT_RATE / 100) as usize;

/// Speech this long starts an utterance once the prompt is over.
const ONSET_FRAMES: u32 = 12;
/// Speech this long interrupts the prompt.
const BARGE_IN_FRAMES: u32 = 25;
/// Kept from before the utterance was noticed, so its first sound is in it.
const PRE_ROLL_FRAMES: usize = 50;
/// Of the silence that ended the utterance, how much stays in the recording.
const TAIL_FRAMES: usize = 20;
/// No frames for this long (a muted phone sends none) counts as silence.
const GAP_TICKS: u32 = 5;

/// The quietest level that can be speech, about -40 dBFS.
const MIN_LEVEL: f64 = 300.0;
/// How far above the line's noise speech is, once the prompt is over.
const OVER_NOISE: f64 = 3.0;
/// The same while the prompt plays: its echo comes back quieter than a voice.
const OVER_NOISE_IN_PROMPT: f64 = 5.0;
/// The noise estimate never goes above this, so a loud line can still be heard.
const MAX_NOISE: f64 = 800.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ListenSpec {
    /// Silence that ends an utterance, in ticks.
    pub(crate) end_silence: u32,
    /// The longest utterance, in ticks.
    pub(crate) max_utterance: u32,
    /// How long to wait for the caller to begin once the prompt is over, in ticks.
    pub(crate) no_speech: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Heard {
    /// Nothing to do yet.
    Pending,
    /// The caller began to speak: the prompt has to stop.
    Started,
    /// The caller said this (mono, [`INPUT_RATE`]).
    Utterance(Vec<i16>),
    /// The caller said nothing.
    Silence,
}

#[derive(Debug)]
pub(crate) struct Listener {
    spec: ListenSpec,
    prompt_playing: bool,
    /// The line's own level while nobody speaks.
    noise: f64,
    /// Voiced frames in a row, a gap taking one off instead of starting over.
    voiced: u32,
    pre_roll: VecDeque<Vec<i16>>,
    /// The utterance in progress.
    speech: Option<Speech>,
    /// Ticks since the prompt ended.
    waited: u32,
    ticks_without_audio: u32,
}

#[derive(Debug)]
struct Speech {
    samples: Vec<i16>,
    frames: u32,
    silent: u32,
}

impl Listener {
    pub(crate) fn new(spec: ListenSpec, prompt_playing: bool) -> Self {
        Self {
            spec: ListenSpec {
                end_silence: spec.end_silence.max(1),
                max_utterance: spec.max_utterance.max(1),
                no_speech: spec.no_speech.max(1),
            },
            prompt_playing,
            noise: MIN_LEVEL / OVER_NOISE,
            voiced: 0,
            pre_roll: VecDeque::with_capacity(PRE_ROLL_FRAMES),
            speech: None,
            waited: 0,
            ticks_without_audio: 0,
        }
    }

    pub(crate) fn on_prompt_ended(&mut self) {
        self.prompt_playing = false;
    }

    /// 10 ms went by.
    pub(crate) fn on_tick(&mut self) -> Heard {
        self.ticks_without_audio = self.ticks_without_audio.saturating_add(1);
        if self.speech.is_some() {
            return if self.ticks_without_audio > GAP_TICKS {
                self.hear(&[0; INPUT_SAMPLES])
            } else {
                Heard::Pending
            };
        }
        if self.prompt_playing {
            return Heard::Pending;
        }
        self.waited += 1;
        // A caller who has just begun is not cut off by the clock.
        if self.waited >= self.spec.no_speech && self.voiced == 0 {
            Heard::Silence
        } else {
            Heard::Pending
        }
    }

    /// The caller's next 10 ms.
    pub(crate) fn on_audio(&mut self, frame: &[i16]) -> Heard {
        self.ticks_without_audio = 0;
        self.hear(frame)
    }

    fn hear(&mut self, frame: &[i16]) -> Heard {
        let level = rms(frame);
        let factor = if self.prompt_playing {
            OVER_NOISE_IN_PROMPT
        } else {
            OVER_NOISE
        };
        let voiced = level > (self.noise * factor).max(MIN_LEVEL);

        if let Some(speech) = &mut self.speech {
            speech.samples.extend_from_slice(frame);
            speech.frames += 1;
            speech.silent = if voiced { 0 } else { speech.silent + 1 };
            let over = speech.silent >= self.spec.end_silence;
            if over || speech.frames >= self.spec.max_utterance {
                let silent = speech.silent as usize;
                let mut samples = std::mem::take(&mut speech.samples);
                let cut = silent.saturating_sub(TAIL_FRAMES) * INPUT_SAMPLES;
                samples.truncate(samples.len().saturating_sub(cut));
                self.speech = None;
                return Heard::Utterance(samples);
            }
            return Heard::Pending;
        }

        if self.pre_roll.len() == PRE_ROLL_FRAMES {
            self.pre_roll.pop_front();
        }
        self.pre_roll.push_back(frame.to_vec());
        if voiced {
            self.voiced += 1;
        } else {
            self.voiced = self.voiced.saturating_sub(1);
            // Down fast, up slowly: a word never raises it much.
            let weight = if level < self.noise { 0.2 } else { 0.02 };
            self.noise = (self.noise + (level - self.noise) * weight).min(MAX_NOISE);
        }
        let needed = if self.prompt_playing {
            BARGE_IN_FRAMES
        } else {
            ONSET_FRAMES
        };
        if self.voiced < needed {
            return Heard::Pending;
        }
        self.voiced = 0;
        self.prompt_playing = false;
        self.speech = Some(Speech {
            samples: self.pre_roll.drain(..).flatten().collect(),
            frames: needed,
            silent: 0,
        });
        Heard::Started
    }
}

/// The level of a frame.
fn rms(frame: &[i16]) -> f64 {
    if frame.is_empty() {
        return 0.0;
    }
    let sum: f64 = frame.iter().map(|s| f64::from(*s) * f64::from(*s)).sum();
    #[allow(
        clippy::cast_precision_loss,
        reason = "a frame has a few hundred samples"
    )]
    let count = frame.len() as f64;
    (sum / count).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEC: ListenSpec = ListenSpec {
        end_silence: 70,
        max_utterance: 2_000,
        no_speech: 500,
    };

    /// A frame at `level` (a square wave, so its rms is the level).
    fn frame(level: i16) -> Vec<i16> {
        (0..INPUT_SAMPLES)
            .map(|i| if i % 2 == 0 { level } else { -level })
            .collect()
    }

    /// `n` ticks with audio at `level`; what came of it, pending left out.
    fn feed(listener: &mut Listener, level: i16, n: usize) -> Vec<Heard> {
        let frame = frame(level);
        let mut out = Vec::new();
        for _ in 0..n {
            for heard in [listener.on_audio(&frame), listener.on_tick()] {
                if heard != Heard::Pending {
                    out.push(heard);
                }
            }
        }
        out
    }

    #[test]
    fn speech_then_silence_is_an_utterance() {
        let mut l = Listener::new(SPEC, false);
        assert_eq!(feed(&mut l, 20, 100), vec![]);
        assert_eq!(feed(&mut l, 4_000, 100), vec![Heard::Started]);
        assert_eq!(feed(&mut l, 20, 69), vec![]);
        let out = feed(&mut l, 20, 1);
        let [Heard::Utterance(samples)] = out.as_slice() else {
            panic!("{out:?}");
        };
        // 38 frames from before, 100 of speech, 20 of the silence after.
        assert_eq!(samples.len(), (38 + 100 + 20) * INPUT_SAMPLES);
    }

    #[test]
    fn a_pause_between_words_does_not_end_it() {
        let mut l = Listener::new(SPEC, false);
        feed(&mut l, 4_000, 50);
        assert_eq!(feed(&mut l, 20, 50), vec![]);
        assert_eq!(feed(&mut l, 4_000, 50), vec![]);
        assert_eq!(feed(&mut l, 20, 70).len(), 1);
    }

    #[test]
    fn a_click_is_not_speech() {
        let mut l = Listener::new(SPEC, false);
        assert_eq!(feed(&mut l, 8_000, 5), vec![]);
        assert_eq!(feed(&mut l, 20, 100), vec![]);
    }

    #[test]
    fn interrupting_the_prompt_takes_longer() {
        let mut l = Listener::new(SPEC, true);
        feed(&mut l, 20, 20);
        assert_eq!(feed(&mut l, 4_000, 24), vec![]);
        assert_eq!(feed(&mut l, 4_000, 1), vec![Heard::Started]);
    }

    #[test]
    fn a_quiet_echo_of_the_prompt_does_not_interrupt_it() {
        let mut l = Listener::new(SPEC, true);
        assert_eq!(feed(&mut l, 250, 300), vec![]);
    }

    #[test]
    fn a_noisy_line_is_learned() {
        let mut l = Listener::new(SPEC, false);
        feed(&mut l, 280, 300);
        // Above the quietest speech, but this line hums at almost that level.
        assert_eq!(feed(&mut l, 500, 100), vec![]);
        assert_eq!(feed(&mut l, 5_000, 12), vec![Heard::Started]);
    }

    #[test]
    fn silence_counts_from_the_end_of_the_prompt() {
        let mut l = Listener::new(SPEC, true);
        assert_eq!(feed(&mut l, 0, 1_000), vec![]);
        l.on_prompt_ended();
        assert_eq!(feed(&mut l, 0, 499), vec![]);
        assert_eq!(feed(&mut l, 0, 1), vec![Heard::Silence]);
    }

    #[test]
    fn a_line_that_goes_quiet_mid_sentence_ends_the_utterance() {
        let mut l = Listener::new(SPEC, false);
        feed(&mut l, 4_000, 50);
        let heard: Vec<Heard> = (0..80)
            .map(|_| l.on_tick())
            .filter(|h| *h != Heard::Pending)
            .collect();
        assert!(matches!(heard.as_slice(), [Heard::Utterance(_)]));
    }

    #[test]
    fn a_monologue_is_cut_at_the_limit() {
        let mut l = Listener::new(
            ListenSpec {
                max_utterance: 200,
                ..SPEC
            },
            false,
        );
        let out = feed(&mut l, 4_000, 200);
        assert_eq!(out[0], Heard::Started);
        assert!(matches!(out[1], Heard::Utterance(_)));
    }
}
