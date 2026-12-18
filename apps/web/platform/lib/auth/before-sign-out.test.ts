import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onBeforeSignOut, runBeforeSignOut, useBeforeSignOut } from './before-sign-out';

describe('before sign-out', () => {
  const offs: Array<() => void> = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    vi.useRealTimers();
  });

  it('waits for every handler, also when one of them fails', async () => {
    const done: string[] = [];
    offs.push(
      onBeforeSignOut(async () => {
        await Promise.resolve();
        done.push('call');
      }),
      onBeforeSignOut(() => {
        throw new Error('no meeting to leave');
      }),
      onBeforeSignOut(() => {
        done.push('meeting');
      }),
    );
    await expect(runBeforeSignOut()).resolves.toBeUndefined();
    expect(done.sort()).toEqual(['call', 'meeting']);
  });

  it('stops waiting after the timeout: a call that never hangs up keeps nobody signed in', async () => {
    vi.useFakeTimers();
    offs.push(onBeforeSignOut(() => new Promise<void>(() => undefined)));
    let finished = false;
    const running = runBeforeSignOut(5_000).then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(finished).toBe(true);
  });

  it('runs a handler only while it is registered', async () => {
    const handler = vi.fn();
    const off = onBeforeSignOut(handler);
    off();
    await runBeforeSignOut();
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs the latest handler of a mounted component, and none once it unmounts', async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender, unmount } = renderHook(({ handler }) => useBeforeSignOut(handler), {
      initialProps: { handler: first },
    });
    rerender({ handler: latest });
    await runBeforeSignOut();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);

    unmount();
    await runBeforeSignOut();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
