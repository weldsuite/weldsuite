/**
 * What the main process tells a window's title bar, shared with its preload
 * and page.
 */
export interface TitlebarTab {
  id: number;
  title: string;
  /** The app's or the site's icon as a PNG data URL; null until it's known. */
  icon: string | null;
  /** The tab's app has something unread. */
  badge: boolean;
  pinned: boolean;
  /** A website, not a page of WeldSuite. */
  web: boolean;
  /** On screen next to the active tab. */
  beside: boolean;
  group: string | null;
}

export interface TitlebarGroup {
  id: string;
  name: string;
  color: string;
}

export interface TitlebarTheme {
  /** The strip's colour: the platform's rail. */
  chrome: string;
  /** The page's background: the active tab, which runs into the page. */
  background: string;
  dark: boolean;
  /** The line along the bottom: the page's `--border`. */
  border: string | null;
}

export interface TitlebarStrings {
  tabs: string;
  newTab: string;
  closeTab: string;
  allTabs: string;
  back: string;
  forward: string;
  reload: string;
  home: string;
  unread: string;
  browser: string;
  address: string;
  notSecure: string;
  openInBrowser: string;
  divider: string;
  tryAgain: string;
  save: string;
  customer: string;
  agent: string;
  passwords: string;
}

/** What the panel at the right of a window shows (the platform's `/browser-panel`). */
export const PANEL_SECTIONS = ['save', 'customer', 'agent', 'passwords', 'groups'] as const;
export type PanelSection = (typeof PANEL_SECTIONS)[number];

/** The address row over a website. */
export interface TitlebarBrowser {
  tabId: number;
  url: string;
  /** The address in three parts: whose site it is stands out. */
  before: string;
  site: string;
  after: string;
  secure: boolean;
  warning: { title: string; detail: string } | null;
  /** Something the shell did, such as opening a sign-in in the person's own browser. */
  note: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The page didn't load: drawn by the title bar's page, where the website would be. */
  failure: { title: string; detail: string } | null;
  /** The button that puts it next to a page of WeldSuite; null when there is no such page. */
  beside: { on: boolean; label: string } | null;
  /** The panel's buttons; false when the server has no panel (an older one, or signed out). */
  panel: boolean;
  section: PanelSection | null;
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TitlebarState {
  tabs: TitlebarTab[];
  groups: TitlebarGroup[];
  activeId: number | null;
  theme: TitlebarTheme;
  /** Width of the page's rail in window pixels; 0 when the page has none. */
  railWidth: number;
  /**
   * Back, forward and reload in the title bar, for a page without its own:
   * sign-in, the can't-reach page, and a server older than the tabs bridge.
   */
  nav: { canGoBack: boolean; canGoForward: boolean } | null;
  browser: TitlebarBrowser | null;
  /** Where the website's row and page are, and the line to drag between two pages. */
  areas: { toolbar: Area | null; web: Area | null; divider: Area | null };
  focused: boolean;
  fullScreen: boolean;
  strings: TitlebarStrings;
}
