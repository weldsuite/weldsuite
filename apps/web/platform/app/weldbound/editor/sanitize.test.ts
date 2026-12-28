import { describe, expect, it } from 'vitest';
import { sanitizeTextHtml } from './sanitize';

describe('sanitizeTextHtml', () => {
  it('keeps the tags an email text may have', () => {
    const html = '<p>A <b>b</b> <i>c</i> <u>d</u></p><ul><li>e</li></ul>';
    expect(sanitizeTextHtml(html)).toBe(html);
  });

  it('turns bold, italic and underline styles into tags', () => {
    expect(sanitizeTextHtml('<p><span style="font-weight: bold;">a</span></p>')).toBe('<p><span><b>a</b></span></p>');
    expect(sanitizeTextHtml('<span style="font-weight: 700; font-style: italic; text-decoration: underline;">a</span>')).toBe(
      '<span><u><i><b>a</b></i></u></span>',
    );
  });

  it('keeps a colour the browser put on a formatting tag', () => {
    expect(sanitizeTextHtml('<p><b style="color: rgb(204, 0, 0);">new <i>bikes</i></b></p>')).toBe(
      '<p><b><span style="color: rgb(204, 0, 0);">new <i>bikes</i></span></b></p>',
    );
  });

  it('drops every other style, attribute and tag, and keeps the text', () => {
    expect(sanitizeTextHtml('<p style="color: red; margin: 0"><span style="font-size: 99px" onclick="x()">a</span><script>b</script></p>')).toBe(
      '<p><span>a</span></p>',
    );
  });
});
