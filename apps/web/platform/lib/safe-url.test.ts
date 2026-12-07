import { describe, expect, it } from 'vitest';
import { safeImageSrc, safeLinkHref } from './safe-url';

describe('safeLinkHref', () => {
  it.each([
    ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['  http://example.com  ', 'http://example.com/'],
    ['HTTPS://Example.com/Path', 'https://example.com/Path'],
    ['mailto:support@example.com', 'mailto:support@example.com'],
    ['tel:+31201234567', 'tel:+31201234567'],
    ['tel:0201234567', 'tel:0201234567'],
    ['https://example.com/a b', 'https://example.com/a%20b'],
  ])('keeps the web, mail or phone link %j', (input, href) => {
    expect(safeLinkHref(input)).toBe(href);
  });

  it.each([
    ['example.com', 'https://example.com/'],
    ['www.example.com/docs?q=1', 'https://www.example.com/docs?q=1'],
    ['localhost:3000/x', 'https://localhost:3000/x'],
    ['example.com:8080', 'https://example.com:8080/'],
  ])('adds https:// to the bare host %j', (input, href) => {
    expect(safeLinkHref(input)).toBe(href);
  });

  it.each([
    '',
    '   ',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '/relative/path',
    '//example.com',
    '#anchor',
    '?q=1',
    'https://',
    'not a link',
  ])('rejects %j', (input) => {
    expect(safeLinkHref(input)).toBeNull();
  });
});

describe('safeImageSrc', () => {
  it.each([
    ['https://cdn.example.com/cover.png', 'https://cdn.example.com/cover.png'],
    ['http://example.com/a.jpg', 'http://example.com/a.jpg'],
    ['blob:http://localhost:3000/9b1c6a52-55d1-4d33-a0f1-6c2f4f2f8a11', 'blob:http://localhost:3000/9b1c6a52-55d1-4d33-a0f1-6c2f4f2f8a11'],
    ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo='],
  ])('keeps the image URL %j', (input, src) => {
    expect(safeImageSrc(input)).toBe(src);
  });

  it('resolves a relative path against the page', () => {
    expect(safeImageSrc('/api/files/f_1')).toBe(new URL('/api/files/f_1', document.baseURI).href);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///c:/a.png',
    'http://[not-a-host',
  ])('rejects %j', (input) => {
    expect(safeImageSrc(input)).toBeUndefined();
  });
});
