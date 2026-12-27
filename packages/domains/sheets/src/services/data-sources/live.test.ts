import { beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDb } from '@weldsuite/db/testing/pglite';
import * as schema from '@weldsuite/db/schema';
import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import type { SheetDataDefinition } from '@weldsuite/app-api-client/schemas/sheet-data';
import { listForViewer } from './live';

let db: Database;

const definition: SheetDataDefinition = { columns: ['name', 'createdAt', 'lastContactDate'], headers: ['Account', 'Added', 'Last contact'], filters: [], limit: 100 };
const companies = { objectType: 'companies', definition };

beforeAll(async () => {
  db = (await createPgliteDb()).db;
  await db.insert(schema.workspaceMembers).values([
    { id: 'wm_alice', userId: 'alice', name: 'Alice', role: 'OWNER' },
    { id: 'wm_bob', userId: 'bob', name: 'Bob', role: 'MEMBER' },
    { id: 'wm_carol', userId: 'carol', name: 'Carol', role: 'MEMBER', permissionDenies: ['companies:scope:all'] },
    { id: 'wm_dave', userId: 'dave', name: 'Dave', role: 'MEMBER', permissionDenies: ['companies:read'] },
  ] as (typeof schema.workspaceMembers.$inferInsert)[]);
  await db.insert(schema.companies).values([
    { id: 'cmp_1', name: 'Acme', displayName: 'Acme', ownerId: 'alice', createdAt: new Date('2026-01-01T09:30:15.250Z'), lastContactDate: new Date('2026-01-05T00:00:00Z') },
    { id: 'cmp_2', name: 'Bolt', displayName: 'Bolt', ownerId: 'carol', createdAt: new Date('2026-01-02T00:00:00Z') },
  ]);
}, 60_000);

describe('listForViewer', () => {
  it('lists the records with the table’s own headers, dates as ISO text', async () => {
    expect(await listForViewer(db, companies, 'alice', 50)).toEqual({
      ok: true,
      columns: [
        { key: 'name', label: 'Account', type: 'text' },
        { key: 'createdAt', label: 'Added', type: 'datetime' },
        { key: 'lastContactDate', label: 'Last contact', type: 'date' },
      ],
      rows: [
        { id: null, cells: ['Bolt', '2026-01-02T00:00:00.000Z', null] },
        { id: null, cells: ['Acme', '2026-01-01T09:30:15.250Z', '2026-01-05'] },
      ],
      hasMore: false,
    });
  });

  it('shows a viewer only the records they may see', async () => {
    const listed = await listForViewer(db, companies, 'carol', 50);
    expect(listed.ok && listed.rows.map((row) => row.cells[0])).toEqual(['Bolt']);
  });

  it('refuses a viewer without the read permission', async () => {
    expect(await listForViewer(db, companies, 'dave', 50)).toEqual({ ok: false, error: 'no_permission' });
  });

  it('says when there are more, and never lists past the table’s own limit', async () => {
    const first = await listForViewer(db, companies, 'alice', 1);
    expect(first).toMatchObject({ ok: true, hasMore: true });
    expect(first.ok && first.rows).toHaveLength(1);
    const capped = await listForViewer(db, { ...companies, definition: { ...definition, limit: 1 } }, 'alice', 50);
    expect(capped).toMatchObject({ ok: true, hasMore: false });
  });

  it('refuses a definition that no longer fits', async () => {
    expect(await listForViewer(db, { objectType: 'spaceships', definition }, 'alice', 50)).toEqual({ ok: false, error: 'invalid' });
    expect(await listForViewer(db, { objectType: 'companies', definition: { ...definition, columns: ['nope'], headers: ['?'] } }, 'alice', 50)).toEqual({
      ok: false,
      error: 'invalid',
    });
  });
});
