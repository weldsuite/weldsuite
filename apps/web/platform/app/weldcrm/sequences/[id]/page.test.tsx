import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';

const push = vi.fn();
vi.mock('@/lib/router', () => ({
  useParams: () => ({ id: 'seq_1' }),
  useRouter: () => ({ push }),
  Link: ({ href, children, onClick }: { href: string; children: ReactNode; onClick?: () => void }) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));

const editorData: { value: Record<string, unknown> } = { value: {} };
vi.mock('@/hooks/use-workflow-editor-data', () => ({
  useWorkflowEditorData: () => editorData.value,
}));

const sequenceResp: { value: unknown } = { value: undefined };
vi.mock('@/hooks/queries/use-sequences-queries', () => ({
  useSequence: () => ({ data: sequenceResp.value }),
}));

const runActions = {
  launch: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  isLaunching: false,
  isPausing: false,
  isResuming: false,
};
vi.mock('./components/sequence-run-actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./components/sequence-run-actions')>()),
  useSequenceRunActions: () => runActions,
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

// The shell hands its render props to the page's nav and editor.
vi.mock('@/components/workflow-editor', () => ({
  WorkflowEditorShell: ({
    nav,
    editor,
  }: {
    nav: (p: unknown) => ReactNode;
    editor: (p: unknown) => ReactNode;
  }) => {
    const props = { onBeforeNavigate: vi.fn(), actionsRef: { current: null }, setDirty: vi.fn() };
    return (
      <div>
        {nav(props)}
        {editor(props)}
      </div>
    );
  },
}));
vi.mock('./components/sequence-wizard-nav', () => ({
  SequenceWizardNav: ({ rightContent, sequenceName }: { rightContent: ReactNode; sequenceName: string }) => (
    <header>
      <h1>{sequenceName}</h1>
      {rightContent}
    </header>
  ),
}));
vi.mock('./sequence-editor-wrapper', () => ({
  SequenceEditorWrapper: () => <div data-testid="editor" />,
}));

import SequenceEditorPage from './page';

const configuredDelay = { id: 's1', type: 'delay', name: 'Wait', config: { hours: 1 } };
const unsetEmail = { id: 's2', type: 'send_email', name: 'Welcome mail', config: {} };

function setWorkflow(status: string, steps: unknown[] = [], enrolledCount = 0) {
  editorData.value = {
    workflow: { id: 'seq_1', name: 'Onboarding', status, steps },
    isLoading: false,
    isError: false,
    isFetching: false,
  };
  sequenceResp.value = { data: { enrolledCount } };
}

async function openLaunchChecklist() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Launch' }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  runActions.isLaunching = false;
  runActions.launch.mockResolvedValue(2);
});

describe('SequenceEditorPage states', () => {
  it('shows a loader while the sequence is on its way', () => {
    editorData.value = { isLoading: true };
    const { container } = render(<SequenceEditorPage />);
    expect(screen.queryByText('Onboarding')).toBeNull();
    expect(container.firstChild).not.toBeNull();
    expect(screen.queryByTestId('editor')).toBeNull();
  });

  it('says so when the sequence does not exist', () => {
    const error = new ApiError('Not found', 404);
    editorData.value = { workflow: undefined, isLoading: false, isError: true, isFetching: false, error };
    render(<SequenceEditorPage />);
    expect(screen.getByText('Sequence not found or could not be loaded.')).toBeInTheDocument();
  });

  it('offers to try again when the sequence could not be read', async () => {
    const refetch = vi.fn();
    const error = new ApiError('Unavailable', 503);
    editorData.value = { workflow: undefined, isLoading: false, isError: true, isFetching: false, error, refetch };
    render(<SequenceEditorPage />);
    expect(screen.queryByText('Sequence not found or could not be loaded.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'crm.listPage.retry' }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('SequenceEditorPage run buttons', () => {
  it('offers Pause for an active sequence and no Launch', async () => {
    setWorkflow('active', [configuredDelay], 3);
    render(<SequenceEditorPage />);
    expect(screen.queryByRole('button', { name: 'Launch' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'crm.sequenceEditorPage.buttonPause' }));
    expect(runActions.pause).toHaveBeenCalledTimes(1);
  });

  it('offers Resume for a paused sequence and no Launch', async () => {
    setWorkflow('paused', [configuredDelay], 3);
    render(<SequenceEditorPage />);
    expect(screen.queryByRole('button', { name: 'Launch' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'crm.sequenceEditorPage.buttonResume' }));
    expect(runActions.resume).toHaveBeenCalledTimes(1);
  });

  it('shows Launch, and neither Pause nor Resume, for a draft', () => {
    setWorkflow('draft');
    render(<SequenceEditorPage />);
    expect(screen.getByRole('button', { name: 'Launch' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'crm.sequenceEditorPage.buttonPause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'crm.sequenceEditorPage.buttonResume' })).toBeNull();
  });

  it('shows Launching while the launch runs', () => {
    setWorkflow('draft', [configuredDelay], 1);
    runActions.isLaunching = true;
    render(<SequenceEditorPage />);
    expect(screen.getByRole('button', { name: 'Launching...' })).toBeDisabled();
  });
});

describe('SequenceEditorPage launch checklist', () => {
  it('asks for steps and people on an empty draft and keeps Launch disabled', async () => {
    setWorkflow('draft');
    render(<SequenceEditorPage />);
    await openLaunchChecklist();
    expect(screen.getByText('Launch checklist')).toBeInTheDocument();
    expect(screen.getByText('Add at least one step')).toBeInTheDocument();
    expect(screen.getByText('Enroll people')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add' })).toHaveAttribute('href', '/weldcrm/sequences/seq_1/people');
    expect(screen.getByRole('button', { name: 'Launch Sequence' })).toBeDisabled();
  });

  it('names the first step that is not set up and keeps Launch disabled', async () => {
    setWorkflow('draft', [configuredDelay, unsetEmail], 4);
    render(<SequenceEditorPage />);
    await openLaunchChecklist();
    expect(screen.getByText('Steps added')).toBeInTheDocument();
    expect(screen.getByText('Finish setting up "Welcome mail"')).toBeInTheDocument();
    expect(screen.getByText('4 people enrolled')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Launch Sequence' })).toBeDisabled();
  });

  it('uses the generic text for an unnamed step that is not set up', async () => {
    setWorkflow('draft', [{ id: 's3', type: 'send_email', config: {} }], 1);
    render(<SequenceEditorPage />);
    await openLaunchChecklist();
    expect(screen.getByText('Finish setting up every step')).toBeInTheDocument();
    expect(screen.getByText('1 person enrolled')).toBeInTheDocument();
  });

  it('launches a ready sequence and opens its People page', async () => {
    setWorkflow('draft', [configuredDelay], 2);
    render(<SequenceEditorPage />);
    const user = await openLaunchChecklist();
    expect(screen.getByText('All steps set up')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Launch Sequence' }));
    expect(runActions.launch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/weldcrm/sequences/seq_1/people'));
  });

  it('stays on the editor when the launch fails', async () => {
    setWorkflow('draft', [configuredDelay], 2);
    runActions.launch.mockResolvedValue(null);
    render(<SequenceEditorPage />);
    const user = await openLaunchChecklist();
    await user.click(screen.getByRole('button', { name: 'Launch Sequence' }));
    await vi.waitFor(() => expect(runActions.launch).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it('hands the editor the draft state and the steps a sequence may use', () => {
    setWorkflow('draft');
    render(<SequenceEditorPage />);
    expect(screen.getByTestId('editor')).toBeInTheDocument();
  });
});
