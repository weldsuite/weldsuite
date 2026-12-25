/**
 * What the main process tells a window's title bar. Types only: the title
 * bar's preload and page import it, and nothing of it ends up in a bundle.
 */
export interface TitlebarTab {
  id: number;
  title: string;
  /** The app's icon as a PNG data URL; null until the page has named its app. */
  icon: string | null;
  /** The tab's app has something unread. */
  badge: boolean;
  pinned: boolean;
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
}

export interface TitlebarState {
  tabs: TitlebarTab[];
  activeId: number | null;
  theme: TitlebarTheme;
  /** Width of the page's rail in window pixels; 0 when the page has none. */
  railWidth: number;
  /**
   * Back, forward and reload in the title bar, for a page without its own:
   * sign-in, the can't-reach page, and a server older than the tabs bridge.
   */
  nav: { canGoBack: boolean; canGoForward: boolean } | null;
  focused: boolean;
  fullScreen: boolean;
  strings: TitlebarStrings;
}
