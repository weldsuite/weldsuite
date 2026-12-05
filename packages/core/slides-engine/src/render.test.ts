import { MetricsMeasurer, PARA } from '@weldsuite/docs-engine';
import { describe, expect, it } from 'vitest';
import { addSlide, insertElements, setStoryText } from './editing/commands';
import { newPresentation } from './model/defaults';
import { PRESET_GEOMETRIES } from './model/geometry-names';
import { textStoryId, type Presentation } from './model/presentation';
import type { ElementNode } from './model/types';
import { applyOp } from './ops/apply';
import { resolveColor, contrastRatio } from './resolve/color';
import { colorContext, levelStyles, placeholderChain } from './resolve/inherit';
import { presetOutline } from './geometry/presets';
import { customOutline } from './geometry/path-builder';
import { layoutTextBox } from './layout/text';
import { buildSlideDisplay, type DisplayItem } from './display/display';
import { displayToSvg } from './display/svg';
import { counterIds, tableContent } from './test-support';

const measurer = new MetricsMeasurer();

function deck(): { p: Presentation; makeId: () => string; slide: string } {
  const makeId = counterIds('r_');
  // A new presentation starts with a title slide.
  const p = newPresentation({}, makeId);
  return { p, makeId, slide: p.slides()[0]!.id };
}

function placeholder(p: Presentation, slide: string, type: string): ElementNode {
  const el = p.elements(slide).find((e) => e.placeholder?.type === type);
  if (!el) throw new Error(`no ${type} placeholder`);
  return el;
}

function texts(items: DisplayItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.kind === 'text') out.push(it.text);
    else if (it.kind === 'group') out.push(...texts(it.items));
  }
  return out;
}

describe('colours', () => {
  it('resolves theme slots through the colour map, with luminance, tint and shade', () => {
    const ctx = { colors: { ...colorContext(newPresentation(), 'none').colors }, map: { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' } as const };
    expect(resolveColor({ scheme: 'tx1' }, ctx).hex).toBe('#000000');
    expect(resolveColor({ scheme: 'bg1' }, ctx).hex).toBe('#ffffff');
    expect(resolveColor({ rgb: 'FF0000', lumMod: 0.5 }, ctx).hex).toBe('#800000');
    expect(resolveColor({ rgb: '000000', tint: 0.5 }, ctx).hex).toBe('#808080');
    expect(resolveColor({ rgb: 'FFFFFF', shade: 0.5 }, ctx).hex).toBe('#808080');
    expect(resolveColor({ rgb: 'FFFFFF', alpha: 0.4 }, ctx).alpha).toBe(0.4);
    expect(resolveColor({ scheme: 'tx1' }, { ...ctx, map: { ...ctx.map, tx1: 'lt1' } }).hex).toBe('#ffffff');
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });
});

describe('geometry', () => {
  it('draws every preset as finite paths', () => {
    for (const name of PRESET_GEOMETRIES) {
      const parts = presetOutline(name, 200, 120);
      expect(parts.length, name).toBeGreaterThan(0);
      for (const part of parts) {
        expect(part.d.length, name).toBeGreaterThan(0);
        for (const cmd of part.d) for (const v of cmd.slice(1)) expect(Number.isFinite(v), name).toBe(true);
      }
    }
  });

  it('evaluates custom geometry guides', () => {
    const parts = customOutline(
      {
        gd: [{ name: 'x1', fmla: '*/ w 1 4' }, { name: 'y1', fmla: '+- h 0 10' }],
        paths: [{ cmds: [{ c: 'M', pt: ['x1', 't'] }, { c: 'L', pt: ['r', 'y1'] }, { c: 'L', pt: ['l', 'b'] }, { c: 'Z' }] }],
      },
      100,
      50,
    );
    expect(parts[0]!.d).toEqual([['M', 25, 0], ['L', 100, 40], ['L', 0, 50], ['Z']]);
  });
});

describe('inheritance', () => {
  it('takes level styles from the master, the layout and the element', () => {
    const { p, slide } = deck();
    // The first slide uses the title layout: a centred 60pt title, 24pt subtitle without bullets.
    const title = placeholder(p, slide, 'ctrTitle');
    expect(placeholderChain(p, title).map((e) => e.placeholder?.type)).toEqual(['ctrTitle', 'title']);
    const titleLevels = levelStyles(p, title);
    expect(titleLevels[0]!.text?.size).toBe(60);
    expect(titleLevels[0]!.para?.align).toBe('center');
    const sub = placeholder(p, slide, 'subTitle');
    expect(levelStyles(p, sub)[0]!.bullet?.type).toBe('none');
  });

  it('gives body text bullets and smaller sizes per level', () => {
    const { p, makeId, slide } = deck();
    const next = addSlide(p, { after: slide }, makeId);
    applyOp(p, next.op);
    const body = placeholder(p, next.slide, 'obj');
    const levels = levelStyles(p, body);
    expect(levels[0]!.text?.size).toBe(28);
    expect(levels[1]!.text?.size).toBe(24);
    expect(levels[0]!.bullet?.type).toBe('char');
  });
});

describe('text layout', () => {
  it('lays out a title, anchored at the bottom of its box', () => {
    const { p, slide } = deck();
    const title = placeholder(p, slide, 'ctrTitle');
    applyOp(p, setStoryText(p, textStoryId(title.id), 'Quarterly review'));
    const layout = layoutTextBox(p, title, { measurer })!;
    expect(layout.empty).toBe(false);
    expect(layout.paragraphs).toHaveLength(1);
    const para = layout.paragraphs[0]!;
    // Bottom-anchored: the block ends at the bottom of the text area.
    expect(para.y + para.layout.height).toBeCloseTo(layout.area.y + layout.area.h, 0);
  });

  it('shrinks text that does not fit when autofit is on', () => {
    const { p, slide } = deck();
    const title = placeholder(p, slide, 'ctrTitle');
    applyOp(p, setStoryText(p, textStoryId(title.id), Array.from({ length: 8 }, () => 'A long title that keeps going').join(PARA)));
    const layout = layoutTextBox(p, title, { measurer })!;
    expect(layout.fontScale).toBeLessThan(1);
  });

  it('numbers paragraphs and restarts below a higher level', () => {
    const { p, makeId, slide } = deck();
    const next = addSlide(p, { after: slide }, makeId);
    applyOp(p, next.op);
    const body = placeholder(p, next.slide, 'obj');
    applyOp(p, { type: 'set', id: body.id, patch: { levels: [{ bullet: { type: 'autoNum', format: 'arabicPeriod' } }, { bullet: { type: 'autoNum', format: 'alphaLcParenR' } }] } });
    const story = textStoryId(body.id);
    applyOp(p, setStoryText(p, story, ['one', 'two', 'sub', 'three'].join(PARA)));
    // Third paragraph is level 2.
    const s = p.text.story(story)!;
    let mark = -1;
    for (let i = 0; i < 3; i++) mark = s.indexOf(PARA, mark + 1);
    applyOp(p, { type: 'text', op: { type: 'formatParagraphs', story, at: mark, runs: [[1, { style: 'lvl2' }]] } });
    const layout = layoutTextBox(p, p.get(body.id, 'element')!, { measurer })!;
    const markers = layout.paragraphs.map((pp) => (pp.layout.blocks[0]!.kind === 'lines' ? pp.layout.blocks[0]!.lines[0]!.marker?.text : undefined));
    expect(markers).toEqual(['1.', '2.', 'a)', '3.']);
  });
});

describe('display', () => {
  it('draws the background, text and prompts for empty placeholders only while editing', () => {
    const { p, slide } = deck();
    const title = placeholder(p, slide, 'ctrTitle');
    applyOp(p, setStoryText(p, textStoryId(title.id), 'Hello <world> & "friends"'));
    const prompt = (ph: { type: string }) => `Click to add ${ph.type}`;
    const edit = buildSlideDisplay(p, slide, { measurer, mode: 'edit', prompt });
    expect(edit.items[0]!.kind).toBe('path');
    const editTexts = texts(edit.items);
    expect(editTexts.join(' ')).toContain('Hello');
    expect(editTexts).toContain('Click to add subTitle');
    const show = buildSlideDisplay(p, slide, { measurer, mode: 'show', prompt });
    expect(texts(show.items)).not.toContain('Click to add subTitle');

    const svg = displayToSvg(show, { fitText: true });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('&lt;world&gt;');
    expect(svg).not.toContain('<world>');
  });

  it('draws shapes, pictures, tables and hides hidden elements', () => {
    const { p, makeId, slide } = deck();
    const { op, ids } = insertElements(
      p,
      slide,
      [
        { type: 'shape', geometry: 'star5', x: 10, y: 10, w: 100, h: 100, fill: { type: 'solid', color: { scheme: 'accent2' } }, line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 2, tail: { type: 'triangle' } } },
        { type: 'picture', src: 'drive:fil_1', x: 200, y: 10, w: 100, h: 80, geometry: 'ellipse', crop: { l: 0.1, t: 0, r: 0.1, b: 0 } },
        { type: 'connector', geometry: 'straightConnector1', x: 0, y: 0, w: 100, h: 0, start: { x: 0, y: 300 }, end: { x: 200, y: 300 }, line: { fill: { type: 'solid', color: { rgb: '000000' } }, tail: { type: 'triangle' } } },
      ],
      {},
      makeId,
    );
    applyOp(p, op);
    const tableId = makeId();
    applyOp(p, { type: 'create', nodes: [{ id: tableId, kind: 'element', type: 'table', owner: slide, order: 'a5', x: 400, y: 200, w: 300, h: 100 }], text: { [textStoryId(tableId)]: tableContent(tableId, 3, 2, makeId) } });
    const display = buildSlideDisplay(p, slide, { measurer, mode: 'show' });
    const ids2 = display.items.filter((i) => i.kind === 'group').map((i) => (i as { id?: string }).id);
    expect(ids2).toEqual(expect.arrayContaining([...ids, tableId]));
    const svg = displayToSvg(display, { resolveSrc: (src) => (src.startsWith('drive:') ? `https://files.example/${src.slice(6)}` : null) });
    expect(svg).toContain('https://files.example/fil_1');
    expect(svg).toContain('clip-path');

    const hidden = buildSlideDisplay(p, slide, { measurer, mode: 'show', hidden: new Set([ids[0]!]) });
    expect(hidden.items.some((i) => i.kind === 'group' && i.id === ids[0])).toBe(false);
  });
});

describe('table cell borders', () => {
  function flat(items: DisplayItem[]): DisplayItem[] {
    return items.flatMap((i) => (i.kind === 'group' ? flat(i.items) : [i]));
  }

  it('draws a cell border in place of the grid line, and takes off a side of width 0', () => {
    const { p, makeId, slide } = deck();
    const tableId = makeId();
    const content = tableContent(tableId, 2, 2, makeId);
    const data = content.tables![tableId]!;
    const key = `${data.rows[0]!.id}:${data.cols[0]!.id}`;
    data.cells = { [key]: { borders: { top: { width: 3, color: '#ff0000' }, left: { width: 0, color: '#000000' } } } };
    applyOp(p, { type: 'create', nodes: [{ id: tableId, kind: 'element', type: 'table', owner: slide, order: 'a5', x: 100, y: 100, w: 240, h: 80 }], text: { [textStoryId(tableId)]: content } });
    const group = buildSlideDisplay(p, slide, { measurer, mode: 'show' }).items.find((i) => i.kind === 'group' && i.id === tableId);
    const items = flat(group ? [group] : []).filter((i) => i.kind === 'path');
    const red = items.filter((i) => i.kind === 'path' && i.stroke?.paint.kind === 'solid' && i.stroke.paint.color === '#ff0000');
    expect(red).toHaveLength(1);
    expect(red[0]!.kind === 'path' && red[0]!.stroke?.width).toBe(3);
    // The bordered cell draws its sides apart: its fill has no outline, and the left side (width 0) is not drawn.
    const fills = items.filter((i) => i.kind === 'path' && i.fill && !i.stroke);
    expect(fills).toHaveLength(1);
    const sides = items.filter((i) => i.kind === 'path' && !i.fill && i.stroke);
    expect(sides).toHaveLength(3);
    // The other three cells keep the outlined fill.
    expect(items.filter((i) => i.kind === 'path' && i.fill && i.stroke)).toHaveLength(3);
  });
});
