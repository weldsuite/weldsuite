import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  AnalyticsRangePicker,
  formatAnalyticsCustomRange,
  parseAnalyticsCustomRange,
} from './analytics-range-picker';

afterEach(cleanup);

const PRESETS = [
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
];

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.scrollIntoView ??= () => undefined;
});

describe('custom range value', () => {
  it('round-trips from..to and rejects presets', () => {
    expect(formatAnalyticsCustomRange('2026-11-03', '2026-12-18')).toBe('2026-11-03..2026-12-18');
    expect(parseAnalyticsCustomRange('2026-11-03..2026-12-18')).toEqual({ from: '2026-11-03', to: '2026-12-18' });
    expect(parseAnalyticsCustomRange('last_30_days')).toBeNull();
  });
});

describe('AnalyticsRangePicker', () => {
  it("names the button after the current preset", () => {
    render(<AnalyticsRangePicker value="last_30_days" presets={PRESETS} onValueChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Date range: Last 30 days' })).toBeTruthy();
  });

  it('picks a preset and reports it', () => {
    const onValueChange = vi.fn();
    render(<AnalyticsRangePicker value="last_30_days" presets={PRESETS} onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Date range/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    expect(onValueChange).toHaveBeenCalledWith('last_7_days');
  });

  it('applies a custom range from the calendar', () => {
    const onValueChange = vi.fn();
    render(<AnalyticsRangePicker value="2026-11-01..2026-11-30" presets={PRESETS} onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Date range/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom range' }));
    // November 2026 opens with the current range selected; pick a new one.
    fireEvent.click(screen.getByText('10'));
    fireEvent.click(screen.getByText('12'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[0]).toMatch(/^2026-11-\d{2}\.\.2026-11-\d{2}$/);
  });

  it('toggles the comparison with a labelled switch', () => {
    const onCompareChange = vi.fn();
    render(
      <AnalyticsRangePicker
        value="last_30_days"
        presets={PRESETS}
        onValueChange={vi.fn()}
        compare
        onCompareChange={onCompareChange}
      />,
    );
    const toggle = screen.getByRole('switch', { name: 'Compare with previous period' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(onCompareChange).toHaveBeenCalledWith(false);
  });

  it('shows no switch without onCompareChange', () => {
    render(<AnalyticsRangePicker value="last_30_days" presets={PRESETS} onValueChange={vi.fn()} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
