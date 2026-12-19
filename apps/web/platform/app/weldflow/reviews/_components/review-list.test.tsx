import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { ReviewItem, ReviewType, SentReview } from '@weldsuite/app-api-client/domains/flow-approvals';

const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@weldsuite/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n/client')>()),
  useTranslations: () => (path: string) => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], en) ?? path),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'u1' }) }));
vi.mock('@/hooks/use-member-avatar', () => ({
  useMemberAvatar: (_id: string | null | undefined, picture?: string | null) => picture || undefined,
}));

import { ReviewList, doneGroups, sentGroups, sentRowId, type ReviewGroup, type ReviewView } from './review-list';

const copy = en.flowApprovals.reviews;
const nameOf = (id: string | null | undefined) => `name-${id}`;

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
  decision: 'approved',
  note: null,
  decidedAt: '2026-11-03T00:00:00.000Z',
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

const sent = (overrides: Partial<SentReview> = {}): SentReview => ({
  type: 'gate',
  subjectId: 'gate_1',
  projectId: 'p1',
  projectName: 'Launch',
  code: null,
  title: 'Gate one',
  requestedAt: '2026-11-02T00:00:00.000Z',
  dueAt: '2026-11-09T00:00:00.000Z',
  outcome: 'pending',
  approvers: [
    { approvalId: 'a1', approverKind: 'member', approverId: 'u3', roleLabel: null, step: 1, decision: 'pending', note: null, decidedAt: null, delegatedFrom: null },
    { approvalId: 'a2', approverKind: 'member', approverId: 'u4', roleLabel: null, step: 1, decision: 'pending', note: null, decidedAt: null, delegatedFrom: null },
  ],
  ...overrides,
});

describe('doneGroups', () => {
  it('groups by the day it was answered and puts the answer first among the chips', () => {
    const groups = doneGroups([review()], nameOf, i18n as never);
    expect(groups).toHaveLength(1);
    const [row] = groups[0].items;
    expect(row).toMatchObject({ id: 'apr_1', name: 'name-u2', subject: 'Move the beta', preview: 'The supplier is late', statusLabel: undefined });
    expect(row.labels).toEqual(['Approved', 'Change request', 'Launch']);
    expect(row.date.toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });

  it('falls back to the request date and the project name, and skips an absent project', () => {
    const [group] = doneGroups([review({ decidedAt: null, summary: null, projectName: null, decision: 'rejected' })], nameOf, i18n as never);
    const [row] = group.items;
    expect(row.date.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(row.preview).toBe('');
    expect(row.labels).toEqual(['Declined', 'Change request']);
  });

  it('is empty without items and marks only today as headerless', () => {
    expect(doneGroups([], nameOf, i18n as never)).toEqual([]);
    const [group] = doneGroups([review({ decidedAt: new Date().toISOString() })], nameOf, i18n as never);
    expect(group.hideHeader).toBe(true);
  });
});

describe('sentGroups and sentRowId', () => {
  it('builds the row id from type and subject', () => {
    expect(sentRowId({ type: 'gate', subjectId: 'gate_1' })).toBe('sent:gate:gate_1');
  });

  it('names a row after its approvers and shows the outcome first', () => {
    const groups = sentGroups([sent()], nameOf, i18n as never);
    const [row] = groups[0].items;
    expect(row).toMatchObject({
      id: 'sent:gate:gate_1',
      name: 'name-u3, name-u4',
      subject: 'Gate one',
      preview: 'Launch',
      messageCount: 2,
    });
    expect(row.statusLabel).toContain('Due');
    expect(row.labels).toEqual(['Waiting', 'Stage gate']);
  });

  it('leaves out the due label and project when there is none', () => {
    const [group] = sentGroups([sent({ dueAt: null, projectName: null, outcome: 'approved' })], nameOf, i18n as never);
    const [row] = group.items;
    expect(row.statusLabel).toBeUndefined();
    expect(row.preview).toBe('');
    expect(row.labels).toEqual(['Approved', 'Stage gate']);
  });
});

describe('ReviewList', () => {
  const sampleGroups = (): ReviewGroup[] =>
    doneGroups(
      [
        review({ id: 'r1', title: 'Move the beta', summary: 'Supplier is late', projectName: 'Launch' }),
        review({ id: 'r2', title: 'Pick a vendor', summary: 'Three quotes', projectName: 'Website', type: 'decision' }),
      ],
      nameOf,
      i18n as never,
    );

  interface Overrides {
    view?: ReviewView;
    type?: ReviewType;
    counts?: Record<string, number>;
    groups?: ReviewGroup[];
    state?: { isLoading: boolean; isError: boolean; refetch: () => unknown };
    selectedId?: string | null;
    footer?: React.ReactNode;
  }

  const setup = (overrides: Overrides = {}) => {
    const props = {
      onViewChange: vi.fn(),
      onTypeChange: vi.fn(),
      onSelect: vi.fn(),
      onDelegate: vi.fn(),
    };
    render(
      <ReviewList
        view={overrides.view ?? 'done'}
        type={overrides.type}
        counts={overrides.counts}
        groups={overrides.groups ?? sampleGroups()}
        state={overrides.state ?? { isLoading: false, isError: false, refetch: vi.fn() }}
        emptyMessage="Nothing here"
        selectedId={overrides.selectedId ?? null}
        footer={overrides.footer}
        {...props}
      />,
    );
    return props;
  };

  it('shows a spinner while loading', () => {
    setup({ state: { isLoading: true, isError: false, refetch: vi.fn() } });
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText('Nothing here')).toBeNull();
  });

  it('shows the error with a retry that refetches', async () => {
    const refetch = vi.fn();
    setup({ state: { isLoading: false, isError: true, refetch } });
    expect(screen.getByText(en.flowApprovals.common.loadFailed)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: en.flowApprovals.common.retry }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows the empty message when there are no groups', () => {
    setup({ groups: [] });
    expect(screen.getByText('Nothing here')).toBeTruthy();
  });

  it('renders the rows and the footer, and selects a row', async () => {
    const props = setup({ selectedId: 'r1', footer: <button type="button">More rows</button> });
    expect(screen.getByText('Pick a vendor')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More rows' })).toBeTruthy();
    await userEvent.click(screen.getByText('Pick a vendor'));
    expect(props.onSelect).toHaveBeenCalledWith('r2');
  });

  it('calls onDelegate from the Delegate button', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.delegate }));
    expect(props.onDelegate).toHaveBeenCalledTimes(1);
  });

  it('opens the search box and filters by subject, name, preview and label', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    const input = screen.getByRole('textbox', { name: en.common.actions.search });
    expect(document.activeElement).toBe(input);

    await userEvent.type(input, 'vendor');
    expect(screen.queryByText('Move the beta')).toBeNull();
    expect(screen.getByText('Pick a vendor')).toBeTruthy();

    await userEvent.clear(input);
    await userEvent.type(input, 'QUOTES');
    expect(screen.queryByText('Move the beta')).toBeNull();
    expect(screen.getByText('Pick a vendor')).toBeTruthy();

    await userEvent.clear(input);
    await userEvent.type(input, 'website');
    expect(screen.getByText('Pick a vendor')).toBeTruthy();
    expect(screen.queryByText('Move the beta')).toBeNull();

    await userEvent.clear(input);
    await userEvent.type(input, 'name-u2');
    expect(screen.getByText('Move the beta')).toBeTruthy();
    expect(screen.getByText('Pick a vendor')).toBeTruthy();

    await userEvent.clear(input);
    await userEvent.type(input, 'zzz');
    expect(screen.getByText('Nothing here')).toBeTruthy();

    await userEvent.clear(input);
    await userEvent.type(input, '   ');
    expect(screen.getByText('Move the beta')).toBeTruthy();
  });

  it('closes an empty search box when it loses focus but keeps one with text', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    await userEvent.tab();
    expect(screen.queryByRole('textbox', { name: en.common.actions.search })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    await userEvent.type(screen.getByRole('textbox', { name: en.common.actions.search }), 'beta');
    await userEvent.tab();
    expect(screen.getByRole('textbox', { name: en.common.actions.search })).toBeTruthy();
  });

  it('changes the view from the view menu', async () => {
    const props = setup({ view: 'mine' });
    await userEvent.click(screen.getByRole('button', { name: copy.views.mine }));
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual([copy.views.mine, copy.views.sent, copy.views.done]);
    await userEvent.click(screen.getByRole('menuitemradio', { name: copy.views.sent }));
    expect(props.onViewChange).toHaveBeenCalledWith('sent');
  });

  it('filters by type with counts, and clears the filter with All', async () => {
    const props = setup({ counts: { change_request: 3, decision: 2 }, type: 'decision' });
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.common.actions.filter) }));
    const menu = screen.getByRole('menu');
    const all = within(menu).getByRole('menuitemradio', { name: new RegExp(`^${copy.all}`) });
    expect(all.textContent).toContain('5');
    const change = within(menu).getByRole('menuitemradio', { name: new RegExp(copy.types.change_request) });
    expect(change.textContent).toContain('3');
    const gate = within(menu).getByRole('menuitemradio', { name: new RegExp(copy.types.gate) });
    expect(gate.textContent).toBe(copy.types.gate);

    await userEvent.click(change);
    expect(props.onTypeChange).toHaveBeenCalledWith('change_request');
  });

  it('clears the type with All', async () => {
    const props = setup({ type: 'gate' });
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.common.actions.filter) }));
    const all = screen.getByRole('menuitemradio', { name: copy.all });
    expect(all.textContent).toBe(copy.all);
    await userEvent.click(all);
    expect(props.onTypeChange).toHaveBeenCalledWith(undefined);
  });
});
