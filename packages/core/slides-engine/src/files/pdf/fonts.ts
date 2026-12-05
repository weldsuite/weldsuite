/**
 * Fonts of a deck's PDF. Latin text uses the standard 14 fonts, whose
 * widths the built-in measurer uses, so nothing has to be embedded. When the
 * caller can supply TrueType files (`fonts`), the deck's own typefaces are
 * embedded as subsets and the slides are laid out with their real advance
 * widths; characters a font lacks fall back to the `'fallback'` font, then
 * to the standard fonts, then to '?'.
 */

import {
  EmbeddedFont,
  FIRST_CHAR,
  LAST_CHAR,
  MetricsMeasurer,
  name,
  num,
  parseTrueType,
  ref,
  roundWidth,
  standardWidths,
  type FontMetrics,
  type FontSpec,
  type PdfWriter,
  type StandardFontName,
  type TextMeasurer,
  type TrueTypeFont,
} from '@weldsuite/docs-engine';

/** A TrueType file for a family and style, or null to use the standard fonts. */
export type PdfFontSource = (family: string, bold: boolean, italic: boolean) => Promise<Uint8Array | null>;

function styleKey(family: string, bold: boolean, italic: boolean): string {
  return `${bold ? 'b' : ''}${italic ? 'i' : ''}|${family.toLowerCase()}`;
}

export class PdfFonts {
  private readonly standard = new Map<StandardFontName, string>();
  private readonly widthCache = new Map<StandardFontName, number[]>();
  /** Parsed fonts by style key; null when the source had none. */
  private readonly loaded = new Map<string, TrueTypeFont | null>();
  /** Embedded fonts by the bytes' parsed font, so one file under two names embeds once. */
  private readonly embeddedByFont = new Map<TrueTypeFont, EmbeddedFont>();
  readonly metrics = new MetricsMeasurer();

  constructor(
    private readonly pdf: PdfWriter,
    private readonly source?: PdfFontSource,
  ) {}

  /** Loads the TrueType fonts for these styles (and the fallback font); true when any was found. */
  async preload(specs: Iterable<Pick<FontSpec, 'family' | 'bold' | 'italic'>>, fallback: boolean): Promise<boolean> {
    if (!this.source) return false;
    const wanted = new Map<string, [string, boolean, boolean]>();
    for (const s of specs) wanted.set(styleKey(s.family, s.bold, s.italic), [s.family, s.bold, s.italic]);
    if (fallback) {
      for (const [, bold, italic] of [...wanted.values()]) wanted.set(styleKey('fallback', bold, italic), ['fallback', bold, italic]);
      wanted.set(styleKey('fallback', false, false), ['fallback', false, false]);
    }
    let any = false;
    for (const [key, [family, bold, italic]] of wanted) {
      if (this.loaded.has(key)) {
        any ||= this.loaded.get(key) !== null;
        continue;
      }
      let font: TrueTypeFont | null = null;
      try {
        const bytes = await this.source(family, bold, italic);
        font = bytes ? parseTrueType(bytes) : null;
      } catch {
        font = null;
      }
      this.loaded.set(key, font);
      any ||= font !== null;
    }
    return any;
  }

  /** The TrueType font loaded for a style, if any. */
  trueType(family: string, bold: boolean, italic: boolean): TrueTypeFont | null {
    return this.loaded.get(styleKey(family, bold, italic)) ?? null;
  }

  /** The embedded font for a style (created on first use), or null when none was loaded. */
  embedded(family: string, bold: boolean, italic: boolean): EmbeddedFont | null {
    const font = this.trueType(family, bold, italic);
    if (!font) return null;
    let e = this.embeddedByFont.get(font);
    if (!e) {
      e = new EmbeddedFont(font, `E${this.embeddedByFont.size + 1}`, this.pdf);
      this.embeddedByFont.set(font, e);
    }
    return e;
  }

  standardResource(font: StandardFontName): string {
    let res = this.standard.get(font);
    if (!res) {
      res = `F${this.standard.size + 1}`;
      this.standard.set(font, res);
    }
    return res;
  }

  widths(font: StandardFontName): number[] {
    let w = this.widthCache.get(font);
    if (!w) {
      w = standardWidths(font, this.metrics);
      this.widthCache.set(font, w);
    }
    return w;
  }

  /** Measures with the loaded TrueType fonts where there are some, and the built-in metrics elsewhere. */
  measurer(): TextMeasurer {
    return new TrueTypeMeasurer(this, this.metrics);
  }

  /** Writes the fonts used; their `/Font` resource entries. */
  async write(): Promise<string[]> {
    const out: string[] = [];
    for (const [font, res] of this.standard) {
      const widths = this.widths(font).map((w) => num(roundWidth(w)));
      const n = this.pdf.add(`<< /Type /Font /Subtype /Type1 /BaseFont ${name(font)} /Encoding /WinAnsiEncoding /FirstChar ${FIRST_CHAR} /LastChar ${LAST_CHAR} /Widths [${widths.join(' ')}] >>`);
      out.push(`/${res} ${ref(n)}`);
    }
    for (const font of this.embeddedByFont.values()) {
      // A font created but never given a glyph still owns its reserved object.
      if (font.subset.size <= 1) {
        this.pdf.set(font.n, 'null');
        continue;
      }
      await font.write(this.pdf);
      out.push(`/${font.resource} ${ref(font.n)}`);
    }
    return out;
  }
}

/** Advance widths from the loaded TrueType fonts; characters they lack, and other fonts, by the built-in metrics. */
class TrueTypeMeasurer implements TextMeasurer {
  constructor(
    private readonly fonts: PdfFonts,
    private readonly fallback: TextMeasurer,
  ) {}

  measure(text: string, font: FontSpec): number {
    const tt = this.fonts.trueType(font.family, font.bold, font.italic);
    if (!tt) return this.fallback.measure(text, font);
    let w = 0;
    for (const ch of text) {
      const gid = tt.glyphIndex(ch.codePointAt(0)!);
      w += gid ? (tt.advance(gid) / tt.unitsPerEm) * font.size : this.fallback.measure(ch, font);
    }
    return w;
  }

  metrics(font: FontSpec): FontMetrics {
    const tt = this.fonts.trueType(font.family, font.bold, font.italic);
    if (!tt || !tt.ascent) return this.fallback.metrics(font);
    return { ascent: (tt.ascent / tt.unitsPerEm) * font.size, descent: (Math.abs(tt.descent) / tt.unitsPerEm) * font.size };
  }
}
