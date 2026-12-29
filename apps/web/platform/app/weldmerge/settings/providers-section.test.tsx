import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeRepositoryDto } from '@weldsuite/app-api-client/schemas/weldmerge';
import { ProvidersSection } from './providers-section';

const state = vi.hoisted(() => ({
  connect: vi.fn(),
  flag: true,
  can: { connections: true, security: true },
  connections: { isLoading: false, isError: false, data: [] as unknown[], refetch: vi.fn() },
  repositories: { isLoading: false, isError: false, data: [] as unknown[], refetch: vi.fn() },
  toggle: { isPending: false, mutate: vi.fn() },
  scan: { mutate: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => (key === 'merge_security:manage' ? state.can.security : state.can.connections),
}));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlag: () => state.flag }));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({
  useToggleMergeSecurityScan: () => state.toggle,
  useStartMergeScan: () => state.scan,
}));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useConnectMergeGithub: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMergeConnections: () => state.connections,
  useMergeRepositories: () => state.repositories,
  useMergeTeams: () => ({ data: [] }),
  useRemoveMergeConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveMergeRepository: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSyncMergeRepository: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMergeRepository: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldmerge-sync-queries', () => ({
  useConnectMergeGitlab: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useImportMergeIssues: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('./use-provider-connect', () => ({ useProviderConnect: () => ({ connect: state.connect }) }));
vi.mock('./provider-card', () => ({
  ProviderCard: ({ provider, onConnect }: { provider: string; onConnect: (provider: string) => void }) => (
    <button type="button" onClick={() => onConnect(provider)}>{`connect ${provider}`}</button>
  ),
}));
vi.mock('./add-repositories-dialog', () => ({ AddRepositoriesDialog: () => null }));
vi.mock('../components/gitlab-token-dialog', () => ({ GitlabTokenDialog: () => null }));

const tm = en.weldmerge;
const tsec = tm.security.repository;

const repository = (patch: Partial<MergeRepositoryDto>): MergeRepositoryDto => ({
  id: 'mrp_1',
  connectionId: 'mcn_1',
  provider: 'github',
  externalId: '1',
  fullName: 'acme/api',
  defaultBranch: 'main',
  private: false,
  url: null,
  teamId: null,
  issueSync: 'off',
  prSync: true,
  externalProject: null,
  openPullRequestCount: 0,
  lastSyncedAt: null,
  securityScan: true,
  securityLastScanId: null,
  securityScannedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...patch,
});

const apiError = (code: string, details?: unknown) =>
  new ApiError('refused', 429, { error: { code, message: 'refused', details } });

const openRowActions = async (user: ReturnType<typeof userEvent.setup>, row: string) => {
  const tableRow = screen.getByText(row).closest('[class*="group"]') as HTMLElement;
  await user.click(within(tableRow).getByRole('button', { name: /actions/i }));
};

beforeEach(() => {
  state.connect.mockReset().mockResolvedValue(undefined);
  state.flag = true;
  state.can = { connections: true, security: true };
  state.connections = { isLoading: false, isError: false, data: [], refetch: vi.fn() };
  state.repositories = {
    isLoading: false,
    isError: false,
    data: [repository({}), repository({ id: 'mrp_2', fullName: 'acme/web', securityScan: false })],
    refetch: vi.fn(),
  };
  state.toggle = { isPending: false, mutate: vi.fn() };
  state.scan = { mutate: vi.fn() };
  state.toast.success.mockClear();
  state.toast.error.mockClear();
  state.toast.message.mockClear();
});

describe('ProvidersSection connect', () => {
  it('adopts the first GitHub installation, and goes to GitHub for another organisation', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ProvidersSection installed={false} />);
    await user.click(screen.getByRole('button', { name: 'connect github' }));
    expect(state.connect).toHaveBeenLastCalledWith('github', { reconnect: false });
    unmount();

    state.connections.data = [{ id: 'mcn_1', provider: 'github', status: 'active', accountLogin: 'acme' }];
    render(<ProvidersSection installed={false} />);
    await user.click(screen.getByRole('button', { name: 'connect github' }));
    expect(state.connect).toHaveBeenLastCalledWith('github', { reconnect: true });
  });
});

describe('ProvidersSection repository security', () => {
  it('has no security column while the feature is off', () => {
    state.flag = false;
    render(<ProvidersSection installed={false} />);
    expect(screen.queryByText(tsec.columnTitle)).toBeNull();
    expect(screen.queryByLabelText(`${tsec.toggle}: acme/api`)).toBeNull();
  });

  it('shows a scanning switch per repository reflecting whether it is scanned', () => {
    render(<ProvidersSection installed={false} />);
    expect(screen.getByText(tsec.columnTitle)).toBeTruthy();
    const scanned = screen.getByLabelText(`${tsec.toggle}: acme/api`);
    const unscanned = screen.getByLabelText(`${tsec.toggle}: acme/web`);
    expect(scanned.getAttribute('aria-checked')).toBe('true');
    expect(unscanned.getAttribute('aria-checked')).toBe('false');
    expect(scanned.getAttribute('title')).toBe(tsec.toggleDescription);
  });

  it('turns scanning on for a repository', async () => {
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);
    await user.click(screen.getByLabelText(`${tsec.toggle}: acme/web`));
    expect(state.toggle.mutate).toHaveBeenCalledWith(
      { id: 'mrp_2', securityScan: true },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it('says why a refused toggle failed', async () => {
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);
    await user.click(screen.getByLabelText(`${tsec.toggle}: acme/web`));
    const { onError } = state.toggle.mutate.mock.calls[0]?.[1] as { onError: (error: unknown) => void };

    onError(apiError('SECURITY_REPOSITORY_LIMIT', { max: 5 }));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.limitReached.replace('{max}', '5'));
    onError(apiError('SECURITY_REPOSITORY_LIMIT'));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.limitReachedUnknown);
    onError(apiError('SCANNING_UNAVAILABLE'));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.scanningUnavailable);
    onError(new Error('network'));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.updateFailed);
  });

  it('disables the switch without merge_security:manage and says what is needed', () => {
    state.can.security = false;
    render(<ProvidersSection installed={false} />);
    const toggle = screen.getByLabelText(`${tsec.toggle}: acme/api`) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute('title')).toBe(tsec.needsPermission);
  });

  it('disables the switches while a toggle is saving', () => {
    state.toggle.isPending = true;
    render(<ProvidersSection installed={false} />);
    expect((screen.getByLabelText(`${tsec.toggle}: acme/api`) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers "Scan now" only for a scanned repository and queues the scan', async () => {
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);

    await openRowActions(user, 'acme/web');
    expect(screen.queryByRole('menuitem', { name: tsec.scanNow })).toBeNull();
    await user.keyboard('{Escape}');

    await openRowActions(user, 'acme/api');
    await user.click(await screen.findByRole('menuitem', { name: tsec.scanNow }));
    expect(state.scan.mutate).toHaveBeenCalledWith('mrp_1', expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }));

    const callbacks = state.scan.mutate.mock.calls[0]?.[1] as { onSuccess: () => void; onError: (error: unknown) => void };
    callbacks.onSuccess();
    expect(state.toast.success).toHaveBeenCalledWith(tsec.scanQueued);
    callbacks.onError(apiError('SCAN_RATE_LIMITED', { retryAfterSeconds: 120 }));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.rateLimited.replace('{minutes}', '2'));
    callbacks.onError(apiError('SCAN_RATE_LIMITED'));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.rateLimited.replace('{minutes}', '5'));
    callbacks.onError(apiError('SCANNING_OFF'));
    expect(state.toast.error).toHaveBeenLastCalledWith(tsec.scanningOff);
  });

  it('still offers "Scan now" to someone who may manage security but not connections', async () => {
    state.can.connections = false;
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);
    await openRowActions(user, 'acme/api');
    expect(await screen.findByRole('menuitem', { name: tsec.scanNow })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: en.common.actions.remove })).toBeNull();
  });

  it('has no row actions without either permission', () => {
    state.can = { connections: false, security: false };
    render(<ProvidersSection installed={false} />);
    expect(screen.queryByRole('button', { name: /actions/i })).toBeNull();
  });

  it('keeps remove next to "Scan now" for a connection manager', async () => {
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);
    await openRowActions(user, 'acme/api');
    expect(await screen.findByRole('menuitem', { name: tsec.scanNow })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: en.common.actions.remove })).toBeTruthy();
  });
});

describe('ProvidersSection states', () => {
  it('shows an error whose retry refetches both lists', async () => {
    state.connections.isError = true;
    const user = userEvent.setup();
    render(<ProvidersSection installed={false} />);
    expect(screen.getByText(tm.loadFailed)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: tm.retry }));
    expect(state.connections.refetch).toHaveBeenCalledTimes(1);
    expect(state.repositories.refetch).toHaveBeenCalledTimes(1);
  });

  it('says no repository is followed yet', () => {
    state.repositories.data = [];
    render(<ProvidersSection installed={false} />);
    expect(screen.getByText(tm.settings.repositories.empty)).toBeTruthy();
  });

  it('warns about a refused installation', () => {
    render(<ProvidersSection installed={false} installError="installation_taken" />);
    expect(screen.getByText(tm.sync.providers.installErrors.installationTaken)).toBeTruthy();
  });
});
