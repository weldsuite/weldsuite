import type { Area } from '../shared/shell-state';

/**
 * Where everything in a window goes: the app page, the website with its
 * address row, and the panel. No Electron in here, so it's tested on its own
 * (areas.test.ts).
 */

/** Height of the title bar with the tabs. Also in renderer/titlebar/titlebar.css. */
export const TITLEBAR_HEIGHT = 40;
/** Height of the address row over a website. */
export const TOOLBAR_HEIGHT = 40;
/** Height of the shell's note under it. Also in titlebar.css. */
const NOTE_HEIGHT = 32;
const PANEL_WIDTH = 380;
const DIVIDER_WIDTH = 6;
/** Two pages narrower than this together aren't worth showing: only the active one is. */
const MIN_SPLIT_WIDTH = 760;

export interface Areas {
  app: Area | null;
  web: Area | null;
  toolbar: Area | null;
  divider: Area | null;
  panel: Area | null;
}

export function windowAreas(opts: {
  width: number;
  height: number;
  active: 'app' | 'web';
  /** The app page's share when a website is next to it; null for one page. */
  ratio: number | null;
  panel: boolean;
  /** The website's row has a note under it. */
  note?: boolean;
}): Areas {
  const { width, active, ratio, panel } = opts;
  const top = TITLEBAR_HEIGHT;
  const height = Math.max(0, opts.height - top);
  const pages = Math.max(0, width - (panel ? PANEL_WIDTH : 0));
  const box = (x: number, wide: number): Area => ({ x, y: top, width: wide, height });
  const row = Math.min(height, TOOLBAR_HEIGHT + (opts.note ? NOTE_HEIGHT : 0));
  const web = (x: number, wide: number) => ({
    toolbar: { x, y: top, width: wide, height: row },
    web: { x, y: top + row, width: wide, height: height - row },
  });
  const panelArea = panel ? box(pages, width - pages) : null;
  if (ratio === null || pages < MIN_SPLIT_WIDTH) {
    return active === 'web'
      ? { app: null, divider: null, panel: panelArea, ...web(0, pages) }
      : { app: box(0, pages), web: null, toolbar: null, divider: null, panel: panelArea };
  }
  const appWidth = Math.round((pages - DIVIDER_WIDTH) * ratio);
  const webX = appWidth + DIVIDER_WIDTH;
  return { app: box(0, appWidth), divider: box(appWidth, DIVIDER_WIDTH), panel: panelArea, ...web(webX, pages - webX) };
}
