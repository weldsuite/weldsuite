//! A token bucket: the process's share of DIDWW's account-wide request
//! budget.

use std::sync::Mutex;
use std::time::{Duration, Instant};

struct State {
    tokens: f64,
    last: Option<Instant>,
}

pub(crate) struct Limiter {
    per_second: f64,
    burst: f64,
    state: Mutex<State>,
}

impl Limiter {
    pub(crate) const fn new(per_second: f64, burst: f64) -> Self {
        Self {
            per_second,
            burst,
            state: Mutex::new(State {
                tokens: burst,
                last: None,
            }),
        }
    }

    /// How long until a request may go, taking its slot when it may now.
    fn take(&self, now: Instant) -> Option<Duration> {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(last) = state.last {
            let earned = now.saturating_duration_since(last).as_secs_f64() * self.per_second;
            state.tokens = (state.tokens + earned).min(self.burst);
        }
        state.last = Some(now);
        if state.tokens >= 1.0 {
            state.tokens -= 1.0;
            None
        } else {
            Some(Duration::from_secs_f64(
                (1.0 - state.tokens) / self.per_second,
            ))
        }
    }

    /// Waits for a slot.
    pub(crate) async fn acquire(&self) {
        while let Some(wait) = self.take(Instant::now()) {
            tokio::time::sleep(wait).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_goes_at_once_and_the_rest_waits_for_the_rate() {
        let limiter = Limiter::new(10.0, 3.0);
        let start = Instant::now();
        for _ in 0..3 {
            assert_eq!(limiter.take(start), None);
        }
        let wait = limiter.take(start).expect("the fourth waits");
        assert!(wait > Duration::from_millis(90) && wait <= Duration::from_millis(100));
        // A tenth of a second later one slot has been earned.
        assert_eq!(limiter.take(start + Duration::from_millis(110)), None);
    }

    #[test]
    fn idle_time_never_earns_more_than_the_burst() {
        let limiter = Limiter::new(10.0, 2.0);
        let start = Instant::now();
        assert_eq!(limiter.take(start), None);
        let later = start + Duration::from_secs(60);
        assert_eq!(limiter.take(later), None);
        assert_eq!(limiter.take(later), None);
        assert!(limiter.take(later).is_some());
    }
}
