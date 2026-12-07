import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBelow } from './random';

afterEach(() => {
  vi.restoreAllMocks();
});

/** `crypto.getRandomValues` handing out `bytes` in turn, one per call. */
function drawBytes(...bytes: number[]) {
  const queue = [...bytes];
  return vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
    if (array instanceof Uint8Array) array[0] = queue.shift() ?? 0;
    return array;
  });
}

describe('randomBelow', () => {
  it('stays in [0, max)', () => {
    for (let i = 0; i < 500; i++) {
      const value = randomBelow(40);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(40);
    }
  });

  it('draws again on a byte past the last whole multiple of max, instead of folding it', () => {
    // 256 % 40 = 16: bytes 240 to 255 would favour 0 to 15.
    const draw = drawBytes(240, 255, 81);
    expect(randomBelow(40)).toBe(1);
    expect(draw).toHaveBeenCalledTimes(3);
  });

  it('takes every byte when max divides 256', () => {
    const draw = drawBytes(255);
    expect(randomBelow(16)).toBe(15);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('refuses a max it cannot draw uniformly from one byte', () => {
    for (const max of [0, -1, 1.5, 257, Number.NaN]) expect(() => randomBelow(max)).toThrow(RangeError);
  });
});
