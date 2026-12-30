import { describe, expect, it } from 'vitest';
import { formatAiBody } from './format-ai-body';

describe('formatAiBody', () => {
  it('turns text into paragraphs with an empty line at the end', () => {
    expect(formatAiBody('Hi,\n\nSee you.\nJo')).toBe('<p>Hi,</p><p>See you.<br>Jo</p><p><br></p>');
  });

  it('keeps markup in the text as text', () => {
    const html = formatAiBody('<p>Hi</p>\n\n<img src="https://outside.test/a.png">');
    const editor = document.createElement('div');
    editor.innerHTML = html;
    expect(editor.querySelector('img')).toBeNull();
    expect(editor.textContent).toContain('<p>Hi</p>');
  });
});
