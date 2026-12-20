import { describe, expect, it, vi } from 'vitest';
import {
  checkPlaceholders,
  placeholderWarning,
  placeholderWarningText,
  placeholdersNeedingLookup,
  recipientsForSend,
  unfilledPlaceholders,
} from './compose-placeholders';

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
  const answer = {
    crmAccess: true,
    filled: { first_name: true, last_name: false, full_name: true, email: true, company: false },
  };
  const none = { asWritten: [], noAccess: [], blank: [] };

  it('warns about nothing when one recipient has every value', () => {
    expect(placeholderWarning(['{{first_name}}', '{{email}}'], 1, answer)).toEqual(none);
  });

  it('warns about a variable the recipient has no value for', () => {
    expect(placeholderWarning(['{{first_name}}', '{{company}}'], 1, answer)).toEqual({
      ...none,
      blank: ['{{company}}'],
    });
  });

  it('says several recipients get them as written', () => {
    expect(placeholderWarning(['{{first_name}}'], 2, null)).toEqual({ ...none, asWritten: ['{{first_name}}'] });
  });

  it('says a variable the send does not know goes out as written', () => {
    expect(placeholderWarning(['{{coupon}}'], 1, answer)).toEqual({ ...none, asWritten: ['{{coupon}}'] });
  });

  it('says CRM variables go out as written for a sender without CRM access, but {{email}} is filled', () => {
    expect(
      placeholderWarning(['{{first_name}}', '{{email}}'], 1, { crmAccess: false, filled: {} }),
    ).toEqual({ ...none, noAccess: ['{{first_name}}'] });
  });

  it('treats a failed lookup as possibly blank, but never {{email}}', () => {
    expect(placeholderWarning(['{{first_name}}', '{{email}}'], 1, null)).toEqual({
      ...none,
      blank: ['{{first_name}}'],
    });
  });

  it('needs the lookup for anything but {{email}} and unknown names', () => {
    expect(placeholdersNeedingLookup(['{{email}}', '{{coupon}}'])).toBe(false);
    expect(placeholdersNeedingLookup(['{{company}}'])).toBe(true);
  });
});

describe('checkPlaceholders', () => {
  it('asks the server only for one recipient, and lets a fully filled mail go', async () => {
    const lookup = vi.fn().mockResolvedValue({ crmAccess: true, filled: { first_name: true } });
    expect(await checkPlaceholders(['{{first_name}}'], ['jane@acme.test'], lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledWith(['jane@acme.test']);

    lookup.mockClear();
    const warning = await checkPlaceholders(['{{first_name}}'], ['a@x.test', 'b@x.test'], lookup);
    expect(warning?.asWritten).toEqual(['{{first_name}}']);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('counts the variables as possibly blank when the lookup fails', async () => {
    const lookup = vi.fn().mockRejectedValue(new Error('offline'));
    const warning = await checkPlaceholders(['{{company}}'], ['jane@acme.test'], lookup);
    expect(warning?.blank).toEqual(['{{company}}']);
  });
});

describe('recipientsForSend and placeholderWarningText', () => {
  it('adds a typed, not yet committed address', () => {
    expect(recipientsForSend(['a@x.test'], ' b@x.test ')).toEqual(['a@x.test', 'b@x.test']);
    expect(recipientsForSend(['a@x.test'], '  ')).toEqual(['a@x.test']);
  });

  it('writes one sentence per kind of warning', () => {
    const text = placeholderWarningText(
      { asWritten: ['{{coupon}}'], noAccess: [], blank: ['{{company}}', '{{last_name}}'] },
      { asWritten: 'As written: {placeholders}.', noAccess: 'No access: {placeholders}.', blank: 'Blank: {placeholders}.' },
    );
    expect(text).toBe('As written: {{coupon}}. Blank: {{company}}, {{last_name}}.');
  });
});
