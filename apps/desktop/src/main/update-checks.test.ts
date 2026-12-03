import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_CHECK_TICK_MS, scheduleUpdateChecks, type UpdateChecks } from './update-checks';

const HOUR = 60 * 60 * 1000;

describe('scheduleUpdateChecks', () => {
  let checks: UpdateChecks | null = null;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-03T09:00:00Z') });
  });

  afterEach(() => {
    checks?.stop();
    checks = null;
    vi.useRealTimers();
  });

  it('looks at launch', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('looks again every four hours while the app runs', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - UPDATE_CHECK_TICK_MS);
    expect(check).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS);
    expect(check).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('looks soon after waking up from a sleep longer than the interval', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);
    await vi.advanceTimersByTimeAsync(0);

    // The computer sleeps through the night: the wall clock moves on, the
    // timers don't.
    vi.setSystemTime(Date.now() + 10 * HOUR);
    expect(check).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('looks when the clock was set back', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);
    await vi.advanceTimersByTimeAsync(0);

    vi.setSystemTime(Date.now() - 24 * HOUR);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('keeps looking after a look fails', async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('survives a check that throws instead of rejecting', async () => {
    const check = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => {
        throw new Error('no app-update.yml');
      })
      .mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('never runs two looks at once', async () => {
    let finish: () => void = () => undefined;
    const check = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }))
      .mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);

    // The first look is still running when the next one is due.
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('stops looking once stopped', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    checks = scheduleUpdateChecks(check);
    await vi.advanceTimersByTimeAsync(0);

    checks.stop();
    await vi.advanceTimersByTimeAsync(3 * UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
