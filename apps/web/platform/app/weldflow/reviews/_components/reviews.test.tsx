import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { MyReviews, ReviewItem } from '@weldsuite/app-api-client/domains/flow-approvals';

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
// The shared conversation list reads its strings by dot-path.
vi.mock('@weldsuite/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n/client')>()),
  useTranslations: () => (path: string) => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], en) ?? path),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'u1' }) }));
vi.mock('@/hooks/use-member-avatar', () => ({
  useMemberAvatar: (_id: string | null | undefined, picture?: string | null) => picture || undefined,
}));
vi.mock('@/hooks/queries/use-flow-approvals-queries', () => ({
  useDecideReview: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ReviewList, mineGroups } from './review-list';
import { ReviewDetail } from './review-detail';
import { stepGroups } from './approvers-table';

type Approver = ReviewItem['approvers'][number];

const approver = (overrides: Partial<Approver> = {}): Approver => ({
  approvalId: 'apr_1',
  approverKind: 'member',
  approverId: 'u1',
  roleLabel: null,
  step: 1,
  decision: 'pending',
  note: null,
  decidedAt: null,
  delegatedFrom: null,
  ...overrides,
});

const review = (overrides: Partial<ReviewItem> = {}): ReviewItem => ({
  id: 'apr_1',
  source: 'approval',
  type: 'change_request',
  subjectId: 'pcr_1',
  projectId: 'p1',
  projectName: 'Launch',
  code: 'CR-8',
  title: 'Move the beta',
  summary: 'The supplier is late',
  requestedBy: 'u2',
  requestedAt: '2026-11-01T00:00:00.000Z',
  dueAt: '2026-11-06T00:00:00.000Z',
  bucket: 'this_week',
  decision: 'pending',
  note: null,
  decidedAt: null,
  step: 1,
  roleLabel: 'Project manager',
  rule: { code: 'change_manager' },
  viaDelegation: false,
  delegatedFrom: null,
  actionable: true,
  approvers: [approver()],
  impacts: [{ kind: 'cost', value: '4000.00', currency: 'EUR' }],
  links: [{ type: 'milestone', id: 'm1', title: 'Beta release', code: null, relation: 'moves' }],
  ...overrides,
});

const nameOf = (id: string | null | undefined) => `name-${id}`;

const myReviews = (groups: MyReviews['groups']): MyReviews => {
  const all = [...groups.overdue, ...groups.this_week, ...groups.later];
  return { total: all.length, counts: { change_request: all.length }, groups };
};

describe('mineGroups', () => {
  it('keeps the groups that have reviews, in due order, and marks what the caller can answer now', () => {
    const reviews = myReviews({
      overdue: [review({ id: 'a', title: 'Late one', bucket: 'overdue' })],
      this_week: [],
      later: [review({ id: 'b', title: 'Far away', bucket: 'later' }), review({ id: 'c', title: 'Not yet', bucket: 'later', actionable: false })],
    });
    const groups = mineGroups(reviews, nameOf, i18n as never);
    expect(groups.map((group) => [group.label, group.items.length])).toEqual([
      ['Overdue', 1],
      ['Later', 2],
    ]);
    expect(groups[0].items[0]).toMatchObject({ subject: 'Late one', isImportant: true, isRead: false, name: 'name-u2' });
    const [far, notYet] = groups[1].items;
    expect(far).toMatchObject({ isRead: false, labels: ['Change request', 'Launch'] });
    expect(notYet.isRead).toBe(true);
    expect(notYet.statusLabel).toContain(en.flowApprovals.reviews.waitingForStep);
  });

  it('is empty while the reviews load', () => {
    expect(mineGroups(undefined, nameOf, i18n as never)).toEqual([]);
  });
});

describe('stepGroups', () => {
  it('orders the steps and starts a step only once no earlier approver is waiting', () => {
    const groups = stepGroups([
      approver({ approvalId: 'c', approverId: 'u3', step: 2 }),
      approver({ approvalId: 'a', approverId: 'u1', step: 1, decision: 'approved' }),
      approver({ approvalId: 'b', approverId: 'u2', step: 1 }),
      approver({ approvalId: 'd', approverId: 'u4', step: 3 }),
    ]);
    expect(groups.map((group) => [group.step, group.approvers.length, group.started])).toEqual([
      [1, 2, true],
      [2, 1, false],
      [3, 1, false],
    ]);
  });

  it('starts the next step when every earlier approver has answered', () => {
    const groups = stepGroups([approver({ step: 1, decision: 'approved_with_conditions' }), approver({ approvalId: 'b', step: 2 })]);
    expect(groups.map((group) => group.started)).toEqual([true, true]);
  });
});

describe('ReviewList', () => {
  const renderList = (onSelect = vi.fn()) => {
    const groups = mineGroups(
      myReviews({ overdue: [], this_week: [review()], later: [review({ id: 'apr_2', title: 'Pick a supplier', bucket: 'later' })] }),
      nameOf,
      i18n as never,
    );
    render(
      <ReviewList
        view="mine"
        onViewChange={vi.fn()}
        type={undefined}
        onTypeChange={vi.fn()}
        groups={groups}
        state={{ isLoading: false, isError: false, refetch: vi.fn() }}
        emptyMessage="Nothing here"
        selectedId={null}
        onSelect={onSelect}
        onDelegate={vi.fn()}
      />,
    );
    return onSelect;
  };

  it('shows each group with its rows and selects a review on click', async () => {
    const onSelect = renderList();
    expect(screen.getByText('This week')).toBeTruthy();
    expect(screen.getByText('Later')).toBeTruthy();
    await userEvent.click(screen.getByText('Pick a supplier'));
    expect(onSelect).toHaveBeenCalledWith('apr_2');
  });
});

describe('ReviewDetail', () => {
  beforeEach(() => mocks.mutateAsync.mockReset().mockResolvedValue({}));

  /** The reply box's send button: the mode menu beside it carries the same name. */
  const sendButton = () => screen.getAllByRole('button').find((button) => button.getAttribute('type') === 'submit') as HTMLButtonElement;

  it('explains why the reviewer was asked, what it changes and who answers', () => {
    render(<ReviewDetail review={review()} nameOf={nameOf} onClose={vi.fn()} />);
    expect(screen.getByText(en.flowApprovals.reviews.rules.change_manager)).toBeTruthy();
    expect(screen.getByText('Beta release')).toBeTruthy();
    expect(screen.getByText('Moves')).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText('name-u1')).toBeTruthy();
    expect(within(table).getByText(en.flowApprovals.reviews.detail.you)).toBeTruthy();
  });

  it('refuses a decline without a comment, then sends it with one', async () => {
    const onClose = vi.fn();
    render(<ReviewDetail review={review()} nameOf={nameOf} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await userEvent.click(sendButton());
    expect((await screen.findByRole('alert')).textContent).toBe(en.flowApprovals.reviews.detail.commentRequired);
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Comment'), 'Too expensive');
    await userEvent.click(sendButton());
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'apr_1', decision: 'rejected', note: 'Too expensive' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('approves without a comment', async () => {
    render(<ReviewDetail review={review()} nameOf={nameOf} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(sendButton().textContent).toBe('Approve');
    await userEvent.click(sendButton());
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'apr_1', decision: 'approved', note: null }));
  });

  it('closes the reply box without sending and brings the answer bar back', async () => {
    render(<ReviewDetail review={review()} nameOf={nameOf} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ask for more information' }));
    expect(screen.getByLabelText('Comment')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: en.flowApprovals.common.cancel }));
    expect(screen.queryByLabelText('Comment')).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });

  it('offers a time entry only approve and decline, and a finished review no answer bar', () => {
    const { unmount } = render(<ReviewDetail review={review({ source: 'timesheet', type: 'timesheet', rule: null })} nameOf={nameOf} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask for more information' })).toBeNull();
    unmount();
    render(<ReviewDetail review={review({ decision: 'approved' })} nameOf={nameOf} onClose={vi.fn()} readOnly />);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByLabelText('Comment')).toBeNull();
  });
});
