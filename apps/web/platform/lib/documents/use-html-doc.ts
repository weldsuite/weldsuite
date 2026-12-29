import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDocumentHtml, putDocumentHtml } from './api';

export type HtmlDocSaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/**
 * Load + debounced-save the HTML content of a document for the standalone
 * paginated editor. Returns the initial HTML (null while loading, and when
 * the load failed), `loadFailed` with a `retry`, a `save(html)` to call on
 * every change, and the current save `status`. Flushes a pending save on
 * unmount (`onLeaveFailed` is called when that one fails), and closing the tab
 * asks first while something is unsaved. Nothing is saved before the document was read: a failed load must
 * never be written back over it as an empty page. `saveNow` tries a failed
 * save again.
 */
export function useHtmlDoc(fileId: string, onLeaveFailed?: () => void) {
  const [html, setHtml] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<HtmlDocSaveStatus>('idle');
  /** The document whose content is on screen; only that one may be saved. */
  const loadedId = useRef<string | null>(null);
  const latest = useRef<string | null>(null);
  /** The last content the server took. */
  const stored = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLeaveFailedRef = useRef(onLeaveFailed);
  useEffect(() => {
    onLeaveFailedRef.current = onLeaveFailed;
  }, [onLeaveFailed]);
  const fileIdRef = useRef(fileId);
  useEffect(() => {
    fileIdRef.current = fileId;
  }, [fileId]);

  useEffect(() => {
    let cancelled = false;
    setHtml(null);
    setLoadFailed(false);
    setStatus('idle');
    latest.current = null;
    stored.current = null;
    loadedId.current = null;
    fetchDocumentHtml(fileId)
      .then((h) => {
        if (cancelled) return;
        loadedId.current = fileId;
        setHtml(h);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fileId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const persist = useCallback((next: string, trackStatus: boolean) => {
    if (trackStatus) setStatus('saving');
    return putDocumentHtml(fileIdRef.current, next)
      .then(() => {
        stored.current = next;
        if (trackStatus && latest.current === next) setStatus('saved');
      })
      .catch(() => {
        if (trackStatus) setStatus('error');
        else onLeaveFailedRef.current?.();
      });
  }, []);

  // Unmount flush doesn't update status (the component is going away).
  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (latest.current !== null && latest.current !== stored.current) {
      void persist(latest.current, false);
    }
  }, [persist]);

  const save = useCallback((next: string) => {
    if (loadedId.current !== fileIdRef.current) return;
    latest.current = next;
    setStatus('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void persist(next, true);
    }, 1200);
  }, [persist]);

  const saveNow = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (latest.current !== null) void persist(latest.current, true);
  }, [persist]);

  // Closing the tab with something unsaved: save it, and have the browser ask first.
  const unsaved = status === 'dirty' || status === 'saving' || status === 'error';
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      saveNow();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved, saveNow]);

  // Flush a pending save when leaving the document.
  useEffect(() => () => flush(), [fileId, flush]);

  return { html, loadFailed, retry, save, saveNow, status };
}
