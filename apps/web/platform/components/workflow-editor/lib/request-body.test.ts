import { describe, expect, it } from 'vitest';
import { formatRequestBody, parseRequestBody } from './request-body';

describe('request body', () => {
  it('stores JSON as JSON and shows it readable', () => {
    expect(parseRequestBody('{"a": 1}')).toEqual({ a: 1 });
    expect(parseRequestBody('[1]')).toEqual([1]);
    expect(formatRequestBody({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it('keeps anything else as typed', () => {
    for (const text of ['', '42', 'null', 'a=1&b=2', '{"a": {{trigger.body.id}}}']) {
      expect(parseRequestBody(text)).toBe(text);
      expect(formatRequestBody(parseRequestBody(text))).toBe(text);
    }
    expect(formatRequestBody(undefined)).toBe('');
  });
});
