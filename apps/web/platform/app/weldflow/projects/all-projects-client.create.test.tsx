import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ create: vi.fn(), fromTemplate: vi.fn(), success: vi.fn() }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ projectsApi: { create: state.create }, membersApi: { list: vi.fn() } }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => {} }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('@/lib/router/use-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/realtime/react', () => ({ useTopic: () => {} }));
vi.mock('sonner', () => ({ toast: { success: state.success, error: vi.fn() } }));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: ({ createButton }: { createButton: { label: string; onClick: () => void } }) => (
    <button type="button" onClick={createButton.onClick}>{createButton.label}</button>
  ),
}));
vi.mock('@/components/team-member-details-panel', () => ({ TeamMemberDetailsPanel: () => null }));
vi.mock('../components/delete-project-dialog', () => ({ DeleteProjectDialog: () => null }));
vi.mock('@/hooks/queries/use-project-closing-queries', () => ({
  useCreateProjectFromTemplate: () => ({ mutateAsync: state.fromTemplate }),
}));
vi.mock('../components/template-picker', () => ({
  TemplatePicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('tpl_1')}>pick-template</button>
  ),
}));
vi.mock('../components/template-project-form', () => ({
  TemplateProjectForm: ({ onSubmit, onCancel }: { onSubmit: (input: { name: string }) => Promise<void>; onCancel: () => void }) => (
    <>
      <button type="button" onClick={() => void onSubmit({ name: 'Portal' })}>use-template</button>
      <button type="button" onClick={onCancel}>leave-template</button>
    </>
  ),
}));

import { AllProjectsClient } from './all-projects-client';

async function openDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <AllProjectsClient initialProjects={[]} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'New Project' }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.create.mockResolvedValue({ success: true, data: { id: 'p1', name: 'Portal', status: 'Planning' } });
  state.fromTemplate.mockResolvedValue({});
});

describe('All Projects, new project', () => {
  it('sends the budget that was filled in', async () => {
    const user = await openDialog();
    await user.type(screen.getByLabelText('Name'), 'Portal');
    await user.type(screen.getByLabelText('Budget amount'), '1000');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    expect(state.create.mock.calls[0][0]).toMatchObject({ name: 'Portal', budgetedAmount: '1000', budgetCurrency: 'EUR' });
  });

  it('does not create with a budget that is not an amount', async () => {
    const user = await openDialog();
    await user.type(screen.getByLabelText('Name'), 'Portal');
    await user.type(screen.getByLabelText('Budget amount'), 'lots');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));
    expect(state.create).not.toHaveBeenCalled();
  });

  it('creates from a picked template', async () => {
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'pick-template' }));
    await user.click(screen.getByRole('button', { name: 'use-template' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(state.fromTemplate).toHaveBeenCalledWith({ id: 'tpl_1', data: { name: 'Portal' } });
    expect(state.create).not.toHaveBeenCalled();
  });

  it('closes from the template form', async () => {
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'pick-template' }));
    await user.click(screen.getByRole('button', { name: 'leave-template' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
