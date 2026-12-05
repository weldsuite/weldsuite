/**
 * A member's link to a show's socket (`/ws/show/:showId`): the events the
 * server sends to presenters, members and the audience alike (position, poll
 * state, votes, audience size, deck changed, ended). Opens with the member's
 * token and the workspace, reconnects with backoff.
 */

import type { ShowEvent } from '@weldsuite/app-api-client/schemas/presentations';
import { realtimeSocketUrl } from '@/lib/api/realtime-url';

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 15_000;

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** One socket message as a `ShowEvent`; anything else (a hello, a ping) is null. */
export function parseShowEvent(text: string): ShowEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case 'position': {
      const p = m.position as { slideId?: unknown; step?: unknown } | undefined;
      return p && isString(p.slideId) && Number.isInteger(p.step) ? (m as unknown as ShowEvent) : null;
    }
    case 'poll': {
      const s = m.state as { pollId?: unknown; open?: unknown; showResults?: unknown } | undefined;
      return s && isString(s.pollId) && typeof s.open === 'boolean' && typeof s.showResults === 'boolean' ? (m as unknown as ShowEvent) : null;
    }
    case 'votes': {
      const r = m.result as { pollId?: unknown; responses?: unknown; counts?: unknown } | undefined;
      return r && isString(r.pollId) && typeof r.responses === 'number' && typeof r.counts === 'object' && r.counts !== null ? (m as unknown as ShowEvent) : null;
    }
    case 'audience':
      return typeof m.count === 'number' ? (m as unknown as ShowEvent) : null;
    case 'deck':
      return typeof m.revision === 'number' ? (m as unknown as ShowEvent) : null;
    case 'ended':
      return { type: 'ended' };
    default:
      return null;
  }
}

export interface ShowSocketOptions {
  showId: string;
  getToken: () => Promise<string | null>;
  onEvent: (event: ShowEvent) => void;
  /** Open or not (the socket is down or reconnecting). */
  onStatus?: (open: boolean) => void;
}

export class ShowSocket {
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: ShowSocketOptions) {}

  start(): void {
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close(1000, 'closed');
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const base = realtimeSocketUrl(`/ws/show/${encodeURIComponent(this.options.showId)}`);
    // No realtime in this deployment: the show then runs on its records alone.
    if (!base) return;
    let token: string | null = null;
    try {
      token = await this.options.getToken();
    } catch {
      token = null;
    }
    if (this.stopped) return;
    const url = new URL(base);
    if (token) url.searchParams.set('token', token);
    const socket = new WebSocket(url.toString());
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.options.onStatus?.(true);
    };
    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      const parsed = parseShowEvent(event.data);
      if (parsed) this.options.onEvent(parsed);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.options.onStatus?.(false);
      if (!this.stopped) this.retry();
    };
  }

  private retry(): void {
    this.attempts++;
    const backoff = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(this.attempts, 5));
    const [random] = crypto.getRandomValues(new Uint32Array(1));
    this.retryTimer = setTimeout(() => void this.connect(), backoff * (0.5 + random! / 2 ** 33));
  }
}
