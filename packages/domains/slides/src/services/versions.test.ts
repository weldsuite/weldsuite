import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createPgliteDb } from '@weldsuite/db/testing/pglite';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import { clearSlidesTables, createSlidesTables, insertDeck, insertPublication } from '../test-support/schema';
import { checkpointEventData, getPresentation, recordCheckpoint, recordThumbnail, snapshotKeyFor } from './presentations';
import { getVersion, insertVersion, listVersions, renameVersion, toVersion, versionEventData, versionKeyFor } from './versions';
import { audienceKeyFor, getPublication } from './publications';
import { rowsOf, toDate } from './sql';

let db: Database;
const DECK = 'prs_versions';
const KEY = snapshotKeyFor('ws_v', DECK);

beforeAll(async () => {
  db = (await createPgliteDb()).db;
  await createSlidesTables(db);
}, 60_000);

beforeEach(async () => {
  await clearSlidesTables(db);
  await db.execute(sql`delete from files where id = 'fil_versions'`);
  await insertDeck(db, { id: DECK, fileId: 'fil_versions', name: 'Versions', snapshotKey: KEY, userId: 'alice' });
});

describe('presentation versions', () => {
  it('puts version snapshots next to the checkpoint', () => {
    expect(KEY).toBe('workspaces/ws_v/presentations/prs_versions/presentation.json.gz');
    expect(versionKeyFor(KEY, 'prsv_1')).toBe('workspaces/ws_v/presentations/prs_versions/versions/prsv_1.json.gz');
  });

  it('inserts, reads, renames and pages through versions, newest first', async () => {
    for (let i = 1; i <= 5; i++) {
      await insertVersion(db, { id: `prsv_${i}`, presentationId: DECK, revision: i, name: i === 3 ? null : `v${i}`, snapshotKey: versionKeyFor(KEY, `prsv_${i}`), size: i * 10, createdById: 'alice' });
      // Distinct creation times, so the order is by time.
      await db.execute(sql`update presentation_versions set created_at = created_at + make_interval(secs => ${i}) where id = ${`prsv_${i}`}`);
    }
    const one = await getVersion(db, DECK, 'prsv_3');
    expect(one).toMatchObject({ presentationId: DECK, revision: 3, name: null, size: 30, createdById: 'alice' });
    expect(one!.createdAt).toBeInstanceOf(Date);
    expect(toVersion(one!)).toMatchObject({ id: 'prsv_3', presentationId: DECK, name: null, createdAt: one!.createdAt.toISOString() });
    expect(versionEventData(one!)).toEqual({ id: 'prsv_3', presentationId: DECK, name: null, revision: 3, createdById: 'alice' });
    expect(await getVersion(db, 'prs_other', 'prsv_3')).toBeNull();

    const first = await listVersions(db, DECK, { limit: 2 });
    expect(first.rows.map((r) => r.id)).toEqual(['prsv_5', 'prsv_4']);
    expect(first).toMatchObject({ total: 5, hasMore: true });
    const second = await listVersions(db, DECK, { limit: 2, after: 'prsv_4' });
    expect(second.rows.map((r) => r.id)).toEqual(['prsv_3', 'prsv_2']);
    const last = await listVersions(db, DECK, { limit: 2, after: 'prsv_2' });
    expect(last).toMatchObject({ hasMore: false });
    expect(last.rows.map((r) => r.id)).toEqual(['prsv_1']);
    expect((await listVersions(db, DECK, { limit: 2, after: 'unknown' })).rows).toEqual([]);

    expect(await renameVersion(db, DECK, 'prsv_3', 'Named')).toMatchObject({ id: 'prsv_3', name: 'Named' });
    expect(await renameVersion(db, DECK, 'nope', 'Named')).toBeNull();
  });
});

describe('presentation records', () => {
  it('records checkpoints and thumbnails, keeping the last person who edited', async () => {
    const recorded = await recordCheckpoint(db, DECK, { revision: 7, snapshotKey: KEY, size: 1234, userId: 'bob' });
    expect(recorded).toMatchObject({ id: DECK, fileId: 'fil_versions', name: 'Versions', revision: 7, snapshotRevision: 7, updatedById: 'bob' });
    const [file] = rowsOf<{ file_size: number }>(await db.execute(sql`select file_size from files where id = 'fil_versions'`));
    expect(file?.file_size).toBe(1234);
    // A server write does not take the editor's place.
    expect(await recordCheckpoint(db, DECK, { revision: 8, snapshotKey: KEY, size: 1300, userId: 'server:agent' })).toMatchObject({ revision: 8, updatedById: 'bob' });
    expect(await recordCheckpoint(db, 'prs_missing', { revision: 1, snapshotKey: KEY, size: 1, userId: 'bob' })).toBeNull();

    await recordThumbnail(db, DECK, 'thumb.svg');
    const deck = await getPresentation(db, DECK);
    expect(deck).toMatchObject({ thumbnailKey: 'thumb.svg', isTemplate: false, templateCategory: null });
    expect(Math.abs(deck!.updatedAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(checkpointEventData(deck!, 8, 'bob')).toEqual({ id: DECK, fileId: 'fil_versions', name: 'Versions', revision: 8, updatedById: 'bob' });
  });

  it('reads the publication row', async () => {
    expect(await getPublication(db, DECK)).toBeNull();
    await insertPublication(db, { id: 'pub_x', presentationId: DECK, access: 'public', updateAutomatically: true });
    expect(await getPublication(db, DECK)).toEqual({
      id: 'pub_x',
      presentationId: DECK,
      access: 'public',
      updateAutomatically: true,
      versionId: null,
      snapshotKey: null,
      expiresAt: null,
    });
    expect(audienceKeyFor(KEY)).toBe('workspaces/ws_v/presentations/prs_versions/published/audience.json');
  });

  it('reads timestamps as UTC whichever way the driver hands them over', () => {
    expect(toDate('2026-12-04 10:00:00').toISOString()).toBe('2026-12-04T10:00:00.000Z');
    expect(toDate('2026-12-04T10:00:00+01:00').toISOString()).toBe('2026-12-04T09:00:00.000Z');
    const d = new Date();
    expect(toDate(d)).toBe(d);
  });
});
