/**
 * Reads the pages out of Word documents, Markdown, web pages and the exports
 * (.zip) of Notion and Confluence, in the browser. A page keeps the page it was
 * under; pictures and databases are left out.
 */
import { openZip } from '@weldsuite/zip-xml';

export interface ImportPage {
  key: string;
  /** The `key` of the page it was under. */
  parent: string | null;
  title: string;
  format: 'markdown' | 'html';
  body: string;
}

export interface ReadFiles {
  pages: ImportPage[];
  /** Files that hold text this cannot read (a PDF, a spreadsheet). */
  skipped: number;
}

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

const PICTURES = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'css', 'js', 'mp4', 'mov']);
/** Notion ends every name with the page's id. */
const NOTION_ID = /[\s_-][0-9a-f]{32}$/i;
const TITLE_LENGTH = 200;

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function stem(path: string): string {
  return path.replace(/\.[^./]+$/, '');
}

function nameOf(path: string): string {
  const name = stem(path.slice(path.lastIndexOf('/') + 1));
  return name.replace(NOTION_ID, '').trim() || name;
}

function clean(title: string): string {
  return title.replaceAll(/\s+/g, ' ').trim().slice(0, TITLE_LENGTH);
}

/** Markdown whose first line is its title: the title apart, so it is not on the page twice. */
export function splitMarkdown(text: string, fallback: string): { title: string; body: string } {
  const body = text.replace(/^\uFEFF/, '').replace(/^---\n[\s\S]*?\n---\n/, '').trimStart();
  const end = body.indexOf('\n');
  const line = (end < 0 ? body : body.slice(0, end)).trim();
  // `# Title`, or `# Title #` as some editors close it.
  const title = /^#\s/.test(line) ? clean(line.slice(1).replace(/\s#+$/, '')) : '';
  if (!title) return { title: clean(fallback), body };
  return { title, body: end < 0 ? '' : body.slice(end).trimStart() };
}

interface HtmlPage {
  title: string;
  body: string;
  /** Confluence: the file of the page it was under. */
  parentFile: string | null;
}

/** The text of a web page: the article of a Notion or Confluence export, or else the whole body. */
export function readHtml(html: string, fallback: string): HtmlPage {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const crumbs = page.querySelectorAll('#breadcrumbs a[href]');
  // The first crumb is the space itself, whose file is index.html.
  const parentFile = crumbs.length > 0 ? (crumbs[crumbs.length - 1]?.getAttribute('href') ?? null) : null;
  const content = page.querySelector('#main-content, .page-body, article, main') ?? page.body;
  const heading = page.querySelector('.page-title, h1');
  const title = page.title.includes(' : ') ? page.title.slice(page.title.indexOf(' : ') + 3) : (heading?.textContent || page.title || fallback);
  if (heading && content.contains(heading)) heading.remove();
  for (const element of content.querySelectorAll('img, script, style, svg, iframe, object, .page-metadata, .pageSection.group')) element.remove();
  return { title: clean(title) || clean(fallback), body: content.innerHTML, parentFile: parentFile === 'index.html' ? null : parentFile };
}

/** Plain text as Markdown: an empty line starts a paragraph, nothing else means anything. */
function plainText(text: string): string {
  return text.replaceAll(/([\\`*_{}[\]<>#+|~])/g, String.raw`\$1`);
}

interface Source {
  path: string;
  bytes: () => Promise<Uint8Array | null>;
  /** Out of a .zip. */
  exported?: boolean;
}

async function readOne(source: Source): Promise<{ page: ImportPage; parentFile: string | null } | null> {
  const bytes = await source.bytes();
  if (!bytes) return null;
  const { path } = source;
  const key = stem(path);
  const at = { key, parent: null };
  const fallback = nameOf(path);
  const text = () => new TextDecoder().decode(bytes);
  switch (extensionOf(path)) {
    case 'md':
    case 'markdown':
      return { page: { ...at, format: 'markdown', ...splitMarkdown(text(), fallback) }, parentFile: null };
    case 'txt':
      return { page: { ...at, format: 'markdown', title: clean(fallback), body: plainText(text()) }, parentFile: null };
    case 'html':
    case 'htm': {
      const { parentFile, ...page } = readHtml(text(), fallback);
      return { page: { ...at, format: 'html', ...page }, parentFile };
    }
    case 'docx': {
      const { default: mammoth } = await import('mammoth');
      const { value } = await mammoth.convertToHtml({ arrayBuffer: new Uint8Array(bytes).buffer });
      const { title, body } = readHtml(value, fallback);
      return { page: { ...at, format: 'html', title, body }, parentFile: null };
    }
    default:
      return null;
  }
}

async function unpack(bytes: Uint8Array, folder: string): Promise<Source[]> {
  const zip = openZip(bytes);
  const out: Source[] = [];
  for (const name of zip.names()) {
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.split('/').some((part) => part.startsWith('.'))) continue;
    // A big Notion export is a zip of zips.
    if (extensionOf(name) === 'zip') {
      const inner = await zip.read(name);
      if (inner) out.push(...(await unpack(inner, folder)));
      continue;
    }
    out.push({ path: folder + name, bytes: () => zip.read(name), exported: true });
  }
  return out;
}

/** The page a file was under: the one Confluence names, or the page its folder is named after (Notion). */
function parentOf(key: string, parentFile: string | null, known: ReadonlySet<string>): string | null {
  if (parentFile) {
    const parent = stem(key.slice(0, key.lastIndexOf('/') + 1) + parentFile);
    return known.has(parent) && parent !== key ? parent : null;
  }
  for (let at = key.lastIndexOf('/'); at > 0; at = key.lastIndexOf('/', at - 1)) {
    const folder = key.slice(0, at);
    if (known.has(folder)) return folder;
  }
  return null;
}

/** Each page after the page it is under, so it can be made under it. */
export function parentsFirst(pages: readonly ImportPage[]): ImportPage[] {
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const done = new Set<string>();
  const out: ImportPage[] = [];
  const add = (page: ImportPage, above: ReadonlySet<string>) => {
    if (done.has(page.key)) return;
    const parent = page.parent && !above.has(page.parent) ? byKey.get(page.parent) : undefined;
    if (parent) add(parent, new Set([...above, page.key]));
    done.add(page.key);
    // Two pages that say they are under each other: the first is at the top.
    out.push(parent ? page : { ...page, parent: null });
  };
  for (const page of pages) add(page, new Set([page.key]));
  return out;
}

export async function readFiles(files: readonly File[]): Promise<ReadFiles> {
  const sources: Source[] = [];
  for (const [index, file] of files.entries()) {
    const bytes = async () => new Uint8Array(await file.arrayBuffer());
    // Files with one name from two folders stay two pages.
    const folder = `${index}/`;
    if (extensionOf(file.name) === 'zip') sources.push(...(await unpack(await bytes(), folder)));
    else sources.push({ path: folder + file.name, bytes });
  }
  const read: Array<{ page: ImportPage; parentFile: string | null }> = [];
  let skipped = 0;
  for (const source of sources) {
    const extension = extensionOf(source.path);
    if (PICTURES.has(extension)) continue;
    // The list of pages Confluence adds to an export.
    if (source.exported && /(?:^|\/)index\.html?$/i.test(source.path)) continue;
    const one = await readOne(source).catch(() => null);
    if (one) read.push(one);
    else skipped += 1;
  }
  const known = new Set(read.map(({ page }) => page.key));
  const pages = read.map(({ page, parentFile }) => ({ ...page, parent: parentOf(page.key, parentFile, known) }));
  return { pages: parentsFirst(pages), skipped };
}
