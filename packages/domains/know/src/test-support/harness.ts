/**
 * A room and its clients in one process: an in-memory storage, and socket
 * pairs that deliver in order, asynchronously, as a network would.
 */

import * as Y from 'yjs';
import { KnowConnection, SessionRefused, type KnowConnectionEvents, type SocketLike } from '../client/know-connection';
import { FRAGMENT, type AdmittedPeer, type KnowPeer } from '../protocol';
import { KnowRoom, type KnowRoomOptions, type RoomContext, type RoomSocket, type RoomStorage } from '../room/know-room';

/** Short enough for tests to fill and fold a few batches. */
export const TEST_ROOM_OPTIONS: KnowRoomOptions = { persistDelayMs: 10, compactEvery: 5 };

export class MemoryStorage implements RoomStorage {
  readonly data = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.data.get(key)) as T | undefined;
  }

  async put(entries: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(entries)) this.data.set(key, structuredClone(value));
  }

  async delete(keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) if (this.data.delete(key)) count++;
    return count;
  }

  async list<T>(options: { prefix: string }): Promise<Map<string, T>> {
    // Keys are unique, and storage lists them in code unit order.
    const keys = [...this.data.keys()].filter((key) => key.startsWith(options.prefix)).sort((a, b) => (a < b ? -1 : 1));
    return new Map(keys.map((key) => [key, structuredClone(this.data.get(key)) as T]));
  }

  async sync(): Promise<void> {
    // Every write above is durable at once.
  }
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** One socket, both ends. The room's messages for a socket are handled one at a time, as the host does. */
class Pair {
  readonly server: RoomSocket;
  readonly client: SocketLike;
  private toClient: Promise<void> = Promise.resolve();
  private toRoom: Promise<void> = Promise.resolve();
  private open = false;
  private closed = false;
  private readonly early: (string | ArrayBuffer)[] = [];

  constructor(private readonly room: () => KnowRoom) {
    this.server = {
      send: (frame) => {
        if (this.open) this.deliver(frame);
        else this.early.push(frame);
      },
      close: (code = 1000, reason = '') => this.shut(code, reason),
    };
    this.client = new ClientEnd(this);
  }

  /** The client end's `readyState`, as a WebSocket's. */
  get readyState(): number {
    if (this.closed) return 3;
    return this.open ? 1 : 0;
  }

  /** What the client end sends reaches the room in order, after a network hop. */
  fromClient(data: string | ArrayBuffer): void {
    if (this.closed) return;
    this.toRoom = this.toRoom.then(tick).then(() => (this.closed ? undefined : this.room().webSocketMessage(this.server, data)));
  }

  async accept(secret: string): Promise<void> {
    const outcome = await this.room().accept(this.server, secret);
    if (outcome !== 'ok') {
      this.shut(1006, outcome);
      return;
    }
    this.open = true;
    for (const frame of this.early.splice(0)) this.deliver(frame);
  }

  /** The network drops: both ends see the close, and nothing more is delivered. */
  drop(): void {
    this.shut(1006, '');
  }

  private deliver(frame: string | ArrayBuffer): void {
    this.toClient = this.toClient.then(tick).then(() => {
      if (!this.closed) this.client.onmessage?.({ data: frame });
    });
  }

  shut(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    const room = this.room();
    // Frames already sent arrive first, as over a socket.
    this.toClient = this.toClient.then(tick).then(() => this.client.onclose?.({ code, reason }));
    this.toRoom = this.toRoom.then(() => (this.open ? room.webSocketClose(this.server, code, reason) : undefined));
  }
}

/** The client end of a pair, as the browser's WebSocket. */
class ClientEnd implements SocketLike {
  binaryType = 'arraybuffer';
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;

  constructor(private readonly pair: Pair) {}

  get readyState(): number {
    return this.pair.readyState;
  }

  send(data: string | ArrayBuffer): void {
    this.pair.fromClient(data);
  }

  close(code = 1000, reason = ''): void {
    this.pair.shut(code, reason);
  }
}

export interface TestPerson extends Partial<AdmittedPeer> {
  userId: string;
}

export interface TestClient {
  connection: KnowConnection;
  peers: KnowPeer[];
  resets: number;
  refused: string | null;
  /** The socket in use now. */
  pair(): Pair | null;
  text(): string;
  /** Types `text` at the end of the first paragraph, as an editor would. */
  type(text: string): void;
}

/** A page with a stored body of one paragraph, `stored`. */
export class TestRoom {
  readonly storage = new MemoryStorage();
  room: KnowRoom;
  stored = 'Stored page';

  constructor() {
    this.room = this.make();
  }

  /** The room unloads and loads again from its storage (a pod restart). */
  reload(): void {
    this.room = this.make();
  }

  private make(): KnowRoom {
    const ctx: RoomContext = { id: { toString: () => 'a'.repeat(64) }, storage: this.storage, acceptWebSocket: () => undefined };
    return new KnowRoom(ctx, {}, TEST_ROOM_OPTIONS);
  }

  join(person: TestPerson, events: KnowConnectionEvents = {}): TestClient {
    let current: Pair | null = null;
    const client: TestClient = {
      connection: null as unknown as KnowConnection,
      peers: [],
      resets: 0,
      refused: null,
      pair: () => current,
      text: () => textOf(client.connection.fragment),
      type: (text) => {
        const paragraph = client.connection.fragment.get(0) as Y.XmlElement;
        const node = paragraph.get(0) as Y.XmlText;
        node.insert(node.length, text);
      },
    };
    client.connection = new KnowConnection({
      openSession: async () => {
        if (person.userId === 'gone') throw new SessionRefused('gone');
        return this.room.admit({
          workspaceId: 'ws_1',
          pageId: 'kpg_1',
          name: person.userId,
          picture: null,
          color: '#2563eb',
          canEdit: true,
          ...person,
        });
      },
      seed: async () => seedUpdate(this.stored),
      createSocket: (url) => {
        const pair = new Pair(() => this.room);
        current = pair;
        void pair.accept(url.split('.')[1] ?? '');
        return pair.client;
      },
      events: {
        ...events,
        onPeers: (peers) => {
          client.peers = peers;
          events.onPeers?.(peers);
        },
        onReset: () => {
          client.resets += 1;
          events.onReset?.();
        },
        onRefused: (reason) => {
          client.refused = reason;
          events.onRefused?.(reason);
        },
      },
    });
    client.connection.start();
    return client;
  }
}

/** A document of one paragraph holding `text`, as BlockNote's `blocksToYDoc` would make it (simplified). */
export function seedUpdate(text: string): Uint8Array {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(FRAGMENT).insert(0, [paragraph]);
  return Y.encodeStateAsUpdate(doc);
}

export function textOf(fragment: Y.XmlFragment): string {
  return fragment
    .toArray()
    .map((node) => (node instanceof Y.XmlElement ? node.toArray().map((child) => (child instanceof Y.XmlText ? child.toString() : '')).join('') : ''))
    .join('\n');
}

/** Resolves once `check` holds, or rejects after `ms`. */
export async function until(check: () => boolean, ms = 2_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
