import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toCalendarDay } from '@/lib/calendar-day';
import { DateEditor } from './date-editor';

afterEach(() => {
  vi.useRealTimers();
});

describe('DateEditor', () => {
  it('marks the current day and hands over the picked one', async () => {
    // The calendar opens on the current month.
    vi.useFakeTimers({ now: new Date(2026, 2, 1), toFake: ['Date'] });
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<DateEditor value={new Date(2026, 2, 10)} onChange={onChange} onCommit={onCommit} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('gridcell', { selected: true })).toHaveTextContent('10');

    await userEvent.click(screen.getByRole('button', { name: /march 12/i }));
    expect(toCalendarDay(onChange.mock.calls[0]![0] as Date)).toBe('2026-03-12');
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it('is empty without a date', () => {
    render(<DateEditor value={null} onChange={vi.fn()} onCommit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button')).toHaveTextContent('');
  });
});
