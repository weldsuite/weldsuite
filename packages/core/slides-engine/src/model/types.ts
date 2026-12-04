/**
 * The presentation model: plain JSON nodes, so they travel over the
 * collaboration socket, sit in the op log and in checkpoints unchanged.
 *
 * A presentation is a flat set of nodes by id (themes, masters, layouts,
 * slides, elements, animation effects, comment pins) plus one text model
 * (a docs-engine document) that holds the text of every text-bearing
 * element and the speaker notes of every slide, one story each.
 *
 * Every property of a node is its own key, so two people changing different
 * properties of one node at the same time both keep their change: concurrent
 * `set` ops conflict only on the same key (ops/transform.ts). Values that are
 * edited as a whole (a fill, a line, a transition) are one key each.
 *
 * Units are points (1/72 inch). Angles are degrees, clockwise. Fractions
 * (alpha, luminance, crop) are 0–1. Times are milliseconds.
 */

import type { ParaProps, TextStyle } from '@weldsuite/docs-engine';

export const NODE_KINDS = ['theme', 'master', 'layout', 'slide', 'element', 'effect', 'comment'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

// ---------------------------------------------------------------------------
// Colours, fills, lines, effects

export const SCHEME_SLOTS = [
  'dk1',
  'lt1',
  'dk2',
  'lt2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink',
] as const;
export type SchemeSlot = (typeof SCHEME_SLOTS)[number];

/** Background and text aliases PowerPoint resolves through the master's colour map. */
export const COLOR_ALIASES = ['bg1', 'tx1', 'bg2', 'tx2'] as const;
export type ColorAlias = (typeof COLOR_ALIASES)[number];

/**
 * A colour: an RGB value (`RRGGBB`) or a theme slot, with optional changes
 * applied in order: luminance multiply and offset, tint (towards white),
 * shade (towards black), alpha. A theme colour follows the theme when it
 * changes.
 */
export interface Color {
  rgb?: string;
  scheme?: SchemeSlot | ColorAlias;
  lumMod?: number;
  lumOff?: number;
  tint?: number;
  shade?: number;
  alpha?: number;
}

export interface GradientStop {
  /** 0–1 along the gradient. */
  pos: number;
  color: Color;
}

export type PictureFillMode = 'stretch' | 'tile';

export type Fill =
  | { type: 'none' }
  | { type: 'solid'; color: Color }
  | {
      type: 'gradient';
      stops: GradientStop[];
      /** Linear: the angle of the gradient. Others: radial from the centre. */
      kind?: 'linear' | 'radial' | 'rect' | 'path';
      angle?: number;
    }
  | {
      type: 'picture';
      /** `drive:<fileId>` or an https address. */
      src: string;
      mode?: PictureFillMode;
      crop?: Crop;
      alpha?: number;
    }
  | { type: 'pattern'; preset: string; fg: Color; bg: Color };

export const DASHES = ['solid', 'dot', 'dash', 'lgDash', 'dashDot', 'lgDashDot', 'lgDashDotDot', 'sysDash', 'sysDot', 'sysDashDot', 'sysDashDotDot'] as const;
export type Dash = (typeof DASHES)[number];

export const ARROW_TYPES = ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'] as const;
export type ArrowType = (typeof ARROW_TYPES)[number];
export type ArrowSize = 'sm' | 'med' | 'lg';

export interface ArrowEnd {
  type: ArrowType;
  w?: ArrowSize;
  len?: ArrowSize;
}

export interface Line {
  /** `none`, `solid` or `gradient`; absent: no line. */
  fill?: Fill;
  width?: number;
  dash?: Dash;
  cap?: 'flat' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
  compound?: 'single' | 'double' | 'thickThin' | 'thinThick' | 'triple';
  head?: ArrowEnd;
  tail?: ArrowEnd;
}

export interface Shadow {
  kind: 'outer' | 'inner';
  color: Color;
  blur: number;
  dist: number;
  /** Direction the shadow falls, degrees. */
  dir: number;
}

export interface Glow {
  color: Color;
  radius: number;
}

/** Fractions cut from each side (crop) or added (negative: padding). */
export interface Crop {
  l: number;
  t: number;
  r: number;
  b: number;
}

// ---------------------------------------------------------------------------
// Themes

export type ColorScheme = Record<SchemeSlot, string>;

export interface FontScheme {
  /** Headings (PowerPoint's "major" font). */
  heading: string;
  /** Body text ("minor" font). */
  body: string;
}

export interface ThemeNode {
  id: string;
  kind: 'theme';
  name: string;
  colors: ColorScheme;
  fonts: FontScheme;
}

// ---------------------------------------------------------------------------
// Masters and layouts

export type BulletType = 'none' | 'char' | 'autoNum';

export const AUTO_NUM_FORMATS = [
  'arabicPeriod',
  'arabicParenR',
  'arabicParenBoth',
  'arabicPlain',
  'alphaLcPeriod',
  'alphaUcPeriod',
  'alphaLcParenR',
  'alphaUcParenR',
  'romanLcPeriod',
  'romanUcPeriod',
] as const;
export type AutoNumFormat = (typeof AUTO_NUM_FORMATS)[number];

export interface Bullet {
  type: BulletType;
  char?: string;
  font?: string;
  format?: AutoNumFormat;
  startAt?: number;
  color?: Color;
  /** Size relative to the text, 0.25–4. */
  size?: number;
}

/** One outline level's look: paragraph properties, character style, bullet. */
export interface LevelStyle {
  para?: ParaProps;
  text?: TextStyle;
  color?: Color;
  bullet?: Bullet;
}

/** Per placeholder family, the look of levels 1–9 (index 0 is level 1). */
export interface TextStyles {
  title?: LevelStyle[];
  body?: LevelStyle[];
  other?: LevelStyle[];
}

export interface MasterNode {
  id: string;
  kind: 'master';
  order: string;
  name: string;
  theme: string;
  background?: Fill;
  textStyles?: TextStyles;
  /** Colour map overrides: which slots `bg1`, `tx1`, `bg2`, `tx2` mean. */
  colorMap?: Partial<Record<ColorAlias, SchemeSlot>>;
}

export const LAYOUT_TYPES = [
  'title',
  'obj',
  'secHead',
  'twoObj',
  'twoTxTwoObj',
  'titleOnly',
  'blank',
  'objTx',
  'picTx',
  'vertTx',
  'vertTitleAndTx',
  'tx',
  'cust',
] as const;
export type LayoutType = (typeof LAYOUT_TYPES)[number];

export interface LayoutNode {
  id: string;
  kind: 'layout';
  master: string;
  order: string;
  name: string;
  type?: LayoutType;
  background?: Fill;
  /** Draw the master's non-placeholder elements (logo, lines) on slides using this layout. Default true. */
  showMaster?: boolean;
  colorMap?: Partial<Record<ColorAlias, SchemeSlot>>;
}

// ---------------------------------------------------------------------------
// Slides

export interface Transition {
  /** A preset from the transition catalogue (motion/transitions.ts), e.g. `fade`, `push`, `morph`. */
  type: string;
  /** The preset's option (direction, variant). */
  option?: string;
  duration?: number;
  /** A WeldDrive audio file played with the transition. */
  sound?: string;
}

export interface SlideNode {
  id: string;
  kind: 'slide';
  layout: string;
  order: string;
  background?: Fill;
  hidden?: boolean;
  /** Starts a section with this name. */
  section?: string;
  transition?: Transition;
  /** Advance on click (default true). */
  advanceOnClick?: boolean;
  /** Advance by itself after this long, from when the slide's last build ends. */
  advanceAfter?: number;
  /** Hide the layout's and master's background graphics. */
  hideMasterShapes?: boolean;
}

// ---------------------------------------------------------------------------
// Elements

export const ELEMENT_TYPES = ['shape', 'picture', 'table', 'chart', 'media', 'poll', 'group', 'connector'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export const PLACEHOLDER_TYPES = [
  'title',
  'ctrTitle',
  'subTitle',
  'body',
  'obj',
  'chart',
  'tbl',
  'pic',
  'media',
  'dt',
  'ftr',
  'sldNum',
  'hdr',
] as const;
export type PlaceholderType = (typeof PLACEHOLDER_TYPES)[number];

export interface Placeholder {
  type: PlaceholderType;
  /** Distinguishes several placeholders of one type on a layout. */
  idx?: number;
}

export type VerticalAnchor = 'top' | 'middle' | 'bottom';
export type Autofit = 'none' | 'shrink' | 'resize';
export type TextDirection = 'horz' | 'vert' | 'vert270';

/** Where a connector end is: free, or glued to a connection site of an element. */
export interface ConnectorEnd {
  x: number;
  y: number;
  el?: string;
  site?: number;
}

export interface MediaRef {
  kind: 'video' | 'audio';
  /** `drive:<fileId>`, or a YouTube or Vimeo address for online video. */
  src: string;
  /** A still shown before playing: `drive:<fileId>`. */
  poster?: string;
  /** Trim, ms from the start of the file. */
  start?: number;
  end?: number;
  autoplay?: boolean;
  loop?: boolean;
  /** 0–1. */
  volume?: number;
  /** Hide while not playing (audio icons during a show). */
  hideWhenStopped?: boolean;
}

export const POLL_KINDS = ['single', 'multiple', 'rating', 'ranking'] as const;
export type PollKind = (typeof POLL_KINDS)[number];

export interface PollOption {
  id: string;
  label: string;
}

export interface Poll {
  question: string;
  kind: PollKind;
  /** Single, multiple and ranking. */
  options: PollOption[];
  /** Rating. */
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  chart?: 'bar' | 'column' | 'pie' | 'donut';
  /** When the audience sees results. */
  results?: 'live' | 'afterClose' | 'hidden';
  /** Whether voters may give a name. */
  names?: 'optional' | 'off';
  /** Multiple choice: at most this many choices. */
  maxChoices?: number;
}

export interface ElementNode {
  id: string;
  kind: 'element';
  type: ElementType;
  /** The slide, layout or master the element is on. Never changes. */
  owner: string;
  /** A group the element is in; absent at the top level. */
  parent?: string | null;
  /** Fractional index among its siblings: higher draws on top. */
  order: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  /** Shown in the selection and animation panes; matched by Morph. */
  name?: string;
  alt?: string;
  /** Decorative: skipped by screen readers. */
  decorative?: boolean;
  locked?: boolean;
  hidden?: boolean;
  placeholder?: Placeholder;
  /** A hyperlink or slide jump: an https address, `slide:<id>`, `next`, `prev`, `first`, `last`. */
  link?: string;

  // Shape geometry (shape, connector)
  /** A DrawingML preset name (model/geometry-names.ts). */
  geometry?: string;
  /** Adjust values by guide name, as DrawingML. */
  adjust?: Record<string, number>;

  // Look
  fill?: Fill;
  line?: Line;
  shadow?: Shadow;
  glow?: Glow;
  softEdge?: number;
  /** 0–1, the whole element. */
  opacity?: number;

  // Text body (shapes and text boxes; text is the element's story `t:<id>`)
  textBox?: boolean;
  /** Left, top, right, bottom insets. */
  insets?: [number, number, number, number];
  anchor?: VerticalAnchor;
  /** Centre the text block horizontally. */
  anchorCenter?: boolean;
  autofit?: Autofit;
  /** Autofit shrink: font scale and line spacing reduction the layout found (0–1). */
  fontScale?: number;
  lineReduction?: number;
  wrap?: boolean;
  columns?: number;
  columnGap?: number;
  direction?: TextDirection;
  /**
   * Per-level text style overrides (PowerPoint's list style): on a
   * placeholder of a layout or master they apply to every slide placeholder
   * that inherits from it.
   */
  levels?: LevelStyle[];

  // Picture
  src?: string;
  crop?: Crop;
  /** Cut the picture to the shape's geometry. */
  mask?: boolean;

  // Media
  media?: MediaRef;

  // Connector
  start?: ConnectorEnd;
  end?: ConnectorEnd;

  // Poll
  poll?: Poll;

  // Chart: a sheets-engine workbook with one chart, as a snapshot (validated in charts/).
  chart?: unknown;
}

// ---------------------------------------------------------------------------
// Animations

export const EFFECT_CLASSES = ['entrance', 'exit', 'emphasis', 'path', 'media'] as const;
export type EffectClass = (typeof EFFECT_CLASSES)[number];

export const EFFECT_TRIGGERS = ['click', 'withPrevious', 'afterPrevious', 'shape'] as const;
export type EffectTrigger = (typeof EFFECT_TRIGGERS)[number];

export const TEXT_BUILDS = ['all', 'byParagraph', 'byWord', 'byLetter'] as const;
export type TextBuild = (typeof TEXT_BUILDS)[number];

/**
 * One animation effect on one element. A slide's effects run in `order`;
 * the player turns them into build steps (motion/timeline.ts).
 */
export interface EffectNode {
  id: string;
  kind: 'effect';
  slide: string;
  order: string;
  target: string;
  class: EffectClass;
  /** A preset from the animation catalogue of its class, e.g. `fade`, `flyIn`, `pulse`. */
  preset: string;
  /** The preset's option (direction, amount). */
  option?: string;
  trigger: EffectTrigger;
  /** For trigger `shape`: the element whose click starts it. */
  triggerShape?: string;
  delay?: number;
  duration?: number;
  /** Repeat count; 0 means until the next click. */
  repeat?: number;
  rewind?: boolean;
  /** Smooth start and end, 0–1 of the duration. */
  accel?: number;
  decel?: number;
  bounceEnd?: number;
  autoReverse?: boolean;
  /** Text: what builds separately, and up to which outline level for `byParagraph`. */
  build?: TextBuild;
  buildLevel?: number;
  /** Delay between words or letters, 0–1 of the duration. */
  buildDelay?: number;
  /** Motion paths: an SVG path in slide-relative units (0–1 of the slide). */
  path?: string;
  /** Emphasis presets: their amount (scale, angle, colour, transparency). */
  amount?: number;
  color?: Color;
  /** Dim or hide after the effect. */
  after?: { hide?: boolean; hideOnClick?: boolean; dim?: Color };
}

// ---------------------------------------------------------------------------
// Comment pins

/** Where a comment thread sits; its text lives in the deck's record chat. */
export interface CommentNode {
  id: string;
  kind: 'comment';
  slide: string;
  /** The element it is about, if any. */
  target?: string;
  x: number;
  y: number;
  thread: string;
  resolved?: boolean;
  createdBy?: string;
}

export type SlidesNode = ThemeNode | MasterNode | LayoutNode | SlideNode | ElementNode | EffectNode | CommentNode;
export type NodeOf<K extends NodeKind> = Extract<SlidesNode, { kind: K }>;

// ---------------------------------------------------------------------------
// The presentation

export interface PresentationProps {
  /** Slide size in points. */
  width: number;
  height: number;
  /** Notes pages and handouts. */
  notesWidth?: number;
  notesHeight?: number;
  /** First slide number shown by slide-number placeholders. */
  firstSlideNumber?: number;
  /** Loop the show until Esc. */
  loop?: boolean;
  /** Kiosk: advance only by timings. */
  kiosk?: boolean;
}

export const SNAPSHOT_VERSION = 1;

/** Text stories: `t:<elementId>` for an element's text, `n:<slideId>` for a slide's notes. */
export const TEXT_STORY_PREFIX = 't:';
export const NOTES_STORY_PREFIX = 'n:';
