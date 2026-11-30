/**
 * The microphone menu's noise cancellation switch: it flips the live
 * suppressor at once and is remembered for the next call.
 */

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoiseSuppressor } from '@weldsuite/df3-noise-suppression';
import { useCallNoiseCancellation } from './use-call-noise-cancellation';

vi.mock('@weldsuite/df3-noise-suppression/rnnoise-worker?worker&url', () => ({ default: 'rnnoise-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter-worker?worker&url', () => ({ default: 'deepfilter-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter.wasm?url', () => ({ default: 'deepfilter.wasm' }));

const PREFERENCE_KEY = 'weldsuite-noise-cancellation';

function fakeSuppressor() {
  return { setBypass: vi.fn() } as unknown as NoiseSuppressor & { setBypass: ReturnType<typeof vi.fn> };
}

beforeEach(() => localStorage.clear());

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
});
