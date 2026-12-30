/**
 * The keyboard shortcuts of tabs and windows. Two layers, like a browser:
 *
 * - `reservedCommand`: the shell takes these before the page sees them, the
 *   keys no web page gets in a browser either. Windows and Linux; on macOS the
 *   menu bar (menus.ts) has them, and only ⌘1 to ⌘9 are here.
 * - `pageCommand`: the page goes first and the shell acts on what it left
 *   (preload), so WeldSheets keeps its own Ctrl+R.
 */
export type ShellCommand =
  | 'new-tab'
  | 'new-window'
  | 'close-tab'
  | 'close-window'
  | 'reopen-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'last-tab'
  | `tab-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`
  | 'reload'
  | 'hard-reload'
  | 'full-screen'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'back'
  | 'forward'
  | 'address';

export interface KeyPress {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

function tabByNumber(key: string): ShellCommand | null {
  if (key === '9') return 'last-tab';
  return /^[1-8]$/.test(key) ? (`tab-${key}` as ShellCommand) : null;
}

/** Windows and Linux; keys as `combo` writes them. */
const RESERVED: Readonly<Record<string, ShellCommand>> = {
  f11: 'full-screen',
  'ctrl+tab': 'next-tab',
  'ctrl+shift+tab': 'previous-tab',
  'ctrl+pagedown': 'next-tab',
  'ctrl+pageup': 'previous-tab',
  'ctrl+t': 'new-tab',
  'ctrl+shift+t': 'reopen-tab',
  'ctrl+n': 'new-window',
  'ctrl+w': 'close-tab',
  'ctrl+shift+w': 'close-window',
  'ctrl+f4': 'close-tab',
};

const PAGE: Readonly<Record<string, ShellCommand>> = {
  'alt+arrowleft': 'back',
  'alt+arrowright': 'forward',
  f5: 'reload',
  'ctrl+f5': 'hard-reload',
  'shift+f5': 'hard-reload',
  'ctrl+shift+f5': 'hard-reload',
  'ctrl+r': 'reload',
  'ctrl+shift+r': 'hard-reload',
  // Which of these a key gives, with Shift or without, depends on the keyboard.
  'ctrl+=': 'zoom-in',
  'ctrl+shift+=': 'zoom-in',
  'ctrl++': 'zoom-in',
  'ctrl+shift++': 'zoom-in',
  'ctrl+-': 'zoom-out',
  'ctrl+shift+-': 'zoom-out',
  'ctrl+_': 'zoom-out',
  'ctrl+shift+_': 'zoom-out',
  'ctrl+0': 'zoom-reset',
};

/** `ctrl+shift+t`: the modifiers in this order, then the key in lower case. */
function combo({ key, ctrl, alt, shift, meta }: KeyPress): string {
  const modifiers = [meta && 'meta', ctrl && 'ctrl', alt && 'alt', shift && 'shift'].filter(Boolean);
  return [...modifiers, key.toLowerCase()].join('+');
}

export function reservedCommand(press: KeyPress, mac: boolean): ShellCommand | null {
  const pressed = combo(press);
  if (pressed === `${mac ? 'meta' : 'ctrl'}+${press.key}`) {
    const tab = tabByNumber(press.key);
    if (tab) return tab;
  }
  return mac ? null : (RESERVED[pressed] ?? null);
}

/** The menu bar has these on macOS; ⌘[ and ⌘] too. */
export function pageCommand(press: KeyPress, mac: boolean): ShellCommand | null {
  return mac ? null : (PAGE[combo(press)] ?? null);
}
