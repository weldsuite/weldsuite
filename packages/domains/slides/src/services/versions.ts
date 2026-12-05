/**
 * Deck versions (`presentation_versions`): saved copies of a deck, each a
 * snapshot in the private bucket under the deck's own folder. Pure functions
 * over the tenant DB, in plain SQL (services/sql.ts); access checks happen in
 * the Rust routes, snapshots are written by the deck's room (it holds the
 * live deck). The same as WeldDocs' and WeldBoard's versions.
 */

import { sql } from 'drizzle-orm';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import type { PresentationVersion } from '@weldsuite/app-api-client/schemas/presentations';
import type { DataFor } from '@weldsuite/entity-events/events';
import { rowsOf, toDate } from './sql';

export interface PresentationVersionRecord {
  id: string;
  presentationId: string;
  revision: number;
  name: string | null;
  snapshotKey: string;
  size: number;
  createdById: string | null;
  createdAt: Date;
}

interface Row {
  id: string;
  presentation_id: string;
  revision: number;
  name: string | null;
  snapshot_key: string;
  size: number;
  created_by_id: string | null;
  created_at: unknown;
}

function toRecord(r: Row): PresentationVersionRecord {
  return {
    id: r.id,
    presentationId: r.presentation_id,
    revision: Number(r.revision),
    name: r.name ?? null,
    snapshotKey: r.snapshot_key,
    size: Number(r.size),
    createdById: r.created_by_id ?? null,
    createdAt: toDate(r.created_at),
  };
}

const COLUMNS = sql.raw('id, presentation_id, revision, name, snapshot_key, size, created_by_id, created_at');

/**
 * Where a version's snapshot goes: next to the deck's checkpoint
 * (`…/presentations/<id>/presentation.json.gz` → `…/presentations/<id>/versions/<versionId>.json.gz`).
 */
export function versionKeyFor(snapshotKey: string, versionId: string): string {
  return `${snapshotKey.slice(0, snapshotKey.lastIndexOf('/') + 1)}versions/${versionId}.json.gz`;
}

export function toVersion(row: PresentationVersionRecord): PresentationVersion {
  return {
    id: row.id,
    presentationId: row.presentationId,
    revision: row.revision,
    name: row.name,
    size: row.size,
    createdAt: row.createdAt.toISOString(),
    createdById: row.createdById,
  };
}

export function versionEventData(row: PresentationVersionRecord): DataFor<'presentation_version'> {
  return { id: row.id, presentationId: row.presentationId, name: row.name, revision: row.revision, createdById: row.createdById };
}

export async function insertVersion(
  db: Database,
  params: { id: string; presentationId: string; revision: number; name: string | null; snapshotKey: string; size: number; createdById: string | null },
): Promise<PresentationVersionRecord> {
  const [row] = rowsOf<Row>(
    await db.execute(sql`
      insert into presentation_versions (id, presentation_id, revision, name, snapshot_key, size, created_by_id, created_at)
      values (${params.id}, ${params.presentationId}, ${params.revision}, ${params.name}::varchar, ${params.snapshotKey}, ${params.size},
              ${params.createdById}::varchar, (now() at time zone 'utc'))
      returning ${COLUMNS}`),
  );
  if (!row) throw new Error(`Version ${params.id} was not inserted`);
  return toRecord(row);
}

/** One version of a deck, or null. */
export async function getVersion(db: Database, presentationId: string, versionId: string): Promise<PresentationVersionRecord | null> {
  const [row] = rowsOf<Row>(
    await db.execute(sql`
      select ${COLUMNS} from presentation_versions
       where presentation_id = ${presentationId} and id = ${versionId}
       limit 1`),
  );
  return row ? toRecord(row) : null;
}

/**
 * A deck's versions, newest first. `after` is the id of the last version of
 * the previous page (a keyset cursor, so versions saved while someone pages
 * through the list do not shift it); an unknown id gives an empty page.
 */
export async function listVersions(
  db: Database,
  presentationId: string,
  params: { limit: number; after?: string },
): Promise<{ rows: PresentationVersionRecord[]; total: number; hasMore: boolean }> {
  const [counted] = rowsOf<{ total: number | string }>(
    await db.execute(sql`select count(*)::int as total from presentation_versions where presentation_id = ${presentationId}`),
  );
  const total = Number(counted?.total ?? 0);
  let rows: Row[];
  if (params.after) {
    const last = await getVersion(db, presentationId, params.after);
    if (!last) return { rows: [], total, hasMore: false };
    rows = rowsOf<Row>(
      await db.execute(sql`
        select ${COLUMNS} from presentation_versions
         where presentation_id = ${presentationId}
           and (created_at, id) < (select v.created_at, v.id from presentation_versions v where v.presentation_id = ${presentationId} and v.id = ${last.id})
         order by created_at desc, id desc
         limit ${params.limit + 1}`),
    );
  } else {
    rows = rowsOf<Row>(
      await db.execute(sql`
        select ${COLUMNS} from presentation_versions
         where presentation_id = ${presentationId}
         order by created_at desc, id desc
         limit ${params.limit + 1}`),
    );
  }
  return { rows: rows.slice(0, params.limit).map(toRecord), total, hasMore: rows.length > params.limit };
}

/** Renames a version; null when the deck has no such version. */
export async function renameVersion(db: Database, presentationId: string, versionId: string, name: string): Promise<PresentationVersionRecord | null> {
  const [row] = rowsOf<Row>(
    await db.execute(sql`
      update presentation_versions set name = ${name}
       where presentation_id = ${presentationId} and id = ${versionId}
   returning ${COLUMNS}`),
  );
  return row ? toRecord(row) : null;
}
