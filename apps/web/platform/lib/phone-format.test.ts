import { describe, expect, it } from 'vitest';
import { formatPhoneNumber } from './phone-format';

describe('formatPhoneNumber', () => {
  it.each([
    ['+4528714093', '+45 28 71 40 93'],
    ['+34963517720', '+34 963 517 720'],
    ['+4922147092210', '+49 221 4709 2210'],
    ['+493012345678', '+49 30 1234 5678'],
    ['+351213456789', '+351 213 456 789'],
    ['+74951234567', '+7 495 123 4567'],
    ['+31612345678', '+31 6 1234 5678'],
    ['+31302074410', '+31 30 207 4410'],
    ['+33142685300', '+33 1 42 68 53 00'],
    ['+32470123456', '+32 470 12 34 56'],
    ['+442079460123', '+44 20 7946 0123'],
    ['+447911123456', '+44 7911 123 456'],
    ['+12025550123', '+1 (202) 555-0123'],
  ])('writes %s as %s', (number, expected) => {
    expect(formatPhoneNumber(number)).toBe(expected);
  });

  it('never drops a digit', () => {
    for (const number of ['+861234567890123', '+3721234567', '+4312345678901']) {
      expect(formatPhoneNumber(number).replaceAll(' ', '')).toBe(number);
    }
  });

  it('leaves short and local numbers alone', () => {
    expect(formatPhoneNumber('0612345678')).toBe('0612345678');
    expect(formatPhoneNumber('+31112')).toBe('+31112');
    expect(formatPhoneNumber(undefined)).toBe('');
  });
});
