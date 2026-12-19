import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { UserApp } from '@/hooks/queries/use-user-apps-queries';

const client = vi.hoisted(() => ({ put: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://app.test.weldsuite.eu' }));
vi.mock('@/lib/runtime-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/runtime-config')>()),
  publicEnv: () => undefined,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { AppGitSection } from './app-git-section';

const APP = {
  id: 'uapp_1',
  code: 'weldcoach',
  name: 'WeldCoach',
  gitRepository: null,
  gitBranch: null,
  gitWorkflow: null,
  gitRepositoryId: null,
  gitConnectedBy: null,
  gitConnectedAt: null,
} as unknown as UserApp;

const CONNECTED = {
  ...APP,
  gitRepository: 'weldsuite/weldcoach',
  gitBranch: 'release',
  gitWorkflow: 'deploy-weld-app.yml',
  gitConnectedAt: '2026-12-19T12:00:00.000Z',
} as UserApp;

function renderSection(app: UserApp, canDevelop = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLanguage="en">
        <AppGitSection app={app} canDevelop={canDevelop} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  client.put.mockReset().mockResolvedValue({ data: CONNECTED });
  client.delete.mockReset().mockResolvedValue({ data: APP });
  toast.success.mockReset();
  toast.error.mockReset();
});

afterEach(cleanup);

describe('AppGitSection', () => {
  it('connects a pasted GitHub address as owner/name, with the defaults', async () => {
    const user = userEvent.setup();
    renderSection(APP);

    expect(screen.getByRole('region', { name: 'Deploy from GitHub' })).toBeInTheDocument();
    expect(screen.getByLabelText('Branch')).toHaveValue('main');
    expect(screen.getByLabelText('Workflow file')).toHaveValue('deploy-weld-app.yml');

    await user.type(screen.getByLabelText('Repository'), 'https://github.com/weldsuite/weldcoach.git');
    await user.click(screen.getByRole('button', { name: 'Connect repository' }));

    await waitFor(() =>
      expect(client.put).toHaveBeenCalledWith('/user-apps/uapp_1/git', {
        repository: 'weldsuite/weldcoach',
        branch: 'main',
        workflow: 'deploy-weld-app.yml',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('Repository connected');
  });

  it('says what is wrong instead of sending a name GitHub would not take', async () => {
    const user = userEvent.setup();
    renderSection(APP);

    await user.type(screen.getByLabelText('Repository'), 'weldcoach');
    await user.clear(screen.getByLabelText('Workflow file'));
    await user.type(screen.getByLabelText('Workflow file'), 'deploy');
    await user.click(screen.getByRole('button', { name: 'Connect repository' }));

    expect(
      await screen.findByText('Enter the repository as owner/name, for example weldsuite/weldcoach.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter a workflow file name ending in .yml, for example deploy-weld-app.yml.'),
    ).toBeInTheDocument();
    expect(client.put).not.toHaveBeenCalled();
  });

  it('shows the server’s refusal', async () => {
    const user = userEvent.setup();
    client.put.mockRejectedValue(new Error('App not found'));
    renderSection(APP);

    await user.type(screen.getByLabelText('Repository'), 'weldsuite/weldcoach');
    await user.click(screen.getByRole('button', { name: 'Connect repository' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('App not found'));
  });

  it('only tells a member who may not develop that nothing is connected', () => {
    renderSection(APP, false);

    expect(screen.getByText('No repository connected.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect repository' })).not.toBeInTheDocument();
  });

  it('shows the connection and the workflow to add', () => {
    renderSection(CONNECTED);

    expect(screen.getByRole('link', { name: 'weldsuite/weldcoach' })).toHaveAttribute(
      'href',
      'https://github.com/weldsuite/weldcoach',
    );
    expect(screen.getByText('release')).toBeInTheDocument();
    const snippet = screen.getByLabelText('Add this workflow to the repository as .github/workflows/deploy-weld-app.yml:');
    expect(snippet).toHaveTextContent('branches: ["release"]');
    expect(snippet).toHaveTextContent('WELD_API_URL: "https://app.test.weldsuite.eu"');
    expect(screen.getByRole('button', { name: 'Copy workflow' })).toBeInTheDocument();
  });

  it('edits the connection and can be cancelled', async () => {
    const user = userEvent.setup();
    renderSection(CONNECTED);

    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText('Repository')).toHaveValue('weldsuite/weldcoach');
    expect(screen.getByLabelText('Branch')).toHaveValue('release');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('link', { name: 'weldsuite/weldcoach' })).toBeInTheDocument();
  });

  it('disconnects after confirming', async () => {
    const user = userEvent.setup();
    renderSection(CONNECTED);

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect weldsuite/weldcoach?' });
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/user-apps/uapp_1/git'));
    expect(toast.success).toHaveBeenCalledWith('Repository disconnected');
  });

  it('hides the edit buttons from a member who may not develop', () => {
    renderSection(CONNECTED, false);

    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });
});
