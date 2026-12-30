/** An answer about the business: which chart its points get, and the figures and table under it. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { AssistantChart } from '@weldsuite/app-api-client/schemas/app-assistant';

// The plot needs a measured container; what it is given is what matters here.
vi.mock('@weldsuite/ui/components/comparison-chart', () => ({
  ComparisonChart: ({ points, label, formatPeriod, formatTick, formatValue, formatAxisValue }: {
    points: Array<{ month: string; value: number }>; label: string;
    formatPeriod: (label: string) => string; formatTick: (label: string) => string; formatValue: (value: number) => string; formatAxisValue: (value: number) => string;
  }) => (
    <ul aria-label={label}>
      {points.map((point) => (
        <li key={point.month}>{`${formatPeriod(point.month)}|${formatTick(point.month)}|${formatValue(point.value)}|${formatAxisValue(point.value)}`}</li>
      ))}
    </ul>
  ),
}));

import { AnswerView, wholeAmount } from './answer-view';

const euro = (value: number) => `€${value.toFixed(2)}`;
const view = (chart: Partial<AssistantChart>) =>
  render(
    <AnswerView
      headline="You sold more"
      chart={{
        data: { kind: 'bar', unit: 'money', currency: 'EUR', points: [], ...chart },
        title: 'Over time', valueLabel: 'Amount', periodLabel: 'When', formatValue: euro, formatLabel: (label) => `on ${label}`,
      }}
    />,
  );
const days = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `2026-12-${String(index + 1).padStart(2, '0')}`, value: index + 1 }));

describe('wholeAmount', () => {
  it('drops empty cents in any number format, and nothing else', () => {
    expect(['€1,500.00', '1.500,00 €', '€12.50', '1,000', '€3'].map(wholeAmount)).toEqual(['€1,500', '1.500 €', '€12.50', '1,000', '€3']);
  });
});

describe('AnswerView', () => {
  it('ranks things by name', () => {
    view({ points: [{ label: 'Mug', value: 80, marked: true }, { label: 'Tray', value: 20 }] });
    const card = within(screen.getByRole('region', { name: 'Over time' }));
    expect(card.getAllByText('on Mug').length).toBeGreaterThan(0);
    expect(card.getAllByText('€80.00').length).toBeGreaterThan(0);
  });

  it('draws days as columns, also for a reader that sees no chart', () => {
    view({ points: days(8) });
    const table = within(screen.getByRole('table'));
    expect(table.getAllByRole('row')).toHaveLength(9);
    expect(table.getByRole('row', { name: 'on 2026-12-08 €8.00' })).toBeInTheDocument();
  });

  it('draws a line where the answer asks for one, with whole amounts on the axis', () => {
    view({ kind: 'line', points: days(2) });
    expect(screen.getByRole('list', { name: 'Amount' })).toHaveTextContent('on 2026-12-01|on 2026-12-01|€1.00|€1');
  });

  it('leaves out a chart, figures and a table without anything in them', () => {
    render(<AnswerView headline="Nothing yet" chart={null} figures={[]} table={{ caption: 'x', columns: ['Name'], rows: [] }} />);
    expect(screen.getByRole('heading', { name: 'Nothing yet' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('draws no empty chart', () => {
    view({ points: [] });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('shows the figures, the rows and what can be done with them', () => {
    render(
      <AnswerView
        headline="Two products"
        subline="Compared with May"
        figures={[{ key: 'sold', label: 'Sold', value: '12', hint: 'in 30 days' }, { key: 'left', label: 'Left', value: '3' }]}
        table={{
          caption: 'Products', columns: ['Name', 'Sold', 'Left'],
          rows: [{ id: '1', name: 'Mug', detail: 'Blue', cells: ['8', '1'], marked: true }, { id: '2', name: 'Tray', cells: ['4', '2', 'more'] }],
        }}
        actions={<button type="button">Order</button>}
      />,
    );
    expect(screen.getByText('Compared with May')).toBeInTheDocument();
    expect(screen.getByText('in 30 days')).toBeInTheDocument();
    const table = within(screen.getByRole('table', { name: 'Products' }));
    expect(table.getByRole('rowheader', { name: 'Mug Blue' })).toBeInTheDocument();
    expect(table.getByRole('row', { name: 'Tray 4 2 more' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Order' })).toBeInTheDocument();
  });
});
