import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { CostLine } from '@weldsuite/app-api-client/domains/project-finance';
import { interpolate } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('./finance-parts', () => ({
  useFinanceEnv: () => ({ intlLocale: 'en-US', copy: en.flowFinance, format: interpolate }),
}));

import { useCostDay, useLineText } from './cost-line';

const line = (extra: Partial<CostLine>) => ({ id: 'c1', source: 'manual', date: '2026-10-07', title: null, reference: null, ...extra }) as CostLine;

describe('the day of a cost line (TASK-1075)', () => {
  it('is the calendar day, in every time zone', () => {
    expect(renderHook(() => useCostDay('2026-10-07')).result.current).toBe('Oct 7, 2026');
    expect(renderHook(() => useCostDay('')).result.current).toBe('');
  });

  it('stands under the title, after the reference', () => {
    expect(renderHook(() => useLineText(line({ title: 'Wheels', reference: 'INV-12' }))).result.current).toEqual({
      title: 'Wheels',
      meta: 'INV-12 · Oct 7, 2026',
    });
    expect(renderHook(() => useLineText(line({}))).result.current).toEqual({ title: en.flowFinance.costs.untitled, meta: 'Oct 7, 2026' });
  });

  it('is left out for booked hours, which cover a week', () => {
    const { meta } = renderHook(() => useLineText(line({ source: 'time', title: '41', hours: 7.5, people: 2 }))).result.current;
    expect(meta).toContain('7.5');
    expect(meta).not.toContain('2026');
  });
});
