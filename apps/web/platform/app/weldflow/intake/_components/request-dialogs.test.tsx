import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { ProjectRequest } from '@weldsuite/app-api-client/domains/flow-portfolio';

type MutateOptions = { onSuccess?: (res: { data: { id: string } }) => void; onError?: () => void };

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  mutateAsync: vi.fn(),
  projectsCreate: vi.fn(),
  invalidate: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  pending: false,
  fromTemplate: vi.fn(),
}));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ projects: { create: mocks.projectsCreate } }) }));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useCreateProjectRequest: () => ({ mutate: mocks.create, isPending: mocks.pending }),
  useUpdateProjectRequest: () => ({ mutate: mocks.update, isPending: false }),
  useConvertProjectRequest: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

vi.mock('@/hooks/queries/use-project-closing-queries', () => ({
  useCreateProjectFromTemplate: () => ({ mutateAsync: mocks.fromTemplate }),
}));
// Each is tested on its own; here only what the dialog does with what they give back.
vi.mock('@/app/weldflow/components/template-picker', () => ({
  TemplatePicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('tpl_1')}>pick-template</button>
  ),
}));
vi.mock('@/app/weldflow/components/template-project-form', () => ({
  TemplateProjectForm: ({ onSubmit }: { onSubmit: (input: { name: string; startDate: string }) => Promise<void> }) => (
    <button type="button" onClick={() => void onSubmit({ name: 'Portal', startDate: '2026-03-10' })}>use-template</button>
  ),
}));

import { CreateProjectDialog, RequestFormDialog } from './request-dialogs';

const form = en.flowPortfolio.intake.form;
const cp = en.flowPortfolio.intake.createProject;

const request = (overrides: Partial<ProjectRequest> = {}): ProjectRequest => ({
  id: 'req_1',
  number: 7,
  code: 'REQ-7',
  title: 'Customer portal',
  requestedBy: 'u1',
  businessCase: 'Fewer tickets',
  estimatedCost: '140000.00',
  estimatedValue: '90000.50',
  scores: {},
  score: null,
  neededSkills: [{ skill: 'Backend', hoursPerWeek: 24 }, { skill: 'PM' }],
  desiredStart: '2026-03-10',
  desiredEnd: '2026-06-20',
  status: 'new',
  submittedAt: null,
  projectId: null,
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pending = false;
});

describe('RequestFormDialog', () => {
  const setup = (req: ProjectRequest | null = null) => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(<RequestFormDialog open request={req} onClose={onClose} onSaved={onSaved} />);
    return { onClose, onSaved, user: userEvent.setup() };
  };

  it('renders nothing when closed', () => {
    render(<RequestFormDialog open={false} request={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the new title and an empty form', () => {
    setup();
    expect(screen.getByRole('heading', { name: form.newTitle })).toBeInTheDocument();
    expect(screen.getByLabelText(form.title)).toHaveValue('');
    expect(screen.getByRole('button', { name: form.submit })).toBeInTheDocument();
  });

  it('refuses an empty title and a malformed amount', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText(form.cost), 'a lot');
    await user.click(screen.getByRole('button', { name: form.submit }));
    expect(await screen.findByText(en.flowApprovals.changes.form.titleRequired)).toBeInTheDocument();
    expect(screen.getAllByText(en.flowPortfolio.common.amountInvalid)).toHaveLength(1);
    await user.type(screen.getByLabelText(form.value), '1,5.5.5');
    await user.click(screen.getByRole('button', { name: form.submit }));
    await waitFor(() => expect(screen.getAllByText(en.flowPortfolio.common.amountInvalid)).toHaveLength(2));
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('reads an amount with thousands separators as the language writes them', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText(form.title), 'New CRM');
    await user.type(screen.getByLabelText(form.cost), '140,000');
    await user.click(screen.getByRole('button', { name: form.submit }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ estimatedCost: 140000 });
  });

  it('creates a request with the typed values and reports it saved', async () => {
    mocks.create.mockImplementation((_input: unknown, opts: MutateOptions) => opts.onSuccess?.({ data: { id: 'req_new' } }));
    const { user, onSaved, onClose } = setup();
    await user.type(screen.getByLabelText(form.title), '  New CRM  ');
    await user.type(screen.getByLabelText(form.businessCase), 'Close more deals');
    await user.type(screen.getByLabelText(form.cost), '1200,5');
    await user.type(screen.getByLabelText(form.value), '3000');
    await user.type(screen.getByLabelText(form.skills), 'Backend 24, PM');
    await user.click(screen.getByRole('button', { name: form.submit }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toEqual({
      title: 'New CRM',
      businessCase: 'Close more deals',
      estimatedCost: 1200.5,
      estimatedValue: 3000,
      desiredStart: null,
      desiredEnd: null,
      neededSkills: [{ skill: 'Backend', hoursPerWeek: 24 }, { skill: 'PM' }],
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(form.created);
    expect(onSaved).toHaveBeenCalledWith('req_new');
    expect(onClose).toHaveBeenCalled();
  });

  it('sends a blank business case and empty amounts as null', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText(form.title), 'Minimal');
    await user.type(screen.getByLabelText(form.businessCase), '   ');
    await user.click(screen.getByRole('button', { name: form.submit }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ businessCase: null, estimatedCost: null, estimatedValue: null, neededSkills: [] });
  });

  it('toasts an error when creating fails', async () => {
    mocks.create.mockImplementation((_input: unknown, opts: MutateOptions) => opts.onError?.());
    const { user, onSaved } = setup();
    await user.type(screen.getByLabelText(form.title), 'Broken');
    await user.click(screen.getByRole('button', { name: form.submit }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(en.flowPortfolio.common.saveFailed));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('disables the submit button while saving', () => {
    mocks.pending = true;
    setup();
    expect(screen.getByRole('button', { name: form.submit })).toBeDisabled();
  });

  it('pre-fills an existing request for editing', async () => {
    setup(request());
    expect(screen.getByRole('heading', { name: form.editTitle })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(form.title)).toHaveValue('Customer portal'));
    expect(screen.getByLabelText(form.businessCase)).toHaveValue('Fewer tickets');
    expect(screen.getByLabelText(form.cost)).toHaveValue('140000');
    expect(screen.getByLabelText(form.value)).toHaveValue('90000.5');
    expect(screen.getByLabelText(form.skills)).toHaveValue('Backend 24, PM');
    expect(screen.getByLabelText(form.start)).toHaveTextContent('Mar 10, 2026');
    expect(screen.getByLabelText(form.end)).toHaveTextContent('Jun 20, 2026');
    expect(screen.getByRole('button', { name: en.flowPortfolio.common.save })).toBeInTheDocument();
  });

  it('pre-fills empty values for a request without amounts or dates', async () => {
    setup(request({ estimatedCost: null, estimatedValue: null, desiredStart: null, desiredEnd: null, businessCase: null, neededSkills: [] }));
    await waitFor(() => expect(screen.getByLabelText(form.title)).toHaveValue('Customer portal'));
    expect(screen.getByLabelText(form.cost)).toHaveValue('');
    expect(screen.getByLabelText(form.start)).toHaveTextContent(form.pickDate);
  });

  it('updates the request with the changed values', async () => {
    mocks.update.mockImplementation((_input: unknown, opts: MutateOptions) => opts.onSuccess?.({ data: { id: 'req_1' } }));
    const { user, onSaved, onClose } = setup(request());
    const title = screen.getByLabelText(form.title);
    await waitFor(() => expect(title).toHaveValue('Customer portal'));
    await user.clear(title);
    await user.type(title, 'Portal v2');
    await user.click(screen.getByRole('button', { name: en.flowPortfolio.common.save }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][0]).toEqual({
      id: 'req_1',
      input: {
        title: 'Portal v2',
        businessCase: 'Fewer tickets',
        estimatedCost: 140000,
        estimatedValue: 90000.5,
        desiredStart: '2026-03-10',
        desiredEnd: '2026-06-20',
        neededSkills: [{ skill: 'Backend', hoursPerWeek: 24 }, { skill: 'PM' }],
      },
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(form.updated);
    expect(onSaved).toHaveBeenCalledWith('req_1');
    expect(onClose).toHaveBeenCalled();
  });

  it('toasts an error when updating fails', async () => {
    mocks.update.mockImplementation((_input: unknown, opts: MutateOptions) => opts.onError?.());
    const { user } = setup(request());
    await waitFor(() => expect(screen.getByLabelText(form.title)).toHaveValue('Customer portal'));
    await user.click(screen.getByRole('button', { name: en.flowPortfolio.common.save }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
  });

  it('picks the wanted start through the calendar', async () => {
    const { user } = setup(request());
    await waitFor(() => expect(screen.getByLabelText(form.start)).toHaveTextContent('Mar 10, 2026'));
    await user.click(screen.getByLabelText(form.start));
    await user.click(await screen.findByRole('button', { name: /March 12th, 2026/ }));
    expect(screen.getByLabelText(form.start)).toHaveTextContent('Mar 12, 2026');
    await user.click(screen.getByRole('button', { name: en.flowPortfolio.common.save }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][0].input.desiredStart).toBe('2026-03-12');
  });

  it('disables end days before the start and picks a later one', async () => {
    const { user } = setup(request({ desiredStart: '2026-06-10' }));
    await waitFor(() => expect(screen.getByLabelText(form.end)).toHaveTextContent('Jun 20, 2026'));
    await user.click(screen.getByLabelText(form.end));
    await user.click(await screen.findByRole('button', { name: /June 25th, 2026/ }));
    expect(screen.getByLabelText(form.end)).toHaveTextContent('Jun 25, 2026');
    await user.click(screen.getByLabelText(form.end));
    expect(await screen.findByRole('button', { name: /June 5th, 2026/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /June 25th, 2026/ })).toBeEnabled();
  });

  it('clears a date by picking the selected day again', async () => {
    const { user } = setup(request());
    await waitFor(() => expect(screen.getByLabelText(form.start)).toHaveTextContent('Mar 10, 2026'));
    await user.click(screen.getByLabelText(form.start));
    await user.click(await screen.findByRole('button', { name: /March 10th, 2026/ }));
    expect(screen.getByLabelText(form.start)).toHaveTextContent(form.pickDate);
  });

  it('closes from the cancel button', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: en.flowPortfolio.common.cancel }));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    const { user, onClose } = setup();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('CreateProjectDialog', () => {
  const setup = (req: ProjectRequest | null = request()) => {
    const onClose = vi.fn();
    const utils = render(<CreateProjectDialog request={req} onClose={onClose} />);
    return { onClose, user: userEvent.setup(), ...utils };
  };

  it('is closed without a request', () => {
    setup(null);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pre-fills the name and dates from the request', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Create project from REQ-7' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    expect(screen.getByLabelText(cp.start)).toHaveValue('2026-03-10');
    expect(screen.getByLabelText(cp.end)).toHaveValue('2026-06-20');
  });

  it('says the estimated cost becomes the budget, when there is one', () => {
    const { unmount } = setup(request({ estimatedCost: '140000.00' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/budget.*€140,000/);
    unmount();
    setup(request({ estimatedCost: null }));
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(cp.description);
  });

  it('pre-fills empty dates when the request has none', async () => {
    setup(request({ desiredStart: null, desiredEnd: null }));
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    expect(screen.getByLabelText(cp.start)).toHaveValue('');
  });

  it('creates the project and converts the request', async () => {
    mocks.projectsCreate.mockResolvedValue({ data: { id: 'p_1' } });
    mocks.mutateAsync.mockResolvedValue({});
    const { user, onClose } = setup();
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.projectsCreate).toHaveBeenCalledWith({ name: 'Customer portal', startDate: '2026-03-10', endDate: '2026-06-20' });
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'req_1', input: { projectId: 'p_1' } });
    expect(mocks.invalidate).toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(cp.done);
  });

  it('creates from a template and converts the request with that project', async () => {
    mocks.fromTemplate.mockResolvedValue({ data: { project: { id: 'p_2' } } });
    mocks.mutateAsync.mockResolvedValue({});
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'pick-template' }));
    await user.click(screen.getByRole('button', { name: 'use-template' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.fromTemplate).toHaveBeenCalledWith({ id: 'tpl_1', data: { name: 'Portal', startDate: '2026-03-10' } });
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'req_1', input: { projectId: 'p_2' } });
    expect(mocks.projectsCreate).not.toHaveBeenCalled();
  });

  it('leaves the dates out when they are empty', async () => {
    mocks.projectsCreate.mockResolvedValue({ data: { id: 'p_1' } });
    mocks.mutateAsync.mockResolvedValue({});
    const { user, onClose } = setup(request({ desiredStart: null, desiredEnd: null }));
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.projectsCreate).toHaveBeenCalledWith({ name: 'Customer portal' });
  });

  it('does not submit without a name', async () => {
    const { user } = setup();
    const name = screen.getByLabelText(cp.name);
    await waitFor(() => expect(name).toHaveValue('Customer portal'));
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(mocks.projectsCreate).not.toHaveBeenCalled());
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });

  it('reuses the created project when the convert is retried', async () => {
    mocks.projectsCreate.mockResolvedValue({ data: { id: 'p_1' } });
    mocks.mutateAsync.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({});
    const { user, onClose } = setup();
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(en.flowPortfolio.common.saveFailed));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.projectsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
  });

  it('toasts an error when creating the project fails', async () => {
    mocks.projectsCreate.mockRejectedValue(new Error('boom'));
    const { user, onClose } = setup();
    await waitFor(() => expect(screen.getByLabelText(cp.name)).toHaveValue('Customer portal'));
    await user.click(screen.getByRole('button', { name: cp.submit }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes from the cancel button', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: en.flowPortfolio.common.cancel }));
    expect(onClose).toHaveBeenCalled();
  });
});
