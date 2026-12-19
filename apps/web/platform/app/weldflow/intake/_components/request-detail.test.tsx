import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { FlowWorkspaceSettings, ProjectRequestDetail } from '@weldsuite/app-api-client/domains/flow-portfolio';

type Options = { onSuccess?: () => void; onError?: () => void };
const mocks = vi.hoisted(() => ({
  score: vi.fn(),
  submit: vi.fn(),
  remove: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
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
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useScoreProjectRequest: () => ({ mutate: mocks.score, isPending: false }),
  useSubmitProjectRequest: () => ({ mutate: mocks.submit, isPending: false }),
  useDeleteProjectRequest: () => ({ mutateAsync: mocks.remove, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { RequestDetail } from './request-detail';

const copy = en.flowPortfolio.intake.detail;

const detail = (overrides: Partial<ProjectRequestDetail> = {}): ProjectRequestDetail => ({
  id: 'r1',
  number: 14,
  code: 'REQ-14',
  title: 'Portal revamp',
  requestedBy: 'u2',
  businessCase: 'Customers keep asking',
  estimatedCost: '12000.00',
  estimatedValue: '12000.00',
  scores: { value: 4 },
  score: 50,
  neededSkills: [],
  desiredStart: '2026-12-01',
  desiredEnd: '2026-12-31',
  status: 'new',
  submittedAt: null,
  projectId: null,
  createdBy: 'u2',
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  breakdown: [
    { key: 'value', label: 'Value', weight: 60, inverse: false, value: 4, points: 48 },
    { key: 'risk', label: 'Risk', weight: 40, inverse: true, value: null, points: null },
  ],
  approvals: [],
  fit: [],
  fitWindow: { from: '2026-12-01', to: '2026-12-31' },
  ...overrides,
});

const settings = (portfolioBoardIds: string[]): FlowWorkspaceSettings => ({
  id: 'fws_1',
  scoringModel: [],
  portfolioBoardIds,
  expenseApprovalLimit: null,
  updatedBy: null,
  updatedAt: null,
});

interface Props {
  request?: ProjectRequestDetail | undefined;
  isLoading?: boolean;
  isError?: boolean;
  settings?: FlowWorkspaceSettings | undefined;
  canScore?: boolean;
  canChange?: boolean;
}

function setup(props: Props = {}) {
  const handlers = { onClose: vi.fn(), onEdit: vi.fn(), onCreateProject: vi.fn(), onDeleted: vi.fn() };
  const request = 'request' in props ? props.request : detail();
  const result = render(
    <RequestDetail
      request={request}
      isLoading={props.isLoading ?? false}
      isError={props.isError ?? false}
      settings={'settings' in props ? props.settings : settings(['u1'])}
      canScore={props.canScore ?? false}
      canChange={() => props.canChange ?? false}
      nameOf={(id) => `name-${id}`}
      {...handlers}
    />,
  );
  return { ...handlers, ...result };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
});

describe('RequestDetail states', () => {
  it('shows a spinner while loading', () => {
    setup({ isLoading: true });
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('shows an error when the request failed or is missing', () => {
    const { unmount } = setup({ isError: true });
    expect(screen.getByRole('alert')).toHaveTextContent(en.flowPortfolio.common.loadFailed);
    unmount();
    setup({ request: undefined });
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('RequestDetail content', () => {
  it('shows the header, requester, case, facts and score breakdown', async () => {
    const { onClose } = setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Portal revamp' })).toBeInTheDocument();
    expect(screen.getByText('REQ-14')).toBeInTheDocument();
    expect(screen.getByText(en.flowPortfolio.intake.status.new)).toBeInTheDocument();
    expect(screen.getByText('name-u2')).toBeInTheDocument();
    expect(screen.getByText('Wanted Dec 1 – Dec 31')).toBeInTheDocument();
    expect(screen.getByText('Customers keep asking')).toBeInTheDocument();
    expect(screen.getByText(copy.payback).nextSibling).toHaveTextContent('12 months');
    expect(screen.getByText(copy.score).nextSibling).toHaveTextContent('50');
    expect(screen.getByText(copy.cost).nextSibling).toHaveTextContent('€12,000');

    expect(screen.getByRole('heading', { name: copy.howScoreAddsUp })).toBeInTheDocument();
    expect(screen.getByText('48 / 60')).toBeInTheDocument();
    expect(screen.getByText(copy.notRated)).toBeInTheDocument();
    // Without the right to score there are no rating buttons.
    expect(screen.queryByRole('group', { name: 'Rate Value' })).not.toBeInTheDocument();

    const [close] = screen.getAllByRole('button', { name: en.flowPortfolio.common.close });
    await userEvent.click(close);
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the open-ended and unscored variants', () => {
    setup({
      request: detail({ desiredEnd: null, score: null, estimatedCost: null, estimatedValue: null, businessCase: null }),
    });
    expect(screen.getByText('Wanted from Dec 1')).toBeInTheDocument();
    expect(screen.getByText(copy.score).nextSibling).toHaveTextContent('–');
    expect(screen.queryByText(copy.payback)).not.toBeInTheDocument();
  });

  it('omits the wanted dates when there is no start', () => {
    setup({ request: detail({ desiredStart: null, desiredEnd: null }) });
    expect(screen.queryByText(/Wanted/)).not.toBeInTheDocument();
  });

  it('lists the free capacity per skill, short ones marked', () => {
    setup({
      request: detail({
        fit: [
          { skill: 'Backend', needHoursPerWeek: 24, freeHoursPerWeek: 10, shortWeeks: 2, weeks: 4, short: true },
          { skill: 'Design', needHoursPerWeek: 8, freeHoursPerWeek: 16, shortWeeks: 0, weeks: 4, short: false },
          { skill: 'QA', needHoursPerWeek: null, freeHoursPerWeek: 6, shortWeeks: 0, weeks: 4, short: false },
        ],
      }),
    });
    expect(screen.getByText('10 h free of 24 h · Short in 2 of 4 weeks')).toBeInTheDocument();
    expect(screen.getByText('16 h free of 8 h')).toBeInTheDocument();
    expect(screen.getByText('6 h free')).toBeInTheDocument();
    expect(screen.getByText('From Dec 1 to Dec 31, from Capacity')).toBeInTheDocument();
    expect(screen.queryByText(copy.noNeeds)).not.toBeInTheDocument();
  });

  it('says so when no skills are listed', () => {
    setup();
    expect(screen.getByText(copy.noNeeds)).toBeInTheDocument();
    expect(screen.getByText(copy.boardEmpty)).toBeInTheDocument();
  });

  it('shows the board answers with role, date and note', () => {
    setup({
      request: detail({
        status: 'assessing',
        approvals: [
          { id: 'a1', approverId: 'u3', roleLabel: 'CFO', step: 1, decision: 'approved', note: 'Go ahead', decidedAt: '2026-12-02T09:00:00.000Z' },
          { id: 'a2', approverId: 'u4', roleLabel: null, step: 1, decision: 'rejected', note: null, decidedAt: null },
          { id: 'a3', approverId: 'u5', roleLabel: null, step: 1, decision: 'pending', note: null, decidedAt: null },
          { id: 'a4', approverId: 'u6', roleLabel: null, step: 1, decision: 'mystery', note: null, decidedAt: null },
        ],
      }),
    });
    expect(screen.getByText('name-u3')).toBeInTheDocument();
    expect(screen.getByText('CFO · Dec 2')).toBeInTheDocument();
    expect(screen.getByText('Go ahead')).toBeInTheDocument();
    expect(screen.getByText(copy.decision.approved)).toBeInTheDocument();
    expect(screen.getByText(copy.decision.rejected)).toBeInTheDocument();
    expect(screen.getByText(copy.decision.pending)).toBeInTheDocument();
    expect(screen.getByText('mystery')).toBeInTheDocument();
    expect(screen.getByText(copy.myReviews)).toBeInTheDocument();
  });

  it('says a converted request became a project, with no actions to take', () => {
    setup({ request: detail({ status: 'converted' }), canChange: true });
    expect(screen.getByText(copy.converted)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.edit })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.delete })).not.toBeInTheDocument();
  });
});

describe('RequestDetail scoring', () => {
  it('rates a criterion, keeping only criteria of the model', async () => {
    setup({ canScore: true, request: detail({ scores: { value: 4, gone: 2 } }) });
    const group = screen.getByRole('group', { name: 'Rate Risk' });
    expect(within(screen.getByRole('group', { name: 'Rate Value' })).getByRole('button', { name: '4' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(group).getByRole('button', { name: '2' }));
    expect(mocks.score).toHaveBeenCalledTimes(1);
    const [vars, options] = mocks.score.mock.calls[0] as [unknown, Options];
    expect(vars).toEqual({ id: 'r1', input: { scores: { value: 4, risk: 2 } } });
    options.onSuccess?.();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(copy.scored);
    options.onError?.();
    expect(mocks.toastError).toHaveBeenCalledWith(en.flowPortfolio.common.saveFailed);
  });

  it('does not offer ratings once the request is decided', () => {
    setup({ canScore: true, request: detail({ status: 'approved' }) });
    expect(screen.queryByRole('group', { name: 'Rate Value' })).not.toBeInTheDocument();
  });
});

describe('RequestDetail actions', () => {
  it('has no action bar for someone who may not change the request', () => {
    setup({ canChange: false });
    expect(screen.queryByRole('button', { name: copy.submit })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.edit })).not.toBeInTheDocument();
  });

  it('submits a new request to the board', async () => {
    setup({ canChange: true });
    await userEvent.click(screen.getByRole('button', { name: copy.submit }));
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const [id, options] = mocks.submit.mock.calls[0] as [string, Options];
    expect(id).toBe('r1');
    options.onSuccess?.();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(copy.submitted);
    options.onError?.();
    expect(mocks.toastError).toHaveBeenCalledWith(en.flowPortfolio.common.saveFailed);
  });

  it('blocks submitting while the portfolio board is empty and says why', () => {
    setup({ canChange: true, settings: settings([]) });
    expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled();
    expect(screen.getByText(copy.noBoard)).toBeInTheDocument();
  });

  it('treats missing settings as an empty board', () => {
    setup({ canChange: true, settings: undefined });
    expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled();
  });

  it('edits an open request', async () => {
    const { onEdit } = setup({ canChange: true, request: detail({ status: 'assessing' }) });
    expect(screen.queryByRole('button', { name: copy.submit })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.edit }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
  });

  it('creates a project from an approved request, which can no longer be edited', async () => {
    const { onCreateProject } = setup({ canChange: true, request: detail({ status: 'approved' }) });
    expect(screen.queryByRole('button', { name: copy.edit })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.createProject }));
    expect(onCreateProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
  });

  it('offers project creation to anyone on an approved request', () => {
    setup({ canChange: false, request: detail({ status: 'approved' }) });
    expect(screen.getByRole('button', { name: copy.createProject })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.delete })).not.toBeInTheDocument();
  });

  it('confirms before deleting, then deletes and reports it', async () => {
    mocks.remove.mockResolvedValue(undefined);
    const { onDeleted } = setup({ canChange: true });
    await userEvent.click(screen.getByRole('button', { name: copy.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(copy.deleteTitle)).toBeInTheDocument();
    expect(mocks.remove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: copy.delete }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(mocks.remove).toHaveBeenCalledWith('r1');
  });

  it('cancels the delete dialog without deleting', async () => {
    const { onDeleted } = setup({ canChange: true });
    await userEvent.click(screen.getByRole('button', { name: copy.delete }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: en.flowPortfolio.common.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('drops an open delete dialog when another request is selected', async () => {
    const { rerender } = setup({ canChange: true });
    await userEvent.click(screen.getByRole('button', { name: copy.delete }));
    await screen.findByRole('dialog');
    rerender(
      <RequestDetail
        request={detail({ id: 'r2', title: 'Other' })}
        isLoading={false}
        isError={false}
        settings={settings(['u1'])}
        canScore={false}
        canChange={() => true}
        nameOf={(id) => `name-${id}`}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onCreateProject={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
