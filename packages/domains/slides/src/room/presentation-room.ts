/**
 * PresentationRoom: one room per deck (named `${workspaceId}:${presentationId}`),
 * the single place a deck's edits are ordered. collab-rooms serves it as the
 * `SLIDE_ROOM` binding (slides-interface: SLIDE_ROOM).
 *
 * Sockets, the op log, checkpoints (every 200 ops, 30 s after an edit and
 * when the last person leaves) and version restores are `CollabRoom` from
 * @weldsuite/collab, run on the slides engine's adapter, as for the docs and
 * board rooms. This class adds what is particular to decks:
 *
 *   - Checkpoints and versions are `{ revision, presentation }` objects in
 *     the private bucket (snapshot.ts). The tenant DB's `presentations` row
 *     records each checkpoint, and a `presentation.updated` entity event
 *     reports the change.
 *   - After each checkpoint (and restore) the first shown slide is drawn as
 *     the deck's thumbnail (`thumbnail.svg` next to the checkpoint, recorded
 *     in `presentations.thumbnail_key`), and a deck published with "update
 *     automatically" gets its audience snapshot rewritten
 *     (services/publications.ts). `refreshPublication` does the latter on
 *     demand, for the publish route.
 *   - Server writes (`applyOps`): an op made on the server (AI, WeldAgent,
 *     a deck spec) is committed like a client's and sent to everyone
 *     connected, so nobody races a checkpoint.
 *   - Commenters (`canComment` without `canEdit`) may only commit comment
 *     pins (comment-access.ts).
 *
 * The class is abstract over its tenant database: collab-rooms subclasses
 * it with `tenantDb`, which opens the workspace's database on Kubernetes.
 */

import { CollabRoom, type AdmittedPeer, type AutoVersion, type CheckpointRecord, type RestoreOutcome, type VersionRestore } from '@weldsuite/collab/durable-room';
import type { CommittedOp, RoomOptions } from '@weldsuite/collab';
import {
  Presentation,
  deckText,
  newPresentation,
  renderSlideSvg,
  restoreSlidesRoom,
  slidesAdapter,
  type Op,
  type PresentationSnapshot,
  type SlidesPresence,
  type SlidesRoomCore,
} from '@weldsuite/slides-engine';
import { publishEntityEventRaw, type EntityEventPublisherEnv } from '@weldsuite/entity-events';
import type { TenantDb } from '@weldsuite/db/lib/any-db';
import { checkpointEventData, recordCheckpoint, recordThumbnail } from '../services/presentations';
import { audienceKeyFor, audienceObject, getPublication, writeAudience } from '../services/publications';
import { insertVersion, versionKeyFor } from '../services/versions';
import { readSnapshot, writeSnapshot, writeThumbnail } from './snapshot';
import { isCommentersOp } from './comment-access';

export { replyCode } from '@weldsuite/collab/durable-room';
export type { LiveSnapshot, RestoreOutcome, SavedVersion } from '@weldsuite/collab/durable-room';

/** The bindings a room reads, whichever host runs it. */
export interface PresentationRoomEnv extends EntityEventPublisherEnv {
  /** Checkpoints, versions, thumbnails and audience snapshots (private bucket, `workspaces/<ws>/presentations/<id>/…`). */
  PRIVATE_STORAGE: R2Bucket;
}

/** Which deck a room holds, and where its checkpoint is. */
export interface RoomMeta {
  /** `workspaces.id` (`ws_…`). */
  workspaceId: string;
  presentationId: string;
  snapshotKey: string;
}

/**
 * What the session route tells the room: which deck it is, and who is
 * coming in (`canComment`: may add comment pins without editing, ignored
 * when `canEdit`).
 */
export interface Admission extends RoomMeta, AdmittedPeer {
  picture: string | null;
  canComment: boolean;
}

export interface RestoreRequest extends VersionRestore {
  presentation: RoomMeta;
}

/** What a server write did. `refused` says why it was not committed. */
export interface ServerWriteResult {
  revision: number;
  committed: boolean;
  refused?: string;
}

/** Width of the thumbnail, pixels. */
export const THUMBNAIL_WIDTH = 480;

/** Shape checks only (ops and presence from a browser): the deck does not matter here. */
const shapeChecks = slidesAdapter();

export abstract class PresentationRoom<E extends PresentationRoomEnv = PresentationRoomEnv> extends CollabRoom<
  E,
  RoomMeta,
  Presentation,
  Op,
  PresentationSnapshot,
  SlidesPresence
> {
  protected readonly logPrefix = '[slides/room]';
  protected readonly noun = 'presentation';
  protected readonly shapeChecks = shapeChecks;
  /** The thumbnail last written, so an unchanged first slide is not written again. */
  private thumbnailSvg: string | null = null;

  /** The tenant database of `workspaceId`. */
  protected abstract tenantDb(workspaceId: string): Promise<TenantDb>;

  /** Registers a ticket for one connection (RPC from the session route). */
  async admit(admission: Admission): Promise<string> {
    const { workspaceId, presentationId, snapshotKey, ...peer } = admission;
    return this.issueTicket({ workspaceId, presentationId, snapshotKey }, peer);
  }

  /** Replaces the deck with a saved version (RPC from the restore route; see `restoreTo`). */
  async restoreVersion(req: RestoreRequest): Promise<RestoreOutcome> {
    return this.restoreTo(req.presentation, req);
  }

  /** The deck as plain text with speaker notes (search, AI, agents). */
  async plainText(meta: RoomMeta): Promise<string> {
    const room = await this.roomFor(meta);
    return deckText(room.state, { notes: true, hidden: true });
  }

  /**
   * Commits an op made on the server, as `userId`, against the current
   * revision, and sends it to everyone connected (RPC from the AI, agent and
   * spec routes). Callers build the op on a fresh `snapshot()`.
   */
  async applyOps(meta: RoomMeta, op: Op, userId: string): Promise<ServerWriteResult> {
    const room = await this.roomFor(meta);
    const result = this.commitServerOp(room, op, `server:${userId}`, userId);
    if (room.needsReload) return { revision: room.revision, committed: false, refused: result.refused ?? 'the op failed to apply' };
    return { revision: room.revision, committed: !!result.committed, ...(result.refused ? { refused: result.refused } : {}) };
  }

  /**
   * Writes the audience snapshot of the deck as it is now to its
   * publication's key (RPC from the publish route). Null when the deck is
   * not published.
   */
  async refreshPublication(meta: RoomMeta): Promise<{ revision: number } | null> {
    const room = await this.roomFor(meta);
    const db = await this.tenantDb(meta.workspaceId);
    const publication = await getPublication(db, meta.presentationId);
    if (!publication) return null;
    const revision = room.revision;
    await writeAudience(this.env.PRIVATE_STORAGE, publication.snapshotKey ?? audienceKeyFor(meta.snapshotKey), audienceObject(room.state.toSnapshot(), revision));
    return { revision };
  }

  // ---- The deck ----

  protected createRoom(
    snapshot: PresentationSnapshot,
    revision: number,
    ops: CommittedOp<Op>[],
    options: RoomOptions<Op, Presentation, SlidesPresence>,
  ): SlidesRoomCore {
    return restoreSlidesRoom(snapshot, revision, ops, options);
  }

  /** A deck with no checkpoint at all (never the case for one the routes created): the default design and a title slide. */
  protected emptySnapshot(): PresentationSnapshot {
    return newPresentation().toSnapshot();
  }

  protected snapshotOf(room: SlidesRoomCore): PresentationSnapshot {
    return room.state.toSnapshot();
  }

  /** What the engine makes of a saved version. */
  protected restoredFrom(version: PresentationSnapshot): PresentationSnapshot {
    return Presentation.fromSnapshot(version).toSnapshot();
  }

  protected accessRules(): Pick<RoomOptions<Op, Presentation, SlidesPresence>, 'mayComment' | 'mayCommit'> {
    return { mayComment: (op, peer, p) => isCommentersOp(op, peer.userId, p) };
  }

  /** After a checkpoint or a restore: the thumbnail, and the publication when it follows the deck. */
  protected async afterCheckpoint(room: SlidesRoomCore, meta: RoomMeta): Promise<void> {
    const snapshot = room.state.toSnapshot();
    const revision = room.revision;
    await this.drawThumbnail(room.state, meta).catch((err) => console.error(`${this.logPrefix} thumbnail failed:`, err));
    await this.followPublication(snapshot, revision, meta).catch((err) => console.error(`${this.logPrefix} updating the publication failed:`, err));
  }

  /** The first shown slide as a small SVG next to the checkpoint, for the home page and WeldDrive. */
  private async drawThumbnail(p: Presentation, meta: RoomMeta): Promise<void> {
    const first = p.slides()[0]?.id;
    const svg = renderSlideSvg(p, 0, { width: THUMBNAIL_WIDTH }) ?? (first ? renderSlideSvg(p, first, { width: THUMBNAIL_WIDTH }) : null);
    if (!svg || svg === this.thumbnailSvg) return;
    const key = await writeThumbnail(this.env.PRIVATE_STORAGE, meta.snapshotKey, svg);
    this.thumbnailSvg = svg;
    const db = await this.tenantDb(meta.workspaceId);
    await recordThumbnail(db, meta.presentationId, key);
  }

  /** A deck published with "update automatically": its viewers get the new audience snapshot. */
  private async followPublication(snapshot: PresentationSnapshot, revision: number, meta: RoomMeta): Promise<void> {
    const db = await this.tenantDb(meta.workspaceId);
    const publication = await getPublication(db, meta.presentationId);
    if (!publication?.updateAutomatically) return;
    await writeAudience(this.env.PRIVATE_STORAGE, publication.snapshotKey ?? audienceKeyFor(meta.snapshotKey), audienceObject(snapshot, revision));
  }

  // ---- Storage and the tenant DB ----

  protected async readStored(key: string): Promise<{ revision: number; snapshot: PresentationSnapshot } | null> {
    const stored = await readSnapshot(this.env.PRIVATE_STORAGE, key);
    return stored && { revision: stored.revision, snapshot: stored.presentation };
  }

  protected writeStored(key: string, revision: number, presentation: PresentationSnapshot): Promise<number> {
    return writeSnapshot(this.env.PRIVATE_STORAGE, key, { revision, presentation });
  }

  protected versionKeyFor(snapshotKey: string, versionId: string): string {
    return versionKeyFor(snapshotKey, versionId);
  }

  protected async saveAutoVersion(meta: RoomMeta, version: AutoVersion): Promise<void> {
    const db = await this.tenantDb(meta.workspaceId);
    await insertVersion(db, { ...version, presentationId: meta.presentationId, name: null });
  }

  protected async recordCheckpoint(meta: RoomMeta, checkpoint: CheckpointRecord, announce: boolean): Promise<void> {
    const db = await this.tenantDb(meta.workspaceId);
    const record = await recordCheckpoint(db, meta.presentationId, checkpoint);
    const editor = checkpoint.userId;
    // Server writes are announced by the route that made them.
    if (!announce || !record || !editor || editor.startsWith('server:')) return;
    await publishEntityEventRaw({
      env: this.env,
      workspaceId: meta.workspaceId,
      userId: editor,
      entityType: 'presentation',
      action: 'updated',
      entityId: record.id,
      data: { ...checkpointEventData(record, checkpoint.revision, editor) },
      source: 'web',
    });
  }
}
