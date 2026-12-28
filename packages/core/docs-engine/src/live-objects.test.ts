import { openZip } from '@weldsuite/zip-xml';
import { describe, expect, it } from 'vitest';
import { caretAt, deleteBackward, insertObject } from './editing/commands';
import { insertTable } from './editing/tables';
import { writeDocx } from './files/docx';
import { exportPdf } from './files/pdf';
import { pageDisplay } from './layout/display';
import { DocLayout } from './layout/document-layout';
import { MetricsMeasurer } from './layout/measure';
import { ContentBuilder } from './model/builder';
import { DocModel } from './model/document';
import { freshIds } from './model/ids';
import { BODY, footnoteStoryId, type ChipObject, type LiveObject } from './model/objects';
import { applyOp } from './ops/apply';
import { isObjectData, isWellFormedOp } from './ops/shape';
import { validateOp } from './ops/validate';
import { toBlocks } from './serialize/blocks';
import { fromHtml } from './serialize/html-read';
import { toHtml } from './serialize/html-write';
import { liveReferences, snapshotLive, type LiveSnapshot } from './serialize/snapshot-live';
import { toPlainText } from './serialize/text';
import { counterIds, snapshotKey } from './test-support';

const SOURCE = '{"kind":"crm_list","listId":"lst_1"}';
const chip: ChipObject = { kind: 'chip', type: 'task', ref: 'tsk_1', label: '' };
const live = (id = 'l1'): LiveObject => ({ kind: 'live', id, type: 'crmList', source: SOURCE, height: 120 });

function docOf(build: (b: ContentBuilder) => void): DocModel {
  const doc = DocModel.create();
  const b = new ContentBuilder();
  build(b);
  applyOp(doc, { type: 'insert', story: BODY, at: 0, content: b.build() });
  return doc;
}

function drawn(doc: DocModel, chipText?: (c: ChipObject) => string | null) {
  const dl = new DocLayout(doc, { measurer: new MetricsMeasurer(), ...(chipText ? { chipText } : {}) });
  return dl.update().flatMap((p) => pageDisplay(dl, p));
}

const textOf = (doc: DocModel) => toPlainText({ content: doc.extract(BODY, 0, doc.body.length), lists: doc.lists, styles: doc.styles });
const answer: LiveSnapshot = {
  title: 'Prospects',
  href: 'https://example.com/list',
  details: 'Snapshot of 1 March',
  table: { header: ['Name', 'City'], rows: [['Acme\nBV', 'Gent'], ['Globex']] },
};
const source = { chip: () => 'Call Acme · open', live: () => answer };

describe('a live block', () => {
  it('stands on its own line, as wide as the column', () => {
    const doc = docOf((b) => b.addText('Above').addObject(live()).addText('below').endParagraph());
    const items = drawn(doc);
    const box = items.find((i) => i.kind === 'live')!;
    const { section } = doc.props;
    expect(box).toMatchObject({ x: section.marginLeft, height: 120, story: BODY, pos: 5 });
    expect(box.kind === 'live' && box.width).toBeCloseTo(section.pageWidth - section.marginLeft - section.marginRight, 1);
    const lines = items.flatMap((i) => (i.kind === 'text' ? [[i.text, i.baseline] as const] : []));
    const top = box.kind === 'live' ? box.y : 0;
    expect(lines.find(([t]) => t === 'Above')![1]).toBeLessThan(top);
    expect(lines.find(([t]) => t === 'below')![1]).toBeGreaterThan(top + 120);
  });

  it('takes as much room whatever the line spacing', () => {
    const nextLine = (lineHeight: number) => {
      const doc = docOf((b) => b.addObject(live()).endParagraph({ lineHeight }).addText('Under').endParagraph());
      return drawn(doc).flatMap((i) => (i.kind === 'text' ? [i.baseline] : []))[0];
    };
    expect(nextLine(1)).toBeGreaterThan(120);
    expect(nextLine(3)).toBe(nextLine(1));
  });

  it('leaves no empty line under it in a paragraph of its own', () => {
    const doc = docOf((b) => b.addObject(live()).endParagraph().addText('Next').endParagraph());
    const items = drawn(doc);
    const box = items.find((i) => i.kind === 'live')!;
    const next = items.find((i) => i.kind === 'text')!;
    expect(next.kind === 'text' && box.kind === 'live' && next.baseline - next.ascent - (box.y + box.height)).toBeLessThan(16);
  });

  it('is selected before Backspace deletes it', () => {
    const doc = docOf((b) => b.addObject(live()).endParagraph());
    const edit = deleteBackward(doc, caretAt(BODY, 1));
    expect(edit.selection).toEqual({ story: BODY, anchor: 1, head: 0 });
  });

  it('is checked when it arrives from outside', () => {
    expect(isObjectData(live())).toBe(true);
    expect(isObjectData({ ...live(), source: '' })).toBe(true);
    expect(isObjectData({ ...live(), type: 'secret' })).toBe(false);
    expect(isObjectData({ ...live(), source: 'x'.repeat(1001) })).toBe(false);
    expect(isObjectData({ ...live(), rows: [] })).toBe(false);
    const doc = docOf((b) => b.addObject(live()).addObject(chip).endParagraph());
    const patch = (at: number, p: object) => {
      const op = { type: 'setObject', story: BODY, at, patch: p };
      return isWellFormedOp(op) ? validateOp(doc, op as never) : 'malformed';
    };
    expect(patch(0, { source: SOURCE, height: 200 })).toBeNull();
    expect(patch(0, { source: null })).toBe('source is required');
    expect(patch(0, { type: 'panelChart' })).toBe('a live has no type');
    // A chip's type still changes to any kind.
    expect(patch(1, { type: 'company', ref: 'cmp_1' })).toBeNull();
  });

  it('gets a fresh id in a copy', () => {
    const copy = freshIds({ text: '￼', objects: [[0, live()]] }, counterIds('n'));
    expect(copy.objects![0]![1]).toMatchObject({ kind: 'live', source: SOURCE });
    expect((copy.objects![0]![1] as LiveObject).id).not.toBe('l1');
  });

  it('survives a copy as HTML, which holds the reference and no names', () => {
    const doc = docOf((b) => b.addObject(live()).endParagraph().addObject(chip).endParagraph());
    const html = toHtml({ content: snapshotLive(doc, { ...source, live: () => null }).extract(BODY, 0, 3), lists: doc.lists, styles: doc.styles });
    expect(html).toContain('Call Acme · open');
    const back = fromHtml(toHtml({ content: doc.extract(BODY, 0, 4), lists: doc.lists, styles: doc.styles }), { makeId: counterIds('h') }).content.objects!.map(([, o]) => o);
    expect(back).toEqual([{ ...live(), id: expect.any(String) }, chip]);
    // The name a chip was pasted with is not kept.
    const pasted = fromHtml(html).content.objects!.map(([, o]) => o);
    expect(pasted).toEqual([chip]);
  });
});

describe('a record chip', () => {
  it('shows what the reader may see, and follows a new answer', () => {
    const doc = DocModel.create();
    applyOp(doc, insertObject(doc, caretAt(BODY, 0), chip).op);
    let name = 'Call Acme';
    const dl = new DocLayout(doc, { measurer: new MetricsMeasurer(), chipText: () => name });
    const shown = () => pageDisplay(dl, dl.update()[0]!).find((i) => i.kind === 'text' && i.chip);
    const first = shown()!;
    expect(first).toMatchObject({ text: 'Call Acme', chip });
    name = 'Call Acme Industries';
    dl.invalidateAll();
    const second = shown()!;
    expect(second).toMatchObject({ text: 'Call Acme Industries' });
    expect((second as { width: number }).width).toBeGreaterThan((first as { width: number }).width);
  });

  it('shows its stored text without an answer', () => {
    const doc = docOf((b) => b.addObject({ kind: 'chip', type: 'date', ref: '2026-03-01', label: '1 March' }).endParagraph());
    expect(drawn(doc, () => null).some((i) => i.kind === 'text' && i.text === '1 March')).toBe(true);
  });
});

describe('snapshotLive', () => {
  it('is the document itself when nothing in it is live', () => {
    const doc = docOf((b) => b.addText('Plain').endParagraph());
    expect(snapshotLive(doc, source)).toBe(doc);
  });

  it('puts a link, the moment and a table in place of a block, and leaves the document alone', () => {
    const doc = docOf((b) => b.addText('Task ').addObject(chip).endParagraph().addObject(live()).endParagraph().addText('End').endParagraph());
    const before = snapshotKey(doc);
    const file = snapshotLive(doc, source, counterIds('s'));
    expect(snapshotKey(doc)).toBe(before);
    expect(liveReferences(file).blocks).toEqual([]);
    expect(textOf(file)).toBe('Task Call Acme · open\nProspects · Snapshot of 1 March\nName\tCity\nAcme BV\tGent\nGlobex\t\nEnd\n');
    const table = toBlocks(file.extract(BODY, 0, file.body.length)).blocks.find((b) => b.type === 'table')!;
    expect(table.type === 'table' && table.data.rows.map((r) => !!r.header)).toEqual([true, false, false]);
  });

  it('keeps text around a block in paragraphs of its own', () => {
    const doc = docOf((b) => b.addText('Before').addObject(live()).addText('after').endParagraph());
    expect(textOf(snapshotLive(doc, { ...source, live: () => ({ title: 'No access' }) }))).toBe('Before\nNo access\nafter\n');
  });

  it('reaches cells and footnotes', () => {
    const doc = docOf((b) => b.addText('T').endParagraph());
    applyOp(doc, insertTable(doc, caretAt(BODY, 0), 1, 2, counterIds('t')).op);
    const cell = [...doc.stories.keys()].find((id) => id.startsWith('cell:'))!;
    applyOp(doc, { type: 'insert', story: cell, at: 0, content: { text: '￼', objects: [[0, live()]] } });
    applyOp(doc, { type: 'insert', story: BODY, at: 0, content: { text: '￼', objects: [[0, { kind: 'footnote', id: 'f' }]], stories: { [footnoteStoryId('f')]: { text: '￼\n', objects: [[0, chip]] } } } });
    expect(liveReferences(doc)).toEqual({ chips: [chip], blocks: [live()] });
    const text = textOf(snapshotLive(doc, source, counterIds('s')));
    expect(text).toContain('Prospects');
    expect(text).toContain('[1] Call Acme · open');
  });

  it('is what the .docx and the PDF hold', async () => {
    const doc = docOf((b) => b.addObject(chip).endParagraph().addObject(live()).endParagraph());
    const file = snapshotLive(doc, source, counterIds('s'));
    const zip = openZip(await writeDocx(file, { title: 'T' }));
    const xml = await zip.readText('word/document.xml');
    for (const text of ['Call Acme · open', 'Prospects', 'Snapshot of 1 March', 'Gent', '<w:tblHeader']) expect(xml).toContain(text);
    expect(drawn(file).some((i) => i.kind === 'live')).toBe(false);
    expect((await exportPdf(file, { title: 'T' })).byteLength).toBeGreaterThan(500);
  });
});
