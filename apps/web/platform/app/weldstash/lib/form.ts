/**
 * Form plumbing for the WeldStash product dialog (it came from the WeldCommerce
 * dialogs, removed for the rebuild).
 *
 * - `register` options that turn an empty input into "not given": an empty
 *   text input is `""` and an empty `valueAsNumber` input is `NaN`, both of
 *   which an optional Zod field rejects. `handleSubmit` then never calls
 *   `onSubmit`, and the dialog looks like it refuses to save.
 * - A Zod error map with translated messages. The dialogs validate with the
 *   API's shared schemas, whose messages are English; `zodResolver(schema,
 *   formSchemaOptions())` swaps in the UI language without touching them.
 *   A message written into a schema check wins over the map, so the dialogs
 *   translate those fields themselves (the company website, for one).
 */

import { z } from 'zod';
import { getTranslations } from '@/lib/i18n';

/** `register` options for an optional text input: blank is "not given". */
export const optionalText = {
  setValueAs: (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
};

/** `register` options for an optional number input: blank is "not given", not NaN. */
export const optionalNumber = {
  setValueAs: (v: unknown) => (v === '' || v == null ? undefined : Number(v)),
};

/** `register` options for a currency code input: trimmed, upper case, blank is "not given". */
export const currencyInput = {
  setValueAs: (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() || undefined : v),
};

/** An ISO 4217 code as the forms take it (the inputs upper-case what is typed). */
export const CURRENCY_CODE = /^[A-Z]{3}$/;

/** The customer portal shows its logo as an image: an http(s) address, or nothing. */
export function isPortalLogoUrl(value: string): boolean {
  if (value === '') return true;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

/** The customer portal themes itself with these as CSS colors: `#rgb` or `#rrggbb`, or nothing. */
export function isPortalColor(value: string): boolean {
  return value === '' || /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

function isEmptyInput(data: unknown): boolean {
  return data === undefined || data === null || data === '' || (typeof data === 'number' && Number.isNaN(data));
}

function fill(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

function validationMessages() {
  return getTranslations('weldstash').validation;
}

type Messages = ReturnType<typeof validationMessages>;

/** The fields of a size issue the messages use (`too_small` and `too_big`). */
type SizeIssue = { origin: string; exact?: boolean };

function tooSmallMessage(issue: SizeIssue & { minimum: number | bigint }, v: Messages): string {
  const min = Number(issue.minimum);
  if (issue.origin === 'string') {
    if (issue.exact) return fill(v.exactLength, { length: min });
    return min <= 1 ? v.required : fill(v.tooShort, { min });
  }
  if (issue.origin === 'number' || issue.origin === 'int') return fill(v.tooSmallNumber, { min });
  return v.invalid;
}

function tooBigMessage(issue: SizeIssue & { maximum: number | bigint }, v: Messages): string {
  const max = Number(issue.maximum);
  if (issue.origin === 'string') {
    return issue.exact ? fill(v.exactLength, { length: max }) : fill(v.tooLong, { max });
  }
  if (issue.origin === 'number' || issue.origin === 'int') return fill(v.tooBigNumber, { max });
  return v.invalid;
}

function invalidFormatMessage(format: string, v: Messages): string {
  if (format === 'email') return v.invalidEmail;
  if (format === 'url') return v.invalidUrl;
  return v.invalid;
}

/**
 * Translated messages for the issues the forms meet; any other issue keeps
 * Zod's own message (the map returns nothing).
 */
export function createFormErrorMap(): z.ZodErrorMap {
  const v = validationMessages();
  return (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        if (isEmptyInput(issue.input)) return v.required;
        // `z.number().int()` reports a fraction as an invalid type, expected "int".
        if (issue.expected === 'int') return v.wholeNumber;
        // Infinity is an invalid number too.
        return issue.expected === 'number' ? v.invalidNumber : v.invalid;
      case 'too_small':
        return tooSmallMessage(issue, v);
      case 'too_big':
        return tooBigMessage(issue, v);
      case 'invalid_format':
        return invalidFormatMessage(issue.format, v);
      default:
        return undefined;
    }
  };
}

/** The second argument of `zodResolver(schema, ...)`: Zod's parse context with the error map. */
export function formSchemaOptions() {
  return { error: createFormErrorMap() };
}
