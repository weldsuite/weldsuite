import { expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ role: 'admin', rows: {} as Record<string, unknown[][]> }));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireAdmin: async () => ({ role: fake.role }) }));
vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const masterSchema = await import('@weldsuite/db/schema/master');
  const db = drizzle(async (sql: string) => ({ rows: fake.rows[/from "(\w+)"/.exec(sql)?.[1] ?? ''] ?? [] }), {
    schema: masterSchema,
  });
  return { masterSchema, getMasterDb: () => db };
});

import { loadResellersPage } from './data';

it('gives each reseller its owner, newest share in force and customers', async () => {
  fake.rows = {
    partners: [
      ['ptr_1', 'Brightdesk IT', 'NL', 'active', 'weldsuite', false, true],
      ['ptr_2', 'Zeta Cloud', null, 'suspended', null, false, false],
    ],
    partner_members: [
      ['ptr_1', 'colleague@one.test', 'member'],
      ['ptr_1', 'sanne@one.test', 'owner'],
    ],
    partner_contracts: [
      ['ptr_1', 6000],
      ['ptr_1', 7000],
    ],
    workspaces: [['ptr_1', 3]],
  };
  const page = await loadResellersPage();
  expect(page.canWrite).toBe(true);
  expect(page.resellers).toEqual([
    {
      id: 'ptr_1',
      name: 'Brightdesk IT',
      country: 'NL',
      status: 'active',
      collecting: 'asked',
      mayCollect: false,
      owner: 'sanne@one.test',
      shareBps: 6000,
      customers: 3,
    },
    // Without a contract, the usual share.
    expect.objectContaining({ id: 'ptr_2', owner: null, collecting: 'notChosen', shareBps: 7500, customers: 0 }),
  ]);

  fake.role = 'viewer';
  expect((await loadResellersPage()).canWrite).toBe(false);
});
