import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { MyReviews, ReviewItem, SentReview } from '@weldsuite/app-api-client/domains/flow-approvals';

interface PagedState {
  data?: { pages: Array<{ data: unknown[] }> };
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}

const mocks = vi.hoisted(() => ({
  mine: { current: {} as { data?: unknown; isLoading: boolean; isError: boolean; refetch: () => unknown } },
  sent: { current: {} as unknown },
  done: { current: {} as unknown },
  useMyReviews: vi.fn(),
  useReviewsSent: vi.fn(),
  useReviewsDone: vi.fn(),
  userId: { current: 'u1' as string | null },
}));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@weldsuite/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n/client')>()),
  useTranslations: () => (path: string) => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], en) ?? path),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: mocks.userId.current }) }));
vi.mock('@/hooks/use-member-avatar', () => ({
  useMemberAvatar: (_id: string | null | undefined, picture?: string | null) => picture || undefined,
}));
vi.mock('@/hooks/queries/use-flow-approvals-queries', () => ({
  useMyReviews: (...args: unknown[]) => {
    mocks.useMyReviews(...args);
    return mocks.mine.current;
  },
  useReviewsSent: (...args: unknown[]) => {
    mocks.useReviewsSent(...args);
    return mocks.sent.current;
  },
  useReviewsDone: (...args: unknown[]) => {
    mocks.useReviewsDone(...args);
    return mocks.done.current;
  },
}));
vi.mock('@/app/weldflow/_approvals/use-member-names', () => ({
  useMemberNames: () => ({
    members: [{ userId: 'u2', name: 'Ada' }],
    nameOf: (id: string | null | undefined) => `name-${id}`,
    isLoading: false,
  }),
}));
vi.mock('./_components/review-detail', () => ({
  ReviewDetail: ({ review, readOnly, onClose }: { review: ReviewItem; readOnly?: boolean; onClose: () => void }) => (
    <div data-testid="detail" data-readonly={String(Boolean(readOnly))} data-approvers={review.approvers.length} data-requested-by={review.requestedBy ?? ''}>
      {review.title}
      <button type="button" onClick={onClose}>
        close-detail
      </button>
    </div>
  ),
}));
vi.mock('./_components/delegation-dialog', () => ({
  DelegationDialog: ({ open, currentUserId }: { open: boolean; currentUserId?: string | null }) =>
    open ? <div role="dialog">delegation-dialog:{currentUserId ?? 'none'}</div> : null,
}));

import MyReviewsPage from './page';

const copy = en.flowApprovals.reviews;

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
  dueAt: null,
  bucket: 'this_week',
  decision: 'pending',
  note: null,
  decidedAt: null,
  step: 1,
  roleLabel: null,
  rule: null,
  viaDelegation: false,
  delegatedFrom: null,
  actionable: true,
  approvers: [],
  impacts: [],
  links: [],
  ...overrides,
});

const sentReview = (overrides: Partial<SentReview> = {}): SentReview => ({
  type: 'gate',
  subjectId: 'gate_1',
  projectId: 'p1',
  projectName: 'Launch',
  code: null,
  title: 'Gate one',
  requestedAt: '2026-11-02T00:00:00.000Z',
  dueAt: null,
  outcome: 'pending',
  approvers: [{ approvalId: 'a1', approverKind: 'member', approverId: 'u3', roleLabel: null, step: 1, decision: 'pending', note: null, decidedAt: null, delegatedFrom: null }],
  ...overrides,
});

const myReviews = (groups: Partial<MyReviews['groups']>): MyReviews => {
  const full = { overdue: [], this_week: [], later: [], ...groups };
  const all = [...full.overdue, ...full.this_week, ...full.later];
  return { total: all.length, counts: { change_request: all.length }, groups: full };
};

const paged = (items: unknown[], overrides: Partial<PagedState> = {}): PagedState => ({
  data: { pages: [{ data: items }] },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
  ...overrides,
});

const idle = (): PagedState => ({ ...paged([]), data: undefined });

const switchView = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: copy.views.mine }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name }));
};

describe('MyReviewsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId.current = 'u1';
    mocks.mine.current = { data: myReviews({ overdue: [review({ id: 'apr_1' })], later: [review({ id: 'apr_2', title: 'Pick a vendor' })] }), isLoading: false, isError: false, refetch: vi.fn() };
    mocks.sent.current = idle();
    mocks.done.current = idle();
  });

  it('shows my reviews with the empty reading pane, and only the mine query runs', () => {
    render(<MyReviewsPage />);
    expect(screen.getByRole('heading', { name: en.flowApprovals.title })).toBeTruthy();
    expect(screen.getByText('Move the beta')).toBeTruthy();
    expect(screen.getByText('Pick a vendor')).toBeTruthy();
    expect(screen.getByText(copy.selectReviewTitle)).toBeTruthy();
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(mocks.useMyReviews).toHaveBeenLastCalledWith({});
    expect(mocks.useReviewsSent).toHaveBeenLastCalledWith({}, false);
    expect(mocks.useReviewsDone).toHaveBeenLastCalledWith({}, false);
  });

  it('opens a review in the detail pane, answerable, and closes it again', async () => {
    render(<MyReviewsPage />);
    await userEvent.click(screen.getByText('Pick a vendor'));
    const detail = screen.getByTestId('detail');
    expect(detail.textContent).toContain('Pick a vendor');
    expect(detail.getAttribute('data-readonly')).toBe('false');
    expect(screen.queryByText(copy.selectReviewTitle)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'close-detail' }));
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.getByText(copy.selectReviewTitle)).toBeTruthy();
  });

  it('shows no detail when the selected review is no longer in the list', async () => {
    render(<MyReviewsPage />);
    await userEvent.click(screen.getByText('Pick a vendor'));
    expect(screen.getByTestId('detail')).toBeTruthy();
    mocks.mine.current = { data: myReviews({}), isLoading: false, isError: false, refetch: vi.fn() };
    await userEvent.click(screen.getByRole('button', { name: copy.delegate }));
    expect(screen.queryByTestId('detail')).toBeNull();
  });

  it('shows the plain empty message, and the filtered one with a type', async () => {
    mocks.mine.current = { data: myReviews({}), isLoading: false, isError: false, refetch: vi.fn() };
    render(<MyReviewsPage />);
    expect(screen.getByText(copy.empty)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.common.actions.filter) }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: new RegExp(copy.types.gate) }));
    expect(screen.getByText(copy.emptyFiltered)).toBeTruthy();
    expect(mocks.useMyReviews).toHaveBeenLastCalledWith({ type: 'gate' });
    expect(mocks.useReviewsSent).toHaveBeenLastCalledWith({ type: 'gate' }, false);
  });

  it('shows the load error with a retry', async () => {
    const refetch = vi.fn();
    mocks.mine.current = { data: undefined, isLoading: false, isError: true, refetch };
    render(<MyReviewsPage />);
    await userEvent.click(screen.getByRole('button', { name: en.flowApprovals.common.retry }));
    expect(refetch).toHaveBeenCalled();
  });

  it('opens the delegation dialog from Delegate', async () => {
    render(<MyReviewsPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: copy.delegate }));
    expect(screen.getByRole('dialog').textContent).toBe('delegation-dialog:u1');
  });

  it('shows what I sent, read only, with a load more button', async () => {
    const fetchNextPage = vi.fn();
    mocks.sent.current = paged([sentReview()], { hasNextPage: true, fetchNextPage });
    render(<MyReviewsPage />);
    await switchView(copy.views.sent);
    expect(mocks.useReviewsSent).toHaveBeenLastCalledWith({}, true);
    expect(mocks.useReviewsDone).toHaveBeenLastCalledWith({}, false);
    expect(screen.getByText('Gate one')).toBeTruthy();

    await userEvent.click(screen.getByText('Gate one'));
    const detail = screen.getByTestId('detail');
    expect(detail.getAttribute('data-readonly')).toBe('true');
    expect(detail.getAttribute('data-approvers')).toBe('1');
    expect(detail.getAttribute('data-requested-by')).toBe('u1');
    await userEvent.click(screen.getByRole('button', { name: 'close-detail' }));

    await userEvent.click(screen.getByRole('button', { name: en.flowApprovals.common.loadMore }));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('has no requester on a sent review when the user is unknown', async () => {
    mocks.userId.current = null;
    mocks.sent.current = paged([sentReview()]);
    render(<MyReviewsPage />);
    await switchView(copy.views.sent);
    await userEvent.click(screen.getByText('Gate one'));
    expect(screen.getByTestId('detail').getAttribute('data-requested-by')).toBe('');
    await userEvent.click(screen.getByRole('button', { name: copy.delegate }));
    expect(screen.getByRole('dialog').textContent).toBe('delegation-dialog:none');
  });

  it('shows the empty message of the sent view', async () => {
    mocks.sent.current = paged([]);
    render(<MyReviewsPage />);
    await switchView(copy.views.sent);
    expect(screen.getByText(copy.emptySent)).toBeTruthy();
  });

  it('shows what I answered, read only, and the load more button is disabled while fetching', async () => {
    mocks.done.current = paged([review({ id: 'apr_9', title: 'Old answer', decision: 'approved', decidedAt: '2026-11-03T00:00:00.000Z' })], {
      hasNextPage: true,
      isFetchingNextPage: true,
    });
    render(<MyReviewsPage />);
    await switchView(copy.views.done);
    expect(mocks.useReviewsDone).toHaveBeenLastCalledWith({}, true);
    expect(mocks.useReviewsSent).toHaveBeenLastCalledWith({}, false);
    await userEvent.click(screen.getByText('Old answer'));
    expect(screen.getByTestId('detail').getAttribute('data-readonly')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'close-detail' }));
    expect((screen.getByRole('button', { name: en.flowApprovals.common.loadMore }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the empty message of the done view and clears the selection when the view changes', async () => {
    mocks.done.current = paged([]);
    render(<MyReviewsPage />);
    await userEvent.click(screen.getByText('Move the beta'));
    expect(screen.getByTestId('detail')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'close-detail' }));
    await userEvent.click(screen.getByText('Move the beta'));
    await switchView(copy.views.done);
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.getByText(copy.emptyDone)).toBeTruthy();
  });
});
