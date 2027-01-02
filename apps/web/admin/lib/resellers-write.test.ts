// The resellers' writes (actions/resellers.server.ts) through Drizzle's
// pg-proxy driver: the real query builder, against rows the test hands back.

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Guard = { ok: true; identity: Record<string, unknown> } | { ok: false; error: string };

const fake = vi.hoisted(() => {
  const state = {
    guard: { ok: true, identity: {} } as Guard,
    queries: [] as Array<{ sql: string; params: unknown[] }>,
    /** The rows a select from each table answers, in the order of its columns. */
    rows: {} as Record<string, unknown[][]>,
  };
  const rowsFor = (sql: string): unknown[][] => {
    const table = /^select [\s\S]*? from "(\w+)" where/.exec(sql)?.[1];
    return (table && state.rows[table]) || [];
  };
  return { state, rowsFor };
});

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ guardWrite: async () => fake.state.guard }));
vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const masterSchema = await import('@weldsuite/db/schema/master');
  const db = drizzle(
    async (sql: string, params: unknown[]) => {
      fake.state.queries.push({ sql, params });
      return { rows: fake.rowsFor(sql) };
    },
    { schema: masterSchema },
  );
  return { masterSchema, inMasterTransaction: (work: (tx: typeof db) => Promise<unknown>) => work(db) };
});

import { addReseller, approveCollecting, setResellerShare, suspendReseller } from '@/actions/resellers.server';

const staff = { userId: 'usr_staff', email: 'staff@example.test', name: null, role: 'admin', isSuperAdmin: false };
const writes = () => fake.state.queries.filter((q) => !q.sql.startsWith('select'));
const write = (start: string) => writes().find((q) => q.sql.startsWith(start));
const reason = 'Signed the contract';
const add = { name: ' Brightdesk IT ', owner: 'Sanne@One.test', country: 'nl', keep: '30', reason };

beforeEach(() => {
  fake.state.guard = { ok: true, identity: staff };
  fake.state.queries = [];
  fake.state.rows = { users: [['usr_1', 'Sanne@one.test', true]], partners: [] };
});

describe('addReseller', () => {
  it('makes the partner, its owner, its contract and the audit row', async () => {
    expect(await addReseller(add)).toEqual({ ok: true, data: { name: 'Brightdesk IT' } });
    expect(write('insert into "partners"')!.params).toEqual(
      expect.arrayContaining(['Brightdesk IT', 'NL', 'sanne@one.test']),
    );
    expect(write('insert into "partner_members"')!.params).toEqual(
      expect.arrayContaining(['usr_1', 'sanne@one.test', 'owner']),
    );
    expect(write('insert into "partner_contracts"')!.params).toEqual(expect.arrayContaining(['EUR', 7000]));
    expect(write('insert into "admin_audit_events"')!.params).toEqual(
      expect.arrayContaining(['partner', 'partner.create', reason]),
    );
  });

  it('takes the account in use where several share the address', async () => {
    fake.state.rows.users = [['111', 'sanne@one.test', false], ['usr_1', 'sanne@one.test', true]];
    expect((await addReseller(add)).ok).toBe(true);
    expect(write('insert into "partner_members"')!.params).toContain('usr_1');
    // In full, or the subquery compares with its own "id" and no account is in use.
    expect(fake.state.queries.find((q) => q.sql.includes('from "users"'))!.sql).toContain('m.user_id = users.id');

    fake.state.queries = [];
    fake.state.rows.users = [['usr_1', 'sanne@one.test', true], ['usr_2', 'sanne@one.test', true]];
    expect(await addReseller(add)).toMatchObject({ ok: false, error: expect.stringContaining('More than one account') });
    expect(writes()).toEqual([]);
  });

  it('refuses what is wrong, before it writes', async () => {
    for (const wrong of [{ name: ' ' }, { owner: 'sanne' }, { country: 'Holland' }, { keep: '101' }, { reason: 'x' }]) {
      expect((await addReseller({ ...add, ...wrong })).ok, JSON.stringify(wrong)).toBe(false);
    }
    fake.state.rows.users = [];
    expect(await addReseller(add)).toMatchObject({ error: expect.stringContaining('no WeldSuite account') });
    fake.state.guard = { ok: false, error: 'Read-only' };
    expect(await addReseller(add)).toEqual({ ok: false, error: 'Read-only' });
    expect(writes()).toEqual([]);
  });
});

describe('changing a reseller', () => {
  beforeEach(() => {
    fake.state.rows.partners = [['Brightdesk IT', 'active', false, true]];
  });

  it('ends the contract in force and starts one with the new share', async () => {
    expect((await setResellerShare({ id: 'ptr_1', keep: '40', reason })).ok).toBe(true);
    expect(write('update "partner_contracts"')!.params).toContain('ptr_1');
    expect(write('insert into "partner_contracts"')!.params).toEqual(expect.arrayContaining(['ptr_1', 'EUR', 6000]));
    expect(write('insert into "admin_audit_events"')!.params).toContain('partner.share');
  });

  it('refuses the share it has already, and a reseller that is gone', async () => {
    expect(await setResellerShare({ id: 'ptr_1', keep: '25', reason })).toMatchObject({
      ok: false,
      error: 'Brightdesk IT already keeps 25%.',
    });
    fake.state.rows.partners = [];
    expect((await setResellerShare({ id: 'ptr_2', keep: '40', reason })).ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('suspends once', async () => {
    expect((await suspendReseller({ id: 'ptr_1', suspend: true, reason })).ok).toBe(true);
    expect(write('update "partners"')!.params).toContain('suspended');
    expect((await suspendReseller({ id: 'ptr_1', suspend: false, reason })).ok).toBe(false);
  });

  it('lets one that asked collect from now on, unless WeldSuite collects from a customer', async () => {
    expect((await approveCollecting({ id: 'ptr_1', reason })).ok).toBe(true);
    expect(write('update partners')!.params).toEqual([true, 'ptr_1']);

    fake.state.queries = [];
    fake.state.rows.workspaces = [['ws_1']];
    await approveCollecting({ id: 'ptr_1', reason });
    expect(write('update partners')!.params).toEqual([false, 'ptr_1']);

    fake.state.rows.partners = [['Brightdesk IT', 'active', true, true]];
    expect((await approveCollecting({ id: 'ptr_1', reason })).ok).toBe(false);
  });
});
