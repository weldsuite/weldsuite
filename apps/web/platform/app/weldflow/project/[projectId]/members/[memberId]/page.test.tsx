import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { membersApi } from '@/app/weldflow/lib/api-client';

vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/router', () => ({
  useParams: () => ({ projectId: 'prj_1', memberId: 'pm_1' }),
  useRouter: () => ({ push }),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u_me' } }) }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ isAdmin: true }) }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ membersApi: { get: vi.fn(), getStats: vi.fn(), remove: vi.fn() } }));
vi.mock('@/components/person-detail', () => ({
  PersonDetailLayout: ({ header, content }: {
    header: { name: string; dropdownItems: React.ReactNode };
    content: { stats: { label: string; value: React.ReactNode }[]; tabs: { id: string; content: React.ReactNode }[] };
  }) => (
    <div>
      <h1>{header.name}</h1>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>{header.dropdownItems}</DropdownMenuContent>
      </DropdownMenu>
      {content.stats.map((stat) => <p key={stat.label}>{`${stat.label}: ${String(stat.value)}`}</p>)}
      {content.tabs.map((tab) => <div key={tab.id}>{tab.content}</div>)}
    </div>
  ),
}));

import MemberDetailPage from './page';

const copy = en.projects.members;
const hours = en.projects.dashboard.hoursLogged;

function renderPage(stats: unknown) {
  vi.mocked(membersApi.getStats).mockResolvedValue({ success: true, data: stats } as never);
  render(
    <I18nProvider initialLanguage="en">
      <MemberDetailPage />
    </I18nProvider>,
  );
}

describe('project member page', () => {
  beforeEach(() => {
    vi.mocked(membersApi.get).mockResolvedValue({
      success: true,
      data: { id: 'pm_1', projectId: 'prj_1', userId: 'u_eva', role: 'member', isActive: true, joinedAt: '2026-01-05T00:00:00Z', user: { id: 'u_eva', name: 'Eva', email: 'eva@example.com' } },
    } as never);
  });

  it('shows the real figures and the latest tasks', async () => {
    renderPage({
      tasksAssigned: 3,
      tasksCompleted: 1,
      hoursLogged: 1.92,
      recentTasks: [{ id: 't_1', title: 'Homepage', status: 'done', updatedAt: '2026-10-04T00:00:00.000Z' }],
    });
    expect(await screen.findByRole('heading', { name: 'Eva' })).toBeInTheDocument();
    expect(screen.getByText(`${copy.tasksAssigned}: 3`)).toBeInTheDocument();
    expect(screen.getByText(`${copy.tasksCompleted}: 1`)).toBeInTheDocument();
    expect(screen.getByText(`${hours}: 1.92`)).toBeInTheDocument();
    expect(screen.getByText(/Homepage/)).toBeInTheDocument();
  });

  it('opens without hours and without a task list', async () => {
    renderPage({ tasksAssigned: 0, tasksCompleted: 0, hoursLogged: null });
    expect(await screen.findByRole('heading', { name: 'Eva' })).toBeInTheDocument();
    expect(screen.getByText(`${hours}: –`)).toBeInTheDocument();
    expect(screen.getByText(copy.noRecentActivity)).toBeInTheDocument();
  });

  it('removes the member after asking, and goes back to the members', async () => {
    vi.mocked(membersApi.remove).mockResolvedValue({ success: true } as never);
    const user = userEvent.setup();
    renderPage({ tasksAssigned: 0, tasksCompleted: 0, hoursLogged: null });
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: copy.removeFromProjectMenuItem }));
    await screen.findByRole('dialog', { name: copy.confirmRemoveMember.replace('{name}', 'Eva') });
    expect(membersApi.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: en.common.actions.remove }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.memberRemovedFromProject));
    expect(membersApi.remove).toHaveBeenCalledWith('prj_1', 'u_eva');
    expect(push).toHaveBeenCalledWith('/weldflow/project/prj_1/members');
  });
});
