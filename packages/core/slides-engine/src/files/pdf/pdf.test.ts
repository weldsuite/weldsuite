import { PARA } from '@weldsuite/docs-engine';
import { crc32 } from '@weldsuite/zip-xml';
import { describe, expect, it } from 'vitest';
import { addSlide, insertElements, setStoryText } from '../../editing/commands';
import { newPresentation } from '../../model/defaults';
import { notesStoryId, textStoryId, type Presentation } from '../../model/presentation';
import { applyOp } from '../../ops/apply';
import { counterIds } from '../../test-support';
import { writePdf } from './write';

// ---------------------------------------------------------------- fixtures

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A 2 × 2 RGB PNG. */
async function png(): Promise<Uint8Array> {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    const body = new Uint8Array(4 + data.length);
    body.set(new TextEncoder().encode(type));
    body.set(data, 4);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 2);
  v.setUint32(4, 2);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function dataUrl(bytes: Uint8Array): string {
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

async function deck(): Promise<Presentation> {
  const makeId = counterIds('x_');
  const p = newPresentation({}, makeId);
  const first = p.slides()[0]!;
  const title = p.elements(first.id).find((e) => e.placeholder?.type === 'ctrTitle')!;
  applyOp(p, setStoryText(p, textStoryId(title.id), 'Quarterly review'));
  applyOp(p, setStoryText(p, notesStoryId(first.id), 'Say hello to everyone'));
  let after = first.id;
  for (let i = 0; i < 6; i++) {
    const { op, slide } = addSlide(p, { after }, makeId);
    applyOp(p, op);
    after = slide;
    if (i === 0) {
      const { op: inserted } = insertElements(
        p,
        slide,
        [
          {
            type: 'shape',
            geometry: 'roundRect',
            x: 100,
            y: 100,
            w: 300,
            h: 150,
            rotation: 20,
            opacity: 0.5,
            link: 'https://weldsuite.eu',
            fill: {
              type: 'gradient',
              kind: 'linear',
              angle: 45,
              stops: [
                { pos: 0, color: { rgb: 'FF0000' } },
                { pos: 0.5, color: { rgb: '00FF00', alpha: 0.4 } },
                { pos: 1, color: { scheme: 'accent1' } },
              ],
            },
            line: { fill: { type: 'solid', color: { rgb: '112233' } }, width: 2, dash: 'dash' },
            text: { text: 'Inside a shape' },
          },
          { type: 'picture', src: dataUrl(await png()), x: 500, y: 300, w: 120, h: 90, crop: { l: 0.1, t: 0, r: 0, b: 0.2 } },
          { type: 'picture', src: 'drive:fil_1', geometry: 'ellipse', x: 650, y: 300, w: 120, h: 90 },
          {
            type: 'shape',
            geometry: 'ellipse',
            x: 40,
            y: 400,
            w: 80,
            h: 80,
            fill: {
              type: 'gradient',
              kind: 'radial',
              stops: [
                { pos: 0, color: { rgb: 'FFFFFF' } },
                { pos: 1, color: { rgb: '000000' } },
              ],
            },
            link: 'next',
          },
        ],
        {},
        makeId,
      );
      applyOp(p, inserted);
    }
    if (i === 5) applyOp(p, { type: 'set', id: slide, patch: { hidden: true } });
  }
  return p;
}

// ---------------------------------------------------------------- a small PDF reader

interface Parsed {
  text: string;
  pages: number;
  /** Inflated streams, as characters 0–255. */
  streams: string[];
}

function latin(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
}

async function parse(bytes: Uint8Array): Promise<Parsed> {
  const text = latin(bytes);
  expect(text.startsWith('%PDF-1.7')).toBe(true);
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  // Every object the cross-reference table lists is where it says.
  const startxref = Number(/startxref\s+(\d+)/.exec(text.slice(text.lastIndexOf('startxref')))![1]);
  expect(text.startsWith('xref', startxref)).toBe(true);
  const lines = text
    .slice(startxref + 5, text.indexOf('trailer', startxref))
    .trim()
    .split(/\n/);
  const count = Number(lines[0]!.split(' ')[1]);
  for (let n = 1; n < count; n++) {
    const offset = Number(lines[n + 1]!.slice(0, 10));
    expect(text.startsWith(`${n} 0 obj`, offset), `object ${n}`).toBe(true);
  }
  const streams: string[] = [];
  const re = /\/Length (\d+) >>\nstream\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const data = bytes.subarray(start, start + Number(m[1]));
    expect(text.startsWith('\nendstream', start + Number(m[1]))).toBe(true);
    const dict = text.slice(text.lastIndexOf(' obj', m.index), m.index);
    streams.push(dict.includes('/FlateDecode') ? latin(await inflate(data)) : latin(data));
  }
  const pages = (text.match(/\/Type \/Page /g) ?? []).length;
  return { text, pages, streams };
}

/** What the content streams show, run by run. */
function shown(streams: string[]): string[] {
  const out: string[] = [];
  for (const s of streams) {
    for (const tj of s.matchAll(/\[((?:[^\]\\]|\\.)*)\] TJ/g)) {
      let run = '';
      for (const lit of tj[1]!.matchAll(/\(((?:[^)\\]|\\.)*)\)/g)) run += lit[1]!.replace(/\\([\\()])/g, '$1');
      out.push(run);
    }
  }
  return out;
}

// ---------------------------------------------------------------- tests

describe('pdf', () => {
  it('writes one page per shown slide, painted from the display list', async () => {
    const p = await deck();
    const asked: string[] = [];
    const bytes = await writePdf(p, {
      title: 'Review',
      date: new Date(Date.UTC(2026, 11, 4)),
      images: async (src) => {
        asked.push(src);
        return src === 'drive:fil_1' ? { bytes: await png(), mime: 'image/png' } : null;
      },
    });
    const pdf = await parse(bytes);
    expect(pdf.pages).toBe(6);
    expect(asked).toEqual(['drive:fil_1']);
    const text = shown(pdf.streams);
    expect(text).toContain('Quarterly review');
    expect(text).toContain('Inside a shape');
    // Gradients as shadings, the translucent stop through a soft mask; opacity as a transparency group.
    expect(pdf.text).toContain('/ShadingType 2');
    expect(pdf.text).toContain('/ShadingType 3');
    expect(pdf.text).toContain('/S /Luminosity');
    expect(pdf.text).toContain('/Group << /S /Transparency >>');
    expect(pdf.streams.some((s) => / gs \/Fm\d+ Do/.test(s))).toBe(true);
    // Pictures (both) and the ellipse clip of the second.
    expect((pdf.text.match(/\/Subtype \/Image/g) ?? []).length).toBe(2);
    expect(pdf.streams.some((s) => s.includes('W n'))).toBe(true);
    // The rotated shape sits under a rotation matrix.
    expect(pdf.streams.some((s) => /0\.9397 -0\.342 0\.342 0\.9397 [\d.-]+ [\d.-]+ cm/.test(s))).toBe(true);
    // Links: a web address and a jump to the next slide; a bookmark per slide; the title.
    expect(pdf.text).toContain('/URI (https://weldsuite.eu)');
    expect(pdf.text).toMatch(/\/S \/GoTo \/D \[\d+ 0 R \/XYZ/);
    expect(pdf.text).toContain('/Type /Outlines');
    expect(pdf.text).toContain('/Title (1. Quarterly review)');
    expect(pdf.text).toContain('/Title (Review)');
  });

  it('includes hidden slides when asked', async () => {
    const p = await deck();
    expect((await parse(await writePdf(p, { hidden: true }))).pages).toBe(7);
  });

  it('writes notes pages: the slide above its speaker notes', async () => {
    const p = await deck();
    const pdf = await parse(await writePdf(p, { mode: 'notes' }));
    expect(pdf.pages).toBe(6);
    expect(pdf.text).toContain('/MediaBox [0 0 595.28 841.89]');
    const text = shown(pdf.streams);
    expect(text).toContain('Say hello to everyone');
    expect(text).toContain('Quarterly review');
  });

  it('continues long notes on another page', async () => {
    const p = await deck();
    const first = p.slides()[0]!;
    applyOp(p, setStoryText(p, notesStoryId(first.id), Array.from({ length: 80 }, (_, i) => `Point ${i + 1}`).join(PARA)));
    const pdf = await parse(await writePdf(p, { mode: 'notes', paper: 'letter' }));
    // About 21 lines fit under the slide and 39 on a page of their own: 80 take three pages.
    expect(pdf.pages).toBe(8);
    const text = shown(pdf.streams);
    for (let i = 1; i <= 80; i++) expect(text).toContain(`Point ${i}`);
  });

  it('writes handouts with 2, 3, 4, 6 or 9 slides per page', async () => {
    const p = await deck();
    const pages = async (perPage: 2 | 3 | 4 | 6 | 9) => (await parse(await writePdf(p, { mode: 'handouts', perPage }))).pages;
    expect(await pages(2)).toBe(3);
    expect(await pages(3)).toBe(2);
    expect(await pages(4)).toBe(2);
    expect(await pages(6)).toBe(1);
    expect(await pages(9)).toBe(1);
    // Three per page draws ruled lines for notes beside the slides.
    const three = await parse(await writePdf(p, { mode: 'handouts', perPage: 3 }));
    expect(three.streams.some((s) => s.includes('0.5 w 0 J [] 0 d'))).toBe(true);
    expect(shown(three.streams)).toContain('Quarterly review');
  });

  it('asks for the typefaces it uses and falls back to the standard fonts', async () => {
    const p = await deck();
    const asked = new Set<string>();
    const pdf = await parse(
      await writePdf(p, {
        fonts: async (family, bold, italic) => {
          asked.add(`${family}${bold ? ' bold' : ''}${italic ? ' italic' : ''}`);
          return null;
        },
      }),
    );
    expect(asked.has('Inter')).toBe(true);
    expect(pdf.text).toContain('/BaseFont /Helvetica');
    expect(shown(pdf.streams)).toContain('Quarterly review');
  });

  it('writes a blank page for a deck with nothing to show', async () => {
    const p = await deck();
    for (const s of p.slides()) applyOp(p, { type: 'set', id: s.id, patch: { hidden: true } });
    expect((await parse(await writePdf(p))).pages).toBe(1);
  });
});
