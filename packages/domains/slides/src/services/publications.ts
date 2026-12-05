/**
 * Publications (`presentation_publications`): a deck published to the
 * workspace or to anyone with the link. The Rust module writes the row and
 * the master registry (`presentation_links`, with the token and password
 * hashes); the room reads the row and writes what viewers see: the audience
 * snapshot (no notes, comments or hidden slides) with the WeldDrive files it
 * shows, as plain JSON at the publication's snapshot key
 * (`…/presentations/<id>/published/audience.json`). It does so when the
 * publish route asks (`refreshPublication`) and, for a publication that
 * updates automatically, after each checkpoint.
 */

import { sql } from 'drizzle-orm';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import type { PublicationAccess } from '@weldsuite/app-api-client/schemas/presentations';
import { audienceSnapshot, mediaRefs, type PresentationSnapshot } from '@weldsuite/slides-engine';
import { deckFolder } from '../room/snapshot';
import { rowsOf, toDateOrNull } from './sql';

export interface PublicationRecord {
  id: string;
  presentationId: string;
  access: PublicationAccess;
  updateAutomatically: boolean;
  versionId: string | null;
  /** Where the audience snapshot goes; null until the publish route sets it (the default key is used then). */
  snapshotKey: string | null;
  expiresAt: Date | null;
}

interface Row {
  id: string;
  presentation_id: string;
  access: string;
  update_automatically: boolean;
  version_id: string | null;
  snapshot_key: string | null;
  expires_at: unknown;
}

/** The deck's publication, or null when it is not published. */
export async function getPublication(db: Database, presentationId: string): Promise<PublicationRecord | null> {
  const [row] = rowsOf<Row>(
    await db.execute(sql`
      select id, presentation_id, access, update_automatically, version_id, snapshot_key, expires_at
        from presentation_publications
       where presentation_id = ${presentationId}
       limit 1`),
  );
  if (!row) return null;
  return {
    id: row.id,
    presentationId: row.presentation_id,
    access: row.access === 'public' ? 'public' : 'workspace',
    updateAutomatically: !!row.update_automatically,
    versionId: row.version_id ?? null,
    snapshotKey: row.snapshot_key ?? null,
    expiresAt: toDateOrNull(row.expires_at),
  };
}

/** The default place of a deck's audience snapshot, from its checkpoint key. */
export function audienceKeyFor(snapshotKey: string): string {
  return `${deckFolder(snapshotKey)}published/audience.json`;
}

/** What a viewer of a publication (or a show) loads. */
export interface AudienceObject {
  revision: number;
  presentation: PresentationSnapshot;
  /** WeldDrive file ids the audience snapshot shows (the media routes serve only these). */
  media: string[];
}

export function audienceObject(snapshot: PresentationSnapshot, revision: number): AudienceObject {
  const presentation = audienceSnapshot(snapshot);
  return { revision, presentation, media: mediaRefs(presentation) };
}

export async function writeAudience(bucket: R2Bucket, key: string, object: AudienceObject): Promise<void> {
  await bucket.put(key, JSON.stringify(object), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { revision: String(object.revision) },
  });
}

export async function readAudience(bucket: R2Bucket, key: string): Promise<AudienceObject | null> {
  const object = await bucket.get(key);
  return object ? (JSON.parse(await new Response(object.body).text()) as AudienceObject) : null;
}
