/**
 * Writes a presentation as a PowerPoint file (.pptx, PresentationML) that
 * PowerPoint, Keynote and LibreOffice open as it looks in WeldSlides:
 * themes, masters and layouts with their placeholders and text styles,
 * slides with shapes, text, pictures, tables, charts (with their data as an
 * embedded workbook, chart.ts), groups and connectors, speaker notes, hidden
 * slides, sections, transitions and animations.
 *
 * What PowerPoint inherits stays inherited: a placeholder writes only what it
 * sets itself, so the file keeps following its layout and master.
 */

import { LINE_BREAK, OBJECT, PARA, type CellProps, type ParaProps, type StoryContent, type TextStyle } from '@weldsuite/docs-engine';
import { XML_HEADER, attrs, esc, writeZip, type ZipFile } from '@weldsuite/zip-xml';
import type { Presentation } from '../../model/presentation';
import { notesStoryId, textStoryId } from '../../model/presentation';
import type {
  Bullet,
  Color,
  ElementNode,
  Fill,
  LayoutNode,
  LevelStyle,
  Line,
  MasterNode,
  SlideNode,
  ThemeNode,
} from '../../model/types';
import { levelOfStyle } from '../../resolve/inherit';
import { CHART_CONTENT_TYPE, REL_CHART, XLSX_CONTENT_TYPE, chartGraphicXml, chartRelsXml, pptxChartParts, type PptxChartParts } from './chart';
import { timingXml, transitionXml } from './motion';
import { ANGLE, CONTENT_TYPES, DEFAULT_TABLE_STYLE, EMU, IMAGE_EXT, LAYOUT_NAMES, NS, PCT, REL_TYPES, emu } from './xml';

export interface WritePptxOptions {
  /** Stored as the file's title property. */
  title?: string;
  /** Bytes of a picture source (`drive:<id>`, https); pictures it cannot give are left out. */
  images?: (src: string) => Promise<{ bytes: Uint8Array; mime: string } | null>;
  /** Creation and modification time written to the file (default now). */
  date?: Date;
}

const NS_DECL = ` xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;

interface Media {
  name: string;
  bytes: Uint8Array;
}

class Rels {
  private readonly list: { id: string; type: string; target: string; external?: boolean }[] = [];
  private readonly byKey = new Map<string, string>();

  add(type: string, target: string, external = false): string {
    const key = `${type}|${target}|${external}`;
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const id = `rId${this.list.length + 1}`;
    this.list.push({ id, type, target, external });
    this.byKey.set(key, id);
    return id;
  }

  xml(): string {
    return `${XML_HEADER}<Relationships xmlns="${NS.rels}">${this.list
      .map((r) => `<Relationship${attrs({ Id: r.id, Type: r.type, Target: r.target, TargetMode: r.external ? 'External' : undefined })}/>`)
      .join('')}</Relationships>`;
  }
}

// ---------------------------------------------------------------- values

const ALIAS_SCHEME: Record<string, string> = { bg1: 'bg1', tx1: 'tx1', bg2: 'bg2', tx2: 'tx2' };

export function colorXml(color: Color | undefined): string {
  if (!color) return '<a:srgbClr val="000000"/>';
  const mods =
    (color.lumMod !== undefined ? `<a:lumMod val="${Math.round(color.lumMod * PCT)}"/>` : '') +
    (color.lumOff !== undefined ? `<a:lumOff val="${Math.round(color.lumOff * PCT)}"/>` : '') +
    (color.tint !== undefined ? `<a:tint val="${Math.round(color.tint * PCT)}"/>` : '') +
    (color.shade !== undefined ? `<a:shade val="${Math.round(color.shade * PCT)}"/>` : '') +
    (color.alpha !== undefined && color.alpha < 1 ? `<a:alpha val="${Math.round(color.alpha * PCT)}"/>` : '');
  if (color.scheme) {
    const val = ALIAS_SCHEME[color.scheme] ?? color.scheme;
    return mods ? `<a:schemeClr val="${val}">${mods}</a:schemeClr>` : `<a:schemeClr val="${val}"/>`;
  }
  const rgb = (color.rgb ?? '000000').toUpperCase();
  return mods ? `<a:srgbClr val="${rgb}">${mods}</a:srgbClr>` : `<a:srgbClr val="${rgb}"/>`;
}

const BORDER_DASH: Record<string, string> = { dashed: 'dash', dotted: 'sysDot' };

/** A cell's borders, in tcPr order (left, right, top, bottom); a width of 0 is written as no line. */
function cellBordersXml(borders: CellProps['borders']): string {
  if (!borders) return '';
  let out = '';
  for (const [tag, line] of [['lnL', borders.left], ['lnR', borders.right], ['lnT', borders.top], ['lnB', borders.bottom]] as const) {
    if (!line) continue;
    if (!Number.isFinite(line.width) || line.width <= 0) {
      out += `<a:${tag} w="0"><a:noFill/></a:${tag}>`;
      continue;
    }
    const dash = line.style ? BORDER_DASH[line.style] : undefined;
    out += `<a:${tag}${attrs({ w: emu(line.width) })}><a:solidFill>${hexColor(line.color)}</a:solidFill>${dash ? `<a:prstDash val="${dash}"/>` : ''}</a:${tag}>`;
  }
  return out;
}

function hexColor(hex: string | undefined): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  return `<a:srgbClr val="${m ? m[1]!.toUpperCase() : '000000'}"/>`;
}

// ---------------------------------------------------------------- writer

export async function writePptx(p: Presentation, opts: WritePptxOptions = {}): Promise<Uint8Array> {
  const media = await fetchMedia(p, opts.images);
  const charts = await chartParts(p, opts.date);
  const writer = new PptxWriter(p, media, charts);
  return writeZip(writer.write(opts.title, opts.date ?? new Date()), { date: opts.date });
}

/** The chart part and embedded workbook of every chart element that holds a chart. */
async function chartParts(p: Presentation, date: Date | undefined): Promise<Map<string, PptxChartParts>> {
  const out = new Map<string, PptxChartParts>();
  for (const node of p.nodes.values()) {
    if (node.kind !== 'element' || node.type !== 'chart' || node.chart === undefined) continue;
    const parts = await pptxChartParts(node.chart, date ? { date } : {}).catch(() => null);
    if (parts) out.set(node.id, parts);
  }
  return out;
}

async function fetchMedia(p: Presentation, fetch: WritePptxOptions['images']): Promise<Map<string, Media>> {
  const out = new Map<string, Media>();
  if (!fetch) return out;
  const srcs = new Set<string>();
  const addFill = (fill: Fill | undefined) => {
    if (fill?.type === 'picture') srcs.add(fill.src);
  };
  for (const node of p.nodes.values()) {
    if (node.kind === 'element') {
      if (node.src) srcs.add(node.src);
      if (node.media?.poster) srcs.add(node.media.poster);
      addFill(node.fill);
    } else if (node.kind === 'slide' || node.kind === 'layout' || node.kind === 'master') addFill(node.background);
  }
  let n = 0;
  for (const src of srcs) {
    const got = await fetch(src).catch(() => null);
    const ext = got && IMAGE_EXT[got.mime];
    if (!got || !ext) continue;
    out.set(src, { name: `image${++n}.${ext}`, bytes: got.bytes });
  }
  return out;
}

interface PartContext {
  rels: Rels;
  /** Element id → shape id in this part (cNvPr ids are per part). */
  shapeIds: Map<string, number>;
  nextId: number;
  slideTargets: Map<string, string>;
  slideNumber?: number;
}

class PptxWriter {
  private readonly files: ZipFile[] = [];
  private readonly overrides: [string, string][] = [];
  private readonly usedExt = new Set<string>();
  private readonly slideParts = new Map<string, string>();
  private chartCount = 0;

  constructor(
    private readonly p: Presentation,
    private readonly media: Map<string, Media>,
    private readonly charts: Map<string, PptxChartParts> = new Map(),
  ) {}

  private add(name: string, data: string | Uint8Array, contentType?: string): void {
    this.files.push({ name, data });
    if (contentType) this.overrides.push([`/${name}`, contentType]);
  }

  write(title: string | undefined, date: Date): ZipFile[] {
    const p = this.p;
    const presRels = new Rels();
    const masters = p.masters();
    const themes = p.themes();
    const slides = p.slides();
    slides.forEach((s, i) => this.slideParts.set(s.id, `slide${i + 1}.xml`));

    // Themes: one per master (PowerPoint pairs them), plus one for the notes master.
    const themeFile = new Map<string, string>();
    let themeCount = 0;
    const themeFor = (theme: ThemeNode | undefined): string => {
      const key = theme?.id ?? '';
      let file = themeFile.get(key);
      if (!file) {
        file = `theme${++themeCount}.xml`;
        themeFile.set(key, file);
        this.add(`ppt/theme/${file}`, themeXml(theme), CONTENT_TYPES.theme);
      }
      return file;
    };

    let layoutCount = 0;
    let layoutIdSeq = 2147483648 + masters.length;
    const masterEntries: string[] = [];
    masters.forEach((master, mi) => {
      const masterPart = `slideMaster${mi + 1}.xml`;
      const masterRels = new Rels();
      const layoutIds: string[] = [];
      for (const layout of p.layouts(master.id)) {
        const layoutPart = `slideLayout${++layoutCount}.xml`;
        const layoutRels = new Rels();
        layoutRels.add(REL_TYPES.slideMaster, `../slideMasters/${masterPart}`);
        const ctx = this.context(layoutRels);
        this.add(`ppt/slideLayouts/${layoutPart}`, this.layoutXml(layout, ctx), CONTENT_TYPES.slideLayout);
        this.add(`ppt/slideLayouts/_rels/${layoutPart}.rels`, layoutRels.xml());
        const rid = masterRels.add(REL_TYPES.slideLayout, `../slideLayouts/${layoutPart}`);
        layoutIds.push(`<p:sldLayoutId id="${++layoutIdSeq}" r:id="${rid}"/>`);
      }
      masterRels.add(REL_TYPES.theme, `../theme/${themeFor(p.effectiveTheme(master))}`);
      const ctx = this.context(masterRels);
      this.add(`ppt/slideMasters/${masterPart}`, this.masterXml(master, layoutIds, ctx), CONTENT_TYPES.slideMaster);
      this.add(`ppt/slideMasters/_rels/${masterPart}.rels`, masterRels.xml());
      masterEntries.push(`<p:sldMasterId id="${2147483648 + mi}" r:id="${presRels.add(REL_TYPES.slideMaster, `slideMasters/${masterPart}`)}"/>`);
    });
    if (!themes.length && !themeFile.size) themeFor(undefined);

    // Notes master, when any slide has notes.
    const hasNotes = slides.some((s) => (p.text.story(notesStoryId(s.id))?.length ?? 0) > 1);
    let notesMasterEntry = '';
    if (hasNotes) {
      const nmRels = new Rels();
      nmRels.add(REL_TYPES.theme, `../theme/theme${++themeCount}.xml`);
      this.add(`ppt/theme/theme${themeCount}.xml`, themeXml(themes[0]), CONTENT_TYPES.theme);
      this.add('ppt/notesMasters/notesMaster1.xml', notesMasterXml(), CONTENT_TYPES.notesMaster);
      this.add('ppt/notesMasters/_rels/notesMaster1.xml.rels', nmRels.xml());
      notesMasterEntry = `<p:notesMasterIdLst><p:notesMasterId r:id="${presRels.add(REL_TYPES.notesMaster, 'notesMasters/notesMaster1.xml')}"/></p:notesMasterIdLst>`;
    }

    const layoutPartOf = new Map<string, string>();
    let li = 0;
    for (const master of masters) for (const layout of p.layouts(master.id)) layoutPartOf.set(layout.id, `slideLayout${++li}.xml`);

    const slideEntries: string[] = [];
    slides.forEach((slide, i) => {
      const part = `slide${i + 1}.xml`;
      const rels = new Rels();
      const layout = p.effectiveLayout(slide);
      rels.add(REL_TYPES.slideLayout, `../slideLayouts/${layout ? layoutPartOf.get(layout.id) : 'slideLayout1.xml'}`);
      const ctx = this.context(rels, p.slideNumber(slide.id));
      this.add(`ppt/slides/${part}`, this.slideXml(slide, ctx), CONTENT_TYPES.slide);
      const notes = p.text.storyContent(notesStoryId(slide.id));
      if (notes.text.length > 1) {
        const nRels = new Rels();
        nRels.add(REL_TYPES.notesMaster, '../notesMasters/notesMaster1.xml');
        nRels.add(REL_TYPES.slide, `../slides/${part}`);
        this.add(`ppt/notesSlides/notesSlide${i + 1}.xml`, notesSlideXml(this.paragraphsXml(notes, this.context(nRels))), CONTENT_TYPES.notesSlide);
        this.add(`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, nRels.xml());
        rels.add(REL_TYPES.notesSlide, `../notesSlides/notesSlide${i + 1}.xml`);
      }
      this.add(`ppt/slides/_rels/${part}.rels`, rels.xml());
      slideEntries.push(`<p:sldId id="${256 + i}" r:id="${presRels.add(REL_TYPES.slide, `slides/${part}`)}"/>`);
    });

    for (const m of this.media.values()) {
      this.add(`ppt/media/${m.name}`, m.bytes);
      this.usedExt.add(m.name.slice(m.name.lastIndexOf('.') + 1));
    }

    presRels.add(REL_TYPES.presProps, 'presProps.xml');
    presRels.add(REL_TYPES.viewProps, 'viewProps.xml');
    presRels.add(REL_TYPES.tableStyles, 'tableStyles.xml');
    presRels.add(REL_TYPES.theme, 'theme/theme1.xml');
    this.add('ppt/presProps.xml', `${XML_HEADER}<p:presentationPr${NS_DECL}/>`, CONTENT_TYPES.presProps);
    this.add('ppt/viewProps.xml', `${XML_HEADER}<p:viewPr${NS_DECL}><p:normalViewPr/><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`, CONTENT_TYPES.viewProps);
    this.add('ppt/tableStyles.xml', `${XML_HEADER}<a:tblStyleLst xmlns:a="${NS.a}" def="${DEFAULT_TABLE_STYLE}"/>`, CONTENT_TYPES.tableStyles);
    this.add('ppt/presentation.xml', this.presentationXml(masterEntries, notesMasterEntry, slideEntries), CONTENT_TYPES.presentation);
    this.add('ppt/_rels/presentation.xml.rels', presRels.xml());

    const iso = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
    this.add(
      'docProps/core.xml',
      `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${title ? `<dc:title>${esc(title)}</dc:title>` : ''}<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`,
      CONTENT_TYPES.core,
    );
    this.add(
      'docProps/app.xml',
      `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>WeldSlides</Application><Slides>${slides.length}</Slides></Properties>`,
      CONTENT_TYPES.app,
    );
    const rootRels = new Rels();
    rootRels.add(REL_TYPES.officeDocument, 'ppt/presentation.xml');
    rootRels.add(REL_TYPES.coreProps, 'docProps/core.xml');
    rootRels.add(REL_TYPES.extendedProps, 'docProps/app.xml');
    this.add('_rels/.rels', rootRels.xml());

    const defaults = [
      ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
      ['xml', 'application/xml'],
      ...[...this.usedExt].map((ext) => [ext, Object.entries(IMAGE_EXT).find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream']),
    ];
    this.files.unshift({
      name: '[Content_Types].xml',
      data: `${XML_HEADER}<Types xmlns="${NS.ct}">${defaults.map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join('')}${this.overrides
        .map(([part, t]) => `<Override PartName="${part}" ContentType="${t}"/>`)
        .join('')}</Types>`,
    });
    return this.files;
  }

  private context(rels: Rels, slideNumber?: number): PartContext {
    const slideTargets = new Map<string, string>();
    for (const [id, part] of this.slideParts) slideTargets.set(id, `../slides/${part}`);
    return { rels, shapeIds: new Map(), nextId: 2, slideTargets, slideNumber };
  }

  // ------------------------------------------------------------ parts

  private presentationXml(masters: string[], notesMaster: string, slides: string[]): string {
    const { width, height } = this.p.props;
    const sections = this.sectionsXml();
    return `${XML_HEADER}<p:presentation${NS_DECL} saveSubsetFonts="1"${this.p.props.firstSlideNumber && this.p.props.firstSlideNumber !== 1 ? ` firstSlideNum="${this.p.props.firstSlideNumber}"` : ''}><p:sldMasterIdLst>${masters.join('')}</p:sldMasterIdLst>${notesMaster}${
      slides.length ? `<p:sldIdLst>${slides.join('')}</p:sldIdLst>` : ''
    }<p:sldSz cx="${emu(width)}" cy="${emu(height)}"/><p:notesSz cx="6858000" cy="9144000"/>${sections}</p:presentation>`;
  }

  private sectionsXml(): string {
    const slides = this.p.slides();
    if (!slides.some((s) => s.section)) return '';
    const sections: { name: string; ids: number[] }[] = [];
    slides.forEach((s, i) => {
      if (s.section || !sections.length) sections.push({ name: s.section ?? '', ids: [] });
      sections[sections.length - 1]!.ids.push(256 + i);
    });
    const list = sections
      .map((s, i) => `<p14:section name="${esc(s.name)}" id="{${sectionGuid(i)}}"><p14:sldIdLst>${s.ids.map((id) => `<p14:sldId id="${id}"/>`).join('')}</p14:sldIdLst></p14:section>`)
      .join('');
    return `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${NS.p14}">${list}</p14:sectionLst></p:ext></p:extLst>`;
  }

  private masterXml(master: MasterNode, layoutIds: string[], ctx: PartContext): string {
    const map = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', ...master.colorMap };
    const clrMap = `<p:clrMap bg1="${map.bg1}" tx1="${map.tx1}" bg2="${map.bg2}" tx2="${map.tx2}" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>`;
    const styles = master.textStyles ?? {};
    const txStyles = `<p:txStyles><p:titleStyle>${levelsXml(styles.title)}</p:titleStyle><p:bodyStyle>${levelsXml(styles.body)}</p:bodyStyle><p:otherStyle>${levelsXml(styles.other)}</p:otherStyle></p:txStyles>`;
    return `${XML_HEADER}<p:sldMaster${NS_DECL}><p:cSld>${this.backgroundXml(master.background, true, ctx)}${this.spTreeXml(master.id, ctx)}</p:cSld>${clrMap}<p:sldLayoutIdLst>${layoutIds.join('')}</p:sldLayoutIdLst>${txStyles}</p:sldMaster>`;
  }

  private layoutXml(layout: LayoutNode, ctx: PartContext): string {
    const name = layout.name || LAYOUT_NAMES[layout.type ?? 'cust'] || 'Custom Layout';
    const clr = layout.colorMap
      ? `<p:clrMapOvr><a:overrideClrMapping bg1="${layout.colorMap.bg1 ?? 'lt1'}" tx1="${layout.colorMap.tx1 ?? 'dk1'}" bg2="${layout.colorMap.bg2 ?? 'lt2'}" tx2="${layout.colorMap.tx2 ?? 'dk2'}" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr>`
      : '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
    return `${XML_HEADER}<p:sldLayout${NS_DECL}${attrs({ type: layout.type ?? 'cust', preserve: true, showMasterSp: layout.showMaster === false ? '0' : undefined })}><p:cSld name="${esc(name)}">${this.backgroundXml(layout.background, false, ctx)}${this.spTreeXml(layout.id, ctx)}</p:cSld>${clr}</p:sldLayout>`;
  }

  private slideXml(slide: SlideNode, ctx: PartContext): string {
    const transition = slide.transition || slide.advanceAfter !== undefined || slide.advanceOnClick === false ? transitionXml(slide) : '';
    const tree = this.spTreeXml(slide.id, ctx);
    const timing = timingXml(this.p, slide, ctx.shapeIds);
    return `${XML_HEADER}<p:sld${NS_DECL}${attrs({ show: slide.hidden ? '0' : undefined, showMasterSp: slide.hideMasterShapes ? '0' : undefined })}><p:cSld>${this.backgroundXml(slide.background, false, ctx)}${tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${transition}${timing}</p:sld>`;
  }

  private backgroundXml(fill: Fill | undefined, master: boolean, ctx: PartContext): string {
    if (!fill) return master ? '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>' : '';
    return `<p:bg><p:bgPr>${this.fillXml(fill, ctx)}<a:effectLst/></p:bgPr></p:bg>`;
  }

  private spTreeXml(ownerId: string, ctx: PartContext): string {
    // Ids first, so connectors and animations can point at shapes written later.
    for (const el of this.p.paintOrder(ownerId)) ctx.shapeIds.set(el.id, ctx.nextId++);
    const body = this.p
      .elements(ownerId)
      .map((el) => this.elementXml(el, ctx))
      .join('');
    return `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${body}</p:spTree>`;
  }

  // ------------------------------------------------------------ elements

  private cNvPr(el: ElementNode, ctx: PartContext, fallbackName: string): string {
    const id = ctx.shapeIds.get(el.id) ?? ctx.nextId++;
    const name = el.name || `${fallbackName} ${id - 1}`;
    const link = this.linkXml(el.link, ctx);
    const inner = link;
    return `<p:cNvPr${attrs({ id, name, descr: el.alt, hidden: el.hidden ? '1' : undefined })}>${inner}${el.decorative ? '<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>' : ''}</p:cNvPr>`;
  }

  private linkXml(link: string | undefined, ctx: PartContext): string {
    if (!link) return '';
    const jumps: Record<string, string> = { next: 'nextslide', prev: 'previousslide', first: 'firstslide', last: 'lastslide', end: 'endshow' };
    if (jumps[link]) return `<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=${jumps[link]}"/>`;
    if (link.startsWith('slide:')) {
      const target = ctx.slideTargets.get(link.slice(6));
      if (!target) return '';
      return `<a:hlinkClick r:id="${ctx.rels.add(REL_TYPES.slide, target)}" action="ppaction://hlinksldjump"/>`;
    }
    if (!/^(https?:|mailto:)/i.test(link)) return '';
    return `<a:hlinkClick r:id="${ctx.rels.add(REL_TYPES.hyperlink, link, true)}"/>`;
  }

  private xfrmXml(el: ElementNode, tag = 'a:xfrm', group = false): string {
    const a = attrs({ rot: el.rotation ? Math.round(el.rotation * ANGLE) : undefined, flipH: el.flipH, flipV: el.flipV });
    const box = `<a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/>`;
    const child = group ? `<a:chOff x="${emu(el.x)}" y="${emu(el.y)}"/><a:chExt cx="${emu(el.w)}" cy="${emu(el.h)}"/>` : '';
    return `<${tag}${a}>${box}${child}</${tag}>`;
  }

  private geometryXml(el: ElementNode): string {
    const geometry = el.geometry ?? 'rect';
    const av = Object.entries(el.adjust ?? {})
      .map(([name, v]) => `<a:gd name="${esc(name)}" fmla="val ${Math.round(v)}"/>`)
      .join('');
    return `<a:prstGeom prst="${esc(geometry)}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
  }

  private fillXml(fill: Fill, ctx: PartContext): string {
    switch (fill.type) {
      case 'none':
        return '<a:noFill/>';
      case 'solid':
        return `<a:solidFill>${colorXml(fill.color)}</a:solidFill>`;
      case 'gradient': {
        const stops = [...fill.stops].sort((x, y) => x.pos - y.pos).map((s) => `<a:gs pos="${Math.round(s.pos * PCT)}">${colorXml(s.color)}</a:gs>`).join('');
        const shade = !fill.kind || fill.kind === 'linear' ? `<a:lin ang="${Math.round((fill.angle ?? 90) * ANGLE)}" scaled="0"/>` : `<a:path path="${fill.kind === 'radial' ? 'circle' : fill.kind}"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>`;
        return `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst>${shade}</a:gradFill>`;
      }
      case 'picture': {
        const m = this.media.get(fill.src);
        if (!m) return '<a:noFill/>';
        const rid = ctx.rels.add(REL_TYPES.image, `../media/${m.name}`);
        const crop = fill.crop ? `<a:srcRect${cropAttrs(fill.crop)}/>` : '';
        const mode = fill.mode === 'tile' ? '<a:tile tx="0" ty="0" sx="100000" sy="100000" flip="none" algn="tl"/>' : '<a:stretch><a:fillRect/></a:stretch>';
        return `<a:blipFill rotWithShape="1"><a:blip r:embed="${rid}"${fill.alpha !== undefined && fill.alpha < 1 ? `><a:alphaModFix amt="${Math.round(fill.alpha * PCT)}"/></a:blip>` : '/>'}${crop}${mode}</a:blipFill>`;
      }
      case 'pattern':
        return `<a:pattFill prst="${esc(fill.preset)}"><a:fgClr>${colorXml(fill.fg)}</a:fgClr><a:bgClr>${colorXml(fill.bg)}</a:bgClr></a:pattFill>`;
    }
  }

  private lineXml(line: Line | undefined, ctx: PartContext): string {
    if (!line) return '';
    const cap = line.cap === 'round' ? 'rnd' : line.cap === 'square' ? 'sq' : line.cap === 'flat' ? 'flat' : undefined;
    const cmpd = { single: 'sng', double: 'dbl', thickThin: 'thickThin', thinThick: 'thinThick', triple: 'tri' }[line.compound ?? 'single'];
    const fill = line.fill ? this.fillXml(line.fill, ctx) : '';
    const dash = line.dash ? `<a:prstDash val="${line.dash}"/>` : '';
    const join = line.join === 'round' ? '<a:round/>' : line.join === 'bevel' ? '<a:bevel/>' : line.join === 'miter' ? '<a:miter lim="800000"/>' : '';
    const end = (tag: string, e: Line['head']) => (e ? `<a:${tag}${attrs({ type: e.type, w: e.w, len: e.len })}/>` : '');
    return `<a:ln${attrs({ w: line.width !== undefined ? emu(line.width) : undefined, cap, cmpd: line.compound ? cmpd : undefined })}>${fill}${dash}${join}${end('headEnd', line.head)}${end('tailEnd', line.tail)}</a:ln>`;
  }

  private effectsXml(el: ElementNode): string {
    const parts: string[] = [];
    if (el.glow) parts.push(`<a:glow rad="${emu(el.glow.radius)}">${colorXml(el.glow.color)}</a:glow>`);
    if (el.shadow?.kind === 'inner') parts.push(`<a:innerShdw blurRad="${emu(el.shadow.blur)}" dist="${emu(el.shadow.dist)}" dir="${Math.round(el.shadow.dir * ANGLE)}">${colorXml(el.shadow.color)}</a:innerShdw>`);
    if (el.shadow?.kind === 'outer') parts.push(`<a:outerShdw blurRad="${emu(el.shadow.blur)}" dist="${emu(el.shadow.dist)}" dir="${Math.round(el.shadow.dir * ANGLE)}" algn="ctr" rotWithShape="0">${colorXml(el.shadow.color)}</a:outerShdw>`);
    if (el.softEdge) parts.push(`<a:softEdge rad="${emu(el.softEdge)}"/>`);
    return parts.length ? `<a:effectLst>${parts.join('')}</a:effectLst>` : '';
  }

  private spPrXml(el: ElementNode, ctx: PartContext, withXfrm = true): string {
    const xfrm = withXfrm ? this.xfrmXml(el) : '';
    const fill = el.fill ? this.fillXml(el.fill, ctx) : '';
    return `<p:spPr>${xfrm}${el.geometry || !el.placeholder ? this.geometryXml(el) : ''}${fill}${this.lineXml(el.line, ctx)}${this.effectsXml(el)}</p:spPr>`;
  }

  private phXml(el: ElementNode): string {
    const ph = el.placeholder;
    if (!ph) return '<p:nvPr/>';
    const type = ph.type === 'obj' ? undefined : ph.type;
    return `<p:nvPr><p:ph${attrs({ type, idx: ph.idx })}/></p:nvPr>`;
  }

  private elementXml(el: ElementNode, ctx: PartContext): string {
    switch (el.type) {
      case 'group':
        return `<p:grpSp><p:nvGrpSpPr>${this.cNvPr(el, ctx, 'Group')}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${this.xfrmXml(el, 'a:xfrm', true)}</p:grpSpPr>${this.p
          .children(el.id)
          .map((c) => this.elementXml(c, ctx))
          .join('')}</p:grpSp>`;
      case 'picture':
        return this.pictureXml(el, ctx);
      case 'table':
        return this.tableXml(el, ctx);
      case 'connector':
        return this.connectorXml(el, ctx);
      case 'media':
        return this.pictureXml({ ...el, src: el.media?.poster }, ctx, 'Media');
      case 'poll':
        return this.shapeXml({ ...el, textBox: true, line: el.line ?? { fill: { type: 'solid', color: { scheme: 'tx1', tint: 0.3 } } } }, ctx, pollText(el));
      case 'chart':
        return this.chartXml(el, ctx) ?? this.shapeXml(el, ctx, null);
      default:
        return this.shapeXml(el, ctx);
    }
  }

  private shapeXml(el: ElementNode, ctx: PartContext, override?: StoryContent | null): string {
    const story = override === undefined ? this.p.text.storyContent(textStoryId(el.id)) : override;
    const txBody = story ? `<p:txBody>${this.bodyPrXml(el)}${el.levels ? `<a:lstStyle>${levelsXml(el.levels)}</a:lstStyle>` : '<a:lstStyle/>'}${this.paragraphsXml(story, ctx)}</p:txBody>` : '';
    return `<p:sp><p:nvSpPr>${this.cNvPr(el, ctx, el.textBox ? 'TextBox' : 'Shape')}<p:cNvSpPr${attrs({ txBox: el.textBox && !el.placeholder ? '1' : undefined })}>${el.placeholder ? '<a:spLocks noGrp="1"/>' : ''}</p:cNvSpPr>${this.phXml(el)}</p:nvSpPr>${this.spPrXml(el, ctx)}${txBody}</p:sp>`;
  }

  private bodyPrXml(el: ElementNode): string {
    const ins = el.insets;
    const a = attrs({
      vert: el.direction && el.direction !== 'horz' ? el.direction : undefined,
      wrap: el.wrap === false ? 'none' : el.wrap === true ? 'square' : undefined,
      lIns: ins ? emu(ins[0]) : undefined,
      tIns: ins ? emu(ins[1]) : undefined,
      rIns: ins ? emu(ins[2]) : undefined,
      bIns: ins ? emu(ins[3]) : undefined,
      numCol: el.columns && el.columns > 1 ? el.columns : undefined,
      spcCol: el.columnGap ? emu(el.columnGap) : undefined,
      anchor: el.anchor ? { top: 't', middle: 'ctr', bottom: 'b' }[el.anchor] : undefined,
      anchorCtr: el.anchorCenter,
    });
    let fit = '';
    if (el.autofit === 'shrink')
      fit = `<a:normAutofit${attrs({ fontScale: el.fontScale && el.fontScale < 1 ? Math.round(el.fontScale * PCT) : undefined, lnSpcReduction: el.lineReduction ? Math.round(el.lineReduction * PCT) : undefined })}/>`;
    else if (el.autofit === 'resize') fit = '<a:spAutoFit/>';
    else if (el.autofit === 'none') fit = '<a:noAutofit/>';
    return `<a:bodyPr${a}>${fit}</a:bodyPr>`;
  }

  /** The paragraphs of a story as `<a:p>` elements. */
  paragraphsXml(story: StoryContent, ctx: PartContext): string {
    const text = story.text;
    const runs = story.runs ?? [];
    const paras = new Map(story.paras ?? []);
    const objects = new Map(story.objects ?? []);
    // Style of each position.
    const styleAt: TextStyle[] = new Array(text.length);
    let pos = 0;
    for (const [len, style] of runs) for (let i = 0; i < len && pos < text.length; i++) styleAt[pos++] = style;
    const out: string[] = [];
    let start = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i < text.length && text[i] !== PARA) continue;
      if (i === text.length && start >= text.length) break;
      const props = paras.get(i) ?? {};
      let body = '';
      let runStart = start;
      const flush = (end: number) => {
        if (end <= runStart) return;
        const style = styleAt[runStart] ?? {};
        const content = text.slice(runStart, end).replace(new RegExp(`[${OBJECT}]`, 'g'), '');
        if (content) body += `<a:r>${this.rPrXml(style, 'a:rPr', ctx)}<a:t>${esc(content)}</a:t></a:r>`;
        runStart = end;
      };
      for (let j = start; j < i; j++) {
        const ch = text[j]!;
        const sameStyle = j === runStart || (styleAt[j] ?? {}) === (styleAt[runStart] ?? {});
        if (ch === LINE_BREAK) {
          flush(j);
          body += `<a:br>${this.rPrXml(styleAt[j] ?? {}, 'a:rPr', ctx)}</a:br>`;
          runStart = j + 1;
        } else if (ch === OBJECT) {
          flush(j);
          const obj = objects.get(j);
          if (obj?.kind === 'field' && obj.field === 'page') {
            body += `<a:fld id="{${fieldGuid(j)}}" type="slidenum">${this.rPrXml(styleAt[j] ?? {}, 'a:rPr', ctx)}<a:t>${ctx.slideNumber ?? '‹#›'}</a:t></a:fld>`;
          } else if (obj?.kind === 'field' && obj.field === 'date') {
            body += `<a:fld id="{${fieldGuid(j)}}" type="datetime1">${this.rPrXml(styleAt[j] ?? {}, 'a:rPr', ctx)}<a:t></a:t></a:fld>`;
          }
          runStart = j + 1;
        } else if (!sameStyle) flush(j);
      }
      flush(i);
      const end = i < text.length ? this.rPrXml(styleAt[i] ?? {}, 'a:endParaRPr', ctx) : '';
      out.push(`<a:p>${this.pPrXml(props)}${body}${end}</a:p>`);
      start = i + 1;
    }
    return out.length ? out.join('') : '<a:p/>';
  }

  private pPrXml(props: ParaProps): string {
    const level = levelOfStyle(props.style);
    const inner = paraSpacingXml(props);
    const a = attrs({
      marL: props.indentLeft !== undefined ? emu(props.indentLeft) : undefined,
      indent: props.indentFirst !== undefined ? emu(props.indentFirst) : undefined,
      lvl: level || undefined,
      algn: props.align ? ALIGN[props.align] : undefined,
      rtl: props.direction === 'rtl' ? '1' : undefined,
    });
    return a || inner ? `<a:pPr${a}>${inner}</a:pPr>` : '';
  }

  private rPrXml(style: TextStyle, tag: string, ctx: PartContext): string {
    const a = attrs({
      lang: 'en-US',
      sz: style.size !== undefined ? Math.round(style.size * 100) : undefined,
      b: style.bold === undefined ? undefined : style.bold ? '1' : '0',
      i: style.italic === undefined ? undefined : style.italic ? '1' : '0',
      u: style.underline ? 'sng' : undefined,
      strike: style.strike ? 'sngStrike' : undefined,
      cap: style.allCaps ? 'all' : style.smallCaps ? 'small' : undefined,
      spc: style.spacing ? Math.round(style.spacing * 100) : undefined,
      baseline: style.script === 'super' ? 30000 : style.script === 'sub' ? -25000 : undefined,
      dirty: '0',
    });
    let inner = '';
    if (style.color) inner += `<a:solidFill>${hexColor(style.color)}</a:solidFill>`;
    if (style.highlight) inner += `<a:highlight>${hexColor(style.highlight)}</a:highlight>`;
    if (style.font) inner += `<a:latin typeface="${esc(style.font)}"/><a:cs typeface="${esc(style.font)}"/>`;
    if (style.link && tag === 'a:rPr') inner += this.linkXml(style.link, ctx);
    return inner ? `<${tag}${a}>${inner}</${tag}>` : `<${tag}${a}/>`;
  }

  private pictureXml(el: ElementNode, ctx: PartContext, kind = 'Picture'): string {
    const m = el.src ? this.media.get(el.src) : undefined;
    const blip = m ? `<a:blip r:embed="${ctx.rels.add(REL_TYPES.image, `../media/${m.name}`)}"/>` : '<a:blip/>';
    const crop = el.crop ? `<a:srcRect${cropAttrs(el.crop)}/>` : '';
    return `<p:pic><p:nvPicPr>${this.cNvPr(el, ctx, kind)}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>${this.phXml(el)}</p:nvPicPr><p:blipFill>${blip}${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>${this.spPrXml({ ...el, fill: undefined }, ctx)}</p:pic>`;
  }

  /** A chart as PowerPoint keeps one: a graphic frame pointing at a chart part, which points at its embedded workbook. */
  private chartXml(el: ElementNode, ctx: PartContext): string | null {
    const parts = this.charts.get(el.id);
    if (!parts) return null;
    const n = ++this.chartCount;
    const workbook = `Microsoft_Excel_Worksheet${n}.xlsx`;
    this.add(`ppt/charts/chart${n}.xml`, parts.xml, CHART_CONTENT_TYPE);
    this.add(`ppt/charts/_rels/chart${n}.xml.rels`, chartRelsXml(`../embeddings/${workbook}`));
    this.add(`ppt/embeddings/${workbook}`, parts.xlsx, XLSX_CONTENT_TYPE);
    const rid = ctx.rels.add(REL_CHART, `../charts/chart${n}.xml`);
    const locks = el.placeholder ? '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>' : '<p:cNvGraphicFramePr/>';
    return `<p:graphicFrame><p:nvGraphicFramePr>${this.cNvPr(el, ctx, 'Chart')}${locks}${this.phXml(el)}</p:nvGraphicFramePr>${this.xfrmXml({ ...el, rotation: undefined, flipH: undefined, flipV: undefined }, 'p:xfrm')}${chartGraphicXml(rid)}</p:graphicFrame>`;
  }

  private connectorXml(el: ElementNode, ctx: PartContext): string {
    const start = el.start ?? { x: el.x, y: el.y };
    const end = el.end ?? { x: el.x + el.w, y: el.y + el.h };
    const box: ElementNode = {
      ...el,
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
      flipH: end.x < start.x || undefined,
      flipV: end.y < start.y || undefined,
      geometry: el.geometry ?? 'straightConnector1',
    };
    const glue = (tag: string, e: typeof start) => {
      const id = 'el' in e && e.el ? ctx.shapeIds.get(e.el) : undefined;
      return id ? `<a:${tag} id="${id}" idx="${('site' in e && e.site) || 0}"/>` : '';
    };
    return `<p:cxnSp><p:nvCxnSpPr>${this.cNvPr(el, ctx, 'Connector')}<p:cNvCxnSpPr>${glue('stCxn', start)}${glue('endCxn', end)}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>${this.spPrXml(box, ctx)}</p:cxnSp>`;
  }

  private tableXml(el: ElementNode, ctx: PartContext): string {
    const data = this.p.text.tables.get(el.id);
    if (!data) return '';
    const total = data.cols.reduce((n, c) => n + c.width, 0) || 1;
    const scale = el.w / total;
    const grid = data.cols.map((c) => `<a:gridCol w="${emu(c.width * scale)}"/>`).join('');
    const covered = new Set<string>();
    const rowsXml = data.rows
      .map((row, ri) => {
        const rowH = row.height ?? el.h / data.rows.length;
        const cells = data.cols
          .map((col, ci) => {
            const key = `${row.id}:${col.id}`;
            const props = data.cells?.[key] ?? {};
            const story = this.p.text.storyContent(`cell:${el.id}:${row.id}:${col.id}`);
            const spans = attrs({
              gridSpan: props.colSpan && props.colSpan > 1 ? props.colSpan : undefined,
              rowSpan: props.rowSpan && props.rowSpan > 1 ? props.rowSpan : undefined,
            });
            if (props.colSpan || props.rowSpan) {
              for (let r = 0; r < (props.rowSpan ?? 1); r++)
                for (let c = 0; c < (props.colSpan ?? 1); c++) if (r || c) covered.add(`${ri + r}:${ci + c}`);
            }
            const merge = covered.has(`${ri}:${ci}`) ? attrs({ hMerge: true, vMerge: true }) : '';
            const tcPr = `<a:tcPr${attrs({ anchor: props.vAlign ? { top: 't', middle: 'ctr', bottom: 'b' }[props.vAlign] : undefined, marL: props.padding !== undefined ? emu(props.padding) : undefined, marR: props.padding !== undefined ? emu(props.padding) : undefined })}>${cellBordersXml(props.borders)}${props.background ? `<a:solidFill>${hexColor(props.background)}</a:solidFill>` : ''}</a:tcPr>`;
            return `<a:tc${spans}${merge}><a:txBody><a:bodyPr/><a:lstStyle/>${this.paragraphsXml(story, ctx)}</a:txBody>${tcPr}</a:tc>`;
          })
          .join('');
        return `<a:tr h="${emu(rowH)}">${cells}</a:tr>`;
      })
      .join('');
    const header = data.rows[0]?.header !== false;
    return `<p:graphicFrame><p:nvGraphicFramePr>${this.cNvPr(el, ctx, 'Table')}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>${this.phXml(el)}</p:nvGraphicFramePr>${this.xfrmXml(el, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${attrs({ firstRow: header, bandRow: true })}><a:tableStyleId>${DEFAULT_TABLE_STYLE}</a:tableStyleId></a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rowsXml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }
}

// ---------------------------------------------------------------- helpers

const ALIGN: Record<string, string> = { left: 'l', center: 'ctr', right: 'r', justify: 'just' };

function paraSpacingXml(props: Pick<ParaProps, 'lineHeight' | 'lineHeightExact' | 'spaceBefore' | 'spaceAfter'>): string {
  let out = '';
  if (props.lineHeightExact !== undefined) out += `<a:lnSpc><a:spcPts val="${Math.round(props.lineHeightExact * 100)}"/></a:lnSpc>`;
  else if (props.lineHeight !== undefined) out += `<a:lnSpc><a:spcPct val="${Math.round(props.lineHeight * PCT)}"/></a:lnSpc>`;
  if (props.spaceBefore !== undefined) out += `<a:spcBef><a:spcPts val="${Math.round(props.spaceBefore * 100)}"/></a:spcBef>`;
  if (props.spaceAfter !== undefined) out += `<a:spcAft><a:spcPts val="${Math.round(props.spaceAfter * 100)}"/></a:spcAft>`;
  return out;
}

function bulletXml(bullet: Bullet | undefined): string {
  if (!bullet) return '';
  if (bullet.type === 'none') return '<a:buNone/>';
  let out = '';
  if (bullet.color) out += `<a:buClr>${colorXml(bullet.color)}</a:buClr>`;
  if (bullet.size !== undefined) out += `<a:buSzPct val="${Math.round(bullet.size * PCT)}"/>`;
  if (bullet.font) out += `<a:buFont typeface="${esc(bullet.font)}"/>`;
  out += bullet.type === 'autoNum' ? `<a:buAutoNum${attrs({ type: bullet.format ?? 'arabicPeriod', startAt: bullet.startAt && bullet.startAt !== 1 ? bullet.startAt : undefined })}/>` : `<a:buChar char="${esc(bullet.char || '•')}"/>`;
  return out;
}

/** A level style as `<a:lvlNpPr>`. */
export function levelXml(level: LevelStyle, index: number): string {
  const para = level.para ?? {};
  const a = attrs({
    marL: para.indentLeft !== undefined ? emu(para.indentLeft) : undefined,
    indent: para.indentFirst !== undefined ? emu(para.indentFirst) : undefined,
    algn: para.align ? ALIGN[para.align] : undefined,
  });
  const text = level.text ?? {};
  const rA = attrs({
    sz: text.size !== undefined ? Math.round(text.size * 100) : undefined,
    b: text.bold === undefined ? undefined : text.bold ? '1' : '0',
    i: text.italic === undefined ? undefined : text.italic ? '1' : '0',
    u: text.underline ? 'sng' : undefined,
    cap: text.allCaps ? 'all' : undefined,
  });
  let rInner = '';
  if (level.color) rInner += `<a:solidFill>${colorXml(level.color)}</a:solidFill>`;
  if (text.font) rInner += `<a:latin typeface="${esc(text.font)}"/><a:ea typeface="${esc(text.font)}"/><a:cs typeface="${esc(text.font)}"/>`;
  const defRPr = rA || rInner ? `<a:defRPr${rA}>${rInner}</a:defRPr>` : '';
  const tag = `a:lvl${index + 1}pPr`;
  return `<${tag}${a}>${paraSpacingXml(para)}${bulletXml(level.bullet)}${defRPr}</${tag}>`;
}

function levelsXml(levels: LevelStyle[] | undefined): string {
  return (levels ?? []).map((l, i) => levelXml(l, i)).join('');
}

function cropAttrs(crop: { l: number; t: number; r: number; b: number }): string {
  return attrs({ l: crop.l ? Math.round(crop.l * PCT) : undefined, t: crop.t ? Math.round(crop.t * PCT) : undefined, r: crop.r ? Math.round(crop.r * PCT) : undefined, b: crop.b ? Math.round(crop.b * PCT) : undefined });
}

function pollText(el: ElementNode): StoryContent {
  const poll = el.poll;
  if (!poll) return { text: PARA };
  const lines = [poll.question, ...poll.options.map((o) => o.label)];
  return { text: lines.join(PARA) + PARA, runs: [[poll.question.length, { bold: true }]] };
}

function hex8(n: number): string {
  return (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function sectionGuid(i: number): string {
  return `${hex8(0x5ec70000 + i)}-0000-4000-8000-${hex8(i).padStart(12, '0')}`;
}

function fieldGuid(i: number): string {
  return `${hex8(0xf1e1d000 + i)}-0000-4000-8000-${hex8(i).padStart(12, '0')}`;
}

function themeXml(theme: ThemeNode | undefined): string {
  const c = theme?.colors ?? { dk1: '000000', lt1: 'FFFFFF', dk2: '1E2A3A', lt2: 'E8ECF1', accent1: '2F6FEB', accent2: 'F2994A', accent3: '27AE60', accent4: '9B51E0', accent5: '56CCF2', accent6: 'EB5757', hlink: '2F6FEB', folHlink: '7B61FF' };
  const f = theme?.fonts ?? { heading: 'Inter', body: 'Inter' };
  const slot = (name: keyof typeof c) => `<a:${name}><a:srgbClr val="${c[name].toUpperCase()}"/></a:${name}>`;
  const fill = (mods: string) => `<a:solidFill><a:schemeClr val="phClr">${mods}</a:schemeClr></a:solidFill>`;
  return `${XML_HEADER}<a:theme xmlns:a="${NS.a}" name="${esc(theme?.name || 'WeldSlides')}"><a:themeElements><a:clrScheme name="${esc(theme?.name || 'WeldSlides')}">${slot('dk1')}${slot('lt1')}${slot('dk2')}${slot('lt2')}${slot('accent1')}${slot('accent2')}${slot('accent3')}${slot('accent4')}${slot('accent5')}${slot('accent6')}${slot('hlink')}${slot('folHlink')}</a:clrScheme><a:fontScheme name="${esc(theme?.name || 'WeldSlides')}"><a:majorFont><a:latin typeface="${esc(f.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${esc(f.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${fill('')}${fill('<a:tint val="50000"/>')}${fill('<a:shade val="80000"/>')}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill('')}${fill('<a:tint val="95000"/>')}${fill('<a:shade val="90000"/>')}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function notesMasterXml(): string {
  return `${XML_HEADER}<p:notesMaster${NS_DECL}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
}

function notesSlideXml(paragraphs: string): string {
  return `${XML_HEADER}<p:notes${NS_DECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

export { EMU };
