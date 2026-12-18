/**
 * What must end before a tab is signed out: live calls and meetings, which
 * would otherwise keep running on a page whose person has left (their media
 * does not need the session).
 *
 * The session runs these handlers when the person signs out in this tab, and
 * when they signed out in another one (`OidcSession`, the stored session was
 * removed): every tab then ends its calls before it drops the session. The
 * session's access token is still in hand while they run, so a handler can
 * tell the server it left.
 */

import { useEffect, useRef } from 'react';

export type BeforeSignOut = () => void | Promise<void>;

/** Sign-out waits at most this long for the handlers: a call that won't hang up must not keep anyone signed in. */
export const BEFORE_SIGN_OUT_TIMEOUT_MS = 5_000;

const handlers = new Set<BeforeSignOut>();

/** Run `handler` before this tab signs out. Returns a function that removes it. */
export function onBeforeSignOut(handler: BeforeSignOut): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Run every handler and wait for them, up to `timeoutMs`. Never rejects. */
export async function runBeforeSignOut(timeoutMs = BEFORE_SIGN_OUT_TIMEOUT_MS): Promise<void> {
  if (handlers.size === 0) return;
  const settled = Promise.allSettled(
    [...handlers].map(async (handler) => {
      await handler();
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([settled, timeout]);
  clearTimeout(timer);
}

/**
 * `onBeforeSignOut` for a component: `handler` runs while it is mounted. The
 * latest `handler` runs, so a new closure each render needs no memo.
 */
export function useBeforeSignOut(handler: BeforeSignOut): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);
  useEffect(() => onBeforeSignOut(() => handlerRef.current()), []);
}
