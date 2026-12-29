import type { ReactNode } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  projectsApi: { create: state.create, update: state.update },
  membersApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: { id: 'u1', fullName: 'Robin Smit', imageUrl: '' } }),
}));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => {} }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('@/lib/router/use-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/realtime/react', () => ({ useTopic: () => {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: ({ items, renderRow, createButton }: {
    items: unknown[];
    renderRow: (item: unknown) => ReactNode;
    createButton: { label: string; onClick: () => void };
  }) => (
    <>
      <button type="button" onClick={createButton.onClick}>{createButton.label}</button>
      {items.map(renderRow)}
    </>
  ),
}));
vi.mock('@weldsuite/ui/components/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect: (date?: Date) => void }) => (
    <>
      <button type="button" onClick={() => onSelect(new Date(2026, 11, 22))}>pick 22</button>
      <button type="button" onClick={() => onSelect(undefined)}>pick again</button>
    </>
  ),
}));
vi.mock('@/components/team-member-details-panel', () => ({ TeamMemberDetailsPanel: () => null }));
vi.mock('../components/delete-project-dialog', () => ({ DeleteProjectDialog: () => null }));
vi.mock('@/hooks/queries/use-project-closing-queries', () => ({ useCreateProjectFromTemplate: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('../components/template-picker', () => ({ TemplatePicker: () => null }));

import { AllProjectsClient } from './all-projects-client';

beforeAll(() => { vi.stubEnv('TZ', 'Europe/Amsterdam'); });
afterAll(() => { vi.unstubAllEnvs(); });

// 20 December in Amsterdam.
const project = { id: 'p1', name: 'Portal', status: 'Active', endDate: '2026-12-19T23:00:00.000Z', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
const projects = [project];

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <AllProjectsClient initialProjects={projects} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.update.mockResolvedValue({ success: true });
  state.create.mockResolvedValue({ success: true, data: { id: 'p2' } });
});

describe('All Projects, due date', () => {
  it('shows the day it falls on here, and the picked day after a change', async () => {
    const user = mount();
    await user.click(await screen.findByRole('button', { name: /Dec 20/ }));
    await user.click(screen.getByRole('button', { name: 'pick 22' }));
    expect(await screen.findByText(/Dec 22/)).toBeInTheDocument();
    expect(state.update).toHaveBeenCalledWith('p1', { endDate: '2026-12-21T23:00:00.000Z' });
  });

  it.each(['Clear', 'pick again'])('clears the date with null (%s)', async (name) => {
    const user = mount();
    await user.click(await screen.findByRole('button', { name: /Dec 20/ }));
    await user.click(screen.getByRole('button', { name: new RegExp(name) }));
    expect(state.update).toHaveBeenCalledWith('p1', { endDate: null });
    await waitFor(() => expect(screen.queryByText(/Dec 20/)).toBeNull());
  });
});

describe('All Projects, a new project', () => {
  it('shows the entered name and its creator as the owner', async () => {
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'New Project' }));
    await user.type(screen.getByLabelText('Name'), 'Webshop');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));
    expect(await screen.findByText('Webshop')).toBeInTheDocument();
    expect(screen.getByText('Robin')).toBeInTheDocument();
  });
});
