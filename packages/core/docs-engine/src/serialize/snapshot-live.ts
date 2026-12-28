/**
 * A document as a file can hold it: every live block replaced by what it
 * showed at one moment (a link to the source, when it was taken, and a
 * table), and every record chip by its name. A file has no reader whose
 * access could be checked, so what goes in is what its maker may see.
 */

import { OBJECT, PARA, cleanStoryText } from '../model/chars';
import { ContentBuilder } from '../model/builder';
import type { Content } from '../model/content';
import { DocModel } from '../model/document';
import { newId } from '../model/ids';
import { isRecordChip, type ChipObject, type LiveObject, type ObjectData } from '../model/objects';
import type { ParaProps, TextStyle } from '../model/styles';
import { applyOp } from '../ops/apply';
import { DEFAULT_CELL_PADDING } from '../layout/table';
import { sectionAt } from '../editing/sections';
import { cellOf } from '../editing/tables';

/** What stands in for one live block. */
export interface LiveSnapshot {
  /** The source's name, or a sentence that says why there is no data. */
  title: string;
  /** Where the source opens. */
  href?: string;
  /** After the title: when the snapshot was taken, how many rows it left out. */
  details?: string;
  /** Below the title. */
  table?: { header: string[]; rows: string[][] };
}

export interface LiveSnapshotSource {
  chip: (chip: ChipObject) => string;
  /** Null leaves nothing in the block's place. */
  live: (live: LiveObject) => LiveSnapshot | null;
}

const TITLE_LINK: TextStyle = { bold: true };
const DETAILS: TextStyle = { size: 9, color: '#5f6368' };
const CELL: TextStyle = { size: 9 };
const HEADER_FILL = '#f1f3f4';
const BORDER = { width: 0.5, color: '#dadce0' };
const MIN_COLUMN = 24;

interface Found {
  story: string;
  pos: number;
  data: ChipObject | LiveObject;
}

function find(doc: DocModel): Found[] {
  const out: Found[] = [];
  for (const [id, story] of doc.stories) {
    story.forEachAttr(0, story.length, (pos, attr) => {
      if (story.charAt(pos) !== OBJECT) return;
      const data = attr as ObjectData;
      if (data.kind === 'live' || (data.kind === 'chip' && isRecordChip(data))) out.push({ story: id, pos, data });
    });
  }
  return out;
}

/** The record chips and live blocks of a document, in all of its stories. */
export function liveReferences(doc: DocModel): { chips: ChipObject[]; blocks: LiveObject[] } {
  const found = find(doc).map((f) => f.data);
  return {
    chips: found.filter((d): d is ChipObject => d.kind === 'chip'),
    blocks: found.filter((d): d is LiveObject => d.kind === 'live'),
  };
}

/** A copy of the document with `source`'s answers in it; the document itself when it holds nothing live. */
export function snapshotLive(doc: DocModel, source: LiveSnapshotSource, makeId: () => string = newId): DocModel {
  const found = find(doc);
  if (!found.length) return doc;
  const copy = DocModel.fromSnapshot(doc.toSnapshot());
  // Last first within a story, so the positions before stay right.
  for (const { story, pos, data } of found.reverse()) {
    if (data.kind === 'chip') applyOp(copy, { type: 'setObject', story, at: pos, patch: { label: source.chip(data) } });
    else replaceBlock(copy, story, pos, source.live(data), makeId);
  }
  return copy;
}

function replaceBlock(doc: DocModel, storyId: string, pos: number, snapshot: LiveSnapshot | null, makeId: () => string): void {
  const story = doc.stories.get(storyId)!;
  const before = pos > 0 && story.charAt(pos - 1) !== PARA;
  const after = story.charAt(pos + 1) !== PARA;
  // Text that was suggested stays suggested.
  const { suggestion } = doc.textStyles.get(story.styleAt(pos));
  const content = snapshot && blockContent(snapshot, { width: widthAt(doc, storyId, pos), before, after, suggestion, makeId });
  applyOp(doc, { type: 'delete', story: storyId, from: pos, to: pos + 1 });
  if (content) applyOp(doc, { type: 'insert', story: storyId, at: pos, content });
}

interface Place {
  width: number;
  /** Text of the same paragraph stands before it, after it. */
  before: boolean;
  after: boolean;
  suggestion: TextStyle['suggestion'];
  makeId: () => string;
}

function blockContent(snapshot: LiveSnapshot, { width, before, after, suggestion, makeId }: Place): Content {
  const b = new ContentBuilder(makeId);
  const mark: TextStyle = suggestion ? { suggestion } : {};
  if (before) b.endParagraph({}, mark);
  b.addText(oneLine(snapshot.title), { ...TITLE_LINK, ...mark, ...(snapshot.href ? { link: snapshot.href } : {}) });
  if (snapshot.details) b.addText(` · ${oneLine(snapshot.details)}`, { ...DETAILS, ...mark });
  const { table } = snapshot;
  if (table?.header.length) {
    b.endParagraph({ keepNext: true }, mark);
    const cols = table.header.length;
    const cells = (row: string[], header: boolean) =>
      table.header.map((_, i) => ({ content: cell(oneLine(row[i] ?? ''), header), ...(header ? { props: { background: HEADER_FILL } } : {}) }));
    b.addTable([cells(table.header, true), ...table.rows.map((row) => cells(row, false))], {
      widths: table.header.map(() => Math.max(MIN_COLUMN, Math.round((width / cols) * 100) / 100)),
      props: { border: BORDER },
      headerRows: 1,
    });
  }
  if (after) b.endParagraph({}, mark);
  return b.build();
}

const CELL_PARA: ParaProps = { spaceBefore: 0, spaceAfter: 0, lineHeight: 1 };

function cell(text: string, header: boolean): Content {
  return new ContentBuilder().addText(text, header ? { ...CELL, bold: true } : CELL).endParagraph(CELL_PARA, CELL).build();
}

/** Line breaks and what a story may not hold have no place in a cell or a title. */
function oneLine(text: string): string {
  return cleanStoryText(text.replaceAll(/\s+/g, ' ')).trim();
}

/** The room a table has where the block stands. */
function widthAt(doc: DocModel, storyId: string, pos: number): number {
  const at = cellOf(doc, storyId);
  if (at) {
    const col = doc.tables.get(at.tableId)?.cols[at.col];
    if (col) return Math.max(MIN_COLUMN, col.width - 2 * DEFAULT_CELL_PADDING);
  }
  const s = sectionAt(doc, storyId, pos).props;
  const columns = s.columns ?? 1;
  return Math.max(72, (s.pageWidth - s.marginLeft - s.marginRight - (columns - 1) * (s.columnGap ?? 36)) / columns);
}
