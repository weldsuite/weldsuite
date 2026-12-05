/**
 * WeldSlides as a document for @weldsuite/collab: the presentation is the
 * state, a presentation snapshot the snapshot, and the ops are the engine's
 * own. The PresentationRoom on collab-rooms wraps the room; the editor runs
 * the client.
 */

import {
  CollabClient,
  RoomCore,
  type ClientMessage,
  type CollabClientOptions,
  type CommittedOp,
  type OtAdapter,
  type Peer,
  type RoomOptions,
  type ServerMessage,
} from '@weldsuite/collab';
import { Presentation, type PresentationSnapshot } from '../model/presentation';
import { isId } from '../model/schema';
import { applyOp } from '../ops/apply';
import { composeSets } from '../ops/compose';
import { isWellFormedOp } from '../ops/shape';
import { transform } from '../ops/transform';
import { batch, normalize, unbatch, type Op } from '../ops/types';
import { validateOp } from '../ops/validate';

/** Where someone is in the presentation, shown to everyone else. Never persisted. */
export interface SlidesPresence {
  /** The slide (or layout or master) they have open. */
  slide?: string | null;
  /** Selected node ids (elements, or slides in the slide list). */
  selection?: string[];
  /** The element whose text they are editing, or a slide's notes (`n:<slide>`). */
  editing?: string | null;
  /** Caret and selection end in the story they are editing. */
  caret?: [number, number] | null;
  /** Pointer position on the open slide, in points. */
  cursor?: [number, number] | null;
  /** Who they are following. */
  following?: string | null;
  /** Presenting: the show id, so the others can watch along. */
  presenting?: string | null;
}

export type SlidesAdapter = OtAdapter<Presentation, Op, PresentationSnapshot, SlidesPresence>;

export function slidesAdapter(): SlidesAdapter {
  return {
    load: (snapshot) => Presentation.fromSnapshot(snapshot),
    snapshot: (p) => p.toSnapshot(),
    apply: (p, op) => applyOp(p, op),
    transform: (a, b, aWins) => transform(a, b, aWins),
    normalize: (op) => normalize(op),
    batch: (ops) => batch(ops),
    unbatch: (op) => unbatch(op),
    compose: (first, second) => composeSets(first, second),
    isWellFormedOp: (v): v is Op => isWellFormedOp(v),
    validate: (p, op) => validateOp(p, op),
    isPresence,
  };
}

export type SlidesRoomOptions = RoomOptions<Op, Presentation, SlidesPresence>;
export type SlidesClientOptions = CollabClientOptions<Presentation, Op, SlidesPresence>;
export type SlidesRoomCore = RoomCore<Presentation, Op, PresentationSnapshot, SlidesPresence>;
export type SlidesClient = CollabClient<Presentation, Op, PresentationSnapshot, SlidesPresence>;

export function createSlidesRoom(snapshot: PresentationSnapshot, revision: number, options: SlidesRoomOptions = {}): SlidesRoomCore {
  return new RoomCore(slidesAdapter(), snapshot, revision, options);
}

export function restoreSlidesRoom(
  snapshot: PresentationSnapshot,
  snapshotRevision: number,
  ops: CommittedOp<Op>[],
  options: SlidesRoomOptions = {},
): SlidesRoomCore {
  return RoomCore.restore(slidesAdapter(), snapshot, snapshotRevision, ops, options);
}

export function createSlidesClient(options: SlidesClientOptions): SlidesClient {
  return new CollabClient(slidesAdapter(), options);
}

const PRESENCE_KEYS = new Set(['slide', 'selection', 'editing', 'caret', 'cursor', 'following', 'presenting']);

function isNum(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e8;
}

function isPair(v: unknown): boolean {
  return Array.isArray(v) && v.length === 2 && v.every(isNum);
}

function isShortString(v: unknown): boolean {
  return typeof v === 'string' && v.length > 0 && v.length <= 128;
}

function nullOr(v: unknown, check: (v: unknown) => boolean): boolean {
  return v === undefined || v === null || check(v);
}

function isPresence(v: unknown): v is SlidesPresence {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!PRESENCE_KEYS.has(k)) return false;
  return (
    nullOr(p.slide, isId) &&
    (p.selection === undefined || (Array.isArray(p.selection) && p.selection.length <= 2000 && p.selection.every(isId))) &&
    nullOr(p.editing, (e) => isId(e) || (typeof e === 'string' && e.startsWith('n:') && isId(e.slice(2)))) &&
    nullOr(p.caret, isPair) &&
    nullOr(p.cursor, isPair) &&
    nullOr(p.following, isShortString) &&
    nullOr(p.presenting, isId)
  );
}

export type SlidesPeer = Peer<SlidesPresence>;
export type SlidesClientMessage = ClientMessage<Op, SlidesPresence>;
export type SlidesServerMessage = ServerMessage<Op, PresentationSnapshot, SlidesPresence>;
export type SlidesCommittedOp = CommittedOp<Op>;
