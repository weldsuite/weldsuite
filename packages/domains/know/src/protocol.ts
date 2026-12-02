/**
 * The wire protocol of a WeldKnow page room (ADR KNOW-005).
 *
 * Binary frames are y-websocket's messages: a varuint tag, then a
 * `y-protocols/sync` message (`MESSAGE_SYNC`) or an awareness update
 * (`MESSAGE_AWARENESS`). JSON text frames carry what Yjs does not: who may
 * edit, who seeds an empty room from the stored page, who else is here, and a
 * reset when the page was replaced from outside the room.
 *
 * The conversation, in order:
 *
 *   1. The room sends `welcome`. A room that has its document (`epoch` set)
 *      is joined at once. An empty room asks one editor to `seed` it from the
 *      stored page (`contentJson`); the others wait for `seeded`.
 *   2. Joining is a sync step 1 from the client; the room answers with
 *      step 2 (the document) and its own step 1, and from then on relays
 *      every update and awareness change to the others who joined.
 *   3. The seeder sends the seed as an update, then `seeded`. The room gives
 *      the document an epoch and tells everyone waiting.
 *
 * An epoch names one lineage of the document. A client whose document comes
 * from another epoch (it was offline while the page was restored) must start
 * over instead of syncing, or it would merge the old page back in.
 */

import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/** Binary frame tags, as y-websocket numbers them. */
export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;

/** The `Y.XmlFragment` BlockNote edits (its own default name). */
export const FRAGMENT = 'document-store';

/** The page was replaced from outside the room: load the stored page again. */
export const CLOSE_RESET = 4000;
/** What this person may do changed (the page was locked): ask for a new ticket and come back. */
export const CLOSE_REJOIN = 4001;

/** Someone in the room, as the session route admitted them. */
export interface KnowPeer {
  /** This connection: one person with two tabs is two clients. */
  clientId: string;
  userId: string;
  name: string;
  picture: string | null;
  color: string;
  canEdit: boolean;
}

/** Who the session route lets in: the peer without its connection's id. */
export type AdmittedPeer = Omit<KnowPeer, 'clientId'>;

/** Room → client. */
export type ServerControl =
  | { type: 'welcome'; clientId: string; canEdit: boolean; epoch: string | null; seed: boolean }
  /** The seeder left before seeding: this client seeds instead. */
  | { type: 'seed' }
  /** The room has its document now. */
  | { type: 'seeded'; epoch: string }
  /** Everyone else in the room. */
  | { type: 'peers'; peers: KnowPeer[] }
  /** The page was replaced; the socket closes with `CLOSE_RESET`. */
  | { type: 'reset' };

/** Client → room. */
export type ClientControl = { type: 'seeded' } | { type: 'ping' };

export function encodeControl(message: ServerControl | ClientControl): string {
  return JSON.stringify(message);
}

/** A control message from text, or null when it is not one of `types`. */
export function decodeControl<T extends { type: string }>(text: string, types: readonly T['type'][]): T | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === 'object' && types.includes((value as { type?: unknown }).type as T['type'])) {
      return value as T;
    }
  } catch {
    // Not JSON: ignored.
  }
  return null;
}

export const SERVER_CONTROLS = ['welcome', 'seed', 'seeded', 'peers', 'reset'] as const;
export const CLIENT_CONTROLS = ['seeded', 'ping'] as const;

/** One client's entry in an awareness update. `state` null means it left. */
export interface AwarenessEntry {
  clientID: number;
  clock: number;
  state: Record<string, unknown> | null;
}

/** The entries of an awareness update (`y-protocols/awareness` `encodeAwarenessUpdate`'s format). */
export function decodeAwareness(update: Uint8Array): AwarenessEntry[] {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  const entries: AwarenessEntry[] = [];
  for (let i = 0; i < count; i++) {
    const clientID = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const parsed = JSON.parse(decoding.readVarString(decoder)) as unknown;
    entries.push({ clientID, clock, state: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null });
  }
  return entries;
}

export function encodeAwareness(entries: readonly AwarenessEntry[]): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  for (const entry of entries) {
    encoding.writeVarUint(encoder, entry.clientID);
    encoding.writeVarUint(encoder, entry.clock);
    encoding.writeVarString(encoder, JSON.stringify(entry.state));
  }
  return encoding.toUint8Array(encoder);
}

/** An awareness update as a frame. */
export function awarenessFrame(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(encoder, update);
  return encoding.toUint8Array(encoder);
}

/** A frame for a socket: its own `ArrayBuffer`, exactly the frame's bytes. */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCodePoint(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.codePointAt(i) ?? 0;
  return bytes;
}
