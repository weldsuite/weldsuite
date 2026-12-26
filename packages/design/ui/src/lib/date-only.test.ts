import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatDateOnly } from './date-only';

beforeAll(() => { vi.stubEnv('TZ', 'America/New_York'); });
afterAll(() => { vi.unstubAllEnvs(); });

describe('formatDateOnly', () => {
  it('shows the picked day west of UTC', () => {
    expect(formatDateOnly('2026-12-20', 'en-US')).toBe('12/20/2026');
  });

  it('shows a timestamp on the day it falls on here', () => {
    expect(formatDateOnly('2026-12-20T02:00:00Z', 'en-US')).toBe('12/19/2026');
  });

  it('leaves text that is no date alone', () => {
    expect(formatDateOnly('soon', 'en-US')).toBe('soon');
  });
});
