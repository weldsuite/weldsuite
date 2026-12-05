/**
 * A deck as a PDF: one page per slide, notes pages (the slide above its
 * speaker notes), or handouts (2, 3, 4, 6 or 9 slides per page; three per
 * page leaves ruled lines for notes beside each slide). Hidden slides are
 * left out unless asked for. Every slide is painted from the same display
 * list the editor draws, on WeldDocs' PDF writer.
 *
 * Text uses the standard PDF fonts unless `fonts` supplies the deck's
 * typefaces, which are then embedded as subsets and the slides laid out
 * with their widths. In slide pages, web and mail links and jumps to other
 * slides become link annotations, and each slide gets a bookmark.
 */

import { ContentStream, PdfWriter, latin1, literal, num, pdfDate, ref, textString, type FontSpec, type TextMeasurer } from '@weldsuite/docs-engine';
import { buildSlideDisplay, paragraphTextItems, type DisplayEnv, type DisplayItem, type Matrix, type SlideDisplay } from '../../display/display';
import { BODY_FONT } from '../../model/defaults';
import { notesStoryId, type Presentation } from '../../model/presentation';
import type { LevelStyle, SlideNode } from '../../model/types';
import { colorContext, ownerChain } from '../../resolve/inherit';
import { layoutStoryParagraphs, textStyleKit, type PlacedParagraph } from '../../layout/text';
import { outline } from '../../server/audience';
import { PdfFonts, type PdfFontSource } from './fonts';
import { IDENTITY, SlidePainter, pdfMatrix, uriBytes, type PdfImageSource } from './painter';

export type PdfMode = 'slides' | 'notes' | 'handouts';
export type HandoutsPerPage = 2 | 3 | 4 | 6 | 9;

export interface WritePdfOptions {
  /** One page per slide (default), notes pages, or handouts. */
  mode?: PdfMode;
  /** Handouts: slides per page (default 6). */
  perPage?: HandoutsPerPage;
  /** Include hidden slides (default false). */
  hidden?: boolean;
  /** Fetches a picture's bytes (`drive:<id>` and addresses; `data:` URLs need nothing). PNG and JPEG are drawn, others as a grey box. */
  images?: PdfImageSource;
  /** Document title (info dictionary, window title). */
  title?: string;
  /** TrueType files of the deck's typefaces, embedded as subsets; asked for `'fallback'` for characters a font lacks. */
  fonts?: PdfFontSource;
  /** Paper of notes pages and handouts (default A4). */
  paper?: 'a4' | 'letter';
  /** Creation date and what date fields show (default now). */
  date?: Date;
  /** Language of the deck (catalog /Lang, date fields). */
  locale?: string;
}

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGIN = 54;
const HANDOUT_MARGIN = 36;
const HANDOUT_GAP = 18;
const FRAME: [number, number, number] = [0.6, 0.62, 0.66];
const RULE: [number, number, number] = [0.8, 0.82, 0.85];
const LABEL_COLOR = '#6b7280';
const LABEL_FONT: FontSpec = { family: 'Helvetica', size: 9, bold: false, italic: false };
const NOTES_SIZE = 12;

/** Columns and rows of a handout page; three per page puts the slides in the left half. */
const GRID: Record<HandoutsPerPage, [cols: number, rows: number]> = { 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 9: [3, 3] };

type Box = { x: number; y: number; w: number; h: number };

/** Every font a display list's text uses. */
function fontsOf(items: readonly DisplayItem[], out: FontSpec[]): boolean {
  let wide = false;
  for (const item of items) {
    if (item.kind === 'text') {
      out.push(item.font);
      // Characters outside WinAnsi ask for the fallback font as well.
      if (/[^\u0000-ÿ–-™ŒœŠšŸŽžƒˆ˜]/.test(item.text)) wide = true;
    } else if (item.kind === 'group') wide = fontsOf(item.items, out) || wide;
  }
  return wide;
}

interface Prepared {
  slide: SlideNode;
  number: number;
  display: SlideDisplay;
  notes: DisplayItem[];
  notesHeight: number;
}

class DeckPdf {
  private readonly pdf = new PdfWriter();
  private readonly catalog: number;
  private readonly pagesRef: number;
  private readonly resources: number;
  private readonly fonts: PdfFonts;
  private measurer: TextMeasurer;
  private painter!: SlidePainter;
  private readonly pageRefs: number[] = [];
  private readonly date: Date;
  private readonly dateText: string;

  constructor(
    private readonly p: Presentation,
    private readonly options: WritePdfOptions,
  ) {
    this.catalog = this.pdf.alloc();
    this.pagesRef = this.pdf.alloc();
    this.resources = this.pdf.alloc();
    this.fonts = new PdfFonts(this.pdf, options.fonts);
    this.measurer = this.fonts.metrics;
    this.date = options.date ?? new Date();
    let text = '';
    try {
      text = new Intl.DateTimeFormat(options.locale, { dateStyle: 'long' }).format(this.date);
    } catch {
      text = this.date.toISOString().slice(0, 10);
    }
    this.dateText = text;
  }

  private get mode(): PdfMode {
    return this.options.mode ?? 'slides';
  }

  private paper(): readonly [number, number] {
    return PAPER[this.options.paper ?? 'a4'];
  }

  private prepare(slides: SlideNode[]): Prepared[] {
    const notesWidth = this.paper()[0] - MARGIN * 2;
    return slides.map((slide) => {
      const number = this.p.slideNumber(slide.id);
      const env: DisplayEnv = { measurer: this.measurer, mode: 'export', slideNumber: number, date: this.dateText };
      const display = buildSlideDisplay(this.p, slide.id, env);
      const notes: DisplayItem[] = [];
      let notesHeight = 0;
      if (this.mode === 'notes') {
        const story = this.p.text.story(notesStoryId(slide.id));
        if (story && story.length > 1) {
          const theme = ownerChain(this.p, slide.id).theme;
          const levels: LevelStyle[] = Array.from({ length: 9 }, (_, i) => ({
            text: { font: BODY_FONT, size: NOTES_SIZE },
            color: { rgb: '1F2937' },
            para: { spaceAfter: 4, indentLeft: i * 18 },
          }));
          const kit = textStyleKit(this.p.text, levels, colorContext(this.p, slide.id), theme);
          const laid = layoutStoryParagraphs({ doc: this.p.text, story, width: notesWidth, kit, env });
          const placed: PlacedParagraph[] = laid.paragraphs.map((pp) => ({ ...pp, x: 0, column: 0 }));
          paragraphTextItems(placed, 0, 0, number, env, notes);
          notesHeight = laid.height;
        }
      }
      return { slide, number, display, notes, notesHeight };
    });
  }

  async write(): Promise<Uint8Array> {
    const slides = this.p.slides().filter((s) => this.options.hidden || !s.hidden);
    let prepared = this.prepare(slides);
    if (this.options.fonts) {
      const specs: FontSpec[] = [LABEL_FONT];
      let wide = false;
      for (const s of prepared) {
        wide = fontsOf(s.display.items, specs) || wide;
        wide = fontsOf(s.notes, specs) || wide;
      }
      if (await this.fonts.preload(specs, wide)) {
        this.measurer = this.fonts.measurer();
        prepared = this.prepare(slides);
      }
    }
    this.painter = new SlidePainter(this.pdf, this.resources, this.fonts, this.measurer, this.options.images);

    if (this.mode === 'notes') await this.notesPages(prepared);
    else if (this.mode === 'handouts') await this.handoutPages(prepared);
    else await this.slidePages(prepared);
    if (!this.pageRefs.length) {
      // A PDF needs a page: a deck with nothing to show gets one blank page.
      const [w, h] = this.mode === 'slides' ? [this.p.props.width, this.p.props.height] : this.paper();
      await this.page(w, h, new ContentStream(h), []);
    }

    const fonts = await this.fonts.write();
    const g = this.painter.graphics.entries();
    const xobjects = this.painter.xobjects();
    this.pdf.set(
      this.resources,
      `<< /ProcSet [/PDF /Text /ImageB /ImageC] /Font << ${fonts.join(' ')} >>` +
        (g.extGState.length ? ` /ExtGState << ${g.extGState.join(' ')} >>` : '') +
        (g.shading.length ? ` /Shading << ${g.shading.join(' ')} >>` : '') +
        (xobjects.length ? ` /XObject << ${xobjects.join(' ')} >>` : '') +
        ' >>',
    );
    this.pdf.set(this.pagesRef, `<< /Type /Pages /Kids [${this.pageRefs.map(ref).join(' ')}] /Count ${this.pageRefs.length} >>`);
    const outlines = this.mode === 'slides' ? this.bookmarks(prepared) : null;

    const { title, locale } = this.options;
    let info = `/Producer (WeldSlides) /Creator (WeldSlides) /CreationDate ${literal(pdfDate(this.date))} /ModDate ${literal(pdfDate(this.date))}`;
    if (title) info += ` /Title ${textString(title)}`;
    const infoRef = this.pdf.add(`<< ${info} >>`);
    let cat = `/Type /Catalog /Pages ${ref(this.pagesRef)}`;
    if (outlines) cat += ` /Outlines ${ref(outlines)}`;
    if (locale) cat += ` /Lang ${textString(locale)}`;
    if (title) cat += ' /ViewerPreferences << /DisplayDocTitle true >>';
    this.pdf.set(this.catalog, `<< ${cat} >>`);
    return this.pdf.finish(this.catalog, infoRef);
  }

  private async page(width: number, height: number, content: ContentStream, annots: string[], n = this.pdf.alloc()): Promise<number> {
    const contents = await this.pdf.stream('', latin1(content.text));
    const annotRefs = annots.map((a) => this.pdf.add(a));
    this.pdf.set(
      n,
      `<< /Type /Page /Parent ${ref(this.pagesRef)} /MediaBox [0 0 ${num(width)} ${num(height)}] /Resources ${ref(this.resources)} /Contents ${ref(contents)}` +
        (annotRefs.length ? ` /Annots [${annotRefs.map(ref).join(' ')}]` : '') +
        ' >>',
    );
    this.pageRefs.push(n);
    return n;
  }

  // ---------------------------------------------------------------- slides

  private async slidePages(slides: Prepared[]): Promise<void> {
    const { width, height } = this.p.props;
    // Page numbers up front: a link may jump to a slide not written yet.
    const refs = slides.map(() => this.pdf.alloc());
    const pageOf = new Map(slides.map((s, i) => [s.slide.id, i]));
    for (const [i, s] of slides.entries()) {
      const c = new ContentStream(height);
      this.painter.beginPage(height);
      this.painter.linkAction = (link) => this.linkAction(link, i, refs, pageOf, height);
      await this.painter.draw(c, s.display.items, IDENTITY);
      await this.page(width, height, c, this.painter.endPage(), refs[i]);
    }
  }

  /** A link's PDF action: a web or mail address, or a jump to another slide's page. */
  private linkAction(link: string, index: number, refs: number[], pageOf: Map<string, number>, height: number): string | null {
    if (/^(https?:|mailto:)/i.test(link)) return `<< /S /URI /URI ${literal(uriBytes(link))} >>`;
    let target: number | undefined;
    if (link === 'next') target = index + 1;
    else if (link === 'prev') target = index - 1;
    else if (link === 'first') target = 0;
    else if (link === 'last') target = refs.length - 1;
    else if (link.startsWith('slide:')) target = pageOf.get(link.slice('slide:'.length));
    if (target === undefined || target < 0 || target >= refs.length) return null;
    return `<< /S /GoTo /D [${ref(refs[target]!)} /XYZ 0 ${num(height)} null] >>`;
  }

  /** A flat bookmark per slide: its number and title. */
  private bookmarks(slides: Prepared[]): number | null {
    if (!slides.length || this.pageRefs.length !== slides.length) return null;
    const titles = new Map(outline(this.p).map((o) => [o.id, o.title.replace(/\s+/g, ' ').trim().slice(0, 250)]));
    const root = this.pdf.alloc();
    const ids = slides.map(() => this.pdf.alloc());
    slides.forEach((s, i) => {
      const title = titles.get(s.slide.id);
      let dict = `/Title ${textString(title ? `${s.number}. ${title}` : String(s.number))} /Parent ${ref(root)} /Dest [${ref(this.pageRefs[i]!)} /Fit]`;
      if (i > 0) dict += ` /Prev ${ref(ids[i - 1]!)}`;
      if (i < ids.length - 1) dict += ` /Next ${ref(ids[i + 1]!)}`;
      this.pdf.set(ids[i]!, `<< ${dict} >>`);
    });
    this.pdf.set(root, `<< /Type /Outlines /First ${ref(ids[0]!)} /Last ${ref(ids[ids.length - 1]!)} /Count ${ids.length} >>`);
    return root;
  }

  // ---------------------------------------------------------------- placing slides on paper

  /** Draws a slide scaled into `box` (which has the slide's aspect ratio), clipped to the slide, with a thin frame. */
  private async placeSlide(c: ContentStream, s: Prepared, box: Box): Promise<void> {
    const { width, height } = s.display;
    const scale = box.w / width;
    const inner = new ContentStream(height);
    inner.op(`0 0 ${num(width)} ${num(height)} re W n`);
    this.painter.linkAction = (link) => (/^(https?:|mailto:)/i.test(link) ? `<< /S /URI /URI ${literal(uriBytes(link))} >>` : null);
    await this.painter.draw(inner, s.display.items, [scale, 0, 0, scale, box.x, box.y]);
    c.op(`q ${num(scale)} 0 0 ${num(scale)} ${num(box.x)} ${num(c.y(box.y + box.h))} cm`);
    c.op(inner.text);
    c.op('Q');
    c.strokeRect(box.x, box.y, box.w, box.h, FRAME, 0.75);
  }

  /** The largest box with the slide's aspect ratio inside `cell`, centred horizontally and at the top. */
  private fit(cell: Box): Box {
    const ratio = this.p.props.height / this.p.props.width;
    let w = cell.w;
    let h = w * ratio;
    if (h > cell.h) {
      h = cell.h;
      w = h / ratio;
    }
    return { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h };
  }

  private label(c: ContentStream, text: string, x: number, y: number, align: 'center' | 'right'): void {
    const width = this.measurer.measure(text, LABEL_FONT);
    this.painter.text(c, { kind: 'text', x: align === 'center' ? x - width / 2 : x - width, y, text, font: LABEL_FONT, color: LABEL_COLOR, width });
  }

  // ---------------------------------------------------------------- notes pages

  private async notesPages(slides: Prepared[]): Promise<void> {
    const [pw, ph] = this.paper();
    const slideBox = this.fit({ x: MARGIN, y: MARGIN, w: pw - MARGIN * 2, h: (ph - MARGIN * 2) / 2 });
    const textTop = slideBox.y + slideBox.h + 24;
    const bottom = ph - MARGIN;
    for (const s of slides) {
      let c = new ContentStream(ph);
      this.painter.beginPage(ph);
      await this.placeSlide(c, s, slideBox);
      // Notes run on to more pages when they are longer than the space under the slide.
      const lines = new Map<number, DisplayItem[]>();
      for (const item of s.notes) {
        const y = item.kind === 'text' ? item.y : item.kind === 'path' ? item.box.y + item.box.h : 0;
        const key = Math.round(y * 100) / 100;
        lines.set(key, [...(lines.get(key) ?? []), item]);
      }
      let offset = textTop;
      let pageTop = textTop;
      for (const baseline of [...lines.keys()].sort((a, b) => a - b)) {
        const items = lines.get(baseline)!;
        const size = Math.max(...items.map((i) => (i.kind === 'text' ? i.font.size : NOTES_SIZE)));
        if (offset + baseline + size * 0.3 > bottom && offset + baseline - size > pageTop) {
          this.label(c, String(s.number), pw - MARGIN, ph - MARGIN / 2, 'right');
          await this.page(pw, ph, c, this.painter.endPage());
          c = new ContentStream(ph);
          this.painter.beginPage(ph);
          pageTop = MARGIN;
          offset = MARGIN + size - baseline;
        }
        const at: Matrix = [1, 0, 0, 1, MARGIN, offset];
        c.op(`q ${pdfMatrix(at, ph)} cm`);
        await this.painter.draw(c, items, at);
        c.op('Q');
      }
      this.label(c, String(s.number), pw - MARGIN, ph - MARGIN / 2, 'right');
      await this.page(pw, ph, c, this.painter.endPage());
    }
  }

  // ---------------------------------------------------------------- handouts

  private async handoutPages(slides: Prepared[]): Promise<void> {
    const per: HandoutsPerPage = this.options.perPage && GRID[this.options.perPage] ? this.options.perPage : 6;
    const [cols, rows] = GRID[per];
    const [pw, ph] = this.paper();
    const footer = 18;
    const areaW = pw - HANDOUT_MARGIN * 2;
    const areaH = ph - HANDOUT_MARGIN * 2 - footer;
    const lined = per === 3;
    const slideW = lined ? (areaW - HANDOUT_GAP) / 2 : (areaW - HANDOUT_GAP * (cols - 1)) / cols;
    const cellH = (areaH - HANDOUT_GAP * (rows - 1)) / rows;
    const pages = Math.ceil(slides.length / per);
    for (let page = 0; page < pages; page++) {
      const c = new ContentStream(ph);
      this.painter.beginPage(ph);
      const onPage = slides.slice(page * per, page * per + per);
      for (const [i, s] of onPage.entries()) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cell = { x: HANDOUT_MARGIN + col * (slideW + HANDOUT_GAP), y: HANDOUT_MARGIN + row * (cellH + HANDOUT_GAP), w: slideW, h: cellH };
        const box = this.fit(cell);
        await this.placeSlide(c, s, box);
        if (lined) {
          const x0 = HANDOUT_MARGIN + slideW + HANDOUT_GAP;
          const lines: string[] = [];
          for (let y = box.y + 18; y <= box.y + box.h; y += 18) lines.push(`${num(x0)} ${num(c.y(y))} m ${num(pw - HANDOUT_MARGIN)} ${num(c.y(y))} l`);
          if (lines.length) {
            c.strokeColor(RULE);
            c.op(`0.5 w 0 J [] 0 d ${lines.join(' ')} S`);
          }
        }
      }
      this.label(c, String(page + 1), pw / 2, ph - HANDOUT_MARGIN / 2 - 4, 'center');
      await this.page(pw, ph, c, this.painter.endPage());
    }
  }
}

/** The deck as a PDF file. */
export async function writePdf(p: Presentation, options: WritePdfOptions = {}): Promise<Uint8Array> {
  return new DeckPdf(p, options).write();
}
