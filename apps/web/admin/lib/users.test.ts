import { describe, expect, it } from 'vitest';
import {
  attachWorkspaces,
  likeContains,
  membershipRoleLabel,
  membershipStats,
  seatPriceView,
  toUserMembershipRow,
  userDisplayName,
  userHref,
  userInitials,
  userListStats,
  workspaceDeletionState,
  type MembershipRecord,
  type UserRow,
  type UserWorkspaceChip,
} from './users';

const record = (overrides: Partial<MembershipRecord> = {}): MembershipRecord => ({
  membershipId: 'uw_1',
  role: 'org:owner',
  status: 'ACTIVE',
  invitedAt: null,
  joinedAt: new Date('2026-11-02T09:00:00Z'),
  createdAt: new Date('2026-11-01T09:00:00Z'),
  workspaceId: 'ws_1',
  name: 'Acme',
  slug: 'acme',
  imageUrl: null,
  planId: 'plan_business',
  purchasedSeats: 5,
  subscriptionStatus: 'active',
  subscriptionCycle: 'monthly',
  subscriptionCurrentPeriodEnd: new Date('2027-01-01T00:00:00Z'),
  subscriptionCancelAtPeriodEnd: false,
  paidPlanRequired: true,
  trialExpiredAt: null,
  scheduledDeletionAt: null,
  deletionRequestedBy: null,
  deletedAt: null,
  compGrantedAt: null,
  compEndsAt: null,
  compGrantedBy: null,
  compReason: null,
  planName: 'Business',
  planSlug: 'business',
  planPriceMonthly: '25.00',
  planPriceYearly: '250.00',
  planCurrency: 'EUR',
  accountId: null,
  unitAmount: null,
  accountCurrency: null,
  nextChargeAt: null,
  pastDueSince: null,
  ...overrides,
});

const mollie = {
  accountId: 'bac_1',
  unitAmount: 2500,
  accountCurrency: 'EUR',
  nextChargeAt: new Date('2027-01-01T00:00:00Z'),
};

describe('toUserMembershipRow', () => {
  it('maps a workspace on Mollie with everything a plan dialog needs', () => {
    const row = toUserMembershipRow(record({ ...mollie, pastDueSince: new Date('2026-12-02T00:00:00Z') }));
    expect(row).toMatchObject({
      membershipId: 'uw_1',
      role: 'org:owner',
      status: 'ACTIVE',
      joinedAt: '2026-11-02T09:00:00.000Z',
      createdAt: '2026-11-01T09:00:00.000Z',
    });
    expect(row.workspace).toEqual({
      workspaceId: 'ws_1',
      name: 'Acme',
      slug: 'acme',
      imageUrl: null,
      planId: 'plan_business',
      planName: 'Business',
      purchasedSeats: 5,
      subscriptionStatus: 'active',
      subscriptionCycle: 'monthly',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      paidPlanRequired: true,
      trialExpiredAt: null,
      paywallDeletionAt: null,
      comp: null,
      deletionState: 'active',
      scheduledDeletionAt: null,
      deletedAt: null,
      onMollie: true,
      unitAmount: 2500,
      currency: 'EUR',
      nextChargeAt: '2027-01-01T00:00:00.000Z',
      pastDueSince: '2026-12-02T00:00:00.000Z',
      listPrice: 2500,
    });
  });

  it('prices the yearly cycle from the yearly list price', () => {
    expect(toUserMembershipRow(record({ subscriptionCycle: 'yearly' })).workspace.listPrice).toBe(25000);
  });

  it('has no Mollie fields and no list price without an account or a plan', () => {
    const w = toUserMembershipRow(
      record({ planId: null, planName: null, planSlug: null, planPriceMonthly: null, planPriceYearly: null, planCurrency: null }),
    ).workspace;
    expect(w).toMatchObject({ onMollie: false, unitAmount: null, currency: 'EUR', nextChargeAt: null, listPrice: null });
  });

  it('carries the comp and the deletion state', () => {
    const w = toUserMembershipRow(
      record({
        compGrantedAt: new Date('2026-10-01T00:00:00Z'),
        compEndsAt: null,
        compGrantedBy: 'ops@example.com',
        compReason: 'Partner',
        scheduledDeletionAt: new Date('2027-02-01T00:00:00Z'),
        deletionRequestedBy: 'ops@example.com',
      }),
    ).workspace;
    expect(w.comp).toEqual({ grantedAt: '2026-10-01T00:00:00.000Z', endsAt: null, grantedBy: 'ops@example.com', reason: 'Partner' });
    expect(w.deletionState).toBe('scheduled');
    // An admin schedule is not the trial-expiry paywall.
    expect(w.paywallDeletionAt).toBeNull();
  });

  it('reports the trial-expiry schedule as the paywall', () => {
    const w = toUserMembershipRow(record({ scheduledDeletionAt: new Date('2027-02-01T00:00:00Z') })).workspace;
    expect(w.paywallDeletionAt).toBe('2027-02-01T00:00:00.000Z');
  });
});

describe('seatPriceView', () => {
  it('shows a Mollie price equal to the list price as the list price', () => {
    expect(seatPriceView({ onMollie: true, unitAmount: 2500, currency: 'EUR', listPrice: 2500 })).toEqual({
      amount: 2500,
      currency: 'EUR',
      custom: false,
    });
  });

  it('marks a Mollie price that differs from the list price, free seats included', () => {
    expect(seatPriceView({ onMollie: true, unitAmount: 1800, currency: 'EUR', listPrice: 2500 })?.custom).toBe(true);
    expect(seatPriceView({ onMollie: true, unitAmount: 0, currency: 'EUR', listPrice: 2500 })).toEqual({
      amount: 0,
      currency: 'EUR',
      custom: true,
    });
  });

  it('falls back to the list price, then to nothing', () => {
    expect(seatPriceView({ onMollie: false, unitAmount: null, currency: 'EUR', listPrice: 1200 })).toEqual({
      amount: 1200,
      currency: 'EUR',
      custom: false,
    });
    expect(seatPriceView({ onMollie: true, unitAmount: null, currency: 'EUR', listPrice: 1200 })?.custom).toBe(false);
    expect(seatPriceView({ onMollie: false, unitAmount: null, currency: 'EUR', listPrice: null })).toBeNull();
  });
});

const user = (id: string, overrides: Partial<UserRow> = {}): Omit<UserRow, 'workspaces'> => ({
  id,
  email: `${id}@example.com`,
  firstName: null,
  lastName: null,
  imageUrl: null,
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const chip = (
  userId: string,
  membershipId: string,
  overrides: Partial<UserWorkspaceChip> = {},
): UserWorkspaceChip & { userId: string } => ({
  userId,
  membershipId,
  workspaceId: `ws_${membershipId}`,
  workspaceName: membershipId,
  role: 'org:member',
  status: 'ACTIVE',
  planName: 'Starter',
  deletionState: 'active',
  ...overrides,
});

describe('attachWorkspaces', () => {
  it('groups the memberships per user, keeps the users in order and puts deleted workspaces last', () => {
    const rows = attachWorkspaces(
      [user('u1'), user('u2'), user('u3')],
      [
        chip('u2', 'a', { deletionState: 'deleted' }),
        chip('u1', 'b'),
        chip('u2', 'c'),
        chip('u2', 'd', { status: 'PENDING' }),
      ],
    );
    expect(rows.map((r) => r.id)).toEqual(['u1', 'u2', 'u3']);
    expect(rows[0]!.workspaces.map((w) => w.membershipId)).toEqual(['b']);
    expect(rows[1]!.workspaces.map((w) => w.membershipId)).toEqual(['c', 'd', 'a']);
    expect(rows[2]!.workspaces).toEqual([]);
    expect(rows[0]!.workspaces[0]).not.toHaveProperty('userId');
  });
});

describe('userListStats', () => {
  it('counts users with a live, active membership, and the deactivated ones', () => {
    const rows = attachWorkspaces(
      [user('u1'), user('u2'), user('u3', { isActive: false }), user('u4')],
      [
        chip('u1', 'a'),
        chip('u2', 'b', { status: 'PENDING' }),
        chip('u3', 'c', { deletionState: 'deleted' }),
        chip('u4', 'd', { deletionState: 'scheduled' }),
      ],
    );
    expect(userListStats(rows)).toEqual({ shown: 4, withWorkspace: 2, withoutWorkspace: 2, deactivated: 1 });
  });
});

describe('membershipStats', () => {
  it('counts live memberships, the managed ones and the open invites', () => {
    const rows = [
      record({ membershipId: 'a', role: 'org:owner' }),
      record({ membershipId: 'b', role: 'org:admin' }),
      record({ membershipId: 'c', role: 'org:member' }),
      record({ membershipId: 'd', role: 'org:admin', status: 'PENDING' }),
      record({ membershipId: 'e', role: 'org:owner', deletedAt: new Date('2026-12-01T00:00:00Z') }),
    ].map(toUserMembershipRow);
    expect(membershipStats(rows)).toEqual({ workspaces: 3, manages: 2, pending: 1 });
  });
});

describe('membershipRoleLabel', () => {
  const labels = { owner: 'Owner', admin: 'Admin', member: 'Member' };

  it('reads the known roles and capitalises the rest', () => {
    expect(membershipRoleLabel('org:owner', labels)).toBe('Owner');
    expect(membershipRoleLabel('org:admin', labels)).toBe('Admin');
    expect(membershipRoleLabel('member', labels)).toBe('Member');
    expect(membershipRoleLabel('org:billing', labels)).toBe('Billing');
    expect(membershipRoleLabel('org:', labels)).toBe('org:');
  });
});

describe('names', () => {
  it('uses the full name, or the email without one', () => {
    expect(userDisplayName({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' })).toBe('Ada Lovelace');
    expect(userDisplayName({ firstName: 'Ada', lastName: null, email: 'ada@example.com' })).toBe('Ada');
    expect(userDisplayName({ firstName: null, lastName: null, email: 'ada@example.com' })).toBe('ada@example.com');
    expect(userInitials({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' })).toBe('AL');
    expect(userInitials({ firstName: null, lastName: null, email: 'grace.hopper@example.com' })).toBe('GH');
  });

  it('links to the user page with the id encoded', () => {
    expect(userHref('user_1')).toBe('/users/user_1');
    expect(userHref('a/b c')).toBe('/users/a%2Fb%20c');
  });
});

describe('likeContains', () => {
  it('matches LIKE wildcards literally', () => {
    expect(likeContains('ada')).toBe('%ada%');
    expect(likeContains('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});

describe('workspaceDeletionState', () => {
  it('prefers deleted over scheduled', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    expect(workspaceDeletionState({ deletedAt: at, scheduledDeletionAt: at })).toBe('deleted');
    expect(workspaceDeletionState({ deletedAt: null, scheduledDeletionAt: at })).toBe('scheduled');
    expect(workspaceDeletionState({ deletedAt: null, scheduledDeletionAt: null })).toBe('active');
  });
});
