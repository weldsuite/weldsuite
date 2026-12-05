/**
 * Reads a PowerPoint file (.pptx) into a presentation snapshot: themes,
 * masters and layouts with their placeholders and text styles, slides with
 * shapes, text, pictures, video, tables, groups and connectors, speaker
 * notes, hidden slides, sections, transitions and animations.
 *
 * Pictures and media come back separately, for the caller to store in
 * WeldDrive; the snapshot points at them as `pptx-media:<name>` until
 * `repointSources` swaps in their WeldDrive addresses.
 *
 * Charts come back as chart values: their embedded workbook (or, without
 * one, their cached values) with the chart over it (chart.ts).
 *
 * What WeldSlides has no place for (charts of other kinds, SmartArt,
 * embedded objects, custom geometry, comments) is reported in `warnings`;
 * where PowerPoint keeps a picture of such an object, the picture is used.
 */

import { keysBetween } from '@weldsuite/board-engine';
import {
  DocModel,
  LINE_BREAK,
  OBJECT,
  PARA,
  newId,
  type CellProps,
  type ObjectData,
  type ParaProps,
  type StoryContent,
  type TableData,
  type TextStyle,
} from '@weldsuite/docs-engine';
import { XmlError, ZipError, localName, openZip, parseXml, type XmlElement, type ZipLimits, type ZipReader } from '@weldsuite/zip-xml';
import { DEFAULT_COLORS, DEFAULT_FONTS } from '../../model/defaults';
import { DEFAULT_PROPS, type PresentationSnapshot } from '../../model/presentation';
import { notesStoryId, ownedStoryIds, textStoryId } from '../../model/presentation';
import {
  LAYOUT_TYPES,
  PLACEHOLDER_TYPES,
  SCHEME_SLOTS,
  SNAPSHOT_VERSION,
  type ArrowEnd,
  type Bullet,
  type Color,
  type ColorAlias,
  type ColorScheme,
  type EffectNode,
  type ElementNode,
  type Fill,
  type LayoutNode,
  type LayoutType,
  type LevelStyle,
  type Line,
  type MasterNode,
  type Placeholder,
  type PlaceholderType,
  type SchemeSlot,
  type SlideNode,
  type SlidesNode,
  type TextStyles,
  type ThemeNode,
} from '../../model/types';
import { isPresetGeometry } from '../../model/geometry-names';
import { DEFAULT_COLOR_MAP, resolveColor, type ColorContext, type ColorMap } from '../../resolve/color';
import { levelStyleId } from '../../resolve/inherit';
import { readPptxChart } from './chart';
import { findTransition, readTiming, readTransition } from './motion';
import { ANGLE, EMU, EXT_MIME, NS, PCT, REL_TYPES, attr, bool, kid, kids, num, points, relAttr, relsPath, resolvePath } from './xml';

export type PptxImportWarning =
  | 'charts'
  | 'smartArt'
  | 'embeddedObjects'
  | 'customGeometry'
  | 'comments'
  | 'audio'
  | 'linkedMedia'
  | 'paragraphBullets'
  | 'missingParts';

export interface PptxMedia {
  /** What the snapshot points to: `pptx-media:<name>`. */
  src: string;
  bytes: Uint8Array;
  mime: string;
  /** File name inside the package (`image1.png`). */
  name: string;
}

export interface PptxImport {
  snapshot: PresentationSnapshot;
  /** Pictures, video and audio the presentation uses, for the caller to store and re-point. */
  media: PptxMedia[];
  warnings: PptxImportWarning[];
  title?: string;
}

export interface ReadPptxOptions {
  /** Most bytes the package may expand to (default 512 MB, the ZIP layer's budget). */
  maxBytes?: number;
  makeId?: () => string;
  /** Most slides read (default 1000). */
  maxSlides?: number;
}

export type PptxImportErrorCode = 'not_pptx' | 'corrupt' | 'too_large' | 'unsupported' | 'encrypted';

export class PptxImportError extends Error {
  constructor(
    message: string,
    readonly code: PptxImportErrorCode,
  ) {
    super(message);
    this.name = 'PptxImportError';
  }
}

export const PPTX_MEDIA_PREFIX = 'pptx-media:';

/** Swaps the `pptx-media:` addresses of a snapshot for stored ones; media without one is removed from the element. */
export function repointSources(snapshot: PresentationSnapshot, srcs: ReadonlyMap<string, string>): PresentationSnapshot {
  const swap = (src: string | undefined) => (src?.startsWith(PPTX_MEDIA_PREFIX) ? srcs.get(src) : src);
  const fixFill = (fill: Fill | undefined): Fill | undefined => {
    if (fill?.type !== 'picture') return fill;
    const src = swap(fill.src);
    return src ? { ...fill, src } : { type: 'none' };
  };
  const nodes = snapshot.nodes.map((node): SlidesNode => {
    if (node.kind === 'element') {
      const out: ElementNode = { ...node };
      if (out.src !== undefined) {
        const src = swap(out.src);
        if (src) out.src = src;
        else delete out.src;
      }
      if (out.fill) out.fill = fixFill(out.fill);
      if (out.media) {
        const src = swap(out.media.src);
        const poster = swap(out.media.poster);
        if (!src) delete out.media;
        else {
          out.media = { ...out.media, src };
          if (poster) out.media.poster = poster;
          else delete out.media.poster;
        }
      }
      return out;
    }
    if ((node.kind === 'slide' || node.kind === 'layout' || node.kind === 'master') && node.background) {
      return { ...node, background: fixFill(node.background) };
    }
    return node;
  });
  return { ...snapshot, nodes };
}

export async function readPptx(bytes: Uint8Array, options: ReadPptxOptions = {}): Promise<PptxImport> {
  const limits: ZipLimits = {};
  if (options.maxBytes) {
    limits.maxTotalSize = options.maxBytes;
    limits.maxEntrySize = options.maxBytes;
  }
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    // An OLE compound file: an encrypted .pptx, or the old binary .ppt.
    throw new PptxImportError('This presentation is password-protected or in the old .ppt format', 'encrypted');
  }
  let zip: ZipReader;
  try {
    zip = openZip(bytes, limits);
  } catch (e) {
    throw importError(e);
  }
  try {
    return await new PptxReader(zip, options).read();
  } catch (e) {
    throw importError(e);
  }
}

function importError(e: unknown): PptxImportError {
  if (e instanceof PptxImportError) return e;
  if (e instanceof ZipError) {
    if (e.code === 'not_zip') return new PptxImportError('This file is not a PowerPoint presentation', 'not_pptx');
    if (e.code === 'too_large') return new PptxImportError(e.message, 'too_large');
    return new PptxImportError(e.message, e.code === 'unsupported' ? 'unsupported' : 'corrupt');
  }
  if (e instanceof XmlError) return new PptxImportError('The presentation is damaged', 'corrupt');
  throw e;
}

interface Rel {
  type: string;
  target: string;
  external: boolean;
}

interface Part {
  path: string;
  root: XmlElement;
  rels: Map<string, Rel>;
}

/** What a part's shapes resolve against: colours, inherited placeholder boxes, owner id. */
interface PartScope {
  owner: string;
  part: Part;
  colors: ColorContext;
  /** Placeholder boxes of the layout and master behind this part, nearest first. */
  inherited: ElementNode[][];
  /** cNvPr id → element id, for connectors and animations. */
  shapeIds: Map<string, string>;
  /** Connectors whose ends glue to shape ids, fixed once the part is read. */
  glue: { el: ElementNode; start?: string; end?: string; startSite?: number; endSite?: number }[];
  /** Read text for placeholders here (slides) or only for plain shapes (layouts, masters). */
  placeholderText: boolean;
}

const SLOT_SET: ReadonlySet<string> = new Set(SCHEME_SLOTS);
const PH_SET: ReadonlySet<string> = new Set(PLACEHOLDER_TYPES);
const LAYOUT_SET: ReadonlySet<string> = new Set(LAYOUT_TYPES);
const ALIGN: Record<string, ParaProps['align']> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' };
const ANCHOR: Record<string, ElementNode['anchor']> = { t: 'top', ctr: 'middle', b: 'bottom' };
const DASH_SET: ReadonlySet<string> = new Set(['solid', 'dot', 'dash', 'lgDash', 'dashDot', 'lgDashDot', 'lgDashDotDot', 'sysDash', 'sysDot', 'sysDashDot', 'sysDashDotDot']);
const ARROWS: ReadonlySet<string> = new Set(['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow']);

class PptxReader {
  private readonly makeId: () => string;
  private readonly nodes: SlidesNode[] = [];
  private readonly stories: Record<string, StoryContent> = {};
  private readonly tables: Record<string, TableData> = {};
  private readonly media = new Map<string, PptxMedia>();
  private readonly warnings = new Set<PptxImportWarning>();
  private readonly themes = new Map<string, ThemeNode>();
  /** Chart frames read so far, filled in from their chart parts once every slide is read. */
  private readonly charts: { el: ElementNode; path: string; colors: ColorContext }[] = [];

  constructor(
    private readonly zip: ZipReader,
    private readonly options: ReadPptxOptions,
  ) {
    this.makeId = options.makeId ?? newId;
  }

  private async loadPart(path: string): Promise<Part | null> {
    const xml = await this.zip.readText(path);
    if (xml === null) return null;
    const root = parseXml(xml);
    const rels = new Map<string, Rel>();
    const relXml = await this.zip.readText(relsPath(path));
    if (relXml !== null) {
      for (const r of kids(parseXml(relXml), 'Relationship')) {
        const id = attr(r, 'Id');
        const target = attr(r, 'Target');
        if (!id || target === undefined) continue;
        const external = attr(r, 'TargetMode') === 'External';
        rels.set(id, { type: attr(r, 'Type') ?? '', target: external ? target : resolvePath(path, target), external });
      }
    }
    return { path, root, rels };
  }

  async read(): Promise<PptxImport> {
    let presPath = 'ppt/presentation.xml';
    const relsXml = await this.zip.readText('_rels/.rels');
    if (relsXml) {
      for (const r of kids(parseXml(relsXml), 'Relationship')) {
        if (attr(r, 'Type') === REL_TYPES.officeDocument) presPath = resolvePath('', attr(r, 'Target') ?? presPath);
      }
    }
    const pres = await this.loadPart(presPath);
    if (!pres || localName(pres.root.name) !== 'presentation') throw new PptxImportError('This file is not a PowerPoint presentation', 'not_pptx');

    const sz = kid(pres.root, 'sldSz');
    const props = {
      ...DEFAULT_PROPS,
      width: clamp(points(attr(sz, 'cx'), DEFAULT_PROPS.width), 72, 4000),
      height: clamp(points(attr(sz, 'cy'), DEFAULT_PROPS.height), 72, 4000),
      ...(num(attr(pres.root, 'firstSlideNum'), 1) !== 1 ? { firstSlideNumber: num(attr(pres.root, 'firstSlideNum'), 1) } : {}),
    };

    // Masters and their layouts.
    const layoutByPath = new Map<string, { node: LayoutNode; scope: PartScope }>();
    const masterIds = kids(kid(pres.root, 'sldMasterIdLst'), 'sldMasterId');
    const masterKeys = keysBetween(null, null, Math.max(1, masterIds.length));
    for (const [mi, m] of masterIds.entries()) {
      const rel = pres.rels.get(relAttr(m, 'id') ?? '');
      const part = rel && !rel.external ? await this.loadPart(rel.target) : null;
      if (!part) {
        this.warnings.add('missingParts');
        continue;
      }
      await this.readMaster(part, masterKeys[mi]!, layoutByPath);
    }
    if (!this.nodes.some((n) => n.kind === 'master')) throw new PptxImportError('The presentation has no slide master', 'corrupt');

    // Slides.
    const sections = readSections(pres.root);
    const slideIds = kids(kid(pres.root, 'sldIdLst'), 'sldId').slice(0, this.options.maxSlides ?? 1000);
    const slideKeys = keysBetween(null, null, Math.max(1, slideIds.length));
    const firstLayout = [...layoutByPath.values()][0]!;
    for (const [si, s] of slideIds.entries()) {
      const rel = pres.rels.get(relAttr(s, 'id') ?? '');
      const part = rel && !rel.external ? await this.loadPart(rel.target) : null;
      if (!part) {
        this.warnings.add('missingParts');
        continue;
      }
      const layoutRel = [...part.rels.values()].find((r) => r.type === REL_TYPES.slideLayout);
      const layout = (layoutRel && layoutByPath.get(layoutRel.target)) ?? firstLayout;
      await this.readSlide(part, layout, slideKeys[si]!, sections.get(attr(s, 'id') ?? ''));
    }

    await this.finishCharts();
    // Bytes last, so a picture used on many slides is read once.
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
    const xml = await this.zip.readText('docProps/core.xml');
    if (!xml) return undefined;
    const t = kid(parseXml(xml), 'title')?.text.trim();
    return t ? t.slice(0, 200) : undefined;
  }

  // ------------------------------------------------------------ design

  private async theme(part: Part): Promise<ThemeNode> {
    const rel = [...part.rels.values()].find((r) => r.type === REL_TYPES.theme && !r.external);
    const key = rel?.target ?? '';
    const existing = this.themes.get(key);
    if (existing) return existing;
    const themePart = rel ? await this.loadPart(rel.target) : null;
    const theme = readTheme(themePart?.root, this.makeId());
    this.themes.set(key, theme);
    this.nodes.push(theme);
    return theme;
  }

  private async readMaster(part: Part, order: string, layouts: Map<string, { node: LayoutNode; scope: PartScope }>): Promise<void> {
    const theme = await this.theme(part);
    const root = part.root;
    const colorMap = readColorMap(kid(root, 'clrMap'));
    const master: MasterNode = { id: this.makeId(), kind: 'master', order, name: kid(root, 'cSld') ? attr(kid(root, 'cSld'), 'name') || 'Master' : 'Master', theme: theme.id };
    const scope: PartScope = {
      owner: master.id,
      part,
      colors: { colors: theme.colors, map: { ...DEFAULT_COLOR_MAP, ...colorMap } },
      inherited: [],
      shapeIds: new Map(),
      glue: [],
      placeholderText: false,
    };
    if (Object.keys(colorMap).length && !isDefaultMap(colorMap)) master.colorMap = colorMap;
    const bg = this.readBackground(kid(kid(root, 'cSld'), 'bg'), scope);
    if (bg) master.background = bg;
    const tx = kid(root, 'txStyles');
    const textStyles: TextStyles = {};
    const title = readLevels(kid(tx, 'titleStyle'), scope.colors);
    const body = readLevels(kid(tx, 'bodyStyle'), scope.colors);
    const other = readLevels(kid(tx, 'otherStyle'), scope.colors);
    if (title.length) textStyles.title = title;
    if (body.length) textStyles.body = body;
    if (other.length) textStyles.other = other;
    if (Object.keys(textStyles).length) master.textStyles = textStyles;
    this.nodes.push(master);
    const masterElements = this.readTree(kid(kid(root, 'cSld'), 'spTree'), scope);

    const layoutIds = kids(kid(root, 'sldLayoutIdLst'), 'sldLayoutId');
    const keys = keysBetween(null, null, Math.max(1, layoutIds.length));
    for (const [li, l] of layoutIds.entries()) {
      const rel = part.rels.get(relAttr(l, 'id') ?? '');
      const lp = rel && !rel.external ? await this.loadPart(rel.target) : null;
      if (!lp) continue;
      const lroot = lp.root;
      const type = attr(lroot, 'type');
      const layout: LayoutNode = {
        id: this.makeId(),
        kind: 'layout',
        master: master.id,
        order: keys[li]!,
        name: (attr(kid(lroot, 'cSld'), 'name') ?? '').slice(0, 200) || 'Layout',
        ...(type && LAYOUT_SET.has(type) ? { type: type as LayoutType } : {}),
      };
      if (attr(lroot, 'showMasterSp') === '0') layout.showMaster = false;
      const override = readColorMap(kid(kid(lroot, 'clrMapOvr'), 'overrideClrMapping'));
      if (Object.keys(override).length) layout.colorMap = override;
      const lscope: PartScope = {
        owner: layout.id,
        part: lp,
        colors: { colors: theme.colors, map: { ...scope.colors.map, ...override } },
        inherited: [masterElements],
        shapeIds: new Map(),
        glue: [],
        placeholderText: false,
      };
      const lbg = this.readBackground(kid(kid(lroot, 'cSld'), 'bg'), lscope);
      if (lbg) layout.background = lbg;
      this.nodes.push(layout);
      const elements = this.readTree(kid(kid(lroot, 'cSld'), 'spTree'), lscope);
      lscope.inherited = [elements, masterElements];
      layouts.set(lp.path, { node: layout, scope: lscope });
    }
    if (!layoutIds.length) {
      // A master without layouts: give it a blank one, so slides have something to use.
      const layout: LayoutNode = { id: this.makeId(), kind: 'layout', master: master.id, order: keys[0]!, name: 'Blank', type: 'blank' };
      this.nodes.push(layout);
      layouts.set(`${part.path}#blank`, {
        node: layout,
        scope: { ...scope, owner: layout.id, inherited: [[], masterElements], shapeIds: new Map(), glue: [] },
      });
    }
  }

  private async readSlide(part: Part, layout: { node: LayoutNode; scope: PartScope }, order: string, section: string | undefined): Promise<void> {
    const root = part.root;
    const slide: SlideNode = { id: this.makeId(), kind: 'slide', layout: layout.node.id, order };
    if (attr(root, 'show') === '0') slide.hidden = true;
    if (attr(root, 'showMasterSp') === '0') slide.hideMasterShapes = true;
    if (section) slide.section = section.slice(0, 200);
    const override = readColorMap(kid(kid(root, 'clrMapOvr'), 'overrideClrMapping'));
    const scope: PartScope = {
      owner: slide.id,
      part,
      colors: { colors: layout.scope.colors.colors, map: { ...layout.scope.colors.map, ...override } },
      inherited: layout.scope.inherited,
      shapeIds: new Map(),
      glue: [],
      placeholderText: true,
    };
    const bg = this.readBackground(kid(kid(root, 'cSld'), 'bg'), scope);
    if (bg) slide.background = bg;
    Object.assign(slide, readTransitionSafe(root));
    this.nodes.push(slide);
    this.readTree(kid(kid(root, 'cSld'), 'spTree'), scope);

    // Animations.
    const effects = readTiming(kid(root, 'timing'));
    const fxKeys = keysBetween(null, null, Math.max(1, effects.length));
    let n = 0;
    for (const e of effects) {
      const target = scope.shapeIds.get(e.spid);
      if (!target) continue;
      const { spid: _spid, triggerSpid, ...rest } = e;
      void _spid;
      const node: EffectNode = { ...rest, id: this.makeId(), kind: 'effect', slide: slide.id, order: fxKeys[n++]!, target };
      if (rest.trigger === 'shape') {
        const shape = triggerSpid ? scope.shapeIds.get(triggerSpid) : undefined;
        if (shape) node.triggerShape = shape;
        else node.trigger = 'click';
      }
      this.nodes.push(node);
    }

    // Speaker notes.
    const notesRel = [...part.rels.values()].find((r) => r.type === REL_TYPES.notesSlide && !r.external);
    const notes = notesRel ? await this.loadPart(notesRel.target) : null;
    if (notes) {
      const body = kids(kid(kid(notes.root, 'cSld'), 'spTree'), 'sp').find((sp) => {
        const ph = kid(kid(kid(sp, 'nvSpPr'), 'nvPr'), 'ph');
        return ph && (attr(ph, 'type') ?? 'body') === 'body';
      });
      const tx = kid(body, 'txBody');
      if (tx) {
        const content = this.readParagraphs(tx, { ...scope, part: notes }, []);
        if (content.text.length > 1 || content.runs?.length) this.stories[notesStoryId(slide.id)] = content;
      }
    }
    if ([...part.rels.values()].some((r) => r.type.endsWith('/comments'))) this.warnings.add('comments');
  }

  private readBackground(bg: XmlElement | undefined, scope: PartScope): Fill | undefined {
    if (!bg) return undefined;
    const bgPr = kid(bg, 'bgPr');
    if (bgPr) return this.readFill(bgPr, scope);
    const ref = kid(bg, 'bgRef');
    if (ref) {
      const color = readColor(ref);
      if (color) return { type: 'solid', color };
    }
    return undefined;
  }

  // ------------------------------------------------------------ shapes

  private readTree(tree: XmlElement | undefined, scope: PartScope): ElementNode[] {
    if (!tree) return [];
    const out: ElementNode[] = [];
    this.readChildren(tree, scope, null, out, identity());
    this.nodes.push(...out);
    // Connector ends glued to shapes read later in the tree.
    for (const g of scope.glue) {
      if (g.start && g.el.start) {
        const id = scope.shapeIds.get(g.start);
        if (id) g.el.start = { ...g.el.start, el: id, ...(g.startSite ? { site: g.startSite } : {}) };
      }
      if (g.end && g.el.end) {
        const id = scope.shapeIds.get(g.end);
        if (id) g.el.end = { ...g.el.end, el: id, ...(g.endSite ? { site: g.endSite } : {}) };
      }
    }
    return out;
  }

  private readChildren(container: XmlElement, scope: PartScope, parent: string | null, out: ElementNode[], map: GroupMap): void {
    const items: XmlElement[] = [];
    for (const c of container.children) {
      const name = localName(c.name);
      if (name === 'AlternateContent') {
        const choice = kid(c, 'Choice');
        if (choice?.children.some(isChartEx)) this.warnings.add('charts');
        const usable = choice?.children.filter((x) => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame'].includes(localName(x.name)) && !isOle(x) && !isChartEx(x));
        items.push(...(usable?.length ? usable : (kid(c, 'Fallback')?.children ?? [])));
      } else items.push(c);
    }
    const shapes = items.filter((c) => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'contentPart'].includes(localName(c.name)));
    const keys = keysBetween(null, null, Math.max(1, shapes.length));
    shapes.forEach((c, i) => {
      const el = this.readElement(c, scope, parent, keys[i]!, map, out);
      if (el) out.push(el);
    });
  }

  private base(nv: XmlElement | undefined, scope: PartScope, parent: string | null, order: string, type: ElementNode['type']): ElementNode {
    const cNvPr = kid(nv, 'cNvPr');
    const el: ElementNode = { id: this.makeId(), kind: 'element', type, owner: scope.owner, order, x: 0, y: 0, w: 0, h: 0 };
    if (parent) el.parent = parent;
    const name = attr(cNvPr, 'name');
    if (name) el.name = name.slice(0, 200);
    const descr = attr(cNvPr, 'descr');
    if (descr) el.alt = descr.slice(0, 2000);
    if (attr(cNvPr, 'hidden') === '1') el.hidden = true;
    if (findDeep(cNvPr, 'decorative')) el.decorative = true;
    const link = this.readLink(kid(cNvPr, 'hlinkClick'), scope);
    if (link) el.link = link;
    const id = attr(cNvPr, 'id');
    if (id) scope.shapeIds.set(id, el.id);
    const ph = kid(kid(nv, 'nvPr'), 'ph');
    if (ph) {
      const t = attr(ph, 'type') ?? 'obj';
      const placeholder: Placeholder = { type: (PH_SET.has(t) ? t : 'obj') as PlaceholderType };
      const idx = attr(ph, 'idx');
      if (idx !== undefined && Number.isInteger(Number(idx))) placeholder.idx = Math.min(Number(idx), 2 ** 31 - 1);
      el.placeholder = placeholder;
    }
    return el;
  }

  private readLink(h: XmlElement | undefined, scope: PartScope): string | undefined {
    if (!h) return undefined;
    const action = attr(h, 'action') ?? '';
    const jump = /jump=(\w+)/.exec(action)?.[1];
    if (jump) return { nextslide: 'next', previousslide: 'prev', firstslide: 'first', lastslide: 'last', endshow: 'last' }[jump];
    const rel = scope.part.rels.get(relAttr(h, 'id') ?? '');
    if (!rel) return undefined;
    if (rel.external) return /^(https:\/\/|mailto:)/i.test(rel.target) && !/\s/.test(rel.target) ? rel.target.slice(0, 2000) : undefined;
    // Slide jumps are resolved to slide ids only where the slide is known; skipped otherwise.
    return undefined;
  }

  private readElement(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap, out: ElementNode[]): ElementNode | null {
    switch (localName(c.name)) {
      case 'sp':
        return this.readShape(c, scope, parent, order, map);
      case 'pic':
        return this.readPicture(c, scope, parent, order, map);
      case 'cxnSp':
        return this.readConnector(c, scope, parent, order, map);
      case 'grpSp':
        return this.readGroup(c, scope, parent, order, map, out);
      case 'graphicFrame':
        return this.readFrame(c, scope, parent, order, map);
      default:
        return null;
    }
  }

  private place(el: ElementNode, xfrm: XmlElement | undefined, map: GroupMap, scope: PartScope): void {
    if (xfrm && kid(xfrm, 'off') && kid(xfrm, 'ext')) {
      const off = kid(xfrm, 'off');
      const ext = kid(xfrm, 'ext');
      const box = applyGroup(map, num(attr(off, 'x'), 0), num(attr(off, 'y'), 0), num(attr(ext, 'cx'), 0), num(attr(ext, 'cy'), 0));
      el.x = round2(box.x / EMU);
      el.y = round2(box.y / EMU);
      el.w = round2(Math.max(0, box.w / EMU));
      el.h = round2(Math.max(0, box.h / EMU));
      const rot = num(attr(xfrm, 'rot'), 0) / ANGLE;
      if (rot) el.rotation = round2(((rot % 360) + 360) % 360);
      if (bool(attr(xfrm, 'flipH'))) el.flipH = true;
      if (bool(attr(xfrm, 'flipV'))) el.flipV = true;
      return;
    }
    // A placeholder without a box of its own takes its layout's or master's.
    if (el.placeholder) {
      const from = inheritedBox(el.placeholder, scope.inherited);
      if (from) {
        el.x = from.x;
        el.y = from.y;
        el.w = from.w;
        el.h = from.h;
      }
    }
  }

  private readSpPr(el: ElementNode, spPr: XmlElement | undefined, style: XmlElement | undefined, scope: PartScope, map: GroupMap): void {
    this.place(el, kid(spPr, 'xfrm'), map, scope);
    const prst = kid(spPr, 'prstGeom');
    if (prst) {
      const name = attr(prst, 'prst') ?? 'rect';
      if (isPresetGeometry(name)) {
        if (name !== 'rect' || !el.placeholder) el.geometry = name;
      } else {
        el.geometry = 'rect';
      }
      const adjust: Record<string, number> = {};
      for (const gd of kids(kid(prst, 'avLst'), 'gd')) {
        const m = /^val\s+(-?\d+)/.exec(attr(gd, 'fmla') ?? '');
        const gname = attr(gd, 'name');
        if (m && gname && /^[a-zA-Z0-9]{1,16}$/.test(gname)) adjust[gname] = Number(m[1]);
      }
      if (Object.keys(adjust).length) el.adjust = adjust;
    } else if (kid(spPr, 'custGeom')) {
      this.warnings.add('customGeometry');
      el.geometry = 'rect';
    }
    const fill = this.readFill(spPr, scope);
    if (fill) el.fill = fill;
    else if (style) {
      const ref = kid(style, 'fillRef');
      if (ref && num(attr(ref, 'idx'), 0) > 0) {
        const color = readColor(ref);
        if (color) el.fill = { type: 'solid', color };
      }
    }
    const ln = kid(spPr, 'ln');
    const line = ln ? this.readLine(ln, scope) : undefined;
    const ref = kid(style, 'lnRef');
    if (line) {
      if (!line.fill && ref && num(attr(ref, 'idx'), 0) > 0) {
        const color = readColor(ref);
        if (color) line.fill = { type: 'solid', color };
      }
      if (line.fill && line.width === undefined && ref) line.width = [0.75, 0.5, 1, 1.5][num(attr(ref, 'idx'), 0)] ?? 1;
      el.line = line;
    } else if (ref && num(attr(ref, 'idx'), 0) > 0) {
      const color = readColor(ref);
      if (color) el.line = { fill: { type: 'solid', color }, width: [0.75, 0.5, 1, 1.5][num(attr(ref, 'idx'), 0)] ?? 1 };
    }
    const fx = kid(spPr, 'effectLst');
    if (fx) {
      const outer = kid(fx, 'outerShdw');
      const inner = kid(fx, 'innerShdw');
      const sh = outer ?? inner;
      const color = sh ? readColor(sh) : undefined;
      if (sh && color) {
        el.shadow = {
          kind: outer ? 'outer' : 'inner',
          color,
          blur: round2(points(attr(sh, 'blurRad'), 0)),
          dist: round2(points(attr(sh, 'dist'), 0)),
          dir: round2(num(attr(sh, 'dir'), 0) / ANGLE),
        };
      }
      const glow = kid(fx, 'glow');
      const gc = glow ? readColor(glow) : undefined;
      if (glow && gc) el.glow = { color: gc, radius: round2(points(attr(glow, 'rad'), 0)) };
      const soft = kid(fx, 'softEdge');
      if (soft) el.softEdge = round2(points(attr(soft, 'rad'), 0));
    }
  }

  private readFill(container: XmlElement | undefined, scope: PartScope): Fill | undefined {
    if (!container) return undefined;
    for (const c of container.children) {
      switch (localName(c.name)) {
        case 'noFill':
          return { type: 'none' };
        case 'solidFill': {
          const color = readColor(c);
          return color ? { type: 'solid', color } : undefined;
        }
        case 'gradFill': {
          const stops = kids(kid(c, 'gsLst'), 'gs')
            .map((gs) => ({ pos: clamp(num(attr(gs, 'pos'), 0) / PCT, 0, 1), color: readColor(gs) }))
            .filter((s): s is { pos: number; color: Color } => !!s.color)
            .slice(0, 10);
          if (stops.length < 2) return stops[0] ? { type: 'solid', color: stops[0].color } : undefined;
          const lin = kid(c, 'lin');
          const path = kid(c, 'path');
          if (path) return { type: 'gradient', stops, kind: attr(path, 'path') === 'rect' ? 'rect' : 'radial' };
          return { type: 'gradient', stops, kind: 'linear', angle: round2(num(attr(lin, 'ang'), 0) / ANGLE) };
        }
        case 'blipFill': {
          const src = this.mediaSrc(relAttr(kid(c, 'blip'), 'embed'), scope);
          if (!src) return undefined;
          const fill: Fill = { type: 'picture', src };
          const crop = readCrop(kid(c, 'srcRect'));
          if (crop) fill.crop = crop;
          if (kid(c, 'tile')) fill.mode = 'tile';
          const amt = attr(kid(kid(c, 'blip'), 'alphaModFix'), 'amt');
          if (amt !== undefined) fill.alpha = clamp(Number(amt) / PCT, 0, 1);
          return fill;
        }
        case 'pattFill': {
          const fg = readColor(kid(c, 'fgClr')) ?? { scheme: 'tx1' };
          const bg = readColor(kid(c, 'bgClr')) ?? { scheme: 'bg1' };
          return { type: 'pattern', preset: (attr(c, 'prst') ?? 'pct50').slice(0, 32), fg, bg };
        }
        case 'grpFill':
          return undefined;
      }
    }
    return undefined;
  }

  private readLine(ln: XmlElement, scope: PartScope): Line {
    const line: Line = {};
    const w = attr(ln, 'w');
    if (w !== undefined) line.width = round2(points(w, 0));
    const fill = this.readFill(ln, scope);
    if (fill && fill.type !== 'picture' && fill.type !== 'pattern') line.fill = fill;
    const dash = attr(kid(ln, 'prstDash'), 'val');
    if (dash && DASH_SET.has(dash)) line.dash = dash as Line['dash'];
    const cap = attr(ln, 'cap');
    if (cap) line.cap = cap === 'rnd' ? 'round' : cap === 'sq' ? 'square' : 'flat';
    if (kid(ln, 'round')) line.join = 'round';
    else if (kid(ln, 'bevel')) line.join = 'bevel';
    else if (kid(ln, 'miter')) line.join = 'miter';
    const cmpd = attr(ln, 'cmpd');
    const compound = ({ dbl: 'double', thickThin: 'thickThin', thinThick: 'thinThick', tri: 'triple' } as const)[cmpd ?? ''];
    if (compound) line.compound = compound;
    const end = (e: XmlElement | undefined): ArrowEnd | undefined => {
      const type = attr(e, 'type');
      if (!e || !type || type === 'none' || !ARROWS.has(type)) return undefined;
      const out: ArrowEnd = { type: type as ArrowEnd['type'] };
      const size = (v: string | undefined) => (v === 'sm' || v === 'med' || v === 'lg' ? v : undefined);
      const wv = size(attr(e, 'w'));
      const lv = size(attr(e, 'len'));
      if (wv) out.w = wv;
      if (lv) out.len = lv;
      return out;
    };
    const head = end(kid(ln, 'headEnd'));
    const tail = end(kid(ln, 'tailEnd'));
    if (head) line.head = head;
    if (tail) line.tail = tail;
    return line;
  }

  private mediaSrc(rid: string | undefined, scope: PartScope): string | undefined {
    const rel = rid ? scope.part.rels.get(rid) : undefined;
    if (!rel || rel.external) return undefined;
    const name = rel.target.slice(rel.target.lastIndexOf('/') + 1);
    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    const mime = EXT_MIME[ext];
    if (!mime || mime === 'image/x-emf' || mime === 'image/x-wmf') return undefined;
    const src = `${PPTX_MEDIA_PREFIX}${rel.target.replace(/^ppt\//, '')}`;
    if (!this.media.has(rel.target)) this.media.set(rel.target, { src, bytes: new Uint8Array(), mime, name });
    return src;
  }

  private readShape(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap): ElementNode | null {
    const nv = kid(c, 'nvSpPr');
    const el = this.base(nv, scope, parent, order, 'shape');
    if (attr(kid(nv, 'cNvSpPr'), 'txBox') === '1') el.textBox = true;
    this.readSpPr(el, kid(c, 'spPr'), kid(c, 'style'), scope, map);
    const tx = kid(c, 'txBody');
    if (tx) this.readTextBody(el, tx, scope, kid(c, 'style'));
    return el;
  }

  private readTextBody(el: ElementNode, tx: XmlElement, scope: PartScope, style: XmlElement | undefined): void {
    const body = kid(tx, 'bodyPr');
    if (body) {
      const anchor = ANCHOR[attr(body, 'anchor') ?? ''];
      if (anchor) el.anchor = anchor;
      if (attr(body, 'anchorCtr') === '1') el.anchorCenter = true;
      const ins = ['lIns', 'tIns', 'rIns', 'bIns'].map((k) => attr(body, k));
      if (ins.some((v) => v !== undefined)) {
        const d = [7.2, 3.6, 7.2, 3.6];
        el.insets = ins.map((v, i) => round2(v === undefined ? d[i]! : points(v, d[i]!))) as [number, number, number, number];
      }
      const wrap = attr(body, 'wrap');
      if (wrap === 'none') el.wrap = false;
      const vert = attr(body, 'vert');
      if (vert === 'vert' || vert === 'eaVert' || vert === 'wordArtVert') el.direction = 'vert';
      else if (vert === 'vert270') el.direction = 'vert270';
      const cols = num(attr(body, 'numCol'), 1);
      if (cols > 1) el.columns = Math.min(16, Math.round(cols));
      const gap = attr(body, 'spcCol');
      if (gap) el.columnGap = round2(points(gap, 0));
      const norm = kid(body, 'normAutofit');
      if (norm) {
        el.autofit = 'shrink';
        const fs = attr(norm, 'fontScale');
        if (fs) el.fontScale = clamp(Number(fs) / PCT, 0.1, 1);
        const lr = attr(norm, 'lnSpcReduction');
        if (lr) el.lineReduction = clamp(Number(lr) / PCT, 0, 0.9);
      } else if (kid(body, 'spAutoFit')) el.autofit = 'resize';
      else if (kid(body, 'noAutofit')) el.autofit = 'none';
    }
    const levels = readLevels(kid(tx, 'lstStyle'), scope.colors);
    const fontColor = style ? readColor(kid(style, 'fontRef')) : undefined;
    if (fontColor && !levels[0]?.color) {
      levels[0] = { ...(levels[0] ?? {}), color: fontColor };
    }
    // A placeholder on a layout or master holds prompt text: only its look matters.
    if (el.placeholder && !scope.placeholderText) {
      if (levels.length) el.levels = levels;
      return;
    }
    const content = this.readParagraphs(tx, scope, levels);
    if (levels.length) el.levels = trimLevels(levels);
    this.stories[textStoryId(el.id)] = content;
  }

  /** The paragraphs of a text body as story content. Paragraph bullets go into `levels` (per outline level). */
  private readParagraphs(tx: XmlElement, scope: PartScope, levels: LevelStyle[]): StoryContent {
    let text = '';
    const runs: [number, TextStyle][] = [];
    const paras: [number, ParaProps][] = [];
    const objects: [number, ObjectData][] = [];
    const push = (s: string, style: TextStyle) => {
      if (!s) return;
      runs.push([s.length, style]);
      text += s;
    };
    const bulletSeen = new Set<number>();
    const ps = kids(tx, 'p');
    for (const p of ps) {
      const pPr = kid(p, 'pPr');
      const lvl = clamp(num(attr(pPr, 'lvl'), 0), 0, 8);
      const props: ParaProps = {};
      if (lvl > 0) props.style = levelStyleId(lvl);
      const align = ALIGN[attr(pPr, 'algn') ?? ''];
      if (align) props.align = align;
      const marL = attr(pPr, 'marL');
      if (marL !== undefined) props.indentLeft = round2(points(marL, 0));
      const indent = attr(pPr, 'indent');
      if (indent !== undefined) props.indentFirst = round2(points(indent, 0));
      if (attr(pPr, 'rtl') === '1') props.direction = 'rtl';
      Object.assign(props, readSpacing(pPr));
      const bullet = readBullet(pPr);
      if (bullet && !bulletSeen.has(lvl)) {
        bulletSeen.add(lvl);
        const current = levels[lvl]?.bullet;
        if (!current || JSON.stringify(current) !== JSON.stringify(bullet)) {
          for (let i = levels.length; i < lvl; i++) levels[i] = levels[i] ?? {};
          levels[lvl] = { ...(levels[lvl] ?? {}), bullet };
        }
      } else if (bullet && JSON.stringify(levels[lvl]?.bullet) !== JSON.stringify(bullet)) {
        this.warnings.add('paragraphBullets');
      }
      for (const r of p.children) {
        const name = localName(r.name);
        if (name === 'r') push(decode(kid(r, 't')?.text ?? ''), this.readRunStyle(kid(r, 'rPr'), scope));
        else if (name === 'br') push(LINE_BREAK, this.readRunStyle(kid(r, 'rPr'), scope));
        else if (name === 'fld') {
          const type = attr(r, 'type') ?? '';
          const style = this.readRunStyle(kid(r, 'rPr'), scope);
          if (type === 'slidenum') {
            objects.push([text.length, { kind: 'field', field: 'page' }]);
            push(OBJECT, style);
          } else if (type.startsWith('datetime')) {
            objects.push([text.length, { kind: 'field', field: 'date' }]);
            push(OBJECT, style);
          } else push(decode(kid(r, 't')?.text ?? ''), style);
        }
      }
      if (Object.keys(props).length) paras.push([text.length, props]);
      push(PARA, this.readRunStyle(kid(p, 'endParaRPr'), scope));
    }
    if (!text) {
      text = PARA;
    }
    const content: StoryContent = { text };
    const merged = mergeRuns(runs);
    if (merged.some(([, s]) => Object.keys(s).length)) content.runs = merged;
    if (paras.length) content.paras = paras;
    if (objects.length) content.objects = objects;
    return content;
  }

  private readRunStyle(rPr: XmlElement | undefined, scope: PartScope): TextStyle {
    if (!rPr) return {};
    const s: TextStyle = {};
    const sz = attr(rPr, 'sz');
    if (sz !== undefined) s.size = clamp(Number(sz) / 100, 1, 4000);
    const b = attr(rPr, 'b');
    if (b !== undefined) s.bold = b === '1' || b === 'true';
    const i = attr(rPr, 'i');
    if (i !== undefined) s.italic = i === '1' || i === 'true';
    const u = attr(rPr, 'u');
    if (u && u !== 'none') s.underline = true;
    const strike = attr(rPr, 'strike');
    if (strike && strike !== 'noStrike') s.strike = true;
    const cap = attr(rPr, 'cap');
    if (cap === 'all') s.allCaps = true;
    else if (cap === 'small') s.smallCaps = true;
    const spc = attr(rPr, 'spc');
    if (spc) s.spacing = clamp(Number(spc) / 100, -100, 100);
    const baseline = num(attr(rPr, 'baseline'), 0);
    if (baseline > 0) s.script = 'super';
    else if (baseline < 0) s.script = 'sub';
    const fill = kid(rPr, 'solidFill');
    const color = fill ? readColor(fill) : undefined;
    if (color) s.color = resolveColor(color, scope.colors).hex;
    const hl = kid(rPr, 'highlight');
    const hc = hl ? readColor(hl) : undefined;
    if (hc) s.highlight = resolveColor(hc, scope.colors).hex;
    const font = attr(kid(rPr, 'latin'), 'typeface');
    if (font && !font.startsWith('+')) s.font = font.slice(0, 100);
    const link = this.readLink(kid(rPr, 'hlinkClick'), scope);
    if (link?.startsWith('https://') || link?.startsWith('mailto:')) s.link = link;
    return s;
  }

  private readPicture(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap): ElementNode | null {
    const nv = kid(c, 'nvPicPr');
    const el = this.base(nv, scope, parent, order, 'picture');
    this.readSpPr(el, kid(c, 'spPr'), undefined, scope, map);
    delete el.fill;
    const blipFill = kid(c, 'blipFill');
    const src = this.mediaSrc(relAttr(kid(blipFill, 'blip'), 'embed'), scope);
    if (src) el.src = src;
    const crop = readCrop(kid(blipFill, 'srcRect'));
    if (crop) el.crop = crop;
    if (el.geometry && el.geometry !== 'rect') el.mask = true;

    // Video and audio: a picture with a media link.
    const nvPr = kid(nv, 'nvPr');
    const video = kid(nvPr, 'videoFile');
    const audio = kid(nvPr, 'audioFile');
    if (video || audio) {
      const kind = video ? 'video' : 'audio';
      const p14 = findDeep(nvPr, 'media');
      const embedded = this.mediaSrc(relAttr(p14, 'embed'), scope);
      const linkRel = scope.part.rels.get(relAttr(video ?? audio, 'link') ?? '');
      const online = linkRel?.external && /^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i.test(linkRel.target) ? linkRel.target : undefined;
      const mediaSrc = embedded ?? (linkRel && !linkRel.external ? this.mediaSrc(relAttr(video ?? audio, 'link'), scope) : online);
      if (mediaSrc) {
        el.type = 'media';
        el.media = { kind, src: mediaSrc, ...(src ? { poster: src } : {}) };
        delete el.src;
        if (kind === 'audio') el.media.hideWhenStopped = true;
      } else this.warnings.add('linkedMedia');
    }
    return el;
  }

  private readConnector(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap): ElementNode | null {
    const nv = kid(c, 'nvCxnSpPr');
    const el = this.base(nv, scope, parent, order, 'connector');
    this.readSpPr(el, kid(c, 'spPr'), kid(c, 'style'), scope, map);
    const x1 = el.flipH ? el.x + el.w : el.x;
    const x2 = el.flipH ? el.x : el.x + el.w;
    const y1 = el.flipV ? el.y + el.h : el.y;
    const y2 = el.flipV ? el.y : el.y + el.h;
    el.start = { x: x1, y: y1 };
    el.end = { x: x2, y: y2 };
    delete el.flipH;
    delete el.flipV;
    delete el.fill;
    if (!el.geometry) el.geometry = 'straightConnector1';
    const cNv = kid(nv, 'cNvCxnSpPr');
    const st = kid(cNv, 'stCxn');
    const en = kid(cNv, 'endCxn');
    if (st || en) {
      scope.glue.push({
        el,
        start: attr(st, 'id'),
        end: attr(en, 'id'),
        startSite: num(attr(st, 'idx'), 0),
        endSite: num(attr(en, 'idx'), 0),
      });
    }
    return el;
  }

  private readGroup(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap, out: ElementNode[]): ElementNode | null {
    const nv = kid(c, 'nvGrpSpPr');
    const el = this.base(nv, scope, parent, order, 'group');
    const xfrm = kid(kid(c, 'grpSpPr'), 'xfrm');
    this.place(el, xfrm, map, scope);
    const chOff = kid(xfrm, 'chOff');
    const chExt = kid(xfrm, 'chExt');
    const off = kid(xfrm, 'off');
    const ext = kid(xfrm, 'ext');
    let inner = map;
    if (off && ext && chOff && chExt) {
      const outer = applyGroup(map, num(attr(off, 'x'), 0), num(attr(off, 'y'), 0), num(attr(ext, 'cx'), 0), num(attr(ext, 'cy'), 0));
      const cw = num(attr(chExt, 'cx'), 0);
      const ch = num(attr(chExt, 'cy'), 0);
      inner = {
        sx: cw ? outer.w / cw : 1,
        sy: ch ? outer.h / ch : 1,
        tx: outer.x - num(attr(chOff, 'x'), 0) * (cw ? outer.w / cw : 1),
        ty: outer.y - num(attr(chOff, 'y'), 0) * (ch ? outer.h / ch : 1),
      };
    }
    // Children go before the group in `out` order-wise doesn't matter: nodes are a set.
    this.readChildren(c, scope, el.id, out, inner);
    return el;
  }

  private readFrame(c: XmlElement, scope: PartScope, parent: string | null, order: string, map: GroupMap): ElementNode | null {
    const nv = kid(c, 'nvGraphicFramePr');
    const data = kid(kid(c, 'graphic'), 'graphicData');
    const uri = attr(data, 'uri') ?? '';
    if (uri.endsWith('/table')) {
      const el = this.base(nv, scope, parent, order, 'table');
      this.place(el, kid(c, 'xfrm'), map, scope);
      this.readTable(el, kid(data, 'tbl'), scope);
      return el;
    }
    if (uri.endsWith('/chart')) {
      const rel = scope.part.rels.get(relAttr(kid(data, 'chart'), 'id') ?? '');
      if (rel && !rel.external) {
        const el = this.base(nv, scope, parent, order, 'chart');
        this.place(el, kid(c, 'xfrm'), map, scope);
        this.charts.push({ el, path: rel.target, colors: scope.colors });
        return el;
      }
      this.warnings.add('charts');
    } else if (uri.endsWith('/chartex')) this.warnings.add('charts');
    else if (uri.includes('/diagram')) this.warnings.add('smartArt');
    else this.warnings.add('embeddedObjects');
    // An embedded object's picture, when the frame keeps one.
    const pic = findDeep(data, 'pic');
    if (pic) {
      const el = this.readPicture(pic, scope, parent, order, map);
      if (el) this.place(el, kid(c, 'xfrm'), map, scope);
      return el;
    }
    return null;
  }

  private readTable(el: ElementNode, tbl: XmlElement | undefined, scope: PartScope): void {
    const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').slice(0, 75);
    const rowsXml = kids(tbl, 'tr').slice(0, 500);
    const cols = grid.map((g) => ({ id: this.makeId(), width: Math.max(1, round2(points(attr(g, 'w'), 72))) }));
    if (!cols.length) cols.push({ id: this.makeId(), width: el.w || 100 });
    const firstRow = attr(kid(tbl, 'tblPr'), 'firstRow') === '1';
    const rows = rowsXml.map((tr, i) => ({ id: this.makeId(), height: round2(points(attr(tr, 'h'), 20)), ...(i === 0 && firstRow ? { header: true } : {}) }));
    const cells: Record<string, CellProps> = {};
    rowsXml.forEach((tr, ri) => {
      kids(tr, 'tc')
        .slice(0, cols.length)
        .forEach((tc, ci) => {
          const row = rows[ri]!;
          const col = cols[ci]!;
          const props: CellProps = {};
          const gs = num(attr(tc, 'gridSpan'), 1);
          const rs = num(attr(tc, 'rowSpan'), 1);
          if (gs > 1) props.colSpan = Math.min(gs, cols.length - ci);
          if (rs > 1) props.rowSpan = Math.min(rs, rows.length - ri);
          const tcPr = kid(tc, 'tcPr');
          const anchor = ANCHOR[attr(tcPr, 'anchor') ?? ''];
          if (anchor) props.vAlign = anchor;
          const marL = attr(tcPr, 'marL');
          if (marL !== undefined) props.padding = round2(points(marL, 0));
          const fill = kid(tcPr, 'solidFill');
          const color = fill ? readColor(fill) : undefined;
          if (color) props.background = resolveColor(color, scope.colors).hex;
          const borders = readCellBorders(tcPr, scope.colors);
          if (borders) props.borders = borders;
          if (Object.keys(props).length) cells[`${row.id}:${col.id}`] = props;
          const tx = kid(tc, 'txBody');
          this.stories[`cell:${el.id}:${row.id}:${col.id}`] = tx ? this.readParagraphs(tx, scope, []) : { text: PARA };
        });
    });
    // Rows missing cells still need a story per cell.
    for (const r of rows) for (const c of cols) this.stories[`cell:${el.id}:${r.id}:${c.id}`] ??= { text: PARA };
    if (!rows.length) {
      const r = { id: this.makeId(), height: 20 };
      rows.push(r);
      for (const c of cols) this.stories[`cell:${el.id}:${r.id}:${c.id}`] = { text: PARA };
    }
    const table: TableData = { rows, cols };
    if (Object.keys(cells).length) table.cells = cells;
    this.tables[el.id] = table;
    this.stories[textStoryId(el.id)] = { text: OBJECT + PARA, objects: [[0, { kind: 'table', id: el.id }]] };
  }

  /** Reads each chart frame's chart part; a chart that cannot be read is left out, with a warning. */
  private async finishCharts(): Promise<void> {
    for (const { el, path, colors } of this.charts) {
      const value = await readPptxChart(this.zip, path, { colors, readColor, width: el.w, height: el.h }).catch(() => null);
      if (value) el.chart = value;
      else {
        this.warnings.add('charts');
        this.dropElement(el.id);
      }
    }
  }

  /** Removes an element read earlier, and the animations of it. */
  private dropElement(id: string): void {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const node = this.nodes[i]!;
      if (node.id === id || (node.kind === 'effect' && node.target === id)) this.nodes.splice(i, 1);
      else if (node.kind === 'effect' && node.triggerShape === id) {
        delete node.triggerShape;
        node.trigger = 'click';
      }
    }
  }

  /** Fills in the media bytes once every part has been read. */
  private async finishMedia(): Promise<void> {
    for (const [path, m] of this.media) {
      const bytes = await this.zip.read(path);
      if (bytes) m.bytes = bytes;
      else this.media.delete(path);
    }
  }
}


// ---------------------------------------------------------------- helpers

interface GroupMap {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

function identity(): GroupMap {
  return { sx: 1, sy: 1, tx: 0, ty: 0 };
}

function applyGroup(m: GroupMap, x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  return { x: m.tx + x * m.sx, y: m.ty + y * m.sy, w: w * m.sx, h: h * m.sy };
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function decode(s: string): string {
  // Control characters other than tab cannot be in a story.
  return s.replace(/[\u0000-\u0008\u000b-\u001f￼]/g, '').replace(/\r\n?|\n/g, ' ');
}

function isOle(el: XmlElement): boolean {
  return localName(el.name) === 'graphicFrame' && !!findDeep(el, 'oleObj');
}

/** A chart of a newer kind (waterfall, treemap, …): PowerPoint keeps a picture of it in the fallback. */
function isChartEx(el: XmlElement): boolean {
  return localName(el.name) === 'graphicFrame' && (attr(kid(kid(el, 'graphic'), 'graphicData'), 'uri') ?? '').endsWith('/chartex');
}

function findDeep(el: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!el) return undefined;
  const stack = [...el.children];
  while (stack.length) {
    const cur = stack.shift()!;
    if (localName(cur.name) === name) return cur;
    stack.push(...cur.children);
  }
  return undefined;
}

function mergeRuns(runs: [number, TextStyle][]): [number, TextStyle][] {
  const out: [number, TextStyle][] = [];
  for (const [len, style] of runs) {
    const last = out[out.length - 1];
    if (last && JSON.stringify(last[1]) === JSON.stringify(style)) last[0] += len;
    else out.push([len, style]);
  }
  // Trailing unformatted text needs no run.
  while (out.length && !Object.keys(out[out.length - 1]![1]).length) out.pop();
  return out;
}

function readTransitionSafe(root: XmlElement): Partial<SlideNode> {
  try {
    const t = findTransition(root);
    return t ? readTransition(t) : {};
  } catch {
    return {};
  }
}


/** The colour of an element holding one colour child (`srgbClr`, `schemeClr`, `sysClr`, `prstClr`). */
const CELL_BORDER_SIDES = [['lnL', 'left'], ['lnR', 'right'], ['lnT', 'top'], ['lnB', 'bottom']] as const;

/** The left, right, top and bottom lines of a table cell (`a:tcPr`); `a:noFill` is a side taken off. */
function readCellBorders(tcPr: XmlElement | undefined, colors: ColorContext): CellProps['borders'] | undefined {
  if (!tcPr) return undefined;
  const out: NonNullable<CellProps['borders']> = {};
  for (const [tag, side] of CELL_BORDER_SIDES) {
    const ln = kid(tcPr, tag);
    if (!ln) continue;
    if (kid(ln, 'noFill')) {
      out[side] = { width: 0, color: '#000000' };
      continue;
    }
    const fill = kid(ln, 'solidFill');
    const color = fill ? readColor(fill) : undefined;
    if (!color) continue;
    const width = round2(points(attr(ln, 'w'), 1));
    const dash = attr(kid(ln, 'prstDash'), 'val');
    out[side] = { width, color: resolveColor(color, colors).hex, ...(dash === 'sysDot' || dash === 'dot' ? { style: 'dotted' as const } : dash && dash !== 'solid' ? { style: 'dashed' as const } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

export function readColor(container: XmlElement | undefined): Color | undefined {
  if (!container) return undefined;
  for (const c of container.children) {
    const name = localName(c.name);
    let color: Color | undefined;
    if (name === 'srgbClr') {
      const v = attr(c, 'val');
      if (v && /^[0-9a-f]{6}$/i.test(v)) color = { rgb: v.toUpperCase() };
    } else if (name === 'schemeClr') {
      const v = attr(c, 'val') ?? '';
      const slot = v === 'phClr' ? 'tx1' : v;
      if (SLOT_SET.has(slot) || ['bg1', 'tx1', 'bg2', 'tx2'].includes(slot)) color = { scheme: slot as SchemeSlot | ColorAlias };
    } else if (name === 'sysClr') {
      const v = attr(c, 'lastClr') ?? (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000');
      if (/^[0-9a-f]{6}$/i.test(v)) color = { rgb: v.toUpperCase() };
    } else if (name === 'prstClr') {
      color = { rgb: PRESET_COLORS[attr(c, 'val') ?? ''] ?? '000000' };
    } else if (name === 'scrgbClr') {
      const ch = (k: string) => Math.round(clamp(num(attr(c, k), 0) / PCT, 0, 1) * 255);
      color = { rgb: [ch('r'), ch('g'), ch('b')].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase() };
    } else if (name === 'hslClr') {
      color = { rgb: '808080' };
    }
    if (!color) continue;
    for (const m of c.children) {
      const v = num(attr(m, 'val'), NaN);
      if (!Number.isFinite(v)) continue;
      switch (localName(m.name)) {
        case 'lumMod':
          color.lumMod = clamp(v / PCT, 0, 10);
          break;
        case 'lumOff':
          color.lumOff = clamp(v / PCT, -1, 1);
          break;
        case 'tint':
          color.tint = clamp(v / PCT, 0, 1);
          break;
        case 'shade':
          color.shade = clamp(v / PCT, 0, 1);
          break;
        case 'alpha':
          color.alpha = clamp(v / PCT, 0, 1);
          break;
      }
    }
    return color;
  }
  return undefined;
}

const PRESET_COLORS: Record<string, string> = {
  black: '000000',
  white: 'FFFFFF',
  red: 'FF0000',
  green: '008000',
  blue: '0000FF',
  yellow: 'FFFF00',
  gray: '808080',
  orange: 'FFA500',
  purple: '800080',
};

function readTheme(root: XmlElement | undefined, id: string): ThemeNode {
  const el = kid(root, 'themeElements');
  const scheme = kid(el, 'clrScheme');
  const colors: ColorScheme = { ...DEFAULT_COLORS };
  for (const slot of SCHEME_SLOTS) {
    const c = readColor(kid(scheme, slot));
    if (c?.rgb) colors[slot] = c.rgb;
  }
  const fonts = kid(el, 'fontScheme');
  const heading = attr(kid(kid(fonts, 'majorFont'), 'latin'), 'typeface') || DEFAULT_FONTS.heading;
  const body = attr(kid(kid(fonts, 'minorFont'), 'latin'), 'typeface') || DEFAULT_FONTS.body;
  return { id, kind: 'theme', name: (attr(root, 'name') ?? 'Theme').slice(0, 200) || 'Theme', colors, fonts: { heading: heading.slice(0, 100), body: body.slice(0, 100) } };
}

function readColorMap(el: XmlElement | undefined): Partial<ColorMap> {
  const out: Partial<ColorMap> = {};
  if (!el) return out;
  for (const alias of ['bg1', 'tx1', 'bg2', 'tx2'] as const) {
    const v = attr(el, alias);
    if (v && SLOT_SET.has(v)) out[alias] = v as SchemeSlot;
  }
  return out;
}

function isDefaultMap(m: Partial<ColorMap>): boolean {
  return (Object.keys(m) as ColorAlias[]).every((k) => m[k] === DEFAULT_COLOR_MAP[k]);
}

function readSpacing(pPr: XmlElement | undefined): Partial<ParaProps> {
  const out: Partial<ParaProps> = {};
  if (!pPr) return out;
  const pct = attr(kid(kid(pPr, 'lnSpc'), 'spcPct'), 'val');
  const pts = attr(kid(kid(pPr, 'lnSpc'), 'spcPts'), 'val');
  if (pts !== undefined) out.lineHeightExact = clamp(Number(pts) / 100, 1, 1000);
  else if (pct !== undefined) out.lineHeight = clamp(Number(pct) / PCT, 0.1, 10);
  const before = attr(kid(kid(pPr, 'spcBef'), 'spcPts'), 'val');
  if (before !== undefined) out.spaceBefore = clamp(Number(before) / 100, 0, 1000);
  const after = attr(kid(kid(pPr, 'spcAft'), 'spcPts'), 'val');
  if (after !== undefined) out.spaceAfter = clamp(Number(after) / 100, 0, 1000);
  return out;
}

const AUTO_NUM = new Set(['arabicPeriod', 'arabicParenR', 'arabicParenBoth', 'arabicPlain', 'alphaLcPeriod', 'alphaUcPeriod', 'alphaLcParenR', 'alphaUcParenR', 'romanLcPeriod', 'romanUcPeriod']);

function readBullet(pPr: XmlElement | undefined): Bullet | undefined {
  if (!pPr) return undefined;
  if (kid(pPr, 'buNone')) return { type: 'none' };
  const ch = kid(pPr, 'buChar');
  const num_ = kid(pPr, 'buAutoNum');
  if (!ch && !num_) return undefined;
  const bullet: Bullet = ch ? { type: 'char', char: (attr(ch, 'char') ?? '•').slice(0, 4) || '•' } : { type: 'autoNum' };
  if (num_) {
    const t = attr(num_, 'type') ?? 'arabicPeriod';
    bullet.format = (AUTO_NUM.has(t) ? t : 'arabicPeriod') as Bullet['format'];
    const start = num(attr(num_, 'startAt'), 1);
    if (start !== 1) bullet.startAt = clamp(start, 1, 9999);
  }
  const font = attr(kid(pPr, 'buFont'), 'typeface');
  if (font && !font.startsWith('+')) bullet.font = font.slice(0, 100);
  const color = readColor(kid(pPr, 'buClr'));
  if (color) bullet.color = color;
  const size = attr(kid(pPr, 'buSzPct'), 'val');
  if (size !== undefined) bullet.size = clamp(Number(size) / PCT, 0.25, 4);
  return bullet;
}

/** `<a:lvl1pPr>`…`<a:lvl9pPr>` of a list style or text style. */
export function readLevels(container: XmlElement | undefined, colors: ColorContext): LevelStyle[] {
  const out: LevelStyle[] = [];
  if (!container) return out;
  for (let i = 0; i < 9; i++) {
    const l = kid(container, `lvl${i + 1}pPr`);
    if (!l) continue;
    const level: LevelStyle = {};
    const para: ParaProps = {};
    const align = ALIGN[attr(l, 'algn') ?? ''];
    if (align) para.align = align;
    const marL = attr(l, 'marL');
    if (marL !== undefined) para.indentLeft = round2(points(marL, 0));
    const indent = attr(l, 'indent');
    if (indent !== undefined) para.indentFirst = round2(points(indent, 0));
    Object.assign(para, readSpacing(l));
    if (Object.keys(para).length) level.para = para;
    const bullet = readBullet(l);
    if (bullet) level.bullet = bullet;
    const def = kid(l, 'defRPr');
    if (def) {
      const text: TextStyle = {};
      const sz = attr(def, 'sz');
      if (sz !== undefined) text.size = clamp(Number(sz) / 100, 1, 4000);
      const b = attr(def, 'b');
      if (b !== undefined) text.bold = b === '1';
      const it = attr(def, 'i');
      if (it !== undefined) text.italic = it === '1';
      if (attr(def, 'cap') === 'all') text.allCaps = true;
      const u = attr(def, 'u');
      if (u && u !== 'none') text.underline = true;
      const font = attr(kid(def, 'latin'), 'typeface');
      if (font && !font.startsWith('+')) text.font = font.slice(0, 100);
      if (Object.keys(text).length) level.text = text;
      const color = readColor(kid(def, 'solidFill'));
      if (color) level.color = color;
    }
    void colors;
    while (out.length < i) out.push({});
    out[i] = level;
  }
  return out;
}

function trimLevels(levels: LevelStyle[]): LevelStyle[] {
  const out = levels.map((l) => l ?? {});
  while (out.length && !Object.keys(out[out.length - 1]!).length) out.pop();
  return out;
}

function readCrop(rect: XmlElement | undefined): { l: number; t: number; r: number; b: number } | undefined {
  if (!rect) return undefined;
  const v = (k: string) => clamp(num(attr(rect, k), 0) / PCT, -1, 1);
  const crop = { l: v('l'), t: v('t'), r: v('r'), b: v('b') };
  return crop.l || crop.t || crop.r || crop.b ? crop : undefined;
}

/** The section each slide (by `sldId` id) starts, from PowerPoint 2010's section list. */
function readSections(root: XmlElement): Map<string, string> {
  const out = new Map<string, string>();
  const list = findDeep(kid(root, 'extLst'), 'sectionLst');
  for (const s of kids(list, 'section')) {
    const first = kids(kid(s, 'sldIdLst'), 'sldId')[0];
    const id = attr(first, 'id');
    if (id) out.set(id, attr(s, 'name') ?? '');
  }
  return out;
}

/** The box of the layout or master placeholder a placeholder inherits from: same idx, else same type family. */
function inheritedBox(ph: Placeholder, chain: ElementNode[][]): ElementNode | undefined {
  const family = (t: PlaceholderType) => (t === 'ctrTitle' || t === 'title' ? 'title' : ['dt', 'ftr', 'sldNum', 'hdr'].includes(t) ? t : 'body');
  for (const list of chain) {
    const phs = list.filter((e) => e.placeholder);
    const byIdx = ph.idx !== undefined ? phs.find((e) => e.placeholder!.idx === ph.idx) : undefined;
    const found = byIdx ?? phs.find((e) => e.placeholder!.type === ph.type) ?? phs.find((e) => family(e.placeholder!.type) === family(ph.type));
    if (found && (found.w || found.h)) return found;
  }
  return undefined;
}

export { NS };
