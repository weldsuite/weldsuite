/** A page that was read, as the blocks WeldKnow's editor stores. Loaded only when pages are brought in. */
import { BlockNoteEditor, markdownToHTML } from '@blocknote/core';
import { schema } from '@/components/block-editor/schema';
import type { ImportPage } from './read-files';

/**
 * The links the editor would drop: one around code (it has no code inside a link, so the code becomes plain
 * text), and one to a file in a folder below (`docs/oil.md`), which it only takes as `./docs/oil.md`.
 */
function plainLinks(html: string): string {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const code of page.querySelectorAll('a code')) code.replaceWith(...code.childNodes);
  for (const link of page.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href') ?? '';
    if (/^\w[^:/?#]*\//.test(href)) link.setAttribute('href', `./${href}`);
  }
  return page.body.innerHTML;
}

export function toBlocks(page: Pick<ImportPage, 'format' | 'body'>): Record<string, unknown>[] {
  const editor = BlockNoteEditor.create({ schema });
  const html = page.format === 'html' ? page.body : markdownToHTML(page.body);
  return editor.tryParseHTMLToBlocks(plainLinks(html)) as unknown as Record<string, unknown>[];
}
