import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireAdmin = vi.fn();
const listUsers = vi.fn();
const getUserById = vi.fn();
const listUserMemberships = vi.fn();
const listPlanOptions = vi.fn();
const countActiveMembers = vi.fn();
const getMollieBillingAccount = vi.fn();
const notFoundError = new Error('not found');

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireAdmin: () => requireAdmin() }));
vi.mock('@/lib/users-data', () => ({
  listUsers: (filters: unknown) => listUsers(filters),
  getUserById: (id: string) => getUserById(id),
  listUserMemberships: (id: string) => listUserMemberships(id),
  countActiveMembers: (ids: string[]) => countActiveMembers(ids),
}));
vi.mock('@/lib/billing-data', () => ({
  listPlanOptions: () => listPlanOptions(),
  getMollieBillingAccount: (id: string) => getMollieBillingAccount(id),
}));
vi.mock('@tanstack/react-router', () => ({ notFound: () => notFoundError }));
// createServerFn(...).validator(...).handler(fn) returns a function that runs fn, as on the server.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (fn: (input: { data: unknown }) => unknown) => (input: { data: unknown }) => fn(input),
    };
    return builder;
  },
}));

const { loadUsersPage } = await import('./data');
const { loadUserDetailPage } = await import('./[id]/data');
const { getUserDetailPage } = await import('./[id]/fn');

const user = {
  id: 'user_1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  imageUrl: null,
  jobTitle: null,
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('loadUsersPage', () => {
  beforeEach(() => {
    requireAdmin.mockReset();
    listUsers.mockReset();
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'viewer' });
    listUsers.mockResolvedValue([]);
  });

  it('checks the admin and searches on the trimmed term', async () => {
    await expect(loadUsersPage({ search: '  ada ' })).resolves.toEqual({ users: [], search: 'ada' });
    expect(requireAdmin).toHaveBeenCalled();
    expect(listUsers).toHaveBeenCalledWith({ search: 'ada' });
  });
});

describe('loadUserDetailPage', () => {
  beforeEach(() => {
    requireAdmin.mockReset();
    getUserById.mockReset();
    listUserMemberships.mockReset();
    listPlanOptions.mockReset();
    countActiveMembers.mockReset();
    getMollieBillingAccount.mockReset();
    getUserById.mockResolvedValue(user);
    countActiveMembers.mockResolvedValue({});
    listUserMemberships.mockResolvedValue([]);
    listPlanOptions.mockResolvedValue([{ id: 'plan_1' }]);
  });

  it('loads the user, their memberships and the plans; an admin may write', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'admin' });
    await expect(loadUserDetailPage({ id: 'user_1' })).resolves.toEqual({
      user,
      memberships: [],
      plans: [{ id: 'plan_1' }],
      canWrite: true,
      changeable: [],
      accounts: {},
      seatsInUse: {},
    });
    expect(listUserMemberships).toHaveBeenCalledWith('user_1');
  });

  it('loads the Mollie account and active members of each live workspace for Change plan', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'admin' });
    const membership = (workspaceId: string, onMollie: boolean, deletionState: string) => ({
      workspace: { workspaceId, onMollie, deletionState },
    });
    listUserMemberships.mockResolvedValue([
      membership('ws_paying', true, 'active'),
      membership('ws_free', false, 'active'),
      membership('ws_gone', true, 'deleted'),
    ]);
    countActiveMembers.mockResolvedValue({ ws_paying: 3, ws_free: 1 });
    getMollieBillingAccount.mockResolvedValue({ unitAmount: 1800 });

    await expect(loadUserDetailPage({ id: 'user_1' })).resolves.toMatchObject({
      changeable: ['ws_paying', 'ws_free'],
      accounts: { ws_paying: { unitAmount: 1800 }, ws_free: null },
      seatsInUse: { ws_paying: 3, ws_free: 1 },
    });
    expect(countActiveMembers).toHaveBeenCalledWith(['ws_paying', 'ws_free']);
    expect(getMollieBillingAccount).toHaveBeenCalledTimes(1);
    expect(getMollieBillingAccount).toHaveBeenCalledWith('ws_paying');
  });

  it('gives a viewer no write controls', async () => {
    requireAdmin.mockResolvedValue({ email: 'view@example.com', role: 'viewer' });
    await expect(loadUserDetailPage({ id: 'user_1' })).resolves.toMatchObject({ canWrite: false });
  });

  it('is a 404 for an unknown user', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'admin' });
    getUserById.mockResolvedValue(null);
    await expect(loadUserDetailPage({ id: 'nobody' })).resolves.toBeNull();
    await expect(getUserDetailPage({ data: { id: 'nobody' } })).rejects.toBe(notFoundError);
    expect(listUserMemberships).not.toHaveBeenCalled();
  });
});
