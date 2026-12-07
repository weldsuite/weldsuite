/**
 * Find and replace, word count, and walking a document's stories in reading
 * order (body, the cells of its tables as they come, footnotes, then
 * headers and footers).
 */

import { OBJECT, PARA } from '../model/chars';
import type { DocModel } from '../model/document';
import { cellStoryId, footnoteStoryId, headerSection, type ObjectData } from '../model/objects';
import { BODY } from '../model/objects';
import { batch, type Op } from '../ops/types';
import { replaceRange } from './commands';

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** `query` is a regular expression. */
  regex?: boolean;
}

export interface Match {
  story: string;
  from: number;
  to: number;
}

/** Story ids in reading order. */
export function storiesInOrder(doc: DocModel): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const footnotes: string[] = [];
  const visit = (id: string) => {
    const story = doc.stories.get(id);
    if (!story || seen.has(id)) return;
    seen.add(id);
    out.push(id);
    story.forEachAttr(0, story.length, (pos, attr) => {
      if (story.charAt(pos) !== OBJECT) return;
      const obj = attr as ObjectData;
      if (obj.kind === 'table') {
        const t = doc.tables.get(obj.id);
        if (t) for (const r of t.rows) for (const c of t.cols) visit(cellStoryId(obj.id, r.id, c.id));
      } else if (obj.kind === 'footnote') footnotes.push(footnoteStoryId(obj.id));
    });
  };
  visit(BODY);
  for (const f of footnotes) visit(f);
  for (const id of [...doc.stories.keys()].sort()) if (headerSection(id)) visit(id);
  return out;
}

/** A RegExp for the query, or null when it is empty or not a valid expression. */
export function queryPattern(query: string, options: FindOptions = {}): RegExp | null {
  if (!query) return null;
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `gu${options.matchCase ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** Every match in the document, in reading order. Matches never span paragraphs or objects. */
export function findAll(doc: DocModel, query: string, options: FindOptions = {}, limit = 10_000): Match[] {
  const pattern = queryPattern(query, options);
  if (!pattern) return [];
  const out: Match[] = [];
  for (const id of storiesInOrder(doc)) {
    const text = doc.stories.get(id)!.text();
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
      if (m[0].length === 0) {
        pattern.lastIndex++;
        continue;
      }
      if (!m[0].includes(PARA) && !m[0].includes(OBJECT)) out.push({ story: id, from: m.index, to: m.index + m[0].length });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/**
 * The text a match is replaced with. For a regular expression, `$1`, `$&`,
 * `$<name>` and friends come from the match found in its full story text,
 * so lookarounds and anchors see the same context they matched in.
 */
export function replacementFor(doc: DocModel, query: string, options: FindOptions, match: Match, replacement: string): string {
  if (!options.regex) return replacement;
  const pattern = queryPattern(query, options);
  const story = doc.stories.get(match.story);
  if (!pattern || !story) return replacement;
  return expandAt(stickyPattern(pattern), story.text(), match.from, replacement);
}

/** The find pattern made sticky, to match again exactly where a match was found. */
function stickyPattern(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, `${pattern.flags.replace('g', '')}y`);
}

/** The replacement for the match at `from` of a story's full `text`, its `$` patterns expanded. */
function expandAt(sticky: RegExp, text: string, from: number, replacement: string): string {
  sticky.lastIndex = from;
  const m = sticky.exec(text);
  return m ? expandReplacement(replacement, m, text) : replacement;
}

/**
 * A `$` pattern of a replacement. For `$<name>` only its start: the name up to
 * the next `>` is read by `expandReplacement`, since a pattern spanning it
 * would rescan the rest of the text at every `$<` that has no `>` after it.
 */
const REPLACEMENT_TOKEN = /\$(\$|&|`|'|\d{1,2}|<)/g;

/** `String.prototype.replace`'s `$` patterns, for one match. */
function expandReplacement(replacement: string, m: RegExpExecArray, input: string): string {
  const tokens = new RegExp(REPLACEMENT_TOKEN);
  const closeFrom = firstFrom(replacement, '>');
  let out = '';
  let last = 0;
  for (let t = tokens.exec(replacement); t; t = tokens.exec(replacement)) {
    let end = tokens.lastIndex;
    let value: string;
    if (t[1] === '<') {
      const close = closeFrom(end);
      if (close === replacement.length) continue; // No `>`: the `$<` stays as written.
      value = m.groups?.[replacement.slice(end, close)] ?? '';
      end = close + 1;
      tokens.lastIndex = end;
    } else {
      value = patternValue(t[1]!, t[0], m, input);
    }
    out += replacement.slice(last, t.index) + value;
    last = end;
  }
  return out + replacement.slice(last);
}

/** What a `$` pattern other than `$<name>` (`token`, written `whole`) stands for, for match `m` of `input`. */
function patternValue(token: string, whole: string, m: RegExpExecArray, input: string): string {
  if (token === '$') return '$';
  if (token === '&') return m[0];
  if (token === '`') return input.slice(0, m.index);
  if (token === "'") return input.slice(m.index + m[0].length);
  const n = Number(token);
  return n > 0 && n < m.length ? (m[n] ?? '') : whole;
}

/**
 * The index of the first `char` in `text` at or after a position, or
 * `text.length` when there is none, for positions that only grow: found once
 * and reused while it lies ahead, so a scan that asks at every step stays
 * linear.
 */
function firstFrom(text: string, char: string): (from: number) => number {
  let found = -1;
  return (from) => {
    if (found < from) {
      const at = text.indexOf(char, from);
      found = at === -1 ? text.length : at;
    }
    return found;
  };
}

/**
 * One op replacing every match with `replacement` (for a regular
 * expression, `$1` and friends refer to its groups). Matches are replaced
 * last to first within each story, so earlier positions stay valid.
 */
export function replaceAll(doc: DocModel, query: string, replacement: string, options: FindOptions = {}): { op: Op; count: number } {
  const matches = findAll(doc, query, options);
  // Compiled once, and each story's text read once: per match, both would make this quadratic.
  const pattern = options.regex ? queryPattern(query, options) : null;
  const sticky = pattern ? stickyPattern(pattern) : null;
  const texts = new Map<string, string | null>();
  const textOf = (id: string): string | null => {
    if (!texts.has(id)) texts.set(id, doc.stories.get(id)?.text() ?? null);
    return texts.get(id)!;
  };
  const ops: Op[] = [];
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i]!;
    const text = sticky ? textOf(m.story) : null;
    const replaced = sticky && text !== null ? expandAt(sticky, text, m.from, replacement) : replacement;
    ops.push(replaceRange(doc, m.story, m.from, m.to, replaced));
  }
  return { op: batch(ops), count: matches.length };
}

const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

export interface DocumentStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  paragraphs: number;
}

/** Counts over text (body only unless `stories` says otherwise), as the word count dialog shows them. */
export function textStats(text: string): DocumentStats {
  const visible = text.replace(new RegExp(`[${OBJECT}]`, 'g'), '');
  const paragraphs = visible.split(PARA).filter((p) => p.trim().length > 0).length;
  const chars = visible.replace(new RegExp(PARA, 'g'), '');
  return {
    words: countWords(visible),
    characters: [...chars].length,
    charactersNoSpaces: [...chars.replace(/\s/g, '')].length,
    paragraphs,
  };
}
