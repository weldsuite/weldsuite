import { useEffect, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { getDesktop } from '@/lib/desktop';
import { openInNewTab } from '@/lib/open-in-new-tab';
import { isWorkspaceScopedPath, stripWorkspacePrefix } from '@/lib/workspace-url';
import type { BrowserPageText, BrowserPanelState } from '@/types/weldsuite-desktop';

export type PanelPage = NonNullable<BrowserPanelState['page']>;

/** What the desktop app shows next to this panel; null until it answers, or outside it. */
export function usePanelState(): BrowserPanelState | null {
  const [state, setState] = useState<BrowserPanelState | null>(null);
  useEffect(() => {
    const panel = getDesktop()?.browser?.panel;
    if (!panel) return;
    let heard = false;
    const stop = panel.onState((next) => {
      heard = true;
      setState(next);
    });
    // Asked once; anything it reported since is newer.
    void panel
      .getState()
      .then((first) => {
        if (!heard) setState(first);
      })
      .catch(() => undefined);
    return () => {
      heard = true;
      stop();
    };
  }, []);
  return state;
}

/**
 * The panel stays the panel: a link in it to another page of WeldSuite (a call,
 * a meeting, a profile) opens that page in a tab. Signing out still leaves it.
 */
export function useLinksOpenInTabs(): void {
  const { history } = useRouter();
  useEffect(
    () =>
      history.block({
        enableBeforeUnload: false,
        blockerFn: ({ currentLocation, nextLocation }) => {
          const path = stripWorkspacePrefix(nextLocation.pathname);
          if (path === stripWorkspacePrefix(currentLocation.pathname) || !isWorkspaceScopedPath(path)) return false;
          openInNewTab(nextLocation.href);
          return true;
        },
      }),
    [history],
  );
}

export type PageReading = { status: 'loading' } | { status: 'failed' } | { status: 'read'; page: BrowserPageText };

/** The text of the website on screen, read again when the tab shows another page. */
export function usePageText(page: PanelPage | null): PageReading {
  const [reading, setReading] = useState<{ key: string; result: PageReading } | null>(null);
  const key = page && `${page.tabId}:${page.version}:${page.url}`;
  const ready = !!page && !page.loading && !page.failed;
  const tabId = page?.tabId;

  useEffect(() => {
    if (!key || !ready || tabId === undefined) return;
    let current = true;
    const done = (text: BrowserPageText | null | undefined) => {
      if (current) setReading({ key, result: text ? { status: 'read', page: text } : { status: 'failed' } });
    };
    getDesktop()?.browser?.panel.read(tabId).then(done, () => done(null));
    return () => {
      current = false;
    };
  }, [key, ready, tabId]);

  if (page?.failed) return { status: 'failed' };
  return reading && reading.key === key ? reading.result : { status: 'loading' };
}
