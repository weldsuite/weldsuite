// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BODY, ContentBuilder, DocModel, applyOp } from '@weldsuite/docs-engine';
import { readPdfSource } from '@weldsuite/docs-engine/pdf-source';
import { exportFile } from './download';

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pixel = { bytes: new Uint8Array(Buffer.from(PIXEL, 'base64')), mime: 'image/png' };

/** A document with a line of text and, optionally, pictures. */
function doc(text: string, { bold, italic, pictures = [] }: { bold?: boolean; italic?: boolean; pictures?: string[] } = {}): DocModel {
  const created = DocModel.create();
  const b = new ContentBuilder();
  b.addText(text, { bold, italic });
  pictures.forEach((src, i) => b.addObject({ kind: 'image', id: `img_${i}`, src, width: 40, height: 20 }));
  applyOp(created, { type: 'insert', story: BODY, at: 0, content: b.endParagraph().build() });
  return created;
}

const readBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** Serves pdf.js' own fonts, as the platform's server does. */
const fonts = vi.fn(async (url: string) => {
  const file = /LiberationSans-\w+\.ttf/.exec(url)![0];
  return new Response(new Uint8Array(readFileSync(createRequire(import.meta.url).resolve(`pdfjs-dist/standard_fonts/${file}`))));
});
const fontsRead = () => fonts.mock.calls.map(([url]) => /LiberationSans-(\w+)/.exec(url)![1]);

beforeEach(() => {
  fonts.mockClear();
  vi.stubGlobal('fetch', fonts);
});
afterEach(() => vi.unstubAllGlobals());

describe('a document as a file', () => {
  it('is named after the document, without what a file name can not hold', async () => {
    const file = await exportFile(doc('Hello'), 'Terms: 2026/27', 'text');
    expect(file).toMatchObject({ filename: 'Terms  2026 27.txt', missingImages: 0 });
    expect(new TextDecoder().decode(await readBytes(file.blob))).toContain('Hello');
    expect((await exportFile(doc('Hello'), '???', 'pdf')).filename).toBe('document.pdf');
  });

  it('counts the pictures a PDF or Word file has to do without', async () => {
    const pictures = [`data:image/png;base64,${PIXEL}`, 'https://pictures.test/there', 'https://pictures.test/gone'];
    const images = async (src: string) => (src.endsWith('there') ? pixel : null);
    for (const format of ['pdf', 'docx'] as const) {
      expect((await exportFile(doc('Hello', { pictures }), 'Terms', format, { images })).missingImages).toBe(1);
      expect((await exportFile(doc('Hello', { pictures }), 'Terms', format)).missingImages).toBe(2);
    }
  });

  it('keeps the document in its PDF only when asked to', async () => {
    const source = doc('Hello');
    const kept = await exportFile(source, 'Terms', 'pdf', { keepSource: true });
    expect(kept.blob.type).toBe('application/pdf');
    expect(await readPdfSource(await readBytes(kept.blob))).toEqual(source.toSnapshot());
    expect(await readPdfSource(await readBytes((await exportFile(source, 'Terms', 'pdf')).blob))).toBeNull();
  });

  it('reads a font only for letters the PDF fonts lack, in the style they are in', async () => {
    await exportFile(doc('Hello'), 'Terms', 'pdf');
    expect(fonts).not.toHaveBeenCalled();
    await exportFile(doc('Łukasz'), 'Terms', 'pdf');
    await exportFile(doc('Łukasz', { bold: true }), 'Terms', 'pdf');
    await exportFile(doc('Łukasz', { italic: true }), 'Terms', 'pdf');
    await exportFile(doc('Łukasz', { bold: true, italic: true }), 'Terms', 'pdf');
    expect(fontsRead()).toEqual(['Regular', 'Bold', 'Italic', 'BoldItalic']);
  });

  it('is still made when the font can not be read', async () => {
    fonts.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await exportFile(doc('Łukasz'), 'Terms', 'pdf')).blob.size).toBeGreaterThan(0);
  });
});
