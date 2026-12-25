import { desktopChrome } from '@/lib/desktop-chrome';

/** Height of a row in px: a little lower in the desktop app. Spreadsheet grids have their own. */
export function gridRowHeight(): number {
  return desktopChrome() ? 36 : 40;
}
