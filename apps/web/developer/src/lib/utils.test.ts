import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate } from './utils';

describe('formatBytes', () => {
  it("writes the number the way the portal's language does", () => {
    expect(formatBytes(1536, 'en')).toBe('1.5 KB');
    expect(formatBytes(1536, 'nl')).toBe('1,5 KB');
    expect(formatBytes(500, 'nl')).toBe('500 B');
    expect(formatBytes(null, 'en')).toBe('—');
  });
});

describe('formatDate', () => {
  it("uses the portal's language, not the browser's", () => {
    expect(formatDate('2026-03-05T12:00:00Z', 'nl')).toBe('5 mrt 2026');
    expect(formatDate('2026-03-05T12:00:00Z', 'en')).toBe('Mar 5, 2026');
  });
});
