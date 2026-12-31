import type { TitlebarTheme } from './shell-state';

/** The icons a menu can show (renderer/menu/icons.ts draws them). */
export type MenuIcon =
  | 'new-tab'
  | 'duplicate'
  | 'pin'
  | 'unpin'
  | 'window'
  | 'reload'
  | 'link'
  | 'browser'
  | 'add-to-group'
  | 'leave-group'
  | 'close-group'
  | 'groups'
  | 'close'
  | 'close-others'
  | 'reopen'
  | 'weldsuite'
  | 'website';

export interface MenuEntry {
  /** What the page sends back when it's chosen. */
  id: number;
  label: string;
  icon?: MenuIcon;
  /** A picture instead: a tab's own icon, a data URL. */
  image?: string;
  /** A dot instead: the colour of a tab group. */
  color?: string;
  /** The keys that do the same, as this system writes them. */
  keys?: string;
  /** One of a list of which one is on. */
  checked?: boolean;
  enabled: boolean;
  items?: MenuEntries;
}

/** Null is a line between two parts. */
export type MenuEntries = Array<MenuEntry | null>;

/** What main sends the page that draws a menu (renderer/menu). */
export interface MenuRequest {
  /** Its name for a screen reader. */
  name: string;
  entries: MenuEntries;
  /** In the window: the pointer, or under the button it belongs to. */
  at: { x: number; y: number };
  /** Opened from the keyboard: the first item is ready to be chosen. */
  keyboard: boolean;
  theme: TitlebarTheme;
}
