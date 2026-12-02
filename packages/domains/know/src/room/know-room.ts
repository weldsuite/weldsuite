/**
 * KnowRoom: the room of one WeldKnow page while people have it open (named
 * `${workspaceId}:${pageId}`), run by collab-rooms on Node next to the
 * WeldDocs, WeldSheets and WeldBoard rooms (ADR KNOW-005). It relays the
 * page's Yjs updates and awareness (cursors) between everyone on the page as
 * they happen, and keeps the merged document.
 *
 *   - Admission: the session route checks access, then calls `admit()` (RPC),
 *     which issues a single-use ticket; the browser opens the socket with it.
 *   - The document: Yjs merges concurrent edits, so the room only relays and
 *     stores. Updates are written in batches (`op:<seq>`, create-only, so a
 *     second pod holding the room breaks its storage and the room reloads
 *     instead of forking), and folded into one `doc` every `compactEvery`
 *     batches and when the last person leaves. A lost batch is not lost
 *     work: every client resends what the room lacks when it syncs again.
 *   - Seeding: an empty room asks one editor to convert the stored page
 *     (`contentJson`) into the document, since only the browser holds
 *     BlockNote's schema. Its arrival starts a new epoch (see protocol.ts).
 *   - Readers sync and show their cursors, but their updates are dropped.
 *   - Awareness entries are checked against the socket that owns them, and
 *     their `user` is set to the admitted person, so nobody shows a cursor
 *     under someone else's name.
 *   - `reset()` (RPC, after a version restore or an API write replaced the
 *     page) drops the document and sends everyone back to the stored page;
 *     `rejoin()` (RPC, after the page was locked or unlocked) has everyone
 *     come back with a new ticket.
 *
 * The stored copy of the page (`knowledge_pages.content_json`, which search,
 * the public API, MCP and version history read) is written by the editors
 * over REST, as before; the room never touches the tenant database.
 *
 * Unlike CollabRoom this class does not hibernate: collab-rooms keeps a room
 * in memory while it has sockets, and it only runs there.
 */

import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  CLIENT_CONTROLS,
  CLOSE_REJOIN,
  CLOSE_RESET,
  MESSAGE_AWARENESS,
  MESSAGE_SYNC,
  awarenessFrame,
  decodeAwareness,
  decodeControl,
  encodeAwareness,
  encodeControl,
  fromBase64,
  toArrayBuffer,
  toBase64,
  type AdmittedPeer,
  type AwarenessEntry,
  type ClientControl,
  type KnowPeer,
  type ServerControl,
} from '../protocol';

/** The part of a Durable Object's storage the room uses. */
export interface RoomStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(keys: string[]): Promise<number | boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  /** Settles once every write issued so far is durable. */
  sync(): Promise<void>;
}

/** A socket as the host hands it to the room. */
export interface RoomSocket {
  send(frame: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export interface RoomContext {
  id: { toString(): string };
  storage: RoomStorage;
  /** The host counts the socket from now on (idle checks, shutdown). */
  acceptWebSocket(socket: RoomSocket): void;
}

/** Which page a room holds. */
export interface PageMeta {
  /** The workspace (`workspaces.id`). */
  workspaceId: string;
  pageId: string;
}

/** What the session route tells the room: which page, and who is coming in. */
export interface Admission extends PageMeta, AdmittedPeer {}

interface Ticket {
  peer: AdmittedPeer;
  expires: number;
}

interface Client {
  peer: KnowPeer;
  /** Sent its sync step 1: gets the updates and awareness of the others. */
  joined: boolean;
  /** The awareness client ids this socket speaks for. */
  awareness: Set<number>;
}

/** Stored: the epoch of the document, and the last batch number used (never reused, see `reset`). */
interface RoomState {
  epoch: string | null;
  seq: number;
}

/** Stored: every batch up to `seq` merged into one update. */
interface StoredDoc {
  update: string;
  seq: number;
}

const TICKET_PREFIX = 'ticket:';
const TICKET_TTL_MS = 60_000;
const OP_PREFIX = 'op:';

export interface KnowRoomOptions {
  /** Updates that arrive within this long are written as one batch. */
  persistDelayMs: number;
  /** Batches before they are folded into `doc`. */
  compactEvery: number;
}

export const DEFAULT_ROOM_OPTIONS: KnowRoomOptions = { persistDelayMs: 200, compactEvery: 100 };
/** Awareness ids one socket may speak for (a Y.Doc has one; a new one after a clientID clash). */
const MAX_AWARENESS_IDS = 4;

const opKey = (seq: number) => `${OP_PREFIX}${String(seq).padStart(12, '0')}`;

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export class KnowRoom {
  private doc: Y.Doc | null = null;
  private loading: Promise<Y.Doc> | null = null;
  private epoch: string | null = null;
  private seq = 0;
  private batches = 0;
  private pending: Uint8Array[] = [];
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private compacting: Promise<void> | null = null;
  private seeder: RoomSocket | null = null;
  private readonly clients = new Map<RoomSocket, Client>();
  private readonly awareness = new Map<number, { clock: number; state: Record<string, unknown>; owner: RoomSocket }>();

  constructor(
    protected readonly ctx: RoomContext,
    protected readonly env: unknown,
    private readonly options: KnowRoomOptions = DEFAULT_ROOM_OPTIONS,
  ) {}

  // ---- RPC ----

  /** Registers a ticket for one connection (RPC from the session route). */
  async admit(admission: Admission): Promise<string> {
    const { workspaceId, pageId, ...peer } = admission;
    const storage = this.ctx.storage;
    if (!(await storage.get<PageMeta>('meta'))) await storage.put({ meta: { workspaceId, pageId } });
    const now = Date.now();
    const expired = [...(await storage.list<Ticket>({ prefix: TICKET_PREFIX })).entries()]
      .filter(([, ticket]) => ticket.expires < now)
      .map(([key]) => key);
    if (expired.length > 0) await storage.delete(expired.slice(0, 128));
    const secret = randomToken();
    await storage.put({ [`${TICKET_PREFIX}${secret}`]: { peer, expires: now + TICKET_TTL_MS } satisfies Ticket });
    return `${this.ctx.id.toString()}.${secret}`;
  }

  /**
   * The page was replaced from outside the room (a version restore, an API
   * write): drops the document, so the next editor seeds it from the stored
   * page again, and sends everyone back to load it (RPC).
   */
  async reset(_meta?: PageMeta): Promise<void> {
    await this.loading?.catch(() => undefined);
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.pending = [];
    await this.compacting;
    const storage = this.ctx.storage;
    const stale = [...(await storage.list<string>({ prefix: OP_PREFIX })).keys()];
    // Batch numbers carry on: a new `op:` key never lands on one whose delete is still on its way.
    await storage.put({ state: { epoch: null, seq: this.seq } satisfies RoomState });
    await storage.delete([...stale, 'doc']);
    this.doc?.destroy();
    this.doc = null;
    this.loading = null;
    this.epoch = null;
    this.batches = 0;
    this.seeder = null;
    this.awareness.clear();
    const sockets = [...this.clients.keys()];
    this.clients.clear();
    for (const socket of sockets) {
      this.sendControl(socket, { type: 'reset' });
      socket.close(CLOSE_RESET, 'Page replaced');
    }
  }

  /** What people may do changed (the page was locked or unlocked): everyone comes back with a new ticket (RPC). */
  async rejoin(_meta?: PageMeta): Promise<void> {
    for (const socket of [...this.clients.keys()]) socket.close(CLOSE_REJOIN, 'Access changed');
  }

  // ---- Sockets ----

  /** Takes the server end of a new socket if its ticket is good. */
  async accept(socket: RoomSocket, secret: string | null): Promise<'ok' | 'invalid' | 'unavailable'> {
    const key = `${TICKET_PREFIX}${secret ?? ''}`;
    const ticket = secret ? await this.ctx.storage.get<Ticket>(key) : undefined;
    if (!ticket || ticket.expires < Date.now()) return 'invalid';
    await this.ctx.storage.delete([key]);
    try {
      await this.ready();
    } catch (error) {
      console.error('[know-room] loading the page failed:', error);
      return 'unavailable';
    }
    const peer: KnowPeer = { clientId: crypto.randomUUID(), ...ticket.peer };
    this.ctx.acceptWebSocket(socket);
    this.clients.set(socket, { peer, joined: false, awareness: new Set() });
    const seed = this.epoch === null && peer.canEdit && this.seeder === null;
    if (seed) this.seeder = socket;
    this.sendControl(socket, { type: 'welcome', clientId: peer.clientId, canEdit: peer.canEdit, epoch: this.epoch, seed });
    this.sendPeers();
    return 'ok';
  }

  async webSocketMessage(socket: RoomSocket, message: string | ArrayBuffer): Promise<void> {
    const client = this.clients.get(socket);
    if (!client) return;
    if (typeof message === 'string') {
      const control = decodeControl<ClientControl>(message, CLIENT_CONTROLS);
      if (control?.type === 'seeded') this.seeded(socket);
      return;
    }
    let doc: Y.Doc;
    try {
      doc = await this.ready();
    } catch (error) {
      console.error('[know-room] loading the page failed:', error);
      socket.close(1011, 'Page unavailable');
      return;
    }
    if (this.clients.get(socket) !== client) return;
    try {
      const decoder = decoding.createDecoder(new Uint8Array(message));
      const tag = decoding.readVarUint(decoder);
      if (tag === MESSAGE_SYNC) this.onSync(socket, client, decoder, doc);
      else if (tag === MESSAGE_AWARENESS) this.onAwareness(socket, client, decoding.readVarUint8Array(decoder));
    } catch (error) {
      console.error('[know-room] a malformed message:', error);
      socket.close(1003, 'Malformed message');
    }
  }

  async webSocketClose(socket: RoomSocket, _code?: number, _reason?: string): Promise<void> {
    const client = this.clients.get(socket);
    if (!client) return;
    this.clients.delete(socket);
    const gone: AwarenessEntry[] = [];
    for (const clientID of client.awareness) {
      const entry = this.awareness.get(clientID);
      if (!entry || entry.owner !== socket) continue;
      this.awareness.delete(clientID);
      gone.push({ clientID, clock: entry.clock + 1, state: null });
    }
    if (gone.length > 0) this.broadcast(toArrayBuffer(awarenessFrame(encodeAwareness(gone))));
    if (this.seeder === socket) {
      this.seeder = null;
      const next = [...this.clients.entries()].find(([, other]) => other.peer.canEdit);
      if (next && this.epoch === null) {
        this.seeder = next[0];
        this.sendControl(next[0], { type: 'seed' });
      }
    }
    this.sendPeers();
    if (this.clients.size === 0) await this.compact();
  }

  async webSocketError(socket: RoomSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  // ---- Sync ----

  private onSync(socket: RoomSocket, client: Client, decoder: decoding.Decoder, doc: Y.Doc): void {
    const type = decoding.readVarUint(decoder);
    if (type === syncProtocol.messageYjsSyncStep1) {
      // Joining needs a document: the seeder seeds first and joins with everyone else.
      if (this.epoch === null) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MESSAGE_SYNC);
      syncProtocol.readSyncStep1(decoder, reply, doc);
      socket.send(toArrayBuffer(encoding.toUint8Array(reply)));
      if (client.joined) return;
      client.joined = true;
      // The room's own step 1: the client answers with what the room lacks (edits made offline).
      const ask = encoding.createEncoder();
      encoding.writeVarUint(ask, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(ask, doc);
      socket.send(toArrayBuffer(encoding.toUint8Array(ask)));
      const others = [...this.awareness.entries()].map(([clientID, entry]) => ({ clientID, clock: entry.clock, state: entry.state }));
      if (others.length > 0) socket.send(toArrayBuffer(awarenessFrame(encodeAwareness(others))));
      return;
    }
    if (type !== syncProtocol.messageYjsSyncStep2 && type !== syncProtocol.messageYjsUpdate) return;
    const update = decoding.readVarUint8Array(decoder);
    if (!client.peer.canEdit) return;
    const seeding = this.epoch === null && this.seeder === socket;
    if (!seeding && !(this.epoch !== null && client.joined)) return;
    Y.applyUpdate(doc, update, socket);
  }

  /** The seeder's document arrived: a new epoch starts, and everyone waiting joins. */
  private seeded(socket: RoomSocket): void {
    if (this.epoch !== null || this.seeder !== socket) return;
    this.seeder = null;
    this.epoch = crypto.randomUUID();
    this.persist();
    void this.ctx.storage.put({ state: { epoch: this.epoch, seq: this.seq } satisfies RoomState });
    for (const other of this.clients.keys()) this.sendControl(other, { type: 'seeded', epoch: this.epoch });
  }

  private onUpdate(update: Uint8Array, origin: unknown): void {
    this.pending.push(update);
    this.persistTimer ??= setTimeout(() => this.persist(), this.options.persistDelayMs);
    const out = encoding.createEncoder();
    encoding.writeVarUint(out, MESSAGE_SYNC);
    syncProtocol.writeUpdate(out, update);
    this.broadcast(toArrayBuffer(encoding.toUint8Array(out)), origin);
  }

  // ---- Awareness ----

  private onAwareness(socket: RoomSocket, client: Client, update: Uint8Array): void {
    if (!client.joined) return;
    const accepted: AwarenessEntry[] = [];
    for (const entry of decodeAwareness(update)) {
      const current = this.awareness.get(entry.clientID);
      if (current && current.owner !== socket) continue;
      if (!current && !client.awareness.has(entry.clientID) && client.awareness.size >= MAX_AWARENESS_IDS) continue;
      if (current && entry.clock < current.clock) continue;
      if (entry.state === null) {
        this.awareness.delete(entry.clientID);
        client.awareness.delete(entry.clientID);
        accepted.push(entry);
        continue;
      }
      // Shown under the admitted person's name and color, whatever the client claimed.
      const state = { ...entry.state, user: { name: client.peer.name, color: client.peer.color } };
      this.awareness.set(entry.clientID, { clock: entry.clock, state, owner: socket });
      client.awareness.add(entry.clientID);
      accepted.push({ ...entry, state });
    }
    if (accepted.length > 0) this.broadcast(toArrayBuffer(awarenessFrame(encodeAwareness(accepted))), socket);
  }

  // ---- Persistence ----

  private ready(): Promise<Y.Doc> {
    if (this.doc) return Promise.resolve(this.doc);
    this.loading ??= this.load().catch((error: unknown) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private async load(): Promise<Y.Doc> {
    const storage = this.ctx.storage;
    const state = await storage.get<RoomState>('state');
    const stored = await storage.get<StoredDoc>('doc');
    const ops = await storage.list<string>({ prefix: OP_PREFIX });
    const doc = new Y.Doc();
    if (stored) Y.applyUpdate(doc, fromBase64(stored.update));
    let seq = Math.max(state?.seq ?? 0, stored?.seq ?? 0);
    for (const [key, update] of ops) {
      Y.applyUpdate(doc, fromBase64(update));
      seq = Math.max(seq, Number(key.slice(OP_PREFIX.length)));
    }
    this.epoch = state?.epoch ?? null;
    this.seq = seq;
    this.batches = ops.size;
    doc.on('update', (update: Uint8Array, origin: unknown) => this.onUpdate(update, origin));
    this.doc = doc;
    return doc;
  }

  /** Writes the updates received since the last batch as the next one. */
  private persist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (this.pending.length === 0) return;
    const update = Y.mergeUpdates(this.pending);
    this.pending = [];
    this.seq += 1;
    this.batches += 1;
    void this.ctx.storage.put({ [opKey(this.seq)]: toBase64(update) });
    if (this.batches >= this.options.compactEvery) void this.compact();
  }

  /** Folds the batches into `doc`, then deletes them once `doc` is durable. */
  private async compact(): Promise<void> {
    if (this.compacting) return this.compacting;
    const run = (async () => {
      this.persist();
      if (!this.doc || this.batches === 0) return;
      const seq = this.seq;
      const storage = this.ctx.storage;
      await storage.put({ doc: { update: toBase64(Y.encodeStateAsUpdate(this.doc)), seq } satisfies StoredDoc });
      await storage.sync();
      const folded = [...(await storage.list<string>({ prefix: OP_PREFIX })).keys()].filter(
        (key) => Number(key.slice(OP_PREFIX.length)) <= seq,
      );
      if (folded.length > 0) await storage.delete(folded);
      this.batches = Math.max(0, this.seq - seq);
    })();
    this.compacting = run.finally(() => {
      this.compacting = null;
    });
    return this.compacting;
  }

  // ---- Sending ----

  private sendControl(socket: RoomSocket, message: ServerControl): void {
    socket.send(encodeControl(message));
  }

  /** `frame` to everyone who joined, except `except`. */
  private broadcast(frame: ArrayBuffer, except?: unknown): void {
    for (const [socket, client] of this.clients) {
      if (client.joined && socket !== except) socket.send(frame);
    }
  }

  /** Tells each person who else is here. */
  private sendPeers(): void {
    const everyone = [...this.clients.values()].map((client) => client.peer);
    for (const [socket, client] of this.clients) {
      this.sendControl(socket, { type: 'peers', peers: everyone.filter((peer) => peer.clientId !== client.peer.clientId) });
    }
  }
}
