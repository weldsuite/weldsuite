import { useSyncExternalStore } from 'react';
import { getDesktop } from '@/lib/desktop';

/**
 * The look of the desktop app's window. Shells with tabs (0.6.0 and later)
 * draw a title bar the page has to fit under, so the page takes the system's
 * font, lower rows and a lower header there, and shows back and forward
 * itself. Older shells and browsers keep the web look.
 *
 * `<html data-desktop="windows|mac">` carries it for CSS (globals.css, and
 * Tailwind's `desktop:`, `desktop-windows:` and `desktop-mac:`). Linux gets
 * the Windows look: both have the tabs joined to the page.
 */
export type DesktopChrome = 'windows' | 'mac';

export function desktopChrome(): DesktopChrome | null {
  const desktop = getDesktop();
  if (!desktop?.tabs) return null;
  return desktop.platform === 'darwin' ? 'mac' : 'windows';
}

/** Called once at boot, before the first render. */
export function applyDesktopChrome(root: HTMLElement = document.documentElement): void {
  const chrome = desktopChrome();
  if (chrome) root.dataset.desktop = chrome;
}

// This tab's own state in the shell: pinned or not. One subscription for the
// whole page.
let pinned = false;
let started = false;
const listeners = new Set<() => void>();

function setPinned(next: boolean): void {
  if (pinned === next) return;
  pinned = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const tabs = getDesktop()?.tabs;
  if (tabs && !started) {
    started = true;
    tabs.onState((state) => setPinned(state.pinned));
    tabs.getState().then((state) => setPinned(state.pinned), () => undefined);
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this page is in a pinned tab of the desktop app; false in a browser. */
export function usePinnedTab(): boolean {
  return useSyncExternalStore(subscribe, () => pinned, () => false);
}
