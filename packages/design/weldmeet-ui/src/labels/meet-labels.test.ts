import { describe, expect, it } from 'vitest';
import { DEFAULT_MEET_LABELS, formatMeetNumber, pluralLabel, withLabelOverrides } from './meet-labels';

describe('pluralLabel', () => {
  const others = DEFAULT_MEET_LABELS.roomView.others;

  it('picks the form for the count', () => {
    expect(pluralLabel('en-US', 1, others)).toBe('1 other');
    expect(pluralLabel('en-US', 3, others)).toBe('3 others');
  });

  it('formats the count for the locale', () => {
    expect(pluralLabel('nl-NL', 1200, { one: '{count} ander', other: '{count} anderen' })).toBe('1.200 anderen');
  });

  it('falls back to `other` when a form is missing', () => {
    expect(pluralLabel('en-US', 1, DEFAULT_MEET_LABELS.rightPanel.inThisCall)).toBe('1 in this call');
  });
});

describe('withLabelOverrides', () => {
  const base = DEFAULT_MEET_LABELS.leave;

  it('keeps the base for undefined overrides', () => {
    expect(withLabelOverrides(base, { leave: undefined, endForAll: 'Stop' })).toEqual({ ...base, endForAll: 'Stop' });
  });

  it('returns the base itself without overrides', () => {
    expect(withLabelOverrides(base)).toBe(base);
  });
});

describe('formatMeetNumber', () => {
  it('formats percentages for the locale', () => {
    expect(formatMeetNumber('en-US', 0.5, { style: 'percent' })).toBe('50%');
  });

  it('falls back to the plain number for an invalid locale', () => {
    expect(formatMeetNumber('not a locale!', 7)).toBe('7');
  });
});
