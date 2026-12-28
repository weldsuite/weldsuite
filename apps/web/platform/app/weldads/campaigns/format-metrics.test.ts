import { afterEach, describe, expect, it } from 'vitest';
import { setWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { formatAdCount, formatAdRate, formatAdSpend } from './format-metrics';

afterEach(() => setWorkspaceFormat({}));

describe("a campaign's numbers", () => {
  it('are written as amounts, counts and percentages', () => {
    expect(formatAdSpend('1234.5', 'EUR')).toBe('€1,234.50');
    expect(formatAdSpend('1234.5', null)).toBe('1,234.50');
    expect(formatAdCount('45210')).toBe('45,210');
    expect(formatAdRate('1.918')).toBe('1.92%');
  });

  it("follow the workspace's number format", () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL' });
    expect(formatAdSpend('1234.5', 'EUR')).toMatch(/1\.234,50/);
    expect(formatAdRate('1.918')).toBe('1,92%');
  });

  it('show a dash when there are none, and unknown text as it is', () => {
    expect(formatAdCount(undefined)).toBe('—');
    expect(formatAdSpend('', 'EUR')).toBe('—');
    expect(formatAdCount('n/a')).toBe('n/a');
  });
});
