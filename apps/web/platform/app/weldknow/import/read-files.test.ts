/** Bringing in pages: titles, hierarchy, and what is left out. */
import { describe, expect, it } from 'vitest';
import { writeZip } from '@weldsuite/zip-xml';
import { parentsFirst, readFiles, readHtml, splitMarkdown, type ImportPage } from './read-files';

const bytes = (text: string) => new TextEncoder().encode(text);
/** jsdom's `File` cannot be read as bytes. */
const file = (name: string, content: string | Uint8Array) => {
  const data = typeof content === 'string' ? bytes(content) : content;
  return Object.assign(new File([], name), { arrayBuffer: async () => new Uint8Array(data).buffer });
};
const zip = async (name: string, entries: Record<string, string | Uint8Array>) =>
  file(name, await writeZip(Object.entries(entries).map(([path, data]) => ({ name: path, data: typeof data === 'string' ? bytes(data) : data }))));

const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('splitMarkdown', () => {
  it('takes the title off the page', () => {
    expect(splitMarkdown('---\ntags: a\n---\n# House rules #\n\nBe kind.', 'x')).toEqual({ title: 'House rules', body: 'Be kind.' });
  });

  it('uses the name of the file when there is no title', () => {
    expect(splitMarkdown('Be kind.', 'rules')).toEqual({ title: 'rules', body: 'Be kind.' });
  });
});

describe('readHtml', () => {
  it('reads the text of a Confluence page and the page it was under', () => {
    const page = readHtml(
      '<html><head><title>Workshop : Oiling oak</title></head><body><ol id="breadcrumbs"><li><a href="index.html">Workshop</a></li><li><a href="Oak_12.html">Oak</a></li></ol><h1 id="title-heading">Workshop : Oiling oak</h1><div id="main-content"><p>Twice.</p><img src="x.png"><script>1</script></div><div id="footer">Atlassian</div></body></html>',
      'file',
    );
    expect(page).toEqual({ title: 'Oiling oak', body: '<p>Twice.</p>', parentFile: 'Oak_12.html' });
  });

  it('has no page above it when only the space is', () => {
    expect(readHtml('<ol id="breadcrumbs"><li><a href="index.html">Workshop</a></li></ol><p>Hi</p>', 'file').parentFile).toBeNull();
  });

  it('does not repeat the title in the text', () => {
    expect(readHtml('<h1>Prices</h1><p>50 euros</p>', 'file')).toMatchObject({ title: 'Prices', body: '<p>50 euros</p>' });
  });
});

describe('readFiles', () => {
  it('keeps the place of a page in an export of Notion', async () => {
    const inner = await writeZip([
      { name: `Handbook ${ID}.md`, data: bytes('# Handbook\n\nWelcome.') },
      { name: `Handbook ${ID}/Leave ${ID}.md`, data: bytes('# Leave\n\n25 days.') },
      { name: `Handbook ${ID}/photo.png`, data: bytes('x') },
      { name: `Handbook ${ID}/Table ${ID}.csv`, data: bytes('a,b') },
    ]);
    const { pages, skipped } = await readFiles([await zip('Export.zip', { 'Part-1.zip': inner, '__MACOSX/._x.md': 'x' })]);
    expect(pages.map((page) => page.title)).toEqual(['Handbook', 'Leave']);
    expect(pages[1]!.parent).toBe(pages[0]!.key);
    expect(pages[1]!.body).toBe('25 days.');
    // The table is text this cannot read; a picture is no page at all.
    expect(skipped).toBe(1);
  });

  it('keeps the place of a page in an export of Confluence', async () => {
    const crumbs = (href: string) => `<ol id="breadcrumbs"><li><a href="index.html">S</a></li><li><a href="${href}">P</a></li></ol>`;
    const { pages } = await readFiles([
      await zip('space.zip', {
        'S/index.html': '<h1>S</h1>',
        'S/Oiling_2.html': `<title>S : Oiling</title>${crumbs('Oak_1.html')}<p>Twice.</p>`,
        'S/Oak_1.html': '<title>S : Oak</title><p>Heavy.</p>',
      }),
    ]);
    // The page above comes first, whatever the order in the file.
    expect(pages.map((page) => page.title)).toEqual(['Oak', 'Oiling']);
    expect(pages[1]!.parent).toBe(pages[0]!.key);
  });

  it('reads loose files, and says how many it could not', async () => {
    const { pages, skipped } = await readFiles([file('note.txt', '1 * 2 * 3'), file('Scan.pdf', '%PDF'), file('index.html', '<p>Hi</p>')]);
    expect(pages.map((page) => page.title)).toEqual(['note', 'index']);
    expect(pages[0]!.body).toBe(String.raw`1 \* 2 \* 3`);
    expect(skipped).toBe(1);
  });
});

describe('parentsFirst', () => {
  const page = (key: string, parent: string | null): ImportPage => ({ key, parent, title: key, format: 'markdown', body: '' });

  it('puts a page after the page it is under', () => {
    expect(parentsFirst([page('c', 'b'), page('b', 'a'), page('a', null)]).map(({ key }) => key)).toEqual(['a', 'b', 'c']);
  });

  it('ends with pages that say they are under each other', () => {
    const out = parentsFirst([page('a', 'b'), page('b', 'a')]);
    expect(out.map(({ key }) => key).sort()).toEqual(['a', 'b']);
    expect(out.filter(({ parent }) => parent === null)).toHaveLength(1);
  });
});
