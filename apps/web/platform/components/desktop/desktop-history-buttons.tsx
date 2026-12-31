import { useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { desktopChrome } from '@/lib/desktop-chrome';
import { useI18n } from '@/lib/i18n/provider';

interface HistoryNavigation extends EventTarget {
  canGoBack: boolean;
  canGoForward: boolean;
}

/** The Navigation API; the desktop app's Chromium always has it. */
function navigation(): HistoryNavigation | undefined {
  return (window as Window & { navigation?: HistoryNavigation }).navigation;
}

function subscribe(listener: () => void): () => void {
  navigation()?.addEventListener('currententrychange', listener);
  return () => navigation()?.removeEventListener('currententrychange', listener);
}

/**
 * Back and forward next to the page name, in the desktop app only: a browser
 * has its own.
 */
export function DesktopHistoryButtons() {
  return desktopChrome() ? <HistoryButtons /> : null;
}

function HistoryButtons() {
  const { t } = useI18n();
  const canGoBack = useSyncExternalStore(subscribe, () => navigation()?.canGoBack ?? false);
  const canGoForward = useSyncExternalStore(subscribe, () => navigation()?.canGoForward ?? false);
  const { back, forward } = t.platformShell.desktop;

  return (
    <div className="hidden shrink-0 md:flex">
      <Button variant="ghost" size="icon" className="size-7" aria-label={back} disabled={!canGoBack} onClick={() => window.history.back()}>
        <ChevronLeft className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={forward}
        disabled={!canGoForward}
        onClick={() => window.history.forward()}
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}
