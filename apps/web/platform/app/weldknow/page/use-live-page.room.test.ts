/**
 * Two tabs on one page, end to end in one process: the real `useLivePage`
 * hooks, the real `KnowRoom`, and a stand-in for the browser WebSocket that
 * carries the frames between them as the server's proxy would.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import { KnowRoom, type RoomSocket, type RoomStorage } from '@weldsuite/know-domain/room/know-room';
import type { LivePageEvents } from './use-live-page';
import { useLivePage } from './use-live-page';

class MemoryStorage implements RoomStorage {
  readonly data = new Map<string, unknown>();
  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async put(entries: Record<string, unknown>) {
    for (const [key, value] of Object.entries(entries)) this.data.set(key, structuredClone(value));
  }
  async delete(keys: string[]) {
    return keys.filter((key) => this.data.delete(key)).length;
  }
  async list<T>({ prefix }: { prefix: string }) {
    const keys = [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort((a, b) => (a < b ? -1 : 1));
    return new Map(keys.map((key) => [key, structuredClone(this.data.get(key)) as T]));
  }
  async sync() {}
}

let room: KnowRoom;
let who = { userId: 'user_ada', name: 'Ada' };
const stored = [{ id: 'blk_1', type: 'paragraph', content: [{ type: 'text', text: 'Stored page', styles: {} }], children: [] }];

vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://api.test' }));
vi.mock('@/lib/api/use-app-api', () => {
  const client = {
    // POST /knowledge/pages/:id/session, as the Rust route answers it.
    post: async () => {
      const ticket = await room.admit({
        workspaceId: 'ws_1',
        pageId: 'kpag_1',
        ...who,
        picture: null,
        color: '#2563eb',
        canEdit: true,
      });
      return { data: { ticket, canEdit: true, color: '#2563eb' } };
    },
    get: async () => ({ data: { contentJson: stored } }),
  };
  const getClient = async () => client;
  return { useAppApiClient: () => ({ getClient }) };
});

/** The browser WebSocket, wired to the room in this process. */
class RoomWebSocket {
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  private toRoom = Promise.resolve();
  private toClient = Promise.resolve();
  /** What the room sends while it accepts the socket, delivered once it is open (as the host holds them). */
  private early: (string | ArrayBuffer)[] | null = [];
  private readonly server: RoomSocket;

  constructor(url: string) {
    expect(url.startsWith('wss://api.test/api/knowledge/connect?ticket=')).toBe(true);
    const ticket = decodeURIComponent(url.split('ticket=')[1] ?? '');
    this.server = {
      send: (frame) => (this.early ? this.early.push(frame) : this.deliver(frame)),
      close: (code = 1000, reason = '') => this.shut(code, reason),
    };
    void room.accept(this.server, ticket.split('.')[1] ?? null).then((outcome) => {
      if (outcome !== 'ok') return this.shut(1006, outcome);
      this.readyState = 1;
      this.onopen?.({});
      const early = this.early ?? [];
      this.early = null;
      for (const frame of early) this.deliver(frame);
    });
  }

  private deliver(frame: string | ArrayBuffer) {
    this.toClient = this.toClient.then(() => {
      if (this.readyState === 1) this.onmessage?.({ data: frame });
    });
  }

  send(data: string | ArrayBuffer) {
    this.toRoom = this.toRoom.then(() => room.webSocketMessage(this.server, data));
  }

  close(code = 1000, reason = '') {
    this.shut(code, reason);
  }

  private shut(code: number, reason: string) {
    if (this.readyState === 3) return;
    const wasOpen = this.readyState === 1;
    this.readyState = 3;
    this.toClient = this.toClient.then(() => this.onclose?.({ code, reason }));
    if (wasOpen) this.toRoom = this.toRoom.then(() => room.webSocketClose(this.server, code, reason));
  }
}

function tab(person: { userId: string; name: string }) {
  const events: LivePageEvents = { onChange: vi.fn(), onReset: vi.fn() };
  who = person;
  const hook = renderHook(() => useLivePage('kpag_1', true, events));
  return { hook, events, state: () => hook.result.current };
}

function textOf(fragment: Y.XmlFragment): string {
  const paragraph = fragment.get(0) as Y.XmlElement | undefined;
  // BlockNote wraps each block: blockGroup > blockContainer > paragraph > text.
  return paragraph ? paragraph.toDOM().textContent ?? '' : '';
}

/** Types at the end of the first paragraph, as the editor would (a local transaction). */
function type(fragment: Y.XmlFragment, text: string) {
  const walker = fragment.createTreeWalker((node) => node instanceof Y.XmlText);
  const node = walker.next().value as Y.XmlText;
  fragment.doc!.transact(() => node.insert(node.length, text), 'editor');
}

describe('useLivePage against a KnowRoom', () => {
  beforeEach(() => {
    room = new KnowRoom(
      { id: { toString: () => 'a'.repeat(64) }, storage: new MemoryStorage(), acceptWebSocket: () => undefined },
      {},
      { persistDelayMs: 10, compactEvery: 5 },
    );
    vi.stubGlobal('WebSocket', RoomWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('seeds the room from the stored page, relays edits to the other tab, and saves only where they were made', async () => {
    const ada = tab({ userId: 'user_ada', name: 'Ada' });
    await waitFor(() => expect(ada.state()?.synced).toBe(true));
    expect(ada.state()?.canEdit).toBe(true);
    expect(textOf(ada.state()!.connection.fragment)).toBe('Stored page');

    const grace = tab({ userId: 'user_grace', name: 'Grace' });
    await waitFor(() => expect(grace.state()?.synced).toBe(true));
    expect(textOf(grace.state()!.connection.fragment)).toBe('Stored page');
    await waitFor(() => expect(ada.state()?.peers.map((peer) => peer.name)).toEqual(['Grace']));
    expect(grace.state()?.peers.map((peer) => peer.name)).toEqual(['Ada']);

    act(() => type(ada.state()!.connection.fragment, ' by Ada'));
    await waitFor(() => expect(textOf(grace.state()!.connection.fragment)).toBe('Stored page by Ada'));
    // Ada typed it, so Ada's tab saves the page; Grace's only received it.
    expect(ada.events.onChange).toHaveBeenCalled();
    expect(grace.events.onChange).not.toHaveBeenCalled();

    ada.hook.unmount();
    await waitFor(() => expect(grace.state()?.peers).toEqual([]));
    grace.hook.unmount();
  });

  it('opens a new document after the page was replaced', async () => {
    const ada = tab({ userId: 'user_ada', name: 'Ada' });
    await waitFor(() => expect(ada.state()?.synced).toBe(true));
    const first = ada.state()!.connection;

    await act(() => room.reset());
    await waitFor(() => expect(ada.events.onReset).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(ada.state()?.connection).not.toBe(first));
    await waitFor(() => expect(ada.state()?.synced).toBe(true));
    expect(textOf(ada.state()!.connection.fragment)).toBe('Stored page');
    ada.hook.unmount();
  });
});
