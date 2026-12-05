/**
 * Where text is on a slide: caret and selection rectangles of a laid-out
 * text box, and the nearest line for moving up and down. Positions are story
 * offsets; rectangles are in the element's own frame (before rotation).
 */

import type { LineLayout, RunLayout, TextMeasurer } from '@weldsuite/docs-engine';
import type { PlacedParagraph, TextBoxLayout } from '@weldsuite/slides-engine';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedLine {
  para: PlacedParagraph;
  line: LineLayout;
  top: number;
}

export function placedLines(layout: TextBoxLayout): PlacedLine[] {
  const out: PlacedLine[] = [];
  for (const para of layout.paragraphs) {
    let top = para.y;
    for (const block of para.layout.blocks) {
      if (block.kind !== 'lines') continue;
      for (const line of block.lines) {
        out.push({ para, line, top });
        top += line.height;
      }
    }
  }
  return out;
}

function runWidthTo(run: RunLayout, n: number, measurer: TextMeasurer): number {
  if (run.kind !== 'text' || run.text === undefined) return n <= 0 ? 0 : run.width;
  const text = run.text.slice(0, n);
  let w = measurer.measure(text, run.style.font) + (run.style.spacing ?? 0) * n;
  if (run.wordSpacing) for (let i = 0; i < text.length; i++) if (text.codePointAt(i) === 32) w += run.wordSpacing;
  return w;
}

/** x of a paragraph offset on a line, from the line's left edge. */
function lineX(line: LineLayout, off: number, measurer: TextMeasurer): number {
  for (const run of line.runs) {
    if (off <= run.start) return run.x;
    if (off < run.end) return run.x + runWidthTo(run, off - run.start, measurer);
  }
  const last = line.runs[line.runs.length - 1];
  if (!last) return 0;
  return last.kind === 'mark' || last.kind === 'break' ? last.x : last.x + last.width;
}

/** The line a story position is on (the later one at a soft wrap). */
function lineAt(layout: TextBoxLayout, pos: number): PlacedLine | null {
  const lines = placedLines(layout);
  let found: PlacedLine | null = null;
  for (const pl of lines) {
    const start = pl.para.start + pl.line.start;
    const end = pl.para.start + pl.line.end;
    if (pos >= start && pos < end) return pl;
    if (pos === end) found = pl;
  }
  return found ?? lines[lines.length - 1] ?? null;
}

export function caretRect(layout: TextBoxLayout, pos: number, measurer: TextMeasurer): Rect | null {
  const pl = lineAt(layout, pos);
  if (!pl) return null;
  return { x: pl.para.x + pl.line.x + lineX(pl.line, pos - pl.para.start, measurer), y: pl.top, w: 0, h: pl.line.height };
}

/** One rectangle per line the range touches. */
export function selectionRects(layout: TextBoxLayout, from: number, to: number, measurer: TextMeasurer): Rect[] {
  if (from >= to) return [];
  const out: Rect[] = [];
  for (const pl of placedLines(layout)) {
    const start = pl.para.start + pl.line.start;
    const end = pl.para.start + pl.line.end;
    if (to <= start || from >= end) continue;
    const a = lineX(pl.line, Math.max(from, start) - pl.para.start, measurer);
    let b = lineX(pl.line, Math.min(to, end) - pl.para.start, measurer);
    // A selection that runs past the line's end takes the paragraph break with it: a little extra.
    if (to >= end && b <= a) b = a + 4;
    out.push({ x: pl.para.x + pl.line.x + a, y: pl.top, w: Math.max(2, b - a), h: pl.line.height });
  }
  return out;
}

function offsetAtX(pl: PlacedLine, x: number, measurer: TextMeasurer): number {
  const local = x - pl.para.x - pl.line.x;
  const base = pl.para.start;
  for (const run of pl.line.runs) {
    if (local >= run.x + run.width) continue;
    if (local <= run.x || run.kind !== 'text' || run.text === undefined) return base + run.start;
    let n = 0;
    for (let i = 1; i <= run.text.length; i++) {
      const prev = runWidthTo(run, i - 1, measurer);
      const next = runWidthTo(run, i, measurer);
      if (run.x + (prev + next) / 2 > local) break;
      n = i;
    }
    return base + run.start + n;
  }
  const last = pl.line.runs.at(-1);
  if (last && (last.kind === 'mark' || last.kind === 'break')) return base + last.start;
  return base + pl.line.end;
}

/** The position one line up or down from `pos`, near the x it started from. */
export function verticalMove(layout: TextBoxLayout, pos: number, dir: 1 | -1, goalX: number | null, measurer: TextMeasurer): { pos: number; x: number } | null {
  const lines = placedLines(layout);
  const here = lineAt(layout, pos);
  if (!here) return null;
  const index = lines.indexOf(here);
  const x = goalX ?? here.para.x + here.line.x + lineX(here.line, pos - here.para.start, measurer);
  const target = lines[index + dir];
  if (!target) return { pos: dir < 0 ? 0 : (lines[lines.length - 1]?.para.end ?? pos), x };
  return { pos: offsetAtX(target, x, measurer), x };
}

/** The start or end of the line `pos` is on. */
export function lineEdge(layout: TextBoxLayout, pos: number, edge: 'start' | 'end'): number {
  const pl = lineAt(layout, pos);
  if (!pl) return pos;
  const start = pl.para.start + pl.line.start;
  const end = pl.para.start + pl.line.end;
  if (edge === 'start') return start;
  const lastKind = pl.line.runs.at(-1)?.kind;
  return Math.max(start, end - (lastKind === 'mark' || lastKind === 'break' ? 1 : 0));
}
