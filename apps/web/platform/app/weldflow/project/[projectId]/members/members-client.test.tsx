import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { membersApi } from '@/app/weldflow/lib/api-client';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u_me' } }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  membersApi: { list: vi.fn(), available: vi.fn(), remove: vi.fn() },
}));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));
vi.mock('@/components/team-member-details-panel', () => ({
  TeamMemberDetailsPanel: () => null,
  fromProjectMember: vi.fn(),
}));

import { MembersClient } from './members-client';

const copy = en.projects.members;
const eva = {
  id: 'pm_1',
  userId: 'u_eva',
  role: 'member',
  isActive: true,
  joinedAt: '2026-01-05T00:00:00Z',
  user: { id: 'u_eva', name: 'Eva', email: 'eva@example.com' },
};

/** Opens the question whether to remove Eva from the project. */
async function askToRemoveEva() {
  const user = userEvent.setup();
  render(
    <I18nProvider initialLanguage="en">
      <MembersClient projectId="prj_1" initialMembers={[eva]} initialAvailableUsers={[]} isAdmin canWrite isViewer={false} />
    </I18nProvider>,
  );
  await user.click(within(screen.getByRole('row', { name: /Eva/ })).getByRole('button'));
  await user.click(await screen.findByRole('menuitem', { name: copy.removeFromProject }));
  await screen.findByRole('dialog', { name: copy.confirmRemoveMember.replace('{name}', 'Eva') });
  return user;
}

describe('MembersClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(membersApi.list).mockResolvedValue({ success: true, data: [] } as never);
    vi.mocked(membersApi.available).mockResolvedValue({ success: true, data: [] } as never);
    vi.mocked(membersApi.remove).mockResolvedValue({ success: true } as never);
  });

  it('removes a member once confirmed', async () => {
    const user = await askToRemoveEva();
    await user.click(screen.getByRole('button', { name: en.common.actions.remove }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.memberRemoved));
    expect(membersApi.remove).toHaveBeenCalledWith('prj_1', 'u_eva');
  });

  it('keeps the member on Cancel', async () => {
    const user = await askToRemoveEva();
    await user.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(membersApi.remove).not.toHaveBeenCalled();
  });
});
