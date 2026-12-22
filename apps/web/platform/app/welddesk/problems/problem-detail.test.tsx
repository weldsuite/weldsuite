/**
 * One problem in the reading pane: the title and texts saved with Save in the
 * action bar (only what changed), a status change carrying the texts typed so
 * far, the server's refusal shown, a read-only view without problems:update,
 * the share box and ticket picker opened from the bar, the article and deleting.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { DeskProblem, DeskProblemUpdate } from '@/hooks/queries/use-desk-problem-queries';

interface MutateOptions {
  onSuccess?: (res: { data: DeskProblem }) => void;
  onError?: (err: unknown) => void;
}

const state = vi.hoisted(() => ({
  problem: {} as unknown,
  perms: new Set<string>(),
  push: vi.fn<(href: string) => void>(),
  close: vi.fn<() => void>(),
  toastError: vi.fn<(message: string) => void>(),
  toastSuccess: vi.fn<(message: string) => void>(),
  update: vi.fn<(input: { id: string; patch: DeskProblemUpdate }, options: MutateOptions) => void>(),
  article: vi.fn<(id: string, options: MutateOptions) => void>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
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
vi.mock('sonner', () => ({ toast: { error: (m: string) => state.toastError(m), success: (m: string) => state.toastSuccess(m), warning: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_ada', fullName: 'Ada Lovelace' } }) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: state.push }),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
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
vi.mock('@/hooks/queries/use-desk-link-queries', () => ({
  deskLinkErrorMessage: () => null,
  deskLinkRefusal: (err: { reason?: string }) => err.reason ?? null,
}));
vi.mock('@/hooks/queries/use-desk-problem-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-desk-problem-queries')>()),
  useDeskProblem: () => ({ data: state.problem, isLoading: false, isError: false, refetch: vi.fn() }),
  useUpdateDeskProblem: () => ({ mutate: state.update, isPending: false }),
  useCreateDeskProblemArticle: () => ({ mutate: state.article, isPending: false }),
  useDeleteDeskProblem: () => ({ mutateAsync: state.remove, isPending: false }),
}));

// The linked tickets and the share box have their own queries.
vi.mock('./problem-incidents-section', () => ({
  ProblemIncidentsSection: ({ canUpdate, picking }: { canUpdate: boolean; picking: boolean }) => (
    <div data-testid="incidents" data-can-update={String(canUpdate)} data-picking={String(picking)} />
  ),
}));
vi.mock('./share-workaround-box', () => ({
  ShareWorkaroundBox: ({ initialText }: { initialText: string }) => <div data-testid="share-box">{initialText}</div>,
}));
// Native controls stand in for the Radix selects, which need a real layout.
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select aria-label="Status" value={value} onChange={(event) => onValueChange(event.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));
vi.mock('../inbox/ticket-fields', () => ({
  PRIORITY_DOT: { urgent: 'bg-red-500', high: 'bg-orange-500', medium: 'bg-amber-400', low: 'bg-muted-foreground/40' },
  PickOne: ({ testId, onChange }: { testId?: string; onChange: (value: string | null) => void }) => (
    <button type="button" data-testid={testId} onClick={() => onChange('picked')}>
      pick
    </button>
  ),
}));
vi.mock('@weldsuite/ui/components/confirm-dialog', () => ({
  ConfirmDialog: ({ open, title, onConfirm }: { open: boolean; title: string; onConfirm: () => void }) =>
    open ? (
      <div data-testid="confirm">
        <p>{title}</p>
        <button type="button" onClick={() => void onConfirm()}>
          Confirm delete
        </button>
      </div>
    ) : null,
}));

import { ProblemDetail } from './problem-detail';

function problem(overrides: Partial<DeskProblem> = {}): DeskProblem {
  return {
    id: 'dprob_1',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-02T10:00:00.000Z',
    problemNumber: 7,
    title: 'Checkout fails',
    description: 'The pay button does nothing',
    status: 'investigating',
    priority: 'high',
    rootCause: null,
    workaround: null,
    resolution: null,
    assigneeId: 'user_ada',
    departmentId: 'dept_pay',
    articleId: null,
    knownErrorAt: null,
    resolvedAt: null,
    closedAt: null,
    createdById: 'user_noah',
    incidentCount: 2,
    openIncidentCount: 2,
    ...overrides,
  };
}

const field = (name: string) => screen.getByTestId(`desk-problem-${name}`) as HTMLTextAreaElement;
const pane = (problemId = 'dprob_1') => <ProblemDetail problemId={problemId} onClose={state.close} />;

beforeEach(() => {
  state.problem = problem();
  state.perms = new Set(['problems:read', 'problems:update', 'problems:delete', 'articles:create', 'conversations:update']);
  for (const mock of [state.push, state.close, state.toastError, state.toastSuccess, state.update, state.article, state.remove]) mock.mockReset();
  state.remove.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('ProblemDetail', () => {
  it('shows the title, number, status, who logged it, and the texts', () => {
    render(pane());
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Checkout fails');
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByTestId('desk-problem-status')).toHaveTextContent('Investigating');
    expect(screen.getByText('Noah Bakker')).toBeInTheDocument();
    expect(field('description').value).toBe('The pay button does nothing');
    expect(screen.getByTestId('incidents')).toBeInTheDocument();
  });

  it('says when the problem became a known error, under who logged it', () => {
    state.problem = problem({ status: 'known_error', knownErrorAt: '2026-01-03T09:00:00.000Z' });
    render(pane());
    expect(screen.getByText(/Logged · Known error since/)).toBeInTheDocument();
  });

  it('shows Save only once something changed, saves only that, and hides it again afterwards', () => {
    render(pane());
    expect(screen.queryByTestId('desk-problem-save')).toBeNull();

    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('desk-problem-save'));

    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update.mock.calls[0]![0]).toEqual({ id: 'dprob_1', patch: { workaround: 'Use PayPal' } });
    // The query cache holds the saved problem by the time the callback runs.
    state.problem = problem({ workaround: 'Use PayPal' });
    act(() => state.update.mock.calls[0]![1].onSuccess?.({ data: problem({ workaround: 'Use PayPal' }) }));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(state.toastSuccess).toHaveBeenCalledWith('Saved');
  });

  it('clears a text that was emptied, and will not save an empty title', () => {
    state.problem = problem({ rootCause: 'Gateway timeout' });
    render(pane());
    fireEvent.change(field('rootCause'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('desk-problem-save'));
    expect(state.update.mock.calls[0]![0].patch).toEqual({ rootCause: null });

    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '  ' } });
    expect(screen.getByTestId('desk-problem-save')).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends a status change together with the texts typed so far', () => {
    render(pane());
    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'known_error' } });
    expect(state.update.mock.calls[0]![0]).toEqual({ id: 'dprob_1', patch: { workaround: 'Use PayPal', status: 'known_error' } });
  });

  it("shows the server's reason when a known error has no workaround", () => {
    render(pane());
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'known_error' } });
    state.update.mock.calls[0]![1].onError?.({ reason: 'workaround_required' });
    expect(state.toastError).toHaveBeenCalledWith('A known error needs a workaround or a root cause.');
  });

  it('changes priority, owner and team straight away', () => {
    render(pane());
    fireEvent.click(screen.getByTestId('desk-problem-priority'));
    fireEvent.click(screen.getByTestId('desk-problem-owner'));
    fireEvent.click(screen.getByTestId('desk-problem-team'));
    expect(state.update.mock.calls.map((call) => call[0].patch)).toEqual([
      { priority: 'picked' },
      { assigneeId: 'picked' },
      { departmentId: 'picked' },
    ]);
  });

  it('is read-only without problems:update: the texts as text, no title field and no actions but the article', () => {
    state.perms = new Set(['problems:read']);
    state.problem = problem({ articleId: 'art_9' });
    render(pane());
    expect(field('workaround').tagName).toBe('P');
    expect(field('workaround')).toHaveTextContent('Not set');
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Checkout fails' })).toBeInTheDocument();
    expect(screen.queryByTestId('desk-problem-share-open')).toBeNull();
    expect(screen.queryByTestId('desk-problem-link-ticket')).toBeNull();
    expect(screen.queryByTestId('desk-problem-delete')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open article' })).toBeInTheDocument();
  });

  it('leaves the action bar out when there is nothing to do', () => {
    state.perms = new Set(['problems:read']);
    render(pane());
    expect(screen.queryByRole('button', { name: 'Create article' })).toBeNull();
    expect(screen.queryByTestId('desk-problem-save-bar')).toBeNull();
  });

  it('opens the share box in the place of the bar, with the workaround as typed', () => {
    render(pane());
    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });
    fireEvent.click(screen.getByTestId('desk-problem-share-open'));
    expect(screen.getByTestId('share-box')).toHaveTextContent('Use PayPal');
    expect(screen.queryByTestId('desk-problem-share-open')).toBeNull();
  });

  it('opens the ticket picker from the bar, but not on a closed problem', () => {
    const { unmount } = render(pane());
    expect(screen.getByTestId('incidents')).toHaveAttribute('data-picking', 'false');
    fireEvent.click(screen.getByTestId('desk-problem-link-ticket'));
    expect(screen.getByTestId('incidents')).toHaveAttribute('data-picking', 'true');
    unmount();

    state.problem = problem({ status: 'closed' });
    render(pane());
    expect(screen.getByTestId('desk-problem-link-ticket')).toBeDisabled();
  });

  it('creates the article and opens it, or opens the one that exists', () => {
    const { unmount } = render(pane());
    fireEvent.click(screen.getByTestId('desk-problem-create-article'));
    expect(state.article.mock.calls[0]![0]).toBe('dprob_1');
    state.article.mock.calls[0]![1].onSuccess?.({ data: problem({ articleId: 'art_9' }) });
    expect(state.push).toHaveBeenCalledWith('/welddesk/help-center/articles/art_9/edit');
    unmount();

    state.problem = problem({ articleId: 'art_9' });
    render(pane());
    expect(screen.queryByTestId('desk-problem-create-article')).toBeNull();
    expect(screen.getByRole('link', { name: /Open article/ }).getAttribute('href')).toBe('/welddesk/help-center/articles/art_9/edit');
  });

  it('deletes only after the confirmation, then closes the pane', async () => {
    render(pane());
    fireEvent.click(screen.getByRole('button', { name: 'Delete problem' }));
    expect(state.remove).not.toHaveBeenCalled();
    expect(screen.getByText('Delete problem #7?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await vi.waitFor(() => expect(state.close).toHaveBeenCalled());
    expect(state.remove).toHaveBeenCalledWith('dprob_1');
  });
});

describe('permissions on what writes to tickets', () => {
  const section = () => screen.getByTestId('incidents').getAttribute('data-can-update');

  it('links and unlinks tickets only with problems:update and conversations:update', () => {
    const { unmount } = render(pane());
    expect(section()).toBe('true');
    unmount();

    state.perms = new Set(['problems:read', 'problems:update']);
    const second = render(pane());
    expect(section()).toBe('false');
    second.unmount();

    state.perms = new Set(['problems:read', 'conversations:update']);
    render(pane());
    expect(section()).toBe('false');
  });

  it('offers sharing the workaround only with both permissions', () => {
    state.perms = new Set(['problems:read', 'problems:update']);
    const { unmount } = render(pane());
    expect(screen.queryByTestId('desk-problem-share-open')).toBeNull();
    unmount();

    state.perms = new Set(['problems:read', 'conversations:update']);
    const second = render(pane());
    expect(screen.queryByTestId('desk-problem-share-open')).toBeNull();
    second.unmount();

    state.perms = new Set(['problems:read', 'problems:update', 'conversations:update']);
    render(pane());
    expect(screen.getByTestId('desk-problem-share-open')).toBeInTheDocument();
  });
});

describe('the draft', () => {
  it('starts afresh when the pane moves to another problem', () => {
    const { rerender } = render(pane());
    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    state.problem = problem({ id: 'dprob_2', problemNumber: 8, title: 'Search is slow', description: 'Takes ten seconds', workaround: null });
    rerender(pane('dprob_2'));

    expect(screen.getByText('#8')).toBeInTheDocument();
    expect(field('workaround').value).toBe('');
    expect(field('description').value).toBe('Takes ten seconds');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // Saving there sends nothing of the first problem's draft.
    fireEvent.change(field('rootCause'), { target: { value: 'Missing index' } });
    fireEvent.click(screen.getByTestId('desk-problem-save'));
    expect(state.update.mock.calls[0]![0]).toEqual({ id: 'dprob_2', patch: { rootCause: 'Missing index' } });
  });

  it('follows the server in the texts that were not touched, and keeps what is being typed', () => {
    const { rerender } = render(pane());
    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });

    state.problem = problem({ description: 'Changed by a colleague', workaround: 'Their workaround' });
    rerender(pane());

    expect(field('description').value).toBe('Changed by a colleague');
    expect(field('workaround').value).toBe('Use PayPal');
    fireEvent.click(screen.getByTestId('desk-problem-save'));
    // Only the text the agent edited is sent, not the colleague's change.
    expect(state.update.mock.calls[0]![0].patch).toEqual({ workaround: 'Use PayPal' });
  });

  it('is clean again once it matches what the server holds', () => {
    const { rerender } = render(pane());
    fireEvent.change(field('workaround'), { target: { value: 'Use PayPal' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    state.problem = problem({ workaround: 'Use PayPal' });
    rerender(pane());
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('is reset to the saved problem after a save, and discarding goes back to the server value', () => {
    render(pane());
    fireEvent.change(field('description'), { target: { value: 'Typed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(field('description').value).toBe('The pay button does nothing');
    expect(screen.queryByText('Unsaved changes')).toBeNull();

    fireEvent.change(field('description'), { target: { value: 'Typed again' } });
    fireEvent.click(screen.getByTestId('desk-problem-save'));
    act(() => state.update.mock.calls[0]![1].onSuccess?.({ data: problem({ description: 'Typed again' }) }));
    // The query has not refetched yet: the draft is the saved problem, not a leftover.
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(field('description').value).toBe('Typed again');
  });
});
