/**
 * The approvals page, laid out as WeldFlow's My reviews: the waiting steps in
 * the list, the "Everyone" scope only for catalogue managers, the catalogue
 * item filter, and the reading pane with its steps and Approve / Reject.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  isError: false,
  perms: new Set<string>(),
  scopes: [] as string[],
  refetch: vi.fn(),
  mutate: vi.fn(),
  breadcrumbs: [] as unknown[],
  toastSuccess: vi.fn(),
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
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_alice' } }) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; 'data-testid'?: string; className?: string }) => (
    <a href={href} data-testid={rest['data-testid']} className={rest.className}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/contexts/breadcrumb-context', () => ({
  useBreadcrumbs: (segments: unknown[]) => {
    state.breadcrumbs = segments;
  },
}));
vi.mock('sonner', () => ({ toast: { success: state.toastSuccess, error: vi.fn() } }));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({
  useDeskWorkspaceMembers: () => ({
    data: [
      { userId: 'user_alice', name: 'Alice' },
      { userId: 'user_bob', name: 'Bob' },
    ],
  }),
}));
vi.mock('@/hooks/queries/use-desk-catalog-queries', () => ({
  useDeskPendingApprovals: (scope: string) => {
    state.scopes.push(scope);
    return { data: state.rows, isLoading: false, isError: state.isError, refetch: state.refetch };
  },
  useDeskConversationRequest: () => ({
    isLoading: false,
    data: {
      item: { id: 'dcat_1', name: 'Laptop', category: null, icon: null, deliveryEstimate: '2 working days', fulfilmentTaskCount: 1 },
      approvalStatus: 'pending',
      approvals: [
        { id: 's1', stepIndex: 0, stepName: 'Manager', approverId: 'user_bob', status: 'approved', decidedAt: '2026-01-01T11:00:00.000Z', decidedById: 'user_bob', comment: 'Fine by me' },
        { id: 's2', stepIndex: 1, stepName: 'Budget', approverId: 'user_alice', status: 'pending', decidedAt: null, decidedById: null, comment: null },
      ],
      fulfilmentStarted: false,
    },
  }),
  useDecideDeskApproval: () => ({ mutate: state.mutate, isPending: false }),
  deskCatalogRefusal: () => null,
  deskCatalogErrorMessage: () => null,
}));

import { ApprovalsPage } from './approvals-page';

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  approvalId: `dappr_${id}`,
  conversationId: `dconv_${id}`,
  conversationNumber: 40 + Number(id),
  title: `Request ${id}`,
  requesterName: 'Casey',
  conversationCreatedAt: '2026-01-01T09:00:00.000Z',
  catalogItemId: 'dcat_1',
  catalogItemName: 'Laptop',
  stepIndex: 1,
  stepName: 'Budget',
  approverId: 'user_alice',
  requestedAt: '2026-01-01T10:00:00.000Z',
  ...extra,
});

const list = () => screen.getByTestId('approvals-list');

beforeEach(() => {
  state.rows = [
    row('1'),
    row('2', { catalogItemId: 'dcat_gone', catalogItemName: null, requesterName: null, approverId: null, stepName: null }),
  ];
  state.isError = false;
  state.perms = new Set();
  state.scopes = [];
  state.refetch.mockReset();
  state.toastSuccess.mockReset();
  state.mutate.mockReset();
  state.mutate.mockImplementation((_vars: unknown, options: { onSuccess?: () => void }) => options.onSuccess?.());
});

afterEach(() => cleanup());

describe('the approvals page', () => {
  it('lists each waiting step with who asked, the request, its step and its catalogue item', () => {
    render(<ApprovalsPage />);
    expect(within(list()).getByText('Request 1')).toBeInTheDocument();
    expect(within(list()).getByText('#41 · Step: Budget')).toBeInTheDocument();
    expect(within(list()).getAllByText('Casey')).toHaveLength(1);
    expect(within(list()).getByText('Laptop')).toBeInTheDocument();
    expect(within(list()).getByText('Unknown requester')).toBeInTheDocument();
    expect(within(list()).getByText('Removed item')).toBeInTheDocument();
    expect(within(list()).getAllByText(/^Waiting /)).toHaveLength(2);
  });

  it('names the page in the header', () => {
    render(<ApprovalsPage />);
    expect(state.breadcrumbs).toEqual([{ label: 'WeldDesk', href: '/welddesk/inbox' }, { label: 'Approvals' }]);
  });

  it('only asks for its own approvals without welddesk:settings:update, and has no scope menu', () => {
    render(<ApprovalsPage />);
    expect(state.scopes.every((scope) => scope === 'mine')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Mine' })).not.toBeInTheDocument();
  });

  it("switches to everyone's approvals for a catalogue manager, naming the approver", async () => {
    state.perms = new Set(['welddesk:settings:update']);
    render(<ApprovalsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Mine' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Everyone' }));
    expect(state.scopes.at(-1)).toBe('all');
    expect(within(list()).getByText('#41 · Step: Budget · Approver: Alice')).toBeInTheDocument();
    expect(within(list()).getByText('#42 · No approver')).toBeInTheDocument();
  });

  it('filters the list to one catalogue item', async () => {
    render(<ApprovalsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Removed item/ }));
    expect(within(list()).queryByText('Request 1')).not.toBeInTheDocument();
    expect(within(list()).getByText('Request 2')).toBeInTheDocument();
  });

  it('says so when nothing waits, per scope', async () => {
    state.rows = [];
    state.perms = new Set(['welddesk:settings:update']);
    render(<ApprovalsPage />);
    expect(screen.getByText('Nothing to approve')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mine' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Everyone' }));
    expect(screen.getByText('Nothing is waiting')).toBeInTheDocument();
  });

  it('reports a failed load and tries again', async () => {
    state.isError = true;
    render(<ApprovalsPage />);
    expect(screen.getByText('Could not load the approvals')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('opens a step in the reading pane with the request steps and a link to the conversation', async () => {
    render(<ApprovalsPage />);
    expect(screen.getByText('Select a request')).toBeInTheDocument();
    await userEvent.click(within(list()).getByText('Request 1'));
    const pane = screen.getByTestId('approval-detail');
    expect(within(pane).getByRole('heading', { name: 'Request 1' })).toBeInTheDocument();
    expect(within(pane).getByText('Delivery: 2 working days')).toBeInTheDocument();
    const steps = within(pane).getAllByTestId('approval-step');
    expect(steps).toHaveLength(2);
    expect(within(steps[0]!).getByText('Approved')).toBeInTheDocument();
    expect(within(steps[0]!).getByText(/Decided by Bob/)).toBeInTheDocument();
    expect(within(steps[0]!).getByText('“Fine by me”')).toBeInTheDocument();
    expect(within(steps[1]!).getByText('Pending')).toBeInTheDocument();
    expect(within(pane).getByTestId('approval-open')).toHaveAttribute('href', '/welddesk/inbox/dconv_1');
  });

  it('approves with a comment from the reply box and closes the pane', async () => {
    render(<ApprovalsPage />);
    await userEvent.click(within(list()).getByText('Request 1'));
    await userEvent.click(screen.getByTestId('approval-approved'));
    await userEvent.type(screen.getByLabelText('Comment'), 'Within budget');
    await userEvent.click(screen.getByTestId('approval-send'));
    expect(state.mutate).toHaveBeenCalledWith(
      { conversationId: 'dconv_1', decision: 'approved', comment: 'Within budget' },
      expect.any(Object),
    );
    expect(state.toastSuccess).toHaveBeenCalledWith('Request approved');
    expect(screen.queryByTestId('approval-detail')).not.toBeInTheDocument();
  });

  it('rejects from the same reply box', async () => {
    render(<ApprovalsPage />);
    await userEvent.click(within(list()).getByText('Request 1'));
    await userEvent.click(screen.getByTestId('approval-rejected'));
    await userEvent.click(screen.getByTestId('approval-send'));
    expect(state.mutate).toHaveBeenCalledWith({ conversationId: 'dconv_1', decision: 'rejected', comment: '' }, expect.any(Object));
    expect(state.toastSuccess).toHaveBeenCalledWith('Request rejected');
  });

  it("shows no Approve / Reject on someone else's step, only the link", async () => {
    state.rows = [row('3', { approverId: 'user_bob' })];
    render(<ApprovalsPage />);
    await userEvent.click(within(list()).getByText('Request 3'));
    expect(screen.queryByTestId('approval-approved')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-open')).toBeInTheDocument();
  });
});
