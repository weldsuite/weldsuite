/**
 * In-memory stand-ins for what a PresentationRoom's host gives it (the
 * private bucket, the room's own storage and sockets), for tests under node.
 */

import { FrameAssembler, decodeServer } from '@weldsuite/collab';
import type { SlidesServerMessage } from '@weldsuite/slides-engine';

export class FakeBucket {
  readonly objects = new Map<string, Uint8Array>();
  readonly types = new Map<string, string | undefined>();

  put(key: string, body: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }): Promise<object | null> {
    this.objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body));
    this.types.set(key, options?.httpMetadata?.contentType);
    return Promise.resolve({ key });
  }

  get(key: string): Promise<{ body: ReadableStream } | null> {
    const bytes = this.objects.get(key);
    return Promise.resolve(bytes ? { body: new Blob([new Uint8Array(bytes)]).stream() } : null);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  text(key: string): string | null {
    const bytes = this.objects.get(key);
    return bytes ? new TextDecoder().decode(bytes) : null;
  }

  asBinding(): R2Bucket {
    return this as unknown as R2Bucket;
  }
}

/** Durable Object storage's key-value API, with values copied in and out like the real one. */
export class FakeStorage {
  readonly data = new Map<string, unknown>();
  alarm: number | null = null;

  get<T>(key: string): Promise<T | undefined> {
    return Promise.resolve(structuredClone(this.data.get(key)) as T | undefined);
  }

  put(keyOrEntries: string | Record<string, unknown>, value?: unknown): Promise<void> {
    const entries = typeof keyOrEntries === 'string' ? { [keyOrEntries]: value } : keyOrEntries;
    for (const [k, v] of Object.entries(entries)) this.data.set(k, structuredClone(v));
    return Promise.resolve();
  }

  delete(keys: string | string[]): Promise<number> {
    let count = 0;
    for (const k of Array.isArray(keys) ? keys : [keys]) if (this.data.delete(k)) count++;
    return Promise.resolve(count);
  }

  list<T>(options: { prefix?: string; end?: string } = {}): Promise<Map<string, T>> {
    const keys = [...this.data.keys()]
      .filter((k) => k.startsWith(options.prefix ?? '') && (options.end === undefined || k < options.end))
      .sort((a, b) => (a < b ? -1 : 1));
    return Promise.resolve(new Map(keys.map((k) => [k, structuredClone(this.data.get(k)) as T])));
  }

  getAlarm(): Promise<number | null> {
    return Promise.resolve(this.alarm);
  }

  setAlarm(at: number): Promise<void> {
    this.alarm = at;
    return Promise.resolve();
  }

  sync(): Promise<void> {
    return Promise.resolve();
  }
}

export class FakeSocket {
  readonly frames: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private attachment: unknown = null;

  send(frame: string): void {
    this.frames.push(frame);
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  /** Everything received so far, frames joined back into messages. */
  messages(): SlidesServerMessage[] {
    const assembler = new FrameAssembler();
    return this.frames
      .map((f) => assembler.accept(f))
      .filter((text): text is string => text !== null)
      .map((text) => decodeServer(text) as SlidesServerMessage);
  }

  asSocket(): WebSocket {
    return this as unknown as WebSocket;
  }
}

/** A room's `ctx`: storage and the sockets it holds. */
export function fakeObjectState(id = 'a'.repeat(64)) {
  const storage = new FakeStorage();
  const sockets: FakeSocket[] = [];
  const ctx = {
    id: { toString: () => id },
    storage,
    acceptWebSocket: (ws: FakeSocket) => sockets.push(ws),
    getWebSockets: () => [...sockets],
    waitUntil: () => undefined,
  } as unknown as DurableObjectState;
  return { ctx, storage, sockets };
}
