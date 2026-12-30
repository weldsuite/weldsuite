import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isAppPage } from './links';
import { isObject, shortText } from './read';
import { readGroupId, readGroups, type TabGroup } from './tab-groups';
import { parseWebUrl } from './web-pages';

/**
 * The open windows and tabs, kept in `tabs.json` in the user data folder so
 * the app opens the way it was left. Everything read back is checked: an app
 * tab only ever opens a page of the server it was saved for, and a web tab a
 * website.
 */

/** The page or email a tab was opened from. */
export interface TabSource {
  url: string;
  title: string;
  app: string | null;
  /** The email the link was in, when WeldMail said so. */
  messageId: string | null;
}

export interface SavedTab {
  /** `app`: a page of the server, with the bridge. `web`: any other website, without. */
  kind: 'app' | 'web';
  url: string;
  title: string;
  icon: string | null;
  app: string | null;
  pinned: boolean;
  source: TabSource | null;
  /** Id of its tab group (tab-groups.ts). */
  group: string | null;
}

/** An app page and a website next to each other, by their place in the window's tabs. */
export interface SavedSplit {
  app: number;
  web: number;
  /** The app page's share of the width. */
  ratio: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedWindow {
  bounds: Bounds | null;
  maximized: boolean;
  active: number;
  tabs: SavedTab[];
  split: SavedSplit | null;
}

export interface TabSession {
  server: string;
  /** The first-run pins (Mail and Chat) were offered once; unpinning them sticks. */
  defaultsPinned: boolean;
  windows: SavedWindow[];
  groups: TabGroup<SavedTab>[];
}

const MAX_WINDOWS = 20;
const MAX_TABS = 100;
/** A 64 px PNG is a few kilobytes; anything far larger isn't an app icon. */
const MAX_ICON_LENGTH = 64 * 1024;

export function sessionFilePath(userData: string): string {
  return path.join(userData, 'tabs.json');
}

/** An app icon a page or the session file names: a PNG data URL of a sane size, else null. */
export function readIcon(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_ICON_LENGTH && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value)
    ? value
    : null;
}

/** An app's code, as the platform names it (`weldcrm`). */
export function readAppCode(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : null;
}

/** Sign-in pages aren't worth coming back to: the app sends you there itself. */
function restorableUrl(url: string, server: string): string {
  return new URL(url).pathname.startsWith('/auth/') ? `${server}/` : url;
}

export function readMessageId(value: unknown): string | null {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value) ? value : null;
}

function readSource(value: unknown, server: string): TabSource | null {
  if (!isObject(value) || typeof value.url !== 'string' || !isAppPage(value.url, server)) return null;
  return {
    url: value.url,
    title: shortText(value.title, 200) ?? 'WeldSuite',
    app: readAppCode(value.app),
    messageId: readMessageId(value.messageId),
  };
}

export function readSavedTab(value: unknown, server: string): SavedTab | null {
  if (!isObject(value) || typeof value.url !== 'string') return null;
  const isApp = isAppPage(value.url, server);
  const web = !isApp && value.kind === 'web' ? parseWebUrl(value.url) : null;
  if (!isApp && !web) return null;
  return {
    kind: web ? 'web' : 'app',
    url: web ? web.href : restorableUrl(value.url, server),
    title: shortText(value.title, 200) ?? web?.host ?? 'WeldSuite',
    icon: readIcon(value.icon),
    app: web ? null : readAppCode(value.app),
    pinned: value.pinned === true,
    source: readSource(value.source, server),
    group: readGroupId(value.group),
  };
}

function readBounds(value: unknown): Bounds | null {
  if (!isObject(value)) return null;
  const numbers = [value.x, value.y, value.width, value.height];
  if (!numbers.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null;
  const [x, y, width, height] = numbers.map(Math.round) as [number, number, number, number];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Neither half gets narrower than a quarter of the window. */
export function readRatio(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(0.75, Math.max(0.25, value)) : 0.5;
}

function readWindow(value: unknown, server: string): SavedWindow | null {
  if (!isObject(value) || !Array.isArray(value.tabs)) return null;
  const tabs = value.tabs.slice(0, MAX_TABS).map((tab) => readSavedTab(tab, server)).filter((tab) => tab !== null);
  if (tabs.length === 0) return null;
  const kindAt = (index: unknown) => (typeof index === 'number' ? tabs[index]?.kind : undefined);
  const split = isObject(value.split) && kindAt(value.split.app) === 'app' && kindAt(value.split.web) === 'web' ? value.split : null;
  const active = typeof value.active === 'number' && Number.isInteger(value.active) ? value.active : 0;
  return {
    bounds: readBounds(value.bounds),
    maximized: value.maximized === true,
    active: Math.min(Math.max(active, 0), tabs.length - 1),
    tabs,
    split: split && { app: Number(split.app), web: Number(split.web), ratio: readRatio(split.ratio) },
  };
}

/** A saved session, or an empty one for a file that's missing, broken or another server's. */
export function parseSession(raw: string | null, server: string): TabSession {
  const empty: TabSession = { server, defaultsPinned: false, windows: [], groups: [] };
  if (!raw) return empty;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!isObject(value) || value.server !== server || !Array.isArray(value.windows)) return empty;
  return {
    server,
    defaultsPinned: value.defaultsPinned === true,
    windows: value.windows.slice(0, MAX_WINDOWS).map((win) => readWindow(win, server)).filter((win) => win !== null),
    groups: readGroups(value.groups, (tab) => readSavedTab(tab, server), MAX_TABS),
  };
}

export function readSession(file: string, server: string): TabSession {
  try {
    return parseSession(readFileSync(file, 'utf-8'), server);
  } catch {
    return parseSession(null, server);
  }
}

/** Written next to the file and moved over it, so a crash never leaves half a session. */
export function writeSession(file: string, session: TabSession): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(session), 'utf-8');
  renameSync(temporary, file);
}

/**
 * Saved bounds, if enough of the title bar is still on a screen to grab the
 * window by (a monitor may be gone since); otherwise null, for the default
 * place.
 */
export function visibleBounds(bounds: Bounds | null, screens: readonly Bounds[]): Bounds | null {
  if (!bounds) return null;
  const reachable = screens.some((area) => {
    const overlap = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    return overlap >= 120 && bounds.y >= area.y - 10 && bounds.y <= area.y + area.height - 60;
  });
  return reachable ? bounds : null;
}
