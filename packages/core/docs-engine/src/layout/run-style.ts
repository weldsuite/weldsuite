/**
 * Turns a character's direct style plus its paragraph's named style into
 * what layout and drawing need (a font, colours, decorations). Cached per
 * paragraph style and character style, so a long document resolves each
 * combination once.
 */

import type { DocModel } from '../model/document';
import { resolveText, type StyleSource } from '../model/resolve';
import type { ParaProps, TextStyle } from '../model/styles';
import type { RunStyle } from './types';

export const SCRIPT_SCALE = 0.65;

export class RunStyles {
  private readonly cache = new Map<string, RunStyle>();

  /**
   * `source`: where named styles come from (the document by default).
   * `finish`: a last change to every resolved style (WeldSlides resolves theme fonts there).
   */
  constructor(
    private readonly doc: DocModel,
    private readonly source: StyleSource = doc,
    private readonly finish: (style: RunStyle) => RunStyle = (style) => style,
  ) {}

  clear(): void {
    this.cache.clear();
  }

  /** Style of character style id `styleId` in a paragraph with (resolved or not) props `para`. */
  get(para: ParaProps, styleId: number): RunStyle {
    const key = `${para.style ?? ''}\u0000${styleId}`;
    let style = this.cache.get(key);
    if (!style) {
      style = this.finish(toRunStyle(this.source, para, this.doc.textStyles.get(styleId)));
      this.cache.set(key, style);
    }
    return style;
  }

  /** For a text style that is not in the document's table (list markers). */
  fromStyle(para: ParaProps, text: TextStyle): RunStyle {
    return this.finish(toRunStyle(this.source, para, text));
  }
}

function toRunStyle(source: StyleSource, para: ParaProps, direct: TextStyle): RunStyle {
  const t = resolveText(source, para, direct);
  let size = t.size;
  let baselineShift: number | undefined;
  if (t.script === 'super') {
    baselineShift = size * 0.33;
    size *= SCRIPT_SCALE;
  } else if (t.script === 'sub') {
    baselineShift = -size * 0.14;
    size *= SCRIPT_SCALE;
  }
  if (t.smallCaps) size *= 0.85;
  const style: RunStyle = {
    font: { family: t.font, size, bold: !!t.bold, italic: !!t.italic },
    color: t.color ?? '#000000',
  };
  if (t.highlight) style.highlight = t.highlight;
  if (t.underline) style.underline = true;
  if (t.strike) style.strike = true;
  if (baselineShift) style.baselineShift = baselineShift;
  if (t.link) style.link = t.link;
  if (t.suggestion) style.suggestion = t.suggestion;
  if (t.spacing) style.spacing = t.spacing;
  if (t.allCaps || t.smallCaps) style.caps = true;
  return style;
}

/**
 * Text as drawn: upper-cased for all caps and small caps. Characters whose
 * capital is longer (ß → SS, ﬁ → FI) stay as they are, so the drawn text
 * keeps one character per story position and carets stay in step.
 */
export function displayText(text: string, style: RunStyle): string {
  if (!style.caps) return text;
  let out = '';
  for (const ch of text) {
    const up = ch.toUpperCase();
    out += up.length === ch.length ? up : ch;
  }
  return out;
}
