import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const push = vi.fn();
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));

const client = { get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() };
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => client }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

// Rows and their menus rendered flat: the list library and Radix menus are not under test here.
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  EntityList: ({ items, renderRow }: { items: unknown[]; renderRow: (item: never) => ReactNode }) => (
    <div>{items.map((item) => renderRow(item as never))}</div>
  ),
}));
vi.mock('@/components/objects/_shared/tab-list-row', () => ({
  TabListRow: ({ menu, children, label }: { menu: ReactNode; children: ReactNode; label: string }) => (
    <section aria-label={label}>
      {children}
      {menu}
    </section>
  ),
}));
vi.mock('@weldsuite/ui/components/dropdown-menu', () => ({
  DropdownMenuItem: ({ onClick, children }: { onClick?: () => void; children: ReactNode }) => (
    <button onClick={onClick}>{children}</button>
  ),
  DropdownMenuSeparator: () => <hr />,
}));

import { SequencesListClient } from './sequences-list-client';

type Seq = Parameters<typeof SequencesListClient>[0]['initialSequences'][number];

function seq(over: Partial<Seq> & { id: string; name: string; status: string }): Seq {
  return {
    description: null,
    enrolledCount: 0,
    activeEnrolledCount: 0,
    pendingEnrolledCount: 0,
    lastExecutedAt: null,
    ...over,
  } as unknown as Seq;
}

function renderList(sequences: Seq[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <SequencesListClient initialSequences={sequences} total={sequences.length} />
    </QueryClientProvider>,
  );
  return { user, invalidate };
}

const row = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SequencesListClient delete', () => {
  it('names the sequence in the dialog and warns about people still in progress', async () => {
    const { user } = renderList([
      seq({ id: 'seq_1', name: 'Welcome', status: 'active', activeEnrolledCount: 3, pendingEnrolledCount: 2 }),
    ]);
    await user.click(row('Welcome').getByText('crm.sequences.menuDelete'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('crm.sequences.deleteConfirmNamed:{"name":"Welcome"}')).toBeInTheDocument();
    expect(within(dialog).getByText('crm.sequences.deleteActiveWarning:{"count":5}')).toBeInTheDocument();
  });

  it('uses the singular warning for one person in progress', async () => {
    const { user } = renderList([
      seq({ id: 'seq_1', name: 'Welcome', status: 'active', activeEnrolledCount: 1 }),
    ]);
    await user.click(row('Welcome').getByText('crm.sequences.menuDelete'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('crm.sequences.deleteActiveWarningOne:{"count":1}')).toBeInTheDocument();
  });

  it('shows no warning when nobody is in progress', async () => {
    const { user } = renderList([seq({ id: 'seq_1', name: 'Welcome', status: 'draft', enrolledCount: 4 })]);
    await user.click(row('Welcome').getByText('crm.sequences.menuDelete'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/deleteActiveWarning/)).toBeNull();
  });

  it('deletes the workflow, drops the row and refreshes the lists', async () => {
    client.delete.mockResolvedValue(undefined);
    const { user, invalidate } = renderList([
      seq({ id: 'seq_1', name: 'Welcome', status: 'draft' }),
      seq({ id: 'seq_2', name: 'Nurture', status: 'draft' }),
    ]);
    await user.click(row('Welcome').getByText('crm.sequences.menuDelete'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'crm.sequences.menuDelete' }));
    expect(client.delete).toHaveBeenCalledWith('/workflows/seq_1');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Welcome' })).toBeNull());
    expect(screen.getByRole('region', { name: 'Nurture' })).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('crm.sequences.deletedSuccess');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['sequences', 'list'] });
  });

  it('keeps the row and says so when the delete fails', async () => {
    client.delete.mockRejectedValue(new Error('nope'));
    const { user } = renderList([seq({ id: 'seq_1', name: 'Welcome', status: 'draft' })]);
    await user.click(row('Welcome').getByText('crm.sequences.menuDelete'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'crm.sequences.menuDelete' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('crm.sequences.deleteFailed'));
    expect(screen.getByRole('region', { name: 'Welcome', hidden: true })).toBeInTheDocument();
  });
});

describe('SequencesListClient run actions', () => {
  it('offers the action that fits each status', () => {
    renderList([
      seq({ id: 'a', name: 'Active one', status: 'active' }),
      seq({ id: 'p', name: 'Paused one', status: 'paused' }),
      seq({ id: 'd', name: 'Draft one', status: 'draft' }),
    ]);
    expect(row('Active one').getByText('crm.sequences.menuPause')).toBeInTheDocument();
    expect(row('Active one').queryByText('crm.sequences.menuResume')).toBeNull();
    expect(row('Active one').queryByText('crm.sequences.menuActivate')).toBeNull();
    expect(row('Paused one').getByText('crm.sequences.menuResume')).toBeInTheDocument();
    expect(row('Paused one').queryByText('crm.sequences.menuActivate')).toBeNull();
    expect(row('Draft one').getByText('crm.sequences.menuActivate')).toBeInTheDocument();
    expect(row('Draft one').queryByText('crm.sequences.menuPause')).toBeNull();
  });

  it.each([
    ['draft', 'crm.sequences.menuActivate', '/sequences/seq_1/launch', 'crm.sequences.activatedSuccess'],
    ['paused', 'crm.sequences.menuResume', '/sequences/seq_1/resume', 'crm.sequences.resumedSuccess'],
    ['active', 'crm.sequences.menuPause', '/sequences/seq_1/pause', 'crm.sequences.pausedSuccess'],
  ])('a %s sequence: %s calls its sequence endpoint and refreshes the sequence', async (status, menu, url, message) => {
    client.post.mockResolvedValue({ data: {} });
    const { user, invalidate } = renderList([seq({ id: 'seq_1', name: 'Welcome', status })]);
    await user.click(row('Welcome').getByText(menu));
    expect(client.post).toHaveBeenCalledWith(url, {});
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message));
    const keys = invalidate.mock.calls.map((call) => (call[0] as { queryKey: unknown[] }).queryKey);
    expect(keys).toContainEqual(['sequences', 'seq_1', 'enrollments']);
    expect(keys).toContainEqual(['sequences', 'detail', 'seq_1']);
  });

  it('shows the new status after a successful action', async () => {
    client.post.mockResolvedValue({ data: {} });
    const { user } = renderList([seq({ id: 'seq_1', name: 'Welcome', status: 'active' })]);
    await user.click(row('Welcome').getByText('crm.sequences.menuPause'));
    await waitFor(() => expect(row('Welcome').getByText('crm.sequences.statusPaused')).toBeInTheDocument());
    expect(row('Welcome').getByText('crm.sequences.menuResume')).toBeInTheDocument();
  });

  it.each([
    ['draft', 'crm.sequences.menuActivate', 'crm.sequences.activateFailed'],
    ['paused', 'crm.sequences.menuResume', 'crm.sequences.resumeFailed'],
    ['active', 'crm.sequences.menuPause', 'crm.sequences.pauseFailed'],
  ])('a failed %s action shows the server message, or the generic one without text', async (status, menu, generic) => {
    client.post.mockRejectedValueOnce(new Error('Add a step first')).mockRejectedValueOnce('boom');
    const { user } = renderList([seq({ id: 'seq_1', name: 'Welcome', status })]);
    await user.click(row('Welcome').getByText(menu));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Add a step first'));
    await user.click(row('Welcome').getByText(menu));
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith(generic));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('SequencesListClient rows and navigation', () => {
  it('shows the counts and opens people and steps', async () => {
    const { user } = renderList([
      seq({ id: 'seq_1', name: 'Welcome', status: 'active', description: 'First mails', enrolledCount: 8, activeEnrolledCount: 3 }),
    ]);
    expect(row('Welcome').getByText('First mails')).toBeInTheDocument();
    expect(row('Welcome').getByText('crm.sequences.activeEnrolled:{"count":3}')).toBeInTheDocument();
    await user.click(row('Welcome').getByText('crm.sequences.menuViewPeople'));
    expect(push).toHaveBeenCalledWith('/weldcrm/sequences/seq_1/people');
    await user.click(row('Welcome').getByText('crm.sequences.menuEditSteps'));
    expect(push).toHaveBeenCalledWith('/weldcrm/sequences/seq_1');
  });

  it('writes the last run as a relative time or a date', () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    renderList([
      seq({ id: 'a', name: 'Minutes', status: 'draft', lastExecutedAt: ago(5 * 60_000) }),
      seq({ id: 'b', name: 'Hours', status: 'draft', lastExecutedAt: ago(3 * 3_600_000) }),
      seq({ id: 'c', name: 'Days', status: 'draft', lastExecutedAt: ago(4 * 86_400_000) }),
      seq({ id: 'd', name: 'Long ago', status: 'draft', lastExecutedAt: '2020-01-02T00:00:00Z' }),
      seq({ id: 'e', name: 'Never', status: 'draft' }),
    ]);
    expect(row('Minutes').getByText('5m ago')).toBeInTheDocument();
    expect(row('Hours').getByText('3h ago')).toBeInTheDocument();
    expect(row('Days').getByText('4d ago')).toBeInTheDocument();
    expect(row('Long ago').getByText(/2020/)).toBeInTheDocument();
    expect(row('Never').getByText('—')).toBeInTheDocument();
  });

  it('keeps an unknown status as its own text', () => {
    renderList([seq({ id: 'x', name: 'Odd', status: 'archived' })]);
    expect(row('Odd').getByText('archived')).toBeInTheDocument();
  });
});
