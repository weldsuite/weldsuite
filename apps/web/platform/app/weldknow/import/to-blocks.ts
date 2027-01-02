/** A page that was read, as the blocks WeldKnow's editor stores. Loaded only when pages are brought in. */
import { BlockNoteEditor, markdownToHTML } from '@blocknote/core';
import { schema } from '@/components/block-editor/schema';
import type { ImportPage } from './read-files';

/** The editor has no code inside a link and would drop the link: keep the link, as plain text. */
function plainLinks(html: string): string {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const code of page.querySelectorAll('a code')) code.replaceWith(...code.childNodes);
  return page.body.innerHTML;
}

export function toBlocks(page: Pick<ImportPage, 'format' | 'body'>): Record<string, unknown>[] {
  const editor = BlockNoteEditor.create({ schema });
  const html = page.format === 'html' ? page.body : markdownToHTML(page.body);
  return editor.tryParseHTMLToBlocks(plainLinks(html)) as unknown as Record<string, unknown>[];
}
