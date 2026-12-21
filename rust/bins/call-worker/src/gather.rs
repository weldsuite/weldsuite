//! The gather state machine: pure, with time counted in 10 ms ticks, so it is
//! tested without a clock, a room or audio.
//!
//! One gather is up to `tries` attempts. An attempt plays the prompt (a valid
//! digit interrupts it at once), then waits `timeout` for the digits. It ends
//! as a valid answer (`max_digits` digits, all valid), an invalid digit, or
//! silence. A failed attempt starts the next one while tries remain; after the
//! last, the gather is done with that attempt's reason and no digits.

use crate::protocol::GatherReason;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GatherSpec {
    pub(crate) valid_digits: String,
    pub(crate) max_digits: usize,
    /// How long to wait for a digit once the prompt is over, in ticks.
    pub(crate) timeout_ticks: u64,
    pub(crate) tries: u32,
    pub(crate) has_prompt: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Prompt,
    Wait { ticks_left: u64 },
}

/// What the owner of the gather has to do after an input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Step {
    /// Nothing.
    Pending,
    /// Cut the prompt short; the wait for digits has begun.
    StopPrompt,
    /// Play the prompt again from the start (a new attempt).
    Replay,
    /// A new attempt without a prompt: nothing to play.
    Retry,
    Done {
        digits: Option<String>,
        reason: GatherReason,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct Gather {
    spec: GatherSpec,
    phase: Phase,
    buffer: String,
    attempts_left: u32,
}

impl Gather {
    pub(crate) fn new(mut spec: GatherSpec) -> Self {
        spec.max_digits = spec.max_digits.max(1);
        spec.tries = spec.tries.max(1);
        let phase = Self::first_phase(&spec);
        let attempts_left = spec.tries;
        Self {
            spec,
            phase,
            buffer: String::new(),
            attempts_left,
        }
    }

    fn first_phase(spec: &GatherSpec) -> Phase {
        if spec.has_prompt {
            Phase::Prompt
        } else {
            Phase::Wait {
                ticks_left: spec.timeout_ticks,
            }
        }
    }

    pub(crate) fn in_prompt(&self) -> bool {
        self.phase == Phase::Prompt
    }

    fn is_valid(&self, digit: &str) -> bool {
        self.spec.valid_digits.is_empty() || self.spec.valid_digits.contains(digit)
    }

    /// A key was pressed.
    pub(crate) fn on_digit(&mut self, digit: &str) -> Step {
        if !self.is_valid(digit) {
            return self.fail(GatherReason::Invalid);
        }
        self.buffer.push_str(digit);
        if self.buffer.chars().count() >= self.spec.max_digits {
            return Step::Done {
                digits: Some(std::mem::take(&mut self.buffer)),
                reason: GatherReason::Valid,
            };
        }
        // More digits wanted: the wait (re)starts, a prompt in progress ends.
        let was_prompt = self.in_prompt();
        self.phase = Phase::Wait {
            ticks_left: self.spec.timeout_ticks,
        };
        if was_prompt {
            Step::StopPrompt
        } else {
            Step::Pending
        }
    }

    /// The prompt finished playing.
    pub(crate) fn on_prompt_ended(&mut self) {
        if self.in_prompt() {
            self.phase = Phase::Wait {
                ticks_left: self.spec.timeout_ticks,
            };
        }
    }

    /// 10 ms passed.
    pub(crate) fn on_tick(&mut self) -> Step {
        if let Phase::Wait { ticks_left } = &mut self.phase {
            *ticks_left = ticks_left.saturating_sub(1);
            if *ticks_left == 0 {
                return self.fail(GatherReason::Timeout);
            }
        }
        Step::Pending
    }

    fn fail(&mut self, reason: GatherReason) -> Step {
        self.attempts_left = self.attempts_left.saturating_sub(1);
        self.buffer.clear();
        if self.attempts_left == 0 {
            return Step::Done {
                digits: None,
                reason,
            };
        }
        self.phase = Self::first_phase(&self.spec);
        if self.spec.has_prompt {
            Step::Replay
        } else {
            Step::Retry
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(valid: &str, max: usize, timeout: u64, tries: u32, prompt: bool) -> GatherSpec {
        GatherSpec {
            valid_digits: valid.into(),
            max_digits: max,
            timeout_ticks: timeout,
            tries,
            has_prompt: prompt,
        }
    }

    fn done(digits: Option<&str>, reason: GatherReason) -> Step {
        Step::Done {
            digits: digits.map(str::to_owned),
            reason,
        }
    }

    #[test]
    fn a_valid_digit_during_the_prompt_ends_it_at_once() {
        let mut g = Gather::new(spec("123", 1, 800, 2, true));
        assert!(g.in_prompt());
        assert_eq!(g.on_digit("2"), done(Some("2"), GatherReason::Valid));
    }

    #[test]
    fn a_valid_digit_after_the_prompt_answers() {
        let mut g = Gather::new(spec("123", 1, 800, 2, true));
        g.on_prompt_ended();
        assert!(!g.in_prompt());
        assert_eq!(g.on_tick(), Step::Pending);
        assert_eq!(g.on_digit("3"), done(Some("3"), GatherReason::Valid));
    }

    #[test]
    fn silence_after_the_prompt_times_out_then_replays_then_gives_up() {
        let mut g = Gather::new(spec("123", 1, 3, 2, true));
        g.on_prompt_ended();
        assert_eq!(g.on_tick(), Step::Pending);
        assert_eq!(g.on_tick(), Step::Pending);
        assert_eq!(g.on_tick(), Step::Replay, "the first try timed out");
        assert!(g.in_prompt(), "the prompt plays again");
        g.on_prompt_ended();
        g.on_tick();
        g.on_tick();
        assert_eq!(g.on_tick(), done(None, GatherReason::Timeout));
    }

    #[test]
    fn the_timeout_does_not_run_while_the_prompt_plays() {
        let mut g = Gather::new(spec("123", 1, 2, 1, true));
        for _ in 0..100 {
            assert_eq!(g.on_tick(), Step::Pending);
        }
        g.on_prompt_ended();
        g.on_tick();
        assert_eq!(g.on_tick(), done(None, GatherReason::Timeout));
    }

    #[test]
    fn an_invalid_digit_costs_a_try() {
        let mut g = Gather::new(spec("123", 1, 800, 2, true));
        assert_eq!(g.on_digit("9"), Step::Replay);
        assert!(g.in_prompt());
        assert_eq!(g.on_digit("*"), done(None, GatherReason::Invalid));
    }

    #[test]
    fn a_valid_digit_after_an_invalid_one_still_answers() {
        let mut g = Gather::new(spec("123", 1, 800, 2, true));
        assert_eq!(g.on_digit("9"), Step::Replay);
        assert_eq!(g.on_digit("1"), done(Some("1"), GatherReason::Valid));
    }

    #[test]
    fn the_last_reason_wins() {
        let mut g = Gather::new(spec("123", 1, 1, 2, false));
        assert_eq!(g.on_digit("9"), Step::Retry);
        assert_eq!(g.on_tick(), done(None, GatherReason::Timeout));
    }

    #[test]
    fn no_prompt_starts_waiting_at_once() {
        let mut g = Gather::new(spec("", 1, 2, 1, false));
        assert!(!g.in_prompt());
        assert_eq!(g.on_tick(), Step::Pending);
        assert_eq!(g.on_tick(), done(None, GatherReason::Timeout));
    }

    #[test]
    fn empty_valid_digits_accept_every_key() {
        let mut g = Gather::new(spec("", 1, 10, 1, false));
        assert_eq!(g.on_digit("#"), done(Some("#"), GatherReason::Valid));
    }

    #[test]
    fn several_digits_are_collected_and_the_wait_restarts() {
        let mut g = Gather::new(spec("0123456789", 3, 3, 1, true));
        assert_eq!(
            g.on_digit("4"),
            Step::StopPrompt,
            "barge-in cuts the prompt"
        );
        assert!(!g.in_prompt());
        g.on_tick();
        g.on_tick();
        assert_eq!(g.on_digit("2"), Step::Pending, "the wait restarted");
        g.on_tick();
        g.on_tick();
        assert_eq!(g.on_digit("0"), done(Some("420"), GatherReason::Valid));
    }

    #[test]
    fn partial_digits_then_silence_time_out_without_digits() {
        let mut g = Gather::new(spec("0123456789", 3, 2, 1, false));
        assert_eq!(g.on_digit("4"), Step::Pending);
        g.on_tick();
        assert_eq!(g.on_tick(), done(None, GatherReason::Timeout));
    }

    #[test]
    fn a_new_try_forgets_the_partial_digits() {
        let mut g = Gather::new(spec("01", 2, 5, 2, false));
        assert_eq!(g.on_digit("1"), Step::Pending);
        assert_eq!(g.on_digit("7"), Step::Retry);
        assert_eq!(g.on_digit("0"), Step::Pending);
        assert_eq!(g.on_digit("1"), done(Some("01"), GatherReason::Valid));
    }

    #[test]
    fn zero_tries_and_zero_digits_are_raised_to_one() {
        let mut g = Gather::new(spec("1", 0, 5, 0, false));
        assert_eq!(g.on_digit("1"), done(Some("1"), GatherReason::Valid));
    }
}
