import { afterEach, describe, expect, it } from 'vitest';
import { insertLinkAtSelection } from './editor-link';

const LINK_ATTRS = 'dir="ltr" target="_blank" rel="noopener noreferrer" class="text-primary underline hover:text-primary/80"';

function editorWith(html: string): HTMLDivElement {
  const editor = document.createElement('div');
  editor.contentEditable = 'true';
  editor.innerHTML = html;
  document.body.appendChild(editor);
  return editor;
}

function select(start: Node, startOffset: number, end: Node = start, endOffset: number = startOffset): Selection {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  const selection = window.getSelection();
  if (!selection) throw new Error('jsdom has no selection');
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

function caretIsRightAfter(selection: Selection, node: Node): boolean {
  const range = selection.getRangeAt(0);
  const parent = node.parentNode;
  if (!parent) return false;
  return (
    range.collapsed &&
    range.startContainer === parent &&
    range.startOffset === Array.prototype.indexOf.call(parent.childNodes, node) + 1
  );
}

afterEach(() => {
  document.body.innerHTML = '';
  window.getSelection()?.removeAllRanges();
});

describe('insertLinkAtSelection', () => {
  it('replaces the slash command before the caret with the link and puts the caret after it', () => {
    const editor = editorWith('Read the /link');
    const text = editor.firstChild as Text;
    const selection = select(text, text.length);

    expect(insertLinkAtSelection(selection, 'https://example.com/docs', 'docs')).toBe(true);

    expect(editor.innerHTML).toBe(`Read the <a href="https://example.com/docs" ${LINK_ATTRS}>docs</a>`);
    expect(caretIsRightAfter(selection, editor.querySelector('a') as HTMLAnchorElement)).toBe(true);
  });

  it('opens the URL the link check makes of the typed text, and shows the text as typed without a label', () => {
    const editor = editorWith('See ');
    const text = editor.firstChild as Text;
    const selection = select(text, text.length);

    expect(insertLinkAtSelection(selection, 'example.com', '')).toBe(true);

    const link = editor.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://example.com/');
    expect(link.textContent).toBe('example.com');
    expect(editor.textContent).toBe('See example.com');
  });

  it('replaces selected text', () => {
    const editor = editorWith('Hello world');
    const text = editor.firstChild as Text;
    const selection = select(text, 6, text, 11);

    expect(insertLinkAtSelection(selection, 'mailto:hi@example.com', 'mail us')).toBe(true);

    expect(editor.innerHTML).toBe(`Hello <a href="mailto:hi@example.com" ${LINK_ATTRS}>mail us</a>`);
  });

  it('deletes nothing before the caret when no slash was typed', () => {
    const editor = editorWith('Hello');
    const text = editor.firstChild as Text;
    const selection = select(text, 5);

    expect(insertLinkAtSelection(selection, 'https://example.com', 'x')).toBe(true);

    expect(editor.innerHTML).toBe(`Hello<a href="https://example.com/" ${LINK_ATTRS}>x</a>`);
  });

  it('inserts at a caret that sits between elements rather than in text', () => {
    const editor = editorWith('<p>one</p><p>two</p>');
    const selection = select(editor, 1);

    expect(insertLinkAtSelection(selection, 'https://example.com/', 'link')).toBe(true);

    expect(editor.innerHTML).toBe(`<p>one</p><a href="https://example.com/" ${LINK_ATTRS}>link</a><p>two</p>`);
  });

  it('does not touch an empty text node', () => {
    const editor = editorWith('');
    const empty = document.createTextNode('');
    editor.appendChild(empty);
    const selection = select(empty, 0);

    expect(insertLinkAtSelection(selection, 'https://example.com/', 'link')).toBe(true);

    expect(editor.querySelector('a')?.textContent).toBe('link');
  });

  it.each(['javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>alert(1)</script>', '/relative', ''])(
    'leaves the document and the selection alone for %j',
    (url) => {
      const editor = editorWith('Read the /link');
      const text = editor.firstChild as Text;
      const selection = select(text, text.length);

      expect(insertLinkAtSelection(selection, url, 'docs')).toBe(false);

      expect(editor.innerHTML).toBe('Read the /link');
      const range = selection.getRangeAt(0);
      expect(range.startContainer).toBe(text);
      expect(range.startOffset).toBe(text.length);
    },
  );
});
