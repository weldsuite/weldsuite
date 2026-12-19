import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { FlowWorkspaceSettings, IntakeFunnel, ProjectRequest } from '@weldsuite/app-api-client/domains/flow-portfolio';

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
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
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => '/weldflow/intake',
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useSaveIntakeSettings: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { IntakePageMenu } from './intake-page-menu';
import { RequestList, filterRequests, requestGroups, type RequestGroup, type StatusFilter } from './request-list';

const intake = en.flowPortfolio.intake;

const request = (overrides: Partial<ProjectRequest> = {}): ProjectRequest => ({
  id: 'r1',
  number: 1,
  code: 'REQ-1',
  title: 'Portal revamp',
  requestedBy: 'u2',
  businessCase: 'Customers keep asking',
  estimatedCost: '140000.00',
  estimatedValue: '90000.00',
  scores: {},
  score: 82.4,
  neededSkills: [],
  desiredStart: null,
  desiredEnd: null,
  status: 'new',
  submittedAt: '2026-11-02T10:00:00.000Z',
  projectId: null,
  createdBy: 'u2',
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...overrides,
});

const requests: ProjectRequest[] = [
  request({ id: 'r1', title: 'Portal revamp', status: 'new', score: 82.4 }),
  request({ id: 'r2', title: 'Data lake', status: 'new', score: 55, estimatedCost: null, estimatedValue: null, businessCase: null }),
  request({ id: 'r3', title: 'Mobile app', status: 'assessing', score: null, submittedAt: null }),
  request({ id: 'r4', title: 'Old idea', status: 'rejected', score: 20 }),
  request({ id: 'r5', title: 'Shipped thing', status: 'converted', score: 90 }),
  request({ id: 'r6', title: 'Low scorer', status: 'approved', score: 30 }),
];

const nameOf = (id: string) => `name-${id}`;
const pictureOf = () => undefined;
const groupsOf = (list: ProjectRequest[], filter: StatusFilter = 'open') => requestGroups(filterRequests(list, filter), nameOf, pictureOf, i18n as never);

const settings: FlowWorkspaceSettings = {
  id: 'fws_1',
  scoringModel: [{ key: 'value', label: 'Value', weight: 100, inverse: false }],
  portfolioBoardIds: [],
  expenseApprovalLimit: null,
  updatedBy: null,
  updatedAt: null,
};

const funnel: IntakeFunnel = {
  counts: { new: 2, assessing: 1, approved: 1, rejected: 1, converted: 1 },
  newLast7Days: 2,
  oldestAssessingDays: 3,
};

interface Props {
  filter?: StatusFilter;
  groups?: RequestGroup[];
  state?: { isLoading: boolean; isError: boolean; refetch: () => unknown };
  funnel?: IntakeFunnel;
  onSelect?: (id: string) => void;
  onFilterChange?: (filter: StatusFilter) => void;
  onNewRequest?: () => void;
  selectedId?: string | null;
}

function setup(props: Props = {}) {
  const handlers = { onSelect: props.onSelect ?? vi.fn(), onFilterChange: props.onFilterChange ?? vi.fn(), onNewRequest: props.onNewRequest ?? vi.fn() };
  render(
    <RequestList
      filter={props.filter ?? 'open'}
      onFilterChange={handlers.onFilterChange}
      funnel={props.funnel ?? funnel}
      groups={props.groups ?? groupsOf(requests)}
      state={props.state ?? { isLoading: false, isError: false, refetch: vi.fn() }}
      selectedId={props.selectedId ?? null}
      onSelect={handlers.onSelect}
      settings={settings}
      isSettingsError={false}
      onRetrySettings={vi.fn()}
      canEditModel
      nameOf={nameOf}
      people={[{ value: 'u1', label: 'Ada' }]}
      onNewRequest={handlers.onNewRequest}
    />,
  );
  return handlers;
}

beforeEach(() => mocks.push.mockReset());

describe('filterRequests', () => {
  it('keeps the open requests, or exactly one status', () => {
    expect(filterRequests(requests, 'open').map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r6']);
    expect(filterRequests(requests, 'rejected').map((r) => r.id)).toEqual(['r4']);
    expect(filterRequests(requests, 'converted').map((r) => r.id)).toEqual(['r5']);
  });
});

describe('requestGroups', () => {
  it('groups by status in lifecycle order and drops empty groups', () => {
    const groups = groupsOf(requests, 'open');
    expect(groups.map((g) => [g.status, g.items.map((i) => i.id)])).toEqual([
      ['new', ['r1', 'r2']],
      ['assessing', ['r3']],
      ['approved', ['r6']],
    ]);
  });

  it('builds the score, cost and value chips with their colours', () => {
    const [first, second] = groupsOf(requests)[0].items;
    expect(first).toMatchObject({ name: 'name-u2', subject: 'Portal revamp', preview: 'Customers keep asking', isRead: true });
    expect(first.labels).toEqual(['Score 82', 'Cost €140,000', 'Value €90,000']);
    expect(first.labelColors).toMatchObject({ 'Score 82': '#22C55E' });
    expect(second.labels).toEqual(['Score 55']);
    expect(second.labelColors).toMatchObject({ 'Score 55': '#F59E0B' });
    expect(second.preview).toBe('');
  });

  it('colours low scores red and unrated ones grey, and dates by submission', () => {
    const groups = groupsOf(requests);
    const low = groups[2].items[0];
    expect(low.labelColors).toMatchObject({ 'Score 30': '#EF4444' });
    const unrated = groups[1].items[0];
    expect(unrated.labels[0]).toBe(intake.table.unscored);
    expect(unrated.labelColors?.[intake.table.unscored]).toBe('#6B7280');
    expect(unrated.date.toISOString()).toBe('2026-11-01T10:00:00.000Z');
    expect(groups[0].items[0].date.toISOString()).toBe('2026-11-02T10:00:00.000Z');
  });
});

describe('RequestList', () => {
  it('shows a section per status with counts, and selects a row', async () => {
    const { onSelect } = setup({ selectedId: 'r3' });
    const newSection = screen.getByRole('region', { name: intake.status.new });
    expect(within(newSection).getByText('Portal revamp')).toBeInTheDocument();
    expect(within(newSection).getByText('Data lake')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: intake.status.assessing })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: intake.status.approved })).toBeInTheDocument();
    expect(screen.queryByText('Old idea')).not.toBeInTheDocument();
    expect(screen.getByText(intake.table.footnote)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Data lake'));
    expect(onSelect).toHaveBeenCalledWith('r2');
  });

  it('files a new request', async () => {
    const { onNewRequest } = setup();
    await userEvent.click(screen.getByRole('button', { name: intake.newRequest }));
    expect(onNewRequest).toHaveBeenCalledTimes(1);
  });

  it('searches by subject and clears to the empty-filtered message', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    const input = screen.getByRole('textbox', { name: en.common.actions.search });
    expect(input).toHaveFocus();
    await userEvent.type(input, 'data');
    expect(screen.getByText('Data lake')).toBeInTheDocument();
    expect(screen.queryByText('Portal revamp')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: intake.status.assessing })).not.toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, 'zzz');
    expect(screen.getByText(intake.list.emptyFiltered)).toBeInTheDocument();
  });

  it('searches the chips and the requester name', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    await userEvent.type(screen.getByRole('textbox', { name: en.common.actions.search }), 'Not scored');
    expect(screen.getByText('Mobile app')).toBeInTheDocument();
    expect(screen.queryByText('Data lake')).not.toBeInTheDocument();
  });

  it('closes the search again when it is blurred empty', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    await userEvent.tab();
    expect(screen.getByRole('button', { name: en.common.actions.search })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('keeps the search open while it holds text', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.search }));
    await userEvent.type(screen.getByRole('textbox', { name: en.common.actions.search }), 'x');
    await userEvent.tab();
    expect(screen.getByRole('textbox', { name: en.common.actions.search })).toBeInTheDocument();
  });

  it('says there are no requests yet when the open list is empty', () => {
    setup({ groups: [] });
    expect(screen.getByText(intake.table.empty)).toBeInTheDocument();
  });

  it('says nothing matches when a status filter is empty', () => {
    setup({ groups: [], filter: 'rejected' });
    expect(screen.getByText(intake.list.emptyFiltered)).toBeInTheDocument();
  });

  it('shows a spinner while loading', () => {
    setup({ state: { isLoading: true, isError: false, refetch: vi.fn() } });
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('Portal revamp')).not.toBeInTheDocument();
  });

  it('shows the error and refetches on retry', async () => {
    const refetch = vi.fn();
    setup({ state: { isLoading: false, isError: true, refetch } });
    expect(screen.getByText(en.flowPortfolio.common.loadFailed)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: en.flowPortfolio.common.retry }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('filters by status from the Filter menu, with counts', async () => {
    const { onFilterChange } = setup();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.common.actions.filter) }));
    const open = await screen.findByRole('menuitemradio', { name: new RegExp(intake.list.open) });
    expect(open).toBeChecked();
    expect(open).toHaveTextContent('4');
    expect(screen.getByRole('menuitem', { name: intake.model.title })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(intake.status.assessing) }));
    expect(onFilterChange).toHaveBeenCalledWith('assessing');
  });

  it('works without funnel counts and marks the chosen status', async () => {
    setup({ filter: 'approved', funnel: undefined as never });
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.common.actions.filter) }));
    expect(await screen.findByRole('menuitemradio', { name: new RegExp(intake.status.approved) })).toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: new RegExp(intake.list.open) })).not.toBeChecked();
  });
});

describe('IntakePageMenu', () => {
  it('shows the current page and goes to the other one', async () => {
    render(<IntakePageMenu current="requests" />);
    const trigger = screen.getByRole('button', { name: en.projects.subNav.intake.requests });
    await userEvent.click(trigger);
    expect(await screen.findByRole('menuitemradio', { name: en.projects.subNav.intake.requests })).toBeChecked();
    await userEvent.click(screen.getByRole('menuitemradio', { name: en.projects.subNav.intake.roadmap }));
    expect(mocks.push).toHaveBeenCalledWith('/weldflow/intake/roadmap');
  });

  it('goes back to the requests from the roadmap, and stays on the current page', async () => {
    render(<IntakePageMenu current="roadmap" />);
    await userEvent.click(screen.getByRole('button', { name: en.projects.subNav.intake.roadmap }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: en.projects.subNav.intake.roadmap }));
    expect(mocks.push).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: en.projects.subNav.intake.roadmap }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: en.projects.subNav.intake.requests }));
    expect(mocks.push).toHaveBeenCalledWith('/weldflow/intake');
  });
});
