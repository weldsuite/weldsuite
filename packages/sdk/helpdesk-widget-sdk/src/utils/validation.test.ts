import { afterEach, describe, expect, it } from 'vitest';

import { deepMerge, sanitizeInput } from './validation';

describe('sanitizeInput', () => {
  it('leaves ordinary text alone, apart from trimming it', () => {
    expect(sanitizeInput('  Where is my order #1042?  ')).toBe('Where is my order #1042?');
    expect(sanitizeInput('metadata: v2, see https://example.com')).toBe(
      'metadata: v2, see https://example.com'
    );
  });

  it('removes angle brackets', () => {
    expect(sanitizeInput('<b>bold</b>')).toBe('bbold/b');
  });

  it.each([
    ['javascript:alert(1)', 'alert(1)'],
    ['JavaScript:alert(1)', 'alert(1)'],
    ['vbscript:msgbox(1)', 'msgbox(1)'],
    ['data:text/html,<script>alert(1)</script>', 'text/html,scriptalert(1)/script'],
    ['href=data:text/html,x', 'href=text/html,x'],
  ])('removes the script URL scheme from %j', (input, expected) => {
    expect(sanitizeInput(input)).toBe(expected);
  });

  it('removes inline event handlers', () => {
    expect(sanitizeInput('img src=x onerror=alert(1)')).toBe('img src=x alert(1)');
  });

  // One pass would remove the inner match and join the rest into a new one.
  it.each([
    ['oonx=nclick=alert(1)', 'alert(1)'],
    ['javasonx=cript:alert(1)', 'alert(1)'],
  ])('keeps removing until nothing is left to remove in %j', (input, expected) => {
    expect(sanitizeInput(input)).toBe(expected);
  });
});

describe('deepMerge', () => {
  afterEach(() => {
    // Only needed if a test below fails: keep the pollution out of the other tests.
    const prototype = Object.prototype as Record<string, unknown>;
    delete prototype.polluted;
    delete prototype.inheritedFlag;
  });

  it('merges nested objects from every source', () => {
    const target: Record<string, unknown> = { a: { b: 1 }, c: 1 };

    expect(deepMerge(target, { a: { d: 2 } }, { e: 3 })).toEqual({ a: { b: 1, d: 2 }, c: 1, e: 3 });
  });

  it.each(['{"__proto__":{"polluted":1}}', '{"constructor":{"prototype":{"polluted":1}}}'])(
    'leaves Object.prototype alone for %s',
    (json) => {
      const target: Record<string, unknown> = {};
      deepMerge(target, JSON.parse(json));

      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
      expect(target).toEqual({});
    }
  );

  it('copies only the source’s own properties', () => {
    // An enumerable property on Object.prototype shows up in every `for…in`:
    // add one only for the merge itself, and check the result once it's gone.
    Object.defineProperty(Object.prototype, 'inheritedFlag', {
      value: true,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    let merged: Record<string, unknown>;
    try {
      merged = deepMerge<Record<string, unknown>>({}, { own: 1 });
    } finally {
      delete (Object.prototype as Record<string, unknown>).inheritedFlag;
    }

    expect(Object.keys(merged)).toEqual(['own']);
  });
});
