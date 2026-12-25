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
  | 'forward';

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

export function reservedCommand(press: KeyPress, mac: boolean): ShellCommand | null {
  if (press.alt) return null;
  const key = press.key.toLowerCase();
  if (mac) return press.meta && !press.ctrl && !press.shift ? tabByNumber(key) : null;
  if (press.meta) return null;
  if (key === 'f11' && !press.ctrl && !press.shift) return 'full-screen';
  if (!press.ctrl) return null;
  switch (key) {
    case 'tab':
      return press.shift ? 'previous-tab' : 'next-tab';
    case 'pagedown':
      return press.shift ? null : 'next-tab';
    case 'pageup':
      return press.shift ? null : 'previous-tab';
    case 't':
      return press.shift ? 'reopen-tab' : 'new-tab';
    case 'n':
      return press.shift ? null : 'new-window';
    case 'w':
      return press.shift ? 'close-window' : 'close-tab';
    case 'f4':
      return press.shift ? null : 'close-tab';
    default:
      return press.shift ? null : tabByNumber(key);
  }
}

export function pageCommand(press: KeyPress, mac: boolean): ShellCommand | null {
  // The menu bar has these on macOS; ⌘[ and ⌘] too.
  if (mac || press.meta) return null;
  const key = press.key.toLowerCase();
  if (press.alt) {
    if (press.ctrl || press.shift) return null;
    if (key === 'arrowleft') return 'back';
    return key === 'arrowright' ? 'forward' : null;
  }
  if (key === 'f5') return press.ctrl || press.shift ? 'hard-reload' : 'reload';
  if (!press.ctrl) return null;
  if (key === 'r') return press.shift ? 'hard-reload' : 'reload';
  if (key === '=' || key === '+') return 'zoom-in';
  if (key === '-' || key === '_') return 'zoom-out';
  return key === '0' && !press.shift ? 'zoom-reset' : null;
}
