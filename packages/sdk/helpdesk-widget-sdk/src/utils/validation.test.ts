import { describe, expect, it } from 'vitest';

import { sanitizeInput } from './validation';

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
