/**
 * One open WeldKnow page's live link to its room (ADR KNOW-005): the page's
 * Yjs document and awareness, kept in sync with the room over a socket that
 * is opened with a fresh session ticket each time, reconnecting with backoff.
 * BlockNote edits the document (`fragment`) and draws the others' cursors
 * from `awareness`. Edits made while disconnected stay in the document and
 * go out when it syncs again. See protocol.ts for the conversation.
 */

import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  CLOSE_REJOIN,
  CLOSE_RESET,
  FRAGMENT,
  MESSAGE_AWARENESS,
  MESSAGE_SYNC,
  SERVER_CONTROLS,
  awarenessFrame,
  decodeControl,
  encodeControl,
  toArrayBuffer,
  type ClientControl,
  type KnowPeer,
  type ServerControl,
} from '../protocol';

/**
 * - `connecting` / `reconnecting`: no room yet (the document is not loaded,
 *   or it is and edits wait for the room).
 * - `waiting`: in the room, which has no document yet and another editor is
 *   seeding it (or nobody who may edit is here).
 * - `seeding`: this client is turning the stored page into the document.
 * - `syncing`: joined, the room's document not received yet.
 * - `live`: in sync; edits go both ways as they happen.
 * - `closed`: `close()`d, refused, or reset (see `onReset`, `onRefused`).
 */
export type LiveStatus = 'connecting' | 'reconnecting' | 'waiting' | 'seeding' | 'syncing' | 'live' | 'closed';

/** The session route said no, and asking again won't change that. */
export class SessionRefused extends Error {
  constructor(
    readonly reason: 'unavailable' | 'gone',
    message = reason,
  ) {
    super(message);
    this.name = 'SessionRefused';
  }
}

/** The part of a browser WebSocket the connection uses. */
export interface SocketLike {
  binaryType: string;
  readonly readyState: number;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface KnowConnectionEvents {
  onStatus?(status: LiveStatus): void;
  /** Everyone else on the page, one entry per open tab. */
  onPeers?(peers: KnowPeer[]): void;
  /**
   * The page was replaced from outside (a version restore), or this
   * document belongs to an earlier one: throw this connection and its
   * document away and open the page anew.
   */
  onReset?(): void;
  /** Live editing can't happen for this page (not configured, no access, the page can't be seeded). */
  onRefused?(reason: 'unavailable' | 'gone' | 'seed-failed'): void;
}

export interface KnowConnectionOptions {
  /** Asks for a session and returns the room socket's URL; throws `SessionRefused` for a final no. */
  openSession(): Promise<string>;
  /** The stored page as a Yjs update of `FRAGMENT`, for seeding an empty room. */
  seed(): Promise<Uint8Array>;
  events?: KnowConnectionEvents;
  createSocket?(url: string): SocketLike;
}

/** Where an update came from, when it is not a local edit. */
export const SEED_ORIGIN = Symbol('know-seed');

const PING_MS = 25_000;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;
const OPEN = 1;

export class KnowConnection {
  readonly doc = new Y.Doc();
  readonly fragment: Y.XmlFragment = this.doc.getXmlFragment(FRAGMENT);
  readonly awareness = new Awareness(this.doc);
  status: LiveStatus = 'connecting';
  /** What the room lets this person do; known from the first welcome. */
  canEdit = false;
  /** The room's epoch this document belongs to, once joined. */
  epoch: string | null = null;
  /** Has been in sync with the room at least once (the editor can be shown). */
  synced = false;
  private socket: SocketLike | null = null;
  private joined = false;
  private stopped = false;
  private attempts = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly events: KnowConnectionEvents;

  constructor(private readonly options: KnowConnectionOptions) {
    this.events = options.events ?? {};
    this.doc.on('update', this.onDocUpdate);
    this.awareness.on('update', this.onAwarenessUpdate);
  }

  start(): void {
    void this.connect();
  }

  /** Leaves the room for good and frees the document. */
  close(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.close(1000, 'Closed');
    }
    this.doc.off('update', this.onDocUpdate);
    this.awareness.off('update', this.onAwarenessUpdate);
    this.awareness.destroy();
    this.doc.destroy();
    this.setStatus('closed');
  }

  // ---- Socket ----

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.setStatus(this.attempts === 0 && !this.synced ? 'connecting' : 'reconnecting');
    let url: string;
    try {
      url = await this.options.openSession();
    } catch (error) {
      if (error instanceof SessionRefused) return this.refuse(error.reason);
      return this.retry();
    }
    if (this.stopped) return;
    const socket = this.options.createSocket ? this.options.createSocket(url) : (new WebSocket(url) as unknown as SocketLike);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onmessage = (event) => {
      if (this.socket === socket) this.receive(event.data);
    };
    socket.onclose = (event) => {
      if (this.socket === socket) this.closed(event.code);
    };
    socket.onerror = () => undefined;
  }

  private closed(code: number): void {
    this.socket = null;
    this.joined = false;
    this.clearTimers();
    // The others' cursors would linger; the room sends them again on the next join.
    const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
    removeAwarenessStates(this.awareness, others, this);
    this.events.onPeers?.([]);
    if (this.stopped) return;
    if (code === CLOSE_RESET) return this.reset();
    if (code === CLOSE_REJOIN) {
      this.attempts = 0;
      void this.connect();
      return;
    }
    this.retry();
  }

  private retry(): void {
    if (this.stopped) return;
    this.setStatus(this.synced ? 'reconnecting' : 'connecting');
    const delay = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.attempts);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private refuse(reason: 'unavailable' | 'gone' | 'seed-failed'): void {
    this.close();
    this.events.onRefused?.(reason);
  }

  private reset(): void {
    this.close();
    this.events.onReset?.();
  }

  private send(data: string | ArrayBuffer): void {
    if (this.socket?.readyState === OPEN) this.socket.send(data);
  }

  private sendControl(message: ClientControl): void {
    this.send(encodeControl(message));
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.pingTimer = null;
    this.retryTimer = null;
  }

  // ---- Messages ----

  private receive(data: unknown): void {
    if (typeof data === 'string') {
      const control = decodeControl<ServerControl>(data, SERVER_CONTROLS);
      if (control) this.onControl(control);
      return;
    }
    if (!(data instanceof ArrayBuffer)) return;
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const tag = decoding.readVarUint(decoder);
    if (tag === MESSAGE_SYNC) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MESSAGE_SYNC);
      const type = syncProtocol.readSyncMessage(decoder, reply, this.doc, this);
      if (encoding.length(reply) > 1) this.send(toArrayBuffer(encoding.toUint8Array(reply)));
      if (type === syncProtocol.messageYjsSyncStep2 && this.status === 'syncing') {
        this.synced = true;
        this.attempts = 0;
        this.setStatus('live');
      }
    } else if (tag === MESSAGE_AWARENESS) {
      applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
    }
  }

  private onControl(message: ServerControl): void {
    switch (message.type) {
      case 'welcome':
        this.canEdit = message.canEdit;
        if (!this.pingTimer) this.pingTimer = setInterval(() => this.sendControl({ type: 'ping' }), PING_MS);
        // A document from before the page was replaced must not be merged into the new one.
        if (this.epoch !== null && message.epoch !== this.epoch) return this.reset();
        if (message.epoch !== null) return this.join(message.epoch);
        if (message.seed) return void this.seed();
        return this.setStatus('waiting');
      case 'seed':
        return void this.seed();
      case 'seeded':
        if (this.epoch !== null && message.epoch !== this.epoch) return this.reset();
        return this.join(message.epoch);
      case 'peers':
        return this.events.onPeers?.(message.peers);
      case 'reset':
        // The close (CLOSE_RESET) follows.
        return;
    }
  }

  /** Turns the stored page into the room's document. */
  private async seed(): Promise<void> {
    if (this.epoch !== null) return this.reset();
    this.setStatus('seeding');
    const socket = this.socket;
    let update: Uint8Array;
    try {
      update = await this.options.seed();
    } catch (error) {
      console.error('[weldknow] the page could not be turned into a live document:', error);
      return this.refuse('seed-failed');
    }
    if (this.stopped || this.socket !== socket) return;
    Y.applyUpdate(this.doc, update, SEED_ORIGIN);
    const out = encoding.createEncoder();
    encoding.writeVarUint(out, MESSAGE_SYNC);
    syncProtocol.writeUpdate(out, Y.encodeStateAsUpdate(this.doc));
    this.send(toArrayBuffer(encoding.toUint8Array(out)));
    this.sendControl({ type: 'seeded' });
    this.setStatus('waiting');
  }

  private join(epoch: string): void {
    this.epoch = epoch;
    this.joined = true;
    this.setStatus('syncing');
    const out = encoding.createEncoder();
    encoding.writeVarUint(out, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(out, this.doc);
    this.send(toArrayBuffer(encoding.toUint8Array(out)));
    if (this.awareness.getLocalState() !== null) {
      this.send(toArrayBuffer(awarenessFrame(encodeAwarenessUpdate(this.awareness, [this.doc.clientID]))));
    }
  }

  // ---- Local changes ----

  private readonly onDocUpdate = (update: Uint8Array, origin: unknown) => {
    // The room's own updates and the seed (sent on its own) don't go back.
    if (origin === this || origin === SEED_ORIGIN || !this.joined) return;
    const out = encoding.createEncoder();
    encoding.writeVarUint(out, MESSAGE_SYNC);
    syncProtocol.writeUpdate(out, update);
    this.send(toArrayBuffer(encoding.toUint8Array(out)));
  };

  private readonly onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === this || !this.joined) return;
    const changed = [...added, ...updated, ...removed];
    this.send(toArrayBuffer(awarenessFrame(encodeAwarenessUpdate(this.awareness, changed))));
  };

  private setStatus(status: LiveStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.events.onStatus?.(status);
  }
}
