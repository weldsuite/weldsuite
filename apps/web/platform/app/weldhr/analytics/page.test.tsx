import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { AnalyticsOverviewPageProps } from '@/components/analytics/analytics-overview-page';

const shell = vi.hoisted(() => ({ props: null as AnalyticsOverviewPageProps | null }));

vi.mock('@/components/analytics/analytics-overview-page', () => ({
  AnalyticsOverviewPage: (props: AnalyticsOverviewPageProps) => {
    shell.props = props;
    return null;
  },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

const entity = vi.hoisted(() => ({ entityId: null as string | null }));
vi.mock('@/hooks/use-current-legal-entity', () => ({ useCurrentLegalEntity: () => entity }));

import Page from './page';

afterEach(cleanup);

/** What the page calls the row of a breakdown that arrives with its raw key. */
function row(metric: string, dimension: string, key: string): string | undefined {
  const breakdown = {
    metric,
    dimension,
    rows: [{ key, label: key, value: { kind: 'count' as const, value: 2 }, previous: null }],
    other: null,
  };
  const context = { app: 'weldhr', metric: undefined, label: '', locale: 'en', overview: {} as never };
  const drawn = shell.props?.renderBreakdown?.(breakdown, context) as
    | { props: { breakdown: typeof breakdown } }
    | undefined;
  return drawn?.props.breakdown.rows[0]?.label;
}

describe('weldhr Analytics', () => {
  it('draws the shared overview from the hr analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldhr');
    expect(shell.props?.apiPrefix).toBe('/api/weldhr/analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'hr.headcount',
      'hr.new_hires',
      'hr.leavers',
      'hr.absence_rate',
      'hr.sick_reports',
      'hr.leave_days',
    ]);
  });

  it('says the open numbers are counted now, whatever the range', () => {
    render(<Page />);
    expect(shell.props?.kpiHints).toEqual({
      'hr.headcount': 'Right now, whatever the range',
    });
  });

  it('names the rows that arrive with a raw key', () => {
    render(<Page />);
    expect(row('hr.headcount', 'employment_type', 'part_time')).toBe('Part-time');
    expect(row('x', 'unknown', 'raw')).toBeUndefined();
  });

  it('counts the legal entity the member works in', () => {
    render(<Page />);
    expect(shell.props?.filters).toEqual({ entityId: undefined });
    entity.entityId = 'ent_1';
    render(<Page />);
    expect(shell.props?.filters).toEqual({ entityId: 'ent_1' });
  });
});
