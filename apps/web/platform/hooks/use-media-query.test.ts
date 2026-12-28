import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useMediaQuery } from './use-media-query';

afterEach(() => vi.unstubAllGlobals());

it('follows the media query and stops listening when it is gone', () => {
  const listeners = new Set<() => void>();
  const list = {
    matches: false,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal('matchMedia', () => list);

  const { result, unmount } = renderHook(() => useMediaQuery('(max-width: 1023px)'));
  expect(result.current).toBe(false);
  act(() => {
    list.matches = true;
    listeners.forEach((notify) => notify());
  });
  expect(result.current).toBe(true);
  unmount();
  expect(listeners.size).toBe(0);
});
