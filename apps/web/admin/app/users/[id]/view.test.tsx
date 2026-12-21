import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { toUserMembershipRow, type MembershipRecord, type UserDetail as UserDetailRow } from '@/lib/users';
import { UserDetailPage } from './view';
import { UserDetail } from './user-detail';

// The router's Link needs the running app; the page only renders it.
vi.mock('@/components/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const user: UserDetailRow = {
  id: 'user_ada',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  imageUrl: null,
  jobTitle: 'CTO',
  isActive: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
};

const record = (overrides: Partial<MembershipRecord> = {}): MembershipRecord => ({
  membershipId: 'uw_1',
  role: 'org:owner',
  status: 'ACTIVE',
  invitedAt: null,
  joinedAt: new Date('2026-11-02T09:00:00Z'),
  createdAt: new Date('2026-11-01T09:00:00Z'),
  workspaceId: 'ws_acme',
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
  accountId: 'bac_1',
  unitAmount: 1800,
  accountCurrency: 'EUR',
  nextChargeAt: new Date('2027-01-01T00:00:00Z'),
  pastDueSince: null,
  ...overrides,
});

const memberships = [
  record(),
  record({
    membershipId: 'uw_2',
    role: 'org:member',
    status: 'PENDING',
    joinedAt: null,
    invitedAt: new Date('2026-12-10T09:00:00Z'),
    workspaceId: 'ws_globex',
    name: 'Globex',
    slug: 'globex',
    subscriptionStatus: null,
    subscriptionCycle: 'yearly',
    compGrantedAt: new Date('2026-12-01T00:00:00Z'),
    compEndsAt: new Date('2027-06-01T00:00:00Z'),
    accountId: null,
    unitAmount: null,
    accountCurrency: null,
    nextChargeAt: null,
  }),
  record({
    membershipId: 'uw_3',
    workspaceId: 'ws_initech',
    name: 'Initech',
    slug: 'initech',
    planId: null,
    planName: null,
    planSlug: null,
    accountId: null,
    unitAmount: null,
    deletedAt: new Date('2026-12-15T00:00:00Z'),
  }),
].map(toUserMembershipRow);

const page = (props: Partial<Parameters<typeof UserDetailPage>[0]> = {}) =>
  renderToStaticMarkup(
    <UserDetailPage
      user={user}
      memberships={memberships}
      plans={[]}
      canWrite
      changeable={[]}
      accounts={{}}
      seatsInUse={{}}
      {...props}
    />,
  );

describe('UserDetailPage', () => {
  it('shows the user with their id, email and state', () => {
    const html = page();
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('ada@example.com');
    expect(html).toContain('user_ada');
    expect(html).toContain('CTO');
    expect(html).toContain('href="/users"');
    expect(html).toContain('Active');
  });

  it('shows every membership with its workspace, role and state', () => {
    const html = page();
    expect(html).toContain('href="/workspaces/ws_acme"');
    expect(html).toContain('href="/workspaces/ws_globex"');
    expect(html).toContain('Owner');
    expect(html).toContain('Member');
    expect(html).toContain('Pending');
    expect(html).toContain('Joined');
    expect(html).toContain('Invited');
    expect(html).toContain('Deleted');
  });

  it('shows the billing: plan, cycle, seats, status, comp and a custom seat price against the list price', () => {
    const html = page();
    expect(html).toContain('Business');
    expect(html).toContain('Monthly');
    expect(html).toContain('Yearly');
    expect(html).toContain('€18.00 per seat per month');
    expect(html).toContain('Custom');
    expect(html).toContain('List price €25.00');
    // Globex has no Mollie account: the yearly list price, not custom.
    expect(html).toContain('€250.00 per seat per year');
    expect(html).toContain('Comp');
    expect(html).toContain('Next charge');
    expect(html).toContain('No plan');
  });

  it('counts the live memberships', () => {
    const html = page();
    expect(html).toContain('Owner or admin');
    expect(html).toContain('Pending invites');
  });

  it('says when the user has no workspace', () => {
    expect(page({ memberships: [] })).toContain('This user belongs to no workspace and has no open invites.');
  });

  it('renders a footer per workspace only when there are actions', () => {
    expect(page()).not.toContain('data-slot="card-footer"');
    const html = renderToStaticMarkup(
      <UserDetail
        user={user}
        memberships={memberships}
        renderActions={(m) => <button type="button">{`act ${m.workspace.workspaceId}`}</button>}
      />,
    );
    expect(html).toContain('data-slot="card-footer"');
    expect(html).toContain('act ws_acme');
  });

  it('offers Change plan on the workspaces staff may change, and End comp on a comped one', () => {
    const html = page({ changeable: ['ws_acme', 'ws_globex'] });
    expect(html.match(/>Change plan</g)).toHaveLength(2);
    // Globex is comped; Acme isn't, and deleted Initech gets nothing.
    expect(html.match(/>End comp</g)).toHaveLength(1);
    expect(html.match(/data-slot="card-footer"/g)).toHaveLength(2);
  });

  it('gives a viewer no plan actions', () => {
    const html = page({ changeable: ['ws_acme'], canWrite: false });
    expect(html).not.toContain('Change plan');
    expect(html).not.toContain('data-slot="card-footer"');
  });
});
