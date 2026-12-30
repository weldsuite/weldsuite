/** A page that was read, as the blocks WeldKnow's editor stores. Loaded only when pages are brought in. */
import { BlockNoteEditor } from '@blocknote/core';
import { schema } from '@/components/block-editor/schema';
import type { ImportPage } from './read-files';

export function toBlocks(page: Pick<ImportPage, 'format' | 'body'>): Record<string, unknown>[] {
  const editor = BlockNoteEditor.create({ schema });
  const blocks = page.format === 'html' ? editor.tryParseHTMLToBlocks(page.body) : editor.tryParseMarkdownToBlocks(page.body);
  return blocks as unknown as Record<string, unknown>[];
}
