import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeFindingDetail } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { toast } from 'sonner';
import WeldMergeFindingPage from './page';

type MutateOptions = { onSuccess?: (result: unknown) => void; onError?: () => void };

const state = vi.hoisted(() => ({
  can: { triage: true, issues: true },
  query: { isLoading: false, isError: false, error: null as Error | null, data: undefined as unknown, refetch: vi.fn() },
  update: { mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false },
  createIssue: { mutate: vi.fn(), isPending: false },
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({ findingId: 'mfd_1' }),
  useRouter: () => state.router,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => (key === 'merge_security:triage' ? state.can.triage : state.can.issues),
}));
vi.mock('../../components/security-gate', () => ({ SecurityGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../../components/explain-panel', () => ({
  ExplainPanel: ({ finding }: { finding: { kind: string } }) => <div>explain panel for {finding.kind}</div>,
}));
vi.mock('../../components/dismiss-dialog', () => ({
  DismissDialog: ({
    open,
    defaultResolution,
    kinds,
    onSubmit,
  }: {
    open: boolean;
    kinds: string[];
    defaultResolution?: string;
    onSubmit: (values: { resolution: 'accepted_risk'; note: string | null; dismissedUntil: string | null }) => Promise<void>;
  }) =>
    open ? (
      <div role="dialog" aria-label="dismiss dialog">
        <span>default resolution {defaultResolution ?? 'none'}</span>
        <span>dialog kinds {kinds.join(',')}</span>
        <button onClick={() => void onSubmit({ resolution: 'accepted_risk', note: null, dismissedUntil: null }).catch(() => undefined)}>
          submit dismiss
        </button>
      </div>
    ) : null,
}));
vi.mock('../../../components/link-issue-popover', () => ({
  LinkIssuePopover: ({ onPick }: { onPick: (issueId: string) => void }) => <button onClick={() => onPick('mis_9')}>pick issue</button>,
}));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({
  useMergeFinding: () => state.query,
  useUpdateMergeFinding: () => state.update,
  useCreateMergeFindingIssue: () => state.createIssue,
}));

const td = en.weldmerge.security.detail;

const detail = (extra: Partial<MergeFindingDetail> = {}): MergeFindingDetail => ({
  id: 'mfd_1',
  repositoryId: 'mrp_1',
  kind: 'dependency',
  fingerprint: 'fp1',
  ruleId: 'GHSA-xxxx',
  aliases: [],
  title: 'Prototype pollution in lodash',
  summary: 'Short summary',
  severity: 'high',
  severityRank: 3,
  cvssScore: null,
  cvssVector: null,
  epss: null,
  epssPercentile: null,
  knownExploited: false,
  purl: null,
  packageName: 'lodash',
  installedVersion: '4.17.20',
  fixedVersions: ['4.17.21'],
  dependencyId: null,
  fromRange: false,
  dependencyScope: null,
  filePath: null,
  startLine: null,
  endLine: null,
  snippet: null,
  secretPreview: null,
  tags: [],
  details: {},
  status: 'open',
  resolution: null,
  resolutionNote: null,
  dismissedUntil: null,
  triagedByUserId: null,
  triagedAt: null,
  issueId: null,
  introducedByPullRequestId: null,
  firstSeenScanId: 'msc_1',
  lastSeenScanId: 'msc_1',
  firstSeenAt: '2026-11-01T12:00:00.000Z',
  lastSeenAt: '2026-12-01T12:00:00.000Z',
  fixedAt: null,
  slaDueAt: null,
  createdAt: '2026-11-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  repository: { id: 'mrp_1', fullName: 'acme/api', provider: 'github', url: null },
  firstSeenScan: null,
  lastSeenScan: null,
  introducedByPullRequest: null,
  issue: null,
  providerUrl: null,
  ...extra,
});

const show = (extra: Partial<MergeFindingDetail> = {}) => {
  state.query.data = detail(extra);
  return render(<WeldMergeFindingPage />);
};

beforeEach(() => {
  vi.clearAllMocks();
  state.can = { triage: true, issues: true };
  state.query = { isLoading: false, isError: false, error: null, data: undefined, refetch: vi.fn() };
  state.update = { mutateAsync: vi.fn().mockResolvedValue({}), mutate: vi.fn(), isPending: false };
  state.createIssue = { mutate: vi.fn(), isPending: false };
  state.router = { push: vi.fn(), replace: vi.fn() };
});

describe('WeldMergeFindingPage', () => {
  it('says that loading failed, not that the finding is gone, and tries again', () => {
    state.query.isError = true;
    state.query.error = new Error('503');
    render(<WeldMergeFindingPage />);
    expect(screen.queryByText(td.notFound)).toBeNull();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(state.query.refetch).toHaveBeenCalled();
  });

  it('shows the not found state when there is no data', () => {
    render(<WeldMergeFindingPage />);
    expect(screen.getByText(td.notFound)).toBeTruthy();
  });

  it('shows nothing of the finding while loading', () => {
    state.query.isLoading = true;
    render(<WeldMergeFindingPage />);
    expect(screen.queryByText(td.notFound)).toBeNull();
    expect(screen.queryByText(td.summary)).toBeNull();
  });

  it('shows a dependency with advisory, scores, package fields and the way back', () => {
    show({
      knownExploited: true,
      aliases: ['CVE-2021-1', 'CVE-2021-2'],
      cvssScore: 7.5,
      cvssVector: 'CVSS:3.1/AV:N',
      epss: 0.05,
      epssPercentile: 0.91,
      dependencyScope: 'runtime',
      details: { cwe: ['CWE-1321'], owasp: ['A06'], references: ['https://example.com/advisory', 'javascript:alert(1)'], description: 'Long description', resolution: 'Upgrade it', note: 'A note' },
    });
    expect(screen.getByText('Prototype pollution in lodash')).toBeTruthy();
    expect(screen.getByText('acme/api · lodash@4.17.20')).toBeTruthy();
    expect(screen.getByText(td.advisory)).toBeTruthy();
    expect(screen.getByText('GHSA-xxxx')).toBeTruthy();
    expect(screen.getByText('CVE-2021-1, CVE-2021-2')).toBeTruthy();
    expect(screen.getByText('7.5 (CVSS:3.1/AV:N)')).toBeTruthy();
    expect(screen.getByText(/5\.0% chance of exploitation .* higher than 91%/)).toBeTruthy();
    expect(screen.getByText(td.kevValue)).toBeTruthy();
    expect(screen.getByText('4.17.21')).toBeTruthy();
    expect(screen.getByText('CWE-1321')).toBeTruthy();
    expect(screen.getByText('A06')).toBeTruthy();
    expect(screen.getByText('Long description')).toBeTruthy();
    expect(screen.queryByText('Short summary')).toBeNull();
    expect(screen.getByText('Upgrade it')).toBeTruthy();
    expect(screen.getByText('A note')).toBeTruthy();
    expect(screen.getByText('https://example.com/advisory').closest('a')?.getAttribute('href')).toBe('https://example.com/advisory');
    expect(screen.getByText('javascript:alert(1)').closest('a')).toBeNull();
    expect(screen.getByText('explain panel for dependency')).toBeTruthy();
    expect(screen.queryByText(td.snippetNotStored)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: td.back }));
    expect(state.router.push).toHaveBeenCalledWith('/weldmerge/security/findings');
  });

  it('shows no fix and not exploited for a plain dependency, and falls back on the summary text', () => {
    show({ fixedVersions: [], dependencyScope: 'unmapped-scope' });
    expect(screen.getByText(td.noFix)).toBeTruthy();
    expect(screen.getByText(td.notKev)).toBeTruthy();
    expect(screen.getByText('Short summary')).toBeTruthy();
    expect(screen.getByText('unmapped-scope')).toBeTruthy();
  });

  it('says there is no description when the finding has neither', () => {
    show({ summary: null });
    expect(screen.getByText(td.noSummary)).toBeTruthy();
  });

  it('shows a code finding with the rule, location, snippet and provider link', () => {
    show({
      kind: 'code',
      ruleId: 'js/sql-injection',
      packageName: null,
      installedVersion: null,
      fixedVersions: [],
      filePath: 'src/db.ts',
      startLine: 10,
      endLine: 12,
      snippet: 'db.query(`select ${id}`)',
      providerUrl: 'https://github.com/acme/api/blob/main/src/db.ts',
    });
    expect(screen.getByText(td.rule)).toBeTruthy();
    expect(screen.getByText(td.snippet)).toBeTruthy();
    expect(screen.getAllByText('src/db.ts:10-12').length).toBeGreaterThan(0);
    expect(screen.getByText('db.query(`select ${id}`)')).toBeTruthy();
    const link = screen.getByText(/Open in GitHub/).closest('a');
    expect(link?.getAttribute('href')).toBe('https://github.com/acme/api/blob/main/src/db.ts');
    expect(screen.queryByText(td.kev)).toBeNull();
  });

  it('says a config finding has no stored snippet', () => {
    show({ kind: 'config', filePath: 'main.tf', startLine: 4, packageName: null, installedVersion: null, fixedVersions: [] });
    expect(screen.getByText(td.snippetNotStored)).toBeTruthy();
  });

  it('shows an open secret with the rotation notice, masked preview and mark as revoked', async () => {
    show({
      kind: 'secret',
      ruleId: 'aws-key',
      packageName: null,
      installedVersion: null,
      fixedVersions: [],
      filePath: 'config/.env',
      startLine: 2,
      secretPreview: 'AKIA****',
    });
    expect(screen.getByText(td.secretNoticeTitle)).toBeTruthy();
    expect(screen.getByText(td.file)).toBeTruthy();
    expect(screen.getByText('AKIA****')).toBeTruthy();
    expect(screen.getByText('explain panel for secret')).toBeTruthy();

    fireEvent.click(screen.getByText(td.markRevoked));
    expect(screen.getByText('default resolution revoked')).toBeTruthy();
    expect(screen.getByText('dialog kinds secret')).toBeTruthy();
    fireEvent.click(screen.getByText('submit dismiss'));
    await waitFor(() =>
      expect(state.update.mutateAsync).toHaveBeenCalledWith({
        id: 'mfd_1',
        input: { status: 'dismissed', resolution: 'accepted_risk', note: null, dismissedUntil: null },
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(td.dismissed));
  });

  it('dismisses a finding and reports a failure', async () => {
    state.update.mutateAsync.mockRejectedValue(new Error('x'));
    show();
    fireEvent.click(screen.getByRole('button', { name: td.dismiss }));
    expect(screen.getByText('default resolution none')).toBeTruthy();
    fireEvent.click(screen.getByText('submit dismiss'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(td.updateFailed));
    expect(screen.queryByText(td.markRevoked)).toBeNull();
  });

  it('hides the triage actions without permission', () => {
    state.can.triage = false;
    show();
    expect(screen.queryByRole('button', { name: td.dismiss })).toBeNull();
    expect(screen.queryByText(td.createIssue)).toBeNull();
  });

  it('shows a dismissed finding history and reopens it', () => {
    show({
      status: 'dismissed',
      resolution: 'accepted_risk',
      resolutionNote: 'We accept it',
      dismissedUntil: '2027-01-15T23:59:59.000Z',
      triagedAt: '2026-12-02T10:00:00.000Z',
      fixedAt: '2026-12-03T10:00:00.000Z',
      slaDueAt: '2026-12-20T10:00:00.000Z',
    });
    expect(screen.getByText(/Dismissed as accepted risk · Until .* · Triaged /)).toBeTruthy();
    expect(screen.getByText(`${td.note}: We accept it`)).toBeTruthy();
    expect(screen.getByText(/^Fixed [A-Z][a-z]{2} \d+, \d{4}/)).toBeTruthy();
    expect(screen.queryByText(/^Fix by /)).toBeNull();
    expect(screen.queryByText(td.secretNoticeTitle)).toBeNull();

    fireEvent.click(screen.getByText(td.reopen));
    expect(state.update.mutate).toHaveBeenCalledWith({ id: 'mfd_1', input: { status: 'open' } }, expect.anything());
    const options = state.update.mutate.mock.calls[0]?.[1] as MutateOptions;
    options.onSuccess?.({});
    expect(toast.success).toHaveBeenCalledWith(td.reopened);
    options.onError?.();
    expect(toast.error).toHaveBeenCalledWith(td.updateFailed);
  });

  it('shows the introducing pull request as a link, the deadline and first and last seen', () => {
    show({
      slaDueAt: '2026-12-20T10:00:00.000Z',
      introducedByPullRequest: { id: 'mpr_1', number: 42, title: 'Add lodash', url: 'https://github.com/acme/api/pull/42' },
    });
    const link = screen.getByText('Introduced by pull request #42: Add lodash').closest('a');
    expect(link?.getAttribute('href')).toBe('https://github.com/acme/api/pull/42');
    expect(screen.getByText(/^Fix by /)).toBeTruthy();
    expect(screen.getByText(/^First seen /)).toBeTruthy();
    expect(screen.getByText(/^Last seen /)).toBeTruthy();
  });

  it('shows the introducing pull request as text when its url is unsafe', () => {
    show({ introducedByPullRequest: { id: 'mpr_1', number: 7, title: 'Odd', url: 'javascript:void(0)' } });
    const item = screen.getByText('Introduced by pull request #7: Odd');
    expect(item.closest('a')).toBeNull();
  });

  it('explains a version taken from a range, with and without the manifest', () => {
    const { unmount } = show({ fromRange: true, details: { rangeManifest: 'package.json' } });
    expect(screen.getByText(td.rangeNoticeTitle)).toBeTruthy();
    expect(screen.getByText(/no lockfile for package\.json/)).toBeTruthy();
    unmount();
    show({ fromRange: true });
    expect(screen.getByText(td.rangeNoticeNoManifest)).toBeTruthy();
  });

  it('shows the licence verdict', () => {
    const { unmount } = show({ details: { licenceVerdict: 'denied' } });
    expect(screen.getByText(td.licenceDenied)).toBeTruthy();
    unmount();
    show({ details: { licenceVerdict: 'review' } });
    expect(screen.getByText(td.licenceReview)).toBeTruthy();
  });

  it('links to an existing issue and offers no create buttons then', () => {
    show({ issue: { id: 'mis_1', key: 'SEC-5', title: 'Fix lodash', status: 'open' } });
    expect(screen.getByText('SEC-5').closest('a')?.getAttribute('href')).toBe('/weldmerge/issues/SEC-5');
    expect(screen.queryByText(td.createIssue)).toBeNull();
    expect(screen.queryByText(td.noIssue)).toBeNull();
  });

  it('creates an issue and reports the result', () => {
    show();
    expect(screen.getByText(td.noIssue)).toBeTruthy();
    fireEvent.click(screen.getByText(td.createIssue));
    expect(state.createIssue.mutate).toHaveBeenCalledWith({ id: 'mfd_1' }, expect.anything());
    const options = state.createIssue.mutate.mock.calls[0]?.[1] as { onSuccess: (r: { key: string }) => void; onError: () => void };
    options.onSuccess({ key: 'SEC-6' });
    expect(toast.success).toHaveBeenCalledWith('Created SEC-6');
    options.onError();
    expect(toast.error).toHaveBeenCalledWith(td.issueFailed);
  });

  it('links an existing issue picked from the popover', () => {
    show();
    fireEvent.click(screen.getByText('pick issue'));
    expect(state.createIssue.mutate).toHaveBeenCalledWith({ id: 'mfd_1', input: { issueId: 'mis_9' } }, expect.anything());
    const options = state.createIssue.mutate.mock.calls[0]?.[1] as { onSuccess: (r: { key: string }) => void };
    options.onSuccess({ key: 'SEC-9' });
    expect(toast.success).toHaveBeenCalledWith('Linked SEC-9');
  });

  it('disables creating while an issue is being created and shows its progress', () => {
    state.createIssue.isPending = true;
    show();
    const button = screen.getByText(td.creatingIssue).closest('button');
    expect(button?.disabled).toBe(true);
  });

  it('hides issue actions without the create permission', () => {
    state.can.issues = false;
    show();
    expect(screen.queryByText(td.createIssue)).toBeNull();
    expect(screen.getByText(td.noIssue)).toBeTruthy();
  });

  it('disables reopen while the update is pending', () => {
    state.update.isPending = true;
    show({ status: 'dismissed', resolution: 'wont_fix' });
    expect(screen.getByText(td.reopen).closest('button')?.disabled).toBe(true);
  });
});
