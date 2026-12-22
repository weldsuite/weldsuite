/**
 * The problems page, laid out as WeldFlow's My reviews: rows from whoever
 * logged each problem with its number, team, tickets, status and priority;
 * the view, priority filter and search kept in the address and the view and
 * search sent into the query; the open problem in the reading pane; empty and
 * failed states; "New problem" only for those who may create.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { DeskProblem, DeskProblemFilters } from '@/hooks/queries/use-desk-problem-queries';

const state = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  filters: [] as DeskProblemFilters[],
  perms: new Set<string>(),
  params: {} as { problemId?: string },
  search: '',
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn<(href: string) => void>(),
}));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@weldsuite/i18n/client', async (importOriginal) => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return {
    ...(await importOriginal<typeof import('@weldsuite/i18n/client')>()),
    useTranslations: () => (path: string) =>
      String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], english) ?? path),
  };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: state.push, replace: state.replace }),
  useParams: () => state.params,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }), useAppApi: () => ({}) }));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({
  useDeskWorkspaceMembers: () => ({
    data: [
      { userId: 'user_ada', name: 'Ada Lovelace', email: 'ada@example.com' },
      { userId: 'user_noah', name: 'Noah Bakker', email: 'noah@example.com' },
    ],
  }),
}));
vi.mock('@/hooks/queries/use-desk-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-desk-queries')>()),
  useDeskAttributeOptions: () => ({ data: { teams: [{ id: 'dept_pay', name: 'Payments' }] } }),
}));
vi.mock('@/hooks/queries/use-desk-problem-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-desk-problem-queries')>()),
  useDeskProblems: (filters: DeskProblemFilters) => {
    state.filters.push(filters);
    return state.query;
  },
}));
// The reading pane and the dialog have their own tests and queries.
vi.mock('./problem-detail', () => ({
  ProblemDetail: ({ problemId, onClose }: { problemId: string; onClose: () => void }) => (
    <div data-testid="pane" data-problem={problemId}>
      <button type="button" onClick={onClose}>
        Close pane
      </button>
    </div>
  ),
}));
vi.mock('./create-problem-dialog', () => ({
  CreateProblemDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="create-dialog" /> : null),
}));

import DeskProblemsPage from './page';

function problem(overrides: Partial<DeskProblem>): DeskProblem {
  return {
    id: 'dprob_1',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-02T10:00:00.000Z',
    problemNumber: 1,
    title: 'Checkout fails',
    description: null,
    status: 'known_error',
    priority: 'high',
    rootCause: null,
    workaround: 'Use PayPal',
    resolution: null,
    assigneeId: 'user_ada',
    departmentId: 'dept_pay',
    articleId: null,
    knownErrorAt: '2026-01-02T10:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    createdById: 'user_noah',
    incidentCount: 3,
    openIncidentCount: 1,
    ...overrides,
  };
}

const found = (...rows: DeskProblem[]) => ({
  data: { pages: [{ data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } }] },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  isFetchingNextPage: false,
});

const row = (title: string) => screen.getByText(title).closest('button') as HTMLButtonElement;

beforeEach(() => {
  state.filters = [];
  state.perms = new Set(['problems:read', 'problems:create']);
  state.params = {};
  state.search = '';
  state.push.mockReset();
  state.replace.mockReset();
  state.query = found(
    problem({}),
    problem({
      id: 'dprob_2',
      problemNumber: 2,
      title: 'Slow search',
      status: 'investigating',
      priority: null,
      assigneeId: null,
      departmentId: null,
      createdById: null,
      incidentCount: 0,
      openIncidentCount: 0,
    }),
  );
});
afterEach(cleanup);

describe('DeskProblemsPage', () => {
  it('lists each problem from whoever logged it, with its number, team, tickets, status, priority and owner', () => {
    render(<DeskProblemsPage />);
    const first = row('Checkout fails');
    expect(within(first).getByText('Noah Bakker')).toBeInTheDocument();
    expect(within(first).getByText('#1 · Payments · 1 of 3 tickets open')).toBeInTheDocument();
    expect(within(first).getByText('Known error')).toBeInTheDocument();
    expect(within(first).getByText('High')).toBeInTheDocument();
    expect(within(first).getByTitle('Owner: Ada Lovelace')).toBeInTheDocument();

    const second = row('Slow search');
    expect(within(second).getByText('Someone')).toBeInTheDocument();
    expect(within(second).getByText('#2 · 0 of 0 tickets open')).toBeInTheDocument();
    expect(within(second).getByText('Investigating')).toBeInTheDocument();
    expect(within(second).queryByTitle(/^Owner:/)).toBeNull();
  });

  it('starts on the open view and takes the view and search from the address into the query', () => {
    const { unmount } = render(<DeskProblemsPage />);
    expect(state.filters.at(-1)).toEqual({ view: 'open', q: '' });
    expect(screen.getByTestId('desk-problems-view')).toHaveTextContent('Open');
    unmount();

    state.search = 'view=known_errors&q=paypal';
    render(<DeskProblemsPage />);
    expect(state.filters.at(-1)).toEqual({ view: 'known_errors', q: 'paypal' });
    expect(screen.getByTestId('desk-problems-view')).toHaveTextContent('Known errors');
    expect(screen.getByTestId('desk-problems-search')).toHaveValue('paypal');
  });

  it('puts another view in the address, keeping the open problem', async () => {
    state.params = { problemId: 'dprob_1' };
    render(<DeskProblemsPage />);
    await userEvent.click(screen.getByTestId('desk-problems-view'));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Known errors' }));
    expect(state.replace).toHaveBeenCalledWith('/welddesk/problems/dprob_1?view=known_errors');
  });

  it('writes the search into the address once typed', async () => {
    render(<DeskProblemsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByTestId('desk-problems-search'), { target: { value: ' paypal ' } });
    await vi.waitFor(() => expect(state.replace).toHaveBeenCalledWith('/welddesk/problems?q=paypal'));
    expect(state.filters.at(-1)).toEqual({ view: 'open', q: 'paypal' });
  });

  it('filters the loaded problems by priority, from the address', () => {
    state.search = 'priority=none';
    render(<DeskProblemsPage />);
    expect(screen.queryByText('Checkout fails')).toBeNull();
    expect(screen.getByText('Slow search')).toBeInTheDocument();
  });

  it('opens a problem from its row in the pane, keeping the list as it is', () => {
    state.search = 'view=all';
    render(<DeskProblemsPage />);
    expect(screen.getByText('Select a problem')).toBeInTheDocument();
    fireEvent.click(row('Slow search'));
    expect(state.push).toHaveBeenCalledWith('/welddesk/problems/dprob_2?view=all');
  });

  it('shows the problem in the address in the pane, marks its row, and closes back to the list', () => {
    state.params = { problemId: 'dprob_2' };
    state.search = 'view=all';
    render(<DeskProblemsPage />);
    expect(screen.getByTestId('pane')).toHaveAttribute('data-problem', 'dprob_2');
    expect(row('Slow search')).toHaveClass('bg-accent');
    fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    expect(state.push).toHaveBeenCalledWith('/welddesk/problems?view=all');
  });

  it('says so when there is nothing, with a line for the known-errors view and one for a search', () => {
    state.query = found();
    const first = render(<DeskProblemsPage />);
    expect(screen.getByText('No problems here yet')).toBeInTheDocument();
    expect(screen.getByText('Log a problem when several tickets share one cause.')).toBeInTheDocument();
    first.unmount();

    state.search = 'view=known_errors';
    const second = render(<DeskProblemsPage />);
    expect(screen.getByText('No known errors yet')).toBeInTheDocument();
    second.unmount();

    state.search = 'q=nothing';
    render(<DeskProblemsPage />);
    expect(screen.getByText('No problems match your search')).toBeInTheDocument();
  });

  it('shows a failed load with a retry', () => {
    const refetch = vi.fn();
    state.query = { data: undefined, isLoading: false, isError: true, refetch };
    render(<DeskProblemsPage />);
    expect(screen.getByText('The problems could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the screen skeleton until the first problems arrive', () => {
    state.query = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() };
    render(<DeskProblemsPage />);
    expect(screen.queryByTestId('desk-problems-page')).toBeNull();
  });

  it('offers "New problem" only to those who may create', () => {
    const { unmount } = render(<DeskProblemsPage />);
    fireEvent.click(screen.getByTestId('desk-problem-new'));
    expect(screen.getByTestId('create-dialog')).toBeInTheDocument();
    unmount();
    state.perms = new Set(['problems:read']);
    render(<DeskProblemsPage />);
    expect(screen.queryByTestId('desk-problem-new')).toBeNull();
  });
});
