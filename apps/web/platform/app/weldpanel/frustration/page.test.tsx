import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelTrendsSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { DATA_AS_OF, RANGE } from '../analytics-fixtures';
import { resetCurrentProjectChoice } from '../lib/use-current-project';
import { makeProject } from '../test-fixtures';
import FrustrationPage from './page';

const state = vi.hoisted(() => ({
  perms: new Set<string>(['panel_recordings:read']),
  specs: [] as { spec: PanelTrendsSpec; options: { enabled?: boolean } | undefined }[],
  overview: { error: null as unknown, isLoading: false, empty: false, previous: null as number[] | null },
  push: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../components/charts/panel-line-chart', () => ({
  PanelLineChart: ({ points }: { points: unknown[] }) => <div data-testid="chart">{points.length} points</div>,
}));
vi.mock('../components/filter-builder', () => ({
  FilterBuilder: ({ onChange }: { onChange: (filters: unknown[]) => void }) => (
    <button type="button" onClick={() => onChange([{ source: 'column', field: 'device_type', operator: 'eq', value: 'mobile' }])}>
      add device filter
    </button>
  ),
}));
vi.mock('@/hooks/queries/use-weldpanel-analysis-queries', async () => (await import('../explore-test-mocks')).analysisHooksMock());

const points = (total: number) => [
  { bucket: '2026-11-13', value: total },
  { bucket: '2026-11-14', value: 1 },
];
const result = (series: { seriesIndex: number; breakdownValue: string | null; total: number; previous?: number }[]) => ({
  result: {
    range: RANGE,
    interval: 'day',
    series: series.map(({ previous, ...s }) => ({
      ...s,
      label: 'x',
      points: points(s.total),
      previous: previous === undefined ? null : { total: previous, points: points(previous) },
    })),
  },
  dataAsOf: DATA_AS_OF,
  cached: false,
});

vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({
  useWeldPanelProjects: () => ({ data: [makeProject({ id: 'wpp_1' })], isLoading: false, isError: false, refetch: vi.fn() }),
  useWeldPanelTrends: (spec: PanelTrendsSpec, options?: { enabled?: boolean }) => {
    state.specs.push({ spec, options });
    const base = { error: null, isLoading: false, isFetching: false, refetch: vi.fn() };
    if (spec.breakdown) {
      if (options?.enabled === false) return { ...base, data: undefined };
      return {
        ...base,
        data: result(
          spec.breakdown.source === 'column' && spec.breakdown.field === 'path'
            ? [
                { seriesIndex: 0, breakdownValue: '/pricing', total: 9 },
                { seriesIndex: 0, breakdownValue: '/checkout', total: 20 },
                // Everything past the top ten, as the backend sends it.
                { seriesIndex: 0, breakdownValue: 'Other', total: 2 },
              ]
            : [
                { seriesIndex: 0, breakdownValue: '#buy', total: 12 },
                { seriesIndex: 0, breakdownValue: 'Other', total: 3 },
              ],
        ),
      };
    }
    if (state.overview.error) return { ...base, data: undefined, error: state.overview.error };
    if (state.overview.isLoading) return { ...base, data: undefined, isLoading: true };
    const totals = state.overview.empty ? [0, 0, 0, 0, 0] : [30, 12, 5, 2, 7];
    return { ...base, data: result(totals.map((total, seriesIndex) => ({ seriesIndex, breakdownValue: null, total, previous: state.overview.previous?.[seriesIndex] }))) };
  },
}));

// Radix menus read pointer capture, which jsdom lacks.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const tf = en.weldpanel.observe.frustration;
const tr = en.weldpanel.analytics.range;
/** A signal's figure under the chart: its label, value and change. */
const figure = (label: string) => screen.getByText(label, { selector: 'div' }).parentElement!;
const lastWith = (predicate: (spec: PanelTrendsSpec) => boolean) => [...state.specs].reverse().find((s) => predicate(s.spec))!;

/** Picks a signal in the chart's title, as the Overview picks its metric. */
async function pick(from: string, to: string) {
  await userEvent.click(screen.getByRole('button', { name: from }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: to }));
}

describe('Frustration', () => {
  beforeEach(() => {
    state.perms = new Set(['panel_recordings:read']);
    state.specs = [];
    state.overview = { error: null, isLoading: false, empty: false, previous: null };
    state.push.mockReset();
    window.localStorage.clear();
    resetCurrentProjectChoice();
  });

  it('asks for the five frustration events as trends', () => {
    render(<FrustrationPage />);
    const spec = lastWith((s) => !s.breakdown).spec;
    expect(spec.series.map((s) => s.event)).toEqual(['$rageclick', '$deadclick', '$quickback', '$excessivescroll', '$exception']);
    expect(spec.series.every((s) => s.math === 'total')).toBe(true);
  });

  it('shows a count per signal and the picked signal as the headline chart', () => {
    render(<FrustrationPage />);
    expect(figure(tf.types.rage).textContent).toContain('30');
    expect(figure(tf.types.errors).textContent).toContain('7');
    // The headline: the picked signal, what it counts, its line.
    expect(screen.getByRole('button', { name: tf.types.rage })).toBeTruthy();
    expect(screen.getByText(tf.typeHelp.rage)).toBeTruthy();
    expect(screen.getByTestId('chart').textContent).toBe('2 points');
  });

  it('compares the signals with the period before', () => {
    render(<FrustrationPage />);
    expect(lastWith((s) => !s.breakdown).spec.compare).toBe(true);
    expect(figure(tf.types.rage).textContent).toContain(tf.noneBefore);
  });

  it('shows a rise in a signal as bad news', () => {
    state.overview.previous = [20, 12, 10, 2, 7];
    render(<FrustrationPage />);
    const rise = within(figure(tf.types.rage)).getByText('+50%');
    expect(rise.className).toContain('text-destructive');
    const fall = within(figure(tf.types.quickback)).getByText('-50%');
    expect(fall.className).toContain('text-emerald-600');
    // The previous period's total sits next to the picked signal's.
    expect(screen.getByText(en.weldpanel.analytics.common.previous)).toBeTruthy();
  });

  it('turns the comparison off', async () => {
    render(<FrustrationPage />);
    await userEvent.click(screen.getByRole('button', { name: `${tr.compareLabel}: ${tr.comparedToPrevious}` }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: tr.compareOff }));
    expect(lastWith((s) => !s.breakdown).spec.compare).toBe(false);
    expect(figure(tf.types.rage).textContent).not.toContain(tf.noneBefore);
  });

  it('narrows every number with the filters', async () => {
    render(<FrustrationPage />);
    await userEvent.click(screen.getByRole('button', { name: 'add device filter' }));
    const filtered = [{ source: 'column', field: 'device_type', operator: 'eq', value: 'mobile' }];
    expect(lastWith((s) => !s.breakdown).spec.filters).toEqual(filtered);
    expect(lastWith((s) => s.breakdown?.source === 'column' && s.breakdown.field === 'path').spec.filters).toEqual(filtered);
  });

  it('lists the pages with the most rage clicks, biggest first, each opening its recordings', async () => {
    render(<FrustrationPage />);
    const pages = within(screen.getByRole('list', { name: tf.topPages }));
    // "Other" stands for many pages, so it lists but opens nothing.
    expect(pages.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Watch recordings of /checkout',
      'Watch recordings of /pricing',
    ]);
    expect(pages.getByText(en.weldpanel.analytics.common.other)).toBeTruthy();
    await userEvent.click(pages.getByRole('button', { name: /\/checkout/ }));
    const href = state.push.mock.calls.at(-1)![0] as string;
    expect(href).toContain('/weldpanel/recordings?');
    expect(href).toContain('frustration=%5B%22rage%22%5D');
    expect(decodeURIComponent(href)).toContain('pages=["/checkout"]');
    expect(href).toContain('project=wpp_1');
  });

  it('lists the elements for click signals, each opening the recordings where the signal happened on it', async () => {
    render(<FrustrationPage />);
    const elements = within(screen.getByRole('list', { name: tf.topElements }));
    expect(elements.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Watch recordings with signals on #buy']);
    expect(elements.getByText(en.weldpanel.analytics.common.other)).toBeTruthy();
    await userEvent.click(elements.getByRole('button', { name: /#buy/ }));
    const href = decodeURIComponent(state.push.mock.calls.at(-1)![0] as string);
    expect(href).toContain('/weldpanel/recordings?');
    expect(href).toContain('frustration=["rage"]');
    expect(href).toContain('element=#buy');
    expect(href).toContain('project=wpp_1');
  });

  it('switches to another signal, asks again for its pages, and drops the elements it does not have', async () => {
    render(<FrustrationPage />);
    await pick(tf.types.rage, tf.types.quickback);
    expect(lastWith((s) => s.breakdown !== undefined).spec.series[0]!.event).toBe('$quickback');
    expect(lastWith((s) => s.breakdown?.source === 'column' && s.breakdown.field === 'el_selector').options).toMatchObject({ enabled: false });
    expect(screen.getByText(tf.elementsHint)).toBeTruthy();
    expect(screen.getByText(tf.typeHelp.quickback)).toBeTruthy();
  });

  it('links the chosen signal to its recordings with the period', async () => {
    render(<FrustrationPage />);
    await pick(tf.types.rage, tf.types.errors);
    const href = decodeURIComponent(screen.getByRole('link', { name: tf.watch }).getAttribute('href')!);
    expect(href).toContain('errors=true');
    expect(href).toContain('sort=errors_desc');
    expect(href).toContain('range=30d');
  });

  it('does not offer recordings to people who may not watch them', () => {
    state.perms = new Set();
    render(<FrustrationPage />);
    expect(screen.queryByRole('link', { name: tf.watch })).toBeNull();
    expect(screen.getByText(tf.noRecordingsPermission)).toBeTruthy();
    // The pages and elements still list, but no longer open recordings.
    expect(within(screen.getByRole('list', { name: tf.topPages })).queryAllByRole('button')).toHaveLength(0);
    expect(within(screen.getByRole('list', { name: tf.topElements })).queryAllByRole('button')).toHaveLength(0);
  });

  it('draws zeros when nothing frustrates anyone', () => {
    state.overview.empty = true;
    render(<FrustrationPage />);
    expect(figure(tf.types.rage).textContent).toContain('0');
    expect(screen.getByTestId('chart').textContent).toBe('2 points');
  });

  it('shows a skeleton while loading', () => {
    state.overview.isLoading = true;
    render(<FrustrationPage />);
    expect(screen.queryByTestId('chart')).toBeNull();
  });
});
