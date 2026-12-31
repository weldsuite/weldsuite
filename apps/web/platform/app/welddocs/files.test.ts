import { describe, expect, it, vi } from 'vitest';
import { BODY, ContentBuilder, DocModel, applyOp, writeDocx, type ImageObject } from '@weldsuite/docs-engine';
import { canImportName, imageFetcher, importFailure, importSource, readImport } from './files';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

async function docxWithPicture(): Promise<Uint8Array> {
  const doc = DocModel.create();
  const b = new ContentBuilder();
  b.addText('Hello ').addObject({ kind: 'image', id: 'i', src: 'file:pic', width: 40, height: 20 }).endParagraph();
  applyOp(doc, { type: 'insert', story: BODY, at: 0, content: b.build() });
  return writeDocx(doc, { images: async () => ({ bytes: PNG, mime: 'image/png' }) });
}

function images(snapshot: { stories: Record<string, { objects?: [number, unknown][] }> }): ImageObject[] {
  return (snapshot.stories[BODY]?.objects ?? []).map(([, o]) => o as ImageObject).filter((o) => o.kind === 'image');
}

describe('fetching pictures for an export', () => {
  it('sends the session token to app-api only, whatever the path', async () => {
    const seen: [string, string | undefined][] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seen.push([String(input), (init?.headers as Record<string, string> | undefined)?.Authorization]);
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } });
    });
    const fetchImage = imageFetcher(async () => 'secret', 'https://app-api.example');
    await fetchImage('https://app-api.example/api/storage/private/workspaces/w/a.png');
    await fetchImage('https://attacker.example/api/storage/private/x');
    await fetchImage('https://app-api.example/public/logo.png');
    fetchMock.mockRestore();
    expect(seen).toEqual([
      ['https://app-api.example/api/storage/private/workspaces/w/a.png', 'Bearer secret'],
      ['https://attacker.example/api/storage/private/x', undefined],
      ['https://app-api.example/public/logo.png', undefined],
    ]);
  });
});

describe('reading a file into a document', () => {
  it('stores the pictures of a .docx and points the document at them', async () => {
    const store = vi.fn(async (_image: { name: string; bytes: Uint8Array; mime: string }) => 'https://files.example/pic.png');
    const read = await readImport('Report.docx', await docxWithPicture(), store);
    expect(read.name).toBe('Report');
    expect(store).toHaveBeenCalledTimes(1);
    const stored = store.mock.calls[0]![0];
    expect(stored.mime).toBe('image/png');
    expect(Array.from(stored.bytes)).toEqual(Array.from(PNG));
    expect(images(read.snapshot)).toMatchObject([{ src: 'https://files.example/pic.png', width: 40, height: 20 }]);
  });

  it('keeps a picture inside the document when it cannot be stored', async () => {
    const read = await readImport('Report.docx', await docxWithPicture(), async () => null);
    expect(images(read.snapshot)[0]!.src).toMatch(/^data:image\/png;base64,/);
  });

  it('reads Markdown and plain text', async () => {
    const read = await readImport('notes.md', new TextEncoder().encode('# Title\n\nSome *text*'));
    expect(read.name).toBe('notes');
    expect(read.snapshot.stories[BODY]!.text).toBe('Title\nSome text\n');
    expect(read.warnings).toEqual([]);
  });

  it('keeps the last line of a file what it was: a list item, a heading', async () => {
    const lastLook = async (text: string) => {
      const story = (await readImport('notes.md', new TextEncoder().encode(text))).snapshot.stories[BODY]!;
      return story.paras?.find(([at]) => at === story.text.length - 1)?.[1];
    };
    expect((await lastLook('Buy:\n\n- milk\n- bread'))?.list).toMatchObject({ level: 0 });
    expect(await lastLook('Text\n\n## The end')).toMatchObject({ style: 'heading2' });
    expect(await lastLook('- milk\n\nThe end')).toBeUndefined();
  });

  it('refuses what it cannot open, with a reason', async () => {
    await expect(readImport('sheet.xlsx', new Uint8Array(4))).rejects.toSatisfy((e) => importFailure(e) === 'unsupported');
    await expect(readImport('broken.docx', new TextEncoder().encode('not a zip'))).rejects.toSatisfy((e) => importFailure(e) === 'not_docx');
    expect(canImportName('a.DOCX')).toBe(true);
    expect(canImportName('a.pdf')).toBe(false);
  });
});

describe('what "Open in WeldDocs" reads from WeldDrive', () => {
  const STORED = new Uint8Array([1, 2, 3]);
  const reads = (saved: string | null) => ({
    savedHtml: vi.fn(async () => saved),
    bytes: vi.fn(async () => STORED),
  });

  it('brings what was typed into a document of Drive’s editor, not its empty .docx', async () => {
    const read = reads('<p>Typed in Drive</p>');
    const source = await importSource(
      { id: 'fil_1', name: 'Untitled document.docx', url: 'https://storage.example.test/seed.docx', fileType: 'document' },
      read,
    );
    expect(read.savedHtml).toHaveBeenCalledWith('fil_1');
    expect(read.bytes).not.toHaveBeenCalled();
    if (!source) throw new Error('expected the saved text');
    expect(source.fileName).toBe('Untitled document.html');
    expect(new TextDecoder().decode(source.bytes)).toBe('<p>Typed in Drive</p>');

    const imported = await readImport(source.fileName, source.bytes);
    expect(imported.name).toBe('Untitled document');
    expect(JSON.stringify(imported.snapshot)).toContain('Typed in Drive');
  });

  it('reads the stored file of a document nobody edited, and of any other file', async () => {
    const untouched = reads(null);
    const doc = { id: 'fil_1', name: 'Report.docx', url: 'https://storage.example.test/r.docx', fileType: 'document' };
    expect(await importSource(doc, untouched)).toEqual({ fileName: 'Report.docx', bytes: STORED });
    expect(untouched.bytes).toHaveBeenCalledWith('https://storage.example.test/r.docx');

    const other = reads('<p>never asked</p>');
    const notes = { id: 'fil_2', name: 'notes.md', url: 'https://storage.example.test/n.md', fileType: 'file' };
    expect(await importSource(notes, other)).toEqual({ fileName: 'notes.md', bytes: STORED });
    expect(other.savedHtml).not.toHaveBeenCalled();
  });

  it('has nothing to read without saved text or an address', async () => {
    expect(await importSource({ id: 'fil_1', name: 'a.docx', url: null, fileType: 'document' }, reads(null))).toBeNull();
  });
});
