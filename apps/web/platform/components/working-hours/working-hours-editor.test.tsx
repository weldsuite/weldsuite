import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

import { DEFAULT_HOURS, WorkingHoursEditor } from './working-hours-editor';

const day = { isOpen: true, openTime: '09:00', closeTime: '17:00', breaks: [{ start: '12:00', end: '12:30' }] };
const hours = Object.fromEntries(Object.keys(DEFAULT_HOURS).map((key) => [key, { isOpen: false }])) as typeof DEFAULT_HOURS;

/** Only Monday is open: its fields are opening, closing, break start and break end. */
function renderMonday() {
  const onChange = vi.fn();
  const { container } = render(<WorkingHoursEditor value={{ ...hours, monday: day }} onChange={onChange} />);
  return { onChange, fields: [...container.querySelectorAll('input[type="time"]')] };
}

describe('WorkingHoursEditor', () => {
  it.each([
    [0, 'opening time', { openTime: '08:00' }],
    [1, 'closing time', { closeTime: '08:00' }],
    [2, 'start of a break', { breaks: [{ start: '08:00', end: '12:30' }] }],
    [3, 'end of a break', { breaks: [{ start: '12:00', end: '08:00' }] }],
  ])('changes field %i, the %s, and nothing else', (index, _name, change) => {
    const { onChange, fields } = renderMonday();
    expect(fields).toHaveLength(4);
    fireEvent.change(fields[index], { target: { value: '08:00' } });
    expect(onChange).toHaveBeenCalledWith({ ...hours, monday: { ...day, ...change } });
  });
});
