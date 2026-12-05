/**
 * Reads an OpenDocument presentation (.odp, LibreOffice Impress) into a
 * presentation snapshot, with the same result and errors as `readPptx`:
 * master pages (background, shapes, placeholders, title and outline text
 * styles), a layout per master and placeholder set the slides use, slides
 * with frames, text, pictures, shapes (on DrawingML presets where one
 * matches), tables, groups, lines and connectors, speaker notes, hidden
 * slides, timings and a basic transition.
 *
 * Pictures and media come back separately and the snapshot points at them as
 * `pptx-media:<path>`, so `repointSources` swaps in their WeldDrive addresses
 * as it does for PowerPoint files. Text formatting from the file's styles is
 * written onto the runs, so text looks as it did whatever the theme says.
 */

import { keysBetween } from '@weldsuite/board-engine';
import { DocModel, LINE_BREAK, OBJECT, PARA, newId, type CellProps, type ObjectData, type ParaProps, type StoryContent, type TableData, type TextStyle } from '@weldsuite/docs-engine';
import { XmlError, ZipError, openZip, type ZipLimits, type ZipReader } from '@weldsuite/zip-xml';
import { DEFAULT_COLORS, DEFAULT_FONTS } from '../../model/defaults';
import { isPresetGeometry } from '../../model/geometry-names';
import { DEFAULT_PROPS, notesStoryId, ownedStoryIds, textStoryId, type PresentationSnapshot } from '../../model/presentation';
import {
  SNAPSHOT_VERSION,
  type ArrowEnd,
  type Bullet,
  type Color,
  type ElementNode,
  type Fill,
  type GradientStop,
  type LayoutNode,
  type LayoutType,
  type LevelStyle,
  type Line,
  type MasterNode,
  type PlaceholderType,
  type Shadow,
  type SlideNode,
  type SlidesNode,
  type TextStyles,
  type ThemeNode,
  type Transition,
} from '../../model/types';
import { levelStyleId } from '../../resolve/inherit';
import { PPTX_MEDIA_PREFIX, PptxImportError, type PptxImport, type PptxImportWarning, type PptxMedia, type ReadPptxOptions } from '../pptx/read';
import { EXT_MIME, LAYOUT_NAMES } from '../pptx/xml';
import { StyleStore, at, atAll, deep, duration, firstFamily, hex, kid, kidsOf, len, merged, mergeText, parseTree, pct, textOf, type ONode, type OStyle, type Rec, type StyleScope } from './xml';

export const ODP_MIME = 'application/vnd.oasis.opendocument.presentation';

/** What `readOdp` returns: the same as `readPptx`. */
export type OdpImport = PptxImport;
export type ReadOdpOptions = ReadPptxOptions;

export async function readOdp(bytes: Uint8Array, options: ReadOdpOptions = {}): Promise<OdpImport> {
  const limits: ZipLimits = {};
  if (options.maxBytes) {
    limits.maxTotalSize = options.maxBytes;
    limits.maxEntrySize = options.maxBytes;
  }
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    // An OLE compound file: an encrypted Office file or an old binary one.
    throw new PptxImportError('This presentation is password-protected or in an old format', 'encrypted');
  }
  let zip: ZipReader;
  try {
    zip = openZip(bytes, limits);
  } catch (e) {
    throw importError(e);
  }
  try {
    return await new OdpReader(zip, options).read();
  } catch (e) {
    throw importError(e);
  }
}

function notOdp(): PptxImportError {
  return new PptxImportError('This file is not an OpenDocument presentation', 'not_pptx');
}

function importError(e: unknown): PptxImportError {
  if (e instanceof PptxImportError) return e;
  if (e instanceof ZipError) {
    if (e.code === 'not_zip') return notOdp();
    if (e.code === 'too_large') return new PptxImportError(e.message, 'too_large');
    return new PptxImportError(e.message, e.code === 'unsupported' ? 'unsupported' : 'corrupt');
  }
  if (e instanceof XmlError) return new PptxImportError('The presentation is damaged', 'corrupt');
  throw e;
}

// ---------------------------------------------------------------- tables of names

const MAX_DEPTH = 32;

/** Drawing shapes a page, master or group holds (local names). */
const SHAPES: ReadonlySet<string> = new Set([
  'a',
  'frame',
  'custom-shape',
  'rect',
  'ellipse',
  'circle',
  'regular-polygon',
  'polygon',
  'polyline',
  'path',
  'caption',
  'measure',
  'line',
  'connector',
  'g',
  'scene',
]);

const CLASS_TYPE: Record<string, PlaceholderType> = {
  title: 'title',
  subtitle: 'subTitle',
  outline: 'body',
  text: 'body',
  graphic: 'pic',
  object: 'obj',
  chart: 'chart',
  table: 'tbl',
  orgchart: 'obj',
  header: 'hdr',
  footer: 'ftr',
  'date-time': 'dt',
  'page-number': 'sldNum',
};

const TITLE_TYPES: ReadonlySet<PlaceholderType> = new Set(['title', 'ctrTitle']);
const OTHER_TYPES: ReadonlySet<PlaceholderType> = new Set(['dt', 'ftr', 'sldNum', 'hdr']);
const ALIGN: Record<string, ParaProps['align']> = { start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' };
const ANCHORS: ReadonlySet<string> = new Set(['top', 'middle', 'bottom']);
const SYMBOL_FONTS = /^(open|star)\s?symbol$/i;
const ONLINE_VIDEO = /^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i;

/** `draw:enhanced-geometry` types LibreOffice writes, on the DrawingML presets that draw the same outline. */
const GEOMETRY: Record<string, string> = {
  rectangle: 'rect',
  'round-rectangle': 'roundRect',
  ellipse: 'ellipse',
  circle: 'ellipse',
  'isosceles-triangle': 'triangle',
  'right-triangle': 'rtTriangle',
  'pentagon-right': 'homePlate',
  'right-arrow': 'rightArrow',
  'left-arrow': 'leftArrow',
  'up-arrow': 'upArrow',
  'down-arrow': 'downArrow',
  'left-right-arrow': 'leftRightArrow',
  'up-down-arrow': 'upDownArrow',
  'quad-arrow': 'quadArrow',
  'notched-right-arrow': 'notchedRightArrow',
  'striped-right-arrow': 'stripedRightArrow',
  'circular-arrow': 'circularArrow',
  'up-right-arrow': 'bentUpArrow',
  'cloud-callout': 'cloudCallout',
  smiley: 'smileyFace',
  cross: 'plus',
  lightning: 'lightningBolt',
  ring: 'donut',
  'block-arc': 'blockArc',
  paper: 'foldedCorner',
  forbidden: 'noSmoking',
  'quad-bevel': 'bevel',
  'octagon-bevel': 'bevel',
  'rectangular-callout': 'wedgeRectCallout',
  'round-rectangular-callout': 'wedgeRoundRectCallout',
  'round-callout': 'wedgeEllipseCallout',
  'line-callout-1': 'borderCallout1',
  'line-callout-2': 'borderCallout2',
  'line-callout-3': 'borderCallout3',
  'left-bracket': 'leftBracket',
  'right-bracket': 'rightBracket',
  'left-brace': 'leftBrace',
  'right-brace': 'rightBrace',
  'bracket-pair': 'bracketPair',
  'brace-pair': 'bracePair',
  'vertical-scroll': 'verticalScroll',
  'horizontal-scroll': 'horizontalScroll',
  'mso-spt21': 'plaque',
  'flowchart-process': 'flowChartProcess',
  'flowchart-alternate-process': 'flowChartAlternateProcess',
  'flowchart-decision': 'flowChartDecision',
  'flowchart-data': 'flowChartInputOutput',
  'flowchart-predefined-process': 'flowChartPredefinedProcess',
  'flowchart-internal-storage': 'flowChartInternalStorage',
  'flowchart-document': 'flowChartDocument',
  'flowchart-multidocument': 'flowChartMultidocument',
  'flowchart-terminator': 'flowChartTerminator',
  'flowchart-preparation': 'flowChartPreparation',
  'flowchart-manual-input': 'flowChartManualInput',
  'flowchart-manual-operation': 'flowChartManualOperation',
  'flowchart-connector': 'flowChartConnector',
  'flowchart-off-page-connector': 'flowChartOffpageConnector',
  'flowchart-card': 'flowChartPunchedCard',
  'flowchart-punched-tape': 'flowChartPunchedTape',
  'flowchart-summing-junction': 'flowChartSummingJunction',
  'flowchart-or': 'flowChartOr',
  'flowchart-collate': 'flowChartCollate',
  'flowchart-sort': 'flowChartSort',
  'flowchart-extract': 'flowChartExtract',
  'flowchart-merge': 'flowChartMerge',
  'flowchart-stored-data': 'flowChartOnlineStorage',
  'flowchart-delay': 'flowChartDelay',
  'flowchart-sequential-access': 'flowChartMagneticTape',
  'flowchart-magnetic-disk': 'flowChartMagneticDisk',
  'flowchart-direct-access-storage': 'flowChartMagneticDrum',
  'flowchart-display': 'flowChartDisplay',
};

const POLYGONS: Record<number, string> = { 3: 'triangle', 4: 'diamond', 5: 'pentagon', 6: 'hexagon', 7: 'heptagon', 8: 'octagon', 10: 'decagon', 12: 'dodecagon' };
const STARS: Record<number, string> = { 4: 'star4', 5: 'star5', 6: 'star6', 7: 'star7', 8: 'star8', 10: 'star10', 12: 'star12', 16: 'star16', 24: 'star24', 32: 'star32' };

/** Where a SMIL `from…` subtype comes from, as the direction the new slide moves. */
const FROM: Record<string, string> = {
  fromLeft: 'right',
  fromRight: 'left',
  fromTop: 'down',
  fromBottom: 'up',
  fromTopLeft: 'rightDown',
  fromTopRight: 'leftDown',
  fromBottomLeft: 'rightUp',
  fromBottomRight: 'leftUp',
};

export function presetFor(type: string): string | undefined {
  if (type.startsWith('ooxml-')) return isPresetGeometry(type.slice(6)) ? type.slice(6) : undefined;
  return GEOMETRY[type] ?? (isPresetGeometry(type) ? type : undefined);
}

// ---------------------------------------------------------------- the reader

/** What the shapes of one page, master or layout read against. */
interface Ctx {
  owner: string;
  scope: StyleScope;
  /** Read placeholder text (slides) or only plain shapes' (masters, where placeholders hold prompts). */
  placeholderText: boolean;
  /** `draw:id` / `xml:id` → element id, for connector ends. */
  shapeIds: Map<string, string>;
  glue: { el: ElementNode; start?: string; end?: string }[];
  /** The next content placeholder's index. */
  idx: number;
}

interface MasterInfo {
  node: MasterNode;
  name: string;
  /** The master's own elements (placeholders and background shapes). */
  elements: ElementNode[];
  /** Layouts made for the slides, by page layout name and placeholder set. */
  layouts: Map<string, LayoutNode>;
}

type Matrix = [number, number, number, number, number, number];

class OdpReader {
  private readonly makeId: () => string;
  private readonly nodes: SlidesNode[] = [];
  private readonly stories: Record<string, StoryContent> = {};
  private readonly tables: Record<string, TableData> = {};
  private readonly media = new Map<string, PptxMedia>();
  private readonly warnings = new Set<PptxImportWarning>();
  private readonly store = new StyleStore();
  private readonly masters = new Map<string, MasterInfo>();
  /** `draw:page` name → slide id, for links to a page. */
  private readonly pageIds = new Map<string, string>();
  private readonly pageLinks: { page: string; set: (link: string) => void }[] = [];
  private readonly footers = new Map<string, string>();
  private readonly dates = new Map<string, ONode>();
  /** Embedded object folder (lower case) → its media type. */
  private readonly objectTypes = new Map<string, string>();
  private styleScope!: StyleScope;
  private contentScope!: StyleScope;

  constructor(
    private readonly zip: ZipReader,
    private readonly options: ReadOdpOptions,
  ) {
    this.makeId = options.makeId ?? newId;
  }

  async read(): Promise<OdpImport> {
    const manifest = await this.zip.readText('META-INF/manifest.xml');
    if (manifest && /<(\w+:)?encryption-data\b/.test(manifest)) throw new PptxImportError('This presentation is password-protected', 'encrypted');
    const mimetype = (await this.zip.readText('mimetype'))?.trim();
    if (mimetype && !mimetype.startsWith(ODP_MIME)) throw notOdp();
    const contentXml = await this.zip.readText('content.xml');
    if (contentXml === null) throw notOdp();
    const content = parseTree(contentXml);
    const pres = kid(kid(content, 'body'), 'presentation');
    if (!content || content.name !== 'document-content' || !pres) throw notOdp();
    const stylesXml = await this.zip.readText('styles.xml');
    const styles = stylesXml ? parseTree(stylesXml) : undefined;

    for (const name of this.zip.names().slice(0, 10_000)) {
      if (!/\/mimetype$/i.test(name) || /^META-INF\//i.test(name) || this.objectTypes.size >= 200) continue;
      const type = await this.zip.readText(name);
      if (type) this.objectTypes.set(name.slice(0, -9).toLowerCase(), type.trim());
    }
    this.store.addFonts(kid(styles, 'font-face-decls'));
    this.store.addFonts(kid(content, 'font-face-decls'));
    this.store.addCommon(kid(styles, 'styles'));
    this.styleScope = this.store.scope(kid(styles, 'automatic-styles'));
    this.contentScope = this.store.scope(kid(content, 'automatic-styles'));
    for (const d of kidsOf(pres, 'footer-decl')) {
      const name = at(d, 'name');
      if (name) this.footers.set(name, textOf(d));
    }
    for (const d of kidsOf(pres, 'date-time-decl')) {
      const name = at(d, 'name');
      if (name) this.dates.set(name, d);
    }

    const masterPages = kidsOf(kid(styles, 'master-styles'), 'master-page').slice(0, 100);
    const pageLayout = this.styleScope.style('page-layout', at(masterPages[0], 'page-layout-name'))?.props.layout ?? {};
    const props = {
      ...DEFAULT_PROPS,
      width: clamp(round2(len(pageLayout['page-width']) ?? DEFAULT_PROPS.width), 72, 4000),
      height: clamp(round2(len(pageLayout['page-height']) ?? DEFAULT_PROPS.height), 72, 4000),
    };

    const theme = this.readTheme(masterPages[0]);
    const masterKeys = keysBetween(null, null, Math.max(1, masterPages.length));
    masterPages.forEach((mp, i) => this.readMaster(mp, masterKeys[i]!, theme));
    if (!this.masters.size) this.readMaster(undefined, masterKeys[0]!, theme);

    const pages = kidsOf(pres, 'page').slice(0, this.options.maxSlides ?? 1000);
    const slideKeys = keysBetween(null, null, Math.max(1, pages.length));
    pages.forEach((page, i) => this.readSlide(page, slideKeys[i]!));
    for (const link of this.pageLinks) {
      const id = this.pageIds.get(link.page);
      if (id) link.set(`slide:${id}`);
    }
    for (const m of this.masters.values()) {
      if (!m.layouts.size)
        this.addLayout(
          m,
          '',
          m.elements.filter((e) => e.placeholder && !OTHER_TYPES.has(e.placeholder.type)),
        );
      const keys = keysBetween(null, null, m.layouts.size);
      [...m.layouts.values()].forEach((l, i) => (l.order = keys[i]!));
    }

    await this.finishMedia();
    // Every slide has a notes story and every shape a text story, empty or not.
    for (const node of this.nodes) for (const sid of ownedStoryIds(node)) this.stories[sid] ??= { text: PARA };
    const title = await this.readTitle();
    const base = DocModel.create().toSnapshot();
    const snapshot: PresentationSnapshot = {
      version: SNAPSHOT_VERSION,
      props,
      nodes: [...this.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      text: { ...base, stories: { ...base.stories, ...this.stories }, tables: { ...base.tables, ...this.tables } },
    };
    return { snapshot, media: [...this.media.values()], warnings: [...this.warnings], ...(title ? { title } : {}) };
  }

  private async readTitle(): Promise<string | undefined> {
    const xml = await this.zip.readText('meta.xml');
    if (!xml) return undefined;
    const t = textOf(deep(parseTree(xml), 'title')).trim();
    return t ? t.slice(0, 200) : undefined;
  }

  private async finishMedia(): Promise<void> {
    for (const [path, m] of this.media) {
      const bytes = await this.zip.read(path);
      if (bytes) m.bytes = bytes;
      else this.media.delete(path);
    }
  }

  // ------------------------------------------------------------ design

  private readTheme(mp: ONode | undefined): ThemeNode {
    const name = at(mp, 'name') ?? 'Default';
    const font = (style: string) => {
      const chain = this.styleScope.style('presentation', style) ? this.styleScope.chain('presentation', style) : [];
      return this.fontOf(mergeText({}, chain));
    };
    const theme: ThemeNode = {
      id: this.makeId(),
      kind: 'theme',
      name: 'Theme',
      colors: { ...DEFAULT_COLORS },
      fonts: { heading: (font(`${name}-title`) ?? DEFAULT_FONTS.heading).slice(0, 100), body: (font(`${name}-outline1`) ?? DEFAULT_FONTS.body).slice(0, 100) },
    };
    this.nodes.push(theme);
    return theme;
  }

  private readMaster(mp: ONode | undefined, order: string, theme: ThemeNode): void {
    const name = at(mp, 'name') ?? 'Default';
    const display = at(mp, 'display-name') ?? name.replace(/_20_/g, ' ');
    const node: MasterNode = { id: this.makeId(), kind: 'master', order, name: display.slice(0, 200) || 'Master', theme: theme.id };
    const page = merged(this.styleScope.chain('drawing-page', at(mp, 'style-name')), 'page');
    const bg = this.readFill(page);
    if (bg && bg.type !== 'none') node.background = bg;
    const textStyles = this.masterTextStyles(name);
    if (Object.keys(textStyles).length) node.textStyles = textStyles;
    this.nodes.push(node);
    const info: MasterInfo = { node, name, elements: [], layouts: new Map() };
    this.masters.set(name, info);
    if (mp) {
      const ctx: Ctx = { owner: node.id, scope: this.styleScope, placeholderText: false, shapeIds: new Map(), glue: [], idx: 1 };
      info.elements = this.readShapes(mp, ctx, null, 0);
      this.fixGlue(ctx);
    }
  }

  /** Title and outline text styles of a master, from its `<name>-title` and `<name>-outline1…9` presentation styles. */
  private masterTextStyles(name: string): TextStyles {
    const out: TextStyles = {};
    const chainOf = (style: string) => (this.styleScope.style('presentation', style) ? this.styleScope.chain('presentation', style) : []);
    const title = this.levelStyle(chainOf(`${name}-title`));
    if (title) out.title = [title];
    const list = chainOf(`${name}-outline1`).find((s) => s.list)?.list;
    const body: LevelStyle[] = [];
    for (let i = 0; i < 9; i++) {
      const level = this.levelStyle(chainOf(`${name}-outline${i + 1}`)) ?? {};
      if (list) {
        const fromList = this.listLevel(list, i);
        if (fromList.bullet) level.bullet = fromList.bullet;
        if (fromList.para) level.para = { ...level.para, ...fromList.para };
      }
      body.push(level);
    }
    const trimmed = dense(body);
    if (trimmed.length) out.body = trimmed;
    return out;
  }

  /** The look a chain of styles gives text, as an outline level. */
  private levelStyle(chain: OStyle[]): LevelStyle | undefined {
    if (!chain.length) return undefined;
    const text = this.textStyle(mergeText({}, chain));
    const level: LevelStyle = {};
    const color = text.color;
    delete text.color;
    delete text.highlight;
    delete text.link;
    if (Object.keys(text).length) level.text = text;
    if (color) level.color = { rgb: color.slice(1).toUpperCase() };
    const para = this.paraProps(merged(chain, 'paragraph'), undefined);
    if (Object.keys(para).length) level.para = para;
    return Object.keys(level).length ? level : undefined;
  }

  /** The layout for a slide: one per master, page layout name and placeholder set, made on first use. */
  private layoutFor(master: MasterInfo, pageLayout: string | undefined, els: ElementNode[]): LayoutNode {
    const phs = els.filter((e) => e.placeholder && !OTHER_TYPES.has(e.placeholder.type));
    const key = `${pageLayout ?? ''}|${phs.map((e) => e.placeholder!.type).join(',')}`;
    return master.layouts.get(key) ?? this.addLayout(master, key, phs);
  }

  /** A layout holding copies of the given placeholders' boxes (their text styles come from the master). */
  private addLayout(master: MasterInfo, key: string, phs: ElementNode[]): LayoutNode {
    const types = phs.map((e) => e.placeholder!.type);
    const titles = types.filter((t) => TITLE_TYPES.has(t)).length;
    const bodies = types.length - titles;
    const type: LayoutType | undefined = !types.length
      ? 'blank'
      : titles && types.includes('subTitle') && bodies === 1
        ? 'title'
        : titles && !bodies
          ? 'titleOnly'
          : titles && bodies === 1
            ? 'obj'
            : titles && bodies === 2
              ? 'twoObj'
              : undefined;
    const layout: LayoutNode = {
      id: this.makeId(),
      kind: 'layout',
      master: master.node.id,
      // Ordered once every layout is known.
      order: 'a0',
      name: type ? (LAYOUT_NAMES[type] ?? 'Layout') : 'Custom Layout',
      ...(type ? { type } : {}),
    };
    const keys = keysBetween(null, null, Math.max(1, phs.length));
    phs.forEach((e, i) => {
      const copy: ElementNode = { id: this.makeId(), kind: 'element', type: 'shape', owner: layout.id, order: keys[i]!, x: e.x, y: e.y, w: e.w, h: e.h, placeholder: { ...e.placeholder! } };
      if (e.name) copy.name = e.name;
      if (e.rotation) copy.rotation = e.rotation;
      if (e.placeholder!.type === 'subTitle') copy.levels = [{ bullet: { type: 'none' } }];
      this.nodes.push(copy);
    });
    this.nodes.push(layout);
    master.layouts.set(key, layout);
    return layout;
  }

  // ------------------------------------------------------------ slides

  private readSlide(page: ONode, order: string): void {
    const master = this.masters.get(at(page, 'master-page-name') ?? '') ?? [...this.masters.values()][0]!;
    const pp = merged(this.contentScope.chain('drawing-page', at(page, 'style-name')), 'page');
    const slide: SlideNode = { id: this.makeId(), kind: 'slide', layout: '', order };
    if (pp['visibility'] === 'hidden') slide.hidden = true;
    const bg = this.readFill(pp);
    if (bg && bg.type !== 'none') slide.background = bg;
    if (pp['background-objects-visible'] === 'false') slide.hideMasterShapes = true;
    const transition = this.transition(pp, page);
    if (transition) slide.transition = transition;
    if (pp['transition-type'] === 'automatic') {
      const after = duration(pp['duration']);
      if (after !== undefined) slide.advanceAfter = clamp(after, 0, 3_600_000);
    }
    const name = at(page, 'name');
    if (name && !this.pageIds.has(name)) this.pageIds.set(name, slide.id);
    this.nodes.push(slide);

    const ctx: Ctx = { owner: slide.id, scope: this.contentScope, placeholderText: true, shapeIds: new Map(), glue: [], idx: 1 };
    const els = this.readShapes(page, ctx, null, 0);
    this.fixGlue(ctx);
    // A title with a subtitle is a title slide's centred title.
    if (els.some((e) => e.placeholder?.type === 'subTitle')) for (const e of els) if (e.placeholder?.type === 'title') e.placeholder.type = 'ctrTitle';
    slide.layout = this.layoutFor(master, at(page, 'presentation-page-layout-name'), els).id;
    this.headerFooter(slide, page, pp, master, els);

    // Speaker notes: the notes page's text frame. Only the paragraphs' own formatting is kept.
    const notes = kid(page, 'notes');
    const frame = notes?.children.find((c) => c.name === 'frame' && at(c, 'class') === 'notes');
    const box = kid(frame, 'text-box');
    if (box) {
      const { content } = this.readText(box, this.contentScope, [], false);
      if (content.text.length > 1 || content.runs?.length) this.stories[notesStoryId(slide.id)] = content;
    }
    if (kidsOf(page, 'annotation').length) this.warnings.add('comments');
  }

  /** Footer, slide number and date placeholders a slide shows, at the master's places. */
  private headerFooter(slide: SlideNode, page: ONode, pp: Rec, master: MasterInfo, els: ElementNode[]): void {
    const extra: { type: PlaceholderType; content: StoryContent }[] = [];
    if (pp['display-page-number'] === 'true') extra.push({ type: 'sldNum', content: { text: OBJECT + PARA, objects: [[0, { kind: 'field', field: 'page' }]] } });
    if (pp['display-footer'] === 'true') {
      const text = clean(this.footers.get(at(page, 'use-footer-name') ?? '') ?? '').trim();
      if (text) extra.push({ type: 'ftr', content: { text: text.slice(0, 2000) + PARA } });
    }
    if (pp['display-date-time'] === 'true') {
      const decl = this.dates.get(at(page, 'use-date-time-name') ?? '');
      const fixed = clean(textOf(decl)).trim();
      if (decl && at(decl, 'source') === 'fixed' && fixed) extra.push({ type: 'dt', content: { text: fixed.slice(0, 2000) + PARA } });
      else if (decl) extra.push({ type: 'dt', content: { text: OBJECT + PARA, objects: [[0, { kind: 'field', field: 'date' }]] } });
    }
    const missing = extra.map((x) => ({ ...x, from: master.elements.find((e) => e.placeholder?.type === x.type) })).filter((x) => x.from && !els.some((e) => e.placeholder?.type === x.type));
    if (!missing.length) return;
    const keys = keysBetween(els[els.length - 1]?.order ?? null, null, missing.length);
    missing.forEach((x, i) => {
      const from = x.from!;
      const el: ElementNode = { id: this.makeId(), kind: 'element', type: 'shape', owner: slide.id, order: keys[i]!, x: from.x, y: from.y, w: from.w, h: from.h, placeholder: { type: x.type } };
      this.nodes.push(el);
      this.stories[textStoryId(el.id)] = x.content;
    });
  }

  private transition(pp: Rec, page: ONode): Transition | undefined {
    // Typed as optional: an index into a record may be missing, whatever the compiler settings.
    let type: string | undefined = pp['type'];
    let sub: string | undefined = pp['subtype'];
    let dir: string | undefined = pp['direction'];
    let dur: string | undefined = pp['dur'];
    if (!type) {
      const filter = deep(page, 'transitionFilter', 5000);
      if (filter) {
        type = at(filter, 'type');
        sub = at(filter, 'subtype');
        dir = at(filter, 'direction');
        dur = at(filter, 'dur');
      }
    }
    const legacy = pp['transition-style'];
    if (!type && (!legacy || legacy === 'none')) return undefined;
    const speed = pp['transition-speed'];
    const ms = clamp(duration(dur) ?? (speed === 'fast' ? 500 : speed === 'slow' ? 1500 : 750), 0, 30_000);
    const make = (t: string, option?: string): Transition => ({ type: t, ...(option ? { option } : {}), duration: ms });
    const rev = dir === 'reverse';
    if (!type) {
      const s = legacy!;
      if (s.startsWith('uncover')) return make('uncover');
      if (s.startsWith('move')) return make('cover');
      if (s.includes('stripes')) return make('blinds', s.startsWith('horizontal') ? 'horz' : 'vert');
      if (s.includes('checkerboard')) return make('checker');
      if (s === 'dissolve') return make('dissolve');
      if (s.includes('clockwise')) return make('clock', '1');
      return make('fade');
    }
    const four = (v: string | undefined) => (v === 'left' || v === 'right' || v === 'up' || v === 'down' ? v : 'left');
    switch (type) {
      case 'fade':
        return make('fade', sub === 'fadeOverColor' || sub === 'fadeToColor' || sub === 'fadeFromColor' ? 'black' : undefined);
      case 'barWipe':
        return make('wipe', sub === 'topToBottom' ? (rev ? 'up' : 'down') : rev ? 'left' : 'right');
      case 'pushWipe':
        return make('push', four(FROM[sub ?? '']));
      case 'slideWipe':
        return make(rev ? 'uncover' : 'cover', FROM[sub ?? ''] ?? 'left');
      case 'ellipseWipe':
        return make('shape', 'circle');
      case 'irisWipe':
        return sub === 'diamond' ? make('shape', 'diamond') : make('zoom', rev ? 'out' : 'in');
      case 'miscDiagonalWipe':
        return make('shape', 'diamond');
      case 'starWipe':
      case 'fourBoxWipe':
        return make('shape', 'plus');
      case 'randomBarWipe':
        return make('randomBars', sub === 'horizontal' ? 'horz' : 'vert');
      case 'dissolve':
        return make('dissolve');
      case 'checkerBoardWipe':
        return make('checker', sub === 'down' ? 'vert' : 'horz');
      case 'blindsWipe':
        return make('blinds', sub === 'horizontal' ? 'horz' : 'vert');
      case 'clockWipe':
      case 'pinWheelWipe':
        return make('clock', '1');
      case 'barnDoorWipe':
        return make('split', `${sub === 'horizontal' ? 'horz' : 'vert'}${rev ? 'In' : 'Out'}`);
      case 'zoom':
      case 'miscShapeWipe':
        return make('zoom', rev ? 'out' : 'in');
      default:
        return make('fade');
    }
  }

  // ------------------------------------------------------------ shapes

  private readShapes(container: ONode, ctx: Ctx, parent: string | null, depth: number): ElementNode[] {
    if (depth > MAX_DEPTH) return [];
    const items = container.children.filter((c) => SHAPES.has(c.name));
    const keys = keysBetween(null, null, Math.max(1, items.length));
    const out: ElementNode[] = [];
    items.forEach((c, i) => {
      const el = this.readShape(c, ctx, parent, keys[i]!, depth, undefined);
      if (el) {
        out.push(el);
        this.nodes.push(el);
      }
    });
    return out;
  }

  private readShape(node: ONode, ctx: Ctx, parent: string | null, order: string, depth: number, href: string | undefined): ElementNode | null {
    switch (node.name) {
      case 'a': {
        const inner = node.children.find((c) => SHAPES.has(c.name) && c.name !== 'a');
        return inner ? this.readShape(inner, ctx, parent, order, depth + 1, at(node, 'href')) : null;
      }
      case 'frame':
        return this.readFrame(node, ctx, parent, order, href);
      case 'custom-shape':
        return this.readCustomShape(node, ctx, parent, order, href);
      case 'line':
      case 'connector':
        return this.readConnector(node, ctx, parent, order);
      case 'g':
        return this.readGroup(node, ctx, parent, order, depth, href);
      case 'scene':
        this.warnings.add('embeddedObjects');
        return null;
      default:
        return this.readSimpleShape(node, ctx, parent, order, href);
    }
  }

  private base(node: ONode, ctx: Ctx, parent: string | null, order: string, type: ElementNode['type']): ElementNode {
    const el: ElementNode = { id: this.makeId(), kind: 'element', type, owner: ctx.owner, order, x: 0, y: 0, w: 0, h: 0 };
    if (parent) el.parent = parent;
    const name = at(node, 'name');
    if (name) el.name = name.slice(0, 200);
    const alt = textOf(kid(node, 'desc')).trim() || textOf(kid(node, 'title')).trim();
    if (alt) el.alt = clean(alt).slice(0, 2000);
    if (at(node, 'display') === 'none') el.hidden = true;
    const id = at(node, 'id');
    if (id) ctx.shapeIds.set(id, el.id);
    const cls = at(node, 'class');
    const ph = cls ? CLASS_TYPE[cls] : undefined;
    if (ph) el.placeholder = TITLE_TYPES.has(ph) || OTHER_TYPES.has(ph) ? { type: ph } : { type: ph, idx: ctx.idx++ };
    this.place(el, node);
    return el;
  }

  /** The box, from `svg:x/y/width/height` and `draw:transform` (rotation, flips). */
  private place(el: ElementNode, node: ONode): void {
    const x = len(at(node, 'x')) ?? 0;
    const y = len(at(node, 'y')) ?? 0;
    const w = Math.max(0, len(at(node, 'width')) ?? 0);
    const h = Math.max(0, len(at(node, 'height')) ?? 0);
    const tf = at(node, 'transform');
    if (!tf) {
      Object.assign(el, { x: round2(x), y: round2(y), w: round2(w), h: round2(h) });
      return;
    }
    const [a, b, c, d, e, f] = parseTransform(tf);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const mx = a * cx + c * cy + e;
    const my = b * cx + d * cy + f;
    const sx = Math.hypot(a, b);
    const det = a * d - b * c;
    const nw = w * sx;
    const nh = sx ? (h * Math.abs(det)) / sx : h;
    Object.assign(el, { x: round2(mx - nw / 2), y: round2(my - nh / 2), w: round2(nw), h: round2(nh) });
    const rot = round2(((((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360);
    if (rot && rot !== 360) el.rotation = rot;
    if (det < 0) el.flipV = true;
  }

  /** The shape's style chain: presentation styles for placeholders, graphic styles otherwise. */
  private shapeChain(node: ONode, scope: StyleScope): OStyle[] {
    for (const name of atAll(node, 'style-name')) {
      for (const family of ['presentation', 'graphic']) if (scope.style(family, name)) return scope.chain(family, name);
    }
    return scope.chain('graphic', undefined);
  }

  private applyLink(el: ElementNode, node: ONode, href: string | undefined): void {
    let target = href;
    if (!target) {
      const listener = kidsOf(kid(node, 'event-listeners'), 'event-listener').find((l) => /click$/.test(at(l, 'event-name') ?? ''));
      const action = at(listener, 'action');
      const jump = ({ 'next-page': 'next', 'previous-page': 'prev', 'first-page': 'first', 'last-page': 'last', stop: 'end' } as Record<string, string>)[action ?? ''];
      if (jump) {
        el.link = jump;
        return;
      }
      if (action === 'show') target = at(listener, 'href');
    }
    if (!target) return;
    if (target.startsWith('#')) {
      let page = target.slice(1);
      try {
        page = decodeURIComponent(page);
      } catch {
        // Kept as written.
      }
      this.pageLinks.push({ page, set: (link) => (el.link = link) });
    } else if (/^(https:\/\/|mailto:)/i.test(target) && !/\s/.test(target)) el.link = target.slice(0, 2000);
  }

  private readFrame(node: ONode, ctx: Ctx, parent: string | null, order: string, href: string | undefined): ElementNode | null {
    const chain = this.shapeChain(node, ctx.scope);
    const g = merged(chain, 'graphic');
    const images = kidsOf(node, 'image');
    const table = kid(node, 'table');
    if (table) {
      const el = this.base(node, ctx, parent, order, 'table');
      this.readTable(el, table, ctx);
      this.applyLink(el, node, href);
      return el;
    }
    const object = kid(node, 'object') ?? kid(node, 'object-ole');
    if (object) {
      const type = this.objectTypes.get(normalizePath(at(object, 'href') ?? '').toLowerCase()) ?? '';
      this.warnings.add(type.includes('chart') || at(object, 'notify-on-update-of-ranges') !== undefined ? 'charts' : 'embeddedObjects');
      // The picture the file keeps of the object, when it is one WeldSlides can show.
      const src = this.firstImage(images);
      if (!src) return null;
      const el = this.base(node, ctx, parent, order, 'picture');
      el.src = src;
      return el;
    }
    const plugin = kid(node, 'plugin');
    if (plugin) return this.readPlugin(node, plugin, images, ctx, parent, order);
    if (images.length) {
      const src = this.firstImage(images);
      if (!src && !at(node, 'class')) return null;
      const el = this.base(node, ctx, parent, order, 'picture');
      if (src) el.src = src;
      const line = this.readLine(g);
      if (line && line.fill?.type !== 'none') el.line = line;
      const opacity = pct(g['image-opacity']);
      if (opacity !== undefined && opacity < 1) el.opacity = clamp(opacity, 0, 1);
      const shadow = this.shadow(g);
      if (shadow) el.shadow = shadow;
      this.applyLink(el, node, href);
      return el;
    }
    const box = kid(node, 'text-box');
    if (box || at(node, 'class')) {
      const el = this.base(node, ctx, parent, order, 'shape');
      if (!el.placeholder) {
        el.textBox = true;
        el.geometry = 'rect';
      }
      this.look(el, g);
      const radius = len(at(box, 'corner-radius')) ?? 0;
      if (radius > 0 && Math.min(el.w, el.h) > 0) {
        el.geometry = 'roundRect';
        el.adjust = { adj: Math.round(clamp((radius / Math.min(el.w, el.h)) * 100_000, 0, 50_000)) };
      }
      if (box) this.readShapeText(el, box, ctx, chain);
      this.applyLink(el, node, href);
      return el;
    }
    if (kid(node, 'applet') || kid(node, 'floating-frame')) this.warnings.add('embeddedObjects');
    return null;
  }

  private readPlugin(node: ONode, plugin: ONode, images: ONode[], ctx: Ctx, parent: string | null, order: string): ElementNode | null {
    const href = (at(plugin, 'href') ?? '').replace(/^vnd\.sun\.star\.Package:/i, '');
    const mime = at(plugin, 'mime-type') ?? EXT_MIME[extension(href)] ?? '';
    const poster = this.firstImage(images);
    const src = /^https:\/\//i.test(href) ? (ONLINE_VIDEO.test(href) && !/\s/.test(href) ? href.slice(0, 2000) : undefined) : this.mediaSrc(href, true);
    if (!src) {
      this.warnings.add('linkedMedia');
      if (!poster) return null;
      const el = this.base(node, ctx, parent, order, 'picture');
      el.src = poster;
      return el;
    }
    const el = this.base(node, ctx, parent, order, 'media');
    const kind = mime.startsWith('audio') ? 'audio' : 'video';
    el.media = { kind, src, ...(poster ? { poster } : {}) };
    if (kind === 'audio') el.media.hideWhenStopped = true;
    return el;
  }

  private readCustomShape(node: ONode, ctx: Ctx, parent: string | null, order: string, href: string | undefined): ElementNode {
    const el = this.base(node, ctx, parent, order, 'shape');
    const geo = kid(node, 'enhanced-geometry');
    const type = at(geo, 'type') ?? 'non-primitive';
    const preset = presetFor(type);
    if (preset) {
      el.geometry = preset;
      const first = Number(at(geo, 'modifiers')?.trim().split(/\s+/)[0]);
      if (preset === 'roundRect' && Number.isFinite(first)) el.adjust = { adj: Math.round(clamp((first / 21_600) * 100_000, 0, 50_000)) };
    } else {
      el.geometry = 'rect';
      this.warnings.add('customGeometry');
    }
    if (at(geo, 'mirror-horizontal') === 'true') toggle(el, 'flipH');
    if (at(geo, 'mirror-vertical') === 'true') toggle(el, 'flipV');
    const chain = this.shapeChain(node, ctx.scope);
    this.look(el, merged(chain, 'graphic'));
    this.readShapeText(el, node, ctx, chain);
    this.applyLink(el, node, href);
    return el;
  }

  private readSimpleShape(node: ONode, ctx: Ctx, parent: string | null, order: string, href: string | undefined): ElementNode {
    const el = this.base(node, ctx, parent, order, 'shape');
    switch (node.name) {
      case 'rect': {
        const r = len(at(node, 'corner-radius')) ?? 0;
        if (r > 0 && Math.min(el.w, el.h) > 0) {
          el.geometry = 'roundRect';
          el.adjust = { adj: Math.round(clamp((r / Math.min(el.w, el.h)) * 100_000, 0, 50_000)) };
        } else el.geometry = 'rect';
        break;
      }
      case 'ellipse':
      case 'circle': {
        const kind = at(node, 'kind');
        el.geometry = kind === 'section' ? 'pie' : kind === 'cut' ? 'chord' : kind === 'arc' ? 'arc' : 'ellipse';
        break;
      }
      case 'regular-polygon': {
        const n = Math.round(Number(at(node, 'corners') ?? 3));
        const shape = at(node, 'concave') === 'true' ? STARS[n] : POLYGONS[n];
        el.geometry = shape ?? 'rect';
        if (!shape) this.warnings.add('customGeometry');
        break;
      }
      case 'caption':
        el.geometry = 'wedgeRectCallout';
        break;
      default:
        // Polygons, polylines, paths, dimension lines: outlines WeldSlides has no preset for.
        el.geometry = 'rect';
        this.warnings.add('customGeometry');
    }
    const chain = this.shapeChain(node, ctx.scope);
    this.look(el, merged(chain, 'graphic'));
    this.readShapeText(el, node, ctx, chain);
    this.applyLink(el, node, href);
    return el;
  }

  private readConnector(node: ONode, ctx: Ctx, parent: string | null, order: string): ElementNode {
    const el = this.base(node, ctx, parent, order, 'connector');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => round2(len(at(node, k)) ?? 0)) as [number, number, number, number];
    Object.assign(el, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: round2(Math.abs(x2 - x1)), h: round2(Math.abs(y2 - y1)) });
    delete el.rotation;
    delete el.flipV;
    el.start = { x: x1, y: y1 };
    el.end = { x: x2, y: y2 };
    const kind = at(node, 'type') ?? 'standard';
    el.geometry = node.name === 'line' ? 'straightConnector1' : kind === 'curve' ? 'curvedConnector3' : kind === 'standard' ? 'bentConnector3' : 'straightConnector1';
    const line = this.readLine(merged(this.shapeChain(node, ctx.scope), 'graphic'));
    if (line) el.line = line;
    const start = at(node, 'start-shape');
    const end = at(node, 'end-shape');
    if (start || end) ctx.glue.push({ el, ...(start ? { start } : {}), ...(end ? { end } : {}) });
    return el;
  }

  private readGroup(node: ONode, ctx: Ctx, parent: string | null, order: string, depth: number, href: string | undefined): ElementNode | null {
    const el = this.base(node, ctx, parent, order, 'group');
    const children = this.readShapes(node, ctx, el.id, depth + 1);
    if (!children.length) return null;
    // Children keep their own (slide) coordinates; the group spans them.
    const x0 = Math.min(...children.map((c) => c.x));
    const y0 = Math.min(...children.map((c) => c.y));
    const x1 = Math.max(...children.map((c) => c.x + c.w));
    const y1 = Math.max(...children.map((c) => c.y + c.h));
    Object.assign(el, { x: round2(x0), y: round2(y0), w: round2(x1 - x0), h: round2(y1 - y0) });
    delete el.rotation;
    delete el.flipV;
    this.applyLink(el, node, href);
    return el;
  }

  private fixGlue(ctx: Ctx): void {
    for (const g of ctx.glue) {
      const start = g.start ? ctx.shapeIds.get(g.start) : undefined;
      const end = g.end ? ctx.shapeIds.get(g.end) : undefined;
      if (start && g.el.start) g.el.start = { ...g.el.start, el: start };
      if (end && g.el.end) g.el.end = { ...g.el.end, el: end };
    }
  }

  // ------------------------------------------------------------ look

  /** Fill, outline, shadow and text box settings from a shape's graphic properties. */
  private look(el: ElementNode, g: Rec): void {
    const fill = this.readFill(g);
    if (fill) el.fill = fill;
    const line = this.readLine(g);
    if (line) el.line = line;
    const shadow = this.shadow(g);
    if (shadow) el.shadow = shadow;
    if (ANCHORS.has(g['textarea-vertical-align'] ?? '')) el.anchor = g['textarea-vertical-align'] as ElementNode['anchor'];
    const pads = ['padding-left', 'padding-top', 'padding-right', 'padding-bottom'].map((k) => len(g[k]) ?? len(g['padding']));
    if (pads.some((v) => v !== undefined)) {
      const d = [7.2, 3.6, 7.2, 3.6];
      el.insets = pads.map((v, i) => round2(clamp(v ?? d[i]!, 0, 1000))) as [number, number, number, number];
    }
    if (g['wrap-option'] === 'no-wrap') el.wrap = false;
    if (g['shrink-to-fit'] === 'true' || g['fit-to-size'] === 'shrink-to-fit') el.autofit = 'shrink';
    else if (g['auto-grow-height'] === 'true' && !el.placeholder) el.autofit = 'resize';
    if (g['writing-mode'] === 'tb-rl' || g['writing-mode'] === 'tb') el.direction = 'vert';
  }

  private readFill(g: Rec): Fill | undefined {
    const opacity = pct(g['opacity']);
    switch (g['fill']) {
      case 'none':
        return { type: 'none' };
      case 'solid':
        return { type: 'solid', color: withAlpha({ rgb: hex(g['fill-color']) ?? '729FCF' }, opacity) };
      case 'gradient':
        return this.gradient(g['fill-gradient-name'], opacity);
      case 'bitmap': {
        const src = this.mediaSrc(at(this.store.named.get(`fill-image:${g['fill-image-name']}`), 'href'));
        if (!src) return undefined;
        const fill: Fill = { type: 'picture', src };
        if (g['repeat'] === 'repeat') fill.mode = 'tile';
        if (opacity !== undefined && opacity < 1) fill.alpha = clamp(opacity, 0, 1);
        return fill;
      }
      case 'hatch': {
        const hatch = this.store.named.get(`hatch:${g['fill-hatch-name']}`);
        const deg = ((angleTenths(at(hatch, 'rotation') ?? at(hatch, 'angle')) % 180) + 180) % 180;
        const diagonal = deg >= 22.5 && deg < 157.5 && !(deg >= 67.5 && deg < 112.5);
        const preset =
          at(hatch, 'style') === 'double' || at(hatch, 'style') === 'triple'
            ? diagonal
              ? 'diagCross'
              : 'cross'
            : deg < 22.5 || deg >= 157.5
              ? 'ltHorz'
              : deg < 67.5
                ? 'ltUpDiag'
                : deg < 112.5
                  ? 'ltVert'
                  : 'ltDnDiag';
        const bg: Color = g['fill-hatch-solid'] === 'true' ? { rgb: hex(g['fill-color']) ?? 'FFFFFF' } : { rgb: 'FFFFFF', alpha: 0 };
        return { type: 'pattern', preset, fg: { rgb: hex(at(hatch, 'color')) ?? '000000' }, bg };
      }
      default:
        return undefined;
    }
  }

  private gradient(name: string | undefined, opacity: number | undefined): Fill | undefined {
    const el = name ? this.store.named.get(`gradient:${name}`) : undefined;
    if (!el) return undefined;
    // LibreOffice 7.6 writes the colours of a multi-colour gradient as stops.
    const listed = kidsOf(el, 'gradient-stop')
      .map((s) => ({ pos: clamp(Number(at(s, 'offset')), 0, 1), rgb: hex(at(s, 'color-value')) }))
      .filter((s): s is { pos: number; rgb: string } => !!s.rgb);
    const seq =
      listed.length >= 2
        ? listed
        : [
            { pos: 0, rgb: hex(at(el, 'start-color')) ?? '000000' },
            { pos: 1, rgb: hex(at(el, 'end-color')) ?? 'FFFFFF' },
          ];
    const style = at(el, 'style') ?? 'linear';
    const border = clamp(pct(at(el, 'border')) ?? 0, 0, 1);
    const stop = (pos: number, rgb: string): GradientStop => ({ pos: Math.round(clamp(pos, 0, 1) * 10_000) / 10_000, color: withAlpha({ rgb }, opacity) });
    let stops: GradientStop[];
    let fill: Fill;
    if (style === 'linear' || style === 'axial') {
      // ODF's angle turns a top-to-bottom gradient anticlockwise; DrawingML's turns a left-to-right one clockwise.
      const angle = round2((((90 - angleTenths(at(el, 'angle'))) % 360) + 360) % 360);
      if (style === 'axial') {
        // The start colour at both edges, the end colour in the middle.
        const half = seq.map((s) => stop(s.pos * 0.5 * (1 - border) + border * 0.5, s.rgb));
        stops = [...half, ...[...half].reverse().map((s) => ({ ...s, pos: Math.round((1 - s.pos) * 10_000) / 10_000 }))];
      } else stops = [...(border > 0 ? [stop(0, seq[0]!.rgb)] : []), ...seq.map((s) => stop(border + s.pos * (1 - border), s.rgb))];
      fill = { type: 'gradient', kind: 'linear', angle, stops: [] };
    } else {
      // Radial kinds run from the end colour in the centre to the start colour at the edge.
      stops = [...seq].reverse().map((s) => stop(1 - s.pos, s.rgb));
      fill = { type: 'gradient', kind: style === 'square' || style === 'rectangular' ? 'rect' : 'radial', stops: [] };
    }
    const unique = stops.filter((s, i) => i === 0 || s.pos !== stops[i - 1]!.pos || s.color.rgb !== stops[i - 1]!.color.rgb).slice(0, 10);
    if (unique.length < 2) return { type: 'solid', color: unique[0]?.color ?? { rgb: seq[0]!.rgb } };
    fill.stops = unique;
    return fill;
  }

  private readLine(g: Rec): Line | undefined {
    const stroke = g['stroke'];
    if (stroke === 'none') return { fill: { type: 'none' } };
    if (stroke !== 'solid' && stroke !== 'dash') return undefined;
    const line: Line = { fill: { type: 'solid', color: withAlpha({ rgb: hex(g['stroke-color']) ?? '000000' }, pct(g['stroke-opacity'])) } };
    const width = len(g['stroke-width']);
    // Zero is a hairline.
    line.width = round2(clamp(width ? width : 0.75, 0, 1584));
    if (stroke === 'dash') line.dash = this.dash(g['stroke-dash'], line.width);
    const join = g['stroke-linejoin'];
    if (join === 'round' || join === 'bevel' || join === 'miter') line.join = join;
    const cap = g['stroke-linecap'];
    if (cap === 'round' || cap === 'square') line.cap = cap;
    else if (cap === 'butt') line.cap = 'flat';
    const head = marker(g['marker-start']);
    const tail = marker(g['marker-end']);
    if (head) line.head = head;
    if (tail) line.tail = tail;
    return line;
  }

  private dash(name: string | undefined, width: number): Line['dash'] {
    const el = name ? this.store.named.get(`stroke-dash:${name}`) : undefined;
    if (!el) return 'dash';
    if (Number(at(el, 'dots2') ?? 0) > 0 && Number(at(el, 'dots1') ?? 0) > 0) return 'dashDot';
    const length = at(el, 'dots1-length');
    const ratio = pct(length) ?? (len(length) ?? 0) / Math.max(width, 0.75);
    return ratio >= 6 ? 'lgDash' : ratio >= 2 ? 'dash' : 'sysDot';
  }

  private shadow(g: Rec): Shadow | undefined {
    if (g['shadow'] !== 'visible' && g['draw:shadow'] !== 'visible') return undefined;
    const dx = len(g['shadow-offset-x']) ?? 2.83;
    const dy = len(g['shadow-offset-y']) ?? 2.83;
    return {
      kind: 'outer',
      color: withAlpha({ rgb: hex(g['shadow-color']) ?? '808080' }, pct(g['shadow-opacity'])),
      blur: round2(clamp(len(g['shadow-blur']) ?? 0, 0, 1000)),
      dist: round2(clamp(Math.hypot(dx, dy), 0, 1000)),
      dir: round2(((((Math.atan2(dy, dx) * 180) / Math.PI) % 360) + 360) % 360),
    };
  }

  private fontOf(rec: Rec): string | undefined {
    const name = rec['font-name'];
    if (name) return this.store.fonts.get(name) ?? name.replace(/_20_/g, ' ');
    return firstFamily(rec['font-family']);
  }

  // ------------------------------------------------------------ media

  /** A package picture (or, with `media`, video or audio) as a `pptx-media:` address. */
  private mediaSrc(href: string | undefined, media = false): string | undefined {
    if (!href) return undefined;
    let path = normalizePath(href.replace(/^vnd\.sun\.star\.Package:/i, ''));
    if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.split('/').includes('..')) return undefined;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Kept as written.
    }
    const name = path.slice(path.lastIndexOf('/') + 1);
    const mime = EXT_MIME[extension(name)];
    if (!mime || mime === 'image/x-emf' || mime === 'image/x-wmf' || (!media && !mime.startsWith('image/'))) return undefined;
    const src = `${PPTX_MEDIA_PREFIX}${path}`;
    if (!this.media.has(path)) this.media.set(path, { src, bytes: new Uint8Array(), mime, name });
    return src;
  }

  /** The first of a frame's pictures WeldSlides can show (a frame may hold an SVG and a PNG of it, or a metafile). */
  private firstImage(images: ONode[]): string | undefined {
    for (const img of images) {
      const src = this.mediaSrc(at(img, 'href'));
      if (src) return src;
    }
    return undefined;
  }

  // ------------------------------------------------------------ tables

  private readTable(el: ElementNode, t: ONode, ctx: Ctx): void {
    const colEls: ONode[] = [];
    const rowEls: { node: ONode; header: boolean }[] = [];
    const collect = (n: ONode, header: boolean, guard: number) => {
      if (guard > 4) return;
      for (const c of n.children) {
        if (c.name === 'table-column') {
          const repeat = clamp(Math.round(Number(at(c, 'number-columns-repeated') ?? 1)), 1, 75);
          for (let i = 0; i < repeat && colEls.length < 75; i++) colEls.push(c);
        } else if (c.name === 'table-row') {
          const repeat = clamp(Math.round(Number(at(c, 'number-rows-repeated') ?? 1)), 1, 500);
          for (let i = 0; i < repeat && rowEls.length < 500; i++) rowEls.push({ node: c, header });
        } else if (c.name === 'table-header-rows') collect(c, true, guard + 1);
        else if (['table-columns', 'table-header-columns', 'table-column-group', 'table-rows', 'table-row-group'].includes(c.name)) collect(c, header, guard + 1);
      }
    };
    collect(t, false, 0);
    const cellsOf = (row: ONode) => {
      const out: ONode[] = [];
      for (const c of row.children) {
        if (c.name !== 'table-cell' && c.name !== 'covered-table-cell') continue;
        const repeat = clamp(Math.round(Number(at(c, 'number-columns-repeated') ?? 1)), 1, 75);
        for (let i = 0; i < repeat && out.length < 75; i++) out.push(c);
      }
      return out;
    };
    const rowCells = rowEls.map((r) => cellsOf(r.node));
    const ncols = clamp(Math.max(colEls.length, ...rowCells.map((c) => c.length)), 1, 75);
    const firstRow = at(t, 'use-first-row-styles') === 'true';
    const cols = Array.from({ length: ncols }, (_, i) => {
      const width = len(merged(ctx.scope.chain('table-column', at(colEls[i], 'style-name')), 'column')['column-width']);
      return { id: this.makeId(), width: Math.max(1, round2(width ?? (el.w || 100 * ncols) / ncols)) };
    });
    const rows: TableData['rows'] = rowEls.map((r, i) => {
      const rp = merged(ctx.scope.chain('table-row', at(r.node, 'style-name')), 'row');
      const height = len(rp['row-height']) ?? len(rp['min-row-height']);
      return { id: this.makeId(), height: Math.max(1, round2(height ?? (el.h ? el.h / rowEls.length : 20))), ...(r.header || (i === 0 && firstRow) ? { header: true } : {}) };
    });
    const cells: Record<string, CellProps> = {};
    rowCells.forEach((list, ri) => {
      list.slice(0, ncols).forEach((cell, ci) => {
        const row = rows[ri]!;
        const col = cols[ci]!;
        const key = `cell:${el.id}:${row.id}:${col.id}`;
        if (cell.name === 'covered-table-cell') {
          this.stories[key] = { text: PARA };
          return;
        }
        const chain = ctx.scope.chain('table-cell', at(cell, 'style-name'));
        const g = merged(chain, 'graphic');
        const cp = merged(chain, 'cell');
        const props: CellProps = {};
        const cs = Math.round(Number(at(cell, 'number-columns-spanned') ?? 1));
        const rs = Math.round(Number(at(cell, 'number-rows-spanned') ?? 1));
        if (cs > 1) props.colSpan = Math.min(cs, ncols - ci);
        if (rs > 1) props.rowSpan = Math.min(rs, rows.length - ri);
        const fill = this.readFill(g);
        const bg = fill?.type === 'solid' ? fill.color.rgb : hex(cp['background-color']);
        if (bg) props.background = `#${bg.toLowerCase()}`;
        const valign = g['textarea-vertical-align'] ?? cp['vertical-align'];
        if (valign && ANCHORS.has(valign)) props.vAlign = valign as CellProps['vAlign'];
        const pad = len(g['padding-left'] ?? cp['padding-left'] ?? cp['padding']);
        if (pad !== undefined) props.padding = round2(clamp(pad, 0, 1000));
        if (Object.keys(props).length) cells[`${row.id}:${col.id}`] = props;
        this.stories[key] = this.readText(cell, ctx.scope, chain, false).content;
      });
    });
    if (!rows.length) rows.push({ id: this.makeId(), height: Math.max(1, round2(el.h || 20)) });
    for (const r of rows) for (const c of cols) this.stories[`cell:${el.id}:${r.id}:${c.id}`] ??= { text: PARA };
    const table: TableData = { rows, cols };
    if (Object.keys(cells).length) table.cells = cells;
    this.tables[el.id] = table;
    this.stories[textStoryId(el.id)] = { text: OBJECT + PARA, objects: [[0, { kind: 'table', id: el.id }]] };
  }

  // ------------------------------------------------------------ text

  private readShapeText(el: ElementNode, container: ONode, ctx: Ctx, chain: OStyle[]): void {
    if (el.placeholder && !ctx.placeholderText) {
      // A master placeholder holds prompt text; footers and numbers keep their look for the slides.
      if (OTHER_TYPES.has(el.placeholder.type)) {
        const level = this.levelStyle(chain);
        if (level) el.levels = [level];
      }
      return;
    }
    const type = el.placeholder?.type;
    const { content, levels } = this.readText(container, ctx.scope, chain, !!type && !TITLE_TYPES.has(type) && !OTHER_TYPES.has(type));
    this.stories[textStoryId(el.id)] = content;
    if (levels.length) el.levels = levels;
  }

  /**
   * The paragraphs and lists of a text container. The shape's own text
   * properties (`chain`) are written onto every run, under the paragraph's
   * and span's. List bullets go into the returned levels, per outline level.
   */
  private readText(container: ONode, scope: StyleScope, chain: OStyle[], bulletsByDefault: boolean): { content: StoryContent; levels: LevelStyle[] } {
    const baseText = mergeText({}, chain);
    const basePara = merged(chain, 'paragraph');
    const embedded = chain.find((s) => s.list)?.list;
    const b = new StoryBuilder();
    const levels: LevelStyle[] = [];
    const bulletSeen = new Set<number>();
    let plainTop = false;
    let listedTop = false;

    const paragraph = (p: ONode, depth: number, list: ONode | undefined, header: boolean) => {
      const lvl = depth < 0 ? 0 : Math.min(depth, 8);
      const pChain = scope.chain('paragraph', at(p, 'style-name'));
      const own = merged(pChain, 'paragraph');
      const rec = mergeText(baseText, pChain);
      // In a list, the indent is the list level's unless the paragraph sets its own.
      const props = this.paraProps({ ...basePara, ...own }, depth < 0 ? { ...basePara, ...own } : own);
      if (lvl > 0) props.style = levelStyleId(lvl);
      if (depth >= 0 && !header && list) {
        const { bullet, para } = this.listLevel(list, lvl);
        if (bullet && !bulletSeen.has(lvl)) {
          bulletSeen.add(lvl);
          while (levels.length < lvl) levels.push({});
          levels[lvl] = { ...levels[lvl], bullet, ...(para ? { para: { ...para, ...levels[lvl]?.para } } : {}) };
        } else if (bullet && JSON.stringify(levels[lvl]?.bullet) !== JSON.stringify(bullet)) this.warnings.add('paragraphBullets');
        if (lvl === 0) listedTop = true;
      } else if (lvl === 0) plainTop = true;
      this.inline(b, p.content, rec, scope, undefined, 0);
      b.endParagraph(props, this.textStyle(rec));
    };
    const walk = (nodes: ONode[], depth: number, list: ONode | undefined, header: boolean, guard: number) => {
      if (guard > MAX_DEPTH) return;
      for (const n of nodes) {
        if (n.name === 'p' || n.name === 'h') paragraph(n, depth, list, header);
        else if (n.name === 'list') {
          const ls = scope.list(at(n, 'style-name')) ?? list ?? embedded;
          for (const item of n.children) {
            if (item.name === 'list-item' || item.name === 'list-header') walk(item.children, depth + 1, ls, item.name === 'list-header', guard + 1);
          }
        }
      }
    };
    walk(container.children, -1, undefined, false, 0);
    if (plainTop && listedTop) this.warnings.add('paragraphBullets');
    else if (plainTop && bulletsByDefault && !levels[0]?.bullet) levels[0] = { ...levels[0], bullet: { type: 'none' } };
    return { content: b.content(), levels: dense(levels) };
  }

  private inline(b: StoryBuilder, content: (ONode | string)[], rec: Rec, scope: StyleScope, link: string | undefined, depth: number): void {
    if (depth > MAX_DEPTH) return;
    let cached: TextStyle | undefined;
    const style = () => (cached ??= this.textStyle(rec, link));
    for (const c of content) {
      if (typeof c === 'string') {
        b.plain(c, style());
        continue;
      }
      switch (c.name) {
        case 'span':
          this.inline(b, c.content, mergeText(rec, scope.chain('text', at(c, 'style-name'))), scope, link, depth + 1);
          break;
        case 's':
          b.literal(' '.repeat(clamp(Math.round(Number(at(c, 'c') ?? 1)), 1, 1000)), style());
          break;
        case 'tab':
          b.literal('\t', style());
          break;
        case 'line-break':
          b.literal(LINE_BREAK, style());
          break;
        case 'a': {
          const href = at(c, 'href');
          const safe = href && /^(https:\/\/|mailto:)/i.test(href) && !/\s/.test(href) ? href.slice(0, 2000) : link;
          this.inline(b, c.content, mergeText(rec, scope.chain('text', at(c, 'style-name'))), scope, safe, depth + 1);
          break;
        }
        case 'page-number':
          b.object({ kind: 'field', field: 'page' }, style());
          break;
        case 'date':
        case 'date-time':
          b.object({ kind: 'field', field: 'date' }, style());
          break;
        case 'annotation':
          this.warnings.add('comments');
          break;
        case 'annotation-end':
        case 'note':
        case 'bookmark':
        case 'bookmark-start':
        case 'bookmark-end':
        case 'reference-mark':
        case 'reference-mark-start':
        case 'reference-mark-end':
        case 'soft-page-break':
        case 'footer':
        case 'header':
        case 'change':
        case 'change-start':
        case 'change-end':
          break;
        default:
          // Fields and other inline elements show their current text.
          this.inline(b, c.content, rec, scope, link, depth + 1);
      }
    }
  }

  private textStyle(rec: Rec, link?: string): TextStyle {
    const s: TextStyle = {};
    const font = this.fontOf(rec);
    if (font) s.font = font.slice(0, 100);
    const size = len(rec['font-size']);
    if (size !== undefined) s.size = round2(clamp(size, 1, 4000));
    const weight = rec['font-weight'];
    if (weight === 'bold' || Number(weight) >= 600) s.bold = true;
    if (rec['font-style'] === 'italic' || rec['font-style'] === 'oblique') s.italic = true;
    const underline = rec['text-underline-style'] ?? rec['text-underline-type'];
    if (underline && underline !== 'none') s.underline = true;
    const strike = rec['text-line-through-style'] ?? rec['text-line-through-type'];
    if (strike && strike !== 'none') s.strike = true;
    const color = hex(rec['color']);
    if (color && rec['use-window-font-color'] !== 'true') s.color = `#${color.toLowerCase()}`;
    if (rec['text-transform'] === 'uppercase') s.allCaps = true;
    else if (rec['font-variant'] === 'small-caps') s.smallCaps = true;
    const position = rec['text-position']?.trim().split(/\s+/)[0];
    if (position === 'super' || (pct(position) ?? 0) > 0) s.script = 'super';
    else if (position === 'sub' || (pct(position) ?? 0) < 0) s.script = 'sub';
    const spacing = rec['letter-spacing'] && rec['letter-spacing'] !== 'normal' ? len(rec['letter-spacing']) : undefined;
    if (spacing) s.spacing = round2(clamp(spacing, -100, 100));
    const highlight = hex(rec['background-color']);
    if (highlight) s.highlight = `#${highlight.toLowerCase()}`;
    if (link) s.link = link;
    return s;
  }

  /** Paragraph properties; `indent` is where the indents come from (none for an outline level). */
  private paraProps(rec: Rec, indent: Rec | undefined): ParaProps {
    const p: ParaProps = {};
    const align = ALIGN[rec['text-align'] ?? ''];
    if (align) p.align = align;
    if (indent) {
      const left = len(indent['margin-left']);
      if (left !== undefined) p.indentLeft = round2(clamp(left, 0, 1000));
      const right = len(indent['margin-right']);
      if (right) p.indentRight = round2(clamp(right, 0, 1000));
      const first = len(indent['text-indent']);
      if (first !== undefined) p.indentFirst = round2(clamp(first, -1000, 1000));
    }
    const before = len(rec['margin-top']);
    if (before) p.spaceBefore = round2(clamp(before, 0, 1000));
    const after = len(rec['margin-bottom']);
    if (after) p.spaceAfter = round2(clamp(after, 0, 1000));
    const lh = rec['line-height'];
    const relative = pct(lh);
    if (relative !== undefined) p.lineHeight = round2(clamp(relative, 0.1, 10));
    else if (len(lh)) p.lineHeightExact = round2(clamp(len(lh)!, 1, 1000));
    if (rec['writing-mode'] === 'rl-tb' || rec['writing-mode'] === 'rl') p.direction = 'rtl';
    return p;
  }

  /** A list style's bullet or number at an outline level, and the indent it gives. */
  private listLevel(list: ONode, lvl: number): { bullet?: Bullet; para?: ParaProps } {
    const el = list.children.find((c) => c.name.startsWith('list-level-style-') && Number(at(c, 'level') ?? 1) === lvl + 1);
    if (!el) return {};
    const tp = kid(el, 'text-properties')?.attrs ?? {};
    let bullet: Bullet;
    if (el.name === 'list-level-style-number') {
      const fmt = at(el, 'num-format') ?? '1';
      if (!fmt) bullet = { type: 'none' };
      else {
        bullet = { type: 'autoNum', format: numberFormat(fmt, at(el, 'num-prefix') ?? '', at(el, 'num-suffix') ?? '') };
        const start = Math.round(Number(at(el, 'start-value') ?? 1));
        if (Number.isFinite(start) && start > 1) bullet.startAt = clamp(start, 1, 9999);
      }
    } else {
      let char = (at(el, 'bullet-char') ?? '•').slice(0, 2);
      const cp = char.codePointAt(0) ?? 0;
      // Symbol-font private use characters have no meaning outside that font.
      if (!char.trim() || (cp >= 0xe000 && cp <= 0xf8ff)) char = '•';
      bullet = { type: 'char', char };
      const font = this.fontOf(tp);
      if (font && !SYMBOL_FONTS.test(font)) bullet.font = font.slice(0, 100);
    }
    if (bullet.type !== 'none') {
      const color = hex(tp['color']);
      if (color && tp['use-window-font-color'] !== 'true') bullet.color = { rgb: color };
      const size = pct(tp['font-size']);
      if (size !== undefined) bullet.size = clamp(size, 0.25, 4);
    }
    const out: { bullet?: Bullet; para?: ParaProps } = { bullet };
    const llp = kid(el, 'list-level-properties');
    const alignment = kid(llp, 'list-level-label-alignment');
    const para: ParaProps = {};
    if (at(llp, 'list-level-position-and-space-mode') === 'label-alignment' && alignment) {
      const left = len(at(alignment, 'margin-left'));
      const first = len(at(alignment, 'text-indent'));
      if (left !== undefined) para.indentLeft = round2(clamp(left, 0, 1000));
      if (first !== undefined) para.indentFirst = round2(clamp(first, -1000, 1000));
    } else {
      const before = len(at(llp, 'space-before'));
      const label = len(at(llp, 'min-label-width'));
      if (before !== undefined || label !== undefined) {
        para.indentLeft = round2(clamp((before ?? 0) + (label ?? 0), 0, 1000));
        if (label) para.indentFirst = round2(clamp(-label, -1000, 1000));
      }
    }
    if (Object.keys(para).length) out.para = para;
    return out;
  }
}

// ---------------------------------------------------------------- story builder

/** Story content built paragraph by paragraph, with ODF's white-space rules. */
class StoryBuilder {
  private text = '';
  private readonly runs: [number, TextStyle][] = [];
  private readonly paras: [number, ParaProps][] = [];
  private readonly objects: [number, ObjectData][] = [];
  private paraStart = true;
  /** The text so far ends in a space that later white space collapses into. */
  private trailing = false;

  private push(s: string, style: TextStyle): void {
    if (!s) return;
    this.runs.push([s.length, style]);
    this.text += s;
  }

  /** Text from the file: runs of white space are one space, none at a paragraph's start. */
  plain(raw: string, style: TextStyle): void {
    let s = clean(raw.replace(/[ \t\r\n]+/g, ' '));
    if (s.startsWith(' ') && (this.paraStart || this.trailing)) s = s.slice(1);
    if (!s) return;
    this.push(s, style);
    this.paraStart = false;
    this.trailing = s.endsWith(' ');
  }

  /** Spaces, tabs and breaks from elements: kept as they are. */
  literal(s: string, style: TextStyle): void {
    this.push(s, style);
    this.paraStart = false;
    this.trailing = false;
  }

  object(data: ObjectData, style: TextStyle): void {
    this.objects.push([this.text.length, data]);
    this.literal(OBJECT, style);
  }

  endParagraph(props: ParaProps, style: TextStyle): void {
    if (this.trailing) {
      this.text = this.text.slice(0, -1);
      const last = this.runs[this.runs.length - 1]!;
      if (--last[0] === 0) this.runs.pop();
    }
    if (Object.keys(props).length) this.paras.push([this.text.length, props]);
    this.push(PARA, style);
    this.paraStart = true;
    this.trailing = false;
  }

  content(): StoryContent {
    const content: StoryContent = { text: this.text || PARA };
    const merged = mergeRuns(this.runs);
    if (this.text && merged.some(([, s]) => Object.keys(s).length)) content.runs = merged;
    if (this.paras.length) content.paras = this.paras;
    if (this.objects.length) content.objects = this.objects;
    return content;
  }
}

// ---------------------------------------------------------------- helpers

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Characters a story cannot hold: control characters other than tab and line ends, and the object mark. */
function clean(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￼]/g, '');
}

function normalizePath(href: string): string {
  return href.trim().replace(/^\.\//, '').replace(/^\/+/, '');
}

function extension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function withAlpha(color: Color, opacity: number | undefined): Color {
  if (opacity !== undefined && opacity < 1) color.alpha = clamp(opacity, 0, 1);
  return color;
}

function toggle(el: ElementNode, key: 'flipH' | 'flipV'): void {
  if (el[key]) delete el[key];
  else el[key] = true;
}

/** Levels without holes, and without empty ones at the end. */
function dense(levels: LevelStyle[]): LevelStyle[] {
  const out = Array.from({ length: levels.length }, (_, i) => levels[i] ?? {});
  while (out.length && !Object.keys(out[out.length - 1]!).length) out.pop();
  return out;
}

function mergeRuns(runs: [number, TextStyle][]): [number, TextStyle][] {
  const out: [number, TextStyle][] = [];
  for (const [n, style] of runs) {
    const last = out[out.length - 1];
    if (last && JSON.stringify(last[1]) === JSON.stringify(style)) last[0] += n;
    else out.push([n, style]);
  }
  while (out.length && !Object.keys(out[out.length - 1]![1]).length) out.pop();
  return out;
}

/** An ODF angle in degrees: unitless gradient and hatch angles are tenths of a degree. */
function angleTenths(v: string | undefined): number {
  const m = /^\s*(-?\d*\.?\d+)\s*(deg|rad|grad)?\s*$/i.exec(v ?? '');
  if (!m) return 0;
  const n = Number(m[1]);
  switch (m[2]?.toLowerCase()) {
    case 'deg':
      return n;
    case 'rad':
      return (n * 180) / Math.PI;
    case 'grad':
      return n * 0.9;
    default:
      return n / 10;
  }
}

/** A transform angle in radians: LibreOffice writes radians without a unit. */
function radians(v: string | undefined): number {
  const m = /^\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*(deg|rad|grad)?\s*$/i.exec(v ?? '');
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2]?.toLowerCase();
  return unit === 'deg' ? (n * Math.PI) / 180 : unit === 'grad' ? (n * Math.PI) / 200 : n;
}

/**
 * `draw:transform`, applied in the order written (`rotate (r) translate (x y)`
 * turns about the origin, then moves). A positive rotation turns anticlockwise.
 */
export function parseTransform(s: string): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, op, args] of s.matchAll(/(rotate|translate|scale|skewX|skewY|matrix)\s*\(([^)]*)\)/g)) {
    const v = args!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    let t: Matrix;
    switch (op) {
      case 'rotate': {
        const a = radians(v[0]);
        t = [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a), 0, 0];
        break;
      }
      case 'translate':
        t = [1, 0, 0, 1, len(v[0]) ?? 0, len(v[1]) ?? 0];
        break;
      case 'scale': {
        const sx = Number(v[0] ?? 1);
        const sy = Number(v[1] ?? v[0] ?? 1);
        t = [Number.isFinite(sx) ? sx : 1, 0, 0, Number.isFinite(sy) ? sy : 1, 0, 0];
        break;
      }
      case 'skewX':
        t = [1, 0, Math.tan(radians(v[0])), 1, 0, 0];
        break;
      case 'skewY':
        t = [1, Math.tan(radians(v[0])), 0, 1, 0, 0];
        break;
      default: {
        const n = v.slice(0, 4).map(Number);
        t = n.length === 4 && n.every(Number.isFinite) ? [n[0]!, n[1]!, n[2]!, n[3]!, len(v[4]) ?? 0, len(v[5]) ?? 0] : [1, 0, 0, 1, 0, 0];
      }
    }
    m = [t[0] * m[0] + t[2] * m[1], t[1] * m[0] + t[3] * m[1], t[0] * m[2] + t[2] * m[3], t[1] * m[2] + t[3] * m[3], t[0] * m[4] + t[2] * m[5] + t[4], t[1] * m[4] + t[3] * m[5] + t[5]];
  }
  return m;
}

function marker(name: string | undefined): ArrowEnd | undefined {
  if (!name) return undefined;
  const n = name.toLowerCase();
  if (n.includes('circle')) return { type: 'oval' };
  if (n.includes('square') || n.includes('diamond')) return { type: 'diamond' };
  if (n.includes('line')) return { type: 'arrow' };
  return { type: 'triangle' };
}

function numberFormat(fmt: string, prefix: string, suffix: string): Bullet['format'] {
  const paren = suffix.startsWith(')');
  switch (fmt) {
    case 'a':
      return paren ? 'alphaLcParenR' : 'alphaLcPeriod';
    case 'A':
      return paren ? 'alphaUcParenR' : 'alphaUcPeriod';
    case 'i':
      return 'romanLcPeriod';
    case 'I':
      return 'romanUcPeriod';
    default:
      if (paren) return prefix.startsWith('(') ? 'arabicParenBoth' : 'arabicParenR';
      return suffix ? 'arabicPeriod' : 'arabicPlain';
  }
}
