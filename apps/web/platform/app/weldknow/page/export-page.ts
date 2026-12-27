/**
 * Exports a WeldKnow page as a Markdown file, or as a PDF through the
 * browser's print dialog. The WeldSuite blocks are first turned into default
 * ones: a live block into a snapshot with a link (what the person exporting
 * sees), an embed or bookmark into its link, a callout into a quote.
 */

import { BlockNoteEditor } from '@blocknote/core';
import { schema, type SchemaPartialBlock } from '@/components/block-editor/schema';
import { snapshotLiveBlock } from '@/components/live-blocks/snapshot';
import type { LiveSourceApi } from '@/components/live-blocks/sources';
import type { Language } from '@/lib/i18n/locales';
import { downloadBlob } from '@/lib/weldbooks/download';

export interface ExportContext {
  api: LiveSourceApi;
  language: Language;
  now?: Date;
}

/** A stored block, as far as the export looks at it. */
interface StoredBlock {
  type?: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: StoredBlock[];
}

function linkBlock(url: unknown): SchemaPartialBlock[] {
  return typeof url === 'string' && url
    ? [{ type: 'paragraph', content: [{ type: 'link', href: url, content: url }] }]
    : [];
}

async function portableBlock(block: StoredBlock, context: ExportContext): Promise<SchemaPartialBlock[]> {
  const props = block.props ?? {};
  switch (block.type) {
    case 'live':
      return snapshotLiveBlock(
        context.api,
        { type: String(props.type ?? ''), source: String(props.source ?? '') },
        context.language,
        context.now ?? new Date(),
      );
    case 'embed':
    case 'bookmark':
      return linkBlock(props.url);
    case 'callout': {
      const text = Array.isArray(block.content) ? block.content : [];
      return [
        { type: 'quote', content: [{ type: 'text', text: `${String(props.icon ?? '')} `, styles: {} }, ...text] },
      ] as SchemaPartialBlock[];
    }
    // An outline of links that only work inside the page.
    case 'tableOfContents':
      return [];
    default:
      return [block as SchemaPartialBlock];
  }
}

/** The page's blocks with only default ones left, in the same order. */
export async function portableBlocks(blocks: unknown, context: ExportContext): Promise<SchemaPartialBlock[]> {
  if (!Array.isArray(blocks)) return [];
  const groups = await Promise.all(
    (blocks as StoredBlock[]).map(async (block) => {
      const [own, children] = await Promise.all([
        portableBlock(block, context),
        portableBlocks(block.children, context),
      ]);
      const [first, ...rest] = own;
      // The children of a block that has nothing to show move up to its place.
      if (!first) return children;
      return [{ ...first, children }, ...rest] as SchemaPartialBlock[];
    }),
  );
  return groups.flat();
}

function headlessEditor() {
  return BlockNoteEditor.create({ schema });
}

/**
 * A bar in a cell would start the next column: BlockNote writes cell text as
 * it is, so escape it first, in the text of cells only.
 */
function escapeBars(node: unknown): unknown {
  if (typeof node === 'string') return node.replaceAll('|', String.raw`\|`);
  if (Array.isArray(node)) return node.map(escapeBars);
  if (!node || typeof node !== 'object') return node;
  const item = node as { text?: unknown; content?: unknown };
  return {
    ...item,
    ...('text' in item ? { text: escapeBars(item.text) } : {}),
    ...('content' in item ? { content: escapeBars(item.content) } : {}),
  };
}

function withEscapedCells(block: SchemaPartialBlock): SchemaPartialBlock {
  const children = (block.children as SchemaPartialBlock[] | undefined)?.map(withEscapedCells);
  const content = block.content as { rows?: { cells: unknown[] }[] } | undefined;
  if (block.type !== 'table' || !content?.rows) return { ...block, children } as SchemaPartialBlock;
  const rows = content.rows.map((row) => ({ ...row, cells: row.cells.map(escapeBars) }));
  return { ...block, content: { ...content, rows }, children } as SchemaPartialBlock;
}

export async function pageMarkdown(title: string, blocks: unknown, context: ExportContext): Promise<string> {
  const portable = await portableBlocks(blocks, context);
  const heading: SchemaPartialBlock = { type: 'heading', props: { level: 1 }, content: title };
  return headlessEditor().blocksToMarkdownLossy([heading, ...portable.map(withEscapedCells)]);
}

const PRINT_CSS = `
  @page { margin: 18mm 16mm; }
  body { font: 11pt/1.5 system-ui, sans-serif; color: #111; margin: 0; }
  h1, h2, h3 { line-height: 1.25; break-after: avoid; }
  img, video { max-width: 100%; }
  table { width: 100%; border-collapse: collapse; margin: 6pt 0 12pt; font-size: 9pt; }
  th, td { border: 1px solid #ccc; padding: 3pt 5pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  td p, th p { margin: 0; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  blockquote { margin: 8pt 0; padding-left: 10pt; border-left: 3px solid #ccc; }
  pre { white-space: pre-wrap; background: #f5f5f5; padding: 8pt; }
  a { color: #1d4ed8; overflow-wrap: anywhere; }
`;

/** The page as a document of its own, to print. */
export async function pageHtml(title: string, blocks: unknown, context: ExportContext): Promise<string> {
  const body = headlessEditor().blocksToHTMLLossy(await portableBlocks(blocks, context));
  const page = document.implementation.createHTMLDocument(title);
  page.documentElement.lang = context.language;
  const style = page.createElement('style');
  style.textContent = PRINT_CSS;
  page.head.append(style);
  const heading = page.createElement('h1');
  heading.textContent = title;
  page.body.innerHTML = body;
  page.body.prepend(heading);
  return `<!doctype html>${page.documentElement.outerHTML}`;
}

/** A file name for the page: its title without what a file system refuses. */
export function exportFileName(title: string, extension: string): string {
  // eslint-disable-next-line no-control-regex
  const name = title.replaceAll(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replaceAll(/\s+/g, ' ').trim();
  return `${name.slice(0, 120) || 'page'}.${extension}`;
}

export async function exportPageAsMarkdown(title: string, blocks: unknown, context: ExportContext): Promise<void> {
  const markdown = await pageMarkdown(title, blocks, context);
  downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), exportFileName(title, 'md'));
}

/** How long a print may take to say it is done before its frame is removed anyway. */
const PRINT_FRAME_LIFETIME_MS = 10 * 60 * 1000;

/** Opens the browser's print dialog, which saves as PDF, on the page's content alone. */
export async function exportPageAsPdf(title: string, blocks: unknown, context: ExportContext): Promise<void> {
  const html = await pageHtml(title, blocks, context);
  const frame = document.createElement('iframe');
  // Page content is other people's writing: it may print, never run a script.
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  await new Promise<void>((resolve) => {
    // `load` waits for the images too.
    frame.addEventListener('load', () => resolve(), { once: true });
    frame.srcdoc = html;
    document.body.append(frame);
  });
  const view = frame.contentWindow;
  if (!view) {
    frame.remove();
    throw new Error('The print view did not open');
  }
  const remove = () => frame.remove();
  view.addEventListener('afterprint', () => setTimeout(remove, 0), { once: true });
  setTimeout(remove, PRINT_FRAME_LIFETIME_MS);
  view.focus();
  view.print();
}
