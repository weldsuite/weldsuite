import { useEffect, useRef } from 'react';

export interface UseLeaveCallGuardOptions {
  /**
   * While true, reloading, closing the tab or navigating the page away asks
   * the browser to confirm first. Set it only for an active call: a prompt on
   * a lobby or an ended screen is noise.
   */
  warn: boolean;
  /**
   * Runs once the page is really going away. Use it for the keepalive "leave"
   * request. It must not run on `beforeunload`: that fires before the user
   * answers the prompt, so cancelling would leave them in a call the server
   * already closed.
   */
  onLeave?: () => void;
}

type BeforeUnloadHandler = (e: BeforeUnloadEvent) => void;

/** The prompts armed right now, so `releaseLeaveCallGuards` can take them all down. */
const armed = new Set<BeforeUnloadHandler>();

/**
 * Guards an in-call page against an accidental reload or tab close.
 *
 * Browsers show their own generic "Leave site?" text; a page can no longer
 * supply its own message. In-app (client-side) navigation is not affected,
 * the call keeps running across it.
 */
export function useLeaveCallGuard({ warn, onLeave }: UseLeaveCallGuardOptions): void {
  const onLeaveRef = useRef(onLeave);
  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  useEffect(() => {
    if (!warn) return;
    const handler: BeforeUnloadHandler = (e) => {
      e.preventDefault();
      // Older Chromium/Safari only prompt when returnValue is set.
      e.returnValue = '';
    };
    armed.add(handler);
    window.addEventListener('beforeunload', handler);
    return () => {
      armed.delete(handler);
      window.removeEventListener('beforeunload', handler);
    };
  }, [warn]);

  useEffect(() => {
    // `pagehide` fires only when the page is actually unloading (after the
    // prompt was accepted), and is also the event mobile Safari reliably
    // fires on tab close.
    const handler = () => onLeaveRef.current?.();
    window.addEventListener('pagehide', handler);
    return () => window.removeEventListener('pagehide', handler);
  }, []);
}

/**
 * The page is leaving on purpose (the person signed out): no guard asks the
 * browser to confirm any more, at once, without waiting for the calls to
 * re-render as ended. `onLeave` still runs when the page goes. A guard whose
 * `warn` turns true again later is armed again.
 */
export function releaseLeaveCallGuards(): void {
  for (const handler of armed) window.removeEventListener('beforeunload', handler);
  armed.clear();
}
