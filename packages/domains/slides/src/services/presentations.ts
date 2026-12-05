/**
 * Deck records the room writes: a `presentations` row (where the room's
 * latest checkpoint is, its thumbnail) paired with a drive `files` row (name,
 * folder, sharing, trash). The Rust module creates, lists, renames and
 * trashes them (rust/modules/slides); the room only records its checkpoints
 * and thumbnails. Plain SQL against the SeaORM-defined table (services/sql.ts).
 */

import { sql } from 'drizzle-orm';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import type { DataFor } from '@weldsuite/entity-events/events';
import { rowsOf, toDate } from './sql';

export interface PresentationRecord {
  id: string;
  fileId: string;
  /** The drive file's name (null when the file row is missing). */
  name: string | null;
  revision: number;
  snapshotKey: string | null;
  snapshotRevision: number;
  isTemplate: boolean;
  templateCategory: string | null;
  thumbnailKey: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface Row {
  id: string;
  file_id: string;
  file_name: string | null;
  revision: number;
  snapshot_key: string | null;
  snapshot_revision: number;
  is_template: boolean;
  template_category: string | null;
  thumbnail_key: string | null;
  updated_by_id: string | null;
  created_at: unknown;
  updated_at: unknown;
}

function toRecord(r: Row): PresentationRecord {
  return {
    id: r.id,
    fileId: r.file_id,
    name: r.file_name ?? null,
    revision: Number(r.revision),
    snapshotKey: r.snapshot_key ?? null,
    snapshotRevision: Number(r.snapshot_revision),
    isTemplate: !!r.is_template,
    templateCategory: r.template_category ?? null,
    thumbnailKey: r.thumbnail_key ?? null,
    updatedById: r.updated_by_id ?? null,
    createdAt: toDate(r.created_at),
    updatedAt: toDate(r.updated_at),
  };
}

/** Where a deck's checkpoints are written (one object, overwritten each time). */
export function snapshotKeyFor(workspaceId: string, presentationId: string): string {
  return `workspaces/${workspaceId}/presentations/${presentationId}/presentation.json.gz`;
}

/** A deck by id (in the trash or not), with its drive file's name; null when there is none. */
export async function getPresentation(db: Database, id: string): Promise<PresentationRecord | null> {
  const [row] = rowsOf<Row>(
    await db.execute(sql`
      select p.id, p.file_id, f.file_name, p.revision, p.snapshot_key, p.snapshot_revision, p.is_template,
             p.template_category, p.thumbnail_key, p.updated_by_id, p.created_at, p.updated_at
        from presentations p
        left join files f on f.id = p.file_id
       where p.id = ${id}
       limit 1`),
  );
  return row ? toRecord(row) : null;
}

/**
 * The room wrote a checkpoint: record where it is and at which revision,
 * who changed the deck last (a person, never a `server:` writer), and the
 * drive file's size. Null when the deck has no row.
 */
export async function recordCheckpoint(
  db: Database,
  presentationId: string,
  params: { revision: number; snapshotKey: string; size: number; userId: string | null },
): Promise<PresentationRecord | null> {
  const person = params.userId && !params.userId.startsWith('server:') ? params.userId : null;
  const [updated] = rowsOf<{ file_id: string }>(
    await db.execute(sql`
      update presentations
         set revision = ${params.revision},
             snapshot_revision = ${params.revision},
             snapshot_key = ${params.snapshotKey},
             updated_at = (now() at time zone 'utc'),
             updated_by_id = coalesce(${person}::varchar, updated_by_id)
       where id = ${presentationId}
   returning file_id`),
  );
  if (!updated) return null;
  await db.execute(sql`update files set file_size = ${params.size} where id = ${updated.file_id}`);
  return getPresentation(db, presentationId);
}

/** The room drew the deck's thumbnail at `key`. */
export async function recordThumbnail(db: Database, presentationId: string, key: string): Promise<void> {
  await db.execute(sql`
    update presentations set thumbnail_key = ${key}
     where id = ${presentationId} and thumbnail_key is distinct from ${key}::varchar`);
}

/** `presentation.updated` after a checkpoint. */
export function checkpointEventData(record: PresentationRecord, revision: number, updatedById: string): DataFor<'presentation'> {
  return { id: record.id, fileId: record.fileId, ...(record.name !== null ? { name: record.name } : {}), revision, updatedById };
}
