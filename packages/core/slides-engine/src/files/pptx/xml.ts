/**
 * PresentationML bits shared by the .pptx reader and writer: units,
 * namespaces, relationship types and the DrawingML value scales.
 */

import { localName, type XmlElement } from '@weldsuite/zip-xml';

/** English Metric Units per point. */
export const EMU = 12700;
/** DrawingML angles are 60000ths of a degree. */
export const ANGLE = 60000;
/** DrawingML percentages are 1000ths of a percent. */
export const PCT = 100000;

export const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  p14: 'http://schemas.microsoft.com/office/powerpoint/2010/main',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
};

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL_TYPES = {
  officeDocument: `${REL}/officeDocument`,
  coreProps: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  extendedProps: `${REL}/extended-properties`,
  slideMaster: `${REL}/slideMaster`,
  slideLayout: `${REL}/slideLayout`,
  slide: `${REL}/slide`,
  theme: `${REL}/theme`,
  notesMaster: `${REL}/notesMaster`,
  notesSlide: `${REL}/notesSlide`,
  image: `${REL}/image`,
  hyperlink: `${REL}/hyperlink`,
  presProps: `${REL}/presProps`,
  viewProps: `${REL}/viewProps`,
  tableStyles: `${REL}/tableStyles`,
  video: `${REL}/video`,
  audio: `${REL}/audio`,
  media: 'http://schemas.microsoft.com/office/2007/relationships/media',
};

export const CONTENT_TYPES = {
  presentation: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  slide: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
  slideLayout: 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml',
  slideMaster: 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml',
  notesMaster: 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml',
  notesSlide: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  presProps: 'application/vnd.openxmlformats-officedocument.presentationml.presProps+xml',
  viewProps: 'application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml',
  tableStyles: 'application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
};

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** PowerPoint's "Medium Style 2 – Accent 1" table style, the look WeldSlides tables have. */
export const DEFAULT_TABLE_STYLE = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';

export function emu(points: number): number {
  return Math.round(points * EMU);
}

export function points(emuValue: string | number | undefined, fallback = 0): number {
  const v = Number(emuValue);
  return Number.isFinite(v) ? v / EMU : fallback;
}

/** Child elements by local name, whatever prefix the file uses. */
export function kid(el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c) => localName(c.name) === name);
}

export function kids(el: XmlElement | undefined, name: string): XmlElement[] {
  return el ? el.children.filter((c) => localName(c.name) === name) : [];
}

/** An attribute by local name (`r:id` and `id` are told apart by their prefix only when asked for in full). */
export function attr(el: XmlElement | undefined, name: string): string | undefined {
  if (!el) return undefined;
  if (name in el.attrs) return el.attrs[name];
  for (const [k, v] of Object.entries(el.attrs)) if (localName(k) === name && !k.startsWith('xmlns')) return v;
  return undefined;
}

/**
 * The `r:id`-style attribute (relationship namespace) of an element. The XML
 * reader keys attributes by local name, and keeps a prefixed one under its
 * full name only when an unprefixed one has the same local name.
 */
export function relAttr(el: XmlElement | undefined, name: string): string | undefined {
  if (!el) return undefined;
  for (const [k, v] of Object.entries(el.attrs)) if (k.includes(':') && localName(k) === name) return v;
  return el.attrs[name];
}

export function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) ? n : fallback;
}

export function bool(v: string | undefined): boolean | undefined {
  if (v === undefined) return undefined;
  return v === '1' || v === 'true';
}

/** Resolves a relationship target against the part that holds it (`ppt/slides/slide1.xml` + `../media/image1.png`). */
export function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/** The `_rels` part of a part. */
export function relsPath(part: string): string {
  const i = part.lastIndexOf('/');
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`;
}

export const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
};

export const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

/** English names of the standard layouts, as PowerPoint writes them into files. */
export const LAYOUT_NAMES: Record<string, string> = {
  title: 'Title Slide',
  obj: 'Title and Content',
  secHead: 'Section Header',
  twoObj: 'Two Content',
  twoTxTwoObj: 'Comparison',
  titleOnly: 'Title Only',
  blank: 'Blank',
  objTx: 'Content with Caption',
  picTx: 'Picture with Caption',
  vertTx: 'Title and Vertical Text',
  vertTitleAndTx: 'Vertical Title and Text',
  tx: 'Title and Text',
  cust: 'Custom Layout',
};
