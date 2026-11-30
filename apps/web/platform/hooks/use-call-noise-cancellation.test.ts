/**
 * The microphone menu's noise cancellation switch: it flips the live
 * suppressor at once, is remembered for the next call, and is one preference
 * for the whole page, so the WeldChat and WeldMeet providers (both mounted for
 * the session) never disagree about it.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoiseSuppressor } from '@weldsuite/df3-noise-suppression';
import { readNoiseCancellationPreference, storeNoiseCancellationPreference } from '@/lib/noise-suppression';
import { useCallNoiseCancellation } from './use-call-noise-cancellation';

vi.mock('@weldsuite/df3-noise-suppression/rnnoise-worker?worker&url', () => ({ default: 'rnnoise-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter-worker?worker&url', () => ({ default: 'deepfilter-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter.wasm?url', () => ({ default: 'deepfilter.wasm' }));

const PREFERENCE_KEY = 'weldsuite-noise-cancellation';

function fakeSuppressor() {
  return { setBypass: vi.fn() } as unknown as NoiseSuppressor & { setBypass: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  storeNoiseCancellationPreference(true);
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useCallNoiseCancellation', () => {
  it('is on unless the user turned it off', () => {
    const { result } = renderHook(() => useCallNoiseCancellation({ current: null }));
    expect(result.current.noiseCancellation).toBe(true);
  });

  it('turning it off bypasses the live suppressor and is kept for the next call', () => {
    const suppressor = fakeSuppressor();
    const { result } = renderHook(() => useCallNoiseCancellation({ current: suppressor }));

    act(() => result.current.setNoiseCancellation(false));

    expect(result.current.noiseCancellation).toBe(false);
    expect(suppressor.setBypass).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(PREFERENCE_KEY)).toBe('off');

    // The next call starts with it off.
    const next = renderHook(() => useCallNoiseCancellation({ current: null }));
    expect(next.result.current.noiseCancellation).toBe(false);
  });

  it('turning it back on stops the bypass', () => {
    localStorage.setItem(PREFERENCE_KEY, 'off');
    const suppressor = fakeSuppressor();
    const { result } = renderHook(() => useCallNoiseCancellation({ current: suppressor }));

    act(() => result.current.setNoiseCancellation(true));

    expect(suppressor.setBypass).toHaveBeenCalledWith(false);
    expect(localStorage.getItem(PREFERENCE_KEY)).toBe('on');
  });

  it('shows the same state in both call providers: off in a meeting is off in the next chat call', () => {
    const meeting = renderHook(() => useCallNoiseCancellation({ current: fakeSuppressor() }));
    const chat = renderHook(() => useCallNoiseCancellation({ current: null }));

    act(() => meeting.result.current.setNoiseCancellation(false));

    expect(chat.result.current.noiseCancellation).toBe(false);
    // And what a new chat call's suppressor starts from agrees with its menu.
    expect(readNoiseCancellationPreference()).toBe(false);
  });

  it('follows a change made in another tab, in the menu and in the running suppressor', () => {
    const suppressor = fakeSuppressor();
    const { result } = renderHook(() => useCallNoiseCancellation({ current: suppressor }));
    suppressor.setBypass.mockClear();

    act(() => {
      localStorage.setItem(PREFERENCE_KEY, 'off');
      window.dispatchEvent(new StorageEvent('storage', { key: PREFERENCE_KEY }));
    });

    expect(result.current.noiseCancellation).toBe(false);
    expect(suppressor.setBypass).toHaveBeenCalledWith(true);
  });

  it('keeps the choice for the page when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useCallNoiseCancellation({ current: null }));

    act(() => result.current.setNoiseCancellation(false));

    expect(result.current.noiseCancellation).toBe(false);
  });
});
