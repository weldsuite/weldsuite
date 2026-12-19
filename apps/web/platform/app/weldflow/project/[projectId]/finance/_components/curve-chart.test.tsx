import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { FinanceSnapshot, ProjectFinance } from '@weldsuite/app-api-client/domains/project-finance';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ language: 'en', t: en, format: interpolate, plural: () => '' }) }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'p1' }) }));

/*
 * Recharts draws nothing in jsdom. The stand-ins render what the chart passes
 * them and call its callbacks (tick labels, grid rows, the y domain, the
 * tooltip) the way Recharts would, so those are checked too.
 */
interface TickProps {
  x: number;
  y: number;
  payload: { value: number };
  index: number;
}
vi.mock('recharts', () => ({
  LineChart: ({ children, data }: { children?: ReactNode; data: unknown[] }) => (
    <div data-testid="line-chart" data-points={JSON.stringify(data)}>
      {children}
    </div>
  ),
  CartesianGrid: ({ horizontalCoordinatesGenerator }: { horizontalCoordinatesGenerator: (args: { offset: { top?: number; height?: number } }) => number[] }) => (
    <div data-testid="grid" data-rows={JSON.stringify(horizontalCoordinatesGenerator({ offset: { top: 20, height: 400 } }))} data-empty={JSON.stringify(horizontalCoordinatesGenerator({ offset: {} }))} />
  ),
  YAxis: ({ domain }: { domain: [number, (max: number) => number] }) => (
    <div data-testid="y-axis" data-top={domain[1](200)} data-top-empty={domain[1](0)} />
  ),
  XAxis: ({ ticks, tick }: { ticks: number[]; tick: (props: TickProps) => ReactElement }) => (
    <svg data-testid="x-axis">{ticks.map((value, index) => <g key={value}>{tick({ x: 0, y: 0, payload: { value }, index })}</g>)}</svg>
  ),
  ReferenceLine: ({ y, label }: { y: number; label: { value: string } }) => <div data-testid="budget" data-y={y}>{label.value}</div>,
  Line: ({ dataKey, strokeDasharray }: { dataKey: string; strokeDasharray?: string }) => <div data-testid="line" data-key={dataKey} data-dash={strokeDasharray ?? ''} />,
}));

interface TooltipItem {
  value: number | null;
  name: string;
  payload: { t: number };
}
interface TooltipContentProps {
  payload: TooltipItem[];
  labelFormatter: (label: unknown, payload: TooltipItem[]) => ReactNode;
  formatter: (value: number | null, name: string) => ReactNode;
}
const tooltip = vi.hoisted(() => ({ items: [] as Array<{ value: number | null; name: string; payload: { t: number } }> }));
vi.mock('@weldsuite/ui/components/chart', () => ({
  ChartContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ChartTooltip: ({ content }: { content: (props: { active: boolean; coordinate: { x: number; y: number }; payload: TooltipItem[] }) => ReactNode }) => (
    <div data-testid="tooltip">{content({ active: true, coordinate: { x: 10, y: 10 }, payload: tooltip.items })}</div>
  ),
  ChartTooltipContent: ({ payload, labelFormatter, formatter }: TooltipContentProps) => (
    <div>
      {/* Recharts asks for the label only while something is hovered. */}
      {payload.length > 0 ? <p data-testid="tooltip-date">{labelFormatter(undefined, payload)}</p> : null}
      {payload.map((item) => (
        <div key={item.name}>{formatter(item.value, item.name)}</div>
      ))}
    </div>
  ),
}));
vi.mock('@weldsuite/ui/components/following-tooltip', () => ({
  FOLLOWING_TOOLTIP_PROPS: {},
  FollowingTooltip: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

import { CurveChart } from './curve-chart';
import { formatMoney } from '../_lib/finance';
import { intlLocaleOf } from '../../raid/_lib/locale';

const copy = en.flowFinance.overview.chart;
const locale = intlLocaleOf('en');
const money = (n: number) => formatMoney(String(n), 'EUR', locale);
const DAY = 86_400_000;

const finance = (overrides: Partial<ProjectFinance> = {}): ProjectFinance => ({
  projectId: 'p1',
  currency: 'EUR',
  canSeeAmounts: true,
  asOf: '2026-12-15T12:00:00.000Z',
  baseline: null,
  figures: { budget: null, actual: null, committed: null, plannedValue: null, earnedValue: null, forecast: null, variance: null, cpi: null, spi: null, forecastSource: null },
  percent: { spent: null, committed: null, planned: null, earned: null, forecast: null },
  manualForecast: null,
  bySource: {} as ProjectFinance['bySource'],
  excludedLines: 0,
  rows: [],
  ...overrides,
});

const snapshot = (week: string, values: Partial<FinanceSnapshot>): FinanceSnapshot => ({
  week,
  budget: null,
  plannedValue: null,
  earnedValue: null,
  actualCost: null,
  committed: null,
  forecast: null,
  percent: { spent: null, committed: null, planned: null, earned: null, forecast: null },
  createdAt: `${week}T00:00:00.000Z`,
  ...values,
});

const chartPoints = () => JSON.parse(screen.getByTestId('line-chart').dataset.points ?? '[]') as Array<Record<string, number | null>>;
const tickLabels = () => Array.from(screen.getByTestId('x-axis').querySelectorAll('text')).map((text) => text.textContent);

describe('CurveChart', () => {
  it('draws flat zero lines over the four weeks before today when there is no data yet', () => {
    tooltip.items = [];
    render(<CurveChart finance={finance()} snapshots={[]} startDate={null} endDate={null} />);
    const now = Date.parse('2026-12-15T12:00:00.000Z');
    const points = chartPoints();
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ t: now - 28 * DAY, planned: 0, earned: 0, actual: 0 });
    expect(points[1]).toMatchObject({ t: now, planned: 0, earned: 0, actual: 0 });
    // The three figures read zero, and the chart's label says the same.
    expect(screen.getAllByText(money(0))).toHaveLength(3);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(interpolate(copy.label, { planned: money(0), earned: money(0), actual: money(0) }));
    expect(screen.queryByText(copy.forecast)).toBeNull();
    expect(screen.queryByTestId('budget')).toBeNull();
    // Four lines, the plan and the forecast dashed.
    expect(screen.getAllByTestId('line').map((line) => [line.dataset.key, line.dataset.dash])).toEqual([
      ['planned', '4 4'],
      ['earned', ''],
      ['actual', ''],
      ['forecast', '4 4'],
    ]);
    // The first and last date pin the axis, without the year inside one year.
    expect(tickLabels()).toEqual(['Nov 17', 'Dec 15']);
  });

  it('shows the budget, the forecast and the year when the curve runs over New Year', () => {
    tooltip.items = [];
    render(
      <CurveChart
        finance={finance({
          figures: { budget: '10000', actual: '3000', committed: null, plannedValue: '4000', earnedValue: '3500', forecast: '9500', variance: null, cpi: null, spi: null, forecastSource: null },
        })}
        snapshots={[snapshot('2026-12-01', { plannedValue: '2000', earnedValue: '1500', actualCost: '1200' })]}
        startDate="2026-11-01"
        endDate="2027-03-31"
      />,
    );
    expect(screen.getByTestId('budget').textContent).toBe(interpolate(copy.budget, { amount: money(10000) }));
    expect(screen.getByText(copy.forecast)).toBeTruthy();
    expect(screen.getByText(money(9500))).toBeTruthy();
    expect(screen.getByText(money(4000))).toBeTruthy();
    const labels = tickLabels();
    expect(labels[0]).toContain('2026');
    expect(labels[1]).toContain('2027');
    expect(chartPoints().length).toBeGreaterThan(2);
  });

  it('shows percentages of the budget to someone who may not see amounts', () => {
    tooltip.items = [];
    render(
      <CurveChart
        finance={finance({ canSeeAmounts: false, percent: { spent: 40, committed: null, planned: 50, earned: 45, forecast: null } })}
        snapshots={[snapshot('2026-12-01', { percent: { spent: 20, committed: null, planned: 30, earned: 25, forecast: null } })]}
        startDate={null}
        endDate={null}
      />,
    );
    expect(screen.getByTestId('budget').textContent).toBe(copy.budgetPercent);
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
  });

  it('keeps the baseline on one pixel row and leaves headroom above the top line', () => {
    tooltip.items = [];
    render(<CurveChart finance={finance()} snapshots={[]} startDate={null} endDate={null} />);
    // The plot's bottom edge (20 + 400) on the middle of a pixel row.
    expect(screen.getByTestId('grid').dataset.rows).toBe('[420.5]');
    expect(screen.getByTestId('grid').dataset.empty).toBe('[0.5]');
    expect(Number(screen.getByTestId('y-axis').dataset.top)).toBeCloseTo(220);
    expect(screen.getByTestId('y-axis').dataset.topEmpty).toBe('1');
  });

  it('lists the hovered figures in the tooltip and leaves out the ones without a value', () => {
    const t = Date.parse('2026-12-15T12:00:00.000Z');
    tooltip.items = [
      { value: 1200, name: 'planned', payload: { t } },
      { value: null, name: 'forecast', payload: { t } },
    ];
    render(<CurveChart finance={finance()} snapshots={[]} startDate={null} endDate={null} />);
    const box = screen.getByTestId('tooltip');
    expect(screen.getByTestId('tooltip-date').textContent).toBe('Dec 15');
    expect(box.textContent).toContain(copy.planned);
    expect(box.textContent).toContain(money(1200));
    expect(box.textContent).not.toContain(copy.forecast);
  });
});
