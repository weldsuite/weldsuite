import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import './zod-config';

function messages(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('zod config', () => {
  it('says "Required" for a missing value, as Zod 3 did', () => {
    expect(messages(z.object({ name: z.string() }), {})).toEqual(['Required']);
    expect(messages(z.number(), undefined)).toEqual(['Required']);
  });

  it("keeps Zod's message for a value of the wrong type", () => {
    expect(messages(z.number(), 'ten')).toEqual(['Invalid input: expected number, received string']);
  });

  it('lets a message from the schema or the parse win', () => {
    expect(messages(z.object({ name: z.string({ error: 'Give a name' }) }), {})).toEqual(['Give a name']);
    expect(z.string().safeParse(undefined, { error: () => 'From the form' }).error?.issues[0]?.message).toBe('From the form');
  });
});
