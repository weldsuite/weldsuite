import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { FinanceRow, ProjectFinance } from '@weldsuite/app-api-client/domains/project-finance';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ language: 'en', t: en, format: interpolate, plural: () => '' }) }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'p1' }) }));

/* The shared list stands in as a plain table: its headers, then each item through the page's renderRow, or the empty state. */
interface StubListProps {
  items: Array<{ id: string }>;
  headerColumns: Array<{ id: string; header: string }>;
  renderRow: (item: { id: string }) => ReactNode;
  emptyState: { title: string };
}
vi.mock('@/components/entity-list', () => ({
  EntityList: ({ items, headerColumns, renderRow, emptyState }: StubListProps) => (
    <div>
      <div data-testid="headers">{headerColumns.map((column) => <span key={column.id}>{column.header}</span>)}</div>
      {items.length === 0 ? <p>{emptyState.title}</p> : <div role="list">{items.map((item) => <div role="listitem" key={item.id}>{renderRow(item)}</div>)}</div>}
    </div>
  ),
}));

import { BreakdownTable } from './breakdown-table';
import { formatMoney, formatSigned } from '../_lib/finance';
import { intlLocaleOf } from '../../raid/_lib/locale';

const b = en.flowFinance.overview.breakdown;
const locale = intlLocaleOf('en');
const money = (n: number) => formatMoney(String(n), 'EUR', locale);

const row = (overrides: Partial<FinanceRow> = {}): FinanceRow => ({
  id: 'del_1',
  code: 'D1',
  title: 'Design',
  plannedHours: 40,
  percentDone: 50,
  budget: '5000',
  labour: '1000',
  expenses: '200',
  purchases: '0',
  actual: '1200',
  committed: '300',
  forecast: '4800',
  variance: '-200',
  ...overrides,
});

const finance = (overrides: Partial<ProjectFinance> = {}): ProjectFinance => ({
  projectId: 'p1',
  currency: 'EUR',
  canSeeAmounts: true,
  asOf: '2026-12-15T12:00:00.000Z',
  baseline: null,
  figures: { budget: '8000', actual: '2700', committed: '300', plannedValue: null, earnedValue: null, forecast: '8600', variance: '600', cpi: null, spi: null, forecastSource: null },
  percent: { spent: null, committed: null, planned: null, earned: null, forecast: null },
  manualForecast: null,
  bySource: {} as ProjectFinance['bySource'],
  excludedLines: 0,
  rows: [
    row(),
    row({ id: 'del_2', code: 'D2', title: 'Build', percentDone: 12.5, budget: '3000', labour: '1500', expenses: null, purchases: '0', actual: '1500', committed: '0', forecast: '3800', variance: '800' }),
    row({ id: null, code: null, title: null, percentDone: 0, budget: null, labour: '0', expenses: '0', purchases: '0', actual: '0', committed: '0', forecast: '0', variance: '0' }),
  ],
  ...overrides,
});

const rows = () => screen.getAllByRole('listitem');

describe('BreakdownTable', () => {
  it('lists each deliverable with its amounts, then the total', () => {
    render(<BreakdownTable finance={finance()} />);
    expect(screen.getByRole('heading', { name: b.title })).toBeTruthy();
    expect(within(screen.getByTestId('headers')).getAllByText(/./).map((cell) => cell.textContent)).toEqual([
      b.deliverable,
      b.done,
      b.budget,
      b.labour,
      b.expenses,
      b.purchases,
      b.actual,
      b.committed,
      b.forecast,
      b.variance,
    ]);
    expect(rows()).toHaveLength(4);

    const design = rows()[0];
    expect(design.textContent).toContain('D1');
    expect(design.textContent).toContain('Design');
    expect(design.textContent).toContain('50%');
    expect(within(design).getByText(money(5000))).toBeTruthy();
    // A purchase of nothing reads as a dash, a saving as a signed green amount.
    expect(within(design).getAllByText('–')).toHaveLength(1);
    const saving = within(design).getByText(formatSigned('-200', 'EUR', locale));
    expect(saving.className).toContain('text-green-700');

    const build = rows()[1];
    expect(build.textContent).toContain('12.5%');
    expect(within(build).getByText(formatSigned('800', 'EUR', locale)).className).toContain('text-orange-800');

    // Work outside any deliverable, with no budget and nothing spent.
    const other = rows()[2];
    expect(other.textContent).toContain(b.other);
    expect(within(other).getByText(money(0)).className).toContain('text-muted-foreground');
  });

  it('adds up labour, expenses and purchases for the total and takes the rest from the figures', () => {
    render(<BreakdownTable finance={finance()} />);
    const total = rows()[3];
    expect(within(total).getByText(b.total)).toBeTruthy();
    expect(within(total).getByText(money(8000)).className).toContain('font-semibold');
    expect(within(total).getByText(money(2500))).toBeTruthy(); // labour 1000 + 1500 + 0
    expect(within(total).getByText(money(200))).toBeTruthy(); // expenses 200 + nothing + 0
    expect(within(total).getByText(money(2700))).toBeTruthy();
    expect(within(total).getByText(money(8600))).toBeTruthy();
    expect(within(total).getByText(formatSigned('600', 'EUR', locale))).toBeTruthy();
    // The total has no percent done.
    expect(total.textContent).not.toContain('%');
  });

  it('shows only the percent done to someone who may not see amounts', () => {
    render(<BreakdownTable finance={finance({ canSeeAmounts: false })} />);
    expect(within(screen.getByTestId('headers')).getAllByText(/./).map((cell) => cell.textContent)).toEqual([b.deliverable, b.done]);
    expect(rows()).toHaveLength(3);
    expect(screen.queryByText(b.total)).toBeNull();
    expect(screen.queryByText(money(5000))).toBeNull();
    expect(rows()[0].textContent).toContain('50%');
  });

  it('shows the empty state when the project has no deliverables', () => {
    render(<BreakdownTable finance={finance({ rows: [] })} />);
    expect(screen.getByText(b.empty)).toBeTruthy();
    expect(screen.queryByText(b.total)).toBeNull();
  });
});
