/**
 * Built-in templates: a theme (colour scheme and fonts, light or dark, with
 * an accent band on the master for some) and a few starter slides, made with
 * `presentationFromSpec` so they sit on the deck's own layouts.
 *
 * No user-visible text lives here. Each template names the texts its starter
 * slides need by key (`textKeys`); the caller passes them translated
 * (`texts`), from the `weldslides` namespace at `templates.<id>.<key>`, with
 * the template's name at `templates.<id>.name` (`nameKey`). A body text holds
 * one bullet per line; a line starting with "- " is indented one level.
 */

import { newId } from '@weldsuite/docs-engine';
import { keyAt } from '../editing/order';
import { DEFAULT_COLORS } from '../model/defaults';
import type { Presentation } from '../model/presentation';
import type { ColorScheme, ElementNode, FontScheme } from '../model/types';
import { applyOp } from '../ops/apply';
import { isNoop } from '../ops/types';
import { presentationFromSpec, type DeckSpec, type SlideSpec, type SpecBullet, type SpecLayout } from '../spec/spec';
import type { PollKind } from '../model/types';
import { applyBrandKit, type BrandKitLike } from '../brand/brand';

/** The template gallery's categories: the API contract's `TEMPLATE_CATEGORIES`. */
export const TEMPLATE_CATEGORY_IDS = ['business', 'education', 'marketing', 'pitch', 'report', 'personal'] as const;
export type TemplateCategoryId = (typeof TEMPLATE_CATEGORY_IDS)[number];

export const TEMPLATE_IDS = [
  'pitchDeck',
  'quarterlyReview',
  'projectKickoff',
  'salesProposal',
  'training',
  'allHands',
  'productLaunch',
  'report',
  'workshop',
  'plainLight',
  'plainDark',
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** Where the master's accent band sits (in `accent1`), if it has one. */
export type TemplateBand = 'top' | 'left' | 'bottom' | null;

/** A starter slide: each text is a key into the template's texts. */
interface StarterSlide {
  layout: SpecLayout;
  title?: string;
  subtitle?: string;
  /** Bullets, one per line. */
  body?: string;
  /** The second column (two content). */
  right?: string;
  /** A poll: its question and, for choices, its options (one per line). */
  poll?: { question: string; kind: PollKind; options?: string };
}

interface TemplateDef {
  id: TemplateId;
  category: TemplateCategoryId;
  colors: ColorScheme;
  fonts: FontScheme;
  /** Light text on a dark background. */
  dark: boolean;
  band: TemplateBand;
  slides: StarterSlide[];
}

export interface TemplateInfo {
  id: TemplateId;
  category: TemplateCategoryId;
  /** Its name in the `weldslides` namespace. */
  nameKey: string;
  /** The starter texts `templatePresentation` takes, in slide order; each is `templates.<id>.<key>` in `weldslides`. */
  textKeys: readonly string[];
  dark: boolean;
  /** Background, text and accent colours, for a swatch in the gallery. */
  preview: { background: string; text: string; accent: string };
}

const content = (title: string, body: string): StarterSlide => ({ layout: 'content', title, body });
const two = (title: string, body: string, right: string): StarterSlide => ({ layout: 'twoContent', title, body, right });
const titleSlide: StarterSlide = { layout: 'title', title: 'title', subtitle: 'subtitle' };

const DARK_ACCENTS = { accent1: '60A5FA', accent2: 'FBBF24', accent3: '34D399', accent4: 'C084FC', accent5: '67E8F9', accent6: 'F87171' };

const DEFS: TemplateDef[] = [
  {
    id: 'pitchDeck',
    category: 'pitch',
    colors: { dk1: '111827', lt1: 'FFFFFF', dk2: '1F2A44', lt2: 'EEF2FF', accent1: '4F46E5', accent2: '06B6D4', accent3: 'F59E0B', accent4: '10B981', accent5: 'EC4899', accent6: 'EF4444', hlink: '4F46E5', folHlink: '7C3AED' },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: false,
    band: 'left',
    slides: [
      titleSlide,
      content('problemTitle', 'problemBody'),
      content('solutionTitle', 'solutionBody'),
      two('marketTitle', 'marketBody', 'marketRight'),
      content('askTitle', 'askBody'),
    ],
  },
  {
    id: 'quarterlyReview',
    category: 'report',
    colors: { dk1: '1B1F24', lt1: 'FFFFFF', dk2: '0B3954', lt2: 'E6EEF3', accent1: '087E8B', accent2: 'FF5A5F', accent3: 'C81D25', accent4: '3C91E6', accent5: '9BC53D', accent6: 'FDE74C', hlink: '087E8B', folHlink: '0B3954' },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: false,
    band: 'top',
    slides: [titleSlide, content('highlightsTitle', 'highlightsBody'), content('numbersTitle', 'numbersBody'), content('nextTitle', 'nextBody')],
  },
  {
    id: 'projectKickoff',
    category: 'business',
    colors: { dk1: '1A1A1A', lt1: 'FFFFFF', dk2: '23395B', lt2: 'F1F5F9', accent1: '2A9D8F', accent2: 'E9C46A', accent3: 'F4A261', accent4: 'E76F51', accent5: '264653', accent6: '8AB17D', hlink: '2A9D8F', folHlink: '264653' },
    fonts: { heading: 'Trebuchet MS', body: 'Verdana' },
    dark: false,
    band: 'bottom',
    slides: [
      titleSlide,
      content('goalsTitle', 'goalsBody'),
      two('scopeTitle', 'scopeIn', 'scopeOut'),
      content('timelineTitle', 'timelineBody'),
      content('teamTitle', 'teamBody'),
    ],
  },
  {
    id: 'salesProposal',
    category: 'business',
    colors: { dk1: '0F172A', lt1: 'FFFFFF', dk2: '0F3D3E', lt2: 'F0FDF4', accent1: '15803D', accent2: '0EA5E9', accent3: 'CA8A04', accent4: '7C3AED', accent5: 'DB2777', accent6: 'DC2626', hlink: '15803D', folHlink: '0F3D3E' },
    fonts: { heading: 'Helvetica', body: 'Helvetica' },
    dark: false,
    band: 'left',
    slides: [
      titleSlide,
      content('challengeTitle', 'challengeBody'),
      content('proposalTitle', 'proposalBody'),
      content('pricingTitle', 'pricingBody'),
      content('nextStepsTitle', 'nextStepsBody'),
    ],
  },
  {
    id: 'training',
    category: 'education',
    colors: { dk1: '202124', lt1: 'FFFFFF', dk2: '3C4043', lt2: 'FFF8E1', accent1: 'F57C00', accent2: '1976D2', accent3: '388E3C', accent4: '7B1FA2', accent5: '0097A7', accent6: 'D32F2F', hlink: '1976D2', folHlink: '7B1FA2' },
    fonts: { heading: 'Verdana', body: 'Verdana' },
    dark: false,
    band: 'top',
    slides: [
      titleSlide,
      content('objectivesTitle', 'objectivesBody'),
      { layout: 'section', title: 'sectionTitle', body: 'sectionBody' },
      content('exerciseTitle', 'exerciseBody'),
      content('recapTitle', 'recapBody'),
    ],
  },
  {
    id: 'allHands',
    category: 'business',
    colors: { dk1: '1F1F1F', lt1: 'FFFFFF', dk2: '5B2A86', lt2: 'F5F0FA', accent1: '7B2CBF', accent2: 'FF9F1C', accent3: '2EC4B6', accent4: 'E71D36', accent5: '3A86FF', accent6: '8AC926', hlink: '7B2CBF', folHlink: '5B2A86' },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: false,
    band: 'bottom',
    slides: [
      titleSlide,
      content('winsTitle', 'winsBody'),
      content('updatesTitle', 'updatesBody'),
      { layout: 'titleOnly', title: 'pollTitle', poll: { question: 'pollQuestion', kind: 'rating' } },
    ],
  },
  {
    id: 'productLaunch',
    category: 'marketing',
    colors: { dk1: '0B0D17', lt1: 'F8FAFC', dk2: '151A2E', lt2: 'CBD5E1', accent1: 'A855F7', accent2: '22D3EE', accent3: 'F472B6', accent4: 'FACC15', accent5: '4ADE80', accent6: 'FB7185', hlink: '22D3EE', folHlink: 'A855F7' },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: true,
    band: null,
    slides: [titleSlide, content('whyTitle', 'whyBody'), two('featuresTitle', 'featuresBody', 'featuresRight'), content('availabilityTitle', 'availabilityBody')],
  },
  {
    id: 'report',
    category: 'report',
    colors: { dk1: '222222', lt1: 'FFFFFF', dk2: '2C3E50', lt2: 'F4F1EA', accent1: '8E3B46', accent2: '2C3E50', accent3: 'B5838D', accent4: '6D6875', accent5: 'E5989B', accent6: '4A5759', hlink: '8E3B46', folHlink: '6D6875' },
    fonts: { heading: 'Georgia', body: 'Georgia' },
    dark: false,
    band: 'top',
    slides: [titleSlide, content('summaryTitle', 'summaryBody'), content('findingsTitle', 'findingsBody'), content('recommendationsTitle', 'recommendationsBody')],
  },
  {
    id: 'workshop',
    category: 'education',
    colors: { dk1: '1D1D1F', lt1: 'FFFFFF', dk2: '005F73', lt2: 'E9F5F2', accent1: 'EE9B00', accent2: '0A9396', accent3: 'CA6702', accent4: 'AE2012', accent5: '94D2BD', accent6: '9B2226', hlink: '0A9396', folHlink: '005F73' },
    fonts: { heading: 'Trebuchet MS', body: 'Trebuchet MS' },
    dark: false,
    band: 'left',
    slides: [
      titleSlide,
      content('agendaTitle', 'agendaBody'),
      content('activityTitle', 'activityBody'),
      { layout: 'titleOnly', title: 'pollTitle', poll: { question: 'pollQuestion', kind: 'single', options: 'pollOptions' } },
      content('takeawaysTitle', 'takeawaysBody'),
    ],
  },
  {
    id: 'plainLight',
    category: 'personal',
    colors: { ...DEFAULT_COLORS },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: false,
    band: null,
    slides: [titleSlide, content('contentTitle', 'contentBody')],
  },
  {
    id: 'plainDark',
    category: 'personal',
    colors: { dk1: '111111', lt1: 'F5F5F5', dk2: '1E1E1E', lt2: 'D4D4D4', ...DARK_ACCENTS, hlink: '60A5FA', folHlink: 'C084FC' },
    fonts: { heading: 'Inter', body: 'Inter' },
    dark: true,
    band: null,
    slides: [titleSlide, content('contentTitle', 'contentBody')],
  },
];

const BY_ID = new Map<string, TemplateDef>(DEFS.map((d) => [d.id, d]));

function keysOf(def: TemplateDef): string[] {
  const keys: string[] = [];
  const add = (k: string | undefined) => {
    if (k && !keys.includes(k)) keys.push(k);
  };
  for (const s of def.slides) {
    add(s.title);
    add(s.subtitle);
    add(s.body);
    add(s.right);
    add(s.poll?.question);
    add(s.poll?.options);
  }
  return keys;
}

/** The built-in templates, in gallery order. */
export const TEMPLATES: readonly TemplateInfo[] = DEFS.map((d) => ({
  id: d.id,
  category: d.category,
  nameKey: `templates.${d.id}.name`,
  textKeys: keysOf(d),
  dark: d.dark,
  preview: d.dark
    ? { background: d.colors.dk1, text: d.colors.lt1, accent: d.colors.accent1 }
    : { background: d.colors.lt1, text: d.colors.dk1, accent: d.colors.accent1 },
}));

export function isTemplateId(v: unknown): v is TemplateId {
  return typeof v === 'string' && BY_ID.has(v);
}

/** The starter text keys of a template (as `TEMPLATES[i].textKeys`). */
export function templateTextKeys(id: TemplateId): readonly string[] {
  return TEMPLATES.find((t) => t.id === id)?.textKeys ?? [];
}

/** A text's path in the `weldslides` namespace. */
export function templateTextPath(id: TemplateId, key: string): string {
  return `templates.${id}.${key}`;
}

/** Lines as bullets: "- " indents one level; blank lines are dropped. */
function linesToBullets(text: string | undefined): SpecBullet[] | undefined {
  if (!text) return undefined;
  const out: SpecBullet[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const indented = /^\s*-\s+/.test(raw);
    const line = raw.replace(/^\s*-\s+/, '').trim();
    if (line) out.push(indented ? { text: line, level: 1 } : { text: line });
  }
  return out.length ? out : undefined;
}

function starterSpec(def: TemplateDef, texts: Record<string, string>): DeckSpec {
  const text = (key: string | undefined) => {
    const value = key ? texts[key]?.trim() : undefined;
    return value || undefined;
  };
  const slides: SlideSpec[] = def.slides.map((s) => {
    const spec: SlideSpec = { layout: s.layout };
    const title = text(s.title);
    if (title) spec.title = title;
    const subtitle = text(s.subtitle);
    if (subtitle) spec.subtitle = subtitle;
    const bullets = linesToBullets(text(s.body));
    if (bullets) spec.bullets = bullets;
    const right = linesToBullets(text(s.right));
    if (right) spec.right = right;
    const question = text(s.poll?.question);
    if (s.poll && question) {
      const options = (text(s.poll.options) ?? '')
        .split(/\r?\n/)
        .map((o) => o.trim())
        .filter(Boolean);
      if (s.poll.kind === 'rating' || options.length >= 2) spec.poll = { question, kind: s.poll.kind, options };
    }
    return spec;
  });
  return { slides };
}

/** Light text on dark: the master's background and text aliases point at the dark slots. */
const DARK_MAP = { bg1: 'dk1', tx1: 'lt1', bg2: 'dk2', tx2: 'lt2' } as const;
/** Thickness of the accent band, points at 960 × 540. */
const BAND = 10;

function bandBox(band: Exclude<TemplateBand, null>, width: number, height: number) {
  const t = BAND * (width / 960);
  if (band === 'top') return { x: 0, y: 0, w: width, h: t };
  if (band === 'bottom') return { x: 0, y: height - t, w: width, h: t };
  return { x: 0, y: 0, w: t * 1.4, h: height };
}

export interface TemplateOptions {
  /** The starter texts by key (`textKeys`), translated. A missing text leaves its placeholder empty. */
  texts: Record<string, string>;
  /** The template's translated name, for its theme (default the template id). */
  name?: string;
  /** Slide size in points (default 960 × 540). */
  width?: number;
  height?: number;
  /** Re-colours the template with the workspace's brand kit. */
  brandKit?: BrandKitLike | null;
  makeId?: () => string;
}

/** A new presentation from a built-in template; throws on an unknown id. */
export function templatePresentation(id: TemplateId, opts: TemplateOptions): Presentation {
  const def = BY_ID.get(id);
  if (!def) throw new Error(`Unknown template ${id}`);
  const makeId = opts.makeId ?? newId;
  const p = presentationFromSpec(starterSpec(def, opts.texts), {
    makeId,
    ...(opts.width ? { width: opts.width } : {}),
    ...(opts.height ? { height: opts.height } : {}),
  });
  const name = (opts.name?.trim() || def.id).slice(0, 200);
  for (const theme of p.themes()) {
    applyOp(p, { type: 'set', id: theme.id, patch: { name, colors: { ...def.colors }, fonts: { ...def.fonts } } });
  }
  for (const master of p.masters()) {
    if (def.dark) applyOp(p, { type: 'set', id: master.id, patch: { colorMap: { ...DARK_MAP } } });
    if (def.band) {
      const band: ElementNode = {
        id: makeId(),
        kind: 'element',
        type: 'shape',
        owner: master.id,
        order: keyAt(p.elements(master.id), 0),
        geometry: 'rect',
        ...bandBox(def.band, p.props.width, p.props.height),
        fill: { type: 'solid', color: { scheme: 'accent1' } },
        line: { fill: { type: 'none' } },
        decorative: true,
        locked: true,
      };
      applyOp(p, { type: 'create', nodes: [band] });
    }
  }
  if (opts.brandKit) {
    const op = applyBrandKit(p, opts.brandKit);
    if (!isNoop(op)) applyOp(p, op);
  }
  p.version = 0;
  return p;
}
