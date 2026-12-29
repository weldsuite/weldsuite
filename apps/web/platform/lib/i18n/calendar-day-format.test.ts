import { afterEach, describe, expect, it } from 'vitest';
import { setWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { formatCalendarDay } from './calendar-day-format';

afterEach(() => setWorkspaceFormat({}));

describe('formatCalendarDay', () => {
  it('names the month, so day and month cannot be mixed up', () => {
    expect(formatCalendarDay('2027-03-04')).toBe('Mar 4, 2027');
  });

  it('uses the date format from Settings', () => {
    setWorkspaceFormat({ dateFormat: 'DD-MM-YYYY' });
    expect(formatCalendarDay('2027-03-04')).toBe('04-03-2027');
    expect(formatCalendarDay('2027-03-04T00:00:00.000Z')).toBe('04-03-2027');
  });

  it.each([null, undefined, '', 'soon'])('is empty for %s', (value) => {
    expect(formatCalendarDay(value)).toBe('');
  });
});
