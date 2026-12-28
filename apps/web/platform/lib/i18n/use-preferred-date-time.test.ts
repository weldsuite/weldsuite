import { describe, expect, it } from 'vitest';
import { createPreferredDateTime } from './use-preferred-date-time';

// Local time, so the test reads the same in every time zone.
const evening = new Date(2027, 0, 4, 17, 28, 5);

describe('createPreferredDateTime', () => {
  it('writes the date and clock chosen in Settings', () => {
    const format = createPreferredDateTime({ dateFormat: 'DD/MM/YYYY', timeFormat: '24h' }, 'en-US');
    expect(format.date(evening)).toBe('04/01/2027');
    expect(format.dateTime(evening)).toBe('04/01/2027 17:28');
  });

  it('uses the 24-hour clock in a language that writes AM and PM', () => {
    const text = createPreferredDateTime({ timeFormat: '24h' }, 'en-US').dateTime(evening);
    expect(text).toContain('17:28');
    expect(text).not.toContain('PM');
  });

  it('leaves the date and clock to the locale when nothing was chosen', () => {
    const defaults = { dateFormat: 'MM/DD/YYYY', timeFormat: '12h' };
    expect(createPreferredDateTime(defaults, 'en-US').dateTime(evening)).toMatch(/Jan 4, 2027.*5:28/);
    expect(createPreferredDateTime(defaults, 'nl-NL').dateTime(evening)).toContain('17:28');
  });

  it('adds the seconds when asked, and is empty for a missing or invalid moment', () => {
    const format = createPreferredDateTime({ dateFormat: 'DD-MM-YYYY', timeFormat: '24h' }, 'en-US', 'medium');
    expect(format.dateTime(evening)).toBe('04-01-2027 17:28:05');
    expect(format.dateTime(null)).toBe('');
    expect(format.date('nonsense')).toBe('');
  });
});
