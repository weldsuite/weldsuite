import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepScreenOn } from './screen-wake-lock';

class FakeLock {
  released = false;
  release = vi.fn(async () => {
    this.released = true;
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('keepScreenOn', () => {
  let page: EventTarget & { visibilityState: string };
  let locks: FakeLock[];
  let request: ReturnType<typeof vi.fn>;

  const show = (visibilityState: string) => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    locks = [];
    request = vi.fn(async () => {
      const lock = new FakeLock();
      locks.push(lock);
      return lock;
    });
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', { wakeLock: { request } });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('holds one screen lock until the call ends', async () => {
    const stop = keepScreenOn();
    await settle();
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');

    stop();
    expect(locks[0]?.released).toBe(true);
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('asks again when the page shows after the browser dropped the lock', async () => {
    const stop = keepScreenOn();
    await settle();
    if (locks[0]) locks[0].released = true;
    show('hidden');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });

  it('lets go of a lock that arrives after the call ended', async () => {
    keepScreenOn()();
    await settle();
    expect(locks[0]?.released).toBe(true);
  });

  it('survives a refusal and a browser without wake locks', async () => {
    request.mockRejectedValueOnce(new Error('NotAllowedError'));
    const stop = keepScreenOn();
    await settle();
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    stop();

    vi.stubGlobal('navigator', {});
    expect(() => keepScreenOn()()).not.toThrow();
  });
});
