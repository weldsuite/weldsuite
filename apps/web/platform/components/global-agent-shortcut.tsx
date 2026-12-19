
import { lazy, Suspense, useEffect, useCallback, useState } from 'react';
import { useMobileNav } from '@/contexts/mobile-nav-context';
import { useWeldAgentSafe } from '@/components/weldagent-wrapper';
import { loadWeldAgentPanel } from '@/components/weldagent/lazy-panel';
import { HOTKEYS, matchesHotkey } from '@/lib/hotkeys/registry';

// Lazy-loaded — the panel body (~140 KB of weldagent code) only ships when
// the user opens the agent. The same shared loader (`loadWeldAgentPanel`) backs
// the React.lazy boundary, the idle prefetch below, and the open-gate in
// `use-weldagent-drawer-open.ts`, so the chunk is fetched exactly once and the
// first open can wait for it.
const WeldAgentPanel = lazy(() =>
  loadWeldAgentPanel().then((m) => ({ default: m.WeldAgentPanel })),
);

// Kick off the chunk download once the browser is idle after first paint. This
// keeps it out of the initial critical waterfall (the chunk isn't requested
// during page load) while ensuring it's cached before the user opens the panel.
function prefetchWeldAgentPanel() {
  loadWeldAgentPanel().catch(() => {
    // Speculative prefetch — failures are retried on the real open.
  });
}

// Each module's layout has its own drawer row, so the panel remounts when the
// page moves to another module. It was open all along, so it shows there
// without sliding in again.
let panelWasOpen = false;

export function GlobalAgentShortcut() {
  const { showWeldAgent, setShowWeldAgent, toggleWeldAgent, weldAgentWidth, weldAgentPrefill, setWeldAgentPrefill, weldAgentSkipAnimation } = useMobileNav();
  const weldAgentContext = useWeldAgentSafe();
  const [stayedOpen, setStayedOpen] = useState(() => showWeldAgent && panelWasOpen);
  if (stayedOpen && !showWeldAgent) setStayedOpen(false);
  useEffect(() => {
    panelWasOpen = showWeldAgent;
  }, [showWeldAgent]);

  // Warm the lazy panel chunk during idle time so the first open is instant.
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(prefetchWeldAgentPanel, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(prefetchWeldAgentPanel, 1500);
    return () => clearTimeout(t);
  }, []);

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + J to toggle agent, unless an editor already used the key
      // (Ctrl+Shift+J justifies text in WeldDocs).
      if (!e.defaultPrevented && matchesHotkey(e, HOTKEYS.toggleWeldAgent)) {
        e.preventDefault();
        toggleWeldAgent();
      }
      // Escape to close, unless something in the panel used it (cancelling a
      // title edit).
      if (showWeldAgent && !e.defaultPrevented && matchesHotkey(e, HOTKEYS.closeDialogPanel)) {
        setShowWeldAgent(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showWeldAgent, toggleWeldAgent, setShowWeldAgent]);

  const handlePrefillConsumed = useCallback(() => {
    setWeldAgentPrefill(null);
  }, [setWeldAgentPrefill]);

  // Only mount the (lazy) panel once the user has opened it — keeps the
  // chunk out of the initial network waterfall for users who never use it.
  if (!showWeldAgent) return null;

  return (
    <Suspense fallback={null}>
      <WeldAgentPanel
        isOpen={showWeldAgent}
        onClose={() => setShowWeldAgent(false)}
        entityContext={weldAgentContext?.entityContext ?? undefined}
        width={weldAgentWidth}
        disableAnimation={weldAgentSkipAnimation || stayedOpen}
        prefillText={weldAgentPrefill}
        onPrefillConsumed={handlePrefillConsumed}
      />
    </Suspense>
  );
}
