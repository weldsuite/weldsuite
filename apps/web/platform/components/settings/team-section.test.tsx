import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TeamSection, type TeamMember } from './team-section';

const env = vi.hoisted(() => ({ isPersonal: false }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/lib/router', () => ({ Link: () => null }));
vi.mock('@/contexts/presence-context', () => ({ usePresence: () => ({ getStatus: () => undefined }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceRoles: () => ({ data: undefined }) }));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));
vi.mock('@/components/invite-member-dialog', () => ({ InviteMemberDialog: () => null }));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => <div>filters</div> }));

const ann: TeamMember = {
  id: 'mbr_ann',
  email: 'ann@example.com',
  name: 'Ann',
  role: 'USER',
  workspaceRole: 'MEMBER',
  status: 'ACTIVE',
  createdAt: new Date('2026-01-01'),
  workspaces: [{ id: 'team_1', name: 'Sales', slug: 'sales' }],
};
const bob: TeamMember = { ...ann, id: 'mbr_bob', email: 'bob@example.com', name: 'Bob', workspaces: [] };

function show(users: TeamMember[] = [ann, bob], searchQuery = '') {
  return render(
    <TeamSection
      users={users}
      searchQuery={searchQuery}
      onSearchChange={vi.fn()}
      onViewMember={vi.fn()}
      onDeleteMember={vi.fn()}
    />,
  );
}

beforeEach(() => {
  env.isPersonal = false;
});

describe('TeamSection', () => {
  it("has a company's teams and filters", () => {
    show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('sweep.settings.team.title');
    expect(screen.getByText('Sales')).toBeInTheDocument();
    expect(screen.getByText('sweep.settings.team.noTeams')).toBeInTheDocument();
    expect(screen.getByText('filters')).toBeInTheDocument();
  });

  describe('with more members than fit on a page', () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ ...ann, id: `mbr_${i}`, name: `Member ${i + 1}`, email: `m${i + 1}@example.com` }));

    it('pages through all of them', () => {
      show(many);
      expect(screen.getByText('Member 20')).toBeInTheDocument();
      expect(screen.queryByText('Member 21')).toBeNull();
      const next = screen.getByRole('button', { name: /team\.next/ });
      for (let i = 0; i < 6; i++) fireEvent.click(next);
      expect(screen.getByText('Member 130')).toBeInTheDocument();
      expect(next).toBeDisabled();
    });

    it('finds someone who is not on the first page (TASK-853)', () => {
      show(many, 'member 57');
      expect(screen.getByText('Member 57')).toBeInTheDocument();
      expect(screen.queryByText('sweep.settings.team.noMembersFound')).toBeNull();
    });
  });

  it('is a plain list of members for private people', () => {
    env.isPersonal = true;
    show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('settings.menu.members');
    expect(screen.getByText('Ann')).toBeInTheDocument();
    expect(screen.queryByText('sweep.settings.team.table.teams')).toBeNull();
    expect(screen.queryByText('Sales')).toBeNull();
    expect(screen.queryByText('filters')).toBeNull();
  });
});
