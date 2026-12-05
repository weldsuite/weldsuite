import { windowFeatures } from './present-helpers';

/** The part of the Window Management API used here (not in every TypeScript lib yet). */
interface ScreenDetailed {
  left: number;
  top: number;
  width: number;
  height: number;
  isPrimary: boolean;
  isInternal?: boolean;
}
interface ScreenDetails {
  screens: ScreenDetailed[];
  currentScreen: ScreenDetailed;
}
type WindowWithDetails = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

export function slideshowPath(presentationId: string, search?: { show?: string; slide?: string; fullscreen?: boolean }): string {
  const params = new URLSearchParams();
  if (search?.show) params.set('show', search.show);
  if (search?.slide) params.set('slide', search.slide);
  if (search?.fullscreen) params.set('fs', '1');
  const q = params.toString();
  return `/weldslides/${encodeURIComponent(presentationId)}/present${q ? `?${q}` : ''}`;
}

export function presenterPath(presentationId: string, search?: { show?: string; slide?: string; fullscreen?: boolean }): string {
  return slideshowPath(presentationId, search).replace(/\/present(\?|$)/, '/presenter$1');
}

export function canPlaceOnSecondScreen(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithDetails).getScreenDetails === 'function';
}

export type OpenResult = { ok: true; window: Window; denied?: boolean } | { ok: false; reason: 'blocked' };

/** Opens a window of this deck's pages; the browser may block it when no click led to it. */
export function openDeckWindow(path: string, name: string, features?: string): OpenResult {
  const w = window.open(path, name, features);
  return w ? { ok: true, window: w } : { ok: false, reason: 'blocked' };
}

/** The display other than the one this window is on, if there is one and the person lets us see it. */
export async function otherScreen(): Promise<{ left: number; top: number; width: number; height: number } | 'denied' | null> {
  const w = window as WindowWithDetails;
  if (typeof w.getScreenDetails !== 'function') return null;
  try {
    const details = await w.getScreenDetails();
    const other = details.screens.find((s) => s !== details.currentScreen && (s.left !== details.currentScreen.left || s.top !== details.currentScreen.top));
    return other ?? null;
  } catch {
    return 'denied';
  }
}

/**
 * Opens the slideshow where the audience is: on the second display when the
 * Window Management API shows one (the slideshow then asks for full screen on
 * its first click), otherwise in a plain window to drag there.
 */
export async function openSlideshow(presentationId: string, search: { show?: string; slide?: string }, onSecondScreen: boolean): Promise<OpenResult> {
  const path = slideshowPath(presentationId, { ...search, fullscreen: onSecondScreen });
  if (!onSecondScreen) return openDeckWindow(path, `weldslides-present-${presentationId}`, windowFeatures());
  const screen = await otherScreen();
  const name = `weldslides-present-${presentationId}`;
  if (screen === 'denied') {
    const opened = openDeckWindow(path, name, windowFeatures());
    return opened.ok ? { ...opened, denied: true } : opened;
  }
  return openDeckWindow(path, name, windowFeatures(screen ?? undefined));
}
