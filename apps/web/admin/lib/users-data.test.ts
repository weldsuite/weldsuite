// How the Users pages read the master DB (Drizzle's pg-proxy driver: the real
// query builder, against rows the test hands back, one response per query).

import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  responses: [] as unknown[][][],
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('./db', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const masterSchema = await import('@weldsuite/db/schema/master');
  const db = drizzle(
    async (sql: string, params: unknown[]) => {
      fake.queries.push({ sql, params });
      return { rows: fake.responses.shift() ?? [] };
    },
    { schema: masterSchema },
  );
  return { masterSchema, getMasterDb: () => db };
});

const { countActiveMembers, getUserById, listUserMemberships, listUsers } = await import('./users-data');

beforeEach(() => {
  fake.queries = [];
  fake.responses = [];
});

/** A row in the order of the query's select fields, as pg-proxy hands it back. */
function row(keys: readonly string[], values: Record<string, unknown>): unknown[] {
  return keys.map((key) => values[key] ?? null);
}

const USER_KEYS = ['id', 'email', 'firstName', 'lastName', 'imageUrl', 'isActive', 'createdAt'] as const;
const CHIP_KEYS = [
  'membershipId',
  'userId',
  'role',
  'status',
  'workspaceId',
  'workspaceName',
  'planName',
  'scheduledDeletionAt',
  'deletedAt',
] as const;

describe('listUsers', () => {
  it('lists the newest users, then all their memberships in one more query', async () => {
    fake.responses = [
      [
        row(USER_KEYS, { id: 'usr_ada', email: 'ada@example.test', firstName: 'Ada', isActive: true, createdAt: '2026-12-01 10:00:00' }),
        row(USER_KEYS, { id: 'usr_bob', email: 'bob@example.test', isActive: true, createdAt: '2026-11-01 10:00:00' }),
      ],
      [
        row(CHIP_KEYS, {
          membershipId: 'uw_1',
          userId: 'usr_ada',
          role: 'org:owner',
          status: 'ACTIVE',
          workspaceId: 'ws_acme',
          workspaceName: 'Acme',
          planName: 'Business',
        }),
        row(CHIP_KEYS, {
          membershipId: 'uw_2',
          userId: 'usr_ada',
          role: 'org:member',
          status: 'PENDING',
          workspaceId: 'ws_gone',
          workspaceName: 'Gone',
          deletedAt: '2026-12-10 00:00:00',
        }),
      ],
    ];

    const users = await listUsers();

    expect(fake.queries).toHaveLength(2);
    expect(fake.queries[0].sql).toContain('order by "users"."created_at" desc');
    expect(fake.queries[0].sql).not.toContain('where');
    expect(fake.queries[1].params).toEqual(['usr_ada', 'usr_bob']);
    expect(users.map((u) => u.id)).toEqual(['usr_ada', 'usr_bob']);
    expect(users[0].createdAt).toBe('2026-12-01T10:00:00.000Z');
    expect(users[0].workspaces).toEqual([
      expect.objectContaining({ workspaceId: 'ws_acme', role: 'org:owner', planName: 'Business', deletionState: 'active' }),
      expect.objectContaining({ workspaceId: 'ws_gone', status: 'PENDING', deletionState: 'deleted' }),
    ]);
    expect(users[1].workspaces).toEqual([]);
  });

  it('searches the id, the email and the full name, with LIKE wildcards matched literally', async () => {
    fake.responses = [[]];
    await expect(listUsers({ search: '  50%_off ' })).resolves.toEqual([]);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0].sql).toContain('concat_ws');
    expect(fake.queries[0].params).toEqual(expect.arrayContaining(['50%_off', '%50\\%\\_off%']));
  });
});

describe('getUserById', () => {
  it('returns the user with ISO dates, or null', async () => {
    const keys = ['id', 'email', 'firstName', 'lastName', 'imageUrl', 'jobTitle', 'isActive', 'createdAt', 'updatedAt'];
    fake.responses = [
      [row(keys, { id: 'usr_ada', email: 'ada@example.test', jobTitle: 'CTO', isActive: true, createdAt: '2026-12-01 10:00:00', updatedAt: '2026-12-02 10:00:00' })],
      [],
    ];
    await expect(getUserById('usr_ada')).resolves.toMatchObject({
      id: 'usr_ada',
      jobTitle: 'CTO',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z',
    });
    expect(fake.queries[0].params).toContain('usr_ada');
    await expect(getUserById('usr_nobody')).resolves.toBeNull();
  });
});

describe('listUserMemberships', () => {
  const keys = [
    'membershipId',
    'role',
    'status',
    'invitedAt',
    'joinedAt',
    'createdAt',
    'workspaceId',
    'name',
    'slug',
    'imageUrl',
    'planId',
    'purchasedSeats',
    'subscriptionStatus',
    'subscriptionCycle',
    'subscriptionCurrentPeriodEnd',
    'subscriptionCancelAtPeriodEnd',
    'paidPlanRequired',
    'trialExpiredAt',
    'scheduledDeletionAt',
    'deletionRequestedBy',
    'deletedAt',
    'compGrantedAt',
    'compEndsAt',
    'compGrantedBy',
    'compReason',
    'planName',
    'planSlug',
    'planPriceMonthly',
    'planPriceYearly',
    'planCurrency',
    'accountId',
    'unitAmount',
    'accountCurrency',
    'nextChargeAt',
    'pastDueSince',
  ];

  it('joins each membership to its workspace, plan and Mollie account', async () => {
    fake.responses = [
      [
        row(keys, {
          membershipId: 'uw_1',
          role: 'org:owner',
          status: 'ACTIVE',
          joinedAt: '2026-11-02 09:00:00',
          createdAt: '2026-11-01 09:00:00',
          workspaceId: 'ws_acme',
          name: 'Acme',
          slug: 'acme',
          planId: 'plan_business',
          purchasedSeats: 5,
          subscriptionStatus: 'active',
          subscriptionCycle: 'monthly',
          subscriptionCurrentPeriodEnd: '2027-01-01 00:00:00',
          subscriptionCancelAtPeriodEnd: false,
          paidPlanRequired: true,
          planName: 'Business',
          planSlug: 'business',
          planPriceMonthly: '25.00',
          planPriceYearly: '250.00',
          planCurrency: 'EUR',
          accountId: 'bac_1',
          unitAmount: 1800,
          accountCurrency: 'EUR',
          nextChargeAt: '2027-01-01 00:00:00',
        }),
      ],
    ];

    const [membership] = await listUserMemberships('usr_ada');

    expect(fake.queries[0].sql).toContain('left join "billing_accounts"');
    expect(fake.queries[0].params).toEqual(expect.arrayContaining(['mollie', 'usr_ada']));
    expect(membership).toMatchObject({
      membershipId: 'uw_1',
      role: 'org:owner',
      workspace: {
        workspaceId: 'ws_acme',
        planName: 'Business',
        purchasedSeats: 5,
        onMollie: true,
        unitAmount: 1800,
        listPrice: 2500,
        deletionState: 'active',
      },
    });
  });
});

describe('countActiveMembers', () => {
  it('counts active members per workspace in one query', async () => {
    fake.responses = [[['ws_acme', 3], ['ws_beta', '1']]];
    await expect(countActiveMembers(['ws_acme', 'ws_beta'])).resolves.toEqual({ ws_acme: 3, ws_beta: 1 });
    expect(fake.queries[0].sql).toContain('group by');
    expect(fake.queries[0].params).toEqual(expect.arrayContaining(['ws_acme', 'ws_beta', 'ACTIVE']));
  });

  it('asks nothing for no workspaces', async () => {
    await expect(countActiveMembers([])).resolves.toEqual({});
    expect(fake.queries).toHaveLength(0);
  });
});
