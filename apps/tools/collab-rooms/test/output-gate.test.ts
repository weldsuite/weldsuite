import { describe, expect, it, vi } from 'vitest';
import type { WebSocket as Ws } from 'ws';
import { HostedSocket, RoomNamespace, type RoomHost } from '../src/runtime/host';
import { MemoryObjectStore, type ObjectStore, type PutOptions } from '../src/runtime/objects';

/** An object store whose writes finish only when the test says so, as a slow S3 round trip would. */
class SlowStore implements ObjectStore {
  readonly inner = new MemoryObjectStore();
  private readonly waiting: { key: string; finish: () => void; fail: (error: Error) => void }[] = [];

  get(key: string) {
    return this.inner.get(key);
  }

  list(prefix: string) {
    return this.inner.list(prefix);
  }

  put(key: string, bytes: Uint8Array, options?: PutOptions): Promise<'ok' | 'exists'> {
    return new Promise((resolve, reject) =>
      this.waiting.push({ key, finish: () => void this.inner.put(key, bytes, options).then(resolve), fail: reject }),
    );
  }

  delete(key: string): Promise<void> {
    return new Promise((resolve, reject) => this.waiting.push({ key, finish: () => void this.inner.delete(key).then(resolve), fail: reject }));
  }

  /** Room keys with a write in flight. */
  get inFlight(): string[] {
    return this.waiting.map((w) => decodeURIComponent(w.key.slice(w.key.lastIndexOf('/') + 1)));
  }

  /** Finishes the write in flight to room key `key` (or fails it). */
  finish(key: string, error?: Error): void {
    const i = this.inFlight.indexOf(key);
    if (i < 0) throw new Error(`no write to ${key} in flight`);
    const [write] = this.waiting.splice(i, 1);
    if (error) write!.fail(error);
    else write!.finish();
  }
}

async function room(store: ObjectStore): Promise<RoomHost> {
  const namespace = new RoomNamespace({
    binding: 'TEST_ROOM',
    store,
    env: {},
    factory: () => ({ accept: async () => 'ok', webSocketMessage: async () => undefined, webSocketClose: async () => undefined }),
  });
  return namespace.host('room-1');
}

/** Lets the storage's and the outbox's promise chains run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function socket(host: RoomHost): { hosted: HostedSocket; received: string[] } {
  const received: string[] = [];
  const ws = { readyState: 1, OPEN: 1, send: (frame: string) => received.push(frame), on: () => undefined, close: () => undefined };
  const hosted = new HostedSocket(host);
  hosted.attach(ws as unknown as Ws);
  return { hosted, received };
}

describe('the output gate on Node', () => {
  it('holds a send for the writes issued before it, not for the ones after it', async () => {
    const store = new SlowStore();
    const host = await room(store);
    const sent: string[] = [];
    await host.storage.put('op:000000000001', { revision: 1 });
    host.gate(() => sent.push('ack 1'));
    await host.storage.put('op:000000000002', { revision: 2 });
    host.gate(() => sent.push('ack 2'));
    await settle();
    expect(sent).toEqual([]);

    store.finish('op:000000000001');
    await settle();
    // Revision 2 is still being written: before, the first ack waited for it too.
    expect(sent).toEqual(['ack 1']);

    store.finish('op:000000000002');
    await settle();
    expect(sent).toEqual(['ack 1', 'ack 2']);
  });

  it('keeps sending while one key is written again and again', async () => {
    const store = new SlowStore();
    const host = await room(store);
    const sent: number[] = [];
    await host.storage.put('busy', 0);
    // Each send is made while a write is in flight, and the next write is queued behind it: the storage is never quiet.
    for (let i = 1; i <= 4; i++) {
      host.gate(() => sent.push(i));
      await host.storage.put('busy', i);
      await settle();
      store.finish('busy');
      await settle();
    }
    expect(sent).toEqual([1, 2, 3, 4]);
    expect(store.inFlight).toEqual(['busy']);
  });

  it('holds nothing behind unconfirmed writes, and sends presence past the gate', async () => {
    const store = new SlowStore();
    const host = await room(store);
    const { hosted, received } = socket(host);
    await host.storage.put('lastEditor', 'alice', { allowUnconfirmed: true });
    await host.storage.delete(['op:000000000001'], { allowUnconfirmed: true });
    hosted.send('ack');
    await settle();
    expect(received).toEqual(['ack']);

    await host.storage.put('op:000000000002', { revision: 2 });
    hosted.send('op');
    hosted.sendUngated('presence');
    await settle();
    expect(received).toEqual(['ack', 'presence']);
    store.finish('op:000000000002');
    await settle();
    expect(received).toEqual(['ack', 'presence', 'op']);
  });

  it('drops the sends behind a write that failed, and keeps the outbox going', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = new SlowStore();
    const host = await room(store);
    const sent: string[] = [];
    await host.storage.put('op:000000000001', { revision: 1 });
    host.gate(() => sent.push('ack 1'));
    store.finish('op:000000000001', new Error('S3 is down'));
    await settle();
    expect(sent).toEqual([]);
    expect(host.storage.broken?.message).toBe('S3 is down');
    await expect(host.storage.written()).rejects.toThrow('S3 is down');
    vi.restoreAllMocks();
  });
});
