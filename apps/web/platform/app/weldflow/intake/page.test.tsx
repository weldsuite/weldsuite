import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { FlowWorkspaceSettings, ProjectRequest } from '@weldsuite/app-api-client/domains/flow-portfolio';

type ListProps = {
  filter: string;
  onFilterChange: (filter: 'open' | 'approved') => void;
  groups: { items: { id: string }[] }[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  canEditModel: boolean;
  isSettingsError: boolean;
  onRetrySettings: () => void;
  onNewRequest: () => void;
};
type DetailProps = {
  request: ProjectRequest | undefined;
  isLoading: boolean;
  isError: boolean;
  canScore: boolean;
  canChange: (requestedBy: string) => boolean;
  onClose: () => void;
  onEdit: (request: ProjectRequest) => void;
  onCreateProject: (request: ProjectRequest) => void;
  onDeleted: () => void;
};
type FormProps = { open: boolean; request: ProjectRequest | null; onClose: () => void; onSaved: (id: string) => void };

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  userId: 'u1' as string | null,
  requests: { data: [] as unknown[], isLoading: false, isError: false },
  settings: { data: undefined as unknown, isError: false, refetch: vi.fn() },
  detail: { data: undefined as unknown, isLoading: false, isError: false },
  funnel: { data: undefined as unknown },
  listProps: undefined as unknown,
  detailProps: undefined as unknown,
  formProps: undefined as unknown,
  convertProps: undefined as unknown,
}));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: mocks.userId }) }));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useProjectRequests: () => mocks.requests,
  useIntakeFunnel: () => mocks.funnel,
  useIntakeSettings: () => mocks.settings,
  useProjectRequest: () => mocks.detail,
  useMemberNames: () => ({ nameOf: (id: string) => `name-${id}`, pictureOf: () => undefined, options: [{ value: 'u1', label: 'Ann' }] }),
}));
vi.mock('./_components/request-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./_components/request-list')>()),
  RequestList: (props: ListProps) => {
    mocks.listProps = props;
    return (
      <div data-testid="list">
        <span>filter:{props.filter}</span>
        <span>selected:{props.selectedId ?? 'none'}</span>
        <span>canEditModel:{String(props.canEditModel)}</span>
        {props.groups.flatMap((g) => g.items).map((i) => (
          <button key={i.id} type="button" onClick={() => props.onSelect(i.id)}>
            open-{i.id}
          </button>
        ))}
        <button type="button" onClick={() => props.onFilterChange('approved')}>
          filter-approved
        </button>
        <button type="button" onClick={props.onRetrySettings}>
          retry-settings
        </button>
        <button type="button" onClick={props.onNewRequest}>
          new-request
        </button>
      </div>
    );
  },
}));
vi.mock('./_components/request-detail', () => ({
  RequestDetail: (props: DetailProps) => {
    mocks.detailProps = props;
    return (
      <div data-testid="detail">
        <button type="button" onClick={props.onClose}>
          close-detail
        </button>
        <button type="button" onClick={props.onDeleted}>
          deleted
        </button>
        <button type="button" onClick={() => props.request && props.onEdit(props.request)}>
          edit
        </button>
        <button type="button" onClick={() => props.request && props.onCreateProject(props.request)}>
          convert
        </button>
      </div>
    );
  },
}));
vi.mock('./_components/request-dialogs', () => ({
  RequestFormDialog: (props: FormProps) => {
    mocks.formProps = props;
    return props.open ? (
      <div data-testid="form">
        <span>editing:{props.request?.id ?? 'new'}</span>
        <button type="button" onClick={props.onClose}>
          close-form
        </button>
        <button type="button" onClick={() => props.onSaved('req_saved')}>
          saved
        </button>
      </div>
    ) : null;
  },
  CreateProjectDialog: (props: { request: ProjectRequest | null; onClose: () => void }) => {
    mocks.convertProps = props;
    return props.request ? (
      <div data-testid="convert-dialog">
        <button type="button" onClick={props.onClose}>
          close-convert
        </button>
      </div>
    ) : null;
  },
}));

import IntakePage from './page';
import IntakeLayout from './layout';

const request = (id: string, overrides: Partial<ProjectRequest> = {}): ProjectRequest => ({
  id,
  number: 1,
  code: 'REQ-1',
  title: `Title ${id}`,
  requestedBy: 'u2',
  businessCase: null,
  estimatedCost: null,
  estimatedValue: null,
  scores: {},
  score: null,
  neededSkills: [],
  desiredStart: null,
  desiredEnd: null,
  status: 'new',
  submittedAt: '2026-11-01T00:00:00.000Z',
  projectId: null,
  createdBy: 'u2',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

const settings = (boardIds: string[]): FlowWorkspaceSettings => ({
  id: 's1',
  scoringModel: [],
  portfolioBoardIds: boardIds,
  expenseApprovalLimit: null,
  updatedBy: null,
  updatedAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.can.mockReturnValue(false);
  mocks.userId = 'u1';
  mocks.requests = { data: [request('req_1'), request('req_2', { status: 'approved' })], isLoading: false, isError: false };
  mocks.settings = { data: settings([]), isError: false, refetch: vi.fn() };
  mocks.detail = { data: request('req_1'), isLoading: false, isError: false };
  mocks.funnel = { data: undefined };
});

describe('IntakePage', () => {
  it('shows the list and an empty reading pane', () => {
    render(<IntakePage />);
    expect(screen.getByRole('heading', { name: en.flowPortfolio.intake.title, level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId('list')).toBeInTheDocument();
    expect(screen.getByText(en.flowPortfolio.intake.detail.selectTitle)).toBeInTheDocument();
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.getByText('filter:open')).toBeInTheDocument();
  });

  it('passes the manage permission on to the list', () => {
    mocks.can.mockImplementation((key: string) => key === 'portfolio:manage');
    render(<IntakePage />);
    expect(screen.getByText('canEditModel:true')).toBeInTheDocument();
  });

  it('retries the settings and changes the filter', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    await user.click(screen.getByText('retry-settings'));
    expect(mocks.settings.refetch).toHaveBeenCalled();
    await user.click(screen.getByText('filter-approved'));
    expect(screen.getByText('filter:approved')).toBeInTheDocument();
    expect((mocks.listProps as ListProps).groups.flatMap((g) => g.items.map((i) => i.id))).toEqual(['req_2']);
  });

  it('selects a request into the detail pane and closes it', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    await user.click(screen.getByText('open-req_1'));
    expect(screen.getByTestId('detail')).toBeInTheDocument();
    expect(screen.getByText('selected:req_1')).toBeInTheDocument();
    await user.click(screen.getByText('close-detail'));
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.getByText('selected:none')).toBeInTheDocument();
  });

  it('clears the selection when the request is deleted', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    await user.click(screen.getByText('open-req_1'));
    await user.click(screen.getByText('deleted'));
    expect(screen.queryByTestId('detail')).toBeNull();
  });

  it('lets only the person who filed a request change it', async () => {
    render(<IntakePage />);
    await userEvent.click(screen.getByText('open-req_1'));
    const props = mocks.detailProps as DetailProps;
    expect(props.canChange('u1')).toBe(true);
    expect(props.canChange('u2')).toBe(false);
    expect(props.canScore).toBe(false);
  });

  it('lets a manager change and score any request', async () => {
    mocks.can.mockImplementation((key: string) => key === 'portfolio:manage');
    render(<IntakePage />);
    await userEvent.click(screen.getByText('open-req_1'));
    const props = mocks.detailProps as DetailProps;
    expect(props.canChange('u2')).toBe(true);
    expect(props.canScore).toBe(true);
  });

  it('lets a portfolio board member score', async () => {
    mocks.settings = { data: settings(['u1']), isError: false, refetch: vi.fn() };
    render(<IntakePage />);
    await userEvent.click(screen.getByText('open-req_1'));
    expect((mocks.detailProps as DetailProps).canScore).toBe(true);
  });

  it('does not treat a signed-out user as a board member', async () => {
    mocks.userId = null;
    mocks.settings = { data: settings(['u1']), isError: false, refetch: vi.fn() };
    render(<IntakePage />);
    await userEvent.click(screen.getByText('open-req_1'));
    expect((mocks.detailProps as DetailProps).canScore).toBe(false);
  });

  it('copes with requests and settings that have not loaded', async () => {
    mocks.requests = { data: undefined as never, isLoading: true, isError: false };
    mocks.settings = { data: undefined, isError: false, refetch: vi.fn() };
    render(<IntakePage />);
    expect(screen.getByTestId('list')).toBeInTheDocument();
  });

  it('opens the form for a new request and selects the saved one', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    expect(screen.queryByTestId('form')).toBeNull();
    await user.click(screen.getByText('new-request'));
    expect(screen.getByText('editing:new')).toBeInTheDocument();
    await user.click(screen.getByText('saved'));
    expect(screen.getByText('selected:req_saved')).toBeInTheDocument();
    await user.click(screen.getByText('close-form'));
    expect(screen.queryByTestId('form')).toBeNull();
  });

  it('opens the form to edit the selected request', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    await user.click(screen.getByText('open-req_1'));
    await user.click(screen.getByText('edit'));
    expect(screen.getByText('editing:req_1')).toBeInTheDocument();
  });

  it('opens and closes the convert dialog', async () => {
    const user = userEvent.setup();
    render(<IntakePage />);
    await user.click(screen.getByText('open-req_1'));
    await user.click(screen.getByText('convert'));
    expect(screen.getByTestId('convert-dialog')).toBeInTheDocument();
    await user.click(screen.getByText('close-convert'));
    expect(screen.queryByTestId('convert-dialog')).toBeNull();
  });
});

describe('IntakeLayout', () => {
  it('wraps its children', () => {
    render(<IntakeLayout>{(<p>child</p>) as ReactNode}</IntakeLayout>);
    expect(screen.getByText('child')).toBeInTheDocument();
  });
});
