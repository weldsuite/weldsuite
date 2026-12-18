import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { KpiDelta } from './kpi-card';
import { KpiRow } from './kpi-row';
import { AsOfStamp, formatAsOf } from './as-of-stamp';

afterEach(cleanup);

describe('KpiDelta', () => {
  it('says the change in a sentence for screen readers', () => {
    render(<KpiDelta direction="up" percent={12.5} good />);
    expect(screen.getByText('up 12.5% compared with the previous period')).toBeTruthy();
  });

  it('colours by good, not by direction', () => {
    const { container, rerender } = render(<KpiDelta direction="down" percent={-8} good={false} />);
    expect(container.querySelector('.text-destructive')).not.toBeNull();
    rerender(<KpiDelta direction="down" percent={-8} good />);
    expect(container.querySelector('.text-emerald-600')).not.toBeNull();
    rerender(<KpiDelta direction="up" percent={3} good={null} />);
    expect(container.querySelector('.text-muted-foreground')).not.toBeNull();
  });

  it('handles a missing percent and a flat change', () => {
    const { rerender } = render(<KpiDelta direction="up" percent={null} good />);
    expect(screen.getByText('up compared with the previous period')).toBeTruthy();
    rerender(<KpiDelta direction="flat" percent={0} good={null} />);
    expect(screen.getByText('unchanged compared with the previous period')).toBeTruthy();
  });
});

describe('KpiRow', () => {
  it('renders a tile per item with its change and hint', () => {
    render(
      <KpiRow
        changeSuffix="vs previous period"
        items={[
          { key: 'a', label: 'New leads', value: '1,284', change: { direction: 'up', percent: 12.5, good: true }, hint: '3 today' },
          { key: 'b', label: 'Win rate', value: '24%' },
        ]}
      />,
    );
    expect(screen.getByText('New leads')).toBeTruthy();
    expect(screen.getByText('1,284')).toBeTruthy();
    expect(screen.getByText('vs previous period')).toBeTruthy();
    expect(screen.getByText('3 today')).toBeTruthy();
    expect(screen.getByText('24%')).toBeTruthy();
  });
});

describe('AsOfStamp', () => {
  const now = new Date('2026-12-18T15:00:00Z');

  it('shows the time only for today and the date with it for another day', () => {
    expect(formatAsOf('en-US', new Date('2026-12-18T14:32:00Z'), now, 'UTC')).toBe('2:32 PM');
    expect(formatAsOf('en-US', new Date('2026-12-15T14:32:00Z'), now, 'UTC')).toMatch(/Dec 15, 2026/);
  });

  it('wraps the time in a <time> element', () => {
    const { container } = render(<AsOfStamp asOf="2026-12-18T14:32:00Z" now={now} timeZone="UTC" />);
    const time = container.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-18T14:32:00.000Z');
    expect(container.textContent).toContain('As of 2:32 PM');
  });

  it('refreshes on click and announces while it refreshes', () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<AsOfStamp asOf="2026-12-18T14:32:00Z" onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    rerender(<AsOfStamp asOf="2026-12-18T14:32:00Z" onRefresh={onRefresh} refreshing />);
    expect(screen.getByRole('status').textContent).toBe('Refreshing...');
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
