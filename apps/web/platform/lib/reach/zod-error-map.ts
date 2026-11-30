/**
 * Translated validation messages for the WeldReach forms.
 *
 * The forms validate with the contract's own Zod schemas
 * (`@weldsuite/app-api-client/schemas/reach`), whose default messages are
 * English. `zodResolver(schema, { error })` swaps in the UI language
 * without changing the schema; a message written into a schema check
 * (for example the mailbox address pattern) wins over the map, so forms
 * that use one translate it themselves.
 */

import { z } from 'zod';

type Translate = (path: string, params?: Record<string, unknown>) => string;

function isEmptyInput(data: unknown): boolean {
  return data === undefined || data === null || data === '' || (typeof data === 'number' && Number.isNaN(data));
}

/** The fields of a size issue the messages use (`too_small` and `too_big`). */
type SizeIssue = { origin: string };

function tooSmallMessage(issue: SizeIssue & { minimum: number | bigint }, t: Translate): string {
  const min = Number(issue.minimum);
  if (issue.origin === 'string') {
    return min <= 1 ? t('reach.validation.required') : t('reach.validation.tooShort', { min });
  }
  if (issue.origin === 'array') {
    return t('reach.validation.selectAtLeast', { min });
  }
  return t('reach.validation.tooSmallNumber', { min });
}

function tooBigMessage(issue: SizeIssue & { maximum: number | bigint }, t: Translate): string {
  const max = Number(issue.maximum);
  if (issue.origin === 'string') return t('reach.validation.tooLong', { max });
  if (issue.origin === 'number' || issue.origin === 'int') return t('reach.validation.tooBigNumber', { max });
  return t('reach.validation.invalid');
}

function invalidFormatMessage(format: string, t: Translate): string {
  if (format === 'email') return t('reach.validation.invalidEmail');
  if (format === 'url') return t('reach.validation.invalidUrl');
  return t('reach.validation.invalid');
}

/** An issue not handled here keeps Zod's own message (the map returns nothing). */
export function createReachErrorMap(t: Translate): z.ZodErrorMap {
  return (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        return isEmptyInput(issue.input) ? t('reach.validation.required') : t('reach.validation.invalidType');
      case 'too_small':
        return tooSmallMessage(issue, t);
      case 'too_big':
        return tooBigMessage(issue, t);
      case 'invalid_format':
        return invalidFormatMessage(issue.format, t);
      default:
        return undefined;
    }
  };
}

/** The second argument of `zodResolver(schema, ...)`: Zod's parse context with the error map. */
export function createReachSchemaOptions(t: Translate) {
  return { error: createReachErrorMap(t) };
}
