import { LINE_BREAK, PARA } from '@weldsuite/docs-engine';
import { writeZip } from '@weldsuite/zip-xml';
import { describe, expect, it } from 'vitest';
import { Presentation, notesStoryId, textStoryId } from '../../model/presentation';
import type { ElementNode } from '../../model/types';
import { isWellFormedSnapshot } from '../../serialize/snapshot-shape';
import { counterIds } from '../../test-support';
import { PptxImportError, repointSources } from '../pptx/read';
import { ODP_MIME, readOdp } from './read';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const MP4 = new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]);

const NS =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:dom="http://www.w3.org/2001/xml-events"';

const STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NS} office:version="1.3">
  <office:font-face-decls>
    <style:font-face style:name="Liberation Sans" svg:font-family="'Liberation Sans'" style:font-family-generic="roman"/>
  </office:font-face-decls>
  <office:styles>
    <draw:gradient draw:name="Grad1" draw:style="linear" draw:start-color="#ff0000" draw:end-color="#0000ff" draw:angle="0" draw:border="0%"/>
    <draw:gradient draw:name="Grad2" draw:style="radial" draw:start-color="#ffffff" draw:end-color="#000000"/>
    <draw:stroke-dash draw:name="Dash1" draw:style="rect" draw:dots1="1" draw:dots1-length="0.5cm" draw:distance="0.2cm"/>
    <style:default-style style:family="graphic">
      <style:graphic-properties svg:stroke-color="#3465a4" draw:fill-color="#729fcf"/>
      <style:text-properties fo:font-size="18pt" style:font-name="Liberation Sans" style:use-window-font-color="true"/>
    </style:default-style>
    <style:style style:name="Default-title" style:family="presentation">
      <style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="middle"/>
      <style:paragraph-properties fo:text-align="center"/>
      <style:text-properties fo:font-size="44pt" fo:color="#1f2937"/>
    </style:style>
    <style:style style:name="Default-subtitle" style:family="presentation">
      <style:graphic-properties draw:stroke="none" draw:fill="none"/>
      <style:paragraph-properties fo:text-align="center"/>
      <style:text-properties fo:font-size="32pt"/>
    </style:style>
    <style:style style:name="Default-outline1" style:family="presentation">
      <style:graphic-properties draw:stroke="none" draw:fill="none">
        <text:list-style style:name="Default-outline1">
          <text:list-level-style-bullet text:level="1" text:bullet-char="●">
            <style:list-level-properties text:space-before="0.3cm" text:min-label-width="0.9cm"/>
            <style:text-properties fo:font-family="OpenSymbol" fo:font-size="45%" style:use-window-font-color="true"/>
          </text:list-level-style-bullet>
          <text:list-level-style-bullet text:level="2" text:bullet-char="–">
            <style:list-level-properties text:space-before="1.5cm" text:min-label-width="0.9cm"/>
            <style:text-properties fo:font-size="75%"/>
          </text:list-level-style-bullet>
        </text:list-style>
      </style:graphic-properties>
      <style:paragraph-properties fo:margin-top="0.5cm" fo:margin-bottom="0cm"/>
      <style:text-properties fo:font-size="32pt"/>
    </style:style>
    <style:style style:name="Default-outline2" style:family="presentation" style:parent-style-name="Default-outline1">
      <style:text-properties fo:font-size="28pt"/>
    </style:style>
    <style:style style:name="Default-backgroundobjects" style:family="presentation">
      <style:text-properties fo:font-size="14pt" fo:color="#6b7280"/>
    </style:style>
  </office:styles>
  <office:automatic-styles>
    <style:page-layout style:name="PM1">
      <style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm" style:print-orientation="landscape"/>
    </style:page-layout>
    <style:style style:name="Mdp1" style:family="drawing-page">
      <style:drawing-page-properties draw:background-size="border" draw:fill="solid" draw:fill-color="#fafafa"/>
    </style:style>
    <style:style style:name="Mgr1" style:family="graphic">
      <style:graphic-properties draw:fill="solid" draw:fill-color="#2563eb" draw:stroke="none"/>
    </style:style>
  </office:automatic-styles>
  <office:master-styles>
    <style:master-page style:name="Default" style:display-name="Corporate" style:page-layout-name="PM1" draw:style-name="Mdp1">
      <draw:frame presentation:style-name="Default-title" svg:x="1.4cm" svg:y="0.6cm" svg:width="25.2cm" svg:height="2.6cm" presentation:class="title" presentation:placeholder="true"><draw:text-box/></draw:frame>
      <draw:frame presentation:style-name="Default-outline1" svg:x="1.4cm" svg:y="3.7cm" svg:width="25.2cm" svg:height="9.1cm" presentation:class="outline" presentation:placeholder="true"><draw:text-box/></draw:frame>
      <draw:frame presentation:style-name="Default-backgroundobjects" svg:x="20cm" svg:y="14.3cm" svg:width="6.5cm" svg:height="1cm" presentation:class="page-number"><draw:text-box><text:p><text:page-number>&lt;number&gt;</text:page-number></text:p></draw:text-box></draw:frame>
      <draw:custom-shape draw:style-name="Mgr1" svg:x="0cm" svg:y="15cm" svg:width="28cm" svg:height="0.75cm"><text:p>Logo</text:p><draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="rectangle"/></draw:custom-shape>
      <presentation:notes style:page-layout-name="PM1"/>
    </style:master-page>
  </office:master-styles>
</office:document-styles>`;

const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS} office:version="1.3">
  <office:automatic-styles>
    <style:style style:name="dp1" style:family="drawing-page">
      <style:drawing-page-properties presentation:transition-type="automatic" presentation:duration="PT00H00M05S" smil:type="fade" smil:subtype="crossfade" smil:dur="1.2s" presentation:display-page-number="true"/>
    </style:style>
    <style:style style:name="dp2" style:family="drawing-page">
      <style:drawing-page-properties draw:fill="gradient" draw:fill-gradient-name="Grad2"/>
    </style:style>
    <style:style style:name="dp3" style:family="drawing-page">
      <style:drawing-page-properties presentation:visibility="hidden" smil:type="pushWipe" smil:subtype="fromRight" presentation:transition-speed="fast"/>
    </style:style>
    <style:style style:name="gr1" style:family="graphic">
      <style:graphic-properties draw:fill="solid" draw:fill-color="#ff0000" draw:opacity="50%" draw:stroke="solid" svg:stroke-color="#00ff00" svg:stroke-width="0.1cm" draw:textarea-vertical-align="middle" draw:marker-end="Arrow"/>
    </style:style>
    <style:style style:name="gr2" style:family="graphic">
      <style:graphic-properties draw:fill="gradient" draw:fill-gradient-name="Grad1" draw:stroke="dash" draw:stroke-dash="Dash1" svg:stroke-width="0.05cm" draw:shadow="visible" draw:shadow-offset-x="0.1cm" draw:shadow-offset-y="0.1cm" draw:shadow-color="#000000" draw:shadow-opacity="40%"/>
    </style:style>
    <style:style style:name="gr3" style:family="graphic">
      <style:graphic-properties draw:fill="none" draw:stroke="none" fo:padding-left="0.25cm" fo:padding-top="0.125cm" fo:padding-right="0.25cm" fo:padding-bottom="0.125cm" draw:auto-grow-height="true"/>
    </style:style>
    <style:style style:name="gr4" style:family="graphic">
      <style:graphic-properties draw:stroke="solid" svg:stroke-color="#111111" svg:stroke-width="0.07cm"/>
    </style:style>
    <style:style style:name="pr1" style:family="presentation" style:parent-style-name="Default-title"/>
    <style:style style:name="pr2" style:family="presentation" style:parent-style-name="Default-outline1"/>
    <style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
    <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold" fo:color="#ff0000" fo:font-size="24pt"/></style:style>
    <style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid"/></style:style>
    <style:style style:name="ce1" style:family="table-cell"><style:graphic-properties draw:fill="solid" draw:fill-color="#dbeafe" draw:textarea-vertical-align="middle"/></style:style>
    <style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="4cm"/></style:style>
    <style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="1cm"/></style:style>
    <text:list-style style:name="L1">
      <text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="."/>
      <text:list-level-style-bullet text:level="2" text:bullet-char="–"/>
    </text:list-style>
  </office:automatic-styles>
  <office:body>
    <office:presentation>
      <presentation:footer-decl presentation:name="ftr1">Confidential</presentation:footer-decl>
      <draw:page draw:name="Intro" draw:style-name="dp1" draw:master-page-name="Default" presentation:presentation-page-layout-name="AL1T0">
        <draw:frame presentation:style-name="pr1" svg:x="2cm" svg:y="4cm" svg:width="24cm" svg:height="3cm" presentation:class="title"><draw:text-box><text:p>Quarterly   review</text:p></draw:text-box></draw:frame>
        <draw:frame presentation:style-name="Default-subtitle" svg:x="2cm" svg:y="8cm" svg:width="24cm" svg:height="2cm" presentation:class="subtitle"><draw:text-box><text:p>Second<text:line-break/>line</text:p></draw:text-box></draw:frame>
        <presentation:notes><draw:page-thumbnail draw:page-number="1"/><draw:frame presentation:class="notes" svg:x="2cm" svg:y="14cm" svg:width="17cm" svg:height="10cm"><draw:text-box><text:p>Say <text:span text:style-name="T1">hello</text:span></text:p></draw:text-box></draw:frame></presentation:notes>
      </draw:page>
      <draw:page draw:name="Numbers" draw:style-name="dp2" draw:master-page-name="Default" presentation:presentation-page-layout-name="AL2T1">
        <draw:frame presentation:style-name="pr1" svg:x="1.4cm" svg:y="0.6cm" svg:width="25.2cm" svg:height="2.6cm" presentation:class="title"><draw:text-box><text:p>Numbers</text:p></draw:text-box></draw:frame>
        <draw:frame presentation:style-name="pr2" svg:x="1.4cm" svg:y="3.7cm" svg:width="12cm" svg:height="9cm" presentation:class="outline">
          <draw:text-box>
            <text:list text:style-name="L1">
              <text:list-item><text:p>Revenue</text:p></text:list-item>
              <text:list-item><text:p>Costs</text:p><text:list><text:list-item><text:p>Detail</text:p></text:list-item></text:list></text:list-item>
            </text:list>
          </draw:text-box>
        </draw:frame>
        <draw:frame draw:style-name="gr3" draw:name="Note" svg:x="14cm" svg:y="4cm" svg:width="8cm" svg:height="1.5cm"><draw:text-box><text:p text:style-name="P1"><text:span text:style-name="T1">Bold</text:span> and<text:s text:c="2"/><text:span text:style-name="T2">plain</text:span> <text:a xlink:href="https://weldsuite.eu">link</text:a></text:p></draw:text-box></draw:frame>
        <draw:custom-shape draw:style-name="gr1" draw:name="Callout" svg:width="4cm" svg:height="2cm" draw:transform="rotate (0.523598775598299) translate (10cm 5cm)">
          <svg:desc>A rounded box</svg:desc>
          <text:p>Turned</text:p>
          <draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="round-rectangle" draw:modifiers="3600"/>
          <office:event-listeners><presentation:event-listener script:event-name="dom:click" presentation:action="show" xlink:href="#Intro"/></office:event-listeners>
        </draw:custom-shape>
        <draw:custom-shape draw:style-name="gr2" draw:name="Freeform" svg:x="20cm" svg:y="9cm" svg:width="3cm" svg:height="3cm"><draw:enhanced-geometry draw:type="non-primitive" draw:enhanced-path="M 0 0 L 100 0 50 100 Z N"/></draw:custom-shape>
        <draw:custom-shape draw:style-name="gr2" draw:name="Star" svg:x="24cm" svg:y="9cm" svg:width="2cm" svg:height="2cm"><draw:enhanced-geometry draw:type="star5" draw:mirror-horizontal="true"/>
          <office:event-listeners><presentation:event-listener script:event-name="dom:click" presentation:action="next-page"/></office:event-listeners>
        </draw:custom-shape>
        <draw:frame draw:name="Photo" svg:x="1cm" svg:y="10cm" svg:width="4cm" svg:height="3cm"><draw:image xlink:href="Pictures/photo.png" xlink:type="simple" xlink:show="embed"><text:p/></draw:image><svg:title>Team photo</svg:title></draw:frame>
        <draw:frame draw:name="Grid" svg:x="6cm" svg:y="10cm" svg:width="12cm" svg:height="2cm">
          <table:table table:use-first-row-styles="true">
            <table:table-column table:style-name="co1" table:number-columns-repeated="3"/>
            <table:table-row table:style-name="ro1">
              <table:table-cell table:style-name="ce1" table:number-columns-spanned="2"><text:p>Quarter</text:p></table:table-cell>
              <table:covered-table-cell/>
              <table:table-cell><text:p>Total</text:p></table:table-cell>
            </table:table-row>
            <table:table-row table:style-name="ro1">
              <table:table-cell><text:p>Q1</text:p></table:table-cell>
              <table:table-cell><text:p>Q2</text:p></table:table-cell>
              <table:table-cell><text:p>10</text:p></table:table-cell>
            </table:table-row>
          </table:table>
        </draw:frame>
        <draw:line draw:style-name="gr4" svg:x1="1cm" svg:y1="14cm" svg:x2="10cm" svg:y2="13cm"/>
        <draw:g draw:name="Pair">
          <draw:ellipse draw:style-name="gr1" svg:x="20cm" svg:y="1cm" svg:width="2cm" svg:height="2cm"/>
          <draw:rect draw:style-name="gr1" draw:corner-radius="0.5cm" svg:x="23cm" svg:y="2cm" svg:width="3cm" svg:height="2cm"/>
        </draw:g>
        <draw:a xlink:href="https://weldsuite.eu/docs"><draw:frame draw:style-name="gr3" svg:x="14cm" svg:y="6cm" svg:width="5cm" svg:height="1cm"><draw:text-box><text:p>Docs</text:p></draw:text-box></draw:frame></draw:a>
      </draw:page>
      <draw:page draw:name="Extra" draw:style-name="dp3" draw:master-page-name="Default">
        <draw:frame draw:name="Clip" svg:x="2cm" svg:y="2cm" svg:width="16cm" svg:height="9cm"><draw:plugin xlink:href="Media/clip.mp4" draw:mime-type="video/mp4"/><draw:image xlink:href="Pictures/photo.png"/></draw:frame>
        <draw:frame svg:x="18cm" svg:y="2cm" svg:width="8cm" svg:height="6cm"><draw:object xlink:href="./Object 1"/><draw:image xlink:href="./ObjectReplacements/Object 1"/></draw:frame>
      </draw:page>
    </office:presentation>
  </office:body>
</office:document-content>`;

const META = `<?xml version="1.0" encoding="UTF-8"?><office:document-meta ${NS}><office:meta><dc:title>Board deck</dc:title></office:meta></office:document-meta>`;

const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="${ODP_MIME}"/></manifest:manifest>`;

async function odp(files: Record<string, string | Uint8Array> = {}): Promise<Uint8Array> {
  const all: Record<string, string | Uint8Array> = {
    mimetype: ODP_MIME,
    'META-INF/manifest.xml': MANIFEST,
    'content.xml': CONTENT,
    'styles.xml': STYLES,
    'meta.xml': META,
    'Pictures/photo.png': PNG,
    'Media/clip.mp4': MP4,
    'Object 1/mimetype': 'application/vnd.oasis.opendocument.chart',
    'Object 1/content.xml': '<office:document-content/>',
    'ObjectReplacements/Object 1': new Uint8Array([1, 2, 3]),
    ...files,
  };
  return writeZip(Object.entries(all).map(([name, data]) => ({ name, data })));
}

async function read() {
  const imported = await readOdp(await odp(), { makeId: counterIds('o_') });
  const snapshot = repointSources(imported.snapshot, new Map(imported.media.map((m, i) => [m.src, `drive:fil_${i + 1}`])));
  return { imported, snapshot, p: Presentation.fromSnapshot(snapshot) };
}

describe('odp', () => {
  it('reads a well-formed presentation with its title, size and media', async () => {
    const { imported, snapshot, p } = await read();
    expect(isWellFormedSnapshot(snapshot)).toBe(true);
    expect(imported.title).toBe('Board deck');
    expect(p.props.width).toBeCloseTo(793.7, 1);
    expect(p.props.height).toBeCloseTo(446.46, 1);
    expect(imported.media.map((m) => [m.src, m.mime, m.bytes.length])).toEqual(
      expect.arrayContaining([
        ['pptx-media:Pictures/photo.png', 'image/png', PNG.length],
        ['pptx-media:Media/clip.mp4', 'video/mp4', MP4.length],
      ]),
    );
    expect(imported.warnings).toEqual(expect.arrayContaining(['customGeometry', 'charts']));
  });

  it('reads master pages with their background, text styles and shapes, and a layout per placeholder set', async () => {
    const { p } = await read();
    const [master] = p.masters();
    expect(master!.name).toBe('Corporate');
    expect(master!.background).toEqual({ type: 'solid', color: { rgb: 'FAFAFA' } });
    expect(master!.textStyles?.title?.[0]).toMatchObject({ text: { size: 44, font: 'Liberation Sans' }, color: { rgb: '1F2937' }, para: { align: 'center' } });
    const body = master!.textStyles!.body!;
    expect(body[0]).toMatchObject({ text: { size: 32 }, bullet: { type: 'char', char: '●', size: 0.45 }, para: { indentLeft: 34.02, indentFirst: -25.51 } });
    expect(body[0]!.bullet!.font).toBeUndefined();
    expect(body[1]).toMatchObject({ text: { size: 28 }, bullet: { type: 'char', char: '–' } });
    const theme = p.effectiveTheme(master!);
    expect(theme?.fonts.heading).toBe('Liberation Sans');

    const masterEls = p.elements(master!.id);
    expect(masterEls.map((e) => e.placeholder?.type ?? e.type).sort()).toEqual(['body', 'shape', 'sldNum', 'title']);
    const logo = masterEls.find((e) => !e.placeholder)!;
    expect(logo.fill).toEqual({ type: 'solid', color: { rgb: '2563EB' } });
    expect(p.text.storyContent(textStoryId(logo.id)).text).toBe(`Logo${PARA}`);
    expect(masterEls.find((e) => e.placeholder?.type === 'sldNum')!.levels?.[0]).toMatchObject({ text: { size: 14 }, color: { rgb: '6B7280' } });

    const slides = p.slides();
    const layout = (i: number) => p.allLayouts().find((l) => l.id === slides[i]!.layout)!;
    expect(layout(0)).toMatchObject({ type: 'title', name: 'Title Slide' });
    expect(layout(1)).toMatchObject({ type: 'obj', name: 'Title and Content' });
    expect(
      p
        .elements(layout(0).id)
        .map((e) => e.placeholder?.type)
        .sort(),
    ).toEqual(['ctrTitle', 'subTitle']);
  });

  it('reads slides: placeholders, text, timings, transitions, footers and notes', async () => {
    const { p } = await read();
    const slides = p.slides();
    expect(slides).toHaveLength(3);
    expect(slides[0]).toMatchObject({ advanceAfter: 5000, transition: { type: 'fade', duration: 1200 } });
    expect(slides[1]!.background).toMatchObject({
      type: 'gradient',
      kind: 'radial',
      stops: [
        { pos: 0, color: { rgb: '000000' } },
        { pos: 1, color: { rgb: 'FFFFFF' } },
      ],
    });
    expect(slides[2]).toMatchObject({ hidden: true, transition: { type: 'push', option: 'left', duration: 500 } });

    const first = p.elements(slides[0]!.id);
    const title = first.find((e) => e.placeholder?.type === 'ctrTitle')!;
    const content = p.text.storyContent(textStoryId(title.id));
    // White space collapses as ODF says.
    expect(content.text).toBe(`Quarterly review${PARA}`);
    expect(content.runs?.[0]).toEqual([17, { font: 'Liberation Sans', size: 44, color: '#1f2937' }]);
    const subtitle = first.find((e) => e.placeholder?.type === 'subTitle')!;
    expect(p.text.storyContent(textStoryId(subtitle.id)).text).toBe(`Second${LINE_BREAK}line${PARA}`);
    // A subtitle has no bullets, though body text does by default.
    expect(subtitle.levels?.[0]?.bullet).toEqual({ type: 'none' });
    const number = first.find((e) => e.placeholder?.type === 'sldNum')!;
    expect(p.text.storyContent(textStoryId(number.id)).objects).toEqual([[0, { kind: 'field', field: 'page' }]]);
    const notes = p.text.storyContent(notesStoryId(slides[0]!.id));
    expect(notes.text).toBe(`Say hello${PARA}`);
    expect(notes.runs).toEqual([
      [4, {}],
      [5, { bold: true, color: '#ff0000', size: 24 }],
    ]);

    const second = p.elements(slides[1]!.id);
    const outline = second.find((e) => e.placeholder?.type === 'body')!;
    const list = p.text.storyContent(textStoryId(outline.id));
    expect(list.text).toBe(`Revenue${PARA}Costs${PARA}Detail${PARA}`);
    expect(list.paras).toEqual(expect.arrayContaining([[20, expect.objectContaining({ style: 'lvl2' })]]));
    expect(outline.levels?.[0]?.bullet).toEqual({ type: 'autoNum', format: 'arabicPeriod' });
    expect(outline.levels?.[1]?.bullet).toEqual({ type: 'char', char: '–' });

    const note = second.find((e) => e.name === 'Note')!;
    expect(note).toMatchObject({ textBox: true, geometry: 'rect', fill: { type: 'none' }, line: { fill: { type: 'none' } }, insets: [7.09, 3.54, 7.09, 3.54], autofit: 'resize' });
    const text = p.text.storyContent(textStoryId(note.id));
    expect(text.text).toBe(`Bold and  plain link${PARA}`);
    expect(text.runs?.[0]).toEqual([4, { font: 'Liberation Sans', size: 24, bold: true, color: '#ff0000' }]);
    expect(text.runs).toEqual(expect.arrayContaining([[5, { font: 'Liberation Sans', size: 18, italic: true, underline: true }]]));
    expect(text.runs).toEqual(expect.arrayContaining([[4, { font: 'Liberation Sans', size: 18, link: 'https://weldsuite.eu' }]]));
    expect(text.paras).toEqual([[20, { align: 'right' }]]);
  });

  it('reads shapes on presets, pictures, tables, lines, groups and links', async () => {
    const { p } = await read();
    const slides = p.slides();
    const els = p.elements(slides[1]!.id);
    const byName = (n: string) => els.find((e) => e.name === n)!;

    const callout = byName('Callout');
    expect(callout).toMatchObject({ geometry: 'roundRect', adjust: { adj: 16667 }, rotation: 330, alt: 'A rounded box', anchor: 'middle', link: `slide:${slides[0]!.id}` });
    expect(callout.w).toBeCloseTo(113.39, 1);
    expect(callout.h).toBeCloseTo(56.69, 1);
    // Turned about its origin, then moved: the centre lands where the transform puts it.
    const a = Math.PI / 6;
    const [cx, cy] = [56.693, 28.346];
    expect(callout.x + callout.w / 2).toBeCloseTo(cx * Math.cos(a) + cy * Math.sin(a) + 283.465, 1);
    expect(callout.y + callout.h / 2).toBeCloseTo(-cx * Math.sin(a) + cy * Math.cos(a) + 141.732, 1);
    expect(callout.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000', alpha: 0.5 } });
    expect(callout.line).toMatchObject({ fill: { type: 'solid', color: { rgb: '00FF00' } }, width: 2.83, tail: { type: 'triangle' } });
    expect(p.text.storyContent(textStoryId(callout.id)).text).toBe(`Turned${PARA}`);

    const freeform = byName('Freeform');
    expect(freeform.geometry).toBe('rect');
    expect(freeform.fill).toMatchObject({
      type: 'gradient',
      kind: 'linear',
      angle: 90,
      stops: [
        { pos: 0, color: { rgb: 'FF0000' } },
        { pos: 1, color: { rgb: '0000FF' } },
      ],
    });
    // Dashes ten times the line's width are long dashes.
    expect(freeform.line).toMatchObject({ dash: 'lgDash', width: 1.42 });
    expect(freeform.shadow).toMatchObject({ kind: 'outer', color: { rgb: '000000', alpha: 0.4 }, dir: 45 });
    expect(byName('Star')).toMatchObject({ geometry: 'star5', flipH: true, link: 'next' });

    const photo = byName('Photo');
    expect(photo).toMatchObject({ type: 'picture', src: 'drive:fil_1', alt: 'Team photo' });

    const grid = byName('Grid');
    expect(grid.type).toBe('table');
    const table = p.text.tables.get(grid.id)!;
    expect(table.cols.map((c) => c.width)).toEqual([113.39, 113.39, 113.39]);
    expect(table.rows.map((r) => [r.height, !!r.header])).toEqual([
      [28.35, true],
      [28.35, false],
    ]);
    const cellKey = `${table.rows[0]!.id}:${table.cols[0]!.id}`;
    expect(table.cells?.[cellKey]).toEqual({ colSpan: 2, background: '#dbeafe', vAlign: 'middle' });
    expect(p.text.storyContent(`cell:${grid.id}:${cellKey}`).text).toBe(`Quarter${PARA}`);
    expect(p.text.storyContent(`cell:${grid.id}:${table.rows[1]!.id}:${table.cols[2]!.id}`).text).toBe(`10${PARA}`);

    const line = els.find((e) => e.type === 'connector')!;
    expect(line).toMatchObject({ geometry: 'straightConnector1', start: { x: 28.35, y: 396.85 }, end: { x: 283.46, y: 368.5 }, line: { width: 1.98 } });

    const group = byName('Pair');
    const children: ElementNode[] = p.children(group.id);
    expect(children.map((c) => c.geometry).sort()).toEqual(['ellipse', 'roundRect']);
    expect(group).toMatchObject({ type: 'group', x: 566.93, y: 28.35 });
    expect(group.x + group.w).toBeCloseTo(737.01, 1);

    expect(els.find((e) => e.link === 'https://weldsuite.eu/docs')?.textBox).toBe(true);

    const extra = p.elements(slides[2]!.id);
    const clip = extra.find((e) => e.name === 'Clip')!;
    expect(clip).toMatchObject({ type: 'media', media: { kind: 'video', src: 'drive:fil_2', poster: 'drive:fil_1' } });
    // The chart's replacement picture is a metafile WeldSlides can't show, so the chart is left out.
    expect(extra).toHaveLength(1);
  });

  it('refuses files that are not OpenDocument presentations', async () => {
    const code = async (bytes: Uint8Array) => {
      try {
        await readOdp(bytes);
        return 'read';
      } catch (e) {
        expect(e).toBeInstanceOf(PptxImportError);
        return (e as PptxImportError).code;
      }
    };
    expect(await code(new Uint8Array([1, 2, 3, 4]))).toBe('not_pptx');
    expect(await code(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe('encrypted');
    expect(await code(await odp({ mimetype: 'application/vnd.oasis.opendocument.text' }))).toBe('not_pptx');
    expect(await code(await writeZip([{ name: 'mimetype', data: ODP_MIME }]))).toBe('not_pptx');
    const encrypted = MANIFEST.replace(
      '</manifest:manifest>',
      '<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data manifest:checksum-type="SHA1"/></manifest:file-entry></manifest:manifest>',
    );
    expect(await code(await odp({ 'META-INF/manifest.xml': encrypted }))).toBe('encrypted');
    expect(await code(await odp({ 'content.xml': '<office:document-content><office:body><office:presentation>' }))).toBe('read');
    expect(await code(await odp({ 'content.xml': '<office:document-content><office:body><office:text/></office:body></office:document-content>' }))).toBe('not_pptx');
  });

  it('reads a presentation without styles or slides', async () => {
    const bytes = await writeZip([
      { name: 'mimetype', data: ODP_MIME },
      { name: 'content.xml', data: `<office:document-content ${NS}><office:body><office:presentation/></office:body></office:document-content>` },
    ]);
    const { snapshot } = await readOdp(bytes, { makeId: counterIds('e_') });
    expect(isWellFormedSnapshot(snapshot)).toBe(true);
    const p = Presentation.fromSnapshot(snapshot);
    expect(p.masters()).toHaveLength(1);
    expect(p.allLayouts()).toHaveLength(1);
    expect(p.slides()).toHaveLength(0);
  });
});
