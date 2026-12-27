/**
 * Keeps the screen on until the returned function is called. A call shows
 * bare video tracks and may show none at all, which browsers don't count as
 * watching a video, so the screen goes dark on its own timeout. On a phone
 * that also freezes the page, and with it the call.
 *
 * The browser drops the lock whenever the page is hidden; it is asked for
 * again once the page shows. Without support, or when refused (battery
 * saver), the screen follows its timeout as before.
 */
export function keepScreenOn(): () => void {
  const wakeLock = typeof navigator === 'undefined' ? undefined : navigator.wakeLock;
  if (!wakeLock) return () => undefined;

  let released = false;
  let pending = false;
  let held: WakeLockSentinel | null = null;

  const acquire = async (): Promise<void> => {
    if (released || pending || document.visibilityState !== 'visible') return;
    if (held && !held.released) return;
    pending = true;
    try {
      const lock = await wakeLock.request('screen');
      // The call ended while the browser was still answering.
      if (released) void lock.release().catch(() => undefined);
      else held = lock;
    } catch {
      /* refused: tried again the next time the page shows */
    } finally {
      pending = false;
    }
  };
  const onVisibilityChange = () => void acquire();

  document.addEventListener('visibilitychange', onVisibilityChange);
  void acquire();

  return () => {
    released = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    void held?.release().catch(() => undefined);
    held = null;
  };
}
