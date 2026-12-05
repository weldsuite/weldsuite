import { PARA } from '@weldsuite/docs-engine';
import { openZip, parseXml } from '@weldsuite/zip-xml';
import { describe, expect, it } from 'vitest';
import { addSlide, insertElements, setStoryText } from '../../editing/commands';
import { newPresentation } from '../../model/defaults';
import { Presentation, notesStoryId, textStoryId } from '../../model/presentation';
import type { EffectNode, ElementNode } from '../../model/types';
import { applyOp } from '../../ops/apply';
import { isWellFormedSnapshot } from '../../serialize/snapshot-shape';
import { counterIds, tableContent } from '../../test-support';
import { PptxImportError, readPptx, repointSources } from './read';
import { writePptx } from './write';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

function deck(): { p: Presentation; makeId: () => string } {
  const makeId = counterIds('x_');
  const p = newPresentation({}, makeId);
  const first = p.slides()[0]!;
  const title = p.elements(first.id).find((e) => e.placeholder?.type === 'ctrTitle')!;
  applyOp(p, setStoryText(p, textStoryId(title.id), 'Quarterly review'));
  applyOp(p, setStoryText(p, notesStoryId(first.id), 'Say hello'));

  const { op, slide } = addSlide(p, { after: first.id }, makeId);
  applyOp(p, op);
  const body = p.elements(slide).find((e) => e.placeholder?.type === 'body' || e.placeholder?.type === 'obj')!;
  applyOp(p, setStoryText(p, textStoryId(body.id), ['Revenue', 'Costs'].join(PARA)));
  const inserted = insertElements(
    p,
    slide,
    [
      {
        type: 'shape',
        geometry: 'roundRect',
        adjust: { adj: 20000 },
        x: 500,
        y: 300,
        w: 200,
        h: 100,
        fill: { type: 'solid', color: { scheme: 'accent2', lumMod: 0.75 } },
        line: { fill: { type: 'solid', color: { rgb: '112233' } }, width: 2, dash: 'dash', tail: { type: 'triangle' } },
        shadow: { kind: 'outer', color: { rgb: '000000', alpha: 0.4 }, blur: 6, dist: 3, dir: 45 },
        rotation: 15,
        name: 'Callout',
        alt: 'A rounded box',
        link: 'https://weldsuite.eu',
      },
      { type: 'picture', src: 'drive:fil_1', x: 40, y: 300, w: 120, h: 90, crop: { l: 0.1, t: 0, r: 0, b: 0.2 } },
      {
        type: 'shape',
        geometry: 'rect',
        textBox: true,
        x: 40,
        y: 420,
        w: 300,
        h: 40,
        fill: { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: { rgb: 'FF0000' } }, { pos: 1, color: { scheme: 'accent1' } }] },
      },
    ],
    {},
    makeId,
  );
  applyOp(p, inserted.op);
  const box = inserted.ids[2]!;
  applyOp(p, {
    type: 'text',
    op: { type: 'insert', story: textStoryId(box), at: 0, content: { text: 'Bold and plain', runs: [[4, { bold: true, color: '#ff0000', size: 24 }]] } },
  });
  const tableId = makeId();
  applyOp(p, {
    type: 'create',
    nodes: [{ id: tableId, kind: 'element', type: 'table', owner: slide, order: 'z5', x: 400, y: 100, w: 300, h: 90 }],
    text: { [textStoryId(tableId)]: tableContent(tableId, 3, 2, makeId) },
  });
  applyOp(p, {
    type: 'create',
    nodes: [
      { id: makeId(), kind: 'effect', slide, order: 'a0', target: inserted.ids[0]!, class: 'entrance', preset: 'flyIn', option: 'left', trigger: 'click', duration: 600 },
      { id: makeId(), kind: 'effect', slide, order: 'a1', target: inserted.ids[1]!, class: 'emphasis', preset: 'spin', trigger: 'withPrevious' },
      { id: makeId(), kind: 'effect', slide, order: 'a2', target: inserted.ids[2]!, class: 'exit', preset: 'fade', trigger: 'afterPrevious', delay: 250 },
    ],
  });
  applyOp(p, { type: 'set', id: slide, patch: { transition: { type: 'push', option: 'left', duration: 900 }, advanceAfter: 5000, section: 'Numbers' } });

  const third = addSlide(p, { after: slide }, makeId);
  applyOp(p, third.op);
  applyOp(p, { type: 'set', id: third.slide, patch: { hidden: true, transition: { type: 'morph' } } });
  return { p, makeId };
}

async function roundTrip(p: Presentation) {
  const bytes = await writePptx(p, { title: 'Review', date: new Date(Date.UTC(2026, 11, 4)), images: async (src) => (src === 'drive:fil_1' ? { bytes: PNG, mime: 'image/png' } : null) });
  const read = await readPptx(bytes, { makeId: counterIds('y_') });
  return { bytes, read };
}

describe('pptx', () => {
  it('writes a package PowerPoint can open: content types, parts and relationships', async () => {
    const { p } = deck();
    const { bytes } = await roundTrip(p);
    const zip = openZip(bytes);
    const names = zip.names();
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide3.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/theme/theme1.xml', 'ppt/notesSlides/notesSlide1.xml', 'docProps/core.xml']) {
      expect(names, part).toContain(part);
    }
    expect(names.some((n) => n.startsWith('ppt/media/'))).toBe(true);
    const types = parseXml((await zip.readText('[Content_Types].xml'))!);
    const overrides = types.children.filter((c) => c.name === 'Override').map((c) => c.attrs.PartName);
    expect(overrides).toContain('/ppt/slides/slide2.xml');
    expect(types.children.some((c) => c.name === 'Default' && c.attrs.Extension === 'png')).toBe(true);
    // Every part parses, and every internal relationship points at a part that exists.
    for (const name of names.filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) {
      const root = parseXml((await zip.readText(name))!);
      if (!name.endsWith('.rels')) continue;
      const base = name.replace(/(^|.*\/)_rels\/([^/]*)\.rels$/, '$1$2');
      for (const rel of root.children) {
        if (rel.attrs.TargetMode === 'External' || !rel.attrs.Target) continue;
        const parts = base.split('/');
        parts.pop();
        for (const seg of rel.attrs.Target.split('/')) {
          if (seg === '..') parts.pop();
          else parts.push(seg);
        }
        expect(names, `${name} → ${rel.attrs.Target}`).toContain(parts.join('/').replace(/^\//, ''));
      }
    }
  });

  it('reads back slides, text, notes, shapes, tables, pictures, transitions and animations', async () => {
    const { p } = deck();
    const { read } = await roundTrip(p);
    expect(read.title).toBe('Review');
    expect(read.media).toHaveLength(1);
    expect(read.media[0]!.mime).toBe('image/png');

    const srcs = new Map(read.media.map((m) => [m.src, 'drive:fil_2']));
    const snapshot = repointSources(read.snapshot, srcs);
    expect(isWellFormedSnapshot(snapshot)).toBe(true);
    const q = Presentation.fromSnapshot(snapshot);

    expect(q.props.width).toBe(p.props.width);
    expect(q.masters()).toHaveLength(1);
    expect(q.allLayouts()).toHaveLength(p.allLayouts().length);
    const slides = q.slides();
    expect(slides).toHaveLength(3);
    expect(slides[2]!.hidden).toBe(true);
    expect(slides[2]!.transition?.type).toBe('morph');
    expect(slides[1]!.transition).toMatchObject({ type: 'push', option: 'left', duration: 900 });
    expect(slides[1]!.advanceAfter).toBe(5000);
    expect(slides[1]!.section).toBe('Numbers');

    const titleEl = q.elements(slides[0]!.id).find((e) => e.placeholder?.type === 'ctrTitle')!;
    expect(q.text.storyContent(textStoryId(titleEl.id)).text).toBe(`Quarterly review${PARA}`);
    expect(q.text.storyContent(notesStoryId(slides[0]!.id)).text).toBe(`Say hello${PARA}`);

    const els = q.elements(slides[1]!.id);
    const callout = els.find((e) => e.name === 'Callout')!;
    expect(callout).toMatchObject({ geometry: 'roundRect', adjust: { adj: 20000 }, x: 500, y: 300, w: 200, h: 100, rotation: 15, alt: 'A rounded box', link: 'https://weldsuite.eu' });
    expect(callout.fill).toEqual({ type: 'solid', color: { scheme: 'accent2', lumMod: 0.75 } });
    expect(callout.line).toMatchObject({ width: 2, dash: 'dash', tail: { type: 'triangle' } });
    expect(callout.shadow).toMatchObject({ kind: 'outer', blur: 6, dist: 3, dir: 45 });

    const picture = els.find((e) => e.type === 'picture')!;
    expect(picture.src).toBe('drive:fil_2');
    expect(picture.crop).toEqual({ l: 0.1, t: 0, r: 0, b: 0.2 });

    const box = els.find((e) => e.textBox)!;
    const content = q.text.storyContent(textStoryId(box.id));
    expect(content.text).toBe(`Bold and plain${PARA}`);
    expect(content.runs?.[0]).toEqual([4, { bold: true, color: '#ff0000', size: 24 }]);
    expect(box.fill?.type).toBe('gradient');

    const table = els.find((e) => e.type === 'table')!;
    const data = q.text.tables.get(table.id)!;
    expect(data.rows).toHaveLength(3);
    expect(data.cols).toHaveLength(2);

    const effects: EffectNode[] = q.effects(slides[1]!.id);
    expect(effects.map((e) => [e.class, e.preset, e.trigger])).toEqual([
      ['entrance', 'flyIn', 'click'],
      ['emphasis', 'spin', 'withPrevious'],
      ['exit', 'fade', 'afterPrevious'],
    ]);
    expect(effects[0]!.option).toBe('left');
    expect(effects[0]!.duration).toBe(600);
    expect(effects[0]!.target).toBe(callout.id);
  });

  it('writes what it reads the same way again', async () => {
    const { p } = deck();
    const { read } = await roundTrip(p);
    const q = Presentation.fromSnapshot(repointSources(read.snapshot, new Map(read.media.map((m) => [m.src, 'drive:fil_2']))));
    const again = await readPptx(await writePptx(q, { date: new Date(0), images: async () => ({ bytes: PNG, mime: 'image/png' }) }), { makeId: counterIds('y_') });
    const shape = (s: typeof read.snapshot) =>
      s.nodes.map((n) => {
        const { id: _id, ...rest } = n as ElementNode;
        void _id;
        return Object.keys(rest).sort().join(',');
      });
    expect(shape(again.snapshot).sort()).toEqual(shape(read.snapshot).sort());
  });

  it('refuses files that are not presentations', async () => {
    await expect(readPptx(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(PptxImportError);
    await expect(readPptx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).rejects.toMatchObject({ code: 'encrypted' });
  });
});

describe('pptx table cells', () => {
  it('keeps cell fill and borders, including a side taken off and a dashed side', async () => {
    const makeId = counterIds('t_');
    const p = newPresentation({}, makeId);
    const slide = p.slides()[0]!.id;
    const tableId = makeId();
    const content = tableContent(tableId, 2, 2, makeId);
    const data = content.tables![tableId]!;
    data.cells = {
      [`${data.rows[0]!.id}:${data.cols[1]!.id}`]: {
        background: '#336699',
        borders: { top: { width: 2, color: '#ff0000' }, bottom: { width: 1.5, color: '#00aa00', style: 'dashed' }, left: { width: 0, color: '#000000' } },
      },
    };
    applyOp(p, { type: 'create', nodes: [{ id: tableId, kind: 'element', type: 'table', owner: slide, order: 'z5', x: 100, y: 100, w: 240, h: 80 }], text: { [textStoryId(tableId)]: content } });
    const { read } = await roundTrip(p);
    const q = Presentation.fromSnapshot(read.snapshot);
    const table = q.elements(q.slides()[0]!.id).find((e) => e.type === 'table')!;
    const back = q.text.tables.get(table.id)!;
    const cell = back.cells?.[`${back.rows[0]!.id}:${back.cols[1]!.id}`];
    expect(cell?.background).toBe('#336699');
    expect(cell?.borders).toEqual({
      top: { width: 2, color: '#ff0000' },
      bottom: { width: 1.5, color: '#00aa00', style: 'dashed' },
      left: { width: 0, color: '#000000' },
    });
  });
});
