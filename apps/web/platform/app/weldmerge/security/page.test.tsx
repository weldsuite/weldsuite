import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeFinding, MergeSecurityOverview } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import WeldMergeSecurityPage from './page';

const state = vi.hoisted(() => ({
  overview: { isLoading: false, isError: false, data: undefined as unknown, refetch: vi.fn() },
  push: vi.fn(),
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
  useRouter: () => ({ push: state.push }),
}));
vi.mock('./components/security-gate', () => ({ SecurityGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({ useMergeSecurityOverview: () => state.overview }));

const ts = en.weldmerge.security;
const to = ts.overview;

const finding = {
  id: 'mfi_9',
  repositoryId: 'mrp_1',
  kind: 'dependency',
  severity: 'critical',
  title: 'Prototype pollution in lodash',
  packageName: 'lodash',
  installedVersion: '4.17.20',
  filePath: null,
  startLine: null,
  endLine: null,
  knownExploited: true,
  status: 'open',
  slaDueAt: '2020-01-01T00:00:00.000Z',
  repository: { id: 'mrp_1', fullName: 'acme/api', provider: 'github', url: null },
} as MergeFinding;

const overview = (patch: Partial<MergeSecurityOverview> = {}): MergeSecurityOverview => ({
  totals: { open: 12, critical: 2, high: 3, medium: 4, low: 2, unknown: 1, knownExploited: 1, slaBreached: 1 },
  byKind: { dependency: { critical: 2, high: 1, medium: 4 }, secret: { high: 2 } },
  repositories: [
    {
      repository: { id: 'mrp_1', fullName: 'acme/api', provider: 'github', url: null },
      securityScan: true,
      open: 9,
      critical: 2,
      high: 1,
      knownExploited: 1,
      lastScan: {
        id: 'msc_1',
        status: 'succeeded',
        trigger: 'push',
        mode: 'full',
        commitSha: 'abcdef1',
        finishedAt: '2026-12-05T10:00:00.000Z',
        queuedAt: '2026-12-05T09:59:00.000Z',
        counts: {},
      },
    },
    {
      repository: { id: 'mrp_2', fullName: 'acme/web', provider: 'github', url: null },
      securityScan: true,
      open: 3,
      critical: 0,
      high: 2,
      knownExploited: 0,
      lastScan: null,
    },
  ],
  slaBreaches: [finding],
  trend: [
    { date: '2026-12-04', opened: 3, fixed: 1 },
    { date: '2026-12-05', opened: 2, fixed: 4 },
  ],
  scanning: {
    available: true,
    vulndb: { version: 'v1', refreshedAt: '2026-12-05T00:00:00.000Z' },
    scannedRepositories: 2,
    maxRepositories: 10,
  },
  ...patch,
});

const linkTo = (href: string): HTMLElement => {
  const link = screen.getAllByRole('link').find((candidate) => candidate.getAttribute('href') === href);
  if (!link) throw new Error(`no link to ${href}`);
  return link;
};

beforeEach(() => {
  state.overview = { isLoading: false, isError: false, data: overview(), refetch: vi.fn() };
  state.push = vi.fn();
});

describe('WeldMergeSecurityPage', () => {
  it('shows a loader while the overview loads', () => {
    state.overview = { isLoading: true, isError: false, data: undefined, refetch: vi.fn() };
    render(<WeldMergeSecurityPage />);
    expect(screen.queryByText(to.title)).toBeNull();
    expect(screen.queryByText(ts.loadFailed)).toBeNull();
  });

  it('shows an error with a retry that refetches', () => {
    state.overview = { isLoading: false, isError: true, data: undefined, refetch: vi.fn() };
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(ts.loadFailed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.retry }));
    expect(state.overview.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows the error when the query succeeded without data', () => {
    state.overview = { isLoading: false, isError: false, data: undefined, refetch: vi.fn() };
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(ts.loadFailed)).toBeTruthy();
  });

  it('shows the totals as links into the findings list', () => {
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(to.title)).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText(to.open).closest('a')?.getAttribute('href')).toBe('/weldmerge/security/findings');
    expect(linkTo('/weldmerge/security/findings?severity=critical').textContent).toContain(to.critical);
    expect(linkTo('/weldmerge/security/findings?severity=high').textContent).toContain(to.high);
    expect(linkTo('/weldmerge/security/findings?knownExploited=true').textContent).toContain(to.knownExploited);
    expect(screen.getByText(to.allFindings).closest('a')?.getAttribute('href')).toBe('/weldmerge/security/findings');
  });

  it('lists repositories with their last scan and a link to their dependencies', () => {
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText('acme/api')).toBeTruthy();
    expect(screen.getByText('acme/web')).toBeTruthy();
    expect(screen.getByText(ts.scanStatus.succeeded)).toBeTruthy();
    expect(screen.getByText(to.neverScanned)).toBeTruthy();
    expect(screen.getByLabelText(`${ts.dependencies.title}: acme/api`).getAttribute('href')).toBe(
      '/weldmerge/security/repositories/mrp_1',
    );
  });

  it('opens the findings of a repository when its row is clicked', () => {
    render(<WeldMergeSecurityPage />);
    fireEvent.click(screen.getByRole('button', { name: 'acme/web' }));
    expect(state.push).toHaveBeenCalledWith('/weldmerge/security/findings?repositoryId=mrp_2');
  });

  it('summarises the findings by kind and the trend of the last days', () => {
    render(<WeldMergeSecurityPage />);
    const dependency = linkTo('/weldmerge/security/findings?kind=dependency');
    expect(within(dependency).getByText(ts.kindPlural.dependency)).toBeTruthy();
    expect(within(dependency).getByText(/2 critical, 1 high/)).toBeTruthy();
    expect(within(dependency).getByText('7')).toBeTruthy();
    expect(linkTo('/weldmerge/security/findings?kind=secret').textContent).toContain('2 high');
    expect(screen.getByText(`${to.trendOpened.replace('{count}', '5')} · ${to.trendFixed.replace('{count}', '5')}`)).toBeTruthy();
    expect(screen.getByText(/2 of 10 repositories scanned/)).toBeTruthy();
    expect(screen.getByText(/Vulnerability data from/)).toBeTruthy();
  });

  it('lists findings past their deadline', () => {
    render(<WeldMergeSecurityPage />);
    const row = screen.getByText('Prototype pollution in lodash').closest('a');
    expect(row?.getAttribute('href')).toBe('/weldmerge/security/findings/mfi_9');
    expect(screen.getByText(ts.findings.overdue)).toBeTruthy();
  });

  it('says what is empty when nothing is scanned or open', () => {
    state.overview.data = overview({
      totals: { open: 0, critical: 0, high: 0, medium: 0, low: 0, unknown: 0, knownExploited: 0, slaBreached: 0 },
      byKind: {},
      repositories: [],
      slaBreaches: [],
      trend: [],
      scanning: { available: true, vulndb: null, scannedRepositories: 0, maxRepositories: 0 },
    });
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(to.repositoriesEmpty)).toBeTruthy();
    expect(screen.getByText(en.weldmerge.pullRequests.openProviders).closest('a')?.getAttribute('href')).toBeTruthy();
    expect(screen.getByText(to.byKindEmpty)).toBeTruthy();
    expect(screen.getByText(to.slaBreachesEmpty)).toBeTruthy();
    expect(screen.getByText(to.scannedRepositoriesUnlimited.replace('{count}', '0'))).toBeTruthy();
    expect(screen.queryByText(/Vulnerability data from/)).toBeNull();
  });

  it('warns when scanning is unavailable', () => {
    state.overview.data = overview({ scanning: { available: false, vulndb: null, scannedRepositories: 0, maxRepositories: 0 } });
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(to.scanningUnavailable)).toBeTruthy();
    expect(screen.queryByText(to.vulndbUnavailable)).toBeNull();
  });

  it('warns when the vulnerability database is unreachable', () => {
    state.overview.data = overview({ scanning: { available: true, vulndb: null, scannedRepositories: 1, maxRepositories: 5 } });
    render(<WeldMergeSecurityPage />);
    expect(screen.getByText(to.vulndbUnavailable)).toBeTruthy();
    expect(screen.queryByText(to.scanningUnavailable)).toBeNull();
  });
});
