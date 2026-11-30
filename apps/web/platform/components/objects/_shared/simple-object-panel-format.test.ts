import { afterEach, describe, expect, it } from 'vitest';
import { formatPanelDate, formatPanelMoney } from './simple-object-panel';
import { setWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

afterEach(() => setWorkspaceFormat({}));

const nbsp = /\s/g;

describe('formatPanelMoney / formatPanelDate follow the workspace format', () => {
  it('formats an amount in the entity locale, like WeldBooks (nl-NL: "€ 62,00")', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL', dateLocale: 'en-NL' });
    expect(formatPanelMoney(62, 'EUR')?.replace(nbsp, ' ')).toBe('€ 62,00');
    expect(formatPanelMoney('31.15', 'EUR')?.replace(nbsp, ' ')).toBe('€ 31,15');
  });

  it('formats a date with the UI language and the entity region ("22 Nov 2026")', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL', dateLocale: 'en-NL' });
    expect(formatPanelDate('2026-11-22T00:00:00.000Z')).toBe('22 Nov 2026');
  });

  it('honours an explicit date format preference', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL', dateLocale: 'en-NL', dateFormat: 'DD-MM-YYYY' });
    expect(formatPanelDate('2026-11-22')).toBe('22-11-2026');
  });

  it('keeps null for an empty or invalid date', () => {
    expect(formatPanelDate(null)).toBeNull();
    expect(formatPanelDate('not a date')).toBeNull();
  });

  it('ignores a locale the browser does not know', () => {
    setWorkspaceFormat({ moneyLocale: 'xx-INVALID-LOCALE-123' });
    expect(formatPanelMoney(5, 'EUR')).toMatch(/5[.,]00/);
  });
});
