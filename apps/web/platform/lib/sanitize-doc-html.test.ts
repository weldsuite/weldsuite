import { describe, it, expect } from 'vitest';
import { sanitizeDocHtml } from './sanitize-doc-html';

function parse(html: string): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

describe('sanitizeDocHtml', () => {
  it('returns an empty string for empty input', () => {
    expect(sanitizeDocHtml('')).toBe('');
    expect(sanitizeDocHtml(null)).toBe('');
  });

  it('drops scripts, handlers, script URLs, styles and form controls', () => {
    const html = sanitizeDocHtml(
      '<p onclick="x()">a</p><script>alert(1)</script><img src="x" onerror="alert(1)">' +
        '<a href="javascript:alert(1)">b</a><style>body{display:none}</style>' +
        '<form action="https://example.com"><input name="password"></form><iframe src="https://example.com"></iframe>',
    );
    expect(html).not.toMatch(/onclick|onerror|script|javascript|<style|<form|<input|<iframe/i);
    const el = parse(html);
    expect(el.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(el.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('keeps the formatting, checklists and spacing the editor writes', () => {
    const el = parse(
      sanitizeDocHtml(
        '<ul class="pgn-checklist"><li data-checked="">Done</li><li>Open</li></ul>' +
          '<p style="font-size: 14pt; line-height: 1.5; margin-top: 12pt; text-align: center">Title</p>' +
          '<p style="margin-left: 40px"><span style="font-family: Arial; color: #ff0000">x</span></p>',
      ),
    );
    expect(el.querySelector('ul')?.getAttribute('class')).toBe('pgn-checklist');
    expect(el.querySelector('li')?.hasAttribute('data-checked')).toBe(true);
    const title = el.querySelector('p') as HTMLParagraphElement;
    expect(title.style.fontSize).toBe('14pt');
    expect(title.style.marginTop).toBe('12pt');
    expect(title.style.textAlign).toBe('center');
    expect(el.querySelector('span')?.style.color).toBe('rgb(255, 0, 0)');
  });

  it('opens kept links in a new tab and drops a class list with nothing of its own', () => {
    const el = parse(sanitizeDocHtml('<p class="fixed inset-0"><a href="https://example.com/doc">doc</a></p>'));
    const link = el.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://example.com/doc');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(el.querySelector('p')?.hasAttribute('class')).toBe(false);
  });

  it('drops positioning styles and foreign classes', () => {
    const el = parse(
      sanitizeDocHtml('<div class="fixed inset-0 pgn-checklist" style="position: fixed; top: 0; margin-top: -500px">x</div>'),
    );
    const div = el.querySelector('div') as HTMLDivElement;
    expect(div.getAttribute('class')).toBe('pgn-checklist');
    expect(div.hasAttribute('style')).toBe(false);
  });
});
