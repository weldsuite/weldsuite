import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { UserRow, UserWorkspaceChip } from '@/lib/users';
import { UsersPage } from './view';

// The router hook and the router's Link need the running app; the page only renders them.
vi.mock('@/lib/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const chip = (id: string, overrides: Partial<UserWorkspaceChip> = {}): UserWorkspaceChip => ({
  membershipId: `uw_${id}`,
  workspaceId: `ws_${id}`,
  workspaceName: `Workspace ${id}`,
  role: 'org:member',
  status: 'ACTIVE',
  planName: 'Starter',
  deletionState: 'active',
  ...overrides,
});

const user = (id: string, overrides: Partial<UserRow> = {}): UserRow => ({
  id,
  email: `${id}@example.com`,
  firstName: null,
  lastName: null,
  imageUrl: null,
  isActive: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  workspaces: [],
  ...overrides,
});

const users = [
  user('ada', {
    firstName: 'Ada',
    lastName: 'Lovelace',
    workspaces: [
      chip('acme', { workspaceName: 'Acme', role: 'org:owner', planName: 'Business' }),
      chip('globex', { workspaceName: 'Globex', status: 'PENDING', planName: null }),
      chip('initech', { workspaceName: 'Initech', deletionState: 'deleted' }),
      chip('hooli', { workspaceName: 'Hooli' }),
      chip('umbrella', { workspaceName: 'Umbrella' }),
    ],
  }),
  user('grace', { isActive: false }),
];

const page = (props: Partial<Parameters<typeof UsersPage>[0]> = {}) =>
  renderToStaticMarkup(<UsersPage users={users} search="" {...props} />);

describe('UsersPage', () => {
  it('lists every user with a link to their page, their state and the stats', () => {
    const html = page();
    expect(html).toContain('Users');
    expect(html).toContain('href="/users/ada"');
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('ada@example.com');
    expect(html).toContain('href="/users/grace"');
    expect(html).toContain('Deactivated');
    expect(html).toContain('Users shown');
    expect(html).toContain('With a workspace');
    expect(html).toContain('Without a workspace');
    expect(html).toContain('<caption');
    expect(html).toContain('scope="row"');
  });

  it('shows the first workspaces as chips with role and plan, and links to the rest', () => {
    const html = page();
    expect(html).toContain('href="/workspaces/ws_acme"');
    expect(html).toContain('Owner');
    expect(html).toContain('Business');
    expect(html).toContain('No plan');
    expect(html).toContain('invited');
    expect(html).toContain('deleted');
    expect(html).not.toContain('Hooli');
    expect(html).toContain('+2 more');
    expect(html).toContain('No workspaces');
  });

  it('has a search form that also works without script', () => {
    const html = page({ search: 'ada' });
    expect(html).toContain('<search>');
    expect(html).toContain('action="/users"');
    expect(html).toContain('type="search"');
    expect(html).toContain('name="search"');
    expect(html).toContain('value="ada"');
  });

  it('says when nothing matches the search, or there are no users', () => {
    expect(page({ users: [], search: 'zed' })).toContain('No users match “zed”.');
    expect(page({ users: [] })).toContain('No users yet.');
  });

  it('says the list is cut off at its limit', () => {
    const many = Array.from({ length: 200 }, (_, i) => user(`u${i}`));
    expect(page({ users: many })).toContain('Showing the newest 200 users.');
    expect(page()).not.toContain('Showing the newest');
  });
});
