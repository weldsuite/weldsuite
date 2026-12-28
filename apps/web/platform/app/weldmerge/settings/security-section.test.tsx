import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { SecuritySection } from './security-section';

const state = vi.hoisted(() => ({
  flag: true as boolean | undefined,
  can: { read: true, manage: true },
  settings: { isLoading: false, isError: false, isSuccess: true, data: undefined as unknown, refetch: vi.fn() },
  update: vi.fn(),
}));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => (key === 'merge_security:manage' ? state.can.manage : state.can.read),
}));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlagStatus: () => state.flag }));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useMergeTeams: () => ({ data: [{ id: 'mtm_1', name: 'Platform', key: 'PLAT' }] }),
}));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({
  useMergeSecuritySettings: () => state.settings,
  useUpdateMergeSecuritySettings: () => ({ mutateAsync: state.update, isPending: false }),
}));

const policy = {
  prScans: true,
  prFailSeverity: 'high',
  failOnError: false,
  scanForkPullRequests: false,
  ignoreDevDependenciesInPr: false,
  allRepositories: false,
  enabledKinds: ['dependency', 'secret', 'code', 'config', 'licence'],
  ignorePaths: [],
  disabledRules: [],
  licenceAllow: [],
  licenceDeny: [],
  licenceMode: 'report',
  autoIssueSeverity: null,
  autoIssueTeamId: null,
  slaDays: { critical: 7, high: 30, medium: 90, low: null },
  storeSnippets: false,
  githubChecks: 'ok',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const ts = en.weldmerge.security.settings;

beforeEach(() => {
  state.flag = true;
  state.can = { read: true, manage: true };
  state.settings = { isLoading: false, isError: false, isSuccess: true, data: policy, refetch: vi.fn() };
  state.update = vi.fn().mockResolvedValue({});
});

describe('SecuritySection', () => {
  it('says so while the feature is off', () => {
    state.flag = false;
    render(<SecuritySection />);
    expect(screen.getByText(ts.flagOff)).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('shows the GitHub Checks notice only when the permission is missing', () => {
    const { unmount } = render(<SecuritySection />);
    expect(screen.queryByText(/WeldMerge Security" check/)).toBeNull();
    unmount();
    state.settings = { ...state.settings, data: { ...policy, githubChecks: 'missing' } };
    render(<SecuritySection />);
    expect(screen.getByText(ts.githubChecksMissing)).toBeTruthy();
  });

  it('is read-only without merge_security:manage', () => {
    state.can.manage = false;
    render(<SecuritySection />);
    expect(screen.getByText(ts.readOnly)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.save })).toBeNull();
    expect(screen.getByLabelText(ts.prScans).matches(':disabled')).toBe(true);
  });

  it('opens when the policy arrives after the tab (TASK-855)', () => {
    state.settings = { ...state.settings, isLoading: true, isSuccess: false, data: undefined };
    const view = render(<SecuritySection />);
    state.settings = { ...state.settings, isLoading: false, isSuccess: true, data: policy };
    view.rerender(<SecuritySection />);
    expect(screen.getByLabelText(ts.prScans)).toBeChecked();
  });

  it('saves the whole policy after a change', async () => {
    render(<SecuritySection />);
    // The save bar shows only once something changed.
    expect(screen.queryByRole('button', { name: ts.save })).toBeNull();
    fireEvent.click(screen.getByLabelText(ts.failOnError));
    const save = await screen.findByRole('button', { name: ts.save });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(state.update).toHaveBeenCalled());
    expect(state.update.mock.calls[0]?.[0]).toMatchObject({
      failOnError: true,
      prFailSeverity: 'high',
      slaDays: { critical: 7, high: 30, medium: 90, low: null },
      autoIssueSeverity: null,
    });
  });

  it('refuses a licence that is not an SPDX id', async () => {
    render(<SecuritySection />);
    fireEvent.change(screen.getByLabelText(ts.licenceAllow), { target: { value: 'not valid!' } });
    fireEvent.click(screen.getByRole('button', { name: ts.save }));
    expect(await screen.findByText('not valid! is not a valid SPDX licence id.')).toBeTruthy();
    expect(state.update).not.toHaveBeenCalled();
  });
});
