import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { MiniCalendar } from './calendar-sidebar-mini-calendar';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 24, 12));
});
afterEach(() => {
  vi.useRealTimers();
});

function open(props: Parameters<typeof MiniCalendar>[0] = {}) {
  render(
    <I18nProvider initialLanguage="en">
      <MiniCalendar {...props} />
    </I18nProvider>,
  );
}

const selected = () => screen.getAllByRole('button', { pressed: true });
const day = (name: string) => screen.getAllByRole('button', { name })[0]!;
const band = (button: HTMLElement) => button.parentElement!;
const mainCalendar = (event: string, date: Date) =>
  act(() => void window.dispatchEvent(new CustomEvent(`weldcalendar:${event}`, { detail: { date: date.toISOString() } })));

describe('MiniCalendar', () => {
  it('opens on today, in a band over its week', () => {
    open();
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(selected()).toEqual([day('24')]);
    expect(day('24')).toHaveAttribute('aria-current', 'date');
    expect(band(day('24')).className).toContain('bg-black');
    expect([...band(day('24')).children].map((cell) => cell.textContent)).toEqual(['21', '22', '23', '24', '25', '26', '27']);
    expect(band(day('16')).className).not.toContain('bg-black');
  });

  it('opens on the date it is given', () => {
    open({ selectedDate: new Date(2026, 11, 9) });
    expect(selected()).toEqual([day('9')]);
  });

  it('selects the day that is clicked, and keeps marking today', () => {
    const onDateSelect = vi.fn();
    open({ onDateSelect });
    fireEvent.click(day('16'));
    expect(selected()).toEqual([day('16')]);
    expect(onDateSelect).toHaveBeenCalledWith(new Date(2026, 11, 16));
    expect(band(day('16')).className).toContain('bg-black');
    expect(band(day('24')).className).not.toContain('bg-black');
    expect(day('24')).toHaveAttribute('aria-current', 'date');
  });

  it.each(['navigate-to-date', 'view-date-changed'])('follows the main calendar on %s', (event) => {
    open();
    mainCalendar(event, new Date(2027, 0, 13, 12));
    expect(screen.getByText('January 2027')).toBeInTheDocument();
    expect(selected()).toEqual([day('13')]);
  });

  it('browses to another month and year without selecting anything there', () => {
    open();
    const [previous, next] = screen.getAllByRole('button');
    fireEvent.click(next!);
    expect(screen.getByText('January 2027')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    fireEvent.click(next!);
    expect(screen.getByText('February 2027')).toBeInTheDocument();
    for (let i = 0; i < 3; i++) fireEvent.click(previous!);
    expect(screen.getByText('November 2026')).toBeInTheDocument();
  });
});
