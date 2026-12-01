import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import { closingErrorMap, closingResolverOptions, lessonFormSchema } from './form';

const copy = en.flowClosing.shared.validation;
const error = closingErrorMap(copy, interpolate);

function message(schema: z.ZodType, value: unknown): string | undefined {
  return schema.safeParse(value, { error }).error?.issues[0]?.message;
}

describe('closingErrorMap', () => {
  it('asks for a missing or empty value', () => {
    expect(message(z.string(), undefined)).toBe(copy.required);
    expect(message(z.string(), null)).toBe(copy.required);
    expect(message(z.string().min(1), '')).toBe(copy.required);
    expect(message(z.enum(['a', 'b']), 'c')).toBe(copy.required);
  });

  it('says a value of the wrong kind is not valid', () => {
    expect(message(z.string(), 5)).toBe(copy.invalidValue);
    expect(message(z.number().min(1), 0)).toBe(copy.invalidValue);
    expect(message(z.number().max(1), 2)).toBe(copy.invalidValue);
  });

  it('names the longest a text may be', () => {
    expect(message(z.string().max(3), 'abcd')).toBe(interpolate(copy.tooLong, { max: '3' }));
  });

  it("uses a custom issue's message code, and Zod's message without one", () => {
    const withCode = z.string().superRefine((_, ctx) => ctx.addIssue({ code: 'custom', params: { code: 'required' } }));
    expect(message(withCode, 'x')).toBe(copy.required);
    const withoutCode = z.string().superRefine((_, ctx) => ctx.addIssue({ code: 'custom', message: 'Own words' }));
    expect(message(withoutCode, 'x')).toBe('Own words');
    expect(message(z.string().email(), 'nope')).toBe('Invalid email address');
  });

  it('is what the lesson form resolves with', () => {
    const result = lessonFormSchema.safeParse({ category: 'went_well', text: '' }, closingResolverOptions(copy, interpolate));
    expect(result.error?.issues[0]?.message).toBe(copy.required);
  });
});
