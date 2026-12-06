import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeDependency, MergeSecurityOverview } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import WeldMergeDependenciesPage from './page';

const state = vi.hoisted(() => ({
  search: '',
  canRead: true,
  replace: vi.fn(),
  push: vi.fn(),
  overview: { isLoading: false, isSuccess: true, data: undefined as unknown },
  dependencies: {
    isLoading: false,
    isError: false,
    data: undefined as unknown,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  },
  exporter: { isPending: false, mutate: vi.fn() },
  lastDependencyQuery: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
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
  useParams: () => ({ repositoryId: 'mrp_1' }),
  useRouter: () => ({ replace: state.replace, push: state.push }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canRead }));
vi.mock('../../components/security-gate', () => ({ SecurityGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
// Radix selects need pointer events jsdom lacks; a native select exercises the same onChange.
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
    options: { value: string; label: string }[];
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
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({
  useMergeSecurityOverview: () => state.overview,
  useMergeDependencies: (_repositoryId: string, query: unknown) => {
    state.lastDependencyQuery = query;
    return state.dependencies;
  },
  useExportMergeSecurity: () => state.exporter,
}));

const td = en.weldmerge.security.dependencies;
const ts = en.weldmerge.security;

const overview = (): MergeSecurityOverview =>
  ({
    repositories: [{ repository: { id: 'mrp_1', fullName: 'acme/api', provider: 'github', url: null } }],
  }) as MergeSecurityOverview;

const dependency = (patch: Partial<MergeDependency>): MergeDependency => ({
  id: 'mdp_1',
  repositoryId: 'mrp_1',
  dependencyKey: 'npm:lodash',
  manifestPath: 'package.json',
  ecosystem: 'npm',
  name: 'lodash',
  version: '4.17.20',
  purl: 'pkg:npm/lodash@4.17.20',
  direct: true,
  scope: 'runtime',
  fromRange: false,
  licences: ['MIT'],
  licenceSource: null,
  firstSeenAt: '2026-12-01T00:00:00.000Z',
  lastSeenScanId: 'msc_1',
  openFindings: 0,
  ...patch,
});

const rows = [
  dependency({ openFindings: 2, fromRange: true }),
  dependency({ id: 'mdp_2', name: 'serde', version: '1.0.0', ecosystem: 'cargo', scope: 'development', direct: false, licences: [] }),
  dependency({ id: 'mdp_3', name: 'left-pad', version: '0.0.1', ecosystem: 'npm', scope: 'weird', direct: null, licences: ['MIT', 'ISC'] }),
];

beforeEach(() => {
  state.search = '';
  state.canRead = true;
  state.replace = vi.fn();
  state.push = vi.fn();
  state.overview = { isLoading: false, isSuccess: true, data: overview() };
  state.dependencies = {
    isLoading: false,
    isError: false,
    data: { dependencies: rows, totalCount: 3 },
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  };
  state.exporter = { isPending: false, mutate: vi.fn() };
  state.toast.success.mockClear();
  state.toast.error.mockClear();
});

describe('WeldMergeDependenciesPage', () => {
  it('shows a loader while the overview loads', () => {
    state.overview = { isLoading: true, isSuccess: false, data: undefined };
    render(<WeldMergeDependenciesPage />);
    expect(screen.queryByText(td.title)).toBeNull();
    expect(screen.queryByText(td.notFound)).toBeNull();
  });

  it('says the repository was not found when it is not scanned', () => {
    state.overview = { isLoading: false, isSuccess: true, data: { repositories: [] } };
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(td.notFound)).toBeTruthy();
    expect(screen.getByText(td.notScanned)).toBeTruthy();
  });

  it('lists the dependencies with licence, scope, version and findings link', () => {
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(td.description.replace('{repository}', 'acme/api'))).toBeTruthy();
    expect(screen.getByText('lodash')).toBeTruthy();
    expect(screen.getByText('4.17.20')).toBeTruthy();
    expect(screen.getByText(/Version from a range/)).toBeTruthy();
    expect(screen.getByText('MIT, ISC')).toBeTruthy();
    expect(screen.getAllByText(td.licenceUnknown).length).toBeGreaterThan(0);
    expect(screen.getByText(`${ts.scope.runtime} · ${td.direct}`)).toBeTruthy();
    expect(screen.getByText(`${ts.scope.development} · ${td.transitive}`)).toBeTruthy();
    // an unknown scope is shown as it came, and a null `direct` counts as direct
    expect(screen.getByText(`weird · ${td.direct}`)).toBeTruthy();
    expect(screen.getByText('2').closest('a')?.getAttribute('href')).toBe(
      '/weldmerge/security/findings?repositoryId=mrp_1&q=lodash',
    );
  });

  it('asks for the dependencies of the repository with the filters of the URL', () => {
    state.search = 'ecosystem=npm&scope=runtime&direct=true&q=%20lod%20';
    render(<WeldMergeDependenciesPage />);
    expect(state.lastDependencyQuery).toEqual({ q: 'lod', ecosystem: 'npm', scope: 'runtime', direct: true, limit: 100 });
    expect((screen.getByLabelText(td.filters.search) as HTMLInputElement).value).toBe('lod');
    expect((screen.getByLabelText(td.filters.direct) as HTMLElement).getAttribute('data-state')).toBe('checked');
  });

  it('shows a loader while the dependencies load', () => {
    state.dependencies.isLoading = true;
    render(<WeldMergeDependenciesPage />);
    expect(screen.queryByText('lodash')).toBeNull();
    expect(screen.queryByText(ts.loadFailed)).toBeNull();
  });

  it('shows an error whose retry refetches', () => {
    state.dependencies.isError = true;
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(ts.loadFailed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.retry }));
    expect(state.dependencies.refetch).toHaveBeenCalledTimes(1);
  });

  it('says there are no dependencies yet, and that none match when filtered', () => {
    state.dependencies.data = { dependencies: [], totalCount: 0 };
    const { unmount } = render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(td.empty)).toBeTruthy();
    unmount();

    state.search = 'scope=unknown';
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(td.emptyFiltered)).toBeTruthy();
  });

  it('treats a missing result as empty', () => {
    state.dependencies.data = undefined;
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByText(td.empty)).toBeTruthy();
  });

  it('loads more when there is a next page', () => {
    state.dependencies.hasNextPage = true;
    render(<WeldMergeDependenciesPage />);
    fireEvent.click(screen.getByRole('button', { name: td.loadMore }));
    expect(state.dependencies.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('disables load more while the next page loads', () => {
    state.dependencies.hasNextPage = true;
    state.dependencies.isFetchingNextPage = true;
    render(<WeldMergeDependenciesPage />);
    expect((screen.getByRole('button', { name: td.loadMore }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('goes back to the overview', () => {
    render(<WeldMergeDependenciesPage />);
    fireEvent.click(screen.getByLabelText(td.back));
    expect(state.push).toHaveBeenCalledWith('/weldmerge/security');
  });

  it('puts the ecosystem and scope filters in the URL and keeps the others', () => {
    state.search = 'q=lod&direct=true';
    render(<WeldMergeDependenciesPage />);
    expect(screen.getByRole('option', { name: 'cargo' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(td.filters.ecosystem), { target: { value: 'cargo' } });
    expect(state.replace).toHaveBeenLastCalledWith('/weldmerge/security/repositories/mrp_1?ecosystem=cargo&direct=true&q=lod');
    fireEvent.change(screen.getByLabelText(td.filters.scope), { target: { value: 'unknown' } });
    expect(state.replace).toHaveBeenLastCalledWith('/weldmerge/security/repositories/mrp_1?scope=unknown&direct=true&q=lod');
    expect(screen.getByRole('option', { name: ts.scope.unknown })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Optional' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Test' })).toBeNull();
  });

  it('clears a filter back to the bare path', () => {
    state.search = 'ecosystem=npm';
    render(<WeldMergeDependenciesPage />);
    fireEvent.change(screen.getByLabelText(td.filters.ecosystem), { target: { value: '' } });
    expect(state.replace).toHaveBeenLastCalledWith('/weldmerge/security/repositories/mrp_1');
  });

  it('toggles direct dependencies only', async () => {
    const user = userEvent.setup();
    render(<WeldMergeDependenciesPage />);
    await user.click(screen.getByLabelText(td.filters.direct));
    expect(state.replace).toHaveBeenLastCalledWith('/weldmerge/security/repositories/mrp_1?direct=true');
  });

  it('turns direct off again', async () => {
    state.search = 'direct=true';
    const user = userEvent.setup();
    render(<WeldMergeDependenciesPage />);
    await user.click(screen.getByLabelText(td.filters.direct));
    expect(state.replace).toHaveBeenLastCalledWith('/weldmerge/security/repositories/mrp_1');
  });

  it('moves the search into the URL only after typing pauses', async () => {
    render(<WeldMergeDependenciesPage />);
    expect(state.replace).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(td.filters.search), { target: { value: ' lodash ' } });
    expect(state.replace).not.toHaveBeenCalled();
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/weldmerge/security/repositories/mrp_1?q=lodash'), {
      timeout: 2000,
    });
    expect(state.replace).toHaveBeenCalledTimes(1);
  });

  it('exports the SBOM in both formats and the VEX document', async () => {
    const user = userEvent.setup();
    render(<WeldMergeDependenciesPage />);
    const exports = [
      [td.exportSbomCyclonedx, { kind: 'sbom', format: 'cyclonedx' }],
      [td.exportSbomSpdx, { kind: 'sbom', format: 'spdx' }],
      [td.exportVex, { kind: 'vex' }],
    ] as const;
    for (const [label, what] of exports) {
      await user.click(screen.getByRole('button', { name: td.export }));
      await user.click(await screen.findByRole('menuitem', { name: label }));
      expect(state.exporter.mutate).toHaveBeenLastCalledWith(
        { repositoryId: 'mrp_1', repositoryName: 'acme/api', export: what },
        expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
      );
    }
  });

  it('tells the person whether the export worked', async () => {
    const user = userEvent.setup();
    render(<WeldMergeDependenciesPage />);
    await user.click(screen.getByRole('button', { name: td.export }));
    await user.click(await screen.findByRole('menuitem', { name: td.exportVex }));
    const callbacks = state.exporter.mutate.mock.calls[0]?.[1] as { onSuccess: () => void; onError: () => void };
    callbacks.onSuccess();
    expect(state.toast.success).toHaveBeenCalledWith(td.exported);
    callbacks.onError();
    expect(state.toast.error).toHaveBeenCalledWith(td.exportFailed);
  });

  it('disables the export while one runs', () => {
    state.exporter.isPending = true;
    render(<WeldMergeDependenciesPage />);
    expect((screen.getByRole('button', { name: td.export }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides the export without merge_security:read', () => {
    state.canRead = false;
    render(<WeldMergeDependenciesPage />);
    expect(screen.queryByRole('button', { name: td.export })).toBeNull();
  });
});
