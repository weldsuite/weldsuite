import { describe, expect, it } from 'vitest';
import { placeholderWarning, placeholdersNeedingLookup, unfilledPlaceholders } from './compose-placeholders';

describe('unfilledPlaceholders', () => {
  it('finds the placeholders of the subject and the body, each once', () => {
    expect(unfilledPlaceholders('Hi {{first_name}}', 'Bold line two{{first_name}} at {{ company }}')).toEqual([
      '{{first_name}}',
      '{{company}}',
    ]);
  });

  it('finds none in a mail without them', () => {
    expect(unfilledPlaceholders('Hello', 'Plain {text} and {{}}', null, undefined)).toEqual([]);
  });
});

describe('placeholderWarning', () => {
  const values = { first_name: 'Jane', last_name: null, full_name: 'Jane Doe', email: 'jane@acme.test', company: null };

  it('warns about nothing when one recipient has every value', () => {
    expect(placeholderWarning(['{{first_name}}', '{{email}}'], 1, values)).toEqual({ asWritten: [], blank: [] });
  });

  it('warns about a variable the recipient has no value for', () => {
    expect(placeholderWarning(['{{first_name}}', '{{company}}'], 1, values)).toEqual({
      asWritten: [],
      blank: ['{{company}}'],
    });
  });

  it('says several recipients get them as written', () => {
    expect(placeholderWarning(['{{first_name}}'], 2, null)).toEqual({ asWritten: ['{{first_name}}'], blank: [] });
  });

  it('says a variable the send does not know goes out as written', () => {
    expect(placeholderWarning(['{{coupon}}'], 1, values)).toEqual({ asWritten: ['{{coupon}}'], blank: [] });
  });

  it('treats a failed lookup as possibly blank, but never {{email}}', () => {
    expect(placeholderWarning(['{{first_name}}', '{{email}}'], 1, null)).toEqual({
      asWritten: [],
      blank: ['{{first_name}}'],
    });
  });

  it('needs the lookup for anything but {{email}} and unknown names', () => {
    expect(placeholdersNeedingLookup(['{{email}}', '{{coupon}}'])).toBe(false);
    expect(placeholdersNeedingLookup(['{{company}}'])).toBe(true);
  });
});
