/**
 * The slideshow window and the presenter window of one deck stay in step over
 * a `BroadcastChannel` named per deck: position, build step, black and white
 * screen, laser pointer, the show they share, the end. Both windows run in
 * the same browser profile and origin, which is all a channel needs.
 */

export type ScreenCover = 'none' | 'black' | 'white';
export type WindowRole = 'present' | 'presenter';

/** What one window tells the other. Positions are slide + build steps played. */
export type PresentMessage =
  /** A window opened and wants the others' state. */
  | { type: 'hello'; from: WindowRole }
  /** The whole state, as an answer to `hello`. */
  | { type: 'state'; position: { slideId: string; step: number }; screen: ScreenCover; showId: string | null; joinOpen: boolean }
  | { type: 'position'; position: { slideId: string; step: number } }
  | { type: 'screen'; screen: ScreenCover }
  /** The laser pointer in fractions of the slide; null hides it. */
  | { type: 'laser'; x: number | null; y: number | null }
  /** The audience show both windows steer (started in either). */
  | { type: 'show'; showId: string | null }
  | { type: 'join'; open: boolean }
  | { type: 'end' };

export function channelName(presentationId: string): string {
  return `weldslides-present:${presentationId}`;
}

const isFraction = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v >= 0 && v <= 1);
const isPosition = (v: unknown): v is { slideId: string; step: number } =>
  typeof v === 'object' && v !== null && typeof (v as { slideId?: unknown }).slideId === 'string' && Number.isInteger((v as { step?: unknown }).step) && (v as { step: number }).step >= 0;
const isScreen = (v: unknown): v is ScreenCover => v === 'none' || v === 'black' || v === 'white';

/** Narrows data off the channel; anything else (another tab, a bug) is dropped. */
export function parsePresentMessage(data: unknown): PresentMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  switch (m.type) {
    case 'hello':
      return m.from === 'present' || m.from === 'presenter' ? { type: 'hello', from: m.from } : null;
    case 'state':
      return isPosition(m.position) && isScreen(m.screen) && (m.showId === null || typeof m.showId === 'string') && typeof m.joinOpen === 'boolean'
        ? { type: 'state', position: m.position, screen: m.screen, showId: m.showId as string | null, joinOpen: m.joinOpen }
        : null;
    case 'position':
      return isPosition(m.position) ? { type: 'position', position: m.position } : null;
    case 'screen':
      return isScreen(m.screen) ? { type: 'screen', screen: m.screen } : null;
    case 'laser':
      return isFraction(m.x) && isFraction(m.y) ? { type: 'laser', x: m.x, y: m.y } : null;
    case 'show':
      return m.showId === null || typeof m.showId === 'string' ? { type: 'show', showId: m.showId as string | null } : null;
    case 'join':
      return typeof m.open === 'boolean' ? { type: 'join', open: m.open } : null;
    case 'end':
      return { type: 'end' };
    default:
      return null;
  }
}

export interface PresentChannel {
  post(message: PresentMessage): void;
  /** Returns the unsubscribe function. */
  subscribe(listener: (message: PresentMessage) => void): () => void;
  close(): void;
}

/** A channel for the deck; without `BroadcastChannel` it is silent and a single window works alone. */
export function openPresentChannel(presentationId: string): PresentChannel {
  if (typeof BroadcastChannel === 'undefined') return { post() {}, subscribe: () => () => {}, close() {} };
  const channel = new BroadcastChannel(channelName(presentationId));
  return {
    post: (message) => channel.postMessage(message),
    subscribe: (listener) => {
      const onMessage = (event: MessageEvent): void => {
        const message = parsePresentMessage(event.data);
        if (message) listener(message);
      };
      channel.addEventListener('message', onMessage);
      return () => channel.removeEventListener('message', onMessage);
    },
    close: () => channel.close(),
  };
}
