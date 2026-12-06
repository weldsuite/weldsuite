import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeFinding } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { toast } from 'sonner';
import WeldMergeFindingsPage from './page';

const state = vi.hoisted(() => ({
  search: '',
  can: { triage: true, issues: true },
  findings: {
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    data: undefined as unknown,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
  },
  overview: { data: undefined as unknown },
  bulk: vi.fn(),
  createIssues: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn() },
  queryArgs: [] as unknown[],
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
  useRouter: () => state.router,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => (key === 'merge_security:triage' ? state.can.triage : state.can.issues),
}));
vi.mock('../components/security-gate', () => ({ SecurityGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@weldsuite/ui/components/filter-select', () => ({
  FilterSelect: ({
    value,
    onChange,
    options,
    allLabel,
    ariaLabel,
  }: {
    value: string | undefined;
    onChange: (value: string | undefined) => void;
    options: Array<{ value: string; label: string }>;
    allLabel: string;
    ariaLabel: string;
  }) => (
    <select aria-label={ariaLabel} value={value ?? ''} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">{allLabel}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../components/dismiss-dialog', () => ({
  DismissDialog: ({
    open,
    count,
    kinds,
    onSubmit,
  }: {
    open: boolean;
    count: number;
    kinds: string[];
    onSubmit: (values: { resolution: 'false_positive'; note: string | null; dismissedUntil: string | null }) => Promise<void>;
  }) =>
    open ? (
      <div role="dialog" aria-label="dismiss dialog">
        <span>dialog count {count}</span>
        <span>dialog kinds {kinds.join(',')}</span>
        <button onClick={() => void onSubmit({ resolution: 'false_positive', note: 'n', dismissedUntil: null }).catch(() => undefined)}>
          submit dismiss
        </button>
      </div>
    ) : null,
}));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({
  useMergeFindings: (query: unknown) => {
    state.queryArgs.push(query);
    return state.findings;
  },
  useMergeSecurityOverview: () => state.overview,
  useBulkMergeFindings: () => ({ mutateAsync: state.bulk, isPending: false }),
  useCreateMergeFindingIssues: () => ({ mutateAsync: state.createIssues, isPending: false }),
}));

const tf = en.weldmerge.security.findings;

const repository = { id: 'mrp_1', fullName: 'acme/api', provider: 'github' as const, url: null };

const finding = (id: string, extra: Partial<MergeFinding> = {}): MergeFinding => ({
  id,
  repositoryId: 'mrp_1',
  kind: 'dependency',
  fingerprint: `fp_${id}`,
  ruleId: `GHSA-${id}`,
  aliases: [],
  title: `Title ${id}`,
  summary: null,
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
  fixedVersions: [],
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
  firstSeenAt: '2026-11-01T00:00:00.000Z',
  lastSeenAt: '2026-12-01T00:00:00.000Z',
  fixedAt: null,
  slaDueAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  repository,
  ...extra,
});

const setList = (findings: MergeFinding[]) => {
  state.findings.data = { findings, totalCount: findings.length };
};

const lastQuery = () => state.queryArgs[state.queryArgs.length - 1];

beforeEach(() => {
  vi.clearAllMocks();
  state.search = '';
  state.can = { triage: true, issues: true };
  state.findings = {
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    data: undefined,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
  };
  state.overview = { data: { repositories: [{ repository }] } };
  state.bulk = vi.fn().mockResolvedValue({ updated: 2 });
  state.createIssues = vi.fn().mockResolvedValue({ issues: [{ issueId: 'i1', key: 'K-1', findingIds: ['a'] }] });
  state.router = { push: vi.fn(), replace: vi.fn() };
  state.queryArgs = [];
});

describe('WeldMergeFindingsPage', () => {
  it('shows a loader while loading', () => {
    state.findings.isLoading = true;
    render(<WeldMergeFindingsPage />);
    expect(screen.queryByText(tf.empty)).toBeNull();
    expect(screen.getByText(tf.title)).toBeTruthy();
  });

  it('shows an error state with retry', () => {
    state.findings.isError = true;
    render(<WeldMergeFindingsPage />);
    expect(screen.getByText(en.weldmerge.security.loadFailed)).toBeTruthy();
    fireEvent.click(screen.getByText(en.weldmerge.retry));
    expect(state.findings.refetch).toHaveBeenCalled();
  });

  it('shows the empty state without filters', () => {
    setList([]);
    render(<WeldMergeFindingsPage />);
    expect(screen.getByText(tf.empty)).toBeTruthy();
    expect(lastQuery()).toMatchObject({ status: ['open'], limit: 50 });
  });

  it('shows the filtered empty state and clears the filters', () => {
    state.search = 'kind=secret&severity=high';
    setList([]);
    render(<WeldMergeFindingsPage />);
    expect(lastQuery()).toMatchObject({ kind: ['secret'], severity: ['high'] });
    fireEvent.click(screen.getByText(tf.clearFilters));
    expect(state.router.replace).toHaveBeenCalledWith('/weldmerge/security/findings');
  });

  it('lists findings with subject, exploited badge, range note, deadlines and opens one on click', () => {
    setList([
      finding('a', { knownExploited: true, fromRange: true, slaDueAt: '2020-01-01T00:00:00.000Z' }),
      finding('b', { slaDueAt: '2999-01-01T00:00:00.000Z' }),
      finding('c', { status: 'fixed', packageName: null, filePath: 'src/x.ts', startLine: 3 }),
    ]);
    render(<WeldMergeFindingsPage />);
    expect(screen.getByText('Title a')).toBeTruthy();
    expect(screen.getAllByText(tf.knownExploitedBadge).length).toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(tf.fromRange))).toBeTruthy();
    expect(screen.getByText(tf.overdue)).toBeTruthy();
    expect(screen.getByText(/^Due /)).toBeTruthy();
    expect(screen.getByText('src/x.ts:3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Title b' }));
    expect(state.router.push).toHaveBeenCalledWith('/weldmerge/security/findings/b');
  });

  it('groups by rule and file when asked', () => {
    state.search = 'group=rule';
    setList([
      finding('a', { kind: 'secret', ruleId: 'aws-key', filePath: 'a.env' }),
      finding('b', { kind: 'secret', ruleId: 'aws-key', filePath: 'a.env' }),
    ]);
    render(<WeldMergeFindingsPage />);
    expect(screen.getByText(/2 findings/)).toBeTruthy();
    expect(screen.getByText(/a\.env/)).toBeTruthy();
  });

  it('writes the filters to the URL', () => {
    setList([finding('a')]);
    render(<WeldMergeFindingsPage />);
    const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    pick(tf.filters.repository, 'mrp_1');
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?repositoryId=mrp_1');
    pick(tf.filters.kind, 'secret');
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?kind=secret');
    pick(tf.filters.severity, 'critical');
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?severity=critical');
    pick(tf.filters.status, 'dismissed');
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?status=dismissed');
    pick(tf.filters.status, '');
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?status=all');
    fireEvent.click(screen.getByLabelText(tf.filters.knownExploited));
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?knownExploited=true');
    fireEvent.click(screen.getByLabelText(tf.groupRuleFile));
    expect(state.router.replace).toHaveBeenLastCalledWith('/weldmerge/security/findings?group=rule');
  });

  it('writes the search text to the URL once typing pauses', async () => {
    vi.useFakeTimers();
    try {
      setList([finding('a')]);
      render(<WeldMergeFindingsPage />);
      fireEvent.change(screen.getByLabelText(tf.filters.search), { target: { value: ' lodash ' } });
      expect(state.router.replace).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(state.router.replace).toHaveBeenCalledWith('/weldmerge/security/findings?q=lodash');
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads more pages', () => {
    state.findings.hasNextPage = true;
    setList([finding('a')]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByText(tf.loadMore));
    expect(state.findings.fetchNextPage).toHaveBeenCalled();
  });

  it('has no selection column without the triage permission', () => {
    state.can.triage = false;
    setList([finding('a')]);
    render(<WeldMergeFindingsPage />);
    expect(screen.queryByLabelText(tf.selectAll)).toBeNull();
  });

  it("hands the kinds of the selected findings to the dismiss dialog", () => {
    setList([finding("a", { kind: "secret" }), finding("b", { kind: "code" })]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText("Select Title a"));
    fireEvent.click(screen.getByText(tf.dismissSelected));
    expect(screen.getByText("dialog kinds secret")).toBeTruthy();
  });

  it('selects all, bulk dismisses through the dialog and clears the selection', async () => {
    setList([finding('a'), finding('b')]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(screen.getByText(tf.dismissSelected));
    expect(screen.getByText('dialog count 2')).toBeTruthy();
    fireEvent.click(screen.getByText('submit dismiss'));
    await waitFor(() =>
      expect(state.bulk).toHaveBeenCalledWith({
        ids: ['a', 'b'],
        action: 'dismiss',
        resolution: 'false_positive',
        note: 'n',
        dismissedUntil: null,
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Dismissed 2 findings'));
    await waitFor(() => expect(screen.queryByText('2 selected')).toBeNull());
  });

  it('reports a failed bulk dismiss', async () => {
    state.bulk.mockRejectedValue(new Error('x'));
    setList([finding('a')]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText('Select Title a'));
    fireEvent.click(screen.getByText(tf.dismissSelected));
    fireEvent.click(screen.getByText('submit dismiss'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tf.actionFailed));
    expect(screen.getByText('1 selected')).toBeTruthy();
  });

  it('toggles a selection off and clears it', () => {
    setList([finding('a')]);
    render(<WeldMergeFindingsPage />);
    const box = screen.getByLabelText('Select Title a');
    fireEvent.click(box);
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.click(box);
    expect(screen.queryByText('1 selected')).toBeNull();
    fireEvent.click(box);
    fireEvent.click(screen.getByText(tf.clearSelection));
    expect(screen.queryByText('1 selected')).toBeNull();
  });

  it('selects a whole group at once', () => {
    state.search = 'group=rule';
    setList([
      finding('a', { kind: 'secret', ruleId: 'r', filePath: 'f' }),
      finding('b', { kind: 'secret', ruleId: 'r', filePath: 'f' }),
    ]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText('Select Title a'));
    expect(screen.getByText('2 selected')).toBeTruthy();
  });

  it('reopens the selection when showing dismissed findings', async () => {
    state.search = 'status=dismissed';
    setList([finding('a', { status: 'dismissed' })]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    expect(screen.queryByText(tf.dismissSelected)).toBeNull();
    fireEvent.click(screen.getByText(tf.reopenSelected));
    await waitFor(() => expect(state.bulk).toHaveBeenCalledWith({ ids: ['a'], action: 'reopen' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Reopened 2 findings'));
  });

  it('reports a failed reopen', async () => {
    state.search = 'status=fixed';
    state.bulk.mockRejectedValue(new Error('x'));
    setList([finding('a', { status: 'fixed' })]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    fireEvent.click(screen.getByText(tf.reopenSelected));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tf.actionFailed));
  });

  it('creates issues for the selection', async () => {
    setList([finding('a'), finding('b')]);
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    fireEvent.click(screen.getByText(tf.createIssues));
    await waitFor(() => expect(state.createIssues).toHaveBeenCalledWith({ ids: ['a', 'b'] }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Created 1 issues'));
  });

  it('reports a failed issue creation and hides the button without permission', async () => {
    state.createIssues.mockRejectedValue(new Error('x'));
    setList([finding('a')]);
    const { unmount } = render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    fireEvent.click(screen.getByText(tf.createIssues));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tf.actionFailed));
    unmount();

    state.can.issues = false;
    render(<WeldMergeFindingsPage />);
    fireEvent.click(screen.getByLabelText(tf.selectAll));
    expect(screen.queryByText(tf.createIssues)).toBeNull();
    expect(within(screen.getByRole('region')).getByText(tf.dismissSelected)).toBeTruthy();
  });
});
