/**
 * A deck's objects in the private bucket, next to each other under
 * `workspaces/<ws>/presentations/<id>/`:
 *
 *   - `presentation.json.gz`: the checkpoint, `{ revision, presentation }` as
 *     gzipped JSON (@weldsuite/collab/checkpoint), overwritten by each one.
 *     Versions are stored the same way under `versions/`.
 *   - `thumbnail.svg`: the first shown slide, redrawn after checkpoints.
 *   - `published/audience.json`: what a publication shows (services/publications.ts).
 *
 * The Rust server reads the same objects (slides-interface: "Object storage").
 */

import { readCheckpoint, writeCheckpoint } from '@weldsuite/collab/checkpoint';
import type { PresentationSnapshot } from '@weldsuite/slides-engine';

export interface StoredSnapshot {
  revision: number;
  presentation: PresentationSnapshot;
}

/** Writes the checkpoint (or a version); returns its size in bytes. */
export function writeSnapshot(bucket: R2Bucket, key: string, snapshot: StoredSnapshot): Promise<number> {
  return writeCheckpoint(bucket, key, snapshot);
}

/** The checkpoint, or null when none has been written. */
export function readSnapshot(bucket: R2Bucket, key: string): Promise<StoredSnapshot | null> {
  return readCheckpoint<StoredSnapshot>(bucket, key);
}

/** The bytes `writeSnapshot` stores for `presentation` at `revision`: what SLIDE_ENGINE hands Rust for a new deck. */
export async function gzipCheckpoint(presentation: PresentationSnapshot, revision = 0): Promise<Uint8Array> {
  const value: StoredSnapshot = { revision, presentation };
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The folder a deck's objects are in (with the trailing slash), from its checkpoint key. */
export function deckFolder(snapshotKey: string): string {
  return snapshotKey.slice(0, snapshotKey.lastIndexOf('/') + 1);
}

/** Where a deck's thumbnail sits: next to its checkpoint. */
export function thumbnailKeyFor(snapshotKey: string): string {
  return `${deckFolder(snapshotKey)}thumbnail.svg`;
}

export async function writeThumbnail(bucket: R2Bucket, snapshotKey: string, svg: string): Promise<string> {
  const key = thumbnailKeyFor(snapshotKey);
  await bucket.put(key, svg, { httpMetadata: { contentType: 'image/svg+xml' } });
  return key;
}

export async function readThumbnail(bucket: R2Bucket, snapshotKey: string): Promise<string | null> {
  const object = await bucket.get(thumbnailKeyFor(snapshotKey));
  return object ? new Response(object.body).text() : null;
}
