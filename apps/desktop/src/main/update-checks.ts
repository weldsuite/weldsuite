/**
 * When the app looks for an update (electron-updater, the feed on
 * downloads.weldsuite.eu).
 *
 * It used to look only at launch. The app lives in the tray for days, so a
 * running app stayed on its version for as long as nobody quit it. Now it also
 * looks every few hours. The interval is measured on the wall clock and asked
 * about every half hour, so a computer that slept through it looks soon after
 * it wakes up (timers don't run during sleep).
 */

/** Four hours: a release reaches a running app the same working day. */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** How often the app asks whether a look is due. */
export const UPDATE_CHECK_TICK_MS = 30 * 60 * 1000;

export interface UpdateChecks {
  /** No more looks this run. "Check for updates" in the menu still works. */
  stop(): void;
}

export interface UpdateCheckOptions {
  intervalMs?: number;
  tickMs?: number;
}

/**
 * Looks right away, then whenever the last look is `intervalMs` ago. One look
 * at a time; a look that fails waits for the next one, so a check can never
 * crash the app or stop the schedule.
 */
export function scheduleUpdateChecks(
  check: () => Promise<unknown>,
  { intervalMs = UPDATE_CHECK_INTERVAL_MS, tickMs = UPDATE_CHECK_TICK_MS }: UpdateCheckOptions = {},
): UpdateChecks {
  let lastLook = Date.now();
  let looking = false;
  let stopped = false;

  const look = () => {
    if (stopped || looking) return;
    looking = true;
    lastLook = Date.now();
    void Promise.resolve()
      .then(check)
      .catch(() => undefined)
      .finally(() => {
        looking = false;
      });
  };

  const lookIfDue = () => {
    const elapsed = Date.now() - lastLook;
    // A clock set back makes `elapsed` negative: look rather than wait for
    // the clock to catch up.
    if (elapsed >= intervalMs || elapsed < 0) look();
  };

  look();
  const ticker = setInterval(lookIfDue, tickMs);

  return {
    stop() {
      stopped = true;
      clearInterval(ticker);
    },
  };
}
