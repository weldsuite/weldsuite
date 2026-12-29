//! What one room is saying and hearing: the playing sound, and the gather or
//! the converse in progress, advanced one 10 ms frame at a time. Pure and synchronous; the session feeds
//! it commands, digits and ticks and pushes the frames it fills.

use crate::{
    audio::{FRAME_SAMPLES, Pcm, Playback},
    gather::{Gather, GatherSpec, Step},
    listen::{Heard, ListenSpec, Listener},
    protocol::GatherReason,
};

/// What the engine tells the session to report.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Out {
    PlayEnded {
        command_id: String,
    },
    GatherDone {
        command_id: String,
        digits: Option<String>,
        reason: GatherReason,
    },
    Utterance {
        command_id: String,
        /// `None` when the caller said nothing.
        samples: Option<Vec<i16>>,
        interrupted: bool,
    },
}

#[derive(Debug)]
enum Playing {
    /// A `play` command.
    Command {
        command_id: String,
        interrupt_on_digit: bool,
        playback: Playback,
    },
    /// The prompt of the gather or the converse in progress.
    Prompt(Playback),
}

#[derive(Debug)]
struct ActiveGather {
    command_id: String,
    state: Gather,
    prompt: Option<Pcm>,
}

#[derive(Debug)]
struct ActiveConverse {
    command_id: String,
    listener: Listener,
    interrupted: bool,
}

#[derive(Debug, Default)]
pub(crate) struct Engine {
    playing: Option<Playing>,
    /// At most one of the two is there.
    gather: Option<ActiveGather>,
    converse: Option<ActiveConverse>,
}

impl Engine {
    /// Replaces whatever is playing or being listened for (an unfinished gather
    /// or converse ends without an event).
    pub(crate) fn play(
        &mut self,
        command_id: String,
        pcm: Pcm,
        looping: bool,
        interrupt_on_digit: bool,
    ) {
        self.gather = None;
        self.converse = None;
        self.playing = Some(Playing::Command {
            command_id,
            interrupt_on_digit,
            playback: Playback::new(pcm, looping),
        });
    }

    pub(crate) fn start_gather(
        &mut self,
        command_id: String,
        spec: GatherSpec,
        prompt: Option<Pcm>,
    ) {
        let spec = GatherSpec {
            has_prompt: prompt.is_some(),
            ..spec
        };
        self.converse = None;
        self.playing = prompt
            .as_ref()
            .map(|pcm| Playing::Prompt(Playback::new(Pcm::clone(pcm), false)));
        self.gather = Some(ActiveGather {
            command_id,
            state: Gather::new(spec),
            prompt,
        });
    }

    /// Speaks the prompt, then hears one utterance of the caller.
    pub(crate) fn start_converse(
        &mut self,
        command_id: String,
        spec: ListenSpec,
        prompt: Option<Pcm>,
    ) {
        self.gather = None;
        self.converse = Some(ActiveConverse {
            command_id,
            listener: Listener::new(spec, prompt.is_some()),
            interrupted: false,
        });
        self.playing = prompt.map(|pcm| Playing::Prompt(Playback::new(pcm, false)));
    }

    pub(crate) fn stop(&mut self) {
        self.playing = None;
        self.gather = None;
        self.converse = None;
    }

    /// 10 ms of the caller. Dropped unless a converse is listening.
    pub(crate) fn heard(&mut self, frame: &[i16]) -> Vec<Out> {
        let mut out = Vec::new();
        if let Some(active) = &mut self.converse {
            let heard = active.listener.on_audio(frame);
            self.apply_heard(heard, &mut out);
        }
        out
    }

    #[cfg(test)]
    pub(crate) fn is_idle(&self) -> bool {
        self.playing.is_none() && self.gather.is_none() && self.converse.is_none()
    }

    /// A key was pressed.
    pub(crate) fn digit(&mut self, digit: &str) -> Vec<Out> {
        let mut out = Vec::new();
        if let Some(active) = &mut self.gather {
            let step = active.state.on_digit(digit);
            self.apply(step, &mut out);
        } else if matches!(
            &self.playing,
            Some(Playing::Command {
                interrupt_on_digit: true,
                ..
            })
        ) && let Some(Playing::Command { command_id, .. }) = self.playing.take()
        {
            out.push(Out::PlayEnded { command_id });
        }
        out
    }

    /// Fills `frame` with the next 10 ms and advances time.
    pub(crate) fn next_frame(&mut self, frame: &mut [i16; FRAME_SAMPLES]) -> Vec<Out> {
        let mut out = Vec::new();
        let ended = match &mut self.playing {
            Some(Playing::Command { playback, .. } | Playing::Prompt(playback)) => {
                playback.fill(frame)
            }
            None => {
                frame.fill(0);
                false
            }
        };
        if ended {
            match self.playing.take() {
                Some(Playing::Command { command_id, .. }) => {
                    out.push(Out::PlayEnded { command_id });
                }
                Some(Playing::Prompt(_)) => {
                    if let Some(active) = &mut self.gather {
                        active.state.on_prompt_ended();
                    }
                    if let Some(active) = &mut self.converse {
                        active.listener.on_prompt_ended();
                    }
                }
                None => {}
            }
        }
        if let Some(active) = &mut self.gather {
            let step = active.state.on_tick();
            self.apply(step, &mut out);
        }
        if let Some(active) = &mut self.converse {
            let heard = active.listener.on_tick();
            self.apply_heard(heard, &mut out);
        }
        out
    }

    fn apply_heard(&mut self, heard: Heard, out: &mut Vec<Out>) {
        let samples = match heard {
            Heard::Pending => return,
            Heard::Started => {
                let cut = self.playing.take().is_some();
                if let Some(active) = &mut self.converse {
                    active.interrupted = cut;
                }
                return;
            }
            Heard::Utterance(samples) => Some(samples),
            Heard::Silence => None,
        };
        if let Some(active) = self.converse.take() {
            out.push(Out::Utterance {
                command_id: active.command_id,
                samples,
                interrupted: active.interrupted,
            });
        }
    }

    fn apply(&mut self, step: Step, out: &mut Vec<Out>) {
        match step {
            Step::Pending | Step::Retry => {}
            Step::StopPrompt => self.playing = None,
            Step::Replay => {
                self.playing = self
                    .gather
                    .as_ref()
                    .and_then(|g| g.prompt.as_ref())
                    .map(|pcm| Playing::Prompt(Playback::new(Pcm::clone(pcm), false)));
            }
            Step::Done { digits, reason } => {
                self.playing = None;
                if let Some(active) = self.gather.take() {
                    out.push(Out::GatherDone {
                        command_id: active.command_id,
                        digits,
                        reason,
                    });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::listen::INPUT_SAMPLES;

    fn pcm(samples: usize) -> Pcm {
        vec![5_i16; samples].into()
    }

    fn spec(valid: &str, timeout_ticks: u64, tries: u32) -> GatherSpec {
        GatherSpec {
            valid_digits: valid.into(),
            max_digits: 1,
            timeout_ticks,
            tries,
            has_prompt: true,
        }
    }

    /// Runs `n` frames and collects what the engine reported.
    fn run(engine: &mut Engine, n: usize) -> Vec<Out> {
        let mut frame = [0_i16; FRAME_SAMPLES];
        (0..n).flat_map(|_| engine.next_frame(&mut frame)).collect()
    }

    #[test]
    fn a_play_reports_when_it_ends() {
        let mut engine = Engine::default();
        engine.play("c1".into(), pcm(FRAME_SAMPLES * 3), false, false);
        assert_eq!(run(&mut engine, 2), vec![]);
        assert_eq!(
            run(&mut engine, 1),
            vec![Out::PlayEnded {
                command_id: "c1".into()
            }]
        );
        assert!(engine.is_idle());
        assert_eq!(run(&mut engine, 5), vec![]);
    }

    #[test]
    fn a_looping_play_never_ends() {
        let mut engine = Engine::default();
        engine.play("c1".into(), pcm(FRAME_SAMPLES), true, false);
        assert_eq!(run(&mut engine, 50), vec![]);
        assert!(!engine.is_idle());
        engine.stop();
        assert!(engine.is_idle());
    }

    #[test]
    fn a_digit_interrupts_a_play_only_when_asked() {
        let mut engine = Engine::default();
        engine.play("c1".into(), pcm(FRAME_SAMPLES * 10), false, false);
        assert_eq!(engine.digit("1"), vec![]);
        engine.play("c2".into(), pcm(FRAME_SAMPLES * 10), false, true);
        assert_eq!(
            engine.digit("1"),
            vec![Out::PlayEnded {
                command_id: "c2".into()
            }]
        );
        assert!(engine.is_idle());
    }

    #[test]
    fn barge_in_ends_the_prompt_and_the_gather() {
        let mut engine = Engine::default();
        engine.start_gather(
            "g".into(),
            spec("123", 100, 2),
            Some(pcm(FRAME_SAMPLES * 50)),
        );
        run(&mut engine, 5);
        let out = engine.digit("2");
        assert_eq!(
            out,
            vec![Out::GatherDone {
                command_id: "g".into(),
                digits: Some("2".into()),
                reason: GatherReason::Valid
            }]
        );
        assert!(engine.is_idle(), "the prompt stopped at once");
    }

    #[test]
    fn the_timeout_counts_from_the_end_of_the_prompt() {
        let mut engine = Engine::default();
        engine.start_gather("g".into(), spec("123", 10, 1), Some(pcm(FRAME_SAMPLES * 4)));
        // 4 frames of prompt (the frame it ends on starts the wait), then 10 ticks of wait.
        assert_eq!(run(&mut engine, 4 + 8), vec![]);
        assert_eq!(
            run(&mut engine, 2),
            vec![Out::GatherDone {
                command_id: "g".into(),
                digits: None,
                reason: GatherReason::Timeout
            }]
        );
    }

    #[test]
    fn a_timed_out_try_replays_the_prompt() {
        let mut engine = Engine::default();
        engine.start_gather("g".into(), spec("123", 3, 2), Some(pcm(FRAME_SAMPLES * 2)));
        let mut frame = [0_i16; FRAME_SAMPLES];
        engine.next_frame(&mut frame);
        assert_eq!(frame[0], 5, "prompt audio");
        // Prompt over after frame 2, then 3 ticks, then the replay starts.
        assert_eq!(run(&mut engine, 4), vec![]);
        engine.next_frame(&mut frame);
        assert_eq!(frame[0], 5, "the prompt plays again");
        // Second try: 2 frames of prompt and 3 of waiting, then it is over.
        let out = run(&mut engine, 10);
        assert_eq!(
            out,
            vec![Out::GatherDone {
                command_id: "g".into(),
                digits: None,
                reason: GatherReason::Timeout
            }]
        );
    }

    #[test]
    fn a_new_command_replaces_a_gather_without_an_event() {
        let mut engine = Engine::default();
        engine.start_gather("g".into(), spec("1", 5, 1), Some(pcm(FRAME_SAMPLES)));
        engine.play("p".into(), pcm(FRAME_SAMPLES * 100), false, false);
        assert_eq!(engine.digit("1"), vec![]);
        assert_eq!(run(&mut engine, 50), vec![]);
    }

    #[test]
    fn a_gather_without_a_prompt_waits_in_silence() {
        let mut engine = Engine::default();
        engine.start_gather("g".into(), spec("1", 3, 1), None);
        let mut frame = [9_i16; FRAME_SAMPLES];
        engine.next_frame(&mut frame);
        assert!(frame.iter().all(|s| *s == 0));
        assert_eq!(run(&mut engine, 2).len(), 1);
    }

    const LISTEN: ListenSpec = ListenSpec {
        end_silence: 10,
        max_utterance: 500,
        no_speech: 20,
    };

    /// `n` ticks in which the caller is at `level`.
    fn talk(engine: &mut Engine, level: i16, n: usize) -> Vec<Out> {
        let mut frame = [0_i16; FRAME_SAMPLES];
        let caller = [level; INPUT_SAMPLES];
        (0..n)
            .flat_map(|_| {
                let mut out = engine.heard(&caller);
                out.extend(engine.next_frame(&mut frame));
                out
            })
            .collect()
    }

    #[test]
    fn a_converse_speaks_and_then_hears_the_caller() {
        let mut engine = Engine::default();
        engine.start_converse("v".into(), LISTEN, Some(pcm(FRAME_SAMPLES * 5)));
        assert_eq!(talk(&mut engine, 0, 10), vec![]);
        assert_eq!(talk(&mut engine, 4_000, 50), vec![]);
        let out = talk(&mut engine, 0, 10);
        assert!(
            matches!(
                out.as_slice(),
                [Out::Utterance { command_id, samples: Some(_), interrupted: false }]
                    if command_id == "v"
            ),
            "{out:?}"
        );
        assert!(engine.is_idle());
    }

    #[test]
    fn speaking_over_the_prompt_stops_it() {
        let mut engine = Engine::default();
        engine.start_converse("v".into(), LISTEN, Some(pcm(FRAME_SAMPLES * 500)));
        talk(&mut engine, 4_000, 40);
        let mut frame = [9_i16; FRAME_SAMPLES];
        engine.next_frame(&mut frame);
        assert!(frame.iter().all(|s| *s == 0), "the prompt stopped");
        let out = talk(&mut engine, 0, 10);
        assert!(matches!(
            out.as_slice(),
            [Out::Utterance {
                interrupted: true,
                ..
            }]
        ));
    }

    #[test]
    fn a_caller_who_says_nothing_is_reported() {
        let mut engine = Engine::default();
        engine.start_converse("v".into(), LISTEN, None);
        assert_eq!(
            run(&mut engine, 20),
            vec![Out::Utterance {
                command_id: "v".into(),
                samples: None,
                interrupted: false
            }]
        );
    }

    #[test]
    fn a_new_command_replaces_a_converse_without_an_event() {
        let mut engine = Engine::default();
        engine.start_converse("v".into(), LISTEN, None);
        engine.play("p".into(), pcm(FRAME_SAMPLES * 100), false, false);
        assert_eq!(talk(&mut engine, 4_000, 90), vec![]);
        engine.stop();
        assert!(engine.is_idle());
    }

    #[test]
    fn digits_when_nothing_listens_are_dropped() {
        let mut engine = Engine::default();
        assert_eq!(engine.digit("5"), vec![]);
    }
}
