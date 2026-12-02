/**
 * A Durable Object's `ctx.storage` on Node: the values live in memory (read
 * and listed from there, as the runtime serves them from its cache), and
 * every write goes through to the object store, one object per key under the
 * room's prefix, JSON encoded.
 *
 * - Writes to one key are applied in order, and a write still queued behind
 *   another for the same key is replaced by the newer value (it counts as
 *   durable once that newer value is).
 * - Output gate: `gate()` settles once every write issued so far is durable,
 *   and the room host holds each socket send behind the gate taken when it
 *   was sent, as the runtime's output gate holds a Durable Object's. Writes
 *   issued after a send never hold it back: under a steady stream of edits
 *   the storage is never quiet, and waiting for that stalled every message
 *   in the room. A write made with `allowUnconfirmed` (the runtime's option)
 *   holds no send at all.
 * - `written()` settles once nothing is being written (shutdown, tests).
 * - Logged ops (`op:…`) are written create-only. Finding one taken means
 *   another pod committed that revision of this room (the pod set changed
 *   under it): the storage is broken, and the host drops the room so it
 *   reloads from the store instead of forking the document.
 * - Tickets (`ticket:…`) are kept in memory only: single use, a minute long,
 *   redeemed on the pod that issued them.
 */

import type { ObjectStore } from './objects';

const EPHEMERAL = 'ticket:';
const CREATE_ONLY = 'op:';
const DELETE = Symbol('delete');

/** The runtime's write options; only `allowUnconfirmed` means anything here. */
export interface WriteOptions {
  /** The write holds no socket send (nothing a client is told depends on it). */
  allowUnconfirmed?: boolean;
}

/** One write issued: settles once its value, or a newer one for the same key, is durable. */
interface Write {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** What a key's next object-store call is, and the writes waiting for it. */
interface Queued {
  value: { value: unknown } | typeof DELETE;
  writes: Write[];
}

export interface ListOptions {
  prefix?: string;
  start?: string;
  startAfter?: string;
  end?: string;
  limit?: number;
  reverse?: boolean;
}

export class RoomStorage {
  private readonly data = new Map<string, unknown>();
  private readonly queued = new Map<string, Queued>();
  private readonly draining = new Set<string>();
  /** Writes not durable yet. */
  private readonly unsettled = new Set<Write>();
  /** The ones among them that hold socket sends. */
  private readonly gating = new Set<Write>();
  private alarmAt: number | null = null;
  /** Set once a write failed: the room must be dropped and reloaded. */
  broken: Error | null = null;
  onBroken: (error: Error) => void = () => {};
  onAlarm: (at: number | null) => void = () => {};

  constructor(
    private readonly store: ObjectStore | null,
    private readonly prefix: string,
  ) {}

  /** Reads every value the room stored. */
  async load(): Promise<void> {
    if (!this.store) return;
    const keys = await this.store.list(this.prefix);
    const values = await mapLimit(keys, 16, async (key) => {
      const object = await this.store!.get(key);
      return [key.slice(this.prefix.length), object] as const;
    });
    for (const [key, object] of values) {
      if (object) this.data.set(decodeURIComponent(key), JSON.parse(new TextDecoder().decode(object.bytes)) as unknown);
    }
  }

  /**
   * The output gate for a send made now: settles once every write issued so
   * far that holds sends is durable, rejects when one failed. Null when none
   * is pending (the send need not wait).
   */
  gate(): Promise<void> | null {
    if (this.broken) return Promise.reject(this.broken);
    return this.gating.size > 0 ? settleAll(this.gating) : null;
  }

  /** Settles when nothing is being written any more; throws once the storage broke. */
  async written(): Promise<void> {
    while (this.unsettled.size > 0) await settleAll(this.unsettled).catch(() => undefined);
    if (this.broken) throw this.broken;
  }

  get pending(): boolean {
    return this.unsettled.size > 0;
  }

  get alarm(): number | null {
    return this.alarmAt;
  }

  // ---- Durable Object storage API ----

  async get<T>(key: string | string[]): Promise<T | undefined | Map<string, T>> {
    if (Array.isArray(key)) {
      const out = new Map<string, T>();
      for (const k of key) if (this.data.has(k)) out.set(k, structuredClone(this.data.get(k)) as T);
      return out;
    }
    return structuredClone(this.data.get(key)) as T | undefined;
  }

  async put(keyOrEntries: string | Record<string, unknown>, valueOrOptions?: unknown, options?: WriteOptions): Promise<void> {
    const single = typeof keyOrEntries === 'string';
    const entries = single ? { [keyOrEntries]: valueOrOptions } : keyOrEntries;
    const opts = (single ? options : (valueOrOptions as WriteOptions | undefined)) ?? {};
    for (const [key, v] of Object.entries(entries)) {
      this.data.set(key, structuredClone(v));
      if (!key.startsWith(EPHEMERAL)) this.schedule(key, { value: v }, opts);
    }
  }

  async delete(keys: string | string[], options: WriteOptions = {}): Promise<boolean | number> {
    let count = 0;
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      if (this.data.delete(key)) count++;
      if (!key.startsWith(EPHEMERAL)) this.schedule(key, DELETE, options);
    }
    return Array.isArray(keys) ? count : count > 0;
  }

  async deleteAll(): Promise<void> {
    await this.delete([...this.data.keys()]);
  }

  async list<T>(options: ListOptions = {}): Promise<Map<string, T>> {
    let keys = [...this.data.keys()]
      .filter(
        (k) =>
          k.startsWith(options.prefix ?? '') &&
          (options.start === undefined || k >= options.start) &&
          (options.startAfter === undefined || k > options.startAfter) &&
          (options.end === undefined || k < options.end),
      )
      // Code-unit order, as Durable Object storage lists keys.
      .sort();
    if (options.reverse) keys.reverse();
    if (options.limit !== undefined) keys = keys.slice(0, options.limit);
    return new Map(keys.map((k) => [k, structuredClone(this.data.get(k)) as T]));
  }

  async getAlarm(): Promise<number | null> {
    return this.alarmAt;
  }

  async setAlarm(at: number | Date): Promise<void> {
    this.alarmAt = typeof at === 'number' ? at : at.getTime();
    this.onAlarm(this.alarmAt);
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
    this.onAlarm(null);
  }

  /** The alarm went off: it is cleared before the handler runs, as on Cloudflare. */
  clearAlarmForRun(): void {
    this.alarmAt = null;
  }

  /** Restores an alarm read from the alarm index when the room loads. */
  restoreAlarm(at: number | null): void {
    this.alarmAt = at;
  }

  /** Settles once every write issued so far is durable (later ones are not waited for); throws once the storage broke. */
  async sync(): Promise<void> {
    if (this.unsettled.size > 0) await settleAll(this.unsettled);
    if (this.broken) throw this.broken;
  }

  async transaction<T>(fn: (txn: RoomStorage) => Promise<T>): Promise<T> {
    return fn(this);
  }

  // ---- Write-through ----

  private schedule(key: string, value: Queued['value'], options: WriteOptions): void {
    if (!this.store) return;
    const write = this.track(!options.allowUnconfirmed);
    const queued = this.queued.get(key);
    if (queued) {
      // Replaced before it was written: the older value's writes are done when this one is.
      queued.value = value;
      queued.writes.push(write);
    } else {
      this.queued.set(key, { value, writes: [write] });
    }
    if (this.draining.has(key)) return;
    this.draining.add(key);
    void this.drain(key)
      .catch((error: unknown) => {
        const err = error instanceof Error ? error : new Error(String(error));
        // Whatever was still queued for this key is never written now.
        for (const w of this.queued.get(key)?.writes ?? []) w.reject(err);
        this.queued.delete(key);
        if (!this.broken) {
          this.broken = err;
          this.onBroken(err);
        }
      })
      .finally(() => this.draining.delete(key));
  }

  private track(gates: boolean): Write {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const write: Write = { promise, resolve, reject };
    this.unsettled.add(write);
    if (gates) this.gating.add(write);
    const settle = () => {
      this.unsettled.delete(write);
      this.gating.delete(write);
    };
    // Handled here, so a failed write nobody waits for is not an unhandled rejection.
    promise.then(settle, settle);
    return write;
  }

  private async drain(key: string): Promise<void> {
    for (let next = this.queued.get(key); next !== undefined; next = this.queued.get(key)) {
      this.queued.delete(key);
      try {
        await this.writeThrough(key, next.value);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        for (const w of next.writes) w.reject(err);
        throw err;
      }
      for (const w of next.writes) w.resolve();
    }
  }

  /** One object-store call: `key`'s value, or its deletion. */
  private async writeThrough(key: string, value: Queued['value']): Promise<void> {
    const objectKey = `${this.prefix}${encodeURIComponent(key)}`;
    if (value === DELETE) {
      await this.store!.delete(objectKey);
      return;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(value.value));
    const createOnly = key.startsWith(CREATE_ONLY);
    if ((await this.store!.put(objectKey, bytes, { contentType: 'application/json', createOnly })) === 'exists') {
      throw new Error(`Another pod committed ${key} of this room`);
    }
  }
}

/** Settles once every write in `writes` (as it is now) is durable; rejects with the first that failed. */
function settleAll(writes: Set<Write>): Promise<void> {
  return Promise.all([...writes].map((w) => w.promise)).then(() => undefined);
}

/** `fn` over `items`, at most `limit` at a time, results in order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
