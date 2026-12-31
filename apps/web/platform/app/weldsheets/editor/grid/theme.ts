/** Colours the canvas grid draws with, read from the app's CSS tokens so dark mode follows. */
export interface GridTheme {
  cellBackground: string;
  text: string;
  gridline: string;
  headerBackground: string;
  headerText: string;
  headerBorder: string;
  headerSelected: string;
  headerSelectedText: string;
  selectionBorder: string;
  selectionFill: string;
  freezeLine: string;
  /** Find: every match, and the current one. */
  findHit: string;
  findCurrent: string;
  /** The corner mark on error values and values a validation rule refuses. */
  errorMark: string;
  /** Connected tables: the header row, every other record and the line under the header. */
  tableHeader: string;
  tableBand: string;
  tableLine: string;
  dark: boolean;
}

/** The selection's blue; the cell editor's frame has the same one (`EDITOR_FRAME_CLASS`). */
const SELECTION = { light: '#1a73e8', dark: '#709ff5' };
export const EDITOR_FRAME_CLASS = 'border-[#1a73e8] dark:border-[#709ff5]';

/** Colours formula references are outlined in while editing, in order of appearance. */
export const REFERENCE_COLORS = ['#1a73e8', '#e8710a', '#9334e6', '#188038', '#d93025', '#007b83', '#b06000'];

/**
 * Text without a colour of its own on a fill the theme's text doesn't read on:
 * dark on a light fill in dark mode, light on a dark fill in light mode.
 */
const DARK_TEXT = '#202124';
const LIGHT_TEXT = '#ffffff';

/** The colour such text is drawn in on the canvas. */
export function defaultTextColor(fill: string | undefined, theme: Pick<GridTheme, 'dark' | 'text'>): string {
  if (theme.dark) return wantsDarkText(fill) ? DARK_TEXT : theme.text;
  return wantsLightText(fill) ? LIGHT_TEXT : theme.text;
}

/** The same as a class, for text in the page (the cell editor, a rule's sample). */
export function defaultTextClass(fill: string | undefined): string {
  if (wantsDarkText(fill)) return 'dark:text-[#202124]';
  return wantsLightText(fill) ? 'text-white' : '';
}

/** Whether dark text reads better on a `#rrggbb` fill than light text does (by WCAG contrast). */
export function wantsDarkText(fill: string | undefined): boolean {
  const hex = fillHex(fill);
  if (!hex) return false;
  const onFill = luminance(hex) + 0.05;
  return onFill / (luminance(DARK_TEXT.slice(1)) + 0.05) > 1.05 / onFill;
}

/** Whether light text does. */
function wantsLightText(fill: string | undefined): boolean {
  return !!fillHex(fill) && !wantsDarkText(fill);
}

function fillHex(fill: string | undefined): string | undefined {
  return fill ? /^#([0-9a-f]{6})$/i.exec(fill)?.[1] : undefined;
}

export function isBlack(color: string): boolean {
  const c = color.trim().toLowerCase().replace(/\s+/g, '');
  return c === 'black' || c === '#000' || c === '#000000' || c === 'rgb(0,0,0)';
}

/** How light text has to be to read on the grid's dark background (3:1 there, WCAG's minimum for large text). */
const MIN_TEXT_LUMINANCE = 0.14;

/**
 * The colour a cell's own text colour is drawn in. In dark mode, on the
 * grid's background, black is the automatic colour (undefined: the caller's
 * default) and any other dark one is lightened until it reads. On a fill of
 * its own the pair is what was picked, in both themes.
 */
export function ownTextColor(color: string | undefined, fill: string | undefined, dark: boolean): string | undefined {
  if (!color || !dark || fill) return color;
  if (isBlack(color)) return undefined;
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return color;
  let out = hex;
  for (let white = 0.1; luminance(out) < MIN_TEXT_LUMINANCE && white < 1; white += 0.1) out = mixWithWhite(hex, white);
  return out === hex ? color : `#${out}`;
}

function mixWithWhite(hex: string, amount: number): string {
  return [0, 2, 4]
    .map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16);
      return Math.round(c + (255 - c) * amount)
        .toString(16)
        .padStart(2, '0');
    })
    .join('');
}

/** Relative luminance of an `rrggbb` colour, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The grid on paper: a picture of a sheet is light in dark mode too, as a document's page is. */
export const LIGHT_GRID_THEME: GridTheme = {
  cellBackground: '#ffffff',
  text: '#111111',
  gridline: '#e2e3e3',
  headerBackground: '#f8f9fa',
  headerText: '#5f6368',
  headerBorder: '#dadce0',
  headerSelected: '#d3e3fd',
  headerSelectedText: '#0b57d0',
  selectionBorder: SELECTION.light,
  selectionFill: 'rgba(26, 115, 232, 0.10)',
  freezeLine: '#c4c7c5',
  findHit: 'rgba(255, 214, 0, 0.38)',
  findCurrent: 'rgba(255, 152, 0, 0.55)',
  errorMark: '#d93025',
  tableHeader: 'rgba(26, 115, 232, 0.14)',
  tableBand: 'rgba(0, 0, 0, 0.028)',
  tableLine: SELECTION.light,
  dark: false,
};

const DARK_GRID_THEME: GridTheme = {
  ...LIGHT_GRID_THEME,
  gridline: '#34373d',
  headerSelected: '#2b3a55',
  headerSelectedText: '#ffffff',
  selectionBorder: SELECTION.dark,
  selectionFill: 'rgba(112, 159, 245, 0.16)',
  freezeLine: '#4a4f57',
  findHit: 'rgba(250, 204, 21, 0.30)',
  findCurrent: 'rgba(251, 146, 60, 0.55)',
  errorMark: '#f28b82',
  tableHeader: 'rgba(112, 159, 245, 0.22)',
  tableBand: 'rgba(255, 255, 255, 0.035)',
  tableLine: SELECTION.dark,
  dark: true,
};

/** The app's own colours for the page, text and headings; the rest by light or dark. */
export function readGridTheme(el: Element): GridTheme {
  const css = getComputedStyle(el);
  const base = el.closest('.dark') ? DARK_GRID_THEME : LIGHT_GRID_THEME;
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ...base,
    cellBackground: token('--background', base.cellBackground),
    text: token('--foreground', base.text),
    headerBackground: token('--muted', base.headerBackground),
    headerText: token('--muted-foreground', base.headerText),
    headerBorder: token('--border', base.headerBorder),
  };
}
